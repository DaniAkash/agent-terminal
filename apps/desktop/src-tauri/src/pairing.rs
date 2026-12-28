// QR-driven pairing flow + per-device long-lived tokens.
//
// Wire model:
//   * Desktop opens a `PairingWindow` (one at a time). Mints a one-shot
//     pairing token with a 5-minute TTL and hands it to the pairing UI
//     which encodes it in the QR alongside the WSS URL + fingerprint.
//   * Mobile scans the QR, connects to the WSS server, and auths with
//     `Auth { token: "PAIRING:<pairing_token>" }`. The `PAIRING:` prefix
//     is what disambiguates a one-shot pairing exchange from a normal
//     device-token auth.
//   * Server dispatches to `PairingWindow::consume`. On success it mints
//     a new device_token (UUID), stores its SHA-256 in `PairedTokens`
//     alongside the device metadata the mobile sent, and returns the
//     raw token to mobile in `PairingComplete`. Mobile stashes it in
//     expo-secure-store and reconnects with `Auth { token: <device_token> }`.
//   * Desktop closes the pairing window (one-shot).
//
// Storage model:
//   * Only SHA-256 of the token ever lands on desktop disk. The token
//     itself is never persisted server-side, so leaking the JSON blob
//     from Keychain does not grant access.
//   * Whole map serialised as one JSON blob under a single Keychain
//     entry. Enumeration + revocation stay in-process; Keychain is
//     just persistent storage.
//   * A plain marker file beside the config records only whether any
//     device is paired, so launch reads the Keychain only when a phone
//     may need it, and then off the main thread.

use anyhow::{Context, Result};
use constant_time_eq::constant_time_eq;
use keyring::Entry;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::sync::watch;
use uuid::Uuid;

/// Pairing tokens expire after five minutes. Long enough for the user
/// to open the desktop dialog, unlock their phone, and scan; short
/// enough that a leaked screenshot is not a permanent credential.
pub const PAIRING_TTL: Duration = Duration::from_secs(300);

/// Prefix that disambiguates a one-shot pairing auth from a normal
/// device-token auth. Both take the same `Auth { token }` frame shape
/// on the wire so we don't have to grow the protocol just for pairing.
pub const PAIRING_PREFIX: &str = "PAIRING:";

const KEYRING_SERVICE_PROD: &str = "agent-terminal";
const KEYRING_SERVICE_DEV: &str = "agent-terminal-dev";
const KEYRING_ACCOUNT_PAIRED_DEVICES: &str = "paired-devices-v1";

/// One paired device's metadata + hashed token. Never contains the raw
/// token; the hash is what we compare on auth.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairedDevice {
    /// UUID minted server-side at pairing. Stable identifier for
    /// Revoke + per-connection tracking; survives token rotation
    /// (future feature) because it's independent of the token itself.
    pub id: String,
    /// SHA-256 hex of the long-lived device token. The raw token
    /// exists only on the mobile side.
    pub token_hash: String,
    /// User-editable name. Defaults to the mobile-side `Constants.deviceName`
    /// captured at pairing (typically the OS device name).
    pub device_name: String,
    /// "ios" or "android".
    pub platform: String,
    /// Marketing model string, e.g. "iPhone 15 Pro". Android values
    /// vary more, so this stays optional.
    pub model: Option<String>,
    /// Unix epoch seconds.
    pub paired_at: i64,
    /// Unix epoch seconds. Touched on every successful auth so the
    /// Devices UI can render "Last seen 2 minutes ago".
    pub last_seen: i64,
    /// Source address of the most recent successful auth. Cosmetic;
    /// useful when the same device connects from multiple LANs.
    pub last_ip: Option<String>,

    // ── Push registration ────────────────────────────────────────────
    //
    // Written only by the device itself, over `ClientFrame::RegisterPush`
    // on an already-authenticated connection. The desktop has no UI for
    // any of this: the phone is the only owner, because it is the thing
    // that buzzes.
    //
    // Every field is `serde(default)` so a Keychain blob written before
    // push existed still deserialises.
    /// Expo push token. A send capability for this device, so it lives
    /// beside the token hash and is never logged beyond a prefix.
    /// `None` is also how "the user switched push off" is represented:
    /// token presence IS the enabled flag, which removes the state where
    /// a token exists but must not be used.
    #[serde(default)]
    pub push_token: Option<String>,
    /// "ios" or "android". Chooses channel vs interruption level.
    #[serde(default)]
    pub push_platform: Option<String>,
    /// Companion version from the last `RegisterPush`. Shapes the payload
    /// for a phone that has not updated yet; absent reads as the oldest
    /// build, which is the safe direction.
    #[serde(default)]
    pub push_app_version: Option<String>,
    #[serde(default)]
    pub push_registered_at: Option<i64>,
    /// Grace window this device wants, in seconds.
    #[serde(default = "default_push_delay")]
    pub push_delay_seconds: u32,
    #[serde(default)]
    pub push_redact_names: bool,
    /// Last transport failure. Echoed to the phone on `PushStatus`
    /// rather than shown on the desktop, which has no screen for it.
    #[serde(default)]
    pub push_last_error: Option<String>,
}

fn default_push_delay() -> u32 {
    crate::push::DEFAULT_DELAY_SECONDS
}

/// Metadata recorded at pairing time. The name, platform and model come
/// from the phone; `peer_ip` is filled in by the server from the socket.
#[derive(Debug, Clone, Deserialize)]
pub struct DeviceInfo {
    pub device_name: String,
    pub platform: String,
    pub model: Option<String>,
    /// Address the pairing request came from. Seeds `last_ip`, so the
    /// paired devices list shows where the phone is from the moment it
    /// is paired rather than only after its first session.
    #[serde(default)]
    pub peer_ip: Option<String>,
}

/// The Keychain boundary: one blob under one fixed service and account.
/// A trait so the load and persist rules can be tested without ever
/// touching a real Keychain.
pub trait SecretStore: Send + Sync {
    /// `Ok(None)` when no item exists.
    fn read(&self) -> Result<Option<String>>;
    fn write(&self, value: &str) -> Result<()>;
    fn delete(&self) -> Result<()>;
}

/// `Entry::new` initialises the platform credential store on first use,
/// so an entry is built per call, on whichever thread does the work,
/// rather than once during app setup.
struct KeychainStore {
    service: &'static str,
}

