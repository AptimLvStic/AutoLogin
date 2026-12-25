use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{
    Emitter, LogicalPosition, LogicalSize, Manager, Position, Rect, RunEvent, Size, State,
    WebviewBuilder, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tokio::sync::oneshot;
use tokio::time::{Duration, timeout};

type BackendResult = Result<Value, String>;

#[cfg(windows)]
fn is_private_network_url(value: &str) -> bool {
    use std::net::IpAddr;

    let Ok(url) = tauri::Url::parse(value) else {
        return false;
    };
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    // `Url::host_str()` 对 IPv6 字面量返回带方括号的形式（如 `[fd00::10]`），
    // 先剥掉方括号再解析，否则会误落到主机名后缀判断而判成公网。
    let bare_host = host
        .strip_prefix('[')
        .and_then(|rest| rest.strip_suffix(']'))
        .unwrap_or(host.as_str());
    if let Ok(address) = bare_host.parse::<IpAddr>() {
        return match address {
            IpAddr::V4(address) => {
                address.is_private() || address.is_loopback() || address.is_link_local()
            }
            IpAddr::V6(address) => {
                address.is_loopback()
                    || (address.segments()[0] & 0xfe00) == 0xfc00
                    || (address.segments()[0] & 0xffc0) == 0xfe80
            }
        };
    }
    host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".lan")
        || host.ends_with(".internal")
        || host.ends_with(".corp")
        || host.ends_with(".home.arpa")
}

#[cfg(windows)]
mod browser_page;

#[cfg(windows)]
mod recording_hotkeys;

#[cfg(windows)]
mod session_lock;

#[cfg(windows)]
mod tls_trust;

#[cfg(windows)]
mod windows_dpapi;

mod windows_hello;
mod backend_chunks;

#[cfg(all(test, windows))]
mod tests {
    use super::{
        Path, PathBuf, REGISTERED_INSTALLERS, RegisteredInstaller, assert_open_allowed_in_roots,
        assert_within_root, canonical_open_path, clipboard_clear_if_equals,
        clipboard_read, clipboard_write, installer_nonce_from_payload,
        is_allowed_open_extension, is_installer_nonce, is_private_network_url,
        is_valid_profile_tab_id, join_profile_directory, register_user_open_root,
        fit_login_status_bounds, should_dock_login_status_left, take_registered_installer, validate_installer_path,
        verify_authenticode_signature,
    };
    use serde_json::json;

    /// 测试用可写目录：取当前测试可执行文件所在目录（cargo 可写），
    /// 避免依赖被沙箱标记为低完整性的 target/ 或用户 %TEMP%。
    fn writable_test_dir() -> PathBuf {
        let dir = std::env::current_exe()
            .expect("测试可执行文件路径")
            .parent()
            .expect("测试可执行文件所在目录")
            .to_path_buf();
        std::fs::create_dir_all(&dir).expect("create test directory");
        dir
    }

    #[test]
    fn backend_timeout_table_is_shared_with_the_frontend() {
        use super::{BACKEND_TIMEOUT_TABLE, backend_timeout};
        use std::time::Duration as StdDuration;

        assert_eq!(
            backend_timeout("login:finish-recording"),
            StdDuration::from_secs(30)
        );
        assert_eq!(
            backend_timeout("app:download-update"),
            StdDuration::from_secs(600)
        );
        assert_eq!(
            backend_timeout("data:import-csv"),
            StdDuration::from_secs(600)
        );
        assert_eq!(
            backend_timeout("vault:tab-unlock"),
            StdDuration::from_secs(600)
        );
        assert_eq!(
            backend_timeout("app:choose-data-location"),
            StdDuration::from_secs(600)
        );
        assert_eq!(
            backend_timeout("unlisted:channel"),
            StdDuration::from_secs(30)
        );
        assert!(BACKEND_TIMEOUT_TABLE.margin_ms >= 5_000);
    }

    #[test]
    fn update_installers_must_be_temp_directory_executables() {
        let target = writable_test_dir();
        let installer = target.join("autologin-installer-path-test.exe");
        std::fs::write(&installer, b"stub").expect("create temporary installer stand-in");
        let allowed_root = dunce::canonicalize(&target).expect("canonical test directory");
        assert_eq!(
            validate_installer_path(&installer, &allowed_root).expect("exe under temp root"),
            dunce::canonicalize(&installer).expect("canonical installer")
        );

        let not_executable = target.join("autologin-installer-path-test.txt");
        std::fs::write(&not_executable, b"stub").expect("create text stand-in");
        assert!(
            validate_installer_path(&not_executable, &allowed_root)
                .unwrap_err()
                .contains("必须是 .exe 文件")
        );

        // 存在但不是登记根目录下的文件：安装前必须拒绝。
        let other_root = target.join("autologin-installer-other-root");
        std::fs::create_dir_all(&other_root).expect("create alternate root");
        let other_root = dunce::canonicalize(&other_root).expect("canonical alternate root");
        assert!(
            validate_installer_path(&installer, &other_root)
                .unwrap_err()
                .contains("必须位于系统临时目录")
        );

        assert!(
            validate_installer_path(
                &PathBuf::from("Z:\\definitely-missing\\AutoLogin-setup.exe"),
                &allowed_root
            )
            .unwrap_err()
            .contains("更新安装包不存在")
        );
        let _ = std::fs::remove_file(&installer);
        let _ = std::fs::remove_file(&not_executable);
        let _ = std::fs::remove_dir(&other_root);
    }

    #[test]
    fn installer_nonce_is_required_and_consumed_once() {
        assert!(!is_installer_nonce("not-a-nonce"));
        let nonce = format!("{:064x}", 0x5eed_u64);
        assert!(is_installer_nonce(&nonce));

        // 只传路径、没有登记令牌的调用必须拒绝（渲染层不能直接塞 exe 路径）。
        assert!(
            installer_nonce_from_payload(&json!({ "path": "C:\\temp\\AutoLogin-setup.exe" }))
                .unwrap_err()
                .contains("缺少更新安装包登记令牌")
        );
        assert!(
            installer_nonce_from_payload(&json!({ "nonce": "bad" }))
                .unwrap_err()
                .contains("格式不正确")
        );

        REGISTERED_INSTALLERS
            .lock()
            .expect("更新安装包登记表锁")
            .insert(
                nonce.clone(),
                RegisteredInstaller {
                    path: PathBuf::from("C:\\temp\\AutoLogin-setup.exe"),
                    sha512: "stub".to_string(),
                    version: "1.0.0".to_string(),
                },
            );
        let registered = take_registered_installer(&nonce).expect("首次登记可消费");
        assert_eq!(registered.version, "1.0.0");
        assert!(
            take_registered_installer(&nonce).is_err(),
            "一次性 nonce 消费后必须失效"
        );
    }

    #[test]
    fn unsigned_installer_is_rejected_by_authenticode_verification() {
        let target = writable_test_dir();
        let stub = target.join("autologin-unsigned-installer-test.exe");
        std::fs::write(&stub, b"not a signed pe").expect("create unsigned stub");
        let error = verify_authenticode_signature(&stub).expect_err("未签名文件必须校验失败");
        assert!(
            error.contains("WinVerifyTrust"),
            "unexpected verification error: {error}"
        );
        let _ = std::fs::remove_file(&stub);
    }

    #[test]
    fn private_network_certificate_errors_are_limited_to_intranet_hosts() {
        for url in [
            "https://10.111.4.5:4430/login",
            "https://127.0.0.1/login",
            "https://172.16.10.4/login",
            "https://192.168.1.1/login",
            "https://[fd00::10]/login",
            "https://firewall.local/login",
        ] {
            assert!(is_private_network_url(url), "{url} should be treated as intranet");
        }

        for url in [
            "http://10.111.4.5/login",
            "https://8.8.8.8/login",
            "https://example.com/login",
            "https://company.example.com/login",
            "https://intranet/login",
        ] {
            assert!(!is_private_network_url(url), "{url} must keep strict TLS checks");
        }
    }

    #[test]
    fn open_guard_rejects_paths_outside_roots() {
        let root = writable_test_dir().join("autologin-open-guard-root");
        let outside = writable_test_dir().join("autologin-open-guard-outside.txt");
        std::fs::create_dir_all(root.join("nested")).expect("create open guard root");
        std::fs::write(root.join("export.csv"), b"a,b").expect("create csv");
        std::fs::write(root.join("export.EXE"), b"stub").expect("create exe");
        std::fs::write(&outside, b"secret").expect("create outside file");

        // 根目录内的合法文件（含 `..` 但最终仍在根内）必须放行。
        let inside = root.join("nested").join("..").join("export.csv");
        assert_eq!(
            assert_within_root(&inside, &root).expect("root 内的文件必须放行"),
            dunce::canonicalize(root.join("export.csv")).expect("canonical csv")
        );

        // `..` 一旦把路径带出根目录就必须拒绝。
        let escaped = root.join("..").join("autologin-open-guard-outside.txt");
        assert!(
            assert_within_root(&escaped, &root)
                .unwrap_err()
                .contains("路径越界")
        );

        // 真实存在、但完全在根目录之外的系统文件同样必须越界拒绝
        // （对应任务书验收：open_path("C:\\Windows\\System32\\calc.exe") 被拒绝）。
        let roots = std::slice::from_ref(&root);
        let system_calc = Path::new(r"C:\Windows\System32\calc.exe");
        if system_calc.exists() {
            assert!(assert_open_allowed_in_roots(system_calc, roots)
                .unwrap_err()
                .contains("路径越界"));
        }
        let own_exe = std::env::current_exe().expect("current exe");
        assert!(assert_open_allowed_in_roots(&own_exe, roots)
            .unwrap_err()
            .contains("路径越界"));

        // 正常导出目录与白名单文件放行；根目录内的可执行文件仍被扩展名门禁拦住。
        assert!(assert_open_allowed_in_roots(&root.join("export.csv"), roots).is_ok());
        assert!(assert_open_allowed_in_roots(&root, roots).is_ok());
        assert!(assert_open_allowed_in_roots(&root.join("export.EXE"), roots)
            .unwrap_err()
            .contains("不支持打开"));

        assert!(is_allowed_open_extension(Path::new("export.csv")));
        assert!(is_allowed_open_extension(Path::new("backup.autologin")));
        assert!(is_allowed_open_extension(Path::new("EXPORT.CSV")));
        assert!(!is_allowed_open_extension(Path::new("calc.exe")));
        assert!(!is_allowed_open_extension(Path::new("shortcut.lnk")));
        assert!(!is_allowed_open_extension(Path::new("script.js")));

        // UNC 与相对路径在 canonicalize 之前就要拒绝。
        assert!(
            canonical_open_path(Path::new(r"\\server\share\calc.exe"))
                .unwrap_err()
                .contains("不支持网络共享")
        );
        assert!(
            canonical_open_path(Path::new("relative/export.csv"))
                .unwrap_err()
                .contains("绝对路径")
        );

        // 符号链接指向根目录之外：规范化后必须越界（无创建权限时跳过）。
        let link = root.join("escape-link.txt");
        if std::os::windows::fs::symlink_file(&outside, &link).is_ok() {
            assert!(
                assert_within_root(&link, &root)
                    .unwrap_err()
                    .contains("路径越界"),
                "符号链接逃逸必须被拒绝"
            );
            let _ = std::fs::remove_file(&link);
        }

        let _ = std::fs::remove_file(root.join("export.csv"));
        let _ = std::fs::remove_file(root.join("export.EXE"));
        let _ = std::fs::remove_file(&outside);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn user_open_roots_only_accept_existing_directories() {
        let root = writable_test_dir().join("autologin-user-open-root");
        std::fs::create_dir_all(&root).expect("create user open root");
        let file = root.join("export.csv");
        std::fs::write(&file, b"a,b").expect("create csv");

        assert!(
            register_user_open_root("relative/export")
                .unwrap_err()
                .contains("绝对路径")
        );
        assert!(
            register_user_open_root(r"\\server\share")
                .unwrap_err()
                .contains("不支持网络共享")
        );
        assert!(
            register_user_open_root(file.to_str().expect("utf8 file path"))
                .unwrap_err()
                .contains("只能登记目录")
        );
        let count = register_user_open_root(root.to_str().expect("utf8 root path"))
            .expect("登记用户目录");
        assert!(count >= 1);
        let repeated = register_user_open_root(root.to_str().expect("utf8 root path"))
            .expect("重复登记用户目录");
        assert_eq!(count, repeated, "重复登记同一目录不应增长");

        let _ = std::fs::remove_file(&file);
        let _ = std::fs::remove_dir(&root);
    }

    #[test]
    fn chunked_backend_messages_are_reassembled() {
        let mut chunks = super::backend_chunks::ChunkBuffer::default();
        let first = json!({
            "type": "chunk",
            "chunkId": "chunk-1",
            "chunkIndex": 0,
            "chunkTotal": 2,
            "data": "{\"type\":\"event\","
        });
        assert!(chunks.push(&first).unwrap().is_none());
        let second = json!({
            "type": "chunk",
            "chunkId": "chunk-1",
            "chunkIndex": 1,
            "chunkTotal": 2,
            "data": "\"channel\":\"demo\",\"payload\":{\"ok\":true}}"
        });
        let assembled = chunks.push(&second).unwrap().expect("应完成重组");
        assert_eq!(assembled["channel"], "demo");
        assert_eq!(assembled["payload"]["ok"], true);
    }

    #[test]
    fn profile_directory_only_accepts_safe_tab_ids() {
        let root = writable_test_dir().join("autologin-profile-root");
        std::fs::create_dir_all(&root).expect("create profile root");

        for tab_id in ["demo", "acct-01", "a_b-C9", "0123456789abcdef0123456789abcdef"] {
            let directory = join_profile_directory(&root, tab_id).expect("合法 tabId 必须放行");
            assert!(directory.starts_with(&root));
            assert_eq!(
                directory.file_name().and_then(|name| name.to_str()),
                Some("embedded")
            );
        }

        // `..`、路径分隔符、盘符、UNC、点号与空白都不允许拼进目录名。
        for tab_id in [
            "",
            "..",
            "a/b",
            r"a\b",
            r"C:\Windows\Temp\x",
            r"\\server\share",
            "a.b",
            "x y",
        ] {
            assert!(
                join_profile_directory(&root, tab_id).is_err(),
                "{tab_id} 必须被拒绝"
            );
        }
        assert!(!is_valid_profile_tab_id(&"a".repeat(129)));
        assert!(is_valid_profile_tab_id(&"a".repeat(128)));

        let _ = std::fs::remove_dir_all(&root);
    }

    /// SEC-09：拒绝清单必须只覆盖摄像头/麦克风/定位/通知四类，其它种类不额外扩大拒绝范围。
    #[cfg(windows)]
    #[test]
    fn denied_permission_kinds_cover_media_geo_and_notifications_only() {
        use super::denied_permission_kind_name;
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CAMERA,
            COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ, COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION,
            COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
            COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION,
        };

        for (kind, name) in [
            (COREWEBVIEW2_PERMISSION_KIND_CAMERA, "camera"),
            (COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, "microphone"),
            (COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION, "geolocation"),
            (COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS, "notifications"),
        ] {
            assert_eq!(denied_permission_kind_name(kind), Some(name));
        }

        for kind in [
            COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ,
            COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION,
            COREWEBVIEW2_PERMISSION_KIND(999),
        ] {
            assert_eq!(
                denied_permission_kind_name(kind),
                None,
                "清单外权限不得被拦截"
            );
        }
    }

