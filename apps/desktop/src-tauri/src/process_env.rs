//! The variables a running program was started with, by name.
//!
//! A restored program gets the environment of a new terminal, except for the
//! variables a recipe or rule keeps, and a kept variable means the value the
//! program had, not the value this app happens to have. This app is usually
//! started from the Dock, so its own environment says nothing about what a
//! program in one of its tabs was given.
//!
//! What is read is the environment the process was started with: the kernel
//! keeps that block beside the arguments. A value the program changed after
//! it started is not seen. That is the value keeping is for, the
//! `NAME=value program` a user typed.
//!
//! Only the names asked for are ever returned. Everything else in the block
//! is skipped without being copied out.

use std::collections::BTreeMap;

/// The variables among `names` that the process `pid` was started with.
///
/// `None` when the environment cannot be read at all, which the caller must
/// treat as knowing nothing: falling back to this app's own value would put a
/// value into the record that the program never had. macOS also withholds
/// the environment of its own platform binaries, which reads as every
/// variable being unset, so those are left out the same way.
///
/// The Program Resume token is never returned, whoever asks for it: a value
/// read here can end up in `projects.json`.
pub fn initial_env(pid: u32, names: &[&str]) -> Option<BTreeMap<String, String>> {
    if pid == 0 {
        return None;
    }
    let names: Vec<&str> = names
        .iter()
        .copied()
        .filter(|name| *name != crate::program_resume::TOKEN_VAR)
        .collect();
    let names = names.as_slice();
    if names.is_empty() {
        return Some(BTreeMap::new());
    }
    let block = raw_environment(pid)?;
    let entries: Vec<&[u8]> = block.iter().map(Vec::as_slice).collect();
    Some(pick(&entries, names))
}

/// `NAME=VALUE` entries, NUL separated, keeping only `names`. An entry that
/// is not UTF-8 is skipped rather than mangled.
fn pick(block: &[&[u8]], names: &[&str]) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for entry in block {
        let Some(eq) = entry.iter().position(|b| *b == b'=') else {
            continue;
        };
        let (name, value) = (&entry[..eq], &entry[eq + 1..]);
        let Some(name) = names.iter().find(|n| n.as_bytes() == name) else {
            continue;
        };
        let Ok(value) = std::str::from_utf8(value) else {
            continue;
        };
        out.entry((*name).to_string()).or_insert_with(|| value.to_string());
    }
    out
}

/// The environment block out of a `KERN_PROCARGS2` buffer: a native `int`
/// argument count, the executable path, NUL padding, that many arguments,
/// then the environment, each NUL terminated, ending at an empty entry.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn environment_of_procargs(buf: &[u8]) -> Option<Vec<&[u8]>> {
    let count = i32::from_ne_bytes(buf.get(..4)?.try_into().ok()?);
    let count = usize::try_from(count).ok()?;
    let mut rest = &buf[4..];
    let path_end = rest.iter().position(|b| *b == 0)?;
    rest = &rest[path_end..];
    let first = rest.iter().position(|b| *b != 0)?;
    rest = &rest[first..];
    for _ in 0..count {
        let end = rest.iter().position(|b| *b == 0)?;
        rest = &rest[end + 1..];
    }
    Some(rest.split(|b| *b == 0).take_while(|entry| !entry.is_empty()).collect())
}

#[cfg(target_os = "macos")]
fn raw_environment(pid: u32) -> Option<Vec<Vec<u8>>> {
    use std::ptr::null_mut;
    let pid = libc::c_int::try_from(pid).ok()?;

    let mut argmax: libc::c_int = 0;
    let mut len = std::mem::size_of::<libc::c_int>();
    let mut mib = [libc::CTL_KERN, libc::KERN_ARGMAX];
    // SAFETY: `argmax` is a valid `c_int` and `len` holds its size.
    let ok = unsafe {
        libc::sysctl(
            mib.as_mut_ptr(),
            2,
            (&mut argmax as *mut libc::c_int).cast(),
            &mut len,
            null_mut(),
            0,
        )
    };
    if ok != 0 || argmax <= 0 {
        return None;
    }

    let mut buf = vec![0u8; usize::try_from(argmax).ok()?];
    let mut size = buf.len();
    let mut mib = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid];
    // SAFETY: `buf` is writable for `size` bytes, and the kernel writes at
    // most that many and reports how many it wrote back through `size`.
    let ok = unsafe {
        libc::sysctl(mib.as_mut_ptr(), 3, buf.as_mut_ptr().cast(), &mut size, null_mut(), 0)
    };
    if ok != 0 {
        return None;
    }
    buf.truncate(size);
    let entries = environment_of_procargs(&buf)?;
    Some(entries.into_iter().map(<[u8]>::to_vec).collect())
}

