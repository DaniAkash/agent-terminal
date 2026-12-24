// End-to-end coverage of the QR pairing sub-flow.
//
// Exercises what the plain wss / wss_tls integration tests cannot:
//
//   * The `PAIRING:` prefix auth branch consumes a live pairing window
//     and returns `AuthOk { device_name: "Pairing" }`.
//   * A subsequent `PairingStart` frame provisions a real device and
//     yields `PairingComplete` with a fresh device_token.
//   * Reconnecting with the minted device_token authenticates the mobile
//     as the paired device (device_name comes from the pairing metadata,
//     not the AuthStub).
//   * Revoke tears down an active session mid-loop and refuses future
//     auths with the revoked token.

use agent_terminal_lib::auth_stub::AuthStub;
use agent_terminal_lib::pairing::{DeviceInfo, PairedDevice, PairedTokens, PairingWindow, SecretStore};
use agent_terminal_lib::pairing::PairingApprovals;
use agent_terminal_lib::projects_cache::ProjectsCache;
use agent_terminal_lib::protocol::{ClientFrame, PairingStartBody, RegisterPushBody, ServerFrame};
use agent_terminal_lib::pty_manager::PtyMap;
use agent_terminal_lib::stream_hub::{NoopViewportSink, StreamHub};
use agent_terminal_lib::wss_server::{self, PairedConnMap, ServerState};
use agent_terminal_lib::ModEngineHandle;

use futures_util::{SinkExt, StreamExt};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;

/// Spawn a WSS server against an ephemeral port with real pairing +
/// paired_tokens + paired_conns wired in. Returns the addr for the test
/// client and the shared Arcs so tests can drive the pairing window +
/// inspect the paired-devices map directly.
async fn spawn_server() -> (
    SocketAddr,
    Arc<PairingWindow>,
    Arc<PairedTokens>,
    Arc<PairedConnMap>,
) {
    spawn_server_with(
        Arc::new(PairedTokens::new_ephemeral()),
        Arc::new(PairingApprovals::auto_approving()),
    )
    .await
}

async fn spawn_server_with(
    paired_tokens: Arc<PairedTokens>,
    pairing_approvals: Arc<PairingApprovals>,
) -> (
    SocketAddr,
    Arc<PairingWindow>,
    Arc<PairedTokens>,
    Arc<PairedConnMap>,
) {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind ephemeral");
    let addr = listener.local_addr().expect("local_addr");

    // Legacy AuthStub still lives on ServerState. Set its token to
    // something unlikely to overlap with the minted device tokens so
    // tests exercise the paired path cleanly.
    let auth = Arc::new(AuthStub::new_for_tests(
        "dev-fallback-token".into(),
        "dev-fallback".into(),
        addr,
    ));

    let pairing_window = Arc::new(PairingWindow::new());
    let paired_conns = Arc::new(PairedConnMap::new());

    let state = Arc::new(ServerState {
        hub: StreamHub::new(None, Arc::new(NoopViewportSink)),
        auth,
        projects_cache: Arc::new(ProjectsCache::new()),
        pty_map: Arc::new(Mutex::new(HashMap::new())) as PtyMap,
        mod_engine_handle: ModEngineHandle::noop(),
        cwd_table: Arc::new(Mutex::new(HashMap::new())),
        app_handle: None,
        mobile_op_inboxes: Arc::new(wss_server::MobileOpInboxes::new()),
        paired_tokens: Arc::clone(&paired_tokens),
        pairing_window: Arc::clone(&pairing_window),
        paired_conns: Arc::clone(&paired_conns),
        pairing_approvals,
        mobile_tab_subs: Arc::new(wss_server::MobileTabSubscriptions::new()),
        push: None,
    });

    tokio::spawn(async move {
        let _ = wss_server::run_with_listener(listener, state).await;
    });

    // Wait until the listener is actually accepting.
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    loop {
        if tokio::net::TcpStream::connect(addr).await.is_ok() {
            break;
        }
        if std::time::Instant::now() >= deadline {
            panic!("wss server never came up at {addr}");
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    (addr, pairing_window, paired_tokens, paired_conns)
}

async fn connect(
    addr: SocketAddr,
) -> tokio_tungstenite::WebSocketStream<
    tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
> {
    let url = format!("ws://{addr}/stream");
    let (ws, _) = tokio_tungstenite::connect_async(url)
        .await
        .expect("connect");
    ws
}

async fn send_frame<S>(
    ws: &mut tokio_tungstenite::WebSocketStream<S>,
    frame: &ClientFrame,
) where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    let json = serde_json::to_string(frame).expect("serialise");
    ws.send(Message::Text(json.into()))
        .await
        .expect("send");
}

async fn recv_frame<S>(
    ws: &mut tokio_tungstenite::WebSocketStream<S>,
) -> ServerFrame
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    let msg = tokio::time::timeout(Duration::from_secs(2), ws.next())
        .await
        .expect("recv timeout")
        .expect("stream closed")
        .expect("ws error");
    let text = match msg {
        Message::Text(t) => t.to_string(),
        Message::Binary(b) => String::from_utf8(b.to_vec()).expect("utf8"),
        other => panic!("unexpected non-frame message: {other:?}"),
    };
    serde_json::from_str(&text).expect("parse ServerFrame")
}

