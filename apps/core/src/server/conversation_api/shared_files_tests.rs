//! `POST /api/conversations/files`: access, paging and what counts as a shared file.

use super::*;
use crate::agents::{AgentStore, CreateAgent};
use crate::identity_verify::{OrgRole, VerifiedCaller};
use crate::server::conversations::{ConversationStore, Tenancy};
use crate::sidecar::adapters::acp::AcpAgentRegistry;
use axum::http::Method;
use serde_json::{json, Value};

fn caller(user_id: &str) -> VerifiedCaller {
    VerifiedCaller {
        user_id: user_id.to_owned(),
        email: None,
        email_verified: false,
        org_id: None,
        role: OrgRole::Member,
        teams: Vec::new(),
    }
}

fn owned(user_id: &str) -> Tenancy {
    Tenancy::Owned {
        user_id: user_id.to_owned(),
        org_id: None,
    }
}

fn agents() -> AgentStore {
    AgentStore::open_in_memory(&AcpAgentRegistry::new()).unwrap()
}

#[allow(clippy::too_many_arguments)]
async fn post(
    store: &ConversationStore,
    conversation_id: &str,
    role: &str,
    agent_id: Option<&str>,
    author: Option<&str>,
    tenancy: Tenancy,
    parts: Value,
    metadata: Option<Value>,
) -> String {
    let id = store
        .append_message_as_with_render_data(
            conversation_id,
            role,
            "message",
            agent_id,
            author,
            None,
            tenancy,
            None,
            None,
            Some(&parts),
            metadata.as_ref(),
        )
        .await
        .unwrap();
    // A fresh millisecond per message keeps "newest first" observable.
    tokio::time::sleep(std::time::Duration::from_millis(3)).await;
    id
}

fn file(name: &str) -> Value {
    json!({"type": "file", "filename": name, "mediaType": "text/plain", "url": "data:text/plain;base64,SGVsbG8="})
}

