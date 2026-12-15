//! Claude Code agent profile.
//!
//! No hooks: Claude Code reports its own state over OSC 7501, which carries
//! strictly more than the lifecycle hooks did. The OSC title signature stays as
//! a corrector for builds that predate the protocol.

use super::{is_braille, AgentProfile, OscState, OscView};

/// Claude's OSC signature (reference: herdr `src/detect/manifests/claude.toml`,
/// facts re-implemented fresh):
/// - a Braille-prefixed title is the animated spinner → Working,
/// - OSC 9 progress `4;0;` is Claude's explicit idle marker → Idle,
/// - anything else → no opinion.
///
/// Both positive signals are absent from Claude 2.x, which paints one static
/// title for the life of the session and emits no OSC 9 at all. A settled title
/// therefore carries no liveness information, so this returns None rather than
/// inferring Idle from it. Inferring Idle made the fused state machine stale
/// every hook-reported Working back to Idle after OSC_STALE, which suppressed
/// the in-progress badge for every Claude tab. The two positive branches stay
/// so the detector self-heals if either signal returns.
///
/// Claude does not surface "blocked" via the OSC title; that comes from its OSC
/// 7501 report.
fn state_from_osc(view: &OscView) -> Option<OscState> {
    let first = view.title.trim_start().chars().next();
    if first.is_some_and(is_braille) {
        return Some(OscState::Working);
    }
    if view.progress.starts_with("4;0;") {
        return Some(OscState::Idle);
    }
    None
}

pub static PROFILE: AgentProfile = AgentProfile {
    id: "claude-code",
    display_name: "Claude Code",
    process_names: &["claude"],
    runtime_wrapped: false,
    hook: None,
    osc: Some(state_from_osc),
    interrupt_ends_turn: true,
};

#[cfg(test)]
mod tests {
    use super::state_from_osc;
    use crate::agents::{OscState, OscView};

    fn view<'a>(title: &'a str, progress: &'a str) -> OscView<'a> {
        OscView { title, progress }
    }

    #[test]
    fn braille_title_is_working() {
        // U+2802 Braille glyph prefix, as Claude paints while working.
        assert_eq!(state_from_osc(&view("\u{2802} Claude", "")), Some(OscState::Working));
    }

    #[test]
    fn progress_marker_is_idle() {
        assert_eq!(state_from_osc(&view("", "4;0;")), Some(OscState::Idle));
    }

    #[test]
    fn settled_title_yields_no_opinion() {
        // "✳ Claude Code" (U+2733, not Braille) is the only title Claude 2.x
        // ever sets, and it never changes. Reading Idle out of it vetoed the
        // hook channel's Working state and hid the in-progress badge outright.
        assert_eq!(state_from_osc(&view("\u{2733} Claude Code", "")), None);
        assert_eq!(state_from_osc(&view("~/project", "")), None);
    }

    #[test]
    fn empty_signals_are_unknown() {
        assert_eq!(state_from_osc(&view("", "")), None);
    }
}
