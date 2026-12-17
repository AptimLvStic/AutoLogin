use serde_json::Value;
use std::{collections::HashMap, io::{self, Write}};

const MAX_MESSAGE_BYTES: usize = 32 * 1024 * 1024;
const MAX_CHUNK_BYTES: usize = 2 * 1024 * 1024;
const MAX_ASSEMBLIES: usize = 32;

struct LimitedBuffer(Vec<u8>);

impl Write for LimitedBuffer {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if self.0.len().checked_add(bytes.len()).is_none_or(|n| n > MAX_MESSAGE_BYTES) {
            return Err(io::Error::other("本地服务消息超过 32 MiB 上限"));
        }
        self.0.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> { Ok(()) }
}

pub(crate) fn serialize_bounded(value: &Value) -> Result<Vec<u8>, String> {
    let mut buffer = LimitedBuffer(Vec::new());
    serde_json::to_writer(&mut buffer, value).map_err(|error| error.to_string())?;
    Ok(buffer.0)
}

#[derive(Default)]
pub(crate) struct ChunkBuffer {
    chunks: HashMap<String, Vec<Option<String>>>,
    bytes: usize,
}

impl ChunkBuffer {
    pub(crate) fn push(&mut self, message: &Value) -> Result<Option<Value>, String> {
        let invalid = || "本地服务分片格式不正确".to_string();
        let id = message.get("chunkId").and_then(Value::as_str).ok_or_else(invalid)?;
        let total = message.get("chunkTotal").and_then(Value::as_u64).ok_or_else(invalid)? as usize;
        let index = message.get("chunkIndex").and_then(Value::as_u64).ok_or_else(invalid)? as usize;
        let data = message.get("data").and_then(Value::as_str).ok_or_else(invalid)?;
        if id.is_empty() || id.len() > 128 || total == 0 || total > 4096 || index >= total || data.len() > MAX_CHUNK_BYTES {
            return Err(invalid());
        }
        if !self.chunks.contains_key(id) && self.chunks.len() >= MAX_ASSEMBLIES {
            return Err("本地服务并发分片过多".into());
        }
        if self.bytes.checked_add(data.len()).is_none_or(|n| n > MAX_MESSAGE_BYTES) {
            return Err("本地服务分片超过 32 MiB 上限".into());
        }
        let parts = self.chunks.entry(id.to_string()).or_insert_with(|| vec![None; total]);
        if parts.len() != total || parts[index].is_some() { return Err(invalid()); }
        parts[index] = Some(data.to_string());
        self.bytes += data.len();
        if parts.iter().any(Option::is_none) { return Ok(None); }
        let parts = self.chunks.remove(id).ok_or_else(invalid)?;
        let joined = parts.into_iter().flatten().collect::<String>();
        self.bytes -= joined.len();
        serde_json::from_str(&joined).map(Some).map_err(|_| invalid())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rejects_duplicate_and_oversized_chunks() {
        let mut buffer = ChunkBuffer::default();
        let first = json!({"chunkId":"x","chunkTotal":2,"chunkIndex":0,"data":"a"});
        assert!(buffer.push(&first).unwrap().is_none());
        assert!(buffer.push(&first).is_err());
        let too_large = json!({"chunkId":"y","chunkTotal":1,"chunkIndex":0,"data":"x".repeat(MAX_CHUNK_BYTES + 1)});
        assert!(buffer.push(&too_large).is_err());
    }

    #[test]
    fn enforces_aggregate_limit_across_interleaved_messages() {
        let mut buffer = ChunkBuffer::default();
        let data = "x".repeat(1024 * 1024);
        for index in 0..32 {
            let chunk = json!({"chunkId":"x","chunkTotal":33,"chunkIndex":index,"data":data});
            assert!(buffer.push(&chunk).unwrap().is_none());
        }
        let overflow = json!({"chunkId":"y","chunkTotal":2,"chunkIndex":0,"data":"x"});
        assert!(buffer.push(&overflow).unwrap_err().contains("32 MiB"));
    }

    #[test]
    fn rejects_oversized_serialization() {
        assert!(serialize_bounded(&json!({"value": "x".repeat(MAX_MESSAGE_BYTES)})).unwrap_err().contains("32 MiB"));
    }
}
