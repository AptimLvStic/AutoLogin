// Windows 实现：注册表写卸载信息 + 开始菜单/桌面 .lnk 快捷方式

use mslnk::ShellLink;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Manager};
use winreg::enums::*;
use winreg::RegKey;

use super::{InstallContext, LogFn};

pub fn default_install_root(app: &AppHandle, app_name: &str) -> Result<PathBuf, String> {
    let base = app.path().local_data_dir().map_err(|e| e.to_string())?;
    Ok(base.join(app_name))
}

/// 读取上次安装位置（NSIS 版安装器写的是带引号的 InstallLocation），用于升级时就地覆盖。
pub fn existing_install_root(app_name: &str) -> Option<PathBuf> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu.open_subkey(uninstall_registry_path(app_name)).ok()?;
    let raw: String = key.get_value("InstallLocation").ok()?;
    let cleaned = raw.trim().trim_matches('"').trim_matches('\'').to_string();
    if cleaned.is_empty() {
        None
    } else {
        Some(PathBuf::from(cleaned))
    }
}

pub fn install_finalize(ctx: &InstallContext, log: LogFn) -> Result<(), String> {

    let target_exe = ctx.install_dir.join(ctx.exe_name);
    if !target_exe.exists() {
        log(format!(
            "解压完成但找不到 {}，跳过快捷方式创建",
            ctx.exe_name
        ));
    } else {
        // 两处快捷方式的路径先算出来：没勾选时也要知道删哪个（升级时得把旧的收掉）。
        let start_menu_lnk = env::var("APPDATA").ok().map(|app_data| {
            PathBuf::from(app_data)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
                .join(format!("{}.lnk", ctx.app_name))
        });
        let desktop_lnk = ctx
            .app
            .path()
            .desktop_dir()
            .ok()
            .map(|desktop| desktop.join(format!("{}.lnk", ctx.app_name)));

        if ctx.start_menu_shortcut {
            if let Some(lnk) = &start_menu_lnk {
                if let Some(parent) = lnk.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                match make_shortcut(ctx, &target_exe, ctx.install_dir, lnk) {
                    Ok(()) => log("开始菜单快捷方式已创建".to_string()),
                    Err(e) => log(format!("开始菜单快捷方式失败: {e}")),
                }
            }
        } else if let Some(lnk) = &start_menu_lnk {
            if lnk.exists() {
                let _ = fs::remove_file(lnk);
            }
            log("按用户选择跳过开始菜单快捷方式".to_string());
        }

        if ctx.desktop_shortcut {
            if let Some(lnk) = &desktop_lnk {
                if let Err(e) = make_shortcut(ctx, &target_exe, ctx.install_dir, lnk) {
                    log(format!("桌面快捷方式失败: {e}"));
                }
            }
        } else if let Some(lnk) = &desktop_lnk {
            if lnk.exists() {
                let _ = fs::remove_file(lnk);
            }
            log("按用户选择跳过桌面快捷方式".to_string());
        }
    }

    // 旧 NSIS 版把开始菜单快捷方式放在 Programs\<AppName>\ 子文件夹里，清掉它，否则开始菜单里会出现两个 AutoLogin。
    cleanup_legacy_start_menu(ctx, log);

    if let Err(e) = register_file_association(ctx) {
        log(format!("写入 .autologin 文件关联失败: {e}"));
    }

    write_uninstall_registry(ctx).map_err(|e| format!("创建卸载入口失败: {e}"))?;
    Ok(())
}

fn uninstall_registry_path(app_name: &str) -> String {
    format!(
        "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{}",
        app_name
    )
}

fn start_menu_programs() -> Option<PathBuf> {
    env::var("APPDATA").ok().map(|app_data| {
        PathBuf::from(app_data)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
    })
}

/// 在写入新文件前同步卸载旧 NSIS 版本。使用 _?= 避免卸载器复制到临时目录后提前返回。
pub fn prepare_existing_install(app_name: &str, log: LogFn) -> Result<(), String> {
    let Some(legacy) = existing_install_root(app_name) else { return Ok(()); };
    prepare_legacy_at(&legacy, log, execute_legacy_uninstaller)
}

fn execute_legacy_uninstaller(uninstaller: &Path, legacy: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let status = Command::new(uninstaller)
        .arg("/S")
        // NSIS requires _?= as the last raw argument, including spaces.
        .raw_arg(format!("_?={}", legacy.display()))
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| format!("无法启动旧版本卸载程序: {e}"))?;
    if !status.success() {
        return Err(format!("旧版本卸载失败（退出状态 {status}），请重试"));
    }
    Ok(())
}

