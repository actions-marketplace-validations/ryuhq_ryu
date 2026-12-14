//! Tests for [`super::kubernetes`].

use serde_json::json;

use super::kubernetes::{check_token_review, token_review, KubernetesAuthConfig};

fn k8s_config() -> KubernetesAuthConfig {
    KubernetesAuthConfig {
        host: "https://10.0.0.1:6443".into(),
        ca_pem: None,
        reviewer_jwt_env: None,
        bound_service_account_names: vec!["deployer".into()],
        bound_service_account_namespaces: vec!["prod-*".into()],
        audiences: vec![],
    }
}

#[test]
fn token_reviews_bind_namespace_and_service_account() {
    let config = k8s_config();
    assert!(config.validate().is_ok());
    let review = |authenticated: bool, username: &str| json!({ "status": { "authenticated": authenticated, "user": { "username": username } } });
    assert_eq!(
        check_token_review(
            &config,
            &review(true, "system:serviceaccount:prod-eu:deployer")
        )
        .unwrap(),
        ("prod-eu".to_owned(), "deployer".to_owned())
    );
    assert!(check_token_review(
        &config,
        &review(false, "system:serviceaccount:prod-eu:deployer")
    )
    .is_err());
    assert!(
        check_token_review(&config, &review(true, "system:serviceaccount:dev:deployer"))
            .is_err()
    );
    assert!(check_token_review(
        &config,
        &review(true, "system:serviceaccount:prod-eu:other")
    )
    .is_err());
    assert!(check_token_review(&config, &review(true, "alice@example.com")).is_err());

    let mut with_aud = k8s_config();
    with_aud.audiences = vec!["ryu".into()];
    let granted = json!({ "status": { "authenticated": true, "audiences": ["ryu"],
        "user": { "username": "system:serviceaccount:prod-eu:deployer" } } });
    assert!(check_token_review(&with_aud, &granted).is_ok());
    assert!(check_token_review(
        &with_aud,
        &review(true, "system:serviceaccount:prod-eu:deployer")
    )
    .is_err());

    let mut bad = k8s_config();
    bad.host = "http://10.0.0.1".into();
    assert!(bad.validate().is_err());
    let mut unbound = k8s_config();
    unbound.bound_service_account_namespaces.clear();
    assert!(unbound.validate().is_err());
}

#[tokio::test]
async fn reviewer_env_cannot_name_other_secrets() {
    for env in [
        "RYU_MASTER_KEY",
        "RYU_TOKEN",
        "RYU_VAULT_SEAL_KEY",
        "RYU_VAULT_SEAL_TRANSIT_TOKEN",
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "RYU_VAULT_K8S_REVIEWER_",
        "RYU_VAULT_K8S_REVIEWER_lower",
        "",
    ] {
        let mut config = k8s_config();
        config.reviewer_jwt_env = Some(env.to_owned());
        assert!(config.validate().is_err(), "{env} must be rejected");
        // A stored row that bypassed validation is rejected at use,
        // before any request is sent.
        let error = token_review(&config, "client-jwt").await.unwrap_err();
        assert!(
            error.to_string().contains("reviewerJwtEnv"),
            "{env}: {error}"
        );
    }
    let mut allowed = k8s_config();
    allowed.reviewer_jwt_env = Some("RYU_VAULT_K8S_REVIEWER_AUTH_TEST_PROD".into());
    // A variable name no other test reads.
    std::env::set_var(
        "RYU_VAULT_K8S_HOST_AUTH_TEST_PROD",
        "https://10.0.0.1:6443/",
    );
    assert!(allowed.validate().is_ok());
}

#[tokio::test]
async fn reviewer_tokens_go_only_to_the_pinned_api_server() {
    let mut config = k8s_config();
    config.reviewer_jwt_env = Some("RYU_VAULT_K8S_REVIEWER_AUTH_TEST_PIN".into());
    std::env::set_var("RYU_VAULT_K8S_REVIEWER_AUTH_TEST_PIN", "reviewer-secret");
    // Without an operator pin the reviewer token is never sent.
    let error = config.validate().unwrap_err();
    assert!(
        error
            .to_string()
            .contains("RYU_VAULT_K8S_HOST_AUTH_TEST_PIN"),
        "{error}"
    );
    let error = token_review(&config, "client-jwt").await.unwrap_err();
    assert!(
        error
            .to_string()
            .contains("RYU_VAULT_K8S_HOST_AUTH_TEST_PIN"),
        "{error}"
    );
    std::env::set_var("RYU_VAULT_K8S_HOST_AUTH_TEST_PIN", "https://10.0.0.1:6443");
    assert!(config.validate().is_ok());
    // A host the identity configurator chose is refused before any
    // request, whatever CA it supplies.
    for host in [
        "https://attacker.example",
        "https://10.0.0.1:6444",
        "https://10.0.0.1:6443/proxy",
        "https://10.0.0.1:6443/?x=",
        "https://user:pw@10.0.0.1:6443",
    ] {
        let mut redirected = config.clone();
        redirected.host = host.to_owned();
        assert!(redirected.validate().is_err(), "{host}");
        assert!(
            token_review(&redirected, "client-jwt").await.is_err(),
            "{host}"
        );
    }
    // The client's own JWT as reviewer needs no pin.
    assert!(k8s_config().validate().is_ok());
}
