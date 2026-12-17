use std::sync::{Arc, OnceLock, mpsc};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::RemoteDesktop::{NOTIFY_FOR_THIS_SESSION, WTSRegisterSessionNotification};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, HWND_MESSAGE, MSG,
    RegisterClassW, TranslateMessage, WM_WTSSESSION_CHANGE, WNDCLASSW, WTS_SESSION_LOCK,
};
use crate::BackendClient;

static BACKEND: OnceLock<Arc<BackendClient>> = OnceLock::new();

unsafe extern "system" fn window_proc(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if message == WM_WTSSESSION_CHANGE && wparam == WTS_SESSION_LOCK as usize {
        if let Some(backend) = BACKEND.get().cloned() {
            tauri::async_runtime::spawn(async move {
                if let Err(error) = backend.request("vault:lock".into(), vec![], "main".into()).await {
                    eprintln!("[session-lock] 无法锁定数据库: {error}");
                }
            });
        }
        return 0;
    }
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

pub fn install(backend: Arc<BackendClient>) -> Result<(), String> {
    BACKEND.set(backend).map_err(|_| "锁屏监听已启动".to_string())?;
    let (ready, result) = mpsc::sync_channel(1);
    std::thread::spawn(move || unsafe {
        let class: Vec<u16> = "AutoLoginSessionLock\0".encode_utf16().collect();
        let mut descriptor: WNDCLASSW = std::mem::zeroed();
        descriptor.lpfnWndProc = Some(window_proc);
        descriptor.lpszClassName = class.as_ptr();
        if RegisterClassW(&descriptor) == 0 {
            let _ = ready.send(Err(format!("无法注册锁屏监听窗口：{}", std::io::Error::last_os_error())));
            return;
        }
        let window = CreateWindowExW(0, class.as_ptr(), std::ptr::null(), 0, 0, 0, 0, 0,
            HWND_MESSAGE, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null());
        if window.is_null() || WTSRegisterSessionNotification(window, NOTIFY_FOR_THIS_SESSION) == 0 {
            let _ = ready.send(Err(format!("无法监听 Windows 锁屏事件：{}", std::io::Error::last_os_error())));
            return;
        }
        let _ = ready.send(Ok(()));
        let mut message: MSG = std::mem::zeroed();
        while GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    });
    result.recv().map_err(|error| format!("无法启动锁屏监听：{error}"))?
}
