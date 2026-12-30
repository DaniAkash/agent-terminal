// `pub` so integration tests can enumerate the agent registry and resolve
// per-agent profiles. This is the single source of truth for which agents are
// supported and how each is identified, hooked, and detected.
pub mod agents;
mod commands;
// `pub` so integration tests in `tests/` can call `ensure_hooks_installed()` and
// build payloads against `HookPayload`. Internal API otherwise — the app uses these
// modules directly.
pub mod hook_config;
pub mod hook_server;
// `pub` so integration tests can read NAMESPACE/HOOK_PORT.
pub mod identity;
mod mod_engine;
// Narrow re-export for integration tests that need to build a
// ModEngineHandle::noop() or read the CwdTable type. Keeps the rest of
// the mod_engine tree private (clippy has opinions on those internal
// mod-specific types).
#[doc(hidden)]
pub use mod_engine::{CwdTable, ModEngineHandle};
mod notifications;
pub mod program_resume;
pub mod program_status;
pub mod push;
// pub so integration tests can construct a bare PtyMap without a full
// PtyHandle harness (tests only need the map's shape for ServerState).
pub mod pty_manager;
pub mod session_label;
mod shell_integration;
pub mod resume_job;
mod spawn_cwd;
// pub so integration tests can drive a SidecarClient instance directly
// without going through the full Tauri startup path.
pub mod sidecar_client;
mod host_env;
pub mod process_env;
#[cfg(target_os = "linux")]
mod linux_path;
// pub for the same reason — tests construct StreamHub directly.
pub mod stream_hub;
// pub so the WSS server (next sub-step) and future integration tests can
// build wire frames from these types directly. Also exported at the crate
// root so `cargo xtask regen-protocol` (which shells out to typeshare)
// can find the #[typeshare]-annotated types by scanning src-tauri/src/.
pub mod protocol;
// pub for direct test coverage (config file round-trip, constant-time
// compare, error paths).
pub mod auth_stub;
// pub for direct test coverage. The WSS server (next commit) constructs
// one at startup and hands it to per-connection tasks.
pub mod projects_cache;
pub mod tls;
// pub for direct test coverage (PairedTokens round-trip, PairingWindow
// lifecycle) and so the wss_server dispatch path can name the types.
pub mod pairing;
// pub for direct test coverage. Net helpers are shared between the
// pairing QR builder and the WSS server bootstrap (hostname resolution,
// port trio bind fallback, LAN IP enumeration).
pub mod net;
// pub for direct test coverage of the mDNS registration + Drop.
pub mod mdns;
// pub so integration tests can drive the server directly (spin up on
// 127.0.0.1:0 with an in-process client).
mod usage;
pub mod wss_server;
mod window_drag;

use hook_config::{ensure_hooks_installed, migrate_away_from_hooks};
use hook_server::start_hook_server;
use mod_engine::{
    ModEngine,
    mods::{
        AgentIdentityMod,
        AgentSessionMod,
        AgentStateMod,
        DirTrackerMod,
        GitMonitorMod,
        ProcessTrackerMod,
        ShellProcessMod,
    },
};
use notifications::NotificationService;
use shell_integration::setup_shell_integration;
use tauri::Manager;
// The tray quit is handed to the frontend as an event, same as the native
// menu actions and the application quit guard.
use tauri::Emitter;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
#[cfg(target_os = "macos")]
use tauri::menu::SubmenuBuilder;
use tauri::tray::TrayIconBuilder;
use auth_stub::AuthStub;
use pairing::{PairedTokens, PairingWindow};
use projects_cache::ProjectsCache;
use pty_manager::PtyMap;
use sidecar_client::SidecarClient;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use stream_hub::StreamHub;
use tokio::process::Command;
use wss_server::{PairedConnMap, ServerState};

const SIDECAR_BIN: &str = "sidecar-bin";

/// The standalone sidecar a release bundle ships. Linux packages carry it as
/// a resource; macOS signs it into `Contents/MacOS` beside the app binary,
/// because notarization rejects unsigned code and the bundler only signs
/// external binaries, not resources.
fn bundled_sidecar(candidates: impl IntoIterator<Item = Option<PathBuf>>) -> Option<PathBuf> {
    candidates.into_iter().flatten().find(|path| path.is_file())
}

