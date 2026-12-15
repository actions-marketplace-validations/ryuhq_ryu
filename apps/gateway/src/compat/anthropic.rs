//! Anthropic Messages (`/v1/messages`) ↔ unified OpenAI shape translation.
//!
//! The outbound Anthropic provider (`ryu-gw-providers::anthropic`) already owns
//! the OpenAI → Anthropic direction for the upstream call. These functions own
//! the INBOUND direction: a client that sends an Anthropic Messages request to
//! this gateway gets it normalized to the OpenAI shape the pipeline expects, and
//! the pipeline's OpenAI response is projected back to the Anthropic wire form.
//!
//! The translation is deliberately structural, not semantic: we map fields
//! between the two vocabularies, we never interpret content. `system` hoists to
//! an OpenAI `system` role message (the pipeline's `system_field`-equivalent);
//! Anthropic `content` blocks map to OpenAI message `content`; Anthropic
//! `tool_use`/`tool_result` blocks map to OpenAI `tool_calls`/`tool` messages.

use serde_json::{json, Value};

/// Normalize an Anthropic Messages request body into the unified OpenAI shape
/// the gateway pipeline consumes.
///
/// The pipeline reads `model`, `messages`, `max_tokens`, `temperature`,
/// `top_p`, `stop`, `tools`, `stream`, and the per-provider `ryu_*` private
/// fields. Everything else in the Anthropic request is either mapped onto a
/// field the pipeline reads, or dropped (unknown fields are not forwarded).
pub fn request_to_openai(body: &Value) -> Value {
    let mut out = Value::Object(serde_json::Map::new());

    // Model: required by the pipeline's routing.
    if let Some(model) = body.get("model") {
        out["model"] = model.clone();
    }

    // System prompt: Anthropic carries it top-level as a string OR an array of
    // blocks; the unified shape uses an OpenAI `system` role message. Prepend it
    // so downstream stages (skills injection, firewall, routing) see it exactly
    // like they would a native OpenAI request.
    if let Some(system) = body.get("system") {
        if let Some(text) = text_content(system) {
            let mut messages = messages_to_openai(body);
            messages.insert(0, json!({ "role": "system", "content": text }));
            out["messages"] = Value::Array(messages);
        } else {
            out["messages"] = Value::Array(messages_to_openai(body));
        }
    } else {
        out["messages"] = Value::Array(messages_to_openai(body));
    }

    // Generation params: pass through the ones the pipeline reads, by their
    // OpenAI names. Anthropic's `stop_sequences` → `stop`.
    copy_if_present(body, &mut out, "max_tokens", "max_tokens");
    copy_if_present(body, &mut out, "temperature", "temperature");
    copy_if_present(body, &mut out, "top_p", "top_p");
    if let Some(stop) = body.get("stop_sequences") {
        out["stop"] = stop.clone();
    }

    // Tools: Anthropic's `{name, description, input_schema}` → OpenAI's
    // `{type: "function", function: {name, description, parameters}}`.
    if let Some(tools) = body.get("tools").and_then(Value::as_array) {
        let mapped: Vec<Value> = tools.iter().map(tool_to_openai).collect();
        if !mapped.is_empty() {
            out["tools"] = Value::Array(mapped);
        }
    }
    if out.get("tools").is_some() {
        apply_tool_choice(body.get("tool_choice"), &mut out);
    }

    copy_if_present(body, &mut out, "stream", "stream");
    // Anthropic's request-level automatic caching marker. The prompt-cache
    // stage treats it as caller-supplied and the Anthropic adapter forwards it.
    copy_if_present(body, &mut out, "cache_control", "cache_control");

    out
}

/// Map Anthropic's `tool_choice` onto the OpenAI vocabulary the outbound
/// adapters read: `auto`, `any` (OpenAI `required`), `none`, or one named
/// `tool`. `disable_parallel_tool_use` becomes `parallel_tool_calls: false`.
/// An unknown shape is dropped, which leaves the provider default (`auto`).
fn apply_tool_choice(choice: Option<&Value>, out: &mut Value) {
    let Some(choice) = choice else {
        return;
    };
    let mapped = match choice["type"].as_str() {
        Some("auto") => Some(json!("auto")),
        Some("any") => Some(json!("required")),
        Some("none") => Some(json!("none")),
        Some("tool") => choice["name"]
            .as_str()
            .map(|name| json!({ "type": "function", "function": { "name": name } })),
        _ => None,
    };
    if let Some(mapped) = mapped {
        out["tool_choice"] = mapped;
    }
    if choice["disable_parallel_tool_use"].as_bool() == Some(true) {
        out["parallel_tool_calls"] = Value::Bool(false);
    }
}

