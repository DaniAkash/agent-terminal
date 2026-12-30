use crate::mod_engine::ModEngine;
use crate::net;
use crate::pairing::{PairedDevice, PairedTokens, PairingApprovals, PairingWindow};
use crate::projects_cache::{ProjectsCache, StoredProject};
use crate::protocol::ServerFrame;
use crate::wss_server::{
    MobileOpInboxes, MobileTabSubscriptions, MobileTabsSnapshot, PairedConnMap,
};
use crate::agents::restore::{self, TabRecord};
use crate::agents::rules::{self, RuleSet};
use crate::pty_manager::{
    resolved_shell, spawn_pty, spawn_pty_if_absent, try_reattach, PtyDataPayload, PtyMap,
    ReattachResult,
};
use crate::spawn_cwd::resolve_spawn_cwd;
use crate::stream_hub::{StreamHub, Viewport};
use serde::Serialize;
use std::io::Write;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri::ipc::Channel;

/// Explicit user-confirmed quit. An async command runs outside the webview's
/// synchronous IPC handler and supplies an exit code to bypass the quit guard.
#[tauri::command]
pub async fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// How this install takes an update.
///
/// Linux ships only as files attached to the GitHub release. The one Linux
/// install the updater can replace in place is an AppImage in a folder the
/// user can write to; every other Linux install, the snap included, is pointed
/// at the file it came from, or at the release page when there is no single
/// file to name.
#[derive(Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum UpdateDelivery {
    #[cfg(all(any(target_os = "linux", target_os = "macos"), not(feature = "dev-instance")))]
    InApp,
    #[cfg(all(target_os = "linux", not(feature = "dev-instance")))]
    Appimage,
    #[cfg(all(target_os = "linux", not(feature = "dev-instance")))]
    Deb,
    #[cfg(all(target_os = "linux", not(feature = "dev-instance")))]
    Rpm,
    #[cfg(all(target_os = "linux", not(feature = "dev-instance")))]
    Snap,
    #[cfg(all(target_os = "linux", not(feature = "dev-instance")))]
    ReleasePage,
}

/// `None` where nothing should check for updates: dev-instance builds, which
/// do not register the updater plugin, and platforms with no release.
#[tauri::command]
#[cfg_attr(
    not(all(target_os = "linux", not(feature = "dev-instance"))),
    allow(unused_variables)
)]
pub async fn update_delivery(app: AppHandle) -> Option<UpdateDelivery> {
    #[cfg(all(target_os = "linux", not(feature = "dev-instance")))]
    {
        use std::path::Path;
        use tauri::utils::{config::BundleType, platform::bundle_type};

        match bundle_type() {
            Some(BundleType::AppImage) => {
                // A snap carries the AppImage unpacked, and an extracted
                // AppImage runs without its launcher. Neither has an
                // APPIMAGE file mounted under APPDIR to replace: the snap
                // is pointed at its own file, anything else at the release
                // page.
                let env = app.env();
                let launched = std::env::current_exe().ok().zip(
                    env.appimage.as_deref().zip(env.appdir.as_deref()),
                );
                let Some((exe, (image, mount))) = launched else {
                    return Some(unpacked_appimage_delivery());
                };
                if !exe.starts_with(Path::new(mount)) {
                    return Some(unpacked_appimage_delivery());
                }
                Some(if writable_appimage(Path::new(image)) {
                    UpdateDelivery::InApp
                } else {
                    UpdateDelivery::Appimage
                })
            }
            Some(BundleType::Deb) => Some(UpdateDelivery::Deb),
            Some(BundleType::Rpm) => Some(UpdateDelivery::Rpm),
            _ => Some(UpdateDelivery::ReleasePage),
        }
    }
    #[cfg(all(target_os = "macos", not(feature = "dev-instance")))]
    {
        Some(UpdateDelivery::InApp)
    }
    #[cfg(any(feature = "dev-instance", not(any(target_os = "linux", target_os = "macos"))))]
    {
        None
    }
}

/// Where an AppImage running without its mount gets the update.
///
/// snapd sets `SNAP_NAME` for every process of a snap, so it identifies this
/// app's own snap. A process merely started from another snap's terminal
/// carries that snap's name instead, and still gets the release page.
#[cfg(all(target_os = "linux", not(feature = "dev-instance")))]
fn unpacked_appimage_delivery() -> UpdateDelivery {
    if std::env::var_os("SNAP_NAME").is_some_and(|name| name == "agent-terminal") {
        UpdateDelivery::Snap
    } else {
        UpdateDelivery::ReleasePage
    }
}

