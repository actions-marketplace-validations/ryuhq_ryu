use super::*;

#[test]
fn simple_user_assistant_request_maps_roles_and_content() {
    let body = json!({
        "model": "claude-3-5-sonnet",
        "max_tokens": 128,
        "messages": [
            { "role": "user", "content": "Hello" },
            { "role": "assistant", "content": "Hi there" },
        ],
    });
    let out = request_to_openai(&body);
    assert_eq!(out["model"], "claude-3-5-sonnet");
    assert_eq!(out["max_tokens"], 128);
    assert_eq!(out["messages"][0]["role"], "user");
    assert_eq!(out["messages"][0]["content"], "Hello");
    assert_eq!(out["messages"][1]["role"], "assistant");
    assert_eq!(out["messages"][1]["content"], "Hi there");
}

#[test]
fn system_field_hoists_to_a_system_message() {
    let body = json!({
        "model": "claude-3-5-sonnet",
        "system": "You are a helpful assistant.",
        "messages": [{ "role": "user", "content": "Hello" }],
    });
    let out = request_to_openai(&body);
    assert_eq!(out["messages"][0]["role"], "system");
    assert_eq!(
        out["messages"][0]["content"],
        "You are a helpful assistant."
    );
    assert_eq!(out["messages"][1]["role"], "user");
}

#[test]
fn cache_breakpoints_survive_translation() {
    let ephemeral = json!({ "type": "ephemeral" });
    let body = json!({
        "model": "claude-sonnet-4-5",
        "cache_control": ephemeral,
        "system": [
            { "type": "text", "text": "Rules." },
            { "type": "text", "text": "Long context.", "cache_control": ephemeral },
        ],
        "tools": [{
            "name": "lookup",
            "description": "Look up a record",
            "input_schema": { "type": "object" },
            "cache_control": ephemeral,
        }],
        "messages": [
            { "role": "user", "content": [
                { "type": "text", "text": "Doc", "cache_control": ephemeral },
            ] },
            { "role": "assistant", "content": [{ "type": "text", "text": "Read it." }] },
        ],
    });
    let out = request_to_openai(&body);
    assert_eq!(out["cache_control"], ephemeral);
    assert_eq!(
        out["messages"][0]["content"],
        json!([
            { "type": "text", "text": "Rules." },
            { "type": "text", "text": "Long context.", "cache_control": ephemeral },
        ])
    );
    assert_eq!(out["tools"][0]["cache_control"], ephemeral);
    assert_eq!(
        out["messages"][1]["content"],
        json!([{ "type": "text", "text": "Doc", "cache_control": ephemeral }])
    );
    // Without a breakpoint, blocks still flatten to the plain string shape.
    assert_eq!(out["messages"][2]["content"], "Read it.");
}

#[test]
fn tool_loop_breakpoints_survive_translation() {
    let ephemeral = json!({ "type": "ephemeral" });
    let body = json!({
        "model": "claude-sonnet-4-5",
        "system": [{ "type": "text", "text": "Rules.", "cache_control": ephemeral }],
        "messages": [
            { "role": "user", "content": "Find it." },
            { "role": "assistant", "content": [
                { "type": "tool_use", "id": "tu_1", "name": "lookup", "input": {},
                  "cache_control": ephemeral },
            ] },
            { "role": "user", "content": [
                { "type": "tool_result", "tool_use_id": "tu_1", "content": "found",
                  "cache_control": ephemeral },
                { "type": "text", "text": "Now summarize.", "cache_control": ephemeral },
            ] },
        ],
    });
    let out = request_to_openai(&body);
    assert_eq!(
        out["messages"][2]["tool_calls"][0]["cache_control"],
        ephemeral
    );
    assert_eq!(out["messages"][3]["role"], "tool");
    assert_eq!(out["messages"][3]["content"], "found");
    assert_eq!(out["messages"][3]["cache_control"], ephemeral);
    assert_eq!(
        out["messages"][4]["content"],
        json!([{ "type": "text", "text": "Now summarize.", "cache_control": ephemeral }])
    );
    // Without any breakpoint the shapes stay plain.
    let plain = request_to_openai(&json!({
        "model": "claude-sonnet-4-5",
        "messages": [{ "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": "tu_1", "content": "found" },
            { "type": "text", "text": "Done." },
        ] }],
    }));
    assert!(plain["messages"][0].get("cache_control").is_none());
    assert_eq!(plain["messages"][1]["content"], "Done.");
}

#[test]
fn stop_sequences_map_to_stop() {
    let body = json!({
        "model": "claude-3-5-sonnet",
        "stop_sequences": ["END"],
        "messages": [{ "role": "user", "content": "Hi" }],
    });
    let out = request_to_openai(&body);
    assert_eq!(out["stop"], json!(["END"]));
}

#[test]
fn tools_map_to_openai_function_shape() {
    let body = json!({
        "model": "claude-3-5-sonnet",
        "tools": [{
            "name": "get_weather",
            "description": "Get the weather",
            "input_schema": { "type": "object", "properties": {} },
        }],
        "messages": [{ "role": "user", "content": "Weather?" }],
    });
    let out = request_to_openai(&body);
    assert_eq!(out["tools"][0]["type"], "function");
    assert_eq!(out["tools"][0]["function"]["name"], "get_weather");
    assert_eq!(out["tools"][0]["function"]["parameters"]["type"], "object");
}

