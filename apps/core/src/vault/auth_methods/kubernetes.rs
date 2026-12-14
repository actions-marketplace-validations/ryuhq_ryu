//! `kubernetes` login: the cluster's `TokenReview` API vouches for a
//! service-account JWT, and Core binds its namespace and name.

use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{
    any_glob, require_patterns, HTTP_TIMEOUT, K8S_HOST_ENV_PREFIX, K8S_REVIEWER_ENV_PREFIX,
};
use crate::vault::dynamic::target_guard::TargetEgress;

/// `kubernetes` login configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KubernetesAuthConfig {
    /// API server URL, e.g. `https://10.0.0.1:6443`.
    pub host: String,
    /// PEM CA for the API server (the platform trust store otherwise).
    #[serde(default)]
    pub ca_pem: Option<String>,
    /// Env var holding a reviewer token with `system:auth-delegator`; it must
    /// start with [`K8S_REVIEWER_ENV_PREFIX`]. When unset, the client's own
    /// JWT is the reviewer credential.
    #[serde(default)]
    pub reviewer_jwt_env: Option<String>,
    /// Allowed service-account names (globs).
    pub bound_service_account_names: Vec<String>,
    /// Allowed namespaces (globs).
    pub bound_service_account_namespaces: Vec<String>,
    /// Audiences to request in the TokenReview.
    #[serde(default)]
    pub audiences: Vec<String>,
}

impl KubernetesAuthConfig {
    pub(super) fn validate(&self) -> Result<()> {
        let url = url::Url::parse(&self.host).context("host is not a URL")?;
        if url.scheme() != "https" {
            bail!("host must be https");
        }
        if let Some(pem) = &self.ca_pem {
            reqwest::Certificate::from_pem(pem.as_bytes())
                .context("caPem is not a PEM certificate")?;
        }
        if let Some(env) = &self.reviewer_jwt_env {
            check_reviewer_env(env)?;
            check_reviewer_host(env, &self.host)?;
        }
        if self.bound_service_account_names.is_empty()
            || self.bound_service_account_namespaces.is_empty()
        {
            bail!("set boundServiceAccountNames and boundServiceAccountNamespaces");
        }
        require_patterns(
            &self.bound_service_account_names,
            "boundServiceAccountNames",
        )?;
        require_patterns(
            &self.bound_service_account_namespaces,
            "boundServiceAccountNamespaces",
        )?;
        Ok(())
    }
}

/// A `reviewerJwtEnv` name must be `RYU_VAULT_K8S_REVIEWER_<SUFFIX>`: the
/// value is sent as a bearer token to an admin-chosen host, so any other
/// variable (master key, node token, provider API keys) is off limits.
fn check_reviewer_env(env: &str) -> Result<()> {
    let suffix = env
        .strip_prefix(K8S_REVIEWER_ENV_PREFIX)
        .unwrap_or_default();
    if suffix.is_empty()
        || !suffix
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
    {
        bail!(
            "reviewerJwtEnv must be an environment variable named {K8S_REVIEWER_ENV_PREFIX}<NAME>"
        );
    }
    Ok(())
}

/// `scheme://host:port/path` of an API server URL, for comparing a configured
/// host with the operator's pin. Credentials, queries, and fragments are
/// refused: the TokenReview path is appended to the host as text.
pub(in crate::vault) fn api_server_origin(host: &str) -> Result<String> {
    let url = url::Url::parse(host.trim()).context("host is not a URL")?;
    if url.scheme() != "https" {
        bail!("host must be https");
    }
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        bail!("host must not carry credentials, a query, or a fragment");
    }
    let name = url
        .host_str()
        .ok_or_else(|| anyhow!("host must name a server"))?;
    let port = url
        .port_or_known_default()
        .ok_or_else(|| anyhow!("host has no port"))?;
    Ok(format!(
        "https://{}:{port}{}",
        name.trim_end_matches('.'),
        url.path().trim_end_matches('/')
    ))
}

