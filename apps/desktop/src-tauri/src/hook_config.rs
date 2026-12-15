//! Agent hook installation — silently wires hook configs at app startup.
//!
//! `ensure_hooks_installed()` is called once per launch. It writes a small
//! shell helper script for each registered agent and appends our hook entries
//! to the agent's config file — non-destructively. Existing entries from
//! cmux, the user, or any other tool are preserved.
//!
//! Design goals:
//! - **Idempotent**: calling it N times has the same effect as calling it once.
//! - **Non-destructive**: the installer never removes or modifies existing hook
//!   entries.
//! - **Silent**: all errors are logged to stderr and swallowed. Never crashes
//!   the app, never shows a prompt.
//! - **Atomic writes**: config changes go through a temp-file rename so a
//!   crash mid-write can't produce a corrupt config.
//!
//! `migrate_away_from_hooks()` is the one path that does remove entries. The
//! agents that report their own state over OSC 7501 no longer need a hook, so
//! the entries we once wrote into their config files are retired. It matches by
//! hook-script path across both the prod and dev namespaces, runs once per
//! install, holds an exclusive lock for the whole pass, and keeps a backup
//! beside every file it rewrites. Entries belonging to the user or to any other
//! tool are preserved, and any shape the installer would have refused aborts
//! the removal with the file untouched.
//!
//! Two removal shapes, because there were two install shapes. Nested JSON is
//! pruned command by command, since our entries sit among the user's in a
//! structure we do not own. A marker-delimited block is cut as a byte range:
//! the markers bound exactly what we wrote, so everything outside them survives
//! untouched, and a block missing one of its markers is refused rather than
//! bounded by a guess.

use crate::agents::{self, HookInstall};
use serde_json::Value;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

// ─── Native-config install view ──────────────────────────────────────────────
//
// The agent registry (`crate::agents`) is the single source of truth. This
// module materialises the subset of agents whose hooks install via a settings
// -file merge into `AGENT_HOOK_CONFIGS`: nested matcher+hooks JSON entries with
// `{type:"command", command:"…", timeout:N}`, written into the agent's own
// config file.
//
// Claude and Codex were the two that used it, and both now report their state
// over OSC 7501 instead, so the list is currently empty and the merge runs for
// nobody. The install mode stays supported, and covered, because it is the
// shape any future settings-file agent would arrive in.
//
// Plugin, TOML-block and flat-JSON agents install differently and are handled by
// `install_registry_hook_agents`, not this list.

pub struct AgentHookEvent {
    /// Name used as the key in the agent's config (e.g. `"UserPromptSubmit"`).
    pub event_name: &'static str,
}

pub struct AgentHookConfig {
    /// Human-readable name for log messages.
    pub agent_name: &'static str,
    /// Stem used to name the hook script: `<stem>-hook`.
    pub hook_stem: &'static str,
    /// Value injected as `"agent"` in the POST payload.
    pub agent_id: &'static str,
    /// Tilde path to the agent's hook config file.
    pub config_tilde_path: &'static str,
    /// Timeout (ms) written into each hook entry.
    pub timeout_ms: u64,
    pub events: Vec<AgentHookEvent>,
}

/// The native-config install view, derived from the agent registry. Only agents
/// with a `HookInstall::NativeConfig` appear here, in registry order.
pub static AGENT_HOOK_CONFIGS: LazyLock<Vec<AgentHookConfig>> = LazyLock::new(|| {
    agents::AGENTS
        .iter()
        .filter_map(|a| {
            let hook = a.hook.as_ref()?;
            let HookInstall::NativeConfig { config_tilde_path } = &hook.install else {
                return None;
            };
            Some(AgentHookConfig {
                agent_name: a.display_name,
                // Script filename stem — the agent's primary process name keeps
                // the on-disk name stable (`claude-hook`, `codex-hook`).
                hook_stem: a.process_names.first().copied().unwrap_or(a.id),
                agent_id: a.id,
                config_tilde_path,
                timeout_ms: hook.timeout_ms,
                events: hook
                    .events
                    .iter()
                    .map(|e| AgentHookEvent { event_name: e.name })
                    .collect(),
            })
        })
        .collect()
});

// ─── Public entry point ───────────────────────────────────────────────────────

/// Silently installs/verifies hooks for all registered agents.
/// Called once at app startup. Never panics, never returns an error to the caller.
pub async fn ensure_hooks_installed() {
    let home = match dirs::home_dir() {
        Some(h) => h,
        None => {
            eprintln!(
                "[hook_config] could not determine home directory — skipping hook install"
            );
            return;
        }
    };
    let hooks_dir = home
        .join(format!(".{}", crate::identity::NAMESPACE))
        .join("hooks");
    for config in AGENT_HOOK_CONFIGS.iter() {
        if let Err(e) = install_for_agent(config, &home, &hooks_dir).await {
            eprintln!(
                "[hook_config] failed to install hooks for {}: {e}",
                config.agent_name
            );
        }
    }
    install_registry_hook_agents(&home).await;
}

const TOML_BLOCK_BEGIN: &str = "# >>> agent-terminal hooks";
const TOML_BLOCK_END: &str = "# <<< agent-terminal hooks";

/// Installs the registry's non-native hook integrations (plugin, TOML block,
/// flat JSON). Each is only written when the agent's config directory already
/// exists, so we never create an agent's config tree for a user who does not
/// have it.
async fn install_registry_hook_agents(home: &Path) {
    for a in agents::AGENTS {
        let Some(hook) = a.hook.as_ref() else { continue };
        let result = match &hook.install {
            HookInstall::NativeConfig { .. } => continue, // handled via AGENT_HOOK_CONFIGS
            HookInstall::Plugin { dir_tilde_path, install_name, asset } => {
                install_plugin_asset(&expand_tilde(dir_tilde_path, home), install_name, asset).await
            }
            HookInstall::TomlBlock { config_tilde_path, hooks_dir_tilde_path, script_name, events } => {
                install_toml_block(home, a.id, config_tilde_path, hooks_dir_tilde_path, script_name, events).await
            }
            HookInstall::FlatJson { config_tilde_path, hooks_dir_tilde_path, script_name, events } => {
                install_flat_json(home, a.id, config_tilde_path, hooks_dir_tilde_path, script_name, events).await
            }
        };
        if let Err(e) = result {
            eprintln!("[hook_config] failed to install {} hook: {e}", a.display_name);
        }
    }
}

/// Generates a hook script for agents that report a resolved state as the first
/// argument (Kimi, Mastra). Unlike `build_hook_script`, it does not read the
/// agent's JSON from stdin: it emits a well-formed payload from `$1` and the tab
/// env var alone. Fire-and-forget POST to the hook server.
fn build_action_hook_script(agent_id: &str) -> String {
    format!(
        "#!/bin/sh\n\
# Written by Agent Terminal. Do not edit; regenerated on each launch.\n\
# Reports a resolved agent state (passed as $1) to the hook server.\n\
EVENT=\"$1\"\n\
case \"$AGENT_TERMINAL_TAB_ID\" in\n\
  '') TAB_SUFFIX=\"\" ;;\n\
  *[!A-Za-z0-9:_-]*) TAB_SUFFIX=\"\" ;;\n\
  *) TAB_SUFFIX=\",\\\"tab_id\\\":\\\"$AGENT_TERMINAL_TAB_ID\\\"\" ;;\n\
esac\n\
PAYLOAD=\"{{\\\"agent\\\":\\\"{agent_id}\\\",\\\"event\\\":\\\"$EVENT\\\"${{TAB_SUFFIX}}}}\"\n\
{{ curl -sf --max-time 5 -X POST http://127.0.0.1:{port}/hook \\\n\
    -H 'Content-Type: application/json' \\\n\
    -d \"$PAYLOAD\" \\\n\
    >/dev/null 2>&1 & }} 2>/dev/null\n\
exit 0\n",
        agent_id = agent_id,
        port = crate::identity::HOOK_PORT,
    )
}

/// Writes the action hook script to `hooks_dir/name`, idempotently, chmod +x.
async fn write_action_script(
    hooks_dir: &Path,
    name: &str,
    agent_id: &str,
) -> std::io::Result<PathBuf> {
    tokio::fs::create_dir_all(hooks_dir).await?;
    let path = hooks_dir.join(name);
    let content = build_action_hook_script(agent_id);
    let needs_write = match tokio::fs::read_to_string(&path).await {
        Ok(existing) => existing != content,
        Err(_) => true,
    };
    if needs_write {
        tokio::fs::write(&path, &content).await?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(&path)?.permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&path, perms)?;
    }
    Ok(path)
}