/// An Anthropic `image` block as an OpenAI `image_url` part: a base64 source
/// becomes a data URL, a `url` source is kept as is. Any other source (a
/// Files API id) has no OpenAI spelling and is dropped.
fn image_part(block: &Value) -> Option<Value> {
    let source = &block["source"];
    let url = match source["type"].as_str()? {
        "base64" => format!(
            "data:{};base64,{}",
            source["media_type"].as_str()?,
            source["data"].as_str()?
        ),
        "url" => source["url"].as_str()?.to_string(),
        _ => return None,
    };
    let mut part = json!({ "type": "image_url", "image_url": { "url": url } });
    if let Some(cache_control) = block.get("cache_control") {
        part["cache_control"] = cache_control.clone();
    }
    Some(part)
}

/// User content with at least one image, as ordered OpenAI parts (text and
/// `image_url`, breakpoints kept). `None` when the content has no image, so
/// text-only turns keep their plain string shape.
fn content_with_images(content: &Value) -> Option<Value> {
    let blocks = content.as_array()?;
    if !blocks.iter().any(|b| b["type"].as_str() == Some("image")) {
        return None;
    }
    let parts: Vec<Value> = blocks
        .iter()
        .filter_map(|b| match b["type"].as_str() {
            Some("text") => b["text"].as_str().map(|text| {
                let mut part = json!({ "type": "text", "text": text });
                if let Some(cache_control) = b.get("cache_control") {
                    part["cache_control"] = cache_control.clone();
                }
                part
            }),
            Some("image") => image_part(b),
            _ => None,
        })
        .collect();
    (!parts.is_empty()).then_some(Value::Array(parts))
}

/// Flatten an Anthropic `content` value (string or block array) to a single
/// text string for the OpenAI shape. Non-text blocks (images, tool results,
/// tool uses) are dropped here — they are carried by the message mapping below
/// where the vocabulary exists; within a plain content string there is nowhere
/// to put them.
fn content_text(content: &Value) -> Option<String> {
    match content {
        Value::String(s) => Some(s.clone()),
        Value::Array(blocks) => {
            let mut text = String::new();
            for b in blocks {
                if b["type"].as_str() == Some("text") {
                    if let Some(t) = b["text"].as_str() {
                        text.push_str(t);
                    }
                }
            }
            if text.is_empty() {
                None
            } else {
                Some(text)
            }
        }
        _ => None,
    }
}

/// Map an Anthropic text `content` (the `system` field, or a user/assistant
/// turn) to OpenAI content.
///
/// Blocks are flattened to one string unless a text block carries a
/// `cache_control` breakpoint. Then the text blocks are kept as OpenAI text
/// parts with their breakpoints, which the prompt-cache stage honours as
/// caller-supplied and the Anthropic adapter forwards block by block. A
/// flattened breakpoint would be lost and the client's cached prefix with it.
fn text_content(content: &Value) -> Option<Value> {
    let has_breakpoint = content.as_array().is_some_and(|blocks| {
        blocks
            .iter()
            .any(|b| b["type"].as_str() == Some("text") && b.get("cache_control").is_some())
    });
    if !has_breakpoint {
        return content_text(content).map(Value::String);
    }
    let parts: Vec<Value> = content
        .as_array()
        .into_iter()
        .flatten()
        .filter(|b| b["type"].as_str() == Some("text") && b["text"].is_string())
        .map(|b| {
            let mut part = json!({ "type": "text", "text": b["text"] });
            if let Some(cache_control) = b.get("cache_control") {
                part["cache_control"] = cache_control.clone();
            }
            part
        })
        .collect();
    Some(Value::Array(parts))
}