    #[test]
    #[ignore = "需要真实剪贴板会话；用 cargo test --lib clipboard -- --ignored 手动运行"]
    fn clipboard_roundtrip_clears_only_when_content_still_matches() {
        let secret = "AutoLogin 剪贴板测试 😀\n第二行";
        clipboard_write(secret).expect("写入剪贴板");
        assert_eq!(clipboard_read().expect("读取剪贴板"), json!(secret));

        // 三个排除格式必须真的登记在剪贴板上，否则 Win+V 仍会收集密码。
        use windows_sys::Win32::System::DataExchange::{
            IsClipboardFormatAvailable, RegisterClipboardFormatW,
        };
        for name in [
            "ExcludeClipboardContentFromMonitorProcessing",
            "CanIncludeInClipboardHistory",
            "CanUploadToCloudClipboard",
        ] {
            let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
            // SAFETY: wide 以 NUL 结尾且调用期间保持存活。
            let format = unsafe { RegisterClipboardFormatW(wide.as_ptr()) };
            assert!(format != 0, "{name} 注册失败");
            // SAFETY: 只查询格式是否存在，不打开剪贴板。
            assert!(
                unsafe { IsClipboardFormatAvailable(format) } != 0,
                "{name} 未随写入登记到剪贴板"
            );
        }

        // 用户后来复制了别的内容：30 秒清理不能误删。
        let large = format!("{}尾巴😀", "长".repeat(50_000));
        clipboard_write(&large).expect("写入超长文本");
        assert_eq!(clipboard_read().expect("读取超长文本"), json!(large));
        assert_eq!(
            clipboard_clear_if_equals("别的内容").expect("比对剪贴板"),
            json!(false)
        );
        assert_eq!(clipboard_read().expect("读取剪贴板"), json!(large));

        // 内容仍是写入值：清空。
        clipboard_write(secret).expect("重新写入剪贴板");
        assert_eq!(
            clipboard_clear_if_equals(secret).expect("清空剪贴板"),
            json!(true)
        );
        assert_eq!(clipboard_read().expect("读取已清空的剪贴板"), json!(""));
    }

    #[test]
    fn login_status_prefers_right_then_fits_inside_available_margins() {
        // 右侧能完整容纳时，即使左侧更宽也保持默认靠右。
        assert!(!should_dock_login_status_left(700, 340, 330, 330));
        // 右侧不足而左侧可完整容纳时自动靠左。
        assert!(should_dock_login_status_left(340, 120, 330, 330));
        // 两侧都不足时选择剩余空间更大的一侧。
        assert!(!should_dock_login_status_left(120, 260, 330, 330));
        assert!(should_dock_login_status_left(260, 120, 330, 330));
        // 两侧空间相同仍默认靠右。
        assert!(!should_dock_login_status_left(200, 200, 330, 330));
    }

    #[test]
    fn login_status_stays_inside_the_monitor_work_area() {
        assert_eq!(
            fit_login_status_bounds((1810, -50, 330, 1200), (0, 0, 1920, 1040)),
            (1590, 0, 330, 1040)
        );
        assert_eq!(
            fit_login_status_bounds((-2200, 710, 330, 400), (-1920, 0, 1920, 1040)),
            (-1920, 710, 330, 330)
        );
        assert_eq!(
            fit_login_status_bounds((810, 20, 330, 600), (800, 0, 240, 900)),
            (800, 20, 240, 600)
        );
        assert_eq!(
            fit_login_status_bounds((0, 230, 320, 1040), (0, 0, 1920, 1040)),
            (0, 230, 320, 810)
        );
    }
}

#[cfg(windows)]
fn install_private_network_certificate_policy(webview: &tauri::Webview) -> tauri::Result<()> {
    webview.with_webview(|platform| {
        use crate::tls_trust::{CertificateErrorDecision, decide_certificate_error_action};
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_ALWAYS_ALLOW,
            COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_DEFAULT, ICoreWebView2_14,
        };
        use webview2_com::{ServerCertificateErrorDetectedEventHandler, take_pwstr};
        use windows_core::{Interface, PWSTR};

        unsafe {
            let Ok(core) = platform.controller().CoreWebView2() else {
                return;
            };
            let Ok(core) = core.cast::<ICoreWebView2_14>() else {
                return;
            };
            let handler = ServerCertificateErrorDetectedEventHandler::create(Box::new(
                |_sender, arguments| {
                    let Some(arguments) = arguments else {
                        return Ok(());
                    };
                    let mut request_uri = PWSTR::null();
                    if arguments.RequestUri(&mut request_uri).is_err() {
                        return Ok(());
                    }
                    let request_uri = take_pwstr(request_uri);
                    let action = decide_certificate_error_action(&request_uri);
                    let native_action = match action {
                        CertificateErrorDecision::Allow => {
                            COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_ALWAYS_ALLOW
                        }
                        CertificateErrorDecision::Default => {
                            COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_DEFAULT
                        }
                    };
                    arguments.SetAction(native_action)?;
                    Ok(())
                },
            ));
            let mut token = 0;
            let _ = core.add_ServerCertificateErrorDetected(&handler, &mut token);
        }
    })
}

/// 用系统默认浏览器打开 http/https 链接（应用内的新窗口一律取消）。
#[cfg(windows)]
fn open_url_in_system_browser(url: &str) -> Result<(), String> {
    use std::{ffi::c_void, ptr::null_mut};

    if url.is_empty() {
        return Ok(());
    }
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("只允许打开 http 或 https 链接".to_string());
    }

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *mut c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show_command: i32,
        ) -> *mut c_void;
    }

    let operation: Vec<u16> = "open\0".encode_utf16().collect();
    let file: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            operation.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    let result_code = result as isize;
    if result_code <= 32 {
        return Err(format!("无法打开系统浏览器（错误码 {result_code}）"));
    }
    Ok(())
}

/// 被拒绝的权限种类 → 可读名称；不在拒绝清单内返回 `None`，继续走 WebView2 默认行为。
///
/// 单测覆盖四类命中与其它种类放行（见 `tests` 模块）。
#[cfg(windows)]
fn denied_permission_kind_name(
    kind: webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PERMISSION_KIND,
) -> Option<&'static str> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION,
        COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
    };
    if kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA {
        return Some("camera");
    }
    if kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
        return Some("microphone");
    }
    if kind == COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION {
        return Some("geolocation");
    }
    if kind == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS {
        return Some("notifications");
    }
    None
}

/// 摄像头、麦克风、定位、通知四类权限请求默认拒绝；其它种类保持 WebView2 默认行为。
///
/// 主窗口与内嵌子 webview 共用，`context` 用于在拒绝日志里区分来源（如 `embedded:<tabId>`）。
#[cfg(windows)]
fn install_permission_deny_policy(
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    context: &str,
) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_STATE_DENY,
    };
    use webview2_com::PermissionRequestedEventHandler;

    let context = context.to_string();
    let permission_handler =
        PermissionRequestedEventHandler::create(Box::new(move |_sender, arguments| {
            let Some(arguments) = arguments else {
                return Ok(());
            };
            unsafe {
                let mut kind = COREWEBVIEW2_PERMISSION_KIND(0);
                if arguments.PermissionKind(&mut kind).is_err() {
                    return Ok(());
                }
                if let Some(denied) = denied_permission_kind_name(kind) {
                    eprintln!("已拒绝 {context} 的 {denied} 权限请求");
                    arguments.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                }
            }
            Ok(())
        }));
    let mut permission_token = 0;
    let _ = unsafe { core.add_PermissionRequested(&permission_handler, &mut permission_token) };
}

/// 新窗口策略：`window.open`/`target=_blank` 先取消应用内新窗口，http/https 外链交系统浏览器。
#[cfg(windows)]
fn install_new_window_policy(
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    context: &str,
) {
    use webview2_com::NewWindowRequestedEventHandler;
    use webview2_com::take_pwstr;
    use windows_core::PWSTR;

    let context = context.to_string();
    let new_window_handler =
        NewWindowRequestedEventHandler::create(Box::new(move |_sender, arguments| {
            let Some(arguments) = arguments else {
                return Ok(());
            };
            let mut uri = PWSTR::null();
            unsafe {
                let target = match arguments.Uri(&mut uri) {
                    Ok(()) => take_pwstr(uri),
                    Err(_) => String::new(),
                };
                // 先取消应用内新窗口，再把 http/https 外链交给系统浏览器。
                arguments.SetHandled(true)?;
                if let Err(error) = open_url_in_system_browser(&target) {
                    eprintln!("{context} 打开外部链接失败：{error}");
                }
            }
            Ok(())
        }));
    let mut new_window_token = 0;
    let _ = unsafe { core.add_NewWindowRequested(&new_window_handler, &mut new_window_token) };
}

/// 主窗口运行时策略 = 权限拒绝 + 新窗口接管。
///
/// 内嵌子 webview 只复用权限部分：它的新窗口已由 `WebviewBuilder::on_new_window` 拒绝并
/// 上报渲染层，继续交给系统浏览器会改变内嵌自动化行为。
#[cfg(windows)]
fn apply_webview_runtime_policies(
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    context: &str,
) {
    install_permission_deny_policy(core, context);
    install_new_window_policy(core, context);
}

/// 主窗口兜底策略：`window.open`/`target=_blank` 不产生新窗口（外链交给系统浏览器），
/// 摄像头、麦克风、定位、通知等权限请求默认拒绝。
#[cfg(windows)]
fn install_main_webview_policies(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|platform| unsafe {
        if let Ok(core) = platform.controller().CoreWebView2() {
            apply_webview_runtime_policies(&core, "main");
        }
    })
}

/// 把界面缩放真正应用到主 WebView2（渲染层的 `webContents.setZoomFactor` 走这里）。
fn apply_main_webview_zoom(app: &tauri::AppHandle, factor: f64) -> Result<(), String> {
    if !factor.is_finite() || !(0.3..=5.0).contains(&factor) {
        return Err("缩放比例超出允许范围".to_string());
    }
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    window
        .set_zoom(factor)
        .map_err(|error| format!("无法设置界面缩放：{error}"))
}

fn simplified_path(path: PathBuf) -> PathBuf {
    dunce::simplified(&path).to_path_buf()
}

/// Windows 作业对象句柄：随进程退出关闭时，系统会终止作业内的整棵进程树。
#[cfg(windows)]
struct JobHandle(isize);

#[cfg(windows)]
impl Drop for JobHandle {
    fn drop(&mut self) {
        use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
        if self.0 != 0 {
            unsafe {
                let _ = CloseHandle(self.0 as HANDLE);
            }
        }
    }
}

/// 把本地服务进程加入「句柄关闭即终止整棵树」的作业对象。
/// 这样即使 AutoLogin 被强制结束，node 以及它启动的浏览器/OCR 子进程也不会在
/// 任务管理器里留下后台驻留。
#[cfg(windows)]
fn assign_process_tree_job(child: &Child) -> Result<JobHandle, String> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return Err("无法创建进程作业对象".to_string());
        }
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let configured = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if configured == 0 {
            let _ = CloseHandle(job);
            return Err("无法设置作业对象限制".to_string());
        }
        if AssignProcessToJobObject(job, child.as_raw_handle() as HANDLE) == 0 {
            let _ = CloseHandle(job);
            return Err("无法将本地服务加入作业对象".to_string());
        }
        Ok(JobHandle(job as isize))
    }
}

struct BackendClient {
    stdin: Arc<Mutex<ChildStdin>>,
    child: Mutex<Child>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<BackendResult>>>>,
    next_id: AtomicU64,
    request_slots: tokio::sync::Semaphore,
    /// 兜底清理：句柄关闭时由 Windows 终止 node 及其子进程。
    #[cfg(windows)]
    _job: Option<JobHandle>,
}

