//! OSC 7577 Program Resume: a program tells its terminal how to start it again.
//!
//! The terminal puts a fresh secret in the environment of the first process on
//! each pty. A program that reports proves it knows the secret by hashing it
//! with the report, so text that was merely printed, a file shown with `cat` or
//! anything that arrives over `ssh`, can never register a command. Presence of
//! the variable is the whole of feature detection: there is no query.
//!
//! Pinned to revision 0.6 of the specification.
//!
//! A verified report becomes a record of this pty. At most eight are kept, one
//! per owning process, and the one whose owner is nearest the pty's first
//! process is the tab's. Whether that record may ever run is not decided
//! here: it goes through the same resume rules as everything the process scan
//! finds, and its command line is written down only if they trust it.

use std::collections::HashMap;
use std::fmt;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig};
use base64::engine::DecodePaddingMode;
use base64::Engine;
use sha2::{Digest, Sha256};

/// The variable a program reads the token from.
pub const TOKEN_VAR: &str = "OSC7577_TOKEN";

/// One pty's secret.
///
/// It reaches the first process's environment and nowhere else: it is never
/// logged, never sent to a client and never written to disk, and `Debug` does
/// not print it.
#[derive(Clone, PartialEq, Eq)]
pub struct Token(String);

impl Token {
    /// A new token from the operating system's secure random source.
    ///
    /// 64 lowercase hex characters, which is inside the specification's
    /// `[A-Za-z0-9_-]{22,64}` and carries 244 random bits.
    pub fn generate() -> Self {
        let mut token = String::with_capacity(64);
        for _ in 0..2 {
            token.push_str(&uuid::Uuid::new_v4().simple().to_string());
        }
        Self(token)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[cfg(test)]
impl Token {
    pub(crate) fn known(value: &str) -> Self {
        Self(value.to_string())
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token(..)")
    }
}

/// The sequence opener a report starts with.
const OPENER: &[u8] = b"\x1b]7577;";
/// The longest whole sequence read, opener and terminator included. The
/// specification sets 2048 bytes as the least a terminal may accept.
const MAX_SEQUENCE: usize = 8192;
/// The specification sets 64 elements as the least a terminal may accept.
const MAX_ARGV: usize = 256;
/// How far a report's `time` may be from this machine's clock, the window the
/// specification recommends.
const TIME_WINDOW_SECS: u64 = 60;
/// Records one pty keeps. The specification leaves this to the terminal; it
/// is the number Rex keeps.
pub const MAX_RECORDS: usize = 8;
/// `:mac=` and 64 hex characters, the fixed tail of every body.
const MAC_TAIL: usize = 5 + 64;
/// The keys this implementation understands, which is what `need` is checked
/// against.
const IMPLEMENTED: &[&str] = &["pid", "time", "mac", "argv", "cwd", "clear", "need"];
/// How often the owners of held records are checked for having exited.
const SWEEP_EVERY: Duration = Duration::from_secs(1);

/// What a verified report asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Request {
    /// Start this command again, in this directory if one was given.
    Resume { argv: Vec<String>, cwd: Option<String> },
    /// Forget this owner's command.
    Clear,
}

/// A report that passed every check the protocol itself defines.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Report {
    pub pid: u32,
    pub time: u64,
    pub request: Request,
}

/// The specification's two ways of not accepting a report.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// No effect at all: the sender may not know the token, so nothing it
    /// says can be acted on, not even to remove a record.
    Ignored,
    /// The sender knew the token and sent something unacceptable. Its
    /// owner's records are removed, because its command has changed to one
    /// that cannot be held.
    Rejected { owner: Option<u32> },
    Accepted(Report),
}

/// Standard base64, padding optional, so a missing pad is decoded and a wrong
/// one is not.
const B64_UNPADDED: GeneralPurpose = GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::RequireNone),
);
const B64_PADDED: GeneralPurpose = GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::RequireCanonical),
);

/// Verify one report body, the bytes between `ESC ] 7577 ;` and the
/// terminator, in the order the specification sets: the `mac`, then the
/// `time`, and only then anything else.
///
/// `last_time` is when the last report accepted for a pid was made; one made
/// earlier than that is ignored, so a replayed report cannot replace a newer
/// one inside the window.
pub fn verify(body: &[u8], token: &Token, now: u64, last_time: impl Fn(u32) -> Option<u64>) -> Verdict {
    if body.len() < MAC_TAIL || body.len() + OPENER.len() + 2 > MAX_SEQUENCE {
        return Verdict::Ignored;
    }
    let (signed, tail) = body.split_at(body.len() - MAC_TAIL);
    let Some(mac) = tail.strip_prefix(b":mac=") else {
        return Verdict::Ignored;
    };
    if !mac.iter().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Verdict::Ignored;
    }
    let mut hasher = Sha256::new();
    hasher.update(signed);
    hasher.update(b":");
    hasher.update(token.as_str().as_bytes());
    let expected = hex(&hasher.finalize());
    if !constant_time_eq::constant_time_eq(expected.as_bytes(), mac) {
        return Verdict::Ignored;
    }

    let Ok(signed) = std::str::from_utf8(signed) else {
        return Verdict::Rejected { owner: None };
    };
    let pairs: Vec<&str> = signed.split(':').collect();
    let Some(time) = sole_number(&pairs, "time") else {
        return Verdict::Ignored;
    };
    if time.abs_diff(now) > TIME_WINDOW_SECS {
        return Verdict::Ignored;
    }
    let owner = sole_number(&pairs, "pid").and_then(|pid| u32::try_from(pid).ok());
    if let Some(pid) = owner {
        if last_time(pid).is_some_and(|last| time < last) {
            return Verdict::Ignored;
        }
    }

    match parse(&pairs) {
        Ok(request) => match owner {
            Some(pid) => Verdict::Accepted(Report { pid, time, request }),
            None => Verdict::Rejected { owner: None },
        },
        Err(()) => Verdict::Rejected { owner },
    }
}

fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push(DIGITS[usize::from(b >> 4)] as char);
        out.push(DIGITS[usize::from(b & 0xf)] as char);
    }
    out
}