#[tokio::test]
async fn pairing_round_trip_mints_device_token_and_reauths() {
    let (addr, window, paired, _conns) = spawn_server().await;

    // Step 1: desktop opens a pairing window (as the UI would).
    let pairing_token = window.open();

    // Step 2: mobile connects and auths with the PAIRING: prefix.
    let mut ws = connect(addr).await;
    send_frame(
        &mut ws,
        &ClientFrame::Auth {
            token: format!("PAIRING:{pairing_token}"),
        },
    )
    .await;
    match recv_frame(&mut ws).await {
        ServerFrame::AuthOk { device_name } => assert_eq!(device_name, "Pairing"),
        other => panic!("expected AuthOk during pairing, got {other:?}"),
    }

    // Step 3: mobile sends its metadata.
    send_frame(
        &mut ws,
        &ClientFrame::PairingStart {
            op_id: 1,
            body: PairingStartBody {
                device_name: "Dani's iPhone".into(),
                platform: "ios".into(),
                model: Some("iPhone 15 Pro".into()),
            },
        },
    )
    .await;
    let device_token = match recv_frame(&mut ws).await {
        ServerFrame::PairingComplete { op_id, body } => {
            assert_eq!(op_id, 1);
            assert!(!body.device_token.is_empty());
            assert!(!body.device_id.is_empty());
            body.device_token
        }
        other => panic!("expected PairingComplete, got {other:?}"),
    };
    drop(ws);

    // Store now holds one device.
    assert_eq!(paired.list().len(), 1);
    let device = paired
        .check_and_touch(&device_token, None)
        .expect("device token should authenticate");
    assert_eq!(device.device_name, "Dani's iPhone");
    assert_eq!(device.platform, "ios");
    assert_eq!(device.model.as_deref(), Some("iPhone 15 Pro"));

    // Step 4: reconnect with the device token; expect AuthOk with the
    // real device name.
    let mut ws2 = connect(addr).await;
    send_frame(
        &mut ws2,
        &ClientFrame::Auth {
            token: device_token,
        },
    )
    .await;
    match recv_frame(&mut ws2).await {
        ServerFrame::AuthOk { device_name } => {
            assert_eq!(device_name, "Dani's iPhone");
        }
        other => panic!("expected paired AuthOk, got {other:?}"),
    }
    // Push capability advertisement, then the Projects push. The
    // capability frame comes first so the phone knows whether it may
    // send RegisterPush before it sends anything at all.
    match recv_frame(&mut ws2).await {
        ServerFrame::PushStatus { .. } => {}
        other => panic!("expected PushStatus, got {other:?}"),
    }
    match recv_frame(&mut ws2).await {
        ServerFrame::Projects { .. } => {}
        other => panic!("expected Projects, got {other:?}"),
    }
}

#[tokio::test]
async fn pairing_bad_token_returns_authfail() {
    let (addr, window, paired, _) = spawn_server().await;
    let _real_token = window.open();

    let mut ws = connect(addr).await;
    send_frame(
        &mut ws,
        &ClientFrame::Auth {
            token: "PAIRING:not-the-right-token".into(),
        },
    )
    .await;
    match recv_frame(&mut ws).await {
        ServerFrame::AuthFail { reason } => {
            assert!(
                reason.contains("mismatch"),
                "expected mismatch, got {reason}"
            );
        }
        other => panic!("expected AuthFail, got {other:?}"),
    }
    assert_eq!(paired.list().len(), 0);
}

