// 防止在 Windows 释放模式下弹出控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    if std::env::args().any(|arg| arg.eq_ignore_ascii_case("--uninstall")) {
        if let Ok(current) = std::env::current_exe() {
            let temp = std::env::temp_dir().join(format!("autologin-uninstall-{}.exe", std::process::id()));
            if std::fs::copy(current, &temp).is_ok() && std::process::Command::new(temp).arg("--uninstall-temp").spawn().is_ok() {
                return;
            }
        }
    }
    // 调用 lib.rs 里的 run 函数
    autologin_setup_lib::run();
}