/// Map an Anthropic Messages `messages` array onto OpenAI chat messages.
///
/// * `role: "user"`/`"assistant"` content (string or text blocks) → OpenAI
///   `{role, content}`.
/// * `role: "assistant"` content containing `tool_use` blocks (alone or mixed
///   with text/thinking blocks) → OpenAI assistant message with `tool_calls`
///   and the joined text as `content`.
/// * `role: "user"` content containing `tool_result` blocks → OpenAI `role:
///   "tool"` messages keyed by `tool_use_id`, then any text as a `user`
///   message.
fn messages_to_openai(body: &Value) -> Vec<Value> {
    let Some(messages) = body.get("messages").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out: Vec<Value> = Vec::new();
    for m in messages {
        let role = m["role"].as_str().unwrap_or("user");
        let content = m.get("content");
        match role {
            "user" => {
                if let Some(tool_results) = content.and_then(|c| tool_results_to_openai(c)) {
                    // One `tool` message per result; each keys on its
                    // `tool_use_id`. The OpenAI shape requires a separate message
                    // per tool result. Leftover text trails as a user message.
                    out.extend(tool_results);
                } else if let Some(parts) = content.and_then(content_with_images) {
                    out.push(json!({ "role": "user", "content": parts }));
                } else if let Some(text) = content.and_then(text_content) {
                    out.push(json!({ "role": "user", "content": text }));
                }
            }
            "assistant" => {
                if let Some(msg) = content.and_then(tool_uses_to_openai) {
                    out.push(msg);
                } else if let Some(text) = content.and_then(text_content) {
                    out.push(json!({ "role": "assistant", "content": text }));
                }
            }
            _ => {
                // Unknown roles pass through verbatim so the pipeline's own
                // handling (which may support more) is not preempted.
                out.push(json!({ "role": role, "content": content }));
            }
        }
    }
    out
}

/// Extract `tool_result` blocks from a user content array and project each to
/// an OpenAI `role: "tool"` message. Any text blocks in the same turn (Claude
/// Code appends them next to results) follow as one trailing `role: "user"`
/// message: OpenAI requires the tool messages to come directly after the
/// assistant `tool_calls` message, so the text can never sit between them.
/// Images go to that trailing message too (a screenshot the client's Read
/// tool returned, or one pasted beside the results): an OpenAI `tool` message
/// carries text only.
/// Returns `None` when the content carries no `tool_result` block.
fn tool_results_to_openai(content: &Value) -> Option<Vec<Value>> {
    let blocks = content.as_array()?;
    let mut out = Vec::new();
    let mut text_blocks: Vec<Value> = Vec::new();
    for b in blocks {
        match b["type"].as_str() {
            Some("tool_result") => {
                let images = b["content"].as_array().into_iter().flatten();
                text_blocks.extend(
                    images
                        .filter(|inner| inner["type"].as_str() == Some("image"))
                        .cloned(),
                );
                let id = b["tool_use_id"].as_str().unwrap_or_default().to_string();
                let text = b.get("content").and_then(content_text).unwrap_or_default();
                let mut message = json!({ "role": "tool", "tool_call_id": id, "content": text });
                // A breakpoint on a tool result is the one Claude Code and other
                // agent loops place on the last block of the last user turn. The
                // Anthropic adapter lifts it back onto the `tool_result` block.
                if let Some(cache_control) = b.get("cache_control") {
                    message["cache_control"] = cache_control.clone();
                }
                out.push(message);
            }
            Some("text") if b["text"].is_string() => text_blocks.push(b.clone()),
            Some("image") => text_blocks.push(b.clone()),
            _ => {}
        }
    }
    if out.is_empty() {
        return None;
    }
    // Leftover text keeps its breakpoints (as text parts) exactly like a plain
    // user turn does.
    let trailing = Value::Array(text_blocks);
    if let Some(text) = content_with_images(&trailing)
        .or_else(|| text_content(&trailing))
        .filter(|text| text.as_str().is_none_or(|s| !s.is_empty()))
    {
        out.push(json!({ "role": "user", "content": text }));
    }
    Some(out)
}