impl KeychainStore {
    fn entry(&self) -> Result<Entry> {
        Entry::new(self.service, KEYRING_ACCOUNT_PAIRED_DEVICES)
            .with_context(|| format!("keyring Entry::new({}, ...)", self.service))
    }
}

impl SecretStore for KeychainStore {
    fn read(&self) -> Result<Option<String>> {
        match self.entry()?.get_password() {
            Ok(json) => Ok(Some(json)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e).context("keyring get_password"),
        }
    }

    fn write(&self, value: &str) -> Result<()> {
        // The WSS pairing error surface shows this text verbatim, so keep
        // the specific keyring variant instead of a flat context label.
        self.entry()?
            .set_password(value)
            .map_err(|e| anyhow::anyhow!("keyring set_password failed: {e:?}"))
    }

    fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e).context("keyring delete_credential"),
        }
    }
}

/// Non-secret record of whether any device is paired, kept beside the
/// config so launch can skip the Keychain for people who never paired.
/// It holds only one of two words: no token, no id, no count.
const MARKER_FILE: &str = "paired-devices";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Marker {
    Paired,
    NonePaired,
    /// No file, or one this build cannot read. Every install that predates
    /// the marker starts here, so it must mean "load", never "nobody paired".
    Unknown,
}

fn read_marker(path: &Path) -> Marker {
    match std::fs::read_to_string(path) {
        Ok(body) => match body.trim() {
            "paired" => Marker::Paired,
            "none" => Marker::NonePaired,
            _ => Marker::Unknown,
        },
        Err(_) => Marker::Unknown,
    }
}

fn write_marker(path: &Path, marker: Marker) -> std::io::Result<()> {
    let body = match marker {
        Marker::Paired => "paired\n",
        Marker::NonePaired => "none\n",
        Marker::Unknown => return remove_marker(path),
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, body)?;
    std::fs::rename(&tmp, path)
}

fn remove_marker(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    /// The marker says nobody is paired. The Keychain stays untouched
    /// until a first need; reads see an empty map, which is the truth.
    Deferred,
    /// A load is needed but has not been started.
    Queued,
    Loading,
    /// The map reflects the Keychain, or the ephemeral fallback after a
    /// failed read.
    Loaded,
}

/// Persistent per-device token store. All mutations flush the whole
/// map to a single Keychain entry so reload is one read + one parse.
///
/// The Keychain is never read during construction. `begin_load` reads it
/// on a background thread, and consumers that must not act on a partial
/// view wait on `settled` instead of seeing an empty map.
pub struct PairedTokens {
    state: Mutex<State>,
    settled: watch::Sender<bool>,
    keychain_backed: AtomicBool,
    store: Option<Arc<dyn SecretStore>>,
    marker_path: Option<PathBuf>,
    marker: Mutex<Marker>,
}

struct State {
    phase: Phase,
    map: HashMap<String, PairedDevice>,
    /// Set when a pairing was refused because the last read failed, so the
    /// next first need reads again and the user sees the prompt again. One
    /// shot: a store whose reads keep failing is read once per refused
    /// pairing, never on every lookup.
    retry_load: bool,
}

impl PairedTokens {
    /// Keychain-backed store, nothing read yet. `dev` picks the
    /// dev-namespaced service so a dev build's paired devices do not
    /// collide with a prod build's on the same machine.
    pub fn open_keychain(dev: bool, config_dir: &Path) -> Self {
        let service = if dev {
            KEYRING_SERVICE_DEV
        } else {
            KEYRING_SERVICE_PROD
        };
        Self::with_store(Arc::new(KeychainStore { service }), config_dir.join(MARKER_FILE))
    }

    #[doc(hidden)]
    pub fn with_store(store: Arc<dyn SecretStore>, marker_path: PathBuf) -> Self {
        let marker = read_marker(&marker_path);
        let phase = if marker == Marker::NonePaired {
            Phase::Deferred
        } else {
            Phase::Queued
        };
        Self {
            state: Mutex::new(State {
                phase,
                map: HashMap::new(),
                retry_load: false,
            }),
            settled: watch::Sender::new(phase == Phase::Deferred),
            keychain_backed: AtomicBool::new(false),
            store: Some(store),
            marker_path: Some(marker_path),
            marker: Mutex::new(marker),
        }
    }