/// Whether the updater can swap this AppImage for the new one.
///
/// The updater renames the file into a backup and writes the new one in its
/// place, so the folder needs write and search access. access(2) also sees a
/// read-only mount and ACLs, which the permission bits alone would miss.
#[cfg(all(target_os = "linux", not(feature = "dev-instance")))]
fn writable_appimage(image: &std::path::Path) -> bool {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let Some(parent) = image.parent() else {
        return false;
    };
    let Ok(parent) = CString::new(parent.as_os_str().as_bytes()) else {
        return false;
    };
    image.is_absolute()
        && image.symlink_metadata().is_ok_and(|metadata| metadata.is_file())
        // SAFETY: `parent` is a valid NUL-terminated path for the call.
        && unsafe { libc::access(parent.as_ptr(), libc::W_OK | libc::X_OK) == 0 }
}

/// What opening a tab did.
///
/// `resume_refused` is the stated reason a tab that had a record came back as
/// a plain shell. A resume that silently does not happen reads as a bug in
/// the resume, so the reason travels back to the surface that asked for it
/// rather than only to the log.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedTab {
    /// True when a new PTY was spawned, false when an existing one was
    /// reattached and has already been written into the channel.
    pub spawned: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resume_refused: Option<String>,
    /// What was wrong with the rules file, for a tab that asked to come back
    /// while some of it was being ignored. Shown in the pane, where the
    /// person who wrote the rule is looking.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resume_warning: Option<String>,
}

/// What a tab comes back as, and the reason it does not, for a tab whose
/// records the caller passed. `None` records means nothing was asked for,
/// which is not a refusal and says nothing to anyone.
fn plan_resume(
    tab_id: &str,
    shell: Option<&str>,
    records: Option<Vec<TabRecord>>,
    rules: &RuleSet,
) -> (Option<restore::Restore>, Option<String>) {
    let Some(records) = records else {
        return (None, None);
    };
    match restore::plan(tab_id, &records, &resolved_shell(shell), rules) {
        Ok(restore) => (Some(restore), None),
        Err(refusal) => (None, Some(refusal.reason())),
    }
}

/// The rules file's errors, for a tab that asked to come back.
fn rules_warning(asked: bool, rules: &RuleSet) -> Option<String> {
    (asked && !rules.errors.is_empty()).then(|| rules.errors.join("; "))
}

// Tauri commands take their managed state + frontend args by position.
// Bundling into a struct would lose the ergonomic state injection.
//
// `resume_records` holds every record in this tab's project, this tab's
// included, and is sent only when the tab is allowed to come back as what it
// was running. Absent means a plain shell was asked for, whether because the
// tab has no record, because the setting says not to, or because this record
// has already been tried once.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn open_tab(
    app: AppHandle,
    pty_map: State<'_, PtyMap>,
    mod_engine: State<'_, ModEngine>,
    hub: State<'_, Arc<StreamHub>>,
    projects_cache: State<'_, Arc<ProjectsCache>>,
    tab_id: String,
    cwd: Option<String>,
    project_path: Option<String>,
    shell: Option<String>,
    resume_records: Option<Vec<TabRecord>>,
    on_data: Channel<PtyDataPayload>,
) -> Result<OpenedTab, String> {
    // spawned true  → new PTY spawned; frontend waits for the initial prompt.
    // spawned false → existing PTY (live or just reattached); the screen it
    //                 was showing has already been written into the channel.
    //
    // Three cases handled before falling through to spawn_pty:
    //
    // 1. ChannelUpdated — reader thread is alive and blocking on read(). The
    //    shared Channel ref has been swapped to the new WebView connection.
    //    Output resumes on the next byte from the PTY. Returns false.
    //
    // 2. Reattached — reader thread had already exited before the reconnect
    //    arrived (rare race: PTY EOF beat the reconnect). A new reader thread
    //    is spawned on the same master fd. Returns false.
    //
    // 3. Expired / NotFound — child exited or no entry. Fall through to a fresh
    //    spawn_pty. Returns true.

    // The webview took its terminal and all of its scrollback with it when
    // its window closed; the PTY, the ring and the sidecar's parsed screen
    // all survived. Rebuild the screen from those before touching the
    // channel: this awaits the sidecar, and the channel lock is the one
    // every broadcast needs. Skipped entirely when there is no PTY to
    // reattach to, which is the fresh-spawn path below.
    let has_pty = {
        let map = pty_map.lock().unwrap();
        map.contains_key(&tab_id)
    };
    let resume = if has_pty {
        Some(hub.local_resume_payload(&tab_id).await)
    } else {
        None
    };
    let from_snapshot = resume.as_ref().is_some_and(|r| r.from_snapshot);
    let resume_payload = resume.map(|r| r.payload).unwrap_or_default();

    match try_reattach(
        app.clone(),
        &pty_map,
        mod_engine.handle(),
        mod_engine.cwd_table(),
        Arc::clone(&hub),
        &tab_id,
        on_data.clone(),
        resume_payload,
    ) {
        Ok(ReattachResult::ChannelUpdated) | Ok(ReattachResult::Reattached) => {
            // Without a sidecar there is no rebuilt screen, only raw ring
            // bytes carrying the old cursor addressing, so the program is
            // asked to draw a fresh one instead. Also covers the tab whose
            // ring and snapshot are both empty, where the banner went out.
            if !from_snapshot {
                hub.nudge_repaint(&tab_id);
            }
            // The restored screen is written directly to the data channel
            // inside try_reattach — no listener timing gap. This event is emitted
            // for any future consumers that want to react to reconnects without
            // rendering text (e.g. status bar state, telemetry).
            app.emit("pty:reconnected", serde_json::json!({ "tabId": &tab_id })).ok();
            // The program the record describes is the one already running in
            // the PTY that was just reattached, so there is nothing to
            // restore and nothing to refuse.
            return Ok(OpenedTab { spawned: false, resume_refused: None, resume_warning: None });
        }
        Ok(ReattachResult::Expired) | Ok(ReattachResult::NotFound) => {
            // Fall through to fresh spawn below.
        }
        Err(e) => return Err(e),
    }

    let rules = rules::current().await;
    let resume_warning = rules_warning(resume_records.is_some(), &rules);
    let (restore, resume_refused) =
        plan_resume(&tab_id, shell.as_deref(), resume_records, &rules);
    // A restored program starts where it was recorded, which `plan` has
    // already checked is still there: for an agent whose session store is
    // named after its directory, coming back anywhere else is the wrong
    // conversation rather than the right one in the wrong place.
    //
    // A shell may start anywhere that resolves. The renderer sends where the
    // tab last was and the project it belongs to as two separate candidates
    // rather than one resolved path, because only this side can tell whether
    // either still exists.
    let spawn_cwd = match &restore {
        Some(restore) => Some(restore.cwd.clone()),
        None => resolve_spawn_cwd(&[cwd.as_deref(), project_path.as_deref()]),
    };

    spawn_pty(
        app,
        &pty_map,
        mod_engine.handle(),
        mod_engine.cwd_table(),
        Arc::clone(&hub),
        Some(Arc::clone(&projects_cache)),
        tab_id,
        spawn_cwd,
        shell,
        restore.map(|restore| restore.program),
        Some(on_data),
    )?;
    // Notify any WSS subscribers that the tab inventory changed so
    // they push a fresh Projects frame to their mobile clients.
    projects_cache.notify_spawn_change();
    Ok(OpenedTab { spawned: true, resume_refused, resume_warning })
}

