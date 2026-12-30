//! What a tab is running, read from the process tree under its shell.
//!
//! A tab has at most one agent. It is chosen from the processes the tab
//! started, preferring the terminal's foreground job, so a process an agent
//! spawns (an MCP server, a `codex exec` run by a tool call) can never take
//! the tab's identity away from the agent that started it.

use std::cmp::Reverse;
use std::collections::HashMap;

/// A process the tab is running.
#[derive(Debug, Clone, PartialEq)]
pub struct ProcNode {
    pub pid: u32,
    pub ppid: u32,
    pub pgid: i32,
    /// Lowercased basename of the executable, as `ps` reports it.
    pub name: String,
    /// The full command line.
    pub argv: String,
    /// 0 for a process the tab started itself, 1 for its child, and so on.
    pub depth: u8,
    pub elapsed_s: u64,
}

/// The agent a tab is running.
#[derive(Debug, Clone, PartialEq)]
pub struct TabAgent {
    pub agent: &'static str,
    pub pid: u32,
    pub cmd: String,
}

/// What changed between two picks, in the order the mods should hear it.
#[derive(Debug, Clone, PartialEq)]
pub enum AgentTransition {
    Cleared(&'static str),
    Detected(TabAgent),
}

/// A process younger than this is not trusted to be an agent yet, so a
/// command that exits within one scan never touches the tab's identity.
const MIN_AGE_S: u64 = 2;

/// One row of `ps -ax -o pid=,ppid=,pgid=,tpgid=,etime=,comm=`.
#[derive(Debug, Clone, PartialEq)]
pub struct PsRow {
    pub ppid: u32,
    pub pgid: i32,
    /// The foreground process group of the process's controlling terminal,
    /// 0 (macOS) or -1 (Linux) when it has none.
    pub tpgid: i32,
    pub elapsed_s: u64,
    pub name: String,
}

/// Parse a `ps` snapshot keyed by pid. Rows that do not parse are skipped.
pub fn parse_ps_snapshot(text: &str) -> HashMap<u32, PsRow> {
    let mut rows = HashMap::new();
    for line in text.lines() {
        let mut parts = line.split_whitespace();
        let (Some(pid), Some(ppid), Some(pgid), Some(tpgid), Some(etime)) =
            (parts.next(), parts.next(), parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        let (Ok(pid), Ok(ppid), Ok(pgid), Ok(tpgid), Some(elapsed_s)) = (
            pid.parse::<u32>(),
            ppid.parse::<u32>(),
            pgid.parse::<i32>(),
            tpgid.parse::<i32>(),
            parse_etime(etime),
        ) else {
            continue;
        };
        // `comm` is last because it can hold spaces.
        let comm = parts.collect::<Vec<_>>().join(" ");
        let name = comm.rsplit('/').next().unwrap_or("").trim_start_matches('-').to_lowercase();
        rows.insert(pid, PsRow { ppid, pgid, tpgid, elapsed_s, name });
    }
    rows
}

/// Seconds from `ps`'s `etime`: `[[dd-]hh:]mm:ss`, the same on macOS and Linux.
pub fn parse_etime(text: &str) -> Option<u64> {
    let (days, clock) = match text.split_once('-') {
        Some((d, rest)) => (d.parse::<u64>().ok()?, rest),
        None => (0, text),
    };
    let mut secs = 0u64;
    for part in clock.split(':') {
        secs = secs * 60 + part.parse::<u64>().ok()?;
    }
    Some(days * 86_400 + secs)
}

/// The processes the tab is running, roots first.
///
/// `roots` are the tab's own tasks (the shell's children, or the pty
/// process itself when it is the program); everything under them, up to
/// `max_depth` levels, follows with its distance from its root.
pub fn build_tree(
    roots: &[u32],
    rows: &HashMap<u32, PsRow>,
    argv: &HashMap<u32, String>,
    max_depth: u8,
) -> Vec<ProcNode> {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for (&pid, row) in rows {
        children.entry(row.ppid).or_default().push(pid);
    }
    for kids in children.values_mut() {
        kids.sort_unstable();
    }
    let node = |pid: u32, depth: u8| {
        let row = rows.get(&pid)?;
        Some(ProcNode {
            pid,
            ppid: row.ppid,
            pgid: row.pgid,
            name: row.name.clone(),
            argv: argv.get(&pid).cloned().unwrap_or_default(),
            depth,
            elapsed_s: row.elapsed_s,
        })
    };
    let mut seen: std::collections::HashSet<u32> = roots.iter().copied().collect();
    let mut out: Vec<ProcNode> = roots.iter().filter_map(|&pid| node(pid, 0)).collect();
    let mut frontier: Vec<u32> = roots.to_vec();
    for depth in 1..=max_depth {
        let mut next = Vec::new();
        for parent in &frontier {
            for &child in children.get(parent).map(Vec::as_slice).unwrap_or(&[]) {
                if seen.insert(child) {
                    if let Some(n) = node(child, depth) {
                        out.push(n);
                    }
                    next.push(child);
                }
            }
        }
        if next.is_empty() {
            break;
        }
        frontier = next;
    }
    out
}

/// The foreground process group of the tab's terminal, or `None` when the
/// shell has no controlling terminal to ask.
pub fn foreground_pgid(rows: &HashMap<u32, PsRow>, shell_pid: u32) -> Option<i32> {
    rows.get(&shell_pid).map(|row| row.tpgid).filter(|&g| g > 0)
}

/// The tab's one agent.
///
/// - The agent picked last time is kept for as long as its process lives,
///   whatever appears around it.
/// - Otherwise the pick comes from the terminal's foreground job, so an
///   agent the user is talking to wins over anything it started.
/// - With no agent in the foreground job, only an agent the tab started
///   itself counts (a backgrounded `codex exec &`); one buried under some
///   other program is that program's business.
/// - Within the pool the shallowest process wins, then the oldest, so
///   `caffeinate claude` resolves to claude and claude's own children never
///   outrank it.
///
/// `identify` resolves a process to a registry agent id.
pub fn select_tab_agent(
    tree: &[ProcNode],
    fg_pgid: Option<i32>,
    current: Option<&TabAgent>,
    identify: impl Fn(&str, &str) -> Option<&'static str>,
) -> Option<TabAgent> {
    let candidates: Vec<(&ProcNode, &'static str)> = tree
        .iter()
        .filter(|n| n.elapsed_s >= MIN_AGE_S)
        .filter_map(|n| identify(&n.name, &n.argv).map(|agent| (n, agent)))
        .collect();

    if let Some(cur) = current {
        if candidates.iter().any(|(n, agent)| n.pid == cur.pid && *agent == cur.agent) {
            return Some(cur.clone());
        }
    }

    let in_foreground: Vec<&(&ProcNode, &'static str)> = match fg_pgid {
        Some(pgid) => candidates.iter().filter(|(n, _)| n.pgid == pgid).collect(),
        None => candidates.iter().collect(),
    };
    let pool: Vec<&(&ProcNode, &'static str)> = if in_foreground.is_empty() {
        candidates.iter().filter(|(n, _)| n.depth == 0).collect()
    } else {
        in_foreground
    };

    pool.into_iter()
        .min_by_key(|(n, _)| (n.depth, Reverse(n.elapsed_s), n.pid))
        .map(|(n, agent)| TabAgent { agent, pid: n.pid, cmd: n.argv.clone() })
}

/// The longest program key, matching the OSC 7501 `app` limit.
const MAX_KEY_LEN: usize = 32;

/// How many programs a tab reports. The row shows at most four and the
/// hover card five, so this only stops a runaway tree from growing the event.
const MAX_PROGRAMS: usize = 8;

/// Interpreters whose script, not the interpreter, names the program.
const INTERPRETERS: &[&str] = &["python3", "python", "node", "bun", "deno", "ruby", "perl"];

/// Extensions that make an interpreter argument a script rather than a
/// subcommand (`bun test` is bun, `bun seed.ts` is seed).
const SCRIPT_EXTENSIONS: &[&str] = &[".js", ".mjs", ".cjs", ".ts", ".mts", ".py", ".rb", ".pl"];

const SHELLS: &[&str] = &["sh", "bash", "zsh", "fish", "dash", "ksh"];

/// The name a process is known by, for its icon: lowercase, at most 32
/// characters of `[a-z0-9_.+-]`, never a path or an argument.
///
/// The executable's basename, with a login shell's `-` and an interpreter's
/// version (`python3.12`) taken off. For an interpreter the script names the
/// program: a package under `node_modules/` gives the package, a
/// `<pkg>/dist/` path gives `<pkg>`, anything else the script's stem.
///
/// Mirrored in `packages/core-ui/src/program/program.helpers.ts`; both read
/// the same fixture file in their tests.
pub fn program_key(name: &str, argv: &str) -> Option<String> {
    let mut tokens = argv.split_whitespace();
    let exe = tokens.next().unwrap_or(name);
    let base = exe.rsplit('/').next().unwrap_or(exe).trim_start_matches('-').to_lowercase();
    let base = strip_interpreter_version(&base);
    let key = if INTERPRETERS.contains(&base.as_str()) {
        script_key(tokens).unwrap_or(base)
    } else {
        base
    };
    valid_key(&key).then_some(key)
}

fn strip_interpreter_version(base: &str) -> String {
    for stem in INTERPRETERS {
        if let Some(rest) = base.strip_prefix(stem) {
            if rest.chars().all(|c| c.is_ascii_digit() || c == '.') {
                return (*stem).to_string();
            }
        }
    }
    base.to_string()
}

fn script_key<'a>(mut args: impl Iterator<Item = &'a str>) -> Option<String> {
    while let Some(arg) = args.next() {
        if arg == "-m" {
            return args.next().and_then(|module| module.split('.').next()).map(str::to_lowercase);
        }
        if arg.starts_with('-') {
            continue;
        }
        let is_script = arg.contains('/') || SCRIPT_EXTENSIONS.iter().any(|ext| arg.ends_with(ext));
        return is_script.then(|| package_of(arg));
    }
    None
}

fn package_of(script: &str) -> String {
    if let Some((_, after)) = script.rsplit_once("node_modules/") {
        let mut parts = after.split('/');
        let first = parts.next().unwrap_or("");
        let pkg = if first == ".bin" || first.starts_with('@') { parts.next().unwrap_or(first) } else { first };
        return pkg.to_lowercase();
    }
    if let Some((before, _)) = script.split_once("/dist/") {
        return before.rsplit('/').next().unwrap_or(before).to_lowercase();
    }
    let file = script.rsplit('/').next().unwrap_or(script);
    let stem = file.rsplit_once('.').map_or(file, |(stem, _)| stem);
    stem.to_lowercase()
}

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= MAX_KEY_LEN
        && key.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_.+-".contains(&b))
}

fn is_shell(node: &ProcNode) -> bool {
    let exe = node.argv.split_whitespace().next().unwrap_or(&node.name);
    let base = exe.rsplit('/').next().unwrap_or(exe).trim_start_matches('-');
    SHELLS.contains(&base) || SHELLS.contains(&node.name.as_str())
}

/// The keys seen on the last scan, which is what the debounce compares with.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ProgramDebounce {
    seen: Vec<String>,
}