impl BackendClient {
    fn start(app: tauri::AppHandle) -> Result<Self, String> {
        let (node_path, script_path, resource_root) = backend_paths(&app)?;
        let default_user_data_dir = simplified_path(
            app.path()
                .data_dir()
                .map_err(|error| format!("无法读取应用数据目录：{error}"))?
                .join("AutoLogin"),
        );
        let user_data_dir = if cfg!(debug_assertions) {
            std::env::var_os("AUTOLOGIN_USER_DATA_DIR")
                .map(PathBuf::from)
                .map(simplified_path)
                .unwrap_or_else(|| default_user_data_dir.clone())
        } else {
            default_user_data_dir
        };
        let pointer_dir = if cfg!(debug_assertions) {
            std::env::var_os("AUTOLOGIN_DATA_LOCATION_POINTER_DIR")
                .map(PathBuf::from)
                .map(simplified_path)
                .unwrap_or_else(|| user_data_dir.clone())
        } else {
            user_data_dir.clone()
        };
        let executable = simplified_path(
            std::env::current_exe()
                .map_err(|error| format!("无法读取应用可执行文件路径：{error}"))?,
        );
        let app_version = app.package_info().version.to_string();

        let mut command = Command::new(&node_path);
        command
            .arg(&script_path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env("AUTOLOGIN_RESOURCE_DIR", &resource_root)
            .env("AUTOLOGIN_APP_VERSION", app_version)
            .env(
                "AUTOLOGIN_IS_PACKAGED",
                if cfg!(debug_assertions) { "0" } else { "1" },
            )
            .env("AUTOLOGIN_EXE_PATH", executable)
            .env("AUTOLOGIN_USER_DATA_DIR", &user_data_dir)
            .env("AUTOLOGIN_DATA_LOCATION_POINTER_DIR", &pointer_dir)
            .env(
                "AUTOLOGIN_REPOSITORY_URL",
                std::env::var("AUTOLOGIN_REPOSITORY_URL")
                    .unwrap_or_else(|_| "https://github.com/AptimLvStic/AutoLogin".into()),
            )
            .env(
                "AUTOLOGIN_UPDATE_OWNER",
                std::env::var("AUTOLOGIN_UPDATE_OWNER").unwrap_or_else(|_| "AptimLvStic".into()),
            )
            .env(
                "AUTOLOGIN_UPDATE_REPO",
                std::env::var("AUTOLOGIN_UPDATE_REPO").unwrap_or_else(|_| "AutoLogin".into()),
            );

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = command
            .spawn()
            .map_err(|error| format!("无法启动本地服务：{error}"))?;
        #[cfg(windows)]
        let job = match assign_process_tree_job(&child) {
            Ok(job) => Some(job),
            Err(error) => {
                eprintln!("[local-service] 子进程树清理不可用：{error}");
                None
            }
        };
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "本地服务输入通道不可用".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "本地服务输出通道不可用".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "本地服务错误通道不可用".to_string())?;
        let pending = Arc::new(Mutex::new(
            HashMap::<u64, oneshot::Sender<BackendResult>>::new(),
        ));
        let stdin = Arc::new(Mutex::new(stdin));

        let response_pending = Arc::clone(&pending);
        let response_app = app.clone();
        let response_stdin = Arc::clone(&stdin);
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut chunked = backend_chunks::ChunkBuffer::default();
            loop {
                const MAX_LINE_BYTES: u64 = 2 * 1024 * 1024;
                let mut bytes = Vec::new();
                let read = reader.by_ref().take(MAX_LINE_BYTES + 1).read_until(b'\n', &mut bytes);
                let Ok(read) = read else { break };
                if read == 0 { break; }
                if read as u64 > MAX_LINE_BYTES {
                    fail_pending(&response_pending, "本地服务消息行超过允许大小");
                    break;
                }
                let Ok(line) = String::from_utf8(bytes) else { break };
                let Ok(message) = serde_json::from_str::<Value>(&line) else {
                    eprintln!("[local-service] {line}");
                    continue;
                };
                if message.get("type").and_then(Value::as_str) == Some("chunk") {
                    match chunked.push(&message) {
                        Ok(Some(assembled)) => handle_backend_message(&response_app, &response_pending, &response_stdin, assembled),
                        Ok(None) => {},
                        Err(error) => { fail_pending(&response_pending, &error); break; }
                    }
                    continue;
                }
                handle_backend_message(
                    &response_app,
                    &response_pending,
                    &response_stdin,
                    message,
                );
            }
            fail_pending(&response_pending, "本地服务已退出，请重新启动应用");
        });

        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines().map_while(Result::ok) {
                eprintln!("[local-service] {line}");
            }
        });

        Ok(Self {
            stdin,
            child: Mutex::new(child),
            pending,
            next_id: AtomicU64::new(1),
            request_slots: tokio::sync::Semaphore::new(32),
            #[cfg(windows)]
            _job: job,
        })
    }

    async fn request(
        &self,
        channel: String,
        args: Vec<Value>,
        sender_label: String,
    ) -> BackendResult {
        // 系统锁屏必须及时锁库，不能被普通请求的背压挡住。
        let _permit = if channel == "vault:lock" {
            None
        } else {
            Some(self.request_slots.acquire().await.map_err(|_| "本地服务不可用".to_string())?)
        };
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = oneshot::channel();
        self.pending
            .lock()
            .map_err(|_| "本地服务请求状态不可用".to_string())?
            .insert(id, sender);

        let payload = json!({
            "id": id,
            "type": "call",
            "channel": channel,
            "args": args,
            "senderLabel": sender_label
        });
        let serialized = match backend_chunks::serialize_bounded(&payload) {
            Ok(serialized) => serialized,
            Err(error) => {
                if let Ok(mut pending) = self.pending.lock() { pending.remove(&id); }
                return Err(error);
            }
        };
        {
            let mut stdin = self
                .stdin
                .lock()
                .map_err(|_| "本地服务输入通道不可用".to_string())?;
            stdin.write_all(&serialized).and_then(|_| stdin.write_all(b"\n"))
                .and_then(|_| stdin.flush())
                .map_err(|error| {
                    eprintln!("[local-service] write failed: {error}");
                    if let Ok(mut pending) = self.pending.lock() {
                        pending.remove(&id);
                    }
                    "本地服务连接已断开，请重新启动应用".to_string()
                })?;
        }

        let wait_for = backend_timeout(&channel);
        match timeout(wait_for, receiver).await {
            Ok(result) => {
                result.map_err(|_| "本地服务响应通道已关闭".to_string())?
            }
            Err(_) => {
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&id);
                }
                Err(format!(
                    "本地操作超时（{} 秒），请重试或重新启动应用",
                    wait_for.as_secs()
                ))
            }
        }
    }

    fn shutdown(&self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for BackendClient {
    fn drop(&mut self) {
        // 兜底：即使走了非正常退出路径，也不能把本地服务进程留在后台。
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

struct BackendState(Arc<BackendClient>);

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackendTimeoutTable {
    /// 前端在 Rust 截止时间之上额外等待的余量；由 Node 侧 timeouts.ts 使用。
    #[allow(dead_code)]
    margin_ms: u64,
    default_ms: u64,
    channels: HashMap<String, u64>,
    prefixes: HashMap<String, u64>,
}

/// 超时表的唯一数据源是 `src/shared/timeouts.json`，Node 与 Rust 都读这一份，
/// 不允许任何一侧再手写超时数字。
static BACKEND_TIMEOUT_TABLE: LazyLock<BackendTimeoutTable> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/shared/timeouts.json"))
        .expect("src/shared/timeouts.json 必须是合法的超时表")
});

fn backend_timeout(channel: &str) -> Duration {
    let table = &*BACKEND_TIMEOUT_TABLE;
    let milliseconds = table
        .channels
        .get(channel)
        .copied()
        .or_else(|| {
            table
                .prefixes
                .iter()
                .find(|(prefix, _)| channel.contains(prefix.as_str()))
                .map(|(_, milliseconds)| *milliseconds)
        })
        .unwrap_or(table.default_ms);
    Duration::from_millis(milliseconds)
}

fn backend_paths(app: &tauri::AppHandle) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    if cfg!(debug_assertions) {
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let project_root = manifest
            .parent()
            .ok_or_else(|| "无法定位 AutoLogin 项目目录".to_string())?;
        return Ok((
            simplified_path(manifest.join("resources/bin/node.exe")),
            simplified_path(project_root.join("dist-backend/backend.cjs")),
            simplified_path(project_root.join("resources")),
        ));
    }

    let resource_root = simplified_path(
        app.path()
            .resource_dir()
            .map_err(|error| format!("无法读取应用资源目录：{error}"))?,
    );
    Ok((
        resource_root.join("bin/node.exe"),
        resource_root.join("backend/backend.cjs"),
        resource_root,
    ))
}

/// .autologin 的文件图标用单独的数据库角色图，不再复用 exe 的软件图标。
/// 安装器把文件关联注册到 exe 上，所以启动时把 DefaultIcon 改指到随包安装的 icon-database.ico。
#[cfg(windows)]
fn register_database_file_icon(app: &tauri::AppHandle) {
    use std::os::windows::process::CommandExt;

    let Ok(resource_dir) = app.path().resource_dir() else {
        return;
    };
    let icon = resource_dir.join("icon-database.ico");
    if !icon.exists() {
        return;
    }
    let value = format!("{},0", simplified_path(icon).display());
    let _ = std::process::Command::new("reg.exe")
        .args([
            "add",
            "HKCU\\Software\\Classes\\AutoLoginVault\\DefaultIcon",
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            &value,
            "/f",
        ])
        .creation_flags(0x0800_0000)
        .status();

    // 让已经打开的资源管理器立刻换图标，不用重启。
    unsafe {
        use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
        SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, std::ptr::null(), std::ptr::null());
    }
}

fn handle_backend_message(
    app: &tauri::AppHandle,
    pending: &Arc<Mutex<HashMap<u64, oneshot::Sender<BackendResult>>>>,
    stdin: &Arc<Mutex<ChildStdin>>,
    message: Value,
) {
    if message.get("type").and_then(Value::as_str) == Some("event") {
        let channel = message
            .get("channel")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let payload = message.get("payload").cloned().unwrap_or(Value::Null);
        let _ = app.emit(
            "autologin://backend-event",
            json!({ "channel": channel, "payload": payload }),
        );
        return;
    }

    if message.get("type").and_then(Value::as_str) == Some("control") {
        handle_backend_control(app, stdin, &message);
        return;
    }

    let Some(id) = message.get("id").and_then(Value::as_u64) else {
        return;
    };
    let Some(sender) = pending.lock().ok().and_then(|mut map| map.remove(&id)) else {
        return;
    };
    let result = if message.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        Ok(message.get("result").cloned().unwrap_or(Value::Null))
    } else {
        Err(message
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("本地服务操作失败")
            .to_string())
    };
    let _ = sender.send(result);
}

fn write_backend_message(stdin: &Arc<Mutex<ChildStdin>>, message: &Value) {
    let serialized = backend_chunks::serialize_bounded(message).or_else(|error| {
        let request_id = message.get("requestId").cloned().unwrap_or(Value::Null);
        backend_chunks::serialize_bounded(&json!({"type": "native-response", "requestId": request_id, "ok": false, "error": error}))
    });
    let Ok(serialized) = serialized else { return };
    if let Ok(mut stdin) = stdin.lock() {
        let _ = stdin.write_all(&serialized).and_then(|_| stdin.write_all(b"\n"));
        let _ = stdin.flush();
    }
}

fn dpapi_protect(payload: &Value) -> BackendResult {
    #[cfg(windows)]
    {
        windows_dpapi::protect_payload(payload)
    }
    #[cfg(not(windows))]
    {
        let _ = payload;
        Err("当前系统不支持 Windows DPAPI".to_string())
    }
}

fn dpapi_unprotect(payload: &Value) -> BackendResult {
    #[cfg(windows)]
    {
        windows_dpapi::unprotect_payload(payload)
    }
    #[cfg(not(windows))]
    {
        let _ = payload;
        Err("当前系统不支持 Windows DPAPI".to_string())
    }
}

fn windows_hello_status() -> BackendResult {
    #[cfg(windows)]
    {
        windows_hello::status()
    }
    #[cfg(not(windows))]
    {
        Ok(json!({
            "available": false,
            "state": "unsupported",
            "message": "当前系统不支持 Windows Hello。"
        }))
    }
}

fn windows_hello_verify(app: &tauri::AppHandle, payload: &Value) -> BackendResult {
    #[cfg(windows)]
    {
        let message = payload
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("确认你的身份");
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "主窗口不可用，无法发起 Windows Hello 验证".to_string())?;
        let handle = window.hwnd().map_err(|error| error.to_string())?;
        windows_hello::verify(handle.0 as isize, message)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, payload);
        Err("当前系统不支持 Windows Hello".to_string())
    }
}

#[cfg(windows)]
fn wide_string(pointer: windows_sys::core::PWSTR) -> Option<String> {
    if pointer.is_null() {
        return None;
    }
    let mut length = 0usize;
    // SAFETY: WinHTTP 返回以 NUL 结尾的 PWSTR；调用方在本函数返回后用 GlobalFree 释放。
    unsafe {
        while *pointer.add(length) != 0 {
            length += 1;
        }
        if length == 0 {
            return None;
        }
        Some(String::from_utf16_lossy(std::slice::from_raw_parts(
            pointer, length,
        )))
    }
}

#[cfg(windows)]
fn read_system_proxy_config() -> BackendResult {
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::Networking::WinHttp::{
        WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WinHttpGetIEProxyConfigForCurrentUser,
    };
    use windows_sys::Win32::System::Registry::{
        HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ, RegGetValueW,
    };

    const INTERNET_SETTINGS: &str =
        "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

    fn registry_string(name: &str) -> Option<String> {
        let subkey: Vec<u16> = INTERNET_SETTINGS
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let value: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        let mut buffer = [0u16; 2048];
        let mut size = (buffer.len() * std::mem::size_of::<u16>()) as u32;
        // SAFETY: 传入的缓冲区与 size 一致，RegGetValueW 只写入该缓冲区。
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                value.as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                buffer.as_mut_ptr().cast(),
                &mut size,
            )
        };
        if status != 0 {
            return None;
        }
        let length = (size as usize / std::mem::size_of::<u16>()).saturating_sub(1);
        let text = String::from_utf16_lossy(&buffer[..length.min(buffer.len())]);
        if text.trim().is_empty() {
            None
        } else {
            Some(text)
        }
    }

    fn registry_proxy_enabled() -> bool {
        let subkey: Vec<u16> = INTERNET_SETTINGS
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let value: Vec<u16> = "ProxyEnable"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let mut enabled: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        // SAFETY: enabled 是 u32，size 与 DWORD 一致。
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                value.as_ptr(),
                RRF_RT_REG_DWORD,
                std::ptr::null_mut(),
                (&mut enabled as *mut u32).cast(),
                &mut size,
            )
        };
        status == 0 && enabled != 0
    }

    let mut config = WINHTTP_CURRENT_USER_IE_PROXY_CONFIG::default();
    // SAFETY: 传入有效的栈上结构体指针；成功时其中的字符串由 API 分配，下面统一释放。
    let available = unsafe { WinHttpGetIEProxyConfigForCurrentUser(&mut config) != 0 };
    let mut auto_detect = available && config.fAutoDetect != 0;
    let mut auto_config_url = if available {
        wide_string(config.lpszAutoConfigUrl)
    } else {
        None
    };
    let mut proxy = if available {
        wide_string(config.lpszProxy)
    } else {
        None
    };
    if available {
        // SAFETY: 只释放 API 实际返回的非空指针，且每个指针只释放一次。
        unsafe {
            if !config.lpszAutoConfigUrl.is_null() {
                GlobalFree(config.lpszAutoConfigUrl.cast());
            }
            if !config.lpszProxy.is_null() {
                GlobalFree(config.lpszProxy.cast());
            }
            if !config.lpszProxyBypass.is_null() {
                GlobalFree(config.lpszProxyBypass.cast());
            }
        }
    }
    // WinHTTP 没给出结果时退回注册表直读；两条路径都不启动外部进程。
    if proxy.is_none() && auto_config_url.is_none() {
        if registry_proxy_enabled() {
            proxy = registry_string("ProxyServer");
        }
        if proxy.is_none() {
            auto_config_url = registry_string("AutoConfigURL");
            if auto_config_url.is_some() {
                auto_detect = true;
            }
        }
    }
    Ok(json!({
        "proxy": proxy,
        "autoConfigUrl": auto_config_url,
        "autodetect": auto_detect,
    }))
}

#[cfg(not(windows))]
fn read_system_proxy_config() -> BackendResult {
    Err("当前系统不支持读取系统代理".to_string())
}

/// 打开剪贴板；被其他程序短暂占用时重试 3 次，仍失败才报错。
#[cfg(windows)]
fn open_clipboard_with_retry() -> Result<(), String> {
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::System::DataExchange::OpenClipboard;

    let mut last_error = 0u32;
    for attempt in 0..3 {
        // SAFETY: 传入 NULL 表示把剪贴板所有权交给当前任务；失败说明窗口正被占用。
        if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
            return Ok(());
        }
        last_error = unsafe { GetLastError() };
        if attempt < 2 {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }
    Err(format!(
        "剪贴板被其他程序占用（错误码 {last_error}），请稍后重试"
    ))
}

/// 注册三个排除格式，让密码不会进入 Win+V 历史、云剪贴板或跨设备同步。
#[cfg(windows)]
fn set_clipboard_exclusion_formats() {
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::System::DataExchange::{RegisterClipboardFormatW, SetClipboardData};
    use windows_sys::Win32::System::Memory::{
        GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock,
    };

    fn format_id(name: &str) -> u32 {
        let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: wide 以 NUL 结尾，调用期间保持存活。
        unsafe { RegisterClipboardFormatW(wide.as_ptr()) }
    }

    let exclude = format_id("ExcludeClipboardContentFromMonitorProcessing");
    if exclude != 0 {
        // SAFETY: 空 hMem 表示该格式存在但没有数据，正是排除剪贴板监视处理所需的标记。
        unsafe { SetClipboardData(exclude, std::ptr::null_mut()) };
    }

    for name in ["CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"] {
        let format = format_id(name);
        if format == 0 {
            continue;
        }
        // SAFETY: 申请 4 字节可移动内存存放 DWORD 0；SetClipboardData 成功后所有权交给系统。
        unsafe {
            let handle = GlobalAlloc(GMEM_MOVEABLE, std::mem::size_of::<u32>());
            if handle.is_null() {
                continue;
            }
            let pointer = GlobalLock(handle);
            if pointer.is_null() {
                GlobalFree(handle);
                continue;
            }
            *(pointer as *mut u32) = 0;
            GlobalUnlock(handle);
            if SetClipboardData(format, handle).is_null() {
                GlobalFree(handle);
            }
        }
    }
}

