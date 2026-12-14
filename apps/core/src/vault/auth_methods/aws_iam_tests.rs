//! Tests for [`super::aws_iam`].

use base64::Engine as _;
use serde_json::{json, Value};

use super::aws_iam::{
    arn_allowed, is_sts_host, validate_sts_request, xml_text, AwsIamAuthConfig, AwsIamLogin,
    DEFAULT_STS_URL,
};

fn b64(text: &str) -> String {
    base64::engine::general_purpose::STANDARD.encode(text)
}

fn aws_config(server_id: Option<&str>) -> AwsIamAuthConfig {
    AwsIamAuthConfig {
        bound_iam_principal_arns: vec!["arn:aws:iam::123456789012:role/ci-*".into()],
        server_id_header_value: server_id.map(str::to_owned),
        sts_endpoint: None,
    }
}

fn sts_login(url: &str, body: &str, headers: Value) -> AwsIamLogin {
    AwsIamLogin {
        iam_http_request_method: "POST".into(),
        iam_request_url: b64(url),
        iam_request_body: b64(body),
        iam_request_headers: b64(&headers.to_string()),
    }
}

const SIGNED: &str = "AWS4-HMAC-SHA256 Credential=AKIA/20260101/us-east-1/sts/aws4_request, \
                      SignedHeaders=content-type;host;x-amz-date;x-ryu-server-id, Signature=abc";

#[test]
fn only_signed_get_caller_identity_reaches_sts() {
    let config = aws_config(Some("vault.example.com"));
    let headers = json!({
        "Authorization": SIGNED,
        "X-Ryu-Server-ID": "vault.example.com",
        "X-Amz-Date": "20260101T000000Z",
        "Host": "sts.amazonaws.com",
    });
    let body = "Action=GetCallerIdentity&Version=2011-06-15";
    let ok = validate_sts_request(&config, &sts_login(DEFAULT_STS_URL, body, headers.clone()))
        .unwrap();
    assert_eq!(ok.url, DEFAULT_STS_URL);
    assert!(ok.headers.iter().all(|(name, _)| name != "host"));

    for (url, body) in [
        ("https://evil.example.com/", body),
        ("http://sts.amazonaws.com/", body),
        ("https://sts.amazonaws.com/?Action=AssumeRole", body),
        (DEFAULT_STS_URL, "Action=AssumeRole&Version=2011-06-15"),
        (
            DEFAULT_STS_URL,
            "Action=GetCallerIdentity&Version=2011-06-15&X=1",
        ),
    ] {
        assert!(
            validate_sts_request(&config, &sts_login(url, body, headers.clone())).is_err(),
            "{url} {body}"
        );
    }
    let wrong_server = json!({ "Authorization": SIGNED, "X-Ryu-Server-ID": "other" });
    assert!(
        validate_sts_request(&config, &sts_login(DEFAULT_STS_URL, body, wrong_server)).is_err()
    );
    let unsigned_server = json!({
        "Authorization": "AWS4-HMAC-SHA256 Credential=x, SignedHeaders=host;x-amz-date, Signature=abc",
        "X-Ryu-Server-ID": "vault.example.com",
    });
    assert!(
        validate_sts_request(&config, &sts_login(DEFAULT_STS_URL, body, unsigned_server))
            .is_err()
    );
    let unsigned = json!({ "X-Ryu-Server-ID": "vault.example.com" });
    assert!(
        validate_sts_request(&config, &sts_login(DEFAULT_STS_URL, body, unsigned)).is_err()
    );
    // A legacy row without a server id fails closed.
    assert!(validate_sts_request(
        &aws_config(None),
        &sts_login(DEFAULT_STS_URL, body, headers)
    )
    .is_err());
}

#[test]
fn aws_login_accepts_camel_and_snake_case_fields() {
    for body in [
        json!({ "iamRequestUrl": "dQ==", "iamRequestBody": "Yg==", "iamRequestHeaders": "e30=" }),
        json!({ "iam_http_request_method": "POST", "iam_request_url": "dQ==",
                "iam_request_body": "Yg==", "iam_request_headers": "e30=" }),
    ] {
        let login: AwsIamLogin = serde_json::from_value(body).unwrap();
        assert_eq!(login.iam_request_url, "dQ==");
        assert_eq!(login.iam_http_request_method, "POST");
    }
}

#[test]
fn sts_hosts_and_arns_are_matched_strictly() {
    assert!(is_sts_host("sts.amazonaws.com"));
    assert!(is_sts_host("sts.eu-west-1.amazonaws.com"));
    assert!(is_sts_host("sts.cn-north-1.amazonaws.com.cn"));
    assert!(!is_sts_host("sts.amazonaws.com.evil.io"));
    assert!(!is_sts_host("evil.sts.amazonaws.com"));
    assert!(!is_sts_host("sts.evil.com"));
    assert!(
        aws_config(None).validate().is_err(),
        "server id is required"
    );
    assert!(aws_config(Some(" ")).validate().is_err());
    let mut config = aws_config(Some("vault.example.com"));
    assert!(config.validate().is_ok());
    config.sts_endpoint = Some("https://sts.evil.com/".into());
    assert!(config.validate().is_err());

    let config = aws_config(None);
    assert!(arn_allowed(
        &config,
        "arn:aws:sts::123456789012:assumed-role/ci-deploy/i-0abc"
    ));
    assert!(arn_allowed(
        &config,
        "arn:aws:iam::123456789012:role/ci-build"
    ));
    assert!(!arn_allowed(
        &config,
        "arn:aws:sts::999999999999:assumed-role/ci-deploy/i-0abc"
    ));
    assert!(!arn_allowed(&config, "arn:aws:iam::123456789012:user/ci-x"));
    assert_eq!(
        xml_text("<GetCallerIdentityResult><Arn>arn:aws:iam::1:user/a</Arn></GetCallerIdentityResult>", "Arn"),
        Some("arn:aws:iam::1:user/a")
    );
}
