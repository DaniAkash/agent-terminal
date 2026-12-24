//! Claude Code's own record of which process is in which conversation.
//!
//! Claude Code writes `sessions/<pid>.json` under its config root for every
//! running process, naming the conversation that process is in. That is the
//! one thing a transcript directory cannot say: two agents in one directory
//! write into the same place, and nothing in a transcript ties it to a pid.
//!
//! The file is internal to another product and undocumented, so every read
//! here fails safe. A file that is missing, unreadable, too large, not JSON,
//! missing a field, holding a field of the wrong type, or naming a process
//! other than the one asked about answers `None`, and `None` means no pin.
//!
//! Only `pid`, `sessionId`, `cwd`, `procStart` and `startedAt` are read. The
//! `<pid>.<hash>.key` files beside each entry are never opened: every path
//! read here is built as `<digits>.json`.

use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Deserialize;

/// Larger than any real entry by two orders of magnitude. Anything bigger is
/// not the file this module knows how to read.
const MAX_ENTRY_BYTES: u64 = 64 * 1024;

/// How far a recorded start may sit from the live process's own. Both sides
/// are whole seconds read through different clocks, so exact equality would
/// reject a real entry on a rounding difference.
const START_SLACK_SECS: u64 = 2;

/// How long after the process started its first registry write may land.
/// Measured at up to three seconds; the bound is generous because the lower
/// bound is the one that rejects a stale entry.
const FIRST_WRITE_SLACK_SECS: u64 = 120;

/// The fields read from an entry, each kept as raw JSON so a field that
/// changes type is one missing field rather than an unreadable entry.
#[derive(Deserialize)]
struct RawEntry {
    #[serde(default)]
    pid: Option<serde_json::Value>,
    #[serde(default, rename = "sessionId")]
    session_id: Option<serde_json::Value>,
    #[serde(default)]
    cwd: Option<serde_json::Value>,
    #[serde(default, rename = "procStart")]
    proc_start: Option<serde_json::Value>,
    #[serde(default, rename = "startedAt")]
    started_at: Option<serde_json::Value>,
}

/// One entry that named a live process and passed every check.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub session_id: String,
    pub cwd: Option<String>,
}

pub fn sessions_dir(config_root: &Path) -> PathBuf {
    config_root.join("sessions")
}

fn entry_path(config_root: &Path, pid: u32) -> PathBuf {
    sessions_dir(config_root).join(format!("{pid}.json"))
}

fn read_bounded(path: &Path) -> Option<Vec<u8>> {
    let file = std::fs::File::open(path).ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_ENTRY_BYTES + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > MAX_ENTRY_BYTES {
        return None;
    }
    Some(bytes)
}

/// A session id is used as a file name and as an argument, so it is held to
/// the shape real ids have rather than trusted as whatever was written.
pub fn is_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && !id.starts_with('-')
}

/// `procStart` as written: `ps -o lstart=` rendered in UTC, such as
/// `Mon Dec  1 09:05:03 2026`. Epoch seconds, or `None` for any other shape.
fn parse_proc_start(text: &str) -> Option<u64> {
    let normalised = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let at = chrono::NaiveDateTime::parse_from_str(&normalised, "%a %b %d %H:%M:%S %Y").ok()?;
    u64::try_from(at.and_utc().timestamp()).ok()
}

/// Whether the entry was written by the process that has `pid` now, rather
/// than by an earlier one that died and left its file behind for a new
/// process to inherit along with the pid.
///
/// A stale entry always started before the live process did, because its
/// process had to die before the pid could be handed out again, so the lower
/// bound is the check that matters. `procStart` is the process's own start
/// and is decisive when it can be read. Only when it cannot is `startedAt`
/// used, which is when the agent first wrote the entry, a few seconds later.
fn written_by_live_process(raw: &RawEntry, live_started_secs: u64) -> bool {
    let proc_start = raw
        .proc_start
        .as_ref()
        .and_then(|v| v.as_str())
        .and_then(parse_proc_start);
    if let Some(recorded) = proc_start {
        return recorded.abs_diff(live_started_secs) <= START_SLACK_SECS;
    }
    let Some(started_ms) = raw.started_at.as_ref().and_then(|v| v.as_f64()) else {
        return false;
    };
    if !started_ms.is_finite() || started_ms < 0.0 {
        return false;
    }
    let started_secs = (started_ms / 1000.0) as u64;
    started_secs + START_SLACK_SECS >= live_started_secs
        && started_secs <= live_started_secs + FIRST_WRITE_SLACK_SECS
}

/// The entry for `pid`, given when the live process with that pid started.
pub fn entry_for(config_root: &Path, pid: u32, live_started_secs: u64) -> Option<Entry> {
    if pid == 0 {
        return None;
    }
    let bytes = read_bounded(&entry_path(config_root, pid))?;
    let raw: RawEntry = serde_json::from_slice(&bytes).ok()?;
    if raw.pid.as_ref().and_then(|v| v.as_u64()) != Some(u64::from(pid)) {
        return None;
    }
    if !written_by_live_process(&raw, live_started_secs) {
        return None;
    }
    let session_id = raw.session_id.as_ref().and_then(|v| v.as_str())?;
    if !is_session_id(session_id) {
        return None;
    }
    let cwd = raw.cwd.as_ref().and_then(|v| v.as_str()).map(str::to_string);
    Some(Entry { session_id: session_id.to_string(), cwd })
}