    /// Test-only constructor that skips Keychain entirely. Every
    /// persist call is a no-op; the in-memory `HashMap` still holds
    /// every insert / revoke so the logic under test is exercised.
    /// Real Keychain persistence is covered by the manual smoke path
    /// (pair a phone, restart the desktop, confirm the phone still
    /// authenticates).
    #[doc(hidden)]
    pub fn new_ephemeral() -> Self {
        Self {
            state: Mutex::new(State {
                phase: Phase::Loaded,
                map: HashMap::new(),
                retry_load: false,
            }),
            settled: watch::Sender::new(true),
            keychain_backed: AtomicBool::new(false),
            store: None,
            marker_path: None,
            marker: Mutex::new(Marker::Unknown),
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().expect("paired_tokens lock poisoned")
    }

    /// True when a phone may be paired, including every install that
    /// predates the marker, so launch should load in the background.
    pub fn needs_startup_load(&self) -> bool {
        self.lock().phase == Phase::Queued
    }

    /// False only while a load is pending or running. Reads made then see
    /// an empty map that is not the truth.
    pub fn is_settled(&self) -> bool {
        *self.settled.borrow()
    }

    pub async fn settled(&self) {
        let mut rx = self.settled.subscribe();
        let _ = rx.wait_for(|settled| *settled).await;
    }

    /// Start the Keychain read on its own thread, once. A pending
    /// Keychain prompt then never blocks the caller, which at launch is
    /// the main thread.
    pub fn begin_load(self: &Arc<Self>) {
        if !self.claim_load() {
            return;
        }
        let this = Arc::clone(self);
        let spawned = std::thread::Builder::new()
            .name("paired-tokens-load".into())
            .spawn(move || this.run_load());
        if let Err(e) = spawned {
            // Reading inline instead could block the main thread on a
            // prompt, the exact hang this thread exists to prevent.
            eprintln!(
                "[pairing] could not start the paired devices load: {e}. \
                 Starting with an empty in-memory store."
            );
            self.settle_without_keychain();
        }
    }

    fn settle_without_keychain(&self) {
        self.keychain_backed.store(false, Ordering::SeqCst);
        {
            let mut st = self.lock();
            st.map.clear();
            st.phase = Phase::Loaded;
        }
        self.settled.send_replace(true);
    }

    /// `begin_load`, then wait for it.
    pub async fn ensure_loaded(self: &Arc<Self>) {
        self.begin_load();
        self.settled().await;
    }

    /// The same load, run on the calling thread.
    #[doc(hidden)]
    pub fn load_now(&self) {
        if self.claim_load() {
            self.run_load();
        }
    }

    fn claim_load(&self) -> bool {
        let mut st = self.lock();
        match st.phase {
            Phase::Deferred | Phase::Queued => {}
            Phase::Loaded if st.retry_load => st.retry_load = false,
            Phase::Loading | Phase::Loaded => return false,
        }
        st.phase = Phase::Loading;
        self.settled.send_replace(false);
        true
    }

    /// On a parse failure the malformed entry is deleted and the store
    /// starts empty but still Keychain-backed. This self-heals the
    /// "prior process crashed mid-write and left a truncated blob" case,
    /// which otherwise degraded to an ephemeral store and silently lost
    /// pairings on the next restart.
    ///
    /// A failed read is different: the blob may be fine and merely
    /// unreadable right now (prompt denied, keychain locked), so the store
    /// serves an empty map, refuses new pairings until a read succeeds, and
    /// leaves the blob and the marker alone.
    fn run_load(&self) {
        let mut map = HashMap::new();
        let mut backed = false;
        if let Some(store) = self.store.as_ref() {
            eprintln!("[pairing] loading paired devices from the keychain");
            match store.read() {
                Ok(None) => backed = true,
                Ok(Some(json)) if json.is_empty() => backed = true,
                Ok(Some(json)) => {
                    backed = true;
                    match serde_json::from_str(&json) {
                        Ok(parsed) => map = parsed,
                        Err(e) => {
                            eprintln!(
                                "[pairing] keychain blob failed to parse ({e}); \
                                 deleting and starting fresh (previous pairings \
                                 will need to reconnect)"
                            );
                            let _ = store.delete();
                        }
                    }
                }
                Err(e) => eprintln!(
                    "[pairing] paired tokens load failed: {e}. \
                     Starting with an empty in-memory store."
                ),
            }
        }
        if backed {
            self.mark(if map.is_empty() {
                Marker::NonePaired
            } else {
                Marker::Paired
            });
        }
        self.keychain_backed.store(backed, Ordering::SeqCst);
        {
            let mut st = self.lock();
            st.map = map;
            st.phase = Phase::Loaded;
        }
        self.settled.send_replace(true);
    }

    /// Record the marker only when it changes, so per-connect writes do
    /// not touch the file.
    fn mark(&self, marker: Marker) {
        let Some(path) = self.marker_path.as_ref() else {
            return;
        };
        let mut current = self.marker.lock().expect("marker lock poisoned");
        if *current == marker {
            return;
        }
        match write_marker(path, marker) {
            Ok(()) => *current = marker,
            Err(e) => {
                eprintln!("[pairing] could not record paired state in {}: {e}", path.display());
                // An unknown marker loads on the next launch, the safe direction.
                if remove_marker(path).is_ok() {
                    *current = Marker::Unknown;
                }
            }
        }
    }

    /// Constant-time check: does `token` match any stored device? Returns
    /// the matching `PairedDevice` (cloned) on success. `None` on
    /// mismatch. Also touches `last_seen` and `last_ip` on match.
    ///
    /// The loop runs to completion regardless of match position so
    /// total runtime is independent of which device_id happens to
    /// match. Each comparison is byte-level constant-time via
    /// `constant_time_eq`; the outer iteration would otherwise leak
    /// insertion order via timing.
    pub fn check_and_touch(&self, token: &str, source_ip: Option<String>) -> Option<PairedDevice> {
        let candidate_hash = sha256_hex(token);
        let mut st = self.lock();
        let mut hit: Option<String> = None;
        for (id, device) in st.map.iter() {
            let is_match =
                constant_time_eq(device.token_hash.as_bytes(), candidate_hash.as_bytes());
            // Assign only on first match; a token hash appears at
            // most once in the map so subsequent iterations are pure
            // timing-padding. Keep the shape symmetric across match
            // and non-match branches so the compiler is less likely
            // to introduce a branch we did not write.
            if is_match && hit.is_none() {
                hit = Some(id.clone());
            }
        }
        let id = hit?;
        // Touch the record. Persistence failure is logged, not fatal:
        // the auth is legitimate even if we can't write the timestamp.
        if let Some(dev) = st.map.get_mut(&id) {
            dev.last_seen = now_unix();
            dev.last_ip = source_ip;
        }
        let device = st.map.get(&id).cloned();
        let map_snapshot = st.map.clone();
        drop(st);
        if let Err(e) = self.persist(&map_snapshot) {
            eprintln!("[pairing] last_seen persist failed: {e}");
        }
        device
    }

    /// Insert a freshly-paired device. Returns the minted `(id, raw_token)`
    /// so the caller can send the raw token back to the mobile client.
    ///
    /// Refused until the store has loaded: persisting a map built on top
    /// of an unread Keychain blob would overwrite every existing pairing.
    pub fn insert(&self, info: DeviceInfo) -> Result<(String, String)> {
        let mut st = self.lock();
        if st.phase != Phase::Loaded {
            anyhow::bail!("paired devices are still loading, try pairing again");
        }
        // After a failed read the map is an in-memory stand-in. Accepting a
        // pairing into it would tell the phone it is paired and then lose
        // the device on the next launch.
        if self.store.is_some() && !self.keychain_backed.load(Ordering::SeqCst) {
            st.retry_load = true;
            anyhow::bail!(
                "could not read saved devices from the Keychain, allow access and pair again"
            );
        }
        let id = Uuid::new_v4().to_string();
        let raw_token = Uuid::new_v4().to_string();
        let token_hash = sha256_hex(&raw_token);
        let paired_at = now_unix();
        let device = PairedDevice {
            id: id.clone(),
            token_hash,
            device_name: info.device_name,
            platform: info.platform,
            model: info.model,
            paired_at,
            last_seen: paired_at,
            last_ip: info.peer_ip,
            push_token: None,
            push_platform: None,
            push_app_version: None,
            push_registered_at: None,
            push_delay_seconds: default_push_delay(),
            push_redact_names: false,
            push_last_error: None,
        };
        st.map.insert(id.clone(), device);
        self.persist(&st.map)?;
        Ok((id, raw_token))
    }

    /// Drop a device by id. Returns `Ok(true)` if a device was
    /// actually removed, `Ok(false)` if the id was unknown.
    pub fn revoke(&self, id: &str) -> Result<bool> {
        let mut st = self.lock();
        let removed = st.map.remove(id).is_some();
        if removed {
            self.persist(&st.map)?;
        }
        Ok(removed)
    }

    /// Snapshot every paired device, cheapest way to feed the UI.
    pub fn list(&self) -> Vec<PairedDevice> {
        self.lock().map.values().cloned().collect()
    }

    /// One device by id.
    pub fn get(&self, id: &str) -> Option<PairedDevice> {
        self.lock().map.get(id).cloned()
    }

    /// Only the devices that currently hold a push token, which is the
    /// same thing as the devices that want push.
    pub fn with_push_tokens(&self) -> Vec<PairedDevice> {
        self.lock()
            .map
            .values()
            .filter(|d| d.push_token.is_some())
            .cloned()
            .collect()
    }

    /// One idempotent upsert for the token and the preferences together,
    /// because `RegisterPush` carries both: the phone re-sends it on
    /// every connect and on every preference change.
    pub fn set_push_registration(
        &self,
        id: &str,
        token: &str,
        platform: &str,
        app_version: &str,
        delay_seconds: u32,
        redact_names: bool,
    ) -> Result<bool> {
        let mut st = self.lock();
        let Some(device) = st.map.get_mut(id) else {
            return Ok(false);
        };
        device.push_token = Some(token.to_string());
        device.push_platform = Some(platform.to_string());
        device.push_app_version = Some(app_version.to_string()).filter(|v| !v.is_empty());
        device.push_registered_at = Some(now_unix());
        device.push_delay_seconds = crate::push::clamp_delay(delay_seconds);
        device.push_redact_names = redact_names;
        device.push_last_error = None;
        let snapshot = st.map.clone();
        drop(st);
        self.persist(&snapshot)?;
        Ok(true)
    }

    /// The off switch. Called when the user disables push on the phone,
    /// and when Expo reports `DeviceNotRegistered`.
    ///
    /// Clears the stored error with the token. The error describes a
    /// registration that is being taken away, and the phone's settings
    /// screen reads `last_error` before it reads the off state, so
    /// leaving it behind shows a device the user deliberately switched
    /// off as one that is failing.
    pub fn clear_push_token(&self, id: &str) -> Result<bool> {
        let mut st = self.lock();
        let Some(device) = st.map.get_mut(id) else {
            return Ok(false);
        };
        if device.push_token.is_none() && device.push_last_error.is_none() {
            return Ok(false);
        }
        device.push_token = None;
        device.push_registered_at = None;
        device.push_last_error = None;
        let snapshot = st.map.clone();
        drop(st);
        self.persist(&snapshot)?;
        Ok(true)
    }

    pub fn set_push_error(&self, id: &str, err: Option<String>) -> Result<()> {
        let mut st = self.lock();
        let Some(device) = st.map.get_mut(id) else {
            return Ok(());
        };
        if device.push_last_error == err {
            return Ok(());
        }
        device.push_last_error = err;
        let snapshot = st.map.clone();
        drop(st);
        self.persist(&snapshot)
    }

    /// The marker flips to paired before the Keychain write and to none
    /// only after one, so a crash or a failed write between the two can
    /// cost an extra load on the next launch but never hide a pairing.
    fn persist(&self, map: &HashMap<String, PairedDevice>) -> Result<()> {
        if !self.keychain_backed.load(Ordering::SeqCst) {
            return Ok(());
        }
        let Some(store) = self.store.as_ref() else {
            return Ok(());
        };
        let json = serde_json::to_string(map).context("serialise paired_tokens")?;
        if !map.is_empty() {
            self.mark(Marker::Paired);
        }
        store.write(&json)?;
        if map.is_empty() {
            self.mark(Marker::NonePaired);
        }
        Ok(())
    }
}

/// One-at-a-time pairing session. `open` mints a pairing token; the
/// UI displays it in the QR. `consume` validates a presented token
/// and clears the session (one-shot). `close` clears without validating
/// (dialog closed, TTL expired, revoke).
pub struct PairingWindow {
    inner: Mutex<Option<PairingSession>>,
}

struct PairingSession {
    pairing_token: String,
    expires_at: Instant,
}

impl PairingWindow {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(None),
        }
    }

    /// Open a fresh pairing window, evicting any prior one. Returns
    /// the pairing token the caller embeds in the QR.
    pub fn open(&self) -> String {
        let pairing_token = Uuid::new_v4().to_string();
        let session = PairingSession {
            pairing_token: pairing_token.clone(),
            expires_at: Instant::now() + PAIRING_TTL,
        };
        *self.inner.lock().expect("pairing_window lock poisoned") = Some(session);
        pairing_token
    }

    /// Close without validating. Idempotent.
    pub fn close(&self) {
        *self.inner.lock().expect("pairing_window lock poisoned") = None;
    }

    /// Close the window only while `presented` is still its token, so a
    /// refused request ends its own QR without touching a newer one.
    /// Returns whether a window was closed.
    pub fn close_if_current(&self, presented: &str) -> bool {
        let mut slot = self.inner.lock().expect("pairing_window lock poisoned");
        let current = slot.as_ref().is_some_and(|session| {
            constant_time_eq(session.pairing_token.as_bytes(), presented.as_bytes())
        });
        if current {
            *slot = None;
        }
        current
    }

    /// Snapshot the currently-open token, if any (and if not expired).
    /// Used by the UI to display the same token that's live server-side.
    pub fn current_token(&self) -> Option<String> {
        let slot = self.inner.lock().expect("pairing_window lock poisoned");
        let session = slot.as_ref()?;
        if session.expires_at < Instant::now() {
            return None;
        }
        Some(session.pairing_token.clone())
    }

    /// Consume the token, one-shot. Returns Ok on match; err on
    /// wrong token, expired token, or no open window.
    pub fn consume(&self, presented: &str) -> Result<(), PairingError> {
        let mut slot = self.inner.lock().expect("pairing_window lock poisoned");
        let session = slot.as_ref().ok_or(PairingError::NoOpenWindow)?;
        if session.expires_at < Instant::now() {
            *slot = None;
            return Err(PairingError::Expired);
        }
        if !constant_time_eq(session.pairing_token.as_bytes(), presented.as_bytes()) {
            return Err(PairingError::Mismatch);
        }
        *slot = None;
        Ok(())
    }

    /// Whether `presented` is still the token of the open window,
    /// whatever its age. For a request that began inside the TTL and is
    /// answered after it: the TTL bounds how long a QR may be scanned,
    /// and must not void an approval the user gives a moment later.
    /// False once the window was closed or replaced.
    pub fn is_token_of_open_window(&self, presented: &str) -> bool {
        let slot = self.inner.lock().expect("pairing_window lock poisoned");
        slot.as_ref().is_some_and(|session| {
            constant_time_eq(session.pairing_token.as_bytes(), presented.as_bytes())
        })
    }

    /// Validate the token without burning it. Same semantics as
    /// `consume` except the window stays open on success. Used by
    /// `pairing_flow` to check the token up-front then defer the
    /// burn until AFTER `paired_tokens.insert` succeeds, so a
    /// transient keychain failure does not consume the pair token
    /// and force the user to reopen the desktop dialog for a fresh
    /// QR.
    pub fn validate(&self, presented: &str) -> Result<(), PairingError> {
        let mut slot = self.inner.lock().expect("pairing_window lock poisoned");
        let session = slot.as_ref().ok_or(PairingError::NoOpenWindow)?;
        if session.expires_at < Instant::now() {
            *slot = None;
            return Err(PairingError::Expired);
        }
        if !constant_time_eq(session.pairing_token.as_bytes(), presented.as_bytes()) {
            return Err(PairingError::Mismatch);
        }
        Ok(())
    }
}

