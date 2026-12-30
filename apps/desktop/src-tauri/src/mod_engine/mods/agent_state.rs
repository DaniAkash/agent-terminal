//! `AgentStateMod` — the agent-state engine.
//!
//! Fuses four signals into one effective per-tab state so a missed hook edge
//! self-heals rather than sticking forever:
//!
//! - **program status** (OSC 7501, `on_output`): the agent naming its own state,
//!   root record plus any subagents. Authoritative wherever it exists.
//! - **hooks** (`on_hook_event`): precise lifecycle transitions, primary source
//!   for the agents that do not report program status.
//! - **OSC title** (`on_output`): the agent's own window title / progress
//!   (Claude, Codex), a continuous corrector for stale hook state.
//! - **floor** (`on_agent_detected`/`on_agent_cleared` + OSC 133): agent-agnostic
//!   process liveness and shell-prompt return. Releases any stuck active state
//!   to Idle, for every agent including hook-less ones.
//!
//! A per-tab reconcile tick recomputes on a timer so time-based corrections
//! (OSC idle held past a threshold, long PTY silence) fire even when no further
//! event arrives. The arbiter (`effective_state`) is a pure function.
//!
//! Identity is a separate question from state, and the protocol is
//! program-neutral: anything can report, including programs no registry entry
//! names. So a tab the process scan could not place takes its identity from
//! the report's `app`, or failing that from the name of the one unrecognised
//! program running in it, and `tab_type_changed` is emitted from here for it.
//! See [`TabState::identity`].
//!
//! Frontend contract: emits `("agent_turn", "agent_state_changed",
//! { state, message?, kind?, title?, progress?, children? })` with
//! `state ∈ {idle, in-progress, awaiting, completed, error}`, whenever the
//! state or any of the detail beside it changes. A notification fires on the
//! state edge alone.

use std::cmp::Reverse;
use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::agents::{self, OscState, OscView};
use crate::hook_server::HookPayload;
use crate::mod_engine::osc_parser::OscParser;
use crate::mod_engine::{AsyncEmitter, Mod, ModContext};
use crate::notifications::{AgentNotifyState, NotificationService};
use crate::program_status::{self, PsKind, PsReport, PsState};

/// Reconcile tick interval. Small enough that time-based corrections feel
/// prompt, large enough to be free.
const RECONCILE: Duration = Duration::from_millis(500);
/// How long OSC must report Idle before it stales a hook stuck in Working.
const OSC_STALE: Duration = Duration::from_millis(1500);
/// Last-resort backstop: Working with no PTY output and no OSC for this long
/// releases to Idle (covers hook-less, OSC-less agents whose stop was missed).
const PTY_SILENCE: Duration = Duration::from_secs(20);
/// Spec cap on OSC 7501 records held per terminal. Past it the
/// least-recently-updated record is evicted.
const MAX_PS_RECORDS: usize = 256;
/// How many subagent records cross the wire per tab. The records map holds up
/// to `MAX_PS_RECORDS`, but a sidebar shows a handful and the whole tree would
/// ride a projects-sync frame for every tab on every change.
const MAX_WIRE_CHILDREN: usize = 16;

// ─── State model ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum AgentState {
    Idle,
    Working,
    Blocked,
    Completed,
    Error,
}

impl AgentState {
    fn wire(self) -> &'static str {
        match self {
            AgentState::Idle => "idle",
            AgentState::Working => "in-progress",
            AgentState::Blocked => "awaiting",
            AgentState::Completed => "completed",
            AgentState::Error => "error",
        }
    }

    fn notify(self) -> AgentNotifyState {
        match self {
            AgentState::Idle => AgentNotifyState::Idle,
            AgentState::Working => AgentNotifyState::InProgress,
            AgentState::Blocked => AgentNotifyState::Awaiting,
            AgentState::Completed => AgentNotifyState::Completed,
            AgentState::Error => AgentNotifyState::Error,
        }
    }

    /// Precedence when a tab holds several program-status records at once.
    /// A blocked subagent has to surface past a working root, or the tab
    /// spins while the agent is actually waiting on the user.
    fn rollup_rank(self) -> u8 {
        match self {
            AgentState::Blocked => 4,
            AgentState::Error => 3,
            AgentState::Working => 2,
            AgentState::Completed => 1,
            AgentState::Idle => 0,
        }
    }

    fn from_program_status(state: PsState) -> Option<Self> {
        match state {
            PsState::Idle => Some(AgentState::Idle),
            PsState::Working => Some(AgentState::Working),
            PsState::Done => Some(AgentState::Completed),
            PsState::Blocked => Some(AgentState::Blocked),
            PsState::Error => Some(AgentState::Error),
            // A clear removes records rather than becoming one.
            PsState::Clear => None,
        }
    }
}

/// One OSC 7501 record. The spec has a report replace its record wholesale, so
/// every field is re-read from each report and a key the report omits really is
/// gone from the record.
///
/// Everything past `state` and `updated_at` is carried for the notification
/// bodies and the wire payload, not for the arbiter.
#[derive(Debug, Clone)]
struct PsRecord {
    state: AgentState,
    kind: Option<PsKind>,
    /// The program's own name for itself. Establishes tab identity for a
    /// program the process scan could not place in the registry, which this
    /// program-neutral protocol lets report exactly like a known one.
    app: Option<String>,
    title: Option<String>,
    msg: Option<String>,
    progress: Option<u8>,
    /// The last non-empty `msg` this record carried during the current turn.
    ///
    /// Display-only, and deliberately outside the replace-wholesale rule: a
    /// conforming agent drops `msg` from a later report in the same turn, and
    /// Claude Code sends none at all on `done`. Without this the completion
    /// body falls back to a generic string mid-sentence.
    last_msg: Option<String>,
    updated_at: Instant,
}

/// What the tab is currently saying about itself, drawn from whichever record
/// won the rollup. Separate from the state so the arbiter stays a pure
/// function over states alone.
struct Detail {
    message: Option<String>,
    kind: Option<PsKind>,
    title: Option<String>,
    progress: Option<u8>,
}

/// Fold every record for a tab into one state. `None` when the tab has no
/// program-status records at all, which is what hands arbitration back to the
/// hook and title channels.
fn rollup(records: &HashMap<String, PsRecord>) -> Option<AgentState> {
    records.values().map(|r| r.state).max_by_key(|s| s.rollup_rank())
}

/// Per-tab fused state. Lives behind an `Arc<Mutex<…>>` so the sync mod
/// callbacks and the async reconcile tick share one copy.
struct TabState {
    /// Which agent occupies this tab (drives the OSC signature). Set by the
    /// first hook or process detection; `None` means the process scan and the
    /// hook wire both know nothing about what is running here.
    agent_id: Option<String>,

    /// The `app` the records claimed, remembered for as long as any record
    /// lives.
    ///
    /// Display-only and deliberately outside the replace-wholesale rule, the
    /// same way `last_msg` is: the spec lets a later report in the same turn
    /// omit `app`, and a conforming agent must not be able to unname a tab
    /// mid-turn.
    adopted_app: Option<String>,

    /// The unrecognised program the process scan found in this tab, if there
    /// was exactly one. The weakest identity of the three, and the only one
    /// available to a program that reports state without naming itself.
    foreground_process: Option<String>,

    // hook channel
    hook_state: AgentState,
    awaiting_message: Option<String>,
    completed_message: Option<String>,
    pending_question: Option<String>,

    // program-status channel: OSC 7501 records keyed by id, root under "".
    ps: HashMap<String, PsRecord>,

    // osc channel
    parser: OscParser,
    osc_title: String,
    osc_progress: String,
    osc: Option<(OscState, Instant)>,

    // floor
    proc_alive: bool,
    prompt_returned: bool,
    last_activity: Instant,

    // last state pushed to the frontend
    emitted: Option<AgentState>,
    // fingerprint of the detail pushed alongside it
    emitted_detail: Option<u64>,
}

impl TabState {
    fn new(now: Instant) -> Self {
        Self {
            agent_id: None,
            adopted_app: None,
            foreground_process: None,
            hook_state: AgentState::Idle,
            awaiting_message: None,
            completed_message: None,
            pending_question: None,
            ps: HashMap::new(),
            parser: OscParser::new(),
            osc_title: String::new(),
            osc_progress: String::new(),
            osc: None,
            proc_alive: false,
            prompt_returned: false,
            last_activity: now,
            emitted: None,
            emitted_detail: None,
        }
    }

    /// Who occupies this tab, for everything that needs a name rather than a
    /// state.
    ///
    /// Three sources, strongest first. The process scan wins wherever it placed
    /// the program in the registry, and an established identity is never
    /// churned. Past that a program that reports OSC 7501 is identified by its
    /// own `app`, and failing that by the name of the unrecognised process the
    /// scan found in the tab.
    ///
    /// The last two need a record to stand on. An unrecognised process that
    /// reports nothing is an ordinary command, not an agent, and must not turn
    /// the tab into one.
    fn identity(&self) -> Option<String> {
        if let Some(id) = &self.agent_id {
            return Some(id.clone());
        }
        if self.ps.is_empty() {
            return None;
        }
        self.adopted_app.clone().or_else(|| self.foreground_process.clone())
    }

    /// The `app` carried by the records, the root's claim first.
    ///
    /// A subagent's claim stands in when the root never made one or has since
    /// been evicted; the spec has a child inherit identity from its ancestor,
    /// so the two can only name the same program.
    fn ps_app(&self) -> Option<&str> {
        self.ps
            .get("")
            .and_then(|root| root.app.as_deref())
            .or_else(|| self.ps.values().find_map(|r| r.app.as_deref()))
    }

    /// Keeps the remembered `app` in step with the records it came from. An
    /// adopted identity must not outlive the program that claimed it.
    fn sync_adopted_app(&mut self) {
        if self.ps.is_empty() {
            self.adopted_app = None;
        } else if self.adopted_app.is_none() {
            self.adopted_app = self.ps_app().map(str::to_string);
        }
    }

    /// Recompute the OSC-derived state from the current title/progress using the
    /// occupying agent's signature. Only bumps the timestamp when the value
    /// changes, so the "held past OSC_STALE" check measures real dwell time.
    fn recompute_osc(&mut self, now: Instant) {
        let derived = self
            .agent_id
            .as_deref()
            .and_then(agents::by_id)
            .and_then(|p| p.osc)
            .and_then(|f| f(&OscView { title: &self.osc_title, progress: &self.osc_progress }));
        match (derived, self.osc) {
            (Some(s), Some((cur, _))) if s == cur => {}
            (Some(s), _) => self.osc = Some((s, now)),
            (None, _) => self.osc = None,
        }
    }

