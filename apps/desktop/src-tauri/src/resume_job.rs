//! The program a restored tab runs, handed to the shell as data.
//!
//! A rebuilt command line could be handed over as a string for the shell to
//! read, and then every property worth having goes: an argument becomes shell
//! source, a quote in it becomes a syntax error or worse, and an alias or
//! function in the user's own startup files can stand in for the program.
//!
//! So it is handed over as files instead. One directory per restore holds the
//! argv as NUL-separated records and, in the same form, any variables the
//! recipe keeps, each as one `NAME=VALUE` record. The shell reads them
//! with a redirection, which parses nothing, deletes the directory, and at its
//! first prompt replaces itself with the program. Nothing the user typed into
//! their own rc can intercept that, and the rc still runs where they can see
//! it, on the real pty.

use std::path::{Path, PathBuf};

/// What a restored tab runs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResumeProgram {
    /// Ready to execute: the recipe's template with the session substituted,
    /// followed by the flags the recipe allowed back.
    pub argv: Vec<String>,
    /// The variables the recipe keeps, with the values the recorded program
    /// was started with. Empty when the recipe names none or none was set.
    pub env: Vec<(String, String)>,
    /// The command as it is shown in the question asked before it runs again,
    /// or `None` to run it without asking. Printed by the shell as data.
    pub ask: Option<String>,
}

/// A command line as one line of text that is safe to print on a terminal:
/// every control character, escapes included, becomes `?`.
pub fn shown(argv: &[String]) -> String {
    argv.join(" ")
        .chars()
        .map(|c| if c.is_control() { '?' } else { c })
        .collect()
}

/// Write a job directory for `program` and return its path.
///
/// The directory is the shell's to delete. Nothing here cleans up after a
/// shell that never read it: a leftover holds one command line in the
/// directory the OS already clears, and deleting it from here would race the
/// shell that is about to read it.
pub fn write(program: &ResumeProgram) -> Result<PathBuf, String> {
    if program.argv.is_empty() {
        return Err("a job needs a program to run".to_string());
    }
    if program.argv.iter().any(|arg| arg.contains('\0')) {
        return Err("an argument cannot hold a NUL".to_string());
    }

    let dir = std::env::temp_dir().join(format!(
        "{}-resume-{}",
        crate::identity::NAMESPACE,
        uuid::Uuid::new_v4()
    ));
    create_private_dir(&dir).map_err(|e| format!("failed to create the job directory: {e}"))?;

    std::fs::write(dir.join("argv"), nul_separated(&program.argv))
        .map_err(|e| format!("failed to write the job argv: {e}"))?;

    if !program.env.is_empty() {
        // One record per variable, `NAME=VALUE`, which is the shape `export`
        // takes as a single quoted word. The shell never re-reads it as
        // source, and a name is held to the shape of a name so `export`
        // cannot take it for an option.
        let mut records = Vec::with_capacity(program.env.len());
        for (name, value) in &program.env {
            if !is_variable_name(name) || value.contains('\0') {
                return Err(format!("`{name}` cannot be passed to a restored program"));
            }
            records.push(format!("{name}={value}"));
        }
        std::fs::write(dir.join("env"), nul_separated(&records))
            .map_err(|e| format!("failed to write the job environment: {e}"))?;
    }

    if let Some(text) = &program.ask {
        if text.contains('\0') {
            return Err("the question cannot hold a NUL".to_string());
        }
        std::fs::write(dir.join("ask"), nul_separated(&[text]))
            .map_err(|e| format!("failed to write the job question: {e}"))?;
    }

    Ok(dir)
}

/// `[A-Za-z_][A-Za-z0-9_]*`, the names a POSIX shell can export.
pub fn is_variable_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    matches!(bytes.next(), Some(b) if b.is_ascii_alphabetic() || b == b'_')
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn nul_separated<S: AsRef<str>>(records: &[S]) -> Vec<u8> {
    let mut bytes = Vec::new();
    for record in records {
        bytes.extend_from_slice(record.as_ref().as_bytes());
        bytes.push(0);
    }
    bytes
}

