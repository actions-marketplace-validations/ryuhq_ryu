//! `cert` login: a client certificate that chains to the identity's CAs and
//! a short-lived proof-of-possession JWT signed with its private key.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{any_glob, require_patterns, CERT_LOGIN_AUDIENCE};
use crate::vault::now_millis;

/// Longest accepted proof-of-possession lifetime.
const CERT_PROOF_MAX_SECS: i64 = 300;
const MAX_PEM_BYTES: usize = 64 * 1024;

/// `cert` login configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CertAuthConfig {
    /// One or more PEM CA certificates; the client certificate must be
    /// signed directly by one of them.
    pub ca_pem: String,
    /// Allowed subject common names (globs).
    #[serde(default)]
    pub allowed_common_names: Vec<String>,
    /// Allowed DNS SANs (globs).
    #[serde(default)]
    pub allowed_dns_sans: Vec<String>,
    /// Allowed URI SANs (globs).
    #[serde(default)]
    pub allowed_uri_sans: Vec<String>,
}

fn parse_pems(text: &str) -> Result<Vec<x509_parser::pem::Pem>> {
    if text.len() > MAX_PEM_BYTES {
        bail!("PEM input is too large");
    }
    let mut out = Vec::new();
    for pem in x509_parser::pem::Pem::iter_from_buffer(text.as_bytes()) {
        let pem = pem.map_err(|_| anyhow!("invalid PEM block"))?;
        if pem.label == "CERTIFICATE" {
            out.push(pem);
        }
    }
    if out.is_empty() {
        bail!("no PEM certificate found");
    }
    Ok(out)
}

impl CertAuthConfig {
    pub(super) fn validate(&self) -> Result<()> {
        let pems = parse_pems(&self.ca_pem).context("caPem")?;
        for pem in &pems {
            let ca = pem
                .parse_x509()
                .map_err(|_| anyhow!("caPem holds an invalid certificate"))?;
            if !ca.is_ca() {
                bail!("caPem certificates must be CA certificates");
            }
        }
        require_patterns(&self.allowed_common_names, "allowedCommonNames")?;
        require_patterns(&self.allowed_dns_sans, "allowedDnsSans")?;
        require_patterns(&self.allowed_uri_sans, "allowedUriSans")?;
        if self.allowed_common_names.is_empty()
            && self.allowed_dns_sans.is_empty()
            && self.allowed_uri_sans.is_empty()
        {
            // The CA alone admits every certificate it ever issued.
            bail!("set allowedCommonNames, allowedDnsSans, or allowedUriSans");
        }
        Ok(())
    }
}

/// Names presented by a verified client certificate.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct CertNames {
    pub common_names: Vec<String>,
    pub dns_sans: Vec<String>,
    pub uri_sans: Vec<String>,
    /// Lowercase hex serial (the PKI engine's `vault_pki_certs.serial` form).
    pub serial: String,
}

