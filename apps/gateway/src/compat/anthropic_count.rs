//! Input-token estimate for `POST /v1/messages/count_tokens`.
//!
//! The Gateway has no Anthropic tokenizer, and the routed model may not be an
//! Anthropic one, so this is the same four-characters-per-token estimate the
//! pipeline uses to reserve budget, read from the Anthropic body directly. An
//! image or PDF counts as a fixed cost instead of its base64 length: a
//! screenshot would otherwise read as hundreds of thousands of tokens and make
//! a client compact its context for nothing.

use serde_json::Value;

const CHARS_PER_TOKEN: u64 = 4;

/// Anthropic's documented cost of the largest image it accepts unscaled
/// (about 1.15 megapixels).
pub const IMAGE_TOKENS: u64 = 1_600;

/// One page of a PDF at the top of Anthropic's documented 1,500 to 3,000
/// tokens per page. The page count is not known without parsing the file.
pub const DOCUMENT_TOKENS: u64 = 3_000;

/// The system prompt Anthropic adds when a request declares tools (its
/// documented figure for `auto` tool choice on current models).
pub const TOOL_USE_SYSTEM_TOKENS: u64 = 346;

/// Estimated input tokens of an Anthropic Messages body: `system`, every
/// message block and every tool definition.
pub fn estimate_input_tokens(body: &Value) -> u64 {
    let mut tally = Tally::default();
    if let Some(system) = body.get("system") {
        tally.content(system);
    }
    let messages = body.get("messages").and_then(Value::as_array);
    for message in messages.into_iter().flatten() {
        if let Some(content) = message.get("content") {
            tally.content(content);
        }
    }
    let tools = body.get("tools").and_then(Value::as_array);
    for tool in tools.into_iter().flatten() {
        tally.string(&tool["name"]);
        tally.string(&tool["description"]);
        tally.json(&tool["input_schema"]);
    }
    if tools.is_some_and(|tools| !tools.is_empty()) {
        tally.fixed += TOOL_USE_SYSTEM_TOKENS;
    }
    tally.total()
}

#[derive(Default)]
struct Tally {
    chars: u64,
    fixed: u64,
}

impl Tally {
    fn text(&mut self, text: &str) {
        self.chars += text.chars().count() as u64;
    }

    fn string(&mut self, value: &Value) {
        if let Some(text) = value.as_str() {
            self.text(text);
        }
    }

    fn json(&mut self, value: &Value) {
        if !value.is_null() {
            self.text(&value.to_string());
        }
    }

    fn content(&mut self, content: &Value) {
        match content {
            Value::String(text) => self.text(text),
            Value::Array(blocks) => {
                for block in blocks {
                    self.block(block);
                }
            }
            _ => {}
        }
    }

    fn block(&mut self, block: &Value) {
        match block["type"].as_str() {
            Some("text") => self.string(&block["text"]),
            Some("thinking") => self.string(&block["thinking"]),
            // Encrypted reasoning the client echoes back; its size is not
            // the model's token count.
            Some("redacted_thinking") => {}
            Some("tool_use" | "server_tool_use") => {
                self.string(&block["name"]);
                self.json(&block["input"]);
            }
            Some("tool_result") => self.content(&block["content"]),
            Some("image") => self.fixed += IMAGE_TOKENS,
            Some("document") => self.document(&block["source"]),
            _ => self.json(block),
        }
    }

    fn document(&mut self, source: &Value) {
        match source["type"].as_str() {
            Some("text") => self.string(&source["data"]),
            Some("content") => self.content(&source["content"]),
            _ => self.fixed += DOCUMENT_TOKENS,
        }
    }

    fn total(&self) -> u64 {
        self.chars.div_ceil(CHARS_PER_TOKEN) + self.fixed
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn text_counts_four_characters_per_token() {
        let body = json!({
            "model": "m",
            "system": "abcd",
            "messages": [
                { "role": "user", "content": "abcdefgh" },
                { "role": "assistant", "content": [{ "type": "text", "text": "abc" }] },
            ],
        });
        // 4 + 8 + 3 = 15 characters, rounded up.
        assert_eq!(estimate_input_tokens(&body), 4);
    }

    #[test]
    fn images_and_pdfs_cost_a_fixed_amount_not_their_base64_length() {
        let data = "A".repeat(400_000);
        let body = json!({
            "messages": [{ "role": "user", "content": [
                { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": data } },
                { "type": "document", "source": { "type": "base64", "media_type": "application/pdf", "data": data } },
                { "type": "document", "source": { "type": "text", "media_type": "text/plain", "data": "abcdefgh" } },
            ] }],
        });
        assert_eq!(
            estimate_input_tokens(&body),
            IMAGE_TOKENS + DOCUMENT_TOKENS + 2
        );
    }

    #[test]
    fn tool_loop_blocks_and_definitions_are_counted() {
        let body = json!({
            "tools": [{ "name": "read", "description": "Read", "input_schema": { "type": "object" } }],
            "messages": [
                { "role": "assistant", "content": [
                    { "type": "thinking", "thinking": "plan", "signature": "sig" },
                    { "type": "redacted_thinking", "data": "x".repeat(4_000) },
                    { "type": "tool_use", "id": "t1", "name": "read", "input": { "p": 1 } },
                ] },
                { "role": "user", "content": [
                    { "type": "tool_result", "tool_use_id": "t1", "content": [
                        { "type": "text", "text": "hello" },
                        { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "AAAA" } },
                    ] },
                ] },
            ],
        });
        // Definitions: "read" + "Read" + {"type":"object"} = 4 + 4 + 17.
        // Blocks: "plan" + "read" + {"p":1} + "hello" = 4 + 4 + 7 + 5.
        let chars: u64 = 25 + 20;
        assert_eq!(
            estimate_input_tokens(&body),
            chars.div_ceil(4) + IMAGE_TOKENS + TOOL_USE_SYSTEM_TOKENS
        );
    }

    #[test]
    fn an_empty_body_is_zero() {
        assert_eq!(estimate_input_tokens(&json!({})), 0);
        assert_eq!(
            estimate_input_tokens(&json!({ "tools": [], "messages": [] })),
            0
        );
    }
}
