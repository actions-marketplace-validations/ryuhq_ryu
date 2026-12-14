//! `aws-iam` login: a presigned `sts:GetCallerIdentity` that Core forwards to
//! AWS STS, binding the returned caller ARN.

use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{any_glob, require_patterns, AWS_SERVER_ID_HEADER, HTTP_TIMEOUT};

pub(super) const DEFAULT_STS_URL: &str = "https://sts.amazonaws.com/";

/// `aws-iam` login configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwsIamAuthConfig {
    /// Allowed caller ARNs (globs), e.g.
    /// `arn:aws:iam::123456789012:role/ci-*`. An assumed-role session ARN
    /// also matches as its `iam::…:role/<name>` form.
    pub bound_iam_principal_arns: Vec<String>,
    /// Value the client must sign into `X-Ryu-Server-ID`, so a request
    /// signed for another server cannot be replayed here. Required: an
    /// identity without it would accept any captured `GetCallerIdentity`.
    #[serde(default)]
    pub server_id_header_value: Option<String>,
    /// STS endpoint (default `https://sts.amazonaws.com/`); must be an AWS
    /// STS host.
    #[serde(default)]
    pub sts_endpoint: Option<String>,
}

pub(super) fn is_sts_host(host: &str) -> bool {
    let Some(rest) = host.strip_prefix("sts.") else {
        return false;
    };
    let rest = rest
        .strip_suffix(".amazonaws.com.cn")
        .or_else(|| rest.strip_suffix(".amazonaws.com"))
        .or_else(|| (rest == "amazonaws.com").then_some(""));
    match rest {
        Some("") => true,
        Some(region) => region
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
        None => false,
    }
}

impl AwsIamAuthConfig {
    fn endpoint(&self) -> &str {
        self.sts_endpoint.as_deref().unwrap_or(DEFAULT_STS_URL)
    }

    pub(super) fn validate(&self) -> Result<()> {
        if self.bound_iam_principal_arns.is_empty() {
            bail!("boundIamPrincipalArns must not be empty");
        }
        require_patterns(&self.bound_iam_principal_arns, "boundIamPrincipalArns")?;
        if self
            .bound_iam_principal_arns
            .iter()
            .any(|arn| !arn.starts_with("arn:"))
        {
            bail!("boundIamPrincipalArns entries must be ARNs");
        }
        let url = url::Url::parse(self.endpoint()).context("stsEndpoint is not a URL")?;
        if url.scheme() != "https" || !url.host_str().is_some_and(is_sts_host) {
            bail!("stsEndpoint must be an https AWS STS endpoint");
        }
        if self
            .server_id_header_value
            .as_deref()
            .is_none_or(|value| value.trim().is_empty())
        {
            bail!("serverIdHeaderValue is required (replay protection across servers)");
        }
        Ok(())
    }
}

/// The signed STS request a client presents: HashiCorp Vault's `iam_*`
/// login fields, in camelCase (snake_case is accepted as an alias).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwsIamLogin {
    #[serde(default = "default_post", alias = "iam_http_request_method")]
    pub iam_http_request_method: String,
    /// Base64 request URL.
    #[serde(alias = "iam_request_url")]
    pub iam_request_url: String,
    /// Base64 form body.
    #[serde(alias = "iam_request_body")]
    pub iam_request_body: String,
    /// Base64 JSON object of headers (string or string-array values).
    #[serde(alias = "iam_request_headers")]
    pub iam_request_headers: String,
}

fn default_post() -> String {
    "POST".to_owned()
}

/// A validated STS request ready to forward.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StsRequest {
    pub url: String,
    pub body: String,
    pub headers: Vec<(String, String)>,
}

fn b64_text(value: &str, field: &str) -> Result<String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(value.trim())
        .map_err(|_| anyhow!("{field} is not valid base64"))?;
    String::from_utf8(bytes).map_err(|_| anyhow!("{field} is not UTF-8"))
}