/// 写入 CF_UNICODETEXT，并附带三个排除格式；比对/清理由调用方在原生侧完成。
#[cfg(windows)]
fn clipboard_write(text: &str) -> BackendResult {
    use windows_sys::Win32::Foundation::{GetLastError, GlobalFree};
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, SetClipboardData};
    use windows_sys::Win32::System::Memory::{
        GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock,
    };
    use windows_sys::Win32::System::Ole::CF_UNICODETEXT;

    open_clipboard_with_retry()?;
    let units: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes = units.len() * std::mem::size_of::<u16>();
    let result = (|| -> Result<(), String> {
        // SAFETY: 剪贴板已由当前任务打开；EmptyClipboard 会清空旧内容并释放其内存。
        if unsafe { EmptyClipboard() } == 0 {
            let error = unsafe { GetLastError() };
            return Err(format!("清空剪贴板失败（错误码 {error}）"));
        }
        // SAFETY: 申请 bytes 大小的可移动内存并拷贝完整的 UTF-16（含结尾 NUL）。
        unsafe {
            let handle = GlobalAlloc(GMEM_MOVEABLE, bytes);
            if handle.is_null() {
                return Err("为剪贴板分配内存失败".to_string());
            }
            let pointer = GlobalLock(handle);
            if pointer.is_null() {
                GlobalFree(handle);
                return Err("锁定剪贴板内存失败".to_string());
            }
            std::ptr::copy_nonoverlapping(units.as_ptr().cast::<u8>(), pointer.cast::<u8>(), bytes);
            GlobalUnlock(handle);
            // SAFETY: SetClipboardData 成功后剪贴板接管 handle；失败时由我们释放。
            if SetClipboardData(u32::from(CF_UNICODETEXT), handle).is_null() {
                let error = GetLastError();
                GlobalFree(handle);
                return Err(format!("写入剪贴板失败（错误码 {error}）"));
            }
        }
        set_clipboard_exclusion_formats();
        Ok(())
    })();
    // SAFETY: 与 open_clipboard_with_retry 成对关闭，所有路径都必须执行。
    unsafe { CloseClipboard() };
    result.map(|_| Value::Null)
}

#[cfg(not(windows))]
fn clipboard_write(_text: &str) -> BackendResult {
    Err("当前系统不支持剪贴板".to_string())
}

/// 读取当前 CF_UNICODETEXT；调用方必须已经打开剪贴板。
#[cfg(windows)]
fn read_open_clipboard_text() -> Result<Option<String>, String> {
    use windows_sys::Win32::System::DataExchange::{GetClipboardData, IsClipboardFormatAvailable};
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    use windows_sys::Win32::System::Ole::CF_UNICODETEXT;

    let format = u32::from(CF_UNICODETEXT);
    // SAFETY: 剪贴板已打开，查询、锁定、读取与解锁都只在本函数内成对进行。
    unsafe {
        if IsClipboardFormatAvailable(format) == 0 {
            return Ok(None);
        }
        let handle = GetClipboardData(format);
        if handle.is_null() {
            return Ok(None);
        }
        let pointer = GlobalLock(handle);
        if pointer.is_null() {
            return Err("锁定剪贴板内容失败".to_string());
        }
        let length = GlobalSize(handle) / std::mem::size_of::<u16>();
        let mut units = Vec::with_capacity(length.min(1_048_576));
        for index in 0..length {
            let unit = *(pointer as *const u16).add(index);
            if unit == 0 {
                break;
            }
            units.push(unit);
        }
        GlobalUnlock(handle);
        Ok(Some(String::from_utf16_lossy(&units)))
    }
}

#[cfg(windows)]
fn clipboard_read() -> BackendResult {
    use windows_sys::Win32::System::DataExchange::CloseClipboard;

    open_clipboard_with_retry()?;
    let result = read_open_clipboard_text();
    // SAFETY: 与 open_clipboard_with_retry 成对关闭。
    unsafe { CloseClipboard() };
    result.map(|text| json!(text.unwrap_or_default()))
}

#[cfg(not(windows))]
fn clipboard_read() -> BackendResult {
    Err("当前系统不支持剪贴板".to_string())
}

/// 只有剪贴板内容仍等于本次写入值时才清空，避免误删用户后来复制的内容。
#[cfg(windows)]
fn clipboard_clear_if_equals(expected: &str) -> BackendResult {
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard};

    open_clipboard_with_retry()?;
    let result = (|| -> Result<bool, String> {
        let current = read_open_clipboard_text()?;
        if current.as_deref() != Some(expected) {
            return Ok(false);
        }
        // SAFETY: 剪贴板已打开，且内容刚比对过仍是本次写入值。
        if unsafe { EmptyClipboard() } == 0 {
            let error = unsafe { GetLastError() };
            return Err(format!("清空剪贴板失败（错误码 {error}）"));
        }
        Ok(true)
    })();
    // SAFETY: 与 open_clipboard_with_retry 成对关闭，所有路径都必须执行。
    unsafe { CloseClipboard() };
    result.map(|cleared| json!(cleared))
}

#[cfg(not(windows))]
fn clipboard_clear_if_equals(_expected: &str) -> BackendResult {
    Err("当前系统不支持剪贴板".to_string())
}

fn handle_backend_control(
    app: &tauri::AppHandle,
    stdin: &Arc<Mutex<ChildStdin>>,
    message: &Value,
) {
    let action = message
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if let Some(request_id) = message.get("requestId").and_then(Value::as_u64) {
        let payload = message.get("payload").cloned().unwrap_or(Value::Null);
        let app = app.clone();
        let stdin = Arc::clone(stdin);
        let action = action.to_string();
        std::thread::spawn(move || {
            let result = match action.as_str() {
                // These functions dispatch their native window operations to
                // the main thread internally. Wrapping them in
                // run_on_main_thread would make the dispatch wait on the same
                // blocked event loop.
                "embedded-browser-open" => open_embedded_browser(&app, &payload),
                "embedded-browser-control" => control_embedded_browser(&app, &payload),
                "browser-page" => {
                    #[cfg(windows)]
                    {
                        Ok(browser_page::foreground_page().unwrap_or(Value::Null))
                    }
                    #[cfg(not(windows))]
                    {
                        Ok(Value::Null)
                    }
                }
                "open-path" => payload
                    .get("path")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "缺少文件路径".to_string())
                    .and_then(|path| {
                        open_guarded_path(&app, path)
                    })
                    .map(|_| Value::Null),
                "reveal-path" => payload
                    .get("path")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "缺少文件路径".to_string())
                    .and_then(|path| reveal_path(path.to_string()))
                    .map(|_| Value::Null),
                "install-update" => install_update(&app, Some(&payload)),
                "forget-update-installer" => installer_nonce_from_payload(&payload)
                    .and_then(|nonce| take_registered_installer(&nonce))
                    .map(|_| json!(true)),
                "register-update-installer" => register_update_installer(Some(&payload)),
                // PERF-03：系统代理改由原生 API 读取，避免每个请求 spawn 两次 reg.exe。
                "read-system-proxy" => read_system_proxy_config(),
                // SEC-07 + PERF-04：剪贴板改原生实现，带上排除历史/云同步的格式；
                // 30 秒后的清理只在内容仍等于写入值时才执行。
                "clipboard-write" => payload
                    .get("text")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "缺少剪贴板文本".to_string())
                    .and_then(clipboard_write),
                "clipboard-read" => clipboard_read(),
                "clipboard-clear-if-equals" => payload
                    .get("text")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "缺少剪贴板文本".to_string())
                    .and_then(clipboard_clear_if_equals),
                // 统一账号用 DPAPI 落盘：加密与解密都在 Rust 这边做，
                // 渲染层与主进程都拿不到 DPAPI 的句柄。
                "dpapi-protect" => dpapi_protect(&payload),
                "dpapi-unprotect" => dpapi_unprotect(&payload),
                "windows-hello-status" => windows_hello_status(),
                "windows-hello-verify" => windows_hello_verify(&app, &payload),
                // 主进程在解锁与设置变更后整体下发证书信任表，避免把内网自签证书
                // 的处理权留在渲染层。
                "set-trusted-spki" => {
                    #[cfg(windows)]
                    {
                        tls_trust::set_trusted_spki(Some(&payload))
                            .map(|count| json!({ "count": count }))
                    }
                    #[cfg(not(windows))]
                    {
                        Err("当前系统不支持设置证书信任列表".to_string())
                    }
                }
                // 主进程把用户亲自选择的目录（导出目录、数据/备份/录制目录）登记给
                // 打开守卫；只有主进程知道哪些目录是用户自己选的，导入数据不能冒充。
                "register-open-root" => payload
                    .get("path")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "缺少目录路径".to_string())
                    .and_then(register_user_open_root)
                    .map(|count| json!({ "count": count })),
                // BUG-02：页面配置根目录同样由主进程登记，渲染层只能传 tabId。
                "register-profile-root" => payload
                    .get("path")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "缺少目录路径".to_string())
                    .and_then(register_user_profile_root)
                    .map(|count| json!({ "count": count })),
                // SEC-09：界面缩放真正下发到主 WebView2，不再由渲染层假装生效。
                "set-main-webview-zoom" => payload
                    .get("factor")
                    .and_then(Value::as_f64)
                    .ok_or_else(|| "缺少缩放比例".to_string())
                    .and_then(|factor| apply_main_webview_zoom(&app, factor))
                    .map(|_| Value::Null),
                _ => Err(format!("未知的本地窗口操作：{action}")),
            };
            let response = match result {
                Ok(value) => json!({
                    "type": "native-response",
                    "requestId": request_id,
                    "ok": true,
                    "result": value
                }),
                Err(error) => json!({
                    "type": "native-response",
                    "requestId": request_id,
                    "ok": false,
                    "error": error
                }),
            };
            write_backend_message(&stdin, &response);
        });
        return;
    }
    match action {
        "exit" => exit_app(app),
        "relaunch" => {
            if let Ok(executable) = std::env::current_exe() {
                let _ = Command::new(executable).spawn();
            }
            exit_app(app);
        }
        "focus-window" | "restore-window" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        "install-update" => {
            if let Err(error) = install_update(app, message.get("payload")) {
                eprintln!("{error}");
            }
        }
        _ => {}
    }
}

/// 主进程流式下载并通过 SHA-512 校验后登记的一次性安装包。
struct RegisteredInstaller {
    path: PathBuf,
    sha512: String,
    version: String,
}

/// `nonce -> 安装包` 登记表。安装动作只能消费登记过的条目，
/// 因此渲染层或其它调用方无法把任意 exe 路径交给 `install_update`。
static REGISTERED_INSTALLERS: LazyLock<Mutex<HashMap<String, RegisteredInstaller>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn is_installer_nonce(value: &str) -> bool {
    (32..=128).contains(&value.len())
        && value
            .chars()
            .all(|character| character.is_ascii_hexdigit())
}

fn installer_nonce_from_payload(payload: &Value) -> Result<String, String> {
    let nonce = payload
        .get("nonce")
        .and_then(Value::as_str)
        .ok_or_else(|| "缺少更新安装包登记令牌".to_string())?;
    if !is_installer_nonce(nonce) {
        return Err("更新安装包登记令牌格式不正确".to_string());
    }
    Ok(nonce.to_string())
}

fn is_sha512_base64(value: &str) -> bool {
    // SHA-512 是 64 字节，标准 base64 为 88 个字符并以 "==" 结尾。
    value.is_ascii()
        && value.len() == 88
        && value.ends_with("==")
        && value[..86]
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '+' | '/'))
}

fn canonical_temp_dir() -> Result<PathBuf, String> {
    dunce::canonicalize(std::env::temp_dir())
        .map_err(|error| format!("无法解析系统临时目录：{error}"))
}

/// 更新安装包只允许来自系统临时目录下的 `.exe` 文件。
fn validate_installer_path(candidate: &Path, temp_root: &Path) -> Result<PathBuf, String> {
    if !candidate.is_file() {
        return Err(format!(
            "更新安装包不存在：{}。请重新下载更新或手动运行安装包。",
            candidate.display()
        ));
    }
    if !candidate
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
    {
        return Err(format!(
            "更新安装包必须是 .exe 文件：{}",
            candidate.display()
        ));
    }
    let canonical = dunce::canonicalize(candidate)
        .map_err(|error| format!("无法解析更新安装包路径：{error}"))?;
    if !canonical.starts_with(temp_root) {
        return Err(format!(
            "更新安装包必须位于系统临时目录：{}",
            candidate.display()
        ));
    }
    Ok(canonical)
}

fn take_registered_installer(nonce: &str) -> Result<RegisteredInstaller, String> {
    let mut registry = REGISTERED_INSTALLERS
        .lock()
        .map_err(|_| "更新安装包登记表不可用".to_string())?;
    registry
        .remove(nonce)
        .ok_or_else(|| "更新安装包未登记或已失效，请重新下载更新".to_string())
}

fn register_update_installer(payload: Option<&Value>) -> Result<Value, String> {
    let payload = payload.ok_or_else(|| "缺少更新安装包登记信息".to_string())?;
    let nonce = installer_nonce_from_payload(payload)?;
    let path = payload
        .get("path")
        .and_then(Value::as_str)
        .ok_or_else(|| "缺少更新安装包路径".to_string())?;
    let sha512 = payload
        .get("sha512")
        .and_then(Value::as_str)
        .ok_or_else(|| "更新安装包缺少 sha512 校验值".to_string())?;
    if !is_sha512_base64(sha512) {
        return Err("更新安装包 sha512 格式不正确".to_string());
    }
    let version = payload
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let temp_root = canonical_temp_dir()?;
    let canonical = validate_installer_path(Path::new(path), &temp_root)?;
    let mut registry = REGISTERED_INSTALLERS
        .lock()
        .map_err(|_| "更新安装包登记表不可用".to_string())?;
    registry.insert(
        nonce,
        RegisteredInstaller {
            path: canonical,
            sha512: sha512.to_string(),
            version,
        },
    );
    Ok(json!({ "registered": true }))
}

/// 代码签名校验结果：`verified` 表示 WinVerifyTrust 通过且证书指纹匹配，
/// `not-configured` 表示发布流水线尚未配置签名证书（哈希校验仍然强制）。
struct SignatureReport {
    status: &'static str,
    signer_sha256: Option<String>,
}