#[cfg(target_os = "linux")]
fn raw_environment(pid: u32) -> Option<Vec<Vec<u8>>> {
    let bytes = std::fs::read(format!("/proc/{pid}/environ")).ok()?;
    Some(
        bytes
            .split(|b| *b == 0)
            .filter(|entry| !entry.is_empty())
            .map(<[u8]>::to_vec)
            .collect(),
    )
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn raw_environment(_pid: u32) -> Option<Vec<Vec<u8>>> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pick_from(entries: &[&str], names: &[&str]) -> BTreeMap<String, String> {
        let block: Vec<&[u8]> = entries.iter().map(|e| e.as_bytes()).collect();
        pick(&block, names)
    }

    #[test]
    fn only_the_names_asked_for_come_out() {
        let found = pick_from(
            &["HOME=/home/someone", "NODE_ENV=production", "API_TOKEN=secret", "EMPTY="],
            &["NODE_ENV", "EMPTY", "UNSET"],
        );
        assert_eq!(
            found,
            BTreeMap::from([
                ("EMPTY".to_string(), String::new()),
                ("NODE_ENV".to_string(), "production".to_string()),
            ]),
        );
    }

    #[test]
    fn a_value_is_taken_whole_after_the_first_equals_sign() {
        let found = pick_from(&["URL=a=b=c"], &["URL"]);
        assert_eq!(found["URL"], "a=b=c");
    }

    #[test]
    fn the_environment_block_is_found_after_the_arguments() {
        let mut buf = 2i32.to_ne_bytes().to_vec();
        buf.extend_from_slice(b"/usr/bin/demo\0\0\0\0");
        buf.extend_from_slice(b"demo\0--flag\0");
        buf.extend_from_slice(b"A=1\0B=two words\0\0trailing junk\0");
        let entries = environment_of_procargs(&buf).unwrap();
        assert_eq!(entries, [b"A=1".as_slice(), b"B=two words".as_slice()]);
    }

    #[test]
    fn a_truncated_buffer_reads_as_nothing() {
        assert_eq!(environment_of_procargs(&[]), None);
        let mut buf = 5i32.to_ne_bytes().to_vec();
        buf.extend_from_slice(b"/usr/bin/demo\0\0demo\0");
        assert_eq!(environment_of_procargs(&buf), None);
        assert_eq!(environment_of_procargs(&(-1i32).to_ne_bytes()), None);
    }

    /// Held open by the test below as a process of known environment. The
    /// test binary is used rather than a system tool because macOS withholds
    /// the environment of its own platform binaries, which reads as the
    /// variable being absent.
    #[test]
    #[ignore]
    fn sleeping_helper() {
        if std::env::var_os("AT_SLEEPING_HELPER").is_some() {
            std::thread::sleep(std::time::Duration::from_secs(30));
        }
    }

    /// Against a real process started with a variable set for it, which is
    /// the case keeping exists for.
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn a_running_program_reports_what_it_was_started_with() {
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--ignored", "--exact", "process_env::tests::sleeping_helper"])
            .env("AT_SLEEPING_HELPER", "1")
            .env("AT_KEEP_THIS", "the program's own value")
            .env("AT_NOT_ASKED_FOR", "never copied")
            .env(crate::program_resume::TOKEN_VAR, "never copied either")
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        // Linux resumes the parent before the child's exec has mapped its new
        // environment, so `/proc/<pid>/environ` can read empty for a moment.
        let names = ["AT_KEEP_THIS", crate::program_resume::TOKEN_VAR];
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        let mut found = initial_env(child.id(), &names);
        while found.as_ref().is_some_and(BTreeMap::is_empty) && std::time::Instant::now() < deadline
        {
            std::thread::sleep(std::time::Duration::from_millis(10));
            found = initial_env(child.id(), &names);
        }
        child.kill().unwrap();
        let _ = child.wait();
        assert_eq!(
            found,
            Some(BTreeMap::from([(
                "AT_KEEP_THIS".to_string(),
                "the program's own value".to_string(),
            )])),
        );
    }

    #[test]
    fn a_process_that_is_gone_has_no_environment_to_read() {
        let mut child = std::process::Command::new("true").spawn().unwrap();
        let pid = child.id();
        child.wait().unwrap();
        assert_eq!(initial_env(pid, &["PATH"]), None);
        assert_eq!(initial_env(0, &["PATH"]), None);
    }
}