/// Check that `login` is exactly a signed `GetCallerIdentity` against the
/// configured STS endpoint.
pub fn validate_sts_request(config: &AwsIamAuthConfig, login: &AwsIamLogin) -> Result<StsRequest> {
    if !login.iam_http_request_method.eq_ignore_ascii_case("POST") {
        bail!("only POST GetCallerIdentity requests are accepted");
    }
    let url = b64_text(&login.iam_request_url, "iamRequestUrl")?;
    let parsed = url::Url::parse(&url).map_err(|_| anyhow!("iamRequestUrl is not a URL"))?;
    let expected = url::Url::parse(config.endpoint())?;
    if parsed.scheme() != "https"
        || parsed.host_str() != expected.host_str()
        || parsed.port_or_known_default() != expected.port_or_known_default()
        || !matches!(parsed.path(), "" | "/")
        || parsed.query().is_some()
    {
        bail!("iamRequestUrl must be the configured STS endpoint");
    }
    let body = b64_text(&login.iam_request_body, "iamRequestBody")?;
    let mut pairs: Vec<(String, String)> = url::form_urlencoded::parse(body.as_bytes())
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    pairs.sort();
    if pairs
        != [
            ("Action".to_owned(), "GetCallerIdentity".to_owned()),
            ("Version".to_owned(), "2011-06-15".to_owned()),
        ]
    {
        bail!("iamRequestBody must be exactly Action=GetCallerIdentity&Version=2011-06-15");
    }
    let raw_headers: Value =
        serde_json::from_str(&b64_text(&login.iam_request_headers, "iamRequestHeaders")?)
            .map_err(|_| anyhow!("iamRequestHeaders is not a JSON object"))?;
    let object = raw_headers
        .as_object()
        .ok_or_else(|| anyhow!("iamRequestHeaders is not a JSON object"))?;
    let mut headers = Vec::new();
    for (name, value) in object {
        let lower = name.to_ascii_lowercase();
        // Hop-by-hop and length headers are recomputed by the client.
        if matches!(
            lower.as_str(),
            "host" | "content-length" | "connection" | "transfer-encoding"
        ) {
            continue;
        }
        let joined = match value {
            Value::String(text) => text.clone(),
            Value::Array(items) => items
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(","),
            _ => bail!("header `{name}` has a non-string value"),
        };
        if joined.contains(['\r', '\n']) {
            bail!("header `{name}` contains a line break");
        }
        headers.push((lower, joined));
    }
    let header = |name: &str| {
        headers
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    };
    let authorization = header("authorization")
        .filter(|value| value.starts_with("AWS4-HMAC-SHA256 "))
        .ok_or_else(|| anyhow!("the STS request is not SigV4-signed"))?;
    // `validate` requires the server id; fail closed for a legacy row too.
    let expected = config
        .server_id_header_value
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| anyhow!("this identity has no serverIdHeaderValue"))?;
    {
        if header(AWS_SERVER_ID_HEADER) != Some(expected) {
            bail!("the STS request does not carry the expected X-Ryu-Server-ID");
        }
        let signed = authorization
            .split("SignedHeaders=")
            .nth(1)
            .and_then(|rest| rest.split([',', ' ']).next())
            .unwrap_or_default();
        if !signed
            .split(';')
            .any(|name| name.eq_ignore_ascii_case(AWS_SERVER_ID_HEADER))
        {
            bail!("X-Ryu-Server-ID must be a signed header");
        }
    }
    Ok(StsRequest { url, body, headers })
}

pub(super) fn xml_text<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)? + start;
    Some(xml[start..end].trim())
}

/// `arn:aws:sts::ACCT:assumed-role/ROLE/SESSION` → `arn:aws:iam::ACCT:role/ROLE`.
pub fn canonical_role_arn(arn: &str) -> Option<String> {
    let mut parts = arn.splitn(6, ':');
    let (Some("arn"), Some(partition), Some("sts"), Some(_), Some(account), Some(resource)) = (
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
    ) else {
        return None;
    };
    let role = resource.strip_prefix("assumed-role/")?.split('/').next()?;
    Some(format!("arn:{partition}:iam::{account}:role/{role}"))
}

/// Whether the STS caller `arn` matches the identity's ARN globs.
pub fn arn_allowed(config: &AwsIamAuthConfig, arn: &str) -> bool {
    any_glob(&config.bound_iam_principal_arns, arn)
        || canonical_role_arn(arn)
            .is_some_and(|role| any_glob(&config.bound_iam_principal_arns, &role))
}

pub(super) async fn call_sts(request: &StsRequest) -> Result<String> {
    // The URL was pinned to an STS host; never follow a redirect elsewhere.
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let mut builder = client
        .post(&request.url)
        .timeout(HTTP_TIMEOUT)
        .body(request.body.clone());
    for (name, value) in &request.headers {
        builder = builder.header(name.as_str(), value.as_str());
    }
    let response = builder.send().await.context("calling AWS STS")?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        bail!("AWS STS rejected the signed request ({status})");
    }
    xml_text(&text, "Arn")
        .map(str::to_owned)
        .ok_or_else(|| anyhow!("AWS STS returned no caller ARN"))
}
