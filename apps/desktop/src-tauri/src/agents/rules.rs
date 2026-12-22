//! The user's resume rules, from `resume-rules.json` in the config directory.
//!
//! ```json
//! {
//!   "defaults": true,
//!   "rules": {
//!     "claude-code": false,
//!     "npm-dev": {
//!       "command": ["npm", "run", "dev"],
//!       "flags": { "--port": "keep" },
//!       "directories": ["~/code/my-app"],
//!       "env": ["NODE_ENV"],
//!       "detect": true,
//!       "ask": true
//!     }
//!   }
//! }
//! ```
//!
//! This is the one place that decides whether a record names a program that
//! may come back. Restore asks it, the writer of `projects.json` asks it before
//! keeping a command line, and the process scan asks it before telling the
//! renderer a program is trusted, so the three cannot disagree.
//!
//! A file that cannot be read or parsed is ignored as a whole, and a rule that
//! fails validation is ignored on its own. Either way nothing is trusted that
//! the file did not validly say, launch carries on, and the error is kept on
//! the rule set so it can be shown.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use serde_json::Value;

use super::resume::{starts_with_command, FlagPolicy, Origin, Recipe, Refusal, SessionSource};
use crate::projects_cache::ResumeRecord;

pub const FILE_NAME: &str = "resume-rules.json";

/// Larger than any hand-written rules file by orders of magnitude.
const MAX_FILE_BYTES: u64 = 1024 * 1024;

/// A rule the user wrote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserRule {
    pub recipe: Recipe,
    /// Whether the rule may match a program found by the process scan, rather
    /// than only one that reported itself.
    pub detect: bool,
}

/// Everything the rules file said, after validation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuleSet {
    /// Whether built-in recipes are on unless named otherwise.
    defaults: bool,
    /// Built-in recipes the file names, on or off.
    built_ins: BTreeMap<String, bool>,
    /// Sorted by name, so the order a tie is broken in never depends on how
    /// the file happened to be written.
    rules: Vec<UserRule>,
    /// What was wrong with the file or with any rule in it.
    pub errors: Vec<String>,
}

impl Default for RuleSet {
    fn default() -> Self {
        Self { defaults: true, built_ins: BTreeMap::new(), rules: Vec::new(), errors: Vec::new() }
    }
}

impl RuleSet {
    fn ignored(error: String) -> Self {
        Self { errors: vec![error], ..Self::default() }
    }

    fn built_in_on(&self, agent_id: &str) -> bool {
        self.built_ins.get(agent_id).copied().unwrap_or(self.defaults)
    }

    /// The user rule whose command a command line starts with. The longest
    /// command wins, so a rule for `npm run dev` is not shadowed by one for
    /// `npm`; a tie goes to the name that sorts first.
    pub fn rule_for_command(&self, argv: &[String], reported: bool) -> Option<&UserRule> {
        self.rules
            .iter()
            .filter(|rule| rule.detect || reported)
            .filter(|rule| starts_with_command(argv, &rule.recipe.template))
            .max_by(|a, b| {
                a.recipe
                    .template
                    .len()
                    .cmp(&b.recipe.template.len())
                    .then_with(|| b.recipe.name.cmp(&a.recipe.name))
            })
    }

    /// Whether the process scan should tell the renderer this command line is
    /// worth recording in full.
    pub fn trusts_command(&self, argv: &[String]) -> bool {
        self.rule_for_command(argv, false).is_some()
    }

    /// The recipe a record is judged by, or why there is none.
    ///
    /// A recognised agent is judged by its built-in recipe while that is on.
    /// Anything else, including an agent whose built-in recipe is off or
    /// missing, is judged by the user rule its command line starts with. A
    /// rule that does not detect is considered only for a record the program
    /// reported itself.
    pub fn recipe_for(&self, record: &ResumeRecord) -> Result<Recipe, Refusal> {
        let mut turned_off = None;
        if record.is_reported() {
            if let Some(reported) = super::reported::for_argv(&record.argv) {
                if self.built_in_on(reported.name) {
                    return Ok(Recipe::reported(reported));
                }
                turned_off = Some(reported.name);
            }
        }
        if let Some(agent) = record.agent_id.as_deref() {
            if let Some(recipe) = super::by_id(agent).and_then(|p| p.resume.as_ref()) {
                if self.built_in_on(agent) && turned_off.is_none() {
                    return Ok(Recipe::built_in(agent, recipe));
                }
                turned_off = turned_off.or(Some(agent));
            }
        }
        if let Some(rule) = self.rule_for_command(&record.argv, record.is_reported()) {
            return Ok(rule.recipe.clone());
        }
        match (record.agent_id.as_deref(), turned_off) {
            (_, Some(agent)) => Err(Refusal::Disabled(agent.to_string())),
            (Some(agent), None) => Err(Refusal::NoRecipe(agent.to_string())),
            (None, None) => Err(Refusal::NoRule(record.program.clone())),
        }
    }

