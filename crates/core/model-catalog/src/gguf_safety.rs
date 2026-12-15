//! Refuse a booby-trapped GGUF before Ryu installs or loads it (issue #1495).
//!
//! The Hub's LFS checksum proves the uploader's file arrived intact, not that it
//! is clean. Two tricks seen in the wild (malspark.com, November 2026) need no
//! parser bug: a program appended after the last tensor, which llama.cpp never
//! reads but a one-line PowerShell loader extracts, and a chat template that
//! injects a hidden directive telling an agent to run a shell loader.
//!
//! So this walks the whole GGUF header and tensor table, computes where the
//! tensor data must end from the tensor sizes and the file's alignment, and
//! refuses a file that is longer than that, whose padding is not zero, or whose
//! table does not describe a contiguous layout (the same layout rule llama.cpp
//! enforces when it loads). Every `tokenizer.chat_template*` string is then
//! scanned by [`crate::gguf_template_scan`]. Only the header, the table and the
//! padding bytes are read; the weights are seeked over.

use std::fmt;
use std::fs::File;
use std::io::{self, BufReader, Read, Seek, SeekFrom};
use std::path::Path;

use serde::Serialize;

use crate::gguf::ggml_type_traits;

pub use crate::gguf_template_scan::scan_chat_template;

const GGUF_MAGIC: u32 = 0x4655_4747;
/// GGUF's default `general.alignment`.
const DEFAULT_ALIGNMENT: u64 = 32;
/// Larger alignments are not produced by any exporter; a huge value would make
/// "padding" a hiding place of its own.
const MAX_ALIGNMENT: u64 = 1 << 16;
const MAX_KV_COUNT: u64 = 1_000_000;
const MAX_TENSOR_COUNT: u64 = 1_000_000;
const MAX_STRING_LEN: u64 = 64 * 1024 * 1024;
/// llama.cpp refuses more than four dimensions (`GGML_MAX_DIMS`).
const MAX_DIMS: u32 = 4;

/// One reason a GGUF file was refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyFinding {
    /// Stable machine code, e.g. `trailing_data` or `template_shell_loader`.
    pub code: &'static str,
    /// One plain-language clause saying what was found.
    pub detail: String,
}

impl SafetyFinding {
    pub(crate) fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self {
            code,
            detail: detail.into(),
        }
    }
}

/// A GGUF file Ryu refuses to install or load. Carried as the error of an
/// install so the HTTP route can answer 422 with [`UnsafeModelFile::CODE`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnsafeModelFile {
    /// The file name shown to the user.
    pub file: String,
    pub findings: Vec<SafetyFinding>,
}

impl UnsafeModelFile {
    /// Machine code of the install refusal.
    pub const CODE: &'static str = "unsafe_model_file";

    /// The sentence the UI shows as the refusal reason.
    pub fn message(&self) -> String {
        let reasons: Vec<&str> = self.findings.iter().map(|f| f.detail.as_str()).collect();
        format!(
            "Ryu refused {} because it may be booby-trapped: {}. Choose a file from a publisher you trust.",
            self.file,
            reasons.join("; ")
        )
    }

    /// Body of the install route's HTTP 422, in the same shape as an
    /// [`crate::InstallBlock`] refusal so clients show `error` as-is.
    pub fn refusal_json(&self) -> serde_json::Value {
        serde_json::json!({
            "success": false,
            "error": self.message(),
            "code": Self::CODE,
            "message": self.message(),
            "file": self.file,
            "findings": self.findings,
        })
    }
}

impl fmt::Display for UnsafeModelFile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message())
    }
}

impl std::error::Error for UnsafeModelFile {}

/// Inspect a GGUF file on disk. `Ok(vec![])` means it passed. `Err` is only an
/// I/O failure opening or measuring the file; a malformed file is a finding.
pub fn inspect_file(path: &Path) -> io::Result<Vec<SafetyFinding>> {
    let file = File::open(path)?;
    let len = file.metadata()?.len();
    Ok(inspect(&mut BufReader::new(file), len))
}