/// Bring a tab back without waiting for it to be opened.
///
/// The lazy path is the one a tab normally comes back on, because a pane is
/// mounted the first time a tab is visited anyway. A tab the user marked for
/// it comes back at launch instead, for the program whose whole job is to
/// hold a port open: waiting to be noticed means the port stays down.
///
/// No channel, so nothing is rendered here. The PTY runs headless until the
/// tab is opened, and `open_tab` then reattaches to it and writes out the
/// screen it has been drawing, which is the path a sleeping tab woken by a
/// phone already takes.
///
/// Returns the stated reason when the record is refused, and nothing when the
/// program started. A refusal spawns nothing at all: the tab stays as it was
/// and comes back as a plain shell when it is opened, which is where the
/// reason can be read.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn resume_tab(
    app: AppHandle,
    pty_map: State<'_, PtyMap>,
    mod_engine: State<'_, ModEngine>,
    hub: State<'_, Arc<StreamHub>>,
    projects_cache: State<'_, Arc<ProjectsCache>>,
    tab_id: String,
    shell: Option<String>,
    resume_records: Vec<TabRecord>,
) -> Result<Option<String>, String> {
    let rules = rules::current().await;
    let (restore, resume_refused) =
        plan_resume(&tab_id, shell.as_deref(), Some(resume_records), &rules);
    let Some(restore) = restore else {
        return Ok(resume_refused);
    };
    let spawn_cwd = Some(restore.cwd);
    let spawned = spawn_pty_if_absent(
        app,
        &pty_map,
        mod_engine.handle(),
        mod_engine.cwd_table(),
        Arc::clone(&hub),
        Some(Arc::clone(&projects_cache)),
        tab_id,
        spawn_cwd,
        shell,
        Some(restore.program),
    )?;
    if spawned {
        projects_cache.notify_spawn_change();
    }
    Ok(None)
}

#[tauri::command]
pub async fn write_pty(
    pty_map: State<'_, PtyMap>,
    mod_engine: State<'_, ModEngine>,
    tab_id: String,
    data: String,
) -> Result<(), String> {
    let data_bytes = data.into_bytes();
    {
        let mut map = pty_map.lock().unwrap();
        if let Some(handle) = map.get_mut(&tab_id) {
            handle.writer.write_all(&data_bytes).map_err(|e| e.to_string())?;
        } else {
            return Ok(()); // Tab already closed — no-op, not an error.
        }
    } // Lock released before dispatching to MOD engine.
    mod_engine.handle().on_input(&tab_id, data_bytes);
    Ok(())
}

