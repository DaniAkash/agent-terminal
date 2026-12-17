//! Kimi Code agent profile.
//!
//! No hooks: Kimi Code reports its own state over OSC 7501 from 2.4.0, for the
//! root session and for each background subagent it runs. It paints no state
//! into the terminal title, so a build older than that falls back to the
//! process/prompt floor rather than to a title signature.

use super::AgentProfile;

pub static PROFILE: AgentProfile = AgentProfile {
    id: "kimi",
    display_name: "Kimi Code",
    process_names: &["kimi"],
    runtime_wrapped: false,
    hook: None,
    osc: None,
    resume: None,
    interrupt_ends_turn: false,
};
