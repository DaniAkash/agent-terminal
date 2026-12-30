// JSON-over-WebSocket wire protocol between the desktop server and any
// paired mobile client. This file is the single source of truth: the
// TypeScript equivalent under `companion/src/modules/wss/protocol.gen.ts`
// is generated from these types via `cargo xtask regen-protocol` and
// checked for drift on every PR.
//
// Encoding notes for the load-bearing variants:
//
// - `ServerFrame::Bytes { data }` — base64 of the raw PTY bytes. JSON
//   cannot carry arbitrary binary cleanly; mirrors the sidecar's `write`
//   op for symmetry. The mobile client decodes base64 → bytes before
//   feeding the xterm.js Terminal.
//
// - `ServerFrame::Snapshot { payload }` — the xterm-serialize output. By
//   construction a valid UTF-8 string of ANSI escape sequences ready to
//   replay into a fresh xterm.js Terminal. Kept raw (not base64) so the
//   largest frames in the system don't pay a 33% base64 tax.
//
// - `ClientFrame::Write { data }` — the string the user typed on the
//   phone. Also raw UTF-8; keystrokes are text, not binary.
//
// Frames use serde's adjacently-tagged form: `{"op": "…", "body": {…}}`.
// The `body` wrapper (rather than `data`) avoids ugly `"data": {"data":
// "…"}` nesting on `ClientFrame::Write` and `ServerFrame::Bytes`, whose
// inner payloads already carry a `data` field. Field naming inside
// `body` matches the master architecture plan's frame sketches.
//
// typeshare v1 rejects the internally-tagged shape (`#[serde(tag =
// "op")]` alone) — it requires the adjacent form. Cosmetic delta on the
// wire; discriminated-union consumers on the companion side treat both
// the same.

use serde::{Deserialize, Serialize};
use typeshare::typeshare;

/// Frames sent from a mobile client to the desktop server.
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", content = "body", rename_all = "snake_case")]
pub enum ClientFrame {
    /// First frame after the WebSocket connection upgrade. Carries the
    /// bearer token the device received during pairing. The WSS server's
    /// auth-stub (next sub-step) reads this and either replies with
    /// `ServerFrame::AuthOk` or `AuthFail` and closes.
    Auth { token: String },

    /// Begin streaming a tab fresh. Server replies with a
    /// `ServerFrame::Snapshot` at the current seq, then a stream of
    /// `ServerFrame::Bytes` frames as new PTY output arrives.
    Subscribe {
        tab_id: String,
        /// How many lines of scrollback to include in the initial
        /// snapshot. The server passes this to the sidecar's serialize
        /// op.
        scrollback: u32,
    },

    /// Reconnect to a previously-subscribed tab. If `last_seq + 1` is
    /// still in the hub's ring buffer, the server replays the missed
    /// bytes; otherwise it sends a fresh snapshot at the current seq
    /// and a new starting counter.
    ///
    /// `last_seq` is a `u64` on the wire but typeshare emits the TS type
    /// as `number` (via `serialized_as`). JavaScript numbers carry 53
    /// bits of integer precision, which is roughly 285 years of
    /// continuous 1 GB/s traffic — well beyond any realistic session
    /// lifetime. The `serialized_as` attribute is typeshare's escape
    /// hatch: typeshare's parser rejects raw `u64` by default; this
    /// tells it to codegen as if the field were `u32` while leaving the
    /// runtime type (and the JSON wire encoding) as `u64`.
    Resume {
        tab_id: String,
        scrollback: u32,
        #[typeshare(serialized_as = "u32")]
        last_seq: u64,
    },

    Unsubscribe { tab_id: String },

    /// User input — text the desktop should write to the PTY. Bracketed
    /// paste wrapping (if any) happens on the desktop side before the
    /// write hits the PTY.
    Write { tab_id: String, data: String },

    Resize { tab_id: String, cols: u16, rows: u16 },

    /// Protocol-level liveness probe. Server replies with
    /// `ServerFrame::Pong`. Runs alongside WebSocket-level pings; this
    /// higher layer catches "socket is fine but the app-level handler
    /// is stuck" cases.
    Ping,

