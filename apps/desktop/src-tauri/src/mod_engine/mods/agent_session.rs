use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::agents::{self, claude_registry, SessionSource, session};
use crate::process_env;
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
/// The pin comes from Claude Code's own registry of which process is in which
/// conversation, keyed by the agent's pid, which is exact and follows the
/// conversation when it changes under the same process. Only when the
/// registry has nothing trustworthy for this pid is the pin guessed from
/// which transcript advances, and only while this is the one agent working in
/// its directory: with two, the guess is a coin toss between two
/// conversations, and handing a tab the other one is worse than handing it
/// none.
///
/// Emits:
/// - `agent_session` `{ session_id }`, each time the pin settles or moves
pub struct AgentSessionMod {
    tabs: HashMap<String, tokio::task::JoinHandle<()>>,
    /// Which session each tab has pinned, so a guess never settles on a
    /// session another tab already holds.
    claimed: Arc<Mutex<HashMap<String, String>>>,
    /// The canonical directory each tab's agent is running in, so a tab can
    /// tell whether it is alone there.
    running: Arc<Mutex<HashMap<String, String>>>,
    /// The agent each watch belongs to, so a clear for another agent in the
    /// same tab leaves the watch alone.
    agents: HashMap<String, String>,
}

/// Matches the process scan's own cadence. There is nothing to gain from
/// noticing a transcript sooner than the agent that wrote it was noticed.
const POLL: std::time::Duration = std::time::Duration::from_secs(2);

impl AgentSessionMod {
    pub fn new() -> Self {
        Self {
            tabs: HashMap::new(),
            claimed: Arc::new(Mutex::new(HashMap::new())),
            running: Arc::new(Mutex::new(HashMap::new())),
            agents: HashMap::new(),
        }
    }

    fn stop(&mut self, tab_id: &str) {
        if let Some(handle) = self.tabs.remove(tab_id) {
            handle.abort();
        }
        self.agents.remove(tab_id);
        self.claimed.lock().expect("claimed sessions poisoned").remove(tab_id);
        self.running.lock().expect("running agents poisoned").remove(tab_id);
    }
}

impl Mod for AgentSessionMod {
    fn id(&self) -> &'static str {
        "agent_session"
    }

    fn on_agent_detected(&mut self, agent: &str, cwd: &str, _cmd: &str, pid: u32, ctx: &ModContext) {
        let finds_sessions = agents::by_id(agent)
            .and_then(|profile| profile.resume.as_ref())
            .is_some_and(|recipe| recipe.session == SessionSource::ClaudeProjectDir);
        if !finds_sessions || cwd.is_empty() {
            return;
        }
        // The registry and the transcripts live under the agent's own config
        // root. When its environment cannot be read the default root is still
        // asked, because a registry entry is checked against the pid and its
        // start, but the transcript guess is off: the agent may be writing
        // somewhere else, and another agent's transcripts in the default root
        // would be the ones that move.
        let (configured, may_guess) = match process_env::initial_env(pid, &["CLAUDE_CONFIG_DIR"]) {
            Some(env) => (env.get("CLAUDE_CONFIG_DIR").cloned(), true),
            None => (None, false),
        };
        let Some(root) = session::claude_root_from(configured.as_deref(), cwd) else {
            return;
        };

        // A new pid in the same tab is a new conversation, so whatever was
        // pinned for it stops being true here rather than at the next sweep.
        self.stop(ctx.tab_id);

        let place = canonical(cwd);
        self.running
            .lock()
            .expect("running agents poisoned")
            .insert(ctx.tab_id.to_string(), place.clone());

        let watch = Watch {
            transcripts: session::claude_project_dir(&root, cwd),
            config_root: root,
            place,
            pid,
            may_guess,
            tab_id: ctx.tab_id.to_string(),
            claimed: Arc::clone(&self.claimed),
            running: Arc::clone(&self.running),
            emitter: ctx.async_emitter(),
        };
        let handle = tokio::spawn(watch_session(watch, claude_registry::process_started_secs));
        self.tabs.insert(ctx.tab_id.to_string(), handle);
        self.agents.insert(ctx.tab_id.to_string(), agent.to_string());
    }

    fn on_agent_cleared(&mut self, agent: &str, ctx: &ModContext) {
        if self.agents.get(ctx.tab_id).is_some_and(|a| a != agent) {
            return;
        }
        self.stop(ctx.tab_id);
    }

    fn on_close(&mut self, ctx: &ModContext) {
        self.stop(ctx.tab_id);
    }
}

fn canonical(cwd: &str) -> String {
    std::fs::canonicalize(cwd)
        .ok()
        .and_then(|p| p.to_str().map(str::to_string))
        .unwrap_or_else(|| cwd.to_string())
}