impl Default for PairingWindow {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum PairingError {
    #[error("no pairing window open")]
    NoOpenWindow,
    #[error("pairing token expired")]
    Expired,
    #[error("pairing token mismatch")]
    Mismatch,
}

/// How long a pairing request waits for the desktop user before it is
/// refused.
pub const PAIRING_APPROVAL_TIMEOUT: Duration = Duration::from_secs(60);

/// The desktop's answer to a pending pairing request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovalAnswer {
    Approve,
    Decline,
    /// A second device presented the same pairing token while this
    /// request was pending, so neither request may pair.
    Contested,
}

struct PendingApproval {
    pairing_token: String,
    tx: tokio::sync::oneshot::Sender<ApprovalAnswer>,
}

/// Pairing requests waiting for the desktop user to approve or decline.
///
/// A pairing token admits one request. Anyone holding a photo of the QR
/// can present the same token, so a second request under a token that
/// already has one pending refuses both instead of replacing the first:
/// the person approving can never end up answering a request they did
/// not expect. Dropping a sender (window closed or replaced) reads as
/// "canceled" to the waiting `pairing_flow`.
pub struct PairingApprovals {
    pending: Mutex<HashMap<String, PendingApproval>>,
    /// Approve every request at once. For tests and headless runs, where
    /// there is no desktop UI to answer.
    auto_approve: bool,
    timeout: Duration,
}

