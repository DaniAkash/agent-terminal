use std::collections::HashMap;

use crate::agents;
use crate::mod_engine::{Mod, ModContext};

/// Emits `tab_type_changed` when an agent process is detected or cleared in a
/// tab. Registry-driven: `ShellProcessMod` resolves the agent id, and this mod
/// looks up the display name from `crate::agents`. Adding a new agent needs a
/// registry entry and no new mod.
///
/// Emits:
/// - `tab_type_changed` `{ type: "agent", agent_id, display_name, cmd }` on detect
/// - `tab_type_changed` `{ type: "shell", agent_id }` on clear (agent process gone)
///
/// A clear for an agent that is not the tab's is dropped, so it can never
/// turn a live agent's tab back into a shell.
pub struct AgentIdentityMod {
    agents: HashMap<String, String>,
}

impl AgentIdentityMod {
    pub fn new() -> Self {
        Self { agents: HashMap::new() }
    }
}

impl Mod for AgentIdentityMod {
    fn id(&self) -> &'static str {
        "agent_identity"
    }

    fn on_agent_detected(&mut self, agent: &str, _cwd: &str, cmd: &str, pid: u32, ctx: &ModContext) {
        let Some(profile) = agents::by_id(agent) else {
            return;
        };
        // Only the names the agent's recipe keeps are read, and only from the
        // agent's own start-time environment. An environment that cannot be
        // read keeps nothing rather than borrowing this app's values.
        self.agents.insert(ctx.tab_id.to_string(), profile.id.to_string());
        let kept = profile.resume.as_ref().map_or(&[][..], |recipe| recipe.env_keep);
        let env = crate::process_env::initial_env(pid, kept).unwrap_or_default();
        ctx.emit(
            "agent_identity",
            "tab_type_changed",
            serde_json::json!({
                "type": "agent",
                "agent_id": profile.id,
                "display_name": profile.display_name,
                "cmd": cmd,
                "env": env,
                "pid": pid,
            }),
        );
    }

    fn on_agent_cleared(&mut self, agent: &str, ctx: &ModContext) {
        if agents::by_id(agent).is_none() || self.agents.get(ctx.tab_id).is_some_and(|a| a != agent) {
            return;
        }
        self.agents.remove(ctx.tab_id);
        ctx.emit(
            "agent_identity",
            "tab_type_changed",
            serde_json::json!({ "type": "shell", "agent_id": agent }),
        );
    }

    fn on_close(&mut self, ctx: &ModContext) {
        self.agents.remove(ctx.tab_id);
    }
}
