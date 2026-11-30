// 读取前台浏览器窗口的地址栏，给浮条自动挑站点用。
//
// 外部浏览器（Edge / Chrome / Firefox）不会把自己的地址告诉别人，只能看
// Windows 的无障碍接口：拿前台窗口，找到里面的「地址栏」输入框，读出它的值。
use std::mem::ManuallyDrop;

use serde_json::{Value, json};
use windows::Win32::Foundation::{CloseHandle, HWND};
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
};
use windows::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    QueryFullProcessImageNameW,
};
use windows::Win32::System::Variant::{VARIANT, VARIANT_0, VARIANT_0_0, VARIANT_0_0_0, VT_I4};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationValuePattern, TreeScope_Descendants,
    UIA_ControlTypePropertyId, UIA_EditControlTypeId, UIA_ValuePatternId,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
};
use windows::core::PWSTR;

// Chromium 系（Edge / Chrome / Brave / Vivaldi）共用一个窗口类，Firefox 单列。
const BROWSER_CLASSES: &[&str] = &["Chrome_WidgetWin_0", "Chrome_WidgetWin_1", "MozillaWindowClass"];
// 类名对不上时再看进程名，避免把换了皮肤的同族浏览器漏掉。
const BROWSER_PROCESSES: &[&str] = &[
    "msedge",
    "chrome",
    "chromium",
    "firefox",
    "brave",
    "vivaldi",
    "opera",
    "thorium",
];

pub fn foreground_page() -> Option<Value> {
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return None;
    }
    let class = window_class(hwnd);
    let process = process_stem(hwnd);
    let known_class = BROWSER_CLASSES
        .iter()
        .any(|candidate| candidate.eq_ignore_ascii_case(&class));
    let known_process = BROWSER_PROCESSES
        .iter()
        .any(|candidate| candidate.eq_ignore_ascii_case(&process));
    if !known_class && !known_process {
        return None;
    }

    // 读不到地址就当成「不是浏览器页面」：Electron 一类应用也用
    // Chrome_WidgetWin_1 这个窗口类，没有地址栏时不能误判成网页。
    let url = read_address_bar(hwnd)?;
    let title = window_title(hwnd);
    Some(json!({
        "url": url,
        "title": title,
        "browser": true,
        "process": process,
    }))
}

/// 依次看窗口里的输入框，挑第一个 http(s) 地址。地址栏在各家浏览器里都是
/// 第一个带值的输入框，取到就收工，避免把页面里的搜索框也读进来。
fn read_address_bar(hwnd: HWND) -> Option<String> {
    let _com = ComGuard::init();
    let automation: IUIAutomation =
        unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_ALL) }.ok()?;

    let mut edit_type = VARIANT_0_0::default();
    edit_type.vt = VT_I4;
    edit_type.Anonymous = VARIANT_0_0_0 {
        lVal: UIA_EditControlTypeId.0,
    };
    let edit_value = VARIANT {
        Anonymous: VARIANT_0 {
            Anonymous: ManuallyDrop::new(edit_type),
        },
    };
    let condition = unsafe {
        automation.CreatePropertyCondition(UIA_ControlTypePropertyId, &edit_value)
    }
    .ok()?;

    let window = unsafe { automation.ElementFromHandle(hwnd) }.ok()?;
    let edits = unsafe { window.FindAll(TreeScope_Descendants, &condition) }.ok()?;
    let count = unsafe { edits.Length() }.unwrap_or(0).clamp(0, 32);

    for index in 0..count {
        let Ok(edit) = (unsafe { edits.GetElement(index) }) else {
            continue;
        };
        let Ok(pattern) =
            (unsafe { edit.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) })
        else {
            continue;
        };
        let Ok(value) = (unsafe { pattern.CurrentValue() }) else {
            continue;
        };
        let text = value.to_string();
        let text = text.trim();
        if text.starts_with("http://") || text.starts_with("https://") {
            return Some(text.to_string());
        }
        // Chromium 系（Edge / Chrome / Brave）会把协议从地址栏里隐掉，
        // 只留 "github.com/path" 这种样子。第一个带值的输入框就是地址栏，
        // 形状像「域名 + 可选路径」时补一个协议，否则后面的页面搜索框
        // 也可能被当成网址。协议只能猜：本机 / 内网地址基本都是 http，
        // 公网按 https 算（真上了 http 的站也能靠 matchAccountsForUrl 的
        // 「同主机同端口、不分 http/https」对上）。
        if index == 0 && is_bare_url(text) {
            return Some(format!("{}://{text}", assumed_scheme(text)));
        }
    }
    None
}