/// 解析发布者证书指纹：接受带空格、冒号或连字符的 64 位十六进制 SHA-256。
fn normalize_sha256_fingerprint(raw: &str) -> Option<String> {
    let hex: String = raw
        .chars()
        .filter(|character| !matches!(character, ' ' | ':' | '-'))
        .collect();
    if hex.len() == 64 && hex.chars().all(|character| character.is_ascii_hexdigit()) {
        Some(hex.to_ascii_uppercase())
    } else {
        None
    }
}

fn verify_installer_signature_policy(path: &Path) -> Result<SignatureReport, String> {
    #[cfg(windows)]
    {
        // 发布构建可内嵌指纹，避免已配置版本依赖运行时环境变量。
        // 开发构建仍可通过环境变量测试，未配置时保留当前更新行为。
        let configured = option_env!("AUTOLOGIN_UPDATE_SIGNER_SHA256")
            .filter(|value| !value.trim().is_empty())
            .map(str::to_owned)
            .or_else(|| std::env::var("AUTOLOGIN_UPDATE_SIGNER_SHA256").ok());
        match configured {
            Some(raw) if !raw.trim().is_empty() => {
                let expected = normalize_sha256_fingerprint(&raw).ok_or_else(|| {
                    "AUTOLOGIN_UPDATE_SIGNER_SHA256 不是有效的 SHA-256 指纹（需要 64 位十六进制）"
                        .to_string()
                })?;
                let signer = verify_authenticode_signature(path)?;
                if signer != expected {
                    return Err(format!(
                        "更新安装包签名主体不匹配：期望 {expected}，实际 {signer}"
                    ));
                }
                Ok(SignatureReport {
                    status: "verified",
                    signer_sha256: Some(signer),
                })
            }
            _ => {
                log_update_install_event(
                    "更新安装包签名校验未启用：未配置 AUTOLOGIN_UPDATE_SIGNER_SHA256。\
                     SHA-512 哈希校验已通过；发布流水线仍需为安装包补签代码签名证书并配置\
                     发布者证书 SHA-256 指纹，才能启用强制签名校验。",
                );
                Ok(SignatureReport {
                    status: "not-configured",
                    signer_sha256: None,
                })
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Ok(SignatureReport {
            status: "unsupported",
            signer_sha256: None,
        })
    }
}

/// 用 WinVerifyTrust 验证 Authenticode 签名，并返回签名证书的 SHA-256 指纹。
#[cfg(windows)]
fn verify_authenticode_signature(path: &Path) -> Result<String, String> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;
    use windows_sys::Win32::Security::WinTrust::{
        WTD_CHOICE_FILE, WTD_REVOKE_NONE, WTD_STATEACTION_CLOSE, WTD_STATEACTION_VERIFY,
        WTD_UI_NONE, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_0,
        WINTRUST_FILE_INFO, WinVerifyTrust,
    };

    let file_name: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut file_info = WINTRUST_FILE_INFO {
        cbStruct: std::mem::size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: file_name.as_ptr(),
        hFile: ptr::null_mut(),
        pgKnownSubject: ptr::null_mut(),
    };
    let mut trust_data = WINTRUST_DATA {
        cbStruct: std::mem::size_of::<WINTRUST_DATA>() as u32,
        pPolicyCallbackData: ptr::null_mut(),
        pSIPClientData: ptr::null_mut(),
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 {
            pFile: &mut file_info,
        },
        dwStateAction: WTD_STATEACTION_VERIFY,
        hWVTStateData: ptr::null_mut(),
        pwszURLReference: ptr::null_mut(),
        dwProvFlags: 0,
        dwUIContext: 0,
        pSignatureSettings: ptr::null_mut(),
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    let status = unsafe {
        WinVerifyTrust(
            ptr::null_mut(),
            &mut action,
            ptr::from_mut(&mut trust_data).cast::<c_void>(),
        )
    };
    // 无论验证成功与否都要关闭验证状态句柄。
    trust_data.dwStateAction = WTD_STATEACTION_CLOSE;
    unsafe {
        let _ = WinVerifyTrust(
            ptr::null_mut(),
            &mut action,
            ptr::from_mut(&mut trust_data).cast::<c_void>(),
        );
    }
    if status != 0 {
        return Err(format!(
            "更新安装包签名校验失败（WinVerifyTrust 0x{status:08X}），已拒绝安装"
        ));
    }
    signer_certificate_sha256(path)
}

/// 从安装包的 PKCS#7 签名里取出签名证书，返回证书 SHA-256 指纹（大写十六进制）。
#[cfg(windows)]
fn signer_certificate_sha256(path: &Path) -> Result<String, String> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Security::Cryptography::{
        CERT_QUERY_CONTENT_FLAG_PKCS7_SIGNED_EMBED, CERT_QUERY_ENCODING_TYPE,
        CERT_QUERY_FORMAT_FLAG_BINARY, CERT_QUERY_OBJECT_FILE, CertCloseStore, CryptMsgClose,
        CryptQueryObject, HCERTSTORE,
    };

    let file_name: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut encoding: CERT_QUERY_ENCODING_TYPE = 0;
    let mut content_type = 0;
    let mut format_type = 0;
    let mut store: HCERTSTORE = ptr::null_mut();
    let mut message: *mut c_void = ptr::null_mut();
    let ok = unsafe {
        CryptQueryObject(
            CERT_QUERY_OBJECT_FILE,
            file_name.as_ptr().cast::<c_void>(),
            CERT_QUERY_CONTENT_FLAG_PKCS7_SIGNED_EMBED,
            CERT_QUERY_FORMAT_FLAG_BINARY,
            0,
            &mut encoding,
            &mut content_type,
            &mut format_type,
            &mut store,
            &mut message,
            ptr::null_mut(),
        )
    };
    if ok == 0 || store.is_null() || message.is_null() {
        return Err(format!(
            "无法读取更新安装包签名证书（错误码 {}）",
            unsafe { GetLastError() }
        ));
    }
    let result = signer_certificate_sha256_from_message(store, message, encoding);
    unsafe {
        if !message.is_null() {
            let _ = CryptMsgClose(message);
        }
        if !store.is_null() {
            let _ = CertCloseStore(store, 0);
        }
    }
    result
}

#[cfg(windows)]
fn signer_certificate_sha256_from_message(
    store: windows_sys::Win32::Security::Cryptography::HCERTSTORE,
    message: *const std::ffi::c_void,
    encoding: u32,
) -> Result<String, String> {
    use std::ffi::c_void;
    use std::ptr;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Security::Cryptography::{
        CERT_FIND_SUBJECT_CERT, CERT_INFO, CERT_SHA256_HASH_PROP_ID, CMSG_SIGNER_INFO,
        CMSG_SIGNER_INFO_PARAM, CertFindCertificateInStore, CertFreeCertificateContext,
        CertGetCertificateContextProperty, CryptMsgGetParam,
    };

    let mut signer_size = 0u32;
    let ok = unsafe {
        CryptMsgGetParam(
            message,
            CMSG_SIGNER_INFO_PARAM,
            0,
            ptr::null_mut(),
            &mut signer_size,
        )
    };
    if ok == 0 || signer_size == 0 {
        return Err(format!(
            "无法读取更新安装包签名信息（错误码 {}）",
            unsafe { GetLastError() }
        ));
    }
    let mut buffer = vec![0u8; signer_size as usize];
    let ok = unsafe {
        CryptMsgGetParam(
            message,
            CMSG_SIGNER_INFO_PARAM,
            0,
            buffer.as_mut_ptr().cast::<c_void>(),
            &mut signer_size,
        )
    };
    if ok == 0 || buffer.len() < std::mem::size_of::<CMSG_SIGNER_INFO>() {
        return Err(format!(
            "更新安装包签名信息不完整（错误码 {}）",
            unsafe { GetLastError() }
        ));
    }
    // CMSG_SIGNER_INFO 开头的 Issuer / SerialNumber 用于在证书库里定位签名证书。
    let signer_info = unsafe { &*buffer.as_ptr().cast::<CMSG_SIGNER_INFO>() };
    let find = CERT_INFO {
        Issuer: signer_info.Issuer,
        SerialNumber: signer_info.SerialNumber,
        ..Default::default()
    };
    let certificate = unsafe {
        CertFindCertificateInStore(
            store,
            encoding,
            0,
            CERT_FIND_SUBJECT_CERT,
            ptr::from_ref(&find).cast::<c_void>(),
            ptr::null_mut(),
        )
    };
    if certificate.is_null() {
        return Err(format!(
            "无法定位更新安装包签名证书（错误码 {}）",
            unsafe { GetLastError() }
        ));
    }
    let mut digest = [0u8; 32];
    let mut digest_length = digest.len() as u32;
    let ok = unsafe {
        CertGetCertificateContextProperty(
            certificate,
            CERT_SHA256_HASH_PROP_ID,
            digest.as_mut_ptr().cast::<c_void>(),
            &mut digest_length,
        )
    };
    let fingerprint = if ok != 0 && digest_length == 32 {
        digest
            .iter()
            .map(|byte| format!("{byte:02X}"))
            .collect::<String>()
    } else {
        String::new()
    };
    unsafe {
        let _ = CertFreeCertificateContext(certificate);
    }
    if fingerprint.is_empty() {
        return Err(format!(
            "无法读取更新安装包签名证书指纹（错误码 {}）",
            unsafe { GetLastError() }
        ));
    }
    Ok(fingerprint)
}

fn install_update(app: &tauri::AppHandle, payload: Option<&Value>) -> Result<Value, String> {
    let payload = payload.ok_or_else(|| "缺少更新安装包登记信息".to_string())?;
    let nonce = installer_nonce_from_payload(payload)?;
    // 先消费登记（一次性 nonce），再重新校验路径与签名，避免重放安装。
    let registered = take_registered_installer(&nonce)?;
    let temp_root = canonical_temp_dir()?;
    let path = match validate_installer_path(&registered.path, &temp_root) {
        Ok(path) => path,
        Err(message) => {
            log_install_failure(&message);
            return Err(message);
        }
    };
    let signature = verify_installer_signature_policy(&path)
        .inspect_err(|message| log_install_failure(message))?;
    let mut command = Command::new(&path);
    // 更新使用品牌进度界面，完成后由安装器重新启动应用。
    command.arg("/R");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    if let Err(error) = command.spawn() {
        let message = format!(
            "无法启动更新安装程序：{error}。请手动运行 {} 完成更新。",
            path.display()
        );
        log_install_failure(&message);
        return Err(message);
    }
    // 先把成功响应写回后端，再退出当前进程，避免调用方只看到连接断开。
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(250));
        exit_app(&handle);
    });
    Ok(json!({
        "started": true,
        "version": registered.version,
        "sha512": registered.sha512,
        "signature": signature.status,
        "signerSha256": signature.signer_sha256
    }))
}

fn log_update_install_event(message: &str) {
    let Some(base) = std::env::var_os("APPDATA").map(PathBuf::from) else {
        return;
    };
    let directory = base.join("AutoLogin");
    if std::fs::create_dir_all(&directory).is_err() {
        return;
    }
    let path = directory.join("update-install.log");
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(file, "{message}");
    }
}

fn log_install_failure(message: &str) {
    log_update_install_event(message);
}

fn embedded_label(value: &str) -> Result<String, String> {
    if value.is_empty()
        || value.len() > 96
        || !value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
    {
        return Err("无效的浏览器标签标识".to_string());
    }
    Ok(value.to_string())
}

#[cfg(windows)]
fn sanitize_embedded_browser_arguments() {
    // A debugging shell may pin WebView2 to a single CDP port or a wildcard
    // origin allow-list through WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS. Every
    // embedded profile would then share that endpoint, so drop both switches
    // before the child environment is created.
    let Some(raw) = std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") else {
        return;
    };
    let raw = raw.to_string_lossy();
    if !raw.contains("--remote-debugging-port") && !raw.contains("--remote-allow-origins") {
        return;
    }
    let cleaned = raw
        .split_whitespace()
        .filter(|token| {
            !token.starts_with("--remote-debugging-port")
                && !token.starts_with("--remote-allow-origins")
        })
        .collect::<Vec<_>>()
        .join(" ");
    // SAFETY: the main window environment already exists; only environments
    // created after this point read the variable.
    unsafe {
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", cleaned);
    }
}

fn open_embedded_browser(app: &tauri::AppHandle, payload: &Value) -> Result<Value, String> {
    let label = payload
        .get("label")
        .and_then(Value::as_str)
        .ok_or_else(|| "缺少浏览器标签标识".to_string())
        .and_then(embedded_label)?;
    let url = payload
        .get("url")
        .and_then(Value::as_str)
        .ok_or_else(|| "缺少页面地址".to_string())?
        .parse::<tauri::Url>()
        .map_err(|error| format!("页面地址无效：{error}"))?;
    // BUG-02：渲染层只传 tabId，配置目录由 Rust 在已登记的根目录下拼接，
    // 不再接受渲染层直接给出的任意路径。
    let tab_id = payload
        .get("tabId")
        .and_then(Value::as_str)
        .ok_or_else(|| "缺少页面配置标识".to_string())?;
    let profile_directory = ensure_profile_directory(app, tab_id)?;
    // 固定端口会留下「先占端口再交给浏览器」的 TOCTOU 抢占窗口，而且只能靠
    // --remote-allow-origins=* 放行任意来源。改成 0 让 Chromium 自己挑端口，
    // 实际端点由数据目录里的 DevToolsActivePort 交给主进程校验后再连接。
    let _ = std::fs::remove_file(profile_directory.join("DevToolsActivePort"));
    let _ = std::fs::remove_file(profile_directory.join("EBWebView").join("DevToolsActivePort"));
    let browser_args = format!(
        "--user-data-dir={} \
         --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
         --disable-background-timer-throttling \
         --remote-debugging-port=0",
        profile_directory.display()
    );
    let window = app
        .get_window("main")
        .ok_or_else(|| "主窗口尚未准备好".to_string())?;
    let new_window_app = app.clone();
    #[cfg(windows)]
    let initial_url = tauri::Url::parse("about:blank").expect("about:blank is a valid URL");
    #[cfg(not(windows))]
    let initial_url = url.clone();
    #[cfg(windows)]
    sanitize_embedded_browser_arguments();
    let webview = window
        .add_child(
            WebviewBuilder::new(&label, WebviewUrl::External(initial_url))
                .data_directory(profile_directory.clone())
                .additional_browser_args(&browser_args)
                .on_new_window(move |url, _features| {
                    if matches!(url.scheme(), "http" | "https") {
                        let _ = new_window_app.emit(
                            "autologin://backend-event",
                            json!({
                                "channel": "browser:new-window",
                                "payload": { "url": url.as_str() }
                            }),
                        );
                    }
                    tauri::webview::NewWindowResponse::Deny
                })
                .focused(false),
            LogicalPosition::new(0.0, 0.0),
            LogicalSize::new(1.0, 1.0),
        )
        .map_err(|error| format!("无法创建页面标签：{error}"))?;
    webview
        .hide()
        .map_err(|error| format!("无法初始化页面标签：{error}"))?;
    #[cfg(windows)]
    {
        install_private_network_certificate_policy(&webview)
            .map_err(|error| format!("无法初始化页面安全策略：{error}"))?;
        // SEC-09：内嵌子 webview 同样默认拒绝摄像头/麦克风/定位/通知权限请求；
        // 新窗口仍由上面的 `on_new_window` 负责拒绝并上报，避免改变内嵌自动化行为。
        let policy_context = format!("embedded:{tab_id}");
        webview
            .with_webview(move |platform| unsafe {
                if let Ok(core) = platform.controller().CoreWebView2() {
                    install_permission_deny_policy(&core, &policy_context);
                }
            })
            .map_err(|error| format!("无法初始化页面权限策略：{error}"))?;
        webview
            .navigate(url)
            .map_err(|error| format!("无法打开页面：{error}"))?;
    }
    Ok(json!({
        "label": label,
        "profileDirectory": simplified_path(profile_directory).to_string_lossy()
    }))
}

