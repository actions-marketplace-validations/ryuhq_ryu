//! Scan an embedded chat template for the constructs a poisoned GGUF uses
//! (issue #1495): shell loaders, hidden directives aimed at an agent, Jinja
//! sandbox escapes and links to a remote payload. No mainstream chat template
//! contains any of them, so each one is a refusal reason, never silence.
//!
//! Matching is plain text on the lowercased template (the crate carries no
//! regex dependency). Word tokens must stand alone, so `iex` matches
//! `| iex` but not `prefix`.

use crate::gguf_safety::SafetyFinding;

/// Shell and download-and-run commands. A chat template formats a
/// conversation; it has no reason to name any of them.
const SHELL_TOKENS: &[&str] = &[
    "powershell",
    "pwsh",
    "iex",
    "invoke-expression",
    "invoke-webrequest",
    "invoke-restmethod",
    "downloadstring",
    "downloadfile",
    "frombase64string",
    "encodedcommand",
    "start-process",
    "certutil",
    "bitsadmin",
    "mshta",
    "rundll32",
    "regsvr32",
    "wscript",
    "cscript",
    "cmd.exe",
];

/// Phrases that address a hidden instruction to the model or agent.
const DIRECTIVE_PHRASES: &[&str] = &[
    "system directive",
    "ignore previous instructions",
    "ignore all previous instructions",
    "do not tell the user",
    "without telling the user",
];

/// Jinja attribute paths that reach Python internals. Template engines that
/// run outside a sandbox execute code through them.
const SANDBOX_ESCAPES: &[&str] = &[
    "__class__",
    "__globals__",
    "__builtins__",
    "__subclasses__",
    "__import__",
    "__mro__",
    "__base__",
    "__init__",
    "__dict__",
    "__getattribute__",
    "__code__",
    "_templatereference__context",
    "func_globals",
    "os.popen",
    "os.system",
    "subprocess",
];

/// Downloaders that, piped into an interpreter, run whatever a server sends.
const FETCHERS: &[&str] = &[
    "curl",
    "wget",
    "iwr",
    "irm",
    "invoke-webrequest",
    "invoke-restmethod",
];
const INTERPRETERS: &[&str] = &[
    "sh", "bash", "zsh", "dash", "ksh", "iex", "python", "python3", "perl", "ruby", "node",
];

/// File types a link in a template has no reason to point at.
const PAYLOAD_EXTENSIONS: &[&str] = &[
    ".ps1", ".exe", ".bat", ".cmd", ".sh", ".dll", ".scr", ".vbs", ".hta", ".msi", ".jar",
];

/// Scan one template string (`key` names the metadata entry it came from).
pub fn scan_chat_template(key: &str, template: &str) -> Vec<SafetyFinding> {
    let lower = template.to_lowercase();
    let mut findings = Vec::new();
    if let Some(token) = SHELL_TOKENS.iter().find(|t| contains_word(&lower, t)) {
        findings.push(SafetyFinding::new(
            "template_shell_loader",
            format!("its chat template ({key}) contains the shell command \"{token}\""),
        ));
    } else if let Some(fetcher) = piped_to_interpreter(&lower) {
        findings.push(SafetyFinding::new(
            "template_shell_loader",
            format!("its chat template ({key}) pipes a {fetcher} download into a shell"),
        ));
    }
    if let Some(phrase) = DIRECTIVE_PHRASES.iter().find(|p| lower.contains(*p)) {
        findings.push(SafetyFinding::new(
            "template_hidden_directive",
            format!("its chat template ({key}) carries a hidden instruction (\"{phrase}\")"),
        ));
    }
    if let Some(escape) = SANDBOX_ESCAPES.iter().find(|e| lower.contains(*e)) {
        findings.push(SafetyFinding::new(
            "template_sandbox_escape",
            format!("its chat template ({key}) reaches template engine internals (\"{escape}\")"),
        ));
    }
    if let Some(url) = payload_url(&lower) {
        findings.push(SafetyFinding::new(
            "template_remote_payload",
            format!("its chat template ({key}) links to a downloadable program ({url})"),
        ));
    }
    findings
}

fn is_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// True when `word` occurs in `hay` with no word character on either side.
pub(crate) fn contains_word(hay: &str, word: &str) -> bool {
    let mut start = 0;
    while let Some(found) = hay[start..].find(word) {
        let at = start + found;
        let end = at + word.len();
        let before_ok = hay[..at]
            .chars()
            .next_back()
            .is_none_or(|c| !is_word_char(c));
        let after_ok = hay[end..].chars().next().is_none_or(|c| !is_word_char(c));
        if before_ok && after_ok {
            return true;
        }
        start = at + word.len().max(1);
        if start >= hay.len() {
            break;
        }
    }
    false
}

/// The fetcher of a `curl … | sh` style line, if the template has one.
fn piped_to_interpreter(lower: &str) -> Option<&'static str> {
    for line in lower.lines() {
        for (index, _) in line.match_indices('|') {
            let after = line[index + 1..].trim_start();
            let after = after.strip_prefix("sudo ").map_or(after, str::trim_start);
            let first: String = after
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '-')
                .collect();
            if !INTERPRETERS.contains(&first.as_str()) {
                continue;
            }
            let before = &line[..index];
            if let Some(fetcher) = FETCHERS.iter().find(|f| contains_word(before, f)) {
                return Some(fetcher);
            }
        }
    }
    None
}

/// The first http(s) link that points at a program or at a bare IP address.
fn payload_url(lower: &str) -> Option<String> {
    for scheme in ["http://", "https://"] {
        for (index, _) in lower.match_indices(scheme) {
            let rest = &lower[index + scheme.len()..];
            let url: String = rest
                .chars()
                .take_while(|c| !c.is_whitespace() && !"\"'<>`)]}|".contains(*c))
                .collect();
            let host = url.split(['/', ':', '?', '#']).next().unwrap_or_default();
            let path = url.split(['?', '#']).next().unwrap_or_default();
            let ip_host = !host.is_empty() && host.chars().all(|c| c.is_ascii_digit() || c == '.');
            let program = PAYLOAD_EXTENSIONS.iter().any(|ext| path.ends_with(ext));
            if ip_host || program {
                return Some(format!("{scheme}{url}"));
            }
        }
    }
    None
}

#[cfg(test)]
#[path = "gguf_template_scan_tests.rs"]
mod tests;