/// 地址栏隐掉协议时只能猜：localhost / 回环 / 内网地址按 http，其余按 https。
fn assumed_scheme(text: &str) -> &'static str {
    let host_part = text
        .find(['/', '?', '#'])
        .map(|end| &text[..end])
        .unwrap_or(text);
    let host = host_part
        .rsplit_once(':')
        .map(|(head, _)| head)
        .unwrap_or(host_part)
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    let private = host == "localhost"
        || host == "::1"
        || host == "0.0.0.0"
        || host.starts_with("127.")
        || host.starts_with("10.")
        || host.starts_with("192.168.")
        || host
            .strip_prefix("172.")
            .and_then(|rest| rest.split('.').next())
            .and_then(|octet| octet.parse::<u8>().ok())
            .map(|octet| (16..=31).contains(&octet))
            .unwrap_or(false)
        || host.ends_with(".local")
        || host.ends_with(".lan")
        || host.ends_with(".internal")
        || host.ends_with(".localhost");
    if private { "http" } else { "https" }
}

/// 判断地址栏文本是不是省略了协议的网址：没有空白，主机部分像域名或
/// localhost，可带端口和路径。
fn is_bare_url(text: &str) -> bool {
    if text.is_empty() || text.len() > 2048 {
        return false;
    }
    if text.chars().any(|c| c.is_whitespace()) {
        return false;
    }
    let host_end = text.find(['/', '?', '#']).unwrap_or(text.len());
    let host = text[..host_end].split(':').next().unwrap_or_default();
    if host.is_empty() {
        return false;
    }
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    if !host.contains('.') {
        return false;
    }
    host.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
}

struct ComGuard {
    initialized: bool,
}

impl ComGuard {
    fn init() -> Self {
        // 线程已经是别的套间模型时这里会失败，那就别去 Uninitialize。
        let result = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        Self {
            initialized: result.is_ok(),
        }
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.initialized {
            unsafe { CoUninitialize() };
        }
    }
}

fn window_class(hwnd: HWND) -> String {
    let mut buffer = [0u16; 256];
    let length = unsafe { GetClassNameW(hwnd, &mut buffer) };
    wide_to_string(&buffer, length)
}

fn window_title(hwnd: HWND) -> String {
    let mut buffer = [0u16; 1024];
    let length = unsafe { GetWindowTextW(hwnd, &mut buffer) };
    wide_to_string(&buffer, length)
}

fn process_stem(hwnd: HWND) -> String {
    let mut process_id = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut process_id)) };
    if process_id == 0 {
        return String::new();
    }
    let Ok(handle) =
        (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id) })
    else {
        return String::new();
    };
    let mut buffer = [0u16; 512];
    let mut size = buffer.len() as u32;
    let result = unsafe {
        QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut size)
    };
    let _ = unsafe { CloseHandle(handle) };
    if result.is_err() {
        return String::new();
    }
    let path = wide_to_string(&buffer, size as i32);
    let file = path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    file.strip_suffix(".exe").unwrap_or(&file).to_string()
}

fn wide_to_string(buffer: &[u16], length: i32) -> String {
    if length <= 0 {
        return String::new();
    }
    let end = (length as usize).min(buffer.len());
    String::from_utf16_lossy(&buffer[..end])
}