impl Default for PairingApprovals {
    fn default() -> Self {
        Self {
            pending: Mutex::new(HashMap::new()),
            auto_approve: false,
            timeout: PAIRING_APPROVAL_TIMEOUT,
        }
    }
}

impl PairingApprovals {
    pub fn new() -> Self {
        Self::default()
    }

    /// Approvals that answer "yes" to every request immediately. For
    /// integration tests, which have no desktop UI to answer.
    #[doc(hidden)]
    pub fn auto_approving() -> Self {
        Self {
            auto_approve: true,
            ..Self::default()
        }
    }

    /// The same approvals with a different request timeout. For tests.
    #[doc(hidden)]
    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    /// How long a request may wait for an answer.
    pub fn timeout(&self) -> Duration {
        self.timeout
    }

    /// Whether requests go to a person, rather than being approved at once.
    pub fn asks_a_person(&self) -> bool {
        !self.auto_approve
    }

    /// Start waiting on `request_id`, made under `pairing_token`.
    ///
    /// Returns false when another request is already pending under the
    /// same token. Both requests are then answered `Contested`, the new
    /// one included, and neither stays pending.
    pub fn register(
        &self,
        request_id: String,
        pairing_token: &str,
        tx: tokio::sync::oneshot::Sender<ApprovalAnswer>,
    ) -> bool {
        if self.auto_approve {
            let _ = tx.send(ApprovalAnswer::Approve);
            return true;
        }
        let mut map = self.pending.lock().expect("pairing approvals lock poisoned");
        let rivals: Vec<String> = map
            .iter()
            .filter(|(_, p)| constant_time_eq(p.pairing_token.as_bytes(), pairing_token.as_bytes()))
            .map(|(id, _)| id.clone())
            .collect();
        if !rivals.is_empty() {
            for id in rivals {
                if let Some(rival) = map.remove(&id) {
                    let _ = rival.tx.send(ApprovalAnswer::Contested);
                }
            }
            let _ = tx.send(ApprovalAnswer::Contested);
            return false;
        }
        map.insert(
            request_id,
            PendingApproval {
                pairing_token: pairing_token.to_string(),
                tx,
            },
        );
        true
    }

    /// Answer a pending request. False when it is no longer pending.
    pub fn respond(&self, request_id: &str, approved: bool) -> bool {
        let pending = self
            .pending
            .lock()
            .expect("pairing approvals lock poisoned")
            .remove(request_id);
        pending
            .map(|p| {
                let answer = if approved {
                    ApprovalAnswer::Approve
                } else {
                    ApprovalAnswer::Decline
                };
                let _ = p.tx.send(answer);
            })
            .is_some()
    }

    pub fn remove(&self, request_id: &str) {
        let mut map = self.pending.lock().expect("pairing approvals lock poisoned");
        map.remove(request_id);
    }

    /// Cancel every pending request. Called when the pairing window is
    /// closed or replaced, so a request made under the old window cannot
    /// be approved afterwards.
    pub fn cancel_all(&self) {
        self.pending
            .lock()
            .expect("pairing approvals lock poisoned")
            .clear();
    }