async fn list(
    store: &ConversationStore,
    agents: &AgentStore,
    who: Option<&VerifiedCaller>,
    body: Value,
) -> (StatusCode, Value) {
    let body: SharedFilesBody = serde_json::from_value(body).unwrap();
    let response = shared_files_response(store, agents, who, body).await;
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

fn ids(page: &Value) -> Vec<String> {
    page["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["id"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn a_caller_who_cannot_open_the_chat_gets_403_and_no_files() {
    let store = ConversationStore::open_in_memory().unwrap();
    post(
        &store,
        "private",
        "user",
        None,
        Some("owner"),
        owned("owner"),
        json!([file("secret.txt")]),
        None,
    )
    .await;

    let (status, body) = list(
        &store,
        &agents(),
        Some(&caller("intruder")),
        json!({"conversation_ids": ["private"]}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(body.get("files").is_none(), "{body}");

    let (status, body) = list(
        &store,
        &agents(),
        Some(&caller("owner")),
        json!({"conversation_ids": ["private"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["files"][0]["name"], "secret.txt");
}

#[tokio::test]
async fn a_mixed_request_lists_only_the_chats_the_caller_can_open() {
    let store = ConversationStore::open_in_memory().unwrap();
    post(
        &store,
        "theirs",
        "user",
        None,
        Some("owner"),
        owned("owner"),
        json!([file("theirs.txt")]),
        None,
    )
    .await;
    post(
        &store,
        "mine",
        "user",
        None,
        Some("me"),
        owned("me"),
        json!([file("mine.txt")]),
        None,
    )
    .await;

    let (status, body) = list(
        &store,
        &agents(),
        Some(&caller("me")),
        json!({"conversation_ids": ["theirs", "mine", "never-stored"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let files = body["files"].as_array().unwrap();
    assert_eq!(files.len(), 1, "{body}");
    assert_eq!(files[0]["conversation_id"], "mine");
    assert_eq!(files[0]["name"], "mine.txt");
}

#[tokio::test]
async fn every_file_of_every_chat_comes_back_across_pages_newest_first() {
    let store = ConversationStore::open_in_memory().unwrap();
    store
        .ensure_conversation("group", None, Some("Launch group"), owned("me"))
        .await
        .unwrap();
    for index in 0..5 {
        post(
            &store,
            "group",
            "user",
            None,
            Some("me"),
            owned("me"),
            json!([file(&format!("group-{index}.txt"))]),
            None,
        )
        .await;
    }
    // A text-only turn in between adds no row.
    post(
        &store,
        "group",
        "user",
        None,
        Some("me"),
        owned("me"),
        json!([{"type": "text", "text": "hi"}]),
        None,
    )
    .await;
    for index in 0..3 {
        post(
            &store,
            "side",
            "user",
            None,
            Some("me"),
            owned("me"),
            json!([
                file(&format!("side-{index}.txt")),
                file(&format!("side-{index}b.txt"))
            ]),
            None,
        )
        .await;
    }

    let agents = agents();
    let me = caller("me");
    let mut seen = Vec::new();
    let mut stamps = Vec::new();
    let mut cursor: Option<String> = None;
    let mut pages = 0;
    loop {
        let mut body = json!({"conversation_ids": ["group", "side", "group"], "limit": 4});
        if let Some(cursor) = &cursor {
            body["cursor"] = json!(cursor);
        }
        let (status, page) = list(&store, &agents, Some(&me), body).await;
        assert_eq!(status, StatusCode::OK, "{page}");
        pages += 1;
        for row in page["files"].as_array().unwrap() {
            stamps.push(row["created_at"].as_i64().unwrap());
            if row["conversation_id"] == "group" {
                assert_eq!(row["conversation_title"], "Launch group");
            }
            assert_eq!(row["posted_by"], json!({"kind": "user", "id": "me"}));
        }
        seen.extend(ids(&page));
        match page["next_cursor"].as_str() {
            Some(next) => cursor = Some(next.to_owned()),
            None => break,
        }
    }
    assert_eq!(pages, 3);
    assert_eq!(seen.len(), 11, "{seen:?}");
    let mut unique = seen.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), 11, "a row repeated across pages: {seen:?}");
    assert!(
        stamps.windows(2).all(|pair| pair[0] >= pair[1]),
        "{stamps:?}"
    );
}

#[tokio::test]
async fn attachments_generated_images_and_artifacts_are_listed_with_their_details() {
    let store = ConversationStore::open_in_memory().unwrap();
    let agents = agents();
    let helper = agents
        .create(CreateAgent {
            name: "Helper".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    let user_message = post(
        &store,
        "chat",
        "user",
        None,
        Some("me"),
        owned("me"),
        json!([
            {"type": "text", "text": "see attached"},
            file("notes.txt"),
            {"type": "file", "url": "javascript:alert(1)"},
            {"type": "data-image-generation", "data": {"status": "complete", "url": "https://cdn.example/x.png"}}
        ]),
        Some(json!({"author": {"id": "spoofed", "name": "Me"}})),
    )
    .await;
    let agent_message = post(
        &store,
        "chat",
        "assistant",
        Some(&helper.id),
        None,
        owned("me"),
        json!([
            {"type": "file", "filename": "chart.png", "url": "https://cdn.example/chart.png", "size": 2048},
            {"type": "data-image-generation", "data": {"status": "complete", "prompt": "a very long prompt about a lighthouse at dusk over a calm grey sea with gulls", "url": "https://cdn.example/gen.png"}},
            {"type": "data-image-generation", "data": {"status": "pending", "url": "https://cdn.example/wip.png"}},
            {"type": "tool-artifact.create", "toolCallId": "c1", "input": {"title": "  Launch   plan "}, "output": {"url": "/api/spaces/space_1/documents/doc-9/blob", "mime": "text/markdown", "size": 120}},
            {"type": "dynamic-tool", "toolName": "artifact.render", "input": {"artifact": {"title": "Diagram", "mime": "image/svg+xml", "url": "https://cdn.example/d.svg", "spaceId": "../etc", "docId": "doc"}}},
            {"type": "tool-weather", "input": {"title": "not a file"}}
        ]),
        None,
    )
    .await;

    let (status, body) = list(
        &store,
        &agents,
        Some(&caller("me")),
        json!({"conversation_ids": ["chat"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["next_cursor"], Value::Null);
    let by_id = |id: String| -> Value {
        body["files"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == id.as_str())
            .cloned()
            .unwrap_or_else(|| panic!("no row {id} in {body}"))
    };
    assert_eq!(body["files"].as_array().unwrap().len(), 5, "{body}");

    let notes = by_id(format!("chat:{user_message}:1"));
    assert_eq!(notes["origin"], "attachment");
    assert_eq!(notes["size"], 5);
    assert_eq!(notes["media_type"], "text/plain");
    // Core's author column wins over the client-supplied metadata copy.
    assert_eq!(
        notes["posted_by"],
        json!({"kind": "user", "id": "me", "name": "Me"})
    );

    let chart = by_id(format!("chat:{agent_message}:0"));
    assert_eq!(chart["origin"], "generated");
    assert_eq!(chart["size"], 2048);
    assert_eq!(
        chart["posted_by"],
        json!({"kind": "agent", "id": helper.id, "name": "Helper"})
    );

    let generated = by_id(format!("chat:{agent_message}:1"));
    assert_eq!(generated["origin"], "generated");
    assert_eq!(generated["media_type"], "image/*");
    let name = generated["name"].as_str().unwrap();
    assert_eq!(name.chars().count(), 60);
    assert!(name.ends_with('\u{2026}'), "{name}");

    let plan = by_id(format!("chat:{agent_message}:3"));
    assert_eq!(plan["origin"], "artifact");
    assert_eq!(plan["name"], "Launch plan");
    assert_eq!(plan["space_id"], "space_1");
    assert_eq!(plan["doc_id"], "doc-9");
    assert_eq!(plan["size"], 120);
    assert!(
        plan.get("url").is_none(),
        "a relative blob route is not a listable URL"
    );

    let diagram = by_id(format!("chat:{agent_message}:4"));
    assert_eq!(diagram["origin"], "artifact");
    assert_eq!(diagram["url"], "https://cdn.example/d.svg");
    assert!(
        diagram.get("space_id").is_none(),
        "an unsafe Space id is dropped"
    );
}

#[tokio::test]
async fn a_chat_without_files_and_an_empty_request_answer_an_empty_page() {
    let store = ConversationStore::open_in_memory().unwrap();
    post(
        &store,
        "quiet",
        "user",
        None,
        Some("me"),
        owned("me"),
        json!([{"type": "text", "text": "hello"}]),
        None,
    )
    .await;
    let agents = agents();
    let me = caller("me");

    let (status, body) = list(
        &store,
        &agents,
        Some(&me),
        json!({"conversation_ids": ["quiet"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, json!({"files": [], "next_cursor": null}));

    let (status, body) = list(&store, &agents, Some(&me), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, json!({"files": [], "next_cursor": null}));
}

#[tokio::test]
async fn a_bad_cursor_or_too_many_chats_is_a_400() {
    let store = ConversationStore::open_in_memory().unwrap();
    let agents = agents();
    let me = caller("me");

    let (status, body) = list(
        &store,
        &agents,
        Some(&me),
        json!({"conversation_ids": ["a"], "cursor": "not a cursor"}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "invalid cursor");

    let many: Vec<String> = (0..=MAX_SHARED_FILE_CONVERSATIONS)
        .map(|n| format!("chat-{n}"))
        .collect();
    let (status, _) = list(
        &store,
        &agents,
        Some(&me),
        json!({"conversation_ids": many}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[test]
fn listing_files_needs_chat_read_not_chat_write() {
    use crate::authorization::{Capability, RoutePolicy};
    assert_eq!(
        crate::server::route_policy(&Method::POST, "/api/conversations/files"),
        RoutePolicy::requires([Capability::ChatRead])
    );
    // Only the listing is a read: other writes under the prefix keep ChatWrite.
    assert_eq!(
        crate::server::route_policy(&Method::POST, "/api/conversations/files/x"),
        RoutePolicy::requires([Capability::ChatWrite])
    );
}
