//! Agent Terminal shell integration scripts.
//!
//! These scripts are written to `~/.config/<NAMESPACE>/` (see `identity::NAMESPACE`
//! — `agent-terminal` for prod builds, `agent-terminal-dev` for dev builds) on
//! first launch and injected into each new PTY session via ZDOTDIR (zsh) or
//! --init-file (bash). They emit OSC 7 (cwd) and OSC 133 (shell marks) sequences
//! that the MOD engine parses to track directories and process lifecycle.

// zsh dotfile load order (login shell):
//   /etc/zshenv → $ZDOTDIR/.zshenv → /etc/zprofile → $ZDOTDIR/.zprofile →
//   /etc/zshrc → $ZDOTDIR/.zshrc → /etc/zlogin → $ZDOTDIR/.zlogin
//
// We redirect ZDOTDIR to ~/.config/<NAMESPACE>/zsh/, which means by default
// zsh would NOT load the user's real .zshenv / .zprofile / .zshrc. We supply
// shim files in our ZDOTDIR that source the user's real ones — otherwise PATH
// (set in .zshenv / .zprofile / via Homebrew's path_helper) is missing in
// production GUI launches where launchd starts the app with a minimal env.

const ZSH_ZSHENV_SHIM: &str = r#"# Agent Terminal — load the user's real .zshenv if present
export ZDOTDIR_ORIG="${ZDOTDIR_ORIG:-$HOME}"
[[ -f "$ZDOTDIR_ORIG/.zshenv" ]] && source "$ZDOTDIR_ORIG/.zshenv"
"#;

const ZSH_ZPROFILE_SHIM: &str = r#"# Agent Terminal — load the user's real .zprofile if present
export ZDOTDIR_ORIG="${ZDOTDIR_ORIG:-$HOME}"
[[ -f "$ZDOTDIR_ORIG/.zprofile" ]] && source "$ZDOTDIR_ORIG/.zprofile"
"#;

const ZSH_SCRIPT: &str = r#"# Agent Terminal shell integration
# A recorded program is read before anything else, as data: a redirection
# parses nothing, so no argument can be read as shell source. The directory
# goes at once, so a shell started inside this one cannot run it a second time.
_at_resume_argv=()
_at_resume_ask=
if [[ -n "$AGENT_TERMINAL_RESUME_JOB" && -r "$AGENT_TERMINAL_RESUME_JOB/argv" ]]; then
  _at_job="$AGENT_TERMINAL_RESUME_JOB"
  while IFS= read -r -d $'\0' _at_arg; do
    _at_resume_argv+=("$_at_arg")
  done < "$_at_job/argv"
  if [[ -r "$_at_job/env" ]]; then
    while IFS= read -r -d $'\0' _at_env; do
      export "$_at_env"
    done < "$_at_job/env"
  fi
  if [[ -r "$_at_job/ask" ]]; then
    IFS= read -r -d $'\0' _at_resume_ask < "$_at_job/ask"
  fi
  command rm -rf -- "$_at_job"
  unset _at_job _at_arg _at_env
fi
unset AGENT_TERMINAL_RESUME_JOB

# Source the user's real .zshrc first
export ZDOTDIR_ORIG="${ZDOTDIR_ORIG:-$HOME}"
[[ -f "$ZDOTDIR_ORIG/.zshrc" ]] && source "$ZDOTDIR_ORIG/.zshrc"

# OSC 7 — emit cwd on every prompt
_at_osc7() { printf '\033]7;file://%s%s\007' "${HOST:-localhost}" "$PWD"; }

# OSC 133 — shell integration marks
_at_osc133_exit() { printf '\033]133;D;%s\007' "$?"; }
_at_osc133_prompt() { printf '\033]133;A\007'; }
_at_osc133_preexec() { printf '\033]133;B\007'; }