/// The desktop webview declares the grid it is painting into. It no longer
/// writes the PTY's winsize: the hub arbitrates between every attached
/// client and applies the result.
#[tauri::command]
pub async fn resize_pty(
    pty_map: State<'_, PtyMap>,
    hub: State<'_, Arc<StreamHub>>,
    tab_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sub_id = {
        let map = pty_map.lock().unwrap();
        match map.get(&tab_id) {
            Some(handle) => handle.local_sub_id,
            None => return Ok(()), // Tab already closed — no-op, not an error.
        }
    }; // Lock released before the hub may reach back into the PtyMap.
    hub.declare_viewport(&tab_id, sub_id, Viewport { cols, rows });
    Ok(())
}

#[tauri::command]
pub async fn close_tab(
    app: tauri::AppHandle,
    pty_map: State<'_, PtyMap>,
    hub: State<'_, Arc<StreamHub>>,
    projects_cache: State<'_, Arc<ProjectsCache>>,
    tab_id: String,
) -> Result<(), String> {
    // The reader thread reads `closing` on EOF to decide between emitting
    // pty:exit (user close, current path) and respawning the shell at the
    // last known cwd (self-exit). Setting the flag and dropping the entry
    // under the same lock means there's no torn state: by the time the
    // reader reads `closing`, either we've already set it (and the entry
    // is gone — exit path) or we haven't yet (entry still present —
    // respawn path).
    {
        let mut map = pty_map.lock().unwrap();
        if let Some(handle) = map.get(&tab_id) {
            handle.closing.store(true, Ordering::Release);
        }
        map.remove(&tab_id);
    }
    // Drop hub state + tell the sidecar to dispose its shadow xterm.
    // Done after the PtyMap mutation so the reader thread's `closing`
    // check sees the same ordering it always did. Fire-and-forget.
    hub.close_tab(&tab_id);
    // A phone that had this tab open is no longer on it. Without this the
    // desktop keeps showing it there for as long as its socket lives.
    // `try_state`: the registry is absent when the WSS server did not start.
    if let Some(subs) = app.try_state::<Arc<MobileTabSubscriptions>>() {
        if let Some(tabs) = subs.remove_tab(&tab_id) {
            let _ = app.emit(crate::wss_server::MOBILE_SUBSCRIPTIONS_PRUNED_EVENT, tabs);
        }
    }
    // Notify WSS subscribers so mobile clients see the tab disappear.
    projects_cache.notify_spawn_change();
    Ok(())
}

/// Serialises writers of `projects.json`.
///
/// Two overlapping saves both open the file at offset 0, so the shorter
/// one leaves the longer one's tail behind and the file stops parsing:
/// every project silently disappears on the next start. Mobile ops and
/// desktop edits persist through the same command, which is exactly how
/// two writes end up in flight at once.
static PROJECTS_WRITE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[tauri::command]
pub async fn save_projects(mut projects: serde_json::Value) -> Result<(), String> {
    // The one gate between a record and the disk. A command line, and any
    // kept variable, is written only for a program a recipe or a rule trusts,
    // whatever the renderer sent.
    rules::current().await.redact_projects(&mut projects);
    let path = projects_config_path()?;
    let parent = path.parent().unwrap().to_owned();
    let json = serde_json::to_string_pretty(&projects).map_err(|e| e.to_string())?;
    let _guard = PROJECTS_WRITE.lock().await;
    tokio::fs::create_dir_all(&parent).await.map_err(|e| e.to_string())?;
    write_file_atomically(&path, json.as_bytes()).await
}

/// Write through a temp file in the same directory, then rename over the
/// target. Rename is atomic, so a reader (including the next cold start)
/// sees either the whole old file or the whole new one, never a half
/// written or over-long one.
///
/// The file is readable by its owner only, and is made so before anything is
/// written to it: it holds the command lines and kept variables of programs
/// that may be started again, which are as sensitive as a shell startup file.
async fn write_file_atomically(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    use tokio::io::AsyncWriteExt;
    let tmp = path.with_extension("json.tmp");
    let mut options = tokio::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    options.mode(0o600);
    let mut file = options.open(&tmp).await.map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))
            .await
            .map_err(|e| e.to_string())?;
    }
    file.write_all(bytes).await.map_err(|e| e.to_string())?;
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);
    match tokio::fs::rename(&tmp, path).await {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = tokio::fs::remove_file(&tmp).await;
            Err(e.to_string())
        }
    }
}