    /// Ids of the requests still waiting for an answer. For tests.
    #[doc(hidden)]
    pub fn pending_ids(&self) -> Vec<String> {
        self.pending
            .lock()
            .expect("pairing approvals lock poisoned")
            .keys()
            .cloned()
            .collect()
    }
}

/// SHA-256 hex of the input. Lowercase; the Keychain blob is
/// programmatic and never displayed to users.
fn sha256_hex(input: &str) -> String {
    let hash = Sha256::digest(input.as_bytes());
    hash.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// In-memory stand-in for the Keychain, shared with the push tests.
#[cfg(test)]
pub(crate) mod test_support {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[derive(Default)]
    pub(crate) struct FakeStore {
        pub(super) blob: Mutex<Option<String>>,
        pub(super) fail_reads: AtomicBool,
        pub(super) reads: AtomicUsize,
        pub(super) writes: AtomicUsize,
        /// Marker contents at the moment of each write, to check ordering.
        pub(super) marker_at_write: Mutex<Vec<Marker>>,
        pub(super) marker_path: Mutex<Option<PathBuf>>,
    }

    impl FakeStore {
        pub(crate) fn with_blob(blob: Option<&str>) -> Arc<Self> {
            let store = Self::default();
            *store.blob.lock().unwrap() = blob.map(str::to_string);
            Arc::new(store)
        }

        pub(crate) fn reads(&self) -> usize {
            self.reads.load(Ordering::SeqCst)
        }
    }

    impl SecretStore for FakeStore {
        fn read(&self) -> Result<Option<String>> {
            self.reads.fetch_add(1, Ordering::SeqCst);
            if self.fail_reads.load(Ordering::SeqCst) {
                anyhow::bail!("user canceled the keychain prompt");
            }
            Ok(self.blob.lock().unwrap().clone())
        }

        fn write(&self, value: &str) -> Result<()> {
            self.writes.fetch_add(1, Ordering::SeqCst);
            if let Some(path) = self.marker_path.lock().unwrap().as_ref() {
                self.marker_at_write.lock().unwrap().push(read_marker(path));
            }
            *self.blob.lock().unwrap() = Some(value.to_string());
            Ok(())
        }

        fn delete(&self) -> Result<()> {
            *self.blob.lock().unwrap() = None;
            Ok(())
        }
    }

    /// A blob holding one device with a push token, as a real paired and
    /// push-registered phone leaves it.
    pub(crate) fn one_push_device_blob() -> (String, String) {
        let store = PairedTokens::new_ephemeral();
        let (id, _token) = store
            .insert(DeviceInfo {
                device_name: "Phone".to_string(),
                platform: "ios".to_string(),
                model: None,
                peer_ip: None,
            })
            .unwrap();
        store
            .set_push_registration(&id, "ExponentPushToken[abc]", "ios", "1.6.0", 180, false)
            .unwrap();
        let map: HashMap<String, PairedDevice> =
            store.list().into_iter().map(|d| (d.id.clone(), d)).collect();
        (serde_json::to_string(&map).unwrap(), id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_open_window_knows_its_token_until_closed_or_replaced() {
        let window = PairingWindow::new();
        assert!(!window.is_token_of_open_window("anything"));

        let first = window.open();
        assert!(window.is_token_of_open_window(&first));
        assert!(!window.is_token_of_open_window("some-other-token"));

        let second = window.open();
        assert!(!window.is_token_of_open_window(&first), "replaced");
        assert!(window.is_token_of_open_window(&second));

        window.close();
        assert!(!window.is_token_of_open_window(&second), "closed");
    }

    fn info(name: &str, platform: &str) -> DeviceInfo {
        DeviceInfo {
            device_name: name.to_string(),
            platform: platform.to_string(),
            model: Some("iPhone 15 Pro".to_string()),
            peer_ip: Some("100.64.0.7".to_string()),
        }
    }

    #[test]
    fn a_new_device_remembers_the_address_it_paired_from() {
        let tokens = PairedTokens::new_ephemeral();
        let (id, _) = tokens.insert(info("Galaxy M52 5G", "android")).expect("insert");
        assert_eq!(tokens.get(&id).and_then(|d| d.last_ip).as_deref(), Some("100.64.0.7"));
    }

    #[test]
    fn insert_returns_id_and_raw_token_never_stored_directly() {
        let store = PairedTokens::new_ephemeral();
        let (id, raw_token) = store.insert(info("Dani's iPhone", "ios")).unwrap();
        assert!(!id.is_empty());
        assert!(!raw_token.is_empty());
        assert_ne!(id, raw_token, "id and token must be distinct UUIDs");
        assert_eq!(store.list().len(), 1);
        let device = store
            .check_and_touch(&raw_token, Some("192.168.1.5".into()))
            .expect("raw token must match");
        assert_eq!(device.device_name, "Dani's iPhone");
        assert_eq!(device.platform, "ios");
        assert_eq!(device.token_hash, sha256_hex(&raw_token));
        assert_eq!(device.last_ip.as_deref(), Some("192.168.1.5"));
    }

    #[test]
    fn check_rejects_unknown_token() {
        let store = PairedTokens::new_ephemeral();
        assert!(store.check_and_touch("not-a-real-token", None).is_none());
    }

    #[test]
    fn revoke_removes_the_specific_device() {
        let store = PairedTokens::new_ephemeral();
        let (id_a, token_a) = store.insert(info("A", "ios")).unwrap();
        let (_id_b, token_b) = store.insert(info("B", "android")).unwrap();
        assert_eq!(store.list().len(), 2);
        assert!(store.revoke(&id_a).unwrap());
        assert_eq!(store.list().len(), 1);
        assert!(store.check_and_touch(&token_a, None).is_none());
        assert!(store.check_and_touch(&token_b, None).is_some());
        // Revoking again is a no-op.
        assert!(!store.revoke(&id_a).unwrap());
    }

    /// A stored error outliving the registration it describes made an
    /// intentionally disabled device present as failing: the settings
    /// screen checks `lastError` before the off state.
    #[test]
    fn unregistering_clears_the_stored_push_error_too() {
        let store = PairedTokens::new_ephemeral();
        let (id, _token) = store.insert(info("Dani's iPhone", "ios")).unwrap();
        store
            .set_push_registration(&id, "ExponentPushToken[abc]", "ios", "1.6.0", 90, false)
            .unwrap();
        store
            .set_push_error(&id, Some("push credentials rejected".to_string()))
            .unwrap();
        assert!(store.get(&id).unwrap().push_last_error.is_some());

        assert!(store.clear_push_token(&id).unwrap());

        let device = store.get(&id).unwrap();
        assert!(device.push_token.is_none());
        assert!(device.push_registered_at.is_none());
        assert!(device.push_last_error.is_none());
    }

    /// The error can outlive the token when Expo reports
    /// `DeviceNotRegistered`, which clears the token on its own.
    #[test]
    fn clearing_an_already_cleared_token_still_clears_a_leftover_error() {
        let store = PairedTokens::new_ephemeral();
        let (id, _token) = store.insert(info("Dani's iPhone", "ios")).unwrap();
        store
            .set_push_error(&id, Some("transport error".to_string()))
            .unwrap();

        assert!(store.clear_push_token(&id).unwrap());
        assert!(store.get(&id).unwrap().push_last_error.is_none());
        // Nothing left to clear.
        assert!(!store.clear_push_token(&id).unwrap());
    }

    #[test]
    fn pairing_window_open_close_cycle() {
        let win = PairingWindow::new();
        assert!(win.current_token().is_none());
        let token = win.open();
        assert_eq!(win.current_token().as_deref(), Some(token.as_str()));
        // Wrong token rejected without closing the window.
        assert_eq!(
            win.consume("wrong").unwrap_err(),
            PairingError::Mismatch
        );
        assert_eq!(win.current_token().as_deref(), Some(token.as_str()));
        // Right token accepted, window closes.
        assert!(win.consume(&token).is_ok());
        assert!(win.current_token().is_none());
        // Second consume of the same token now fails: no open window.
        assert_eq!(
            win.consume(&token).unwrap_err(),
            PairingError::NoOpenWindow
        );
    }

    #[test]
    fn pairing_window_expires_after_ttl_on_next_consume() {
        let win = PairingWindow::new();
        let token = win.open();
        // Force-expire by rewriting the internal timestamp. In prod
        // we'd wait 5 minutes; here we cheat via direct mutation
        // through the same lock.
        {
            let mut slot = win.inner.lock().unwrap();
            if let Some(sess) = slot.as_mut() {
                sess.expires_at = Instant::now() - Duration::from_secs(1);
            }
        }
        assert!(win.current_token().is_none(), "expired token must not surface");
        assert_eq!(win.consume(&token).unwrap_err(), PairingError::Expired);
        assert!(win.current_token().is_none());
    }

    // ── Lazy Keychain load ───────────────────────────────────────────

    use test_support::{one_push_device_blob, FakeStore};

    fn marker_dir(marker: Option<&str>) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(MARKER_FILE);
        if let Some(body) = marker {
            std::fs::write(&path, body).unwrap();
        }
        (dir, path)
    }

    fn lazy(store: &Arc<FakeStore>, path: &Path) -> Arc<PairedTokens> {
        *store.marker_path.lock().unwrap() = Some(path.to_path_buf());
        Arc::new(PairedTokens::with_store(store.clone(), path.to_path_buf()))
    }

    #[test]
    fn nobody_paired_never_reads_the_keychain() {
        let (_dir, path) = marker_dir(Some("none\n"));
        let store = FakeStore::with_blob(None);
        let tokens = lazy(&store, &path);

        assert!(!tokens.needs_startup_load());
        assert_eq!(tokens.lock().phase, Phase::Deferred);
        assert!(tokens.is_settled());
        assert!(tokens.list().is_empty());
        assert!(tokens.with_push_tokens().is_empty());
        assert!(tokens.check_and_touch("some-token", None).is_none());
        assert!(tokens.get("some-id").is_none());
        assert!(!tokens.revoke("some-id").unwrap());
        assert_eq!(store.reads(), 0);
    }

    #[test]
    fn an_install_without_a_marker_loads_once_and_records_the_result() {
        let (blob, id) = one_push_device_blob();
        let (_dir, path) = marker_dir(None);
        let store = FakeStore::with_blob(Some(&blob));
        let tokens = lazy(&store, &path);

        assert!(tokens.needs_startup_load());
        assert!(!tokens.is_settled());
        tokens.load_now();
        tokens.load_now();

        assert_eq!(store.reads(), 1);
        assert!(tokens.is_settled());
        assert_eq!(tokens.with_push_tokens()[0].id, id);
        assert_eq!(read_marker(&path), Marker::Paired);
    }

    #[test]
    fn no_keychain_entry_records_nobody_paired() {
        let (_dir, path) = marker_dir(None);
        let store = FakeStore::with_blob(None);
        let tokens = lazy(&store, &path);
        tokens.load_now();
        assert_eq!(read_marker(&path), Marker::NonePaired);
        assert_eq!(store.writes.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn a_first_need_from_deferred_loads_exactly_once() {
        let (_dir, path) = marker_dir(Some("none"));
        let store = FakeStore::with_blob(None);
        let tokens = lazy(&store, &path);

        tokens.load_now();
        tokens.load_now();
        assert_eq!(store.reads(), 1);
        assert_eq!(tokens.lock().phase, Phase::Loaded);
    }

    #[test]
    fn a_stale_none_marker_still_finds_the_pairing_once_loaded() {
        let (blob, id) = one_push_device_blob();
        let (_dir, path) = marker_dir(Some("none"));
        let store = FakeStore::with_blob(Some(&blob));
        let tokens = lazy(&store, &path);

        assert!(tokens.get(&id).is_none());
        tokens.load_now();
        assert!(tokens.get(&id).is_some());
        assert_eq!(read_marker(&path), Marker::Paired);
    }

    #[test]
    fn insert_is_refused_until_the_store_has_loaded() {
        let (_dir, path) = marker_dir(Some("none"));
        let store = FakeStore::with_blob(None);
        let tokens = lazy(&store, &path);

        assert!(tokens.insert(info("A", "ios")).is_err());
        assert_eq!(store.writes.load(Ordering::SeqCst), 0);

        tokens.load_now();
        tokens.insert(info("A", "ios")).unwrap();
        assert_eq!(store.writes.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn the_marker_says_paired_before_the_keychain_write_and_none_after_it() {
        let (_dir, path) = marker_dir(Some("none"));
        let store = FakeStore::with_blob(None);
        let tokens = lazy(&store, &path);
        tokens.load_now();

        let (id, _token) = tokens.insert(info("A", "ios")).unwrap();
        assert_eq!(store.marker_at_write.lock().unwrap().as_slice(), &[Marker::Paired]);

        assert!(tokens.revoke(&id).unwrap());
        assert_eq!(
            store.marker_at_write.lock().unwrap().as_slice(),
            &[Marker::Paired, Marker::Paired]
        );
        assert_eq!(read_marker(&path), Marker::NonePaired);
    }

    #[test]
    fn a_failed_read_refuses_a_pairing_and_leaves_the_keychain_alone() {
        let (blob, _id) = one_push_device_blob();
        let (_dir, path) = marker_dir(Some("paired"));
        let store = FakeStore::with_blob(Some(&blob));
        store.fail_reads.store(true, Ordering::SeqCst);
        let tokens = lazy(&store, &path);

        tokens.load_now();

        assert!(tokens.is_settled());
        assert!(tokens.list().is_empty());
        let err = tokens.insert(info("B", "android")).unwrap_err();
        assert!(err.to_string().contains("allow access and pair again"), "{err}");
        assert!(tokens.list().is_empty(), "a refused pairing must not linger in memory");
        assert_eq!(store.writes.load(Ordering::SeqCst), 0, "fallback must not overwrite the real blob");
        assert_eq!(store.blob.lock().unwrap().as_deref(), Some(blob.as_str()));
        assert_eq!(read_marker(&path), Marker::Paired);
    }

    #[test]
    fn an_in_memory_only_store_still_accepts_pairings() {
        let tokens = PairedTokens::new_ephemeral();
        let (_id, raw) = tokens.insert(info("A", "ios")).unwrap();
        assert!(tokens.check_and_touch(&raw, None).is_some());
    }

    #[test]
    fn a_refused_pairing_reads_again_and_a_later_good_read_accepts() {
        let (_dir, path) = marker_dir(Some("paired"));
        let store = FakeStore::with_blob(None);
        store.fail_reads.store(true, Ordering::SeqCst);
        let tokens = lazy(&store, &path);

        tokens.load_now();
        assert!(tokens.insert(info("A", "ios")).is_err());

        store.fail_reads.store(false, Ordering::SeqCst);
        tokens.load_now();
        assert_eq!(store.reads(), 2);
        tokens.insert(info("A", "ios")).unwrap();
        assert_eq!(store.writes.load(Ordering::SeqCst), 1);
        assert_eq!(read_marker(&path), Marker::Paired);
    }

    #[test]
    fn a_failing_store_is_read_once_per_refused_pairing_and_no_more() {
        let (_dir, path) = marker_dir(Some("paired"));
        let store = FakeStore::with_blob(None);
        store.fail_reads.store(true, Ordering::SeqCst);
        let tokens = lazy(&store, &path);

        tokens.load_now();
        tokens.load_now();
        assert_eq!(store.reads(), 1, "lookups alone never re-read a failed store");

        assert!(tokens.insert(info("A", "ios")).is_err());
        tokens.load_now();
        tokens.load_now();
        assert_eq!(store.reads(), 2);
        assert!(tokens.is_settled());
    }

    #[test]
    fn a_corrupt_blob_is_deleted_and_the_store_stays_persistent() {
        let (_dir, path) = marker_dir(Some("paired"));
        let store = FakeStore::with_blob(Some("{not json"));
        let tokens = lazy(&store, &path);

        tokens.load_now();

        assert!(store.blob.lock().unwrap().is_none());
        assert_eq!(read_marker(&path), Marker::NonePaired);
        tokens.insert(info("A", "ios")).unwrap();
        assert_eq!(store.writes.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn an_unreadable_marker_means_load() {
        let (_dir, path) = marker_dir(Some("maybe"));
        let store = FakeStore::with_blob(None);
        let tokens = lazy(&store, &path);
        assert!(tokens.needs_startup_load());
    }

    #[test]
    fn the_marker_holds_nothing_but_the_paired_flag() {
        let (_dir, path) = marker_dir(Some("none"));
        let store = FakeStore::with_blob(None);
        let tokens = lazy(&store, &path);
        tokens.load_now();
        tokens.insert(info("Dani's iPhone", "ios")).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "paired\n");
    }

    #[tokio::test]
    async fn settled_resolves_after_a_background_load() {
        let (blob, id) = one_push_device_blob();
        let (_dir, path) = marker_dir(None);
        let store = FakeStore::with_blob(Some(&blob));
        let tokens = lazy(&store, &path);

        tokens.ensure_loaded().await;

        assert!(tokens.is_settled());
        assert!(tokens.get(&id).is_some());
        assert_eq!(store.reads(), 1);
    }

    /// The race behind a false AuthFail: a load starts after the auth path
    /// stopped waiting, so its lookup misses. Waiting on the miss finds it.
    #[tokio::test]
    async fn a_miss_during_a_load_is_found_once_the_load_completes() {
        let (_dir, path) = marker_dir(Some("none"));
        let store = FakeStore::with_blob(None);
        let tokens = lazy(&store, &path);
        tokens.settled().await;

        let scratch = PairedTokens::new_ephemeral();
        let (_id, raw) = scratch.insert(info("Phone", "ios")).unwrap();
        let map: HashMap<String, PairedDevice> =
            scratch.list().into_iter().map(|d| (d.id.clone(), d)).collect();
        *store.blob.lock().unwrap() = Some(serde_json::to_string(&map).unwrap());

        assert!(tokens.claim_load(), "the load starts after the wait");
        assert!(tokens.check_and_touch(&raw, None).is_none(), "the lookup misses mid-load");
        let finisher = {
            let tokens = tokens.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(50));
                tokens.run_load();
            })
        };

        tokens.ensure_loaded().await;
        assert!(tokens.check_and_touch(&raw, None).is_some());
        finisher.join().unwrap();
        assert_eq!(store.reads(), 1);
    }

    #[tokio::test]
    async fn waiting_on_a_miss_never_reads_a_loaded_store_again() {
        let (_dir, path) = marker_dir(Some("paired"));
        let store = FakeStore::with_blob(None);
        let tokens = lazy(&store, &path);
        tokens.load_now();

        for _ in 0..50 {
            tokens.ensure_loaded().await;
            assert!(tokens.check_and_touch("not-a-token", None).is_none());
        }
        assert_eq!(store.reads(), 1);
    }
}
