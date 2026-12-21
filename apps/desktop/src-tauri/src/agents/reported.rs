//! Agents that report their own resume command over OSC 7577.
//!
//! For these the session is never discovered: the agent names it in the
//! command it reports, so the tab comes back in exactly the conversation it
//! was in. Each entry is here because the agent was verified to emit the
//! report, from its installed binary or its published source. A terminal
//! shipping a rule for an agent is not that evidence, because a terminal can
//! supply a record through its own hook.
//!
//! The template names where the session goes. Its second element is either a
//! subcommand the session follows (`codex resume <id>`) or the flag whose
//! value is the session (`crush --session <id>`). Any other flag must be in
//! the table, and the tables hold only what the agent's own report was seen
//! to contain: a report carrying anything else refuses, which comes back as a
//! plain shell that says which flag it was.

use super::resume::{program_name, FlagPolicy, Recipe, Refusal};

pub struct ReportedRecipe {
    /// The name the rules file turns it off by, shared with the agent's
    /// scan recipe where it has one.
    pub name: &'static str,
    pub template: &'static [&'static str],
    pub flags: &'static [(&'static str, FlagPolicy)],
    pub env_keep: &'static [&'static str],
}

/// codex 0.176 and later report `<path>/codex resume <id>`, with
/// `--no-daemon` the one flag they add, and do not report at all when
/// started with sandbox, approval, config, profile or directory options.
/// crush 0.103, pi 1.7 and vibe 3.2 report the session flag shown, and may
/// add flags that none of these tables accept yet.
pub static REPORTED: &[ReportedRecipe] = &[
    ReportedRecipe {
        name: "codex",
        template: &["codex", "resume", "SESSION"],
        flags: &[("--no-daemon", FlagPolicy::Keep)],
        env_keep: &["CODEX_HOME"],
    },
    ReportedRecipe {
        name: "crush",
        template: &["crush", "--session", "SESSION"],
        flags: &[],
        env_keep: &[],
    },
    ReportedRecipe {
        name: "pi",
        template: &["pi", "--session", "SESSION"],
        flags: &[],
        env_keep: &[],
    },
    ReportedRecipe {
        name: "vibe",
        template: &["vibe", "--resume", "SESSION"],
        flags: &[],
        env_keep: &[],
    },
];

pub fn by_name(name: &str) -> Option<&'static ReportedRecipe> {
    REPORTED.iter().find(|r| r.name == name)
}

/// The recipe for a reported command line, by the program it runs.
pub fn for_argv(argv: &[String]) -> Option<&'static ReportedRecipe> {
    let program = program_name(argv.first()?);
    REPORTED.iter().find(|r| r.template[0] == program)
}