fn control_embedded_browser(app: &tauri::AppHandle, payload: &Value) -> Result<Value, String> {
    let label = payload
        .get("label")
        .and_then(Value::as_str)
        .ok_or_else(|| "缺少浏览器标签标识".to_string())
        .and_then(embedded_label)?;
    let action = payload
        .get("action")
        .and_then(Value::as_str)
        .ok_or_else(|| "缺少浏览器标签操作".to_string())?;
    let webview = app
        .get_webview(&label)
        .ok_or_else(|| "浏览器标签不存在".to_string())?;
    match action {
        "show" => webview.show().map_err(|error| error.to_string())?,
        "hide" => webview.hide().map_err(|error| error.to_string())?,
        "focus" => webview.set_focus().map_err(|error| error.to_string())?,
        "close" => webview.close().map_err(|error| error.to_string())?,
        "navigate" => {
            let url = payload
                .get("url")
                .and_then(Value::as_str)
                .ok_or_else(|| "缺少页面地址".to_string())?
                .parse::<tauri::Url>()
                .map_err(|error| format!("页面地址无效：{error}"))?;
            webview
                .navigate(url)
                .map_err(|error| format!("无法打开页面：{error}"))?;
        }
        "back" => webview
            .eval("history.back()")
            .map_err(|error| format!("无法返回上一页：{error}"))?,
        "reload" => webview
            .reload()
            .map_err(|error| format!("无法刷新页面：{error}"))?,
        "set-bounds" => {
            let bounds = payload
                .get("bounds")
                .ok_or_else(|| "缺少页面尺寸".to_string())?;
            let number = |name: &str| {
                bounds
                    .get(name)
                    .and_then(Value::as_f64)
                    .ok_or_else(|| format!("缺少页面尺寸字段：{name}"))
            };
            webview
                .set_bounds(Rect {
                    position: Position::Logical(LogicalPosition::new(number("x")?, number("y")?)),
                    size: Size::Logical(LogicalSize::new(
                        number("width")?.max(1.0),
                        number("height")?.max(1.0),
                    )),
                })
                .map_err(|error| error.to_string())?;
        }
        _ => return Err(format!("未知的浏览器标签操作：{action}")),
    }
    Ok(Value::Null)
}

fn fail_pending(pending: &Arc<Mutex<HashMap<u64, oneshot::Sender<BackendResult>>>>, message: &str) {
    if let Ok(mut pending) = pending.lock() {
        for (_, sender) in pending.drain() {
            let _ = sender.send(Err(message.to_string()));
        }
    }
}

#[tauri::command]
async fn backend_call(
    state: State<'_, BackendState>,
    webview: tauri::Webview,
    channel: String,
    args: Vec<Value>,
) -> Result<Value, String> {
    state
        .0
        .request(channel, args, webview.label().to_string())
        .await
}

/// 允许 `open` 交给系统默认程序的文件类型；目录另行放行。
///
/// 这里刻意用白名单而不是黑名单：`.exe` / `.lnk` / `.bat` / `.cmd` / `.ps1` /
/// `.scr` / `.msi` / `.vbs` / `.js` 等可执行类型以及将来新增的类型都会被默认拒绝。
const ALLOWED_OPEN_EXTENSIONS: &[&str] = &["autologin", "kdbx", "csv", "html", "json", "txt"];

/// 用户亲自选择过的目录。只有主进程（Node）在完成系统对话框、更换数据/备份目录
/// 之后才会登记；导入数据里的 `exportPath` 之类的字符串不会出现在这里——SEC-06
/// 挡的正是「恶意备份 → ShellExecute」这条链路。
static USER_OPEN_ROOTS: LazyLock<Mutex<Vec<PathBuf>>> = LazyLock::new(|| Mutex::new(Vec::new()));

/// 规整路径：必须绝对、拒绝 UNC/设备路径，并解析出唯一真实路径（含符号链接）。
fn canonical_open_path(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("路径必须是绝对路径".to_string());
    }
    let raw = path.as_os_str().to_string_lossy();
    if raw.starts_with("\\\\") || raw.starts_with("//") {
        return Err("不支持网络共享或设备路径".to_string());
    }
    dunce::canonicalize(path).map_err(|_| "路径无效".to_string())
}

/// 统一的根目录守卫：规范化后的路径必须落在 `root` 之内。
fn assert_within_root(path: &Path, root: &Path) -> Result<PathBuf, String> {
    let real = canonical_open_path(path)?;
    let root = dunce::canonicalize(root).map_err(|_| "根目录无效".to_string())?;
    if !real.starts_with(&root) {
        return Err("路径越界".to_string());
    }
    Ok(real)
}

/// 登记一个用户亲自选择的目录；主进程通过 `register-open-root` 控制通道显式传入。
fn register_user_open_root(raw: &str) -> Result<usize, String> {
    let path = canonical_open_path(Path::new(raw.trim()))?;
    if !path.is_dir() {
        return Err("只能登记目录".to_string());
    }
    let mut roots = USER_OPEN_ROOTS
        .lock()
        .map_err(|_| "打开目录表不可用".to_string())?;
    if !roots.contains(&path) {
        roots.push(path);
    }
    Ok(roots.len())
}

/// BUG-02：内嵌浏览器（WebView2）的页面配置根目录。
///
/// 由主进程在解锁、切换数据目录后通过 `register-profile-root` 控制通道登记；
/// 渲染层只传 `tabId`，目录由 Rust 在登记的根目录下自行拼接。未登记时回落到
/// `app_data_dir()/AutoLogin`，保证没有主进程参与时也不会接受任意路径。
static USER_PROFILE_ROOT: LazyLock<Mutex<Option<PathBuf>>> = LazyLock::new(|| Mutex::new(None));

/// 页面配置目录名只允许字母、数字、下划线和连字符。
///
/// 这一条同时挡住 `..`、盘符（`C:`）、UNC（`\\server`）与路径分隔符；
/// 字符集与账号 ID 保持一致，最长 128。
fn is_valid_profile_tab_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
}

/// 拼接页面配置目录（不碰文件系统，便于单测）：`<root>/BrowserProfiles/<tabId>/embedded`。
fn join_profile_directory(root: &Path, tab_id: &str) -> Result<PathBuf, String> {
    if !is_valid_profile_tab_id(tab_id) {
        return Err("无效的页面配置标识".to_string());
    }
    let directory = root.join("BrowserProfiles").join(tab_id).join("embedded");
    if !directory.starts_with(root) || !directory.is_absolute() {
        return Err("页面配置目录越界".to_string());
    }
    Ok(directory)
}

/// 登记页面配置根目录；只有主进程知道当前真正使用的数据目录。
fn register_user_profile_root(raw: &str) -> Result<usize, String> {
    let path = canonical_open_path(Path::new(raw.trim()))?;
    if !path.is_dir() {
        return Err("只能登记目录".to_string());
    }
    let mut root = USER_PROFILE_ROOT
        .lock()
        .map_err(|_| "页面配置根目录不可用".to_string())?;
    *root = Some(path);
    Ok(1)
}

/// 解析当前页面配置根目录：已登记优先，否则回落到 `app_data_dir()/AutoLogin`。
fn profile_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let registered = USER_PROFILE_ROOT
        .lock()
        .map_err(|_| "页面配置根目录不可用".to_string())?
        .clone();
    let root = match registered {
        Some(root) => root,
        None => app
            .path()
            .app_data_dir()
            .map_err(|error| format!("无法定位应用数据目录：{error}"))?
            .join("AutoLogin"),
    };
    std::fs::create_dir_all(&root).map_err(|error| format!("无法创建页面配置根目录：{error}"))?;
    Ok(root)
}

/// 按 tabId 创建并校验页面配置目录，返回真实路径。
fn ensure_profile_directory(app: &tauri::AppHandle, tab_id: &str) -> Result<PathBuf, String> {
    let root = profile_root(app)?;
    let directory = join_profile_directory(&root, tab_id)?;
    std::fs::create_dir_all(&directory)
        .map_err(|error| format!("无法创建页面配置目录：{error}"))?;
    // 建好之后再按真实路径校验一次，挡住 BrowserProfiles 里被替换成符号链接/联接点。
    assert_within_root(&directory, &root).map_err(|_| "页面配置目录越界".to_string())
}

/// 内置可打开根目录：应用数据目录（`app_data_dir()/AutoLogin`）与下载/桌面/文档。
fn builtin_open_roots(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let paths = app.path();
    let mut roots = Vec::new();
    if let Ok(data) = paths.data_dir() {
        roots.push(data.join("AutoLogin"));
    }
    for directory in [
        paths.download_dir(),
        paths.desktop_dir(),
        paths.document_dir(),
    ]
    .into_iter()
    .flatten()
    {
        roots.push(directory);
    }
    roots
}

/// `open` 的完整守卫：根目录命中后，只允许目录或扩展名白名单里的普通文件。
fn assert_open_allowed(app: &tauri::AppHandle, path: &Path) -> Result<PathBuf, String> {
    let user_roots = USER_OPEN_ROOTS
        .lock()
        .map_err(|_| "打开目录表不可用".to_string())?
        .clone();
    let mut roots = builtin_open_roots(app);
    roots.extend(user_roots);
    assert_open_allowed_in_roots(path, &roots)
}

/// 在给定的根目录表内校验 `open`：命中根目录后只允许目录或扩展名白名单里的普通文件。
fn assert_open_allowed_in_roots(path: &Path, roots: &[PathBuf]) -> Result<PathBuf, String> {
    let real = canonical_open_path(path)?;
    if !roots.iter().any(|root| assert_within_root(&real, root).is_ok()) {
        return Err("路径越界".to_string());
    }
    if real.is_dir() {
        return Ok(real);
    }
    if !is_allowed_open_extension(&real) {
        return Err("不支持打开该类型文件".to_string());
    }
    Ok(real)
}

fn is_allowed_open_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
        .is_some_and(|extension| ALLOWED_OPEN_EXTENSIONS.contains(&extension.as_str()))
}

/// `reveal` 只要求路径真实存在且可规范化：资源管理器只定位、不执行。
fn assert_reveal_allowed(path: &Path) -> Result<PathBuf, String> {
    canonical_open_path(path)
}

fn open_guarded_path(
    app: &tauri::AppHandle,
    raw: &str,
) -> Result<(), String> {
    let target = assert_open_allowed(app, Path::new(raw))?;
    #[cfg(windows)]
    {
        open_path_native(&target)
    }
    #[cfg(not(windows))]
    {
        Err("当前平台不支持打开本地文件夹".to_string())
    }
}

fn reveal_guarded_path(raw: &str) -> Result<(), String> {
    let target = assert_reveal_allowed(Path::new(raw))?;
    #[cfg(windows)]
    {
        reveal_path_native(&target)
    }
    #[cfg(not(windows))]
    {
        Err("当前平台不支持打开本地文件夹".to_string())
    }
}

#[cfg(windows)]
fn open_path_native(path: &std::path::Path) -> Result<(), String> {
    if path.is_dir() {
        use std::os::windows::process::CommandExt;
        // ShellExecuteW can block while Explorer resolves a folder. Start Explorer
        // directly, as for reveal_path_native, and do not wait for its window.
        std::process::Command::new("explorer.exe")
            .arg(path)
            .creation_flags(0x0800_0000)
            .spawn()
            .map_err(|error| format!("无法打开资源管理器：{error}"))?;
        return Ok(());
    }
    use std::{ffi::c_void, os::windows::ffi::OsStrExt, ptr::null_mut};

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *mut c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show_command: i32,
        ) -> *mut c_void;
    }

    let operation: Vec<u16> = "open\0".encode_utf16().collect();
    let file: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            operation.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    let result_code = result as isize;
    if result_code <= 32 {
        return Err(format!("无法调用系统资源管理器（错误码 {result_code}）"));
    }
    Ok(())
}

#[tauri::command]
fn open_path(app: tauri::AppHandle, path: String) -> Result<(), String> {
    open_guarded_path(&app, &path)
}

/// 在资源管理器里选中文件：直接拉起 explorer.exe /select，命令立刻返回。
///
/// 这里刻意不用 SHOpenFolderAndSelectItems：它是阻塞式 COM 调用，Explorer 会先按「上次
/// 保存/打开的位置」摆一个窗口出来，再慢慢切到目标目录，IPC 调用也容易超时——用户看到的
/// 就是「先跳去别的文件夹，十几秒后才到真正的位置」。
#[cfg(windows)]
fn reveal_path_native(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    // CREATE_NO_WINDOW：别给 explorer.exe 配一个控制台窗口。
    std::process::Command::new("explorer.exe")
        .arg(format!("/select,{}", path.display()))
        .creation_flags(0x0800_0000)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("无法打开资源管理器：{error}"))
}

#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    reveal_guarded_path(&path)
}

#[tauri::command]
fn window_action(window: WebviewWindow, action: String) -> Result<(), String> {
    match action.as_str() {
        "minimize" => window.minimize().map_err(|error| error.to_string()),
        "drag" => window.start_dragging().map_err(|error| error.to_string()),
        "toggle-maximize" => {
            if window.label() == "main" && LOGIN_STATUS_VISIBLE.load(Ordering::SeqCst) {
                let saved = LOGIN_STATUS_RESTORE.lock().map_err(|e| e.to_string())?.take();
                if let Some((position, size)) = saved {
                    set_outer_window_size(&window, size.width, size.height)?;
                    window.set_position(position).map_err(|e| e.to_string())?;
                } else {
                    fit_maximized_with_login_status(&window)?;
                }
                return position_login_status(window.app_handle());
            }
            if window.is_maximized().map_err(|error| error.to_string())? {
                window.unmaximize().map_err(|error| error.to_string())
            } else {
                window.maximize().map_err(|error| error.to_string())
            }
        }
        "focus" => {
            window.unminimize().map_err(|error| error.to_string())?;
            window.show().map_err(|error| error.to_string())?;
            window.set_focus().map_err(|error| error.to_string())
        }
        "close" => window.close().map_err(|error| error.to_string()),
        _ => Err(format!("未知窗口操作：{action}")),
    }
}

#[cfg(feature = "devtools")]
#[tauri::command]
fn open_devtools(window: WebviewWindow) -> Result<(), String> {
    window.open_devtools();
    Ok(())
}

#[cfg(windows)]
fn apply_hud_window_style(window: &WebviewWindow) -> Result<(), String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SetWindowLongPtrW, SetWindowPos, WS_EX_APPWINDOW,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    let hwnd = window
        .hwnd()
        .map_err(|error| error.to_string())?
        .0;
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let next = ((current as u32) | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW)
            & !WS_EX_APPWINDOW;
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next as isize);
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
    Ok(())
}