    // -------- Phase B: mobile-driven CRUD --------
    //
    // Every CRUD variant carries an `op_id` (client-generated, monotonic
    // per-connection). The server does not send an "op ok" reply on
    // success — the natural feedback is the next `Projects` push which
    // reflects the mutation. On failure the server sends `OpError` with
    // the matching `op_id` so the client can attribute the rejection.
    //
    // All CRUD is rejected with `OpError { reason: "still hydrating..." }`
    // until React has synced $projects at least once via
    // `sync_projects_to_wss(hydrated: true)`.
    CreateProject {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: CreateProjectBody,
    },
    CreateTab {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: CreateTabBody,
    },
    RenameProject {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: RenameProjectBody,
    },
    RenameTab {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: RenameTabBody,
    },
    RemoveProject {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: RemoveProjectBody,
    },
    RemoveTab {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: RemoveTabBody,
    },
    /// Register this device's push token AND its push preferences.
    ///
    /// Sent after every successful auth, not only at pairing: Expo
    /// tokens rotate, and one that rotated while the desktop was
    /// offline would otherwise leave push silently broken until the
    /// next pairing. Also re-sent on every preference change, so one
    /// idempotent upsert covers registration and settings both.
    ///
    /// MUST NOT be sent before a `ServerFrame::PushStatus` has been
    /// seen on this connection. An older desktop cannot deserialise
    /// this variant, and a failed deserialise closes the whole session
    /// rather than being ignored, so registering blind against one
    /// disconnects the terminal stream on every connect.
    RegisterPush {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: RegisterPushBody,
    },

    /// User switched push off on the phone. Clears the stored token so
    /// the desktop stops sending at once rather than waiting for a
    /// DeviceNotRegistered receipt. Token presence is the enabled flag,
    /// so there is no separate toggle to keep in sync.
    UnregisterPush {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
    },

    /// Reorder a tab within a project by index. Matches the desktop's
    /// existing `$projects.reorderTabs(oldIdx, newIdx)` shape so the
    /// mobile-ops listener maps 1:1.
    ReorderTabs {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: ReorderTabsBody,
    },

    /// Pinning was removed. Kept for one release so a companion built
    /// before that can still send it: the desktop acknowledges it and
    /// changes nothing. Remove with `SetProjectPinned` and the `pinned`
    /// fields on the summaries.
    SetTabPinned {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: SetTabPinnedBody,
    },
    /// Acknowledged without effect, like `SetTabPinned`.
    SetProjectPinned {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: SetProjectPinnedBody,
    },

    /// Mobile activated a tab. Bumps the desktop's `$tabRecency` MRU so
    /// both clients share one notion of "recently used". Deliberately not
    /// folded into `Subscribe`: the client also subscribes on reconnect
    /// and resume, which must not reorder history.
    BumpRecency {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: BumpRecencyBody,
    },

    /// Two-stage QR pairing handshake. The mobile client authed with
    /// `Auth { token: "PAIRING:<pairing_token>" }` and the server has
    /// already validated the pairing token; the mobile now sends its
    /// device metadata so the server can mint the long-lived device
    /// token. The server reply is `ServerFrame::PairingComplete`
    /// carrying the raw token; the mobile stashes it in secure-store
    /// and reconnects with `Auth { token: <device_token> }` for
    /// normal use.
    PairingStart {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: PairingStartBody,
    },
}

/// Frames sent from the desktop server to a mobile client.
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", content = "body", rename_all = "snake_case")]
pub enum ServerFrame {
    AuthOk {
        device_name: String,
    },
    AuthFail {
        reason: String,
    },

    /// Project + tab tree push. Sent immediately after `AuthOk` and
    /// again whenever the desktop's tab inventory changes (open, close,
    /// respawn).
    Projects {
        data: Vec<ProjectSummary>,
    },

    /// xterm-serialize output for `tab_id` at seq `seq`. `payload` is a
    /// UTF-8 string of ANSI escape sequences the client replays into a
    /// fresh xterm.js Terminal to restore visual state.
    Snapshot {
        tab_id: String,
        #[typeshare(serialized_as = "u32")]
        seq: u64,
        payload: String,
    },

    /// One chunk of raw PTY output. `data` is base64-encoded because the
    /// bytes are arbitrary binary; the client decodes base64 → bytes
    /// before feeding xterm.js.
    Bytes {
        tab_id: String,
        #[typeshare(serialized_as = "u32")]
        seq: u64,
        data: String,
    },

    Resized {
        tab_id: String,
        cols: u16,
        rows: u16,
    },

    /// Condensed per-tab metadata used for status pills on the mobile
    /// UI. Pushed on subscribe and on any change.
    TabState {
        tab_id: String,
        state: TabStateSummary,
    },

    PtyExit {
        tab_id: String,
    },
    PtyRespawned {
        tab_id: String,
        cwd: String,
    },
    Pong,

    /// The addresses this desktop can be reached at right now, sent once
    /// after `Projects` on an authenticated session. The phone merges them
    /// into its paired record, so a new LAN address or Tailscale started
    /// after pairing never needs a re-pair. Older phones ignore the op;
    /// older desktops never send it and the phone keeps what pairing stored.
    Routes(DesktopRoutes),

    /// A mobile-originated CRUD op failed. `op_id` echoes the client's
    /// correlation id so the sender can reject the matching pending
    /// promise. The next `Projects` push does NOT arrive after an
    /// OpError (React never applied the mutation).
    OpError {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        reason: String,
    },

