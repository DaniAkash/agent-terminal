//! Native OS notification service — fully agent-agnostic.
//!
//! `NotificationService` is the **single owner** of OS notification firing,
//! suppression, permission, and click routing. It exposes a thin opaque
//! `maybe_notify(tab_id, agent_id, state, message, kind)` API that callers
//! (today: `AgentTurnMod`) invoke when an agent transitions state.
//!
//! ## Two backends, swapped at compile time
//!
//! | Profile | Backend | Banners | Click callbacks |
//! |---|---|---|---|
//! | Debug builds and non-macOS | `tauri-plugin-notification` | visible | no click callbacks |
//! | macOS release | `user-notify` | visible | native per-notification click callbacks |
//!
//! **Why split:** Tauri's notification plugin has zero click-handling
//! capability on desktop (verified via plugin source + docs + maintainer
//! statement on tauri-apps/plugins-workspace#2150) AND in dev mode it
//! attributes notifications to `com.apple.Terminal` rather than our app.
//! `user-notify` properly registers as the source app and delivers click
//! events with our embedded routing data — but requires a code-signed
//! binary, so it can't run in `tauri:dev`.
//!
//! Result: dev gets visible banners for development feedback (no click
//! routing — clicks just dismiss). Production gets the full
//! "click-and-land-on-the-right-tab" experience.
//!
//! ## Agent-agnosticism
//!
//! The service knows nothing about specific agents. It receives an `agent_id`
//! string and looks up the display name from the agent registry. Adding a
//! new agent = one entry in the registry + one new mod that calls into here.
//! Architecture-conformance test enforces no agent-specific code in the
//! frontend bridge module.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};

use crate::program_status::PsKind;
use crate::projects_cache::ProjectsCache;
use crate::push::PushService;
use crate::session_label::session_label;

// ─── Public types ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum AgentNotifyState {
    Idle,
    InProgress,
    Awaiting,
    Completed,
    Error,
}

impl AgentNotifyState {
    fn fires_notification(self) -> bool {
        matches!(self, Self::Awaiting | Self::Completed | Self::Error)
    }

    /// Sound name used by the dev backend (tauri-plugin-notification). The
    /// release backend (user-notify) uses macOS's default category sound;
    /// per-state distinction can be added later via NotificationCategory.
    #[allow(dead_code)]
    fn sound(self) -> &'static str {
        match self {
            Self::Awaiting => "Glass",
            Self::Completed => "Pop",
            Self::Error => "Basso",
            _ => "default",
        }
    }
}

