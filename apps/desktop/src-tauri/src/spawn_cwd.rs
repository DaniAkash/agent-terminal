//! Which directory a shell is started in.
//!
//! A tab's `lastCwd` outlives the directory it names: a worktree is removed,
//! a branch is cleaned up, a volume is unmounted. Handing a path like that to
//! `CommandBuilder::cwd` makes the spawn fail outright, so every path that
//! starts a PTY resolves its candidates here instead of passing the first one
//! it has straight through.
//!
//! The order is always most specific first: where the tab last was, then the
//! project it belongs to, then the home directory as the floor.

use std::path::Path;

/// First candidate that still exists as a directory, else the home directory.
///
/// `None` means not even home resolved, which leaves the child to inherit the
/// app's own working directory. That is the only remaining option and it is
/// still better than a spawn that fails.
pub fn resolve_spawn_cwd(candidates: &[Option<&str>]) -> Option<String> {
    let home = dirs::home_dir().and_then(|p| p.to_str().map(String::from));
    resolve_against_home(candidates, home.as_deref())
}

fn resolve_against_home(candidates: &[Option<&str>], home: Option<&str>) -> Option<String> {
    candidates
        .iter()
        .flatten()
        .copied()
        .chain(home)
        .find(|dir| !dir.is_empty() && Path::new(dir).is_dir())
        .map(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// A directory that exists for the duration of the test, plus a path
    /// inside it that never will.
    fn real_dir(name: &str) -> String {
        let dir = std::env::temp_dir().join(format!("agent-terminal-spawn-cwd-{name}"));
        fs::create_dir_all(&dir).expect("temp dir");
        dir.to_str().expect("utf-8 temp path").to_string()
    }

    fn missing_dir(name: &str) -> String {
        let dir = std::env::temp_dir().join(format!("agent-terminal-absent-{name}"));
        let _ = fs::remove_dir_all(&dir);
        dir.to_str().expect("utf-8 temp path").to_string()
    }

    #[test]
    fn the_most_specific_candidate_wins_when_it_exists() {
        let last = real_dir("last");
        let project = real_dir("project");
        let home = real_dir("home");
        assert_eq!(
            resolve_against_home(
                &[Some(last.as_str()), Some(project.as_str())],
                Some(home.as_str()),
            ),
            Some(last),
        );
    }

    #[test]
    fn a_missing_last_cwd_falls_back_to_the_project() {
        let last = missing_dir("last");
        let project = real_dir("project");
        let home = real_dir("home");
        assert_eq!(
            resolve_against_home(
                &[Some(last.as_str()), Some(project.as_str())],
                Some(home.as_str()),
            ),
            Some(project),
        );
    }

    #[test]
    fn a_missing_project_falls_back_to_home() {
        let last = missing_dir("last");
        let project = missing_dir("project");
        let home = real_dir("home");
        assert_eq!(
            resolve_against_home(
                &[Some(last.as_str()), Some(project.as_str())],
                Some(home.as_str()),
            ),
            Some(home),
        );
    }

    #[test]
    fn nothing_resolves_when_every_level_is_gone() {
        let last = missing_dir("last");
        let project = missing_dir("project");
        let home = missing_dir("home");
        assert_eq!(
            resolve_against_home(
                &[Some(last.as_str()), Some(project.as_str())],
                Some(home.as_str()),
            ),
            None,
        );
    }

    /// `addTab` writes `cmd: ''` and the mobile path normalises that, but a
    /// persisted cwd can still arrive as an empty string. It is not the
    /// filesystem root and must not be treated as a usable directory.
    #[test]
    fn an_empty_candidate_is_skipped_rather_than_used() {
        let project = real_dir("project");
        assert_eq!(
            resolve_against_home(&[Some(""), Some(project.as_str())], None),
            Some(project),
        );
    }

    #[test]
    fn absent_candidates_are_skipped() {
        let home = real_dir("home");
        assert_eq!(
            resolve_against_home(&[None, None], Some(home.as_str())),
            Some(home),
        );
    }

    /// A file at the path is not a directory a shell can start in.
    #[test]
    fn a_plain_file_is_not_a_usable_directory() {
        let dir = real_dir("file-parent");
        let file = format!("{dir}/not-a-dir");
        fs::write(&file, b"x").expect("temp file");
        let home = real_dir("home");
        assert_eq!(
            resolve_against_home(&[Some(file.as_str())], Some(home.as_str())),
            Some(home),
        );
    }
}