/// Locate a runtime and source-tree script for development launches. Release
/// bundles instead ship a standalone sidecar found by `bundled_sidecar`.
fn resolve_sidecar_paths() -> Option<(PathBuf, PathBuf)> {
    // Prefer node; fall back to bun (compatible enough for the JSON-RPC loop
    // + @xterm/headless). Whichever is present on PATH wins.
    let runtime = which::which("node")
        .or_else(|_| which::which("bun"))
        .ok()?;
    let manifest_dir = env!("CARGO_MANIFEST_DIR");
    let script = PathBuf::from(manifest_dir).join("sidecar").join("index.js");
    if !script.exists() {
        return None;
    }
    Some((runtime, script))
}

/// Spawn the headless-xterm sidecar. Returns None on any failure (missing
/// runtime, missing script, spawn error). The desktop continues running
/// without it; the sidecar is only consumed by the upcoming StreamHub +
/// WSS server modules.
async fn try_spawn_sidecar(app: &tauri::AppHandle) -> Option<SidecarClient> {
    use tauri::path::BaseDirectory;
    let next_to_exe = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join(SIDECAR_BIN)));
    let bundled = bundled_sidecar([
        app.path().resolve(SIDECAR_BIN, BaseDirectory::Resource).ok(),
        next_to_exe,
    ]);
    let cmd = if let Some(binary) = bundled {
        Command::new(binary)
    } else if let Some((runtime, script)) = resolve_sidecar_paths() {
        let mut command = Command::from(crate::host_env::command(runtime));
        command.arg(script);
        command
    } else {
            eprintln!(
                "[sidecar] disabled: node/bun not on PATH or sidecar/index.js missing — \
                 remote-attach features will be unavailable until the sidecar is bundled"
            );
            return None;
    };
    match SidecarClient::spawn(cmd).await {
        Ok(c) => {
            eprintln!("[sidecar] spawned");
            Some(c)
        }
        Err(e) => {
            eprintln!("[sidecar] spawn failed: {e}");
            None
        }
    }
}

/// Build the SAN list for the WSS server's self-signed cert. Always
/// includes `localhost` + `127.0.0.1` plus every RFC 1918 IPv4 the
/// machine is currently bound to. The mobile client reaches the desktop
/// via `wss://<lan-ip>:47823` so the cert must claim that IP in a SAN
/// or the client's TLS verification fails, regardless of whether the
/// cert is trusted. If interface enumeration fails we fall back to the
/// localhost-only set — the WSS server still serves, but the mobile
/// client will need the plain-`ws://` escape hatch or a Phase 2B pinned
/// cert to connect over the LAN.
///
/// Caveat: the cert is regenerated only at first launch; users who
/// move to a new subnet after that get a cert whose SANs no longer
/// match. The workaround is to delete `<config_dir>/tls/` so the next
/// launch generates a fresh pair. Automated regeneration on SAN drift
/// lands with the dev-client migration.
fn build_tls_sans() -> Vec<String> {
    let mut sans = vec!["localhost".to_string(), "127.0.0.1".to_string()];
    // Include the `.local` mDNS hostname so the mobile client's
    // fast-path attempt (`wss://<host>.local:<port>/stream`) passes
    // TLS name verification. Without this SAN, iOS + Android reject
    // the handshake before we get to the PAIRING: auth exchange —
    // matches openssl's "no matching subjectAltName" behaviour.
    if let Some(host) = net::local_hostname() {
        if !sans.contains(&host) {
            sans.push(host);
        }
    }
    let Ok(ifaces) = local_ip_address::list_afinet_netifas() else {
        return sans;
    };
    for (_, ip) in ifaces {
        if let std::net::IpAddr::V4(v4) = ip {
            if v4.is_private() {
                let s = v4.to_string();
                if !sans.contains(&s) {
                    sans.push(s);
                }
            }
        }
    }
    sans
}

/// Hands a decided viewport to the real PTY. Resize has three consumers
/// that have to stay in lockstep: the master's winsize, the mod engine,
/// and the sidecar's shadow terminal. The hub owns the third, so this owns
/// the first two and nothing else gets to call them.
struct PtyViewportSink {
    pty_map: PtyMap,
    mod_handle: ModEngineHandle,
}

impl stream_hub::ViewportSink for PtyViewportSink {
    fn apply(&self, tab_id: &str, viewport: stream_hub::Viewport) {
        {
            let map = self.pty_map.lock().expect("pty_map lock poisoned");
            if let Some(handle) = map.get(tab_id) {
                if let Err(e) = handle.master.resize(portable_pty::PtySize {
                    rows: viewport.rows,
                    cols: viewport.cols,
                    pixel_width: 0,
                    pixel_height: 0,
                }) {
                    eprintln!("[viewport] resize {tab_id} failed: {e}");
                }
            }
        } // Lock released before dispatching to the MOD engine.
        self.mod_handle
            .on_resize(tab_id, viewport.cols, viewport.rows);
    }
}


