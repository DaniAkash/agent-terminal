//! How an agent comes back.
//!
//! An agent is restarted, not restored: the process is gone and the only thing
//! left is the command line it was started with. Rebuilding a command from that
//! means deciding, flag by flag, what is safe to apply a second time, which is
//! agent knowledge and so lives in the registry beside the hook and OSC
//! signatures rather than in the code that spawns the shell.
//!
//! Nothing here runs anything. It answers one question: given what was
//! observed, what may come back.

/// What may happen to a flag the program was started with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlagPolicy {
    /// Comes back as it was, with its value.
    Keep,
    /// Was permitted at launch and must not be applied again, because the
    /// recipe supplies what it asked for. Stripped from the rebuilt command,
    /// not a reason to refuse it.
    Drop,
    /// Listed only to say that it refuses, for a flag whose absence from the
    /// table would otherwise read as an oversight.
    Refuse,
}

/// Where this agent keeps the session a tab was in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionSource {
    /// The agent has no session to find; it comes back at its own start.
    None,
    /// `$CLAUDE_CONFIG_DIR` or `~/.claude`, then `projects/<slugged cwd>/`,
    /// where each `.jsonl` is named after the session it holds.
    ClaudeProjectDir,
    /// The agent named it in the command it reported over OSC 7577.
    Reported,
}

/// Everything needed to turn an observed command line back into a runnable one.
#[derive(Debug)]
pub struct ResumeRecipe {
    /// Argv template. `SESSION` is substituted with the discovered id.
    pub template: &'static [&'static str],
    /// Every flag this agent is allowed to have been started with. A flag that
    /// is not here refuses the resume: an unread flag could have changed
    /// anything about the session, and a tab that comes back as a plain shell
    /// is a smaller surprise than one that comes back wrong.
    pub flags: &'static [(&'static str, FlagPolicy)],
    /// Subcommands that are never resumed.
    pub except: &'static [&'static str],
    /// Variables the program comes back with, each with the value the recorded
    /// program was started with.
    pub env_keep: &'static [&'static str],
    pub session: SessionSource,
}

/// Why a tab cannot come back as the program it was running.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// The record names no program.
    NoProgram,
    /// Nothing in the registry says how this agent comes back. Carries the
    /// agent id, which is the thing a reader would go looking for.
    NoRecipe(String),
    /// The record names a program the registry does not recognise at all, so
    /// there is no recipe to look for. Carries the program name, which is the
    /// whole of what was recorded for it.
    NoRule(String),
    /// The shell this tab starts has no clause for running a recorded
    /// program, so there is nothing to hand the command to.
    Shell(String),
    /// The directory the program was running in is gone. Not a fallback to
    /// the project root: for an agent whose session store is named after the
    /// directory, somewhere else is the wrong conversation rather than the
    /// right one in the wrong place.
    NoCwd(String),
    /// The first plain argument names something this agent never resumes.
    Subcommand(String),
    /// A flag the recipe can promise nothing about, whether it is absent from
    /// the table or listed as refusing.
    Flag(String),
    /// A plain argument after a user rule's command, which makes it a
    /// different command from the one the rule describes. Carries nothing,
    /// because the argument can be anything, a secret included, and the
    /// reason is written to disk.
    Argument,
    /// The recipe exists and the rules file turns it off. Carries its name.
    Disabled(String),
    /// The directory the program was recorded in is outside every directory
    /// its recipe is limited to. Carries that directory.
    Directory(String),
    /// The conversation the record names has since been deleted.
    NoSession,
    /// This agent reopens a conversation and the record names none. Guessing
    /// the newest one in the directory would hand two tabs in one directory
    /// each other's conversation.
    NoRecordedSession,
    /// Another tab recorded the same session and was running more recently, so
    /// that tab is the one that reopens it. Carries that tab's id.
    SessionTaken(String),
    /// The reason stored on a record whose command line was dropped when it
    /// was written, because its recipe refused the invocation.
    Recorded(String),
    /// The rebuilt command would not read back as the same command, so it is
    /// neither written down nor run.
    Unstable,
}

