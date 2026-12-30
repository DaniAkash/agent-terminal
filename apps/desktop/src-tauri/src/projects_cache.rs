// In-memory cache of the desktop's project + tab tree, kept fresh by the
// React frontend and served to WSS mobile clients.
//
// The desktop's `$projects` nano-store (see `src/modules/stores/$projects.ts`)
// is the source of truth for every mutation. On any change, React calls the
// `sync_projects_to_wss` Tauri command with the full projects vector; this
// module stores it and notifies subscribers so the WSS server can broadcast
// the fresh state to every connected mobile client.
//
// Cold-start fallback: when the Tauri backend spins up before React finishes
// mounting, `ProjectsCache::load_from_disk` reads `projects.json` directly
// from the desktop's config directory. React overwrites the cache once it
// hydrates, so the fallback is a safety net for the ~200 ms window between
// backend init and frontend first-paint.
//
// Replaces the pre-Phase-A `ProjectRegistry` which read only from `PtyMap`
// and hallucinated project groupings from `<project>:<suffix>` tab-id
// prefixes. Both were wrong: desktop stores projects as first-class
// objects with explicit ids, and sleeping tabs (in projects.json but not
// yet spawned) never had a PtyHandle at all.

use crate::protocol::{AgentChild, ProjectSummary, TabSummary};
use crate::pty_manager::PtyMap;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::watch;

/// Owning cache. Callers hold an `Arc<ProjectsCache>` from `app.manage()`.
pub struct ProjectsCache {
    inner: Mutex<Vec<ProjectSummary>>,
    change_tx: watch::Sender<u64>,
    change_rx: watch::Receiver<u64>,
    version: Mutex<u64>,
    /// Set to true once React has called `sync_projects_to_wss` at least
    /// once with `hydrated: true`. WSS CRUD dispatch gates on this so
    /// mobile ops arriving during the cold-start window get an OpError
    /// instead of vanishing into a Tauri event bus with no listener.
    /// Cold-start `load_from_disk` populates the cache for read broadcast
    /// but does NOT flip this flag; only React's explicit signal does.
    hydrated: AtomicBool,
}

impl ProjectsCache {
    pub fn new() -> Self {
        let (tx, rx) = watch::channel(0u64);
        Self {
            inner: Mutex::new(Vec::new()),
            change_tx: tx,
            change_rx: rx,
            version: Mutex::new(0),
            hydrated: AtomicBool::new(false),
        }
    }

    /// Replace the cached projects and bump the change version.
    /// Every WSS connection watching `subscribe_changes()` wakes up.
    pub fn set(&self, projects: Vec<ProjectSummary>) {
        *self.inner.lock().expect("projects_cache lock poisoned") = projects;
        let mut v = self.version.lock().expect("version lock poisoned");
        *v = v.wrapping_add(1);
        let _ = self.change_tx.send(*v);
    }

    pub fn set_hydrated(&self) {
        self.hydrated.store(true, Ordering::Release);
    }

    pub fn is_hydrated(&self) -> bool {
        self.hydrated.load(Ordering::Acquire)
    }

    /// Snapshot the current tree for broadcast. Every WSS `Projects` push
    /// clones out of the cache once and sends that clone; the cache stays
    /// available for the next reader.
    ///
    /// Overlays `is_spawned` on each `TabSummary` by cross-referencing the
    /// live `PtyMap`. React does not know which tabs currently have a
    /// live PTY (spawn is lazy and driven by the terminal-pane mount),
    /// so we compute the flag here at read time.
    ///
    /// `contains_key` alone is not enough: the reader thread flips
    /// `PtyHandle::reader_alive` to false on EOF but does not remove the
    /// map entry itself (removal happens in `commands::close_tab` or
    /// via `try_reattach`). During that window a zombie entry would
    /// wrongly report `is_spawned: true` and mobile would drop the
    /// 'sleeping' pill on a dead tab. Guard on `reader_alive` too.
    pub fn projects_with_spawn_status(&self, pty_map: &PtyMap) -> Vec<ProjectSummary> {
        use std::sync::atomic::Ordering;
        let projects = self
            .inner
            .lock()
            .expect("projects_cache lock poisoned")
            .clone();
        let pty = pty_map.lock().expect("pty_map lock poisoned");
        projects
            .into_iter()
            .map(|mut project| {
                for tab in &mut project.tabs {
                    tab.is_spawned = pty
                        .get(tab.stream_key())
                        .is_some_and(|h| h.reader_alive.load(Ordering::Acquire));
                }
                project
            })
            .collect()
    }

    /// Bump the change version without mutating the cached projects.
    /// Used by open_tab / close_tab which do not modify the tree itself
    /// but do change which tabs are currently spawned (the `is_spawned`
    /// overlay computed at read time).
    pub fn notify_spawn_change(&self) {
        let mut v = self.version.lock().expect("version lock poisoned");
        *v = v.wrapping_add(1);
        let _ = self.change_tx.send(*v);
    }

    /// Find a specific tab across all projects. Used by the WSS server's
    /// auto-spawn path to resolve the initial cwd + shell of a sleeping
    /// tab before its PTY is created.
    pub fn find_tab(&self, tab_id: &str) -> Option<TabSummary> {
        self.find_tab_with_project_path(tab_id).map(|(tab, _)| tab)
    }

