//! Extra machine auth methods: TLS certificates, AWS IAM, and Kubernetes.
//!
//! These extend [`super::machine`] (AppRole and OIDC/JWT) with the methods
//! HashiCorp Vault and OpenBao offer for keyless machine login. Each one is a
//! variant of [`super::machine::AuthMethod`], so identities are created,
//! listed, disabled, and bound to policies exactly like the existing ones, and
//! a successful login issues the same short-lived `rvt_…` token.
//!
//! * **cert**: the client presents its certificate (PEM) and a short-lived
//!   proof-of-possession JWT signed with the certificate's private key
//!   (`aud` = [`CERT_LOGIN_AUDIENCE`], `sub` = the identity name, lifetime at
//!   most five minutes, unique `jti`). Core checks the certificate's validity
//!   window, that one of the configured CA certificates signed it, that its
//!   Extended Key Usage (when present) allows client authentication, that the
//!   PKI engine has not revoked its serial, and that its common name or a
//!   DNS/URI SAN matches the identity's globs. Pairs with the PKI engine: mesh
//!   nodes and sandboxes log in with a Ryu-issued cert.
//! * **aws-iam**: the client signs an `sts:GetCallerIdentity` request with its
//!   own AWS credentials and sends the method, URL, body, and headers
//!   (base64; the same fields as HashiCorp Vault's `iam_*` login parameters,
//!   accepted in camelCase or snake_case). Core accepts only that exact STS
//!   call against an AWS STS host, requires a signed `X-Ryu-Server-ID` header
//!   (replay protection across servers), forwards it
//!   to STS, and binds the returned ARN (assumed-role ARNs also match their
//!   `iam::…:role/…` form) against the identity's ARN globs.
//! * **kubernetes**: the client sends its service-account JWT; Core asks the
//!   cluster's `TokenReview` API whether it is valid, then binds the service
//!   account's namespace and name. The reviewer credential is the client's own
//!   JWT unless the identity names an env var holding a reviewer token; that
//!   variable must carry the reserved [`K8S_REVIEWER_ENV_PREFIX`] so an
//!   identity can never point Core at another secret in its environment, and
//!   the operator must pin the API server it may be sent to in the matching
//!   [`K8S_HOST_ENV_PREFIX`] variable, so an identity cannot redirect the
//!   reviewer token to another host. No cluster credential is stored in the
//!   vault database.
//!
//! Globs follow the policy grammar ([`super::policy::glob_matches`]).

use std::time::Duration;

use anyhow::{bail, Result};

use super::machine::AuthMethod;

mod aws_iam;
#[cfg(test)]
mod aws_iam_tests;
mod cert;
#[cfg(test)]
mod cert_tests;
mod kubernetes;
#[cfg(test)]
mod kubernetes_tests;
mod login;
#[cfg(test)]
mod login_tests;

pub use self::aws_iam::{AwsIamAuthConfig, AwsIamLogin};
pub use self::cert::CertAuthConfig;
pub(super) use self::kubernetes::api_server_origin;
pub use self::kubernetes::KubernetesAuthConfig;

/// `aud` of a certificate proof-of-possession JWT.
pub const CERT_LOGIN_AUDIENCE: &str = "ryu-vault-cert-login";
/// Header carrying the configured server id in signed STS requests.
pub const AWS_SERVER_ID_HEADER: &str = "x-ryu-server-id";
/// Required prefix of a Kubernetes `reviewerJwtEnv` variable name.
pub const K8S_REVIEWER_ENV_PREFIX: &str = "RYU_VAULT_K8S_REVIEWER_";
/// Prefix of the operator-set variable pinning the API server a reviewer
/// token may be sent to: `RYU_VAULT_K8S_REVIEWER_<NAME>` is only ever sent to
/// the URL in `RYU_VAULT_K8S_HOST_<NAME>`.
pub const K8S_HOST_ENV_PREFIX: &str = "RYU_VAULT_K8S_HOST_";
const HTTP_TIMEOUT: Duration = Duration::from_secs(15);

fn any_glob(patterns: &[String], value: &str) -> bool {
    patterns
        .iter()
        .any(|pattern| super::policy::glob_matches(pattern, value))
}

fn require_patterns(patterns: &[String], field: &str) -> Result<()> {
    if patterns.iter().any(|pattern| pattern.trim().is_empty()) {
        bail!("{field} must not contain empty patterns");
    }
    Ok(())
}

/// Validate a `cert`, `aws-iam`, or `kubernetes` method at identity creation.
pub fn validate(method: &AuthMethod) -> Result<()> {
    match method {
        AuthMethod::Cert(config) => config.validate(),
        AuthMethod::AwsIam(config) => config.validate(),
        AuthMethod::Kubernetes(config) => config.validate(),
        AuthMethod::AppRole { .. } | AuthMethod::Jwt(_) => Ok(()),
    }
}