/// A session id as these agents write one: letters, digits, `-` and `_`, never
/// read as a flag, and never a path.
fn is_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && !id.starts_with('-')
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The session a reported command names, and the flags of it that may come
/// back, or why it cannot.
pub fn session_and_flags(recipe: &Recipe, argv: &[String]) -> Result<(String, Vec<String>), Refusal> {
    let program = argv.first().ok_or(Refusal::NoProgram)?;
    if recipe.template.first().map(String::as_str) != Some(program_name(program)) {
        return Err(Refusal::NoRule(program_name(program).to_string()));
    }
    let slot = recipe.template.get(1).ok_or(Refusal::NoSession)?.as_str();
    let mut session: Option<String> = None;
    let mut kept = Vec::new();
    let mut i = 1;
    if !slot.starts_with('-') {
        match argv.get(1) {
            Some(word) if word == slot => {}
            Some(other) => return Err(Refusal::Argument(other.clone())),
            None => return Err(Refusal::NoSession),
        }
        session = argv.get(2).cloned();
        i = 3;
    }
    while i < argv.len() {
        let token = argv[i].as_str();
        if !(token.len() > 1 && token.starts_with('-')) {
            return Err(Refusal::Argument(token.to_string()));
        }
        let (name, inline) = match token.split_once('=') {
            Some((name, value)) => (name, Some(value)),
            None => (token, None),
        };
        if name == slot {
            if session.is_some() {
                return Err(Refusal::Flag(name.to_string()));
            }
            match inline {
                Some(value) => {
                    session = Some(value.to_string());
                    i += 1;
                }
                None => {
                    session = argv.get(i + 1).cloned();
                    i += 2;
                }
            }
            continue;
        }
        let value = if inline.is_some() {
            None
        } else {
            argv.get(i + 1).map(String::as_str).filter(|next| !next.starts_with('-'))
        };
        match recipe.policy(name) {
            None | Some(FlagPolicy::Refuse) => return Err(Refusal::Flag(name.to_string())),
            Some(FlagPolicy::Keep) => {
                kept.push(token.to_string());
                if let Some(value) = value {
                    kept.push(value.to_string());
                }
            }
            Some(FlagPolicy::Drop) => {}
        }
        i += 1 + usize::from(value.is_some());
    }
    let session = session.filter(|s| is_session_id(s)).ok_or(Refusal::NoSession)?;
    Ok((session, kept))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::resume::SessionSource;

    const ID: &str = "019b0000-0000-7000-8000-000000000000";

    fn argv(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_string).collect()
    }

    fn recipe(name: &str) -> Recipe {
        Recipe::reported(by_name(name).unwrap())
    }

    /// The list is the verified list. Widening it needs the evidence the
    /// module documentation asks for.
    #[test]
    fn only_agents_verified_to_report_are_here() {
        let names: Vec<&str> = REPORTED.iter().map(|r| r.name).collect();
        assert_eq!(names, ["codex", "crush", "pi", "vibe"]);
        for r in REPORTED {
            assert!(r.template.contains(&"SESSION"), "{}", r.name);
            let as_recipe = Recipe::reported(r);
            assert_eq!(as_recipe.session, SessionSource::Reported);
            assert!(!as_recipe.ask, "{}: an agent reloads a conversation and waits", r.name);
        }
    }

    #[test]
    fn codex_comes_back_in_the_session_it_reported() {
        let codex = recipe("codex");
        assert_eq!(
            session_and_flags(&codex, &argv(&format!("/opt/codex/0.177.4/bin/codex resume {ID}"))),
            Ok((ID.to_string(), vec![])),
        );
        assert_eq!(
            session_and_flags(&codex, &argv(&format!("codex resume {ID} --no-daemon"))),
            Ok((ID.to_string(), vec!["--no-daemon".to_string()])),
        );
    }

    #[test]
    fn a_session_flag_is_read_in_either_form() {
        for line in [format!("crush --session {ID}"), format!("crush --session={ID}")] {
            assert_eq!(session_and_flags(&recipe("crush"), &argv(&line)), Ok((ID.to_string(), vec![])), "{line}");
        }
    }

    /// Anything a table does not accept refuses rather than coming back
    /// without it, an approval bypass included.
    #[test]
    fn a_flag_the_table_does_not_name_refuses() {
        assert_eq!(
            session_and_flags(&recipe("codex"), &argv(&format!("codex resume {ID} --sandbox danger"))),
            Err(Refusal::Flag("--sandbox".to_string())),
        );
        assert_eq!(
            session_and_flags(&recipe("vibe"), &argv(&format!("vibe --resume {ID} --auto-approve"))),
            Err(Refusal::Flag("--auto-approve".to_string())),
        );
        assert_eq!(
            session_and_flags(&recipe("crush"), &argv(&format!("crush --data-dir /d --session {ID}"))),
            Err(Refusal::Flag("--data-dir".to_string())),
        );
    }

    #[test]
    fn a_command_without_a_usable_session_refuses() {
        for line in [
            "codex resume".to_string(),
            "codex resume --no-daemon".to_string(),
            "pi --session /home/me/.pi/sessions/a.jsonl".to_string(),
            "crush".to_string(),
        ] {
            assert_eq!(
                session_and_flags(&recipe(&line[..line.find(' ').unwrap_or(line.len())]), &argv(&line)),
                Err(Refusal::NoSession),
                "{line}",
            );
        }
        assert_eq!(
            session_and_flags(&recipe("codex"), &argv(&format!("codex exec {ID}"))),
            Err(Refusal::Argument("exec".to_string())),
        );
        assert_eq!(
            session_and_flags(&recipe("crush"), &argv(&format!("crush --session {ID} --session {ID}"))),
            Err(Refusal::Flag("--session".to_string())),
        );
        assert_eq!(
            session_and_flags(&recipe("crush"), &argv(&format!("crush --session {ID} prompt"))),
            Err(Refusal::Argument("prompt".to_string())),
        );
    }

    #[test]
    fn a_reported_command_is_matched_by_the_program_it_runs() {
        assert_eq!(for_argv(&argv("/usr/local/bin/pi --session x")).map(|r| r.name), Some("pi"));
        assert!(for_argv(&argv("npm run dev")).is_none());
        assert!(for_argv(&[]).is_none());
    }
}