#[tokio::test]
async fn pairing_with_no_window_open_returns_authfail() {
    let (addr, _window, _paired, _) = spawn_server().await;
    // Deliberately DO NOT open a window.

    let mut ws = connect(addr).await;
    send_frame(
        &mut ws,
        &ClientFrame::Auth {
            token: "PAIRING:whatever".into(),
        },
    )
    .await;
    match recv_frame(&mut ws).await {
        ServerFrame::AuthFail { reason } => {
            assert!(
                reason.contains("no pairing window"),
                "expected no-open-window reason, got {reason}"
            );
        }
        other => panic!("expected AuthFail, got {other:?}"),
    }
}

#[tokio::test]
async fn revoke_force_closes_active_session_and_blocks_reauth() {
    let (addr, window, paired, conns) = spawn_server().await;

    // Pair a device end-to-end.
    let pairing_token = window.open();
    let mut ws = connect(addr).await;
    send_frame(
        &mut ws,
        &ClientFrame::Auth {
            token: format!("PAIRING:{pairing_token}"),
        },
    )
    .await;
    let _ = recv_frame(&mut ws).await; // AuthOk (pairing placeholder)
    send_frame(
        &mut ws,
        &ClientFrame::PairingStart {
            op_id: 1,
            body: PairingStartBody {
                device_name: "Revoke Me".into(),
                platform: "android".into(),
                model: None,
            },
        },
    )
    .await;
    let (device_token, device_id) = match recv_frame(&mut ws).await {
        ServerFrame::PairingComplete { body, .. } => {
            (body.device_token, body.device_id)
        }
        other => panic!("expected PairingComplete, got {other:?}"),
    };
    drop(ws);

    // Reconnect with the device token, enter session mode.
    let mut ws2 = connect(addr).await;
    send_frame(
        &mut ws2,
        &ClientFrame::Auth {
            token: device_token.clone(),
        },
    )
    .await;
    let _ = recv_frame(&mut ws2).await; // AuthOk
    let _ = recv_frame(&mut ws2).await; // PushStatus (capability advertisement)
    let _ = recv_frame(&mut ws2).await; // Projects

    // Small pause so the connection task has enrolled the abort_tx.
    tokio::time::sleep(Duration::from_millis(50)).await;

    // Revoke.
    let removed = paired.revoke(&device_id).expect("revoke");
    assert!(removed);
    let closed = conns.revoke_and_close(&device_id);
    assert_eq!(closed, 1, "expected exactly one active session force-closed");

    // Active socket should receive AuthFail: revoked, then close.
    let msg = tokio::time::timeout(Duration::from_secs(2), ws2.next())
        .await
        .expect("recv timeout")
        .expect("stream closed unexpectedly")
        .expect("ws error");
    let text = match msg {
        Message::Text(t) => t.to_string(),
        other => panic!("unexpected message: {other:?}"),
    };
    let frame: ServerFrame = serde_json::from_str(&text).expect("parse");
    match frame {
        ServerFrame::AuthFail { reason } => assert_eq!(reason, "revoked"),
        other => panic!("expected AuthFail(revoked), got {other:?}"),
    }

    // Fresh connection with the same token now bounces at auth.
    let mut ws3 = connect(addr).await;
    send_frame(
        &mut ws3,
        &ClientFrame::Auth {
            token: device_token,
        },
    )
    .await;
    match recv_frame(&mut ws3).await {
        ServerFrame::AuthFail { reason } => {
            assert_eq!(reason, "bad token");
        }
        other => panic!("expected AuthFail(bad token), got {other:?}"),
    }
}

/// Pair a device and leave it authenticated, returning the socket plus
/// the ids. Shared by the push registration tests below.
async fn pair_and_auth(
    addr: SocketAddr,
    window: &Arc<PairingWindow>,
) -> (
    tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >,
    String,
) {
    let pairing_token = window.open();
    let mut ws = connect(addr).await;
    send_frame(
        &mut ws,
        &ClientFrame::Auth {
            token: format!("PAIRING:{pairing_token}"),
        },
    )
    .await;
    let _ = recv_frame(&mut ws).await; // AuthOk (pairing placeholder)
    send_frame(
        &mut ws,
        &ClientFrame::PairingStart {
            op_id: 1,
            body: PairingStartBody {
                device_name: "Push Phone".into(),
                platform: "ios".into(),
                model: None,
            },
        },
    )
    .await;
    let (device_token, device_id) = match recv_frame(&mut ws).await {
        ServerFrame::PairingComplete { body, .. } => (body.device_token, body.device_id),
        other => panic!("expected PairingComplete, got {other:?}"),
    };
    drop(ws);

    let mut ws = connect(addr).await;
    send_frame(&mut ws, &ClientFrame::Auth { token: device_token }).await;
    let _ = recv_frame(&mut ws).await; // AuthOk
    (ws, device_id)
}

