//! The install route answers a booby-trapped GGUF (#1495) with a 422 that
//! carries the reasons, and keeps every other install failure a 500.

use crate::model_catalog::gguf_safety::{SafetyFinding, UnsafeModelFile};
use crate::server::install_failure;
use axum::http::StatusCode;

#[test]
fn refused_gguf_is_a_422_with_its_reasons() {
    let refusal = UnsafeModelFile {
        file: "evil-Q4_K_M.gguf".into(),
        findings: vec![SafetyFinding {
            code: "trailing_data",
            detail: "it carries 1024 hidden bytes after the end of the model weights".into(),
        }],
    };
    let error = anyhow::Error::new(refusal.clone()).context("installing evil-Q4_K_M.gguf");
    let (status, body) = install_failure(&error);
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body.0["code"], "unsafe_model_file");
    assert_eq!(body.0["error"], refusal.message().as_str());
    assert_eq!(body.0["findings"][0]["code"], "trailing_data");
}

#[test]
fn other_install_failures_stay_500() {
    let error = anyhow::anyhow!("downloading x.gguf from a/b: connection reset");
    let (status, body) = install_failure(&error);
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(body.0["success"], false);
    assert!(body.0.get("code").is_none());
}
