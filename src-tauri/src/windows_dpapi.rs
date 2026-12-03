//! Windows DPAPI：给「统一账号」这类必须明文可读的数据再加一层系统级保护。
//!
//! 走 CryptProtectData / CryptUnprotectData，作用域是「当前 Windows 用户 + 这台电脑」：
//! 密文拷到别的账号或别的机器上解不开，所以就算整个数据目录被拿走，
//! 里面的统一账号密码与 OTP 密钥也读不出来。

use serde_json::{Value, json};
use std::ptr;
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{
    CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
};

fn bytes_from_value(value: Option<&Value>) -> Result<Vec<u8>, String> {
    let items = value
        .and_then(Value::as_array)
        .ok_or_else(|| "缺少本地加密数据".to_string())?;
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let byte = item
            .as_u64()
            .ok_or_else(|| "本地加密数据格式不正确".to_string())?;
        out.push(byte as u8);
    }
    Ok(out)
}

fn entropy_from_payload(payload: &Value) -> Vec<u8> {
    payload
        .get("entropy")
        .and_then(Value::as_str)
        .unwrap_or("AutoLogin")
        .as_bytes()
        .to_vec()
}

fn blob_for(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    }
}

/// 把明文按当前 Windows 用户加密。返回的是 DPAPI 原始密文（含它自己的头）。
fn protect(data: &[u8], entropy: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let input = blob_for(data);
        let extra = blob_for(entropy);
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        let ok = CryptProtectData(
            &input,
            ptr::null(),
            &extra,
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        );
        if ok == 0 {
            return Err("Windows DPAPI 加密失败".to_string());
        }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as *mut core::ffi::c_void);
        Ok(bytes)
    }
}

fn unprotect(data: &[u8], entropy: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let input = blob_for(data);
        let extra = blob_for(entropy);
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        let ok = CryptUnprotectData(
            &input,
            ptr::null_mut(),
            &extra,
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        );
        if ok == 0 {
            // 换过 Windows 账号或换过电脑时这里会失败：调用方要保留原文件，别覆盖。
            return Err("Windows DPAPI 解密失败（可能换了 Windows 账号或电脑）".to_string());
        }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as *mut core::ffi::c_void);
        Ok(bytes)
    }
}

pub fn protect_payload(payload: &Value) -> Result<Value, String> {
    let data = bytes_from_value(payload.get("data"))?;
    if data.is_empty() {
        return Err("本地加密数据为空".to_string());
    }
    let entropy = entropy_from_payload(payload);
    let sealed = protect(&data, &entropy)?;
    Ok(json!({ "data": sealed }))
}

pub fn unprotect_payload(payload: &Value) -> Result<Value, String> {
    let data = bytes_from_value(payload.get("data"))?;
    if data.is_empty() {
        return Err("本地加密数据为空".to_string());
    }
    let entropy = entropy_from_payload(payload);
    let opened = unprotect(&data, &entropy)?;
    Ok(json!({ "data": opened }))
}
