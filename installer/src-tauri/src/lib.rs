// AutoLogin 安装程序（基于 fancy-installer 框架）
mod platform;

use std::fs;
use std::io::{copy, Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const APP_NAME: &str = env!("INSTALLER_APP_NAME");
const APP_DISPLAY_NAME: &str = env!("INSTALLER_APP_DISPLAY_NAME");
const APP_PUBLISHER: &str = env!("INSTALLER_APP_PUBLISHER");
const APP_VERSION: &str = env!("INSTALLER_APP_VERSION");
const EXE_NAME: &str = env!("INSTALLER_EXE_NAME");

static CONFIG_JSON: &str = include_str!("../../installer.config.json");
static PAYLOAD_BYTES: &[u8] = include_bytes!("../payload/payload.tar.br");

fn is_demo_mode() -> bool {
    PAYLOAD_BYTES.is_empty()
}

#[tauri::command]
fn get_app_config() -> Result<serde_json::Value, String> {
    let raw: serde_json::Value = serde_json::from_str(CONFIG_JSON)
        .map_err(|e| format!("解析 installer.config.json 失败: {e}"))?;
    Ok(camel_to_snake(&raw))
}

fn camel_to_snake(v: &serde_json::Value) -> serde_json::Value {
    match v {
        serde_json::Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, val) in map {
                out.insert(to_snake(k), camel_to_snake(val));
            }
            serde_json::Value::Object(out)
        }
        serde_json::Value::Array(arr) => {
            serde_json::Value::Array(arr.iter().map(camel_to_snake).collect())
        }
        _ => v.clone(),
    }
}

fn to_snake(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 4);
    for (i, ch) in s.chars().enumerate() {
        if ch.is_ascii_uppercase() {
            if i != 0 {
                out.push('_');
            }
            out.extend(ch.to_lowercase());
        } else {
            out.push(ch);
        }
    }
    out
}

/// 把内嵌的 payload（brotli 压缩的 tar）解到目标目录。
fn extract_payload(
    install_dir: &Path,
    _emit_log: &(dyn Fn(String) + Send + Sync),
    emit_progress: &(dyn Fn(u32) + Send + Sync),
) -> Result<(), String> {
    fs::create_dir_all(install_dir).map_err(|e| format!("创建安装目录失败: {e}"))?;

    let mut tar_buf: Vec<u8> = Vec::new();
    {
        let mut reader = brotli_decompressor::Decompressor::new(Cursor::new(PAYLOAD_BYTES), 8192);
        reader
            .read_to_end(&mut tar_buf)
            .map_err(|e| format!("brotli 解压失败: {e}"))?;
    }

    let total = tar_buf.len() as u64;
    let mut archive = tar::Archive::new(Cursor::new(&tar_buf));
    let entries = archive.entries().map_err(|e| format!("tar 读取失败: {e}"))?;

    let mut written: u64 = 0;
    let mut last_pct: u32 = 0;
    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| format!("读取安装文件失败: {e}"))?;
        let rel_path = entry.path().map_err(|e| format!("安装文件路径无效: {e}"))?.into_owned();
        if !rel_path.components().all(|part| matches!(part, std::path::Component::Normal(_))) {
            return Err("安装文件路径无效".into());
        }
        let outpath = install_dir.join(&rel_path);
        let entry_size = entry.size();
        let entry_type = entry.header().entry_type();
        if entry_type.is_dir() {
            fs::create_dir_all(&outpath).map_err(|e| format!("创建 {} 失败: {e}", outpath.display()))?;
        } else if entry_type.is_file() {
            if let Some(parent) = outpath.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("创建 {} 失败: {e}", parent.display()))?;
            }
            let mut file = fs::File::create(&outpath).map_err(|e| format!("写入 {} 失败: {e}", outpath.display()))?;
            copy(&mut entry, &mut file).map_err(|e| format!("写入 {} 失败: {e}", outpath.display()))?;
            file.flush().map_err(|e| format!("写入 {} 失败: {e}", outpath.display()))?;
        }
        written += entry_size;
        let pct = if total > 0 {
            ((written * 95) / total) as u32
        } else {
            0
        };
        if pct != last_pct {
            last_pct = pct;
            emit_progress(pct);
        }
    }
    Ok(())
}