/// `[1-9][0-9]*`, the grammar of `pid` and `time`.
fn number(value: &str) -> Option<u64> {
    let first = value.bytes().next()?;
    if !(b'1'..=b'9').contains(&first) || !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

/// The value of `key` when it appears exactly once and is a number. Read
/// before the strict parse, because `time` has to be checked before anything
/// else is, and `pid` names whose records a rejection removes.
fn sole_number(pairs: &[&str], key: &str) -> Option<u64> {
    let mut found = pairs.iter().filter_map(|pair| pair.split_once('=')).filter(|(k, _)| *k == key);
    let (_, value) = found.next()?;
    if found.next().is_some() {
        return None;
    }
    number(value)
}

fn is_key(key: &str) -> bool {
    !key.is_empty() && key.bytes().all(|b| b.is_ascii_lowercase())
}

fn is_value(value: &str) -> bool {
    value
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b',' | b'+' | b'/' | b'=' | b'-'))
}

/// The strict parse. Anything malformed, repeated, missing or out of range
/// rejects the whole report.
fn parse(pairs: &[&str]) -> Result<Request, ()> {
    let mut seen: HashMap<&str, &str> = HashMap::new();
    for pair in pairs {
        let (key, value) = pair.split_once('=').ok_or(())?;
        if !is_key(key) || !is_value(value) || key == "mac" || seen.insert(key, value).is_some() {
            return Err(());
        }
    }
    if let Some(need) = seen.get("need") {
        for key in need.split(',') {
            if !is_key(key) || !IMPLEMENTED.contains(&key) {
                return Err(());
            }
        }
    }
    number(seen.get("pid").ok_or(())?).ok_or(())?;
    number(seen.get("time").ok_or(())?).ok_or(())?;

    match (seen.get("argv"), seen.get("clear")) {
        (Some(_), Some(_)) | (None, None) => Err(()),
        (None, Some(clear)) => (*clear == "1").then_some(Request::Clear).ok_or(()),
        (Some(argv), None) => {
            let argv = argv.split(',').map(decode).collect::<Result<Vec<_>, _>>()?;
            if argv.len() > MAX_ARGV || !is_command(&argv[0]) {
                return Err(());
            }
            let cwd = match seen.get("cwd") {
                None => None,
                Some(cwd) => Some(decode(cwd).ok().filter(|c| c.starts_with('/')).ok_or(())?),
            };
            Ok(Request::Resume { argv, cwd })
        }
    }
}

/// One base64 element, as UTF-8 text with no control character in it.
fn decode(element: &str) -> Result<String, ()> {
    let engine = if element.contains('=') { &B64_PADDED } else { &B64_UNPADDED };
    let bytes = engine.decode(element).map_err(|_| ())?;
    let text = String::from_utf8(bytes).map_err(|_| ())?;
    if text.chars().any(char::is_control) {
        return Err(());
    }
    Ok(text)
}

/// A bare command name, looked up on `PATH` when it runs, or an absolute
/// path. Never a relative path, and never something that reads as a flag.
fn is_command(first: &str) -> bool {
    if first.starts_with('/') {
        return true;
    }
    !first.is_empty() && !first.starts_with('-') && !first.contains('/') && !first.contains('\\')
}

/// Finds whole OSC 7577 sequences in pty output, carrying an unfinished one
/// over to the next read so a report split across reads is still seen whole.
#[derive(Debug, Default)]
pub struct Scanner {
    carry: Vec<u8>,
}

impl Scanner {
    /// The body of every sequence that ends in this chunk. A sequence longer
    /// than the limit is dropped, which the specification calls ignored:
    /// what was cut short cannot be verified.
    pub fn feed(&mut self, chunk: &[u8]) -> Vec<Vec<u8>> {
        if self.carry.is_empty() {
            if !chunk.contains(&0x1b) {
                return Vec::new();
            }
            return self.scan(chunk);
        }
        let mut data = std::mem::take(&mut self.carry);
        data.extend_from_slice(chunk);
        self.scan(&data)
    }

    fn scan(&mut self, data: &[u8]) -> Vec<Vec<u8>> {
        let mut bodies = Vec::new();
        let mut pos = 0;
        while let Some(at) = find(&data[pos..], OPENER) {
            let start = pos + at + OPENER.len();
            match terminator(&data[start..]) {
                End::Found { body_len, term_len } => {
                    if OPENER.len() + body_len + term_len <= MAX_SEQUENCE {
                        bodies.push(data[start..start + body_len].to_vec());
                    }
                    pos = start + body_len + term_len;
                }
                End::Cancelled { at } => pos = start + at,
                End::NotYet => {
                    if data.len() - (pos + at) <= MAX_SEQUENCE {
                        self.carry = data[pos + at..].to_vec();
                        return bodies;
                    }
                    pos = start;
                }
            }
        }
        let rest = &data[pos..];
        let keep = (1..OPENER.len()).rev().find(|n| rest.ends_with(&OPENER[..*n])).unwrap_or(0);
        self.carry = rest[rest.len() - keep..].to_vec();
        bodies
    }
}

enum End {
    Found { body_len: usize, term_len: usize },
    /// Another escape sequence started before this one ended, which ends it
    /// unfinished.
    Cancelled { at: usize },
    NotYet,
}

fn terminator(data: &[u8]) -> End {
    for (i, b) in data.iter().enumerate() {
        match b {
            0x07 => return End::Found { body_len: i, term_len: 1 },
            0x1b => {
                return match data.get(i + 1) {
                    Some(b'\\') => End::Found { body_len: i, term_len: 2 },
                    Some(_) => End::Cancelled { at: i },
                    None => End::NotYet,
                }
            }
            0x18 | 0x1a => return End::Cancelled { at: i + 1 },
            _ => {}
        }
    }
    End::NotYet
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    let mut from = 0;
    while let Some(at) = haystack[from..].iter().position(|b| *b == needle[0]) {
        if haystack[from + at..].starts_with(needle) {
            return Some(from + at);
        }
        from += at + 1;
    }
    None
}

/// What is known about one process, read from the operating system.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProcessInfo {
    pub parent: Option<u32>,
    /// Epoch seconds. A pid that is reused gets a different one.
    pub started: u64,
    pub exe: Option<PathBuf>,
    pub cwd: Option<String>,
}

/// A snapshot of the processes a report's owner is judged against.
#[derive(Debug, Clone, Default)]
pub struct ProcessTable(pub HashMap<u32, ProcessInfo>);