/// Quotes a string as a TOML basic string.
fn toml_basic_string(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Replaces the marker-delimited managed block in `existing` with `block`, or
/// appends `block` when no managed block is present. `block` must include the
/// begin/end markers and a trailing newline.
fn replace_managed_block(existing: &str, begin: &str, end: &str, block: &str) -> String {
    if let Some(b) = existing.find(begin) {
        // Find the end marker AFTER the begin marker, so a stray end marker
        // earlier in unrelated content can't cause a mismatch.
        if let Some(rel) = existing[b..].find(end) {
            let e = b + rel;
            let mut tail = e + end.len();
            if existing[tail..].starts_with('\n') {
                tail += 1;
            }
            return format!("{}{block}{}", &existing[..b], &existing[tail..]);
        }
    }
    if existing.is_empty() {
        block.to_string()
    } else if existing.ends_with('\n') {
        format!("{existing}\n{block}")
    } else {
        format!("{existing}\n\n{block}")
    }
}

/// Registers hooks as a managed block of `[[hooks]]` tables in an agent's TOML
/// config. Kimi Code was the one caller and now reports its own state, so no
/// profile reaches this today; it stays for the next TOML-config agent, and
/// because the removal pass is written against exactly the block it emits.
async fn install_toml_block(
    home: &Path,
    agent_id: &str,
    config_tilde: &str,
    hooks_dir_tilde: &str,
    script_name: &str,
    events: &[(&str, &str)],
) -> std::io::Result<()> {
    let config_path = expand_tilde(config_tilde, home);
    match config_path.parent() {
        Some(dir) if dir.exists() => {}
        _ => return Ok(()),
    }
    let script_path = write_action_script(&expand_tilde(hooks_dir_tilde, home), script_name, agent_id).await?;

    let mut body = String::new();
    for (event, action) in events {
        // Single-quote the path so a home dir with spaces does not split argv.
        let command = format!("bash '{}' {}", script_path.display(), action);
        body.push_str(&format!(
            "[[hooks]]\nevent = {}\ncommand = {}\ntimeout = 10\n\n",
            toml_basic_string(event),
            toml_basic_string(&command),
        ));
    }
    let block = format!("{TOML_BLOCK_BEGIN}\n{body}{TOML_BLOCK_END}\n");

    let existing = tokio::fs::read_to_string(&config_path).await.unwrap_or_default();
    let updated = replace_managed_block(&existing, TOML_BLOCK_BEGIN, TOML_BLOCK_END, &block);
    if updated != existing {
        tokio::fs::write(&config_path, updated).await?;
    }
    Ok(())
}

/// Mastra: register hooks in a flat JSON hooks file, non-destructively.
async fn install_flat_json(
    home: &Path,
    agent_id: &str,
    config_tilde: &str,
    hooks_dir_tilde: &str,
    script_name: &str,
    events: &[(&str, &str)],
) -> std::io::Result<()> {
    let config_path = expand_tilde(config_tilde, home);
    match config_path.parent() {
        Some(dir) if dir.exists() => {}
        _ => return Ok(()),
    }
    let script_path = write_action_script(&expand_tilde(hooks_dir_tilde, home), script_name, agent_id).await?;

    let raw = if config_path.exists() {
        tokio::fs::read_to_string(&config_path).await?
    } else {
        "{}".to_string()
    };
    let mut root: Value = serde_json::from_str(&raw)
        .map_err(|e| std::io::Error::other(format!("invalid JSON in {}: {e}", config_path.display())))?;
    if !root.is_object() {
        return Err(std::io::Error::other(format!("{} root is not a JSON object", config_path.display())));
    }

    let mut modified = false;
    {
        let obj = root.as_object_mut().unwrap();
        for (event, action) in events {
            // Single-quote the path so a home dir with spaces does not split argv.
            let command = format!("bash '{}' {}", script_path.display(), action);
            let arr = obj
                .entry(event.to_string())
                .or_insert_with(|| Value::Array(vec![]))
                .as_array_mut()
                .ok_or_else(|| std::io::Error::other(format!("hooks.{event} is not an array")))?;
            let present = arr.iter().any(|e| {
                e.get("type").and_then(Value::as_str) == Some("command")
                    && e.get("command").and_then(Value::as_str) == Some(command.as_str())
            });
            if !present {
                arr.push(serde_json::json!({
                    "type": "command",
                    "command": command,
                    "timeout": 10000,
                }));
                modified = true;
            }
        }
    }
    if modified {
        let serialized = serde_json::to_string_pretty(&root)?;
        let tmp = config_path.with_extension(format!("agent-terminal-{}.tmp", std::process::id()));
        tokio::fs::write(&tmp, format!("{serialized}\n")).await?;
        tokio::fs::rename(&tmp, &config_path).await?;
    }
    Ok(())
}

/// Writes a plugin `asset` to `plugin_dir/name`, idempotently. Skips entirely
/// when the agent is absent (its config dir, the parent of `plugin_dir`, does
/// not exist), and skips the write when the asset is already current.
async fn install_plugin_asset(
    plugin_dir: &Path,
    name: &str,
    asset: &str,
) -> std::io::Result<()> {
    match plugin_dir.parent() {
        Some(config_dir) if config_dir.exists() => {}
        _ => return Ok(()),
    }
    tokio::fs::create_dir_all(plugin_dir).await?;
    let path = plugin_dir.join(name);
    if let Ok(existing) = tokio::fs::read_to_string(&path).await {
        if existing == asset {
            return Ok(());
        }
    }
    tokio::fs::write(&path, asset).await?;
    Ok(())
}

async fn install_for_agent(
    config: &AgentHookConfig,
    home: &Path,
    hooks_dir: &Path,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let script_path = hooks_dir.join(format!("{}-hook", config.hook_stem));
    let config_path = expand_tilde(config.config_tilde_path, home);
    write_hook_script_to(config, &script_path).await?;
    merge_hook_config_at(config, &config_path, &script_path).await?;
    Ok(())
}

// ─── Hook script generation ───────────────────────────────────────────────────

/// Writes the hook shell script to `script_path`, creating parent dirs as needed.
/// Skips the write if the file already contains the current content (idempotent).
pub(crate) async fn write_hook_script_to(
    config: &AgentHookConfig,
    script_path: &Path,
) -> std::io::Result<()> {
    let content = build_hook_script(config.agent_id);

    if let Some(parent) = script_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    // Skip write if content is already up to date (S2 test case).
    if let Ok(existing) = tokio::fs::read_to_string(script_path).await {
        if existing == content {
            return Ok(());
        }
    }

    tokio::fs::write(script_path, &content).await?;

    // chmod +x (S1, S3 test cases).
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let meta = std::fs::metadata(script_path)?;
        let mut perms = meta.permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(script_path, perms)?;
    }

    Ok(())
}

/// Generates the hook shell script content for `agent_id`.
///
/// The script reads the agent's JSON payload from stdin, prepends `agent`,
/// `event`, and (when set) `tab_id` fields, then fires a curl POST to the
/// hook server in a detached background subshell. The script exits in
/// milliseconds regardless of what curl does — Claude Code (and any other
/// agent) is never blocked waiting on the hook server.
///
/// `tab_id` comes from `$AGENT_TERMINAL_TAB_ID`, which `pty_manager` injects
/// into every shell it spawns. When the agent is running OUTSIDE
/// agent-terminal (iTerm, Terminal.app, etc.), the env var is unset and the
/// `tab_id` field is omitted entirely. Server-side that becomes
/// `HookPayload::tab_id == None` and `AgentTurnMod` drops the event. This is
/// the load-bearing piece of the cross-terminal-noise fix — without it, the
/// only correlation signal was CWD prefix matching, which can't distinguish
/// two terminals at the same path.
///
/// Why detach instead of `--connect-timeout`/`--max-time`: ECONNREFUSED is
/// instant on macOS, so a missing server doesn't hang. The hang we hit in
/// 2026-04-26 was from a zombie process holding port 47384 in LISTEN state
/// without responding — curl established the TCP connection then waited ~60s
/// for a response that never came. A timeout would bound the hang per call,
/// but every hook would still pay that cost. Fire-and-forget eliminates the
/// problem structurally: the script's only job is one-way notification, so
/// it has no business waiting for the HTTP response. `--max-time 5` stays as
/// a ceiling on background curl lifetime so they don't accumulate as zombies
/// if the server is hung and hooks fire repeatedly.
///
/// Why `127.0.0.1` and not `localhost`: the server binds `127.0.0.1:<HOOK_PORT>`
/// (IPv4 only — port is 47384 in prod, 47385 in dev, see `identity.rs`). On
/// macOS, `localhost` resolves to `::1` first, so curl tries IPv6 and gets
/// ECONNREFUSED before falling back to IPv4 (Happy Eyeballs). The fallback
/// works, but every hook eats the latency for nothing. Pinning the script to
/// `127.0.0.1` matches the server's address family directly.
fn build_hook_script(agent_id: &str) -> String {
    // The sed command removes the leading `{` from the agent's JSON payload so
    // we can inject our own fields at the front. The result is a valid JSON object:
    //   {"agent":"claude-code","event":"UserPromptSubmit","tab_id":"…","session_id":"…","cwd":"…"}
    //
    // CRITICAL: the inner echo uses bare "$INPUT" (shell-quoted), NOT \"$INPUT\".
    // The backslash-quote form prints LITERAL quote characters around the value,
    // so sed never sees the leading `{` and the merged payload is malformed JSON.
    // That bug shipped originally and silently broke every hook delivery —
    // serde rejected the bad JSON, ps-fallback kept the UI working, nobody
    // noticed until the integration tests caught it.
    //
    // TAB_FIELD is built BEFORE PAYLOAD so the `tab_id` field is omitted
    // entirely when AGENT_TERMINAL_TAB_ID is unset. Inserting an empty string
    // would produce a `"tab_id":""` field; the server's gate explicitly
    // rejects empty strings too, but emitting nothing is cleaner.
    //
    // Defense-in-depth: the env value is validated against a strict charset
    // before going into the JSON. Today, tab ids are composite frontend
    // identifiers (`<projectId>:<tabId>`) — never user-controllable — so a
    // hostile value can't actually arrive. But the script interpolates the
    // value raw into a JSON string, which would corrupt the payload (or
    // inject extra fields) if a `"`, `\`, or newline ever slipped through.
    // The case statement omits the field on any unexpected character, so a
    // future change to the tab-id format that introduces unsafe chars
    // degrades to "no correlation" rather than "malformed POST".
    format!(
        "#!/bin/sh\n\
# Written by Agent Terminal. Do not edit — regenerated on each launch.\n\
# Fire-and-forget: script returns immediately so Claude/Codex never block on hook delivery.\n\
INPUT=$(cat)\n\
EVENT=\"$1\"\n\
STRIPPED=$(printf '%s' \"$INPUT\" | sed 's/^{{//')\n\
case \"$AGENT_TERMINAL_TAB_ID\" in\n\
  '') TAB_FIELD=\"\" ;;\n\
  *[!A-Za-z0-9:_-]*) TAB_FIELD=\"\" ;;\n\
  *) TAB_FIELD=\"\\\"tab_id\\\":\\\"$AGENT_TERMINAL_TAB_ID\\\",\" ;;\n\
esac\n\
PAYLOAD=\"{{\\\"agent\\\":\\\"{agent_id}\\\",\\\"event\\\":\\\"$EVENT\\\",${{TAB_FIELD}}$STRIPPED\"\n\
{{ curl -sf --max-time 5 -X POST http://127.0.0.1:{port}/hook \\\n\
    -H 'Content-Type: application/json' \\\n\
    -d \"$PAYLOAD\" \\\n\
    >/dev/null 2>&1 & }} 2>/dev/null\n\
exit 0\n",
        port = crate::identity::HOOK_PORT,
    )
}

// ─── Config merge ─────────────────────────────────────────────────────────────

/// Appends our hook entries to `config_path` for `config`.
///
/// Idempotency contract:
/// 1. Config does not exist → create with only our hooks.
/// 2. Config exists, no `"hooks"` key → add `"hooks"` with our entries; preserve all other keys.
/// 3. Config has `"hooks"` but missing an event key → add that event key.
/// 4. Config has the event key but not our command → append our entry.
/// 5. Our command already present → do nothing (no duplicate).
/// 6. Existing entries from cmux or user are always preserved.
/// 7. `"hooks"` keys for events we don't register are untouched.
/// 8. Invalid JSON → error returned, file not modified.
pub(crate) async fn merge_hook_config_at(
    config: &AgentHookConfig,
    config_path: &Path,
    script_path: &Path,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    // Read existing config or treat as empty object.
    let raw = if config_path.exists() {
        tokio::fs::read_to_string(config_path).await?
    } else {
        "{}".to_string()
    };

    // Fail fast on malformed JSON (C8 test case) — we never clobber a corrupt file.
    let mut root: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("invalid JSON in {}: {e}", config_path.display()))?;

    if !root.is_object() {
        return Err(format!(
            "{} root is not a JSON object",
            config_path.display()
        )
        .into());
    }

    let script_path_str = script_path.to_string_lossy().to_string();
    let mut modified = false;

    {
        let root_obj = root.as_object_mut().unwrap();
        let hooks = root_obj
            .entry("hooks")
            .or_insert_with(|| Value::Object(serde_json::Map::new()));

        let hooks_obj = hooks
            .as_object_mut()
            .ok_or("\"hooks\" is not a JSON object")?;

        for event in &config.events {
            let our_command = format!("{} {}", script_path_str, event.event_name);

            let arr = hooks_obj
                .entry(event.event_name)
                .or_insert_with(|| Value::Array(vec![]));

            let arr = arr
                .as_array_mut()
                .ok_or_else(|| format!("\"hooks.{}\" is not a JSON array", event.event_name))?;

            // Idempotency check — skip if our command is already present in the
            // nested hooks[] array (C5, C10, D3, D4). Same check for both
            // Claude and Codex since they share the schema.
            let already_installed = command_in_nested_entry(arr, &our_command);

            if !already_installed {
                arr.push(build_hook_entry(config, &our_command));
                modified = true;
            }
        }
    }

    if !modified {
        return Ok(());
    }

    // Create parent directory if needed.
    if let Some(parent) = config_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    // Atomic write: temp file → rename.
    let serialized = serde_json::to_string_pretty(&root)?;
    // Per-PID temp filename so two instances writing the same config file
    // concurrently don't corrupt each other's atomic writes.
    //
    // TODO(DaniAkash): atomic write protects the temp file from corruption
    // but not the read-modify-write of the config file itself. If two
    // instances read concurrently, the second rename's content overwrites
    // the first instance's entry — self-heals on the loser's next launch
    // (re-add path), but means hooks in the missing-entry window are
    // dropped. Proper fix: advisory file lock around the load → merge →
    // write_atomic block (fs4 crate's `FileExt::lock_exclusive`).
    let tmp_path = config_path.with_extension(format!(
        "agent-terminal-{}.tmp",
        std::process::id()
    ));
    tokio::fs::write(&tmp_path, format!("{serialized}\n")).await?;
    tokio::fs::rename(&tmp_path, config_path).await?;

    Ok(())
}