/// When the live process with `pid` started, in epoch seconds, or `None`
/// when there is no such process.
pub fn process_started_secs(pid: u32) -> Option<u64> {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
    let target = Pid::from(pid as usize);
    let mut sys = System::new();
    sys.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[target]),
        true,
        ProcessRefreshKind::nothing(),
    );
    sys.process(target).map(|p| p.start_time())
}

/// The conversation the running process `pid` is in, by Claude Code's own
/// account, or `None` whenever that account cannot be trusted.
pub fn live_session(config_root: &Path, pid: u32) -> Option<String> {
    let started = process_started_secs(pid)?;
    entry_for(config_root, pid, started).map(|entry| entry.session_id)
}

/// The pids of every entry in the registry, by file name alone.
fn listed_pids(config_root: &Path) -> Vec<u32> {
    let Ok(entries) = std::fs::read_dir(sessions_dir(config_root)) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let stem = name.to_str()?.strip_suffix(".json")?;
            if stem.is_empty() || !stem.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            stem.parse().ok()
        })
        .collect()
}

/// Whether Claude Code says another live process of its own is working in
/// `dir`. Used only to decide whether guessing from transcripts is safe, so an
/// entry that cannot be verified does not count either way.
pub fn another_agent_in(
    config_root: &Path,
    our_pid: u32,
    dir: &str,
    started: impl Fn(u32) -> Option<u64>,
) -> bool {
    let ours = canonical(dir);
    listed_pids(config_root)
        .into_iter()
        .filter(|pid| *pid != our_pid)
        .filter_map(|pid| entry_for(config_root, pid, started(pid)?))
        .any(|entry| entry.cwd.as_deref().map(canonical).as_deref() == Some(ours.as_str()))
}