# `clear` erases the scrollback before it erases the screen. With a prompt
# mark on screen the screen erase scrolls into scrollback rather than wiping
# it, so the scrollback comes straight back holding the screen that was just
# cleared. Erasing the scrollback last leaves nothing behind.
clear() {
  if (( $# )); then command clear "$@"; return; fi
  printf '\033[H\033[2J\033[3J'
}

# At the first prompt, and not before: the user's own startup files have run
# where they can see them, on the real pty. `command` is what keeps an alias or
# a function of the same name from standing in for the program.
#
# A program restored from a user rule asks first, on the real terminal, and
# only `y` runs it. The command is printed with `%s`, as data. The job was
# spent before the question, so declining is the one attempt.
_at_resume() {
  (( ${#_at_resume_argv[@]} )) || return 0
  local -a _at_run=("${_at_resume_argv[@]}")
  local _at_shown="$_at_resume_ask" _at_key=
  _at_resume_argv=()
  _at_resume_ask=
  if [[ -n "$_at_shown" ]]; then
    printf 'Restart "%s" here? [y/N] ' "$_at_shown"
    read -k1 _at_key
    printf '\n'
    if [[ "$_at_key" != y ]]; then
      printf '\033[2m[Not resumed: skipped]\033[0m\n'
      return 0
    fi
  fi
  exec command -- "${_at_run[@]}"
}

precmd_functions=(_at_osc133_exit _at_osc7 _at_osc133_prompt ${precmd_functions[@]} _at_resume)
preexec_functions=(_at_osc133_preexec ${preexec_functions[@]})
"#;

const BASH_SCRIPT: &str = r#"# Agent Terminal shell integration
# A recorded program is read before anything else, as data: a redirection
# parses nothing, so no argument can be read as shell source. The directory
# goes at once, so a shell started inside this one cannot run it a second time.
_at_resume_argv=()
_at_resume_ask=
if [[ -n "$AGENT_TERMINAL_RESUME_JOB" && -r "$AGENT_TERMINAL_RESUME_JOB/argv" ]]; then
  _at_job="$AGENT_TERMINAL_RESUME_JOB"
  while IFS= read -r -d $'\0' _at_arg; do
    _at_resume_argv+=("$_at_arg")
  done < "$_at_job/argv"
  if [[ -r "$_at_job/env" ]]; then
    while IFS= read -r -d $'\0' _at_env; do
      export "$_at_env"
    done < "$_at_job/env"
  fi
  if [[ -r "$_at_job/ask" ]]; then
    IFS= read -r -d $'\0' _at_resume_ask < "$_at_job/ask"
  fi
  command rm -rf -- "$_at_job"
  unset _at_job _at_arg _at_env
fi
unset AGENT_TERMINAL_RESUME_JOB

[[ -f "$HOME/.bashrc" ]] && source "$HOME/.bashrc"

_at_osc7() { printf '\033]7;file://%s%s\007' "${HOSTNAME:-localhost}" "$PWD"; }
_at_osc133_exit() { printf '\033]133;D;%s\007' "$?"; }
_at_osc133_prompt() { printf '\033]133;A\007'; }
_at_osc133_preexec() { printf '\033]133;B\007'; }

# `clear` erases the scrollback before it erases the screen. With a prompt
# mark on screen the screen erase scrolls into scrollback rather than wiping
# it, so the scrollback comes straight back holding the screen that was just
# cleared. Erasing the scrollback last leaves nothing behind.
clear() {
  if (( $# )); then command clear "$@"; return; fi
  printf '\033[H\033[2J\033[3J'
}

# At the first prompt, and not before: the user's own startup files have run
# where they can see them, on the real pty. bash's `exec` only ever runs an
# executable, never a function or a builtin, and a name that comes from an
# array expansion is not alias-expanded, so nothing of the same name can stand
# in for the program. `exec command` would be wrong here: bash looks for a
# program called `command`, which most Linux systems lack and which macOS
# ships as a sh script that would run the program as its child.
#
# A program restored from a user rule asks first, on the real terminal, and
# only `y` runs it. The command is printed with `%s`, as data. The job was
# spent before the question, so declining is the one attempt.
_at_resume() {
  (( ${#_at_resume_argv[@]} )) || return 0
  local -a _at_run=("${_at_resume_argv[@]}")
  local _at_shown="$_at_resume_ask" _at_key=
  _at_resume_argv=()
  _at_resume_ask=
  if [[ -n "$_at_shown" ]]; then
    printf 'Restart "%s" here? [y/N] ' "$_at_shown"
    read -r -n1 _at_key
    printf '\n'
    if [[ "$_at_key" != y ]]; then
      printf '\033[2m[Not resumed: skipped]\033[0m\n'
      return 0
    fi
  fi
  exec -- "${_at_run[@]}"
}

PROMPT_COMMAND="_at_osc133_exit; _at_osc7; _at_osc133_prompt${PROMPT_COMMAND:+; $PROMPT_COMMAND}; _at_resume"
trap '_at_osc133_preexec' DEBUG
"#;

// Loaded with fish --init-command after fish has read its normal configuration.
//
// No resume clause. Running a recorded program needs two things a shell has to
// be verified for rather than written for: a read that takes NUL-separated
// records without reinterpreting them, and an exec a function of the same name
// cannot stand in for. Both were checked against a real zsh and a real bash and
// neither could be checked here, and a clause that is wrong runs the wrong
// thing at every fish prompt rather than failing once. A fish tab comes back as
// a plain shell in its last directory, which is the degradation the resume was
// designed around.
const FISH_SCRIPT: &str = r#"# Agent Terminal shell integration
function __at_prompt --on-event fish_prompt
    set -l previous_status $status
    printf '\033]133;D;%s\007' $previous_status
    printf '\033]7;file://localhost%s\007' (string escape --style=url -- $PWD | string replace -a '%2F' '/')
    printf '\033]133;A\007'
    return $previous_status
end
function __at_preexec --on-event fish_preexec
    printf '\033]133;B\007'
end
"#;

/// The shell's own name, lowercased, from the path it is started by.
pub fn shell_name(shell_path: &str) -> String {
    std::path::Path::new(shell_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase()
}

/// Whether this shell's integration script runs a recorded program.
///
/// Only the shells whose job clause exists and was checked by running them.
/// Any other shell ignores the variable and comes back as a plain shell in
/// its last directory, so the caller asks this before deciding a tab resumes
/// rather than letting the tab come back silently wrong.
pub fn runs_recorded_program(shell_path: &str) -> bool {
    matches!(shell_name(shell_path).as_str(), "zsh" | "bash")
}

/// Write shell integration scripts to `~/.config/<NAMESPACE>/`.
///
/// This is called once at application startup. If it fails (e.g. the directory
/// can't be created), the error is logged but the app continues — shell
/// integration is best-effort.
pub fn setup_shell_integration() -> Result<(), String> {
    let config_dir = dirs::home_dir()
        .ok_or_else(|| "cannot determine home directory".to_string())?
        .join(".config")
        .join(crate::identity::NAMESPACE);

    // zsh: ZDOTDIR points to this directory. We write shims for .zshenv,
    // .zprofile, .zshrc — each sources the user's real file if present.
    // This is critical in production GUI launches: launchd starts agent-terminal
    // with a minimal environment (no Homebrew/fnm PATH, etc.), and PATH is
    // typically set in .zshenv / .zprofile rather than .zshrc.
    let zsh_dir = config_dir.join("zsh");
    std::fs::create_dir_all(&zsh_dir)
        .map_err(|e| format!("failed to create zsh config dir: {e}"))?;
    std::fs::write(zsh_dir.join(".zshenv"), ZSH_ZSHENV_SHIM)
        .map_err(|e| format!("failed to write zsh .zshenv shim: {e}"))?;
    std::fs::write(zsh_dir.join(".zprofile"), ZSH_ZPROFILE_SHIM)
        .map_err(|e| format!("failed to write zsh .zprofile shim: {e}"))?;
    std::fs::write(zsh_dir.join(".zshrc"), ZSH_SCRIPT)
        .map_err(|e| format!("failed to write zsh integration script: {e}"))?;

    // bash: sourced via --init-file
    std::fs::write(config_dir.join("bash-integration.bash"), BASH_SCRIPT)
        .map_err(|e| format!("failed to write bash integration script: {e}"))?;

    std::fs::write(config_dir.join("fish-integration.fish"), FISH_SCRIPT)
        .map_err(|e| format!("failed to write fish integration script: {e}"))?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{runs_recorded_program, BASH_SCRIPT, FISH_SCRIPT, ZSH_SCRIPT};

    /// The answer has to follow the scripts: a shell is told it runs a
    /// recorded program exactly when the script it is given holds the clause
    /// that runs one.
    #[test]
    fn only_the_shells_whose_script_runs_a_program_say_they_do() {
        for (path, script) in [
            ("/bin/zsh", ZSH_SCRIPT),
            ("/opt/homebrew/bin/bash", BASH_SCRIPT),
            ("/opt/homebrew/bin/fish", FISH_SCRIPT),
        ] {
            assert_eq!(
                runs_recorded_program(path),
                script.contains("AGENT_TERMINAL_RESUME_JOB"),
                "{path}",
            );
        }
        assert!(!runs_recorded_program("/bin/sh"));
        assert!(!runs_recorded_program(""));
        assert!(runs_recorded_program("/usr/local/bin/ZSH"));
    }

    #[test]
    fn fish_emits_marks_and_preserves_user_handlers() {
        if std::process::Command::new("fish").arg("--version").output().is_err() {
            return;
        }
        let script = format!("{FISH_SCRIPT}\nfunction user_handler --on-event fish_preexec; echo USER_HANDLER; end\nemit fish_preexec test\nfalse\nemit fish_prompt\n");
        let output = std::process::Command::new("fish").arg("-c").arg(script).output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(stdout.contains("USER_HANDLER"));
        assert!(stdout.contains("\u{1b}]133;B\u{7}"));
        assert!(stdout.contains("\u{1b}]133;D;1\u{7}"));
        assert!(stdout.contains("\u{1b}]7;file://"));
        assert!(stdout.contains("\u{1b}]133;A\u{7}"));
    }

    /// The scrollback erase has to come after the screen erase. A prompt mark
    /// on screen turns the screen erase into a scroll into scrollback, so the
    /// conventional order refills the scrollback it just emptied.
    #[test]
    fn clear_erases_the_scrollback_last() {
        for script in [ZSH_SCRIPT, BASH_SCRIPT] {
            let body = script
                .split_once("clear() {")
                .expect("script defines a clear wrapper")
                .1;
            let sequence = body
                .split_once("printf '")
                .expect("wrapper printfs a sequence")
                .1
                .split_once('\'')
                .expect("sequence is quoted")
                .0;
            assert_eq!(sequence, r"\033[H\033[2J\033[3J");
            assert!(body.contains(r#"command clear "$@""#));
        }
    }
}

/// The job clause is shell code, so it is tested by running the shell it was
/// written for rather than by reading it. Each case sets up a fake home whose
/// rc shadows the program with both an alias and a function of the same name,
/// a fake program on PATH that reports what it was given, and a real job
/// directory written by `resume_job`.
#[cfg(all(test, unix))]
mod resume_tests {
    use super::{BASH_SCRIPT, ZSH_SCRIPT};
    use crate::resume_job::{self, ResumeProgram};
    use std::path::Path;

    const PROGRAM: &str = r#"#!/bin/sh
echo PROGRAM_RAN
for a in "$@"; do echo "ARG[$a]"; done
echo "CFG[$CLAUDE_CONFIG_DIR]"
echo "SECOND[$AT_SECOND_VAR]"
echo "JOB[$AGENT_TERMINAL_RESUME_JOB]"
"#;

    const USER_RC: &str = r#"echo USER_RC_RAN
at_fake_agent() { echo FUNCTION_SHADOW; }
alias at_fake_agent='echo ALIAS_SHADOW'
"#;

    fn write_executable(path: &Path, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::write(path, body).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn program() -> ResumeProgram {
        ResumeProgram {
            argv: vec![
                "at_fake_agent".to_string(),
                "--resume".to_string(),
                "1a2b3c".to_string(),
                // An argument with a space, which is the first thing a
                // command line assembled as a string gets wrong.
                "two words".to_string(),
            ],
            env: vec![
                ("CLAUDE_CONFIG_DIR".to_string(), "/a dir/.claude".to_string()),
                // Shell syntax as a value, which has to arrive as bytes.
                ("AT_SECOND_VAR".to_string(), "$(echo injected) `id` 'q\"".to_string()),
            ],
            ask: None,
        }
    }

    struct Harness {
        _tmp: tempfile::TempDir,
        home: std::path::PathBuf,
        bin: std::path::PathBuf,
        job: std::path::PathBuf,
        runner: std::path::PathBuf,
    }

    fn harness(integration: &str, runner_body: &str) -> Harness {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let bin = tmp.path().join("bin");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&bin).unwrap();
        write_executable(&bin.join("at_fake_agent"), PROGRAM);
        std::fs::write(home.join(".zshrc"), USER_RC).unwrap();
        std::fs::write(home.join(".bashrc"), USER_RC).unwrap();

        let script = tmp.path().join("integration");
        std::fs::write(&script, integration).unwrap();
        let runner = tmp.path().join("runner");
        std::fs::write(&runner, runner_body.replace("INTEGRATION", script.to_str().unwrap()))
            .unwrap();

        let job = resume_job::write(&program()).unwrap();
        Harness { _tmp: tmp, home, bin, job, runner }
    }

    fn run(shell: &str, args: &[&str], h: &Harness) -> String {
        let path = format!(
            "{}:{}",
            h.bin.display(),
            std::env::var("PATH").unwrap_or_default()
        );
        let output = std::process::Command::new(shell)
            .args(args)
            .arg(&h.runner)
            .env_clear()
            .env("PATH", path)
            .env("HOME", &h.home)
            .env("ZDOTDIR_ORIG", &h.home)
            .env("AGENT_TERMINAL_RESUME_JOB", &h.job)
            .output()
            .unwrap();
        format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr),
        )
    }

    fn assert_resumed(out: &str, h: &Harness) {
        // The user's own startup files ran, visibly, before anything else.
        assert!(out.contains("USER_RC_RAN"), "{out}");
        // And neither the alias nor the function they define stood in for the
        // program.
        assert!(!out.contains("SHADOW"), "{out}");
        assert!(out.contains("PROGRAM_RAN"), "{out}");
        assert!(out.contains("ARG[--resume]"), "{out}");
        assert!(out.contains("ARG[1a2b3c]"), "{out}");
        assert!(out.contains("ARG[two words]"), "{out}");
        // Every variable the recipe named reached the program with its value
        // intact, spaces and shell syntax all.
        assert!(out.contains("CFG[/a dir/.claude]"), "{out}");
        assert!(out.contains("SECOND[$(echo injected) `id` 'q\"]"), "{out}");
        // Nothing after the exec can run, because the shell is gone.
        assert!(!out.contains("AFTER_THE_PROMPT"), "{out}");
        // The job is read once. A shell started inside this one, or a respawn
        // that inherited the variable, finds nothing.
        assert!(out.contains("JOB[]"), "{out}");
        assert!(!h.job.exists(), "the job directory outlived its read");
    }

    #[test]
    fn zsh_runs_a_recorded_program_at_its_first_prompt() {
        if std::process::Command::new("zsh").arg("--version").output().is_err() {
            return;
        }
        let h = harness(
            ZSH_SCRIPT,
            "source 'INTEGRATION'\nfor f in $precmd_functions; do $f; done\necho AFTER_THE_PROMPT\n",
        );
        let out = run("zsh", &["-f"], &h);
        assert_resumed(&out, &h);
    }

    #[test]
    fn bash_runs_a_recorded_program_at_its_first_prompt() {
        if std::process::Command::new("bash").arg("--version").output().is_err() {
            return;
        }
        let h = harness(
            BASH_SCRIPT,
            "source 'INTEGRATION'\neval \"$PROMPT_COMMAND\"\necho AFTER_THE_PROMPT\n",
        );
        let out = run("bash", &["--norc"], &h);
        assert_resumed(&out, &h);
    }

    /// With no job, the clause has to be invisible: every shell this app
    /// opens runs it, and all but the rare restored one have nothing to run.
    #[test]
    fn a_shell_with_no_job_reaches_its_prompt_and_stays() {
        for (shell, args, script, runner) in [
            (
                "zsh",
                vec!["-f"],
                ZSH_SCRIPT,
                "source 'INTEGRATION'\nfor f in $precmd_functions; do $f; done\necho AFTER_THE_PROMPT\n",
            ),
            (
                "bash",
                vec!["--norc"],
                BASH_SCRIPT,
                "source 'INTEGRATION'\neval \"$PROMPT_COMMAND\"\necho AFTER_THE_PROMPT\n",
            ),
        ] {
            if std::process::Command::new(shell).arg("--version").output().is_err() {
                continue;
            }
            let h = harness(script, runner);
            std::fs::remove_dir_all(&h.job).unwrap();
            let path = format!(
                "{}:{}",
                h.bin.display(),
                std::env::var("PATH").unwrap_or_default()
            );
            let output = std::process::Command::new(shell)
                .args(&args)
                .arg(&h.runner)
                .env_clear()
                .env("PATH", path)
                .env("HOME", &h.home)
                .env("ZDOTDIR_ORIG", &h.home)
                .output()
                .unwrap();
            let out = String::from_utf8_lossy(&output.stdout).to_string();
            assert!(out.contains("USER_RC_RAN"), "{shell}: {out}");
            assert!(out.contains("AFTER_THE_PROMPT"), "{shell}: {out}");
            assert!(!out.contains("PROGRAM_RAN"), "{shell} ran something: {out}");
        }
    }
}

/// The question a user rule asks is read from the real terminal, so it is
/// tested on one: each case runs the shell on a pty, waits for the question,
/// types an answer and reads what happened.
#[cfg(all(test, unix))]
mod ask_tests {
    use super::{BASH_SCRIPT, ZSH_SCRIPT};
    use crate::resume_job::{self, ResumeProgram};
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    use std::io::{Read, Write};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    const PROGRAM: &str = "#!/bin/sh\necho PROGRAM_RAN\nfor a in \"$@\"; do echo \"ARG[$a]\"; done\n";

    /// A command whose text would run something if a shell ever read it as
    /// source rather than printing it.
    fn asking_program(bin: &std::path::Path) -> ResumeProgram {
        let marker = bin.join("evaluated");
        let argv = vec![
            "at_fake_server".to_string(),
            "--port".to_string(),
            format!("$(touch {})", marker.display()),
        ];
        ResumeProgram { ask: Some(resume_job::shown(&argv)), argv, env: Vec::new() }
    }

    fn answer_on_a_pty(shell: &str, args: &[&str], script: &str, runner: &str, key: &str) -> (String, bool) {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let bin = tmp.path().join("bin");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&bin).unwrap();
        let program_path = bin.join("at_fake_server");
        std::fs::write(&program_path, PROGRAM).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&program_path, std::fs::Permissions::from_mode(0o755)).unwrap();
        let integration = tmp.path().join("integration");
        std::fs::write(&integration, script).unwrap();
        let runner_path = tmp.path().join("runner");
        std::fs::write(&runner_path, runner.replace("INTEGRATION", integration.to_str().unwrap())).unwrap();
        let job = resume_job::write(&asking_program(&bin)).unwrap();

        let pair = native_pty_system()
            .openpty(PtySize { rows: 24, cols: 120, pixel_width: 0, pixel_height: 0 })
            .unwrap();
        let mut cmd = CommandBuilder::new(shell);
        cmd.args(args);
        cmd.arg(runner_path.to_str().unwrap());
        cmd.env_clear();
        cmd.env("PATH", format!("{}:/usr/bin:/bin", bin.display()));
        cmd.env("HOME", &home);
        cmd.env("ZDOTDIR_ORIG", &home);
        cmd.env("TERM", "xterm");
        cmd.env("AGENT_TERMINAL_RESUME_JOB", &job);
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);

        let output = Arc::new(Mutex::new(String::new()));
        let mut reader = pair.master.try_clone_reader().unwrap();
        let sink = Arc::clone(&output);
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                sink.lock().unwrap().push_str(&String::from_utf8_lossy(&buf[..n]));
            }
        });

        let deadline = Instant::now() + Duration::from_secs(10);
        while !output.lock().unwrap().contains("[y/N]") {
            assert!(Instant::now() < deadline, "no question: {}", output.lock().unwrap());
            std::thread::sleep(Duration::from_millis(20));
        }
        let mut writer = pair.master.take_writer().unwrap();
        writer.write_all(key.as_bytes()).unwrap();
        writer.flush().unwrap();

        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if child.try_wait().unwrap().is_some() {
                break;
            }
            if Instant::now() > deadline {
                let _ = child.kill();
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        std::thread::sleep(Duration::from_millis(100));
        let out = output.lock().unwrap().clone();
        let evaluated = bin.join("evaluated").exists();
        (out, evaluated)
    }

    const ZSH_RUNNER: &str =
        "source 'INTEGRATION'\nfor f in $precmd_functions; do $f; done\necho AFTER_THE_PROMPT\n";
    const BASH_RUNNER: &str = "source 'INTEGRATION'\neval \"$PROMPT_COMMAND\"\necho AFTER_THE_PROMPT\n";

    fn shells() -> Vec<(&'static str, Vec<&'static str>, &'static str, &'static str)> {
        [
            ("zsh", vec!["-f"], ZSH_SCRIPT, ZSH_RUNNER),
            ("bash", vec!["--norc"], BASH_SCRIPT, BASH_RUNNER),
        ]
        .into_iter()
        .filter(|(shell, ..)| std::process::Command::new(shell).arg("--version").output().is_ok())
        .collect()
    }

    #[test]
    fn answering_y_runs_the_program() {
        for (shell, args, script, runner) in shells() {
            let (out, evaluated) = answer_on_a_pty(shell, &args, script, runner, "y");
            assert!(out.contains("Restart \"at_fake_server --port $(touch "), "{shell}: {out}");
            assert!(out.contains("PROGRAM_RAN"), "{shell}: {out}");
            assert!(out.contains("ARG[--port]"), "{shell}: {out}");
            assert!(!out.contains("AFTER_THE_PROMPT"), "{shell}: {out}");
            assert!(!evaluated, "{shell} evaluated the command it showed");
        }
    }

    /// Anything but `y` leaves a plain shell and says so, Enter and a capital
    /// included.
    #[test]
    fn any_other_answer_leaves_a_plain_shell() {
        for key in ["n", "\r", "Y", "x"] {
            for (shell, args, script, runner) in shells() {
                let (out, evaluated) = answer_on_a_pty(shell, &args, script, runner, key);
                assert!(!out.contains("PROGRAM_RAN"), "{shell} {key:?}: {out}");
                assert!(out.contains("[Not resumed: skipped]"), "{shell} {key:?}: {out}");
                assert!(out.contains("AFTER_THE_PROMPT"), "{shell} {key:?}: {out}");
                assert!(!evaluated, "{shell} evaluated the command it showed");
            }
        }
    }
}

/// bash's `exec` runs an executable and nothing else, so the clause is tested
/// the way the app starts bash: interactive, on a real pty, with `--init-file`.
/// PATH holds no program called `command`, which is how most Linux systems
/// are, and the user's rc shadows the program with a function and an alias.
#[cfg(all(test, unix))]
mod bash_exec_tests {
    use super::BASH_SCRIPT;
    use crate::resume_job::{self, ResumeProgram};
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    use std::io::Read;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    const PROGRAM: &str = "#!/bin/sh\necho \"PROGRAM_PID[$$]\"\necho \"PROGRAM_PPID[$PPID]\"\nfor a in \"$@\"; do echo \"ARG[$a]\"; done\n";

    const USER_RC: &str = r#"echo USER_RC_RAN
shopt -s expand_aliases
at_fake_agent() { echo FUNCTION_SHADOW; }
alias at_fake_agent='echo ALIAS_SHADOW'
"#;

    fn bash() -> Option<&'static str> {
        ["/bin/bash", "/usr/bin/bash"].into_iter().find(|p| std::path::Path::new(p).exists())
    }

    #[test]
    fn bash_execs_the_program_itself_without_a_command_executable() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let Some(shell) = bash() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let bin = tmp.path().join("bin");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&bin).unwrap();
        let program = bin.join("at_fake_agent");
        std::fs::write(&program, PROGRAM).unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        for tool in ["rm"] {
            let found = ["/bin", "/usr/bin"]
                .iter()
                .map(|d| std::path::Path::new(d).join(tool))
                .find(|p| p.exists())
                .unwrap();
            symlink(found, bin.join(tool)).unwrap();
        }
        assert!(!bin.join("command").exists());
        std::fs::write(home.join(".bashrc"), USER_RC).unwrap();
        let integration = tmp.path().join("bash-integration.bash");
        std::fs::write(&integration, BASH_SCRIPT).unwrap();

        let job = resume_job::write(&ResumeProgram {
            argv: vec!["at_fake_agent".into(), "--resume".into(), "two words".into()],
            env: Vec::new(),
            ask: None,
        })
        .unwrap();

        let pair = native_pty_system()
            .openpty(PtySize { rows: 24, cols: 120, pixel_width: 0, pixel_height: 0 })
            .unwrap();
        let mut cmd = CommandBuilder::new(shell);
        cmd.args(["--noprofile", "--init-file"]);
        cmd.arg(integration.to_str().unwrap());
        cmd.env_clear();
        cmd.env("PATH", bin.to_str().unwrap());
        cmd.env("HOME", &home);
        cmd.env("TERM", "xterm");
        cmd.env("AGENT_TERMINAL_RESUME_JOB", &job);
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        let shell_pid = child.process_id().expect("the shell has a pid");
        drop(pair.slave);

        let output = Arc::new(Mutex::new(String::new()));
        let mut reader = pair.master.try_clone_reader().unwrap();
        let sink = Arc::clone(&output);
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                sink.lock().unwrap().push_str(&String::from_utf8_lossy(&buf[..n]));
            }
        });

        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if child.try_wait().unwrap().is_some() {
                break;
            }
            if Instant::now() > deadline {
                let _ = child.kill();
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        std::thread::sleep(Duration::from_millis(100));
        let out = output.lock().unwrap().clone();

        assert!(out.contains("USER_RC_RAN"), "{out}");
        assert!(!out.contains("not found"), "{out}");
        assert!(!out.contains("SHADOW"), "{out}");
        assert!(out.contains("ARG[--resume]"), "{out}");
        assert!(out.contains("ARG[two words]"), "{out}");
        // The program replaced the shell on the pty: it holds the shell's pid,
        // so the process the app scans is the program and not a wrapper.
        assert!(out.contains(&format!("PROGRAM_PID[{shell_pid}]")), "shell pid {shell_pid}: {out}");
        assert!(!out.contains(&format!("PROGRAM_PPID[{shell_pid}]")), "ran as a child: {out}");
        assert!(!job.exists());
    }
}