#[test]
fn content_blocks_map_to_openai() {
    // A content array with text blocks + a tool use.
    let body = json!({
        "model": "claude-3-5-sonnet",
        "messages": [{
            "role": "user",
            "content": [
                { "type": "text", "text": "What is 2+2?" },
                { "type": "text", "text": " Please compute." },
            ],
        }],
    });
    let out = request_to_openai(&body);
    assert_eq!(
        out["messages"][0]["content"],
        "What is 2+2? Please compute."
    );
}

#[test]
fn tool_use_and_result_round_trip() {
    let body = json!({
        "model": "claude-3-5-sonnet",
        "messages": [
            {
                "role": "assistant",
                "content": [{
                    "type": "tool_use",
                    "id": "toolu_1",
                    "name": "add",
                    "input": { "a": 1, "b": 2 },
                }],
            },
            {
                "role": "user",
                "content": [{
                    "type": "tool_result",
                    "tool_use_id": "toolu_1",
                    "content": "3",
                }],
            },
        ],
    });
    let out = request_to_openai(&body);
    assert_eq!(out["messages"][0]["role"], "assistant");
    assert_eq!(
        out["messages"][0]["tool_calls"][0]["function"]["name"],
        "add"
    );
    assert_eq!(out["messages"][1]["role"], "tool");
    assert_eq!(out["messages"][1]["tool_call_id"], "toolu_1");
    assert_eq!(out["messages"][1]["content"], "3");
}

#[test]
fn mixed_text_and_tool_blocks_keep_tool_calls_and_results() {
    let body = json!({
        "model": "claude-3-5-sonnet",
        "messages": [
            {
                "role": "assistant",
                "content": [
                    { "type": "thinking", "thinking": "plan", "signature": "s" },
                    { "type": "text", "text": "I'll read the file." },
                    {
                        "type": "tool_use",
                        "id": "toolu_1",
                        "name": "read",
                        "input": { "path": "a.txt" },
                    },
                ],
            },
            {
                "role": "user",
                "content": [
                    { "type": "text", "text": "Here you go." },
                    {
                        "type": "tool_result",
                        "tool_use_id": "toolu_1",
                        "content": [{ "type": "text", "text": "hello" }],
                    },
                ],
            },
        ],
    });
    let out = request_to_openai(&body);
    let messages = out["messages"].as_array().unwrap();
    assert_eq!(messages.len(), 3);
    assert_eq!(messages[0]["role"], "assistant");
    assert_eq!(messages[0]["content"], "I'll read the file.");
    assert_eq!(messages[0]["tool_calls"][0]["id"], "toolu_1");
    assert_eq!(messages[0]["tool_calls"][0]["function"]["name"], "read");
    // Tool messages come directly after the tool_calls message, before text.
    assert_eq!(messages[1]["role"], "tool");
    assert_eq!(messages[1]["tool_call_id"], "toolu_1");
    assert_eq!(messages[1]["content"], "hello");
    assert_eq!(messages[2]["role"], "user");
    assert_eq!(messages[2]["content"], "Here you go.");
}

#[test]
fn gateway_response_feeds_back_as_tool_call_history() {
    let oai = json!({
        "choices": [{
            "message": {
                "role": "assistant",
                "content": "Adding.",
                "tool_calls": [{
                    "id": "call_1",
                    "type": "function",
                    "function": { "name": "add", "arguments": "{\"a\":1}" },
                }],
            },
            "finish_reason": "tool_calls",
        }],
    });
    let anthropic = response_to_anthropic(&oai, "claude-3-5-sonnet", "req-1");
    let body = json!({
        "model": "claude-3-5-sonnet",
        "messages": [
            { "role": "assistant", "content": anthropic["content"] },
            {
                "role": "user",
                "content": [{ "type": "tool_result", "tool_use_id": "call_1", "content": "1" }],
            },
        ],
    });
    let out = request_to_openai(&body);
    assert_eq!(out["messages"][0]["content"], "Adding.");
    assert_eq!(out["messages"][0]["tool_calls"][0]["id"], "call_1");
    assert_eq!(
        out["messages"][0]["tool_calls"][0]["function"]["arguments"],
        "{\"a\":1}"
    );
    assert_eq!(out["messages"][1]["role"], "tool");
    assert_eq!(out["messages"][1]["tool_call_id"], "call_1");
}

#[test]
fn response_projects_to_anthropic_blocks() {
    let oai = json!({
        "choices": [{
            "message": {
                "role": "assistant",
                "content": "The answer is 42.",
            },
            "finish_reason": "stop",
        }],
        "usage": {
            "prompt_tokens": 10,
            "completion_tokens": 5,
            "total_tokens": 15,
        }
    });
    let out = response_to_anthropic(&oai, "claude-3-5-sonnet", "req-1");
    assert_eq!(out["type"], "message");
    assert_eq!(out["role"], "assistant");
    assert_eq!(out["id"], "req-1");
    assert_eq!(out["content"][0]["type"], "text");
    assert_eq!(out["content"][0]["text"], "The answer is 42.");
    assert_eq!(out["stop_reason"], "end_turn");
    assert_eq!(out["usage"]["input_tokens"], 10);
    assert_eq!(out["usage"]["output_tokens"], 5);
}