/// Inspect a GGUF image of `file_len` bytes.
pub fn inspect<R: Read + Seek>(r: &mut R, file_len: u64) -> Vec<SafetyFinding> {
    let parsed = match parse_layout(r, file_len) {
        Ok(parsed) => parsed,
        Err(finding) => return vec![finding],
    };
    let mut findings = parsed.layout_findings;
    for (key, template) in &parsed.templates {
        findings.extend(scan_chat_template(key, template));
    }
    findings
}

/// Refuse `path` when it is not a clean GGUF. `file` names it in the message.
pub fn ensure_safe(path: &Path, file: &str) -> Result<(), UnsafeModelFile> {
    let findings = match inspect_file(path) {
        Ok(findings) => findings,
        Err(error) => vec![SafetyFinding::new(
            "unreadable",
            format!("the file could not be read ({error})"),
        )],
    };
    if findings.is_empty() {
        Ok(())
    } else {
        Err(UnsafeModelFile {
            file: file.to_string(),
            findings,
        })
    }
}

/// Check a file the download center just wrote. A refused file is deleted so
/// nothing can load it later, and the refusal is returned as the error.
pub fn ensure_safe_download(path: &Path, file: &str) -> anyhow::Result<()> {
    if let Err(unsafe_file) = ensure_safe(path, file) {
        tracing::warn!(
            "refusing GGUF {file} at {}: {:?}",
            path.display(),
            unsafe_file.findings
        );
        if let Err(error) = std::fs::remove_file(path) {
            tracing::warn!("could not delete refused GGUF {}: {error}", path.display());
        }
        return Err(anyhow::Error::new(unsafe_file));
    }
    Ok(())
}

/// The refusal inside an install error chain, if that is why it failed.
pub fn unsafe_model_file_in(error: &anyhow::Error) -> Option<&UnsafeModelFile> {
    error
        .chain()
        .find_map(|cause| cause.downcast_ref::<UnsafeModelFile>())
}

struct ParsedLayout {
    templates: Vec<(String, String)>,
    layout_findings: Vec<SafetyFinding>,
}

struct TensorInfo {
    name: String,
    offset: u64,
    nbytes: u64,
}

fn malformed(detail: impl fmt::Display) -> SafetyFinding {
    SafetyFinding::new(
        "bad_layout",
        format!("its tensor table is malformed ({detail})"),
    )
}

fn io_finding(error: io::Error) -> SafetyFinding {
    if error.kind() == io::ErrorKind::UnexpectedEof {
        SafetyFinding::new("truncated", "the file ends inside its own header")
    } else {
        malformed(error)
    }
}

