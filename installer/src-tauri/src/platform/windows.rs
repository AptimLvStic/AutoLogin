// Windows 实现：注册表写卸载信息 + 开始菜单/桌面 .lnk 快捷方式

use mslnk::ShellLink;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;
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

pub fn install_finalize(ctx: &InstallContext, log: LogFn) {
    // 覆盖安装：先把装在别处的旧版本收干净，避免新旧两套并存。
    cleanup_legacy_install(ctx, log);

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

    if let Err(e) = write_uninstall_registry(ctx) {
        log(format!("写入卸载注册表失败: {e}"));
    }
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

fn same_dir(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => a
            .to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .eq_ignore_ascii_case(b.to_string_lossy().trim_end_matches(['\\', '/'])),
    }
}

/// 旧版本装在别的目录时（老 NSIS 版可能装在 D:\Tools\AutoLogin，新版默认目录在 %LOCALAPPDATA%），
/// 先跑旧版卸载器把它收掉，再删残留目录，否则用户会看到两个版本。
fn cleanup_legacy_install(ctx: &InstallContext, log: LogFn) {
    let Some(legacy) = existing_install_root(ctx.app_name) else {
        return;
    };
    if same_dir(&legacy, ctx.install_dir) || !legacy.exists() {
        return;
    }

    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let uninstaller = legacy.join("uninstall.exe");
    if uninstaller.exists() {
        log(format!("发现旧版本安装在 {}，正在卸载", legacy.display()));
        let _ = Command::new(&uninstaller)
            .arg("/S")
            .creation_flags(CREATE_NO_WINDOW)
            .status();
        // NSIS 卸载器会立刻返回、真正删除在后台，等目录消失再继续。
        for _ in 0..40 {
            if !legacy.exists() {
                break;
            }
            thread::sleep(Duration::from_millis(500));
        }
    }

    if legacy.exists() {
        match fs::remove_dir_all(&legacy) {
            Ok(()) => log(format!("已删除旧版本目录 {}", legacy.display())),
            Err(e) => log(format!("删除旧版本目录失败: {e}")),
        }
    }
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

    let appdata = env::var("APPDATA").unwrap_or_default();
    let start_menu_lnk = format!(
        "{}\\Microsoft\\Windows\\Start Menu\\Programs\\{}.lnk",
        appdata, ctx.app_name
    );
    let desktop_lnk_pattern = format!("$env:USERPROFILE + '\\Desktop\\{}.lnk'", ctx.app_name);

    let legacy_menu_dir = format!(
        "{}\\Microsoft\\Windows\\Start Menu\\Programs\\{}",
        appdata, ctx.app_name
    );
    let uninstall_cmd = format!(
        "powershell.exe -NoProfile -WindowStyle Hidden -Command \"\
            Remove-Item -LiteralPath '{lnk}' -Force -ErrorAction SilentlyContinue; \
            Remove-Item -LiteralPath '{menu}' -Recurse -Force -ErrorAction SilentlyContinue; \
            Remove-Item -LiteralPath ({desk}) -Force -ErrorAction SilentlyContinue; \
            Remove-Item -LiteralPath '{dir}' -Recurse -Force -ErrorAction SilentlyContinue; \
            Remove-Item -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{name}' -Recurse -Force -ErrorAction SilentlyContinue; \
            Remove-Item -LiteralPath 'HKCU:\\Software\\Classes\\AutoLoginVault' -Recurse -Force -ErrorAction SilentlyContinue; \
            Remove-Item -LiteralPath 'HKCU:\\Software\\Classes\\.autologin' -Recurse -Force -ErrorAction SilentlyContinue\"",
        lnk = start_menu_lnk,
        menu = legacy_menu_dir,
        desk = desktop_lnk_pattern,
        dir = install_dir_str,
        name = ctx.app_name,
    );
    key.set_value("UninstallString", &uninstall_cmd)?;
    key.set_value("QuietUninstallString", &uninstall_cmd)?;
    Ok(())
}