/// A reviewer token is sent only to the API server the operator pinned for
/// it in `RYU_VAULT_K8S_HOST_<NAME>`: the identity's `host` (and `caPem`) are
/// chosen by whoever configures the identity, so without the pin they could
/// point Core at their own server and receive the reviewer token, or use it
/// against an internal endpoint.
fn check_reviewer_host(env: &str, host: &str) -> Result<()> {
    let suffix = env
        .strip_prefix(K8S_REVIEWER_ENV_PREFIX)
        .unwrap_or_default();
    let pin_env = format!("{K8S_HOST_ENV_PREFIX}{suffix}");
    let pinned = std::env::var(&pin_env)
        .ok()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| {
            anyhow!("reviewerJwtEnv needs the API server pinned in `{pin_env}` before it is used")
        })?;
    let pinned = api_server_origin(&pinned).with_context(|| format!("`{pin_env}` is invalid"))?;
    if api_server_origin(host)? != pinned {
        bail!("host does not match the API server pinned in `{pin_env}` for `{env}`");
    }
    Ok(())
}

/// `(namespace, name)` from a TokenReview `system:serviceaccount:NS:NAME`.
pub fn service_account(username: &str) -> Option<(String, String)> {
    let rest = username.strip_prefix("system:serviceaccount:")?;
    let (namespace, name) = rest.split_once(':')?;
    if namespace.is_empty() || name.is_empty() || name.contains(':') {
        return None;
    }
    Some((namespace.to_owned(), name.to_owned()))
}

/// Interpret a TokenReview response against the identity's bindings.
pub fn check_token_review(
    config: &KubernetesAuthConfig,
    review: &Value,
) -> Result<(String, String)> {
    let status = review
        .get("status")
        .ok_or_else(|| anyhow!("TokenReview response has no status"))?;
    if status.get("authenticated").and_then(Value::as_bool) != Some(true) {
        let reason = status
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("not authenticated");
        bail!("the cluster rejected the token: {reason}");
    }
    let username = status
        .pointer("/user/username")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("TokenReview response has no username"))?;
    let (namespace, name) =
        service_account(username).ok_or_else(|| anyhow!("the token is not a service account"))?;
    if !config.audiences.is_empty() {
        let granted: Vec<&str> = status
            .get("audiences")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        if !config
            .audiences
            .iter()
            .any(|aud| granted.contains(&aud.as_str()))
        {
            bail!("the token is not valid for the configured audiences");
        }
    }
    if !any_glob(&config.bound_service_account_namespaces, &namespace) {
        bail!("namespace `{namespace}` is not allowed");
    }
    if !any_glob(&config.bound_service_account_names, &name) {
        bail!("service account `{name}` is not allowed");
    }
    Ok((namespace, name))
}

/// A delegate-written identity without an operator-pinned reviewer is
/// screened ([`crate::vault::machine_egress`]); every other call is unchanged.
pub(super) async fn token_review_as(
    config: &KubernetesAuthConfig,
    jwt: &str,
    egress: TargetEgress,
) -> Result<Value> {
    if egress == TargetEgress::Screened
        && config.reviewer_jwt_env.is_none()
    {
        return crate::vault::machine_egress::token_review_screened(config, jwt).await;
    }
    token_review(config, jwt).await
}

pub(super) async fn token_review(config: &KubernetesAuthConfig, jwt: &str) -> Result<Value> {
    let reviewer = match &config.reviewer_jwt_env {
        Some(env) => std::env::var({
            // Re-checked at use: a row written before the prefix and host-pin
            // rules (or edited directly) must never read another variable or
            // send the token to an unpinned host.
            check_reviewer_env(env)?;
            check_reviewer_host(env, &config.host)?;
            env
        })
        .ok()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| anyhow!("reviewer token env var `{env}` is not set"))?,
        None => jwt.to_owned(),
    };
    let mut client = reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none());
    if let Some(pem) = &config.ca_pem {
        client = client.add_root_certificate(reqwest::Certificate::from_pem(pem.as_bytes())?);
    }
    let url = format!(
        "{}/apis/authentication.k8s.io/v1/tokenreviews",
        config.host.trim_end_matches('/')
    );
    let response = client
        .build()?
        .post(url)
        .bearer_auth(reviewer.trim())
        .json(&json!({
            "apiVersion": "authentication.k8s.io/v1",
            "kind": "TokenReview",
            "spec": { "token": jwt, "audiences": config.audiences },
        }))
        .send()
        .await
        .context("calling the Kubernetes TokenReview API")?;
    let status = response.status();
    if !status.is_success() {
        bail!("the Kubernetes TokenReview API returned {status}");
    }
    response
        .json()
        .await
        .context("the Kubernetes TokenReview API returned invalid JSON")
}