// 浮条和登录状态面板不需要浏览器默认右键菜单，在 WebView 层关闭。
#[cfg(windows)]
fn disable_default_context_menu(window: &WebviewWindow) -> Result<(), String> {
    window
        .with_webview(|platform| unsafe {
            let Ok(core) = platform.controller().CoreWebView2() else {
                return;
            };
            let Ok(settings) = core.Settings() else {
                return;
            };
            let _ = settings.SetAreDefaultContextMenusEnabled(false);
        })
        .map_err(|error| error.to_string())
}

#[cfg(windows)]
fn show_hud_window(window: &WebviewWindow) -> Result<(), String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SW_SHOWNOACTIVATE, ShowWindow};

    let hwnd = window
        .hwnd()
        .map_err(|error| error.to_string())?
        .0;
    unsafe {
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    }
    Ok(())
}

#[cfg(windows)]
fn hide_hud_window(window: &WebviewWindow) -> Result<(), String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SW_HIDE, ShowWindow};

    let hwnd = window
        .hwnd()
        .map_err(|error| error.to_string())?
        .0;
    unsafe {
        ShowWindow(hwnd, SW_HIDE);
    }
    Ok(())
}

// 浮条被拖到别处后要记住位置，否则每次显示都会被掰回屏幕顶部中间。
static HUD_POSITION: Mutex<Option<(f64, f64)>> = Mutex::new(None);

fn remember_hud_position(window: &WebviewWindow) {
    let Ok(position) = window.outer_position() else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    if let Ok(mut slot) = HUD_POSITION.lock() {
        *slot = Some((position.x as f64 / scale, position.y as f64 / scale));
    }
}

// 当前屏幕的逻辑宽高（按显示器缩放折算），用于把浮条夹在屏幕内。
fn hud_screen_size(window: &WebviewWindow) -> (f64, f64) {
    window
        .current_monitor()
        .ok()
        .flatten()
        .map(|monitor| {
            let scale = monitor.scale_factor();
            let size = monitor.size();
            (size.width as f64 / scale, size.height as f64 / scale)
        })
        .unwrap_or((1920.0, 1080.0))
}

fn position_hud_window(window: &WebviewWindow) -> Result<(), String> {
    let Some(monitor) = window
        .primary_monitor()
        .map_err(|error| error.to_string())?
    else {
        return Ok(());
    };
    let scale = monitor.scale_factor();
    let monitor_size = monitor.size();
    let logical_width = monitor_size.width as f64 / scale;
    let logical_height = monitor_size.height as f64 / scale;
    let outer = window.outer_size().map_err(|error| error.to_string())?;
    let width = outer.width as f64 / scale;
    let height = outer.height as f64 / scale;
    let saved = HUD_POSITION.lock().ok().and_then(|slot| *slot);
    let (x, y) = match saved {
        Some((x, y)) => (
            x.clamp(0.0, (logical_width - width).max(0.0)),
            y.clamp(0.0, (logical_height - height).max(0.0)),
        ),
        // 悬浮球是常驻的：默认贴右侧边缘、垂直居中，尽量不挡窗口标题栏和内容。
        // 首次出现时圆球就是 48 × 48，此刻窗口还没被设置成最终尺寸，
        // outer_size 会给出默认值，所以这里用常数而不是实测尺寸。
        None => (
            (logical_width - 48.0 - 16.0).max(0.0),
            ((logical_height - 48.0) / 2.0).max(0.0),
        ),
    };
    window
        .set_position(LogicalPosition::new(x, y))
        .map_err(|error| error.to_string())
}

// Creating a webview dispatches back to the main event loop. Running this
// command on the main thread would make that dispatch wait on itself.
#[tauri::command(async)]
fn set_recording_hud_visible(
    app: tauri::AppHandle,
    visible: bool,
    focus_main: Option<bool>,
) -> Result<(), String> {
    let existing = app.get_webview_window("recording-hud");
    if !visible {
        if let Some(window) = existing {
            restore_hud_menu_rect(&window);
            remember_hud_position(&window);
            #[cfg(windows)]
            hide_hud_window(&window)?;
            #[cfg(not(windows))]
            window.hide().map_err(|error| error.to_string())?;
        }
        // 录制结束时用户正停在浏览器里，需要把主窗口找回来；普通登录不该抢焦点。
        if focus_main.unwrap_or(true) {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.unminimize();
                let _ = main.show();
                let _ = main.set_focus();
            }
        }
        return Ok(());
    }

    let window = match existing {
        Some(window) => window,
        None => {
            let window = WebviewWindowBuilder::new(
                &app,
                "recording-hud",
                WebviewUrl::App("index.html".into()),
            )
            .title("AutoLogin")
            .inner_size(48.0, 48.0)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .focused(false)
            .build()
            .map_err(|error| format!("无法创建录制浮条：{error}"))?;
            #[cfg(windows)]
            apply_hud_window_style(&window)?;
            #[cfg(windows)]
            disable_default_context_menu(&window)?;
            position_hud_window(&window)?;
            window
        }
    };

    position_hud_window(&window)?;
    #[cfg(windows)]
    {
        apply_hud_window_style(&window)?;
        show_hud_window(&window)?;
    }
    #[cfg(not(windows))]
    {
        window.show().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn request_recording_finish(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
        let _ = app.emit_to(
            "main",
            "autologin://recording-shortcut",
            json!({ "action": "finish-recording" }),
        );
    }
    Ok(())
}

// 菜单展开时窗口得变成「圆球 + 菜单」那么大，收起时再变回 48×48。
// 这里记住收起时的矩形，收起时原样放回去，圆球就不会跳位置。
const HUD_MENU_GAP: f64 = 6.0;
static HUD_COLLAPSED_RECT: Mutex<Option<(f64, f64, f64, f64)>> = Mutex::new(None);

fn restore_hud_menu_rect(window: &WebviewWindow) {
    let saved = HUD_COLLAPSED_RECT
        .lock()
        .ok()
        .and_then(|mut slot| slot.take());
    let Some((x, y, width, height)) = saved else {
        return;
    };
    let _ = window.set_size(LogicalSize::new(width, height));
    let _ = window.set_position(LogicalPosition::new(x, y));
}

#[tauri::command]
fn close_hud_menu(window: WebviewWindow) -> Result<(), String> {
    restore_hud_menu_rect(&window);
    Ok(())
}

// 返回菜单挂在圆球下方还是上方，前端据此决定排版方向。
#[tauri::command]
fn open_hud_menu(window: WebviewWindow, width: f64, height: f64) -> Result<String, String> {
    let scale = window.scale_factor().unwrap_or(1.0);
    let position = window
        .outer_position()
        .map_err(|error| error.to_string())?;
    let size = window.outer_size().map_err(|error| error.to_string())?;
    let live_x = position.x as f64 / scale;
    let live_y = position.y as f64 / scale;
    let live_width = size.width as f64 / scale;
    let live_height = size.height as f64 / scale;
    // 菜单开着时内容还会变（多一个账号、验证码倒计时），前端会再量一次；
    // 基准要用收起时的矩形，不能拿已经撑开的窗口再往上加，否则每量一次就长一截。
    // 记账有时是残留的（菜单开着时页面被热更新刷新，React 那边直接把菜单忘了，
    // 没人调 close_hud_menu）。窗口此刻还是收着的圆球时，一律以真实位置为准。
    let collapsed_now = live_width <= 60.0 && live_height <= 60.0;
    let saved = HUD_COLLAPSED_RECT
        .lock()
        .ok()
        .and_then(|slot| *slot)
        .filter(|_| !collapsed_now);
    let (x, y, current_width, current_height) =
        saved.unwrap_or((live_x, live_y, live_width, live_height));

    let (screen_width, screen_height) = hud_screen_size(&window);

    let menu_width = if width.is_finite() {
        width.clamp(140.0, 520.0)
    } else {
        236.0
    };
    let menu_height = if height.is_finite() {
        height.clamp(48.0, 900.0)
    } else {
        160.0
    };

    let next_width = menu_width.max(current_width);
    let next_height = current_height + HUD_MENU_GAP + menu_height;
    // 右边钉住：菜单只在圆球左侧铺开，圆球本身不挪窝。
    let next_x = (x + current_width - next_width)
        .clamp(0.0, (screen_width - next_width).max(0.0));

    // 下方放得下就往下展开；放不下就翻到上方，圆球底边保持不动。
    let fits_below = y + next_height <= screen_height - 4.0;
    let flipped_y = y + current_height - next_height;
    let (next_y, placement) = if fits_below {
        (y, "below")
    } else if flipped_y >= 4.0 {
        (flipped_y, "above")
    } else {
        ((screen_height - next_height).max(0.0), "above")
    };

    // 菜单里的内容变了会再调一次，只记第一次（收起时的真实矩形）。
    if saved.is_none() {
        if let Ok(mut slot) = HUD_COLLAPSED_RECT.lock() {
            if slot.is_none() || collapsed_now {
                *slot = Some((live_x, live_y, live_width, live_height));
            }
        }
    }
    window
        .set_size(LogicalSize::new(next_width, next_height))
        .map_err(|error| error.to_string())?;
    window
        .set_position(LogicalPosition::new(next_x, next_y))
        .map_err(|error| error.to_string())?;
    Ok(placement.to_string())
}

// 浮条收起时的尺寸。圆球旁边的站点标签会让窗口变宽，这里按「右边缘不动」
// 往左长，否则窗口一变宽就顶出屏幕右边。
#[tauri::command]
fn set_hud_size(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let width = if width.is_finite() {
        width.clamp(40.0, 1200.0)
    } else {
        640.0
    };
    let height = if height.is_finite() {
        height.clamp(36.0, 240.0)
    } else {
        48.0
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let position = window
        .outer_position()
        .map_err(|error| error.to_string())?;
    let size = window.outer_size().map_err(|error| error.to_string())?;
    let (screen_width, screen_height) = hud_screen_size(&window);
    let current_x = position.x as f64 / scale;
    let current_y = position.y as f64 / scale;
    let current_width = size.width as f64 / scale;
    let next_x = (current_x + current_width - width)
        .clamp(0.0, (screen_width - width).max(0.0));
    let next_y = current_y.clamp(0.0, (screen_height - height).max(0.0));
    window
        .set_size(LogicalSize::new(width, height))
        .map_err(|error| error.to_string())?;
    window
        .set_position(LogicalPosition::new(next_x, next_y))
        .map_err(|error| error.to_string())?;
    // 记住新位置：下次显示浮条时按这个坐标放，不再回到默认的贴右居中。
    remember_hud_position(&window);
    Ok(())
}

// 拖过窗口的那次按下结束时，页面还会收到一次 click：圆球要据此判断这是
// 「拖动」而不是「点开菜单」。窗口跟着指针走，页面里量不出位移，所以由这边记账。
static HUD_DRAG_MOVED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

// 浮条没有标题栏，只能在页面里按下滑动时自己搬窗口。
//
// 这里不走 `start_dragging`（系统的 WM_NCLBUTTONDOWN + HTCAPTION 拖动循环）：
// 浮条是 WS_EX_NOACTIVATE 窗口，从不抢焦点，交给那个循环按下去没有任何反应，
// 而且循环会把 mouseup 吃掉，点一下也没法再合成 click。
// 改成按下之后自己盯指针：左键按着就每 8ms 读一次光标，位移超过阈值就把
// 窗口搬到「原位 + 位移」。mouseup 照常回到页面，原地点击仍能打开菜单。
#[tauri::command]
fn start_hud_drag(window: WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    {
        drag_hud_window(window)
    }
    #[cfg(not(windows))]
    {
        window.start_dragging().map_err(|error| error.to_string())
    }
}

#[cfg(windows)]
fn drag_hud_window(window: WebviewWindow) -> Result<(), String> {
    use std::sync::atomic::AtomicBool;
    use tauri::PhysicalPosition;
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

    // 一次按下只挂一个轮询线程：按住时系统会连发 mousedown，重复挂线程会互相抢窗口。
    static DRAGGING: AtomicBool = AtomicBool::new(false);
    if DRAGGING.swap(true, Ordering::SeqCst) {
        return Ok(());
    }

    let mut origin = POINT { x: 0, y: 0 };
    unsafe {
        GetCursorPos(&mut origin);
    }
    // 菜单展开时窗口是「圆球 + 菜单」那么大：先按记住的收起矩形收回来，
    // 拖动起点也用它，圆球才会跟着指针走而不是从大窗口左上角起算。
    let scale = window.scale_factor().unwrap_or(1.0);
    let live_size = window.outer_size().ok();
    let start = match HUD_COLLAPSED_RECT.lock().ok().and_then(|mut slot| slot.take()) {
        Some((x, y, width, height)) => {
            // 只有窗口真的还撑着（菜单开着）才需要先收回来：否则这条记账是残留，
            // 照它摆会让窗口白跳一下，指针可能落到圆球外面，点击也就丢了。
            let expanded = live_size
                .map(|size| {
                    size.width as f64 / scale > width + 4.0
                        || size.height as f64 / scale > height + 4.0
                })
                .unwrap_or(false);
            if expanded {
                let _ = window.set_size(LogicalSize::new(width, height));
                let _ = window.set_position(LogicalPosition::new(x, y));
                PhysicalPosition::new(
                    (x * scale).round() as i32,
                    (y * scale).round() as i32,
                )
            } else {
                match window.outer_position() {
                    Ok(position) => position,
                    Err(error) => {
                        DRAGGING.store(false, Ordering::SeqCst);
                        return Err(error.to_string());
                    }
                }
            }
        }
        None => match window.outer_position() {
            Ok(position) => position,
            Err(error) => {
                DRAGGING.store(false, Ordering::SeqCst);
                return Err(error.to_string());
            }
        },
    };
    let threshold = (4.0 * scale).round() as i32;

    std::thread::spawn(move || {
        let mut moved = false;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(8));
            let pressed = unsafe { GetAsyncKeyState(VK_LBUTTON as i32) } as u16 & 0x8000 != 0;
            if !pressed {
                break;
            }
            let mut cursor = POINT { x: 0, y: 0 };
            unsafe {
                GetCursorPos(&mut cursor);
            }
            let dx = cursor.x - origin.x;
            let dy = cursor.y - origin.y;
            if !moved && dx * dx + dy * dy <= threshold * threshold {
                continue;
            }
            if !moved {
                HUD_DRAG_MOVED.store(true, Ordering::SeqCst);
            }
            moved = true;
            let _ = window.set_position(PhysicalPosition::new(start.x + dx, start.y + dy));
        }
        if moved {
            remember_hud_position(&window);
            // 记住的是收起来之后的圆球坐标：下次展开菜单要按它算位置。
        }
        DRAGGING.store(false, Ordering::SeqCst);
    });
    Ok(())
}

#[tauri::command]
fn take_hud_drag_moved() -> bool {
    HUD_DRAG_MOVED.swap(false, Ordering::SeqCst)
}

