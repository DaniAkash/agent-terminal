//! Codex CLI agent profile.
//!
//! No hooks: Codex reports its own state over OSC 7501, unconditionally and
//! without probing. The OSC title signature stays as a corrector for builds
//! that predate the protocol.

use super::{is_braille, AgentProfile, FlagPolicy, OscState, OscView, ResumeRecipe, SessionSource};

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

/// Every flag `codex --help` offers, as of codex-cli 0.177.4, and what
/// happens to it.
///
/// The table was read off the installed binary rather than inferred, which is
/// the bar for widening it: a flag nobody has seen the help text for stays
/// out, and absence from this list refuses the resume.
///
/// The flags that pick a conversation are dropped because the template picks
/// one. `--all` is among them and is the one to notice: it turns off the
/// working-directory filter that `resume --last` is relied on for, so keeping
/// it would reopen whatever conversation was had most recently anywhere.
static FLAGS: &[(&str, FlagPolicy)] = &[
    // The conversation the template is about to pick.
    ("--last", FlagPolicy::Drop),
    ("--all", FlagPolicy::Drop),
    ("--include-non-interactive", FlagPolicy::Drop),
    // One-time startup work whose result outlived the process.
    ("--image", FlagPolicy::Drop),
    ("-i", FlagPolicy::Drop),
    ("--worktree", FlagPolicy::Drop),
    // Everything else about how the session was configured.
    ("--add-dir", FlagPolicy::Keep),
    ("--ask-for-approval", FlagPolicy::Keep),
    ("--config", FlagPolicy::Keep),
    ("--dangerously-bypass-approvals-and-sandbox", FlagPolicy::Keep),
    ("--dangerously-bypass-hook-trust", FlagPolicy::Keep),
    ("--disable", FlagPolicy::Keep),
    ("--enable", FlagPolicy::Keep),
    ("--local-provider", FlagPolicy::Keep),
    ("--model", FlagPolicy::Keep),
    ("--no-alt-screen", FlagPolicy::Keep),
    ("--no-daemon", FlagPolicy::Keep),
    ("--oss", FlagPolicy::Keep),
    ("--profile", FlagPolicy::Keep),
    ("--sandbox", FlagPolicy::Keep),
    ("--search", FlagPolicy::Keep),
    ("--strict-config", FlagPolicy::Keep),
    ("-a", FlagPolicy::Keep),
    ("-c", FlagPolicy::Keep),
    ("-m", FlagPolicy::Keep),
    ("-p", FlagPolicy::Keep),
    ("-s", FlagPolicy::Keep),
];

/// Every command `codex --help` lists, aliases included, minus the one the
/// template is built on.
///
/// `resume` is deliberately absent: a tab that was already resuming a
/// conversation is a tab resuming a conversation, and the rebuilt command is
/// the same command. Everything else here runs as a `codex` process and would
/// otherwise be rebuilt as a session, turning an install check or a sandbox
/// run into an agent with the project's history loaded.
///
/// `-C` and `--cd` are absent from the flag table for the matching reason:
/// they move the agent's working root away from the tab's own directory, and
/// `resume --last` picks a conversation by that directory.
static EXCEPT: &[&str] = &[
    "agents",
    "app",
    "app-server",
    "archive",
    "completion",
    "debug",
    "delete",
    "doctor",
    "e",
    "exec",
    "exec-server",
    "features",
    "fork",
    "help",
    "login",
    "logout",
    "mcp",
    "migrate-nfs-db",
    "migrate-rollouts",
    "plugin",
    "queue",
    "remote-control",
    "review",
    "sandbox",
    "unarchive",
    "update",
];

