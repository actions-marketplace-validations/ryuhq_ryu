//! Upstream features the hosted Gateway refuses (catalogue
//! `feature_not_permitted`).
//!
//! Anthropic server tools (web fetch, web search, code execution and the other
//! typed tools) and opt-in betas make the upstream fetch pages, run code or
//! search the web from Ryu's provider account. The Gateway cannot screen what
//! those features reach, so on the fleet a chat request may declare only
//! function tools and only the prompt-caching betas. The refusal is made once,
//! before routing, so no provider is ever chosen for the request and nothing
//! can move it to another one.
//!
//! The same holds for the provider-side fields of the OpenAI-shape body that a
//! provider forwards verbatim: OpenRouter's `plugins` (web search, file
//! parser), `web_search_options`, `transforms` and `route`, xAI's
//! `search_parameters`, and the OpenRouter `:online` model variant. They make
//! the upstream retrieve third-party content that is injected into the prompt
//! after admission, so neither the screener nor the regex floor ever reads it.
//! Ryu's own operator-set plugins (`response-healing`) are added by the
//! provider after this check and are unaffected.
//!
//! The check reads the body, not a header: the `anthropic-beta` header arrives
//! as the private [`super::ANTHROPIC_BETA_FIELD`], which is also what the
//! Anthropic provider reads, so a value that reaches the field by any route is
//! refused the same way.

use axum::http::HeaderMap;
use serde_json::Value;

use crate::{custody::GatewayCustody, error::GatewayError};

/// Catalogue code for a feature the hosted Gateway does not offer.
const CODE: &str = "feature_not_permitted";

/// The request header that opts into Anthropic betas.
const BETA_HEADER: &str = "anthropic-beta";

const TOOLS_MESSAGE: &str =
    "Only function tools are available on the hosted Gateway. Upstream server tools are not permitted.";

const BETA_MESSAGE: &str =
    "This anthropic-beta value is not available on the hosted Gateway. Betas that run Anthropic server-side features are not permitted.";

/// The `anthropic-beta` values the fleet forwards. Both only change how a
/// prompt prefix is cached; neither reaches anything outside the request.
const PERMITTED_BETAS: [&str; 2] = [
    ryu_gw_providers::anthropic::PROMPT_CACHING_BETA,
    ryu_gw_providers::anthropic::EXTENDED_CACHE_TTL_BETA,
];

const FIELDS_MESSAGE: &str =
    "Upstream web search, plugins and routing options are not available on the hosted Gateway.";

/// Top-level body fields a provider forwards verbatim and that let the
/// upstream fetch or inject content the Gateway never screens.
const UPSTREAM_ONLY_FIELDS: [&str; 5] = [
    "plugins",
    "web_search_options",
    "transforms",
    "route",
    "search_parameters",
];

/// The OpenRouter model variant that turns on web search.
const ONLINE_VARIANT: &str = "online";

/// Refuse an OpenAI-shape chat body that declares a non-function tool, a
/// provider-side retrieval field ([`UPSTREAM_ONLY_FIELDS`] or an `:online`
/// model variant) or an `anthropic-beta` value outside [`PERMITTED_BETAS`], on a Gateway whose
/// custody restricts upstream features. Every other custody passes the body
/// through unchanged.
pub(super) fn enforce(custody: GatewayCustody, body: &Value) -> Result<(), GatewayError> {
    if !custody.restricts_upstream_features() {
        return Ok(());
    }
    if declares_non_function_tool(body) {
        return Err(refusal(TOOLS_MESSAGE));
    }
    if carries_upstream_only_field(body) || names_online_model(body) {
        return Err(refusal(FIELDS_MESSAGE));
    }
    if carries_unpermitted_beta(body) {
        return Err(refusal(BETA_MESSAGE));
    }
    Ok(())
}

/// Whether the body sets any [`UPSTREAM_ONLY_FIELDS`] to something other than
/// null or an empty array or object (which enable nothing).
fn carries_upstream_only_field(body: &Value) -> bool {
    UPSTREAM_ONLY_FIELDS
        .iter()
        .filter_map(|field| body.get(*field))
        .any(|value| match value {
            Value::Null => false,
            Value::Array(items) => !items.is_empty(),
            Value::Object(fields) => !fields.is_empty(),
            _ => true,
        })
}

/// Whether `model`, or any entry of the fallback `models` list, names the
/// OpenRouter `:online` variant (alone or combined with another variant).
fn names_online_model(body: &Value) -> bool {
    let fallbacks = body
        .get("models")
        .and_then(Value::as_array)
        .into_iter()
        .flatten();
    body.get("model")
        .into_iter()
        .chain(fallbacks)
        .filter_map(Value::as_str)
        .any(|model| {
            model
                .split(':')
                .skip(1)
                .any(|variant| variant.trim().eq_ignore_ascii_case(ONLINE_VARIANT))
        })
}