fn register_frame(op_id: u64, token: &str) -> ClientFrame {
    ClientFrame::RegisterPush {
        op_id,
        body: RegisterPushBody {
            token: token.to_string(),
            platform: "ios".into(),
            app_version: "1.2.0".into(),
            delay_seconds: 90,
            redact_names: false,
        },
    }
}

/// The capability handshake. A paired device must be told push exists
/// before it dares send RegisterPush: an older desktop closes the whole
/// session on a variant it cannot deserialise, so the phone gates
/// registration on seeing this frame.
#[tokio::test]
async fn a_paired_device_is_told_about_push_before_anything_else() {
    let (addr, window, _paired, _conns) = spawn_server().await;
    let (mut ws, _id) = pair_and_auth(addr, &window).await;

    match recv_frame(&mut ws).await {
        ServerFrame::PushStatus {
            supported,
            registered,
            delay_seconds,
            redact_names,
            last_error,
        } => {
            assert!(supported);
            assert!(!registered, "a fresh device has no token yet");
            assert_eq!(delay_seconds, agent_terminal_lib::push::DEFAULT_DELAY_SECONDS);
            assert!(!redact_names);
            assert!(last_error.is_none());
        }
        other => panic!("expected PushStatus right after AuthOk, got {other:?}"),
    }
}

#[tokio::test]
async fn registering_stores_the_token_and_the_preferences_together() {
    let (addr, window, paired, _conns) = spawn_server().await;
    let (mut ws, device_id) = pair_and_auth(addr, &window).await;
    let _ = recv_frame(&mut ws).await; // PushStatus
    let _ = recv_frame(&mut ws).await; // Projects

    send_frame(&mut ws, &register_frame(2, "ExponentPushToken[abc123]")).await;

    match recv_frame(&mut ws).await {
        ServerFrame::OpOk { op_id } => assert_eq!(op_id, 2),
        other => panic!("expected OpOk, got {other:?}"),
    }
    match recv_frame(&mut ws).await {
        ServerFrame::PushStatus {
            registered,
            delay_seconds,
            ..
        } => {
            assert!(registered);
            assert_eq!(delay_seconds, 90);
        }
        other => panic!("expected PushStatus echo, got {other:?}"),
    }

    let stored = paired.get(&device_id).expect("device");
    assert_eq!(stored.push_token.as_deref(), Some("ExponentPushToken[abc123]"));
    assert_eq!(stored.push_platform.as_deref(), Some("ios"));
    assert_eq!(stored.push_delay_seconds, 90);
    assert!(stored.push_registered_at.is_some());
}

/// Token presence is the enabled flag, so unregistering is the off
/// switch and has to take effect immediately rather than waiting for a
/// DeviceNotRegistered receipt from Expo.
#[tokio::test]
async fn unregistering_clears_the_token_at_once() {
    let (addr, window, paired, _conns) = spawn_server().await;
    let (mut ws, device_id) = pair_and_auth(addr, &window).await;
    let _ = recv_frame(&mut ws).await; // PushStatus
    let _ = recv_frame(&mut ws).await; // Projects

    send_frame(&mut ws, &register_frame(2, "ExponentPushToken[abc123]")).await;
    let _ = recv_frame(&mut ws).await; // OpOk
    let _ = recv_frame(&mut ws).await; // PushStatus
    assert!(paired.get(&device_id).unwrap().push_token.is_some());

    send_frame(&mut ws, &ClientFrame::UnregisterPush { op_id: 3 }).await;
    match recv_frame(&mut ws).await {
        ServerFrame::OpOk { op_id } => assert_eq!(op_id, 3),
        other => panic!("expected OpOk, got {other:?}"),
    }
    match recv_frame(&mut ws).await {
        ServerFrame::PushStatus { registered, .. } => assert!(!registered),
        other => panic!("expected PushStatus echo, got {other:?}"),
    }
    assert!(paired.get(&device_id).unwrap().push_token.is_none());
}

/// A malformed token is a silent dead end otherwise: every send fails
/// and the user sees a switch that is on and does nothing.
#[tokio::test]
async fn a_token_that_is_not_an_expo_token_is_refused() {
    let (addr, window, paired, _conns) = spawn_server().await;
    let (mut ws, device_id) = pair_and_auth(addr, &window).await;
    let _ = recv_frame(&mut ws).await; // PushStatus
    let _ = recv_frame(&mut ws).await; // Projects

    send_frame(&mut ws, &register_frame(2, "not-a-push-token")).await;
    match recv_frame(&mut ws).await {
        ServerFrame::OpError { op_id, reason } => {
            assert_eq!(op_id, 2);
            assert!(reason.contains("malformed"), "got {reason}");
        }
        other => panic!("expected OpError, got {other:?}"),
    }
    assert!(paired.get(&device_id).unwrap().push_token.is_none());
}

