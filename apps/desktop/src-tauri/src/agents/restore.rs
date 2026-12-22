//! Turning one tab's record into the program that tab comes back as.
//!
//! The renderer notices that a tab with a record has been opened and hands
//! the records over; every decision about what may run is made here, where
//! the recipe, the session store and the filesystem all are. The renderer is
//! told only whether the tab resumed and, if it did not, why.
//!
//! Nothing here writes anything, and nothing here spawns. The answer is a
//! program or a refusal, and the caller does whichever of those two things it
//! turns out to be.

use std::path::PathBuf;

use serde::Deserialize;

use super::resume::{Origin, Recipe, Refusal, SessionSource};
use super::rules::RuleSet;
use super::session::{claim_session, claude_root_for, resolve_session, SessionClaim};
use crate::projects_cache::ResumeRecord;
use crate::resume_job::ResumeProgram;

/// One tab's record, as the renderer hands it over.
///
/// `tab_id` is the compound key a PTY is opened under, so the ids compared
/// here are the same ids the rest of the app uses for a tab.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabRecord {
    pub tab_id: String,
    pub record: ResumeRecord,
}

/// What a tab comes back as, and where.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Restore {
    pub program: ResumeProgram,
    /// The directory the program was recorded in, which is where it has to
    /// start again: for an agent whose session store is named after its
    /// working directory, coming back somewhere else writes the conversation
    /// somewhere else. Checked to still exist before it is handed over.
    pub cwd: String,
}

/// What the tab `tab_id` comes back as, or why it comes back as a shell.
///
/// `records` holds every record in the same project, this tab's included.
/// Two tabs in one project share a session store, so deciding which of them
/// reopens a conversation needs all of them: the pin taken while the agents
/// were running can only exclude what another tab claimed in the same run of
/// the app, and a record written in an earlier run is outside that.
pub fn plan(
    tab_id: &str,
    records: &[TabRecord],
    shell: &str,
    rules: &RuleSet,
) -> Result<Restore, Refusal> {
    plan_in(tab_id, records, shell, rules, &claude_root_for)
}

/// Whether a record names something that can be started again, which is the
/// one thing about it a client is told. The record is kept either way, so a
/// tab can say what it ran even where the answer is no. Asked of the rules as
/// last loaded, without waiting on the disk.
pub fn may_restart(record: &ResumeRecord) -> bool {
    record.refusal.is_none() && super::rules::snapshot().recipe_for(record).is_ok()
}

/// One directory, spelled the one way, so two tabs that reached the same place
/// through different symlinks are recognised as being in the same place.
fn canonical_key(cwd: &str) -> String {
    std::fs::canonicalize(cwd)
        .ok()
        .and_then(|p| p.to_str().map(str::to_string))
        .unwrap_or_else(|| cwd.to_string())
}

/// Each kept variable the record holds a value for, in the order the recipe
/// lists them. The values are the program's own, captured when it was
/// recorded. One the record does not hold is left out rather than taken from
/// this app's environment, which says nothing about the program, and rather
/// than exported empty, which would tell it something it was never told. A
/// name the recipe does not keep is never passed on, whatever the record says.
fn kept_environment(
    names: &[String],
    lookup: impl Fn(&str) -> Option<String>,
) -> Vec<(String, String)> {
    names
        .iter()
        .filter_map(|name| lookup(name).map(|value| (name.clone(), value)))
        .collect()
}