    /// A mobile-originated CRUD op succeeded. `op_id` echoes the client's
    /// correlation id so the sender can resolve the matching pending
    /// promise. The next `Projects` push arrives immediately after so
    /// the client also observes the mutation in state.
    OpOk {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
    },

    /// Pairing succeeded. `body.device_token` is the raw long-lived
    /// token the mobile client stashes in secure-store; the server
    /// only ever persists its SHA-256. Immediately after this frame
    /// the server closes the pairing window; the mobile client
    /// disconnects and reconnects with `Auth { token: <device_token> }`
    /// to enter normal session mode.
    PairingComplete {
        #[typeshare(serialized_as = "u32")]
        op_id: u64,
        body: PairingCompleteBody,
    },

    /// Sent during pairing once the desktop has asked its user to
    /// approve the request. The phone shows `code` and the desktop's
    /// prompt shows the same code, so the person approving can tell
    /// their own phone's request from anyone else's. Phones that predate
    /// it ignore the frame and pair as before.
    PairingCode { code: String },

    /// Push capability advertisement, sent unprompted right after
    /// AuthOk and again after every RegisterPush / UnregisterPush.
    ///
    /// Its *presence* is the capability signal. The desktop closes the
    /// whole WebSocket when it cannot deserialise a ClientFrame, so a
    /// newer companion that sent RegisterPush blind would disconnect
    /// the terminal stream against any older Mac app, on every connect.
    /// The phone therefore waits for this frame before registering, and
    /// reports "not supported by your desktop" if it never arrives.
    ///
    /// The echoed preferences let the settings screen render what the
    /// desktop actually stored rather than what the phone believes it
    /// sent.
    PushStatus {
        /// Always true from a desktop that has this frame at all.
        /// Reserved for a build that ships the protocol but cannot send.
        supported: bool,
        /// Whether a push token is currently stored for THIS device.
        registered: bool,
        #[typeshare(serialized_as = "u32")]
        delay_seconds: u32,
        redact_names: bool,
        /// Last transport failure for this device, so the phone can
        /// explain a credentials problem rather than silently never
        /// arriving. The desktop has no screen for this; the phone is
        /// the only place a human looks.
        #[serde(skip_serializing_if = "Option::is_none")]
        last_error: Option<String>,
    },
}

/// Body of [`ServerFrame::Routes`]: the same endpoints a pairing QR carries.
#[typeshare]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DesktopRoutes {
    /// `.local` mDNS name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    /// Tailscale MagicDNS name, only while Tailscale is running.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tailscale_host: Option<String>,
    /// LAN addresses first, then Tailscale addresses.
    pub ips: Vec<String>,
    pub port: u16,
}