/// Push the desktop React `$projects` nano-store into the WSS
/// ProjectsCache. React subscribes to `$projects` and invokes this on
/// every change (including hydration on app boot). The cache broadcasts
/// to every connected mobile client, so a phone that is already paired
/// sees create / rename / delete / reorder actions from the desktop
/// within a network round trip.
///
/// `projects` arrives in the frontend camelCase shape (matches Tab and
/// Project TS types). We reuse the same StoredProject / StoredTab
/// deserialisation the disk fallback uses, then map to the snake_case
/// wire ProjectSummary via `Into`.
#[tauri::command]
pub async fn sync_projects_to_wss(
    projects_cache: State<'_, Arc<ProjectsCache>>,
    projects: Vec<StoredProject>,
    hydrated: bool,
) -> Result<(), String> {
    projects_cache.set(projects.into_iter().map(Into::into).collect());
    // Phase B: React's first sync sets `hydrated: true` from
    // main.tsx::bootstrap after listProjects() resolves. Subsequent
    // per-mutation calls also carry `hydrated: true` (idempotent). WSS
    // CRUD dispatch gates on this flag so mobile ops arriving during
    // the cold-start window get a clean OpError instead of vanishing
    // into an unlistened Tauri event bus.
    if hydrated {
        projects_cache.set_hydrated();
    }
    Ok(())
}

/// React reports a mobile CRUD op failure back to the WSS server. The
/// server looks up the outbox we registered when the CRUD frame first
/// arrived and routes an `OpError` frame to that connection.
///
/// `connection_id + op_id` compound key: `op_id` alone would collide
/// across mobile clients since each client's counter starts at 1.
/// Rust assigns `connection_id` on WebSocket upgrade and threads it
/// through the `wss:mobile_op` payload; React echoes it back here so
/// we route to the exact originating outbox.
#[tauri::command]
pub async fn report_mobile_op_error(
    inboxes: State<'_, Arc<MobileOpInboxes>>,
    connection_id: u64,
    op_id: u64,
    reason: String,
) -> Result<(), String> {
    if let Some(tx) = inboxes
        .0
        .lock()
        .expect("mobile_op_inboxes lock poisoned")
        .remove(&(connection_id, op_id))
    {
        let _ = tx.send(ServerFrame::OpError { op_id, reason });
    }
    Ok(())
}

/// React reports a mobile CRUD op succeeded. Routes an OpOk frame back
/// to the originating client so its pending promise resolves. Without
/// this, the sender's Promise waits indefinitely until it times out,
/// even though the mutation applied cleanly. See
/// `report_mobile_op_error` for the connection_id + op_id keying
/// rationale.
#[tauri::command]
pub async fn report_mobile_op_ok(
    inboxes: State<'_, Arc<MobileOpInboxes>>,
    connection_id: u64,
    op_id: u64,
) -> Result<(), String> {
    if let Some(tx) = inboxes
        .0
        .lock()
        .expect("mobile_op_inboxes lock poisoned")
        .remove(&(connection_id, op_id))
    {
        let _ = tx.send(ServerFrame::OpOk { op_id });
    }
    Ok(())
}

/// Wrapper struct so Tauri managed-state resolution can distinguish
/// `Option<String>` from other Options in the app state map. Holds the
/// SHA-256 fingerprint of the WSS server's self-signed cert, formatted
/// as `openssl x509 -fingerprint -sha256` output (colon-separated
/// uppercase hex). None only when cert generation failed at startup.
pub struct TlsFingerprint(pub Option<String>);

/// Return the fingerprint the mobile client should verify against.
/// The pairing UI embeds this in the QR alongside the WSS URL and
/// the pairing token. Returns an error when the fingerprint is
/// unavailable (only cause: TLS material generation failed at
/// startup) so the caller can surface a clear message instead of
/// pretending pairing is possible.
#[tauri::command]
pub async fn get_tls_fingerprint(
    state: tauri::State<'_, TlsFingerprint>,
) -> Result<String, String> {
    state
        .0
        .clone()
        .ok_or_else(|| "TLS cert generation failed at startup; restart the desktop".to_string())
}

#[tauri::command]
pub async fn list_projects() -> Result<serde_json::Value, String> {
    let path = projects_config_path()?;
    if !path.exists() {
        return Ok(serde_json::json!([]));
    }
    let raw = tokio::fs::read_to_string(&path).await.map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

/// The endpoints to put in a pairing QR, from [`BoundNet::current`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CurrentNet {
    /// `.local` mDNS name.
    pub local_host: Option<String>,
    /// Tailscale MagicDNS name.
    pub tailscale_host: Option<String>,
    pub ips: Vec<String>,
}

/// The routes a phone should know about, for [`ServerFrame::Routes`].
///
/// [`ServerFrame::Routes`]: crate::protocol::ServerFrame::Routes
pub fn desktop_routes(current: &CurrentNet, port: u16) -> crate::protocol::DesktopRoutes {
    crate::protocol::DesktopRoutes {
        host: current.local_host.clone(),
        tailscale_host: current.tailscale_host.clone(),
        ips: current.ips.clone(),
        port,
    }
}