fn prepare_legacy_at(
    legacy: &Path,
    log: LogFn,
    run: impl FnOnce(&Path, &Path) -> Result<(), String>,
) -> Result<(), String> {
    let uninstaller = legacy.join("uninstall.exe");
    if !uninstaller.is_file() { return Ok(()); }
    log("正在卸载旧版本，请稍候…".to_string());
    run(&uninstaller, legacy)?;
    log("旧版本卸载完成，正在准备安装…".to_string());
    Ok(())
}

/// 老 NSIS 版：Programs\AutoLogin\AutoLogin.lnk；新版：Programs\AutoLogin.lnk。
fn cleanup_legacy_start_menu(ctx: &InstallContext, log: LogFn) {
    let Some(root) = start_menu_programs() else {
        return;
    };
    let folder = root.join(ctx.app_name);
    if folder.is_dir() {
        match fs::remove_dir_all(&folder) {
            Ok(()) => log("已清理旧版开始菜单快捷方式".to_string()),
            Err(e) => log(format!("清理旧版开始菜单快捷方式失败: {e}")),
        }
    }
}

/// 注册 .autologin 文件关联（新版安装器不走 NSIS，必须自己写，否则新机器上双击 .autologin 打不开）。
fn register_file_association(ctx: &InstallContext) -> std::io::Result<()> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (classes, _) = hkcu.create_subkey("Software\\Classes")?;

    let (ext, _) = classes.create_subkey(".autologin")?;
    ext.set_value("", &"AutoLoginVault")?;
    let (prog, _) = classes.create_subkey("AutoLoginVault")?;
    prog.set_value("", &ctx.app_display_name)?;
    let (open_desc, _) = classes.create_subkey("AutoLoginVault\\shell\\open")?;
    open_desc.set_value("", &"Open with AutoLogin")?;
    let (command, _) = classes.create_subkey("AutoLoginVault\\shell\\open\\command")?;
    command.set_value(
        "",
        &format!("\"{}\" \"%1\"", ctx.install_dir.join(ctx.exe_name).display()),
    )?;

    // 文件图标用单独的资源图，随包安装；没有时退回 exe 图标。
    let icon = ctx.install_dir.join("icon-database.ico");
    let icon_value = if icon.exists() {
        format!("\"{}\",0", icon.display())
    } else {
        format!("\"{}\",0", ctx.install_dir.join(ctx.exe_name).display())
    };
    let (icon_key, _) = classes.create_subkey("AutoLoginVault\\DefaultIcon")?;
    icon_key.set_value("", &icon_value)?;

    notify_shell_changed(&ctx.install_dir.join(ctx.exe_name));
    Ok(())
}

pub fn launch_installed_app(
    app: &AppHandle,
    app_name: &str,
    exe_name: &str,
) -> Result<(), String> {
    // 优先从注册表读 InstallLocation
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let install_dir: Option<PathBuf> = hkcu
        .open_subkey(uninstall_registry_path(app_name))
        .ok()
        .and_then(|k| k.get_value::<String, _>("InstallLocation").ok())
        .map(PathBuf::from);

    let exe_path = match install_dir {
        Some(dir) => dir.join(exe_name),
        None => default_install_root(app, app_name)?.join(exe_name),
    };

    if exe_path.exists() {
        Command::new(&exe_path)
            .current_dir(exe_path.parent().unwrap_or(Path::new(".")))
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    } else {
        Err(format!("找不到已安装的程序：{}", exe_path.display()))
    }
}

fn notify_shell_changed(path: &Path) {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{
        SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNE_CREATE, SHCNF_IDLIST, SHCNF_PATHW,
    };
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        SHChangeNotify(
            SHCNE_CREATE as i32,
            SHCNF_PATHW,
            wide.as_ptr() as *const _,
            std::ptr::null(),
        );
        SHChangeNotify(
            SHCNE_ASSOCCHANGED as i32,
            SHCNF_IDLIST,
            std::ptr::null(),
            std::ptr::null(),
        );
    }
}

fn make_shortcut(
    ctx: &InstallContext,
    target_exe: &Path,
    install_dir: &Path,
    lnk_path: &Path,
) -> Result<(), String> {
    let mut sl = ShellLink::new(target_exe).map_err(|e| format!("ShellLink::new: {e}"))?;
    sl.set_name(Some(ctx.app_display_name.to_string()));
    sl.set_working_dir(Some(install_dir.to_string_lossy().to_string()));
    sl.set_icon_location(Some(target_exe.to_string_lossy().to_string()));
    sl.create_lnk(lnk_path)
        .map_err(|e| format!("create_lnk {}: {e}", lnk_path.display()))?;
    notify_shell_changed(lnk_path);
    Ok(())
}

fn dir_size_kb(path: &Path) -> u64 {
    fn walk(p: &Path) -> u64 {
        let mut sum: u64 = 0;
        if let Ok(rd) = fs::read_dir(p) {
            for entry in rd.flatten() {
                if let Ok(ft) = entry.file_type() {
                    if ft.is_dir() {
                        sum += walk(&entry.path());
                    } else if let Ok(m) = entry.metadata() {
                        sum += m.len();
                    }
                }
            }
        }
        sum
    }
    walk(path) / 1024
}

