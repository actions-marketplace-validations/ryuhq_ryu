//! `POST /api/conversations/files`: every file shared in a set of chats (a group
//! chat, or all of a project's chats), newest first, one page at a time.
//!
//! The desktop's Files sheet and a project's "Shared in chats" tab read it
//! (`apps/desktop/src/lib/api/shared-files.ts`). It reads the whole stored
//! transcript of each chat, so it lists files from messages the chat page has
//! not loaded. Each chat passes the same per-resource check as reading its
//! messages; a chat the caller cannot open contributes nothing.

use std::collections::{BTreeSet, HashMap};

use base64::Engine as _;

use super::shared_files_extract::{
    shared_files_from_message, PosterKind, SharedFileChat, SharedFileRow,
};
use crate::server::*;

/// Core refuses more chats than this in one request (the client's cap too).
pub(in crate::server) const MAX_SHARED_FILE_CONVERSATIONS: usize = 200;
const DEFAULT_SHARED_FILES_PAGE: usize = 60;
const MAX_SHARED_FILES_PAGE: usize = 200;

#[derive(serde::Deserialize, Default)]
pub(in crate::server) struct SharedFilesBody {
    #[serde(default)]
    pub(in crate::server) conversation_ids: Vec<String>,
    /// `next_cursor` of the previous page; absent for the first page.
    #[serde(default)]
    pub(in crate::server) cursor: Option<String>,
    #[serde(default)]
    pub(in crate::server) limit: Option<usize>,
}

#[derive(serde::Serialize)]
struct SharedFilesPage {
    files: Vec<SharedFileRow>,
    next_cursor: Option<String>,
}

/// Page order: newest first, then a stable tie-break so equal stamps never
/// repeat or skip a row across pages.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct PageKey(std::cmp::Reverse<i64>, String, String, usize);

impl PageKey {
    fn of(file: &SharedFileRow) -> Self {
        Self(
            std::cmp::Reverse(file.created_at),
            file.conversation_id.clone(),
            file.message_id.clone(),
            file.part_index,
        )
    }

    fn encode(&self) -> String {
        let raw = serde_json::json!([self.0 .0, self.1, self.2, self.3]).to_string();
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw)
    }

    fn decode(cursor: &str) -> Option<Self> {
        let raw = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(cursor)
            .ok()?;
        let (created_at, conversation_id, message_id, part_index): (i64, String, String, usize) =
            serde_json::from_slice(&raw).ok()?;
        Some(Self(
            std::cmp::Reverse(created_at),
            conversation_id,
            message_id,
            part_index,
        ))
    }
}

/// The chats in `ids` the caller may read. Unknown chats are skipped (a chat
/// the node has not stored yet has no files); a forbidden one is left out, and
/// only when every known chat is forbidden does the caller get that 403.
async fn readable_conversations(
    conversations: &crate::server::conversations::ConversationStore,
    caller: Option<&crate::identity_verify::VerifiedCaller>,
    ids: &[String],
) -> Result<Vec<String>, axum::response::Response> {
    let mut readable = Vec::new();
    let mut forbidden = None;
    for id in ids {
        let access = require_resource_read(
            conversations.get_access_meta(id).await,
            caller,
            &format!("conversation '{id}' not found"),
        );
        match access {
            Ok(()) => readable.push(id.clone()),
            Err(response) if response.status() == StatusCode::NOT_FOUND => {}
            Err(response) if response.status() == StatusCode::FORBIDDEN => {
                forbidden.get_or_insert(response);
            }
            Err(response) => return Err(response),
        }
    }
    match forbidden {
        Some(response) if readable.is_empty() => Err(response),
        _ => Ok(readable),
    }
}