/// Builds a single hook entry in the nested matcher+hooks JSON format.
///
/// Both Claude Code and Codex CLI use this exact schema. Codex implements
/// Claude's hook protocol verbatim (see codex-rs/hooks/ — the engine is named
/// `ClaudeHooksEngine`). Empty matcher string means "match all" (fires for
/// every tool/event).
fn build_hook_entry(config: &AgentHookConfig, command: &str) -> Value {
    serde_json::json!({
        "matcher": "",
        "hooks": [
            {
                "type": "command",
                "command": command,
                "timeout": config.timeout_ms,
            }
        ]
    })
}

/// Returns true if `our_command` is found inside any entry's nested `hooks` array.
/// Used for Claude's matcher+hooks format.
fn command_in_nested_entry(arr: &[Value], our_command: &str) -> bool {
    arr.iter().any(|entry| {
        entry
            .get("hooks")
            .and_then(|h| h.as_array())
            .map(|inner| {
                inner.iter().any(|h| {
                    h.get("command").and_then(|v| v.as_str()) == Some(our_command)
                })
            })
            .unwrap_or(false)
    })
}

fn expand_tilde(path: &str, home: &Path) -> PathBuf {
    if let Some(rest) = path.strip_prefix("~/") {
        home.join(rest)
    } else {
        PathBuf::from(path)
    }
}

// ─── Hook removal migration ───────────────────────────────────────────────────

/// Bumped when a new removal pass must run on machines that already applied the
/// previous one. The marker file records the highest version applied.
///
/// 2 retires Kimi Code's managed block, which version 1 left installed because
/// Kimi had no protocol support when that pass shipped. An install that already
/// recorded 1 has to run again to reach it, and re-running the version 1 work is
/// free: a config with nothing of ours left in it is not rewritten.
const HOOK_MIGRATION_VERSION: u32 = 2;

/// Namespaces whose entries the migration removes. Both, always:
/// `identity::NAMESPACE` is fixed at compile time, so a prod build that cleaned
/// only its own entries would leave the dev build's behind forever, and a dev
/// build the reverse.
const INSTALL_NAMESPACES: [&str; 2] = ["agent-terminal", "agent-terminal-dev"];

/// Whether this build may migrate an agent's default config root. False for a
/// dev build: it shares those files with any installed prod build, and the
/// removal clears both namespaces by design, so migrating the default root would
/// disarm a prod install that still depends on its hooks. A dev build migrates
/// only a root it was pointed at explicitly, and never deletes the shared hook
/// scripts or plugin assets.
#[cfg(feature = "dev-instance")]
const MIGRATES_DEFAULT_ROOTS: bool = false;
#[cfg(not(feature = "dev-instance"))]
const MIGRATES_DEFAULT_ROOTS: bool = true;

/// One agent config file the migration cleans.
struct HookRemovalTarget {
    agent_name: &'static str,
    /// Env var the agent itself honours for its config root.
    root_env_var: &'static str,
    /// Directory under the home dir used when the env var is unset.
    root_fallback: &'static str,
    config_file: &'static str,
    /// Stem of the hook script we installed: `<stem>-hook`.
    hook_stem: &'static str,
}

/// Deliberately literal rather than derived from `AGENT_HOOK_CONFIGS`: the
/// registry lists only the events the current build installs, while entries
/// written by older builds outlive it on disk. Matching on the registry would
/// leave a since-removed event registered forever.
static HOOK_REMOVAL_TARGETS: &[HookRemovalTarget] = &[
    HookRemovalTarget {
        agent_name: "Claude Code",
        root_env_var: "CLAUDE_CONFIG_DIR",
        root_fallback: ".claude",
        config_file: "settings.json",
        hook_stem: "claude",
    },
    HookRemovalTarget {
        agent_name: "Codex CLI",
        root_env_var: "CODEX_HOME",
        root_fallback: ".codex",
        config_file: "hooks.json",
        hook_stem: "codex",
    },
];

/// One agent config whose hooks live in a marker-delimited block rather than in
/// JSON, and the action script those entries run.
struct BlockRemovalTarget {
    agent_name: &'static str,
    /// Env var the agent itself honours for its config root.
    root_env_var: &'static str,
    /// Directory under the home dir used when the env var is unset.
    root_fallback: &'static str,
    config_file: &'static str,
    /// Directory holding the action script, relative to the config root.
    script_dir: &'static str,
    script_name: &'static str,
}

/// Literal for the same reason `HOOK_REMOVAL_TARGETS` is: the registry no longer
/// carries Kimi's install, and the block on disk outlives it either way. The
/// markers are the whole match, so no event list is needed to find it.
static BLOCK_REMOVAL_TARGETS: &[BlockRemovalTarget] = &[BlockRemovalTarget {
    agent_name: "Kimi Code",
    root_env_var: "KIMI_CODE_HOME",
    root_fallback: ".kimi-code",
    config_file: "config.toml",
    script_dir: "hooks",
    script_name: "agent-terminal-state",
}];

const OPENCODE_PLUGIN_TILDE_DIR: &str = "~/.config/opencode/plugin";
const OPENCODE_PLUGIN_NAME: &str = "agent-terminal-state.js";
const BACKUP_SUFFIX: &str = ".agent-terminal-backup";

/// Removes the hook entries, scripts and plugin assets belonging to the agents
/// that now report their own state over OSC 7501. Called once at app startup;
/// the marker file keeps it to a single pass per install.
pub async fn migrate_away_from_hooks() {
    let (Some(home), Some(marker)) = (dirs::home_dir(), migration_marker_path()) else {
        eprintln!("[hook_config] could not determine home directory, skipping hook migration");
        return;
    };
    let _ = tokio::task::spawn_blocking(move || remove_installed_hooks(&home, &marker)).await;
}

fn remove_installed_hooks(home: &Path, marker: &Path) {
    if applied_migration_version(marker) >= HOOK_MIGRATION_VERSION {
        return;
    }
    let Some(_lock) = acquire_migration_lock(marker) else {
        eprintln!("[hook_config] could not lock the hook migration, retrying next launch");
        return;
    };
    // Another instance may have finished the pass while we waited on the lock.
    if applied_migration_version(marker) >= HOOK_MIGRATION_VERSION {
        return;
    }

    // Stems whose script nothing references any more. A script lives under the
    // home dir while the config root can be pointed elsewhere, so a stem earns
    // its place here only when the default root is the one we just cleaned and
    // the clean did not abort. Deleting a script a surviving entry still names
    // would make the agent fail that hook on every event.
    let mut retired: Vec<&'static str> = Vec::new();
    let mut attempted = false;
    // Every target that was tried came back clean. A refused config leaves our
    // entries live, and recording the pass over it would skip the retry they
    // need forever.
    let mut all_clean = true;
    for target in HOOK_REMOVAL_TARGETS {
        let default_root = home.join(target.root_fallback);
        let Some(root) = agent_config_root(target, home) else {
            continue;
        };
        attempted = true;
        let config_path = root.join(target.config_file);
        let scripts = our_hook_script_paths(home, target.hook_stem);
        match remove_hooks_from_config(&config_path, &scripts) {
            Ok(changed) => {
                if root == default_root {
                    retired.push(target.hook_stem);
                }
                if changed {
                    eprintln!("[hook_config] retired {} hook entries", target.agent_name);
                }
            }
            Err(e) => {
                all_clean = false;
                eprintln!(
                    "[hook_config] left {} hook entries in place, retrying next launch: {e}",
                    target.agent_name
                );
            }
        }
    }

    for target in BLOCK_REMOVAL_TARGETS {
        let default_root = home.join(target.root_fallback);
        let Some(root) = block_config_root(target, home) else {
            continue;
        };
        attempted = true;
        match remove_managed_block_from_config(&root.join(target.config_file)) {
            Ok(changed) => {
                // The same condition the JSON path retires a script under. The
                // installer only ever wrote to the default root, so a cleaned
                // override root says nothing about what the default one still
                // names, and the script has to stay.
                if root == default_root {
                    retire_action_script(&default_root.join(target.script_dir), target.script_name);
                }
                if changed {
                    eprintln!("[hook_config] retired {} hook entries", target.agent_name);
                }
            }
            Err(e) => {
                all_clean = false;
                eprintln!(
                    "[hook_config] left {} hook entries in place, retrying next launch: {e}",
                    target.agent_name
                );
            }
        }
    }

    remove_orphaned_hook_scripts(home, &retired);
    if MIGRATES_DEFAULT_ROOTS {
        remove_plugin_asset(
            &expand_tilde(OPENCODE_PLUGIN_TILDE_DIR, home),
            OPENCODE_PLUGIN_NAME,
        );
    }

    // A dev build with no root to migrate has done nothing worth recording, and
    // marking the pass done would skip the rehearsal it is pointed at later. A
    // pass that refused a target is safe to repeat: every removal here is
    // idempotent, and a config with nothing of ours left in it is not rewritten.
    if attempted && all_clean {
        record_migration_version(marker, HOOK_MIGRATION_VERSION);
    }
}

/// Resolves an agent's config root from its own override env var, falling back
/// to the default root under the home dir.
fn agent_config_root(target: &HookRemovalTarget, home: &Path) -> Option<PathBuf> {
    resolve_config_root(
        std::env::var_os(target.root_env_var).as_deref(),
        &home.join(target.root_fallback),
    )
}

/// The same resolution for a block target, so a dev build and a relocated root
/// are handled identically on both paths.
fn block_config_root(target: &BlockRemovalTarget, home: &Path) -> Option<PathBuf> {
    resolve_config_root(
        std::env::var_os(target.root_env_var).as_deref(),
        &home.join(target.root_fallback),
    )
}

/// `None` means "do not migrate this root": either the override is a relative
/// path, which a removal must not guess at, or this build is not allowed to
/// touch the default root.
fn resolve_config_root(override_value: Option<&OsStr>, default_root: &Path) -> Option<PathBuf> {
    match override_value {
        Some(value) if !value.is_empty() => {
            let path = PathBuf::from(value);
            path.is_absolute().then_some(path)
        }
        _ => MIGRATES_DEFAULT_ROOTS.then(|| default_root.to_path_buf()),
    }
}

/// Every hook-script path whose commands are ours, across both namespaces.
fn our_hook_script_paths(home: &Path, hook_stem: &str) -> Vec<String> {
    INSTALL_NAMESPACES
        .iter()
        .map(|ns| {
            home.join(format!(".{ns}"))
                .join("hooks")
                .join(format!("{hook_stem}-hook"))
                .to_string_lossy()
                .into_owned()
        })
        .collect()
}

/// True when `command` runs one of our hook scripts, bare or followed by its
/// event argument. Requiring the boundary keeps a sibling path that merely
/// starts with the same characters from matching.
fn is_our_hook_command(command: &str, scripts: &[String]) -> bool {
    scripts.iter().any(|script| {
        command
            .strip_prefix(script.as_str())
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(' '))
    })
}

