//! The store's `cert`, `aws-iam`, and `kubernetes` login entry points: each
//! loads the identity, verifies the method's credential, and audits the
//! outcome before issuing a token.

use anyhow::{anyhow, bail, Context, Result};
use serde_json::{json, Value};

use super::aws_iam::{arn_allowed, call_sts, validate_sts_request, AwsIamLogin};
use super::cert::{verify_cert_proof, verify_client_cert};
use super::kubernetes::{check_token_review, token_review_as};
use crate::plugin_secrets::PluginSecretStore;
use crate::vault::audit::{AuditActor, AuditEntry};
use crate::vault::machine::{AuthMethod, IssuedToken, MachineIdentity};
use crate::vault::VaultError;

impl PluginSecretStore {
    /// Load an enabled identity of the expected method, auditing every
    /// rejection (unknown, disabled, or another method) as a denied login.
    pub(in crate::vault) async fn login_identity(
        &self,
        identity_name: &str,
        action: &str,
        uses_method: fn(&AuthMethod) -> bool,
    ) -> Result<MachineIdentity> {
        let (actor_id, failure): (Option<String>, anyhow::Error) =
            match self.machine_get(identity_name).await {
                Err(error) => (None, error),
                Ok(identity) if identity.disabled => (
                    Some(identity.id),
                    VaultError::Denied("identity is disabled".into()).into(),
                ),
                Ok(identity) if !uses_method(&identity.auth) => (
                    Some(identity.id),
                    VaultError::Invalid(format!("identity does not use {action} login")).into(),
                ),
                // Like AppRole and JWT, a login from outside the identity's
                // boundCidrs is refused before any credential is verified.
                Ok(identity)
                    if !crate::vault::tokens::ip_allowed(
                        &identity.token_config.bound_cidrs,
                        crate::vault::tokens::request_client_ip(),
                    ) =>
                {
                    (
                        Some(identity.id),
                        VaultError::Denied("source address not allowed".into()).into(),
                    )
                }
                Ok(identity) => return Ok(identity),
            };
        self.audit(
            &AuditEntry::new(
                &AuditActor::new("machine", actor_id.as_deref()),
                &format!("auth.{action}.login"),
                "denied",
            )
            // The name comes from an unauthenticated caller; bound it.
            .details(json!({
                "identity": identity_name.chars().take(128).collect::<String>(),
                "reason": failure.to_string(),
            })),
        )
        .await;
        Err(failure)
    }

    /// Whether the PKI engine recorded `serial` (lowercase hex) as revoked.
    async fn pki_serial_revoked(&self, serial: &str) -> Result<bool> {
        use rusqlite::OptionalExtension as _;
        let conn = self.conn.lock().await;
        let revoked: Option<Option<i64>> = conn
            .query_row(
                "SELECT revoked_at FROM vault_pki_certs WHERE serial = ?1",
                rusqlite::params![serial],
                |row| row.get(0),
            )
            .optional()
            .context("checking certificate revocation")?;
        Ok(revoked.flatten().is_some())
    }

    async fn login_denied(&self, identity: &MachineIdentity, action: &str, error: &anyhow::Error) {
        self.audit(
            &AuditEntry::new(
                &AuditActor::new("machine", Some(&identity.id)),
                action,
                "denied",
            )
            .details(json!({ "reason": error.to_string() })),
        )
        .await;
    }

    async fn login_issue(
        &self,
        identity: &MachineIdentity,
        action: &str,
        details: Value,
    ) -> Result<IssuedToken> {
        let conn = self.conn.lock().await;
        let token = self.issue_token_locked(&conn, identity, None)?;
        let mut details = details;
        details["tokenAccessor"] = json!(token.accessor);
        if !self.audit_locked(
            &conn,
            &AuditEntry::new(
                &AuditActor::new("machine", Some(&identity.id)),
                action,
                "ok",
            )
            .details(details),
        ) {
            crate::vault::tokens::withhold_token_locked(&conn, &token.accessor)?;
            return Err(VaultError::AuditUnavailable.into());
        }
        Ok(token)
    }

    /// TLS certificate login with a proof-of-possession JWT.
    pub async fn cert_login(
        &self,
        identity_name: &str,
        certificate_pem: &str,
        proof: &str,
    ) -> Result<IssuedToken> {
        let identity = self
            .login_identity(identity_name, "cert", |auth| {
                matches!(auth, AuthMethod::Cert(_))
            })
            .await?;
        let AuthMethod::Cert(config) = &identity.auth else {
            return Err(VaultError::Invalid("identity does not use cert login".into()).into());
        };
        let verified = match verify_client_cert(config, certificate_pem) {
            Ok((key, names)) => match self.pki_serial_revoked(&names.serial).await {
                Ok(true) => Err(anyhow!("the client certificate has been revoked")),
                Ok(false) => verify_cert_proof(&key, &identity.name, proof).map(|()| names),
                Err(error) => Err(error),
            },
            Err(error) => Err(error),
        };
        match verified {
            Ok(names) => {
                self.login_issue(
                    &identity,
                    "auth.cert.login",
                    json!({ "commonNames": names.common_names }),
                )
                .await
            }
            Err(error) => {
                self.login_denied(&identity, "auth.cert.login", &error)
                    .await;
                Err(VaultError::Denied(format!("certificate rejected: {error}")).into())
            }
        }
    }

    /// AWS IAM login with a presigned `sts:GetCallerIdentity`.
    pub async fn aws_iam_login(
        &self,
        identity_name: &str,
        login: &AwsIamLogin,
    ) -> Result<IssuedToken> {
        let identity = self
            .login_identity(identity_name, "aws_iam", |auth| {
                matches!(auth, AuthMethod::AwsIam(_))
            })
            .await?;
        let AuthMethod::AwsIam(config) = &identity.auth else {
            return Err(VaultError::Invalid("identity does not use aws-iam login".into()).into());
        };
        let checked = async {
            let request = validate_sts_request(config, login)?;
            let arn = call_sts(&request).await?;
            if !arn_allowed(config, &arn) {
                bail!("caller `{arn}` is not allowed for this identity");
            }
            Ok(arn)
        }
        .await;
        match checked {
            Ok(arn) => {
                self.login_issue(&identity, "auth.aws_iam.login", json!({ "arn": arn }))
                    .await
            }
            Err(error) => {
                self.login_denied(&identity, "auth.aws_iam.login", &error)
                    .await;
                Err(VaultError::Denied(format!("AWS IAM login rejected: {error}")).into())
            }
        }
    }

    /// Kubernetes service-account login through `TokenReview`.
    pub async fn kubernetes_login(&self, identity_name: &str, jwt: &str) -> Result<IssuedToken> {
        let identity = self
            .login_identity(identity_name, "kubernetes", |auth| {
                matches!(auth, AuthMethod::Kubernetes(_))
            })
            .await?;
        let AuthMethod::Kubernetes(config) = &identity.auth else {
            return Err(
                VaultError::Invalid("identity does not use kubernetes login".into()).into(),
            );
        };
        let egress = self.machine_identity_egress(&identity.name).await?;
        let checked = async {
            let review = token_review_as(config, jwt, egress).await?;
            check_token_review(config, &review)
        }
        .await;
        match checked {
            Ok((namespace, name)) => {
                self.login_issue(
                    &identity,
                    "auth.kubernetes.login",
                    json!({ "namespace": namespace, "serviceAccount": name }),
                )
                .await
            }
            Err(error) => {
                self.login_denied(&identity, "auth.kubernetes.login", &error)
                    .await;
                Err(VaultError::Denied(format!("Kubernetes login rejected: {error}")).into())
            }
        }
    }
}