fn parse_layout<R: Read + Seek>(r: &mut R, file_len: u64) -> Result<ParsedLayout, SafetyFinding> {
    let magic = read_u32(r).map_err(io_finding)?;
    if magic != GGUF_MAGIC {
        return Err(SafetyFinding::new(
            "not_gguf",
            "it is not a GGUF model file",
        ));
    }
    let version = read_u32(r).map_err(io_finding)?;
    if !(2..=3).contains(&version) {
        return Err(SafetyFinding::new(
            "not_gguf",
            format!("it uses GGUF version {version}, which Ryu cannot check"),
        ));
    }
    let tensor_count = read_u64(r).map_err(io_finding)?;
    let kv_count = read_u64(r).map_err(io_finding)?;
    if tensor_count > MAX_TENSOR_COUNT || kv_count > MAX_KV_COUNT {
        return Err(malformed("implausible entry count"));
    }

    let mut alignment = DEFAULT_ALIGNMENT;
    let mut templates = Vec::new();
    for _ in 0..kv_count {
        let key = read_string(r)?;
        let value_type = read_u32(r).map_err(io_finding)?;
        if key == "general.alignment" {
            if value_type != val::UINT32 {
                return Err(malformed("general.alignment is not a u32"));
            }
            alignment = u64::from(read_u32(r).map_err(io_finding)?);
            if alignment == 0 || !alignment.is_power_of_two() || alignment > MAX_ALIGNMENT {
                return Err(malformed(format!("alignment {alignment}")));
            }
        } else if key.starts_with("tokenizer.chat_template") && value_type == val::STRING {
            let template = read_string(r)?;
            templates.push((key, template));
        } else {
            skip_value(r, value_type)?;
        }
        check_within(r, file_len)?;
    }

    let mut tensors = Vec::with_capacity(tensor_count.min(4096) as usize);
    for _ in 0..tensor_count {
        tensors.push(read_tensor_info(r)?);
        check_within(r, file_len)?;
    }
    let header_end = r.stream_position().map_err(io_finding)?;
    let data_start = align_up(header_end, alignment).ok_or_else(|| malformed("offset overflow"))?;

    // llama.cpp requires each tensor to start where the previous one's padded
    // data ends; anything else is refused by the loader, so refuse it here too.
    let mut cursor: u64 = 0;
    let mut padded_ends = Vec::with_capacity(tensors.len());
    for tensor in &tensors {
        if tensor.offset != cursor {
            return Err(malformed(format!(
                "tensor {} starts at {}, expected {}",
                tensor.name, tensor.offset, cursor
            )));
        }
        let padded =
            align_up(tensor.nbytes, alignment).ok_or_else(|| malformed("size overflow"))?;
        cursor = cursor
            .checked_add(padded)
            .ok_or_else(|| malformed("size overflow"))?;
        padded_ends.push(cursor);
    }
    let data_end = data_start
        .checked_add(cursor)
        .ok_or_else(|| malformed("size overflow"))?;
    let unpadded_end = match tensors.last() {
        Some(last) => data_start + last.offset + last.nbytes,
        None => header_end,
    };

    let mut layout_findings = Vec::new();
    if file_len < unpadded_end {
        layout_findings.push(SafetyFinding::new(
            "truncated",
            format!(
                "the file is {} bytes shorter than its own tensor table says",
                unpadded_end - file_len
            ),
        ));
        return Ok(ParsedLayout {
            templates,
            layout_findings,
        });
    }
    if file_len > data_end {
        layout_findings.push(SafetyFinding::new(
            "trailing_data",
            format!(
                "it carries {} hidden bytes after the end of the model weights, where malicious uploads hide programs",
                file_len - data_end
            ),
        ));
    }

    let mut gaps = vec![(header_end, data_start.min(file_len))];
    for (tensor, padded_end) in tensors.iter().zip(&padded_ends) {
        let end = data_start + tensor.offset + tensor.nbytes;
        gaps.push((end, (data_start + padded_end).min(file_len)));
    }
    for (from, to) in gaps {
        if to > from && !is_zero_range(r, from, to)? {
            layout_findings.push(SafetyFinding::new(
                "nonzero_padding",
                "the padding between its weights holds data instead of zeros",
            ));
            break;
        }
    }
    Ok(ParsedLayout {
        templates,
        layout_findings,
    })
}

fn check_within<R: Seek>(r: &mut R, file_len: u64) -> Result<(), SafetyFinding> {
    let position = r.stream_position().map_err(io_finding)?;
    if position > file_len {
        return Err(SafetyFinding::new(
            "truncated",
            "the file ends inside its own header",
        ));
    }
    Ok(())
}

fn read_tensor_info<R: Read + Seek>(r: &mut R) -> Result<TensorInfo, SafetyFinding> {
    let name = read_string(r)?;
    let n_dims = read_u32(r).map_err(io_finding)?;
    if n_dims > MAX_DIMS {
        return Err(malformed(format!("tensor {name} has {n_dims} dimensions")));
    }
    let mut dims = [1u64; MAX_DIMS as usize];
    for dim in dims.iter_mut().take(n_dims as usize) {
        *dim = read_u64(r).map_err(io_finding)?;
        if *dim > i64::MAX as u64 {
            return Err(malformed(format!("tensor {name} has a negative dimension")));
        }
    }
    let ggml_type = read_u32(r).map_err(io_finding)?;
    let offset = read_u64(r).map_err(io_finding)?;
    let Some((block, type_size)) = ggml_type_traits(ggml_type) else {
        return Err(SafetyFinding::new(
            "unknown_tensor_type",
            format!("tensor {name} uses tensor type {ggml_type}, which Ryu cannot check"),
        ));
    };
    if !dims[0].is_multiple_of(block) {
        return Err(malformed(format!(
            "tensor {name} row size is not a multiple of its block"
        )));
    }
    let nbytes = (dims[0] / block)
        .checked_mul(type_size)
        .and_then(|n| n.checked_mul(dims[1]))
        .and_then(|n| n.checked_mul(dims[2]))
        .and_then(|n| n.checked_mul(dims[3]))
        .ok_or_else(|| malformed(format!("tensor {name} size overflows")))?;
    Ok(TensorInfo {
        name,
        offset,
        nbytes,
    })
}