fn canonical(path: &str) -> String {
    std::fs::canonicalize(path)
        .ok()
        .and_then(|p| p.to_str().map(str::to_string))
        .unwrap_or_else(|| path.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIVE: u64 = 1_765_000_000;

    fn lstart_utc(secs: u64) -> String {
        chrono::DateTime::from_timestamp(secs as i64, 0)
            .unwrap()
            .format("%a %b %e %H:%M:%S %Y")
            .to_string()
    }

    fn write(root: &Path, pid: u32, body: &str) {
        std::fs::create_dir_all(sessions_dir(root)).unwrap();
        std::fs::write(entry_path(root, pid), body).unwrap();
    }

    fn entry_json(pid: u32, session: &str, proc_start_secs: u64) -> String {
        serde_json::json!({
            "pid": pid,
            "sessionId": session,
            "cwd": "/work/project",
            "startedAt": (proc_start_secs + 2) * 1000,
            "procStart": lstart_utc(proc_start_secs),
            "kind": "interactive",
            "status": "idle",
            "someFieldAddedLater": { "nested": [1, 2, 3] },
        })
        .to_string()
    }

    #[test]
    fn a_live_entry_names_its_session() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), 4242, &entry_json(4242, "session-a", LIVE));
        assert_eq!(
            entry_for(tmp.path(), 4242, LIVE).map(|e| e.session_id),
            Some("session-a".to_string()),
        );
    }

    #[test]
    fn the_start_time_is_read_with_a_single_digit_day() {
        assert_eq!(parse_proc_start("Mon Dec  1 09:05:03 2025"), Some(1_764_579_903));
        assert_eq!(parse_proc_start(&lstart_utc(LIVE)), Some(LIVE));
        assert_eq!(parse_proc_start("yesterday"), None);
    }

    /// The pid was handed to a new process after the one that wrote the entry
    /// died without removing it, which is what `kill -9` leaves behind.
    #[test]
    fn an_entry_left_by_a_dead_process_is_not_the_live_ones() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), 4242, &entry_json(4242, "old-session", LIVE - 600));
        assert_eq!(entry_for(tmp.path(), 4242, LIVE), None);
        // Seconds earlier is still earlier.
        write(tmp.path(), 4242, &entry_json(4242, "old-session", LIVE - 5));
        assert_eq!(entry_for(tmp.path(), 4242, LIVE), None);
    }

    #[test]
    fn a_rounding_difference_in_the_start_is_still_the_same_process() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), 4242, &entry_json(4242, "session-a", LIVE - 1));
        assert!(entry_for(tmp.path(), 4242, LIVE).is_some());
    }

    /// `procStart` decides when it can be read; `startedAt` stands in only
    /// when it cannot, and still rejects an entry written before the live
    /// process existed.
    #[test]
    fn without_a_readable_process_start_the_first_write_decides() {
        let tmp = tempfile::tempdir().unwrap();
        let fresh = serde_json::json!({
            "pid": 4242, "sessionId": "session-a", "startedAt": (LIVE + 3) * 1000,
            "procStart": 17,
        });
        write(tmp.path(), 4242, &fresh.to_string());
        assert!(entry_for(tmp.path(), 4242, LIVE).is_some());

        let stale = serde_json::json!({
            "pid": 4242, "sessionId": "session-a", "startedAt": (LIVE - 90) * 1000,
        });
        write(tmp.path(), 4242, &stale.to_string());
        assert_eq!(entry_for(tmp.path(), 4242, LIVE), None);

        let neither = serde_json::json!({ "pid": 4242, "sessionId": "session-a" });
        write(tmp.path(), 4242, &neither.to_string());
        assert_eq!(entry_for(tmp.path(), 4242, LIVE), None);
    }

    #[test]
    fn an_entry_naming_another_pid_is_not_this_ones() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), 4242, &entry_json(9999, "session-a", LIVE));
        assert_eq!(entry_for(tmp.path(), 4242, LIVE), None);
    }

    #[test]
    fn anything_unreadable_fails_safe() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(entry_for(tmp.path(), 4242, LIVE), None, "no registry at all");

        for body in [
            "",
            "not json",
            "[]",
            "{\"pid\": 4242",
            r#"{"pid": "4242", "sessionId": "session-a"}"#,
            r#"{"pid": 4242, "sessionId": 12345}"#,
        ] {
            write(tmp.path(), 4242, body);
            assert_eq!(entry_for(tmp.path(), 4242, LIVE), None, "{body}");
        }

        let mut huge = entry_json(4242, "session-a", LIVE);
        huge.insert_str(1, &format!("\"pad\": \"{}\",", "x".repeat(MAX_ENTRY_BYTES as usize)));
        write(tmp.path(), 4242, &huge);
        assert_eq!(entry_for(tmp.path(), 4242, LIVE), None, "oversized");

        std::fs::remove_file(entry_path(tmp.path(), 4242)).unwrap();
        std::fs::create_dir(entry_path(tmp.path(), 4242)).unwrap();
        assert_eq!(entry_for(tmp.path(), 4242, LIVE), None, "a directory");
    }

    #[cfg(unix)]
    #[test]
    fn an_entry_that_cannot_be_opened_fails_safe() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), 4242, &entry_json(4242, "session-a", LIVE));
        let path = entry_path(tmp.path(), 4242);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
        let readable = std::fs::read(&path).is_ok();
        let answer = entry_for(tmp.path(), 4242, LIVE);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
        if !readable {
            assert_eq!(answer, None);
        }
    }

    /// The id becomes a file name and an argument, so one that could walk out
    /// of the project directory or read as a flag is refused.
    #[test]
    fn a_session_id_of_the_wrong_shape_is_refused() {
        let tmp = tempfile::tempdir().unwrap();
        for id in ["", "../escape", "a/b", "-r", "has space", &"x".repeat(129)] {
            write(tmp.path(), 4242, &entry_json(4242, id, LIVE));
            assert_eq!(entry_for(tmp.path(), 4242, LIVE), None, "{id}");
        }
        assert!(is_session_id("0f3c2a9e-1b2c-4d5e-8f90-a1b2c3d4e5f6"));
    }

    #[test]
    fn pid_zero_is_never_looked_up() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), 0, &entry_json(0, "session-a", LIVE));
        assert_eq!(entry_for(tmp.path(), 0, LIVE), None);
    }

    #[test]
    fn another_live_agent_in_the_same_directory_is_seen() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("work");
        std::fs::create_dir(&dir).unwrap();
        let dir = dir.to_str().unwrap().to_string();
        let started = |_pid: u32| Some(LIVE);

        let body = |pid: u32, cwd: &str| {
            serde_json::json!({
                "pid": pid, "sessionId": "session-x", "cwd": cwd,
                "procStart": lstart_utc(LIVE),
            })
            .to_string()
        };
        write(tmp.path(), 100, &body(100, &dir));
        assert!(!another_agent_in(tmp.path(), 100, &dir, started), "only ourselves");

        write(tmp.path(), 200, &body(200, "/somewhere/else"));
        assert!(!another_agent_in(tmp.path(), 100, &dir, started), "elsewhere");

        // A key file beside an entry is not an entry.
        std::fs::write(sessions_dir(tmp.path()).join("300.abcdef.key"), b"secret").unwrap();
        assert!(!another_agent_in(tmp.path(), 100, &dir, started));

        write(tmp.path(), 400, &body(400, &dir));
        assert!(another_agent_in(tmp.path(), 100, &dir, started), "a second agent here");
        assert!(
            !another_agent_in(tmp.path(), 100, &dir, |pid| (pid != 400).then_some(LIVE)),
            "an entry whose process is gone does not count",
        );
    }

    #[test]
    fn the_live_process_start_is_read_for_this_process() {
        let started = process_started_secs(std::process::id()).expect("this process is alive");
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        assert!(started <= now);
    }
}
