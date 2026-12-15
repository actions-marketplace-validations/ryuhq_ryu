//! The files one stored message shares: attachments a person sent, files and
//! images an agent sent or generated, and the artifacts an agent created.
//!
//! This mirrors the desktop's `sharedFilesFromMessages`
//! (`apps/desktop/src/lib/shared-files-messages.ts`) so a row read from Core and
//! a row read from the messages a chat page holds carry the same id and fields;
//! the client merges the two by id. Every part comes from the chat (and, for
//! agent parts, from a model), so nothing here trusts it: a malformed part adds
//! no row, and a URL is kept only when it is one the transcript would draw.

use serde::Serialize;
use serde_json::Value;

use crate::server::conversations::StoredMessage;

const FILE_PART_TYPES: [&str; 3] = ["file", "image", "data-image"];
const MAX_GENERATED_NAME: usize = 60;
const MAX_ARTIFACT_TITLE: usize = 48;
const INLINE_IMAGE_EXTENSIONS: [&str; 7] = ["avif", "bmp", "gif", "jpeg", "jpg", "png", "webp"];
const BLOB_ROUTE_PREFIX: &str = "/api/spaces/";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(in crate::server) enum SharedFileOrigin {
    Attachment,
    Generated,
    Artifact,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(in crate::server) enum PosterKind {
    Agent,
    User,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(in crate::server) struct SharedFilePoster {
    pub(in crate::server) kind: PosterKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::server) id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::server) name: Option<String>,
}

/// One listed file, in the wire shape the desktop's `listSharedFiles` parses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(in crate::server) struct SharedFileRow {
    pub(in crate::server) id: String,
    pub(in crate::server) conversation_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::server) conversation_title: Option<String>,
    pub(in crate::server) created_at: i64,
    pub(in crate::server) message_id: String,
    pub(in crate::server) name: String,
    pub(in crate::server) origin: SharedFileOrigin,
    pub(in crate::server) posted_by: SharedFilePoster,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::server) media_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::server) size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::server) url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::server) space_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::server) doc_id: Option<String>,
    /// Position of the part in its message; the last tie-breaker of the page order.
    #[serde(skip)]
    pub(in crate::server) part_index: usize,
}

/// What a message's files need from the chat that holds it.
pub(in crate::server) struct SharedFileChat<'a> {
    pub(in crate::server) conversation_id: &'a str,
    pub(in crate::server) title: Option<&'a str>,
    /// The chat's default agent, for agent messages that name none.
    pub(in crate::server) agent_id: Option<&'a str>,
}

/// A trimmed, non-empty string field, the `z.string().trim().min(1)` the client applies.
fn text(value: &Value, key: &str) -> Option<String> {
    let trimmed = value.get(key)?.as_str()?.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

fn byte_count(value: &Value, key: &str) -> Option<u64> {
    value.get(key)?.as_u64()
}

pub(in crate::server) fn is_listable_file_url(url: &str) -> bool {
    url.starts_with("data:") || url.starts_with("blob:") || url.starts_with("https://")
}

fn is_stored_id(value: &str) -> bool {
    (1..=128).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Decoded byte size of a `data:` URL, as `dataUrlByteSize` on the client.
fn data_url_byte_size(url: &str) -> Option<u64> {
    let rest = url.strip_prefix("data:")?;
    let (header, payload) = rest.split_once(',')?;
    if header.ends_with(";base64") {
        let unpadded = payload.trim_end_matches('=');
        return Some((unpadded.len() as u64 * 3) / 4);
    }
    let bytes = payload.as_bytes();
    let mut size = 0u64;
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let escape = bytes.get(index + 1..index + 3)?;
            if !escape.iter().all(u8::is_ascii_hexdigit) {
                // Bad percent-encoding: the size is unknown, as for any other URL.
                return None;
            }
            index += 3;
        } else {
            index += 1;
        }
        size += 1;
    }
    Some(size)
}

fn extension(name: &str) -> String {
    name.rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .unwrap_or_default()
}