/// Out of range rather than rejected: a future companion build should
/// degrade to something sane, not disable the feature with an error the
/// user cannot act on.
#[tokio::test]
async fn an_out_of_range_delay_is_clamped_not_rejected() {
    let (addr, window, paired, _conns) = spawn_server().await;
    let (mut ws, device_id) = pair_and_auth(addr, &window).await;
    let _ = recv_frame(&mut ws).await; // PushStatus
    let _ = recv_frame(&mut ws).await; // Projects

    send_frame(
        &mut ws,
        &ClientFrame::RegisterPush {
            op_id: 2,
            body: RegisterPushBody {
                token: "ExponentPushToken[abc123]".into(),
                platform: "android".into(),
                app_version: "9.9.9".into(),
                delay_seconds: 99_999,
                redact_names: true,
            },
        },
    )
    .await;
    match recv_frame(&mut ws).await {
        ServerFrame::OpOk { .. } => {}
        other => panic!("expected OpOk, got {other:?}"),
    }
    let stored = paired.get(&device_id).expect("device");
    assert_eq!(stored.push_delay_seconds, agent_terminal_lib::push::DELAY_MAX_SECONDS);
    assert!(stored.push_redact_names);
}

// ── Lazy Keychain load ──────────────────────────────────────────────────

/// Stands in for the Keychain so no test reads or writes a real one.
#[derive(Default)]
struct FakeStore {
    blob: Mutex<Option<String>>,
    read_delay: Duration,
    fail_reads: std::sync::atomic::AtomicBool,
    reads: std::sync::atomic::AtomicUsize,
    writes: std::sync::atomic::AtomicUsize,
}

impl SecretStore for FakeStore {
    fn read(&self) -> anyhow::Result<Option<String>> {
        self.reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        std::thread::sleep(self.read_delay);
        if self.fail_reads.load(std::sync::atomic::Ordering::SeqCst) {
            anyhow::bail!("user canceled the keychain prompt");
        }
        Ok(self.blob.lock().unwrap().clone())
    }

    fn write(&self, value: &str) -> anyhow::Result<()> {
        self.writes.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        *self.blob.lock().unwrap() = Some(value.to_string());
        Ok(())
    }

    fn delete(&self) -> anyhow::Result<()> {
        *self.blob.lock().unwrap() = None;
        Ok(())
    }
}

impl FakeStore {
    fn reads(&self) -> usize {
        self.reads.load(std::sync::atomic::Ordering::SeqCst)
    }

    fn writes(&self) -> usize {
        self.writes.load(std::sync::atomic::Ordering::SeqCst)
    }
}

/// A Keychain blob holding one paired phone, plus that phone's raw token.
fn blob_with_one_phone() -> (String, String) {
    let scratch = PairedTokens::new_ephemeral();
    let (_id, raw_token) = scratch
        .insert(DeviceInfo {
            device_name: "Paired Phone".into(),
            platform: "ios".into(),
            model: None,
            peer_ip: None,
        })
        .unwrap();
    let map: HashMap<String, PairedDevice> =
        scratch.list().into_iter().map(|d| (d.id.clone(), d)).collect();
    (serde_json::to_string(&map).unwrap(), raw_token)
}

fn lazy_tokens(
    store: Arc<FakeStore>,
    marker: Option<&str>,
) -> (tempfile::TempDir, std::path::PathBuf, Arc<PairedTokens>) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("paired-devices");
    if let Some(body) = marker {
        std::fs::write(&path, body).unwrap();
    }
    let tokens = Arc::new(PairedTokens::with_store(store, path.clone()));
    (dir, path, tokens)
}

async fn auth_as(addr: SocketAddr, token: &str) -> ServerFrame {
    let mut ws = connect(addr).await;
    send_frame(&mut ws, &ClientFrame::Auth { token: token.into() }).await;
    recv_frame(&mut ws).await
}

