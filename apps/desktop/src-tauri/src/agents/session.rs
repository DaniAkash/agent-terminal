//! Finding the session a tab was in.
//!
//! A rebuilt command line is only half of a resume: the other half is which
//! conversation it reopens. Claude Code keeps one `.jsonl` per session under a
//! directory named after the project, and the filename is the session id.
//!
//! The id is pinned while the agent is still running rather than looked up
//! when the tab is opened. Restore is lazy, so a tab can be opened days after
//! the app went away, and by then "the newest session for this directory" is
//! whichever conversation was had since. Discovery by newest file stays as the
//! fallback for a record written before anything pinned, which is the only
//! case where guessing beats refusing.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use super::resume::Refusal;

/// Claude Code's name for a project directory.
///
/// Every character outside `[A-Za-z0-9-]` becomes a dash and nothing is
/// collapsed, so `/Users/me/.config` is `-Users-me--config` and `a..b` is
/// `a--b`. The count is in UTF-16 code units, which is what the agent itself
/// counts in: a character outside the basic plane is two of them and so leaves
/// two dashes behind.
///
/// Verified against a real store rather than inferred, because every part of
/// that is a chance to be one dash out, and a slug that is one dash out finds
/// no sessions at all rather than failing loudly.
pub fn claude_project_slug(cwd: &str) -> String {
    let mut slug = String::with_capacity(cwd.len());
    for ch in cwd.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' {
            slug.push(ch);
        } else {
            for _ in 0..ch.len_utf16() {
                slug.push('-');
            }
        }
    }
    slug
}

/// Where Claude Code keeps the sessions of the project a tab was in.
///
/// The path is resolved through its symlinks first. The agent names the
/// directory after its own working directory, which the OS has already
/// resolved, while the tab's cwd comes from the shell's `$PWD` and keeps every
/// symlink the user typed. On macOS that is the difference between `/tmp` and
/// `/private/tmp`, which are two different slugs and only one of them exists.
pub fn claude_project_dir(config_root: &Path, cwd: &str) -> PathBuf {
    let resolved = std::fs::canonicalize(cwd)
        .ok()
        .and_then(|p| p.to_str().map(str::to_string))
        .unwrap_or_else(|| cwd.to_string());
    config_root.join("projects").join(claude_project_slug(&resolved))
}

/// Where a Claude Code process keeps its state, given the `CLAUDE_CONFIG_DIR`
/// that process was started with, then `~/.claude`.
///
/// The agent's own value, never this app's: the app is usually started from
/// the Dock, and a tab running `CLAUDE_CONFIG_DIR=~/.claude-work claude` keeps
/// its sessions where that says. A relative value is relative to where the
/// agent was started, which is the tab's directory.
pub fn claude_root_from(configured: Option<&str>, cwd: &str) -> Option<PathBuf> {
    match configured.filter(|dir| !dir.is_empty()) {
        Some(dir) => {
            let dir = PathBuf::from(dir);
            Some(if dir.is_absolute() { dir } else { Path::new(cwd).join(dir) })
        }
        None => dirs::home_dir().map(|home| home.join(".claude")),
    }
}

/// The config root a record's agent was using, by the value it kept.
pub fn claude_root_for(record: &crate::projects_cache::ResumeRecord) -> Option<PathBuf> {
    claude_root_from(record.env.get("CLAUDE_CONFIG_DIR").map(String::as_str), &record.cwd)
}

/// Every session in a project directory and when its transcript was last
/// written. An unreadable directory has no sessions, which is the same answer
/// as an empty one: nothing to resume.
pub fn session_mtimes(dir: &Path) -> BTreeMap<String, SystemTime> {
    let mut out = BTreeMap::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Ok(mtime) = entry.metadata().and_then(|m| m.modified()) else {
            continue;
        };
        out.insert(id.to_string(), mtime);
    }
    out
}

/// The session whose transcript advanced between two sweeps of the project
/// directory, when exactly one did.
///
/// A session that was not there before counts as having advanced: a tab's
/// transcript is created when the agent starts, so the first sweep after
/// detection is usually the one that finds it.
///
/// Exactly one is the whole condition, and sessions another tab has already
/// pinned are out of the running. This is the fallback for an agent Claude
/// Code's registry says nothing trustworthy about, and the caller uses it
/// only while that agent is alone in its directory: two agents write into the
/// same place, and nothing here can tell whose write a transcript was.
pub fn pin_advanced(
    before: &BTreeMap<String, SystemTime>,
    after: &BTreeMap<String, SystemTime>,
    claimed: &BTreeSet<String>,
) -> Option<String> {
    let mut advanced = after.iter().filter(|(id, mtime)| {
        if claimed.contains(*id) {
            return false;
        }
        match before.get(*id) {
            Some(prev) => *mtime > prev,
            None => true,
        }
    });
    let (id, _) = advanced.next()?;
    match advanced.next() {
        Some(_) => None,
        None => Some(id.clone()),
    }
}