/// The network endpoints the desktop is reachable at.
///
/// `port` is genuinely fixed: it is whichever of the port trio the server
/// bound to, and it cannot change while the process lives. `port` is 0
/// when the bind failed on every port in the trio.
///
/// `hostname` and `ips` are a startup snapshot and are **not** read
/// directly. Use [`BoundNet::current`]: a machine that changes network
/// keeps these stale, and a QR built from them advertises an address
/// nothing answers on.
#[derive(Debug, Clone)]
pub struct BoundNet {
    pub hostname: Option<String>,
    pub ips: Vec<String>,
    pub port: u16,
}

impl BoundNet {
    /// The hostname and LAN addresses as they are now, not as they were
    /// when the server bound.
    ///
    /// A DHCP renewal onto a different subnet, or switching network, moves
    /// the machine without restarting the app. The startup snapshot then
    /// describes somewhere the desktop no longer is, so every pairing
    /// attempt fails on every endpoint while the desktop sits there
    /// listening perfectly well. Restarting the app "fixed" it, which is
    /// the tell that the value was cached rather than wrong.
    ///
    /// Enumerating interfaces is cheap and this runs once per pairing QR,
    /// so there is no reason to cache it. Falls back to the startup values
    /// if enumeration comes back empty, which beats handing out nothing.
    ///
    /// The lookup asks the Tailscale CLI, a child process, so it runs on
    /// the blocking pool and never stalls an async worker.
    pub async fn current(&self) -> CurrentNet {
        let live = tokio::task::spawn_blocking(net::advertised)
            .await
            .unwrap_or_default();
        let (local_host, ips) = self.resolve(
            live.local_host,
            live.ips.iter().map(ToString::to_string).collect(),
        );
        CurrentNet {
            local_host,
            tailscale_host: live.tailscale_host,
            ips,
        }
    }

    /// Choose between what the machine reports now and the startup
    /// snapshot, given values already enumerated.
    ///
    /// Split out from [`BoundNet::current`] because the choice is the part
    /// worth testing and interface enumeration is not controllable from a
    /// test: whether a host has an RFC 1918 address decides which branch
    /// runs, so a test calling `current` asserts whatever the machine it
    /// runs on happens to have.
    fn resolve(
        &self,
        hostname: Option<String>,
        live_ips: Vec<String>,
    ) -> (Option<String>, Vec<String>) {
        let hostname = hostname.or_else(|| self.hostname.clone());
        if live_ips.is_empty() {
            return (hostname, self.ips.clone());
        }
        (hostname, live_ips)
    }
}

/// Payload the desktop UI encodes into the pairing QR. Kept in sync
/// (by convention, not by codegen) with the mobile-side parse in
/// `companion/src/screens/pair`.
#[derive(Debug, Serialize)]
pub struct PairingQrPayload {
    /// Schema version. Bump when adding required fields; mobile
    /// clients must be forward-compatible with unknown extras.
    pub v: u8,
    /// `.local` mDNS hostname the desktop advertises, e.g.
    /// `danis-macbook.local`. Absent when hostname resolution failed;
    /// mobile clients fall back to IP-only in that case.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    /// MagicDNS FQDN when Tailscale is connected and MagicDNS is on,
    /// e.g. `desk.tail1234.ts.net`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tailscale_host: Option<String>,
    /// Every RFC 1918 IPv4 the desktop is bound to, then its tailnet
    /// IPv4s when Tailscale is connected.
    pub ips: Vec<String>,
    /// Currently-bound WSS port. Mobile stores it and iterates through
    /// the standardised trio on failure.
    pub port: u16,
    /// SHA-256 of the WSS server's TLS cert, uppercase-colon-hex.
    /// Same value `get_tls_fingerprint` returns.
    pub fingerprint: String,
    /// One-shot pairing token, 5-minute TTL server-side.
    pub pairing_token: String,
    /// Human label the mobile shows during pairing so the user knows
    /// which desktop they're pairing with. Derived from the hostname
    /// (title-cased, `.local` stripped).
    pub device_hint: String,
}

/// Mint a fresh pairing token and return the full QR payload the
/// desktop UI encodes into the on-screen QR. Fails when the WSS bind
/// failed at startup (nothing for mobile to connect to) or when the
/// TLS fingerprint is unavailable (mobile side pins on it, so pairing
/// without one would silently produce an un-verifiable session).
#[tauri::command]
pub async fn open_pairing_window(
    fingerprint: State<'_, TlsFingerprint>,
    net: State<'_, BoundNet>,
    window: State<'_, Arc<PairingWindow>>,
    approvals: State<'_, Arc<PairingApprovals>>,
    paired: State<'_, Arc<PairedTokens>>,
) -> Result<PairingQrPayload, String> {
    // Opening the dialog is the first need for someone who has never
    // paired, so the Keychain read starts here, in the background.
    paired.inner().begin_load();
    if net.port == 0 {
        return Err("WSS bind failed at startup; restart the desktop".into());
    }
    let fp = fingerprint
        .0
        .clone()
        .ok_or_else(|| "TLS fingerprint unavailable; cannot pair".to_string())?;
    // A new window replaces the old token, so requests made under it end.
    approvals.cancel_all();
    let pairing_token = window.open();
    let current = net.current().await;
    Ok(PairingQrPayload {
        v: 1,
        device_hint: derive_device_hint(&current.local_host),
        host: current.local_host,
        tailscale_host: current.tailscale_host,
        ips: current.ips,
        port: net.port,
        fingerprint: fp,
        pairing_token,
    })
}