#[tokio::test]
async fn the_dev_token_never_touches_a_deferred_store() {
    let store = Arc::new(FakeStore::default());
    let (_dir, _path, tokens) = lazy_tokens(store.clone(), Some("none"));
    let (addr, _window, _paired, _conns) = spawn_server_with(tokens, Arc::new(PairingApprovals::auto_approving())).await;

    match auth_as(addr, "dev-fallback-token").await {
        ServerFrame::AuthOk { device_name } => assert_eq!(device_name, "dev-fallback"),
        other => panic!("expected AuthOk, got {other:?}"),
    }
    assert_eq!(store.reads(), 0);
}

#[tokio::test]
async fn a_phone_still_authenticates_when_the_marker_wrongly_says_none() {
    let (blob, raw_token) = blob_with_one_phone();
    let store = Arc::new(FakeStore {
        blob: Mutex::new(Some(blob)),
        ..FakeStore::default()
    });
    let (_dir, path, tokens) = lazy_tokens(store.clone(), Some("none"));
    let (addr, _window, _paired, _conns) = spawn_server_with(tokens, Arc::new(PairingApprovals::auto_approving())).await;

    match auth_as(addr, &raw_token).await {
        ServerFrame::AuthOk { device_name } => assert_eq!(device_name, "Paired Phone"),
        other => panic!("expected AuthOk, got {other:?}"),
    }
    assert_eq!(store.reads(), 1);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "paired\n");

    match auth_as(addr, "not-a-token").await {
        ServerFrame::AuthFail { .. } => {}
        other => panic!("expected AuthFail, got {other:?}"),
    }
    assert_eq!(store.reads(), 1, "a store that has loaded is never read again");
}

#[tokio::test]
async fn auth_waits_for_a_load_in_flight_instead_of_refusing() {
    let (blob, raw_token) = blob_with_one_phone();
    let store = Arc::new(FakeStore {
        blob: Mutex::new(Some(blob)),
        read_delay: Duration::from_millis(300),
        ..FakeStore::default()
    });
    let (_dir, _path, tokens) = lazy_tokens(store.clone(), Some("paired"));
    assert!(tokens.needs_startup_load());
    tokens.begin_load();
    let (addr, _window, _paired, _conns) = spawn_server_with(tokens, Arc::new(PairingApprovals::auto_approving())).await;

    match auth_as(addr, &raw_token).await {
        ServerFrame::AuthOk { device_name } => assert_eq!(device_name, "Paired Phone"),
        other => panic!("expected AuthOk, got {other:?}"),
    }
    assert_eq!(store.reads(), 1);
}

#[tokio::test]
async fn pairing_against_a_deferred_store_loads_once_then_persists() {
    let store = Arc::new(FakeStore::default());
    let (_dir, path, tokens) = lazy_tokens(store.clone(), Some("none"));
    let (addr, window, paired, _conns) = spawn_server_with(tokens, Arc::new(PairingApprovals::auto_approving())).await;

    let pairing_token = window.open();
    let mut ws = connect(addr).await;
    send_frame(
        &mut ws,
        &ClientFrame::Auth {
            token: format!("PAIRING:{pairing_token}"),
        },
    )
    .await;
    assert!(matches!(recv_frame(&mut ws).await, ServerFrame::AuthOk { .. }));
    send_frame(
        &mut ws,
        &ClientFrame::PairingStart {
            op_id: 1,
            body: PairingStartBody {
                device_name: "New Phone".into(),
                platform: "android".into(),
                model: None,
            },
        },
    )
    .await;
    assert!(matches!(
        recv_frame(&mut ws).await,
        ServerFrame::PairingComplete { .. }
    ));

    assert_eq!(store.reads(), 1);
    assert_eq!(store.writes(), 1);
    assert_eq!(paired.list().len(), 1);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "paired\n");
}

/// Runs the phone side of one pairing attempt and returns the final frame.
async fn pair_once(addr: SocketAddr, pairing_token: &str) -> ServerFrame {
    let mut ws = connect(addr).await;
    send_frame(
        &mut ws,
        &ClientFrame::Auth {
            token: format!("PAIRING:{pairing_token}"),
        },
    )
    .await;
    assert!(matches!(recv_frame(&mut ws).await, ServerFrame::AuthOk { .. }));
    send_frame(
        &mut ws,
        &ClientFrame::PairingStart {
            op_id: 1,
            body: PairingStartBody {
                device_name: "New Phone".into(),
                platform: "ios".into(),
                model: None,
            },
        },
    )
    .await;
    recv_frame(&mut ws).await
}