/// The session a record reopens.
///
/// The id still has to name a transcript that is there. A conversation
/// deleted since the record was written is gone, and `--resume` on a missing
/// id opens a picker rather than a session, which is a worse surprise than a
/// plain shell. There is deliberately no answer for a record that names no
/// id: the newest transcript in the directory is whichever conversation was
/// had there last, which with two agents in one directory is the other tab's.
pub fn resolve_session(config_root: &Path, cwd: &str, pinned: &str) -> Result<String, Refusal> {
    let dir = claude_project_dir(config_root, cwd);
    if dir.join(format!("{pinned}.jsonl")).is_file() {
        Ok(pinned.to_string())
    } else {
        Err(Refusal::NoSession)
    }
}

/// The conversation a Claude Code command line names with `--resume <id>`,
/// `--resume=<id>` or `-r <id>`, held to the shape real ids have. Nothing when
/// it names none, or names two that differ, which no single answer is right for.
pub fn claude_session_in(argv: &[String]) -> Option<String> {
    let mut found: Option<&str> = None;
    let mut args = argv.iter().skip(1).map(String::as_str).peekable();
    while let Some(arg) = args.next() {
        let id = match arg {
            "--resume" | "-r" => args.next_if(|next| super::claude_registry::is_session_id(next)),
            _ => arg.strip_prefix("--resume="),
        };
        let Some(id) = id else { continue };
        if !super::claude_registry::is_session_id(id) || found.is_some_and(|seen| seen != id) {
            return None;
        }
        found = Some(id);
    }
    found.map(str::to_string)
}

/// One tab's claim on a session, for deciding between tabs that recorded the
/// same one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SessionClaim<'a> {
    pub tab_id: &'a str,
    pub session_id: &'a str,
    /// When the program was last seen running, in epoch milliseconds.
    pub recorded_at: u64,
}

