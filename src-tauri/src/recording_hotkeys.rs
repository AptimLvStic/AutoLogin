use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{PeekMessageW, MSG, PM_REMOVE, WM_HOTKEY};

struct Update {
    action: String,
    shortcut: String,
    reply: mpsc::SyncSender<Result<(), String>>,
}

static UPDATES: Mutex<Option<mpsc::Sender<Update>>> = Mutex::new(None);

fn parse_shortcut(shortcut: &str) -> Result<(u32, u32), String> {
    let parts: Vec<_> = shortcut.split('+').collect();
    if parts.len() < 2 { return Err("请使用 Ctrl、Alt 或 Shift 组合键".into()); }
    let mut modifiers = MOD_NOREPEAT;
    for part in &parts[..parts.len() - 1] {
        let modifier = match *part {
            "Ctrl" => MOD_CONTROL,
            "Alt" => MOD_ALT,
            "Shift" => MOD_SHIFT,
            _ => return Err("不支持此快捷键修饰键".into()),
        };
        if modifiers & modifier != 0 { return Err("快捷键修饰键重复".into()); }
        modifiers |= modifier;
    }
    let key = parts[parts.len() - 1];
    let virtual_key = if key.len() == 1 && key.as_bytes()[0].is_ascii_alphanumeric() {
        key.as_bytes()[0].to_ascii_uppercase() as u32
    } else if key == "Enter" { 0x0D }
    else if key == "Space" { 0x20 }
    else if let Some(number) = key.strip_prefix('F').and_then(|n| n.parse::<u32>().ok()) {
        if !(1..=12).contains(&number) { return Err("仅支持 F1 至 F12".into()); }
        0x70 + number - 1
    } else { return Err("请使用字母、数字、空格、回车或 F1 至 F12".into()); };
    Ok((modifiers, virtual_key))
}

pub fn update(action: String, shortcut: String) -> Result<(), String> {
    parse_shortcut(&shortcut)?;
    let (reply, response) = mpsc::sync_channel(1);
    let sender = UPDATES.lock().map_err(|_| "快捷键服务不可用")?
        .clone().ok_or("快捷键服务尚未启动")?;
    sender.send(Update { action, shortcut, reply }).map_err(|_| "快捷键服务不可用")?;
    response.recv_timeout(Duration::from_secs(3)).map_err(|_| "设置快捷键超时")?
}

pub fn install(app: tauri::AppHandle) {
    let (sender, receiver) = mpsc::channel::<Update>();
    if let Ok(mut updates) = UPDATES.lock() { *updates = Some(sender); }
    std::thread::spawn(move || {
        let mut bindings: Vec<(&str, &str, i32, Option<(u32, u32)>)> = vec![
            ("copy-username", "Ctrl+Shift+U", 0xA101, None),
            ("copy-password", "Ctrl+Shift+P", 0xA102, None),
            ("copy-otp", "Ctrl+Shift+O", 0xA104, None),
            ("finish-recording", "Ctrl+Shift+Enter", 0xA103, None),
        ];
        for (_, shortcut, id, active) in &mut bindings {
            let pair = parse_shortcut(shortcut).expect("valid default shortcut");
            if unsafe { RegisterHotKey(std::ptr::null_mut(), *id, pair.0, pair.1) } != 0 {
                *active = Some(pair);
            }
        }
        loop {
            unsafe {
                let mut message: MSG = std::mem::zeroed();
                while PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                    if message.message != WM_HOTKEY { continue; }
                    let Some((action, _, _, _)) = bindings.iter().find(|(_, _, id, active)|
                        *id == message.wParam as i32 && active.is_some()) else { continue; };
                    let target = if *action == "finish-recording" || app.get_webview_window("recording-hud").is_none() { "main" } else { "recording-hud" };
                    let _ = app.emit_to(target, "autologin://recording-shortcut", serde_json::json!({ "action": action }));
                }
            }
            match receiver.recv_timeout(Duration::from_millis(40)) {
                Ok(update) => {
                    let result = (|| {
                        let pair = parse_shortcut(&update.shortcut)?;
                        let index = bindings.iter().position(|(action, _, _, _)| *action == update.action)
                            .ok_or("无效的悬浮球快捷键操作")?;
                        if bindings[index].3 == Some(pair) { return Ok(()); }
                        if bindings.iter().enumerate().any(|(i, (_, _, _, value))| i != index && *value == Some(pair)) {
                            return Err("该快捷键已用于其他悬浮球操作".into());
                        }
                        let old_id = bindings[index].2;
                        let new_id = if old_id < 0xA200 { old_id + 0x100 } else { old_id - 0x100 };
                        if unsafe { RegisterHotKey(std::ptr::null_mut(), new_id, pair.0, pair.1) } == 0 {
                            return Err("快捷键已被系统或其他程序占用，请更换组合键".into());
                        }
                        if bindings[index].3.is_some() { unsafe { UnregisterHotKey(std::ptr::null_mut(), old_id); } }
                        bindings[index].2 = new_id;
                        bindings[index].3 = Some(pair);
                        Ok(())
                    })();
                    let _ = update.reply.send(result);
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {},
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::parse_shortcut;
    #[test]
    fn parses_supported_hotkeys_and_rejects_invalid_keys() {
        assert!(parse_shortcut("Ctrl+Shift+U").is_ok());
        assert!(parse_shortcut("Ctrl+Shift+Enter").is_ok());
        assert!(parse_shortcut("Alt+F12").is_ok());
        assert!(parse_shortcut("F12").is_err());
        assert!(parse_shortcut("Ctrl+F13").is_err());
        assert!(parse_shortcut("Ctrl+?").is_err());
    }
}