/// Everything one tab's watch needs.
struct Watch {
    /// The project directory the agent writes transcripts into.
    transcripts: PathBuf,
    /// `$CLAUDE_CONFIG_DIR` or `~/.claude`, which holds the registry.
    config_root: PathBuf,
    /// The canonical directory the agent is running in.
    place: String,
    pid: u32,
    /// Whether the transcript guess may be used at all.
    may_guess: bool,
    tab_id: String,
    claimed: Arc<Mutex<HashMap<String, String>>>,
    running: Arc<Mutex<HashMap<String, String>>>,
    emitter: crate::mod_engine::AsyncEmitter,
}

impl Watch {
    fn pin(&self, id: &str) {
        self.claimed
            .lock()
            .expect("claimed sessions poisoned")
            .insert(self.tab_id.clone(), id.to_string());
        self.emitter.emit(
            "agent_session",
            "agent_session",
            serde_json::json!({ "session_id": id }),
        );
    }

    fn taken_by_others(&self) -> BTreeSet<String> {
        let claimed = self.claimed.lock().expect("claimed sessions poisoned");
        claimed
            .iter()
            .filter(|(tab, _)| **tab != self.tab_id)
            .map(|(_, session)| session.clone())
            .collect()
    }

    /// Whether this tab's agent is the only one working in its directory, as
    /// far as either this app or Claude Code's registry can tell. The guess
    /// from transcripts is only sound when it is.
    fn alone_here(&self, started: fn(u32) -> Option<u64>) -> bool {
        if !self.may_guess {
            return false;
        }
        let shared = self
            .running
            .lock()
            .expect("running agents poisoned")
            .iter()
            .any(|(tab, place)| *tab != self.tab_id && *place == self.place);
        !shared
            && !claude_registry::another_agent_in(&self.config_root, self.pid, &self.place, started)
    }
}

