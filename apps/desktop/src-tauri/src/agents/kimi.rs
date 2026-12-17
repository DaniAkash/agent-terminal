//! Kimi Code agent profile.
//!
//! No hooks: Kimi Code reports its own state over OSC 7501 from 2.4.0, for the
//! root session and for each background subagent it runs. It paints no state
//! into the terminal title, so a build older than that falls back to the
//! process/prompt floor rather than to a title signature.

use super::{AgentProfile, FlagPolicy, ResumeRecipe, SessionSource};

/// Every flag the published `kimi` command reference documents, and what
/// happens to it.
///
/// Kimi Code is not installed on the machine this was written on, so the
/// table was taken from that reference rather than from the binary's own
/// help. That is the reason it stops where the reference stops: a flag an
/// older or newer build spells differently is simply not in the table, and
/// absence from the table refuses the resume rather than guessing at it.
///
/// `--prompt` and `-p` are the ones to notice, by being in neither list: a
/// one-shot run prints its answer and exits, so there is no conversation for
/// a tab to come back to.
static FLAGS: &[(&str, FlagPolicy)] = &[
    // The session the template is about to pick.
    ("--continue", FlagPolicy::Drop),
    ("-c", FlagPolicy::Drop),
    ("--session", FlagPolicy::Drop),
    ("-S", FlagPolicy::Drop),
    ("--resume", FlagPolicy::Drop),
    ("-r", FlagPolicy::Drop),
    // One-time startup work whose result outlived the process.
    ("--worktree", FlagPolicy::Drop),
    ("-w", FlagPolicy::Drop),
    ("--worktree-base", FlagPolicy::Drop),
    // Everything else about how the session was configured. The reference
    // states that a permission or plan mode given on the command line
    // overrides the one the session saved, which is what makes these
    // meaningful on a resume rather than ignored.
    ("--add-dir", FlagPolicy::Keep),
    ("--agent", FlagPolicy::Keep),
    ("--agent-file", FlagPolicy::Keep),
    ("--auto", FlagPolicy::Keep),
    ("--auto-approve", FlagPolicy::Keep),
    ("--model", FlagPolicy::Keep),
    ("--plan", FlagPolicy::Keep),
    ("--skills-dir", FlagPolicy::Keep),
    ("--yes", FlagPolicy::Keep),
    ("--yolo", FlagPolicy::Keep),
    ("-m", FlagPolicy::Keep),
    ("-y", FlagPolicy::Keep),
];

/// Every command the reference lists. None of them is a conversation, and all
/// of them run as a `kimi` process, so each would otherwise be rebuilt as an
/// agent with the project's history loaded.
static EXCEPT: &[&str] = &[
    "acp",
    "app",
    "doctor",
    "export",
    "import-sessions",
    "install-app",
    "install-desktop",
    "login",
    "migrate",
    "provider",
    "server",
    "update",
    "upgrade",
    "vis",
    "web",
];

pub static PROFILE: AgentProfile = AgentProfile {
    id: "kimi",
    display_name: "Kimi Code",
    process_names: &["kimi"],
    runtime_wrapped: false,
    hook: None,
    osc: None,
    resume: Some(ResumeRecipe {
        template: &["kimi", "--continue"],
        flags: FLAGS,
        except: EXCEPT,
        env_keep: Some("KIMI_CODE_HOME"),
        // `--continue` is documented as the most recent session in the
        // current directory, so Kimi Code answers the question itself and
        // there is no id to find: sessions live in a store with no published
        // layout, and the program starts in the directory the record names.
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

    fn kimi() -> &'static ResumeRecipe {
        by_id("kimi").expect("kimi is registered").resume.as_ref().expect("a recipe")
    }

    #[test]
    fn the_kimi_template_continues_the_session_in_this_directory() {
        let recipe = kimi();
        assert_eq!(recipe.template, ["kimi", "--continue"]);
        assert_eq!(recipe.session, SessionSource::None);
        assert_eq!(recipe.env_keep, Some("KIMI_CODE_HOME"));
        for flag in ["--continue", "-c", "--session", "-S", "--resume", "-r"] {
            assert_eq!(recipe.policy(flag), Some(FlagPolicy::Drop), "{flag}");
        }
    }

    #[test]
    fn a_session_kimi_was_told_to_open_is_not_opened_twice() {
        assert_eq!(resumable_flags(kimi(), &argv("kimi --session ses-1")), Ok(vec![]));
        assert_eq!(resumable_flags(kimi(), &argv("kimi -c")), Ok(vec![]));
    }

    /// The permission mode comes back, which the reference says overrides
    /// whatever the session saved. Asserted deliberately: this is the flag
    /// whose return re-grants a bypass without anyone asking again.
    #[test]
    fn a_permission_bypass_comes_back() {
        assert_eq!(
            resumable_flags(kimi(), &argv("kimi --yolo --model k2")),
            Ok(vec!["--yolo".to_string(), "--model".to_string(), "k2".to_string()]),
        );
    }

    /// A one-shot run has no conversation to come back to, so it comes back
    /// as a plain shell rather than as a command that prints and exits again.
    #[test]
    fn a_one_shot_run_refuses() {
        for line in ["kimi -p hi", "kimi --prompt hi"] {
            assert!(
                matches!(resumable_flags(kimi(), &argv(line)), Err(Refusal::Flag(_))),
                "{line}",
            );
        }
    }

    #[test]
    fn a_kimi_subcommand_refuses_the_whole_resume() {
        for name in kimi().except {
            assert_eq!(
                resumable_flags(kimi(), &argv(&format!("kimi {name}"))),
                Err(Refusal::Subcommand((*name).to_string())),
                "{name}",
            );
        }
    }

    #[test]
    fn the_kimi_table_names_each_flag_once() {
        let mut seen = std::collections::HashSet::new();
        for (name, _) in kimi().flags {
            assert!(seen.insert(*name), "{name} is listed twice");
            assert!(name.starts_with('-'), "{name} is not a flag");
        }
    }
}