/// 销毁悬浮球窗口。
/// 悬浮球是独立的 WebviewWindow，主窗口关闭后如果它还在，Tauri 会认为
/// 应用仍有窗口而继续运行：桌面上浮着圆球、任务管理器里留着进程。
fn destroy_recording_hud(app: &tauri::AppHandle) {
    if let Some(hud) = app.get_webview_window("recording-hud") {
        let _ = hud.destroy();
    }
}

/// 所有退出入口的统一收尾：先销毁置顶悬浮球，再结束进程。
fn exit_app(app: &tauri::AppHandle) {
    destroy_recording_hud(app);
    app.exit(0);
}

#[tauri::command]
fn set_recording_hotkey(action: String, shortcut: String) -> Result<(), String> {
    #[cfg(windows)]
    { recording_hotkeys::update(action, shortcut) }
    #[cfg(not(windows))]
    { let _ = (action, shortcut); Err("当前系统不支持全局快捷键".into()) }
}

static LOGIN_STATUS_VISIBLE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static LOGIN_STATUS_LEFT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static LOGIN_STATUS_FITTING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static LOGIN_STATUS_RESTORE: Mutex<Option<(tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>)>> = Mutex::new(None);

// 右侧能完整放下时保持默认靠右；右侧不足时优先使用能放下的左侧；
// 两侧都放不下时使用剩余空间更大的一侧，空间相同时仍靠右。
fn should_dock_login_status_left(
    left_space: i32,
    right_space: i32,
    left_extent: i32,
    right_extent: i32,
) -> bool {
    if right_space >= right_extent {
        false
    } else if left_space >= left_extent {
        true
    } else {
        left_space > right_space
    }
}

fn update_login_status_side(
    main: &WebviewWindow,
    left: i32,
    right: i32,
    width: i32,
    left_inset: i32,
    right_inset: i32,
) -> Result<(), String> {
    let Some(monitor) = main.current_monitor().map_err(|e| e.to_string())? else {
        return Ok(());
    };
    let area = monitor.work_area();
    let area_left = area.position.x;
    let area_right = area_left.saturating_add(area.size.width as i32);
    let left_space = (left - area_left).max(0);
    let right_space = (area_right - right).max(0);
    LOGIN_STATUS_LEFT.store(
        should_dock_login_status_left(
            left_space,
            right_space,
            width + right_inset.max(0),
            width + left_inset.max(0),
        ),
        Ordering::SeqCst,
    );
    Ok(())
}

// Windows 的无边框窗口仍有不可见的调整大小边框，使用 DWM 的可见边界对齐。
fn visible_window_bounds(window: &WebviewWindow) -> Result<(i32, i32, i32, i32), String> {
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use windows_sys::Win32::{Foundation::RECT, Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS}};
        let mut rect = RECT::default();
        if let Ok(hwnd) = window.hwnd() {
            let result = unsafe { DwmGetWindowAttribute(hwnd.0, DWMWA_EXTENDED_FRAME_BOUNDS as u32, &mut rect as *mut _ as *mut _, std::mem::size_of::<RECT>() as u32) };
            if result >= 0 && rect.right > rect.left && rect.bottom > rect.top {
                return Ok((rect.left, rect.top, rect.right, rect.bottom));
            }
        }
    }
    Ok((pos.x, pos.y, pos.x + size.width as i32, pos.y + size.height as i32))
}

fn window_insets(window: &WebviewWindow) -> Result<(i32, i32, i32, i32), String> {
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let (left, top, right, bottom) = visible_window_bounds(window)?;
    Ok((left - pos.x, top - pos.y, pos.x + size.width as i32 - right, pos.y + size.height as i32 - bottom))
}

// Tauri 的 set_size 设置客户区尺寸，不能直接传入外框尺寸。
fn set_outer_window_size(window: &WebviewWindow, width: u32, height: u32) -> Result<(), String> {
    let outer = window.outer_size().map_err(|e| e.to_string())?;
    let inner = window.inner_size().map_err(|e| e.to_string())?;
    let extra_width = outer.width.saturating_sub(inner.width);
    let extra_height = outer.height.saturating_sub(inner.height);
    window.set_size(tauri::PhysicalSize::new(width.saturating_sub(extra_width).max(1), height.saturating_sub(extra_height).max(1))).map_err(|e| e.to_string())
}

fn fit_maximized_with_login_status(main: &WebviewWindow) -> Result<(), String> {
    if !LOGIN_STATUS_VISIBLE.load(Ordering::SeqCst) || LOGIN_STATUS_FITTING.swap(true, Ordering::SeqCst) { return Ok(()); }
    let result = (|| {
        let maximized = main.is_maximized().map_err(|e| e.to_string())?;
        if maximized { main.unmaximize().map_err(|e| e.to_string())?; }
        let mut restore = LOGIN_STATUS_RESTORE.lock().map_err(|e| e.to_string())?;
        if restore.is_none() {
            *restore = Some((main.outer_position().map_err(|e| e.to_string())?, main.outer_size().map_err(|e| e.to_string())?));
        }
        drop(restore);
        let Some(monitor) = main.current_monitor().map_err(|e| e.to_string())? else { return Ok(()); };
        let area = monitor.work_area();
        let panel_width = (320.0 * main.scale_factor().map_err(|e| e.to_string())?).round() as i32;
        let panel_gap = if LOGIN_STATUS_LEFT.load(Ordering::SeqCst) {
            main.app_handle()
                .get_webview_window("login-status")
                .map(|panel| window_insets(&panel).map(|(_, _, right, _)| right.max(0)))
                .transpose()?
                .unwrap_or(0)
        } else {
            main.app_handle()
                .get_webview_window("login-status")
                .map(|panel| window_insets(&panel).map(|(left, _, _, _)| left.max(0)))
                .transpose()?
                .unwrap_or(0)
        };
        let (l, t, r, b) = window_insets(main)?;
        let x = area.position.x
            + if LOGIN_STATUS_LEFT.load(Ordering::SeqCst) { panel_width + panel_gap } else { 0 };
        let width = (area.size.width as i32 - panel_width - panel_gap + l + r).max(1) as u32;
        let height = (area.size.height as i32 + t + b).max(1) as u32;
        set_outer_window_size(main, width, height)?;
        main.set_position(tauri::PhysicalPosition::new(x - l, area.position.y - t)).map_err(|e| e.to_string())?;
        Ok(())
    })();
    LOGIN_STATUS_FITTING.store(false, Ordering::SeqCst);
    result
}

fn fit_login_status_bounds(
    (x, y, width, height): (i32, i32, i32, i32),
    (work_x, work_y, work_width, work_height): (i32, i32, i32, i32),
) -> (i32, i32, i32, i32) {
    let width = width.max(1).min(work_width.max(1));
    let work_height = work_height.max(1);
    let minimum_height = height.clamp(1, work_height.min(240));
    let work_bottom = work_y + work_height;
    let top = y.clamp(work_y, work_bottom - minimum_height);
    let height = height.max(1).min(work_bottom - top);
    (
        x.clamp(work_x, work_x + work_width.max(1) - width),
        top,
        width,
        height,
    )
}

#[cfg(windows)]
fn place_login_status_window(
    panel: &WebviewWindow,
    (x, y, width, height): (i32, i32, i32, i32),
) -> Result<(), String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
    let hwnd = panel.hwnd().map_err(|error| error.to_string())?;
    let moved = unsafe {
        SetWindowPos(hwnd.0, std::ptr::null_mut(), x, y, width, height, SWP_NOACTIVATE | SWP_NOZORDER)
    };
    if moved == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

#[cfg(not(windows))]
fn place_login_status_window(
    panel: &WebviewWindow,
    (x, y, width, height): (i32, i32, i32, i32),
) -> Result<(), String> {
    set_outer_window_size(panel, width as u32, height as u32)?;
    panel.set_position(tauri::PhysicalPosition::new(x, y)).map_err(|error| error.to_string())
}

fn position_login_status(app: &tauri::AppHandle) -> Result<(), String> {
    let Some(main) = app.get_webview_window("main") else { return Ok(()); };
    let Some(panel) = app.get_webview_window("login-status") else { return Ok(()); };
    if !LOGIN_STATUS_VISIBLE.load(Ordering::SeqCst) || main.is_minimized().unwrap_or(false) {
        let _ = panel.hide();
        return Ok(());
    }
    let (left, top, right, bottom) = visible_window_bounds(&main)?;
    let width = (320.0 * main.scale_factor().map_err(|e| e.to_string())?).round() as i32;
    let monitor = main.current_monitor().map_err(|e| e.to_string())?
        .or(app.primary_monitor().map_err(|e| e.to_string())?);
    let place = || -> Result<(), String> {
        let (il, it, ir, ib) = window_insets(&panel)?;
        update_login_status_side(&main, left, right, width, il, ir)?;
        let outer_width = (width + il + ir).max(1);
        let outer_height = (bottom - top + it + ib).max(1);
        let x = if LOGIN_STATUS_LEFT.load(Ordering::SeqCst) { left - outer_width } else { right };
        let bounds = (x, top - it, outer_width, outer_height);
        let bounds = if let Some(monitor) = &monitor {
            let area = monitor.work_area();
            fit_login_status_bounds(bounds, (
                area.position.x, area.position.y, area.size.width as i32, area.size.height as i32,
            ))
        } else {
            bounds
        };
        place_login_status_window(&panel, bounds)
    };
    place()?;
    if panel.is_visible().map_err(|e| e.to_string())? { return Ok(()); }
    panel.show().map_err(|e| e.to_string())?;
    place()
}

#[tauri::command(async)]
fn set_login_status_visible(app: tauri::AppHandle, window: tauri::WebviewWindow, visible: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("当前窗口无权控制登录状态窗口".to_string());
    }
    LOGIN_STATUS_VISIBLE.store(visible, Ordering::SeqCst);
    if visible {
        // 每次打开先按默认靠右定位；之后移动或缩放主窗时再由 position_login_status 自动切换。
        LOGIN_STATUS_LEFT.store(false, Ordering::SeqCst);
    }
    let Some(main) = app.get_webview_window("main") else { return Ok(()); };
    if !visible {
        if let Some(panel) = app.get_webview_window("login-status") { panel.destroy().map_err(|e| e.to_string())?; }
        let restore_maximized = LOGIN_STATUS_RESTORE.lock().map_err(|e| e.to_string())?.take().is_some();
        if restore_maximized { main.maximize().map_err(|e| e.to_string())?; }
        return Ok(());
    }
    if app.get_webview_window("login-status").is_none() {
        let builder = WebviewWindowBuilder::new(&app, "login-status", WebviewUrl::App("index.html".into()))
            .title("AutoLogin 登录状态").inner_size(320.0, 640.0).decorations(false)
            .resizable(false).skip_taskbar(true).visible(false).focused(false);
        #[cfg(windows)]
        let builder = builder.owner(&main).map_err(|e| e.to_string())?;
        let panel = builder.build().map_err(|e| e.to_string())?;
        #[cfg(windows)]
        disable_default_context_menu(&panel)?;
    }
    let restoring_maximized = LOGIN_STATUS_RESTORE.lock().map_err(|e| e.to_string())?.is_some();
    let needs_docked_fit = main.is_maximized().unwrap_or(false) || restoring_maximized;
    if needs_docked_fit {
        fit_maximized_with_login_status(&main)?;
    }
    position_login_status(&app)?;
    if needs_docked_fit {
        // 新建的状态窗口在首次显示前可能还拿不到真实的 DWM 边框内嵌值。
        // 显示并完成一次校准后重新计算主窗宽度，避免最大化时右侧内容越出工作区。
        fit_maximized_with_login_status(&main)?;
        position_login_status(&app)?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .on_window_event(|window, event| {
            // 悬浮球是独立窗口：主窗口关闭时必须一并销毁，否则 Tauri 认为还有
            // 窗口存活，进程会留着悬浮球继续跑（桌面残留 + 任务管理器驻留）。
            if window.label() != "main" {
                return;
            }
            match event {
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. } => {
                    let _ = position_login_status(window.app_handle());
                    if LOGIN_STATUS_VISIBLE.load(Ordering::SeqCst) && !LOGIN_STATUS_FITTING.load(Ordering::SeqCst) {
                        if let Some(main) = window.app_handle().get_webview_window("main") {
                            if main.is_maximized().unwrap_or(false) {
                                std::thread::spawn(move || { let _ = fit_maximized_with_login_status(&main); let _ = position_login_status(main.app_handle()); });
                            }
                        }
                    }
                }
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    static CLOSING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
                    api.prevent_close();
                    if CLOSING.swap(true, Ordering::SeqCst) { return; }
                    let app = window.app_handle().clone();
                    tauri::async_runtime::spawn(async move {
                        let backend = app.state::<BackendState>().0.clone();
                        match backend.request("app:prepare-exit".into(), vec![], "main".into()).await {
                            Ok(_) => exit_app(&app),
                            Err(error) => {
                                CLOSING.store(false, Ordering::SeqCst);
                                if let Some(main) = app.get_webview_window("main") {
                                    let _ = main.eval(&format!("alert({})", json!(format!("保存失败，请重试关闭：{error}"))));
                                }
                            }
                        }
                    });
                    if let Some(panel) = window.app_handle().get_webview_window("login-status") { let _ = panel.destroy(); }
                    destroy_recording_hud(window.app_handle());
                }
                tauri::WindowEvent::Destroyed => {
                    destroy_recording_hud(window.app_handle());
                    // 主窗口已销毁就兜底结束事件循环。放到独立线程里调 exit，
                    // 避免在窗口事件回调内部重入事件循环。
                    let app = window.app_handle().clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(50));
                        app.exit(0);
                    });
                }
                _ => {}
            }
        });

    #[cfg(feature = "devtools")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        backend_call,
        open_path,
        window_action,
        set_login_status_visible,
        open_devtools,
        set_recording_hud_visible,
        open_hud_menu,
        close_hud_menu,
        set_hud_size,
        start_hud_drag,
        take_hud_drag_moved,
        request_recording_finish,
        set_recording_hotkey
    ]);
    #[cfg(not(feature = "devtools"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        backend_call,
        open_path,
        window_action,
        set_login_status_visible,
        set_recording_hud_visible,
        open_hud_menu,
        close_hud_menu,
        set_hud_size,
        start_hud_drag,
        take_hud_drag_moved,
        request_recording_finish,
        set_recording_hotkey
    ]);

    let app = builder
        .setup(|app| {
            let backend = BackendClient::start(app.handle().clone())
                .map_err(|error| -> Box<dyn std::error::Error> { error.into() })?;
            app.manage(BackendState(Arc::new(backend)));
            #[cfg(windows)]
            session_lock::install(app.state::<BackendState>().0.clone())
                .map_err(|error| -> Box<dyn std::error::Error> { error.into() })?;
            #[cfg(windows)]
            recording_hotkeys::install(app.handle().clone());
            #[cfg(windows)]
            register_database_file_icon(app.handle());
            #[cfg(windows)]
            if let Some(main_window) = app.get_webview_window("main") {
                install_main_webview_policies(&main_window)
                    .map_err(|error| -> Box<dyn std::error::Error> { error.into() })?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start AutoLogin");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            destroy_recording_hud(app_handle);
            if let Some(state) = app_handle.try_state::<BackendState>() {
                state.0.shutdown();
            }
        }
    });
}