fn write_uninstall_registry(ctx: &InstallContext) -> std::io::Result<()> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu.create_subkey(uninstall_registry_path(ctx.app_name))?;

    let exe_path = ctx.install_dir.join(ctx.exe_name);
    let install_dir_str = ctx.install_dir.to_string_lossy().to_string();

    key.set_value("DisplayName", &ctx.app_display_name)?;
    key.set_value("DisplayVersion", &ctx.app_version)?;
    key.set_value("Publisher", &ctx.app_publisher)?;
    key.set_value("DisplayIcon", &exe_path.to_string_lossy().to_string())?;
    key.set_value("InstallLocation", &install_dir_str)?;
    key.set_value("EstimatedSize", &(dir_size_kb(ctx.install_dir) as u32))?;
    key.set_value("NoModify", &1u32)?;
    key.set_value("NoRepair", &1u32)?;

    let installed_uninstaller = ctx.install_dir.join("AutoLogin-Uninstall.exe");
    let current_exe = env::current_exe()?;
    fs::copy(current_exe, &installed_uninstaller)?;
    let uninstall_cmd = format!("\"{}\" --uninstall", installed_uninstaller.display());
    key.set_value("UninstallString", &uninstall_cmd)?;
    let _ = key.delete_value("QuietUninstallString");
    Ok(())
}

/// 删除程序文件和系统集成；数据库位于独立的数据目录，不在卸载范围内。
pub fn uninstall_installed_app(app: &AppHandle, app_name: &str, exe_name: &str) -> Result<(), String> {
    let dir = existing_install_root(app_name).ok_or("找不到安装位置")?;
    if !dir.join(exe_name).is_file() { return Err("安装目录中找不到应用程序，已停止卸载".to_string()); }
    remove_installed_files(&dir, exe_name)?;
    if let Some(root) = start_menu_programs() {
        let _ = fs::remove_file(root.join(format!("{app_name}.lnk")));
        let _ = fs::remove_dir_all(root.join(app_name));
    }
    if let Ok(desktop) = app.path().desktop_dir() {
        let _ = fs::remove_file(desktop.join(format!("{app_name}.lnk")));
    }
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(uninstall_registry_path(app_name));
    let _ = hkcu.delete_subkey_all("Software\\Classes\\AutoLoginVault");
    let _ = hkcu.delete_subkey_all("Software\\Classes\\.autologin");
    Ok(())
}

