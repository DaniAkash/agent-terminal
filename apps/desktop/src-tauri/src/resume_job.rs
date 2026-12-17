//! The program a restored tab runs, handed to the shell as data.
//!
//! A rebuilt command line could be handed over as a string for the shell to
//! read, and then every property worth having goes: an argument becomes shell
//! source, a quote in it becomes a syntax error or worse, and an alias or
//! function in the user's own startup files can stand in for the program.
//!
//! So it is handed over as files instead. One directory per restore holds the
//! argv as NUL-separated records and, if the agent's recipe names one, the
//! single variable that says where it keeps its sessions. The shell reads them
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
    /// The one variable the agent's recipe names, with the value this process
    /// is running under. `None` when the recipe names none or nothing set it.
    pub env: Option<(String, String)>,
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

    if let Some((name, value)) = &program.env {
        // One record, `NAME=VALUE`, which is the shape `export` takes as a
        // single quoted word. The shell never re-reads it as source.
        if name.contains('\0') || name.contains('=') || value.contains('\0') {
            return Err("the kept variable cannot hold a NUL or an = in its name".to_string());
        }
        std::fs::write(dir.join("env"), nul_separated(&[format!("{name}={value}")]))
            .map_err(|e| format!("failed to write the job environment: {e}"))?;
    }

    Ok(dir)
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
            env: None,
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
    fn the_one_kept_variable_is_written_beside_it() {
        let program = ResumeProgram {
            argv: vec!["claude".to_string()],
            env: Some(("CLAUDE_CONFIG_DIR".to_string(), "/a dir/.claude".to_string())),
        };
        let dir = write(&program).unwrap();
        assert_eq!(read(&dir.join("env")), b"CLAUDE_CONFIG_DIR=/a dir/.claude\0");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn every_restore_gets_its_own_directory() {
        let program = ResumeProgram { argv: vec!["claude".to_string()], env: None };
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
        let program = ResumeProgram { argv: vec!["claude".to_string()], env: None };
        let dir = write(&program).unwrap();
        let mode = std::fs::metadata(&dir).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700, "{mode:o}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_job_with_nothing_to_run_is_refused() {
        let empty = ResumeProgram { argv: vec![], env: None };
        assert!(write(&empty).is_err());
    }

    /// A NUL in an argument would split it into two, which is the one way the
    /// record format can be made to lie about what was run.
    #[test]
    fn an_argument_holding_the_separator_is_refused() {
        let program = ResumeProgram {
            argv: vec!["claude".to_string(), "a\0b".to_string()],
            env: None,
        };
        assert!(write(&program).is_err());
    }
}