impl Refusal {
    /// What to tell someone looking at a tab that came back as a plain shell.
    /// A resume that silently does not happen reads as a bug in the resume.
    pub fn reason(&self) -> String {
        match self {
            Refusal::NoProgram => "nothing was recorded for this tab".to_string(),
            Refusal::NoRecipe(agent) => format!("{agent} doesn't support resuming yet"),
            Refusal::NoRule(program) => {
                format!("{program} can't be restarted automatically")
            }
            Refusal::Shell(shell) => format!("{shell} doesn't start a recorded program"),
            Refusal::NoCwd(cwd) => format!("the folder {cwd} no longer exists"),
            Refusal::Subcommand(name) => format!("{name} isn't a saved conversation"),
            Refusal::Flag(flag) => format!("{flag} can't be applied twice"),
            Refusal::Argument => "extra arguments would change the command".to_string(),
            Refusal::Disabled(name) => format!("resuming {name} is turned off in resume-rules.json"),
            Refusal::Directory(cwd) => {
                format!("{cwd} is outside the folders this program can resume in")
            }
            Refusal::NoSession => "the conversation this tab was in is gone".to_string(),
            Refusal::NoRecordedSession => "no conversation was recorded for this tab".to_string(),
            Refusal::SessionTaken(tab) => {
                format!("tab {tab} used this conversation more recently")
            }
            Refusal::Recorded(reason) => reason.clone(),
            Refusal::Unstable => "the command couldn't be rebuilt exactly".to_string(),
        }
    }
}

impl ResumeRecipe {
    /// What this recipe says about one flag name, by the name alone: `--model`
    /// and `--model=sonnet` are the same flag.
    pub fn policy(&self, flag: &str) -> Option<FlagPolicy> {
        self.flags
            .iter()
            .find(|(name, _)| *name == flag)
            .map(|(_, policy)| *policy)
    }
}

/// Where a recipe came from, which decides how much of a command line it may
/// bring back and whether to ask first.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    /// Compiled in for an agent the registry recognises.
    BuiltIn,
    /// Written by the user in the rules file.
    User,
}

/// What a record is judged by when its tab is restored, whether the recipe
/// was compiled in or written by the user. One type, so there is one trust
/// path for both.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recipe {
    /// An agent id for a built-in recipe, the rule's key for a user rule.
    pub name: String,
    pub origin: Origin,
    /// For a built-in, the argv template, with `SESSION` where the session id
    /// goes. For a user rule, the exact command prefix, which is also the
    /// start of what comes back.
    pub template: Vec<String>,
    pub flags: Vec<(String, FlagPolicy)>,
    pub except: Vec<String>,
    pub env_keep: Vec<String>,
    /// When not empty, the only directories, and the directories below them,
    /// the program may come back in.
    pub directories: Vec<String>,
    pub session: SessionSource,
    /// Ask in the pane before the program runs again.
    pub ask: bool,
}

impl Recipe {
    pub fn built_in(agent_id: &str, recipe: &ResumeRecipe) -> Self {
        Self {
            name: agent_id.to_string(),
            origin: Origin::BuiltIn,
            template: recipe.template.iter().map(|t| (*t).to_string()).collect(),
            flags: recipe.flags.iter().map(|(f, p)| ((*f).to_string(), *p)).collect(),
            except: recipe.except.iter().map(|e| (*e).to_string()).collect(),
            env_keep: recipe.env_keep.iter().map(|e| (*e).to_string()).collect(),
            directories: Vec::new(),
            session: recipe.session,
            // Restoring an agent reloads a conversation and waits at its
            // prompt, so there is nothing to confirm.
            ask: false,
        }
    }