// -------- Phase B body structs --------

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateProjectBody {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateTabBody {
    pub project_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cmd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenameProjectBody {
    pub project_id: String,
    pub new_name: String,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenameTabBody {
    pub project_id: String,
    pub tab_id: String,
    pub new_label: String,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoveProjectBody {
    pub project_id: String,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoveTabBody {
    pub project_id: String,
    pub tab_id: String,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReorderTabsBody {
    pub project_id: String,
    pub old_index: u32,
    pub new_index: u32,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SetTabPinnedBody {
    pub project_id: String,
    pub tab_id: String,
    pub pinned: bool,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SetProjectPinnedBody {
    pub project_id: String,
    pub pinned: bool,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BumpRecencyBody {
    pub project_id: String,
    pub tab_id: String,
}

/// Mobile-side metadata for the pairing handshake. Everything
/// user-visible about the paired device (name, platform, model)
/// originates on the mobile side and lands here.
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairingStartBody {
    /// User-visible device label. Defaults to the OS-reported device
    /// name (e.g. iOS `Constants.deviceName`, Android
    /// `Settings.Global.DEVICE_NAME`) at pairing time; the user can
    /// edit it later.
    pub device_name: String,
    /// "ios" or "android".
    pub platform: String,
    /// Marketing model string, e.g. "iPhone 15 Pro". Optional because
    /// Android values vary widely and are not always meaningful.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegisterPushBody {
    /// "ExponentPushToken[...]". A send capability for this device, so
    /// it is stored in the Keychain beside the token hash and never
    /// logged beyond a prefix.
    pub token: String,
    /// "ios" or "android". Chooses channelId vs interruptionLevel.
    pub platform: String,
    /// Companion version, so a desktop can shape the payload for an
    /// older phone instead of assuming lockstep upgrades.
    pub app_version: String,
    /// Grace window this device wants, in seconds. 0 escalates at once.
    /// Per device rather than global: two phones paired to one Mac each
    /// get their own answer. Clamped server side rather than rejected.
    #[typeshare(serialized_as = "u32")]
    pub delay_seconds: u32,
    /// Send ids only, with generic notification text.
    pub redact_names: bool,
}


/// Server reply to `PairingStart`. Carries the freshly-minted
/// long-lived device token the mobile stashes in secure-store.
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairingCompleteBody {
    /// Raw device token. Only ever transmitted here; every subsequent
    /// use is a hash comparison server-side.
    pub device_token: String,
    /// Stable server-side id for this device. Not secret; exposed here
    /// so the mobile can display "paired as <id short>" if the UX
    /// wants to.
    pub device_id: String,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectSummary {
    pub project_id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// Always false. Pinning was removed; the field stays for one release
    /// so a companion built before that still reads the tree.
    #[serde(default)]
    pub pinned: bool,
    #[serde(default = "default_true")]
    pub is_expanded: bool,
    pub tabs: Vec<TabSummary>,
}

fn default_true() -> bool {
    true
}

// Optional fields on the summary structs use
// `#[serde(skip_serializing_if = "Option::is_none")]` so absent values are
// OMITTED from the JSON rather than serialised as `null`. The generated TS
// types are `cwd?: string` (i.e. `string | undefined`) — a wire-level
// `null` would violate that contract and could crash a client that
// assumes the field is either a string or absent. Serde's default is
// asymmetric on purpose: we still accept `{"cwd": null}` on the way in
// (Option deserialization tolerates both), so mobile bugs on the emitter
// side don't break us.
#[typeshare]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TabSummary {
    pub tab_id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    /// Stable agent registry id ("claude-code", "codex", "opencode",
    /// "amp", "kilo", "kimi", "mastracode"), or absent when the tab is a
    /// plain shell. Same vocabulary as `agents::AgentProfile.id`, so
    /// desktop, Rust and mobile name agents identically and mobile can
    /// pick the brand mark the desktop sidebar draws.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
    /// True when the agent was launched with a full-permissions flag
    /// (claude-code `--dangerously-skip-permissions`, codex `--yolo`).
    ///
    /// The desktop evaluates the flag and sends the verdict rather than
    /// the command, because the command can carry API keys and absolute
    /// home paths that have no business crossing the wire.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_permissions: Option<bool>,
    /// User-configured cmd override (from desktop $projects). Not the
    /// running shell path.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cmd: Option<String>,
    /// Last CWD observed via OSC 7, persisted across sessions on desktop.
    /// Used as the fallback initial cwd when mobile subscribes to a
    /// sleeping tab.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_cwd: Option<String>,
    /// Always false, like `ProjectSummary::pinned`.
    #[serde(default)]
    pub pinned: bool,
    /// Set to true when the user explicitly renamed on desktop. Blocks
    /// OSC-title updates from overwriting the label; mobile should honour
    /// the same semantics for the rename op in Phase B.
    #[serde(default)]
    pub user_renamed: bool,
    /// True if a PtyHandle currently exists for this tab_id (tab is live
    /// on desktop). False for "sleeping" tabs that exist in projects.json
    /// but have not been visited yet this session.
    #[serde(default)]
    pub is_spawned: bool,
    /// Agent / shell status mirrored from the renderer's `$tabMeta`:
    /// "running", "done", "error", "awaiting", or "idle". Drives the
    /// mobile tab bar's status glyph.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_state: Option<String>,
    /// Epoch ms when `agent_state` last changed.
    #[typeshare(serialized_as = "Option<u32>")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_state_at: Option<u64>,
    /// Epoch ms when this tab was last activated on any client. Mirrors
    /// the renderer's `$tabRecencyTimes`; absent means never activated.
    #[typeshare(serialized_as = "Option<u32>")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_active_at: Option<u64>,
    /// Why an `awaiting` agent is waiting: "permission", "question" or
    /// "auth". Only the agents that report OSC 7501 program status can
    /// say, so absent means "it did not name a reason", never "no
    /// reason".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_kind: Option<String>,
    /// The agent's own short label for what it is doing. A subagent
    /// titles itself; a root agent usually does not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_title: Option<String>,
    /// One-line status in the agent's own words, truncated for the wire.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_msg: Option<String>,
    /// Completion percent, when the agent reports one.
    #[typeshare(serialized_as = "Option<u32>")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_progress: Option<u8>,
    /// Subagents running under this tab, most recently updated first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub agent_children: Vec<AgentChild>,
    /// Whether the tab's record names something that can be started again.
    /// Absent when the tab has no record at all, and false for a recorded
    /// program nothing knows how to start, which is kept and shown rather
    /// than forgotten.
    ///
    /// The verdict, never the record: a command line carries API keys and
    /// absolute home paths, the same reason `full_permissions` crosses the
    /// wire instead of the command it was read from.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub will_resume: Option<bool>,
    /// The program shown as this tab's icon when no agent owns the tab: a
    /// program key with the same charset as OSC 7501 `app`
    /// (`[a-z0-9_.+-]`, at most 32), never a path or an argument. Absent
    /// at a prompt, under an agent, and from desktops that predate it.
    /// Each side draws it from its own icon catalogue, as with `agent_id`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub program: Option<String>,
    /// The key this tab's terminal runs under, when it is not `tab_id`.
    ///
    /// A terminal keeps the key it started with for as long as it lives: the
    /// shell carries it in `AGENT_TERMINAL_TAB_ID`, agent hooks report back
    /// with it and every runtime map is keyed by it. A tab moved to another
    /// project gets a new `tab_id` from its new place while its terminal
    /// keeps the old key. Never on the wire: the phone addresses tabs by
    /// `tab_id` and the server looks the terminal up from it.
    #[serde(skip)]
    #[typeshare(skip)]
    pub runtime_key: Option<String>,
}

impl TabSummary {
    /// The key of the terminal behind this tab: the PTY map, the stream hub
    /// and every mod are keyed by it.
    pub fn stream_key(&self) -> &str {
        self.runtime_key.as_deref().unwrap_or(&self.tab_id)
    }
}

/// One subagent record under a tab.
///
/// Flat rather than nested: `id` is the agent's own slash-separated path,
/// so depth is recoverable from the id and a renderer can group by it
/// without the wire carrying a tree it would have to walk.
#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentChild {
    /// Slash-nested record id, as the agent sent it. Random per run for
    /// Claude Code, structured for Codex, and never stable across turns.
    pub id: String,
    /// Same vocabulary as `TabSummary.agent_state`.
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub msg: Option<String>,
    #[typeshare(serialized_as = "Option<u32>")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
    /// Epoch ms of the record's last report, so a client can show its age
    /// without a clock of its own.
    #[typeshare(serialized_as = "u32")]
    #[serde(alias = "updatedAt")]
    pub updated_at: u64,
}

#[typeshare]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TabStateSummary {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub git_branch: Option<String>,
    pub ports: Vec<u16>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Every ClientFrame variant round-trips through JSON unchanged.
    /// Catches derive-macro mistakes (forgotten Serialize/Deserialize,
    /// mis-written serde tag/content attributes) and locks the wire
    /// format so a casual refactor cannot silently alter the bytes.
    #[test]
    fn client_frame_roundtrip_every_variant() {
        let cases: Vec<ClientFrame> = vec![
            ClientFrame::Auth { token: "abc".into() },
            ClientFrame::Subscribe {
                tab_id: "t1".into(),
                scrollback: 500,
            },
            ClientFrame::Resume {
                tab_id: "t1".into(),
                scrollback: 500,
                last_seq: 12345,
            },
            ClientFrame::Unsubscribe {
                tab_id: "t1".into(),
            },
            ClientFrame::Write {
                tab_id: "t1".into(),
                data: "ls -la\r".into(),
            },
            ClientFrame::Resize {
                tab_id: "t1".into(),
                cols: 132,
                rows: 40,
            },
            ClientFrame::Ping,
            // Phase B CRUD variants.
            ClientFrame::CreateProject {
                op_id: 1,
                body: CreateProjectBody {
                    name: "notes".into(),
                    path: Some("/tmp/notes".into()),
                },
            },
            ClientFrame::CreateTab {
                op_id: 2,
                body: CreateTabBody {
                    project_id: "notes".into(),
                    label: Some("shell".into()),
                    cmd: None,
                    cwd: Some("/tmp/notes".into()),
                },
            },
            ClientFrame::RenameProject {
                op_id: 3,
                body: RenameProjectBody {
                    project_id: "notes".into(),
                    new_name: "Notes".into(),
                },
            },
            ClientFrame::RenameTab {
                op_id: 4,
                body: RenameTabBody {
                    project_id: "notes".into(),
                    tab_id: "notes:shell".into(),
                    new_label: "main".into(),
                },
            },
            ClientFrame::RemoveProject {
                op_id: 5,
                body: RemoveProjectBody {
                    project_id: "notes".into(),
                },
            },
            ClientFrame::RemoveTab {
                op_id: 6,
                body: RemoveTabBody {
                    project_id: "notes".into(),
                    tab_id: "notes:shell".into(),
                },
            },
            ClientFrame::ReorderTabs {
                op_id: 7,
                body: ReorderTabsBody {
                    project_id: "notes".into(),
                    old_index: 0,
                    new_index: 2,
                },
            },
            ClientFrame::PairingStart {
                op_id: 8,
                body: PairingStartBody {
                    device_name: "Dani's iPhone".into(),
                    platform: "ios".into(),
                    model: Some("iPhone 15 Pro".into()),
                },
            },
        ];
        for case in cases {
            let s = serde_json::to_string(&case).expect("encode");
            let back: ClientFrame = serde_json::from_str(&s).expect("decode");
            let a = serde_json::to_value(&case).unwrap();
            let b = serde_json::to_value(&back).unwrap();
            assert_eq!(a, b, "roundtrip diverged for {s}");
        }
    }

    /// A companion built before pinning was removed still sends these
    /// frames, exactly as its client wrote them. They must keep parsing so
    /// the desktop can acknowledge them instead of dropping the connection.
    #[test]
    fn pin_frames_from_an_older_companion_still_parse() {
        let tab: ClientFrame = serde_json::from_value(json!({
            "op": "set_tab_pinned",
            "body": {
                "op_id": 3,
                "body": { "project_id": "p1", "tab_id": "p1:shell", "pinned": true }
            }
        }))
        .expect("set_tab_pinned must parse");
        assert!(matches!(tab, ClientFrame::SetTabPinned { op_id: 3, .. }));

        let project: ClientFrame = serde_json::from_value(json!({
            "op": "set_project_pinned",
            "body": { "op_id": 4, "body": { "project_id": "p1", "pinned": false } }
        }))
        .expect("set_project_pinned must parse");
        assert!(matches!(project, ClientFrame::SetProjectPinned { op_id: 4, .. }));
    }

    /// Every ServerFrame variant round-trips too.
    #[test]
    fn server_frame_roundtrip_every_variant() {
        let cases: Vec<ServerFrame> = vec![
            ServerFrame::AuthOk {
                device_name: "iPhone".into(),
            },
            ServerFrame::AuthFail {
                reason: "bad token".into(),
            },
            ServerFrame::Routes(DesktopRoutes {
                host: Some("mac.local".into()),
                tailscale_host: Some("mac.example.ts.net".into()),
                ips: vec!["192.168.1.42".into(), "100.101.102.103".into()],
                port: 47823,
            }),
            ServerFrame::Projects {
                data: vec![ProjectSummary {
                    project_id: "p1".into(),
                    name: "control-center".into(),
                    path: Some("/Users/dani/workbench/control-center".into()),
                    pinned: false,
                    is_expanded: true,
                    tabs: vec![TabSummary {
                        tab_id: "t1".into(),
                        label: "dev".into(),
                        cwd: Some("/tmp".into()),
                        agent_id: Some("claude-code".into()),
                        full_permissions: Some(true),
                        cmd: Some("zsh".into()),
                        last_cwd: Some("/tmp".into()),
                        pinned: false,
                        user_renamed: false,
                        is_spawned: true,
                        ..Default::default()
                    }],
                }],
            },
            ServerFrame::Snapshot {
                tab_id: "t1".into(),
                seq: 12500,
                payload: "\x1b[H\x1b[2J".into(),
            },
            ServerFrame::Bytes {
                tab_id: "t1".into(),
                seq: 12501,
                data: "aGVsbG8=".into(),
            },
            ServerFrame::Resized {
                tab_id: "t1".into(),
                cols: 132,
                rows: 40,
            },
            ServerFrame::TabState {
                tab_id: "t1".into(),
                state: TabStateSummary {
                    cwd: Some("/tmp".into()),
                    agent: None,
                    git_branch: Some("main".into()),
                    ports: vec![3000, 5173],
                },
            },
            ServerFrame::PtyExit {
                tab_id: "t1".into(),
            },
            ServerFrame::PtyRespawned {
                tab_id: "t1".into(),
                cwd: "/tmp".into(),
            },
            ServerFrame::Pong,
            ServerFrame::OpError {
                op_id: 42,
                reason: "project not found".into(),
            },
            ServerFrame::OpOk { op_id: 43 },
            ServerFrame::PairingComplete {
                op_id: 8,
                body: PairingCompleteBody {
                    device_token: "550e8400-e29b-41d4-a716-446655440000".into(),
                    device_id: "aa0e1400-e29b-41d4-a716-446655440000".into(),
                },
            },
            ServerFrame::PairingCode { code: "482 913".into() },
        ];
        for case in cases {
            let s = serde_json::to_string(&case).expect("encode");
            let back: ServerFrame = serde_json::from_str(&s).expect("decode");
            let a = serde_json::to_value(&case).unwrap();
            let b = serde_json::to_value(&back).unwrap();
            assert_eq!(a, b, "roundtrip diverged for {s}");
        }
    }

    // The fixture tests below pin the exact JSON shape — the load-bearing
    // guarantee that lets the mobile side read a bytes[] on the wire
    // without hand-rolling parsing that could drift from serde's output.
    // If any of these fail, the wire format changed and the mobile client
    // needs a coordinated update.

    #[test]
    fn pairing_code_wire_shape() {
        let frame = ServerFrame::PairingCode { code: "482 913".into() };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({ "op": "pairing_code", "body": { "code": "482 913" } })
        );
    }

    #[test]
    fn client_auth_wire_shape() {
        let frame = ClientFrame::Auth {
            token: "dev-token".into(),
        };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({ "op": "auth", "body": { "token": "dev-token" } })
        );
    }

    #[test]
    fn client_subscribe_wire_shape() {
        let frame = ClientFrame::Subscribe {
            tab_id: "claude-ui:dev".into(),
            scrollback: 500,
        };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({
                "op": "subscribe",
                "body": { "tab_id": "claude-ui:dev", "scrollback": 500 }
            })
        );
    }

    #[test]
    fn client_resume_wire_shape_carries_u64_last_seq() {
        let frame = ClientFrame::Resume {
            tab_id: "t1".into(),
            scrollback: 500,
            last_seq: 1_234_567_890,
        };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({
                "op": "resume",
                "body": {
                    "tab_id": "t1",
                    "scrollback": 500,
                    "last_seq": 1_234_567_890u64
                }
            })
        );
    }

    #[test]
    fn client_write_wire_shape() {
        // Regression pin for the `body`-vs-`data` decision: the outer
        // wrapper is `body` and the inner variant field stays `data`.
        // If the wrapper accidentally reverts to `data`, this test names
        // the fix.
        let frame = ClientFrame::Write {
            tab_id: "t1".into(),
            data: "echo hi\r".into(),
        };
        let value = serde_json::to_value(&frame).unwrap();
        assert_eq!(value["op"], "write");
        assert_eq!(value["body"]["tab_id"], "t1");
        assert_eq!(value["body"]["data"], "echo hi\r");
    }

    #[test]
    fn client_create_tab_wire_shape() {
        // Pins the shape of a CRUD frame with a body struct + op_id.
        // If typeshare emits `op_id` as anything other than a plain number
        // on the TS side, the pending-ops map on the client fails to
        // route OpError back to the right resolver.
        let frame = ClientFrame::CreateTab {
            op_id: 7,
            body: CreateTabBody {
                project_id: "notes".into(),
                label: Some("shell".into()),
                cmd: None,
                cwd: Some("/tmp/notes".into()),
            },
        };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({
                "op": "create_tab",
                "body": {
                    "op_id": 7,
                    "body": {
                        "project_id": "notes",
                        "label": "shell",
                        "cwd": "/tmp/notes"
                    }
                }
            })
        );
    }

    #[test]
    fn server_op_ok_wire_shape() {
        let frame = ServerFrame::OpOk { op_id: 43 };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({
                "op": "op_ok",
                "body": { "op_id": 43 }
            })
        );
    }

    #[test]
    fn server_op_error_wire_shape() {
        let frame = ServerFrame::OpError {
            op_id: 42,
            reason: "project not found".into(),
        };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({
                "op": "op_error",
                "body": {
                    "op_id": 42,
                    "reason": "project not found"
                }
            })
        );
    }

    #[test]
    fn client_ping_wire_shape_omits_body() {
        // Unit variants serialise with no body field (serde adjacent-
        // tagging behaviour). typeshare mirrors this on the TS side as
        // `body?: undefined`.
        let frame = ClientFrame::Ping;
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({ "op": "ping" })
        );
    }

    #[test]
    fn server_bytes_wire_shape() {
        let frame = ServerFrame::Bytes {
            tab_id: "t1".into(),
            seq: 42,
            data: "aGVsbG8gd29ybGQ=".into(),
        };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({
                "op": "bytes",
                "body": {
                    "tab_id": "t1",
                    "seq": 42,
                    "data": "aGVsbG8gd29ybGQ="
                }
            })
        );
    }

    #[test]
    fn server_projects_wire_shape() {
        let frame = ServerFrame::Projects {
            data: vec![ProjectSummary {
                project_id: "p1".into(),
                name: "proj".into(),
                path: None,
                pinned: false,
                is_expanded: true,
                tabs: vec![],
            }],
        };
        // path omitted (Option::is_none); pinned + is_expanded present
        // as bare bool. Defaults on decode restore them when a legacy
        // producer omits the fields.
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({
                "op": "projects",
                "body": {
                    "data": [
                        {
                            "project_id": "p1",
                            "name": "proj",
                            "pinned": false,
                            "is_expanded": true,
                            "tabs": []
                        }
                    ]
                }
            })
        );
    }

    #[test]
    fn project_summary_accepts_legacy_wire_with_missing_new_fields() {
        // A producer running the pre-Phase-A protocol emits just
        // { project_id, name, tabs }. Serde's `#[serde(default)]` on the
        // additive fields keeps decode working.
        let raw = json!({
            "project_id": "p1",
            "name": "proj",
            "tabs": []
        });
        let p: ProjectSummary = serde_json::from_value(raw).expect("decode legacy");
        assert!(p.path.is_none());
        assert!(!p.pinned);
        // is_expanded default-fn returns true; matches desktop's "existing
        // pre-field projects default to expanded" semantic.
        assert!(p.is_expanded);
    }

    #[test]
    fn tab_summary_accepts_legacy_wire_with_missing_new_fields() {
        let raw = json!({
            "tab_id": "t1",
            "label": "dev"
        });
        let t: TabSummary = serde_json::from_value(raw).expect("decode legacy");
        assert!(t.cmd.is_none());
        assert!(t.last_cwd.is_none());
        assert!(!t.pinned);
        assert!(!t.user_renamed);
        assert!(!t.is_spawned);
        assert!(t.program.is_none(), "an older desktop sends no program");
    }

    #[test]
    fn a_tabs_program_crosses_the_wire_only_when_set() {
        let with = TabSummary { tab_id: "t1".into(), program: Some("vite".into()), ..Default::default() };
        let json = serde_json::to_value(&with).unwrap();
        assert_eq!(json["program"], "vite");
        let back: TabSummary = serde_json::from_value(json).unwrap();
        assert_eq!(back.program.as_deref(), Some("vite"));

        let without = TabSummary { tab_id: "t1".into(), ..Default::default() };
        assert!(serde_json::to_value(&without).unwrap().get("program").is_none());
    }

    #[test]
    fn optional_fields_omit_when_absent() {
        // TabStateSummary carries `#[serde(skip_serializing_if =
        // "Option::is_none")]` on every Option<String> field. `None`
        // must OMIT the key entirely, not emit `null` — the TS side
        // types these as `cwd?: string` (i.e. `string | undefined`);
        // a wire-level `null` would violate the generated contract.
        let s = TabStateSummary {
            cwd: None,
            agent: None,
            git_branch: None,
            ports: vec![],
        };
        assert_eq!(
            serde_json::to_value(&s).unwrap(),
            json!({ "ports": [] })
        );
    }

    #[test]
    fn optional_fields_present_when_some() {
        // Positive-path fixture: `Some(x)` serialises to the value
        // directly (no wrapper). Paired with the omit-when-absent
        // fixture above, both directions of the encoding are locked.
        let s = TabStateSummary {
            cwd: Some("/tmp".into()),
            agent: Some("claude".into()),
            git_branch: Some("main".into()),
            ports: vec![3000],
        };
        assert_eq!(
            serde_json::to_value(&s).unwrap(),
            json!({
                "cwd": "/tmp",
                "agent": "claude",
                "git_branch": "main",
                "ports": [3000]
            })
        );
    }

    #[test]
    fn client_pairing_start_wire_shape() {
        let frame = ClientFrame::PairingStart {
            op_id: 8,
            body: PairingStartBody {
                device_name: "Dani's iPhone".into(),
                platform: "ios".into(),
                model: Some("iPhone 15 Pro".into()),
            },
        };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({
                "op": "pairing_start",
                "body": {
                    "op_id": 8,
                    "body": {
                        "device_name": "Dani's iPhone",
                        "platform": "ios",
                        "model": "iPhone 15 Pro"
                    }
                }
            })
        );
    }

    #[test]
    fn server_pairing_complete_wire_shape() {
        let frame = ServerFrame::PairingComplete {
            op_id: 8,
            body: PairingCompleteBody {
                device_token: "550e8400".into(),
                device_id: "aa0e1400".into(),
            },
        };
        assert_eq!(
            serde_json::to_value(&frame).unwrap(),
            json!({
                "op": "pairing_complete",
                "body": {
                    "op_id": 8,
                    "body": {
                        "device_token": "550e8400",
                        "device_id": "aa0e1400"
                    }
                }
            })
        );
    }

    #[test]
    fn optional_fields_accept_null_on_deserialize() {
        // The asymmetric-tolerance side of the same design: we OMIT on
        // the way out but accept `null` on the way in. A misbehaved
        // mobile client that emits `{"cwd": null, ...}` still parses
        // cleanly into a `TabStateSummary` with `cwd: None`.
        let raw = json!({
            "cwd": null,
            "agent": null,
            "git_branch": null,
            "ports": []
        });
        let s: TabStateSummary = serde_json::from_value(raw).expect("decode");
        assert!(s.cwd.is_none());
        assert!(s.agent.is_none());
        assert!(s.git_branch.is_none());
        assert!(s.ports.is_empty());
    }
}