    /// What of a record may be written to disk.
    ///
    /// The command line written is never the one observed. For a program a
    /// recipe or a rule trusts it is the command that would be run again, as
    /// `rebuilt_command` makes it, so a prompt, a flag the recipe does not keep
    /// and that flag's value are never written. An invocation the recipe
    /// refuses keeps no command line at all, only the reason, which names a
    /// flag or a subcommand and never a value. Kept variables are written only
    /// beside a rebuilt command, and only the names its recipe keeps.
    ///
    /// A record that holds no command line is one already written this way,
    /// so its stored reason is kept as it is.
    pub fn redact(&self, record: &mut serde_json::Map<String, Value>) {
        let observed = record.get("argv").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
        if observed || !record.get("refusal").is_some_and(Value::is_string) {
            record.remove("refusal");
        }
        let judged = serde_json::from_value::<ResumeRecord>(Value::Object(record.clone()))
            .ok()
            .and_then(|rec| self.recipe_for(&rec).ok().map(|recipe| (recipe, rec)));
        let Some((recipe, rec)) = judged else {
            record.remove("argv");
            record.remove("env");
            return;
        };
        if observed {
            match rebuilt_command(&recipe, &rec) {
                Ok(command) => {
                    record.insert("argv".to_string(), command.into_iter().map(Value::String).collect());
                }
                Err(refusal) => {
                    record.remove("argv");
                    record.remove("env");
                    record.insert("refusal".to_string(), Value::String(refusal.reason()));
                    return;
                }
            }
        }
        if let Some(Value::Object(env)) = record.get_mut("env") {
            env.retain(|name, value| recipe.env_keep.contains(name) && value.is_string());
            if env.is_empty() {
                record.remove("env");
            }
        } else {
            record.remove("env");
        }
    }

    /// Every tab record in a projects tree, redacted in place.
    pub fn redact_projects(&self, projects: &mut Value) {
        let Some(projects) = projects.as_array_mut() else {
            return;
        };
        for project in projects {
            let Some(tabs) = project.get_mut("tabs").and_then(Value::as_array_mut) else {
                continue;
            };
            for tab in tabs {
                if let Some(Value::Object(record)) = tab.get_mut("resume") {
                    self.redact(record);
                }
            }
        }
    }
}

/// The command line a record is written to disk as: what restore would run
/// for it, or why it cannot run anything.
///
/// The recipe's template, with the session filled in where the record names
/// one, followed by the flags the recipe brings back. Where a template wants a
/// session the record does not name, the session and the flag that introduces
/// it are left out, because restore refuses that record and there is nothing
/// truer to write in their place.
///
/// The result is judged again before it is returned, and one that does not
/// read back as itself is refused. Without a flag's arity a value can only be
/// told from a subcommand by what came before it, and a rebuilt command has
/// lost what came before it, so `claude hi --add-dir logs` would be written as
/// a command that reads `logs` as a subcommand. Restore asks the same, so the
/// record on disk and the observed one always get the same answer.
pub fn rebuilt_command(recipe: &Recipe, record: &ResumeRecord) -> Result<Vec<String>, Refusal> {
    let command = assemble(recipe, record)?;
    let mut again = record.clone();
    again.argv = command.clone();
    match assemble(recipe, &again) {
        Ok(read_back) if read_back == command => Ok(command),
        _ => Err(Refusal::Unstable),
    }
}

fn assemble(recipe: &Recipe, record: &ResumeRecord) -> Result<Vec<String>, Refusal> {
    let flags = recipe.rebuilt_flags(&record.argv)?;
    let session = match recipe.session {
        SessionSource::Reported => Some(super::reported::session_and_flags(recipe, &record.argv)?.0),
        SessionSource::ClaudeProjectDir => record.session_id.clone(),
        SessionSource::None => None,
    };
    let mut argv: Vec<String> = Vec::with_capacity(recipe.template.len() + flags.len());
    for token in &recipe.template {
        if token != "SESSION" {
            argv.push(token.clone());
        } else if let Some(session) = &session {
            argv.push(session.clone());
        } else if argv.last().is_some_and(|t| t.starts_with('-')) {
            argv.pop();
        }
    }
    argv.extend(flags);
    Ok(argv)
}

/// Parse a rules file. Never fails: what is wrong is on the result.
pub fn parse(text: &str) -> RuleSet {
    let root: Value = match serde_json::from_str(text) {
        Ok(root) => root,
        Err(e) => return RuleSet::ignored(format!("{FILE_NAME} is not valid JSON ({e}); it was ignored")),
    };
    let Value::Object(root) = root else {
        return RuleSet::ignored(format!("{FILE_NAME} must hold an object; it was ignored"));
    };
    if let Some(key) = root.keys().find(|k| !matches!(k.as_str(), "defaults" | "rules")) {
        return RuleSet::ignored(format!("{FILE_NAME} has an unknown key `{key}`; it was ignored"));
    }
    let defaults = match root.get("defaults") {
        None => true,
        Some(Value::Bool(on)) => *on,
        Some(_) => {
            return RuleSet::ignored(format!("`defaults` in {FILE_NAME} must be true or false; it was ignored"))
        }
    };
    let entries = match root.get("rules") {
        None => serde_json::Map::new(),
        Some(Value::Object(entries)) => entries.clone(),
        Some(_) => {
            return RuleSet::ignored(format!("`rules` in {FILE_NAME} must be an object; it was ignored"))
        }
    };

    let mut set = RuleSet { defaults, ..RuleSet::default() };
    for (name, value) in entries {
        let is_built_in = super::by_id(&name).is_some_and(|p| p.resume.is_some())
            || super::reported::by_name(&name).is_some();
        match (is_built_in, value) {
            (true, Value::Bool(on)) => {
                set.built_ins.insert(name, on);
            }
            (true, _) => set.errors.push(format!(
                "rule `{name}` names a built-in, which can only be turned on or off with true or false; it was ignored"
            )),
            (false, Value::Object(body)) => match user_rule(&name, &body) {
                Ok(rule) => set.rules.push(rule),
                Err(e) => set.errors.push(format!("rule `{name}`: {e}; it was ignored")),
            },
            (false, _) => set.errors.push(format!(
                "rule `{name}` is not a built-in, so it needs a `command`; it was ignored"
            )),
        }
    }
    set.rules.sort_by(|a, b| a.recipe.name.cmp(&b.recipe.name));
    set
}