/// Close the pairing window if one is open. Idempotent. Called when
/// the user closes the Companion dialog or when the 5-minute TTL
/// window elapses.
#[tauri::command]
pub async fn close_pairing_window(
    window: State<'_, Arc<PairingWindow>>,
    approvals: State<'_, Arc<PairingApprovals>>,
) -> Result<(), String> {
    window.close();
    approvals.cancel_all();
    Ok(())
}

/// Snapshot the pairing QR payload without opening a fresh session.
/// Used when the desktop UI re-mounts and wants to redisplay whatever
/// pairing token is currently live server-side (e.g. React strict-mode
/// double-mount). Returns `Ok(None)` when no pairing session is
/// currently open, when the WSS bind failed at startup, or when the
/// TLS fingerprint is unavailable; the caller should treat any of
/// those as "nothing to display, tell the user to open a new pairing
/// session".
#[tauri::command]
pub async fn get_pairing_qr_payload(
    fingerprint: State<'_, TlsFingerprint>,
    net: State<'_, BoundNet>,
    window: State<'_, Arc<PairingWindow>>,
) -> Result<Option<PairingQrPayload>, String> {
    if net.port == 0 {
        return Ok(None);
    }
    let Some(token) = window.current_token() else {
        return Ok(None);
    };
    let Some(fp) = fingerprint.0.clone() else {
        return Ok(None);
    };
    let current = net.current().await;
    Ok(Some(PairingQrPayload {
        v: 1,
        device_hint: derive_device_hint(&current.local_host),
        host: current.local_host,
        tailscale_host: current.tailscale_host,
        ips: current.ips,
        port: net.port,
        fingerprint: fp,
        pairing_token: token,
    }))
}

/// Snapshot every paired device for the desktop's Companion dialog.
/// Returns an empty list on a fresh install with no pairings yet.
#[tauri::command]
pub async fn list_paired_devices(
    paired: State<'_, Arc<PairedTokens>>,
) -> Result<Vec<PairedDevice>, String> {
    paired.inner().ensure_loaded().await;
    Ok(paired.list())
}

/// Revoke a paired device by id. Removes the token hash from persistent
/// storage AND force-closes any currently-active WSS connection tagged
/// with the device_id (each connection receives an `AuthFail: revoked`
/// frame before the socket drops). Returns the number of active
/// connections that were closed so the UI can surface e.g. "disconnected
/// 1 device".
#[tauri::command]
pub async fn revoke_paired_device(
    paired: State<'_, Arc<PairedTokens>>,
    conns: State<'_, Arc<PairedConnMap>>,
    device_id: String,
) -> Result<usize, String> {
    paired.inner().ensure_loaded().await;
    let removed = paired
        .revoke(&device_id)
        .map_err(|e| format!("revoke failed: {e}"))?;
    if !removed {
        return Err(format!("device {device_id} not paired"));
    }
    let closed = conns.revoke_and_close(&device_id);
    Ok(closed)
}

/// Respond to a pending mobile pairing approval request.
#[tauri::command]
pub async fn respond_pairing_approval(
    approvals: State<'_, Arc<PairingApprovals>>,
    request_id: String,
    approved: bool,
) -> Result<bool, String> {
    Ok(approvals.respond(&request_id, approved))
}

/// Snapshot active mobile companion subscribers keyed by tab ID.
#[tauri::command]
pub async fn list_active_mobile_tabs(
    subs: State<'_, Arc<MobileTabSubscriptions>>,
) -> Result<MobileTabsSnapshot, String> {
    Ok(subs.snapshot())
}

