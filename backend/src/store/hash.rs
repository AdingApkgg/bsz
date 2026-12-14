//! Visitor identity and its hash.
//!
//! The hash is deliberately pinned to SipHash-1-3 with zero keys over
//! `bytes + 0xff` — exactly what `std`'s `DefaultHasher` produced for a `&str` in
//! every released Rust so far. v0.2 persisted those hashes, so keeping the function
//! lets v0.3 seed its HyperLogLogs from an old `visitors` table and still recognise
//! returning visitors. The test below fails loudly if `std` ever changes.

use std::hash::Hasher;

pub fn visitor_hash(identity: &str) -> u64 {
    let mut hasher = siphasher::sip::SipHasher13::new_with_keys(0, 0);
    hasher.write(identity.as_bytes());
    hasher.write_u8(0xff);
    hasher.finish()
}

/// Fallback identity when no `busuanziId` cookie exists: uppercase MD5(IP + UA),
/// same as the original busuanzi.
pub fn fallback_identity(ip: &str, user_agent: &str) -> String {
    use md5::{Digest, Md5};
    format!("{:X}", Md5::digest(format!("{ip}{user_agent}").as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_std_default_hasher() {
        use std::hash::Hash;
        for id in [
            "",
            "a",
            "ABCDEF0123456789ABCDEF0123456789",
            "访客",
            "x".repeat(300).as_str(),
        ] {
            let mut std_hasher = std::collections::hash_map::DefaultHasher::new();
            id.hash(&mut std_hasher);
            assert_eq!(visitor_hash(id), std_hasher.finish(), "mismatch for {id:?}");
        }
    }

    #[test]
    fn fallback_is_uppercase_md5() {
        let id = fallback_identity("1.2.3.4", "ua");
        assert_eq!(id.len(), 32);
        assert!(id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_lowercase()));
    }
}