#[tokio::test]
async fn a_denied_keychain_read_fails_the_pairing_and_the_same_qr_retries() {
    let store = Arc::new(FakeStore::default());
    store
        .fail_reads
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let (_dir, path, tokens) = lazy_tokens(store.clone(), Some("none"));
    let (addr, window, paired, _conns) = spawn_server_with(tokens, Arc::new(PairingApprovals::auto_approving())).await;
    let pairing_token = window.open();

    match pair_once(addr, &pairing_token).await {
        ServerFrame::AuthFail { reason } => {
            assert!(reason.contains("allow access and pair again"), "{reason}")
        }
        other => panic!("expected a pairing failure, got {other:?}"),
    }
    assert!(paired.list().is_empty());
    assert_eq!(store.writes(), 0);

    store
        .fail_reads
        .store(false, std::sync::atomic::Ordering::SeqCst);
    assert!(matches!(
        pair_once(addr, &pairing_token).await,
        ServerFrame::PairingComplete { .. }
    ));
    assert_eq!(store.reads(), 2);
    assert_eq!(store.writes(), 1);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "paired\n");
}

// ---------- Desktop approval gate ----------

type Socket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

fn ephemeral_tokens() -> Arc<PairedTokens> {
    Arc::new(PairedTokens::new_ephemeral())
}

/// Present the pairing token and send `PairingStart`, without waiting
/// for anything after the `AuthOk`.
async fn send_pairing_request(addr: SocketAddr, pairing_token: &str) -> Socket {
    let mut ws = connect(addr).await;
    send_frame(
        &mut ws,
        &ClientFrame::Auth {
            token: format!("PAIRING:{pairing_token}"),
        },
    )
    .await;
    match recv_frame(&mut ws).await {
        ServerFrame::AuthOk { .. } => {}
        other => panic!("expected AuthOk during pairing, got {other:?}"),
    }
    send_frame(
        &mut ws,
        &ClientFrame::PairingStart {
            op_id: 1,
            body: PairingStartBody {
                device_name: "Phone".into(),
                platform: "android".into(),
                model: None,
            },
        },
    )
    .await;
    ws
}

/// Start a pairing request and wait until the desktop is asked about it.
/// Returns the socket, the request id and the code the phone was shown.
async fn start_pairing(
    addr: SocketAddr,
    pairing_token: &str,
    approvals: &PairingApprovals,
) -> (Socket, String, String) {
    let mut ws = send_pairing_request(addr, pairing_token).await;
    let code = match recv_frame(&mut ws).await {
        ServerFrame::PairingCode { code } => code,
        other => panic!("expected PairingCode, got {other:?}"),
    };
    let request_id = wait_for_request(approvals).await;
    (ws, request_id, code)
}