fn remove_installed_files(dir: &Path, exe_name: &str) -> Result<(), String> {
    // 仅删除本安装包登记的文件；保留用户放入安装目录的其他文件。
    let mut archive_bytes = Vec::new();
    std::io::Read::read_to_end(&mut brotli_decompressor::Decompressor::new(std::io::Cursor::new(crate::PAYLOAD_BYTES), 8192), &mut archive_bytes)
        .map_err(|e| format!("无法读取安装清单：{e}"))?;
    let mut archive = tar::Archive::new(std::io::Cursor::new(archive_bytes));
    let mut installed_files = Vec::new();
    for entry in archive.entries().map_err(|e| format!("无法读取安装清单：{e}"))? {
        let entry = entry.map_err(|e| format!("无法读取安装清单：{e}"))?;
        if !entry.header().entry_type().is_file() { continue; }
        let relative = entry.path().map_err(|e| format!("无效的安装清单路径：{e}"))?;
        if !relative.components().all(|part| matches!(part, std::path::Component::Normal(_))) {
            return Err("安装清单包含无效路径".into());
        }
        installed_files.push(dir.join(relative.as_ref()));
    }
    installed_files.sort_by_key(|path| path == &dir.join(exe_name));
    for path in installed_files {
        if path.exists() { fs::remove_file(&path).map_err(|e| format!("无法删除 {}：{e}", path.display()))?; }
    }
    let uninstaller = dir.join("AutoLogin-Uninstall.exe");
    if uninstaller.exists() { fs::remove_file(&uninstaller).map_err(|e| format!("无法删除卸载程序：{e}"))?; }
    for name in ["backend", "bin", "ocr"] { let _ = fs::remove_dir(dir.join(name)); }
    let _ = fs::remove_dir(&dir);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn test_dir(name: &str) -> PathBuf {
        let base = std::env::var_os("AUTOLOGIN_TEST_DIR").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
        base.join(format!("autologin-{name}-{}", std::process::id()))
    }

    #[test]
    fn legacy_uninstall_failure_stops_and_can_retry() {
        use std::sync::Mutex;
        let dir = test_dir("legacy-failure");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("uninstall.exe"), b"mock").unwrap();
        fs::write(dir.join("vault.autologin"), b"user-data").unwrap();
        let logs = Mutex::new(Vec::<String>::new());
        let log = |message: String| logs.lock().unwrap().push(message);
        let result = prepare_legacy_at(&dir, &log, |exe, root| {
            assert_eq!(exe, root.join("uninstall.exe"));
            assert_eq!(logs.lock().unwrap().as_slice(), ["正在卸载旧版本，请稍候…"]);
            Err("模拟旧卸载器失败".into())
        });
        assert!(result.is_err());
        assert!(dir.join("vault.autologin").exists());
        prepare_legacy_at(&dir, &log, |exe, _| { fs::remove_file(exe).map_err(|e| e.to_string()) }).unwrap();
        assert!(!dir.join("uninstall.exe").exists());
        assert_eq!(fs::read(dir.join("vault.autologin")).unwrap(), b"user-data");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn legacy_subprocess_waits_and_retries_with_spaced_path() {
        let dir = test_dir("legacy executable with spaces");
        fs::create_dir_all(&dir).unwrap();
        let source = dir.join("fake.rs");
        fs::write(&source, r#"
            use std::{env, fs, thread, time::Duration};
            #[link(name = "kernel32")]
            unsafe extern "system" { fn GetCommandLineW() -> *const u16; }
            fn main() {
                let root = env::current_exe().unwrap().parent().unwrap().to_path_buf();
                let p = unsafe { GetCommandLineW() };
                let mut len = 0;
                while unsafe { *p.add(len) } != 0 { len += 1; }
                let command = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, len) });
                fs::write(root.join("command-line.txt"), command).unwrap();
                thread::sleep(Duration::from_millis(250));
                if root.join("fail").exists() { std::process::exit(7); }
            }
        "#).unwrap();
        let exe = dir.join("uninstall.exe");
        let compile = Command::new("rustc").env("TEMP", &dir).env("TMP", &dir).arg("--edition=2021").arg(&source).arg("-o").arg(&exe).status().unwrap();
        assert!(compile.success());
        fs::write(dir.join("fail"), b"fail once").unwrap();
        let log = |_message: String| {};
        let started = std::time::Instant::now();
        assert!(prepare_legacy_at(&dir, &log, execute_legacy_uninstaller).is_err());
        assert!(started.elapsed() >= std::time::Duration::from_millis(200));
        let command = fs::read_to_string(dir.join("command-line.txt")).unwrap();
        assert!(command.contains(" /S "));
        assert!(command.contains(&format!("_?={}", dir.display())));
        fs::remove_file(dir.join("fail")).unwrap();
        prepare_legacy_at(&dir, &log, execute_legacy_uninstaller).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn install_overwrite_failure_retry_and_uninstall_keep_user_data() {
        let dir = test_dir("install-cycle");
        fs::create_dir_all(&dir).unwrap();
        let log = |_message: String| {};
        let progress = |_percent: u32| {};
        crate::extract_payload(&dir, &log, &progress).unwrap();
        assert!(dir.join("AutoLogin.exe").is_file());
        fs::write(dir.join("my-database.autologin"), b"keep-me").unwrap();
        fs::write(dir.join("uninstall.exe"), b"simulated old uninstaller").unwrap();
        prepare_legacy_at(&dir, &log, |exe, _| fs::remove_file(exe).map_err(|e| e.to_string())).unwrap();
        assert!(!dir.join("uninstall.exe").exists());
        let backend = dir.join("backend").join("backend.cjs");
        fs::remove_file(&backend).unwrap();
        fs::create_dir(&backend).unwrap();
        assert!(crate::extract_payload(&dir, &log, &progress).is_err());
        assert_eq!(fs::read(dir.join("my-database.autologin")).unwrap(), b"keep-me");
        fs::remove_dir(&backend).unwrap();
        crate::extract_payload(&dir, &log, &progress).unwrap();
        assert!(backend.is_file());
        remove_installed_files(&dir, "AutoLogin.exe").unwrap();
        assert!(!dir.join("AutoLogin.exe").exists());
        assert_eq!(fs::read(dir.join("my-database.autologin")).unwrap(), b"keep-me");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn uninstall_preserves_files_outside_the_install_manifest() {
        let base = std::env::var_os("AUTOLOGIN_TEST_DIR").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
        let dir = base.join(format!("autologin-uninstall-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("AutoLogin.exe"), b"program").unwrap();
        fs::write(dir.join("my-database.autologin"), b"user-data").unwrap();
        remove_installed_files(&dir, "AutoLogin.exe").unwrap();
        assert!(!dir.join("AutoLogin.exe").exists());
        assert_eq!(fs::read(dir.join("my-database.autologin")).unwrap(), b"user-data");
        fs::remove_dir_all(dir).unwrap();
    }
}
