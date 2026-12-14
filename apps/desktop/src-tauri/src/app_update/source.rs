//! Where an app update comes from: the signed feed URL for each
//! [`AppUpdateSource`], and the release a feed offers as the webview sees it,
//! including the release page a user can download it from by hand.

use serde::Serialize;

use super::{parse_version, AppUpdateSource};

/// A newer release the signed feed offers, as `check_app_update_feed` reports it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedRelease {
    pub version: String,
    pub notes: Option<String>,
    /// The feed's `pub_date` (RFC 3339), when it has one.
    pub date: Option<String>,
    /// The release page that offers this version's installers, so a failed
    /// in-app install can still point at a working manual download.
    pub release_url: String,
}

pub(super) fn feed_release(
    version: &str,
    notes: Option<String>,
    date: Option<&str>,
    source: &AppUpdateSource,
    base: &str,
) -> Result<FeedRelease, String> {
    let version = parse_version(version)?.to_string();
    Ok(FeedRelease {
        release_url: source.release_page(base, &version)?,
        version,
        notes,
        date: date.map(str::to_owned),
    })
}

impl AppUpdateSource {
    pub(crate) fn endpoint(&self) -> Result<String, String> {
        self.endpoint_with_base(crate::distribution::DEFAULT_RELEASE_BASE)
    }

    pub(crate) fn endpoint_for_app(&self, app: &tauri::AppHandle) -> Result<String, String> {
        self.endpoint_for_product(
            &crate::distribution::release_base(app)?,
            crate::distribution::feed_stem(&app.config().identifier),
        )
    }

    pub(super) fn endpoint_with_base(&self, base: &str) -> Result<String, String> {
        self.endpoint_for_product(base, crate::distribution::DEFAULT_FEED_STEM)
    }

    /// The release page for `version` from this source. Stable and beta feeds
    /// serve a stable release, which is published on tag `v<version>`; a
    /// pinned source names its own tag.
    pub(super) fn release_page(&self, base: &str, version: &str) -> Result<String, String> {
        let tag = match self {
            Self::Tag { tag, .. } => tag.clone(),
            _ => format!("v{version}"),
        };
        if !is_safe_tag(&tag) {
            return Err("invalid release tag".to_string());
        }
        Ok(format!("{base}/tag/{tag}"))
    }

    /// The feed for this source. `stem` names the product's feed family
    /// (`latest` for Ryu, `latest-bot` for the standalone Ryu Bot build), so a
    /// product never installs another product's bundle over itself.
    pub(super) fn endpoint_for_product(&self, base: &str, stem: &str) -> Result<String, String> {
        match self {
            Self::Stable => Ok(format!("{base}/latest/download/{stem}.json")),
            Self::Channel { channel } if channel == "beta" => {
                Ok(format!("{base}/latest/download/{stem}-beta.json"))
            }
            Self::Channel { channel } if matches!(channel.as_str(), "nightly" | "canary") => {
                // Only Ryu has rolling nightly/canary trains; the standalone Bot
                // build is published with stable releases (and beta, which
                // tracks stable) alone. CI no longer publishes the rolling
                // `nightly`/`canary` tags, so callers should send a `Tag` source
                // with the build's versioned tag; this form is kept for
                // previously persisted metadata.
                if stem != crate::distribution::DEFAULT_FEED_STEM {
                    return Err(format!("Ryu Bot has no {channel} builds"));
                }
                Ok(format!("{base}/download/{channel}/{stem}-{channel}.json"))
            }
            Self::Channel { channel } => Err(format!("unsupported release channel: {channel}")),
            Self::Tag { tag, channel } => {
                if !is_safe_tag(tag)
                    || !matches!(channel.as_str(), "stable" | "beta" | "nightly" | "canary")
                {
                    return Err("invalid release tag or channel".to_string());
                }
                // Each nightly/canary build publishes `{stem}-{channel}.json` on
                // its own versioned tag (the rolling tags are retired), and only
                // Ryu ships those trains.
                if matches!(channel.as_str(), "nightly" | "canary")
                    && stem != crate::distribution::DEFAULT_FEED_STEM
                {
                    return Err(format!("Ryu Bot has no {channel} builds"));
                }
                let file = if channel == "stable" {
                    format!("{stem}.json")
                } else {
                    format!("{stem}-{channel}.json")
                };
                Ok(format!("{base}/download/{tag}/{file}"))
            }
        }
    }
}

fn is_safe_tag(tag: &str) -> bool {
    is_safe_url_segment(tag, |character| {
        character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '+' | '-')
    })
}

fn is_safe_url_segment(segment: &str, allowed: impl Fn(char) -> bool) -> bool {
    const MAX_SEGMENT_LEN: usize = 64;
    !segment.is_empty()
        && segment.len() <= MAX_SEGMENT_LEN
        && !segment.starts_with('.')
        && !segment.starts_with('-')
        && !segment.contains("..")
        && segment.chars().all(allowed)
}