/// Whether `tab_id` is the tab that reopens the session it recorded.
///
/// Two tabs in one project share a project directory, so both can end up
/// recording the same session: the pin can only exclude what another tab has
/// already claimed in the same run of the app, and a record written in an
/// earlier run is outside that. Handing both tabs the same conversation is a
/// worse outcome than not resuming one of them, so the more recently active
/// tab takes it and the other is told why.
///
/// A tie goes to the lower tab id. It has to go somewhere, and two records
/// written in the same millisecond are indistinguishable on every axis that
/// means anything.
pub fn claim_session(tab_id: &str, claims: &[SessionClaim<'_>]) -> Result<(), Refusal> {
    let Some(ours) = claims.iter().find(|claim| claim.tab_id == tab_id) else {
        return Err(Refusal::NoSession);
    };
    let winner = claims
        .iter()
        .filter(|claim| claim.session_id == ours.session_id)
        .max_by(|a, b| {
            a.recorded_at
                .cmp(&b.recorded_at)
                .then_with(|| b.tab_id.cmp(a.tab_id))
        });
    match winner {
        Some(winner) if winner.tab_id != tab_id => {
            Err(Refusal::SessionTaken(winner.tab_id.to_string()))
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn touch(dir: &Path, id: &str, at: SystemTime) {
        let path = dir.join(format!("{id}.jsonl"));
        std::fs::write(&path, b"{}\n").unwrap();
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(std::fs::FileTimes::new().set_modified(at))
            .unwrap();
    }

    fn at(secs: u64) -> SystemTime {
        SystemTime::UNIX_EPOCH + Duration::from_secs(1_765_000_000 + secs)
    }

    /// Each case was read back off a real store after running the agent in a
    /// directory of that shape, not derived from the rule. The rule is what
    /// the cases turned out to agree on.
    #[test]
    fn the_slug_replaces_every_character_a_name_may_not_hold() {
        for (path, slug) in [
            ("/Users/me/code/project", "-Users-me-code-project"),
            // A leading slash is a dash of its own, so a directory whose own
            // name starts with one gives two in a row.
            ("/private/tmp/-Users-me-wd", "-private-tmp--Users-me-wd"),
            // Dot, space, underscore and plus are all just characters.
            ("/a dir/sub.dot_under+plus", "-a-dir-sub-dot-under-plus"),
            // Nothing is collapsed: two dots are two dashes.
            ("/x..y", "-x--y"),
            // Case survives.
            ("/UPPER_lower", "-UPPER-lower"),
            // One dash per UTF-16 code unit, so an accented letter leaves one
            // and an emoji leaves two.
            ("/ünïcode-café", "--n-code-caf-"),
            ("/emoji-\u{1f642}-end", "-emoji----end"),
        ] {
            assert_eq!(claude_project_slug(path), slug, "{path}");
        }
    }

    #[test]
    fn the_config_root_is_the_agents_own() {
        assert_eq!(
            claude_root_from(Some("/profiles/work"), "/code"),
            Some(PathBuf::from("/profiles/work")),
        );
        assert_eq!(
            claude_root_from(Some("profile"), "/code/app"),
            Some(PathBuf::from("/code/app/profile")),
        );
        let home = dirs::home_dir().unwrap().join(".claude");
        assert_eq!(claude_root_from(None, "/code"), Some(home.clone()));
        assert_eq!(claude_root_from(Some(""), "/code"), Some(home));
    }

    #[test]
    fn the_project_directory_hangs_off_the_config_root() {
        let dir = claude_project_dir(Path::new("/cfg"), "/Users/me/code");
        assert_eq!(dir, Path::new("/cfg/projects/-Users-me-code"));
    }

    /// The agent names the directory after a resolved path and the shell
    /// reports an unresolved one. On macOS that is `/tmp` against
    /// `/private/tmp`, and the unresolved slug names a directory that is not
    /// there.
    #[test]
    fn the_project_directory_follows_the_symlinks_in_a_path() {
        let tmp = tempfile::tempdir().unwrap();
        let real = tmp.path().join("real");
        std::fs::create_dir(&real).unwrap();
        let link = tmp.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();

        let through_link = claude_project_dir(Path::new("/cfg"), link.to_str().unwrap());
        let direct = claude_project_dir(Path::new("/cfg"), real.to_str().unwrap());
        assert_eq!(through_link, direct);
    }

    #[test]
    fn a_path_that_is_not_there_is_slugged_as_written() {
        let dir = claude_project_dir(Path::new("/cfg"), "/no/such/place");
        assert_eq!(dir, Path::new("/cfg/projects/-no-such-place"));
    }

    #[test]
    fn a_sweep_reads_every_transcript_and_nothing_else() {
        let tmp = tempfile::tempdir().unwrap();
        touch(tmp.path(), "aaa", at(0));
        touch(tmp.path(), "bbb", at(5));
        std::fs::write(tmp.path().join("notes.md"), b"x").unwrap();

        let seen = session_mtimes(tmp.path());
        assert_eq!(seen.keys().collect::<Vec<_>>(), ["aaa", "bbb"]);
    }

    #[test]
    fn a_directory_that_is_not_there_has_no_sessions() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(session_mtimes(&tmp.path().join("absent")).is_empty());
    }

    #[test]
    fn the_one_transcript_that_advanced_is_the_pin() {
        let before: BTreeMap<_, _> = [("old".to_string(), at(0)), ("live".to_string(), at(1))].into();
        let after: BTreeMap<_, _> = [("old".to_string(), at(0)), ("live".to_string(), at(9))].into();
        assert_eq!(
            pin_advanced(&before, &after, &BTreeSet::new()),
            Some("live".to_string()),
        );
    }

    #[test]
    fn a_transcript_that_was_not_there_before_counts_as_advanced() {
        let after: BTreeMap<_, _> = [("fresh".to_string(), at(1))].into();
        assert_eq!(
            pin_advanced(&BTreeMap::new(), &after, &BTreeSet::new()),
            Some("fresh".to_string()),
        );
    }

    /// Two tabs writing in the same window says one of them is each tab's, not
    /// which. Nothing is pinned until a sweep can tell them apart.
    #[test]
    fn two_transcripts_advancing_at_once_pin_nothing() {
        let before: BTreeMap<_, _> = [("a".to_string(), at(0)), ("b".to_string(), at(0))].into();
        let after: BTreeMap<_, _> = [("a".to_string(), at(2)), ("b".to_string(), at(3))].into();
        assert_eq!(pin_advanced(&before, &after, &BTreeSet::new()), None);
    }

    /// Which is what makes a second tab in the same project settle: the first
    /// tab's session is out of the running, so the second sweep has one
    /// candidate left.
    #[test]
    fn a_session_another_tab_pinned_is_not_a_candidate() {
        let before: BTreeMap<_, _> = [("a".to_string(), at(0)), ("b".to_string(), at(0))].into();
        let after: BTreeMap<_, _> = [("a".to_string(), at(2)), ("b".to_string(), at(3))].into();
        let claimed: BTreeSet<_> = ["a".to_string()].into();
        assert_eq!(pin_advanced(&before, &after, &claimed), Some("b".to_string()));
    }

    #[test]
    fn nothing_advancing_pins_nothing() {
        let same: BTreeMap<_, _> = [("a".to_string(), at(0))].into();
        assert_eq!(pin_advanced(&same, &same, &BTreeSet::new()), None);
    }

    #[test]
    fn a_pinned_session_is_taken_however_new_another_one_is() {
        let tmp = tempfile::tempdir().unwrap();
        let project = claude_project_dir(tmp.path(), "/Users/me/code");
        std::fs::create_dir_all(&project).unwrap();
        touch(&project, "pinned", at(0));
        touch(&project, "newer", at(60));

        assert_eq!(
            resolve_session(tmp.path(), "/Users/me/code", "pinned"),
            Ok("pinned".to_string()),
        );
    }

    #[test]
    fn a_command_line_names_its_conversation_by_resume() {
        let line = |l: &str| l.split_whitespace().map(str::to_string).collect::<Vec<_>>();
        let id = "6444a465-890d-40d5-8259-5246ac9a2d31";
        for spelled in [
            format!("claude --resume {id}"),
            format!("/opt/bin/claude -r {id} --dangerously-skip-permissions"),
            format!("claude --model opus --resume={id}"),
            format!("claude --resume {id} --resume {id}"),
        ] {
            assert_eq!(claude_session_in(&line(&spelled)), Some(id.to_string()), "{spelled}");
        }
        for unnamed in [
            "claude".to_string(),
            "claude --continue".to_string(),
            "claude --resume --model opus".to_string(),
            "claude --resume ../../etc/passwd".to_string(),
            format!("claude --resume {id} -r 0000aaaa-0000-0000-0000-000000000000"),
            format!("claude --resume={id}/x"),
        ] {
            assert_eq!(claude_session_in(&line(&unnamed)), None, "{unnamed}");
        }
    }

    /// `--resume` on an id that is gone opens a picker rather than a session,
    /// so a deleted conversation has to refuse here instead.
    #[test]
    fn a_pinned_session_that_is_gone_refuses() {
        let tmp = tempfile::tempdir().unwrap();
        let project = claude_project_dir(tmp.path(), "/Users/me/code");
        std::fs::create_dir_all(&project).unwrap();
        touch(&project, "other", at(0));

        assert_eq!(
            resolve_session(tmp.path(), "/Users/me/code", "deleted"),
            Err(Refusal::NoSession),
        );
    }

    #[test]
    fn a_project_with_no_sessions_refuses() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(
            resolve_session(tmp.path(), "/Users/me/code", "pinned"),
            Err(Refusal::NoSession),
        );
    }

    #[test]
    fn a_session_only_one_tab_recorded_is_that_tabs() {
        let claims = [
            SessionClaim { tab_id: "p:a", session_id: "one", recorded_at: 10 },
            SessionClaim { tab_id: "p:b", session_id: "two", recorded_at: 20 },
        ];
        assert_eq!(claim_session("p:a", &claims), Ok(()));
        assert_eq!(claim_session("p:b", &claims), Ok(()));
    }

    /// The whole point: one of them comes back and the other is told which tab
    /// took it, rather than both opening the same conversation.
    #[test]
    fn the_more_recently_active_tab_takes_a_shared_session() {
        let claims = [
            SessionClaim { tab_id: "p:a", session_id: "shared", recorded_at: 10 },
            SessionClaim { tab_id: "p:b", session_id: "shared", recorded_at: 20 },
        ];
        assert_eq!(claim_session("p:b", &claims), Ok(()));
        assert_eq!(
            claim_session("p:a", &claims),
            Err(Refusal::SessionTaken("p:b".to_string())),
        );
    }

    #[test]
    fn a_tie_still_leaves_exactly_one_tab_holding_the_session() {
        let claims = [
            SessionClaim { tab_id: "p:b", session_id: "shared", recorded_at: 7 },
            SessionClaim { tab_id: "p:a", session_id: "shared", recorded_at: 7 },
        ];
        assert_eq!(claim_session("p:a", &claims), Ok(()));
        assert_eq!(
            claim_session("p:b", &claims),
            Err(Refusal::SessionTaken("p:a".to_string())),
        );
    }

    #[test]
    fn a_tab_with_no_claim_has_no_session() {
        assert_eq!(claim_session("p:a", &[]), Err(Refusal::NoSession));
    }
}