/// The programs a tab is running, oldest first, as program keys.
///
/// - The tab's agent is not one of its programs, and neither is anything it
///   runs for itself (its runtime, its MCP servers): under an agent only a
///   process with a shell between it and the agent counts, which is how an
///   agent's shell tool runs commands.
/// - Shells are never programs.
/// - Another agent counts, under its registry id, so the row can show it.
/// - A key must be seen on two scans in a row before it is reported, so a
///   command that exits within a scan never flashes an icon. It leaves on
///   the first scan without it.
pub fn select_programs(
    tree: &[ProcNode],
    agent: Option<&TabAgent>,
    identify: impl Fn(&str, &str) -> Option<&'static str>,
    prev: &ProgramDebounce,
) -> (Vec<String>, ProgramDebounce) {
    let by_pid: HashMap<u32, &ProcNode> = tree.iter().map(|n| (n.pid, n)).collect();
    let mut ordered: Vec<&ProcNode> = tree.iter().collect();
    ordered.sort_by_key(|n| (Reverse(n.elapsed_s), n.pid));

    let mut seen: Vec<String> = Vec::new();
    for node in ordered {
        if agent.is_some_and(|a| a.pid == node.pid) || is_shell(node) {
            continue;
        }
        if let Some(a) = agent {
            if ran_for_the_agent(node, a.pid, &by_pid) {
                continue;
            }
        }
        let key = match identify(&node.name, &node.argv) {
            Some(id) => Some(id.to_string()),
            None => program_key(&node.name, &node.argv),
        };
        if let Some(key) = key {
            if !seen.contains(&key) {
                seen.push(key);
            }
        }
    }

    let mut shown: Vec<String> = seen.iter().filter(|k| prev.seen.contains(k)).cloned().collect();
    shown.truncate(MAX_PROGRAMS);
    (shown, ProgramDebounce { seen })
}