    /// Applies one program-status report. A report replaces its record
    /// wholesale; `clear` removes instead.
    fn apply_program_status(&mut self, report: PsReport, now: Instant) {
        if report.state == PsState::Clear {
            match report.id.as_deref() {
                // A targeted clear takes the record's whole subtree with it.
                Some(id) => {
                    let prefix = format!("{id}/");
                    self.ps.retain(|k, _| k != id && !k.starts_with(&prefix));
                }
                None => self.ps.clear(),
            }
            self.sync_adopted_app();
            return;
        }

        let Some(state) = AgentState::from_program_status(report.state) else { return };
        // Nothing in the process scan recognises this program, so the report is
        // the only evidence it is running. Without it the floor reads the tab as
        // dead and holds every reported state at Idle.
        if self.agent_id.is_none() {
            self.proc_alive = true;
            self.prompt_returned = false;
        }
        let key = report.id.unwrap_or_default();
        let previous = self.ps.get(&key);
        // A record entering an active state from a terminal one is a new turn,
        // so the previous turn's activity line must not survive into it.
        let turn_started = matches!(state, AgentState::Working | AgentState::Blocked)
            && !previous
                .is_some_and(|p| matches!(p.state, AgentState::Working | AgentState::Blocked));
        let last_msg = match (turn_started, report.msg.clone()) {
            (true, msg) => msg,
            (false, Some(msg)) => Some(msg),
            (false, None) => previous.and_then(|p| p.last_msg.clone()),
        };
        self.ps.insert(
            key,
            PsRecord {
                state,
                kind: report.kind,
                app: report.app,
                title: report.title,
                msg: report.msg,
                progress: report.progress,
                last_msg,
                updated_at: now,
            },
        );

        while self.ps.len() > MAX_PS_RECORDS {
            let Some(oldest) =
                self.ps.iter().min_by_key(|(_, r)| r.updated_at).map(|(k, _)| k.clone())
            else {
                break;
            };
            self.ps.remove(&oldest);
        }

        self.sync_adopted_app();
    }

    /// A gone process or a returned shell prompt means nothing is in flight, so
    /// an active record can only be stale. Terminal records survive wherever
    /// the process scan placed the program: a finished turn's outcome is still
    /// worth showing, and the scan will release the tab later. There is no
    /// heartbeat in the protocol, so this is the only thing that ever expires
    /// a record we were not told to clear.
    fn expire_active_ps_records(&mut self) {
        // An identity adopted from a report has no process-scan entry behind
        // it, so nothing else will ever release it. Holding a terminal record
        // past the prompt returning would leave the tab named after a program
        // that has exited.
        if self.agent_id.is_none() {
            self.ps.clear();
        } else {
            self.ps.retain(|_, r| !matches!(r.state, AgentState::Working | AgentState::Blocked));
        }
        self.sync_adopted_app();
    }

    /// The record that produced the rolled-up state, most recent first. Ties
    /// go to the newest report, which is the one the user just saw happen.
    fn ps_winner(&self, state: AgentState) -> Option<&PsRecord> {
        self.ps.values().filter(|r| r.state == state).max_by_key(|r| r.updated_at)
    }

    /// What the tab says about itself for the state about to be emitted.
    ///
    /// The agent's own words win wherever it reports them. The hook fields are
    /// the fallback, for the agents that do not speak the protocol.
    fn detail_for(&self, state: AgentState) -> Detail {
        let mut detail = self.reported_detail(state);
        if detail.title.is_none() {
            detail.title = self.session_title();
        }
        detail
    }

    /// The session's name, from the window title the agent sets for it, for
    /// an agent whose own report names nothing. Claude Code renames its
    /// window after the conversation once it has one.
    fn session_title(&self) -> Option<String> {
        let id = self.identity()?;
        session_title_from_window_title(&self.osc_title, &id, &agents::display_name(&id))
    }

    fn reported_detail(&self, state: AgentState) -> Detail {
        if let Some(record) = self.ps_winner(state) {
            let message = match state {
                // A blocked record's own words are the only ones that can name
                // what it is waiting for. A line carried over from the working
                // phase would read as the reason and be wrong.
                AgentState::Blocked => record.msg.clone(),
                // Claude Code sends no msg on done, and drops it from a later
                // report in the same turn, so the turn's last activity line
                // stands in for both the final answer the Stop hook used to
                // read out of the transcript and the status line that would
                // otherwise blink out mid-turn.
                _ => record.msg.clone().or_else(|| record.last_msg.clone()),
            };
            return Detail {
                message: message.filter(|m| !m.trim().is_empty()),
                kind: record.kind,
                title: record.title.clone(),
                progress: record.progress,
            };
        }
        let message = match state {
            AgentState::Blocked => self.awaiting_message.clone(),
            AgentState::Completed => self.completed_message.clone(),
            _ => None,
        };
        Detail { message, kind: None, title: None, progress: None }
    }

    /// Subagent records, most recently reported first and capped for the wire.
    ///
    /// Flat, keyed by the agent's own slash path. The spec allows 256 records
    /// per terminal and 8 levels of nesting; every one of them riding a
    /// projects-sync frame for every tab is not worth the bytes, and nothing
    /// renders more than a handful.
    fn ps_children(&self, now: Instant) -> Vec<serde_json::Value> {
        let wall_now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let mut children: Vec<(&String, &PsRecord)> =
            self.ps.iter().filter(|(id, _)| !id.is_empty()).collect();
        children.sort_unstable_by_key(|(_, r)| Reverse(r.updated_at));
        children
            .into_iter()
            .take(MAX_WIRE_CHILDREN)
            .map(|(id, r)| {
                // The records hold a monotonic instant, which means nothing to
                // another process. Age does.
                let age = now.saturating_duration_since(r.updated_at).as_millis() as u64;
                let mut child = serde_json::json!({
                    "id": id,
                    "state": r.state.wire(),
                    "updatedAt": wall_now.saturating_sub(age),
                });
                if let Some(title) = &r.title {
                    child["title"] = serde_json::Value::String(title.clone());
                }
                if let Some(msg) = r.msg.as_ref().or(r.last_msg.as_ref()) {
                    child["msg"] = serde_json::Value::String(msg.clone());
                }
                if let Some(progress) = r.progress {
                    child["progress"] = serde_json::Value::Number(progress.into());
                }
                child
            })
            .collect()
    }

    fn inputs(&self) -> Inputs {
        Inputs {
            ps: rollup(&self.ps),
            hook: self.hook_state,
            osc: self.osc,
            proc_alive: self.proc_alive,
            prompt_returned: self.prompt_returned,
            last_activity: self.last_activity,
        }
    }

    /// Clean slate for the next session in the same tab (after the agent exits).
    fn reset(&mut self) {
        self.agent_id = None;
        self.hook_state = AgentState::Idle;
        self.awaiting_message = None;
        self.completed_message = None;
        self.pending_question = None;
        self.osc_title.clear();
        self.osc_progress.clear();
        self.osc = None;
        self.ps.clear();
        self.adopted_app = None;
        self.prompt_returned = false;
        self.emitted = None;
        self.emitted_detail = None;
        // Drop any half-parsed OSC sequence so bytes buffered at agent exit
        // cannot leak into the next session's parse.
        self.parser = OscParser::new();
    }
}

// ─── The arbiter (pure) ─────────────────────────────────────────────────────────

struct Inputs {
    /// Rolled-up OSC 7501 state, when the tab has any records.
    ps: Option<AgentState>,
    hook: AgentState,
    osc: Option<(OscState, Instant)>,
    proc_alive: bool,
    prompt_returned: bool,
    last_activity: Instant,
}

/// Fuse the three channels into one effective state.
///
/// Order matters. The agent-agnostic floor resolves stuck states first; it can
/// only ever release an active state to Idle (never invent Working), which is
/// the safe direction. Then OSC corrects within a live session. The hook wins by
/// default; `Completed` is hook-only.
fn effective_state(i: &Inputs, now: Instant) -> AgentState {
    // FLOOR: a dead process or a returned shell prompt cannot be active.
    if !i.proc_alive || i.prompt_returned {
        return AgentState::Idle;
    }
    // The agent naming its own state supersedes every heuristic below it, so
    // the title and silence correctors never apply on this path.
    if let Some(ps) = i.ps {
        return ps;
    }
    // OSC blocker beats a stale or absent hook (Codex "Action Required").
    if matches!(i.osc, Some((OscState::Blocked, _))) {
        return AgentState::Blocked;
    }
    // OSC working corrects a hook that thinks we are idle/done.
    if matches!(i.osc, Some((OscState::Working, _)))
        && matches!(i.hook, AgentState::Idle | AgentState::Completed)
    {
        return AgentState::Working;
    }
    // OSC idle, held past the threshold, stales a hook stuck in Working.
    if let Some((OscState::Idle, at)) = i.osc {
        if i.hook == AgentState::Working && now.duration_since(at) > OSC_STALE {
            return AgentState::Idle;
        }
    }
    // Backstop for hook-less + OSC-less agents: long silence under Working.
    if i.hook == AgentState::Working
        && i.osc.is_none()
        && now.duration_since(i.last_activity) > PTY_SILENCE
    {
        return AgentState::Idle;
    }
    i.hook
}

/// A lone ESC or Ctrl-C: the user reaching for "stop".
///
/// Matched as an exact single byte on purpose. Navigation keys arrive as
/// multi-byte escape sequences (arrow keys send `ESC [ A`), so requiring the
/// lone byte keeps ordinary cursor movement from reading as a cancel.
fn is_interrupt_key(data: &[u8]) -> bool {
    matches!(data, [0x1b] | [0x03])
}

/// Everything the frontend payload carries past the state itself, reduced to
/// one comparable value.
///
/// Over the records rather than over the JSON they serialise to, because a
/// child's `updatedAt` is a wall clock derived from the tick's own instant:
/// hashing the payload would see a new value every tick and emit forever.
///
/// The root record is left out on purpose. Whatever of it the payload carries
/// has already been resolved into `detail`, and hashing it again would make an
/// unchanged turn look different every time the agent revises a field the
/// winner is not reading.
/// A session name read off a window title, or `None` when the title names
/// nothing beyond the program itself.
///
/// One leading status glyph is taken off (Claude Code's ✳ when idle and a
/// spinner frame while working). A title that is only the agent's id or
/// display name, or that looks like a path, is the program naming itself or
/// the shell naming the directory, not a session.
fn session_title_from_window_title(title: &str, agent_id: &str, display_name: &str) -> Option<String> {
    let title = title.trim();
    let mut chars = title.chars();
    let name = match chars.next() {
        Some(c) if is_status_glyph(c) => chars.as_str().trim_start(),
        _ => title,
    };
    let names_itself = name.eq_ignore_ascii_case(agent_id) || name.eq_ignore_ascii_case(display_name);
    let is_path = name.starts_with('/') || name.starts_with('~') || (name.contains('/') && !name.contains(' '));
    if name.is_empty() || names_itself || is_path {
        return None;
    }
    Some(name.chars().take(crate::program_status::MAX_TITLE).collect())
}

fn is_status_glyph(c: char) -> bool {
    matches!(c, '✳' | '✻' | '✶' | '✽' | '✢' | '·' | '◐' | '◑' | '◒' | '◓') || ('\u{2800}'..='\u{28FF}').contains(&c)
}

