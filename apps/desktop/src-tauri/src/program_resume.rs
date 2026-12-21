//! OSC 7577 Program Resume: a program tells its terminal how to start it again.
//!
//! The terminal puts a fresh secret in the environment of the first process on
//! each pty. A program that reports proves it knows the secret by hashing it
//! with the report, so text that was merely printed, a file shown with `cat` or
//! anything that arrives over `ssh`, can never register a command. Presence of
//! the variable is the whole of feature detection: there is no query.
//!
//! Pinned to revision 0.6 of the specification.

use std::fmt;

/// The variable a program reads the token from.
pub const TOKEN_VAR: &str = "OSC7577_TOKEN";

/// One pty's secret.
///
/// It reaches the first process's environment and nowhere else: it is never
/// logged, never sent to a client and never written to disk, and `Debug` does
/// not print it.
#[derive(Clone, PartialEq, Eq)]
pub struct Token(String);

impl Token {
    /// A new token from the operating system's secure random source.
    ///
    /// 64 lowercase hex characters, which is inside the specification's
    /// `[A-Za-z0-9_-]{22,64}` and carries 244 random bits.
    pub fn generate() -> Self {
        let mut token = String::with_capacity(64);
        for _ in 0..2 {
            token.push_str(&uuid::Uuid::new_v4().simple().to_string());
        }
        Self(token)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token(..)")
    }
}

/// What one pty knows about Program Resume.
#[derive(Debug)]
pub struct ResumeState {
    /// `None` when reports are not accepted at all, in which case the pty is
    /// given no token and a program has nothing to sign with.
    token: Option<Token>,
}

impl ResumeState {
    /// The state for a pty about to be spawned.
    ///
    /// An app running as root gives out no token: a command registered by a
    /// program that kept the token with fewer rights would later run with
    /// root's.
    pub fn new() -> Self {
        let token = (!running_as_root()).then(Token::generate);
        Self { token }
    }

    pub fn token(&self) -> Option<&Token> {
        self.token.as_ref()
    }
}

impl Default for ResumeState {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(target_os = "macos")]
fn running_as_root() -> bool {
    // SAFETY: geteuid has no preconditions and cannot fail.
    unsafe { libc::geteuid() == 0 }
}

#[cfg(target_os = "linux")]
fn running_as_root() -> bool {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata("/proc/self").map(|m| m.uid() == 0).unwrap_or(false)
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn running_as_root() -> bool {
    false
}

#[cfg(test)]
mod token_tests {
    use super::*;

    #[test]
    fn a_token_fits_the_specification_grammar() {
        let token = Token::generate();
        let s = token.as_str();
        assert!((22..=64).contains(&s.len()), "{}", s.len());
        assert!(s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'));
    }

    #[test]
    fn every_token_is_new() {
        let tokens: std::collections::HashSet<String> =
            (0..64).map(|_| Token::generate().as_str().to_string()).collect();
        assert_eq!(tokens.len(), 64);
    }

    #[test]
    fn debug_never_prints_the_token() {
        let token = Token::generate();
        let printed = format!("{token:?} {:?}", ResumeState { token: Some(token.clone()) });
        assert!(!printed.contains(token.as_str()), "{printed}");
    }
}