/// What the banner says when the agent gave no words of its own.
///
/// `kind` narrows the blocked case from "something wants you" to the thing it
/// actually wants, which is the one decision the user can act on from a glance
/// at a banner. `None` means the state does not notify at all.
fn default_body(state: AgentNotifyState, kind: Option<PsKind>) -> Option<&'static str> {
    match (state, kind) {
        (AgentNotifyState::Awaiting, Some(PsKind::Permission)) => Some("Needs your approval"),
        (AgentNotifyState::Awaiting, Some(PsKind::Question)) => Some("Needs your answer"),
        (AgentNotifyState::Awaiting, Some(PsKind::Auth)) => Some("Needs you to sign in"),
        (AgentNotifyState::Awaiting, None) => Some("Needs your attention"),
        (AgentNotifyState::Completed, _) => Some("Turn complete"),
        (AgentNotifyState::Error, _) => Some("Reported an error"),
        _ => None,
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct ProjectInfo {
    pub id: String,
    pub name: String,
}

// ─── Service ─────────────────────────────────────────────────────────────────

pub struct NotificationService {
    app: AppHandle,
    inner: Mutex<Inner>,
    /// Set once at startup, after `PushService` exists. `Option` because
    /// the two are mutually referential at wiring time and the paired
    /// token store that `PushService` needs is built later in setup than
    /// this service is.
    push: Mutex<Option<Arc<PushService>>>,
    /// Release-mode only: handle to the user-notify NotificationManager. Held
    /// for its lifetime so the registered click callback stays alive.
    /// Wrapped in Mutex<Option<...>> so it can be initialized lazily after
    /// the service is wrapped in Arc.
    #[cfg(all(not(debug_assertions), target_os = "macos"))]
    manager: Mutex<Option<std::sync::Arc<dyn user_notify::NotificationManager>>>,
    /// Release-mode only: the live notification for each tab, so the next
    /// one for that tab can close it first. In memory only, so a restart
    /// forgets what is still on screen. The crate generates its own
    /// identifier per request, which is the reason this map exists at all
    /// rather than reposting under a stable id.
    #[cfg(not(debug_assertions))]
    handles: Mutex<HashMap<String, Box<dyn user_notify::NotificationHandle>>>,
}

struct Inner {
    projects: HashMap<String, ProjectInfo>,
    active_tab: Option<String>,
    app_foreground: bool,
    last_state: HashMap<String, AgentNotifyState>,
    /// Firing transitions per tab since the user last dealt with it.
    /// Both surfaces replace a tab's previous notification, so this is
    /// the only thing distinguishing one swallowed event from five.
    updates: HashMap<String, u32>,
    permission_resolved: bool,
    permission_granted: bool,
    enabled: bool,
}

impl NotificationService {
    pub fn new(app: AppHandle) -> Arc<Self> {
        let svc = Arc::new(Self {
            app,
            push: Mutex::new(None),
            inner: Mutex::new(Inner {
                projects: HashMap::new(),
                active_tab: None,
                app_foreground: true,
                last_state: HashMap::new(),
                updates: HashMap::new(),
                permission_resolved: false,
                permission_granted: false,
                enabled: true,
            }),
            #[cfg(all(not(debug_assertions), target_os = "macos"))]
            manager: Mutex::new(None),
            #[cfg(not(debug_assertions))]
            handles: Mutex::new(HashMap::new()),
        });
        backend::init(&svc);
        svc
    }

    /// Wire the phone-escalation half. Called once during setup, after
    /// the paired token store is available.
    pub fn attach_push(&self, push: Arc<PushService>) {
        *self.push.lock().unwrap() = Some(push);
    }

    fn push(&self) -> Option<Arc<PushService>> {
        self.push.lock().unwrap().clone()
    }

    pub fn set_projects(&self, projects: Vec<ProjectInfo>) {
        let mut inner = self.inner.lock().unwrap();
        inner.projects.clear();
        for p in projects {
            inner.projects.insert(p.id.clone(), p);
        }
    }

    pub fn set_active_tab(&self, composite_tab_id: Option<String>) {
        // The seen oracle, half one. Compute under the lock, dispatch
        // after it drops: PushService takes its own mutex and the tick
        // loop would invert the order.
        let seen_tab = {
            let mut inner = self.inner.lock().unwrap();
            inner.active_tab = composite_tab_id.clone();
            let seen = if inner.app_foreground { composite_tab_id } else { None };
            // Seeing the tab retires its count with it, so the next
            // notification counts from zero rather than from what the
            // user has already read.
            if let Some(tab) = seen.as_deref() {
                inner.updates.remove(tab);
            }
            seen
        };
        if let (Some(tab), Some(push)) = (seen_tab, self.push()) {
            push.mark_seen(&tab);
        }
    }

    pub fn set_app_focus(&self, focused: bool) {
        // The seen oracle, half two. Returning to the window with the
        // notifying tab already active is the user demonstrating they
        // read it.
        let seen_tab = {
            let mut inner = self.inner.lock().unwrap();
            inner.app_foreground = focused;
            let seen = if focused { inner.active_tab.clone() } else { None };
            if let Some(tab) = seen.as_deref() {
                inner.updates.remove(tab);
            }
            seen
        };
        if let (Some(tab), Some(push)) = (seen_tab, self.push()) {
            push.mark_seen(&tab);
        }
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.inner.lock().unwrap().enabled = enabled;
    }

    pub fn cancel(&self, composite_tab_id: &str) {
        {
            let mut inner = self.inner.lock().unwrap();
            inner.last_state.remove(composite_tab_id);
            inner.updates.remove(composite_tab_id);
        }
        if let Some(push) = self.push() {
            push.forget_tab(composite_tab_id);
        }
        backend::cancel(self, composite_tab_id);
    }

    /// Decide whether to fire and, if so, post the OS notification.
    ///
    /// All transition / suppression logic is synchronous and runs inside
    /// the Mutex lock. Backend dispatch happens after the lock drops.
    pub fn maybe_notify(
        self: Arc<Self>,
        composite_tab_id: String,
        agent_id: String,
        state: AgentNotifyState,
        message: Option<String>,
        kind: Option<PsKind>,
    ) {
        // Feed the push service every transition, firing or not, so its
        // send-time revalidation has something current to compare
        // against. Done before taking our own lock, never while holding
        // it.
        if let Some(push) = self.push() {
            push.note_state(&composite_tab_id, state);
        }

        let draft = {
            let mut inner = self.inner.lock().unwrap();

            if !inner.enabled {
                eprintln!(
                    "[notifications] suppressed (master toggle off): tab={composite_tab_id} state={state:?}"
                );
                return;
            }

            let prev = inner.last_state.get(&composite_tab_id).copied();

            // Non-firing states (idle / in-progress) update last_state so
            // future transitions are correctly detected (e.g. Completed →
            // InProgress → Completed must fire the second Completed because
            // an intermediate state happened).
            if !state.fires_notification() {
                inner.last_state.insert(composite_tab_id.clone(), state);
                return;
            }

            // Same state as last NOTIFIED state — already covered, no refire.
            if Some(state) == prev {
                return;
            }

            // Suppression check (window foreground AND active tab match).
            // CRITICAL: we deliberately do NOT update last_state when
            // suppressing, so that if the user moves to a different tab
            // and the SAME state arrives again, it will fire correctly.
            // (Future: tighten with xterm-focus signal — see plan rev 2026-04-29.)
            if inner.app_foreground
                && inner.active_tab.as_deref() == Some(composite_tab_id.as_str())
            {
                eprintln!(
                    "[notifications] suppressed (foreground+active): tab={composite_tab_id} state={state:?}"
                );
                return;
            }

            // Past suppression — record the state we're about to notify for
            // so a duplicate transition into the same state won't double-fire.
            inner.last_state.insert(composite_tab_id.clone(), state);
            let updates = {
                let counter = inner.updates.entry(composite_tab_id.clone()).or_insert(0);
                *counter = counter.saturating_add(1);
                *counter
            };

            // Split composite tab id — frontend's navigateToTab expects
            // (project_id, tab_id_within_project). The split must succeed;
            // malformed composites get dropped rather than misrouted.
            let (project_id, tab_id_in_project) = match composite_tab_id.split_once(':') {
                Some((p, t)) if !p.is_empty() && !t.is_empty() => {
                    (p.to_string(), t.to_string())
                }
                _ => {
                    eprintln!(
                        "[notifications] malformed composite tab id: {composite_tab_id}"
                    );
                    return;
                }
            };

            let project_name = inner
                .projects
                .get(&project_id)
                .map(|p| p.name.clone())
                .unwrap_or_else(|| project_id.clone());

            // Resolved the same way the tab's own label is, so the subtitle and
            // the sidebar never name the same program differently.
            let display_name = crate::agents::display_name(&agent_id);

            let body = match message {
                Some(m) if !m.trim().is_empty() => m,
                _ => match default_body(state, kind) {
                    Some(b) => b.to_string(),
                    None => return,
                },
            };

            Draft {
                composite_tab_id: composite_tab_id.clone(),
                project_id,
                tab_id_in_project,
                agent_id: agent_id.clone(),
                project_name,
                display_name,
                body,
                updates,
                state,
                kind,
            }
        };

        // Deliberately after the `inner` guard is dropped: the projects
        // cache takes its own lock, and the two nest in the opposite
        // order elsewhere.
        let payload = self.compose(draft);

        // Async firing path — backend chooses how to deliver.
        let svc = self;
        tauri::async_runtime::spawn(async move {
            // Scheduled before the permission check on purpose. A user
            // who revoked macOS notification permission is exactly the
            // user who wants their phone to work, so phone escalation
            // must not be gated on the Mac's own banner succeeding.
            if let Some(push) = svc.push() {
                push.schedule(crate::push::ScheduleRequest {
                    composite_tab_id: &payload.composite_tab_id,
                    project_id: &payload.project_id,
                    tab_id_in_project: &payload.tab_id_in_project,
                    agent_id: &payload.agent_id,
                    state: payload.state,
                    kind: payload.kind,
                    title: &payload.title,
                    subtitle: &payload.subtitle,
                    body: &payload.body,
                    updates: payload.updates,
                });
            }
            if !svc.ensure_permission().await {
                eprintln!("[notifications] permission denied — skipping");
                return;
            }
            backend::fire(&svc, payload).await;
        });
    }

    /// Name the tab in the title, and move the agent to the subtitle.
    ///
    /// The tab is what the title was missing: several tabs in one project
    /// otherwise produce notifications that read identically. The agent
    /// name keeps its place on the surfaces that render a subtitle, and
    /// is simply absent on the ones that do not.
    fn compose(&self, draft: Draft) -> FirePayload {
        let cache = self.app.try_state::<Arc<ProjectsCache>>();
        let place = cache.as_ref().and_then(|c| c.place_of_stream(&draft.composite_tab_id));
        let draft = draft.relocated(place);
        let tab_label = cache
            .and_then(|cache| cache.find_tab(&draft.composite_tab_id))
            .map(|tab| session_label(&tab, None));

        let title = match tab_label {
            // An agent tab sitting at the project root resolves to the
            // project's own directory, and "/x · x" reads as a bug.
            Some(label) if label.trim_start_matches('/') == draft.project_name => {
                draft.project_name.clone()
            }
            Some(label) => format!("{label} · {}", draft.project_name),
            None => draft.project_name.clone(),
        };

        FirePayload {
            composite_tab_id: draft.composite_tab_id,
            project_id: draft.project_id,
            tab_id_in_project: draft.tab_id_in_project,
            agent_id: draft.agent_id,
            title,
            subtitle: draft.display_name,
            body: draft.body,
            updates: draft.updates,
            state: draft.state,
            kind: draft.kind,
        }
    }

    async fn ensure_permission(&self) -> bool {
        {
            let inner = self.inner.lock().unwrap();
            if inner.permission_resolved {
                return inner.permission_granted;
            }
        }
        let outcome = backend::ensure_permission(self).await;
        match outcome {
            // OS gave us a real Yes/No — cache it for the rest of the session.
            // (macOS's permission state only changes via System Settings, and
            // even that only takes effect after restart for our app — so
            // caching is safe.)
            PermissionOutcome::Granted => {
                let mut inner = self.inner.lock().unwrap();
                inner.permission_resolved = true;
                inner.permission_granted = true;
                true
            }
            PermissionOutcome::Denied => {
                let mut inner = self.inner.lock().unwrap();
                inner.permission_resolved = true;
                inner.permission_granted = false;
                false
            }
            // Manager wasn't ready when we asked — almost certainly a startup
            // race where init() hadn't finished dispatching to the main thread
            // before the first notification fired. Don't cache; let the next
            // call retry. Otherwise the very first failed-because-unready
            // permission check would lock the service into "denied" forever.
            PermissionOutcome::NotReady => {
                eprintln!(
                    "[notifications] permission check ran before manager init completed — will retry on next notification"
                );
                false
            }
        }
    }
}

/// Result of a permission check from the backend. Distinguishes a real OS
/// answer (cacheable for the session) from a transient "manager not yet
/// initialized" condition (must be retried).
///
/// `NotReady` is only constructed by the release backend (where init runs
/// async via run_on_main_thread). The dev backend always returns a real
/// Granted/Denied because tauri-plugin-notification works synchronously.
/// Hence the `#[allow(dead_code)]` for dev builds — the variant exists in
/// both profiles for type stability but is unused in one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(dead_code)]
pub enum PermissionOutcome {
    Granted,
    Denied,
    NotReady,
}

#[derive(Debug)]
#[allow(dead_code)] // project_id + tab_id_in_project only used by release backend
/// The text that can be built while holding `inner`, before the projects
/// cache is consulted for the tab's name.
struct Draft {
    composite_tab_id: String,
    project_id: String,
    tab_id_in_project: String,
    agent_id: String,
    project_name: String,
    display_name: String,
    body: String,
    updates: u32,
    state: AgentNotifyState,
    kind: Option<PsKind>,
}

impl Draft {
    /// The draft addressed to where its tab is now. The terminal's key names
    /// the project it started in, which a tab moved since then has left, and
    /// a click or a push must land on the tab where it is.
    fn relocated(self, place: Option<crate::projects_cache::TabPlace>) -> Self {
        match place {
            Some(place) => Draft {
                project_id: place.project_id,
                tab_id_in_project: place.tab_id,
                project_name: place.project_name,
                ..self
            },
            None => self,
        }
    }
}

struct FirePayload {
    composite_tab_id: String,
    project_id: String,
    tab_id_in_project: String,
    /// Registry id, not the display name. The phone uses it to draw the
    /// same brand mark the desktop sidebar does.
    agent_id: String,
    title: String,
    /// Rendered only where the platform has a slot for it: the macOS
    /// release backend and iOS. Android has none and drops it.
    subtitle: String,
    body: String,
    updates: u32,
    state: AgentNotifyState,
    /// Why a blocked agent is blocked. Not display text, so it survives
    /// redaction and travels to the phone with the routing ids.
    kind: Option<PsKind>,
}

// ─── Tauri commands (frontend bridge) ────────────────────────────────────────

#[tauri::command]
pub async fn notif_set_projects(
    service: tauri::State<'_, Arc<NotificationService>>,
    projects: Vec<ProjectInfo>,
) -> Result<(), String> {
    service.set_projects(projects);
    Ok(())
}

#[tauri::command]
pub async fn notif_set_active_tab(
    service: tauri::State<'_, Arc<NotificationService>>,
    tab_id: Option<String>,
) -> Result<(), String> {
    service.set_active_tab(tab_id);
    Ok(())
}

#[tauri::command]
pub async fn notif_set_app_focus(
    service: tauri::State<'_, Arc<NotificationService>>,
    focused: bool,
) -> Result<(), String> {
    service.set_app_focus(focused);
    Ok(())
}

#[tauri::command]
pub async fn notif_set_enabled(
    service: tauri::State<'_, Arc<NotificationService>>,
    enabled: bool,
) -> Result<(), String> {
    service.set_enabled(enabled);
    Ok(())
}

#[tauri::command]
pub async fn notif_cancel(
    service: tauri::State<'_, Arc<NotificationService>>,
    tab_id: String,
) -> Result<(), String> {
    service.cancel(&tab_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_blocked_agent_says_what_it_is_waiting_for() {
        use AgentNotifyState::Awaiting;
        assert_eq!(default_body(Awaiting, Some(PsKind::Permission)), Some("Needs your approval"));
        assert_eq!(default_body(Awaiting, Some(PsKind::Question)), Some("Needs your answer"));
        assert_eq!(default_body(Awaiting, Some(PsKind::Auth)), Some("Needs you to sign in"));
        // An agent that blocks without naming a reason keeps the old copy.
        assert_eq!(default_body(Awaiting, None), Some("Needs your attention"));
    }

    #[test]
    fn the_terminal_states_read_the_same_whatever_the_kind() {
        for kind in [None, Some(PsKind::Permission)] {
            assert_eq!(default_body(AgentNotifyState::Completed, kind), Some("Turn complete"));
            assert_eq!(
                default_body(AgentNotifyState::Error, kind),
                Some("Reported an error")
            );
        }
    }

    fn draft(composite: &str) -> Draft {
        let (project_id, tab_id) = composite.split_once(':').unwrap();
        Draft {
            composite_tab_id: composite.into(),
            project_id: project_id.into(),
            tab_id_in_project: tab_id.into(),
            agent_id: "claude-code".into(),
            project_name: project_id.into(),
            display_name: "Claude Code".into(),
            body: "Turn complete".into(),
            updates: 1,
            state: AgentNotifyState::Completed,
            kind: None,
        }
    }

    #[test]
    fn a_moved_tab_is_notified_at_its_new_place() {
        use crate::projects_cache::TabPlace;
        let moved = draft("a:shell").relocated(Some(TabPlace {
            project_id: "b".into(),
            project_name: "Bee".into(),
            tab_id: "shell-1a2b".into(),
        }));
        assert_eq!(moved.composite_tab_id, "a:shell", "the terminal's key is unchanged");
        assert_eq!(moved.project_id, "b");
        assert_eq!(moved.tab_id_in_project, "shell-1a2b");
        assert_eq!(moved.project_name, "Bee");
    }

    #[test]
    fn a_tab_the_cache_does_not_know_keeps_the_place_in_its_key() {
        let kept = draft("a:shell").relocated(None);
        assert_eq!((kept.project_id.as_str(), kept.tab_id_in_project.as_str()), ("a", "shell"));
    }

    #[test]
    fn a_non_firing_state_has_no_body_at_all() {
        assert_eq!(default_body(AgentNotifyState::Idle, None), None);
        assert_eq!(default_body(AgentNotifyState::InProgress, None), None);
    }
}

// ─── Backend selection ───────────────────────────────────────────────────────

#[cfg(any(debug_assertions, not(target_os = "macos")))]
mod backend {
    //! Dev backend — `tauri-plugin-notification`.
    //!
    //! Visible banners for development feedback. **No click handling**:
    //! the plugin has no callback API on desktop, AND in dev mode it
    //! attributes the notification to `com.apple.Terminal` so even if we
    //! tried to detect clicks via window-focus events, macOS routes the
    //! activation to Terminal.app, not us. We deliberately do nothing on
    //! click — banners just dismiss. Production gets the real thing via
    //! the `user-notify` backend.

    use super::{FirePayload, NotificationService};
    use std::sync::Arc;
    use tauri_plugin_notification::{NotificationExt, PermissionState};

    pub fn init(_svc: &Arc<NotificationService>) {
        eprintln!(
            "[notifications] dev backend (tauri-plugin-notification) — banners visible, click routing disabled"
        );
    }

    pub async fn fire(svc: &Arc<NotificationService>, payload: FirePayload) {
        eprintln!(
            "[notifications] (dev) firing: tab={} state={:?} title={:?} body={:?}",
            payload.composite_tab_id, payload.state, payload.title, payload.body,
        );
        let body = crate::push::with_update_count(payload.body.clone(), payload.updates);
        if let Err(e) = svc
            .app
            .notification()
            .builder()
            .title(&payload.title)
            .body(&body)
            .sound(payload.state.sound())
            .show()
        {
            eprintln!("[notifications] (dev) show failed: {e}");
        }
    }

    pub fn cancel(_svc: &NotificationService, composite_tab_id: &str) {
        eprintln!("[notifications] (dev) cancel: tab={composite_tab_id}");
        // tauri-plugin-notification has no programmatic cancellation on desktop.
    }

    pub async fn ensure_permission(svc: &NotificationService) -> super::PermissionOutcome {
        let plugin = svc.app.notification();
        let granted = matches!(plugin.permission_state(), Ok(PermissionState::Granted))
            || matches!(plugin.request_permission(), Ok(PermissionState::Granted));
        eprintln!("[notifications] (dev) permission granted = {granted}");
        if granted { super::PermissionOutcome::Granted } else { super::PermissionOutcome::Denied }
    }
}

#[cfg(all(not(debug_assertions), target_os = "macos"))]
mod backend {
    //! Release backend — `user-notify` wrapping native UNUserNotificationCenter.
    //!
    //! Per-notification click callbacks delivered via the OS delegate. Each
    //! notification carries its routing data in `user_info` so the callback
    //! gets `project_id` + `tab_id` directly — no focus-event heuristics.
    //!
    //! ## Threading
    //!
    //! All UNUserNotificationCenter / NSUserNotificationCenterDelegate calls
    //! MUST run on the macOS main thread (Cocoa is not thread-safe). user-notify
    //! itself doesn't enforce this — it just calls the underlying objc2 APIs,
    //! which silently no-op when called off main. Symptom of getting this
    //! wrong: the permission prompt never appears, notifications never fire,
    //! the user has to manually enable in System Settings → Notifications,
    //! and even then click callbacks may misbehave.
    //!
    //! `tauri::AppHandle::run_on_main_thread` dispatches a sync closure to
    //! the main runloop. For async user-notify methods we wrap with a
    //! oneshot channel: spawn the future on the main thread via block_on,
    //! send the result back, await on the calling task.

    use super::{FirePayload, NotificationService};
    use crate::push::escalation::CancelReason;
    use std::collections::HashMap;
    use std::sync::Arc;
    use tauri::{Emitter, Manager};
    use tokio::sync::oneshot;
    use user_notify::{NotificationBuilder, get_notification_manager};

    /// Initialize the user-notify manager and register the click callback.
    /// MUST run on macOS main thread (UNUserNotificationCenterDelegate setup).
    pub fn init(svc: &Arc<NotificationService>) {
        let bundle_id = svc.app.config().identifier.clone();
        let app_for_callback = svc.app.clone();
        let svc_for_storage = svc.clone();
        let svc_for_click = svc.clone();

        // run_on_main_thread dispatches the closure to the macOS main runloop.
        // The closure runs synchronously THERE; the returned Result tells us
        // only whether the dispatch succeeded, not the closure's outcome.
        let dispatch = svc.app.run_on_main_thread(move || {
            let manager = get_notification_manager(bundle_id, None);

            let app = app_for_callback;
            let result = manager.register(
                Box::new(move |response| {
                    let info = &response.user_info;
                    let project_id = info.get("project_id").cloned().unwrap_or_default();
                    let tab_id = info.get("tab_id").cloned().unwrap_or_default();
                    if project_id.is_empty() || tab_id.is_empty() {
                        eprintln!(
                            "[notifications] click with no routing data: {:?}",
                            response,
                        );
                        return;
                    }
                    // Bring the window forward as well — single-instance plugin
                    // takes care of preventing duplicate launches, but we want
                    // the running window to surface immediately on click.
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                    if let Some(push) = svc_for_click.push() {
                        push.cancel(
                            &format!("{project_id}:{tab_id}"),
                            CancelReason::Clicked,
                        );
                    }
                    let _ = app.emit(
                        "notification:click",
                        serde_json::json!({
                            "project_id": project_id,
                            "tab_id": tab_id,
                        }),
                    );
                }),
                Vec::new(), // No interactive buttons / reply inputs in v1.
            );
            if let Err(e) = result {
                eprintln!("[notifications] register on main thread failed: {e}");
                return;
            }
            *svc_for_storage.manager.lock().unwrap() = Some(manager);
            eprintln!("[notifications] release backend (user-notify) initialized on main thread");
        });
        if let Err(e) = dispatch {
            eprintln!("[notifications] failed to dispatch init to main thread: {e}");
        }
    }

    pub async fn fire(svc: &Arc<NotificationService>, payload: FirePayload) {
        let manager = match svc.manager.lock().unwrap().clone() {
            Some(m) => m,
            None => {
                eprintln!("[notifications] manager not initialized");
                return;
            }
        };

        let mut user_info = HashMap::new();
        user_info.insert("project_id".to_string(), payload.project_id.clone());
        user_info.insert("tab_id".to_string(), payload.tab_id_in_project.clone());

        let thread_id = format!("agent-terminal:tab:{}", payload.composite_tab_id);

        let title = payload.title.clone();
        let subtitle = payload.subtitle.clone();
        let body = crate::push::with_update_count(payload.body.clone(), payload.updates);

        let tab = payload.composite_tab_id.clone();
        // Taken before the dispatch so the lock is never held across the
        // await below.
        let previous = svc.handles.lock().unwrap().remove(&tab);

        // Dispatch send_notification to the main thread to be safe — Cocoa
        // notification posting commonly requires it. Use a oneshot to ferry
        // the Result back to our async caller.
        let (tx, rx) = oneshot::channel();
        let dispatch = svc.app.run_on_main_thread(move || {
            // Closing the tab's previous notification first is what keeps
            // one live banner per tab. This is a remove and re-add rather
            // than an in-place update, so the new banner alerts again; an
            // identifier the caller could set would avoid that, and the
            // crate does not expose one.
            if let Some(previous) = previous {
                if let Err(e) = previous.close() {
                    eprintln!("[notifications] closing the previous banner failed: {e}");
                }
            }
            let mut builder = NotificationBuilder::new()
                .title(&title)
                .body(&body)
                .set_thread_id(&thread_id)
                .set_user_info(user_info);
            if !subtitle.is_empty() {
                builder = builder.subtitle(&subtitle);
            }
            let result = tauri::async_runtime::block_on(manager.send_notification(builder));
            let _ = tx.send(result.map_err(|e| e.to_string()));
        });
        if let Err(e) = dispatch {
            eprintln!("[notifications] failed to dispatch send to main thread: {e}");
            return;
        }
        match rx.await {
            Ok(Ok(handle)) => {
                svc.handles.lock().unwrap().insert(tab, handle);
            }
            Ok(Err(e)) => eprintln!("[notifications] user-notify send failed: {e}"),
            Err(_) => eprintln!("[notifications] send dispatch dropped before completion"),
        }
    }

    pub fn cancel(svc: &NotificationService, composite_tab_id: &str) {
        // This used to pass the thread id where an identifier was
        // expected, which matched nothing: no notification has ever
        // carried it, so withdrawing a banner the user had already dealt
        // with silently did nothing. The handle knows its own id.
        let Some(handle) = svc.handles.lock().unwrap().remove(composite_tab_id) else {
            return;
        };
        let _ = svc.app.run_on_main_thread(move || {
            if let Err(e) = handle.close() {
                eprintln!("[notifications] closing a seen banner failed: {e}");
            }
        });
    }

    pub async fn ensure_permission(svc: &NotificationService) -> super::PermissionOutcome {
        // If init hasn't finished dispatching to the main thread yet, the
        // manager is still None. That's transient — return NotReady so the
        // caller doesn't cache this as a permanent denial.
        let Some(manager) = svc.manager.lock().unwrap().clone() else {
            return super::PermissionOutcome::NotReady;
        };
        // Both permission calls must run on main thread.
        let (tx, rx) = oneshot::channel();
        let manager_clone = manager.clone();
        let dispatch = svc.app.run_on_main_thread(move || {
            let granted = tauri::async_runtime::block_on(async move {
                if let Ok(true) = manager_clone.get_notification_permission_state().await {
                    return true;
                }
                manager_clone
                    .first_time_ask_for_notification_permission()
                    .await
                    .unwrap_or(false)
            });
            let _ = tx.send(granted);
        });
        if let Err(e) = dispatch {
            // Failure to dispatch to main thread is also transient (could be
            // an event loop quirk during startup). Treat as NotReady rather
            // than caching denial.
            eprintln!("[notifications] failed to dispatch permission to main thread: {e}");
            return super::PermissionOutcome::NotReady;
        }
        match rx.await {
            Ok(true) => super::PermissionOutcome::Granted,
            Ok(false) => super::PermissionOutcome::Denied,
            Err(_) => super::PermissionOutcome::NotReady,
        }
    }
}
