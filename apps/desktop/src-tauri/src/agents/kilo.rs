//! Kilo Code agent profile.
//!
//! Kilo runs under a JS runtime and loads plugins from `~/.config/kilo/plugin/`,
//! like opencode. The plugin translates kilo's session lifecycle into our
//! neutral event vocabulary. No OSC; floor covers exit.

use super::{
    AgentProfile, EventRole, FlagPolicy, HookEvent, HookInstall, HookSpec, ResumeRecipe,
    SessionSource,
};

static EVENTS: &[HookEvent] = &[
    HookEvent { name: "session_start", role: EventRole::SessionStart },
    HookEvent { name: "working", role: EventRole::TurnStart },
    HookEvent { name: "blocked", role: EventRole::Blocked },
    HookEvent { name: "turn_end", role: EventRole::Completed },
];

/// The flags the published `kilo` command reference documents for the command
/// that starts the interface, and what happens to each.
///
/// Kilo is not installed on the machine this was written on, so the table was
/// taken from that reference and goes no further than it does. The reference
/// itself says to run `kilo --help` for the full list, so this is knowingly a
/// subset: a flag it does not name refuses the resume, which is the direction
/// a subset is allowed to be wrong in.
///
/// `--auto` is absent on purpose rather than by omission. The reference says
/// continuing a session cannot be combined with autonomous mode and does not
/// say which flag that names, so a tab started with it comes back as a plain
/// shell instead of as a command that may refuse itself.
static FLAGS: &[(&str, FlagPolicy)] = &[
    // The session the template is about to pick.
    ("--continue", FlagPolicy::Drop),
    ("-c", FlagPolicy::Drop),
    ("--session", FlagPolicy::Drop),
    ("-s", FlagPolicy::Drop),
    ("--fork", FlagPolicy::Drop),
    ("--cloud-fork", FlagPolicy::Drop),
    // One-time startup work whose result outlived the process.
    ("--worktree", FlagPolicy::Drop),
    ("--prompt", FlagPolicy::Drop),
    // Everything else about how the session was configured.
    ("--agent", FlagPolicy::Keep),
    ("--mini", FlagPolicy::Keep),
    ("--model", FlagPolicy::Keep),
    ("-m", FlagPolicy::Keep),
];

/// Every command the reference lists. Each runs as a `kilo` process and none
/// of them is a conversation, so each would otherwise be rebuilt as an agent
/// with the project's history loaded.
///
/// Several of these words are also ordinary directory names, and the command
/// that starts the interface takes a project directory in the same position,
/// so `kilo config` refuses rather than resuming. A false refusal costs a
/// plain shell; reading a subcommand as a directory would cost the wrong
/// program.
static EXCEPT: &[&str] = &[
    "acp",
    "agent",
    "attach",
    "auth",
    "auto",
    "cloud",
    "completion",
    "config",
    "console",
    "daemon",
    "db",
    "debug",
    "export",
    "github",
    "help",
    "import",
    "mcp",
    "models",
    "plugin",
    "pr",
    "profile",
    "remote",
    "roll-call",
    "run",
    "serve",
    "session",
    "stats",
    "uninstall",
    "upgrade",
];

pub static PROFILE: AgentProfile = AgentProfile {
    id: "kilo",
    display_name: "Kilo Code",
    process_names: &["kilo"],
    runtime_wrapped: true,
    hook: Some(HookSpec {
        install: HookInstall::Plugin {
            dir_tilde_path: "~/.config/kilo/plugin",
            install_name: "agent-terminal-state.js",
            asset: include_str!("assets/kilo-agent-state.js"),
        },
        events: EVENTS,
        timeout_ms: 0,
    }),
    osc: None,
    resume: Some(ResumeRecipe {
        template: &["kilo", "--continue"],
        flags: FLAGS,
        except: EXCEPT,
        env_keep: &[],
        // `--continue` is documented as the most recent session in the
        // current workspace, so Kilo answers the question itself. Its
        // sessions live in a database whose path it will print but whose
        // contents have no published shape, so there is no id to find.
        session: SessionSource::None,
    }),
    interrupt_ends_turn: false,
};

#[cfg(test)]
mod tests {
    use crate::agents::resume::{resumable_flags, Refusal};
    use crate::agents::{by_id, FlagPolicy, ResumeRecipe, SessionSource};

    fn argv(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_string).collect()
    }

    fn kilo() -> &'static ResumeRecipe {
        by_id("kilo").expect("kilo is registered").resume.as_ref().expect("a recipe")
    }

    #[test]
    fn the_kilo_template_continues_the_session_in_this_workspace() {
        let recipe = kilo();
        assert_eq!(recipe.template, ["kilo", "--continue"]);
        assert_eq!(recipe.session, SessionSource::None);
        assert!(recipe.env_keep.is_empty());
        for flag in ["--continue", "-c", "--session", "-s", "--fork", "--cloud-fork"] {
            assert_eq!(recipe.policy(flag), Some(FlagPolicy::Drop), "{flag}");
        }
    }

    #[test]
    fn a_session_kilo_was_told_to_open_is_not_opened_twice() {
        assert_eq!(resumable_flags(kilo(), &argv("kilo --session ses-1")), Ok(vec![]));
        assert_eq!(
            resumable_flags(kilo(), &argv("kilo -c --model anthropic/claude")),
            Ok(vec!["--model".to_string(), "anthropic/claude".to_string()]),
        );
    }

    /// The one flag left out of the table on purpose, so that the reason it
    /// refuses survives someone later reading the table as incomplete.
    #[test]
    fn autonomous_mode_refuses_rather_than_coming_back() {
        assert_eq!(
            resumable_flags(kilo(), &argv("kilo --auto")),
            Err(Refusal::Flag("--auto".to_string())),
        );
    }

    #[test]
    fn a_kilo_subcommand_refuses_the_whole_resume() {
        for name in kilo().except {
            assert_eq!(
                resumable_flags(kilo(), &argv(&format!("kilo {name}"))),
                Err(Refusal::Subcommand((*name).to_string())),
                "{name}",
            );
        }
    }

    #[test]
    fn the_kilo_table_names_each_flag_once() {
        let mut seen = std::collections::HashSet::new();
        for (name, _) in kilo().flags {
            assert!(seen.insert(*name), "{name} is listed twice");
            assert!(name.starts_with('-'), "{name} is not a flag");
        }
    }
}
