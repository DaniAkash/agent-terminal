//! Codex CLI agent profile.
//!
//! No hooks: Codex reports its own state over OSC 7501, unconditionally and
//! without probing. The OSC title signature stays as a corrector for builds
//! that predate the protocol.

use super::{is_braille, AgentProfile, OscState, OscView};

/// Codex's OSC signature (reference: herdr `src/detect/manifests/codex.toml`,
/// facts re-implemented fresh):
/// - title containing `Action Required` → Blocked (Codex's approval prompt),
/// - a Braille spinner frame in the title → Working,
/// - any other non-empty title → Idle.
fn state_from_osc(view: &OscView) -> Option<OscState> {
    let title = view.title;
    if title.contains("Action Required") {
        return Some(OscState::Blocked);
    }
    if title.chars().any(is_braille) {
        return Some(OscState::Working);
    }
    if !title.trim().is_empty() {
        return Some(OscState::Idle);
    }
    None
}

pub static PROFILE: AgentProfile = AgentProfile {
    id: "codex",
    display_name: "Codex CLI",
    process_names: &["codex"],
    runtime_wrapped: false,
    hook: None,
    osc: Some(state_from_osc),
    resume: None,
    interrupt_ends_turn: false,
};

#[cfg(test)]
mod tests {
    use super::state_from_osc;
    use crate::agents::{OscState, OscView};

    fn view<'a>(title: &'a str, progress: &'a str) -> OscView<'a> {
        OscView { title, progress }
    }

    #[test]
    fn action_required_is_blocked() {
        assert_eq!(
            state_from_osc(&view("Codex: Action Required", "")),
            Some(OscState::Blocked)
        );
    }

    #[test]
    fn braille_frame_is_working() {
        // U+280B is one of Codex's spinner frames.
        assert_eq!(state_from_osc(&view("\u{280B} working", "")), Some(OscState::Working));
    }

    #[test]
    fn plain_title_is_idle() {
        assert_eq!(state_from_osc(&view("codex", "")), Some(OscState::Idle));
    }

    #[test]
    fn empty_title_is_unknown() {
        assert_eq!(state_from_osc(&view("   ", "")), None);
    }
}