impl ProcessTable {
    /// Every live process with its parent and start time, and `owner` with
    /// its executable and working directory as well.
    pub fn read(owner: u32) -> Self {
        use sysinfo::{Pid, ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, System, UpdateKind};
        let mut sys = System::new();
        sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&[Pid::from_u32(owner)]),
            true,
            ProcessRefreshKind::nothing()
                .with_exe(UpdateKind::Always)
                .with_cwd(UpdateKind::Always),
        );
        let table = sys
            .processes()
            .iter()
            .filter(|(_, p)| p.status() != ProcessStatus::Zombie)
            .map(|(pid, p)| {
                let info = ProcessInfo {
                    parent: p.parent().map(Pid::as_u32),
                    started: p.start_time(),
                    exe: p.exe().map(PathBuf::from),
                    cwd: p.cwd().and_then(|c| c.to_str()).map(str::to_string),
                };
                (pid.as_u32(), info)
            })
            .collect();
        Self(table)
    }

    /// When each of `pids` that is still running started.
    pub fn started(pids: &[u32]) -> HashMap<u32, u64> {
        use sysinfo::{Pid, ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, System};
        let targets: Vec<Pid> = pids.iter().map(|p| Pid::from_u32(*p)).collect();
        let mut sys = System::new();
        sys.refresh_processes_specifics(ProcessesToUpdate::Some(&targets), true, ProcessRefreshKind::nothing());
        sys.processes()
            .iter()
            .filter(|(_, p)| p.status() != ProcessStatus::Zombie)
            .map(|(pid, p)| (pid.as_u32(), p.start_time()))
            .collect()
    }
}

/// The pty a report arrived on: its first process, and the shell binary that
/// process was started as.
#[derive(Debug, Clone, Copy)]
pub struct Pty<'a> {
    pub first_pid: u32,
    pub shell: &'a str,
}

/// How many steps below the pty's first process `pid` is, if it is in the
/// pty's tree at all and is not the shell itself.
///
/// The first process counts as the shell while it is still running the shell
/// binary. Once a restored program has replaced it, that program is the
/// first process and may report for itself.
pub fn owner_depth(pid: u32, pty: Pty<'_>, procs: &ProcessTable) -> Option<usize> {
    procs.0.get(&pid)?;
    if pid == pty.first_pid {
        let exe = procs.0.get(&pid).and_then(|p| p.exe.as_ref())?;
        return (!same_file(exe, pty.shell)).then_some(0);
    }
    let mut at = pid;
    for depth in 1..=64 {
        let parent = procs.0.get(&at)?.parent?;
        if parent == pty.first_pid {
            return Some(depth);
        }
        at = parent;
    }
    None
}

fn same_file(exe: &std::path::Path, shell: &str) -> bool {
    let canonical = |p: &std::path::Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    canonical(exe) == canonical(std::path::Path::new(shell))
}

/// One accepted report, held for the program that sent it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Record {
    pub pid: u32,
    /// When the owner started, so a reused pid is not mistaken for it.
    pub started: u64,
    /// Steps below the pty's first process. The nearest owner's record is the
    /// tab's, because a program is expected to bring back what it started.
    pub depth: usize,
    pub argv: Vec<String>,
    /// The report's own directory, or the owner's when the report was
    /// accepted.
    pub cwd: Option<String>,
    /// Acceptance order, so the newest wins between owners at one depth.
    seq: u64,
}

#[cfg(test)]
impl Record {
    pub(crate) fn reported_by(pid: u32, argv: &[&str], cwd: &str) -> Self {
        Self {
            pid,
            started: 1,
            depth: 1,
            argv: argv.iter().map(|a| (*a).to_string()).collect(),
            cwd: Some(cwd.to_string()),
            seq: 1,
        }
    }
}

/// What the tab should now hold, after a report or an owner exiting.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    /// This is the tab's record now.
    Record(Record),
    /// The tab's program asked to be forgotten, or sent a command that could
    /// not be held, and nothing else in the pty has reported.
    Cleared { pid: u32 },
    /// Every owner has exited. What was recorded for the tab stays recorded.
    Gone,
}

/// What one pty knows about Program Resume.
#[derive(Debug)]
pub struct ResumeState {
    /// `None` when reports are not accepted at all, in which case the pty is
    /// given no token and a program has nothing to sign with.
    token: Option<Token>,
    scanner: Scanner,
    records: Vec<Record>,
    /// When the last report accepted for each pid was made.
    last_time: HashMap<u32, u64>,
    seq: u64,
    last_sweep: Option<Instant>,
    /// The owner whose clear, or rejected report, removed its command during
    /// the current read.
    cleared: Option<u32>,
}

impl ResumeState {
    /// The state for a pty about to be spawned.
    ///
    /// An app running as root gives out no token: a command registered by a
    /// program that kept the token with fewer rights would later run with
    /// root's.
    pub fn new() -> Self {
        let token = (!running_as_root()).then(Token::generate);
        Self::with_token(token)
    }

    pub fn with_token(token: Option<Token>) -> Self {
        Self {
            token,
            scanner: Scanner::default(),
            records: Vec::new(),
            last_time: HashMap::new(),
            seq: 0,
            last_sweep: None,
            cleared: None,
        }
    }

    pub fn token(&self) -> Option<&Token> {
        self.token.as_ref()
    }

    pub fn records(&self) -> &[Record] {
        &self.records
    }

    /// The tab's record: the owner nearest the pty's first process, and
    /// among owners at one depth the one that reported last.
    pub fn chosen(&self) -> Option<&Record> {
        self.records.iter().min_by(|a, b| a.depth.cmp(&b.depth).then(b.seq.cmp(&a.seq)))
    }

    /// Everything one read of pty output means for the tab's record: each
    /// report in it, then a check that the owners held are still running.
    pub fn feed(&mut self, chunk: &[u8], pty: Pty<'_>, now: u64) -> Option<Change> {
        let before = self.chosen().cloned();
        self.cleared = None;
        if self.token.is_some() {
            for body in self.scanner.feed(chunk) {
                self.receive(&body, pty, now, ProcessTable::read);
            }
        }
        if !self.records.is_empty() && self.last_sweep.map_or(true, |at| at.elapsed() >= SWEEP_EVERY) {
            self.last_sweep = Some(Instant::now());
            let pids: Vec<u32> = self.records.iter().map(|r| r.pid).collect();
            self.sweep(&ProcessTable::started(&pids));
        }
        self.change_from(before.as_ref())
    }

    /// Apply one report body on its own, for a caller that is not reading a
    /// stream. Returns what changed for the tab.
    pub fn apply(
        &mut self,
        body: &[u8],
        pty: Pty<'_>,
        now: u64,
        procs: impl FnOnce(u32) -> ProcessTable,
    ) -> Option<Change> {
        let before = self.chosen().cloned();
        self.cleared = None;
        self.receive(body, pty, now, procs);
        self.change_from(before.as_ref())
    }