fn detail_fingerprint(detail: &Detail, records: &HashMap<String, PsRecord>) -> u64 {
    let mut hasher = DefaultHasher::new();
    detail.message.hash(&mut hasher);
    detail.title.hash(&mut hasher);
    detail.kind.map(PsKind::slug).hash(&mut hasher);
    detail.progress.hash(&mut hasher);
    // Sorted, because a HashMap hands them over in whatever order it likes and
    // the same set of records must fingerprint the same way twice.
    let mut ids: Vec<&String> = records.keys().filter(|id| !id.is_empty()).collect();
    ids.sort_unstable();
    for id in ids {
        let Some(record) = records.get(id) else { continue };
        id.hash(&mut hasher);
        record.state.hash(&mut hasher);
        record.title.hash(&mut hasher);
        record.msg.hash(&mut hasher);
        record.last_msg.hash(&mut hasher);
        record.progress.hash(&mut hasher);
        record.kind.map(PsKind::slug).hash(&mut hasher);
    }
    hasher.finish()
}

/// Tell the frontend who occupies the tab, for an identity `AgentIdentityMod`
/// cannot announce because the process scan never placed the program.
///
/// Mirrors that mod's payload minus `cmd`, which only the scan knows. Nothing
/// downstream needs the command: it feeds the full-permissions badge, and a
/// program nobody has a profile for has no danger flags to look for.
fn announce_identity(st: &mut TabState, emitter: &AsyncEmitter, agent_id: Option<&str>) {
    // The frontend resets this tab's agent state on either edge of this event,
    // so what was emitted before it cannot suppress what is emitted after.
    st.emitted = None;
    st.emitted_detail = None;
    let data = match agent_id {
        Some(id) => serde_json::json!({
            "type": "agent",
            "agent_id": id,
            "display_name": agents::display_name(id),
        }),
        None => serde_json::json!({ "type": "shell" }),
    };
    emitter.emit("agent_state", "tab_type_changed", data);
}

/// Recompute the effective state and push what changed. The frontend gets an
/// update when the state or the detail moved; a notification fires only on a
/// state edge. Shared by the sync callbacks and the reconcile tick.
fn reconcile(
    st: &mut TabState,
    emitter: &AsyncEmitter,
    notifications: &Option<Arc<NotificationService>>,
    now: Instant,
) {
    // Only manage state while an agent occupies the tab.
    let Some(agent_id) = st.identity() else { return };

    let eff = effective_state(&st.inputs(), now);
    let detail = st.detail_for(eff);
    let fingerprint = detail_fingerprint(&detail, &st.ps);
    let state_changed = st.emitted != Some(eff);
    if !state_changed && st.emitted_detail == Some(fingerprint) {
        return;
    }
    st.emitted = Some(eff);
    st.emitted_detail = Some(fingerprint);

    let mut data = serde_json::json!({ "state": eff.wire() });
    if let Some(m) = &detail.message {
        data["message"] = serde_json::Value::String(m.clone());
    }
    if let Some(k) = detail.kind {
        data["kind"] = serde_json::Value::String(k.slug().to_string());
    }
    if let Some(t) = &detail.title {
        data["title"] = serde_json::Value::String(t.clone());
    }
    if let Some(p) = detail.progress {
        data["progress"] = serde_json::Value::Number(p.into());
    }
    let children = st.ps_children(now);
    if !children.is_empty() {
        data["children"] = serde_json::Value::Array(children);
    }
    emitter.emit("agent_turn", "agent_state_changed", data);

    // Deliberately not paired with the emit above. A notification is an
    // interruption and belongs to a state edge; a detail change is neither,
    // and firing on one would repeat the same alert for every status line the
    // agent revises inside one turn.
    if !state_changed {
        return;
    }
    if let Some(svc) = notifications {
        svc.clone().maybe_notify(
            emitter.tab_id.clone(),
            agent_id,
            eff.notify(),
            detail.message,
            detail.kind,
        );
    }
}

// ─── Mod ────────────────────────────────────────────────────────────────────────

struct TabHandle {
    state: Arc<Mutex<TabState>>,
    emitter: AsyncEmitter,
    /// Reconcile tick. `None` only in unit tests (no runtime to spawn on).
    tick: Option<tokio::task::JoinHandle<()>>,
}

pub struct AgentStateMod {
    tabs: HashMap<String, TabHandle>,
    /// session_id → tab_id, for hook events that arrive with only a session id
    /// (a forked subprocess that lost `AGENT_TERMINAL_TAB_ID`).
    session_tabs: HashMap<String, String>,
    notifications: Option<Arc<NotificationService>>,
}

impl AgentStateMod {
    pub fn new() -> Self {
        Self {
            tabs: HashMap::new(),
            session_tabs: HashMap::new(),
            notifications: None,
        }
    }

    pub fn with_notifications(mut self, service: Arc<NotificationService>) -> Self {
        self.notifications = Some(service);
        self
    }

    /// Resolve a hook payload to a tab we own: authoritative env-var `tab_id`
    /// first, then the `session_id` map established by an earlier event.
    fn tab_id_for(&self, payload: &HookPayload) -> Option<String> {
        if let Some(tid) = payload.tab_id.as_deref().filter(|s| !s.is_empty()) {
            if self.tabs.contains_key(tid) {
                return Some(tid.to_string());
            }
        }
        if let Some(sid) = payload.session_id.as_deref().filter(|s| !s.is_empty()) {
            if let Some(tid) = self.session_tabs.get(sid) {
                return Some(tid.clone());
            }
        }
        None
    }
}

impl Default for AgentStateMod {
    fn default() -> Self {
        Self::new()
    }
}