fn plan_in(
    tab_id: &str,
    records: &[TabRecord],
    shell: &str,
    rules: &RuleSet,
    claude_root: &dyn Fn(&ResumeRecord) -> Option<PathBuf>,
) -> Result<Restore, Refusal> {
    let ours = records
        .iter()
        .find(|entry| entry.tab_id == tab_id)
        .ok_or(Refusal::NoProgram)?;
    let record = &ours.record;

    if !crate::shell_integration::runs_recorded_program(shell) {
        return Err(Refusal::Shell(crate::shell_integration::shell_name(shell)));
    }

    // The command line of a refused invocation is never written, so the
    // reason stored in its place is the whole answer.
    if let Some(reason) = &record.refusal {
        return Err(Refusal::Recorded(reason.clone()));
    }

    let recipe: Recipe = rules.recipe_for(record)?;

    let cwd = crate::spawn_cwd::resolve_spawn_cwd(&[Some(record.cwd.as_str())])
        .filter(|resolved| *resolved == record.cwd)
        .ok_or_else(|| Refusal::NoCwd(record.cwd.clone()))?;

    recipe.allows_directory(&cwd)?;

    super::rules::rebuilt_command(&recipe, record)?;
    let flags = recipe.rebuilt_flags(&record.argv)?;

    let session = match recipe.session {
        // A user rule restarts a command, not a conversation, so there is no
        // last conversation for two tabs to be handed at once.
        SessionSource::None if recipe.origin == Origin::User => None,
        SessionSource::None => {
            // An agent with no session store to read is told to reopen the
            // most recent conversation where it is started, so the directory
            // is the conversation: two tabs that recorded the same agent in
            // the same directory would both be handed it, and nothing on the
            // agent's side can tell them apart. The more recently active one
            // takes it, exactly as it would for an agent whose session can be
            // named, and the other is told which tab took it.
            let resolved: Vec<(String, String, u64)> = records
                .iter()
                .filter(|entry| entry.record.agent_id == record.agent_id)
                .map(|entry| {
                    (
                        entry.tab_id.clone(),
                        canonical_key(&entry.record.cwd),
                        entry.record.recorded_at,
                    )
                })
                .collect();
            let claims: Vec<SessionClaim<'_>> = resolved
                .iter()
                .map(|(tab, place, at)| SessionClaim {
                    tab_id: tab,
                    session_id: place,
                    recorded_at: *at,
                })
                .collect();
            claim_session(tab_id, &claims)?;
            None
        }
        SessionSource::Reported => {
            let (session, _) = super::reported::session_and_flags(&recipe, &record.argv)?;
            // Two tabs that reported the same session would both reopen it,
            // so the one that was running more recently takes it.
            let resolved: Vec<(String, String, u64)> = records
                .iter()
                .filter(|entry| entry.record.is_reported())
                .filter(|entry| rules.recipe_for(&entry.record).is_ok_and(|r| r.name == recipe.name))
                .filter_map(|entry| {
                    super::reported::session_and_flags(&recipe, &entry.record.argv)
                        .ok()
                        .map(|(id, _)| (entry.tab_id.clone(), id, entry.record.recorded_at))
                })
                .collect();
            let claims: Vec<SessionClaim<'_>> = resolved
                .iter()
                .map(|(tab, id, at)| SessionClaim {
                    tab_id: tab,
                    session_id: id,
                    recorded_at: *at,
                })
                .collect();
            claim_session(tab_id, &claims)?;
            Some(session)
        }
        SessionSource::ClaudeProjectDir => {
            let pinned = record.session_id.as_deref().ok_or(Refusal::NoRecordedSession)?;
            let root = claude_root(record).ok_or(Refusal::NoSession)?;
            let session = resolve_session(&root, &cwd, pinned)?;
            // Only the tabs that keep their sessions in the same place can
            // be in the running for one of them. Another agent's record
            // names an id this store knows nothing about.
            let resolved: Vec<(String, String, u64)> = records
                .iter()
                .filter(|entry| entry.record.agent_id == record.agent_id)
                .filter(|entry| claude_root(&entry.record).as_ref() == Some(&root))
                .filter_map(|entry| {
                    let id = entry.record.session_id.as_deref()?;
                    resolve_session(&root, &entry.record.cwd, id)
                        .ok()
                        .map(|id| (entry.tab_id.clone(), id, entry.record.recorded_at))
                })
                .collect();
            let claims: Vec<SessionClaim<'_>> = resolved
                .iter()
                .map(|(tab, id, at)| SessionClaim {
                    tab_id: tab,
                    session_id: id,
                    recorded_at: *at,
                })
                .collect();
            claim_session(tab_id, &claims)?;
            Some(session)
        }
    };

    let mut argv: Vec<String> = Vec::with_capacity(recipe.template.len() + flags.len());
    for token in &recipe.template {
        if token == "SESSION" {
            argv.push(session.clone().ok_or(Refusal::NoSession)?);
        } else {
            argv.push(token.clone());
        }
    }
    argv.extend(flags);

    let env = kept_environment(&recipe.env_keep, |name| record.env.get(name).cloned());

    let ask = recipe.ask.then(|| crate::resume_job::shown(&argv));

    Ok(Restore { program: ResumeProgram { argv, env, ask }, cwd })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const ZSH: &str = "/bin/zsh";

    fn record(cwd: &str, argv: &[&str]) -> ResumeRecord {
        ResumeRecord {
            program: argv.first().copied().unwrap_or_default().to_string(),
            argv: argv.iter().map(|a| (*a).to_string()).collect(),
            cwd: cwd.to_string(),
            agent_id: Some("claude-code".to_string()),
            session_id: None,
            env: Default::default(),
            recorded_at: 1_765_000_000_000,
            source: None,
            refusal: None,
        }
    }

    /// What a tab running something the registry never recognised leaves
    /// behind: the program's name, where it was, and nothing else.
    fn program_record(cwd: &str, program: &str) -> ResumeRecord {
        ResumeRecord {
            program: program.to_string(),
            argv: Vec::new(),
            cwd: cwd.to_string(),
            agent_id: None,
            session_id: None,
            env: Default::default(),
            recorded_at: 1_765_000_000_000,
            source: None,
            refusal: None,
        }
    }

    fn at(root: &std::path::Path) -> impl Fn(&ResumeRecord) -> Option<PathBuf> + '_ {
        move |_| Some(root.to_path_buf())
    }

    fn entry(tab_id: &str, record: ResumeRecord) -> TabRecord {
        TabRecord { tab_id: tab_id.to_string(), record }
    }

    /// A project directory holding one transcript per session, under a config
    /// root of its own, plus the real working directory the record names.
    struct Store {
        _tmp: tempfile::TempDir,
        root: PathBuf,
        cwd: String,
    }

    fn store(sessions: &[&str]) -> Store {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("config");
        let cwd = tmp.path().join("work");
        std::fs::create_dir_all(&cwd).unwrap();
        let project = crate::agents::session::claude_project_dir(&root, cwd.to_str().unwrap());
        std::fs::create_dir_all(&project).unwrap();
        // Written oldest first and stamped, so "the newest" is the last one
        // named rather than whichever the filesystem happened to finish last.
        for (nth, id) in sessions.iter().enumerate() {
            let path = project.join(format!("{id}.jsonl"));
            std::fs::write(&path, b"{}\n").unwrap();
            let at = std::time::SystemTime::UNIX_EPOCH
                + std::time::Duration::from_secs(1_765_000_000 + nth as u64 * 60);
            std::fs::File::options()
                .write(true)
                .open(&path)
                .unwrap()
                .set_times(std::fs::FileTimes::new().set_modified(at))
                .unwrap();
        }
        Store {
            // The canonical path, because that is what the record would hold
            // and what the slug was built from.
            cwd: std::fs::canonicalize(&cwd).unwrap().to_str().unwrap().to_string(),
            root,
            _tmp: tmp,
        }
    }

    #[test]
    fn a_recorded_agent_comes_back_resuming_its_conversation() {
        let store = store(&["sess-1"]);
        let mut rec = record(&store.cwd, &["claude", "--model", "sonnet"]);
        rec.session_id = Some("sess-1".to_string());
        let restore =
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)).expect("a program");
        assert_eq!(
            restore.program.argv,
            ["claude", "--resume", "sess-1", "--model", "sonnet"],
        );
        assert_eq!(restore.cwd, store.cwd, "comes back where it was");
    }

    /// The second crash. A tab that already came back once was last seen
    /// running the command it came back as, so its record names the session it
    /// was reopening. The recipe supplies the session, so the one carried in
    /// the record is dropped rather than refused, and the tab comes back on
    /// whatever it was pinned to this time.
    #[test]
    fn a_tab_that_already_resumed_once_comes_back_again() {
        let store = store(&["first", "second"]);
        let mut rec = record(&store.cwd, &["claude", "--resume", "first"]);
        rec.session_id = Some("second".to_string());
        let restore =
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)).expect("a program");
        assert_eq!(restore.program.argv, ["claude", "--resume", "second"]);
    }

    #[test]
    fn a_tab_with_no_record_of_its_own_has_nothing_to_come_back_as() {
        let store = store(&["sess-1"]);
        let rec = record(&store.cwd, &["claude"]);
        assert_eq!(
            plan_in("p:a", &[entry("p:b", rec)], ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::NoProgram),
        );
    }

    /// The whole of fish's degradation: a plain shell in the last directory,
    /// with a reason, rather than a shell told to run something it has no
    /// clause for.
    #[test]
    fn a_shell_that_runs_no_recorded_program_refuses_before_anything_else() {
        let store = store(&["sess-1"]);
        let mut rec = record(&store.cwd, &["claude"]);
        rec.session_id = Some("sess-1".to_string());
        let refusal = plan_in(
            "p:a",
            &[entry("p:a", rec)],
            "/opt/homebrew/bin/fish",
            &RuleSet::default(),
            &at(&store.root),
        )
        .expect_err("fish does not resume");
        assert_eq!(refusal, Refusal::Shell("fish".to_string()));
        assert_eq!(refusal.reason(), "`fish` does not start a recorded program");
    }

    /// The point of keeping a record for every program: a tab that ran
    /// something nothing can restart still says what it ran, under its own
    /// name, instead of coming back as a shell that explains nothing.
    #[test]
    fn a_program_the_registry_never_recognised_refuses_by_its_own_name() {
        let store = store(&[]);
        let rec = program_record(&store.cwd, "npm");
        let refusal = plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root))
            .expect_err("nothing knows how to start npm again");
        assert_eq!(refusal, Refusal::NoRule("npm".to_string()));
        assert_eq!(
            refusal.reason(),
            "`npm` is not a program this can start again",
        );
    }

    /// A program with no recipe is refused before the session store or the
    /// filesystem is consulted, so a record naming one is answered the same
    /// way wherever it was written.
    #[test]
    fn a_program_with_no_recipe_is_refused_without_a_session_lookup() {
        let store = store(&["sess-1"]);
        let gone = format!("{}/was-here", store.cwd);
        let rec = program_record(&gone, "vite");
        assert_eq!(
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::NoRule("vite".to_string())),
        );
    }

    /// Two tabs that each ran an unrecognised program share no session and
    /// must not be read as having claimed each other's: both are refused on
    /// their own program, neither on the other.
    #[test]
    fn two_tabs_running_unrecognised_programs_are_each_refused_on_their_own() {
        let store = store(&[]);
        let ours = program_record(&store.cwd, "npm");
        let mut theirs = program_record(&store.cwd, "vite");
        theirs.recorded_at += 5_000;
        let records = [entry("p:a", ours), entry("p:b", theirs)];
        assert_eq!(
            plan_in("p:a", &records, ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::NoRule("npm".to_string())),
        );
        assert_eq!(
            plan_in("p:b", &records, ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::NoRule("vite".to_string())),
        );
    }

    #[test]
    fn an_agent_with_no_recipe_refuses_by_name() {
        let store = store(&["sess-1"]);
        let mut rec = record(&store.cwd, &["opencode"]);
        rec.agent_id = Some("opencode".to_string());
        assert_eq!(
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::NoRecipe("opencode".to_string())),
        );
    }

    /// Two tabs that ran the same agent in the same directory would both be
    /// told to reopen the most recent conversation there, which is one
    /// conversation. The backstop that settles that for a named session has
    /// to settle it here too, where there is no id to compare.
    #[test]
    fn two_tabs_told_to_reopen_the_same_last_conversation_leave_one_resuming() {
        let store = store(&[]);
        let mut older = record(&store.cwd, &["codex"]);
        older.agent_id = Some("codex".to_string());
        let mut newer = older.clone();
        newer.recorded_at += 5_000;
        let records = [entry("p:a", older), entry("p:b", newer)];

        assert!(plan_in("p:b", &records, ZSH, &RuleSet::default(), &at(&store.root)).is_ok());
        assert_eq!(
            plan_in("p:a", &records, ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::SessionTaken("p:b".to_string())),
        );
    }

    /// The directory is what these agents answer by, so two tabs in different
    /// directories are in different conversations and both come back.
    #[test]
    fn two_tabs_in_different_directories_both_reopen_their_own() {
        let store = store(&[]);
        let other = format!("{}/nested", store.cwd);
        std::fs::create_dir_all(&other).unwrap();
        let mut ours = record(&store.cwd, &["codex"]);
        ours.agent_id = Some("codex".to_string());
        let mut theirs = record(&other, &["codex"]);
        theirs.agent_id = Some("codex".to_string());
        theirs.recorded_at += 5_000;
        let records = [entry("p:a", ours), entry("p:b", theirs)];

        assert_eq!(
            plan_in("p:a", &records, ZSH, &RuleSet::default(), &at(&store.root)).map(|r| r.cwd),
            Ok(store.cwd.clone()),
        );
        assert_eq!(
            plan_in("p:b", &records, ZSH, &RuleSet::default(), &at(&store.root)).map(|r| r.cwd),
            Ok(other),
        );
    }

    /// An agent that asks itself which conversation to reopen needs no
    /// session store read on this side, so the plan is the template plus
    /// whatever flags survived, in the directory the record names.
    #[test]
    fn an_agent_that_finds_its_own_conversation_needs_no_session_lookup() {
        let store = store(&[]);
        let mut rec = record(&store.cwd, &["codex", "--model", "gpt-5"]);
        rec.agent_id = Some("codex".to_string());
        let restore =
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)).expect("a program");
        assert_eq!(
            restore.program.argv,
            ["codex", "resume", "--last", "--model", "gpt-5"],
        );
        assert_eq!(restore.cwd, store.cwd);
    }

    /// A directory that is gone is a refusal rather than a fallback to the
    /// project root: the session store is named after the directory, so
    /// resuming elsewhere resumes the wrong conversation.
    #[test]
    fn a_directory_that_is_gone_refuses_instead_of_falling_back() {
        let store = store(&["sess-1"]);
        let gone = format!("{}/was-here", store.cwd);
        let mut rec = record(&gone, &["claude"]);
        rec.session_id = Some("sess-1".to_string());
        assert_eq!(
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::NoCwd(gone)),
        );
    }

    #[test]
    fn a_flag_the_recipe_cannot_promise_anything_about_refuses() {
        let store = store(&["sess-1"]);
        let mut rec = record(&store.cwd, &["claude", "-p", "hi"]);
        rec.session_id = Some("sess-1".to_string());
        assert_eq!(
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::Flag("-p".to_string())),
        );
    }

    /// The backstop the pin cannot be: both records were written in an
    /// earlier run of the app, so nothing excluded either of them at the time.
    #[test]
    fn two_tabs_holding_one_conversation_leave_exactly_one_resuming() {
        let store = store(&["shared"]);
        let mut older = record(&store.cwd, &["claude"]);
        older.session_id = Some("shared".to_string());
        let mut newer = older.clone();
        newer.recorded_at += 5_000;
        let records = [entry("p:a", older), entry("p:b", newer)];

        assert!(plan_in("p:b", &records, ZSH, &RuleSet::default(), &at(&store.root)).is_ok());
        assert_eq!(
            plan_in("p:a", &records, ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::SessionTaken("p:b".to_string())),
        );
    }

    /// Two tabs in the same project that were in different conversations both
    /// come back: sharing a project directory is not sharing a session.
    #[test]
    fn two_tabs_in_different_conversations_both_come_back() {
        let store = store(&["one", "two"]);
        let mut first = record(&store.cwd, &["claude"]);
        first.session_id = Some("one".to_string());
        let mut second = record(&store.cwd, &["claude"]);
        second.session_id = Some("two".to_string());
        let records = [entry("p:a", first), entry("p:b", second)];

        for (tab, session) in [("p:a", "one"), ("p:b", "two")] {
            let restore = plan_in(tab, &records, ZSH, &RuleSet::default(), &at(&store.root)).expect("a program");
            assert_eq!(restore.program.argv, ["claude", "--resume", session]);
        }
    }

    /// A tab running something else keeps its sessions somewhere else, so it
    /// is not in the running for this one.
    #[test]
    fn a_tab_running_another_agent_does_not_take_the_conversation() {
        let store = store(&["only"]);
        let mut ours = record(&store.cwd, &["claude"]);
        ours.session_id = Some("only".to_string());
        let mut theirs = record(&store.cwd, &["codex"]);
        theirs.agent_id = Some("codex".to_string());
        theirs.recorded_at += 5_000;
        let records = [entry("p:a", ours), entry("p:b", theirs)];

        let restore = plan_in("p:a", &records, ZSH, &RuleSet::default(), &at(&store.root)).expect("a program");
        assert_eq!(restore.program.argv, ["claude", "--resume", "only"]);
    }

    #[test]
    fn a_conversation_that_is_gone_refuses() {
        let store = store(&["still-here"]);
        let mut rec = record(&store.cwd, &["claude"]);
        rec.session_id = Some("deleted".to_string());
        assert_eq!(
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::NoSession),
        );
    }

    /// The newest conversation in the directory is whichever was had there
    /// last, which with two agents in one directory is the other tab's. A
    /// record that names none refuses rather than guess, however many
    /// conversations the directory holds.
    #[test]
    fn a_record_that_names_no_conversation_refuses_rather_than_guess() {
        for sessions in [&["older", "newest"][..], &["only"][..]] {
            let store = store(sessions);
            let rec = record(&store.cwd, &["claude"]);
            assert_eq!(
                plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)),
                Err(Refusal::NoRecordedSession),
            );
        }
        assert_eq!(Refusal::NoRecordedSession.reason(), "no conversation was recorded for this tab");
    }

    /// And a neighbour that names none is not in the running for anyone's.
    #[test]
    fn a_neighbour_that_names_no_conversation_takes_nothing() {
        let store = store(&["ours", "newer"]);
        let mut ours = record(&store.cwd, &["claude"]);
        ours.session_id = Some("ours".to_string());
        let mut theirs = record(&store.cwd, &["claude"]);
        theirs.recorded_at += 5_000;
        let records = [entry("p:a", ours), entry("p:b", theirs)];
        let restore = plan_in("p:a", &records, ZSH, &RuleSet::default(), &at(&store.root)).expect("a program");
        assert_eq!(restore.program.argv, ["claude", "--resume", "ours"]);
        assert_eq!(
            plan_in("p:b", &records, ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::NoRecordedSession),
        );
    }

    /// The value comes from the record, which is what the program was
    /// started with, and never from this app's own environment, which is
    /// usually the Dock's.
    #[test]
    fn a_kept_variable_comes_back_with_the_programs_own_value() {
        let store = store(&["sess-1"]);
        let mut rec = record(&store.cwd, &["claude"]);
        rec.session_id = Some("sess-1".to_string());
        rec.env.insert("CLAUDE_CONFIG_DIR".to_string(), "/profiles/work".to_string());
        // A name the recipe does not keep, which a record must never pass on.
        rec.env.insert("API_TOKEN".to_string(), "not kept".to_string());
        // The suite runs on one thread, so a variable set for the length of
        // one call is nobody else's.
        std::env::set_var("CLAUDE_CONFIG_DIR", "/the/apps/own");
        let restore =
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)).expect("a program");
        std::env::remove_var("CLAUDE_CONFIG_DIR");
        assert_eq!(
            restore.program.env,
            [("CLAUDE_CONFIG_DIR".to_string(), "/profiles/work".to_string())],
        );
    }

    #[test]
    fn a_kept_variable_the_record_does_not_hold_is_left_out() {
        let store = store(&["sess-1"]);
        let mut rec = record(&store.cwd, &["claude"]);
        rec.session_id = Some("sess-1".to_string());
        std::env::set_var("CLAUDE_CONFIG_DIR", "/the/apps/own");
        let restore =
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)).expect("a program");
        std::env::remove_var("CLAUDE_CONFIG_DIR");
        assert!(restore.program.env.is_empty(), "{:?}", restore.program.env);
    }

    /// A tab whose agent kept its sessions under its own config root is looked
    /// up there, not under the default one.
    #[test]
    fn the_session_is_found_under_the_agents_own_config_root() {
        let store = store(&["in-the-work-profile"]);
        let mut rec = record(&store.cwd, &["claude"]);
        rec.session_id = Some("in-the-work-profile".to_string());
        rec.env.insert("CLAUDE_CONFIG_DIR".to_string(), store.root.to_str().unwrap().to_string());
        let restore = plan_in("p:a", &[entry("p:a", rec.clone())], ZSH, &RuleSet::default(), &claude_root_for)
            .expect("found where the agent said it keeps them");
        assert_eq!(restore.program.argv, ["claude", "--resume", "in-the-work-profile"]);

        let elsewhere = tempfile::tempdir().unwrap();
        rec.env.insert(
            "CLAUDE_CONFIG_DIR".to_string(),
            elsewhere.path().to_str().unwrap().to_string(),
        );
        assert_eq!(
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &claude_root_for),
            Err(Refusal::NoSession),
            "another root holds no such conversation",
        );
    }

    #[test]
    fn every_kept_variable_that_is_set_comes_back_in_order() {
        let set = |name: &str| match name {
            "FIRST" => Some("one".to_string()),
            "THIRD" => Some("three words".to_string()),
            _ => None,
        };
        assert_eq!(
            kept_environment(&["FIRST".into(), "UNSET".into(), "THIRD".into()], set),
            [
                ("FIRST".to_string(), "one".to_string()),
                ("THIRD".to_string(), "three words".to_string()),
            ],
        );
        assert!(kept_environment(&[], set).is_empty());
    }

    fn npm_rules(directory: &str) -> RuleSet {
        crate::agents::rules::parse(&format!(
            r#"{{ "rules": {{ "npm-dev": {{
                "command": ["npm", "run", "dev"],
                "flags": {{ "--port": "keep" }},
                "directories": ["{directory}"],
                "env": ["NODE_ENV"]
            }} }} }}"#
        ))
    }

    fn npm_record(cwd: &str, line: &str) -> ResumeRecord {
        let mut rec = program_record(cwd, "npm");
        rec.argv = line.split_whitespace().map(str::to_string).collect();
        rec
    }

    #[test]
    fn a_program_a_user_rule_trusts_comes_back_as_its_command() {
        let store = store(&[]);
        let rules = npm_rules(&store.cwd);
        let mut rec = npm_record(&store.cwd, "/usr/local/bin/npm run dev --port 3000");
        rec.env.insert("NODE_ENV".to_string(), "development".to_string());
        let restore = plan_in("p:a", &[entry("p:a", rec)], ZSH, &rules, &at(&store.root))
            .expect("the rule trusts it");
        assert_eq!(restore.program.argv, ["npm", "run", "dev", "--port", "3000"]);
        assert_eq!(restore.program.env, [("NODE_ENV".to_string(), "development".to_string())]);
        assert_eq!(restore.cwd, store.cwd);
    }

    #[test]
    fn a_command_the_rule_does_not_describe_is_refused() {
        let store = store(&[]);
        let rules = npm_rules(&store.cwd);
        assert_eq!(
            plan_in("p:a", &[entry("p:a", npm_record(&store.cwd, "npm run migrate"))], ZSH, &rules, &at(&store.root)),
            Err(Refusal::NoRule("npm".to_string())),
        );
        assert_eq!(
            plan_in("p:a", &[entry("p:a", npm_record(&store.cwd, "npm run dev --host x"))], ZSH, &rules, &at(&store.root)),
            Err(Refusal::Flag("--host".to_string())),
        );
    }

    /// A rule that does not detect brings back what a program reported, and
    /// only that: the same command line found by the scan stays a shell.
    /// Each element comes back as one argument, spaces and all.
    #[test]
    fn a_reported_program_comes_back_through_a_rule_that_does_not_detect() {
        let store = store(&[]);
        let rules = crate::agents::rules::parse(
            r#"{ "rules": { "nvim": { "command": ["nvim"], "detect": false, "flags": { "-S": "keep" } } } }"#,
        );
        let mut rec = program_record(&store.cwd, "nvim");
        rec.argv = vec!["/opt/bin/nvim".to_string(), "-S".to_string(), "/state/a session.vim".to_string()];
        rec.source = Some(crate::projects_cache::RecordSource::Reported);
        let restore = plan_in("p:a", &[entry("p:a", rec.clone())], ZSH, &rules, &at(&store.root))
            .expect("the rule trusts a reported nvim");
        assert_eq!(restore.program.argv, ["nvim", "-S", "/state/a session.vim"]);
        assert!(restore.program.ask.is_some(), "a user rule asks first");

        rec.source = None;
        assert_eq!(
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &rules, &at(&store.root)),
            Err(Refusal::NoRule("nvim".to_string())),
        );
    }

    const CODEX_ID: &str = "019b0000-0000-7000-8000-000000000000";

    fn reported(cwd: &str, line: &str) -> ResumeRecord {
        let mut rec = program_record(cwd, line.split_whitespace().next().unwrap().rsplit('/').next().unwrap());
        rec.argv = line.split_whitespace().map(str::to_string).collect();
        rec.agent_id = crate::agents::by_process_name(&rec.program).map(|p| p.id.to_string());
        rec.source = Some(crate::projects_cache::RecordSource::Reported);
        rec
    }

    /// The gap this closes: codex found by the scan reopens whatever was
    /// newest in its directory, and codex that reported comes back in the
    /// exact conversation, by name on `PATH` rather than at the path of the
    /// build that reported it.
    #[test]
    fn codex_that_reported_comes_back_in_its_own_session() {
        let store = store(&[]);
        let line = format!("/opt/codex/0.177.4/bin/codex resume {CODEX_ID} --no-daemon");
        let restore = plan_in("p:a", &[entry("p:a", reported(&store.cwd, &line))], ZSH, &RuleSet::default(), &at(&store.root))
            .expect("codex reported itself");
        assert_eq!(restore.program.argv, ["codex", "resume", CODEX_ID, "--no-daemon"]);
        assert_eq!(restore.program.ask, None, "an agent never asks");

        let mut scanned = reported(&store.cwd, "codex");
        scanned.source = None;
        let restore = plan_in("p:a", &[entry("p:a", scanned)], ZSH, &RuleSet::default(), &at(&store.root))
            .expect("the scan recipe still applies");
        assert_eq!(restore.program.argv, ["codex", "resume", "--last"]);
    }

    #[test]
    fn an_agent_outside_the_registry_comes_back_from_its_report() {
        let store = store(&[]);
        let rec = reported(&store.cwd, &format!("crush --session {CODEX_ID}"));
        assert_eq!(rec.agent_id, None);
        let restore = plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)).unwrap();
        assert_eq!(restore.program.argv, ["crush", "--session", CODEX_ID]);
    }

    #[test]
    fn two_tabs_that_reported_one_session_do_not_both_reopen_it() {
        let store = store(&[]);
        let line = format!("codex resume {CODEX_ID}");
        let mut older = reported(&store.cwd, &line);
        older.recorded_at -= 1000;
        let records = [entry("p:a", older), entry("p:b", reported(&store.cwd, &line))];
        assert!(plan_in("p:b", &records, ZSH, &RuleSet::default(), &at(&store.root)).is_ok());
        assert_eq!(
            plan_in("p:a", &records, ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::SessionTaken("p:b".to_string())),
        );
    }

    const CLAUDE_A: &str = "6444a465-890d-40d5-8259-5246ac9a2d31";
    const CLAUDE_B: &str = "7a1c0000-0000-4000-8000-00000000000b";

    /// What a hook that reports for Claude Code leaves behind: the reported
    /// command, and the session the record was given for it.
    fn reported_claude(cwd: &str, line: &str, session: Option<&str>) -> ResumeRecord {
        let mut rec = reported(cwd, line);
        rec.session_id = session.map(str::to_string);
        rec
    }

    #[test]
    fn claude_code_reported_by_a_hook_comes_back_in_its_own_session() {
        let store = store(&[CLAUDE_A, "newer"]);
        let rec = reported_claude(&store.cwd, &format!("claude --resume {CLAUDE_A}"), Some(CLAUDE_A));
        assert_eq!(rec.agent_id.as_deref(), Some("claude-code"));
        let restore = plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root))
            .expect("a reported Claude Code tab");
        assert_eq!(restore.program.argv, ["claude", "--resume", CLAUDE_A]);
        assert_eq!(restore.program.ask, None);
    }

    /// The swap this closes: two reported tabs in one directory, the second
    /// conversation newer, each come back in their own.
    #[test]
    fn two_reported_claude_code_tabs_in_one_directory_each_come_back_in_their_own() {
        let store = store(&[CLAUDE_A, CLAUDE_B]);
        let mut a = reported_claude(&store.cwd, &format!("claude --resume {CLAUDE_A}"), Some(CLAUDE_A));
        a.recorded_at += 9_000;
        let b = reported_claude(&store.cwd, &format!("claude --resume {CLAUDE_B}"), Some(CLAUDE_B));
        let records = [entry("p:a", a), entry("p:b", b)];
        for (tab, id) in [("p:a", CLAUDE_A), ("p:b", CLAUDE_B)] {
            let restore = plan_in(tab, &records, ZSH, &RuleSet::default(), &at(&store.root)).expect(tab);
            assert_eq!(restore.program.argv, ["claude", "--resume", id], "{tab}");
        }
    }

    /// The record's session is the one that comes back. Where the scan's pin
    /// and the report disagreed the record holds the pin, and the reported
    /// `--resume` is dropped like any other.
    #[test]
    fn the_recorded_session_wins_over_the_one_in_the_reported_command() {
        let store = store(&[CLAUDE_A, CLAUDE_B]);
        let rec = reported_claude(&store.cwd, &format!("claude --resume {CLAUDE_A}"), Some(CLAUDE_B));
        let restore = plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)).unwrap();
        assert_eq!(restore.program.argv, ["claude", "--resume", CLAUDE_B]);
    }

    #[test]
    fn a_reported_claude_code_record_with_no_session_refuses_rather_than_guess() {
        let store = store(&[CLAUDE_A]);
        let rec = reported_claude(&store.cwd, "claude", None);
        assert_eq!(
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)),
            Err(Refusal::NoRecordedSession),
        );
    }

    /// One name turns off both ways codex comes back, and a reported agent
    /// can be turned off like any built-in.
    #[test]
    fn a_reported_built_in_is_turned_off_by_its_name() {
        let store = store(&[]);
        let off = crate::agents::rules::parse(r#"{ "rules": { "codex": false, "crush": false } }"#);
        assert_eq!(off.errors, Vec::<String>::new());
        let codex = reported(&store.cwd, &format!("codex resume {CODEX_ID}"));
        assert_eq!(
            plan_in("p:a", &[entry("p:a", codex)], ZSH, &off, &at(&store.root)),
            Err(Refusal::Disabled("codex".to_string())),
        );
        let crush = reported(&store.cwd, &format!("crush --session {CODEX_ID}"));
        assert_eq!(
            plan_in("p:a", &[entry("p:a", crush)], ZSH, &off, &at(&store.root)),
            Err(Refusal::Disabled("crush".to_string())),
        );
        let redefined = crate::agents::rules::parse(r#"{ "rules": { "pi": { "command": ["pi"] } } }"#);
        assert_eq!(redefined.errors.len(), 1, "a reported built-in cannot be redefined as a user rule");
    }

    #[test]
    fn a_rule_limited_to_a_directory_refuses_outside_it() {
        let store = store(&[]);
        let elsewhere = tempfile::tempdir().unwrap();
        let rules = npm_rules(elsewhere.path().to_str().unwrap());
        let refusal = plan_in(
            "p:a",
            &[entry("p:a", npm_record(&store.cwd, "npm run dev"))],
            ZSH,
            &rules,
            &at(&store.root),
        )
        .expect_err("outside the rule's directory");
        assert_eq!(refusal, Refusal::Directory(store.cwd.clone()));
        assert!(refusal.reason().contains(&store.cwd));
    }

    /// Two tabs running the same trusted command are two commands, not two
    /// claims on one conversation, so both come back.
    #[test]
    fn two_tabs_running_one_user_rule_both_come_back() {
        let store = store(&[]);
        let rules = npm_rules(&store.cwd);
        let mut second = npm_record(&store.cwd, "npm run dev");
        second.recorded_at += 5_000;
        let records = [entry("p:a", npm_record(&store.cwd, "npm run dev")), entry("p:b", second)];
        assert!(plan_in("p:a", &records, ZSH, &rules, &at(&store.root)).is_ok());
        assert!(plan_in("p:b", &records, ZSH, &rules, &at(&store.root)).is_ok());
    }

    #[test]
    fn a_built_in_the_rules_turn_off_is_refused_by_name() {
        let store = store(&["sess-1"]);
        let mut rec = record(&store.cwd, &["claude"]);
        rec.session_id = Some("sess-1".to_string());
        let rules = crate::agents::rules::parse(r#"{ "defaults": false }"#);
        let refusal = plan_in("p:a", &[entry("p:a", rec)], ZSH, &rules, &at(&store.root)).unwrap_err();
        assert_eq!(refusal, Refusal::Disabled("claude-code".to_string()));
        assert_eq!(refusal.reason(), "`claude-code` is turned off in resume-rules.json");
    }

    /// A user rule could start a server or a build, so it asks first unless
    /// it says otherwise. An agent's recipe reloads a conversation and never
    /// asks.
    #[test]
    fn only_a_user_rule_asks_before_its_program_runs() {
        let store = store(&["sess-1"]);
        let rules = npm_rules(&store.cwd);
        let restore = plan_in(
            "p:a",
            &[entry("p:a", npm_record(&store.cwd, "npm run dev --port 3000"))],
            ZSH,
            &rules,
            &at(&store.root),
        )
        .unwrap();
        assert_eq!(restore.program.ask.as_deref(), Some("npm run dev --port 3000"));

        let quiet = crate::agents::rules::parse(r#"{ "rules": { "q": { "command": ["npm", "run", "dev"], "ask": false } } }"#);
        let restore = plan_in(
            "p:a",
            &[entry("p:a", npm_record(&store.cwd, "npm run dev"))],
            ZSH,
            &quiet,
            &at(&store.root),
        )
        .unwrap();
        assert_eq!(restore.program.ask, None);

        let mut rec = record(&store.cwd, &["claude"]);
        rec.session_id = Some("sess-1".to_string());
        let restore =
            plan_in("p:a", &[entry("p:a", rec)], ZSH, &RuleSet::default(), &at(&store.root)).unwrap();
        assert_eq!(restore.program.ask, None);
    }

    /// A record as `save_projects` writes it.
    fn written(rules: &RuleSet, rec: &ResumeRecord) -> ResumeRecord {
        let mut value = serde_json::to_value(rec).unwrap();
        rules.redact(value.as_object_mut().unwrap());
        serde_json::from_value(value).unwrap()
    }

    /// Every way a tab comes back, and the two ways it is refused that the
    /// writer now records, give the same answer from what is on disk as from
    /// what was observed, every record in the project written alike.
    #[test]
    fn every_restore_comes_back_the_same_from_what_is_written() {
        let store = store(&["first", "second", CLAUDE_A, CLAUDE_B]);
        let npm = npm_rules(&store.cwd);
        let default = RuleSet::default();
        let nvim = crate::agents::rules::parse(
            r#"{ "rules": { "nvim": { "command": ["nvim"], "detect": false, "flags": { "-S": "keep" } } } }"#,
        );

        let claude = |argv: &[&str], session: Option<&str>| {
            let mut rec = record(&store.cwd, argv);
            rec.session_id = session.map(str::to_string);
            rec.env.insert("CLAUDE_CONFIG_DIR".to_string(), "/p".to_string());
            rec
        };
        let agent = |argv: &[&str], id: &str| {
            let mut rec = record(&store.cwd, argv);
            rec.agent_id = Some(id.to_string());
            rec
        };
        let mut npm_dev = npm_record(&store.cwd, "/usr/local/bin/npm run dev --port 3000");
        npm_dev.env.insert("NODE_ENV".to_string(), "development".to_string());
        npm_dev.env.insert("API_TOKEN".to_string(), "not kept".to_string());
        let mut nvim_rec = program_record(&store.cwd, "nvim");
        nvim_rec.argv = vec!["/opt/bin/nvim".to_string(), "-S".to_string(), "/state/a session.vim".to_string()];
        nvim_rec.source = Some(crate::projects_cache::RecordSource::Reported);
        let mut older_a = reported_claude(&store.cwd, &format!("claude --resume {CLAUDE_A}"), Some(CLAUDE_A));
        older_a.recorded_at -= 9_000;

        type Case<'a> = (Vec<TabRecord>, &'a RuleSet, Result<Vec<&'a str>, Refusal>);
        let cases: Vec<Case<'_>> = vec![
            (
                vec![entry("p:a", claude(&["claude", "--model", "sonnet", "fix", "the", "test"], Some("first")))],
                &default,
                Ok(vec!["claude", "--resume", "first", "--model", "sonnet"]),
            ),
            (
                vec![entry("p:a", claude(&["claude", "--resume", "first"], Some("second")))],
                &default,
                Ok(vec!["claude", "--resume", "second"]),
            ),
            (
                vec![entry("p:a", claude(&["claude", "-p", "hi"], Some("first")))],
                &default,
                Err(Refusal::Flag("-p".to_string())),
            ),
            (
                vec![entry("p:a", reported(&store.cwd, &format!("/opt/codex/0.177.4/bin/codex resume {CODEX_ID} --no-daemon")))],
                &default,
                Ok(vec!["codex", "resume", CODEX_ID, "--no-daemon"]),
            ),
            (vec![entry("p:a", agent(&["codex", "do", "it"], "codex"))], &default, Ok(vec!["codex", "resume", "--last"])),
            (vec![entry("p:a", agent(&["kilo"], "kilo"))], &default, Ok(vec!["kilo", "--continue"])),
            (vec![entry("p:a", agent(&["kimi", "-c"], "kimi"))], &default, Ok(vec!["kimi", "--continue"])),
            (
                vec![entry("p:a", reported(&store.cwd, &format!("crush --session={CODEX_ID}")))],
                &default,
                Ok(vec!["crush", "--session", CODEX_ID]),
            ),
            (
                vec![
                    entry("p:a", older_a),
                    entry("p:b", reported_claude(&store.cwd, &format!("claude --resume {CLAUDE_B}"), Some(CLAUDE_B))),
                ],
                &default,
                Ok(vec!["claude", "--resume", CLAUDE_A]),
            ),
            (vec![entry("p:a", npm_dev)], &npm, Ok(vec!["npm", "run", "dev", "--port", "3000"])),
            (
                vec![entry("p:a", npm_record(&store.cwd, "npm run dev --api-key=SECRET"))],
                &npm,
                Err(Refusal::Flag("--api-key".to_string())),
            ),
            (vec![entry("p:a", nvim_rec)], &nvim, Ok(vec!["nvim", "-S", "/state/a session.vim"])),
        ];

        for (records, rules, expected) in cases {
            let on_disk: Vec<TabRecord> = records
                .iter()
                .map(|e| entry(&e.tab_id, written(rules, &e.record)))
                .collect();
            let observed = plan_in("p:a", &records, ZSH, rules, &at(&store.root));
            let from_disk = plan_in("p:a", &on_disk, ZSH, rules, &at(&store.root));
            let label = format!("{:?}", records[0].record.argv);
            match (&expected, &observed, &from_disk) {
                (Ok(argv), Ok(seen), Ok(disk)) => {
                    assert_eq!(&seen.program.argv, argv, "{label}");
                    assert_eq!(seen, disk, "{label}");
                }
                (Err(refusal), Err(seen), Err(disk)) => {
                    assert_eq!(seen, refusal, "{label}");
                    assert_eq!(disk, &Refusal::Recorded(refusal.reason()), "{label}");
                    assert_eq!(disk.reason(), refusal.reason(), "{label}");
                }
                _ => panic!("{label}: expected {expected:?}, saw {observed:?}, from disk {from_disk:?}"),
            }
        }
    }
}