    /// Same lookup, plus the path of the project the tab belongs to. The
    /// auto-spawn path needs both in one pass: the project is the fallback
    /// when the tab's own last cwd no longer exists.
    ///
    /// `id` is a tab's wire id or, failing that, the key its terminal runs
    /// under. A notification names a tab by its terminal's key, and a phone
    /// that had a tab open while it moved still holds the old id, which is
    /// that terminal's key.
    pub fn find_tab_with_project_path(&self, id: &str) -> Option<(TabSummary, Option<String>)> {
        let projects = self.inner.lock().expect("projects_cache lock poisoned");
        let by_wire = projects
            .iter()
            .flat_map(|p| p.tabs.iter().map(move |t| (t, p)))
            .find(|(tab, _)| tab.tab_id == id);
        let found = by_wire.or_else(|| {
            projects
                .iter()
                .flat_map(|p| p.tabs.iter().map(move |t| (t, p)))
                .find(|(tab, _)| tab.stream_key() == id)
        });
        found.map(|(tab, project)| (tab.clone(), project.path.clone()))
    }

    /// The key of the terminal a client means by `id`: the terminal behind
    /// the tab with that wire id, or `id` itself when no tab has it, which is
    /// every tab that has not moved since its terminal started.
    pub fn stream_key_for(&self, id: &str) -> String {
        self.find_tab_with_project_path(id)
            .map(|(tab, _)| tab.stream_key().to_string())
            .unwrap_or_else(|| id.to_string())
    }

    /// Where the tab whose terminal runs under `stream_key` is now. The key
    /// names the project the terminal started in, which a moved tab has left.
    pub fn place_of_stream(&self, stream_key: &str) -> Option<TabPlace> {
        let projects = self.inner.lock().expect("projects_cache lock poisoned");
        projects.iter().find_map(|project| {
            let tab = project.tabs.iter().find(|t| t.stream_key() == stream_key)?;
            let prefix = format!("{}:", project.project_id);
            Some(TabPlace {
                project_id: project.project_id.clone(),
                project_name: project.name.clone(),
                tab_id: tab.tab_id.strip_prefix(&prefix).unwrap_or(&tab.tab_id).to_string(),
            })
        })
    }

    pub fn subscribe_changes(&self) -> watch::Receiver<u64> {
        self.change_rx.clone()
    }

    /// Read `projects.json` from the desktop's config directory. Used only
    /// on cold start before React has had a chance to sync.
    ///
    /// Deserialises into the frontend's persisted shape (kebab-case field
    /// names via serde attributes) then maps into the wire shape. Returns
    /// None on any error (missing file, malformed JSON, permissions),
    /// caller falls back to an empty tree.
    pub fn load_from_disk(config_dir: &Path) -> Option<Vec<ProjectSummary>> {
        let path = config_dir.join("projects.json");
        let bytes = std::fs::read(&path).ok()?;
        let stored: StoredProjectsFile = serde_json::from_slice(&bytes).ok()?;
        Some(stored.projects.into_iter().map(Into::into).collect())
    }
}

/// A tab's current place: its project and its id within that project.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TabPlace {
    pub project_id: String,
    pub project_name: String,
    pub tab_id: String,
}

impl Default for ProjectsCache {
    fn default() -> Self {
        Self::new()
    }
}

// The on-disk shape written by the React frontend's `save_projects` Tauri
// command. Field names are camelCase in the JSON to match the TS types.
// We deserialise into these structs then map into the wire ProjectSummary
// / TabSummary so any drift between disk and wire shape is caught here
// rather than silently accepted downstream.
#[derive(Debug, Deserialize, Serialize)]
struct StoredProjectsFile {
    projects: Vec<StoredProject>,
}

/// Public so `commands::sync_projects_to_wss` can deserialise React's
/// camelCase `$projects` payload without duplicating the mapping code.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct StoredProject {
    id: String,
    name: String,
    #[serde(default)]
    path: Option<String>,
    #[serde(default = "default_true", rename = "isExpanded")]
    is_expanded: bool,
    tabs: Vec<StoredTab>,
}