#[tauri::command]
async fn run_installation(
    app: AppHandle,
    path: String,
    desktop_shortcut: Option<bool>,
    start_menu_shortcut: Option<bool>,
) -> Result<(), String> {
    let install_dir = PathBuf::from(path.trim());
    if !install_dir.is_absolute() || install_dir.parent().is_none() || install_dir.file_name().is_none() {
        return Err("请输入有效的绝对安装目录".into());
    }
    // 老版本前端不传这两个字段时按「都创建」处理。
    let desktop_shortcut = desktop_shortcut.unwrap_or(true);
    let start_menu_shortcut = start_menu_shortcut.unwrap_or(true);

    if is_demo_mode() {
        thread::spawn(move || {
            let _ = app.emit(
                "install-log",
                "演示模式：未打包 payload，仅模拟进度".to_string(),
            );
            for pct in 1u32..=100 {
                thread::sleep(Duration::from_millis(30));
                let _ = app.emit("install-progress", pct);
            }
        });
        return Ok(());
    }

    thread::spawn(move || {
        let app_for_log = app.clone();
        let emit_log = move |msg: String| {
            let _ = app_for_log.emit("install-log", msg);
        };
        let app_for_progress = app.clone();
        let emit_progress = move |pct: u32| {
            let _ = app_for_progress.emit("install-progress", pct);
        };

        // 升级时应用可能还在跑，先结束它，否则旧目录里的文件删不掉、也覆盖不了。
        stop_running_app(EXE_NAME);

        #[cfg(windows)]
        if let Err(error) = platform::prepare_existing_install(APP_NAME, &emit_log) {
            let _ = app.emit("install-error", error);
            return;
        }

        emit_log("正在安装文件…".to_string());
        if let Err(error) = extract_payload(&install_dir, &emit_log, &emit_progress) {
            let _ = app.emit("install-error", error);
            return;
        }

        let log_fn = std::sync::Arc::new(move |m: String| emit_log(m))
            as std::sync::Arc<dyn Fn(String) + Send + Sync>;
        let ctx = platform::InstallContext {
            install_dir: &install_dir,
            app_name: APP_NAME,
            app_display_name: APP_DISPLAY_NAME,
            app_publisher: APP_PUBLISHER,
            app_version: APP_VERSION,
            exe_name: EXE_NAME,
            desktop_shortcut,
            start_menu_shortcut,
            app: &app,
        };
        #[cfg(windows)]
        if let Err(error) = platform::install_finalize(&ctx, &*log_fn) {
            let _ = app.emit("install-error", error);
            return;
        }
        #[cfg(not(windows))]
        platform::install_finalize(&ctx, &*log_fn);

        let _ = app.emit("install-progress", 100u32);
    });
    Ok(())
}

fn preferred_install_dir(app: &AppHandle) -> Option<PathBuf> {
    platform::existing_install_root(APP_NAME)
        .or_else(|| platform::default_install_root(app, APP_NAME).ok())
}

