use super::*;
use serde_json::json;

const CODE_EXECUTION_BETA: &str = "code-execution-2025-08-25";

fn function_tool() -> Value {
    json!({ "type": "function", "function": { "name": "lookup", "parameters": { "type": "object" } } })
}

fn with_beta(mut body: Value, betas: Value) -> Value {
    body[super::super::ANTHROPIC_BETA_FIELD] = betas;
    body
}

fn refused_code(result: Result<(), GatewayError>) -> Option<&'static str> {
    match result {
        Err(GatewayError::PlatformRefused { code, .. }) => Some(code),
        Err(other) => panic!("unexpected error: {other}"),
        Ok(()) => None,
    }
}

#[test]
fn fleet_refuses_server_and_untyped_tools() {
    for tool in [
        json!({ "type": "web_fetch_20250910", "name": "web_fetch" }),
        json!({ "type": "code_execution_20250825", "name": "code_execution" }),
        json!({ "name": "lookup", "input_schema": { "type": "object" } }),
        json!({ "type": null, "function": { "name": "lookup" } }),
    ] {
        let body = json!({ "model": "m", "tools": [function_tool(), tool] });
        assert_eq!(
            refused_code(enforce(GatewayCustody::Fleet, &body)),
            Some(CODE),
            "{body}"
        );
    }
}

#[test]
fn fleet_refuses_provider_side_retrieval_fields_and_the_online_variant() {
    for extra in [
        json!({ "plugins": [{ "id": "web" }] }),
        json!({ "plugins": [{ "id": "file-parser" }] }),
        json!({ "web_search_options": { "search_context_size": "high" } }),
        json!({ "transforms": ["middle-out"] }),
        json!({ "route": "fallback" }),
        json!({ "search_parameters": { "mode": "on" } }),
        json!({ "model": "openai/gpt-4o:online" }),
        json!({ "model": "openai/gpt-4o:Online:nitro" }),
        json!({ "models": ["openai/gpt-4o", "anthropic/claude:online"] }),
    ] {
        let mut body = json!({ "model": "m", "tools": [function_tool()] });
        for (key, value) in extra.as_object().expect("object") {
            body[key] = value.clone();
        }
        assert_eq!(
            refused_code(enforce(GatewayCustody::Fleet, &body)),
            Some(CODE),
            "{body}"
        );
        for custody in [GatewayCustody::ManagedNode, GatewayCustody::SelfHosted] {
            assert_eq!(refused_code(enforce(custody, &body)), None, "{custody:?}");
        }
    }
}

#[test]
fn fleet_passes_inert_values_and_ordinary_model_variants() {
    for body in [
        json!({ "model": "m", "plugins": null, "transforms": [], "web_search_options": {} }),
        json!({ "model": "openai/gpt-4o:nitro", "models": ["a/b:floor", "c/d"] }),
        json!({ "model": "online-model-v1", "route_hint": "x" }),
    ] {
        assert_eq!(
            refused_code(enforce(GatewayCustody::Fleet, &body)),
            None,
            "{body}"
        );
    }
}

#[test]
fn fleet_refuses_any_beta_outside_the_allowlist() {
    for betas in [
        json!(CODE_EXECUTION_BETA),
        json!(format!(
            "{PROMPT}, {CODE_EXECUTION_BETA}",
            PROMPT = PERMITTED_BETAS[0]
        )),
        json!("PROMPT-CACHING-2024-07-31"),
        json!(["prompt-caching-2024-07-31"]),
    ] {
        let body = with_beta(json!({ "model": "m" }), betas);
        assert_eq!(
            refused_code(enforce(GatewayCustody::Fleet, &body)),
            Some(CODE),
            "{body}"
        );
    }
}

#[test]
fn fleet_passes_function_tools_and_caching_betas() {
    let body = with_beta(
        json!({ "model": "m", "tools": [function_tool()] }),
        json!(format!(" {} ,{},", PERMITTED_BETAS[0], PERMITTED_BETAS[1])),
    );
    assert_eq!(refused_code(enforce(GatewayCustody::Fleet, &body)), None);
    assert_eq!(
        refused_code(enforce(GatewayCustody::Fleet, &json!({ "model": "m" }))),
        None
    );
    assert_eq!(
        refused_code(enforce(
            GatewayCustody::Fleet,
            &json!({ "model": "m", "tools": [] })
        )),
        None
    );
}

#[test]
fn other_custodies_pass_everything() {
    let body = with_beta(
        json!({
            "model": "m",
            "tools": [{ "type": "web_fetch_20250910", "name": "web_fetch" }],
        }),
        json!(CODE_EXECUTION_BETA),
    );
    for custody in [GatewayCustody::ManagedNode, GatewayCustody::SelfHosted] {
        assert_eq!(refused_code(enforce(custody, &body)), None, "{custody:?}");
        assert_eq!(
            refused_code(enforce_native_anthropic_tools(custody, &body)),
            None,
            "{custody:?}"
        );
    }
}