/// Fill in agent names the messages did not carry, for the rows of one page.
async fn name_agents(agents: &crate::agents::AgentStore, files: &mut [SharedFileRow]) {
    let wanted: BTreeSet<String> = files
        .iter()
        .filter(|f| f.posted_by.kind == PosterKind::Agent && f.posted_by.name.is_none())
        .filter_map(|f| f.posted_by.id.clone())
        .collect();
    let mut names = HashMap::new();
    for id in wanted {
        match agents.get(&id).await {
            Ok(Some(agent)) => {
                names.insert(id, agent.name);
            }
            Ok(None) => {}
            Err(e) => tracing::warn!("shared files: agent {id} name lookup failed: {e:#}"),
        }
    }
    for file in files {
        if file.posted_by.name.is_none() {
            if let Some(name) = file.posted_by.id.as_ref().and_then(|id| names.get(id)) {
                file.posted_by.name = Some(name.clone());
            }
        }
    }
}

/// The page response, separated from the extractors so tests can drive it
/// with in-memory stores.
pub(in crate::server) async fn shared_files_response(
    conversations: &crate::server::conversations::ConversationStore,
    agents: &crate::agents::AgentStore,
    caller: Option<&crate::identity_verify::VerifiedCaller>,
    body: SharedFilesBody,
) -> axum::response::Response {
    let mut ids: Vec<String> = Vec::new();
    for id in body.conversation_ids {
        let id = id.trim().to_owned();
        if !id.is_empty() && !ids.contains(&id) {
            ids.push(id);
        }
    }
    if ids.len() > MAX_SHARED_FILE_CONVERSATIONS {
        return json_error(
            StatusCode::BAD_REQUEST,
            format!("at most {MAX_SHARED_FILE_CONVERSATIONS} conversations per request"),
        );
    }
    let after = match body.cursor.as_deref().filter(|c| !c.is_empty()) {
        None => None,
        Some(cursor) => match PageKey::decode(cursor) {
            Some(key) => Some(key),
            None => return json_error(StatusCode::BAD_REQUEST, "invalid cursor".to_owned()),
        },
    };
    let limit = body
        .limit
        .unwrap_or(DEFAULT_SHARED_FILES_PAGE)
        .clamp(1, MAX_SHARED_FILES_PAGE);

    let readable = match readable_conversations(conversations, caller, &ids).await {
        Ok(readable) => readable,
        Err(response) => return response,
    };
    let mut files = Vec::new();
    for id in &readable {
        let detail = match conversations.get_conversation_detail(id).await {
            Ok(Some(detail)) => detail,
            Ok(None) => continue,
            Err(e) => {
                tracing::warn!("shared files: reading conversation {id} failed: {e:#}");
                return json_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "could not read the conversation's messages".to_owned(),
                );
            }
        };
        let chat = SharedFileChat {
            conversation_id: id,
            title: detail.title.as_deref(),
            agent_id: detail.agent_id.as_deref(),
        };
        for message in &detail.messages {
            files.extend(shared_files_from_message(message, &chat));
        }
    }
    let mut keyed: Vec<(PageKey, SharedFileRow)> = files
        .into_iter()
        .map(|file| (PageKey::of(&file), file))
        .filter(|(key, _)| after.as_ref().is_none_or(|after| key > after))
        .collect();
    keyed.sort_by(|a, b| a.0.cmp(&b.0));
    let next_cursor = (keyed.len() > limit).then(|| keyed[limit - 1].0.encode());
    let mut page: Vec<SharedFileRow> = keyed.into_iter().take(limit).map(|(_, f)| f).collect();
    name_agents(agents, &mut page).await;
    Json(SharedFilesPage {
        files: page,
        next_cursor,
    })
    .into_response()
}

/// `POST /api/conversations/files` lists the files shared in the named chats.
/// POST because a project names up to 200 chats, too many for a query string;
/// it only reads, so the route policy asks for `ChatRead`.
pub(in crate::server) async fn list_shared_files_handler(
    State(state): State<ServerState>,
    axum::Extension(caller): axum::Extension<Option<crate::identity_verify::VerifiedCaller>>,
    Json(body): Json<SharedFilesBody>,
) -> axum::response::Response {
    shared_files_response(
        &state.conversations,
        &state.agent_store,
        caller.as_ref(),
        body,
    )
    .await
}

#[cfg(test)]
#[path = "shared_files_tests.rs"]
mod tests;