pub static PROFILE: AgentProfile = AgentProfile {
    id: "codex",
    display_name: "Codex CLI",
    process_names: &["codex"],
    runtime_wrapped: false,
    hook: None,
    osc: Some(state_from_osc),
    resume: Some(ResumeRecipe {
        template: &["codex", "resume", "--last"],
        flags: FLAGS,
        except: EXCEPT,
        env_keep: Some("CODEX_HOME"),
        // Codex keeps its sessions in a database, and the transcripts left
        // from the layout before it are partitioned by date rather than by
        // directory, so there is no file to read an id off. `resume --last`
        // asks Codex itself instead, which answers for the directory it is
        // run in, and the program starts in the directory the record names.
        session: SessionSource::None,
    }),
    interrupt_ends_turn: false,
};

#[cfg(test)]
mod tests {
    use super::state_from_osc;
    use crate::agents::resume::{resumable_flags, Refusal};
    use crate::agents::{by_id, FlagPolicy, OscState, OscView, ResumeRecipe, SessionSource};

    fn argv(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_string).collect()
    }

    fn codex() -> &'static ResumeRecipe {
        by_id("codex").expect("codex is registered").resume.as_ref().expect("a recipe")
    }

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

    /// `resume --last` is the whole of Codex's session lookup, so `--all`,
    /// which turns off the directory filter that makes it the right
    /// conversation, has to be dropped along with the flags that name one.
    #[test]
    fn the_codex_template_resumes_the_last_conversation_in_this_directory() {
        let recipe = codex();
        assert_eq!(recipe.template, ["codex", "resume", "--last"]);
        assert_eq!(recipe.session, SessionSource::None);
        assert_eq!(recipe.env_keep, Some("CODEX_HOME"));
        for flag in ["--last", "--all", "--include-non-interactive"] {
            assert_eq!(recipe.policy(flag), Some(FlagPolicy::Drop), "{flag}");
        }
    }

    #[test]
    fn a_codex_tab_that_was_already_resuming_resumes() {
        assert!(!codex().except.contains(&"resume"), "resume is the template");
        assert_eq!(
            resumable_flags(codex(), &argv("codex resume --last")),
            Ok(vec![]),
        );
        assert_eq!(
            resumable_flags(codex(), &argv("codex resume 01a278e5 --model gpt-5")),
            Ok(vec!["--model".to_string(), "gpt-5".to_string()]),
        );
    }

    /// A short form belongs to the agent that defines it. Codex spells
    /// `--config` `-c` where Claude Code spells `--continue` that way, which
    /// is the reason the table is per agent rather than shared.
    #[test]
    fn a_short_form_means_what_this_agent_means_by_it() {
        assert_eq!(codex().policy("-c"), Some(FlagPolicy::Keep));
        assert_eq!(codex().policy("-s"), Some(FlagPolicy::Keep));
        let claude = by_id("claude-code").unwrap().resume.as_ref().unwrap();
        assert_eq!(claude.policy("-c"), Some(FlagPolicy::Drop));
    }

    /// Moving the agent's working root away from the tab's directory makes
    /// "the last conversation here" the wrong conversation, so it refuses.
    #[test]
    fn a_working_root_somewhere_else_refuses() {
        for line in ["codex -C /elsewhere", "codex --cd /elsewhere"] {
            assert!(
                matches!(resumable_flags(codex(), &argv(line)), Err(Refusal::Flag(_))),
                "{line}",
            );
        }
    }

    #[test]
    fn a_codex_subcommand_refuses_the_whole_resume() {
        for name in codex().except {
            assert_eq!(
                resumable_flags(codex(), &argv(&format!("codex {name}"))),
                Err(Refusal::Subcommand((*name).to_string())),
                "{name}",
            );
        }
    }

    #[test]
    fn a_non_interactive_codex_run_does_not_come_back() {
        assert_eq!(
            resumable_flags(codex(), &argv("codex exec 'fix the test'")),
            Err(Refusal::Subcommand("exec".to_string())),
        );
    }

    #[test]
    fn the_codex_table_names_each_flag_once() {
        let mut seen = std::collections::HashSet::new();
        for (name, _) in codex().flags {
            assert!(seen.insert(*name), "{name} is listed twice");
            assert!(name.starts_with('-'), "{name} is not a flag");
        }
    }
}