/// Strips our hook commands out of a parsed agent config, in place, and reports
/// whether anything was removed.
///
/// Fails closed on every shape the installer also refuses: a non-object root, a
/// non-object `hooks`, a non-array event value. Pruning happens at the innermost
/// command level, so an entry that bundles our command alongside another tool's
/// keeps theirs.
fn strip_our_hook_entries(root: &mut Value, scripts: &[String]) -> Result<bool, String> {
    let root_obj = root.as_object_mut().ok_or("root is not a JSON object")?;
    let Some(hooks) = root_obj.get_mut("hooks") else {
        return Ok(false);
    };
    let hooks_obj = hooks
        .as_object_mut()
        .ok_or("\"hooks\" is not a JSON object")?;

    let mut removed = false;
    for (event, value) in hooks_obj.iter_mut() {
        let entries = value
            .as_array_mut()
            .ok_or_else(|| format!("\"hooks.{event}\" is not a JSON array"))?;
        entries.retain_mut(|entry| {
            if let Some(inner) = entry.get_mut("hooks").and_then(Value::as_array_mut) {
                let before = inner.len();
                inner.retain(|h| !command_is_ours(h, scripts));
                removed |= inner.len() != before;
                return !inner.is_empty();
            }
            let ours = command_is_ours(entry, scripts);
            removed |= ours;
            !ours
        });
    }

    if !removed {
        return Ok(false);
    }
    hooks_obj.retain(|_, value| !value.as_array().is_some_and(|a| a.is_empty()));
    if hooks_obj.is_empty() {
        root_obj.remove("hooks");
    }
    Ok(true)
}

fn command_is_ours(entry: &Value, scripts: &[String]) -> bool {
    entry
        .get("command")
        .and_then(Value::as_str)
        .is_some_and(|c| is_our_hook_command(c, scripts))
}

/// Reads `config_path`, strips our entries and writes the result back
/// atomically. Reports whether the file was rewritten; a missing file is not an
/// error, there is simply nothing to remove.
fn remove_hooks_from_config(config_path: &Path, scripts: &[String]) -> Result<bool, String> {
    let raw = match std::fs::read_to_string(config_path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(format!("could not read {}: {e}", config_path.display())),
    };
    let mut root: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("invalid JSON in {}: {e}", config_path.display()))?;
    let changed = strip_our_hook_entries(&mut root, scripts)
        .map_err(|e| format!("{}: {e}", config_path.display()))?;
    if !changed {
        return Ok(false);
    }

    back_up_once(config_path, raw.as_bytes())?;
    let serialized = serde_json::to_string_pretty(&root)
        .map_err(|e| format!("could not serialise {}: {e}", config_path.display()))?;
    replace_file_atomically(config_path, &format!("{serialized}\n"))?;
    Ok(true)
}

/// Cuts the marker-delimited managed block out of `existing`.
///
/// `Ok(None)` means there is nothing of ours to cut, so the file is left exactly
/// as it is. A lone marker is refused instead of cut: the other boundary cannot
/// be inferred, whatever is left of a half-edited block may still run the action
/// script, and a guessed boundary would take the user's own lines with it.
///
/// Everything outside the block survives byte for byte, the blank line the
/// installer put in front of the markers included. Tidying that away would be a
/// second guess at content we did not write.
fn strip_managed_block(existing: &str, begin: &str, end: &str) -> Result<Option<String>, String> {
    let Some(start) = existing.find(begin) else {
        return if existing.contains(end) {
            Err("end marker with no begin marker".to_string())
        } else {
            Ok(None)
        };
    };
    // Only an end marker that follows the begin marker bounds our block, which
    // is the read `replace_managed_block` takes when installing one.
    let Some(offset) = existing[start..].find(end) else {
        return Err("begin marker with no end marker".to_string());
    };
    let mut tail = start + offset + end.len();
    if existing[tail..].starts_with('\n') {
        tail += 1;
    }
    Ok(Some(format!("{}{}", &existing[..start], &existing[tail..])))
}

/// Reads `config_path`, cuts our managed block and writes the result back
/// atomically. Reports whether the file was rewritten; neither a missing file
/// nor one that never carried a block is an error.
fn remove_managed_block_from_config(config_path: &Path) -> Result<bool, String> {
    let raw = match std::fs::read_to_string(config_path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(format!("could not read {}: {e}", config_path.display())),
    };
    let Some(updated) = strip_managed_block(&raw, TOML_BLOCK_BEGIN, TOML_BLOCK_END)
        .map_err(|e| format!("{}: {e}", config_path.display()))?
    else {
        return Ok(false);
    };

    back_up_once(config_path, raw.as_bytes())?;
    replace_file_atomically(config_path, &updated)?;
    Ok(true)
}

/// Replaces `path` through a temp file and a rename, so a crash mid-write
/// cannot leave a truncated config behind.
fn replace_file_atomically(path: &Path, contents: &str) -> Result<(), String> {
    let tmp_path = path.with_extension(format!("agent-terminal-{}.tmp", std::process::id()));
    std::fs::write(&tmp_path, contents)
        .map_err(|e| format!("could not write {}: {e}", tmp_path.display()))?;
    std::fs::rename(&tmp_path, path)
        .map_err(|e| format!("could not replace {}: {e}", path.display()))
}

/// Deletes an action script whose entries are gone, and the directory we created
/// for it once nothing else is in there. A directory with another tenant in it
/// stays.
fn retire_action_script(script_dir: &Path, name: &str) {
    let _ = std::fs::remove_file(script_dir.join(name));
    if std::fs::read_dir(script_dir).is_ok_and(|mut entries| entries.next().is_none()) {
        let _ = std::fs::remove_dir(script_dir);
    }
}

/// Keeps the pre-removal file recoverable by hand. Written once: a backup that
/// is already there came from an earlier pass and is closer to the original.
fn back_up_once(config_path: &Path, original: &[u8]) -> Result<(), String> {
    let mut backup = config_path.as_os_str().to_os_string();
    backup.push(BACKUP_SUFFIX);
    let backup = PathBuf::from(backup);
    if backup.exists() {
        return Ok(());
    }
    std::fs::write(&backup, original)
        .map_err(|e| format!("could not back up {}: {e}", config_path.display()))
}

/// Deletes the `<stem>-hook` scripts nothing references any more, in both
/// namespaces, and the hooks directory itself once nothing is left in it. The
/// agents that keep hooks write their scripts into their own config trees, so an
/// empty directory here means no agent still needs one.
fn remove_orphaned_hook_scripts(home: &Path, stems: &[&str]) {
    if stems.is_empty() {
        return;
    }
    for ns in INSTALL_NAMESPACES {
        let hooks_dir = home.join(format!(".{ns}")).join("hooks");
        for stem in stems {
            let _ = std::fs::remove_file(hooks_dir.join(format!("{stem}-hook")));
        }
        if std::fs::read_dir(&hooks_dir).is_ok_and(|mut entries| entries.next().is_none()) {
            let _ = std::fs::remove_dir(&hooks_dir);
        }
    }
}

/// Removes an installed plugin asset. Only the file we wrote is touched: the
/// plugin directory belongs to the agent and may hold other plugins.
fn remove_plugin_asset(plugin_dir: &Path, name: &str) {
    let _ = std::fs::remove_file(plugin_dir.join(name));
}

fn migration_marker_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| {
        home.join(".config")
            .join(crate::identity::NAMESPACE)
            .join("hook-migration.json")
    })
}

/// Highest migration version already applied on this machine, 0 when none is
/// recorded or the marker is unreadable.
fn applied_migration_version(marker: &Path) -> u32 {
    std::fs::read_to_string(marker)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.get("version").and_then(Value::as_u64))
        .unwrap_or(0)
        .try_into()
        .unwrap_or(u32::MAX)
}

fn record_migration_version(marker: &Path, version: u32) {
    if let Some(parent) = marker.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(marker, format!("{{\n  \"version\": {version}\n}}\n"));
}

/// Serialises the whole pass against another instance of this app.
///
/// The lock lives in our own config dir rather than on the agent's config file
/// because the write finishes with a rename, which would leave a waiting
/// instance holding a lock on the replaced inode and reading stale content.
/// Advisory locking only coordinates writers that take the lock, so what this
/// guards is our own instances, which are the ones that would both remove.
fn acquire_migration_lock(marker: &Path) -> Option<std::fs::File> {
    let path = marker.with_file_name("hook-migration.lock");
    std::fs::create_dir_all(path.parent()?).ok()?;
    let file = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(false)
        .open(&path)
        .ok()?;
    // Fully qualified because `File` has since gained an inherent `lock` that
    // would shadow the trait and needs a newer toolchain than our MSRV.
    fs4::FileExt::lock(&file).ok()?;
    Some(file)
}