    /// Apply one report body. `procs` is read only for a report that passed
    /// the protocol's own checks.
    pub fn receive(&mut self, body: &[u8], pty: Pty<'_>, now: u64, procs: impl FnOnce(u32) -> ProcessTable) {
        let Some(token) = self.token.as_ref() else {
            return;
        };
        let verdict = verify(body, token, now, |pid| self.last_time.get(&pid).copied());
        let report = match verdict {
            Verdict::Ignored => return,
            Verdict::Rejected { owner } => {
                if let Some(pid) = owner {
                    if self.forget(pid) {
                        self.cleared = Some(pid);
                    }
                }
                return;
            }
            Verdict::Accepted(report) => report,
        };
        let procs = procs(report.pid);
        let Some(depth) = owner_depth(report.pid, pty, &procs) else {
            if self.forget(report.pid) {
                self.cleared = Some(report.pid);
            }
            return;
        };
        let owner = &procs.0[&report.pid];
        self.last_time.retain(|_, at| at.saturating_add(TIME_WINDOW_SECS) >= now);
        self.last_time.insert(report.pid, report.time);
        let held = self.forget(report.pid);
        let Request::Resume { argv, cwd } = report.request else {
            // A restored program is the pty's first process and was never
            // recorded in this run, but the tab's record is its record.
            if held || depth == 0 {
                self.cleared = Some(report.pid);
            }
            return;
        };
        if self.records.len() >= MAX_RECORDS {
            if let Some(oldest) = self.records.iter().enumerate().min_by_key(|(_, r)| r.seq).map(|(i, _)| i) {
                self.records.remove(oldest);
            }
        }
        self.seq += 1;
        self.records.push(Record {
            pid: report.pid,
            started: owner.started,
            depth,
            argv,
            cwd: cwd.or_else(|| owner.cwd.clone()),
            seq: self.seq,
        });
    }

    /// Drop the records of owners that are no longer running, or whose pid
    /// now belongs to a process that started at another time.
    pub fn sweep(&mut self, started: &HashMap<u32, u64>) {
        self.records.retain(|r| started.get(&r.pid) == Some(&r.started));
    }

    /// Remove `pid`'s records, saying whether it had any.
    fn forget(&mut self, pid: u32) -> bool {
        let before = self.records.len();
        self.records.retain(|r| r.pid != pid);
        self.records.len() != before
    }

    /// What changed for the tab, given what its record was before.
    fn change_from(&self, before: Option<&Record>) -> Option<Change> {
        match (before, self.chosen()) {
            (Some(was), Some(now)) if was == now => None,
            (_, Some(now)) => Some(Change::Record(now.clone())),
            (_, None) => match (self.cleared, before) {
                (Some(pid), _) => Some(Change::Cleared { pid }),
                (None, Some(_)) => Some(Change::Gone),
                (None, None) => None,
            },
        }
    }
}

impl Default for ResumeState {
    fn default() -> Self {
        Self::new()
    }
}

/// This machine's clock in epoch seconds, which a report's `time` is held to.
pub fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// What the renderer is told about a tab's reported program.
///
/// The command line and the kept variables are included only when the resume
/// rules trust the record, asked the same way the writer of `projects.json`
/// asks them, so the renderer never decides trust and the two cannot drift.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reported {
    pub pid: u32,
    pub program: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub argv: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub env: std::collections::BTreeMap<String, String>,
    pub trusted: bool,
}

/// The record a reported program would be judged as.
pub fn as_resume_record(record: &Record) -> crate::projects_cache::ResumeRecord {
    let program = record
        .argv
        .first()
        .map(|a| crate::agents::resume::program_name(a).to_string())
        .unwrap_or_default();
    crate::projects_cache::ResumeRecord {
        agent_id: crate::agents::by_process_name(&program).map(|p| p.id.to_string()),
        program,
        argv: record.argv.clone(),
        cwd: record.cwd.clone().unwrap_or_default(),
        session_id: None,
        env: Default::default(),
        recorded_at: 0,
        source: Some(crate::projects_cache::RecordSource::Reported),
        refusal: None,
    }
}

/// What the renderer may know about `record`. `read_env` reads the owner's
/// start-time environment, for the names the trusting recipe keeps only.
pub fn reported(
    record: &Record,
    rules: &crate::agents::rules::RuleSet,
    read_env: impl Fn(u32, &[&str]) -> Option<std::collections::BTreeMap<String, String>>,
) -> Reported {
    let judged = as_resume_record(record);
    let recipe = rules.recipe_for(&judged).ok();
    // Claude Code does not report itself, but a hook running inside it can,
    // and its record must still name the conversation: restore never guesses
    // one for Claude Code.
    let session_id = recipe.as_ref().and_then(|r| match r.session {
        crate::agents::SessionSource::Reported => {
            crate::agents::reported::session_and_flags(r, &judged.argv).ok().map(|(session, _)| session)
        }
        crate::agents::SessionSource::ClaudeProjectDir => crate::agents::session::claude_session_in(&judged.argv),
        crate::agents::SessionSource::None => None,
    });
    let env = recipe
        .as_ref()
        .map(|recipe| {
            let names: Vec<&str> = recipe.env_keep.iter().map(String::as_str).collect();
            read_env(record.pid, &names).unwrap_or_default()
        })
        .unwrap_or_default();
    Reported {
        pid: record.pid,
        program: judged.program,
        argv: if recipe.is_some() { judged.argv } else { Vec::new() },
        cwd: record.cwd.clone(),
        agent_id: judged.agent_id,
        session_id,
        env,
        trusted: recipe.is_some(),
    }
}

/// The `program_resume` event for a change to the tab's record.
pub fn event(change: &Change, rules: &crate::agents::rules::RuleSet) -> serde_json::Value {
    match change {
        Change::Record(record) => serde_json::json!({
            "state": "record",
            "reported": reported(record, rules, crate::process_env::initial_env),
        }),
        Change::Cleared { pid } => serde_json::json!({ "state": "cleared", "pid": pid }),
        Change::Gone => serde_json::json!({ "state": "gone" }),
    }
}

#[cfg(target_os = "macos")]
fn running_as_root() -> bool {
    // SAFETY: geteuid has no preconditions and cannot fail.
    unsafe { libc::geteuid() == 0 }
}

