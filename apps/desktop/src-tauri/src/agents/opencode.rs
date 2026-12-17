//! opencode agent profile.
//!
//! opencode runs under a JS runtime, so identity walks argv (`runtime_wrapped`).
//! No hooks and no OSC title signature: opencode reports its own state over OSC
//! 7501, so the state plugin it used to need is retired by the hook migration.

use super::AgentProfile;

pub static PROFILE: AgentProfile = AgentProfile {
    id: "opencode",
    display_name: "opencode",
    process_names: &["opencode"],
    runtime_wrapped: true,
    hook: None,
    osc: None,
    resume: None,
    interrupt_ends_turn: false,
};