impl Mod for AgentStateMod {
    fn id(&self) -> &'static str {
        "agent_state"
    }

    fn on_open(&mut self, ctx: &ModContext) {
        let emitter = ctx.async_emitter();
        let state = Arc::new(Mutex::new(TabState::new(Instant::now())));

        let tick_state = state.clone();
        let tick_emitter = emitter.clone();
        let tick_notifications = self.notifications.clone();
        let tick = tokio::spawn(async move {
            let mut interval = tokio::time::interval(RECONCILE);
            loop {
                interval.tick().await;
                let mut st = tick_state.lock().unwrap();
                reconcile(&mut st, &tick_emitter, &tick_notifications, Instant::now());
            }
        });

        self.tabs.insert(
            ctx.tab_id.to_string(),
            TabHandle { state, emitter, tick: Some(tick) },
        );
    }

    fn on_output(&mut self, data: &[u8], ctx: &ModContext) {
        let Some(handle) = self.tabs.get(ctx.tab_id) else { return };
        let now = Instant::now();
        let mut st = handle.state.lock().unwrap();
        st.last_activity = now;
        let identity_before = st.identity();

        for seq in st.parser.feed(data) {
            match seq.code {
                // OSC 0/1: window title.
                0 | 1 => st.osc_title = seq.arg,
                // OSC 9: progress.
                9 => st.osc_progress = seq.arg,
                // OSC 133: shell prompt lifecycle. A/D = shell at prompt or a
                // command finished (agent handed control back). B = a command
                // (the agent) is running.
                133 => {
                    if seq.arg.starts_with('A') || seq.arg.starts_with('D') {
                        st.prompt_returned = true;
                    } else if seq.arg.starts_with('B') {
                        st.prompt_returned = false;
                    }
                    if seq.arg.starts_with('A') {
                        st.expire_active_ps_records();
                    }
                }
                // OSC 7501: the agent's own program status.
                7501 => {
                    if let Some(report) = program_status::parse_report(&seq.arg) {
                        st.apply_program_status(report, now);
                    }
                }
                _ => {}
            }
        }

        st.recompute_osc(now);
        // A program outside the registry reaches no other identity channel, so
        // the records are the only thing that can name or unname this tab.
        let identity_after = st.identity();
        if identity_after != identity_before {
            announce_identity(&mut st, &handle.emitter, identity_after.as_deref());
        }
        reconcile(&mut st, &handle.emitter, &self.notifications, now);
    }

    /// Cancellation channel. Agents flagged `interrupt_ends_turn` abandon a turn
    /// on ESC without firing their completion event, so the keypress is the only
    /// evidence the turn ended. Releases to Idle rather than Completed: a
    /// cancelled turn produced no result and must not show as finished.
    ///
    /// Guessing wrong is self-correcting, since the next hook event restores
    /// Working. A missed cancellation is not: it pins the tab to Working until
    /// the next prompt.
    fn on_input(&mut self, data: &[u8], ctx: &ModContext) {
        if !is_interrupt_key(data) {
            return;
        }
        let Some(handle) = self.tabs.get(ctx.tab_id) else { return };
        let mut st = handle.state.lock().unwrap();
        if st.hook_state != AgentState::Working {
            return;
        }
        let ends_turn = st
            .agent_id
            .as_deref()
            .and_then(agents::by_id)
            .is_some_and(|p| p.interrupt_ends_turn);
        if !ends_turn {
            return;
        }
        st.hook_state = AgentState::Idle;
        st.pending_question = None;
        reconcile(&mut st, &handle.emitter, &self.notifications, Instant::now());
    }

    fn on_agent_detected(&mut self, agent: &str, _cwd: &str, _cmd: &str, _pid: u32, ctx: &ModContext) {
        if agents::by_id(agent).is_none() {
            return;
        }
        let Some(handle) = self.tabs.get(ctx.tab_id) else { return };
        let mut st = handle.state.lock().unwrap();
        // A live agent is never swapped for another: the scan clears it first.
        if st.proc_alive && st.agent_id.as_deref().is_some_and(|id| id != agent) {
            return;
        }
        st.agent_id = Some(agent.to_string());
        st.proc_alive = true;
        st.prompt_returned = false;
        reconcile(&mut st, &handle.emitter, &self.notifications, Instant::now());
    }

    /// Last-resort identity: the name of the one program in the tab that the
    /// registry does not recognise.
    ///
    /// Only ever consulted while the tab holds records, so an ordinary command
    /// cannot become an agent by running here. It is still tracked
    /// unconditionally, because the scan reports a change once and a program
    /// can report its first status before the scan has seen it at all.
    fn on_foreground_process(&mut self, name: &str, ctx: &ModContext) {
        let Some(handle) = self.tabs.get(ctx.tab_id) else { return };
        let mut st = handle.state.lock().unwrap();
        let next = Some(name).filter(|n| !n.is_empty()).map(str::to_string);
        if st.foreground_process == next {
            return;
        }
        let identity_before = st.identity();
        st.foreground_process = next;
        // `on_agent_cleared` releases the floor when a program the registry
        // knows goes away, and never fires for one it does not. On that path
        // the scan finding the tab empty is the only evidence the program is
        // gone, so without this an identity adopted from a report would
        // outlive the process that claimed it.
        if st.agent_id.is_none() && st.foreground_process.is_none() {
            st.proc_alive = false;
            st.expire_active_ps_records();
        }
        let identity_after = st.identity();
        if identity_after == identity_before {
            return;
        }
        announce_identity(&mut st, &handle.emitter, identity_after.as_deref());
        reconcile(&mut st, &handle.emitter, &self.notifications, Instant::now());
    }

    fn on_agent_cleared(&mut self, agent: &str, ctx: &ModContext) {
        if agents::by_id(agent).is_none() {
            return;
        }
        let Some(handle) = self.tabs.get(ctx.tab_id) else { return };
        let mut st = handle.state.lock().unwrap();
        if st.agent_id.as_deref().is_some_and(|id| id != agent) {
            return;
        }
        // Floor: the agent process is gone → release to Idle immediately.
        st.proc_alive = false;
        st.expire_active_ps_records();
        reconcile(&mut st, &handle.emitter, &self.notifications, Instant::now());
        st.reset();
        // Drop any session mappings pointing at this tab so a late, stray hook
        // cannot resurrect the finished session.
        self.session_tabs.retain(|_, t| t != ctx.tab_id);
        if let Some(svc) = &self.notifications {
            svc.cancel(ctx.tab_id);
        }
    }

    fn on_close(&mut self, ctx: &ModContext) {
        if let Some(handle) = self.tabs.remove(ctx.tab_id) {
            if let Some(tick) = handle.tick {
                tick.abort();
            }
        }
        self.session_tabs.retain(|_, t| t != ctx.tab_id);
    }

    fn on_hook_event(&mut self, payload: &HookPayload) {
        // Registry-gated: only known agents, only tabs we own.
        let Some(profile) = agents::by_id(&payload.agent) else { return };
        let Some(tab_id) = self.tab_id_for(payload) else { return };

        // Repair the missed-SessionStart cascade: any event that resolves a tab
        // (re)establishes the session→tab mapping, so one dropped SessionStart
        // never orphans the rest of the session. An empty session id is treated
        // as absent so it can never become a shared, cross-tab key.
        if let Some(sid) = payload.session_id.as_deref().filter(|s| !s.is_empty()) {
            self.session_tabs.entry(sid.to_string()).or_insert_with(|| tab_id.clone());
        }

        // AskUserQuestion is special: stash the question, do not change state.
        if payload.event == "PreToolUse" && payload.tool_name.as_deref() == Some("AskUserQuestion") {
            if let Some(msg) = payload.message.clone().filter(|m| !m.trim().is_empty()) {
                if let Some(handle) = self.tabs.get(&tab_id) {
                    handle.state.lock().unwrap().pending_question = Some(msg);
                }
            }
            return;
        }

        let Some(role) = profile.event_role(&payload.event) else { return };
        let Some(handle) = self.tabs.get(&tab_id) else { return };

        // Stop/Completed reads the transcript asynchronously, then reconciles.
        if matches!(role, crate::agents::EventRole::Completed) {
            let state = handle.state.clone();
            let emitter = handle.emitter.clone();
            let notifications = self.notifications.clone();
            let direct = payload.last_assistant_message.clone().filter(|m| !m.trim().is_empty());
            let transcript = payload.transcript_path.clone();
            tokio::spawn(async move {
                let message = if let Some(m) = direct {
                    Some(m)
                } else if let Some(path) = transcript {
                    read_last_assistant_message(&path).await
                } else {
                    None
                };
                let truncated = message.map(|m| m.chars().take(200).collect::<String>());
                let mut st = state.lock().unwrap();
                st.completed_message = truncated;
                st.hook_state = AgentState::Completed;
                reconcile(&mut st, &emitter, &notifications, Instant::now());
            });
            return;
        }

        let mut st = handle.state.lock().unwrap();
        st.agent_id.get_or_insert_with(|| payload.agent.clone());

        use crate::agents::EventRole;
        match role {
            EventRole::SessionStart => {
                st.proc_alive = true;
                st.prompt_returned = false;
                st.hook_state = AgentState::Idle;
            }
            EventRole::TurnStart => {
                st.proc_alive = true;
                st.prompt_returned = false;
                st.pending_question = None;
                st.completed_message = None;
                st.hook_state = AgentState::Working;
            }
            // Trailing progress after a turn reported Completed is stale: the
            // agent can emit it late (Claude fires SubagentStop seconds after
            // Stop, and hook delivery is not ordered). Honouring it repainted a
            // finished tab as busy while its completion tick was still showing.
            // Only a TurnStart reopens a finished turn.
            EventRole::Working if st.hook_state == AgentState::Completed => {}
            EventRole::Working => {
                st.proc_alive = true;
                st.prompt_returned = false;
                st.pending_question = None;
                st.hook_state = AgentState::Working;
            }
            EventRole::Blocked => {
                st.proc_alive = true;
                let message = st
                    .pending_question
                    .take()
                    .or_else(|| payload.prompt.clone().filter(|m| !m.trim().is_empty()))
                    .or_else(|| payload.message.clone().filter(|m| !m.trim().is_empty()))
                    .or_else(|| Some("Needs your attention".to_string()));
                st.awaiting_message = message;
                st.hook_state = AgentState::Blocked;
            }
            EventRole::Idle => {
                st.proc_alive = true;
                st.awaiting_message = None;
                st.hook_state = AgentState::Idle;
            }
            EventRole::SessionEnd => {
                st.hook_state = AgentState::Idle;
                st.awaiting_message = None;
                st.completed_message = None;
                if let Some(sid) = payload.session_id.as_deref().filter(|s| !s.is_empty()) {
                    self.session_tabs.remove(sid);
                }
            }
            EventRole::Completed => unreachable!("handled above"),
        }
        reconcile(&mut st, &handle.emitter, &self.notifications, Instant::now());
    }
}

// ─── Transcript reader ────────────────────────────────────────────────────────

/// Reads the last assistant message from a Claude session JSONL transcript.
///
/// Iterates lines in reverse and returns the first valid assistant message
/// found. Lines that fail to parse OR don't match the assistant-message shape
/// are skipped — we keep scanning earlier lines instead of aborting. Claude's
/// JSONL transcripts mix entry types (user, assistant, tool_use, system,
/// summary, etc.), so it's normal for the trailing lines near EOF to be
/// non-assistant entries. Using `?` on per-line `Option`s here would bail out
/// on the first such line and miss every assistant message before it.
async fn read_last_assistant_message(transcript_path: &str) -> Option<String> {
    let content = tokio::fs::read_to_string(transcript_path).await.ok()?;

    for line in content.lines().rev() {
        let entry: serde_json::Value = match serde_json::from_str(line) {
            Ok(entry) => entry,
            Err(_) => continue,
        };

        let Some(message) = entry.get("message") else { continue };
        let Some(role) = message.get("role").and_then(|r| r.as_str()) else { continue };
        if role != "assistant" {
            continue;
        }

        let content_val = &message["content"];
        let text = if let Some(s) = content_val.as_str() {
            s.to_string()
        } else if let Some(arr) = content_val.as_array() {
            arr.iter()
                .filter_map(|c| {
                    if c.get("type")?.as_str()? == "text" {
                        c.get("text")?.as_str().map(|s| s.to_string())
                    } else {
                        None
                    }
                })
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            continue;
        };

        let trimmed = text.trim().to_string();
        if !trimmed.is_empty() {
            return Some(trimmed);
        }
    }

    None
}