/// Follows the conversation a tab's agent is in for as long as it runs.
///
/// Each sweep asks the registry first. An entry that verifies is the answer,
/// and a later sweep that finds a different one moves the pin with it, which
/// is what `/clear` does under a running process.
///
/// With no entry that verifies, the old guess stands in, under two limits.
/// It only ever pins once, and only while this agent is alone in its
/// directory. The transcript baseline is taken before the first sweep, so
/// only a write that happens while this tab's agent is running counts.
/// Treating what is already there as new would pin the last conversation in a
/// project the moment a second one started in it, which is the one answer
/// worse than no answer.
async fn watch_session(w: Watch, started: fn(u32) -> Option<u64>) {
    let mut before: BTreeMap<String, std::time::SystemTime> = session::session_mtimes(&w.transcripts);
    let mut pinned: Option<String> = None;
    let mut interval = tokio::time::interval(POLL);
    loop {
        interval.tick().await;

        let exact = started(w.pid)
            .and_then(|at| claude_registry::entry_for(&w.config_root, w.pid, at))
            .map(|entry| entry.session_id);
        if let Some(id) = exact {
            if pinned.as_deref() != Some(id.as_str()) {
                w.pin(&id);
                pinned = Some(id);
            }
            continue;
        }

        let after = session::session_mtimes(&w.transcripts);
        if pinned.is_none() && w.alone_here(started) {
            if let Some(id) = session::pin_advanced(&before, &after, &w.taken_by_others()) {
                w.pin(&id);
                pinned = Some(id);
            }
        }
        before = after;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    const LIVE: u64 = 1_765_000_000;

    fn started_now(_pid: u32) -> Option<u64> {
        Some(LIVE)
    }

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

    /// A registry entry in the shape Claude Code writes, with synthetic
    /// values, for a process that started at `LIVE`.
    fn register(root: &std::path::Path, pid: u32, session: &str, cwd: &str, proc_start: u64) {
        let dir = claude_registry::sessions_dir(root);
        std::fs::create_dir_all(&dir).unwrap();
        let lstart = chrono::DateTime::from_timestamp(proc_start as i64, 0)
            .unwrap()
            .format("%a %b %e %H:%M:%S %Y")
            .to_string();
        let body = serde_json::json!({
            "pid": pid,
            "sessionId": session,
            "cwd": cwd,
            "startedAt": (proc_start + 2) * 1000,
            "procStart": lstart,
            "status": "busy",
        });
        std::fs::write(dir.join(format!("{pid}.json")), body.to_string()).unwrap();
    }

    /// One config root with one project directory in it, shared by every tab
    /// a test starts, plus the shared maps the mod would hold.
    struct Project {
        _tmp: tempfile::TempDir,
        root: PathBuf,
        transcripts: PathBuf,
        place: String,
        claimed: Arc<Mutex<HashMap<String, String>>>,
        running: Arc<Mutex<HashMap<String, String>>>,
    }

    fn project() -> Project {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("config");
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&work).unwrap();
        let place = canonical(work.to_str().unwrap());
        let transcripts = session::claude_project_dir(&root, &place);
        std::fs::create_dir_all(&transcripts).unwrap();
        Project {
            _tmp: tmp,
            root,
            transcripts,
            place,
            claimed: Arc::new(Mutex::new(HashMap::new())),
            running: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Starts one tab's watch the way `on_agent_detected` does, and returns
    /// the receiving end of its events.
    fn start(
        p: &Project,
        tab: &str,
        pid: u32,
        started: fn(u32) -> Option<u64>,
    ) -> (tokio::task::JoinHandle<()>, mpsc::Receiver<crate::mod_engine::ModEvent>) {
        start_with(p, tab, pid, started, true)
    }

    fn start_with(
        p: &Project,
        tab: &str,
        pid: u32,
        started: fn(u32) -> Option<u64>,
        may_guess: bool,
    ) -> (tokio::task::JoinHandle<()>, mpsc::Receiver<crate::mod_engine::ModEvent>) {
        p.running.lock().unwrap().insert(tab.to_string(), p.place.clone());
        let (tx, rx) = mpsc::channel(16);
        let watch = Watch {
            transcripts: p.transcripts.clone(),
            config_root: p.root.clone(),
            place: p.place.clone(),
            pid,
            may_guess,
            tab_id: tab.to_string(),
            claimed: Arc::clone(&p.claimed),
            running: Arc::clone(&p.running),
            emitter: crate::mod_engine::AsyncEmitter::new_for_test(tab.to_string(), tx),
        };
        (tokio::spawn(watch_session(watch, started)), rx)
    }

    fn pins(rx: &mut mpsc::Receiver<crate::mod_engine::ModEvent>) -> Vec<String> {
        let mut out = Vec::new();
        while let Ok(event) = rx.try_recv() {
            out.push(event.data["session_id"].as_str().unwrap().to_string());
        }
        out
    }

    /// The defect this module was rewritten for: two agents in one directory,
    /// both transcripts moving in the same window. Each tab pins the
    /// conversation its own process is in, whichever watch ticks first.
    #[tokio::test(start_paused = true)]
    async fn two_agents_in_one_directory_each_pin_their_own_conversation() {
        let p = project();
        touch(&p.transcripts, "session-of-a");
        touch(&p.transcripts, "session-of-b");
        register(&p.root, 100, "session-of-a", &p.place, LIVE);
        register(&p.root, 200, "session-of-b", &p.place, LIVE);

        // Started in the order that let the old guess hand `b`'s transcript
        // to `a`: `a` ticks first and `b`'s transcript is the only one moving.
        let (ta, mut a) = start(&p, "p:a", 100, started_now);
        let (tb, mut b) = start(&p, "p:b", 200, started_now);
        bump(&p.transcripts, "session-of-b", 60);
        tokio::time::sleep(POLL * 2).await;

        assert_eq!(pins(&mut a), ["session-of-a"]);
        assert_eq!(pins(&mut b), ["session-of-b"]);
        ta.abort();
        tb.abort();
    }

    /// `/clear` gives the running process a new conversation. The pin moves
    /// with it, because restoring the conversation that was cleared would
    /// bring back exactly what the user threw away.
    #[tokio::test(start_paused = true)]
    async fn the_pin_follows_the_conversation_the_process_moves_to() {
        let p = project();
        register(&p.root, 100, "before-clear", &p.place, LIVE);
        let (task, mut rx) = start(&p, "p:a", 100, started_now);
        tokio::time::sleep(POLL * 2).await;
        assert_eq!(pins(&mut rx), ["before-clear"]);

        register(&p.root, 100, "after-clear", &p.place, LIVE);
        tokio::time::sleep(POLL * 2).await;
        assert_eq!(pins(&mut rx), ["after-clear"], "moved once, and only once");
        task.abort();
    }

    /// A file left behind by a process that died without removing it, whose
    /// pid now belongs to the agent in this tab. Its session is someone
    /// else's, and with a second agent in the directory there is nothing
    /// safe to guess either.
    #[tokio::test(start_paused = true)]
    async fn an_entry_left_by_a_dead_process_with_the_same_pid_is_not_trusted() {
        let p = project();
        touch(&p.transcripts, "stale-session");
        register(&p.root, 100, "stale-session", &p.place, LIVE - 3_600);
        p.running.lock().unwrap().insert("p:other".to_string(), p.place.clone());

        let (task, mut rx) = start(&p, "p:a", 100, started_now);
        bump(&p.transcripts, "stale-session", 60);
        tokio::time::sleep(POLL * 3).await;
        assert!(pins(&mut rx).is_empty());
        task.abort();
    }

    /// No registry, an unreadable one and a malformed one all mean the same
    /// thing: nothing exact. With two agents in the directory that is no pin
    /// at all, even when exactly one transcript moves and the old guess would
    /// have taken it.
    #[tokio::test(start_paused = true)]
    async fn without_the_registry_two_agents_in_one_directory_pin_nothing() {
        for registry in ["absent", "malformed", "wrong-shape"] {
            let p = project();
            touch(&p.transcripts, "someones-session");
            match registry {
                "malformed" => {
                    let dir = claude_registry::sessions_dir(&p.root);
                    std::fs::create_dir_all(&dir).unwrap();
                    std::fs::write(dir.join("100.json"), b"{\"pid\": 100, \"sess").unwrap();
                }
                "wrong-shape" => {
                    let dir = claude_registry::sessions_dir(&p.root);
                    std::fs::create_dir_all(&dir).unwrap();
                    std::fs::write(dir.join("100.json"), br#"{"pid": 100, "sessionId": ["x"]}"#)
                        .unwrap();
                }
                _ => {}
            }
            p.running.lock().unwrap().insert("p:b".to_string(), p.place.clone());

            let (task, mut rx) = start(&p, "p:a", 100, started_now);
            bump(&p.transcripts, "someones-session", 60);
            tokio::time::sleep(POLL * 3).await;
            assert!(pins(&mut rx).is_empty(), "{registry}");
            task.abort();
        }
    }

    /// The registry can also say there is a second agent here when this app
    /// cannot, because it was started outside it.
    #[tokio::test(start_paused = true)]
    async fn an_agent_outside_the_app_in_the_same_directory_also_stops_the_guess() {
        let p = project();
        touch(&p.transcripts, "outside-session");
        register(&p.root, 900, "outside-session", &p.place, LIVE);

        let (task, mut rx) = start(&p, "p:a", 100, started_now);
        bump(&p.transcripts, "outside-session", 60);
        tokio::time::sleep(POLL * 3).await;
        assert!(pins(&mut rx).is_empty());
        task.abort();
    }

    /// The one case the guess is still allowed: nothing exact, and this is the
    /// only agent in its directory. The transcript that was already there is
    /// the baseline, not a candidate.
    #[tokio::test(start_paused = true)]
    async fn alone_in_its_directory_an_agent_still_pins_by_transcript() {
        let p = project();
        touch(&p.transcripts, "already-here");
        let (task, mut rx) = start(&p, "p:a", 100, started_now);

        tokio::time::sleep(POLL * 3).await;
        assert!(pins(&mut rx).is_empty(), "nothing was written, nothing is pinned");

        touch(&p.transcripts, "this-session");
        bump(&p.transcripts, "this-session", 60);
        tokio::time::sleep(POLL * 2).await;
        assert_eq!(pins(&mut rx), ["this-session"]);
        assert_eq!(
            p.claimed.lock().unwrap().get("p:a").map(String::as_str),
            Some("this-session"),
        );
        task.abort();
    }

    /// A process whose start cannot be read is a process that is gone, so
    /// even a well-formed entry for its pid is not believed.
    #[tokio::test(start_paused = true)]
    async fn an_entry_for_a_process_that_is_not_running_is_not_believed() {
        let p = project();
        register(&p.root, 100, "session-a", &p.place, LIVE);
        p.running.lock().unwrap().insert("p:b".to_string(), p.place.clone());
        let (task, mut rx) = start(&p, "p:a", 100, |_| None);
        tokio::time::sleep(POLL * 3).await;
        assert!(pins(&mut rx).is_empty());
        task.abort();
    }

    /// An agent whose environment could not be read may be keeping its
    /// sessions anywhere, so even alone in its directory it is not guessed
    /// for. The registry is still asked.
    #[tokio::test(start_paused = true)]
    async fn an_agent_whose_config_root_is_unknown_is_never_guessed_for() {
        let p = project();
        touch(&p.transcripts, "maybe-ours");
        let (task, mut rx) = start_with(&p, "p:a", 100, started_now, false);
        bump(&p.transcripts, "maybe-ours", 60);
        tokio::time::sleep(POLL * 3).await;
        assert!(pins(&mut rx).is_empty());

        register(&p.root, 100, "exact", &p.place, LIVE);
        tokio::time::sleep(POLL * 2).await;
        assert_eq!(pins(&mut rx), ["exact"]);
        task.abort();
    }
}