/// Refuse an Anthropic Messages body (`POST /v1/messages`) that declares a
/// typed Anthropic tool, before it is translated. The translation turns every
/// tool into a function tool, so a server tool would otherwise reach the model
/// as an ordinary function the caller never defined instead of being refused.
/// A custom tool (no `type`, or `type: "custom"`) is a function tool and passes.
pub(crate) fn enforce_native_anthropic_tools(
    custody: GatewayCustody,
    body: &Value,
) -> Result<(), GatewayError> {
    if !custody.restricts_upstream_features() {
        return Ok(());
    }
    let typed = tools(body).any(|tool| match tool.get("type") {
        None => false,
        Some(kind) => kind.as_str() != Some("custom"),
    });
    if typed {
        return Err(refusal(TOOLS_MESSAGE));
    }
    Ok(())
}

fn refusal(message: &'static str) -> GatewayError {
    GatewayError::PlatformRefused {
        code: CODE,
        message,
    }
}

fn tools(body: &Value) -> impl Iterator<Item = &Value> {
    body.get("tools")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
}

/// Whether any declared tool is not `{"type": "function", ...}`. A missing
/// `type` counts as non-function, because a provider that forwards the body
/// verbatim decides for itself what an untyped entry means.
fn declares_non_function_tool(body: &Value) -> bool {
    tools(body).any(|tool| tool.get("type").and_then(Value::as_str) != Some("function"))
}

/// Whether the private beta field names any value outside the allowlist. A
/// field that is not a string fails toward refusal, since nothing on the
/// intake writes one.
fn carries_unpermitted_beta(body: &Value) -> bool {
    let Some(field) = body.get(super::ANTHROPIC_BETA_FIELD) else {
        return false;
    };
    let Some(betas) = field.as_str() else {
        return true;
    };
    names_unpermitted_beta(betas)
}

/// Whether a comma-separated `anthropic-beta` list names any value outside
/// the allowlist. Values match exactly; empty entries are ignored.
fn names_unpermitted_beta(betas: &str) -> bool {
    betas
        .split(',')
        .map(str::trim)
        .filter(|beta| !beta.is_empty())
        .any(|beta| !PERMITTED_BETAS.contains(&beta))
}

/// Every `anthropic-beta` header line on the request, joined into one
/// comma-separated list, or `None` when no line names a value.
///
/// A client may send the header more than once, and `HeaderMap::get` returns
/// only the first line, so a value on a later line would otherwise go
/// unchecked. A line that is not valid UTF-8 is kept in lossy form, which
/// never matches the allowlist, so it fails toward refusal instead of being
/// dropped without notice.
pub(crate) fn beta_header(headers: &HeaderMap) -> Option<String> {
    let lines: Vec<String> = headers
        .get_all(BETA_HEADER)
        .iter()
        .map(|value| String::from_utf8_lossy(value.as_bytes()).trim().to_owned())
        .filter(|line| !line.is_empty())
        .collect();
    (!lines.is_empty()).then(|| lines.join(","))
}

/// Beta families a client may name on a route that never forwards the
/// header. Claude Code sends several of them on every request. Each changes
/// only how the client reads the answer, or a model behaviour this route does
/// not forward, and none lets the upstream reach anything outside the request,
/// so the hosted Gateway ignores them instead of refusing the whole turn.
const CLIENT_BETA_FAMILIES: [&str; 10] = [
    "claude-code",
    "interleaved-thinking",
    "fine-grained-tool-streaming",
    "token-efficient-tools",
    "context-1m",
    "context-management",
    "output-128k",
    "token-counting",
    "effort",
    "prompt-caching-scope",
];

/// Whether `beta` is `<family>-<date>` for one of [`CLIENT_BETA_FAMILIES`].
/// The family matches by name and the date part may only hold digits and
/// dashes, so a new dated revision is accepted and nothing else is.
fn is_client_beta(beta: &str) -> bool {
    CLIENT_BETA_FAMILIES.iter().any(|family| {
        beta.strip_prefix(family)
            .and_then(|rest| rest.strip_prefix('-'))
            .is_some_and(|date| {
                !date.is_empty() && date.bytes().all(|b| b.is_ascii_digit() || b == b'-')
            })
    })
}

/// Refuse an `anthropic-beta` header outside the allowlist on a route that
/// does not fold the header into the body (`POST /v1/messages` and
/// `POST /v1/responses`). Pass the value from [`beta_header`] so every header
/// line is checked. Such a route never forwards the header. A client beta
/// ([`is_client_beta`]) is ignored; any other value names a feature the
/// hosted Gateway does not offer, so the caller learns that at integration
/// time instead of getting an answer produced without it.
pub(crate) fn enforce_beta_header(
    custody: GatewayCustody,
    header: Option<&str>,
) -> Result<(), GatewayError> {
    let refused = |betas: &str| {
        betas
            .split(',')
            .map(str::trim)
            .filter(|beta| !beta.is_empty() && !is_client_beta(beta))
            .any(|beta| !PERMITTED_BETAS.contains(&beta))
    };
    if custody.restricts_upstream_features() && header.is_some_and(refused) {
        return Err(refusal(BETA_MESSAGE));
    }
    Ok(())
}

#[cfg(test)]
#[path = "upstream_features_tests.rs"]
mod tests;