#[test]
fn response_tool_calls_project_to_tool_use_blocks() {
    let oai = json!({
        "choices": [{
            "message": {
                "role": "assistant",
                "content": null,
                "tool_calls": [{
                    "id": "call_1",
                    "type": "function",
                    "function": {
                        "name": "add",
                        "arguments": "{\"a\":1,\"b\":2}",
                    },
                }],
            },
            "finish_reason": "tool_calls",
        }],
        "usage": { "prompt_tokens": 1, "completion_tokens": 1 },
    });
    let out = response_to_anthropic(&oai, "claude-3-5-sonnet", "req-1");
    assert_eq!(out["stop_reason"], "tool_use");
    assert_eq!(out["content"][0]["type"], "tool_use");
    assert_eq!(out["content"][0]["name"], "add");
    assert_eq!(out["content"][0]["input"]["a"], 1);
}

#[test]
fn user_images_become_ordered_image_url_parts() {
    let body = json!({
        "model": "claude-sonnet-4-5",
        "messages": [{ "role": "user", "content": [
            { "type": "text", "text": "Compare these." },
            { "type": "image", "source": {
                "type": "base64", "media_type": "image/png", "data": "iVBORw0K",
            } },
            { "type": "image", "source": { "type": "url", "url": "https://example.com/a.jpg" } },
        ] }],
    });
    let out = request_to_openai(&body);
    assert_eq!(
        out["messages"],
        json!([{ "role": "user", "content": [
            { "type": "text", "text": "Compare these." },
            { "type": "image_url", "image_url": { "url": "data:image/png;base64,iVBORw0K" } },
            { "type": "image_url", "image_url": { "url": "https://example.com/a.jpg" } },
        ] }])
    );
}

#[test]
fn text_only_user_turns_keep_their_string_shape() {
    let body = json!({
        "model": "claude-sonnet-4-5",
        "messages": [{ "role": "user", "content": [{ "type": "text", "text": "hi" }] }],
    });
    assert_eq!(request_to_openai(&body)["messages"][0]["content"], "hi");
}

#[test]
fn a_screenshot_inside_a_tool_result_trails_the_tool_message() {
    let body = json!({
        "model": "claude-sonnet-4-5",
        "messages": [{ "role": "user", "content": [{
            "type": "tool_result",
            "tool_use_id": "toolu_1",
            "content": [
                { "type": "text", "text": "Read shot.png" },
                { "type": "image", "source": {
                    "type": "base64", "media_type": "image/jpeg", "data": "/9j/4AAQ",
                } },
            ],
        }] }],
    });
    let out = request_to_openai(&body);
    assert_eq!(
        out["messages"],
        json!([
            { "role": "tool", "tool_call_id": "toolu_1", "content": "Read shot.png" },
            { "role": "user", "content": [
                { "type": "image_url", "image_url": { "url": "data:image/jpeg;base64,/9j/4AAQ" } },
            ] },
        ])
    );
}

#[test]
fn tool_choice_maps_onto_the_openai_vocabulary() {
    let tools = json!([{ "name": "Bash", "input_schema": { "type": "object" } }]);
    let cases = [
        (json!({ "type": "auto" }), json!("auto")),
        (json!({ "type": "any" }), json!("required")),
        (json!({ "type": "none" }), json!("none")),
        (
            json!({ "type": "tool", "name": "Bash" }),
            json!({ "type": "function", "function": { "name": "Bash" } }),
        ),
    ];
    for (choice, expected) in cases {
        let body = json!({
            "model": "claude-sonnet-4-5",
            "messages": [{ "role": "user", "content": "ls" }],
            "tools": tools,
            "tool_choice": choice,
        });
        let out = request_to_openai(&body);
        assert_eq!(out["tool_choice"], expected, "{choice}");
        assert!(out.get("parallel_tool_calls").is_none(), "{choice}");
    }
}

#[test]
fn disabling_parallel_tool_use_turns_off_parallel_tool_calls() {
    let body = json!({
        "model": "claude-sonnet-4-5",
        "messages": [{ "role": "user", "content": "ls" }],
        "tools": [{ "name": "Bash", "input_schema": { "type": "object" } }],
        "tool_choice": { "type": "auto", "disable_parallel_tool_use": true },
    });
    let out = request_to_openai(&body);
    assert_eq!(out["tool_choice"], "auto");
    assert_eq!(out["parallel_tool_calls"], false);
}

#[test]
fn tool_choice_without_tools_is_not_forwarded() {
    let body = json!({
        "model": "claude-sonnet-4-5",
        "messages": [{ "role": "user", "content": "hi" }],
        "tool_choice": { "type": "any" },
    });
    let out = request_to_openai(&body);
    assert!(out.get("tool_choice").is_none());
    assert!(out.get("tools").is_none());
}