    /// The recipe for an agent that reported its own command.
    pub fn reported(recipe: &super::reported::ReportedRecipe) -> Self {
        Self {
            name: recipe.name.to_string(),
            origin: Origin::BuiltIn,
            template: recipe.template.iter().map(|t| (*t).to_string()).collect(),
            flags: recipe.flags.iter().map(|(f, p)| ((*f).to_string(), *p)).collect(),
            except: Vec::new(),
            env_keep: recipe.env_keep.iter().map(|e| (*e).to_string()).collect(),
            directories: Vec::new(),
            session: SessionSource::Reported,
            ask: false,
        }
    }

    pub fn policy(&self, flag: &str) -> Option<FlagPolicy> {
        self.flags
            .iter()
            .find(|(name, _)| name == flag)
            .map(|(_, policy)| *policy)
    }

    /// The flags of an observed command line that may come back.
    pub fn rebuilt_flags(&self, argv: &[String]) -> Result<Vec<String>, Refusal> {
        if self.session == SessionSource::Reported {
            return super::reported::session_and_flags(self, argv).map(|(_, flags)| flags);
        }
        match self.origin {
            Origin::BuiltIn => resumable_flags(self, argv),
            Origin::User => rule_flags(self, argv),
        }
    }

    /// Whether `cwd` is somewhere this recipe may bring a program back.
    ///
    /// Both sides are resolved through their symlinks first, the same way
    /// the session slug is, so `/tmp` and `/private/tmp` are one place. A
    /// directory that cannot be resolved is compared as written, which can
    /// only make a match less likely.
    pub fn allows_directory(&self, cwd: &str) -> Result<(), Refusal> {
        if self.directories.is_empty() {
            return Ok(());
        }
        let here = canonical_path(cwd);
        if self
            .directories
            .iter()
            .any(|dir| here.starts_with(canonical_path(dir)))
        {
            Ok(())
        } else {
            Err(Refusal::Directory(cwd.to_string()))
        }
    }
}

fn canonical_path(path: &str) -> std::path::PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| std::path::PathBuf::from(path))
}

/// The two questions the flag filter asks of a recipe, answered the same way
/// by a compiled-in recipe and an owned one.
pub trait FlagTable {
    fn policy_of(&self, flag: &str) -> Option<FlagPolicy>;
    fn is_subcommand(&self, token: &str) -> bool;
}

impl FlagTable for ResumeRecipe {
    fn policy_of(&self, flag: &str) -> Option<FlagPolicy> {
        self.policy(flag)
    }
    fn is_subcommand(&self, token: &str) -> bool {
        self.except.contains(&token)
    }
}

impl FlagTable for Recipe {
    fn policy_of(&self, flag: &str) -> Option<FlagPolicy> {
        self.policy(flag)
    }
    fn is_subcommand(&self, token: &str) -> bool {
        self.except.iter().any(|e| e == token)
    }
}

/// True for a token that is a flag rather than an argument. A lone `-` is
/// conventionally stdin, and `--` is handled by the caller as a terminator.
fn is_flag(token: &str) -> bool {
    token.len() > 1 && token.starts_with('-')
}

/// The token after position `i`, when it reads as that flag's value.
///
/// The table carries no arity, so this is a guess, and it is made in the
/// direction that keeps `--model sonnet` working: anything that is not itself
/// a flag is taken as the value. The price is that a flag taking no value
/// swallows a plain argument that follows it, which costs an argument that was
/// never coming back anyway.
///
/// A subcommand is excluded only while no plain argument has been seen, which
/// is the only position a subcommand can be in. Excluding it everywhere would
/// strip the value off a kept flag whose value happens to spell one, and names
/// like `logs` and `import` are ordinary enough directories that the stripped
/// flag would then come back with its argument missing.
fn value_after<'a>(
    recipe: &impl FlagTable,
    argv: &'a [String],
    i: usize,
    seen_plain: bool,
) -> Option<&'a str> {
    let next = argv.get(i + 1)?.as_str();
    if next.starts_with('-') || (!seen_plain && recipe.is_subcommand(next)) {
        return None;
    }
    Some(next)
}