/// What a tab was running, written down while the program is alive so a tab
/// that never got the chance to close has something to come back to.
///
/// Recording and restarting are two questions, not one. A record is written
/// for any program a tab was seen running; whether that program may be
/// started again is decided when the tab is restored, so a program nothing
/// knows how to start is named here rather than forgotten.
///
/// The renderer hands over `argv` as it was observed, and `save_projects`
/// never writes that to disk. It writes the command that would be run again,
/// rebuilt by the recipe or user rule that trusts the program, so a prompt, a
/// flag the recipe does not keep and the value of such a flag stay off disk.
/// This file is plaintext and an arbitrary command line can carry a bearer
/// token or a database URL, so a program that could not be started again is
/// recorded by name alone, with `refusal` saying why when the recipe refused
/// the invocation. The rebuilt command is judged again at restore time, so a
/// record written by an older build is held to the current rules.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ResumeRecord {
    /// The program the tab was running, by the name the process scan
    /// reported. Empty on a record written before this field existed, which
    /// names what it ran by its agent id instead.
    #[serde(default)]
    pub program: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub argv: Vec<String>,
    pub cwd: String,
    /// The agent the program was recognised as, absent for a program the
    /// registry does not know.
    #[serde(default, rename = "agentId", skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
    /// The conversation the tab was in, pinned while the agent was running.
    /// Absent on a record written before anything pinned, which falls back to
    /// the newest conversation for the directory.
    #[serde(default, rename = "sessionId", skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    /// The variables the program's recipe keeps, with the values the program
    /// was started with. Only names a recipe keeps are ever read, and their
    /// values are stored here in plaintext, which is the trade for naming
    /// them: a restored program gets what it had rather than what this app
    /// happens to have.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub env: std::collections::BTreeMap<String, String>,
    /// Epoch milliseconds, the same clock every other timestamp on a tab is
    /// kept in, so a record can be compared against one without a conversion
    /// nobody would remember to write.
    #[serde(rename = "recordedAt")]
    pub recorded_at: u64,
    /// How the program came to be recorded. Absent for one the process scan
    /// found, which is every record written before programs could report.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<RecordSource>,
    /// Why the recorded invocation cannot come back, for a record whose
    /// command line was dropped because its recipe refused it. Names a flag
    /// or a subcommand at most, never a value.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refusal: Option<String>,
}

/// A record that did not come from the process scan.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RecordSource {
    /// The program told the terminal how to start it again, over OSC 7577,
    /// with a report the terminal verified.
    Reported,
}

