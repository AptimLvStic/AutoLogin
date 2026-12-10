//! 内嵌浏览器证书错误策略：只有「私有网络地址 + 用户信任的 SPKI 指纹」才放行。
//!
//! Chromium 的 `--ignore-certificate-errors-spki-list` 条目是
//! `base64(SHA-256(SubjectPublicKeyInfo DER))`。这里用同一套算法给 WebView2 的
//! 证书错误处理器做白名单比对，避免为了内网自签证书而全局关掉 TLS 校验：
//! 业务系统如果是自签证书，用户把它的公钥指纹填进设置即可，公网站点仍然严格校验。

use std::sync::Mutex;

use serde_json::Value;

/// 本次会话信任的证书公钥指纹（SPKI SHA-256 base64）。
///
/// 由主进程在解锁与设置变更后通过 `set-trusted-spki` 控制通道整体替换，
/// 进程重启后自动回到空表（严格校验）。
static USER_TRUSTED_SPKI: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// 证书错误的处理结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CertificateErrorDecision {
    /// 仅对本次请求放行。
    Allow,
    /// 交回 WebView2 默认处理：展示证书错误并拒绝加载。
    Default,
}

/// 解析逗号、分号或空白分隔的指纹列表。
///
/// 非法条目被丢弃而不是报错：一个手抖的指纹不该让整份信任表失效，
/// 更不该悄悄放宽校验（丢弃只会更严格）。
pub(crate) fn parse_trusted_spki_list(raw: &str) -> Vec<String> {
    let mut trusted: Vec<String> = Vec::new();
    for entry in raw.split([',', ';', ' ', '\t', '\r', '\n']) {
        let entry = entry.trim();
        if !is_spki_fingerprint(entry) || trusted.iter().any(|item| item == entry) {
            continue;
        }
        trusted.push(entry.to_string());
    }
    trusted
}

/// 用主进程下发的列表整体替换信任表，返回生效的条目数。
///
/// 兼容三种载荷：裸数组、`{"list": [...]}` 或 `{"trustedSpki": [...]}`、分隔字符串。
pub(crate) fn set_trusted_spki(payload: Option<&Value>) -> Result<usize, String> {
    let candidates = match payload {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(items)) => normalize_entries(items.iter().filter_map(Value::as_str)),
        Some(Value::String(raw)) => parse_trusted_spki_list(raw),
        Some(Value::Object(map)) => {
            return set_trusted_spki(map.get("list").or_else(|| map.get("trustedSpki")));
        }
        Some(other) => return Err(format!("证书信任列表格式不正确：{other}")),
    };
    let count = candidates.len();
    let mut trusted = USER_TRUSTED_SPKI
        .lock()
        .map_err(|_| "证书信任列表不可用".to_string())?;
    trusted.clone_from(&candidates);
    Ok(count)
}

/// 当前会话信任的指纹快照；锁中毒时返回空表（回落到严格校验）。
pub(crate) fn trusted_spki_snapshot() -> Vec<String> {
    USER_TRUSTED_SPKI
        .lock()
        .map(|trusted| trusted.clone())
        .unwrap_or_default()
}

/// 只有私有网络地址且指纹命中信任表时才放行证书错误。
///
/// 公网地址一律默认处理：即使指纹在表里，也不能让 `example.com` 之类的站点
/// 用一张被信任的内网证书绕过校验。
pub(crate) fn decide_certificate_error_action(
    request_uri: &str,
    trusted_spki: &[String],
    fingerprint: Option<&str>,
) -> CertificateErrorDecision {
    if !crate::is_private_network_url(request_uri) {
        return CertificateErrorDecision::Default;
    }
    let Some(fingerprint) = fingerprint else {
        return CertificateErrorDecision::Default;
    };
    if trusted_spki.iter().any(|trusted| trusted == fingerprint) {
        CertificateErrorDecision::Allow
    } else {
        CertificateErrorDecision::Default
    }
}

/// 计算 PEM 证书的 SPKI SHA-256 指纹（base64），与 Chromium 白名单条目一致。
pub(crate) fn certificate_spki_fingerprint(certificate_pem: &str) -> Result<String, String> {
    let der = pem_to_der(certificate_pem)?;
    let spki = certificate_spki_der(&der)?;
    let digest = sha256(&spki)?;
    Ok(base64_encode(&digest))
}

fn is_spki_fingerprint(value: &str) -> bool {
    // 32 字节摘要的 base64 是 43 个字符，标准编码再补一个 '='。
    let body = value.strip_suffix('=').unwrap_or(value).as_bytes();
    body.len() == 43 && body.iter().all(|byte| is_base64_character(*byte))
}