fn user_rule(name: &str, body: &serde_json::Map<String, Value>) -> Result<UserRule, String> {
    if let Some(key) = body
        .keys()
        .find(|k| !matches!(k.as_str(), "command" | "flags" | "directories" | "env" | "detect" | "ask"))
    {
        return Err(format!("unknown key `{key}`"));
    }

    let command = strings(body.get("command"), "command")?.ok_or("`command` is required")?;
    let Some(program) = command.first() else {
        return Err("`command` cannot be empty".to_string());
    };
    if program.contains('/') {
        return Err("the first element of `command` is a program name, not a path".to_string());
    }
    if command.iter().any(|c| c.is_empty() || c.contains('\0')) {
        return Err("`command` cannot hold an empty element".to_string());
    }

    let mut flags = Vec::new();
    match body.get("flags") {
        None => {}
        Some(Value::Object(table)) => {
            for (flag, policy) in table {
                if flag.len() < 2 || !flag.starts_with('-') || flag.contains('=') {
                    return Err(format!("`{flag}` in `flags` is not a flag"));
                }
                let policy = match policy.as_str() {
                    Some("keep") => FlagPolicy::Keep,
                    Some("drop") => FlagPolicy::Drop,
                    Some("refuse") => FlagPolicy::Refuse,
                    _ => return Err(format!("`{flag}` must be \"keep\", \"drop\" or \"refuse\"")),
                };
                flags.push((flag.clone(), policy));
            }
        }
        Some(_) => return Err("`flags` must be an object".to_string()),
    }

    let directories = strings(body.get("directories"), "directories")?
        .unwrap_or_default()
        .into_iter()
        .map(|dir| expand_home(&dir).ok_or(format!("`{dir}` in `directories` is not an absolute path")))
        .collect::<Result<Vec<_>, _>>()?;

    let env_keep = strings(body.get("env"), "env")?.unwrap_or_default();
    if let Some(bad) = env_keep.iter().find(|n| !crate::resume_job::is_variable_name(n)) {
        return Err(format!("`{bad}` in `env` is not a variable name"));
    }
    if env_keep.iter().any(|n| n == crate::program_resume::TOKEN_VAR) {
        return Err(format!(
            "`{}` is the terminal's own secret and cannot be kept",
            crate::program_resume::TOKEN_VAR
        ));
    }

    let detect = boolean(body.get("detect"), "detect", true)?;
    let ask = boolean(body.get("ask"), "ask", true)?;

    Ok(UserRule {
        recipe: Recipe {
            name: name.to_string(),
            origin: Origin::User,
            template: command,
            flags,
            except: Vec::new(),
            env_keep,
            directories,
            session: SessionSource::None,
            ask,
        },
        detect,
    })
}

fn strings(value: Option<&Value>, key: &str) -> Result<Option<Vec<String>>, String> {
    match value {
        None => Ok(None),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| item.as_str().map(str::to_string).ok_or(format!("`{key}` must be a list of strings")))
            .collect::<Result<Vec<_>, _>>()
            .map(Some),
        Some(_) => Err(format!("`{key}` must be a list of strings")),
    }
}

fn boolean(value: Option<&Value>, key: &str, default: bool) -> Result<bool, String> {
    match value {
        None => Ok(default),
        Some(Value::Bool(b)) => Ok(*b),
        Some(_) => Err(format!("`{key}` must be true or false")),
    }
}

fn expand_home(dir: &str) -> Option<String> {
    let expanded = if dir == "~" {
        dirs::home_dir()?
    } else if let Some(rest) = dir.strip_prefix("~/") {
        dirs::home_dir()?.join(rest)
    } else {
        PathBuf::from(dir)
    };
    expanded.is_absolute().then(|| expanded.to_string_lossy().into_owned())
}

/// Read and parse a rules file. A file that is not there is no rules at all,
/// which is not an error.
pub fn load(path: &Path) -> RuleSet {
    let meta = match std::fs::metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return RuleSet::default(),
        Err(e) => return RuleSet::ignored(format!("{FILE_NAME} could not be read ({e}); it was ignored")),
    };
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return RuleSet::ignored(format!("{FILE_NAME} is not a file of a sensible size; it was ignored"));
    }
    match std::fs::read_to_string(path) {
        Ok(text) => parse(&text),
        Err(e) => RuleSet::ignored(format!("{FILE_NAME} could not be read ({e}); it was ignored")),
    }
}