/// Project an assistant content array that carries `tool_use` blocks to one
/// OpenAI assistant message with `tool_calls`. Text blocks in the same turn
/// (the gateway's own responses put a text block before the tool uses) become
/// the message `content`; thinking and other blocks are skipped. Returns
/// `None` when the content carries no `tool_use` block.
fn tool_uses_to_openai(content: &Value) -> Option<Value> {
    let blocks = content.as_array()?;
    let mut calls = Vec::new();
    let mut text = String::new();
    for b in blocks {
        match b["type"].as_str() {
            Some("tool_use") => {
                let mut call = json!({
                    "id": b["id"],
                    "type": "function",
                    "function": {
                        "name": b["name"],
                        // OpenAI carries arguments as a JSON-encoded *string*.
                        "arguments": b["input"].to_string(),
                    },
                });
                // Carried on the call; the Anthropic adapter puts it back on the
                // `tool_use` block so the breakpoint survives the round trip.
                if let Some(cache_control) = b.get("cache_control") {
                    call["cache_control"] = cache_control.clone();
                }
                calls.push(call);
            }
            Some("text") => {
                if let Some(t) = b["text"].as_str() {
                    text.push_str(t);
                }
            }
            _ => {}
        }
    }
    if calls.is_empty() {
        return None;
    }
    let content = if text.is_empty() {
        Value::Null
    } else {
        Value::String(text)
    };
    Some(json!({ "role": "assistant", "content": content, "tool_calls": calls }))
}

/// Project an Anthropic `{name, description, input_schema}` tool definition to
/// OpenAI's `{type: "function", function: {...}}` shape.
fn tool_to_openai(tool: &Value) -> Value {
    let mut out = json!({
        "type": "function",
        "function": {
            "name": tool["name"],
            "description": tool["description"],
            "parameters": tool["input_schema"],
        }
    });
    // A breakpoint on the last tool caches the whole tool list; the Anthropic
    // adapter reads it beside the function body.
    if let Some(cache_control) = tool.get("cache_control") {
        out["cache_control"] = cache_control.clone();
    }
    out
}

/// Project the pipeline's unified OpenAI chat response to an Anthropic Messages
/// response. The client asked for Anthropic format, so we must speak it back.
pub fn response_to_anthropic(response: &Value, requested_model: &str, request_id: &str) -> Value {
    let choice = &response["choices"][0];
    let message = &choice["message"];

    let mut blocks: Vec<Value> = Vec::new();
    // Content (string) → a single text block.
    if let Some(text) = message["content"].as_str().filter(|s| !s.is_empty()) {
        blocks.push(json!({ "type": "text", "text": text }));
    }
    // Tool calls → `tool_use` blocks.
    if let Some(calls) = message["tool_calls"].as_array() {
        for c in calls {
            blocks.push(json!({
                "type": "tool_use",
                "id": c["id"],
                "name": c["function"]["name"],
                "input": parse_json_arguments(&c["function"]["arguments"]),
            }));
        }
    }
    // Exotic blocks the OpenAI shape could not carry but a caller supplied.
    if let Some(extra) = message.get("ryu_content_blocks").and_then(Value::as_array) {
        blocks.extend(extra.iter().cloned());
    }

    let usage = &response["usage"];
    let input_tokens = usage["prompt_tokens"].as_u64().unwrap_or(0);
    let output_tokens = usage["completion_tokens"].as_u64().unwrap_or(0);

    json!({
        "id": request_id,
        "type": "message",
        "role": "assistant",
        "model": requested_model,
        "content": blocks,
        "stop_reason": stop_reason_to_anthropic(choice["finish_reason"].as_str()),
        "stop_sequence": null,
        "usage": {
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
        }
    })
}

/// Map an OpenAI finish reason to Anthropic's stop-reason vocabulary.
pub(crate) fn stop_reason_to_anthropic(reason: Option<&str>) -> &'static str {
    match reason {
        Some("tool_calls") => "tool_use",
        Some("length") => "max_tokens",
        Some("content_filter") => "refusal",
        Some("stop") | None => "end_turn",
        _ => "end_turn",
    }
}

/// Decode an OpenAI `function.arguments` JSON-encoded string to the object
/// Anthropic wants for `tool_use.input`. Unparseable → `{}`.
fn parse_json_arguments(arguments: &Value) -> Value {
    match arguments {
        Value::String(s) if !s.trim().is_empty() => {
            serde_json::from_str(s).unwrap_or_else(|_| json!({}))
        }
        Value::Object(_) => arguments.clone(),
        _ => json!({}),
    }
}

/// Copy a field from the Anthropic request to the OpenAI body when present.
fn copy_if_present(from: &Value, to: &mut Value, from_key: &str, to_key: &str) {
    if let Some(v) = from.get(from_key) {
        to[to_key] = v.clone();
    }
}

#[cfg(test)]
#[path = "anthropic_tests.rs"]
mod tests;