#[cfg(target_os = "linux")]
fn running_as_root() -> bool {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata("/proc/self").map(|m| m.uid() == 0).unwrap_or(false)
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn running_as_root() -> bool {
    false
}

#[cfg(test)]
mod token_tests {
    use super::*;

    #[test]
    fn a_token_fits_the_specification_grammar() {
        let token = Token::generate();
        let s = token.as_str();
        assert!((22..=64).contains(&s.len()), "{}", s.len());
        assert!(s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'));
    }

    #[test]
    fn every_token_is_new() {
        let tokens: std::collections::HashSet<String> =
            (0..64).map(|_| Token::generate().as_str().to_string()).collect();
        assert_eq!(tokens.len(), 64);
    }

    #[test]
    fn debug_never_prints_the_token() {
        let token = Token::generate();
        let printed = format!("{token:?} {:?}", ResumeState::with_token(Some(token.clone())));
        assert!(!printed.contains(token.as_str()), "{printed}");
    }
}

#[cfg(test)]
mod protocol_tests {
    use super::*;

    /// The token every example in the specification is signed with.
    const SPEC_TOKEN: &str = "dummy-token-replace-me";
    const T: u64 = 1_795_543_200;

    fn token() -> Token {
        Token::known(SPEC_TOKEN)
    }

    fn check(body: &str, now: u64) -> Verdict {
        verify(body.as_bytes(), &token(), now, |_| None)
    }

    fn sign(rest: &str, token: &str) -> String {
        let mut hasher = Sha256::new();
        hasher.update(rest.as_bytes());
        hasher.update(b":");
        hasher.update(token.as_bytes());
        format!("{rest}:mac={}", hex(&hasher.finalize()))
    }

    fn b64(text: &str) -> String {
        base64::engine::general_purpose::STANDARD.encode(text)
    }

    #[test]
    fn the_specifications_examples_verify() {
        let nvim = "pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt:mac=9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b";
        assert_eq!(
            check(nvim, T),
            Verdict::Accepted(Report {
                pid: 74877,
                time: T,
                request: Request::Resume {
                    argv: vec![
                        "nvim".to_string(),
                        "-S".to_string(),
                        "/home/user/.local/state/nvim/sessions/8f2c1d.vim".to_string(),
                    ],
                    cwd: None,
                },
            }),
        );
        let clear = "pid=74877:time=1795543200:clear=1:mac=c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93";
        assert_eq!(check(clear, T), Verdict::Accepted(Report { pid: 74877, time: T, request: Request::Clear }));
        let lazygit = "pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=L2hvbWUvdXNlci9zcmMvcHJvamVjdA==:mac=35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1";
        assert_eq!(
            check(lazygit, T),
            Verdict::Accepted(Report {
                pid: 74877,
                time: T,
                request: Request::Resume {
                    argv: vec!["lazygit".to_string()],
                    cwd: Some("/home/user/src/project".to_string()),
                },
            }),
        );
        let wrap = "pid=90412:time=1795543200:argv=cmVzdW1lLXdyYXA=,c3No,ZGV2Ym94:mac=e76149d0ba54a83570ffab0583867dacdfa23928ba9d18604f0badea88b62b65";
        assert!(matches!(check(wrap, T), Verdict::Accepted(Report { pid: 90412, .. })));
    }

    /// The specification's table of invalid reports, row by row.
    #[test]
    fn the_specifications_invalid_reports_are_ignored_or_rejected_as_it_says() {
        let t = T.to_string();
        let zeros = "0".repeat(64);
        let ignored = [
            format!("pid=74877:time={t}:argv=bnZpbQ==:mac={zeros}"),
            format!("pid=74877:time={t}:argv=bnZpbQ=="),
            {
                let signed = sign(&format!("pid=74877:time={t}:argv=bnZpbQ=="), SPEC_TOKEN);
                let mac = signed.rsplit_once(":mac=").unwrap().1.to_string();
                format!("mac={mac}:pid=74877:time={t}:argv=bnZpbQ==")
            },
            sign("pid=74877:time=1000000000:argv=bnZpbQ==", SPEC_TOKEN),
            sign("pid=74877:argv=bnZpbQ==", SPEC_TOKEN),
        ];
        for body in ignored {
            assert_eq!(check(&body, T), Verdict::Ignored, "{body}");
        }
        let rejected = [
            format!("pid=74877:time={t}:argv=Li9ydW4uc2g="),
            format!("pid=74877:time={t}:argv=bnZpbQ==:clear=1"),
            format!("pid=74877:time={t}:argv=bnZpbQ==:cwd=cHJvamVjdA=="),
            format!("pid=74877:time={t}:argv=bnZpbQ==:need=later"),
        ];
        for rest in rejected {
            assert_eq!(check(&sign(&rest, SPEC_TOKEN), T), Verdict::Rejected { owner: Some(74877) }, "{rest}");
        }
    }

    #[test]
    fn a_report_signed_with_another_token_is_ignored() {
        let body = sign(&format!("pid=7:time={T}:argv={}", b64("nvim")), "another-token-of-22-chars");
        assert_eq!(check(&body, T), Verdict::Ignored);
    }

    #[test]
    fn time_must_be_inside_the_window_on_either_side() {
        let at = |time: u64| sign(&format!("pid=7:time={time}:argv={}", b64("nvim")), SPEC_TOKEN);
        assert!(matches!(check(&at(T - 60), T), Verdict::Accepted(_)));
        assert!(matches!(check(&at(T + 60), T), Verdict::Accepted(_)));
        assert_eq!(check(&at(T - 61), T), Verdict::Ignored);
        assert_eq!(check(&at(T + 61), T), Verdict::Ignored);
        let huge = sign(&format!("pid=7:time=99999999999999999999999:argv={}", b64("nvim")), SPEC_TOKEN);
        assert_eq!(check(&huge, T), Verdict::Ignored);
    }

    #[test]
    fn a_report_older_than_the_last_one_accepted_for_its_pid_is_ignored() {
        let body = sign(&format!("pid=7:time={}:argv={}", T - 5, b64("nvim")), SPEC_TOKEN);
        assert_eq!(verify(body.as_bytes(), &token(), T, |pid| (pid == 7).then_some(T)), Verdict::Ignored);
        assert!(matches!(verify(body.as_bytes(), &token(), T, |_| Some(T - 5)), Verdict::Accepted(_)));
    }

    #[test]
    fn need_names_only_keys_that_are_implemented() {
        let ok = sign(&format!("pid=7:time={T}:argv={}:need=cwd,argv", b64("nvim")), SPEC_TOKEN);
        assert!(matches!(check(&ok, T), Verdict::Accepted(_)));
        let bad = sign(&format!("pid=7:time={T}:argv={}:need=cwd,", b64("nvim")), SPEC_TOKEN);
        assert_eq!(check(&bad, T), Verdict::Rejected { owner: Some(7) });
    }

    #[test]
    fn an_unknown_key_is_ignored_but_a_malformed_one_rejects() {
        let unknown = sign(&format!("pid=7:time={T}:argv={}:later=x", b64("nvim")), SPEC_TOKEN);
        assert!(matches!(check(&unknown, T), Verdict::Accepted(_)));
        for rest in [
            format!("pid=7:time={T}:argv={}:Later=x", b64("nvim")),
            format!("pid=7:time={T}:argv={}:nokey", b64("nvim")),
            format!("pid=7:time={T}:argv={}:pid=8", b64("nvim")),
            format!("pid=7:time={T}:argv={}:x=a;b", b64("nvim")),
        ] {
            assert!(matches!(check(&sign(&rest, SPEC_TOKEN), T), Verdict::Rejected { .. }), "{rest}");
        }
    }

    #[test]
    fn argv_elements_are_checked_one_by_one() {
        let report = |elements: &[String]| sign(&format!("pid=7:time={T}:argv={}", elements.join(",")), SPEC_TOKEN);
        let accepted = [
            vec![b64("nvim"), String::new(), b64("$(reboot)")],
            vec!["bnZpbQ".to_string()],
            vec![b64("/opt/bin/tool"), b64("a; b")],
        ];
        for argv in accepted {
            assert!(matches!(check(&report(&argv), T), Verdict::Accepted(_)), "{argv:?}");
        }
        let rejected = [
            vec![String::new()],
            vec![b64("-rf")],
            vec![b64("bin/tool")],
            vec![b64("nvim"), b64("line\nbreak")],
            vec![b64("nvim"), b64("\u{9b}31m")],
            vec!["bnZpbQ=".to_string()],
            vec!["bnZp-Q==".to_string()],
            vec![base64::engine::general_purpose::STANDARD.encode([0xff, 0xfe])],
        ];
        for argv in rejected {
            assert_eq!(check(&report(&argv), T), Verdict::Rejected { owner: Some(7) }, "{argv:?}");
        }
    }

    /// Each element is one argument, exactly as sent: nothing here splits or
    /// interprets it.
    #[test]
    fn an_argument_that_looks_like_shell_stays_text() {
        let body = sign(&format!("pid=7:time={T}:argv={},{}", b64("tool"), b64("a b; $(rm -rf ~)")), SPEC_TOKEN);
        let Verdict::Accepted(Report { request: Request::Resume { argv, .. }, .. }) = check(&body, T) else {
            panic!("accepted");
        };
        assert_eq!(argv, ["tool", "a b; $(rm -rf ~)"]);
    }

    #[test]
    fn a_report_with_no_usable_pid_has_no_owner() {
        let body = sign(&format!("pid=99999999999:time={T}:argv={}", b64("nvim")), SPEC_TOKEN);
        assert_eq!(check(&body, T), Verdict::Rejected { owner: None });
    }

    #[test]
    fn the_reserved_query_body_is_ignored() {
        assert_eq!(check("?", T), Verdict::Ignored);
    }

    fn sequence(body: &str, st: &str) -> Vec<u8> {
        format!("\x1b]7577;{body}{st}").into_bytes()
    }

    #[test]
    fn the_scanner_finds_both_terminators_among_other_output() {
        let mut scanner = Scanner::default();
        let mut stream = b"\x1b[31mred\x1b[0m".to_vec();
        stream.extend(sequence("one", "\x07"));
        stream.extend(b"\x1b]7;file://h/tmp\x07");
        stream.extend(sequence("two", "\x1b\\"));
        assert_eq!(scanner.feed(&stream), vec![b"one".to_vec(), b"two".to_vec()]);
    }

    /// A report split across two reads, at every byte.
    #[test]
    fn the_scanner_finds_a_report_split_at_any_byte() {
        let report = sequence(&sign(&format!("pid=7:time={T}:argv={}", b64("nvim")), SPEC_TOKEN), "\x1b\\");
        let mut stream = b"before".to_vec();
        stream.extend(&report);
        stream.extend(b"after");
        for split in 1..stream.len() {
            let mut scanner = Scanner::default();
            let mut found = scanner.feed(&stream[..split]);
            found.extend(scanner.feed(&stream[split..]));
            assert_eq!(found.len(), 1, "split at {split}");
            assert!(matches!(check(std::str::from_utf8(&found[0]).unwrap(), T), Verdict::Accepted(_)));
        }
    }

    #[test]
    fn the_scanner_drops_a_sequence_that_runs_past_the_limit() {
        let mut scanner = Scanner::default();
        let long = format!("\x1b]7577;{}", "a".repeat(MAX_SEQUENCE));
        assert!(scanner.feed(long.as_bytes()).is_empty());
        assert!(scanner.feed(b"\x07").is_empty(), "the end of a dropped report is not a report");
        assert_eq!(scanner.feed(&sequence("ok", "\x07")), vec![b"ok".to_vec()]);
    }

    #[test]
    fn another_escape_sequence_cuts_a_report_short() {
        let mut scanner = Scanner::default();
        let stream = b"\x1b]7577;cut\x1b[0m\x1b]7577;whole\x07";
        assert_eq!(scanner.feed(stream), vec![b"whole".to_vec()]);
    }

    fn procs(entries: &[(u32, Option<u32>, &str)]) -> ProcessTable {
        ProcessTable(
            entries
                .iter()
                .map(|(pid, parent, exe)| {
                    let info = ProcessInfo {
                        parent: *parent,
                        started: 1000 + u64::from(*pid),
                        exe: Some(PathBuf::from(exe)),
                        cwd: Some("/work".to_string()),
                    };
                    (*pid, info)
                })
                .collect(),
        )
    }

    const SHELL: &str = "/at-test-shell/zsh";
    const PTY: Pty<'static> = Pty { first_pid: 100, shell: SHELL };

    fn tree() -> ProcessTable {
        procs(&[
            (1, None, "/sbin/launchd"),
            (100, Some(1), SHELL),
            (200, Some(100), "/bin/nvim"),
            (300, Some(200), "/bin/child"),
            (400, Some(1), "/bin/elsewhere"),
        ])
    }

    #[test]
    fn an_owner_must_be_below_the_shell_and_not_the_shell() {
        let t = tree();
        assert_eq!(owner_depth(200, PTY, &t), Some(1));
        assert_eq!(owner_depth(300, PTY, &t), Some(2));
        assert_eq!(owner_depth(100, PTY, &t), None, "the shell itself");
        assert_eq!(owner_depth(400, PTY, &t), None, "another tree");
        assert_eq!(owner_depth(999, PTY, &t), None, "not running");
    }

    /// A restored program replaced the shell, so it is the first process and
    /// reports for itself.
    #[test]
    fn a_program_that_replaced_the_shell_may_own_a_record() {
        let t = procs(&[(1, None, "/sbin/launchd"), (100, Some(1), "/opt/bin/codex")]);
        assert_eq!(owner_depth(100, PTY, &t), Some(0));
    }

    fn report(state: &mut ResumeState, pid: u32, argv: &[&str]) -> Option<Change> {
        let argv: Vec<String> = argv.iter().map(|a| b64(a)).collect();
        let body = sign(&format!("pid={pid}:time={T}:argv={}", argv.join(",")), SPEC_TOKEN);
        let mut t = tree();
        for extra in 500..520 {
            t.0.insert(extra, ProcessInfo { parent: Some(100), started: 1, exe: None, cwd: None });
        }
        state.apply(body.as_bytes(), PTY, T, |_| t)
    }

    fn clear(state: &mut ResumeState, pid: u32) -> Option<Change> {
        let body = sign(&format!("pid={pid}:time={T}:clear=1"), SPEC_TOKEN);
        state.apply(body.as_bytes(), PTY, T, |_| tree())
    }

    fn state() -> ResumeState {
        ResumeState::with_token(Some(token()))
    }

    #[test]
    fn an_accepted_report_becomes_the_tabs_record_with_the_owners_directory() {
        let mut s = state();
        let Some(Change::Record(record)) = report(&mut s, 200, &["nvim", "-S", "/s.vim"]) else {
            panic!("a record");
        };
        assert_eq!(record.argv, ["nvim", "-S", "/s.vim"]);
        assert_eq!(record.cwd.as_deref(), Some("/work"));
        assert_eq!(record.started, 1200);
        assert_eq!(report(&mut s, 200, &["nvim", "-S", "/s.vim"]).map(|_| ()), Some(()), "a new report is news");
    }

    #[test]
    fn the_nearest_owner_is_the_tabs_record() {
        let mut s = state();
        report(&mut s, 200, &["nvim"]);
        assert_eq!(report(&mut s, 300, &["child"]), None, "a descendant does not displace its ancestor");
        assert_eq!(s.chosen().unwrap().pid, 200);
        assert_eq!(s.records().len(), 2);
    }

    #[test]
    fn a_ninth_owner_evicts_the_oldest_record() {
        let mut s = state();
        for pid in 500..509 {
            report(&mut s, pid, &["tool", &pid.to_string()]);
        }
        let pids: Vec<u32> = s.records().iter().map(|r| r.pid).collect();
        assert_eq!(pids, (501..509).collect::<Vec<_>>());
    }

    #[test]
    fn one_owner_holds_one_record() {
        let mut s = state();
        report(&mut s, 200, &["nvim", "a"]);
        report(&mut s, 200, &["nvim", "b"]);
        assert_eq!(s.records().len(), 1);
        assert_eq!(s.chosen().unwrap().argv, ["nvim", "b"]);
    }

    #[test]
    fn clear_removes_the_owners_record_and_says_so() {
        let mut s = state();
        report(&mut s, 200, &["nvim"]);
        assert_eq!(clear(&mut s, 200), Some(Change::Cleared { pid: 200 }));
        assert!(s.records().is_empty());
        assert_eq!(clear(&mut s, 200), None, "nothing more to clear");
    }

    #[test]
    fn clear_from_a_restored_program_clears_the_tab_it_came_back_in() {
        let mut s = state();
        let body = sign(&format!("pid=100:time={T}:clear=1"), SPEC_TOKEN);
        let t = procs(&[(1, None, "/sbin/launchd"), (100, Some(1), "/opt/bin/codex")]);
        assert_eq!(s.apply(body.as_bytes(), PTY, T, |_| t), Some(Change::Cleared { pid: 100 }));
    }

    #[test]
    fn clear_hands_the_tab_to_the_next_record() {
        let mut s = state();
        report(&mut s, 200, &["nvim"]);
        report(&mut s, 300, &["child"]);
        let Some(Change::Record(next)) = clear(&mut s, 200) else { panic!("the child's record") };
        assert_eq!(next.pid, 300);
    }

    /// A rejected report means the owner's command changed to one that
    /// cannot be held, so the old one must not come back in its place.
    #[test]
    fn a_rejected_report_removes_its_owners_record() {
        let mut s = state();
        report(&mut s, 200, &["nvim"]);
        let body = sign(&format!("pid=200:time={T}:argv={}", b64("./relative")), SPEC_TOKEN);
        assert_eq!(s.apply(body.as_bytes(), PTY, T, |_| tree()), Some(Change::Cleared { pid: 200 }));
    }

    #[test]
    fn an_ignored_report_changes_nothing() {
        let mut s = state();
        report(&mut s, 200, &["nvim"]);
        let forged = sign(&format!("pid=200:time={T}:clear=1"), "not-the-token-at-all-x");
        assert_eq!(s.apply(forged.as_bytes(), PTY, T, |_| tree()), None);
        assert_eq!(s.records().len(), 1);
    }

    #[test]
    fn a_report_naming_the_shell_or_another_tree_is_not_held() {
        let mut s = state();
        assert_eq!(report(&mut s, 100, &["zsh"]), None);
        assert_eq!(report(&mut s, 400, &["elsewhere"]), None);
        assert!(s.records().is_empty());
    }

    #[test]
    fn an_owner_that_exited_or_whose_pid_was_reused_is_swept() {
        let mut s = state();
        report(&mut s, 200, &["nvim"]);
        report(&mut s, 300, &["child"]);
        s.sweep(&HashMap::from([(200, 1200), (300, 9999)]));
        assert_eq!(s.records().iter().map(|r| r.pid).collect::<Vec<_>>(), [200]);
        s.sweep(&HashMap::new());
        assert!(s.records().is_empty());
    }

    #[test]
    fn a_pty_with_no_token_accepts_nothing() {
        let mut s = ResumeState::with_token(None);
        let body = sign(&format!("pid=200:time={T}:argv={}", b64("nvim")), SPEC_TOKEN);
        assert_eq!(s.apply(body.as_bytes(), PTY, T, |_| tree()), None);
    }
}

/// Reports from real programs on a real pty: a shell script that reads
/// `OSC7577_TOKEN` from its own environment and signs with the system's hash
/// tool, the way the specification's wrapper example does, against a reader
/// that feeds every read of the pty into the state the way the app's reader
/// thread does.
#[cfg(all(test, unix))]
mod pty_tests {
    use super::*;
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    use std::io::{Read, Write};
    use std::sync::{Arc, Mutex};

    const SCRIPT: &str = r#"
sign() {
  printf '%s:%s' "$1" "$2" | { sha256sum 2>/dev/null || shasum -a 256; } | cut -c1-64
}
encode() {
  for a in "$@"; do printf '%s' "$a" | base64 | tr -d '\n'; echo; done | paste -sd, -
}
report() {
  owner=$1; time=$2; token=$3; shift 3
  body="pid=$owner:time=$time:argv=$(encode "$@")"
  printf '\033]7577;%s:mac=%s\033\\' "$body" "$(sign "$body" "$token")"
}
now=$(date +%s)
sleep 60 & good=$!
sleep 60 & forged=$!
sleep 60 & stale=$!
sleep 60 & split=$!
report "$good" "$now" "$OSC7577_TOKEN" good-program --flag "two words"
report "$forged" "$now" "not-this-terminals-token" forged-program
report "$stale" "$((now - 3600))" "$OSC7577_TOKEN" stale-program
report "$PPID" "$now" "$OSC7577_TOKEN" outside-program
report "$$" "$now" "$OSC7577_TOKEN" the-shell
body="pid=$split:time=$now:argv=$(encode split-program)"
mac=$(sign "$body" "$OSC7577_TOKEN")
printf '\033]7577;%s' "$body"
sleep 0.5
printf ':mac=%s\033\\' "$mac"
echo "PIDS $good $forged $stale $split"
echo PHASE_ONE
read go
more=""
for n in 1 2 3 4 5 6 7; do
  sleep 60 & p=$!
  more="$more $p"
  report "$p" "$now" "$OSC7577_TOKEN" "extra-$n"
done
echo "MORE$more"
echo PHASE_TWO
read go
printf '\033]7577;%s:mac=%s\007' "pid=$split:time=$now:clear=1" "$(sign "pid=$split:time=$now:clear=1" "$OSC7577_TOKEN")"
echo PHASE_THREE
read go
kill $good $forged $stale $split $more 2>/dev/null
"#;

    struct Run {
        state: Arc<Mutex<ResumeState>>,
        output: Arc<Mutex<String>>,
        writer: Box<dyn Write + Send>,
        child: Box<dyn portable_pty::Child + Send + Sync>,
        _tmp: tempfile::TempDir,
    }

    impl Run {
        fn wait_for(&self, marker: &str) -> String {
            let deadline = Instant::now() + Duration::from_secs(20);
            loop {
                let out = self.output.lock().unwrap().clone();
                if let Some(at) = out.find(marker) {
                    return out[..at].to_string();
                }
                assert!(Instant::now() < deadline, "no {marker}: {out}");
                std::thread::sleep(Duration::from_millis(20));
            }
        }

        fn go(&mut self) {
            self.writer.write_all(b"go\n").unwrap();
            self.writer.flush().unwrap();
        }

        fn held(&self) -> Vec<(u32, Vec<String>)> {
            self.state.lock().unwrap().records().iter().map(|r| (r.pid, r.argv.clone())).collect()
        }
    }

    impl Drop for Run {
        fn drop(&mut self) {
            let _ = self.child.kill();
        }
    }

    fn pids(line: &str) -> Vec<u32> {
        line.split_whitespace().filter_map(|p| p.parse().ok()).collect()
    }

    fn line_after(out: &str, tag: &str) -> String {
        out.lines()
            .rev()
            .find_map(|l| l.find(tag).map(|at| l[at + tag.len()..].trim().to_string()))
            .unwrap_or_default()
    }

    fn start() -> Run {
        let tmp = tempfile::tempdir().unwrap();
        let script = tmp.path().join("reporter.sh");
        std::fs::write(&script, SCRIPT).unwrap();
        let shell = "/bin/bash";
        let state = Arc::new(Mutex::new(ResumeState::with_token(Some(Token::generate()))));
        let token = state.lock().unwrap().token().unwrap().as_str().to_string();

        let pair = native_pty_system()
            .openpty(PtySize { rows: 24, cols: 200, pixel_width: 0, pixel_height: 0 })
            .unwrap();
        let mut cmd = CommandBuilder::new(shell);
        cmd.arg(script.to_str().unwrap());
        cmd.env_clear();
        cmd.env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin");
        cmd.env("HOME", tmp.path());
        cmd.env(TOKEN_VAR, &token);
        let child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let first_pid = child.process_id().unwrap();

        let output = Arc::new(Mutex::new(String::new()));
        let mut reader = pair.master.try_clone_reader().unwrap();
        let (sink, fed) = (Arc::clone(&output), Arc::clone(&state));
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                fed.lock().unwrap().feed(&buf[..n], Pty { first_pid, shell }, now_secs());
                sink.lock().unwrap().push_str(&String::from_utf8_lossy(&buf[..n]));
            }
        });
        let writer = pair.master.take_writer().unwrap();
        Run { state, output, writer, child, _tmp: tmp }
    }

    #[test]
    fn signed_reports_from_the_pty_are_held_and_nothing_else_is() {
        if !std::path::Path::new("/bin/bash").exists() {
            return;
        }
        let mut run = start();

        let out = run.wait_for("PHASE_ONE");
        let [good, forged, stale, split] = pids(&line_after(&out, "PIDS"))[..] else {
            panic!("pids: {out}");
        };
        let held = run.held();
        assert_eq!(
            held,
            vec![
                (good, vec!["good-program".to_string(), "--flag".to_string(), "two words".to_string()]),
                (split, vec!["split-program".to_string()]),
            ],
            "only the signed, fresh, in-tree reports are held, the split one included",
        );
        for ignored in [forged, stale] {
            assert!(held.iter().all(|(pid, _)| *pid != ignored));
        }
        {
            let state = run.state.lock().unwrap();
            let chosen = state.chosen().unwrap();
            assert_eq!(chosen.pid, split, "the newer of two owners at one depth");
            assert_eq!(chosen.depth, 1);
        }

        run.go();
        let out = run.wait_for("PHASE_TWO");
        let more = pids(&line_after(&out, "MORE"));
        assert_eq!(more.len(), 7);
        let held: Vec<u32> = run.held().iter().map(|(pid, _)| *pid).collect();
        assert_eq!(held.len(), MAX_RECORDS);
        assert!(!held.contains(&good), "the ninth record evicted the oldest");
        assert!(held.contains(&split));

        run.go();
        run.wait_for("PHASE_THREE");
        let held: Vec<u32> = run.held().iter().map(|(pid, _)| *pid).collect();
        assert!(!held.contains(&split), "clear removed the owner's record");
        assert_eq!(held, more);
        run.go();
    }
}