pub fn rules_path() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".config").join(crate::identity::NAMESPACE).join(FILE_NAME))
}

static CURRENT: RwLock<Option<Arc<RuleSet>>> = RwLock::new(None);

fn store(set: RuleSet) -> Arc<RuleSet> {
    for error in &set.errors {
        eprintln!("[resume-rules] {error}");
    }
    let set = Arc::new(set);
    *CURRENT.write().unwrap_or_else(|e| e.into_inner()) = Some(Arc::clone(&set));
    set
}

/// The rules as last loaded, without touching the disk. Before the first load
/// finishes that is the built-ins alone, which is what a missing file means.
pub fn snapshot() -> Arc<RuleSet> {
    CURRENT
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .unwrap_or_default()
}

/// The rules, loading them now off the calling thread if nothing has yet.
pub async fn current() -> Arc<RuleSet> {
    if let Some(set) = CURRENT.read().unwrap_or_else(|e| e.into_inner()).clone() {
        return set;
    }
    let loaded = tokio::task::spawn_blocking(|| rules_path().map(|p| load(&p)).unwrap_or_default())
        .await
        .unwrap_or_default();
    store(loaded)
}

/// What identifies one version of the file on disk, so an unchanged file is
/// never parsed twice.
fn signature(path: &Path) -> Option<(u64, std::time::SystemTime)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

