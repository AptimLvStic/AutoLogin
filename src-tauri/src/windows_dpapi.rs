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

fn base64_encode(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = chunk[0] as u32;
        let second = chunk.get(1).copied().unwrap_or(0) as u32;
        let third = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (first << 16) | (second << 8) | third;
        encoded.push(ALPHABET[((triple >> 18) & 0x3f) as usize] as char);
        encoded.push(ALPHABET[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            encoded.push(ALPHABET[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            encoded.push('=');
        }
        if chunk.len() > 2 {
            encoded.push(ALPHABET[(triple & 0x3f) as usize] as char);
        } else {
            encoded.push('=');
        }
    }
    encoded
}

fn base64_decode(text: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = text.bytes().filter(|byte| !byte.is_ascii_whitespace()).collect();
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    if !cleaned.len().is_multiple_of(4) {
        return Err("本地加密数据格式不正确".to_string());
    }
    let chunk_count = cleaned.len() / 4;
    let mut decoded = Vec::with_capacity(chunk_count * 3);
    for (chunk_index, chunk) in cleaned.chunks(4).enumerate() {
        let mut value = 0u32;
        let mut padding = 0usize;
        for (index, byte) in chunk.iter().enumerate() {
            let sextet = match *byte {
                b'A'..=b'Z' => (*byte - b'A') as u32,
                b'a'..=b'z' => (*byte - b'a') as u32 + 26,
                b'0'..=b'9' => (*byte - b'0') as u32 + 52,
                b'+' => 62,
                b'/' => 63,
                b'=' => {
                    padding += 1;
                    0
                }
                _ => return Err("本地加密数据格式不正确".to_string()),
            };
            if *byte == b'=' && index < 2 {
                return Err("本地加密数据格式不正确".to_string());
            }
            if *byte != b'=' && padding > 0 {
                return Err("本地加密数据格式不正确".to_string());
            }
            value = (value << 6) | sextet;
        }
        if padding > 0 && chunk_index != chunk_count - 1 {
            return Err("本地加密数据格式不正确".to_string());
        }
        decoded.push((value >> 16) as u8);
        if padding < 2 {
            decoded.push((value >> 8) as u8);
        }
        if padding == 0 {
            decoded.push(value as u8);
        }
    }
    Ok(decoded)
}

fn bytes_from_value(value: Option<&Value>) -> Result<Vec<u8>, String> {
    let Some(value) = value else {
        return Err("缺少本地加密数据".to_string());
    };
    // 新格式是 base64 字符串；仍接受旧版本的 JSON 数字数组，避免历史数据读不回来。
    if let Some(text) = value.as_str() {
        return base64_decode(text);
    }
    let items = value
        .as_array()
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
    Ok(json!({ "data": base64_encode(&sealed) }))
}

pub fn unprotect_payload(payload: &Value) -> Result<Value, String> {
    let data = bytes_from_value(payload.get("data"))?;
    if data.is_empty() {
        return Err("本地加密数据为空".to_string());
    }
    let entropy = entropy_from_payload(payload);
    let opened = unprotect(&data, &entropy)?;
    Ok(json!({ "data": base64_encode(&opened) }))
}

#[cfg(test)]
mod tests {
    use super::{base64_decode, base64_encode, bytes_from_value};
    use serde_json::json;

    #[test]
    fn base64_roundtrip_matches_standard_padding() {
        for bytes in [b"".as_slice(), b"f", b"fo", b"foo", b"hello world"] {
            let encoded = base64_encode(bytes);
            assert_eq!(base64_decode(&encoded).expect("解码"), bytes);
        }
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"hello world"), "aGVsbG8gd29ybGQ=");
    }

    #[test]
    fn payload_accepts_base64_and_legacy_number_arrays() {
        let bytes: Vec<u8> = (0..=255).collect();
        let from_text = bytes_from_value(Some(&json!(base64_encode(&bytes)))).expect("base64");
        let from_array = bytes_from_value(Some(&json!(bytes))).expect("数组");
        assert_eq!(from_text, bytes);
        assert_eq!(from_array, bytes);
        assert!(bytes_from_value(Some(&json!("不是base64"))).is_err());
    }
}