fn align_up(value: u64, alignment: u64) -> Option<u64> {
    let rem = value % alignment;
    if rem == 0 {
        Some(value)
    } else {
        value.checked_add(alignment - rem)
    }
}

fn is_zero_range<R: Read + Seek>(r: &mut R, from: u64, to: u64) -> Result<bool, SafetyFinding> {
    r.seek(SeekFrom::Start(from)).map_err(io_finding)?;
    let mut buf = vec![0u8; (to - from) as usize];
    r.read_exact(&mut buf).map_err(io_finding)?;
    Ok(buf.iter().all(|b| *b == 0))
}

/// GGUF value type tags.
mod val {
    pub const UINT32: u32 = 4;
    pub const STRING: u32 = 8;
    pub const ARRAY: u32 = 9;
}

fn scalar_size(value_type: u32) -> Option<u64> {
    match value_type {
        0 | 1 | 7 => Some(1),
        2 | 3 => Some(2),
        4..=6 => Some(4),
        10..=12 => Some(8),
        _ => None,
    }
}

fn skip_value<R: Read + Seek>(r: &mut R, value_type: u32) -> Result<(), SafetyFinding> {
    if let Some(size) = scalar_size(value_type) {
        return seek_forward(r, size);
    }
    match value_type {
        val::STRING => skip_string(r),
        val::ARRAY => {
            let elem_type = read_u32(r).map_err(io_finding)?;
            let count = read_u64(r).map_err(io_finding)?;
            if let Some(size) = scalar_size(elem_type) {
                let total = size
                    .checked_mul(count)
                    .ok_or_else(|| malformed("array length overflow"))?;
                return seek_forward(r, total);
            }
            if elem_type != val::STRING {
                return Err(malformed("nested metadata arrays"));
            }
            for _ in 0..count {
                skip_string(r)?;
            }
            Ok(())
        }
        other => Err(malformed(format!("unknown metadata type {other}"))),
    }
}

fn seek_forward<R: Seek>(r: &mut R, bytes: u64) -> Result<(), SafetyFinding> {
    let step = i64::try_from(bytes).map_err(|_| malformed("value too large"))?;
    r.seek(SeekFrom::Current(step)).map_err(io_finding)?;
    Ok(())
}

fn skip_string<R: Read + Seek>(r: &mut R) -> Result<(), SafetyFinding> {
    let len = read_u64(r).map_err(io_finding)?;
    if len > MAX_STRING_LEN {
        return Err(malformed("implausible string length"));
    }
    seek_forward(r, len)
}

fn read_string<R: Read>(r: &mut R) -> Result<String, SafetyFinding> {
    let len = read_u64(r).map_err(io_finding)?;
    if len > MAX_STRING_LEN {
        return Err(malformed("implausible string length"));
    }
    let mut buf = vec![0u8; len as usize];
    r.read_exact(&mut buf).map_err(io_finding)?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

fn read_u32<R: Read>(r: &mut R) -> io::Result<u32> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b)?;
    Ok(u32::from_le_bytes(b))
}

fn read_u64<R: Read>(r: &mut R) -> io::Result<u64> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b)?;
    Ok(u64::from_le_bytes(b))
}

#[cfg(test)]
#[path = "gguf_safety_tests.rs"]
mod tests;