/// Verify `cert_pem` against `config` (validity, issuing CA, names). Returns
/// the certificate's SPKI as a PEM `PUBLIC KEY` and its names.
pub fn verify_client_cert(config: &CertAuthConfig, cert_pem: &str) -> Result<(String, CertNames)> {
    use x509_parser::extensions::GeneralName;
    let leaf_pems = parse_pems(cert_pem)?;
    let leaf = leaf_pems[0]
        .parse_x509()
        .map_err(|_| anyhow!("the client certificate is invalid"))?;
    if !leaf.validity().is_valid() {
        bail!("the client certificate is expired or not yet valid");
    }
    if leaf.is_ca() {
        bail!("a CA certificate cannot log in");
    }
    match leaf.extended_key_usage() {
        Ok(None) => {}
        Ok(Some(eku)) if eku.value.client_auth || eku.value.any => {}
        Ok(Some(_)) => bail!("the client certificate is not valid for client authentication"),
        Err(_) => bail!("the client certificate has an invalid Extended Key Usage"),
    }
    let ca_pems = parse_pems(&config.ca_pem)?;
    let mut trusted = false;
    for pem in &ca_pems {
        let Ok(ca) = pem.parse_x509() else { continue };
        if ca.subject().as_raw() != leaf.issuer().as_raw() || !ca.validity().is_valid() {
            continue;
        }
        if leaf.verify_signature(Some(ca.public_key())).is_ok() {
            trusted = true;
            break;
        }
    }
    if !trusted {
        bail!("the client certificate was not issued by a trusted CA");
    }
    let mut names = CertNames {
        common_names: leaf
            .subject()
            .iter_common_name()
            .filter_map(|attribute| attribute.as_str().ok().map(str::to_owned))
            .collect(),
        serial: hex::encode(leaf.raw_serial()),
        ..CertNames::default()
    };
    if let Ok(Some(san)) = leaf.subject_alternative_name() {
        for name in &san.value.general_names {
            match name {
                GeneralName::DNSName(dns) => names.dns_sans.push((*dns).to_owned()),
                GeneralName::URI(uri) => names.uri_sans.push((*uri).to_owned()),
                _ => {}
            }
        }
    }
    let matched = names
        .common_names
        .iter()
        .any(|cn| any_glob(&config.allowed_common_names, cn))
        || names
            .dns_sans
            .iter()
            .any(|dns| any_glob(&config.allowed_dns_sans, dns))
        || names
            .uri_sans
            .iter()
            .any(|uri| any_glob(&config.allowed_uri_sans, uri));
    if !matched {
        bail!("the client certificate's names are not allowed for this identity");
    }
    let spki = base64::engine::general_purpose::STANDARD.encode(leaf.public_key().raw);
    let mut pem = String::from("-----BEGIN PUBLIC KEY-----\n");
    for chunk in spki.as_bytes().chunks(64) {
        pem.push_str(std::str::from_utf8(chunk).unwrap_or_default());
        pem.push('\n');
    }
    pem.push_str("-----END PUBLIC KEY-----\n");
    Ok((pem, names))
}

/// Seen proof-of-possession ids (`jti`) with their expiry, so a captured
/// proof cannot be replayed inside its short lifetime.
fn seen_proofs() -> &'static Mutex<HashMap<String, i64>> {
    static SEEN: OnceLock<Mutex<HashMap<String, i64>>> = OnceLock::new();
    SEEN.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Verify the proof-of-possession JWT against the certificate key.
pub fn verify_cert_proof(public_key_pem: &str, identity_name: &str, proof: &str) -> Result<()> {
    use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
    let header = decode_header(proof).map_err(|_| anyhow!("malformed proof JWT"))?;
    let key = match header.alg {
        Algorithm::HS256 | Algorithm::HS384 | Algorithm::HS512 => {
            bail!("symmetric proof algorithms are not accepted")
        }
        Algorithm::ES256 | Algorithm::ES384 => DecodingKey::from_ec_pem(public_key_pem.as_bytes())?,
        Algorithm::EdDSA => DecodingKey::from_ed_pem(public_key_pem.as_bytes())?,
        _ => DecodingKey::from_rsa_pem(public_key_pem.as_bytes())?,
    };
    let mut validation = Validation::new(header.alg);
    validation.set_audience(&[CERT_LOGIN_AUDIENCE]);
    validation.sub = Some(identity_name.to_owned());
    validation.set_required_spec_claims(&["exp", "aud", "sub", "iat"]);
    validation.leeway = 30;
    let claims = decode::<Value>(proof, &key, &validation)
        .map_err(|error| anyhow!("proof JWT rejected: {error}"))?
        .claims;
    let iat = claims.get("iat").and_then(Value::as_i64).unwrap_or(0);
    let exp = claims.get("exp").and_then(Value::as_i64).unwrap_or(0);
    let now = now_millis() / 1000;
    if exp - iat > CERT_PROOF_MAX_SECS || iat > now + 30 {
        bail!("proof JWT lifetime must be at most {CERT_PROOF_MAX_SECS} seconds");
    }
    let jti = claims
        .get("jti")
        .and_then(Value::as_str)
        .filter(|jti| !jti.is_empty() && jti.len() <= 128)
        .ok_or_else(|| anyhow!("proof JWT needs a jti"))?;
    let mut seen = seen_proofs()
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    seen.retain(|_, expires| *expires + 60 >= now);
    let replay_key = format!("{identity_name}:{jti}");
    if seen.contains_key(&replay_key) {
        bail!("proof JWT was already used");
    }
    seen.insert(replay_key, exp);
    Ok(())
}