// ─── Tests ────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hook_server::HookPayload;
    use crate::mod_engine::{AgentSignal, AsyncEmitter, CwdUpdate, Mod, ModContext, ModEvent};
    use std::time::{Duration, Instant};
    use tokio::sync::mpsc;

    /// Owns real engine channels so tests can build a genuine `ModContext`
    /// (the mod only reads `ctx.tab_id`, but the constructor needs the wiring).
    struct CtxHarness {
        ev_tx: mpsc::Sender<ModEvent>,
        _ev_rx: mpsc::Receiver<ModEvent>,
        cwd_tx: mpsc::Sender<CwdUpdate>,
        _cwd_rx: mpsc::Receiver<CwdUpdate>,
        agent_tx: mpsc::UnboundedSender<AgentSignal>,
        _agent_rx: mpsc::UnboundedReceiver<AgentSignal>,
    }

    impl CtxHarness {
        fn new() -> Self {
            let (ev_tx, _ev_rx) = mpsc::channel(64);
            let (cwd_tx, _cwd_rx) = mpsc::channel(64);
            let (agent_tx, _agent_rx) = mpsc::unbounded_channel();
            Self { ev_tx, _ev_rx, cwd_tx, _cwd_rx, agent_tx, _agent_rx }
        }

        fn ctx<'a>(&'a self, tab_id: &'a str) -> ModContext<'a> {
            ModContext::new(tab_id, &self.ev_tx, &self.cwd_tx, &self.agent_tx, None, 0)
        }
    }

    // ── Arbiter: pure, time-controlled ───────────────────────────────────────

    fn inputs(
        hook: AgentState,
        osc: Option<(OscState, Instant)>,
        proc_alive: bool,
        prompt_returned: bool,
        last_activity: Instant,
    ) -> Inputs {
        Inputs { ps: None, hook, osc, proc_alive, prompt_returned, last_activity }
    }

    /// Inputs for a tab whose state comes from OSC 7501, with a live process
    /// and nothing on the hook channel.
    fn ps_inputs(ps: Option<AgentState>, now: Instant) -> Inputs {
        Inputs {
            ps,
            hook: AgentState::Idle,
            osc: None,
            proc_alive: true,
            prompt_returned: false,
            last_activity: now,
        }
    }

    fn record(state: AgentState, updated_at: Instant) -> PsRecord {
        PsRecord {
            state,
            kind: None,
            app: None,
            title: None,
            msg: None,
            progress: None,
            last_msg: None,
            updated_at,
        }
    }

    /// Splits a captured stream into individual OSC sequences so a test can
    /// deliver them one `on_output` call at a time, the way the reader thread
    /// does when they arrive seconds apart.
    fn sequences(stream: &[u8]) -> Vec<Vec<u8>> {
        let mut out: Vec<Vec<u8>> = Vec::new();
        let mut cur: Vec<u8> = Vec::new();
        for &byte in stream {
            cur.push(byte);
            let bel = byte == 0x07;
            let st = byte == b'\\' && cur.len() >= 2 && cur[cur.len() - 2] == 0x1b;
            if bel || st {
                out.push(std::mem::take(&mut cur));
            }
        }
        if !cur.is_empty() {
            out.push(cur);
        }
        out
    }

    fn report(arg: &str) -> PsReport {
        program_status::parse_report(arg).expect("fixture arg must parse")
    }

    #[test]
    fn floor_process_gone_forces_idle() {
        let now = Instant::now();
        let i = inputs(AgentState::Working, None, false, false, now);
        assert_eq!(effective_state(&i, now), AgentState::Idle);
    }

    #[test]
    fn floor_prompt_returned_forces_idle() {
        let now = Instant::now();
        let i = inputs(AgentState::Working, None, true, true, now);
        assert_eq!(effective_state(&i, now), AgentState::Idle);
    }

    #[test]
    fn osc_blocker_beats_hook() {
        let now = Instant::now();
        let i = inputs(AgentState::Working, Some((OscState::Blocked, now)), true, false, now);
        assert_eq!(effective_state(&i, now), AgentState::Blocked);
    }

    #[test]
    fn osc_working_corrects_idle_hook() {
        let now = Instant::now();
        let i = inputs(AgentState::Idle, Some((OscState::Working, now)), true, false, now);
        assert_eq!(effective_state(&i, now), AgentState::Working);
    }

    #[test]
    fn osc_idle_stales_stuck_working_hook() {
        let now = Instant::now();
        let held = now - Duration::from_secs(2); // past OSC_STALE (1.5s)
        let i = inputs(AgentState::Working, Some((OscState::Idle, held)), true, false, now);
        assert_eq!(effective_state(&i, now), AgentState::Idle);
    }

    #[test]
    fn osc_idle_not_yet_stale_keeps_working() {
        let now = Instant::now();
        let held = now - Duration::from_millis(500); // under OSC_STALE
        let i = inputs(AgentState::Working, Some((OscState::Idle, held)), true, false, now);
        assert_eq!(effective_state(&i, now), AgentState::Working);
    }

    #[test]
    fn pty_silence_backstop_releases_hookless_agent() {
        let now = Instant::now();
        let quiet_since = now - Duration::from_secs(21); // past PTY_SILENCE (20s)
        let i = inputs(AgentState::Working, None, true, false, quiet_since);
        assert_eq!(effective_state(&i, now), AgentState::Idle);
    }

    #[test]
    fn opinionless_osc_keeps_working_hook() {
        // An agent whose OSC carries no liveness signal (Claude 2.x: one static
        // title, no OSC 9) must leave the hook channel authoritative. When the
        // detector inferred Idle from that static title instead, this case took
        // the OSC_STALE branch and the in-progress badge never rendered.
        let now = Instant::now();
        // Past OSC_STALE (1.5s) and well under PTY_SILENCE (20s): the window
        // where the old permanent-Idle detector used to stale Working away.
        let active = now - Duration::from_secs(5);
        let i = inputs(AgentState::Working, None, true, false, active);
        assert_eq!(effective_state(&i, now), AgentState::Working);
    }

    #[test]
    fn hook_wins_by_default() {
        let now = Instant::now();
        let i = inputs(AgentState::Blocked, None, true, false, now);
        assert_eq!(effective_state(&i, now), AgentState::Blocked);
    }

    // ── Program status: wire mapping ────────────────────────────────

    #[test]
    fn wire_words_are_pinned_for_every_state() {
        assert_eq!(AgentState::Idle.wire(), "idle");
        assert_eq!(AgentState::Working.wire(), "in-progress");
        assert_eq!(AgentState::Blocked.wire(), "awaiting");
        assert_eq!(AgentState::Completed.wire(), "completed");
        assert_eq!(AgentState::Error.wire(), "error");
    }

    #[test]
    fn program_status_states_map_onto_the_engine() {
        use AgentState as A;
        assert_eq!(A::from_program_status(PsState::Idle), Some(A::Idle));
        assert_eq!(A::from_program_status(PsState::Working), Some(A::Working));
        assert_eq!(A::from_program_status(PsState::Blocked), Some(A::Blocked));
        assert_eq!(A::from_program_status(PsState::Done), Some(A::Completed));
        assert_eq!(A::from_program_status(PsState::Error), Some(A::Error));
        assert_eq!(A::from_program_status(PsState::Clear), None);
    }

    // ── Program status: record lifecycle ────────────────────────────

    #[test]
    fn a_report_replaces_its_record_wholesale() {
        let now = Instant::now();
        let mut st = TabState::new(now);

        st.apply_program_status(
            report("state=working:app=claude-code:msg=Q291bnRpbmcgZmlsZXMgaW4gZGlyZWN0b3J5"),
            now,
        );
        assert_eq!(st.ps[""].msg.as_deref(), Some("Counting files in directory"));

        // The root re-reports working with no msg, exactly as captured.
        st.apply_program_status(report("state=working:app=claude-code"), now);
        assert_eq!(st.ps.len(), 1);
        assert_eq!(st.ps[""].state, AgentState::Working);
        assert!(st.ps[""].msg.is_none(), "an omitted key is gone from the record");
    }

    #[test]
    fn clear_with_an_id_removes_that_record_and_its_descendants() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        st.apply_program_status(report("state=working:app=codex"), now);
        st.apply_program_status(report("state=blocked:id=startup/hooks"), now);
        st.apply_program_status(report("state=working:id=startup/hooks/deep"), now);
        st.apply_program_status(report("state=working:id=startup/other"), now);
        assert_eq!(st.ps.len(), 4);

        st.apply_program_status(report("state=clear:id=startup/hooks"), now);
        let mut keys: Vec<&str> = st.ps.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, vec!["", "startup/other"]);
    }

    #[test]
    fn clear_without_an_id_removes_everything() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        st.apply_program_status(report("state=working:app=claude-code"), now);
        st.apply_program_status(report("state=working:id=child"), now);
        st.apply_program_status(report("state=clear"), now);
        assert!(st.ps.is_empty());
    }

    #[test]
    fn a_record_never_expires_for_lack_of_resending() {
        // There is no heartbeat in the protocol. A record that has not been
        // re-sent for an hour is still the agent's last word.
        let now = Instant::now();
        let stale = now - Duration::from_secs(3600);
        let mut st = TabState::new(stale);
        // Identified by the process scan, so a report is not itself evidence
        // that the program is running and the floor still has the last word.
        st.agent_id = Some("claude-code".to_string());
        st.apply_program_status(report("state=working:app=claude-code"), stale);
        assert_eq!(effective_state(&st.inputs(), now), AgentState::Idle, "no process yet");
        st.proc_alive = true;
        assert_eq!(effective_state(&st.inputs(), now), AgentState::Working);
    }

    #[test]
    fn prompt_start_expires_active_records_and_keeps_terminal_ones() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        // A scan-derived identity: the scan releases it later, so a terminal
        // record is still worth showing once the prompt is back.
        st.agent_id = Some("claude-code".to_string());
        st.apply_program_status(report("state=done:app=claude-code"), now);
        st.apply_program_status(report("state=error:id=failed-child"), now);
        st.apply_program_status(report("state=working:id=busy-child"), now);
        st.apply_program_status(report("state=blocked:id=waiting-child"), now);

        st.expire_active_ps_records();

        let mut keys: Vec<&str> = st.ps.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, vec!["", "failed-child"]);
    }

    #[test]
    fn record_cap_evicts_the_least_recently_updated() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        for i in 0..MAX_PS_RECORDS {
            // Older the lower the index, so record 0 is the eviction victim.
            let at = now - Duration::from_secs((MAX_PS_RECORDS - i) as u64);
            st.apply_program_status(report(&format!("state=working:id=c{i}")), at);
        }
        assert_eq!(st.ps.len(), MAX_PS_RECORDS);

        st.apply_program_status(report("state=working:app=claude-code"), now);
        assert_eq!(st.ps.len(), MAX_PS_RECORDS);
        assert!(!st.ps.contains_key("c0"), "oldest record must be the one dropped");
        assert!(st.ps.contains_key(""), "the new record must be present");
        assert!(st.ps.contains_key(&format!("c{}", MAX_PS_RECORDS - 1)));
    }

    // ── Program status: notification bodies ────────────────────────

    #[test]
    fn the_done_body_falls_back_to_the_turns_last_activity_line() {
        // Claude Code sends no msg on done, and drops msg from a later report
        // in the same turn. Without the fallback the completion notification
        // reads "Turn complete" for every turn the agent ever runs.
        let now = Instant::now();
        let mut st = TabState::new(now);
        st.apply_program_status(
            report("state=working:app=claude-code:msg=Q291bnRpbmcgZmlsZXMgaW4gZGlyZWN0b3J5"),
            now,
        );
        st.apply_program_status(report("state=working:app=claude-code"), now);
        st.apply_program_status(report("state=done:app=claude-code"), now);

        assert!(st.ps[""].msg.is_none(), "the record itself still follows the spec");
        let detail = st.detail_for(AgentState::Completed);
        assert_eq!(detail.message.as_deref(), Some("Counting files in directory"));
        assert!(detail.kind.is_none());
    }

    #[test]
    fn a_real_done_msg_wins_over_the_fallback() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        st.apply_program_status(report("state=working:msg=Q291bnRpbmcgZmlsZXMgaW4gZGlyZWN0b3J5"), now);
        st.apply_program_status(report("state=done:msg=MjcgZmlsZXM="), now);
        let detail = st.detail_for(AgentState::Completed);
        assert_eq!(detail.message.as_deref(), Some("27 files"));
    }

    #[test]
    fn a_new_turn_drops_the_previous_turns_activity_line() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        st.apply_program_status(report("state=working:msg=Q291bnRpbmcgZmlsZXMgaW4gZGlyZWN0b3J5"), now);
        st.apply_program_status(report("state=done"), now);
        assert!(st.detail_for(AgentState::Completed).message.is_some());

        // The next turn starts with no msg of its own, so the previous turn's
        // line must not be presented as this one's result.
        st.apply_program_status(report("state=working"), now);
        st.apply_program_status(report("state=done"), now);
        assert!(st.detail_for(AgentState::Completed).message.is_none());
    }

    #[test]
    fn a_blocked_record_carries_its_reason_and_its_own_words() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        st.apply_program_status(report("state=blocked:kind=permission:id=startup/hooks"), now);
        let detail = st.detail_for(AgentState::Blocked);
        assert!(detail.message.is_none(), "codex names a reason but sends no text");
        assert_eq!(detail.kind, Some(PsKind::Permission));

        // A second blocked record, reported later. The newest is the one the
        // user just watched happen, so it is the one that gets the body.
        st.apply_program_status(
            report("state=blocked:kind=question:id=ask:msg=V2hpY2ggb25lPw=="),
            now + Duration::from_millis(5),
        );
        let detail = st.detail_for(AgentState::Blocked);
        assert_eq!(detail.message.as_deref(), Some("Which one?"));
        assert_eq!(detail.kind, Some(PsKind::Question));
    }

    #[test]
    fn the_hook_fields_still_supply_the_body_when_nothing_reports() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        st.awaiting_message = Some("Allow edit to src/lib.rs?".to_string());
        st.completed_message = Some("Done, 3 files changed".to_string());

        let blocked = st.detail_for(AgentState::Blocked);
        assert_eq!(blocked.message.as_deref(), Some("Allow edit to src/lib.rs?"));
        assert!(blocked.kind.is_none());
        let completed = st.detail_for(AgentState::Completed);
        assert_eq!(completed.message.as_deref(), Some("Done, 3 files changed"));
    }

    // ── Program status: the wire ───────────────────────────────────

    #[test]
    fn children_are_newest_first_and_capped_for_the_wire() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        st.apply_program_status(report("state=working:app=claude-code"), now);
        for i in 0..(MAX_WIRE_CHILDREN + 4) {
            st.apply_program_status(
                report(&format!("state=working:id=c{i}")),
                now + Duration::from_millis(i as u64),
            );
        }

        let children = st.ps_children(now + Duration::from_secs(1));
        assert_eq!(children.len(), MAX_WIRE_CHILDREN);
        assert_eq!(children[0]["id"], format!("c{}", MAX_WIRE_CHILDREN + 3));
        assert!(
            children.iter().all(|c| c["id"] != ""),
            "the root record is the tab itself, never one of its children"
        );
    }

    #[test]
    fn a_child_carries_its_title_status_and_age() {
        let now = Instant::now();
        let mut st = TabState::new(now);
        st.apply_program_status(
            report("state=working:id=child:title=Q291bnQgZmlsZXM=:msg=aGk=:progress=40"),
            now,
        );

        let children = st.ps_children(now);
        assert_eq!(children.len(), 1);
        assert_eq!(children[0]["id"], "child");
        assert_eq!(children[0]["state"], "in-progress");
        assert_eq!(children[0]["title"], "Count files");
        assert_eq!(children[0]["msg"], "hi");
        assert_eq!(children[0]["progress"], 40);
        // A monotonic instant means nothing to another process, so the wire
        // gets a wall clock derived from the record's age.
        let updated_at = children[0]["updatedAt"].as_u64().expect("epoch ms");
        assert!(updated_at > 1_700_000_000_000, "{updated_at}");
    }

    #[test]
    fn the_report_reaches_the_frontend_payload() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        drain_states(&mut rx);

        m.on_output(
            b"\x1b]7501;state=working:app=claude-code:progress=40:msg=aGk=\x07",
            &h.ctx("proj:tab-1"),
        );
        let data = drain_payloads(&mut rx).pop().expect("one transition");
        assert_eq!(data["state"], "in-progress");
        assert_eq!(data["message"], "hi");
        assert_eq!(data["progress"], 40);
        assert!(data.get("children").is_none(), "no subagents yet");
        assert!(data.get("title").is_none(), "a root agent titles nothing");
    }

    #[test]
    fn the_kind_reaches_the_frontend_payload() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("codex", "/some/dir", "codex", 0, &h.ctx("proj:tab-1"));

        m.on_output(
            b"\x1b]7501;state=blocked:app=codex:kind=permission:id=startup/hooks\x1b\\",
            &h.ctx("proj:tab-1"),
        );
        let kinds = drain_kinds(&mut rx);
        assert_eq!(kinds, vec![None, Some("permission".to_string())]);
    }

    // ── Program status: the arbiter ───────────────────────────────

    #[test]
    fn child_rollup_follows_blocked_error_working_done_idle() {
        let now = Instant::now();
        let mut records = HashMap::new();
        assert_eq!(rollup(&records), None, "no records hands arbitration back");

        records.insert(String::new(), record(AgentState::Idle, now));
        assert_eq!(rollup(&records), Some(AgentState::Idle));

        records.insert("a".to_string(), record(AgentState::Completed, now));
        assert_eq!(rollup(&records), Some(AgentState::Completed));

        records.insert("b".to_string(), record(AgentState::Working, now));
        assert_eq!(rollup(&records), Some(AgentState::Working));

        records.insert("c".to_string(), record(AgentState::Error, now));
        assert_eq!(rollup(&records), Some(AgentState::Error));

        records.insert("d".to_string(), record(AgentState::Blocked, now));
        assert_eq!(rollup(&records), Some(AgentState::Blocked));
    }

    #[test]
    fn program_status_supersedes_the_hook_and_title_channels() {
        let now = Instant::now();
        // Hook thinks the turn is still running and the title looks idle, both
        // of which the agent's own report must override.
        let i = Inputs {
            ps: Some(AgentState::Blocked),
            hook: AgentState::Working,
            osc: Some((OscState::Idle, now - Duration::from_secs(10))),
            proc_alive: true,
            prompt_returned: false,
            last_activity: now - Duration::from_secs(60),
        };
        assert_eq!(effective_state(&i, now), AgentState::Blocked);
    }

    #[test]
    fn program_status_error_reaches_the_arbiter() {
        let now = Instant::now();
        let i = ps_inputs(Some(AgentState::Error), now);
        assert_eq!(effective_state(&i, now), AgentState::Error);
    }

    #[test]
    fn floor_still_releases_a_dead_process_holding_a_live_record() {
        // A killed agent emits nothing, so the liveness floor has to stay above
        // the program-status channel or the tab pins to working forever.
        let now = Instant::now();
        let mut i = ps_inputs(Some(AgentState::Working), now);
        i.proc_alive = false;
        assert_eq!(effective_state(&i, now), AgentState::Idle);

        let mut i = ps_inputs(Some(AgentState::Working), now);
        i.prompt_returned = true;
        assert_eq!(effective_state(&i, now), AgentState::Idle);
    }

    #[test]
    fn no_records_leaves_the_existing_fusion_untouched() {
        let now = Instant::now();
        let mut i = ps_inputs(None, now);
        i.hook = AgentState::Working;
        i.osc = Some((OscState::Idle, now - Duration::from_secs(2)));
        // Unchanged OSC_STALE behaviour for the agents that do not report.
        assert_eq!(effective_state(&i, now), AgentState::Idle);
    }

    // ── Program status: end to end through the mod ────────────────────

    #[test]
    fn claude_capture_drives_the_tab_through_its_turn() {
        const CAPTURE: &[u8] =
            include_bytes!("../../../tests/fixtures/osc7501/raw/claude-capture.osc");

        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);

        let mut seen = Vec::new();
        for seq in sequences(CAPTURE) {
            m.on_output(&seq, &h.ctx("proj:tab-1"));
            seen.extend(drain_states(&mut rx));
        }
        // The probe and the leading idle report change nothing; the turn does.
        assert_eq!(seen, vec!["in-progress", "completed"]);
    }

    #[test]
    fn codex_capture_blocks_the_tab_and_the_clear_releases_it() {
        const CAPTURE: &[u8] =
            include_bytes!("../../../tests/fixtures/osc7501/raw/codex-capture.osc");

        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("codex", "/some/dir", "codex", 0, &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);

        let seqs = sequences(CAPTURE);
        assert_eq!(seqs.len(), 2, "blocked report then its clear");

        m.on_output(&seqs[0], &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["awaiting"]);

        // Clearing the only record hands arbitration back to the hook channel,
        // which for a migrated agent reports nothing, hence idle.
        m.on_output(&seqs[1], &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);
    }

    #[test]
    fn a_blocked_subagent_surfaces_past_a_working_root() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);

        m.on_output(b"\x1b]7501;state=working:app=claude-code\x07", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["in-progress"]);

        m.on_output(b"\x1b]7501;state=blocked:id=child:kind=permission\x07", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["awaiting"]);

        m.on_output(b"\x1b]7501;state=clear:id=child\x07", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["in-progress"], "root is still working");
    }

    #[test]
    fn an_error_report_reaches_the_frontend() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);

        m.on_output(b"\x1b]7501;state=error:app=claude-code\x07", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["error"]);
    }

    #[test]
    fn a_subagent_inside_one_working_state_still_reaches_the_frontend() {
        const CAPTURE: &[u8] =
            include_bytes!("../../../tests/fixtures/osc7501/raw/claude-subagent.osc");

        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        drain_payloads(&mut rx);

        let mut payloads = Vec::new();
        for seq in sequences(CAPTURE) {
            m.on_output(&seq, &h.ctx("proj:tab-1"));
            payloads.extend(drain_payloads(&mut rx));
        }

        // The whole subagent appears and is cleared inside one unchanged
        // `in-progress`, so an emit gated on the state alone would have said
        // nothing about it at any point in the turn.
        let with_children: Vec<&serde_json::Value> =
            payloads.iter().filter(|p| p.get("children").is_some()).collect();
        assert!(!with_children.is_empty(), "the subagent reached the frontend");
        for payload in &with_children {
            assert_eq!(payload["state"], "in-progress", "all inside one working state");
            let children = payload["children"].as_array().expect("an array");
            assert_eq!(children.len(), 1);
            assert_eq!(children[0]["title"], "Count files in directory");
        }

        // And so does its removal, or the row would hang around until the
        // next state edge.
        assert!(
            payloads
                .iter()
                .rev()
                .any(|p| p["state"] == "in-progress" && p.get("children").is_none()),
            "the clear reached the frontend too"
        );

        // The states the tab passes through are what they were before the
        // detail channel existed.
        let states: Vec<&str> = payloads.iter().filter_map(|p| p["state"].as_str()).collect();
        assert_eq!(states.first(), Some(&"in-progress"));
        assert_eq!(states.last(), Some(&"completed"));
        assert_eq!(states.iter().filter(|s| **s == "completed").count(), 1);
    }

    #[test]
    fn a_report_that_changes_nothing_emits_nothing() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        drain_payloads(&mut rx);

        const REPORT: &[u8] = b"\x1b]7501;state=working:app=claude-code:msg=aGk=\x07";
        m.on_output(REPORT, &h.ctx("proj:tab-1"));
        assert_eq!(drain_payloads(&mut rx).len(), 1);

        // An agent re-sending the same thing, or the reconcile tick running
        // over an unchanged tab, must not become a stream of frontend updates.
        m.on_output(REPORT, &h.ctx("proj:tab-1"));
        assert!(drain_payloads(&mut rx).is_empty());
    }

    #[test]
    fn osc133_prompt_start_clears_a_stuck_working_record() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        m.on_output(b"\x1b]7501;state=working:app=claude-code\x07", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle", "in-progress"]);

        m.on_output(b"\x1b]133;A\x07", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert!(st.ps.is_empty(), "the stale working record must be gone");
    }

    // ── Identity: naming a tab the process scan could not place ──────────────

    #[test]
    fn a_program_outside_the_registry_names_its_own_tab() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();

        // No `on_agent_detected`: `crush` is in nobody's `process_names`, so
        // the scan never signals it and the tab has no identity to start with.
        m.on_output(b"\x1b]7501;state=working:app=crush:msg=aGk=\x07", &h.ctx("proj:tab-1"));

        let events = drain_events(&mut rx);
        let identity = find_event(&events, "tab_type_changed").expect("the tab gets named");
        assert_eq!(identity["type"], "agent");
        assert_eq!(identity["agent_id"], "crush");
        assert_eq!(identity["display_name"], "Crush", "not an empty subtitle");

        let state = find_event(&events, "agent_state_changed").expect("the state follows it");
        assert_eq!(state["state"], "in-progress");
        assert_eq!(state["message"], "hi");
    }

    #[test]
    fn an_established_scan_identity_outranks_a_reported_app() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        drain_events(&mut rx);

        m.on_output(b"\x1b]7501;state=working:app=crush\x07", &h.ctx("proj:tab-1"));

        let events = drain_events(&mut rx);
        assert!(
            find_event(&events, "tab_type_changed").is_none(),
            "the registry id is what maps to artwork, so it must not churn"
        );
        assert_eq!(find_event(&events, "agent_state_changed").unwrap()["state"], "in-progress");
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert_eq!(st.identity().as_deref(), Some("claude-code"));
    }

    #[test]
    fn an_adopted_identity_clears_with_its_records() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_output(b"\x1b]7501;state=working:app=crush\x07", &h.ctx("proj:tab-1"));
        drain_events(&mut rx);

        m.on_output(b"\x1b]7501;state=clear\x07", &h.ctx("proj:tab-1"));

        let events = drain_events(&mut rx);
        assert_eq!(find_event(&events, "tab_type_changed").unwrap()["type"], "shell");
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert!(st.identity().is_none());
        assert!(st.adopted_app.is_none());
    }

    #[test]
    fn the_prompt_returning_retires_an_adopted_identity() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_output(b"\x1b]7501;state=done:app=crush\x07", &h.ctx("proj:tab-1"));
        drain_events(&mut rx);

        // A terminal record normally survives the prompt coming back, because
        // the scan will release the identity later. There is no scan entry
        // here, so this is the only release the tab will ever get.
        m.on_output(b"\x1b]133;A\x07", &h.ctx("proj:tab-1"));

        let events = drain_events(&mut rx);
        assert_eq!(find_event(&events, "tab_type_changed").unwrap()["type"], "shell");
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert!(st.ps.is_empty());
        assert!(st.identity().is_none());
    }

    #[test]
    fn a_report_that_drops_app_does_not_unname_the_tab() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_output(b"\x1b]7501;state=working:app=crush\x07", &h.ctx("proj:tab-1"));
        drain_events(&mut rx);

        // The spec has a report replace its record wholesale, so this one
        // genuinely drops `app`. The tab must not go anonymous mid-turn.
        m.on_output(b"\x1b]7501;state=working:msg=aGk=\x07", &h.ctx("proj:tab-1"));

        let events = drain_events(&mut rx);
        assert!(find_event(&events, "tab_type_changed").is_none());
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert_eq!(st.identity().as_deref(), Some("crush"));
    }

    #[test]
    fn a_program_that_never_names_itself_falls_back_to_its_process_name() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();

        // `app` is optional in the spec and several shipped emitters are not
        // documented to send it. The report still carries real state.
        m.on_output(b"\x1b]7501;state=blocked:kind=permission\x07", &h.ctx("proj:tab-1"));
        assert!(drain_events(&mut rx).is_empty(), "nothing can name the tab yet");

        m.on_foreground_process("goose", &h.ctx("proj:tab-1"));

        let events = drain_events(&mut rx);
        let identity = find_event(&events, "tab_type_changed").expect("named from the process");
        assert_eq!(identity["agent_id"], "goose");
        assert_eq!(identity["display_name"], "Goose");
        let state = find_event(&events, "agent_state_changed").expect("the held state surfaces");
        assert_eq!(state["state"], "awaiting");
        assert_eq!(state["kind"], "permission");
    }

    #[test]
    fn a_reported_app_outranks_the_process_name() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_foreground_process("node", &h.ctx("proj:tab-1"));

        m.on_output(b"\x1b]7501;state=working:app=qwen-code\x07", &h.ctx("proj:tab-1"));

        let events = drain_events(&mut rx);
        let identity = find_event(&events, "tab_type_changed").expect("named the tab");
        assert_eq!(identity["agent_id"], "qwen-code", "a runtime wrapper names nothing");
        assert_eq!(identity["display_name"], "Qwen Code");
    }

    #[test]
    fn an_unrecognised_process_alone_does_not_make_the_tab_an_agent() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();

        m.on_foreground_process("vim", &h.ctx("proj:tab-1"));

        assert!(drain_events(&mut rx).is_empty(), "an ordinary command is not an agent");
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert!(st.identity().is_none());
    }

    #[test]
    fn an_identity_adopted_from_a_process_name_does_not_outlive_it() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_output(b"\x1b]7501;state=working\x07", &h.ctx("proj:tab-1"));
        m.on_foreground_process("goose", &h.ctx("proj:tab-1"));
        drain_events(&mut rx);

        m.on_foreground_process("", &h.ctx("proj:tab-1"));

        let events = drain_events(&mut rx);
        assert_eq!(find_event(&events, "tab_type_changed").unwrap()["type"], "shell");
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert!(st.identity().is_none());
    }

    #[test]
    fn an_identity_adopted_from_a_report_does_not_outlive_the_process() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        // A runtime wrapper in the tab and a reported `app` that outranks it,
        // so the identity under test is the adopted one rather than the
        // process name that goes away.
        m.on_foreground_process("node", &h.ctx("proj:tab-1"));
        m.on_output(b"\x1b]7501;state=working:app=qwen-code\x07", &h.ctx("proj:tab-1"));
        drain_events(&mut rx);

        m.on_foreground_process("", &h.ctx("proj:tab-1"));

        let events = drain_events(&mut rx);
        assert_eq!(find_event(&events, "tab_type_changed").unwrap()["type"], "shell");
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert!(st.identity().is_none(), "the badge cannot outlive the program wearing it");
        assert!(st.adopted_app.is_none());
        assert!(st.ps.is_empty(), "a dead program's records cannot stand for anything");
        assert!(!st.proc_alive, "nothing is running in this tab any more");
    }

    #[test]
    fn an_empty_scan_leaves_a_registry_agent_to_its_own_release() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        m.on_foreground_process("claude", &h.ctx("proj:tab-1"));
        m.on_output(b"\x1b]7501;state=working:app=claude-code\x07", &h.ctx("proj:tab-1"));
        drain_events(&mut rx);

        // The scan signals a change of foreground process constantly; only
        // `on_agent_cleared` says a registry agent is gone.
        m.on_foreground_process("", &h.ctx("proj:tab-1"));

        assert!(drain_events(&mut rx).is_empty(), "nothing about this tab changed");
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert_eq!(st.identity().as_deref(), Some("claude-code"));
        assert!(st.proc_alive, "the registry path releases the floor on its own");
        assert!(!st.ps.is_empty(), "the live record survives a foreground change");
    }

    // ── Transcript reader (behavior preserved from the previous mod) ──────────

    fn write_temp(name: &str, content: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(name);
        std::fs::write(&path, content).unwrap();
        path
    }

    #[tokio::test]
    async fn transcript_reader_skips_non_assistant_and_malformed_lines() {
        let pid = std::process::id();
        let path = write_temp(
            &format!("agent-terminal-state-transcript-{pid}.jsonl"),
            r#"{"message":{"role":"assistant","content":"earlier message"}}
{"message":{"role":"assistant","content":"the right answer"}}
{"message":{"role":"user","content":"a user line"}}
{"type":"summary","payload":42}
this line is not json at all
"#,
        );
        let got = read_last_assistant_message(path.to_str().unwrap()).await;
        assert_eq!(got.as_deref(), Some("the right answer"));
        std::fs::remove_file(&path).ok();
    }

    #[tokio::test]
    async fn transcript_reader_handles_array_content() {
        let pid = std::process::id();
        let path = write_temp(
            &format!("agent-terminal-state-transcript-array-{pid}.jsonl"),
            r#"{"message":{"role":"assistant","content":[{"type":"text","text":"hello world"}]}}
"#,
        );
        let got = read_last_assistant_message(path.to_str().unwrap()).await;
        assert_eq!(got.as_deref(), Some("hello world"));
        std::fs::remove_file(&path).ok();
    }

    // ── Mod-driven behavior ──────────────────────────────────────────────────

    fn payload(
        agent: &str,
        event: &str,
        tab_id: Option<&str>,
        session_id: Option<&str>,
    ) -> HookPayload {
        HookPayload {
            agent: agent.to_string(),
            event: event.to_string(),
            tab_id: tab_id.map(|s| s.to_string()),
            session_id: session_id.map(|s| s.to_string()),
            cwd: Some("/some/dir".to_string()),
            tool_name: None,
            message: None,
            transcript_path: None,
            last_assistant_message: None,
            prompt: None,
        }
    }

    /// Inserts a tab handle wired to a dummy channel, without a reconcile tick
    /// (no runtime needed). Returns the receiver so tests can inspect emissions.
    fn register_tab(m: &mut AgentStateMod, tab_id: &str) -> mpsc::Receiver<ModEvent> {
        let (tx, rx) = mpsc::channel::<ModEvent>(64);
        let emitter = AsyncEmitter::new_for_test(tab_id.to_string(), tx);
        let state = Arc::new(Mutex::new(TabState::new(Instant::now())));
        m.tabs.insert(tab_id.to_string(), TabHandle { state, emitter, tick: None });
        rx
    }

    /// Puts a tab on the hook channel directly, with no hook event.
    ///
    /// The profiles that opt into `interrupt_ends_turn` or carry an OSC title
    /// signature are the same ones that moved to OSC 7501 and install no hook,
    /// so no hook event can set these cases up any more.
    fn seed_hook_state(m: &AgentStateMod, tab_id: &str, agent: &str, state: AgentState) {
        let handle = m.tabs.get(tab_id).expect("tab must be registered");
        let mut st = handle.state.lock().unwrap();
        st.agent_id = Some(agent.to_string());
        st.proc_alive = true;
        st.hook_state = state;
    }

    fn drain_payloads(rx: &mut mpsc::Receiver<ModEvent>) -> Vec<serde_json::Value> {
        let mut out = Vec::new();
        while let Ok(ev) = rx.try_recv() {
            if ev.event == "agent_state_changed" {
                out.push(ev.data);
            }
        }
        out
    }

    fn drain_kinds(rx: &mut mpsc::Receiver<ModEvent>) -> Vec<Option<String>> {
        let mut out = Vec::new();
        while let Ok(ev) = rx.try_recv() {
            if ev.event == "agent_state_changed" {
                out.push(
                    ev.data.get("kind").and_then(|v| v.as_str()).map(str::to_string),
                );
            }
        }
        out
    }

    /// Every emission in order, so a test can assert on the identity event and
    /// the state event the same tab produced without racing two drains.
    fn drain_events(rx: &mut mpsc::Receiver<ModEvent>) -> Vec<(String, serde_json::Value)> {
        let mut out = Vec::new();
        while let Ok(ev) = rx.try_recv() {
            out.push((ev.event, ev.data));
        }
        out
    }

    fn find_event<'a>(
        events: &'a [(String, serde_json::Value)],
        name: &str,
    ) -> Option<&'a serde_json::Value> {
        events.iter().find(|(e, _)| e == name).map(|(_, d)| d)
    }

    fn drain_states(rx: &mut mpsc::Receiver<ModEvent>) -> Vec<String> {
        let mut out = Vec::new();
        while let Ok(ev) = rx.try_recv() {
            if ev.event == "agent_state_changed" {
                if let Some(s) = ev.data.get("state").and_then(|v| v.as_str()) {
                    out.push(s.to_string());
                }
            }
        }
        out
    }

    #[test]
    fn gate_drops_payload_with_no_tab_id() {
        let mut m = AgentStateMod::new();
        let _rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("claude-code", "UserPromptSubmit", None, Some("s-x")));
        assert!(m.session_tabs.is_empty(), "ungated payload must not map a session");
    }

    #[test]
    fn gate_drops_payload_with_unknown_tab_id() {
        let mut m = AgentStateMod::new();
        let _rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("claude-code", "UserPromptSubmit", Some("proj:tab-99"), Some("s-x")));
        assert!(m.session_tabs.is_empty());
    }

    #[test]
    fn gate_drops_unknown_agent() {
        let mut m = AgentStateMod::new();
        let _rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("definitely-not-claude", "SessionStart", Some("proj:tab-1"), Some("s-y")));
        assert!(m.session_tabs.is_empty());
    }

    #[test]
    fn gate_accepts_known_tab_and_emits_idle() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("kilo", "session_start", Some("proj:tab-1"), Some("s-y")));
        assert_eq!(m.session_tabs.get("s-y").map(String::as_str), Some("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);
    }

    #[test]
    fn empty_session_id_is_never_a_correlation_key() {
        // A payload can carry session_id == "" (e.g. a plugin fallback). It must
        // never become a shared key in session_tabs, or events with an empty id
        // and no tab_id could mis-route across tabs.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("kilo", "session_start", Some("proj:tab-1"), Some("")));
        assert!(m.session_tabs.is_empty(), "empty session id must not be mapped");
        // The event still resolved via tab_id and drove state.
        assert_eq!(drain_states(&mut rx), vec!["idle"]);
    }

    #[test]
    fn session_id_fallback_after_session_start() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("kilo", "session_start", Some("proj:tab-1"), Some("s-y")));
        // Later event lost the env var: session_id alone must still resolve.
        m.on_hook_event(&payload("kilo", "working", None, Some("s-y")));
        let states = drain_states(&mut rx);
        assert_eq!(states, vec!["idle", "in-progress"]);
    }

    // ── Regression: the exact stuck-state bug ────────────────────────────────

    #[test]
    fn dropped_stop_self_heals_to_idle() {
        // Session start + turn start, then the agent exits WITHOUT its
        // completion event. The process-gone floor must return the tab to idle.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("kilo", "session_start", Some("proj:tab-1"), Some("s-y")));
        m.on_hook_event(&payload("kilo", "working", Some("proj:tab-1"), Some("s-y")));
        assert_eq!(drain_states(&mut rx), vec!["idle", "in-progress"]);

        // No completion hook fires; the process disappears.
        let h = CtxHarness::new();
        m.on_agent_cleared("kilo", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"], "must self-heal to idle");
    }

    #[test]
    fn a_window_title_names_the_session_once_the_agent_renames_it() {
        let name = |t: &str| session_title_from_window_title(t, "claude-code", "Claude Code");
        assert_eq!(name("◐ Ok reply").as_deref(), Some("Ok reply"));
        assert_eq!(name("✳ Fix the checkout skeleton").as_deref(), Some("Fix the checkout skeleton"));
        assert_eq!(name("\u{2819} Reading files").as_deref(), Some("Reading files"));
        assert_eq!(name("✳ Claude Code"), None, "the program naming itself");
        assert_eq!(name("claude-code"), None);
        assert_eq!(name("~/code/acme-web"), None, "the shell naming the directory");
        assert_eq!(name("/srv/acme"), None);
        assert_eq!(name(""), None);
        assert_eq!(name("✳"), None);
    }

    #[test]
    fn the_window_title_becomes_the_reported_title_when_the_agent_names_none() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        drain_payloads(&mut rx);
        m.on_output(b"\x1b]0;\xe2\x97\x90 Ok reply\x07\x1b]7501;state=working:app=claude-code\x07", &h.ctx("proj:tab-1"));
        let data = drain_payloads(&mut rx).pop().expect("one transition");
        assert_eq!(data["title"], "Ok reply");
    }

    /// A codex process Claude ran exits. The tab is Claude's, so nothing
    /// about it changes: not its identity, not its turn.
    #[test]
    fn a_clear_for_another_agent_leaves_the_tab_alone() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        let h = CtxHarness::new();
        m.on_agent_detected("claude-code", "/some/dir", "claude", 0, &h.ctx("proj:tab-1"));
        m.on_output(b"\x1b]7501;state=working:app=claude-code\x07", &h.ctx("proj:tab-1"));
        drain_states(&mut rx);

        m.on_agent_detected("codex", "/some/dir", "codex", 0, &h.ctx("proj:tab-1"));
        m.on_agent_cleared("codex", &h.ctx("proj:tab-1"));
        assert!(drain_states(&mut rx).is_empty(), "the turn is untouched");
        let st = m.tabs["proj:tab-1"].state.lock().unwrap();
        assert_eq!(st.agent_id.as_deref(), Some("claude-code"));
        assert!(st.proc_alive);
    }

    #[test]
    fn dropped_session_start_still_reaches_working() {
        // The session-start POST is lost; the first event we see is a turn-start
        // event carrying only tab_id. It must still advance, not stick at idle.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("kilo", "working", Some("proj:tab-1"), Some("s-y")));
        assert_eq!(drain_states(&mut rx), vec!["in-progress"]);
        // And the session mapping was repaired for later session-only events.
        assert_eq!(m.session_tabs.get("s-y").map(String::as_str), Some("proj:tab-1"));
    }

    #[test]
    fn osc_working_corrects_idle_hook_end_to_end() {
        // The tab reads idle with no program-status record, but Claude paints a
        // Braille spinner in its title. OSC must correct the tab to working.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        seed_hook_state(&m, "proj:tab-1", "claude-code", AgentState::Idle);

        // OSC 0 title with a U+2802 Braille prefix (spinner frame).
        let bytes = b"\x1b]0;\xe2\xa0\x82 Claude\x07";
        let h = CtxHarness::new();
        m.on_output(bytes, &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["in-progress"]);
    }

    #[tokio::test]
    async fn a_new_prompt_reopens_a_completed_turn() {
        // The guard must not strand the tab: the next turn has to start.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("kilo", "session_start", Some("proj:tab-1"), Some("s-y")));
        m.on_hook_event(&payload("kilo", "working", Some("proj:tab-1"), Some("s-y")));
        m.on_hook_event(&payload("kilo", "turn_end", Some("proj:tab-1"), Some("s-y")));
        tokio::time::sleep(Duration::from_millis(120)).await;
        assert_eq!(drain_states(&mut rx), vec!["idle", "in-progress", "completed"]);

        m.on_hook_event(&payload("kilo", "working", Some("proj:tab-1"), Some("s-y")));
        assert_eq!(drain_states(&mut rx), vec!["in-progress"]);
    }

    #[tokio::test]
    async fn single_signal_agents_still_start_their_next_turn() {
        // Kilo's only progress event doubles as its turn start, so it is
        // TurnStart. If it were a mid-turn heartbeat the guard would strand the
        // tab in completed forever after turn_end.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("kilo", "session_start", Some("proj:tab-1"), Some("s-y")));
        m.on_hook_event(&payload("kilo", "working", Some("proj:tab-1"), Some("s-y")));
        m.on_hook_event(&payload("kilo", "turn_end", Some("proj:tab-1"), Some("s-y")));
        tokio::time::sleep(Duration::from_millis(120)).await;
        assert_eq!(drain_states(&mut rx), vec!["idle", "in-progress", "completed"]);

        m.on_hook_event(&payload("kilo", "working", Some("proj:tab-1"), Some("s-y")));
        assert_eq!(drain_states(&mut rx), vec!["in-progress"]);
    }

    #[test]
    fn interrupt_key_releases_a_cancelled_turn() {
        // Claude reports no completion when the user interrupts, so without this
        // channel the tab pulses as in-progress until the next prompt.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        seed_hook_state(&m, "proj:tab-1", "claude-code", AgentState::Working);

        let h = CtxHarness::new();
        m.on_input(b"\x1b", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);
    }

    #[test]
    fn ctrl_c_also_releases_a_cancelled_turn() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        seed_hook_state(&m, "proj:tab-1", "claude-code", AgentState::Working);

        let h = CtxHarness::new();
        m.on_input(b"\x03", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);
    }

    #[test]
    fn arrow_keys_are_not_a_cancel() {
        // ESC [ A and friends must not read as an interrupt, or ordinary cursor
        // movement would clear a live turn.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        seed_hook_state(&m, "proj:tab-1", "claude-code", AgentState::Working);

        let h = CtxHarness::new();
        for seq in [&b"\x1b[A"[..], b"\x1b[B", b"\x1bOP", b"hello"] {
            m.on_input(seq, &h.ctx("proj:tab-1"));
        }
        assert!(drain_states(&mut rx).is_empty(), "navigation must not change state");
    }

    #[test]
    fn interrupt_is_ignored_for_agents_that_report_their_own_cancel() {
        // Opt-in per agent: kilo is not flagged, so its hook stays the sole
        // authority and ESC must not move the tab.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("kilo", "session_start", Some("proj:tab-1"), Some("s-y")));
        m.on_hook_event(&payload("kilo", "working", Some("proj:tab-1"), Some("s-y")));
        assert_eq!(drain_states(&mut rx), vec!["idle", "in-progress"]);

        let h = CtxHarness::new();
        m.on_input(b"\x1b", &h.ctx("proj:tab-1"));
        assert!(drain_states(&mut rx).is_empty(), "unflagged agent must be untouched");
    }

    #[test]
    fn interrupt_does_not_disturb_an_idle_tab() {
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        seed_hook_state(&m, "proj:tab-1", "claude-code", AgentState::Idle);

        let h = CtxHarness::new();
        m.on_input(b"\x1b", &h.ctx("proj:tab-1"));
        assert!(drain_states(&mut rx).is_empty());
    }

    #[test]
    fn osc133_prompt_return_forces_idle() {
        // Working per hook, then the shell prompt comes back (OSC 133;D): the
        // agent handed control to the shell, so the tab is idle even with no
        // Stop hook.
        let mut m = AgentStateMod::new();
        let mut rx = register_tab(&mut m, "proj:tab-1");
        m.on_hook_event(&payload("kilo", "session_start", Some("proj:tab-1"), Some("s-y")));
        m.on_hook_event(&payload("kilo", "working", Some("proj:tab-1"), Some("s-y")));
        assert_eq!(drain_states(&mut rx), vec!["idle", "in-progress"]);

        let h = CtxHarness::new();
        m.on_output(b"\x1b]133;D\x07", &h.ctx("proj:tab-1"));
        assert_eq!(drain_states(&mut rx), vec!["idle"]);
    }
}