/// Derive the "Dani's MacBook Pro"-style hint from a `.local` hostname
/// like `danis-macbook.local`. Strips the `.local` suffix, replaces
/// dashes with spaces, and title-cases each word. Falls back to
/// "Desktop" when no hostname is available.
fn derive_device_hint(hostname: &Option<String>) -> String {
    let Some(host) = hostname.as_deref() else {
        return "Desktop".to_string();
    };
    let stem = host.strip_suffix(".local").unwrap_or(host);
    if stem.is_empty() {
        return "Desktop".to_string();
    }
    stem.split('-')
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn projects_config_path() -> Result<std::path::PathBuf, String> {
    let home = dirs::home_dir().ok_or("could not determine home directory")?;
    Ok(home
        .join(".config")
        .join(crate::identity::NAMESPACE)
        .join("projects.json"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot() -> BoundNet {
        BoundNet {
            hostname: Some("old-host.local".into()),
            ips: vec!["10.9.9.9".into()],
            port: 47823,
        }
    }

    #[test]
    fn routes_announce_every_current_endpoint_with_the_bound_port() {
        let current = CurrentNet {
            local_host: Some("mac.local".into()),
            tailscale_host: Some("mac.example.ts.net".into()),
            ips: vec!["192.168.1.42".into(), "100.101.102.103".into()],
        };
        let routes = desktop_routes(&current, 28617);
        assert_eq!(routes.host.as_deref(), Some("mac.local"));
        assert_eq!(routes.tailscale_host.as_deref(), Some("mac.example.ts.net"));
        assert_eq!(routes.ips, current.ips);
        assert_eq!(routes.port, 28617);
    }

    #[test]
    fn routes_without_tailscale_leave_the_field_out_of_the_frame() {
        let current = CurrentNet {
            local_host: Some("mac.local".into()),
            tailscale_host: None,
            ips: vec!["192.168.1.42".into()],
        };
        let frame = crate::protocol::ServerFrame::Routes(desktop_routes(&current, 47823));
        let json = serde_json::to_value(&frame).unwrap();
        assert_eq!(json["op"], "routes");
        assert!(json["body"].get("tailscale_host").is_none());
        assert_eq!(json["body"]["port"], 47823);
    }

    #[test]
    fn live_addresses_displace_the_startup_snapshot() {
        // The snapshot carries an address the machine no longer has, which
        // is the state after a DHCP renewal onto another subnet.
        let (hostname, ips) = snapshot().resolve(
            Some("new-host.local".into()),
            vec!["192.168.1.42".into()],
        );
        assert_eq!(hostname.as_deref(), Some("new-host.local"));
        assert_eq!(ips, vec!["192.168.1.42".to_string()]);
    }

    #[test]
    fn an_empty_live_list_falls_back_to_the_snapshot() {
        // A host with no private IPv4 at all still has to hand the QR
        // something, so the startup values are the floor rather than an
        // empty list.
        let (_, ips) = snapshot().resolve(Some("new-host.local".into()), Vec::new());
        assert_eq!(ips, vec!["10.9.9.9".to_string()]);
    }

    #[test]
    fn an_unresolvable_hostname_falls_back_without_dragging_the_ips_with_it() {
        // The two fall back independently: losing the name is not a reason
        // to also discard addresses the machine currently answers on.
        let (hostname, ips) = snapshot().resolve(None, vec!["192.168.1.42".into()]);
        assert_eq!(hostname.as_deref(), Some("old-host.local"));
        assert_eq!(ips, vec!["192.168.1.42".to_string()]);
    }

    /// Records hold command lines and kept variables, so another user on
    /// the machine must not be able to read them, even when an earlier
    /// version of the file, or a stale temp file, was readable.
    #[cfg(unix)]
    #[tokio::test]
    async fn projects_are_readable_by_their_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("projects.json");
        std::fs::write(&path, b"[]").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        let stale = path.with_extension("json.tmp");
        std::fs::write(&stale, b"old").unwrap();
        std::fs::set_permissions(&stale, std::fs::Permissions::from_mode(0o666)).unwrap();
        write_file_atomically(&path, b"[]").await.expect("write");
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "{mode:o}");
    }

    #[tokio::test]
    async fn atomic_write_leaves_exactly_the_bytes_given() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("projects.json");
        write_file_atomically(&path, b"[{\"id\":\"long one here\"}]")
            .await
            .expect("first write");
        write_file_atomically(&path, b"[]").await.expect("second");
        let raw = tokio::fs::read(&path).await.expect("read back");
        assert_eq!(raw, b"[]", "a shorter write must not leave a tail behind");
        assert!(
            !path.with_extension("json.tmp").exists(),
            "the temp file is renamed away, not left in the config directory"
        );
    }

    #[tokio::test]
    async fn concurrent_saves_never_interleave_into_a_broken_file() {
        // The corruption this guards against: two writers at offset 0, the
        // shorter finishing last and leaving the longer one's tail, which
        // stops the file parsing and loses every project.
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("projects.json");
        let long = format!("[{{\"id\":\"{}\"}}]", "x".repeat(4000));
        let short = "[]".to_string();
        for _ in 0..25 {
            let (a, b) = (path.clone(), path.clone());
            let (one, two) = (long.clone(), short.clone());
            let first = tokio::spawn(async move {
                let _g = PROJECTS_WRITE.lock().await;
                write_file_atomically(&a, one.as_bytes()).await
            });
            let second = tokio::spawn(async move {
                let _g = PROJECTS_WRITE.lock().await;
                write_file_atomically(&b, two.as_bytes()).await
            });
            first.await.expect("join").expect("write");
            second.await.expect("join").expect("write");
            let raw = tokio::fs::read_to_string(&path).await.expect("read back");
            assert!(
                raw == long || raw == short,
                "file must hold one whole write, got {} bytes",
                raw.len()
            );
        }
    }
}