/// The client's "image" category: an image media type, or an image extension when no type is known.
fn is_image(media_type: Option<&str>, name: &str) -> bool {
    match media_type.map(str::to_ascii_lowercase) {
        Some(mime) if !mime.is_empty() => mime.starts_with("image/"),
        _ => INLINE_IMAGE_EXTENSIONS.contains(&extension(name).as_str()),
    }
}

fn truncate_with_ellipsis(value: &str, max: usize) -> String {
    if value.chars().count() <= max {
        return value.to_owned();
    }
    let head: String = value.chars().take(max - 1).collect();
    format!("{}\u{2026}", head.trim_end())
}

/// The Space and document a stored file lives in: explicit ids win, else a blob route URL.
fn space_file_ref(
    doc_id: Option<&str>,
    space_id: Option<&str>,
    url: Option<&str>,
) -> Option<(String, String)> {
    if doc_id.is_some() || space_id.is_some() {
        let (space, doc) = (space_id?, doc_id?);
        return (is_stored_id(space) && is_stored_id(doc))
            .then(|| (space.to_owned(), doc.to_owned()));
    }
    let path = url?.strip_prefix(BLOB_ROUTE_PREFIX)?;
    let (space, rest) = path.split_once("/documents/")?;
    let doc = rest.strip_suffix("/blob")?;
    (is_stored_id(space) && is_stored_id(doc)).then(|| (space.to_owned(), doc.to_owned()))
}

/// A part's file fields before the message's id, time and poster are stamped on.
struct PartFile {
    name: String,
    origin: SharedFileOrigin,
    media_type: Option<String>,
    size: Option<u64>,
    url: Option<String>,
    stored: Option<(String, String)>,
}

fn file_part(part: &Value, from_user: bool) -> Option<PartFile> {
    let kind = text(part, "type")?;
    if !FILE_PART_TYPES.contains(&kind.as_str()) {
        return None;
    }
    let url = text(part, "url").filter(|url| is_listable_file_url(url));
    let media_type = text(part, "mediaType")
        .or_else(|| text(part, "mimeType"))
        .or_else(|| text(part, "contentType"))
        .or_else(|| (kind != "file").then(|| "image/*".to_owned()));
    let name = text(part, "filename")
        .or_else(|| text(part, "name"))
        .or_else(|| text(part, "fileName"));
    if url.is_none() && name.is_none() {
        return None;
    }
    let name = name.unwrap_or_default();
    let generated = !from_user && is_image(media_type.as_deref(), &name);
    Some(PartFile {
        size: byte_count(part, "size").or_else(|| url.as_deref().and_then(data_url_byte_size)),
        origin: if generated {
            SharedFileOrigin::Generated
        } else {
            SharedFileOrigin::Attachment
        },
        name,
        media_type,
        url,
        stored: None,
    })
}

fn generated_image(part: &Value) -> Option<PartFile> {
    if part.get("type")?.as_str()? != "data-image-generation" {
        return None;
    }
    let data = part.get("data")?;
    if text(data, "status")? != "complete" {
        return None;
    }
    let url = text(data, "url").filter(|url| is_listable_file_url(url))?;
    let prompt = text(data, "prompt").unwrap_or_default();
    Some(PartFile {
        name: truncate_with_ellipsis(&prompt, MAX_GENERATED_NAME),
        origin: SharedFileOrigin::Generated,
        media_type: Some("image/*".to_owned()),
        size: None,
        url: Some(url),
        stored: None,
    })
}

fn artifact_title(payload: &Value) -> String {
    if let Some(title) = payload.get("title").and_then(Value::as_str) {
        let collapsed = title.split_whitespace().collect::<Vec<_>>().join(" ");
        if !collapsed.is_empty() {
            return truncate_with_ellipsis(&collapsed, MAX_ARTIFACT_TITLE);
        }
    }
    // An untitled artifact saved to a file reads as that file; otherwise the
    // client shows its own localized "untitled" label for an empty name.
    text(payload, "filePath")
        .and_then(|path| path.rsplit(['/', '\\']).next().map(str::to_owned))
        .unwrap_or_default()
}

