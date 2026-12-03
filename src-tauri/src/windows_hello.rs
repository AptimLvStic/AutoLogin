//! Windows Hello（PIN / 人脸 / 指纹）作为数据库解锁的第二重身份确认。
//!
//! 走 `IUserConsentVerifierInterop::RequestVerificationForWindowAsync` 而不是
//! `UserConsentVerifier::RequestVerificationAsync`：只有把窗口句柄交给系统，
//! 验证对话框才会挂在本应用前面，否则在后台线程里调用会因为「不在前台」失败。

use serde_json::{Value, json};
use std::ffi::c_void;
use windows_core::RuntimeType;
use windows_future::{AsyncStatus, IAsyncInfo, IAsyncOperation};
use windows::Security::Credentials::UI::{
    UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize};
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
use windows::core::{HSTRING, IUnknown, Interface, factory};

/// WinRT 异步对象在独立线程里同步等结果：MTA 下用状态轮询即可，
/// 不需要消息泵（对话框自己的消息循环由系统负责）。
fn wait_for<T: RuntimeType + 'static>(operation: &IAsyncOperation<T>) -> windows::core::Result<T> {
    let info: IAsyncInfo = operation.cast()?;
    loop {
        if info.Status()? != AsyncStatus::Started {
            return operation.GetResults();
        }
        std::thread::sleep(std::time::Duration::from_millis(15));
    }
}

/// 每个本地窗口操作都在独立线程里跑，WinRT 要求线程先初始化 apartment。
struct ComApartment {
    initialized: bool,
}

impl ComApartment {
    fn init() -> Self {
        // MTA 足够用：这里不托管任何 UI 对象，只是发起一次系统验证。
        let initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
        Self { initialized }
    }
}

impl Drop for ComApartment {
    fn drop(&mut self) {
        if self.initialized {
            unsafe { CoUninitialize() };
        }
    }
}

fn availability_label(value: UserConsentVerifierAvailability) -> &'static str {
    if value == UserConsentVerifierAvailability::Available {
        "available"
    } else if value == UserConsentVerifierAvailability::DeviceNotPresent {
        "device-not-present"
    } else if value == UserConsentVerifierAvailability::NotConfiguredForUser {
        "not-configured"
    } else if value == UserConsentVerifierAvailability::DisabledByPolicy {
        "disabled-by-policy"
    } else if value == UserConsentVerifierAvailability::DeviceBusy {
        "device-busy"
    } else {
        "unknown"
    }
}

fn availability_message(value: UserConsentVerifierAvailability) -> &'static str {
    if value == UserConsentVerifierAvailability::Available {
        "这台电脑已经设置好 Windows Hello。"
    } else if value == UserConsentVerifierAvailability::DeviceNotPresent {
        "这台电脑没有可用的 Windows Hello 设备。"
    } else if value == UserConsentVerifierAvailability::NotConfiguredForUser {
        "这个 Windows 账户还没有设置 PIN 或 Windows Hello。请先在「设置 → 账户 → 登录选项」里设置后再回来开启。"
    } else if value == UserConsentVerifierAvailability::DisabledByPolicy {
        "Windows Hello 被系统策略禁用了。"
    } else if value == UserConsentVerifierAvailability::DeviceBusy {
        "Windows Hello 设备正忙，请稍后再试。"
    } else {
        "无法确认 Windows Hello 是否可用。"
    }
}

fn result_message(value: UserConsentVerificationResult) -> &'static str {
    if value == UserConsentVerificationResult::DeviceNotPresent {
        "这台电脑没有可用的 Windows Hello 设备。"
    } else if value == UserConsentVerificationResult::NotConfiguredForUser {
        "这个 Windows 账户还没有设置 PIN 或 Windows Hello。"
    } else if value == UserConsentVerificationResult::DisabledByPolicy {
        "Windows Hello 被系统策略禁用了。"
    } else if value == UserConsentVerificationResult::DeviceBusy {
        "Windows Hello 设备正忙，请稍后再试。"
    } else if value == UserConsentVerificationResult::RetriesExhausted {
        "验证失败次数太多，请稍后再试。"
    } else if value == UserConsentVerificationResult::Canceled {
        "已取消 Windows Hello 验证。"
    } else {
        "Windows Hello 验证没有通过。"
    }
}

pub fn status() -> Result<Value, String> {
    let _apartment = ComApartment::init();
    let operation = UserConsentVerifier::CheckAvailabilityAsync()
        .map_err(|error| format!("无法检查 Windows Hello 状态：{}", error.message()))?;
    let availability: UserConsentVerifierAvailability = wait_for(&operation)
        .map_err(|error| format!("无法检查 Windows Hello 状态：{}", error.message()))?;
    Ok(json!({
        "available": availability == UserConsentVerifierAvailability::Available,
        "state": availability_label(availability),
        "message": availability_message(availability),
    }))
}

pub fn verify(window: isize, message: &str) -> Result<Value, String> {
    let _apartment = ComApartment::init();
    let interop: IUserConsentVerifierInterop = factory::<UserConsentVerifier, IUnknown>()
        .and_then(|factory| factory.cast::<IUserConsentVerifierInterop>())
        .map_err(|error| format!("当前系统不支持 Windows Hello 验证：{}", error.message()))?;
    let text = HSTRING::from(message);
    let operation: IAsyncOperation<UserConsentVerificationResult> = unsafe {
        interop.RequestVerificationForWindowAsync(HWND(window as *mut c_void), &text)
    }
    .map_err(|error| format!("无法打开 Windows Hello 验证：{}", error.message()))?;
    let result: UserConsentVerificationResult = wait_for(&operation)
        .map_err(|error| format!("Windows Hello 验证失败：{}", error.message()))?;
    let verified = result == UserConsentVerificationResult::Verified;
    Ok(json!({
        "verified": verified,
        "state": if verified { "verified" } else { "not-verified" },
        "message": if verified { "Windows Hello 验证通过。" } else { result_message(result) },
    }))
}
