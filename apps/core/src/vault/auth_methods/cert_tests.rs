//! Tests for [`super::cert`], and the test PKI the login tests share.

use rcgen::{
    BasicConstraints, CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, Issuer, KeyPair,
    SanType,
};
use serde_json::json;

use super::cert::{verify_cert_proof, verify_client_cert, CertAuthConfig};
use super::CERT_LOGIN_AUDIENCE;
use crate::vault::now_millis;

pub(super) struct TestPki {
    pub(super) ca_pem: String,
    pub(super) leaf_pem: String,
    pub(super) leaf_key: KeyPair,
}

pub(super) fn pki(cn: &str, dns: &str) -> TestPki {
    pki_with_eku(cn, dns, &[])
}

fn pki_with_eku(cn: &str, dns: &str, eku: &[ExtendedKeyUsagePurpose]) -> TestPki {
    let ca_key = KeyPair::generate().unwrap();
    let mut ca_params = CertificateParams::new(Vec::<String>::new()).unwrap();
    ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    ca_params
        .distinguished_name
        .push(DnType::CommonName, "Test CA");
    let ca_cert = ca_params.self_signed(&ca_key).unwrap();
    let issuer = Issuer::new(ca_params, ca_key);
    let leaf_key = KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256).unwrap();
    let mut leaf_params = CertificateParams::new(Vec::<String>::new()).unwrap();
    leaf_params.distinguished_name.push(DnType::CommonName, cn);
    leaf_params.subject_alt_names = vec![SanType::DnsName(dns.try_into().unwrap())];
    leaf_params.extended_key_usages = eku.to_vec();
    let leaf = leaf_params.signed_by(&leaf_key, &issuer).unwrap();
    TestPki {
        ca_pem: ca_cert.pem(),
        leaf_pem: leaf.pem(),
        leaf_key,
    }
}

pub(super) fn proof(key: &KeyPair, sub: &str, jti: &str, lifetime: i64) -> String {
    let now = now_millis() / 1000;
    let encoding =
        jsonwebtoken::EncodingKey::from_ec_pem(key.serialize_pem().as_bytes()).unwrap();
    jsonwebtoken::encode(
        &jsonwebtoken::Header::new(jsonwebtoken::Algorithm::ES256),
        &json!({ "aud": CERT_LOGIN_AUDIENCE, "sub": sub, "iat": now, "exp": now + lifetime, "jti": jti }),
        &encoding,
    )
    .unwrap()
}

pub(super) fn cert_config(ca_pem: &str) -> CertAuthConfig {
    CertAuthConfig {
        ca_pem: ca_pem.to_owned(),
        allowed_common_names: vec!["node-*".into()],
        allowed_dns_sans: vec![],
        allowed_uri_sans: vec![],
    }
}

#[test]
fn cert_config_requires_a_ca_and_a_name_binding() {
    let test = pki("node-1", "node-1.mesh");
    assert!(cert_config(&test.ca_pem).validate().is_ok());
    let mut unbound = cert_config(&test.ca_pem);
    unbound.allowed_common_names.clear();
    assert!(unbound.validate().is_err());
    // A leaf certificate is not a CA.
    assert!(cert_config(&test.leaf_pem).validate().is_err());
    assert!(cert_config("not pem").validate().is_err());
}

#[test]
fn client_certs_must_chain_to_the_ca_and_match_names() {
    let test = pki("node-1", "node-1.mesh");
    let (key, names) = verify_client_cert(&cert_config(&test.ca_pem), &test.leaf_pem).unwrap();
    assert!(key.starts_with("-----BEGIN PUBLIC KEY-----"));
    assert_eq!(names.common_names, vec!["node-1"]);
    assert_eq!(names.dns_sans, vec!["node-1.mesh"]);

    let other = pki("node-1", "node-1.mesh");
    assert!(verify_client_cert(&cert_config(&other.ca_pem), &test.leaf_pem).is_err());

    let mut by_dns = cert_config(&test.ca_pem);
    by_dns.allowed_common_names = vec!["web-*".into()];
    assert!(verify_client_cert(&by_dns, &test.leaf_pem).is_err());
    by_dns.allowed_dns_sans = vec!["*.mesh".into()];
    assert!(verify_client_cert(&by_dns, &test.leaf_pem).is_ok());
}

#[test]
fn client_certs_need_the_client_auth_usage_when_eku_is_present() {
    let client = pki_with_eku(
        "node-1",
        "node-1.mesh",
        &[ExtendedKeyUsagePurpose::ClientAuth],
    );
    assert!(verify_client_cert(&cert_config(&client.ca_pem), &client.leaf_pem).is_ok());
    let server = pki_with_eku(
        "node-1",
        "node-1.mesh",
        &[ExtendedKeyUsagePurpose::ServerAuth],
    );
    let error = verify_client_cert(&cert_config(&server.ca_pem), &server.leaf_pem)
        .unwrap_err()
        .to_string();
    assert!(error.contains("client authentication"), "{error}");
}

#[test]
fn proofs_bind_the_identity_lifetime_and_are_single_use() {
    let test = pki("node-1", "node-1.mesh");
    let (key, _) = verify_client_cert(&cert_config(&test.ca_pem), &test.leaf_pem).unwrap();
    let jti = format!("j-{}", now_millis());
    let good = proof(&test.leaf_key, "mesh-node", &jti, 60);
    assert!(verify_cert_proof(&key, "other-identity", &good).is_err());
    assert!(verify_cert_proof(&key, "mesh-node", &good).is_ok());
    assert!(
        verify_cert_proof(&key, "mesh-node", &good).is_err(),
        "replay"
    );
    let long = proof(&test.leaf_key, "mesh-node", &format!("{jti}-long"), 3600);
    assert!(verify_cert_proof(&key, "mesh-node", &long).is_err());
    let stranger = KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256).unwrap();
    let forged = proof(&stranger, "mesh-node", &format!("{jti}-forged"), 60);
    assert!(verify_cert_proof(&key, "mesh-node", &forged).is_err());
}

/// The replay cache keeps a proof id past its `exp` for longer than the
/// 30 s validation leeway, so a proof that just expired (still accepted
/// inside the leeway) cannot be replayed after a later login prunes.
#[test]
fn a_proof_inside_the_expiry_leeway_is_still_single_use() {
    let test = pki("node-2", "node-2.mesh");
    let (key, _) = verify_client_cert(&cert_config(&test.ca_pem), &test.leaf_pem).unwrap();
    let now = now_millis() / 1000;
    let encoding =
        jsonwebtoken::EncodingKey::from_ec_pem(test.leaf_key.serialize_pem().as_bytes())
            .unwrap();
    let jti = format!("leeway-{}", now_millis());
    let expired = jsonwebtoken::encode(
        &jsonwebtoken::Header::new(jsonwebtoken::Algorithm::ES256),
        &json!({ "aud": CERT_LOGIN_AUDIENCE, "sub": "mesh-node", "iat": now - 40, "exp": now - 10, "jti": jti }),
        &encoding,
    )
    .unwrap();
    assert!(verify_cert_proof(&key, "mesh-node", &expired).is_ok());
    // Another login prunes the cache; the expired-but-in-leeway id stays.
    let other = proof(&test.leaf_key, "mesh-node", &format!("{jti}-other"), 60);
    assert!(verify_cert_proof(&key, "mesh-node", &other).is_ok());
    assert!(
        verify_cert_proof(&key, "mesh-node", &expired).is_err(),
        "replay inside the leeway"
    );
}
