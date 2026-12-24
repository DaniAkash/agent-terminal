//! opencode agent profile.
//!
//! opencode runs under a JS runtime, so identity walks argv (`runtime_wrapped`).
//! No hooks and no OSC title signature: opencode reports its own state over OSC
//! 7501, so the state plugin it used to need is retired by the hook migration.
//!
//! No resume recipe. `--continue` and `--session` are documented for the
//! one-shot and minimal commands, not for the interface a tab actually runs,
//! and the flag that would open the picker from the full interface is not in
//! a published release yet. A tab comes back as a plain shell until the
//! interactive command documents a way back in.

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
