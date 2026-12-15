//! `POST /v1/messages/count_tokens`: the Anthropic token-counting call that
//! Claude Code and the Anthropic SDKs make to size a conversation. It is
//! authenticated like `POST /v1/messages`, but nothing reaches a provider and
//! nothing is charged: the count is the estimate from
//! [`crate::compat::anthropic_count`], marked as such in a response header.

use axum::{
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};

use crate::{compat::anthropic_count, error::GatewayError, state::SharedState};

/// Request body limit for the Anthropic routes. Claude Code sends the whole
/// conversation on every turn, with screenshots and PDFs inline as base64, so
/// the 2 MiB default refuses long sessions. This is Anthropic's own limit for
/// a Messages request.
pub const MAX_MESSAGES_BODY_BYTES: usize = 32 * 1024 * 1024;

/// The body limit layer for the Anthropic routes.
pub fn body_limit() -> DefaultBodyLimit {
    DefaultBodyLimit::max(MAX_MESSAGES_BODY_BYTES)
}

/// Response header naming how the count was made.
pub const TOKEN_COUNT_HEADER: &str = "x-ryu-token-count";

pub async fn count_tokens(
    State(state): State<SharedState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Response, GatewayError> {
    super::compat::authenticate_compat(&state, &headers, None).await?;
    if !body.get("messages").is_some_and(Value::is_array) {
        return Err(GatewayError::BadRequest(
            "messages: an array of messages is required".to_owned(),
        ));
    }
    let input_tokens = anthropic_count::estimate_input_tokens(&body);
    let mut response = Json(json!({ "input_tokens": input_tokens })).into_response();
    response
        .headers_mut()
        .insert(TOKEN_COUNT_HEADER, HeaderValue::from_static("estimate"));
    Ok(response)
}

#[cfg(test)]
mod tests {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;

    use super::*;
    use crate::state::AppState;

    const KEY: &str = "gwkey_count_tokens_test_0123456789abcdef";

    fn app() -> axum::Router {
        let mut cfg = crate::config::GatewayConfig::default();
        cfg.auth.master_key = Some("gwadm_count_tokens_test_0123456789abcdef".into());
        cfg.auth.api_keys =
            vec![serde_json::from_value(json!({ "key": KEY, "name": "claude-code" })).unwrap()];
        cfg.audit.enabled = false;
        let state = std::sync::Arc::new(AppState::new_for_test(
            cfg,
            crate::audit::AuditLogger::new(&crate::config::AuditConfig {
                enabled: false,
                db_path: String::new(),
            })
            .unwrap(),
            crate::evals::EvalsRunner::new(crate::config::EvalsConfig::default()),
        ));
        crate::api::router(state).layer(axum::Extension(std::net::SocketAddr::from((
            [127, 0, 0, 1],
            8080,
        ))))
    }

    async fn post(auth: Option<(&str, String)>, body: &Value) -> (StatusCode, HeaderMap, Value) {
        // Claude Code appends `?beta=true` to the Anthropic routes.
        let mut request = Request::builder()
            .method("POST")
            .uri("/v1/messages/count_tokens?beta=true")
            .header("content-type", "application/json")
            .header("anthropic-version", "2023-06-01")
            .header(
                "anthropic-beta",
                "claude-code-20250219,token-counting-2024-11-01",
            );
        if let Some((name, value)) = auth {
            request = request.header(name, value);
        }
        let response = app()
            .oneshot(request.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (
            status,
            headers,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    fn conversation() -> Value {
        json!({
            "model": "claude-sonnet-4-5",
            "system": [{ "type": "text", "text": "You are Claude Code." }],
            "messages": [{ "role": "user", "content": "List the files in this folder." }],
        })
    }

    #[tokio::test]
    async fn counts_with_either_claude_code_credential_header() {
        let expected = anthropic_count::estimate_input_tokens(&conversation());
        assert!(expected > 0);
        for auth in [
            ("x-api-key", KEY.to_owned()),
            ("authorization", format!("Bearer {KEY}")),
        ] {
            let (status, headers, body) = post(Some(auth.clone()), &conversation()).await;
            assert_eq!(status, StatusCode::OK, "{auth:?}: {body}");
            assert_eq!(body, json!({ "input_tokens": expected }), "{auth:?}");
            assert_eq!(headers.get(TOKEN_COUNT_HEADER).unwrap(), "estimate");
        }
    }

    #[tokio::test]
    async fn refuses_a_missing_or_unknown_key() {
        for auth in [None, Some(("x-api-key", "bogus".to_owned()))] {
            let (status, _, _) = post(auth.clone(), &conversation()).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{auth:?}");
        }
    }

    #[tokio::test]
    async fn refuses_a_body_without_messages() {
        let (status, _, body) = post(
            Some(("x-api-key", KEY.to_owned())),
            &json!({ "model": "claude-sonnet-4-5" }),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }

    #[tokio::test]
    async fn accepts_a_conversation_over_the_default_two_mib_limit() {
        let mut body = conversation();
        body["messages"][0]["content"] = json!([
            { "type": "image", "source": {
                "type": "base64", "media_type": "image/png", "data": "A".repeat(3 * 1024 * 1024),
            } },
            { "type": "text", "text": "What is on this screen?" },
        ]);
        let (status, _, response) = post(Some(("x-api-key", KEY.to_owned())), &body).await;
        assert_eq!(status, StatusCode::OK, "{response}");
        assert!(
            response["input_tokens"].as_u64().unwrap() >= anthropic_count::IMAGE_TOKENS,
            "{response}"
        );
    }
}