#[test]
fn native_anthropic_tools_allow_only_custom_tools_on_fleet() {
    let custom = json!({ "name": "lookup", "input_schema": { "type": "object" } });
    let typed_custom = json!({ "type": "custom", "name": "lookup", "input_schema": {} });
    let body = json!({ "tools": [custom.clone(), typed_custom] });
    assert_eq!(
        refused_code(enforce_native_anthropic_tools(GatewayCustody::Fleet, &body)),
        None
    );
    for tool in [
        json!({ "type": "web_search_20250305", "name": "web_search" }),
        json!({ "type": "bash_20250124", "name": "bash" }),
        json!({ "type": 7, "name": "lookup" }),
    ] {
        let body = json!({ "tools": [custom.clone(), tool] });
        assert_eq!(
            refused_code(enforce_native_anthropic_tools(GatewayCustody::Fleet, &body)),
            Some(CODE),
            "{body}"
        );
    }
}

#[test]
fn beta_header_is_refused_only_on_fleet_and_only_outside_the_allowlist() {
    let mixed = format!("{},{CODE_EXECUTION_BETA}", PERMITTED_BETAS[0]);
    for header in [CODE_EXECUTION_BETA, mixed.as_str()] {
        assert_eq!(
            refused_code(enforce_beta_header(GatewayCustody::Fleet, Some(header))),
            Some(CODE),
            "{header}"
        );
        for custody in [GatewayCustody::ManagedNode, GatewayCustody::SelfHosted] {
            assert_eq!(
                refused_code(enforce_beta_header(custody, Some(header))),
                None,
                "{custody:?} {header}"
            );
        }
    }
    let caching = PERMITTED_BETAS.join(",");
    for header in [None, Some(""), Some(caching.as_str())] {
        assert_eq!(
            refused_code(enforce_beta_header(GatewayCustody::Fleet, header)),
            None,
            "{header:?}"
        );
    }
}

#[test]
fn beta_header_joins_every_header_line() {
    use axum::http::HeaderValue;

    let mut headers = HeaderMap::new();
    assert_eq!(beta_header(&headers), None);
    headers.append(BETA_HEADER, HeaderValue::from_static("   "));
    assert_eq!(beta_header(&headers), None);
    headers.append(BETA_HEADER, HeaderValue::from_static(PERMITTED_BETAS[0]));
    headers.append(BETA_HEADER, HeaderValue::from_static(CODE_EXECUTION_BETA));
    let joined = beta_header(&headers).expect("two lines name values");
    assert_eq!(
        joined,
        format!("{},{CODE_EXECUTION_BETA}", PERMITTED_BETAS[0])
    );
    assert_eq!(
        refused_code(enforce_beta_header(GatewayCustody::Fleet, Some(&joined))),
        Some(CODE)
    );

    let mut opaque = HeaderMap::new();
    opaque.append(
        BETA_HEADER,
        HeaderValue::from_bytes(b"prompt-caching-2024-07-31\xff").expect("opaque bytes"),
    );
    let lossy = beta_header(&opaque).expect("opaque line is kept");
    assert_eq!(
        refused_code(enforce_beta_header(GatewayCustody::Fleet, Some(&lossy))),
        Some(CODE)
    );
}

#[test]
fn refusal_messages_never_echo_the_request() {
    let body = json!({ "tools": [{ "type": "web_fetch_20250910", "name": "web_fetch" }] });
    let Err(error) = enforce(GatewayCustody::Fleet, &body) else {
        panic!("expected a refusal");
    };
    let GatewayError::PlatformRefused { message, .. } = error else {
        panic!("expected a platform refusal");
    };
    assert!(!message.contains("web_fetch"), "{message}");
}

#[test]
fn header_routes_ignore_the_betas_claude_code_sends() {
    // The list Claude Code sends on a normal turn, plus newer dated revisions
    // of the same families.
    let claude_code = "claude-code-20250219,interleaved-thinking-2025-05-14,\
fine-grained-tool-streaming-2025-05-14,context-management-2025-06-27,\
context-1m-2025-08-07,effort-2025-11-24,token-efficient-tools-2026-01-01";
    assert_eq!(
        refused_code(enforce_beta_header(
            GatewayCustody::Fleet,
            Some(claude_code)
        )),
        None
    );
    let with_caching = format!("{claude_code},{}", PERMITTED_BETAS[0]);
    assert_eq!(
        refused_code(enforce_beta_header(
            GatewayCustody::Fleet,
            Some(&with_caching)
        )),
        None
    );
}

#[test]
fn header_routes_still_refuse_server_side_betas_beside_client_ones() {
    for header in [
        format!("claude-code-20250219,{CODE_EXECUTION_BETA}"),
        "claude-code-20250219,files-api-2025-04-14".to_owned(),
        "claude-code-20250219,mcp-client-2025-04-04".to_owned(),
        // A family name without a date, or with anything but a date after it.
        "claude-code".to_owned(),
        "claude-code-web-fetch".to_owned(),
        "effort-".to_owned(),
    ] {
        assert_eq!(
            refused_code(enforce_beta_header(GatewayCustody::Fleet, Some(&header))),
            Some(CODE),
            "{header}"
        );
    }
}

#[test]
fn the_forwarded_body_field_never_accepts_client_betas() {
    // Chat completions folds the header into the body and the Anthropic
    // provider forwards it, so only the caching betas pass there.
    let body = with_beta(json!({ "model": "m" }), json!("claude-code-20250219"));
    assert_eq!(
        refused_code(enforce(GatewayCustody::Fleet, &body)),
        Some(CODE)
    );
}