fn is_base64_character(byte: u8) -> bool {
    matches!(byte, b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'+' | b'/')
}

fn normalize_entries<'a>(entries: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut trusted: Vec<String> = Vec::new();
    for entry in entries {
        for candidate in parse_trusted_spki_list(entry) {
            if !trusted.contains(&candidate) {
                trusted.push(candidate);
            }
        }
    }
    trusted
}

fn base64_encode(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    let mut encoded = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = u32::from(chunk[0]);
        let second = u32::from(chunk.get(1).copied().unwrap_or(0));
        let third = u32::from(chunk.get(2).copied().unwrap_or(0));
        let triple = (first << 16) | (second << 8) | third;
        encoded.push(ALPHABET[((triple >> 18) & 0x3f) as usize] as char);
        encoded.push(ALPHABET[((triple >> 12) & 0x3f) as usize] as char);
        encoded.push(if chunk.len() > 1 {
            ALPHABET[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        encoded.push(if chunk.len() > 2 {
            ALPHABET[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    encoded
}

fn pem_to_der(pem: &str) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_STRING_BASE64HEADER, CryptStringToBinaryW,
    };

    // CryptStringToBinaryW 按 UTF-16 计数，显式传长度，不依赖尾部零字节。
    let encoded: Vec<u16> = pem.encode_utf16().collect();
    let encoded_length = u32::try_from(encoded.len()).map_err(|_| "证书 PEM 过大".to_string())?;
    let mut der_length = 0u32;
    // 缓冲区为空时 Crypt32 只回报所需长度。
    let ok = unsafe {
        CryptStringToBinaryW(
            encoded.as_ptr(),
            encoded_length,
            CRYPT_STRING_BASE64HEADER,
            std::ptr::null_mut(),
            &mut der_length,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if ok == 0 && der_length == 0 {
        return Err(format!(
            "证书 PEM 解码失败（错误码 {}）",
            unsafe { GetLastError() }
        ));
    }
    let mut der = vec![0u8; der_length as usize];
    let ok = unsafe {
        CryptStringToBinaryW(
            encoded.as_ptr(),
            encoded_length,
            CRYPT_STRING_BASE64HEADER,
            der.as_mut_ptr(),
            &mut der_length,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(format!(
            "证书 PEM 解码失败（错误码 {}）",
            unsafe { GetLastError() }
        ));
    }
    der.truncate(der_length as usize);
    Ok(der)
}

fn certificate_spki_der(der: &[u8]) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    use std::ptr;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Security::Cryptography::{
        CERT_CONTEXT, CERT_QUERY_CONTENT_FLAG_CERT, CERT_QUERY_FORMAT_FLAG_BINARY,
        CERT_QUERY_OBJECT_BLOB, CertCloseStore, CertFreeCertificateContext, CryptQueryObject,
        HCERTSTORE,
    };

    // 与 Crypt32 的 DATA_BLOB 同布局；windows-sys 没有导出这个别名。
    #[repr(C)]
    struct CryptDataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    let blob = CryptDataBlob {
        cb_data: u32::try_from(der.len()).map_err(|_| "证书内容过大".to_string())?,
        pb_data: der.as_ptr().cast_mut(),
    };
    let mut store: HCERTSTORE = ptr::null_mut();
    let mut context: *mut c_void = ptr::null_mut();
    let ok = unsafe {
        CryptQueryObject(
            CERT_QUERY_OBJECT_BLOB,
            ptr::from_ref(&blob).cast::<c_void>(),
            CERT_QUERY_CONTENT_FLAG_CERT,
            CERT_QUERY_FORMAT_FLAG_BINARY,
            0,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            &mut store,
            ptr::null_mut(),
            &mut context,
        )
    };
    if ok == 0 || context.is_null() {
        return Err(format!(
            "证书解析失败（错误码 {}）",
            unsafe { GetLastError() }
        ));
    }
    let context = context.cast::<CERT_CONTEXT>();
    let result = encode_subject_public_key_info(context.cast::<c_void>().cast_const());
    unsafe {
        let _ = CertFreeCertificateContext(context);
        if !store.is_null() {
            let _ = CertCloseStore(store, 0);
        }
    }
    result
}

fn encode_subject_public_key_info(
    certificate_pointer: *const std::ffi::c_void,
) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    use std::ptr;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Security::Cryptography::{
        CERT_CONTEXT, CryptEncodeObjectEx, X509_ASN_ENCODING, X509_PUBLIC_KEY_INFO,
    };

    let context = certificate_pointer.cast::<CERT_CONTEXT>();
    let cert_info = unsafe { (*context).pCertInfo };
    if cert_info.is_null() {
        return Err("证书缺少公钥信息".to_string());
    }
    // SubjectPublicKeyInfo 的 DER 通常只有几百字节，4 KiB 足够 RSA-8192；
    // 缓冲区不足时直接失败并回落到默认校验，绝不放宽证书校验。
    let mut encoded = vec![0u8; 4096];
    let mut encoded_length =
        u32::try_from(encoded.len()).map_err(|_| "证书公钥缓冲区过大".to_string())?;
    let ok = unsafe {
        CryptEncodeObjectEx(
            X509_ASN_ENCODING,
            X509_PUBLIC_KEY_INFO,
            ptr::addr_of!((*cert_info).SubjectPublicKeyInfo).cast::<c_void>(),
            0,
            ptr::null(),
            encoded.as_mut_ptr().cast::<c_void>(),
            &mut encoded_length,
        )
    };
    if ok == 0 {
        return Err(format!(
            "证书公钥编码失败（错误码 {}）",
            unsafe { GetLastError() }
        ));
    }
    encoded.truncate(encoded_length as usize);
    Ok(encoded)
}

fn sha256(data: &[u8]) -> Result<[u8; 32], String> {
    use std::ptr;
    use windows_sys::Win32::Security::Cryptography::{
        BCRYPT_ALG_HANDLE, BCRYPT_HASH_HANDLE, BCRYPT_SHA256_ALGORITHM, BCryptCloseAlgorithmProvider,
        BCryptCreateHash, BCryptDestroyHash, BCryptFinishHash, BCryptHashData,
        BCryptOpenAlgorithmProvider,
    };

    let input_length = u32::try_from(data.len()).map_err(|_| "证书公钥过大".to_string())?;
    const DIGEST_LENGTH: u32 = 32;
    // SAFETY: 句柄都在本函数内创建，返回前按创建顺序反向释放。
    unsafe {
        let mut algorithm: BCRYPT_ALG_HANDLE = ptr::null_mut();
        let mut status = BCryptOpenAlgorithmProvider(
            &mut algorithm,
            BCRYPT_SHA256_ALGORITHM,
            ptr::null(),
            0,
        );
        if status < 0 {
            return Err(format!("BCrypt 打开 SHA-256 失败（状态码 {status:#010x}）"));
        }
        let mut hash: BCRYPT_HASH_HANDLE = ptr::null_mut();
        status = BCryptCreateHash(algorithm, &mut hash, ptr::null_mut(), 0, ptr::null(), 0, 0);
        if status < 0 {
            let _ = BCryptCloseAlgorithmProvider(algorithm, 0);
            return Err(format!(
                "BCrypt 创建 SHA-256 上下文失败（状态码 {status:#010x}）"
            ));
        }
        let mut digest = [0u8; DIGEST_LENGTH as usize];
        status = BCryptHashData(hash, data.as_ptr(), input_length, 0);
        if status >= 0 {
            status = BCryptFinishHash(hash, digest.as_mut_ptr(), DIGEST_LENGTH, 0);
        }
        let _ = BCryptDestroyHash(hash);
        let _ = BCryptCloseAlgorithmProvider(algorithm, 0);
        if status < 0 {
            return Err(format!("BCrypt 计算 SHA-256 失败（状态码 {status:#010x}）"));
        }
        Ok(digest)
    }
}

#[cfg(test)]
mod tests {
    use super::{
        CertificateErrorDecision, base64_encode, certificate_spki_fingerprint,
        decide_certificate_error_action, parse_trusted_spki_list, set_trusted_spki,
        trusted_spki_snapshot,
    };
    use serde_json::json;
    use std::path::PathBuf;

    /// 夹具 `src-tauri/tests/fixtures/test-cert.pem` 的期望指纹：
    /// base64(SHA-256(SubjectPublicKeyInfo DER))，与 Node 的
    /// `crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' })`
    /// 以及 Chromium 的 `--ignore-certificate-errors-spki-list` 条目同源。
    const TEST_CERTIFICATE_SPKI: &str = "LUkiBzuSp0wzf51mhT7WC47wE2rvKjizHZ854pgHq8g=";

    fn fixture_pem() -> String {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("test-cert.pem");
        std::fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("读取测试证书夹具 {} 失败：{error}", path.display()))
    }

    #[test]
    fn base64_matches_rfc4648_vectors() {
        let cases: [(&[u8], &str); 7] = [
            (b"", ""),
            (b"f", "Zg=="),
            (b"fo", "Zm8="),
            (b"foo", "Zm9v"),
            (b"foob", "Zm9vYg=="),
            (b"fooba", "Zm9vYmE="),
            (b"foobar", "Zm9vYmFy"),
        ];
        for (input, expected) in cases {
            assert_eq!(base64_encode(input), expected);
        }
    }

    #[test]
    fn parses_comma_and_whitespace_separated_fingerprints() {
        let first = "A".repeat(43);
        let second = format!("{}=", "B".repeat(43));
        assert_eq!(
            parse_trusted_spki_list(&format!("{first},{second}")),
            vec![first.clone(), second.clone()]
        );
        assert_eq!(
            parse_trusted_spki_list(&format!("{first}\n {second}\t{first}")),
            vec![first.clone(), second.clone()]
        );
        assert!(parse_trusted_spki_list("").is_empty());
        assert!(parse_trusted_spki_list("   ,,, ").is_empty());
        // 长度不对、含非法字符、带多余填充的条目都丢掉。
        assert!(parse_trusted_spki_list("abc").is_empty());
        assert!(parse_trusted_spki_list(&format!("{first}!")).is_empty());
        assert!(parse_trusted_spki_list(&format!("{first}==")).is_empty());
    }

    #[test]
    fn fixture_certificate_matches_expected_spki_fingerprint() {
        let pem = fixture_pem();
        let fingerprint = certificate_spki_fingerprint(&pem).expect("计算夹具证书的 SPKI 指纹");
        assert_eq!(fingerprint, TEST_CERTIFICATE_SPKI);
        assert_eq!(fingerprint.len(), 44);
        assert!(parse_trusted_spki_list(TEST_CERTIFICATE_SPKI).len() == 1);
    }

    #[test]
    fn certificate_errors_need_private_network_and_trusted_spki() {
        let trusted = vec![TEST_CERTIFICATE_SPKI.to_string()];

        assert_eq!(
            decide_certificate_error_action(
                "https://127.0.0.1/login",
                &trusted,
                Some(TEST_CERTIFICATE_SPKI),
            ),
            CertificateErrorDecision::Allow
        );
        assert_eq!(
            decide_certificate_error_action(
                "https://firewall.local/login",
                &trusted,
                Some(TEST_CERTIFICATE_SPKI),
            ),
            CertificateErrorDecision::Allow
        );

        // 未命中信任表。
        assert_eq!(
            decide_certificate_error_action(
                "https://127.0.0.1/login",
                &trusted,
                Some("A".repeat(43).as_str()),
            ),
            CertificateErrorDecision::Default
        );
        // 读不出证书指纹。
        assert_eq!(
            decide_certificate_error_action("https://127.0.0.1/login", &trusted, None),
            CertificateErrorDecision::Default
        );
        // 公网站点即使指纹命中也不放行。
        assert_eq!(
            decide_certificate_error_action(
                "https://example.com/login",
                &trusted,
                Some(TEST_CERTIFICATE_SPKI),
            ),
            CertificateErrorDecision::Default
        );
        // 单标签主机名不再算私有网络。
        assert_eq!(
            decide_certificate_error_action(
                "https://intranet/login",
                &trusted,
                Some(TEST_CERTIFICATE_SPKI),
            ),
            CertificateErrorDecision::Default
        );
        // 明文 HTTP 不会触发证书错误，保持严格策略。
        assert_eq!(
            decide_certificate_error_action(
                "http://127.0.0.1/login",
                &trusted,
                Some(TEST_CERTIFICATE_SPKI),
            ),
            CertificateErrorDecision::Default
        );
    }

    #[test]
    fn set_trusted_spki_replaces_the_runtime_list() {
        let alternate = format!("{}=", "B".repeat(43));
        assert_eq!(
            set_trusted_spki(Some(&json!({ "list": [TEST_CERTIFICATE_SPKI, "not-a-fingerprint"] })))
                .expect("数组载荷"),
            1
        );
        assert_eq!(trusted_spki_snapshot(), vec![TEST_CERTIFICATE_SPKI.to_string()]);

        assert_eq!(
            set_trusted_spki(Some(&json!(format!("{TEST_CERTIFICATE_SPKI},{alternate}"))))
                .expect("字符串载荷"),
            2
        );
        assert_eq!(
            trusted_spki_snapshot(),
            vec![TEST_CERTIFICATE_SPKI.to_string(), alternate.clone()]
        );

        assert_eq!(
            set_trusted_spki(Some(&json!({ "trustedSpki": [alternate] }))).expect("对象载荷"),
            1
        );
        assert_eq!(trusted_spki_snapshot(), vec![alternate]);

        assert_eq!(set_trusted_spki(None).expect("清空"), 0);
        assert!(trusted_spki_snapshot().is_empty());
        assert!(set_trusted_spki(Some(&json!(42))).is_err());
    }
}
