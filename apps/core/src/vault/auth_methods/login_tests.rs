//! Tests for [`super::login`]: the store's login entry points.

use super::cert::verify_client_cert;
use super::cert_tests::{cert_config, pki, proof};
use crate::plugin_secrets::PluginSecretStore;
use crate::vault::audit::AuditActor;
use crate::vault::machine::AuthMethod;
use crate::vault::{now_millis, VaultError};

async fn denied_logins(store: &PluginSecretStore, action: &str) -> i64 {
    let conn = store.conn.lock().await;
    conn.query_row(
        "SELECT COUNT(*) FROM vault_audit WHERE action = ?1 AND outcome = 'denied'",
        rusqlite::params![action],
        |row| row.get(0),
    )
    .unwrap()
}

#[tokio::test]
async fn revoked_certificates_cannot_log_in() {
    let store = PluginSecretStore::in_memory().unwrap();
    let admin = AuditActor::new("user", Some("admin"));
    let test = pki("node-8", "node-8.mesh");
    store
        .machine_create(
            "mesh-node",
            AuthMethod::Cert(cert_config(&test.ca_pem)),
            vec!["mesh".into()],
            Some(600),
            &admin,
        )
        .await
        .unwrap();
    let (_, names) = verify_client_cert(&cert_config(&test.ca_pem), &test.leaf_pem).unwrap();
    {
        let conn = store.conn.lock().await;
        conn.execute(
            "INSERT INTO vault_pki_certs (serial, issuer, common_name, not_after, revoked_at, created_at)
             VALUES (?1, 'default', 'node-8', ?2, ?3, ?3)",
            rusqlite::params![names.serial, now_millis() + 3_600_000, now_millis()],
        )
        .unwrap();
    }
    let jti = format!("revoked-{}", now_millis());
    let error = store
        .cert_login(
            "mesh-node",
            &test.leaf_pem,
            &proof(&test.leaf_key, "mesh-node", &jti, 60),
        )
        .await
        .unwrap_err()
        .to_string();
    assert!(error.contains("revoked"), "{error}");
    assert_eq!(denied_logins(&store, "auth.cert.login").await, 1);
}

#[tokio::test]
async fn unknown_disabled_and_mismatched_identities_are_audited() {
    let store = PluginSecretStore::in_memory().unwrap();
    let admin = AuditActor::new("user", Some("admin"));
    let test = pki("node-9", "node-9.mesh");
    store
        .machine_create(
            "mesh-node",
            AuthMethod::Cert(cert_config(&test.ca_pem)),
            vec!["mesh".into()],
            Some(600),
            &admin,
        )
        .await
        .unwrap();
    assert!(store
        .cert_login("nobody", &test.leaf_pem, "x")
        .await
        .is_err());
    assert_eq!(denied_logins(&store, "auth.cert.login").await, 1);
    assert!(store.kubernetes_login("mesh-node", "jwt").await.is_err());
    assert_eq!(denied_logins(&store, "auth.kubernetes.login").await, 1);
}

#[tokio::test]
async fn cert_identities_log_in_end_to_end() {
    let store = PluginSecretStore::in_memory().unwrap();
    let admin = AuditActor::new("user", Some("admin"));
    let test = pki("node-7", "node-7.mesh");
    store
        .machine_create(
            "mesh-node",
            AuthMethod::Cert(cert_config(&test.ca_pem)),
            vec!["mesh".into()],
            Some(600),
            &admin,
        )
        .await
        .unwrap();
    let jti = format!("e2e-{}", now_millis());
    let token = store
        .cert_login(
            "mesh-node",
            &test.leaf_pem,
            &proof(&test.leaf_key, "mesh-node", &jti, 60),
        )
        .await
        .unwrap();
    assert!(token.token.starts_with("rvt_"));
    let principal = store.token_lookup(&token.token).await.unwrap().unwrap();
    assert_eq!(principal.identity_name, "mesh-node");
    assert!(store
        .cert_login("mesh-node", &test.leaf_pem, "not-a-jwt")
        .await
        .is_err());
}

#[tokio::test]
async fn cert_logins_honor_the_identity_bound_cidrs() {
    use crate::vault::tokens::{with_request_context, RequestContext, TokenConfig};
    let store = PluginSecretStore::in_memory().unwrap();
    let admin = AuditActor::new("user", Some("admin"));
    let test = pki("node-5", "node-5.mesh");
    store
        .machine_create(
            "mesh-node",
            AuthMethod::Cert(cert_config(&test.ca_pem)),
            vec!["mesh".into()],
            Some(600),
            &admin,
        )
        .await
        .unwrap();
    store
        .machine_set_token_config(
            "mesh-node",
            TokenConfig {
                bound_cidrs: vec!["10.0.0.0/8".into()],
                ..TokenConfig::default()
            },
            &admin,
        )
        .await
        .unwrap();
    let jti = format!("cidr-{}", now_millis());
    let outside = RequestContext::new(Some("192.0.2.1".parse().unwrap()));
    let refused = with_request_context(
        outside,
        store.cert_login(
            "mesh-node",
            &test.leaf_pem,
            &proof(&test.leaf_key, "mesh-node", &format!("{jti}-out"), 60),
        ),
    )
    .await
    .unwrap_err();
    assert_eq!(
        refused.downcast_ref::<VaultError>().unwrap().code(),
        "vault_denied"
    );
    assert_eq!(denied_logins(&store, "auth.cert.login").await, 1);
    let inside = RequestContext::new(Some("10.1.2.3".parse().unwrap()));
    let token = with_request_context(
        inside,
        store.cert_login(
            "mesh-node",
            &test.leaf_pem,
            &proof(&test.leaf_key, "mesh-node", &format!("{jti}-in"), 60),
        ),
    )
    .await
    .unwrap();
    assert!(token.token.starts_with("rvt_"));
}