/// The flags of an observed command line that may come back, in the order they
/// were given, or why none of it can.
///
/// `argv[0]` is the program and is the template's business, not this one's.
/// Everything after a bare `--` is the program's own payload and is dropped
/// with it, as are plain arguments: a prompt belongs to the turn that was
/// already taken, and re-sending it would start the resumed session by asking
/// the same question twice.
pub fn resumable_flags(recipe: &impl FlagTable, argv: &[String]) -> Result<Vec<String>, Refusal> {
    if argv.is_empty() {
        return Err(Refusal::NoProgram);
    }

    let mut kept: Vec<String> = Vec::new();
    let mut seen_plain = false;
    let mut i = 1;

    while i < argv.len() {
        let token = argv[i].as_str();
        if token == "--" {
            break;
        }

        if !is_flag(token) {
            if !seen_plain {
                seen_plain = true;
                if recipe.is_subcommand(token) {
                    return Err(Refusal::Subcommand(token.to_string()));
                }
            }
            i += 1;
            continue;
        }

        let (name, inline_value) = match token.split_once('=') {
            Some((name, _)) => (name, true),
            None => (token, false),
        };
        let value = if inline_value {
            None
        } else {
            value_after(recipe, argv, i, seen_plain)
        };

        match recipe.policy_of(name) {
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

    Ok(kept)
}

/// The last path segment, for an `argv[0]` that was spelled as a full path.
pub fn program_name(token: &str) -> &str {
    token.rsplit('/').next().unwrap_or(token)
}

/// Whether `argv` starts with exactly `prefix`, `argv[0]` compared by its
/// last path segment and every other element literally.
pub fn starts_with_command(argv: &[String], prefix: &[String]) -> bool {
    let Some((head, rest)) = prefix.split_first() else {
        return false;
    };
    argv.len() >= prefix.len()
        && program_name(&argv[0]) == head.as_str()
        && argv[1..prefix.len()] == *rest
}

/// The flags after a user rule's command prefix that may come back.
///
/// Stricter than an agent's recipe, because a user rule can describe any
/// program: a plain argument after the prefix makes it a different command
/// rather than a prompt to drop, so a rule for `npm run dev` never brings back
/// `npm run dev migrate`, and an unlisted flag refuses exactly as it does for
/// an agent. A bare `--` is a flag like any other here, so it refuses unless
/// the rule lists it.
fn rule_flags(recipe: &Recipe, argv: &[String]) -> Result<Vec<String>, Refusal> {
    if argv.is_empty() {
        return Err(Refusal::NoProgram);
    }
    if !starts_with_command(argv, &recipe.template) {
        return Err(Refusal::NoRule(program_name(&argv[0]).to_string()));
    }
    let mut kept = Vec::new();
    let mut i = recipe.template.len();
    while i < argv.len() {
        let token = argv[i].as_str();
        if !is_flag(token) {
            return Err(Refusal::Argument);
        }
        let (name, inline_value) = match token.split_once('=') {
            Some((name, _)) => (name, true),
            None => (token, false),
        };
        let value = if inline_value {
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
    Ok(kept)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::by_id;

    fn argv(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_string).collect()
    }

    fn claude() -> &'static ResumeRecipe {
        by_id("claude-code")
            .expect("claude-code is registered")
            .resume
            .as_ref()
            .expect("claude-code has a recipe")
    }

    /// Each reason is the tail of a dim line in the terminal, which renders
    /// backticks as they are and has no use for a dash.
    #[test]
    fn every_reason_reads_as_a_plain_sentence() {
        let every = [
            Refusal::NoProgram,
            Refusal::NoRecipe("aider".into()),
            Refusal::NoRule("python".into()),
            Refusal::Shell("fish".into()),
            Refusal::NoCwd("/work/gone".into()),
            Refusal::Subcommand("mcp".into()),
            Refusal::Flag("-p".into()),
            Refusal::Argument,
            Refusal::Disabled("claude-code".into()),
            Refusal::Directory("/tmp".into()),
            Refusal::NoSession,
            Refusal::NoRecordedSession,
            Refusal::SessionTaken("p:b".into()),
            Refusal::Unstable,
        ];
        for refusal in every {
            let reason = refusal.reason();
            assert!(!reason.contains('`'), "{reason}");
            assert!(!reason.contains(['\u{2013}', '\u{2014}']), "{reason}");
        }
        assert_eq!(Refusal::NoRule("python".into()).reason(), "python can't be restarted automatically");
    }

    #[test]
    fn a_bare_program_brings_back_no_flags() {
        assert_eq!(resumable_flags(claude(), &argv("claude")), Ok(vec![]));
    }

    #[test]
    fn nothing_observed_is_nothing_to_resume() {
        assert_eq!(resumable_flags(claude(), &[]), Err(Refusal::NoProgram));
    }

    /// The point of `Drop`: the flag was fine to start with, so it does not
    /// refuse, and the recipe supplies the session itself, so it must not be
    /// applied again.
    #[test]
    fn a_dropped_flag_is_stripped_rather_than_refused() {
        for line in ["claude --continue", "claude -c", "claude --fork-session"] {
            assert_eq!(resumable_flags(claude(), &argv(line)), Ok(vec![]), "{line}");
        }
    }

    #[test]
    fn a_dropped_flag_takes_its_value_with_it() {
        for line in [
            "claude --resume 1a2b3c",
            "claude -r 1a2b3c",
            "claude --session-id 1a2b3c",
            "claude --session-id=1a2b3c",
            "claude --worktree fix-the-thing",
        ] {
            assert_eq!(resumable_flags(claude(), &argv(line)), Ok(vec![]), "{line}");
        }
    }

    #[test]
    fn a_kept_flag_comes_back_with_its_value_in_either_form() {
        assert_eq!(
            resumable_flags(claude(), &argv("claude --model sonnet")),
            Ok(vec!["--model".to_string(), "sonnet".to_string()]),
        );
        assert_eq!(
            resumable_flags(claude(), &argv("claude --model=sonnet")),
            Ok(vec!["--model=sonnet".to_string()]),
        );
    }

    #[test]
    fn kept_flags_keep_their_order_around_a_dropped_one() {
        assert_eq!(
            resumable_flags(
                claude(),
                &argv("claude --verbose --continue --model sonnet --ide"),
            ),
            Ok(vec![
                "--verbose".to_string(),
                "--model".to_string(),
                "sonnet".to_string(),
                "--ide".to_string(),
            ]),
        );
    }

    /// Asserted deliberately: this is the flag whose return silently re-grants
    /// a permission bypass, so it must never change by accident.
    #[test]
    fn a_permission_bypass_comes_back() {
        assert_eq!(
            resumable_flags(claude(), &argv("claude --dangerously-skip-permissions")),
            Ok(vec!["--dangerously-skip-permissions".to_string()]),
        );
    }

    /// Absence from the table is the refusal, which is why `--print` is in
    /// neither list: a one-shot run has no session to come back to.
    #[test]
    fn a_flag_the_table_does_not_name_refuses_the_resume() {
        assert_eq!(
            resumable_flags(claude(), &argv("claude -p hi")),
            Err(Refusal::Flag("-p".to_string())),
        );
        assert_eq!(
            resumable_flags(claude(), &argv("claude --print --output-format json")),
            Err(Refusal::Flag("--print".to_string())),
        );
        // A bundled short form is its own token and nothing names it.
        assert_eq!(
            resumable_flags(claude(), &argv("claude -cd")),
            Err(Refusal::Flag("-cd".to_string())),
        );
    }

    #[test]
    fn a_flag_listed_as_refusing_refuses() {
        static RECIPE: ResumeRecipe = ResumeRecipe {
            template: &["demo"],
            flags: &[("--keep", FlagPolicy::Keep), ("--no", FlagPolicy::Refuse)],
            except: &[],
            env_keep: &[],
            session: SessionSource::None,
        };
        assert_eq!(
            resumable_flags(&RECIPE, &argv("demo --keep --no")),
            Err(Refusal::Flag("--no".to_string())),
        );
    }

    /// Every command `claude --help` lists, aliases included. All of them run
    /// as a `claude` process and none of them is a conversation, so the list
    /// is the whole of it rather than the handful that look most like tools.
    #[test]
    fn a_subcommand_refuses_the_whole_resume() {
        let names = [
            "agents",
            "attach",
            "auth",
            "auto-mode",
            "doctor",
            "gateway",
            "import",
            "install",
            "kill",
            "logs",
            "mcp",
            "plugin",
            "plugins",
            "purge",
            "respawn",
            "rm",
            "setup-token",
            "stop",
            "ultrareview",
            "update",
            "upgrade",
        ];
        assert_eq!(claude().except, names, "the recipe lists exactly these");
        for name in names {
            assert_eq!(
                resumable_flags(claude(), &argv(&format!("claude {name}"))),
                Err(Refusal::Subcommand(name.to_string())),
                "{name}",
            );
        }
        assert_eq!(
            resumable_flags(claude(), &argv("claude agents list")),
            Err(Refusal::Subcommand("agents".to_string())),
        );
        // A subcommand with its own flags refuses on the subcommand, before
        // the flag it carries is read against a table that knows nothing
        // about it.
        assert_eq!(
            resumable_flags(claude(), &argv("claude plugin install foo")),
            Err(Refusal::Subcommand("plugin".to_string())),
        );
    }

    /// A subcommand name is only a subcommand in the one position it can be
    /// in. After a plain argument it is an ordinary word, and taking it for a
    /// subcommand there would strip the value off the flag it belongs to and
    /// rebuild that flag with its argument missing.
    #[test]
    fn a_subcommand_name_is_a_value_once_it_cannot_be_a_subcommand() {
        assert_eq!(
            resumable_flags(claude(), &argv("claude hello --add-dir logs")),
            Ok(vec!["--add-dir".to_string(), "logs".to_string()]),
        );
    }

    /// A flag that takes no value must not swallow the subcommand after it,
    /// which would hide the one token that refuses the resume.
    #[test]
    fn a_subcommand_is_never_read_as_a_flags_value() {
        assert_eq!(
            resumable_flags(claude(), &argv("claude --verbose mcp")),
            Err(Refusal::Subcommand("mcp".to_string())),
        );
    }

    /// `--agents` is a flag and `agents` is a subcommand. They are different
    /// tokens and must stay that way.
    #[test]
    fn the_flag_and_the_subcommand_of_the_same_name_do_not_collide() {
        assert_eq!(
            resumable_flags(claude(), &argv("claude --agents agents.json")),
            Ok(vec!["--agents".to_string(), "agents.json".to_string()]),
        );
    }

    #[test]
    fn a_prompt_does_not_come_back() {
        assert_eq!(
            resumable_flags(claude(), &argv("claude --verbose fix the failing test")),
            // "fix" is read as a value for a flag the table gives no arity
            // for; the rest are plain arguments and are dropped.
            Ok(vec!["--verbose".to_string(), "fix".to_string()]),
        );
        assert_eq!(resumable_flags(claude(), &argv("claude hello")), Ok(vec![]));
    }

    #[test]
    fn nothing_after_a_bare_dash_dash_comes_back() {
        assert_eq!(
            resumable_flags(claude(), &argv("claude --verbose -- --print --model opus")),
            Ok(vec!["--verbose".to_string()]),
        );
    }

    /// A flag cannot be in two minds about itself, and a short form that
    /// disagrees with its long form is the same bug wearing a different name.
    #[test]
    fn the_claude_table_names_each_flag_once() {
        let recipe = claude();
        let mut seen = std::collections::HashSet::new();
        for (name, _) in recipe.flags {
            assert!(seen.insert(*name), "{name} is listed twice");
            assert!(name.starts_with('-'), "{name} is not a flag");
        }
        assert_eq!(recipe.policy("--print"), None, "--print must stay unlisted");
        assert_eq!(recipe.policy("-p"), None, "-p must stay unlisted");
    }

    /// The template is what supplies the session, so every flag that would
    /// supply it again has to be dropped rather than kept.
    #[test]
    fn the_claude_template_resumes_and_the_session_flags_are_dropped() {
        let recipe = claude();
        assert_eq!(recipe.template, ["claude", "--resume", "SESSION"]);
        assert_eq!(recipe.session, SessionSource::ClaudeProjectDir);
        assert_eq!(recipe.env_keep, ["CLAUDE_CONFIG_DIR"]);
        for flag in ["--resume", "-r", "--continue", "-c", "--session-id"] {
            assert_eq!(recipe.policy(flag), Some(FlagPolicy::Drop), "{flag}");
        }
    }

    /// An agent has a recipe only where its own help or reference states how
    /// it comes back. The rest refuse by having nothing to say, which is the
    /// conservative default to widen from rather than the default to assume:
    /// a missing entry costs a plain shell, while an invented flag rebuilds a
    /// command that does something nobody asked for.
    #[test]
    fn an_agent_has_a_recipe_only_where_its_own_documentation_gave_one() {
        for id in ["claude-code", "codex", "kilo", "kimi"] {
            assert!(by_id(id).unwrap().resume.is_some(), "{id}");
        }
        for id in ["opencode", "amp", "mastracode"] {
            assert!(by_id(id).unwrap().resume.is_none(), "{id}");
        }
    }

    /// Every recipe has to be able to produce a command. A template naming a
    /// session for an agent with no way to find one would refuse on every
    /// tab, which reads as the resume being broken rather than as the recipe
    /// being wrong.
    #[test]
    fn every_recipe_can_fill_its_own_template() {
        for agent in crate::agents::AGENTS {
            let Some(recipe) = agent.resume.as_ref() else { continue };
            let names_a_session = recipe.template.contains(&"SESSION");
            assert_eq!(
                names_a_session,
                recipe.session != SessionSource::None,
                "{} names a session it cannot find, or finds one it never uses",
                agent.id,
            );
            assert_eq!(
                recipe.template.first().copied(),
                Some(agent.process_names[0]),
                "{} comes back as a different program",
                agent.id,
            );
        }
    }

    fn limited_to(directories: &[&str]) -> Recipe {
        let mut recipe = Recipe::built_in("claude-code", claude());
        recipe.directories = directories.iter().map(|d| (*d).to_string()).collect();
        recipe
    }

    #[test]
    fn a_recipe_with_no_directories_comes_back_anywhere() {
        assert_eq!(limited_to(&[]).allows_directory("/anywhere/at/all"), Ok(()));
    }

    #[test]
    fn a_limited_recipe_comes_back_in_its_directory_and_below_it_only() {
        let tmp = tempfile::tempdir().unwrap();
        let app = tmp.path().join("app");
        let nested = app.join("packages/web");
        let sibling = tmp.path().join("app-two");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::create_dir_all(&sibling).unwrap();
        let recipe = limited_to(&[app.to_str().unwrap()]);

        assert_eq!(recipe.allows_directory(app.to_str().unwrap()), Ok(()));
        assert_eq!(recipe.allows_directory(nested.to_str().unwrap()), Ok(()));
        // A shared name prefix is not a shared directory.
        let refusal = recipe.allows_directory(sibling.to_str().unwrap()).unwrap_err();
        assert_eq!(refusal, Refusal::Directory(sibling.to_str().unwrap().to_string()));
        assert!(refusal.reason().contains(sibling.to_str().unwrap()), "names the directory");
    }

    /// The limit and the record can spell one place two ways. On macOS that
    /// is `/tmp` against `/private/tmp`, which is the same directory.
    #[test]
    fn a_limit_matches_the_same_directory_through_a_symlink() {
        let tmp = tempfile::tempdir().unwrap();
        let real = tmp.path().join("real");
        std::fs::create_dir(&real).unwrap();
        let link = tmp.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();

        assert_eq!(limited_to(&[link.to_str().unwrap()]).allows_directory(real.to_str().unwrap()), Ok(()));
        assert_eq!(limited_to(&[real.to_str().unwrap()]).allows_directory(link.to_str().unwrap()), Ok(()));
    }

    fn user_rule(command: &[&str], flags: &[(&str, FlagPolicy)]) -> Recipe {
        Recipe {
            name: "npm-dev".to_string(),
            origin: Origin::User,
            template: command.iter().map(|c| (*c).to_string()).collect(),
            flags: flags.iter().map(|(f, p)| ((*f).to_string(), *p)).collect(),
            except: Vec::new(),
            env_keep: Vec::new(),
            directories: Vec::new(),
            session: SessionSource::None,
            ask: true,
        }
    }

    #[test]
    fn a_command_prefix_matches_exactly_and_by_program_name() {
        let prefix: Vec<String> = ["npm", "run", "dev"].iter().map(|s| s.to_string()).collect();
        assert!(starts_with_command(&argv("npm run dev"), &prefix));
        assert!(starts_with_command(&argv("/opt/homebrew/bin/npm run dev --port 3000"), &prefix));
        assert!(!starts_with_command(&argv("npm run migrate"), &prefix));
        assert!(!starts_with_command(&argv("npm run"), &prefix));
        assert!(!starts_with_command(&argv("pnpm run dev"), &prefix));
        assert!(!starts_with_command(&argv("npm run dev"), &[]));
    }

    /// No positional wildcard: anything plain after the prefix is another
    /// command, not an argument to drop.
    #[test]
    fn a_user_rule_refuses_a_plain_argument_after_its_command() {
        let rule = user_rule(&["npm", "run", "dev"], &[("--port", FlagPolicy::Keep)]);
        assert_eq!(
            rule.rebuilt_flags(&argv("npm run dev migrate")),
            Err(Refusal::Argument),
        );
        assert_eq!(
            rule.rebuilt_flags(&argv("npm run migrate")),
            Err(Refusal::NoRule("npm".to_string())),
        );
    }

    #[test]
    fn a_user_rule_applies_its_flag_policies() {
        let rule = user_rule(
            &["npm", "run", "dev"],
            &[("--port", FlagPolicy::Keep), ("--open", FlagPolicy::Drop), ("--prod", FlagPolicy::Refuse)],
        );
        assert_eq!(rule.rebuilt_flags(&argv("npm run dev")), Ok(vec![]));
        assert_eq!(
            rule.rebuilt_flags(&argv("npm run dev --port 3000 --open")),
            Ok(vec!["--port".to_string(), "3000".to_string()]),
        );
        assert_eq!(
            rule.rebuilt_flags(&argv("npm run dev --port=3000")),
            Ok(vec!["--port=3000".to_string()]),
        );
        assert_eq!(
            rule.rebuilt_flags(&argv("npm run dev --prod")),
            Err(Refusal::Flag("--prod".to_string())),
        );
        assert_eq!(
            rule.rebuilt_flags(&argv("npm run dev --host 0.0.0.0")),
            Err(Refusal::Flag("--host".to_string())),
        );
        assert_eq!(
            rule.rebuilt_flags(&argv("npm run dev -- --port 1")),
            Err(Refusal::Flag("--".to_string())),
        );
    }
}