#[tauri::command]
fn default_install_dir(app: AppHandle) -> Result<String, String> {
    let path = preferred_install_dir(&app).ok_or_else(|| "无法确定安装目录".to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn check_dir_status(path: String) -> Result<(bool, bool), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Ok((false, true));
    }
    if !p.is_dir() {
        return Ok((true, false));
    }
    match fs::read_dir(&p) {
        Ok(mut entries) => Ok((true, entries.next().is_none())),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
async fn launch_app(app: AppHandle) -> Result<(), String> {
    platform::launch_installed_app(&app, APP_NAME, EXE_NAME)
}

/// 保留 /S 静默安装；带 /R 的更新显示品牌界面。
fn silent_flags() -> (bool, bool) {
    parse_silent_flags(&std::env::args().collect::<Vec<_>>())
}

fn parse_silent_flags(args: &[String]) -> (bool, bool) {
    let has = |flag: &str| args.iter().any(|a| a.eq_ignore_ascii_case(flag));
    let relaunch = has("/R") || has("--relaunch");
    ((has("/S") || has("--silent")) && !relaunch, relaunch)
}

/// `/D=<目录>`（NSIS 同款写法）可覆盖静默安装位置，CI 与测试用。
fn silent_install_dir_arg() -> Option<PathBuf> {
    let args: Vec<String> = std::env::args().collect();
    let mut iter = args.iter().peekable();
    while let Some(arg) = iter.next() {
        let value = if let Some(rest) = arg.strip_prefix("/D=") {
            Some(rest.to_string())
        } else if let Some(rest) = arg.strip_prefix("--dir=") {
            Some(rest.to_string())
        } else if arg.eq_ignore_ascii_case("/D") || arg.eq_ignore_ascii_case("--dir") {
            iter.peek().map(|next| next.to_string())
        } else {
            None
        };
        if let Some(dir) = value {
            let cleaned = dir.trim().trim_matches('"').to_string();
            if !cleaned.is_empty() {
                return Some(PathBuf::from(cleaned));
            }
        }
    }
    None
}

fn silent_log(message: String) {
    let base = match std::env::var("TEMP") {
        Ok(value) => value,
        Err(_) => return,
    };
    let path = PathBuf::from(base).join("autologin-setup.log");
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{message}");
    }
}

#[cfg(windows)]
fn stop_running_app(exe_name: &str) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // /T 连子进程一起结束：应用退出后本地服务 node.exe 仍会占着安装目录里的文件。
    let _ = std::process::Command::new("taskkill")
        .args(["/IM", exe_name, "/T", "/F"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    thread::sleep(Duration::from_millis(600));
}

#[cfg(not(windows))]
fn stop_running_app(_exe_name: &str) {}

fn run_silent_install(app: AppHandle, relaunch: bool) {
    let install_dir = match silent_install_dir_arg().or_else(|| preferred_install_dir(&app)) {
        Some(path) => path,
        None => {
            silent_log("无法确定安装目录".to_string());
            app.exit(1);
            return;
        }
    };
    silent_log(format!("静默安装到 {}", install_dir.display()));
    stop_running_app(EXE_NAME);

    if is_demo_mode() {
        silent_log("演示模式：没有 payload，直接退出".to_string());
        app.exit(0);
        return;
    }

    let emit_log = |message: String| silent_log(message);
    let emit_progress = |_pct: u32| {};
    #[cfg(windows)]
    if let Err(error) = platform::prepare_existing_install(APP_NAME, &emit_log) {
        silent_log(error);
        app.exit(1);
        return;
    }
    if let Err(error) = extract_payload(&install_dir, &emit_log, &emit_progress) {
        silent_log(format!("静默安装失败: {error}"));
        app.exit(1);
        return;
    }

    let log_fn = std::sync::Arc::new(|m: String| silent_log(m))
        as std::sync::Arc<dyn Fn(String) + Send + Sync>;
    let ctx = platform::InstallContext {
        install_dir: &install_dir,
        app_name: APP_NAME,
        app_display_name: APP_DISPLAY_NAME,
        app_publisher: APP_PUBLISHER,
        app_version: APP_VERSION,
        exe_name: EXE_NAME,
        // 静默安装（应用内更新）没得选，保持和以前一样两个快捷方式都建。
        desktop_shortcut: true,
        start_menu_shortcut: true,
        app: &app,
    };
    #[cfg(windows)]
    if let Err(error) = platform::install_finalize(&ctx, &*log_fn) {
        silent_log(error);
        app.exit(1);
        return;
    }
    #[cfg(not(windows))]
    platform::install_finalize(&ctx, &*log_fn);

    silent_log("静默安装完成".to_string());
    if relaunch {
        if let Err(error) = platform::launch_installed_app(&app, APP_NAME, EXE_NAME) {
            silent_log(format!("启动失败: {error}"));
        }
    }
    app.exit(0);
}

#[tauri::command]
fn get_operation() -> &'static str {
    if std::env::args().any(|arg| arg.eq_ignore_ascii_case("--uninstall-temp") || arg.eq_ignore_ascii_case("--uninstall")) { "uninstall" }
    else if std::env::args().any(|arg| arg.eq_ignore_ascii_case("/R") || arg.eq_ignore_ascii_case("--relaunch")) { "update" }
    else { "install" }
}

#[tauri::command]
async fn run_uninstallation(app: AppHandle) -> Result<(), String> {
    thread::spawn(move || {
        let _ = app.emit("install-log", "正在卸载 AutoLogin…");
        stop_running_app(EXE_NAME);
        #[cfg(windows)]
        let result = platform::uninstall_installed_app(&app, APP_NAME, EXE_NAME);
        #[cfg(not(windows))]
        let result: Result<(), String> = Err("当前平台不支持卸载".into());
        match result {
            Ok(()) => { let _ = app.emit("install-progress", 100u32); },
            Err(error) => { let _ = app.emit("install-error", error); },
        }
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let (silent, relaunch) = silent_flags();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            if silent {
                let handle = app.handle().clone();
                thread::spawn(move || run_silent_install(handle, relaunch));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            run_installation,
            run_uninstallation,
            get_operation,
            launch_app,
            check_dir_status,
            get_app_config,
            default_install_dir
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod installer_flag_tests {
    use super::parse_silent_flags;
    #[test]
    fn legacy_update_flags_show_themed_ui() {
        assert_eq!(parse_silent_flags(&["/S".into(), "/R".into()]), (false, true));
        assert_eq!(parse_silent_flags(&["/R".into()]), (false, true));
        assert_eq!(parse_silent_flags(&["/S".into()]), (true, false));
    }
}