impl ResumeRecord {
    pub fn is_reported(&self) -> bool {
        self.source == Some(RecordSource::Reported)
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct StoredTab {
    id: String,
    label: String,
    #[serde(default)]
    cmd: Option<String>,
    #[serde(default, rename = "lastCwd")]
    last_cwd: Option<String>,
    #[serde(default, rename = "userRenamed")]
    user_renamed: bool,
    /// Renderer-only. Present on the `sync_projects_to_wss` payload,
    /// absent from projects.json: agent state is ephemeral and must not
    /// be persisted across restarts.
    #[serde(default, rename = "agentState", skip_serializing_if = "Option::is_none")]
    agent_state: Option<String>,
    #[serde(default, rename = "agentStateAt", skip_serializing_if = "Option::is_none")]
    agent_state_at: Option<u64>,
    #[serde(default, rename = "lastActiveAt", skip_serializing_if = "Option::is_none")]
    last_active_at: Option<u64>,
    /// Renderer-only, like `agent_state` above: which agent is running in
    /// this tab, so mobile can draw the same brand mark the desktop
    /// sidebar draws. Absent for a plain shell.
    #[serde(default, rename = "agentId", skip_serializing_if = "Option::is_none")]
    agent_id: Option<String>,
    /// Renderer-only: whether the agent was launched with a
    /// full-permissions flag. The renderer evaluates the flag against the
    /// agent command; the command itself never travels.
    #[serde(default, rename = "fullPermissions", skip_serializing_if = "Option::is_none")]
    full_permissions: Option<bool>,
    /// Renderer-only, from the agent's own OSC 7501 reports: why it is
    /// blocked, what it calls the work, the one-line status, the percent
    /// and the subagents under it.
    #[serde(default, rename = "agentKind", skip_serializing_if = "Option::is_none")]
    agent_kind: Option<String>,
    #[serde(default, rename = "agentTitle", skip_serializing_if = "Option::is_none")]
    agent_title: Option<String>,
    #[serde(default, rename = "agentMsg", skip_serializing_if = "Option::is_none")]
    agent_msg: Option<String>,
    #[serde(default, rename = "agentProgress", skip_serializing_if = "Option::is_none")]
    agent_progress: Option<u8>,
    #[serde(default, rename = "agentChildren", skip_serializing_if = "Vec::is_empty")]
    agent_children: Vec<AgentChild>,
    /// Renderer-only: the program key the tab shows as its icon when no
    /// agent owns it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    program: Option<String>,
    /// What this tab was running, for as long as it is worth coming back to.
    /// Absent on a tab that has only ever been a shell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    resume: Option<ResumeRecord>,
    /// Renderer-only: the key the tab's terminal runs under, sent only for a
    /// tab moved since its terminal started. Never on disk, since every
    /// terminal starts again under its tab's current place.
    #[serde(default, rename = "runtimeKey", skip_serializing_if = "Option::is_none")]
    runtime_key: Option<String>,
}

fn default_true() -> bool {
    true
}

impl From<StoredProject> for ProjectSummary {
    fn from(p: StoredProject) -> Self {
        // Compose the compound tab_id (`<projectId>:<tabId>`) at the
        // project-level conversion so it matches the desktop's
        // `makeTabKey(projectId, tabId)` shape from
        // `src/screens/workspace/workspace.helpers.ts`. Without this,
        // mobile subscribes to `<tabId>` while desktop opens the same
        // tab at `<projectId>:<tabId>` — two PtyMap entries, two
        // separate shells, zero session sharing.
        let project_id = p.id;
        ProjectSummary {
            name: p.name,
            path: p.path,
            pinned: false,
            is_expanded: p.is_expanded,
            tabs: p
                .tabs
                .into_iter()
                .map(|t| tab_summary_from_stored(&project_id, t))
                .collect(),
            project_id,
        }
    }
}

/// Compose the PTY `tab_id` key from a project id + the raw (per-
/// project-unique) tab id stored in `projects.json`. This function is
/// the SINGLE Rust-side source of the composition formula. The
/// companion / mobile side receives the composed value on the wire; the
/// desktop React side has an equivalent function
/// `makeTabKey(projectId, tabId)` in
/// `src/screens/workspace/workspace.helpers.ts` that MUST produce the
/// same string for the same inputs. A drift between the two produces
/// two separate PtyMap entries for the "same" tab and mobile / desktop
/// stop sharing a shell (see #85 discussion for the bug that motivated
/// this).
///
/// Regression tests: `compose_tab_id_matches_desktop_makeTabKey` here
/// pins the Rust side; `src/screens/workspace/workspace.helpers.test.ts`
/// pins the desktop React side. If either changes without a matching
/// change on the other, both tests break.
pub fn compose_tab_id(project_id: &str, raw_tab_id: &str) -> String {
    format!("{project_id}:{raw_tab_id}")
}

fn tab_summary_from_stored(project_id: &str, t: StoredTab) -> TabSummary {
    TabSummary {
        tab_id: compose_tab_id(project_id, &t.id),
        label: t.label,
        cwd: t.last_cwd.clone(),
        agent_id: t.agent_id,
        full_permissions: t.full_permissions,
        cmd: t.cmd,
        last_cwd: t.last_cwd,
        pinned: false,
        user_renamed: t.user_renamed,
        // Filled in at read time by projects_with_spawn_status().
        is_spawned: false,
        // Renderer-owned signals. Absent on a cold-start disk load,
        // populated once React syncs through sync_projects_to_wss.
        agent_state: t.agent_state,
        agent_state_at: t.agent_state_at,
        last_active_at: t.last_active_at,
        agent_kind: t.agent_kind,
        agent_title: t.agent_title,
        agent_msg: t.agent_msg,
        agent_progress: t.agent_progress,
        agent_children: t.agent_children,
        will_resume: t.resume.as_ref().map(crate::agents::restore::may_restart),
        program: t.program,
        runtime_key: t.runtime_key,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::HashMap;
    use std::sync::Arc;

    fn empty_pty_map() -> PtyMap {
        Arc::new(Mutex::new(HashMap::new()))
    }

    #[test]
    fn hydrated_flag_starts_false_and_flips_on_set() {
        let cache = ProjectsCache::new();
        assert!(!cache.is_hydrated());
        cache.set_hydrated();
        assert!(cache.is_hydrated());
        // Idempotent.
        cache.set_hydrated();
        assert!(cache.is_hydrated());
    }

    #[test]
    fn empty_cache_yields_empty_projects() {
        let cache = ProjectsCache::new();
        assert!(
            cache
                .projects_with_spawn_status(&empty_pty_map())
                .is_empty()
        );
    }

    #[test]
    fn set_replaces_and_bumps_version() {
        let cache = ProjectsCache::new();
        let mut rx = cache.subscribe_changes();
        assert_eq!(*rx.borrow(), 0);

        cache.set(vec![ProjectSummary {
            project_id: "p1".into(),
            name: "proj".into(),
            path: None,
            pinned: false,
            is_expanded: true,
            tabs: vec![],
        }]);
        assert_eq!(*rx.borrow_and_update(), 1);

        cache.set(vec![]);
        assert_eq!(*rx.borrow(), 2);
    }

    #[test]
    fn multiple_subscribers_all_see_changes() {
        let cache = ProjectsCache::new();
        let a = cache.subscribe_changes();
        let b = cache.subscribe_changes();
        cache.set(vec![]);
        assert_eq!(*a.borrow(), 1);
        assert_eq!(*b.borrow(), 1);
    }

    #[test]
    fn load_from_disk_parses_desktop_schema() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("projects.json");
        let contents = json!({
            "projects": [
                {
                    "id": "control-center",
                    "name": "control-center",
                    "path": "/tmp/cc",
                    "pinned": false,
                    "isExpanded": true,
                    "tabs": [
                        {
                            "id": "shell",
                            "label": "shell",
                            "cmd": "zsh",
                            "pinned": false,
                            "lastCwd": "/tmp/cc",
                            "userRenamed": false
                        }
                    ]
                }
            ]
        });
        std::fs::write(&path, serde_json::to_vec(&contents).unwrap()).unwrap();

        let projects = ProjectsCache::load_from_disk(tmp.path()).unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].project_id, "control-center");
        assert_eq!(projects[0].path.as_deref(), Some("/tmp/cc"));
        assert!(projects[0].is_expanded);
        assert_eq!(projects[0].tabs.len(), 1);
        let tab = &projects[0].tabs[0];
        // tab_id is composed as `<projectId>:<rawTabId>` to match the
        // desktop's makeTabKey() convention. Raw tab id in projects.json
        // was "shell"; composed with project "control-center" gives:
        assert_eq!(tab.tab_id, "control-center:shell");
        assert_eq!(tab.label, "shell");
        assert_eq!(tab.cmd.as_deref(), Some("zsh"));
        assert_eq!(tab.last_cwd.as_deref(), Some("/tmp/cc"));
        // cwd defaults to last_cwd on the wire; consumers show whichever.
        assert_eq!(tab.cwd.as_deref(), Some("/tmp/cc"));
    }