/// Whether `node` is the agent's own business: under the agent with no
/// shell on the way up. A process outside the agent's tree is not.
fn ran_for_the_agent(node: &ProcNode, agent_pid: u32, by_pid: &HashMap<u32, &ProcNode>) -> bool {
    let mut through_shell = false;
    let mut cursor = node.ppid;
    for _ in 0..u8::MAX {
        if cursor == agent_pid {
            return !through_shell;
        }
        let Some(parent) = by_pid.get(&cursor) else { return false };
        through_shell |= is_shell(parent);
        cursor = parent.ppid;
    }
    false
}

/// The signals that move a tab from one pick to the next.
pub fn agent_transitions(prev: Option<&TabAgent>, next: Option<&TabAgent>) -> Vec<AgentTransition> {
    match (prev, next) {
        (None, None) => Vec::new(),
        (None, Some(n)) => vec![AgentTransition::Detected(n.clone())],
        (Some(p), None) => vec![AgentTransition::Cleared(p.agent)],
        (Some(p), Some(n)) if p.pid == n.pid && p.agent == n.agent => Vec::new(),
        (Some(p), Some(n)) => vec![AgentTransition::Cleared(p.agent), AgentTransition::Detected(n.clone())],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn identify(name: &str, _argv: &str) -> Option<&'static str> {
        match name {
            "claude" => Some("claude-code"),
            "codex" => Some("codex"),
            _ => None,
        }
    }

    fn proc(pid: u32, ppid: u32, pgid: i32, name: &str, depth: u8, elapsed_s: u64) -> ProcNode {
        ProcNode { pid, ppid, pgid, name: name.into(), argv: name.into(), depth, elapsed_s }
    }

    fn pick(tree: &[ProcNode], fg: Option<i32>, current: Option<&TabAgent>) -> Option<&'static str> {
        select_tab_agent(tree, fg, current, identify).map(|a| a.agent)
    }

    #[test]
    fn claude_keeps_the_tab_when_it_runs_codex_deep_in_its_own_tree() {
        let tree = [
            proc(200, 100, 200, "claude", 0, 600),
            proc(300, 200, 300, "zsh", 1, 30),
            proc(400, 300, 300, "node", 2, 30),
            proc(500, 400, 300, "codex", 5, 10),
        ];
        assert_eq!(pick(&tree, Some(200), None), Some("claude-code"));
    }

    #[test]
    fn a_wrapper_in_the_foreground_hands_the_tab_to_the_agent_under_it() {
        let tree = [proc(200, 100, 200, "caffeinate", 0, 60), proc(201, 200, 200, "codex", 1, 60)];
        assert_eq!(pick(&tree, Some(200), None), Some("codex"));
    }

    #[test]
    fn an_agent_buried_under_another_program_is_not_the_tabs() {
        let tree = [
            proc(200, 100, 200, "vim", 0, 60),
            proc(300, 100, 300, "npm", 0, 600),
            proc(301, 300, 301, "codex", 2, 60),
        ];
        assert_eq!(pick(&tree, Some(200), None), None);
    }

    #[test]
    fn an_mcp_server_in_the_agents_own_group_never_outranks_it() {
        let tree = [proc(200, 100, 200, "claude", 0, 60), proc(201, 200, 200, "codex", 1, 60)];
        assert_eq!(pick(&tree, Some(200), None), Some("claude-code"));
    }

    #[test]
    fn a_live_pick_is_kept_when_a_shallower_agent_appears() {
        let mut tree = vec![proc(200, 100, 200, "caffeinate", 0, 60), proc(201, 200, 200, "claude", 1, 60)];
        let first = select_tab_agent(&tree, Some(200), None, identify).unwrap();
        assert_eq!(first.agent, "claude-code");
        tree.push(proc(300, 100, 200, "codex", 0, 30));
        assert_eq!(pick(&tree, Some(200), Some(&first)), Some("claude-code"));
    }

    #[test]
    fn a_backgrounded_agent_the_tab_started_is_still_found() {
        let tree = [proc(300, 100, 300, "codex", 0, 60)];
        assert_eq!(pick(&tree, Some(100), None), Some("codex"));
    }

    #[test]
    fn a_process_younger_than_two_seconds_is_not_an_agent_yet() {
        let tree = [proc(200, 100, 200, "claude", 0, 1)];
        assert_eq!(pick(&tree, Some(200), None), None);
    }

    /// The bug this module exists for: Claude runs a codex process for a
    /// while and it exits. The tab hears nothing at all.
    #[test]
    fn codex_coming_and_going_under_claude_sends_no_signals() {
        let claude = proc(200, 100, 200, "claude", 0, 600);
        let codex = proc(500, 450, 450, "codex", 4, 30);
        let scans = [vec![claude.clone()], vec![claude.clone(), codex], vec![claude]];
        let mut prev: Option<TabAgent> = None;
        let mut signals = Vec::new();
        for tree in &scans {
            let next = select_tab_agent(tree, Some(200), prev.as_ref(), identify);
            signals.extend(agent_transitions(prev.as_ref(), next.as_ref()));
            prev = next;
        }
        assert_eq!(signals.len(), 1, "{signals:?}");
        assert!(matches!(&signals[0], AgentTransition::Detected(a) if a.agent == "claude-code"));
    }

    #[test]
    fn a_new_agent_after_the_old_one_exits_is_announced_after_the_clear() {
        let old = TabAgent { agent: "codex", pid: 1, cmd: "codex".into() };
        let new = TabAgent { agent: "claude-code", pid: 2, cmd: "claude".into() };
        assert_eq!(
            agent_transitions(Some(&old), Some(&new)),
            vec![AgentTransition::Cleared("codex"), AgentTransition::Detected(new.clone())]
        );
        assert_eq!(agent_transitions(Some(&new), Some(&new)), vec![]);
    }

    fn run(pid: u32, ppid: u32, argv: &str, depth: u8, elapsed_s: u64) -> ProcNode {
        let exe = argv.split_whitespace().next().unwrap_or("");
        let name = exe.rsplit('/').next().unwrap_or(exe).to_string();
        ProcNode { pid, ppid, pgid: pid as i32, name, argv: argv.into(), depth, elapsed_s }
    }

    fn programs_after_two_scans(tree: &[ProcNode], agent: Option<&TabAgent>) -> Vec<String> {
        let (_, first) = select_programs(tree, agent, identify, &ProgramDebounce::default());
        select_programs(tree, agent, identify, &first).0
    }

    #[test]
    fn keys_match_the_shared_fixture() {
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            argv: String,
            key: Option<String>,
        }
        let cases: Vec<Case> =
            serde_json::from_str(include_str!("../../../../../../packages/core-ui/src/program/program-keys.fixture.json"))
                .unwrap();
        for case in cases {
            assert_eq!(program_key(&case.name, &case.argv), case.key, "{}", case.argv);
        }
    }

    #[test]
    fn a_command_claude_runs_through_its_shell_is_listed() {
        let claude = TabAgent { agent: "claude-code", pid: 200, cmd: "claude".into() };
        let tree = [
            run(200, 100, "claude", 0, 600),
            run(300, 200, "/bin/zsh -c bun test", 1, 20),
            run(301, 300, "bun test src/routes", 2, 20),
        ];
        assert_eq!(programs_after_two_scans(&tree, Some(&claude)), vec!["bun"]);
    }

    #[test]
    fn an_agents_mcp_servers_and_runtime_are_not_listed() {
        let claude = TabAgent { agent: "claude-code", pid: 200, cmd: "claude".into() };
        let tree = [
            run(200, 100, "claude", 0, 600),
            run(210, 200, "node /x/node_modules/@acme/figma-mcp/dist/index.js", 1, 590),
            run(211, 210, "esbuild --service", 2, 590),
        ];
        assert!(programs_after_two_scans(&tree, Some(&claude)).is_empty());
    }

    #[test]
    fn an_agent_claude_runs_is_listed_under_its_own_id() {
        let claude = TabAgent { agent: "claude-code", pid: 200, cmd: "claude".into() };
        let tree = [
            run(200, 100, "claude", 0, 600),
            run(300, 200, "/bin/zsh -c codex exec fix-it", 1, 30),
            run(301, 300, "codex exec fix-it", 2, 30),
        ];
        assert_eq!(programs_after_two_scans(&tree, Some(&claude)), vec!["codex"]);
    }

    #[test]
    fn programs_are_listed_oldest_first() {
        let tree = [
            run(200, 100, "npm run dev", 0, 300),
            run(300, 200, "sh -c vite", 1, 299),
            run(301, 300, "node /app/node_modules/.bin/vite", 2, 298),
            run(302, 301, "/app/node_modules/@esbuild/darwin-arm64/bin/esbuild --service", 3, 297),
        ];
        assert_eq!(programs_after_two_scans(&tree, None), vec!["npm", "vite", "esbuild"]);
    }

    #[test]
    fn a_program_shows_after_two_scans_and_leaves_after_one() {
        let tree = [run(200, 100, "vim", 0, 5)];
        let (first, d1) = select_programs(&tree, None, identify, &ProgramDebounce::default());
        assert!(first.is_empty(), "seen once");
        let (second, d2) = select_programs(&tree, None, identify, &d1);
        assert_eq!(second, vec!["vim"]);
        let (third, _) = select_programs(&[], None, identify, &d2);
        assert!(third.is_empty(), "gone on the first scan without it");
    }

    #[test]
    fn ps_snapshots_parse_on_both_platforms() {
        let text = "  200   100   200   200       10:02 /usr/local/bin/claude\n\
                    300   200   300     0 1-02:03:04 -zsh\n\
                    400   300   300    -1       00:05 Google Chrome Helper\n\
                    garbage line\n";
        let rows = parse_ps_snapshot(text);
        assert_eq!(rows[&200].name, "claude");
        assert_eq!(rows[&200].elapsed_s, 602);
        assert_eq!(rows[&300].name, "zsh");
        assert_eq!(rows[&300].elapsed_s, 86_400 + 2 * 3600 + 3 * 60 + 4);
        assert_eq!(rows[&400].name, "google chrome helper");
        assert_eq!(foreground_pgid(&rows, 200), Some(200));
        assert_eq!(foreground_pgid(&rows, 300), None);
        assert_eq!(foreground_pgid(&rows, 400), None);
        assert_eq!(rows.len(), 3);
    }

    #[test]
    fn the_tree_walks_from_the_roots_with_depth() {
        let rows = parse_ps_snapshot(
            "200 100 200 200 01:00 claude\n300 200 300 200 00:30 zsh\n400 300 300 200 00:20 bun\n999 1 999 0 00:01 other\n",
        );
        let argv = HashMap::from([(400, "bun test".to_string())]);
        let tree = build_tree(&[200], &rows, &argv, 8);
        let shape: Vec<(u32, u8)> = tree.iter().map(|n| (n.pid, n.depth)).collect();
        assert_eq!(shape, vec![(200, 0), (300, 1), (400, 2)]);
        assert_eq!(tree[2].argv, "bun test");
        assert_eq!(build_tree(&[200], &rows, &argv, 1).len(), 2, "depth cap");
    }
}
