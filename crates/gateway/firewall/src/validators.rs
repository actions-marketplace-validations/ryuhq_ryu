//! Post-match precision validators for the separator-tolerant / range-based
//! PII candidates (credit cards, IPv4) and for email addresses that name no
//! person.

/// Luhn checksum validation for a digit string (credit-card mod-10). Reduces the
/// false-positive rate of the broadened (separator-tolerant) card candidate: an
/// arbitrary 13–19 digit run only trips the detector when it actually checksums.
pub(crate) fn luhn_valid(digits: &str) -> bool {
    let mut sum = 0u32;
    let mut alt = false;
    let mut count = 0u32;
    for ch in digits.chars().rev() {
        let Some(d) = ch.to_digit(10) else {
            return false;
        };
        count += 1;
        let mut d = d;
        if alt {
            d *= 2;
            if d > 9 {
                d -= 9;
            }
        }
        sum += d;
        alt = !alt;
    }
    count >= 12 && sum.is_multiple_of(10)
}

/// True when a `credit_card` candidate match (which may carry ` `/`-` group
/// separators) is a plausible card: 13–19 digits, a major-industry prefix (3/4/5/6),
/// and a valid Luhn checksum. Non-ASCII decimal digits (Arabic-Indic,
/// Devanagari, fullwidth, mathematical, …) count as their ASCII value, because
/// the candidate regex's `\d` matches them and they render as the same number.
///
/// The digits are gathered on the stack: an ASCII digit byte never occurs
/// inside a multi-byte UTF-8 character, a folded digit is one ASCII byte, and
/// a 20th digit already fails the length check.
pub fn is_credit_card_number(matched: &str) -> bool {
    let mut buf = [0u8; 19];
    let mut len = 0;
    for c in matched.chars() {
        let digit = if c.is_ascii_digit() {
            c
        } else if c.is_ascii() {
            continue;
        } else if let Some(folded) = crate::fold_digit(c) {
            folded
        } else {
            continue;
        };
        let Some(slot) = buf.get_mut(len) else {
            return false;
        };
        // `fold_digit` yields an ASCII digit, so the cast keeps the value.
        *slot = digit as u8;
        len += 1;
    }
    if !(13..=19).contains(&len) {
        return false;
    }
    if !matches!(buf[0], b'3' | b'4' | b'5' | b'6') {
        return false;
    }
    luhn_valid(std::str::from_utf8(&buf[..len]).unwrap_or_default())
}

/// True when an `ipv4` match is a public/routable address worth flagging as PII.
/// Excludes the benign-in-technical-output ranges the red-team flagged: loopback,
/// RFC1918 private, link-local, multicast/reserved, `0.0.0.0`, and the
/// all-ones/subnet-mask-shaped `255.x`. Keeps genuine public IPs (e.g. `8.8.8.8`).
pub fn is_public_ipv4(matched: &str) -> bool {
    let octets: Vec<u8> = matched.split('.').filter_map(|o| o.parse().ok()).collect();
    if octets.len() != 4 {
        return false;
    }
    let [a, b, ..] = octets[..] else {
        return false;
    };
    match a {
        0 | 10 | 127 => false,                  // this-network, RFC1918-10, loopback
        169 if b == 254 => false,               // link-local
        172 if (16..=31).contains(&b) => false, // RFC1918-172
        192 if b == 168 => false,               // RFC1918-192
        255 => false,                           // broadcast / subnet-mask shapes
        224..=255 => false,                     // multicast + reserved
        _ => true,
    }
}

/// Local parts that address a mailbox nobody reads or an SSH user, not a person.
const ROLE_LOCAL_PARTS: &[&str] = &[
    "noreply",
    "no-reply",
    "no_reply",
    "donotreply",
    "do-not-reply",
    "do_not_reply",
    "git",
];

/// True when an `email` match could identify a person. A no-reply sender or
/// an SSH remote user (`git@github.com`) is not personal data. Coding agents
/// put such addresses in every request (Claude Code's commit instructions
/// carry `noreply@anthropic.com`), so flagging them would refuse the agent
/// outright. Any other address, including one on a documentation domain,
/// still counts.
pub fn is_personal_email(matched: &str) -> bool {
    let Some((local, _domain)) = matched.rsplit_once('@') else {
        return true;
    };
    let local = local
        .split('+')
        .next()
        .unwrap_or(local)
        .to_ascii_lowercase();
    !ROLE_LOCAL_PARTS.contains(&local.as_str())
}