    /// Pinning was removed, but a file written before that still carries the
    /// field on projects and tabs. It must load, and nothing reports a pin.
    #[test]
    fn a_projects_file_written_while_pinning_existed_still_loads() {
        let tmp = tempfile::tempdir().unwrap();
        let contents = json!({
            "projects": [{
                "id": "p1",
                "name": "pinned project",
                "pinned": true,
                "isExpanded": true,
                "tabs": [{ "id": "shell", "label": "shell", "pinned": true }]
            }]
        });
        std::fs::write(
            tmp.path().join("projects.json"),
            serde_json::to_vec(&contents).unwrap(),
        )
        .unwrap();

        let projects = ProjectsCache::load_from_disk(tmp.path()).expect("must load");
        assert_eq!(projects[0].name, "pinned project");
        assert!(!projects[0].pinned);
        assert_eq!(projects[0].tabs[0].tab_id, "p1:shell");
        assert!(!projects[0].tabs[0].pinned);
    }

    #[test]
    fn load_from_disk_returns_none_on_missing_file() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(ProjectsCache::load_from_disk(tmp.path()).is_none());
    }

    /// Pins the `tab_id` composition to `<projectId>:<rawTabId>`. Must
    /// stay in sync with the companion-side pin in
    /// `companion/src/screens/workspace/tab-key.shape.test.ts` and with
    /// the desktop-side `makeTabKey` in
    /// `src/screens/workspace/workspace.helpers.ts`. If any of the
    /// three drifts, mobile and desktop stop sharing PTY sessions for
    /// the "same" tab; both tests should surface the drift on the CI
    /// side that changed.
    #[test]
    fn compose_tab_id_matches_desktop_makeTabKey() {
        assert_eq!(
            compose_tab_id("control-center", "shell-a9e7"),
            "control-center:shell-a9e7",
        );
        // Edge case: colons in the raw id (shouldn't occur in practice
        // but the composition must not smuggle its own delimiter into
        // parseable state).
        assert_eq!(compose_tab_id("p", "a:b"), "p:a:b");
    }

    #[test]
    fn find_tab_returns_summary_across_projects() {
        let cache = ProjectsCache::new();
        cache.set(vec![
            ProjectSummary {
                project_id: "p1".into(),
                name: "one".into(),
                path: None,
                pinned: false,
                is_expanded: true,
                tabs: vec![TabSummary {
                    tab_id: "t1".into(),
                    label: "a".into(),
                    cwd: None,
                    cmd: None,
                    last_cwd: Some("/tmp".into()),
                    pinned: false,
                    user_renamed: false,
                    is_spawned: false,
                    ..Default::default()
                }],
            },
            ProjectSummary {
                project_id: "p2".into(),
                name: "two".into(),
                path: None,
                pinned: false,
                is_expanded: true,
                tabs: vec![TabSummary {
                    tab_id: "t2".into(),
                    label: "b".into(),
                    cwd: None,
                    cmd: Some("bash".into()),
                    last_cwd: None,
                    pinned: false,
                    user_renamed: false,
                    is_spawned: false,
                    ..Default::default()
                }],
            },
        ]);
        let t1 = cache.find_tab("t1").expect("t1 should be found");
        assert_eq!(t1.last_cwd.as_deref(), Some("/tmp"));
        let t2 = cache.find_tab("t2").expect("t2 should be found");
        assert_eq!(t2.cmd.as_deref(), Some("bash"));
        assert!(cache.find_tab("t3").is_none());
    }

    #[test]
    fn projects_with_spawn_status_flags_live_tabs() {
        let cache = ProjectsCache::new();
        cache.set(vec![ProjectSummary {
            project_id: "p1".into(),
            name: "proj".into(),
            path: None,
            pinned: false,
            is_expanded: true,
            tabs: vec![
                TabSummary {
                    tab_id: "t1".into(),
                    label: "a".into(),
                    cwd: None,
                    cmd: None,
                    last_cwd: None,
                    pinned: false,
                    user_renamed: false,
                    is_spawned: false,
                    ..Default::default()
                },
                TabSummary {
                    tab_id: "t2".into(),
                    label: "b".into(),
                    cwd: None,
                    cmd: None,
                    last_cwd: None,
                    pinned: false,
                    user_renamed: false,
                    is_spawned: false,
                    ..Default::default()
                },
            ],
        }]);

        // Populate PtyMap so t1 is spawned, t2 is sleeping. We cannot
        // trivially construct a PtyHandle for a unit test (it holds
        // portable-pty trait objects); wrap the map access minimally.
        // The check is `contains_key` so we insert a synthetic entry.
        // Rebuild via unsafe transmute would be worse; use the same
        // approach the pre-Phase-A tests used - skip PtyHandle
        // construction and cover the branch in the integration test.
        //
        // Here we just verify the empty-map path: all tabs come back as
        // is_spawned=false.
        let projects = cache.projects_with_spawn_status(&empty_pty_map());
        assert!(!projects[0].tabs[0].is_spawned);
        assert!(!projects[0].tabs[1].is_spawned);
    }

    /// Two projects as the renderer syncs them after `shell` moved from `a`
    /// to `b`, where it took the id `shell-1a2b` because `b` had a `shell`.
    fn cache_after_a_move() -> ProjectsCache {
        let payload = serde_json::json!([
            { "id": "a", "name": "Aye", "tabs": [] },
            { "id": "b", "name": "Bee", "path": "/tmp/b", "tabs": [
                { "id": "shell", "label": "shell", "cmd": "" },
                { "id": "shell-1a2b", "label": "shell", "cmd": "", "runtimeKey": "a:shell" }
            ] }
        ]);
        let stored: Vec<StoredProject> = serde_json::from_value(payload).unwrap();
        let cache = ProjectsCache::new();
        cache.set(stored.into_iter().map(Into::into).collect());
        cache
    }

    #[test]
    fn a_moved_tab_is_listed_at_its_new_place_and_streams_from_its_terminal() {
        let cache = cache_after_a_move();
        let (tab, path) = cache.find_tab_with_project_path("b:shell-1a2b").unwrap();
        assert_eq!(tab.stream_key(), "a:shell");
        assert_eq!(path.as_deref(), Some("/tmp/b"));
        assert_eq!(cache.stream_key_for("b:shell-1a2b"), "a:shell");
        // The tab that was always in `b` is untouched by the move.
        assert_eq!(cache.stream_key_for("b:shell"), "b:shell");
    }

    #[test]
    fn a_phone_that_had_the_tab_open_still_reaches_its_terminal_by_the_old_id() {
        let cache = cache_after_a_move();
        assert_eq!(cache.stream_key_for("a:shell"), "a:shell");
        let (tab, _) = cache.find_tab_with_project_path("a:shell").unwrap();
        assert_eq!(tab.tab_id, "b:shell-1a2b");
        assert_eq!(cache.stream_key_for("nowhere:tab"), "nowhere:tab");
    }

    #[test]
    fn a_terminal_key_resolves_to_where_its_tab_is_now() {
        let cache = cache_after_a_move();
        assert_eq!(
            cache.place_of_stream("a:shell"),
            Some(TabPlace {
                project_id: "b".into(),
                project_name: "Bee".into(),
                tab_id: "shell-1a2b".into(),
            })
        );
        assert_eq!(cache.place_of_stream("b:shell").unwrap().tab_id, "shell");
        assert_eq!(cache.place_of_stream("a:gone"), None);
    }

    #[test]
    fn the_terminal_key_never_reaches_the_wire() {
        let cache = cache_after_a_move();
        let wire = serde_json::to_value(cache.projects_with_spawn_status(&empty_pty_map())).unwrap();
        let text = wire.to_string();
        assert!(!text.contains("runtime_key") && !text.contains("runtimeKey"), "{text}");
        assert_eq!(wire[1]["tabs"][1]["tab_id"], "b:shell-1a2b");
    }

    /// The renderer sends camelCase JSON through `sync_projects_to_wss`.
    /// This pins the exact seam where that payload becomes a wire
    /// `TabSummary`: if either side renames a field, mobile silently loses
    /// agent state or recency rather than failing loudly.
    #[test]
    fn renderer_sync_payload_carries_agent_state_and_recency() {
        let json = serde_json::json!({
            "id": "p1",
            "name": "browseros",
            "path": "/tmp/browseros",
            "pinned": false,
            "isExpanded": true,
            "tabs": [{
                "id": "t1",
                "label": "claude",
                "cmd": "",
                "pinned": false,
                "lastCwd": "/tmp",
                "userRenamed": false,
                "agentState": "awaiting",
                "agentStateAt": 1_700_000_000_123_u64,
                "lastActiveAt": 1_700_000_000_456_u64,
                "agentId": "claude-code",
                "fullPermissions": true
            }]
        });

        let stored: StoredProject =
            serde_json::from_value(json).expect("renderer payload must deserialise");
        let summary: ProjectSummary = stored.into();
        let tab = &summary.tabs[0];

        assert_eq!(tab.agent_state.as_deref(), Some("awaiting"));
        assert_eq!(tab.agent_state_at, Some(1_700_000_000_123));
        assert_eq!(tab.last_active_at, Some(1_700_000_000_456));
        assert_eq!(tab.agent_id.as_deref(), Some("claude-code"));
        assert_eq!(tab.full_permissions, Some(true));
        assert_eq!(tab.tab_id, "p1:t1", "tab_id stays the composed key");
    }

    /// The same seam for what the agent reports about itself. The child
    /// records cross three boundaries unchanged (agent to Rust, Rust to the
    /// renderer, renderer back to Rust), so a rename anywhere in that chain
    /// loses the subagent rows silently.
    #[test]
    fn renderer_sync_payload_carries_the_agents_own_report() {
        let json = serde_json::json!({
            "id": "p1",
            "name": "browseros",
            "tabs": [{
                "id": "t1",
                "label": "claude",
                "agentState": "awaiting",
                "agentKind": "permission",
                "agentTitle": "Count files in directory",
                "agentMsg": "Allow edit to src/lib.rs?",
                "agentProgress": 40,
                "agentChildren": [{
                    "id": "startup/hooks",
                    "state": "awaiting",
                    "title": "Approve hooks",
                    "msg": "Allow?",
                    "progress": 10,
                    "updatedAt": 1_700_000_000_123_u64
                }]
            }]
        });

        let stored: StoredProject =
            serde_json::from_value(json).expect("renderer payload must deserialise");
        let summary: ProjectSummary = stored.into();
        let tab = &summary.tabs[0];

        assert_eq!(tab.agent_kind.as_deref(), Some("permission"));
        assert_eq!(tab.agent_title.as_deref(), Some("Count files in directory"));
        assert_eq!(tab.agent_msg.as_deref(), Some("Allow edit to src/lib.rs?"));
        assert_eq!(tab.agent_progress, Some(40));
        assert_eq!(tab.agent_children.len(), 1);

        let child = &tab.agent_children[0];
        assert_eq!(child.id, "startup/hooks");
        assert_eq!(child.state, "awaiting");
        assert_eq!(child.title.as_deref(), Some("Approve hooks"));
        assert_eq!(child.progress, Some(10));
        assert_eq!(child.updated_at, 1_700_000_000_123);

        // Outbound it is snake_case like every other wire field, whatever
        // the renderer called it on the way in.
        let wire = serde_json::to_value(child).expect("a child must serialise");
        assert!(wire.get("updated_at").is_some(), "{wire}");
        assert!(wire.get("updatedAt").is_none(), "{wire}");
    }

    /// The agent id vocabulary is shared with the Rust agent registry:
    /// mobile looks the id up in a brand table keyed by exactly these
    /// strings, so a tab carrying an id no profile knows would render as
    /// an unbranded fallback on the phone while the desktop draws a mark.
    #[test]
    fn renderer_agent_ids_resolve_in_the_agent_registry() {
        for id in [
            "claude-code",
            "codex",
            "opencode",
            "amp",
            "kilo",
            "kimi",
            "mastracode",
        ] {
            assert!(
                crate::agents::by_id(id).is_some(),
                "mobile brand table key {id} has no AgentProfile"
            );
        }
    }

    /// A projects.json written before this change has none of the three
    /// fields. Cold start must still load rather than fail to parse.
    #[test]
    fn disk_payload_without_the_new_fields_still_loads() {
        let json = serde_json::json!({
            "id": "p1",
            "name": "legacy",
            "tabs": [{ "id": "t1", "label": "shell" }]
        });

        let stored: StoredProject =
            serde_json::from_value(json).expect("legacy payload must deserialise");
        let summary: ProjectSummary = stored.into();
        let tab = &summary.tabs[0];

        assert!(tab.agent_state.is_none());
        assert!(tab.agent_state_at.is_none());
        assert!(tab.last_active_at.is_none());
        assert!(tab.agent_id.is_none());
        assert!(tab.full_permissions.is_none());
        assert!(tab.agent_kind.is_none());
        assert!(tab.agent_msg.is_none());
        assert!(tab.agent_children.is_empty());
        assert!(tab.will_resume.is_none());
    }

    /// The record is written by the renderer and read back on the next start,
    /// so the disk names and the struct names have to agree. A rename on
    /// either side loses the record silently: the tab simply never resumes.
    #[test]
    fn a_tab_round_trips_what_it_was_running() {
        let json = serde_json::json!({
            "id": "p1",
            "name": "agent-terminal",
            "tabs": [{
                "id": "t1",
                "label": "claude",
                "resume": {
                    "program": "claude",
                    "argv": ["claude", "--model", "sonnet"],
                    "cwd": "/tmp/agent-terminal",
                    "agentId": "claude-code",
                    "sessionId": "1a2b3c",
                    "recordedAt": 1_765_000_000_500_u64
                }
            }]
        });

        let stored: StoredProject =
            serde_json::from_value(json).expect("a record must deserialise");
        let record = stored.tabs[0]
            .resume
            .as_ref()
            .expect("the record must survive the parse");
        assert_eq!(record.program, "claude");
        assert_eq!(record.argv, ["claude", "--model", "sonnet"]);
        assert_eq!(record.cwd, "/tmp/agent-terminal");
        assert_eq!(record.agent_id.as_deref(), Some("claude-code"));
        assert_eq!(record.session_id.as_deref(), Some("1a2b3c"));
        // Milliseconds. A record kept in seconds reads as 1970 the first
        // time it is compared against any other timestamp on the tab.
        assert_eq!(record.recorded_at, 1_765_000_000_500);

        // Back out to disk under the names the renderer wrote.
        let wire = serde_json::to_value(&stored.tabs[0]).expect("a tab must serialise");
        let back = wire.get("resume").expect("the record must serialise");
        assert!(back.get("program").is_some(), "{back}");
        assert!(back.get("agentId").is_some(), "{back}");
        assert!(back.get("sessionId").is_some(), "{back}");
        assert!(back.get("recordedAt").is_some(), "{back}");

        let summary: ProjectSummary = stored.into();
        assert_eq!(
            summary.tabs[0].will_resume,
            Some(true),
            "a client is told the tab will come back"
        );
    }

    /// Discovery by newest transcript is the fallback for exactly this
    /// record: one written by a build that had nothing to pin with.
    #[test]
    fn a_record_written_before_anything_pinned_still_loads() {
        let json = serde_json::json!({
            "id": "p1",
            "name": "agent-terminal",
            "tabs": [{
                "id": "t1",
                "label": "claude",
                "resume": {
                    "argv": ["claude"],
                    "cwd": "/tmp/agent-terminal",
                    "agentId": "claude-code",
                    "recordedAt": 1_765_000_000_500_u64
                }
            }]
        });
        let stored: StoredProject = serde_json::from_value(json).expect("it must parse");
        let record = stored.tabs[0].resume.as_ref().expect("the record survives");
        assert!(record.session_id.is_none());
    }

    /// A program with no recipe is recorded by name alone. This file is
    /// plaintext, and an arbitrary command line can carry a bearer token or a
    /// database URL, so nothing writes one for a program that could not be
    /// started again anyway.
    #[test]
    fn a_program_the_registry_does_not_know_is_recorded_by_name_alone() {
        let json = serde_json::json!({
            "id": "p1",
            "name": "agent-terminal",
            "tabs": [{
                "id": "t1",
                "label": "dev",
                "resume": {
                    "program": "npm",
                    "cwd": "/tmp/agent-terminal",
                    "recordedAt": 1_765_000_000_500_u64
                }
            }]
        });
        let stored: StoredProject = serde_json::from_value(json).expect("it must parse");
        let record = stored.tabs[0].resume.as_ref().expect("the record survives");
        assert_eq!(record.program, "npm");
        assert!(record.agent_id.is_none());
        assert!(record.argv.is_empty());

        // Kept, and said out loud to be going nowhere. A client that was
        // told nothing would draw the same tab as one with no record at all.
        let summary: ProjectSummary = stored.clone().into();
        assert_eq!(summary.tabs[0].will_resume, Some(false));

        // And nothing empty is written back out, so the record on disk stays
        // the name it was.
        let wire = serde_json::to_value(&stored.tabs[0]).expect("a tab must serialise");
        let back = wire.get("resume").expect("the record must serialise");
        assert!(back.get("argv").is_none(), "{back}");
        assert!(back.get("agentId").is_none(), "{back}");
    }

    /// A record written by a build that named its program only by its agent
    /// id still loads, and is still judged by that id.
    #[test]
    fn a_record_written_without_a_program_name_still_loads() {
        let json = serde_json::json!({
            "id": "p1",
            "name": "agent-terminal",
            "tabs": [{
                "id": "t1",
                "label": "claude",
                "resume": {
                    "argv": ["claude"],
                    "cwd": "/tmp/agent-terminal",
                    "agentId": "claude-code",
                    "recordedAt": 1_765_000_000_500_u64
                }
            }]
        });
        let stored: StoredProject = serde_json::from_value(json).expect("it must parse");
        let record = stored.tabs[0].resume.as_ref().expect("the record survives");
        assert!(record.program.is_empty());
        assert_eq!(record.agent_id.as_deref(), Some("claude-code"));
    }

    /// A recognised agent with no recipe is the other half of the same
    /// story: the record is real, and the answer is still no.
    #[test]
    fn an_agent_with_no_recipe_is_recorded_and_told_not_to_be_coming_back() {
        let json = serde_json::json!({
            "id": "p1",
            "name": "agent-terminal",
            "tabs": [{
                "id": "t1",
                "label": "opencode",
                "resume": {
                    "program": "opencode",
                    "argv": ["opencode"],
                    "cwd": "/tmp/agent-terminal",
                    "agentId": "opencode",
                    "recordedAt": 1_765_000_000_500_u64
                }
            }]
        });
        let stored: StoredProject = serde_json::from_value(json).expect("it must parse");
        let summary: ProjectSummary = stored.into();
        assert_eq!(summary.tabs[0].will_resume, Some(false));
    }

    /// What crosses the wire is the verdict alone. The argv can hold an API
    /// key passed as a flag value and an absolute home path, neither of which
    /// a phone needs to draw a pill.
    #[test]
    fn the_command_line_never_reaches_the_wire() {
        let json = serde_json::json!({
            "id": "p1",
            "name": "agent-terminal",
            "tabs": [{
                "id": "t1",
                "label": "claude",
                "resume": {
                    "argv": ["claude", "--api-key", "sk-not-a-real-key"],
                    "cwd": "/Users/somebody/code",
                    "agentId": "claude-code",
                    "recordedAt": 1_765_000_000_500_u64
                }
            }]
        });

        let stored: StoredProject = serde_json::from_value(json).expect("must deserialise");
        let summary: ProjectSummary = stored.into();
        let wire = serde_json::to_value(&summary.tabs[0]).expect("must serialise");
        let text = wire.to_string();
        assert!(!text.contains("sk-not-a-real-key"), "{text}");
        assert!(!text.contains("/Users/somebody/code"), "{text}");
        assert!(wire.get("will_resume").is_some(), "{text}");
    }
}
