use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::agents::{self, SessionSource, session};
use crate::mod_engine::{Mod, ModContext};

/// Emits `agent_session` with the id of the conversation an agent tab is in,
/// pinned while the agent is still running.
///
/// The id has to be pinned rather than looked up later. Restore is lazy, so a
/// tab can be opened long after the app went away, and by then the newest
/// conversation for a directory is whichever one was had since: the lookup
/// would be right for the first tab opened after a crash and quietly wrong for
/// every tab opened after that.
///
/// Emits:
/// - `agent_session` `{ session_id }`, once, when the pin settles
pub struct AgentSessionMod {
    tabs: HashMap<String, tokio::task::JoinHandle<()>>,
    /// Which session each tab has pinned, so two tabs in one project cannot
    /// settle on the same one. They write into the same directory, so the
    /// sweep alone cannot tell their transcripts apart.
    claimed: Arc<Mutex<HashMap<String, String>>>,
}

/// Matches the process scan's own cadence. There is nothing to gain from
/// noticing a transcript sooner than the agent that wrote it was noticed.
const POLL: std::time::Duration = std::time::Duration::from_secs(2);

impl AgentSessionMod {
    pub fn new() -> Self {
        Self { tabs: HashMap::new(), claimed: Arc::new(Mutex::new(HashMap::new())) }
    }

    fn stop(&mut self, tab_id: &str) {
        if let Some(handle) = self.tabs.remove(tab_id) {
            handle.abort();
        }
        self.claimed.lock().expect("claimed sessions poisoned").remove(tab_id);
    }
}

impl Mod for AgentSessionMod {
    fn id(&self) -> &'static str {
        "agent_session"
    }

    fn on_agent_detected(&mut self, agent: &str, cwd: &str, _cmd: &str, ctx: &ModContext) {
        let finds_sessions = agents::by_id(agent)
            .and_then(|profile| profile.resume.as_ref())
            .is_some_and(|recipe| recipe.session == SessionSource::ClaudeProjectDir);
        if !finds_sessions || cwd.is_empty() {
            return;
        }
        let Some(root) = session::claude_config_root() else {
            return;
        };

        // A new pid in the same tab is a new conversation, so whatever was
        // pinned for it stops being true here rather than at the next sweep.
        self.stop(ctx.tab_id);

        let dir = session::claude_project_dir(&root, cwd);
        let tab_id = ctx.tab_id.to_string();
        let emitter = ctx.async_emitter();
        let claimed = Arc::clone(&self.claimed);

        let handle = tokio::spawn(async move {
            watch(dir, tab_id, claimed, emitter).await;
        });
        self.tabs.insert(ctx.tab_id.to_string(), handle);
    }

    fn on_agent_cleared(&mut self, _agent: &str, ctx: &ModContext) {
        self.stop(ctx.tab_id);
    }

    fn on_close(&mut self, ctx: &ModContext) {
        self.stop(ctx.tab_id);
    }
}

/// Sweeps a project directory until one transcript advances on its own.
///
/// The baseline is taken before the first sweep, so only a write that happens
/// while this tab's agent is running counts. Treating what is already there as
/// new would pin the last conversation in a project the moment a second one
/// started in it, which is the one answer worse than no answer.
async fn watch(
    dir: PathBuf,
    tab_id: String,
    claimed: Arc<Mutex<HashMap<String, String>>>,
    emitter: crate::mod_engine::AsyncEmitter,
) {
    let mut before: BTreeMap<String, std::time::SystemTime> = session::session_mtimes(&dir);
    let mut interval = tokio::time::interval(POLL);
    loop {
        interval.tick().await;
        let after = session::session_mtimes(&dir);
        let taken: BTreeSet<String> = {
            let claimed = claimed.lock().expect("claimed sessions poisoned");
            claimed
                .iter()
                .filter(|(tab, _)| *tab != &tab_id)
                .map(|(_, session)| session.clone())
                .collect()
        };
        if let Some(id) = session::pin_advanced(&before, &after, &taken) {
            claimed
                .lock()
                .expect("claimed sessions poisoned")
                .insert(tab_id.clone(), id.clone());
            emitter.emit(
                "agent_session",
                "agent_session",
                serde_json::json!({ "session_id": id }),
            );
            return;
        }
        before = after;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    fn touch(dir: &std::path::Path, id: &str) {
        std::fs::write(dir.join(format!("{id}.jsonl")), b"{}\n").unwrap();
    }

    fn bump(dir: &std::path::Path, id: &str, secs: u64) {
        let path = dir.join(format!("{id}.jsonl"));
        let at = std::time::SystemTime::now() + std::time::Duration::from_secs(secs);
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(std::fs::FileTimes::new().set_modified(at))
            .unwrap();
    }

    /// The transcript that was already there when the watch started is the
    /// baseline, not a candidate. Pinning it would hand a second tab in a
    /// project the first tab's conversation.
    #[tokio::test(start_paused = true)]
    async fn only_a_transcript_written_while_the_agent_runs_is_pinned() {
        let tmp = tempfile::tempdir().unwrap();
        touch(tmp.path(), "already-here");
        let claimed = Arc::new(Mutex::new(HashMap::new()));

        let dir = tmp.path().to_path_buf();
        let (tx, mut rx) = mpsc::channel(4);
        let emitter = crate::mod_engine::AsyncEmitter::new_for_test("p:a".to_string(), tx);
        let task = tokio::spawn(watch(dir, "p:a".to_string(), Arc::clone(&claimed), emitter));

        // Two sweeps with nothing written: the transcript that was already
        // there stays where it is.
        tokio::time::sleep(POLL * 3).await;
        assert!(rx.try_recv().is_err(), "nothing was written, nothing is pinned");

        touch(tmp.path(), "this-session");
        bump(tmp.path(), "this-session", 60);
        tokio::time::sleep(POLL * 2).await;
        let event = rx.try_recv().expect("the new transcript is pinned");
        assert_eq!(event.data["session_id"], "this-session");
        assert_eq!(
            claimed.lock().unwrap().get("p:a").map(String::as_str),
            Some("this-session"),
            "the pin is held so another tab cannot take it",
        );
        task.abort();
    }

    /// Two tabs, one project, both transcripts moving. The second tab settles
    /// only because the first tab's claim takes its session out of the running.
    #[tokio::test(start_paused = true)]
    async fn a_second_tab_in_a_project_pins_what_the_first_did_not() {
        let tmp = tempfile::tempdir().unwrap();
        touch(tmp.path(), "first");
        touch(tmp.path(), "second");
        let claimed = Arc::new(Mutex::new(HashMap::new()));
        claimed.lock().unwrap().insert("p:a".to_string(), "first".to_string());

        let (tx, mut rx) = mpsc::channel(4);
        let emitter = crate::mod_engine::AsyncEmitter::new_for_test("p:b".to_string(), tx);
        let task = tokio::spawn(watch(
            tmp.path().to_path_buf(),
            "p:b".to_string(),
            claimed,
            emitter,
        ));
        tokio::time::sleep(POLL).await;

        bump(tmp.path(), "first", 60);
        bump(tmp.path(), "second", 60);
        tokio::time::sleep(POLL * 2).await;

        let event = rx.try_recv().expect("the unclaimed transcript is pinned");
        assert_eq!(event.data["session_id"], "second");
        task.abort();
    }
}