// ─── Unit tests ───────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// The settings-file install shapes Claude and Codex used before they moved
    /// to OSC 7501. They are spelled out here rather than read from the registry
    /// because the registry no longer carries them, and the merge contract these
    /// cover is what any future settings-file agent inherits.
    static CLAUDE_INSTALL: LazyLock<AgentHookConfig> = LazyLock::new(|| AgentHookConfig {
        agent_name: "Claude Code",
        hook_stem: "claude",
        agent_id: "claude-code",
        config_tilde_path: "~/.claude/settings.json",
        timeout_ms: 10_000,
        events: [
            "SessionStart",
            "UserPromptSubmit",
            "PreToolUse",
            "PostToolUse",
            "PostToolUseFailure",
            "PermissionRequest",
            "Notification",
            "Stop",
            "SessionEnd",
        ]
        .into_iter()
        .map(|event_name| AgentHookEvent { event_name })
        .collect(),
    });

    static CODEX_INSTALL: LazyLock<AgentHookConfig> = LazyLock::new(|| AgentHookConfig {
        agent_name: "Codex CLI",
        hook_stem: "codex",
        agent_id: "codex",
        config_tilde_path: "~/.codex/hooks.json",
        timeout_ms: 5_000,
        events: ["SessionStart", "UserPromptSubmit", "PermissionRequest", "Stop"]
            .into_iter()
            .map(|event_name| AgentHookEvent { event_name })
            .collect(),
    });

    fn claude_config() -> &'static AgentHookConfig {
        &CLAUDE_INSTALL
    }

    fn codex_config() -> &'static AgentHookConfig {
        &CODEX_INSTALL
    }

    fn temp_dir(suffix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("at_hook_test_{suffix}"));
        // Wipe from any previous run so each test starts clean.
        if dir.exists() {
            fs::remove_dir_all(&dir).unwrap();
        }
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn read_json(path: &Path) -> Value {
        let content = fs::read_to_string(path).unwrap();
        serde_json::from_str(&content).unwrap()
    }

    fn has_our_command(v: &Value, event: &str, script: &Path) -> bool {
        let expected = format!("{} {event}", script.display());
        v["hooks"][event]
            .as_array()
            .map(|arr| {
                arr.iter().any(|e| {
                    // Claude new format: command is nested inside hooks[].
                    let in_nested = e
                        .get("hooks")
                        .and_then(|h| h.as_array())
                        .map(|inner| {
                            inner.iter().any(|h| {
                                h.get("command").and_then(|v| v.as_str())
                                    == Some(expected.as_str())
                            })
                        })
                        .unwrap_or(false);
                    // Codex flat format: command is at top level.
                    let at_top = e["command"].as_str() == Some(expected.as_str());
                    in_nested || at_top
                })
            })
            .unwrap_or(false)
    }

    // ── C1: fresh install — file does not exist ───────────────────────────────
    #[tokio::test]
    async fn c1_claude_fresh_install() {
        let dir = temp_dir("c1");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");

        assert!(!config_path.exists());
        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();

        assert!(config_path.exists());
        let v = read_json(&config_path);
        assert!(v["hooks"].is_object(), "hooks key must exist");
        for event in &claude_config().events {
            assert!(
                has_our_command(&v, event.event_name, &script),
                "missing command for {}", event.event_name
            );
        }
        // File must contain exactly the hooks we wrote — no phantom keys.
        let obj = v.as_object().unwrap();
        assert_eq!(obj.len(), 1, "root should have exactly one key: hooks");
    }

    // ── C2: file exists, no "hooks" key ──────────────────────────────────────
    #[tokio::test]
    async fn c2_claude_no_hooks_key() {
        let dir = temp_dir("c2");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");

        fs::write(&config_path, r#"{"model":"sonnet","verbose":true}"#).unwrap();

        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        // Existing keys preserved.
        assert_eq!(v["model"].as_str(), Some("sonnet"));
        assert_eq!(v["verbose"].as_bool(), Some(true));
        // Our hooks added.
        assert!(v["hooks"].is_object());
        assert!(has_our_command(&v, "UserPromptSubmit", &script));
    }

    // ── C3: hooks key exists, event array missing ─────────────────────────────
    #[tokio::test]
    async fn c3_claude_event_array_missing() {
        let dir = temp_dir("c3");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");

        // File has hooks but only for one existing event (not ours).
        // PreCompact is deliberately an event agent-terminal does not
        // register, so this asserts we leave a user's unrelated hooks alone.
        fs::write(
            &config_path,
            r#"{"hooks":{"PreCompact":[{"type":"command","command":"my-tool"}]}}"#,
        )
        .unwrap();

        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        // Existing unrelated event preserved.
        let post_arr = v["hooks"]["PreCompact"].as_array().unwrap();
        assert_eq!(post_arr.len(), 1, "PreCompact should still have 1 entry");
        // Our events added.
        assert!(has_our_command(&v, "SessionStart", &script));
        assert!(has_our_command(&v, "Stop", &script));
    }

    // ── C4: event array present, our command absent → append ─────────────────
    #[tokio::test]
    async fn c4_claude_append_to_existing_array() {
        let dir = temp_dir("c4");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");

        fs::write(
            &config_path,
            r#"{"hooks":{"UserPromptSubmit":[{"type":"command","command":"other-tool prompt"}]}}"#,
        )
        .unwrap();

        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        let arr = v["hooks"]["UserPromptSubmit"].as_array().unwrap();
        // Original entry preserved.
        assert!(arr.iter().any(|e| e["command"].as_str() == Some("other-tool prompt")));
        // Our entry appended.
        assert!(has_our_command(&v, "UserPromptSubmit", &script));
        assert!(arr.len() >= 2, "should have at least 2 entries");
    }

    // ── C5: our command already present → no change ───────────────────────────
    #[tokio::test]
    async fn c5_claude_already_installed_no_duplicate() {
        let dir = temp_dir("c5");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");

        // Pre-install once.
        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();
        let before = fs::read_to_string(&config_path).unwrap();

        // Second call — should not modify the file.
        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();
        let after = fs::read_to_string(&config_path).unwrap();

        assert_eq!(before, after, "file should be unchanged on re-install");
    }

    // ── C6: cmux entries preserved alongside ours ─────────────────────────────
    #[tokio::test]
    async fn c6_claude_cmux_entries_preserved() {
        let dir = temp_dir("c6");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");

        fs::write(
            &config_path,
            r#"{"hooks":{"UserPromptSubmit":[{"type":"command","command":"cmux claude-hook prompt-submit"}]}}"#,
        )
        .unwrap();

        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        let arr = v["hooks"]["UserPromptSubmit"].as_array().unwrap();
        // cmux entry preserved.
        assert!(arr
            .iter()
            .any(|e| e["command"].as_str() == Some("cmux claude-hook prompt-submit")));
        // Our entry also present.
        assert!(has_our_command(&v, "UserPromptSubmit", &script));
    }

    // ── C7: unregistered event array untouched ────────────────────────────────
    #[tokio::test]
    async fn c7_claude_unregistered_event_untouched() {
        let dir = temp_dir("c7");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");

        fs::write(
            &config_path,
            r#"{"hooks":{"MyCustomHook":[{"type":"command","command":"custom-tool"}]}}"#,
        )
        .unwrap();

        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        // Custom hook still has exactly one entry.
        let arr = v["hooks"]["MyCustomHook"].as_array().unwrap();
        assert_eq!(arr.len(), 1, "unregistered event should be untouched");
        assert_eq!(arr[0]["command"].as_str(), Some("custom-tool"));
    }

    // ── C8: invalid JSON → error, file not modified ───────────────────────────
    #[tokio::test]
    async fn c8_claude_invalid_json_not_modified() {
        let dir = temp_dir("c8");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");
        let bad_json = "{ this is not json }";

        fs::write(&config_path, bad_json).unwrap();

        let result = merge_hook_config_at(claude_config(), &config_path, &script).await;
        assert!(result.is_err(), "should error on invalid JSON");

        // File must not have been modified.
        let after = fs::read_to_string(&config_path).unwrap();
        assert_eq!(after, bad_json, "file must not be modified on parse error");
    }

    // ── C9: every Claude event installed in a single pass ─────────────────────
    #[tokio::test]
    async fn c9_claude_all_events_installed() {
        let dir = temp_dir("c9");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");

        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        let hooks = v["hooks"].as_object().unwrap();
        assert_eq!(hooks.len(), 9, "should have exactly 9 event keys");

        let expected = [
            "SessionStart",
            "UserPromptSubmit",
            "PreToolUse",
            "PostToolUse",
            "PostToolUseFailure",
            "PermissionRequest",
            "Notification",
            "Stop",
            "SessionEnd",
        ];
        for event in expected {
            assert!(
                has_our_command(&v, event, &script),
                "missing command for {event}"
            );
        }
    }

    // ── C10: idempotent — two calls equal one call ────────────────────────────
    #[tokio::test]
    async fn c10_claude_idempotent_two_calls() {
        let dir = temp_dir("c10");
        let config_path = dir.join("settings.json");
        let script = dir.join("claude-hook");

        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();
        merge_hook_config_at(claude_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        // Each event array should have exactly one entry (ours) in nested format.
        for event in &claude_config().events {
            let arr = v["hooks"][event.event_name].as_array().unwrap();
            let our_cmd = format!("{} {}", script.display(), event.event_name);
            // Count entries whose inner hooks[] contains our command.
            let count = arr
                .iter()
                .filter(|e| {
                    e.get("hooks")
                        .and_then(|h| h.as_array())
                        .map(|inner| inner.iter().any(|h| {
                            h.get("command").and_then(|v| v.as_str()) == Some(our_cmd.as_str())
                        }))
                        .unwrap_or(false)
                })
                .count();
            assert_eq!(count, 1, "event {} should have exactly one entry", event.event_name);
        }
    }

    // ── D1: Codex fresh install — nested matcher+hooks format ────────────────
    #[tokio::test]
    async fn d1_codex_fresh_install() {
        let dir = temp_dir("d1");
        let config_path = dir.join("hooks.json");
        let script = dir.join("codex-hook");

        merge_hook_config_at(codex_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        assert!(v["hooks"].is_object());
        for event in &codex_config().events {
            // Same nested format as Claude: each entry has a "hooks" array
            // containing {type:"command", command:"…"} objects. Codex's hook
            // engine is literally Claude's — see codex-rs/hooks/.
            assert!(
                has_our_command(&v, event.event_name, &script),
                "missing {} in nested matcher+hooks format", event.event_name
            );
        }
    }

    // ── D2: Codex file exists, entries absent → appended (nested format) ─────
    #[tokio::test]
    async fn d2_codex_append_to_existing() {
        let dir = temp_dir("d2");
        let config_path = dir.join("hooks.json");
        let script = dir.join("codex-hook");

        // Pre-existing entry uses the same nested format too — that's the
        // canonical schema for codex hooks.
        fs::write(
            &config_path,
            r#"{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"my-existing-hook start"}]}]}}"#,
        )
        .unwrap();

        merge_hook_config_at(codex_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        let arr = v["hooks"]["SessionStart"].as_array().unwrap();
        // Existing entry preserved.
        let existing_present = arr.iter().any(|entry| {
            entry
                .get("hooks")
                .and_then(|h| h.as_array())
                .map(|inner| {
                    inner.iter().any(|h| {
                        h.get("command").and_then(|c| c.as_str()) == Some("my-existing-hook start")
                    })
                })
                .unwrap_or(false)
        });
        assert!(existing_present, "existing nested hook entry should be preserved");
        // Ours also present.
        assert!(has_our_command(&v, "SessionStart", &script));
    }

    // ── D3: Codex entries already present → unchanged ─────────────────────────
    #[tokio::test]
    async fn d3_codex_already_installed() {
        let dir = temp_dir("d3");
        let config_path = dir.join("hooks.json");
        let script = dir.join("codex-hook");

        merge_hook_config_at(codex_config(), &config_path, &script)
            .await
            .unwrap();
        let before = fs::read_to_string(&config_path).unwrap();

        merge_hook_config_at(codex_config(), &config_path, &script)
            .await
            .unwrap();
        let after = fs::read_to_string(&config_path).unwrap();

        assert_eq!(before, after, "Codex file unchanged on re-install");
    }

    // ── D4: Codex idempotent — two calls ─────────────────────────────────────
    #[tokio::test]
    async fn d4_codex_idempotent_two_calls() {
        let dir = temp_dir("d4");
        let config_path = dir.join("hooks.json");
        let script = dir.join("codex-hook");

        merge_hook_config_at(codex_config(), &config_path, &script)
            .await
            .unwrap();
        merge_hook_config_at(codex_config(), &config_path, &script)
            .await
            .unwrap();

        let v = read_json(&config_path);
        for event in &codex_config().events {
            let arr = v["hooks"][event.event_name].as_array().unwrap();
            let our_cmd = format!("{} {}", script.display(), event.event_name);
            // Count occurrences inside nested hooks[] arrays (same format as Claude).
            let count: usize = arr
                .iter()
                .map(|entry| {
                    entry
                        .get("hooks")
                        .and_then(|h| h.as_array())
                        .map(|inner| {
                            inner
                                .iter()
                                .filter(|h| {
                                    h.get("command").and_then(|c| c.as_str())
                                        == Some(our_cmd.as_str())
                                })
                                .count()
                        })
                        .unwrap_or(0)
                })
                .sum();
            assert_eq!(count, 1, "event {} should have exactly one entry", event.event_name);
        }
    }

    // ── S1: script does not exist → written, chmod +x ────────────────────────
    #[tokio::test]
    async fn s1_script_written_executable() {
        let dir = temp_dir("s1");
        let script = dir.join("claude-hook");

        assert!(!script.exists());
        write_hook_script_to(claude_config(), &script).await.unwrap();

        assert!(script.exists(), "script should be created");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let meta = fs::metadata(&script).unwrap();
            let mode = meta.permissions().mode();
            assert!(mode & 0o100 != 0, "script should be executable by owner");
        }
    }

    // ── S2: script exists with correct content → not rewritten ───────────────
    #[tokio::test]
    async fn s2_script_not_rewritten_if_current() {
        let dir = temp_dir("s2");
        let script = dir.join("claude-hook");

        write_hook_script_to(claude_config(), &script).await.unwrap();
        let mtime_before = fs::metadata(&script).unwrap().modified().unwrap();

        // Brief pause to make mtime detectable.
        tokio::time::sleep(tokio::time::Duration::from_millis(10)).await;

        write_hook_script_to(claude_config(), &script).await.unwrap();
        let mtime_after = fs::metadata(&script).unwrap().modified().unwrap();

        assert_eq!(mtime_before, mtime_after, "script should not be rewritten if already current");
    }

    // ── S3: script exists with outdated content → overwritten ─────────────────
    #[tokio::test]
    async fn s3_outdated_script_overwritten() {
        let dir = temp_dir("s3");
        let script = dir.join("claude-hook");

        // Write stale content.
        fs::write(&script, "#!/bin/sh\necho old").unwrap();

        write_hook_script_to(claude_config(), &script).await.unwrap();

        let content = fs::read_to_string(&script).unwrap();
        // 127.0.0.1 (not `localhost`) so the script's address family matches
        // the server's bind. See doc comment on `build_hook_script`.
        let expected = format!("127.0.0.1:{}", crate::identity::HOOK_PORT);
        assert!(content.contains(&expected), "script should contain {expected}");
        assert!(!content.contains("echo old"), "old content should be replaced");
    }

    // ── S4: script forwards AGENT_TERMINAL_TAB_ID into payload ───────────────
    /// The cross-terminal-noise fix lives in two halves: pty_manager injects
    /// `AGENT_TERMINAL_TAB_ID` into every spawned shell, and this script
    /// forwards it as a `tab_id` field in the POST body. If either half
    /// regresses, hooks from sessions outside agent-terminal start firing
    /// notifications again.
    #[tokio::test]
    async fn s4_script_forwards_tab_id_env_var() {
        let dir = temp_dir("s4");
        let script = dir.join("claude-hook");

        write_hook_script_to(claude_config(), &script).await.unwrap();
        let content = fs::read_to_string(&script).unwrap();

        // The env var name must appear in the script — without it, no
        // correlation signal reaches the server.
        assert!(
            content.contains("$AGENT_TERMINAL_TAB_ID"),
            "script must reference $AGENT_TERMINAL_TAB_ID"
        );
        // The `tab_id` JSON key must also appear — proves we're emitting it
        // into the payload, not just reading the env for some other purpose.
        assert!(
            content.contains("\\\"tab_id\\\":"),
            "script must emit a tab_id JSON field"
        );
    }

    // ── Registry: nothing installs into a settings file any more ─────────────
    #[test]
    fn no_agent_installs_via_a_settings_file() {
        // Claude and Codex were the two NativeConfig agents and both now report
        // their own state, so the installer must add nothing to either file.
        // Anything here would undo the migration on the next launch.
        assert!(AGENT_HOOK_CONFIGS.is_empty());
    }

    // ── P1: plugin installed when the agent's config dir exists ──────────────
    #[tokio::test]
    async fn p1_plugin_installed_when_config_dir_present() {
        let dir = temp_dir("p1"); // stands in for the opencode config dir
        let plugin_dir = dir.join("plugin");
        let asset = "export const Plugin = async () => ({})\n";

        install_plugin_asset(&plugin_dir, "agent-terminal-state.js", asset)
            .await
            .unwrap();

        let installed = fs::read_to_string(plugin_dir.join("agent-terminal-state.js")).unwrap();
        assert_eq!(installed, asset);
    }

    // ── P2: plugin skipped when the agent's config dir is absent ─────────────
    #[tokio::test]
    async fn p2_plugin_skipped_when_config_dir_absent() {
        let dir = temp_dir("p2");
        // Parent (the agent's config dir) does not exist → must be a no-op.
        let plugin_dir = dir.join("no-such-agent").join("plugin");

        install_plugin_asset(&plugin_dir, "agent-terminal-state.js", "x")
            .await
            .unwrap();

        assert!(!plugin_dir.exists(), "must not create config tree for an absent agent");
    }

    // ── P3: plugin install is idempotent ─────────────────────────────────────
    #[tokio::test]
    async fn p3_plugin_install_idempotent() {
        let dir = temp_dir("p3");
        let plugin_dir = dir.join("plugin");
        let asset = "console.log('agent-terminal')\n";

        install_plugin_asset(&plugin_dir, "agent-terminal-state.js", asset)
            .await
            .unwrap();
        let path = plugin_dir.join("agent-terminal-state.js");
        let mtime_before = fs::metadata(&path).unwrap().modified().unwrap();

        tokio::time::sleep(tokio::time::Duration::from_millis(10)).await;

        install_plugin_asset(&plugin_dir, "agent-terminal-state.js", asset)
            .await
            .unwrap();
        let mtime_after = fs::metadata(&path).unwrap().modified().unwrap();

        assert_eq!(mtime_before, mtime_after, "unchanged asset must not be rewritten");
    }

    // ── Action hook script ───────────────────────────────────────────────────
    #[test]
    fn action_hook_script_is_well_formed() {
        let s = build_action_hook_script("kimi");
        assert!(s.contains("\\\"agent\\\":\\\"kimi\\\""), "must bake the agent id");
        assert!(s.contains("$AGENT_TERMINAL_TAB_ID"), "must read the tab env var");
        assert!(s.contains(&format!("127.0.0.1:{}", crate::identity::HOOK_PORT)));
        // Tab suffix carries its own leading comma, so there is no trailing comma.
        assert!(s.contains(",\\\"tab_id\\\":\\\"$AGENT_TERMINAL_TAB_ID\\\""));
    }

    // ── Kimi: TOML managed block ─────────────────────────────────────────────
    fn kimi_events() -> &'static [(&'static str, &'static str)] {
        &[("SessionStart", "session"), ("UserPromptSubmit", "working"), ("Stop", "idle")]
    }

    #[tokio::test]
    async fn toml_block_installs_and_is_idempotent() {
        let home = temp_dir("toml1");
        fs::create_dir_all(home.join(".kimi-code")).unwrap(); // agent present
        let cfg = home.join(".kimi-code/config.toml");

        install_toml_block(&home, "kimi", "~/.kimi-code/config.toml", "~/.kimi-code/hooks", "agent-terminal-state", kimi_events())
            .await
            .unwrap();

        let content = fs::read_to_string(&cfg).unwrap();
        assert!(content.contains(TOML_BLOCK_BEGIN) && content.contains(TOML_BLOCK_END));
        assert!(content.contains("event = \"UserPromptSubmit\""));
        assert!(content.contains("working"));

        // Second run must not change the file.
        let before = content;
        install_toml_block(&home, "kimi", "~/.kimi-code/config.toml", "~/.kimi-code/hooks", "agent-terminal-state", kimi_events())
            .await
            .unwrap();
        assert_eq!(fs::read_to_string(&cfg).unwrap(), before, "idempotent");
    }

    #[tokio::test]
    async fn toml_block_preserves_surrounding_config() {
        let home = temp_dir("toml2");
        fs::create_dir_all(home.join(".kimi-code")).unwrap();
        let cfg = home.join(".kimi-code/config.toml");
        fs::write(&cfg, "model = \"kimi-k2\"\n").unwrap();

        install_toml_block(&home, "kimi", "~/.kimi-code/config.toml", "~/.kimi-code/hooks", "agent-terminal-state", kimi_events())
            .await
            .unwrap();

        let content = fs::read_to_string(&cfg).unwrap();
        assert!(content.contains("model = \"kimi-k2\""), "existing config preserved");
        assert!(content.contains(TOML_BLOCK_BEGIN));
    }

    #[tokio::test]
    async fn toml_block_skipped_when_agent_absent() {
        let home = temp_dir("toml3"); // no ~/.kimi-code
        install_toml_block(&home, "kimi", "~/.kimi-code/config.toml", "~/.kimi-code/hooks", "agent-terminal-state", kimi_events())
            .await
            .unwrap();
        assert!(!home.join(".kimi-code/config.toml").exists(), "must not create the agent tree");
    }

    // ── Mastra: flat JSON ────────────────────────────────────────────────────
    fn mastra_events() -> &'static [(&'static str, &'static str)] {
        &[("SessionStart", "idle"), ("UserPromptSubmit", "working"), ("PermissionRequest", "blocked")]
    }

    #[tokio::test]
    async fn flat_json_installs_and_preserves_existing() {
        let home = temp_dir("flat1");
        fs::create_dir_all(home.join(".mastracode")).unwrap();
        let cfg = home.join(".mastracode/hooks.json");
        fs::write(&cfg, r#"{"CustomEvent":[{"type":"command","command":"other"}]}"#).unwrap();

        install_flat_json(&home, "mastracode", "~/.mastracode/hooks.json", "~/.mastracode/hooks", "agent-terminal-state", mastra_events())
            .await
            .unwrap();

        let v: Value = serde_json::from_str(&fs::read_to_string(&cfg).unwrap()).unwrap();
        // Existing untouched.
        assert_eq!(v["CustomEvent"][0]["command"].as_str(), Some("other"));
        // Ours added as flat command entries.
        let arr = v["UserPromptSubmit"].as_array().unwrap();
        assert!(arr.iter().any(|e| e["type"] == "command"
            && e["command"].as_str().unwrap().ends_with(" working")));
        assert!(v["PermissionRequest"][0]["command"].as_str().unwrap().ends_with(" blocked"));
    }

    #[tokio::test]
    async fn flat_json_is_idempotent() {
        let home = temp_dir("flat2");
        fs::create_dir_all(home.join(".mastracode")).unwrap();
        let cfg = home.join(".mastracode/hooks.json");

        install_flat_json(&home, "mastracode", "~/.mastracode/hooks.json", "~/.mastracode/hooks", "agent-terminal-state", mastra_events())
            .await
            .unwrap();
        let before = fs::read_to_string(&cfg).unwrap();
        install_flat_json(&home, "mastracode", "~/.mastracode/hooks.json", "~/.mastracode/hooks", "agent-terminal-state", mastra_events())
            .await
            .unwrap();
        assert_eq!(fs::read_to_string(&cfg).unwrap(), before, "idempotent");
    }

    // ── Hook removal migration ───────────────────────────────────────────────

    /// The nine events the installer registered for Claude, plus `SubagentStop`,
    /// which a build stopped registering months ago and never cleaned off disk.
    /// A removal list read from the registry would leave that one behind for
    /// good, which is why the migration matches on the script path instead.
    const CLAUDE_DISK_EVENTS: [&str; 10] = [
        "SessionStart",
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "PostToolUseFailure",
        "PermissionRequest",
        "Notification",
        "Stop",
        "SessionEnd",
        "SubagentStop",
    ];

    const CODEX_DISK_EVENTS: [&str; 4] =
        ["SessionStart", "UserPromptSubmit", "PermissionRequest", "Stop"];

    fn nested_entry(command: &str, timeout: u64) -> Value {
        serde_json::json!({
            "matcher": "",
            "hooks": [{ "type": "command", "command": command, "timeout": timeout }]
        })
    }

    /// One entry per namespace, matching what a machine that ran both a prod and
    /// a dev build ends up with.
    fn our_entries(home: &Path, stem: &str, event: &str, timeout: u64) -> Vec<Value> {
        INSTALL_NAMESPACES
            .iter()
            .map(|ns| {
                let script = home
                    .join(format!(".{ns}"))
                    .join("hooks")
                    .join(format!("{stem}-hook"));
                nested_entry(&format!("{} {event}", script.display()), timeout)
            })
            .collect()
    }

    fn claude_on_disk(home: &Path) -> Value {
        let mut hooks = serde_json::Map::new();
        for event in CLAUDE_DISK_EVENTS {
            hooks.insert(
                event.to_string(),
                Value::Array(our_entries(home, "claude", event, 10_000)),
            );
        }
        // The user's own hook, on an event we never registered.
        hooks.insert(
            "PreCompact".into(),
            Value::Array(vec![nested_entry("/opt/local-tools/snapshot.sh", 5_000)]),
        );
        // An event key an earlier edit left empty.
        hooks.insert("PreApiCall".into(), Value::Array(vec![]));
        serde_json::json!({
            "attribution": { "coAuthoredBy": false },
            "permissions": { "allow": ["Bash(ls:*)"] },
            "enabledPlugins": { "example-pack@marketplace": true },
            "hooks": Value::Object(hooks),
        })
    }

    fn codex_on_disk(home: &Path) -> Value {
        let mut hooks = serde_json::Map::new();
        for event in CODEX_DISK_EVENTS {
            hooks.insert(
                event.to_string(),
                Value::Array(our_entries(home, "codex", event, 5_000)),
            );
        }
        hooks.insert(
            "SessionEnd".into(),
            Value::Array(vec![nested_entry("/opt/local-tools/codex-audit.sh", 2_000)]),
        );
        serde_json::json!({ "hooks": Value::Object(hooks) })
    }

    fn write_json(path: &Path, value: &Value) {
        fs::write(path, format!("{}\n", serde_json::to_string_pretty(value).unwrap())).unwrap();
    }

    fn backup_path(config_path: &Path) -> PathBuf {
        let mut backup = config_path.as_os_str().to_os_string();
        backup.push(BACKUP_SUFFIX);
        PathBuf::from(backup)
    }

    // ── M1: ours go, everything else stays byte-identical ────────────────────
    #[test]
    fn m1_removes_both_namespaces_and_preserves_the_rest() {
        let home = temp_dir("m1");
        let config = home.join("settings.json");
        let before = claude_on_disk(&home);
        write_json(&config, &before);

        let scripts = our_hook_script_paths(&home, "claude");
        assert!(remove_hooks_from_config(&config, &scripts).unwrap());

        let after = read_json(&config);
        let keys: Vec<&str> = after["hooks"]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        // Every key we ever wrote is gone, the stale SubagentStop included, and
        // the key that was already empty goes with them.
        assert_eq!(keys, vec!["PreCompact"]);
        assert_eq!(after["hooks"]["PreCompact"], before["hooks"]["PreCompact"]);
        for key in ["attribution", "permissions", "enabledPlugins"] {
            assert_eq!(after[key], before[key], "{key} must be untouched");
        }
        assert!(
            !fs::read_to_string(&config).unwrap().contains("agent-terminal"),
            "no entry of ours may survive in either namespace"
        );
    }

    // ── M2: second run changes nothing ───────────────────────────────────────
    #[test]
    fn m2_second_run_is_a_no_op() {
        let home = temp_dir("m2");
        let config = home.join("settings.json");
        write_json(&config, &claude_on_disk(&home));
        let scripts = our_hook_script_paths(&home, "claude");

        assert!(remove_hooks_from_config(&config, &scripts).unwrap());
        let after_first = fs::read_to_string(&config).unwrap();

        assert!(!remove_hooks_from_config(&config, &scripts).unwrap());
        assert_eq!(fs::read_to_string(&config).unwrap(), after_first);
    }

    // ── M3: Codex, same contract against its own file ────────────────────────
    #[test]
    fn m3_codex_entries_are_removed_in_both_namespaces() {
        let home = temp_dir("m3");
        let config = home.join("hooks.json");
        let before = codex_on_disk(&home);
        write_json(&config, &before);

        let scripts = our_hook_script_paths(&home, "codex");
        assert!(remove_hooks_from_config(&config, &scripts).unwrap());

        let after = read_json(&config);
        let keys: Vec<&str> = after["hooks"]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(keys, vec!["SessionEnd"]);
        assert_eq!(after["hooks"]["SessionEnd"], before["hooks"]["SessionEnd"]);
    }

    // ── M4: an all-ours file loses its hooks object entirely ─────────────────
    #[test]
    fn m4_empty_hooks_object_is_dropped() {
        let home = temp_dir("m4");
        let config = home.join("settings.json");
        write_json(
            &config,
            &serde_json::json!({
                "model": "sonnet",
                "hooks": { "Stop": Value::Array(our_entries(&home, "claude", "Stop", 10_000)) }
            }),
        );

        let scripts = our_hook_script_paths(&home, "claude");
        assert!(remove_hooks_from_config(&config, &scripts).unwrap());

        let after = read_json(&config);
        assert!(after.get("hooks").is_none(), "an empty hooks object must go");
        assert_eq!(after["model"].as_str(), Some("sonnet"));
    }

    // ── M5: a foreign command bundled inside our entry survives ──────────────
    #[test]
    fn m5_keeps_a_foreign_command_bundled_in_our_entry() {
        let home = temp_dir("m5");
        let config = home.join("settings.json");
        let script = home.join(".agent-terminal/hooks/claude-hook");
        write_json(
            &config,
            &serde_json::json!({
                "hooks": {
                    "Stop": [{
                        "matcher": "",
                        "hooks": [
                            { "type": "command", "command": format!("{} Stop", script.display()) },
                            { "type": "command", "command": "/opt/local-tools/notify.sh" }
                        ]
                    }]
                }
            }),
        );

        let scripts = our_hook_script_paths(&home, "claude");
        assert!(remove_hooks_from_config(&config, &scripts).unwrap());

        let after = read_json(&config);
        let inner = after["hooks"]["Stop"][0]["hooks"].as_array().unwrap();
        assert_eq!(inner.len(), 1, "only our command should be pruned");
        assert_eq!(inner[0]["command"].as_str(), Some("/opt/local-tools/notify.sh"));
    }

    // ── M6: fail closed, file untouched, no backup written ───────────────────
    #[test]
    fn m6_fails_closed_without_touching_the_file() {
        let home = temp_dir("m6");
        let scripts = our_hook_script_paths(&home, "claude");
        let refused = [
            ("invalid.json", "{ this is not json }"),
            ("array-root.json", "[]"),
            ("hooks-not-object.json", r#"{"hooks":[]}"#),
            ("event-not-array.json", r#"{"hooks":{"Stop":"my-hook"}}"#),
        ];

        for (name, content) in refused {
            let path = home.join(name);
            fs::write(&path, content).unwrap();
            assert!(
                remove_hooks_from_config(&path, &scripts).is_err(),
                "{name} should fail closed"
            );
            assert_eq!(
                fs::read_to_string(&path).unwrap(),
                content,
                "{name} must not be modified"
            );
            assert!(!backup_path(&path).exists(), "{name} must not be backed up");
        }
    }

    // ── M7: the backup is written once, with the original bytes ──────────────
    #[test]
    fn m7_backs_up_the_original_once() {
        let home = temp_dir("m7");
        let config = home.join("settings.json");
        write_json(&config, &claude_on_disk(&home));
        let original = fs::read_to_string(&config).unwrap();
        let scripts = our_hook_script_paths(&home, "claude");

        assert!(remove_hooks_from_config(&config, &scripts).unwrap());
        let backup = backup_path(&config);
        assert_eq!(fs::read_to_string(&backup).unwrap(), original);

        // A later pass must not overwrite the earliest backup.
        write_json(&config, &claude_on_disk(&home));
        assert!(remove_hooks_from_config(&config, &scripts).unwrap());
        assert_eq!(fs::read_to_string(&backup).unwrap(), original);
    }

    // ── M8: a missing config file is nothing to do, not an error ─────────────
    #[test]
    fn m8_missing_config_file_is_not_an_error() {
        let home = temp_dir("m8");
        let scripts = our_hook_script_paths(&home, "claude");
        assert!(!remove_hooks_from_config(&home.join("settings.json"), &scripts).unwrap());
    }

    // ── M9: command matching cannot over-match ───────────────────────────────
    #[test]
    fn m9_matches_our_script_path_and_nothing_adjacent() {
        let scripts = our_hook_script_paths(Path::new("/placeholder-home"), "claude");
        let ours = "/placeholder-home/.agent-terminal/hooks/claude-hook";
        assert!(is_our_hook_command(ours, &scripts));
        assert!(is_our_hook_command(&format!("{ours} SubagentStop"), &scripts));
        assert!(is_our_hook_command(
            "/placeholder-home/.agent-terminal-dev/hooks/claude-hook Stop",
            &scripts
        ));
        // A sibling script that merely shares the prefix is somebody else's.
        assert!(!is_our_hook_command(&format!("{ours}-wrapper Stop"), &scripts));
        assert!(!is_our_hook_command("/placeholder-home/.agent-terminal/hooks/codex-hook Stop", &scripts));
        assert!(!is_our_hook_command("cmux claude-hook prompt-submit", &scripts));
    }

    // ── M10: config root resolution ──────────────────────────────────────────
    #[test]
    fn m10_an_absolute_override_wins_and_a_relative_one_is_refused() {
        let default_root = Path::new("/placeholder-home/.claude");
        assert_eq!(
            resolve_config_root(Some(OsStr::new("/fixtures/claude")), default_root),
            Some(PathBuf::from("/fixtures/claude"))
        );
        // A removal must not guess where a half-configured root lives.
        assert_eq!(
            resolve_config_root(Some(OsStr::new("relative/claude")), default_root),
            None
        );
    }

    // ── M11: the dev gate ────────────────────────────────────────────────────
    #[test]
    fn m11_only_a_prod_build_migrates_the_default_root() {
        let default_root = Path::new("/placeholder-home/.claude");
        let resolved = resolve_config_root(None, default_root);
        if cfg!(feature = "dev-instance") {
            assert_eq!(resolved, None, "a dev build must leave the prod install armed");
        } else {
            assert_eq!(resolved, Some(default_root.to_path_buf()));
        }
        // An empty override is the same as none.
        assert_eq!(resolve_config_root(Some(OsStr::new("")), default_root), resolved);
    }

    // ── M12: orphaned scripts and the directory they leave behind ────────────
    #[test]
    fn m12_removes_orphaned_scripts_and_the_empty_hooks_dir() {
        let home = temp_dir("m12");
        for ns in INSTALL_NAMESPACES {
            let dir = home.join(format!(".{ns}")).join("hooks");
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("claude-hook"), "#!/bin/sh\n").unwrap();
            fs::write(dir.join("codex-hook"), "#!/bin/sh\n").unwrap();
        }
        // One namespace also holds a script we must not strand the dir on.
        let kept = home.join(".agent-terminal-dev/hooks/some-other-hook");
        fs::write(&kept, "#!/bin/sh\n").unwrap();

        remove_orphaned_hook_scripts(&home, &["claude", "codex"]);

        assert!(!home.join(".agent-terminal/hooks").exists(), "empty hooks dir should go");
        assert!(kept.exists(), "another tenant's script keeps its directory");
        assert!(!home.join(".agent-terminal-dev/hooks/claude-hook").exists());
    }

    // ── M13: the opencode plugin asset ───────────────────────────────────────
    #[test]
    fn m13_removes_only_our_opencode_plugin() {
        let plugin_dir = temp_dir("m13").join("plugin");
        fs::create_dir_all(&plugin_dir).unwrap();
        fs::write(plugin_dir.join(OPENCODE_PLUGIN_NAME), "export const Plugin = 1\n").unwrap();
        fs::write(plugin_dir.join("someone-elses.js"), "export const Other = 1\n").unwrap();

        remove_plugin_asset(&plugin_dir, OPENCODE_PLUGIN_NAME);

        assert!(!plugin_dir.join(OPENCODE_PLUGIN_NAME).exists());
        assert!(plugin_dir.join("someone-elses.js").exists());
        assert!(plugin_dir.exists(), "the plugin dir belongs to the agent");
    }

    /// The resolver reads the real override env vars, so a machine that sets one
    /// would send a whole pass at that root. The fixture-tree tests skip rather
    /// than touch it.
    fn a_config_root_is_overridden() -> bool {
        HOOK_REMOVAL_TARGETS
            .iter()
            .map(|t| t.root_env_var)
            .chain(BLOCK_REMOVAL_TARGETS.iter().map(|t| t.root_env_var))
            .any(|var| std::env::var_os(var).is_some())
    }

    // ── M15: one whole pass, against a fixture tree ──────────────────────────
    #[test]
    fn m15_one_pass_cleans_the_tree_and_records_the_marker() {
        if a_config_root_is_overridden() {
            return;
        }
        if cfg!(feature = "dev-instance") {
            // A dev build deliberately migrates no default root, which m11 pins.
            return;
        }

        let home = temp_dir("m15");
        fs::create_dir_all(home.join(".claude")).unwrap();
        fs::create_dir_all(home.join(".codex")).unwrap();
        write_json(&home.join(".claude/settings.json"), &claude_on_disk(&home));
        write_json(&home.join(".codex/hooks.json"), &codex_on_disk(&home));
        for ns in INSTALL_NAMESPACES {
            let dir = home.join(format!(".{ns}")).join("hooks");
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("claude-hook"), "#!/bin/sh\n").unwrap();
            fs::write(dir.join("codex-hook"), "#!/bin/sh\n").unwrap();
        }
        let plugin_dir = home.join(".config/opencode/plugin");
        fs::create_dir_all(&plugin_dir).unwrap();
        fs::write(plugin_dir.join(OPENCODE_PLUGIN_NAME), "export const Plugin = 1\n").unwrap();
        let marker = home.join(".config/agent-terminal/hook-migration.json");

        remove_installed_hooks(&home, &marker);

        for file in [".claude/settings.json", ".codex/hooks.json"] {
            let raw = fs::read_to_string(home.join(file)).unwrap();
            assert!(!raw.contains("agent-terminal"), "{file} still carries our entries");
            assert!(fs::read_to_string(format!("{}{BACKUP_SUFFIX}", home.join(file).display())).is_ok());
        }
        assert!(!home.join(".agent-terminal/hooks").exists());
        assert!(!plugin_dir.join(OPENCODE_PLUGIN_NAME).exists());
        assert_eq!(applied_migration_version(&marker), HOOK_MIGRATION_VERSION);

        // A second pass is skipped outright by the marker: nothing is rewritten.
        let settled = fs::read_to_string(home.join(".claude/settings.json")).unwrap();
        remove_installed_hooks(&home, &marker);
        assert_eq!(fs::read_to_string(home.join(".claude/settings.json")).unwrap(), settled);
    }

    // ── M16: a refused config keeps the script its entries still name ────────
    #[test]
    fn m16_a_refused_config_keeps_its_hook_script() {
        if a_config_root_is_overridden() || cfg!(feature = "dev-instance") {
            return;
        }

        let home = temp_dir("m16");
        fs::create_dir_all(home.join(".claude")).unwrap();
        fs::write(home.join(".claude/settings.json"), "{ not json }").unwrap();
        let hooks_dir = home.join(".agent-terminal/hooks");
        fs::create_dir_all(&hooks_dir).unwrap();
        fs::write(hooks_dir.join("claude-hook"), "#!/bin/sh\n").unwrap();
        fs::write(hooks_dir.join("codex-hook"), "#!/bin/sh\n").unwrap();

        remove_installed_hooks(&home, &home.join(".config/at/hook-migration.json"));

        assert!(
            hooks_dir.join("claude-hook").exists(),
            "entries that survived a refused removal still name this script"
        );
        // Codex has no config file at all, so nothing names its script.
        assert!(!hooks_dir.join("codex-hook").exists());
    }

    // ── Kimi Code: the managed block ─────────────────────────────────────────

    /// Installs the block exactly as the installer writes it, so the removal is
    /// tested against the real thing rather than a hand-typed imitation.
    async fn install_kimi_block(home: &Path) -> PathBuf {
        fs::create_dir_all(home.join(".kimi-code")).unwrap();
        install_toml_block(
            home,
            "kimi",
            "~/.kimi-code/config.toml",
            "~/.kimi-code/hooks",
            "agent-terminal-state",
            kimi_events(),
        )
        .await
        .unwrap();
        home.join(".kimi-code/config.toml")
    }

    /// The bytes of `raw` with the marked block cut out, derived independently of
    /// the code under test so the assertion is a real second opinion.
    fn without_the_block(raw: &str) -> String {
        let (head, rest) = raw.split_once(TOML_BLOCK_BEGIN).unwrap();
        let tail = rest.split_once(TOML_BLOCK_END).unwrap().1;
        format!("{head}{}", tail.strip_prefix('\n').unwrap())
    }

    // ── M17: the block goes, every byte around it stays ──────────────────────
    #[tokio::test]
    async fn m17_cuts_the_block_and_keeps_the_bytes_around_it() {
        let home = temp_dir("m17");
        fs::create_dir_all(home.join(".kimi-code")).unwrap();
        let config = home.join(".kimi-code/config.toml");
        fs::write(&config, "model = \"kimi-k2\"\n").unwrap();
        install_kimi_block(&home).await;
        // A section the user added after the block, which must survive the cut
        // along with the one that was there before it.
        let before = format!("{}\n[ui]\ntheme = \"dark\"\n", fs::read_to_string(&config).unwrap());
        fs::write(&config, &before).unwrap();

        assert!(remove_managed_block_from_config(&config).unwrap());

        let after = fs::read_to_string(&config).unwrap();
        assert!(!after.contains(TOML_BLOCK_BEGIN) && !after.contains(TOML_BLOCK_END));
        assert!(!after.contains("agent-terminal-state"), "no command of ours may survive");
        assert_eq!(after, without_the_block(&before), "only the block may be cut");
        assert!(after.starts_with("model = \"kimi-k2\"\n"));
        assert!(after.ends_with("[ui]\ntheme = \"dark\"\n"));
        assert_eq!(fs::read_to_string(backup_path(&config)).unwrap(), before);
    }

    // ── M18: a missing config is nothing to do, not an error ─────────────────
    #[test]
    fn m18_a_missing_block_config_is_not_an_error() {
        let home = temp_dir("m18");
        assert!(!remove_managed_block_from_config(&home.join("config.toml")).unwrap());
    }

    // ── M19: a config that never carried a block is left alone ───────────────
    #[test]
    fn m19_a_config_without_markers_is_untouched() {
        let home = temp_dir("m19");
        let config = home.join("config.toml");
        let before = "model = \"kimi-k2\"\n\n[[hooks]]\nevent = \"Stop\"\ncommand = \"mine.sh\"\n";
        fs::write(&config, before).unwrap();

        assert!(!remove_managed_block_from_config(&config).unwrap());

        assert_eq!(fs::read_to_string(&config).unwrap(), before);
        assert!(!backup_path(&config).exists(), "nothing was rewritten, so nothing is backed up");
    }

    // ── M20: one marker is not a boundary, so the file is refused ────────────
    #[test]
    fn m20_a_lone_marker_is_refused_without_touching_the_file() {
        let home = temp_dir("m20");
        let entry = "[[hooks]]\nevent = \"Stop\"\ncommand = \"bash '/h/agent-terminal-state' idle\"\n";
        let refused = [
            ("begin-only.toml", format!("model = \"k2\"\n\n{TOML_BLOCK_BEGIN}\n{entry}")),
            ("end-only.toml", format!("model = \"k2\"\n\n{entry}{TOML_BLOCK_END}\n")),
        ];

        for (name, content) in refused {
            let config = home.join(name);
            fs::write(&config, &content).unwrap();
            assert!(
                remove_managed_block_from_config(&config).is_err(),
                "{name} should fail closed rather than guess the other boundary"
            );
            assert_eq!(fs::read_to_string(&config).unwrap(), content, "{name} must not change");
            assert!(!backup_path(&config).exists(), "{name} must not be backed up");
        }
    }

    // ── M21: second run changes nothing ──────────────────────────────────────
    #[tokio::test]
    async fn m21_a_second_block_removal_is_a_no_op() {
        let home = temp_dir("m21");
        let config = install_kimi_block(&home).await;

        assert!(remove_managed_block_from_config(&config).unwrap());
        let after_first = fs::read_to_string(&config).unwrap();

        assert!(!remove_managed_block_from_config(&config).unwrap());
        assert_eq!(fs::read_to_string(&config).unwrap(), after_first);
    }

    // ── M22: one whole pass retires the block and its action script ──────────
    #[tokio::test]
    async fn m22_one_pass_retires_the_block_and_its_script() {
        if a_config_root_is_overridden() || cfg!(feature = "dev-instance") {
            return;
        }

        let home = temp_dir("m22");
        let config = install_kimi_block(&home).await;
        let script = home.join(".kimi-code/hooks/agent-terminal-state");
        assert!(script.exists(), "the installer writes the action script");
        let marker = home.join(".config/agent-terminal/hook-migration.json");

        remove_installed_hooks(&home, &marker);

        let after = fs::read_to_string(&config).unwrap();
        assert!(!after.contains(TOML_BLOCK_BEGIN), "the block still sits in config.toml");
        assert!(!script.exists(), "nothing names the action script any more");
        assert!(!home.join(".kimi-code/hooks").exists(), "the empty hooks dir goes with it");
        assert!(home.join(".kimi-code").exists(), "the agent's own config dir stays");
        assert_eq!(applied_migration_version(&marker), HOOK_MIGRATION_VERSION);

        // The marker skips the second pass outright, so nothing is rewritten.
        remove_installed_hooks(&home, &marker);
        assert_eq!(fs::read_to_string(&config).unwrap(), after);
    }

    // ── M23: a refused block keeps the script its lines still run ────────────
    #[tokio::test]
    async fn m23_a_refused_block_keeps_its_action_script() {
        if a_config_root_is_overridden() || cfg!(feature = "dev-instance") {
            return;
        }

        let home = temp_dir("m23");
        let config = install_kimi_block(&home).await;
        // A hand edit that took the end marker and left the entries behind.
        let half_edited = fs::read_to_string(&config)
            .unwrap()
            .replace(&format!("{TOML_BLOCK_END}\n"), "");
        fs::write(&config, &half_edited).unwrap();

        remove_installed_hooks(&home, &home.join(".config/agent-terminal/hook-migration.json"));

        assert_eq!(fs::read_to_string(&config).unwrap(), half_edited, "the file is left alone");
        assert!(
            home.join(".kimi-code/hooks/agent-terminal-state").exists(),
            "entries that survived a refused removal still run this script"
        );
    }

    // ── M24: a refused target is not a finished pass ─────────────────────────
    #[test]
    fn m24_a_refused_target_leaves_the_marker_for_the_next_launch() {
        if a_config_root_is_overridden() || cfg!(feature = "dev-instance") {
            return;
        }

        let home = temp_dir("m24");
        fs::create_dir_all(home.join(".claude")).unwrap();
        fs::write(home.join(".claude/settings.json"), "{ not json }").unwrap();
        let marker = home.join(".config/agent-terminal/hook-migration.json");

        remove_installed_hooks(&home, &marker);

        assert_eq!(
            applied_migration_version(&marker),
            0,
            "our entries are still live, so the pass has to run again"
        );

        // The retry, with the config parsing this time. Repeating the pass is
        // safe because every removal in it is idempotent.
        write_json(&home.join(".claude/settings.json"), &claude_on_disk(&home));

        remove_installed_hooks(&home, &marker);

        let raw = fs::read_to_string(home.join(".claude/settings.json")).unwrap();
        assert!(!raw.contains("agent-terminal"), "the retry finished the job");
        assert_eq!(applied_migration_version(&marker), HOOK_MIGRATION_VERSION);
    }

    // ── M14: the marker keeps the pass to one run ────────────────────────────
    #[test]
    fn m14_marker_round_trips_the_applied_version() {
        let marker = temp_dir("m14").join("hook-migration.json");
        assert_eq!(applied_migration_version(&marker), 0, "absent marker reads as 0");

        record_migration_version(&marker, HOOK_MIGRATION_VERSION);
        assert_eq!(applied_migration_version(&marker), HOOK_MIGRATION_VERSION);

        fs::write(&marker, "not json").unwrap();
        assert_eq!(applied_migration_version(&marker), 0, "unreadable marker reads as 0");
    }
}