fn artifact_part(part: &Value) -> Option<PartFile> {
    let kind = text(part, "type").unwrap_or_default();
    let tool = text(part, "toolName");
    let tool_name = match kind.as_str() {
        "tool-artifact.render" | "tool-artifact.create" => kind["tool-".len()..].to_owned(),
        "dynamic-tool" => {
            tool.filter(|name| name == "artifact.render" || name == "artifact.create")?
        }
        _ => return None,
    };
    let input = part.get("input").filter(|input| input.is_object());
    let output = part.get("output").filter(|output| output.is_object());
    let (title, mime, url, space_id, doc_id) = if tool_name == "artifact.create" {
        // The create RESULT carries url, type and ids; the title is in the input.
        let output = output?;
        let url = text(output, "url")?;
        (
            input.map(artifact_title).unwrap_or_default(),
            text(output, "mime"),
            Some(url),
            text(output, "space_id"),
            text(output, "id"),
        )
    } else {
        let input = input?;
        let payload = input
            .get("artifact")
            .filter(|a| a.is_object())
            .unwrap_or(input);
        (
            artifact_title(payload),
            text(payload, "mime"),
            text(payload, "url"),
            text(payload, "spaceId"),
            text(payload, "docId"),
        )
    };
    Some(PartFile {
        stored: space_file_ref(doc_id.as_deref(), space_id.as_deref(), url.as_deref()),
        name: title,
        origin: SharedFileOrigin::Artifact,
        media_type: mime,
        size: output.and_then(|output| byte_count(output, "size")),
        url: url.filter(|url| is_listable_file_url(url)),
    })
}

fn poster(message: &StoredMessage, chat: &SharedFileChat<'_>) -> SharedFilePoster {
    let meta = message.metadata.as_ref().unwrap_or(&Value::Null);
    let author = meta.get("author").unwrap_or(&Value::Null);
    if message.role == "user" {
        // The row's own author columns are written by Core; the metadata copy
        // is client-supplied, so it only fills a gap.
        return SharedFilePoster {
            kind: PosterKind::User,
            id: message
                .author_user_id
                .clone()
                .or_else(|| text(author, "id")),
            name: message.author_name.clone().or_else(|| text(author, "name")),
        };
    }
    SharedFilePoster {
        kind: PosterKind::Agent,
        id: text(meta, "agentId")
            .or_else(|| message.agent_id.clone())
            .or_else(|| chat.agent_id.map(str::to_owned)),
        name: text(meta, "agentName"),
    }
}

/// Every file one stored message shares, in part order.
pub(in crate::server) fn shared_files_from_message(
    message: &StoredMessage,
    chat: &SharedFileChat<'_>,
) -> Vec<SharedFileRow> {
    let Some(parts) = message.parts.as_ref().and_then(Value::as_array) else {
        return Vec::new();
    };
    let from_user = message.role == "user";
    let posted_by = poster(message, chat);
    let mut files = Vec::new();
    for (part_index, part) in parts.iter().enumerate() {
        let file = file_part(part, from_user).or_else(|| {
            if from_user {
                None
            } else {
                generated_image(part).or_else(|| artifact_part(part))
            }
        });
        let Some(file) = file else { continue };
        let (space_id, doc_id) = file.stored.unzip();
        files.push(SharedFileRow {
            id: format!("{}:{}:{part_index}", chat.conversation_id, message.id),
            conversation_id: chat.conversation_id.to_owned(),
            conversation_title: chat.title.map(str::to_owned),
            created_at: message.created_at,
            message_id: message.id.clone(),
            name: file.name,
            origin: file.origin,
            posted_by: posted_by.clone(),
            media_type: file.media_type,
            size: file.size,
            url: file.url,
            space_id,
            doc_id,
            part_index,
        });
    }
    files
}