/// Load the rules at launch and again whenever the file changes, on the
/// async runtime, so neither ever runs on the main thread.
pub fn spawn_watcher() {
    let Some(path) = rules_path() else {
        store(RuleSet::default());
        return;
    };
    tauri::async_runtime::spawn(async move {
        let mut seen: Option<Option<(u64, std::time::SystemTime)>> = None;
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(2));
        loop {
            interval.tick().await;
            let probe = path.clone();
            let now = tokio::task::spawn_blocking(move || signature(&probe)).await.ok().flatten();
            if seen.as_ref() == Some(&now) {
                continue;
            }
            seen = Some(now);
            let probe = path.clone();
            if let Ok(set) = tokio::task::spawn_blocking(move || load(&probe)).await {
                store(set);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn argv(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_string).collect()
    }

    fn record(argv_line: &str, agent: Option<&str>) -> ResumeRecord {
        let argv = argv(argv_line);
        ResumeRecord {
            program: argv.first().map(|a| super::super::resume::program_name(a).to_string()).unwrap_or_default(),
            argv,
            cwd: "/work".to_string(),
            agent_id: agent.map(str::to_string),
            session_id: None,
            env: Default::default(),
            recorded_at: 1,
            source: None,
            refusal: None,
        }
    }

    const EXAMPLE: &str = r#"{
      "defaults": true,
      "rules": {
        "claude-code": false,
        "npm-dev": {
          "command": ["npm", "run", "dev"],
          "flags": { "--port": "keep" },
          "directories": ["~/code/my-app"],
          "env": ["NODE_ENV"],
          "detect": true,
          "ask": true
        }
      }
    }"#;

    #[test]
    fn the_documented_example_loads_without_errors() {
        let set = parse(EXAMPLE);
        assert_eq!(set.errors, Vec::<String>::new());
        let rule = set.rule_for_command(&argv("npm run dev --port 3000"), false).unwrap();
        assert_eq!(rule.recipe.name, "npm-dev");
        assert_eq!(rule.recipe.origin, Origin::User);
        assert_eq!(rule.recipe.env_keep, ["NODE_ENV"]);
        assert!(rule.recipe.ask);
        let home = dirs::home_dir().unwrap().join("code/my-app");
        assert_eq!(rule.recipe.directories, [home.to_str().unwrap()]);
    }

    #[test]
    fn no_file_is_the_built_ins_alone() {
        let tmp = tempfile::tempdir().unwrap();
        let set = load(&tmp.path().join(FILE_NAME));
        assert_eq!(set, RuleSet::default());
        assert!(set.recipe_for(&record("claude", Some("claude-code"))).is_ok());
    }

    /// `npm run dev` must never stand for `npm run migrate`.
    #[test]
    fn a_rule_matches_only_its_exact_command() {
        let set = parse(EXAMPLE);
        assert!(set.trusts_command(&argv("npm run dev")));
        assert!(set.trusts_command(&argv("/usr/local/bin/npm run dev --port 1")));
        assert!(!set.trusts_command(&argv("npm run migrate")));
        assert!(!set.trusts_command(&argv("npm run")));
        assert!(!set.trusts_command(&argv("python -m http.server")));
        assert_eq!(
            set.recipe_for(&record("npm run migrate", None)),
            Err(Refusal::NoRule("npm".to_string())),
        );
    }

    #[test]
    fn a_built_in_can_be_turned_off_by_name() {
        let set = parse(EXAMPLE);
        assert_eq!(
            set.recipe_for(&record("claude", Some("claude-code"))),
            Err(Refusal::Disabled("claude-code".to_string())),
        );
        assert!(set.recipe_for(&record("codex", Some("codex"))).is_ok(), "the rest stay on");
    }

    #[test]
    fn defaults_off_turns_off_every_built_in_except_those_turned_back_on() {
        let set = parse(r#"{ "defaults": false, "rules": { "codex": true } }"#);
        assert_eq!(set.errors, Vec::<String>::new());
        assert_eq!(
            set.recipe_for(&record("claude", Some("claude-code"))),
            Err(Refusal::Disabled("claude-code".to_string())),
        );
        assert!(set.recipe_for(&record("codex", Some("codex"))).is_ok());
    }

    /// An agent with no built-in recipe can still be given one by a rule.
    #[test]
    fn a_rule_can_cover_an_agent_with_no_recipe() {
        let set = parse(r#"{ "rules": { "oc": { "command": ["opencode"] } } }"#);
        let recipe = set.recipe_for(&record("opencode", Some("opencode"))).unwrap();
        assert_eq!(recipe.name, "oc");
        let none = RuleSet::default();
        assert_eq!(
            none.recipe_for(&record("opencode", Some("opencode"))),
            Err(Refusal::NoRecipe("opencode".to_string())),
        );
    }

    #[test]
    fn the_longest_command_wins() {
        let set = parse(
            r#"{ "rules": { "a-npm": { "command": ["npm"] }, "b-dev": { "command": ["npm", "run", "dev"] } } }"#,
        );
        assert_eq!(set.rule_for_command(&argv("npm run dev"), false).unwrap().recipe.name, "b-dev");
        assert_eq!(set.rule_for_command(&argv("npm test"), false).unwrap().recipe.name, "a-npm");
    }

    #[test]
    fn a_rule_that_does_not_detect_matches_only_a_reported_program() {
        let set = parse(r#"{ "rules": { "srv": { "command": ["srv"], "detect": false } } }"#);
        assert!(set.rule_for_command(&argv("srv"), false).is_none());
        assert!(set.rule_for_command(&argv("srv"), true).is_some());
        assert!(!set.trusts_command(&argv("srv")));
    }

    #[test]
    fn ask_defaults_on_and_can_be_turned_off() {
        let set = parse(r#"{ "rules": { "a": { "command": ["a"] }, "b": { "command": ["b"], "ask": false } } }"#);
        assert!(set.rule_for_command(&argv("a"), false).unwrap().recipe.ask);
        assert!(!set.rule_for_command(&argv("b"), false).unwrap().recipe.ask);
    }

    /// A malformed file trusts nothing it did not validly say, and says why.
    #[test]
    fn a_malformed_file_is_ignored_with_an_error() {
        for text in [
            "{ not json",
            "[]",
            r#"{ "default": false }"#,
            r#"{ "defaults": "no" }"#,
            r#"{ "rules": [] }"#,
        ] {
            let set = parse(text);
            assert_eq!(set.errors.len(), 1, "{text}");
            assert!(set.errors[0].contains("it was ignored"), "{text}");
            assert!(set.rules.is_empty() && set.built_ins.is_empty() && set.defaults, "{text}");
        }
    }

    /// One bad rule costs only itself.
    #[test]
    fn a_rule_that_fails_validation_is_ignored_on_its_own() {
        let set = parse(
            r#"{ "rules": {
                "good": { "command": ["good"] },
                "no-command": { "flags": {} },
                "empty": { "command": [] },
                "path": { "command": ["/usr/bin/x"] },
                "typo": { "command": ["x"], "flag": {} },
                "policy": { "command": ["x"], "flags": { "--a": "allow" } },
                "not-a-flag": { "command": ["x"], "flags": { "a": "keep" } },
                "relative": { "command": ["x"], "directories": ["code"] },
                "env": { "command": ["x"], "env": ["NOT A NAME"] },
                "token": { "command": ["x"], "env": ["OSC7577_TOKEN"] },
                "ask": { "command": ["x"], "ask": "yes" },
                "claude-code": { "command": ["claude"] },
                "unknown-bool": true
            } }"#,
        );
        assert_eq!(set.rules.len(), 1);
        assert_eq!(set.rules[0].recipe.name, "good");
        assert_eq!(set.errors.len(), 12, "{:#?}", set.errors);
        assert!(set.built_ins.is_empty(), "an object cannot redefine a built-in");
    }

    #[test]
    fn an_unreadable_file_is_ignored_with_an_error() {
        let tmp = tempfile::tempdir().unwrap();
        let dir_not_file = tmp.path().join(FILE_NAME);
        std::fs::create_dir(&dir_not_file).unwrap();
        let set = load(&dir_not_file);
        assert_eq!(set.errors.len(), 1);
        assert!(set.recipe_for(&record("claude", Some("claude-code"))).is_ok());
    }

    fn redacted(set: &RuleSet, record: Value) -> Value {
        let mut record = record.as_object().unwrap().clone();
        set.redact(&mut record);
        Value::Object(record)
    }

    /// The privacy rule: a command line is written down only for a program
    /// that a recipe or a rule trusts, and a variable only if that recipe
    /// keeps it.
    #[test]
    fn a_record_keeps_its_command_line_only_when_something_trusts_it() {
        let set = parse(EXAMPLE);
        let untrusted = serde_json::json!({
            "program": "psql", "argv": ["psql", "postgres://user:secret@host/db"],
            "cwd": "/work", "env": { "PGPASSWORD": "secret" }, "recordedAt": 1,
        });
        assert_eq!(
            redacted(&set, untrusted),
            serde_json::json!({ "program": "psql", "cwd": "/work", "recordedAt": 1 }),
        );

        let trusted = serde_json::json!({
            "program": "npm", "argv": ["npm", "run", "dev"], "cwd": "/work",
            "env": { "NODE_ENV": "development", "API_TOKEN": "not kept" }, "recordedAt": 1,
        });
        assert_eq!(
            redacted(&set, trusted),
            serde_json::json!({
                "program": "npm", "argv": ["npm", "run", "dev"], "cwd": "/work",
                "env": { "NODE_ENV": "development" }, "recordedAt": 1,
            }),
        );

        let disabled_agent = serde_json::json!({
            "program": "claude", "argv": ["claude", "--model", "opus"], "agentId": "claude-code",
            "cwd": "/work", "env": { "CLAUDE_CONFIG_DIR": "/p" }, "recordedAt": 1,
        });
        assert!(redacted(&set, disabled_agent).get("argv").is_none());

        let garbage = serde_json::json!({ "argv": ["x"], "env": { "A": "b" } });
        assert_eq!(redacted(&set, garbage), serde_json::json!({}));
    }

    /// The scan, the writer and restore all answer from one rule set. A
    /// command line the scan calls trusted is one restore judges by a recipe,
    /// and the other way round. The writer keeps exactly the command restore
    /// would run, or, for an invocation the recipe refuses, the reason in its
    /// place, and restore gives the same answer from what was written as it
    /// gives from what was observed.
    #[test]
    fn the_scan_the_writer_and_restore_never_disagree() {
        let tmp = tempfile::tempdir().unwrap();
        let cwd = std::fs::canonicalize(tmp.path()).unwrap().to_str().unwrap().to_string();
        let set = parse(
            r#"{ "rules": { "npm-dev": {
                "command": ["npm", "run", "dev"],
                "flags": { "--port": "keep", "--verbose": "drop" },
                "env": ["NODE_ENV"]
            } } }"#,
        );
        assert_eq!(set.errors, Vec::<String>::new());
        for line in [
            "npm run dev",
            "npm run dev --port 3000",
            "npm run dev --verbose --port=3000",
            "/opt/bin/npm run dev",
            "npm run dev --api-key=SECRET",
            "npm run dev --api-key SECRET",
            "npm run dev SECRET",
            "npm run migrate",
            "npm",
            "python3 -m http.server",
            "claude",
        ] {
            let mut rec = record(line, None);
            rec.cwd = cwd.clone();
            rec.env.insert("NODE_ENV".to_string(), "development".to_string());
            rec.env.insert("API_TOKEN".to_string(), "SECRET".to_string());
            let scan = set.trusts_command(&rec.argv);
            let recipe = set.recipe_for(&rec);
            assert_eq!(scan, recipe.is_ok(), "{line}");

            let written = redacted(&set, serde_json::to_value(&rec).unwrap());
            assert!(!written.to_string().contains("SECRET"), "{line}: {written}");
            match recipe.map(|recipe| rebuilt_command(&recipe, &rec)) {
                Ok(Ok(command)) => assert_eq!(written["argv"], serde_json::json!(command), "{line}"),
                Ok(Err(refusal)) => {
                    assert!(written.get("argv").is_none() && written.get("env").is_none(), "{line}");
                    assert_eq!(written["refusal"], refusal.reason(), "{line}");
                }
                Err(_) => assert!(written.get("argv").is_none() && written.get("refusal").is_none(), "{line}"),
            }

            let stored: ResumeRecord = serde_json::from_value(written).unwrap();
            let plan = |rec: &ResumeRecord| {
                let tab = super::super::restore::TabRecord { tab_id: "p:a".to_string(), record: rec.clone() };
                super::super::restore::plan("p:a", &[tab], "/bin/zsh", &set)
            };
            match (plan(&rec), plan(&stored)) {
                (Ok(observed), Ok(from_disk)) => assert_eq!(observed, from_disk, "{line}"),
                (Err(observed), Err(from_disk)) => assert_eq!(observed.reason(), from_disk.reason(), "{line}"),
                (observed, from_disk) => panic!("{line}: {observed:?} from what was seen, {from_disk:?} from disk"),
            }
        }
    }

    /// The same three questions for a program that reported itself: what
    /// the reader tells the renderer, what restore judges it by, and what
    /// the writer keeps of the record the renderer builds from it. A rule
    /// that does not detect is in play here and nowhere else.
    #[test]
    fn the_reader_the_writer_and_restore_never_disagree_about_a_reported_program() {
        let set = parse(
            r#"{ "rules": {
                "npm-dev": { "command": ["npm", "run", "dev"], "env": ["NODE_ENV"] },
                "srv": { "command": ["srv"], "detect": false, "flags": { "--port": "keep" } }
            } }"#,
        );
        assert_eq!(set.errors, Vec::<String>::new());
        let env = |_: u32, names: &[&str]| -> Option<std::collections::BTreeMap<String, String>> {
            Some(names.iter().map(|n| ((*n).to_string(), "kept".to_string())).collect())
        };
        for (line, expected) in [
            ("npm run dev", true),
            ("/opt/bin/npm run dev --port 3000", true),
            ("srv", true),
            ("srv --port 8080", true),
            ("npm run migrate", false),
            ("psql postgres://user:secret@host/db", false),
            ("claude", true),
            ("claude --resume 6444a465-890d-40d5-8259-5246ac9a2d31", true),
            ("codex resume 019b0000-0000-7000-8000-000000000000", true),
            ("crush --session 3f2c0000-0000-4000-8000-000000000000", true),
        ] {
            let argv: Vec<&str> = line.split_whitespace().collect();
            let record = crate::program_resume::Record::reported_by(42, &argv, "/work");
            let told = crate::program_resume::reported(&record, &set, env);
            assert_eq!(told.trusted, expected, "{line}");
            assert_eq!(!told.argv.is_empty(), told.trusted, "{line}: argv only when trusted");
            assert!(told.trusted || told.env.is_empty(), "{line}: nothing kept when untrusted");
            if matches!(told.program.as_str(), "codex" | "crush") || line.starts_with("claude --resume") {
                assert_eq!(told.session_id.as_deref(), argv.last().copied(), "{line}: the session it reported");
            }
            if line == "claude" {
                assert_eq!(told.session_id, None, "{line}: names no conversation");
            }

            let mut judged = crate::program_resume::as_resume_record(&record);
            assert!(judged.is_reported());
            let restore = set.recipe_for(&judged);
            judged.argv = told.argv.clone();
            judged.env = told.env.clone();
            judged.session_id = told.session_id.clone();
            let written = redacted(&set, serde_json::to_value(&judged).unwrap());
            assert_eq!(told.trusted, restore.is_ok(), "{line}");
            // The writer keeps the command restore would run, and for an
            // invocation the recipe refuses, the reason in its place.
            match restore.map(|recipe| rebuilt_command(&recipe, &judged)) {
                Ok(Ok(command)) => {
                    assert_eq!(written["argv"], serde_json::json!(command), "{line}");
                    assert!(written.get("refusal").is_none(), "{line}");
                }
                Ok(Err(refusal)) => {
                    assert!(written.get("argv").is_none(), "{line}");
                    assert_eq!(written["refusal"], refusal.reason(), "{line}");
                }
                Err(_) => assert!(written.get("argv").is_none() && written.get("refusal").is_none(), "{line}"),
            }
            assert_eq!(written["source"], "reported", "{line}");
        }
        // The same command line found by the scan is not trusted by a rule
        // that does not detect.
        assert!(!set.trusts_command(&argv("srv")));
        assert!(set.recipe_for(&record("srv", None)).is_err());
    }

    fn claude_record(line: &[&str], session: Option<&str>) -> serde_json::Value {
        serde_json::json!({
            "program": "claude", "argv": line, "agentId": "claude-code",
            "sessionId": session, "cwd": "/work", "recordedAt": 1,
            "env": { "CLAUDE_CONFIG_DIR": "/p", "ANTHROPIC_API_KEY": "SECRET" },
        })
    }

    /// A flag a rule does not keep refuses, and its value is never written,
    /// whichever way it was spelled. The reason names the flag alone.
    #[test]
    fn a_secret_flag_value_never_reaches_disk() {
        let set = parse(EXAMPLE);
        for argv in [
            serde_json::json!(["npm", "run", "dev", "--api-key=SECRET"]),
            serde_json::json!(["npm", "run", "dev", "--port", "3000", "--api-key", "SECRET"]),
        ] {
            let written = redacted(
                &set,
                serde_json::json!({
                    "program": "npm", "argv": argv, "cwd": "/work", "recordedAt": 1,
                    "env": { "NODE_ENV": "development" },
                }),
            );
            assert!(!written.to_string().contains("SECRET"), "{written}");
            assert_eq!(
                written,
                serde_json::json!({
                    "program": "npm", "cwd": "/work", "recordedAt": 1,
                    "refusal": "`--api-key` cannot be applied a second time",
                }),
            );
        }
    }

    /// A prompt is a plain argument, which an agent's recipe drops rather than
    /// refuses, so it is the rebuilt command that keeps it off disk.
    #[test]
    fn a_prompt_never_reaches_disk() {
        let set = RuleSet::default();
        let written = redacted(
            &set,
            claude_record(&["/home/me/.local/bin/claude", "--model", "opus", "fix the failing test"], Some("sess-1")),
        );
        assert!(!written.to_string().contains("failing"), "{written}");
        assert!(!written.to_string().contains("SECRET"), "{written}");
        assert_eq!(written["argv"], serde_json::json!(["claude", "--resume", "sess-1", "--model", "opus"]));
        assert_eq!(written["env"], serde_json::json!({ "CLAUDE_CONFIG_DIR": "/p" }));

        let written = redacted(&set, claude_record(&["claude", "summarise the diff"], None));
        assert_eq!(written["argv"], serde_json::json!(["claude"]));

        let codex = serde_json::json!({
            "program": "codex", "argv": ["codex", "--model", "o3", "write the migration"],
            "agentId": "codex", "cwd": "/work", "recordedAt": 1,
        });
        let written = redacted(&set, codex);
        assert_eq!(written["argv"], serde_json::json!(["codex", "resume", "--last", "--model", "o3"]));
    }

    /// A refused invocation keeps no command line and no variables, and still
    /// says why, which is the dim line its tab shows.
    #[test]
    fn a_refused_invocation_still_says_why() {
        let set = RuleSet::default();
        let written = redacted(&set, claude_record(&["claude", "-p", "say SECRET"], Some("sess-1")));
        assert_eq!(
            written,
            serde_json::json!({
                "program": "claude", "agentId": "claude-code", "sessionId": "sess-1",
                "cwd": "/work", "recordedAt": 1,
                "refusal": "`-p` cannot be applied a second time",
            }),
        );
        let stored: ResumeRecord = serde_json::from_value(written).unwrap();
        assert!(!super::super::restore::may_restart(&stored));
    }

    /// No refusal reason can carry a value: an argument is never named, and a
    /// flag is named without what follows its `=`.
    #[test]
    fn no_refusal_reason_echoes_a_value() {
        let set = parse(EXAMPLE);
        for line in [
            "npm run dev SECRET",
            "npm run dev --token=SECRET",
            "npm run dev --token SECRET",
        ] {
            let rec = record(line, None);
            let recipe = set.recipe_for(&rec).unwrap();
            let reason = rebuilt_command(&recipe, &rec).unwrap_err().reason();
            assert!(!reason.contains("SECRET"), "{line}: {reason}");
        }
        let codex = super::super::reported::by_name("codex").unwrap();
        let reported = Recipe::reported(codex);
        let reason = super::super::reported::session_and_flags(&reported, &argv("codex SECRET 1a2b"))
            .unwrap_err()
            .reason();
        assert!(!reason.contains("SECRET"), "{reason}");
    }

    /// Writing a record that was already written changes nothing, for every
    /// kind of recipe, so a tab brought back keeps coming back.
    #[test]
    fn writing_a_written_record_changes_nothing() {
        let set = parse(EXAMPLE);
        let id = "019b0000-0000-7000-8000-000000000000";
        let reported = |line: &str| {
            let argv: Vec<&str> = line.split_whitespace().collect();
            serde_json::json!({
                "program": argv[0].rsplit('/').next().unwrap(), "argv": argv,
                "cwd": "/work", "recordedAt": 1, "source": "reported",
            })
        };
        let scanned = |line: &str, agent: &str| {
            let argv: Vec<&str> = line.split_whitespace().collect();
            serde_json::json!({
                "program": argv[0].rsplit('/').next().unwrap(), "argv": argv, "agentId": agent,
                "sessionId": "sess-1", "cwd": "/work", "recordedAt": 1,
            })
        };
        for record in [
            claude_record(&["claude", "--model", "opus", "--verbose", "hi"], Some("sess-1")),
            claude_record(&["claude", "--resume", "first", "--add-dir", "src"], Some("second")),
            claude_record(&["claude", "--dangerously-skip-permissions"], None),
            claude_record(&["claude", "-p", "hi"], Some("sess-1")),
            scanned("codex resume --last -m o3", "codex"),
            scanned("kilo --continue", "kilo"),
            scanned("kimi -c", "kimi"),
            reported(&format!("/opt/codex/bin/codex resume {id} --no-daemon")),
            reported(&format!("crush --session={id}")),
            reported(&format!("pi --session {id}")),
            reported(&format!("vibe --resume {id}")),
            reported(&format!("claude --resume {id}")),
            serde_json::json!({ "program": "npm", "argv": ["/usr/bin/npm", "run", "dev", "--port=3000"], "cwd": "/work", "recordedAt": 1 }),
            serde_json::json!({ "program": "npm", "argv": ["npm", "run", "dev", "--api-key=x"], "cwd": "/work", "recordedAt": 1 }),
            serde_json::json!({ "program": "psql", "argv": ["psql", "postgres://u:p@h/db"], "cwd": "/work", "recordedAt": 1 }),
        ] {
            let once = redacted(&set, record.clone());
            let twice = redacted(&set, once.clone());
            assert_eq!(once, twice, "{record}");
        }
    }

    /// A rebuilt command that would read back differently is refused rather
    /// than written as something restore would judge another way.
    #[test]
    fn a_command_that_would_not_read_back_as_itself_is_refused() {
        let set = RuleSet::default();
        let written = redacted(&set, claude_record(&["claude", "hi", "--add-dir", "logs"], Some("sess-1")));
        assert!(written.get("argv").is_none(), "{written}");
        assert_eq!(written["refusal"], Refusal::Unstable.reason());
    }

    #[test]
    fn a_whole_projects_tree_is_redacted() {
        let set = RuleSet::default();
        let mut tree = serde_json::json!([
            { "id": "p", "tabs": [
                { "id": "a", "resume": { "program": "vim", "argv": ["vim", "notes.md"], "cwd": "/w", "recordedAt": 1 } },
                { "id": "b" }
            ] },
            { "id": "q" }
        ]);
        set.redact_projects(&mut tree);
        assert!(tree[0]["tabs"][0]["resume"].get("argv").is_none());
        assert_eq!(tree[0]["tabs"][0]["resume"]["program"], "vim");
    }
}