/// Bring the main window back into view. The close button now hides it, so
/// every route that wants the user's attention has to say so.
fn show_main_window(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("[tray] cannot show: main window is missing");
        return;
    };
    if let Err(error) = window.show() {
        eprintln!("[tray] failed to show main window: {error}");
    }
    if let Err(error) = window.set_focus() {
        eprintln!("[tray] failed to focus main window: {error}");
    }
    // Coming back into view is the desktop saying it is the surface being
    // looked at, so it takes the terminal width back from whatever phone
    // last claimed it. `set_focus` above usually raises a Focused event
    // that does the same thing; this covers the platforms and the races
    // where it does not.
    if let Some(hub) = app.try_state::<Arc<StreamHub>>() {
        hub.reclaim_local_viewports();
    }
}

/// Menu-bar presence, so a window put away by its close button is still
/// reachable.
///
/// Quit goes back out to the frontend rather than exiting here: it is the
/// only action that can kill running agents, and the answer to "is anything
/// running" lives in the webview. The window is shown first because a
/// confirmation dialog drawn behind a hidden window asks nobody.
fn install_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let show = MenuItemBuilder::with_id("tray-show", "Show Agent Terminal").build(app)?;
    let quit = MenuItemBuilder::with_id("tray-quit", "Quit Agent Terminal…").build(app)?;
    let menu = MenuBuilder::new(app).items(&[&show, &quit]).build()?;

    let mut builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-show" => show_main_window(app),
            "tray-quit" => {
                // Showing the window is what this route owed the user,
                // and it is done above. Whether to ask before quitting is
                // the frontend's call, and it depends on there being work
                // to lose rather than on which menu item was clicked.
                show_main_window(app);
                let _ = app.emit("app://quit-requested", ());
            }
            _ => {}
        });
    // The bundle icon rather than a monochrome template image. A proper
    // macOS template asset is a follow-up, not a reason to ship no tray.
    // Without a bundle (a `cargo run` dev build) there is no icon, and a
    // tray item carrying neither icon nor title is zero-width, so it
    // exists but cannot be clicked. The title keeps it reachable.
    match app.default_window_icon().cloned() {
        Some(icon) => builder = builder.icon(icon),
        None => builder = builder.title("AT"),
    }
    // `build` hands back the tray, and dropping that value removes the
    // status item again, which looks exactly like a tray that was never
    // installed: no error, no icon. Hand it to the app so it outlives
    // this function.
    let tray = builder.build(app)?;
    app.manage(tray);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let pty_map: PtyMap = Arc::new(Mutex::new(HashMap::new()));

    let builder = tauri::Builder::default()
        // Single-instance MUST be the first plugin so duplicate launches
        // (notification clicks routing to a fresh .app, double-clicking the
        // dock icon, etc.) get intercepted before any other plugin tries to
        // initialize. The callback runs in the EXISTING process and just
        // re-focuses the window.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                if let Err(error) = window.show() {
                    eprintln!("[single-instance] failed to show main window: {error}");
                }
                if let Err(error) = window.unminimize() {
                    eprintln!("[single-instance] failed to unminimize main window: {error}");
                }
                if let Err(error) = window.set_focus() {
                    eprintln!("[single-instance] failed to focus main window: {error}");
                }
            } else {
                eprintln!("[single-instance] cannot activate: main window is missing");
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init());

    // Self-update — only the prod-namespaced build registers the plugin.
    // The dev bundle id (com.daniakash.agent-terminal-dev) cannot be the
    // legitimate target of a manifest signed for the prod app, so
    // dev-instance builds skip the plugin entirely rather than risk an
    // update attempt that overlays a foreign bundle. process plugin is
    // gated under the same cfg because its only consumer here is the
    // updater flow's post-install relaunch.
    #[cfg(not(feature = "dev-instance"))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    // Cheap Arc clones the setup closure needs before the outer scope
    // hands ownership to `.manage(pty_map)` at the end of the builder.
    let pty_map_for_setup = Arc::clone(&pty_map);

    builder
        .setup(move |app| {
            // Custom macOS menu — omits the default items whose shortcuts
            // conflict with our keyboard handlers:
            //   View → Actual Size / Zoom In / Zoom Out  (⌘0 / ⌘+ / ⌘-)
            //   Edit → Find → Find Next / Previous       (⌘G / ⌘⇧G)
            //   Window → Select Next / Previous Tab      (⌘⇧] / ⌘⇧[)
            // macOS routes menu shortcuts at the OS level BEFORE the
            // keystroke reaches the WebView, so leaving the defaults in
            // place silently swallows our hotkeys. Standard items the
            // user does expect (Quit, Hide, Cut/Copy/Paste/Select All,
            // Minimize) stay in.
            //
            // macOS-only — the menu items and their stripping rationale
            // are platform-specific. On Win/Linux Tauri's defaults are
            // native and stay untouched.
            //
            // Errors here are logged and ignored — a missing menu degrades
            // the app, but doesn't break it (Cmd+Q still quits via the OS).
            #[cfg(target_os = "macos")]
            if let Err(e) = install_app_menu(app) {
                eprintln!("[agent-terminal] menu setup failed: {e}");
            }

            window_drag::install(app.handle());

            // Without this the close button would put the window somewhere
            // with no way back, so a failure here is logged loudly.
            if let Err(e) = install_tray(app) {
                eprintln!("[agent-terminal] tray setup failed: {e}");
            }

            // Forward the "Check for Updates…" menu click to the renderer
            // as a `menu:check-for-updates` event. The renderer's
            // checkForUpdate() handler drives the rest of the flow.
            #[cfg(all(target_os = "macos", not(feature = "dev-instance")))]
            app.on_menu_event(|app_handle, event| {
                if event.id() == "check-for-updates" {
                    let _ = app_handle.emit("menu:check-for-updates", ());
                }
            });

            // Best-effort: write shell integration scripts. Never fail app startup.
            if let Err(e) = setup_shell_integration() {
                eprintln!("[agent-terminal] shell integration setup failed: {e}");
            }

            // Resume rules are read off the main thread, at launch and
            // whenever the file changes.
            agents::rules::spawn_watcher();

            // Silently install/verify agent hook configs at every launch.
            // Runs in the background — never blocks startup, never crashes the app.
            tauri::async_runtime::spawn(ensure_hooks_installed());

            // Retire the hook entries of the agents that now report their own
            // state over OSC 7501. One pass per install, same background
            // contract as the installer.
            tauri::async_runtime::spawn(migrate_away_from_hooks());

            // Notification service — single owner of OS notifications.
            // Backend swaps at compile time: tauri-plugin-notification in dev
            // (banners, no clicks), user-notify in release (banners + real
            // per-notification click callbacks via UNUserNotificationCenter).
            let notification_service = NotificationService::new(app.handle().clone());
            app.manage(notification_service.clone());

            // Build the mod engine. Hook channel is created inside the builder.
            let engine_builder = ModEngine::builder()
                .with_mod(DirTrackerMod::new())
                .with_mod(ProcessTrackerMod::new())
                .with_mod(AgentIdentityMod::new())
                .with_mod(AgentSessionMod::new())
                .with_mod(ShellProcessMod::new())
                .with_mod(GitMonitorMod::new())
                .with_mod(AgentStateMod::new().with_notifications(notification_service.clone()));

            // Start the hook HTTP server, wired to the engine's hook channel.
            let hook_tx = engine_builder.hook_sender();
            start_hook_server(hook_tx);

            let mod_engine = engine_builder.build(app.handle().clone());
            // Take handles the WSS server needs BEFORE we hand mod_engine
            // over to Tauri's managed-state store — after `app.manage`
            // moves it, direct access goes away.
            let mod_engine_handle = mod_engine.handle();
            let cwd_table = mod_engine.cwd_table();
            app.manage(mod_engine);

            // Headless-xterm sidecar. Spawned as best-effort so a missing
            // node/bun runtime or a not-yet-bundled script never blocks the
            // desktop from launching. The StreamHub built below uses
            // Option<Arc<SidecarClient>> so it degrades to local-only fan-
            // out when the sidecar isn't available.
            let sidecar = tauri::async_runtime::block_on(try_spawn_sidecar(app.handle())).map(Arc::new);
            if let Some(client) = sidecar.clone() {
                app.manage(client);
            }

            // Per-tab fan-out hub. Always present so pty_manager's reader
            // threads have a stable broadcast target; the sidecar passed in
            // is the optional bit. State<'_, Arc<StreamHub>> is the handle
            // Tauri commands grab.
            let viewport_sink = Arc::new(PtyViewportSink {
                pty_map: Arc::clone(&pty_map_for_setup),
                mod_handle: mod_engine_handle.clone(),
            });
            let hub = StreamHub::new(sidecar, viewport_sink);
            let hub_for_wss = Arc::clone(&hub);
            let hub_for_focus = Arc::clone(&hub);
            app.manage(hub);

            // Projects cache: replaces the pre-Phase-A ProjectRegistry.
            // React's `$projects` nano-store owns mutations and pushes the
            // full projects vector to the cache via the
            // `sync_projects_to_wss` Tauri command on every change. The
            // WSS server subscribes to the cache's change watch and pushes
            // a fresh Projects frame to every connected mobile client.
            //
            // Cold-start fallback: load projects.json directly from disk
            // so the ~200 ms window between backend init and React first-
            // paint does not serve an empty tree to any mobile client
            // that happens to be reconnecting at just that moment.
            let projects_cache = Arc::new(ProjectsCache::new());
            let config_dir_for_cache = dirs::home_dir()
                .map(|h| h.join(".config").join(identity::NAMESPACE));
            if let Some(dir) = &config_dir_for_cache {
                if let Some(initial) = ProjectsCache::load_from_disk(dir) {
                    projects_cache.set(initial);
                }
            }
            let projects_cache_for_wss = Arc::clone(&projects_cache);
            app.manage(Arc::clone(&projects_cache));

            // Per-op-id inboxes for routing OpError frames back to the
            // mobile client that fired a CRUD op. Managed by Tauri so
            // `report_mobile_op_error` can look up the sender.
            let mobile_op_inboxes = Arc::new(wss_server::MobileOpInboxes::new());
            let mobile_op_inboxes_for_wss = Arc::clone(&mobile_op_inboxes);
            app.manage(Arc::clone(&mobile_op_inboxes));

            // WSS server + pairing infrastructure. See:
            //   * pairing.rs — PairedTokens + PairingWindow
            //   * net.rs — port trio bind fallback + `.local` hostname
            //   * mdns.rs — `_agent-terminal._tcp.local.` advertisement
            //
            // Everything is best-effort at startup: a broken WSS should
            // never keep the desktop from launching. Failures log loudly
            // and downgrade the pairing / connect UX gracefully.
            //
            // A labelled block gives us clean early-exit ergonomics: the
            // bind failure branch (or a missing home dir) can
            // `break 'wss_setup` without skipping the window focus
            // handler + Ok(()) return below.
            let config_dir = dirs::home_dir()
                .map(|h| h.join(".config").join(identity::NAMESPACE));
            'wss_setup: {
              if let Some(dir) = config_dir {
                match AuthStub::load_or_init(&dir) {
                    Ok((auth, path)) => {
                        let auth = Arc::new(auth);
                        eprintln!(
                            "[wss] dev config: {} (token inside — copy into companion client)",
                            path.display()
                        );

                        // TLS material. TLS is mandatory; if generation
                        // fails we still install managed state stubs so
                        // Tauri commands resolve cleanly, but the WSS
                        // server never starts — pairing + connect show
                        // "unavailable" instead of downgrading to plain
                        // ws://, which would silently drop the pin
                        // enforcement the mobile client requires.
                        let tls_dir = dir.join("tls");
                        let sans = build_tls_sans();
                        eprintln!("[wss] TLS SANs: {sans:?}");
                        let tls_bundle = tls::TlsMaterial::load_or_generate(&tls_dir, sans)
                            .map_err(|e| e.to_string())
                            .and_then(|mat| {
                                let server_cfg = mat.to_server_config().map_err(|e| e.to_string())?;
                                let rustls_cfg = Arc::new(
                                    axum_server::tls_rustls::RustlsConfig::from_config(Arc::new(server_cfg)),
                                );
                                Ok((mat.sha256_fingerprint.clone(), rustls_cfg))
                            });
                        let tls_fingerprint = tls_bundle
                            .as_ref()
                            .ok()
                            .map(|(fp, _)| fp.clone());

                        // Paired-tokens + pairing-window shared handles.
                        // Dev namespace so a dev build does not read prod
                        // paired devices. Nothing here touches the
                        // Keychain: a read that raises a prompt on the
                        // main thread keeps the window from ever painting,
                        // so the load runs on its own thread, and only
                        // when a phone may be paired.
                        let dev_ns = cfg!(feature = "dev-instance");
                        let paired_tokens = Arc::new(PairedTokens::open_keychain(dev_ns, &dir));
                        if paired_tokens.needs_startup_load() {
                            paired_tokens.begin_load();
                        }
                        let pairing_window = Arc::new(PairingWindow::new());
                        let paired_conns = Arc::new(PairedConnMap::new());
                        let pairing_approvals = Arc::new(pairing::PairingApprovals::new());
                        let mobile_tab_subs = Arc::new(wss_server::MobileTabSubscriptions::new());

                        // Phone escalation. Lives here rather than beside
                        // NotificationService because it needs the paired
                        // token store, which only exists once the WSS
                        // server has somewhere to run. The notification
                        // service holds it behind an Option for exactly
                        // that reason.
                        let push_service =
                            push::PushService::new(paired_tokens.clone());
                        notification_service.attach_push(push_service.clone());

                        // Port trio bind fallback. `bind_addr` from the
                        // dev config carries the host to bind on
                        // (typically `0.0.0.0`); we ignore its port and
                        // walk the standardised trio so the QR-encoded
                        // port matches whichever the kernel gave us.
                        let bind_host_str = auth.bind_addr.ip().to_string();
                        let bind_pair = match net::bind_first_available(
                            &bind_host_str,
                            &net::STANDARD_PORTS,
                        ) {
                            Ok(pair) => Some(pair),
                            Err(e) => {
                                eprintln!(
                                    "[wss] bind failed on every port in the trio: {e}. \
                                     Companion pairing + connect is unavailable this session."
                                );
                                None
                            }
                        };
                        if bind_pair.is_none() {
                            app.manage(commands::TlsFingerprint(tls_fingerprint));
                            app.manage(commands::BoundNet {
                                hostname: None,
                                ips: Vec::new(),
                                port: 0,
                            });
                            app.manage(Arc::clone(&paired_tokens));
                            app.manage(Arc::clone(&pairing_window));
                            app.manage(Arc::clone(&paired_conns));
                            app.manage(Arc::clone(&pairing_approvals));
                            app.manage(Arc::clone(&mobile_tab_subs));
                            app.manage(auth);
                            break 'wss_setup;
                        }
                        let (bound_std_listener, bound_port) = bind_pair.unwrap();
                        let bind_ip = auth.bind_addr.ip();
                        let bound_addr = std::net::SocketAddr::new(bind_ip, bound_port);
                        eprintln!("[wss] bound {bound_addr}");

                        // Pairing-QR + mDNS network snapshot.
                        let hostname = net::local_hostname();
                        let lan_ips = net::lan_ipv4s();
                        eprintln!(
                            "[wss] pairing snapshot: host={hostname:?} ips={lan_ips:?} port={bound_port}"
                        );

                        // Publish the reachable endpoint and the pin into the
                        // dev config, so the manual connect screen can take all
                        // three values from the one file it points at. Written
                        // here rather than at load time because `bind_addr` in
                        // that file is the requested address: the host is a
                        // wildcard and the port is whichever of the trio was
                        // free, so it is not something a client can dial.
                        // Best-effort; losing it costs the manual path only.
                        let connect_url = hostname
                            .clone()
                            .or_else(|| lan_ips.first().map(|ip| ip.to_string()))
                            .map(|h| format!("wss://{h}:{bound_port}/stream"));
                        if let Err(e) = AuthStub::publish_endpoint(
                            &path,
                            tls_fingerprint.as_deref(),
                            connect_url.as_deref(),
                        ) {
                            eprintln!(
                                "[wss] could not publish endpoint into {}: {e}",
                                path.display()
                            );
                        }

                        // mDNS advertisement (best-effort). Held for
                        // the app's lifetime; Drop deregisters cleanly.
                        // Skipped when there are no LAN IPs to
                        // advertise or when TLS is disabled and we
                        // therefore have no fingerprint to embed.
                        let mdns_ad = tls_fingerprint
                            .as_ref()
                            .and_then(|fp| {
                                hostname.as_ref().map(|h| (h.clone(), fp.clone()))
                            })
                            .and_then(|(h, fp)| {
                                if lan_ips.is_empty() {
                                    None
                                } else {
                                    match mdns::MdnsAdvertisement::register(
                                        &h,
                                        &lan_ips,
                                        bound_port,
                                        &fp,
                                    ) {
                                        Ok(ad) => Some(ad),
                                        Err(e) => {
                                            eprintln!("[wss] mdns register failed: {e}");
                                            None
                                        }
                                    }
                                }
                            });
                        if let Some(ad) = mdns_ad {
                            app.manage(ad);
                        }

                        app.manage(commands::TlsFingerprint(tls_fingerprint));
                        app.manage(commands::BoundNet {
                            hostname: hostname.clone(),
                            ips: lan_ips.iter().map(ToString::to_string).collect(),
                            port: bound_port,
                        });
                        app.manage(Arc::clone(&paired_tokens));
                        app.manage(Arc::clone(&pairing_window));
                        app.manage(Arc::clone(&paired_conns));
                        app.manage(Arc::clone(&pairing_approvals));
                        app.manage(Arc::clone(&mobile_tab_subs));

                        let server_state = Arc::new(ServerState {
                            hub: hub_for_wss,
                            auth: Arc::clone(&auth),
                            projects_cache: projects_cache_for_wss,
                            pty_map: Arc::clone(&pty_map_for_setup),
                            mod_engine_handle,
                            cwd_table,
                            app_handle: Some(app.handle().clone()),
                            mobile_op_inboxes: mobile_op_inboxes_for_wss,
                            paired_tokens,
                            pairing_window,
                            paired_conns,
                            pairing_approvals,
                            mobile_tab_subs,
                            push: Some(push_service),
                        });
                        app.manage(auth);
                        let rustls_cfg = match tls_bundle {
                            Ok((_, cfg)) => cfg,
                            Err(e) => {
                                eprintln!(
                                    "[wss] TLS material unavailable: {e}. WSS server not started; pairing + connect will report unavailable."
                                );
                                break 'wss_setup;
                            }
                        };
                        tauri::async_runtime::spawn(async move {
                            let result = wss_server::run_with_tls_from_listener(
                                bound_std_listener,
                                server_state,
                                rustls_cfg,
                            )
                            .await;
                            if let Err(e) = result {
                                eprintln!("[wss] server crashed: {e}");
                            }
                        });
                    }
                    Err(e) => {
                        eprintln!("[wss] disabled: dev config load failed: {e}");
                    }
                }
              } else {
                eprintln!("[wss] disabled: no home directory");
              }
            } // 'wss_setup

            // Usage collection runs independently of terminal tabs and renderers.
            let usage_service = usage::UsageService::new(app.handle().clone());
            app.manage(usage_service.clone());
            usage_service.start();

            // Window focus → suppression signal only.
            // (The previous focus-event-based click heuristic is gone — it
            // only "sometimes worked" in dev mode and was actively wrong:
            // macOS attributes dev banners to com.apple.Terminal so the
            // activation goes there, not us. Production click routing comes
            // from user-notify's per-notification UNUserNotificationCenter
            // callback — see `notifications::backend` (release path).)
            if let Some(window) = app.get_webview_window("main") {
                let svc = notification_service.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::Focused(focused) = event {
                        svc.set_app_focus(*focused);
                        // Focus is also a claim on the terminal width.
                        // Only the gain: losing focus must hand nothing to
                        // a phone nobody is holding, or an agent's
                        // full-screen frame reflows on every window
                        // switch.
                        if *focused {
                            hub_for_focus.reclaim_local_viewports();
                        }
                    }
                });
            }

            Ok(())
        })
        .manage(pty_map)
        .invoke_handler(tauri::generate_handler![
            commands::open_tab,
            commands::resume_tab,
            commands::write_pty,
            commands::resize_pty,
            commands::close_tab,
            commands::quit_app,
            commands::update_delivery,
            commands::list_projects,
            commands::save_projects,
            commands::sync_projects_to_wss,
            commands::report_mobile_op_error,
            commands::report_mobile_op_ok,
            commands::get_tls_fingerprint,
            commands::open_pairing_window,
            commands::close_pairing_window,
            commands::get_pairing_qr_payload,
            commands::list_paired_devices,
            commands::revoke_paired_device,
            commands::respond_pairing_approval,
            commands::list_active_mobile_tabs,
            window_drag::arm_window_drag,
            notifications::notif_set_projects,
            notifications::notif_set_active_tab,
            notifications::notif_set_app_focus,
            notifications::notif_set_enabled,
            notifications::notif_cancel,
            usage::usage_snapshot,
            usage::usage_refresh,
            usage::usage_rescan_agents,
            usage::usage_set_preferences,
            usage::usage_authorize_claude_keychain,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run({
            // Cmd+Q, the menubar Quit and the dock all terminate the
            // application rather than closing the window, so none of them
            // reach the window's close-requested handler. They are handed
            // to the frontend instead, which owns the question of whether
            // anything is running and calls exit() back once the user has
            // answered.
            //
            // Two quits in quick succession go through unguarded. If the
            // webview is wedged or never attached the listener, the first
            // press would otherwise leave an app that cannot be quit at
            // all, which is worse than skipping a confirmation. The window
            // is short so that cancelling the dialog and quitting again
            // later still asks.
            #[cfg(target_os = "macos")]
            const FORCE_QUIT_WINDOW: std::time::Duration =
                std::time::Duration::from_secs(2);
            #[cfg(target_os = "macos")]
            let last_quit_request: std::sync::Mutex<Option<std::time::Instant>> =
                std::sync::Mutex::new(None);

            move |app, event| match event {
                // A code means the frontend asked for this exit, so it has
                // already been confirmed. Only an unprompted quit is held
                // back, which is also what keeps this from looping against
                // our own exit() call.
                #[cfg(target_os = "macos")]
                tauri::RunEvent::ExitRequested { code, api, .. } if code.is_none() => {
                    let now = std::time::Instant::now();
                    let mut last = match last_quit_request.lock() {
                        Ok(guard) => guard,
                        // A poisoned lock must not make the app unquittable.
                        Err(_) => return,
                    };
                    let insistent = last
                        .map(|at| now.duration_since(at) < FORCE_QUIT_WINDOW)
                        .unwrap_or(false);
                    *last = Some(now);
                    if insistent {
                        return;
                    }
                    api.prevent_exit();
                    // The window may be hidden: the close button puts it
                    // away rather than ending the session. A confirmation
                    // dialog nobody can see is the whole trap here.
                    show_main_window(app);
                    let _ = app.emit("app://quit-requested", ());
                }
                // Clicking the dock icon with every window hidden. Without
                // this the only way back in would be the tray.
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Reopen {
                    has_visible_windows: false,
                    ..
                } => show_main_window(app),
                tauri::RunEvent::Exit => {
                    app.state::<usage::UsageService>().stop();
                }
                _ => {}
            }
        });
}

/// Builds and installs a custom macOS menu that intentionally omits the
/// default items whose shortcuts collide with our app-level hotkeys.
#[cfg(target_os = "macos")]
fn install_app_menu(
    app: &tauri::App,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    // "Check for Updates…" goes between About and Services in the prod
    // app menu. dev-instance builds intentionally skip it because the
    // updater plugin isn't registered in those — surfacing a menu item
    // that does nothing would be a worse footgun than not having it.
    #[cfg(not(feature = "dev-instance"))]
    let app_submenu = {
        let check_for_updates =
            MenuItemBuilder::with_id("check-for-updates", "Check for Updates…")
                .build(app)?;
        SubmenuBuilder::new(app, "Agent Terminal")
            .about(None)
            .separator()
            .item(&check_for_updates)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit()
            .build()?
    };

    #[cfg(feature = "dev-instance")]
    let app_submenu = SubmenuBuilder::new(app, "Agent Terminal")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    // Edit submenu — standard text-edit items but no Find submenu.
    // ⌘F / ⌘G / ⌘⇧G are owned by the in-app find overlay.
    let edit_submenu = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    // Window submenu — minimize + fullscreen, NO "Select Next/Previous Tab"
    // (⌘⇧] / ⌘⇧[ are owned by our tab navigation hotkeys).
    let window_submenu = SubmenuBuilder::new(app, "Window")
        .minimize()
        .fullscreen()
        .separator()
        .close_window()
        .build()?;

    // Note: no View submenu at all. The View defaults are exclusively
    // page-zoom items (⌘0 / ⌘+ / ⌘-) which we own for terminal font size.
    let menu = MenuBuilder::new(app)
        .items(&[&app_submenu, &edit_submenu, &window_submenu])
        .build()?;

    app.set_menu(menu)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_linux_resource_wins_over_a_binary_beside_the_app() {
        let dir = tempfile::tempdir().unwrap();
        let resource = dir.path().join("resources").join(SIDECAR_BIN);
        let beside_exe = dir.path().join("MacOS").join(SIDECAR_BIN);
        for path in [&resource, &beside_exe] {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, b"").unwrap();
        }
        assert_eq!(
            bundled_sidecar([Some(resource.clone()), Some(beside_exe)]),
            Some(resource)
        );
    }

    #[test]
    fn a_macos_bundle_finds_the_sidecar_beside_the_app_binary() {
        let dir = tempfile::tempdir().unwrap();
        let beside_exe = dir.path().join(SIDECAR_BIN);
        std::fs::write(&beside_exe, b"").unwrap();
        assert_eq!(
            bundled_sidecar([None, Some(dir.path().join("missing")), Some(beside_exe.clone())]),
            Some(beside_exe)
        );
    }

    #[test]
    fn a_development_build_has_no_bundled_sidecar() {
        let dir = tempfile::tempdir().unwrap();
        // A directory named like the binary is not the binary.
        std::fs::create_dir(dir.path().join(SIDECAR_BIN)).unwrap();
        assert_eq!(
            bundled_sidecar([Some(dir.path().join(SIDECAR_BIN)), Some(dir.path().join("nope"))]),
            None
        );
    }
}