/// Readable by this account only. The argv can hold a value passed to a flag,
/// which on a shared machine is nobody else's business.
fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(path: &Path) -> Vec<u8> {
        std::fs::read(path).unwrap()
    }

    #[test]
    fn the_argv_is_written_as_records_a_shell_cannot_parse() {
        let program = ResumeProgram {
            argv: vec![
                "claude".to_string(),
                "--resume".to_string(),
                // Every one of these is shell syntax as a string and is just
                // a byte here.
                "$(rm -rf /); `id`; 'quote\"".to_string(),
            ],
            env: Vec::new(),
            ask: None,
        };
        let dir = write(&program).unwrap();
        assert_eq!(
            read(&dir.join("argv")),
            b"claude\0--resume\0$(rm -rf /); `id`; 'quote\"\0",
        );
        assert!(!dir.join("env").exists(), "no variable was named");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn every_kept_variable_is_written_beside_it_as_its_own_record() {
        let program = ResumeProgram {
            argv: vec!["claude".to_string()],
            env: vec![
                ("CLAUDE_CONFIG_DIR".to_string(), "/a dir/.claude".to_string()),
                ("NODE_ENV".to_string(), "development".to_string()),
                ("EMPTY".to_string(), String::new()),
            ],
            ask: None,
        };
        let dir = write(&program).unwrap();
        assert_eq!(
            read(&dir.join("env")),
            b"CLAUDE_CONFIG_DIR=/a dir/.claude\0NODE_ENV=development\0EMPTY=\0",
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A name is exported as given, so one that is not a name could be read
    /// by `export` as an option or as a second assignment.
    #[test]
    fn a_variable_that_is_not_a_name_is_refused() {
        for name in ["", "-f", "A=B", "1ABC", "A B", "A\0B", "PATH;id"] {
            let program = ResumeProgram {
                argv: vec!["claude".to_string()],
                env: vec![(name.to_string(), "x".to_string())],
                ask: None,
            };
            assert!(write(&program).is_err(), "{name:?}");
        }
        let nul = ResumeProgram {
            argv: vec!["claude".to_string()],
            env: vec![("OK".to_string(), "a\0b".to_string())],
            ask: None,
        };
        assert!(write(&nul).is_err());
        assert!(is_variable_name("_A1"));
    }

    #[test]
    fn every_restore_gets_its_own_directory() {
        let program = ResumeProgram { argv: vec!["claude".to_string()], env: Vec::new(), ask: None };
        let first = write(&program).unwrap();
        let second = write(&program).unwrap();
        assert_ne!(first, second);
        std::fs::remove_dir_all(&first).unwrap();
        std::fs::remove_dir_all(&second).unwrap();
    }

    /// The argv can hold a value passed to a flag. On a shared machine that is
    /// nobody else's business, and a world-readable temp directory is the
    /// easiest way to make it everybody's.
    #[cfg(unix)]
    #[test]
    fn the_directory_is_readable_by_this_account_only() {
        use std::os::unix::fs::PermissionsExt;
        let program = ResumeProgram { argv: vec!["claude".to_string()], env: Vec::new(), ask: None };
        let dir = write(&program).unwrap();
        let mode = std::fs::metadata(&dir).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700, "{mode:o}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_job_with_nothing_to_run_is_refused() {
        let empty = ResumeProgram { argv: vec![], env: Vec::new(), ask: None };
        assert!(write(&empty).is_err());
    }

    /// A NUL in an argument would split it into two, which is the one way the
    /// record format can be made to lie about what was run.
    #[test]
    fn an_argument_holding_the_separator_is_refused() {
        let program = ResumeProgram {
            argv: vec!["claude".to_string(), "a\0b".to_string()],
            env: Vec::new(),
            ask: None,
        };
        assert!(write(&program).is_err());
    }

    #[test]
    fn a_program_that_asks_first_carries_the_question_text() {
        let program = ResumeProgram {
            argv: vec!["npm".to_string()],
            env: Vec::new(),
            ask: Some("npm run dev".to_string()),
        };
        let dir = write(&program).unwrap();
        assert_eq!(read(&dir.join("ask")), b"npm run dev\0");
        std::fs::remove_dir_all(&dir).unwrap();

        let silent = ResumeProgram { argv: vec!["claude".to_string()], env: Vec::new(), ask: None };
        let dir = write(&silent).unwrap();
        assert!(!dir.join("ask").exists(), "a built-in never asks");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// The text is printed on the user's terminal, so nothing in a recorded
    /// command line can reach it as an escape sequence.
    #[test]
    fn the_shown_command_holds_no_control_characters() {
        let argv = vec!["npm".to_string(), "\x1b]0;owned\x07run".to_string(), "a\nb".to_string()];
        assert_eq!(shown(&argv), "npm ?]0;owned?run a?b");
    }
}