async fn wait_for_request(approvals: &PairingApprovals) -> String {
    for _ in 0..400 {
        if let Some(id) = approvals.pending_ids().pop() {
            return id;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("server never raised an approval request");
}

async fn wait_until_no_request(approvals: &PairingApprovals) {
    for _ in 0..400 {
        if approvals.pending_ids().is_empty() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("approval request was never withdrawn");
}

fn expect_refusal(frame: ServerFrame, code: &str) {
    match frame {
        ServerFrame::AuthFail { reason } => {
            assert!(reason.starts_with(code), "expected {code}, got {reason:?}")
        }
        other => panic!("expected AuthFail {code}, got {other:?}"),
    }
}

/// A photo of a refused QR must not work: the token is gone.
async fn assert_token_refused(addr: SocketAddr, pairing_token: &str) {
    let mut ws = connect(addr).await;
    send_frame(
        &mut ws,
        &ClientFrame::Auth {
            token: format!("PAIRING:{pairing_token}"),
        },
    )
    .await;
    match recv_frame(&mut ws).await {
        ServerFrame::AuthFail { .. } => {}
        other => panic!("expected the old pairing token to be refused, got {other:?}"),
    }
}

#[tokio::test]
async fn pairing_waits_for_desktop_approval_and_shows_a_code() {
    let approvals = Arc::new(PairingApprovals::new());
    let (addr, window, paired, _conns) =
        spawn_server_with(ephemeral_tokens(), Arc::clone(&approvals)).await;
    let (mut ws, request_id, code) = start_pairing(addr, &window.open(), &approvals).await;

    let digits: String = code.chars().filter(char::is_ascii_digit).collect();
    assert_eq!(digits.len(), 6, "a six digit code, got {code:?}");
    assert!(paired.list().is_empty(), "nothing is stored before approval");
    assert!(approvals.respond(&request_id, true));
    match recv_frame(&mut ws).await {
        ServerFrame::PairingComplete { .. } => {}
        other => panic!("expected PairingComplete, got {other:?}"),
    }
    assert_eq!(paired.list().len(), 1);
}

#[tokio::test]
async fn a_declined_request_is_refused_and_its_code_stops_working() {
    let approvals = Arc::new(PairingApprovals::new());
    let (addr, window, paired, _conns) =
        spawn_server_with(ephemeral_tokens(), Arc::clone(&approvals)).await;
    let token = window.open();
    let (mut ws, request_id, _code) = start_pairing(addr, &token, &approvals).await;

    assert!(approvals.respond(&request_id, false));
    // The code tells the phone this is the desktop's final answer, so it
    // must not try its next endpoint and prompt the user again.
    expect_refusal(recv_frame(&mut ws).await, "pairing_declined");
    assert!(paired.list().is_empty());
    assert!(!window.is_token_of_open_window(&token));
    assert_token_refused(addr, &token).await;
}

#[tokio::test]
async fn an_unanswered_request_times_out_and_stores_nothing() {
    let approvals = Arc::new(PairingApprovals::new().with_timeout(Duration::from_millis(150)));
    let (addr, window, paired, _conns) =
        spawn_server_with(ephemeral_tokens(), Arc::clone(&approvals)).await;
    let token = window.open();
    let (mut ws, request_id, _code) = start_pairing(addr, &token, &approvals).await;

    expect_refusal(recv_frame(&mut ws).await, "pairing_timeout");
    assert!(!approvals.respond(&request_id, true), "nothing left to approve");
    assert!(paired.list().is_empty());
    assert_token_refused(addr, &token).await;
}

#[tokio::test]
async fn closing_the_pairing_window_cancels_a_pending_request() {
    let approvals = Arc::new(PairingApprovals::new());
    let (addr, window, paired, _conns) =
        spawn_server_with(ephemeral_tokens(), Arc::clone(&approvals)).await;
    let (mut ws, request_id, _code) = start_pairing(addr, &window.open(), &approvals).await;

    // What `close_pairing_window` does when the user closes the dialog.
    window.close();
    approvals.cancel_all();

    expect_refusal(recv_frame(&mut ws).await, "pairing_canceled");
    assert!(!approvals.respond(&request_id, true), "nothing left to approve");
    assert!(paired.list().is_empty());
}

#[tokio::test]
async fn an_approval_does_not_outlive_its_pairing_window() {
    let approvals = Arc::new(PairingApprovals::new());
    let (addr, window, paired, _conns) =
        spawn_server_with(ephemeral_tokens(), Arc::clone(&approvals)).await;
    let (mut ws, request_id, _code) = start_pairing(addr, &window.open(), &approvals).await;

    // The window goes away but the request is still answered "yes".
    window.close();
    assert!(approvals.respond(&request_id, true));

    expect_refusal(recv_frame(&mut ws).await, "pairing_canceled");
    assert!(paired.list().is_empty());
}

#[tokio::test]
async fn a_phone_that_gives_up_withdraws_its_request_and_its_code() {
    let approvals = Arc::new(PairingApprovals::new());
    let (addr, window, paired, _conns) =
        spawn_server_with(ephemeral_tokens(), Arc::clone(&approvals)).await;
    let token = window.open();
    let (ws, request_id, _code) = start_pairing(addr, &token, &approvals).await;

    drop(ws);
    wait_until_no_request(&approvals).await;

    // Approving now must not store a device whose token nobody received.
    assert!(!approvals.respond(&request_id, true));
    assert!(paired.list().is_empty());
    assert_token_refused(addr, &token).await;
}

#[tokio::test]
async fn a_second_request_on_the_same_code_refuses_both() {
    let approvals = Arc::new(PairingApprovals::new());
    let (addr, window, paired, _conns) =
        spawn_server_with(ephemeral_tokens(), Arc::clone(&approvals)).await;
    let token = window.open();
    let (mut first, first_id, _code) = start_pairing(addr, &token, &approvals).await;

    // Someone with a photo of the QR sends a request of their own. It must
    // not replace the first one, or the user could approve the wrong phone.
    let mut second = send_pairing_request(addr, &token).await;

    expect_refusal(recv_frame(&mut second).await, "pairing_contested");
    expect_refusal(recv_frame(&mut first).await, "pairing_contested");
    assert!(!approvals.respond(&first_id, true), "nothing left to approve");
    assert!(approvals.pending_ids().is_empty());
    assert!(paired.list().is_empty());
    assert_token_refused(addr, &token).await;
}
