//! Claude Code agent profile.
//!
//! No hooks: Claude Code reports its own state over OSC 7501, which carries
//! strictly more than the lifecycle hooks did. The OSC title signature stays as
//! a corrector for builds that predate the protocol.

use super::{is_braille, AgentProfile, FlagPolicy, OscState, OscView, ResumeRecipe, SessionSource};

/// Claude's OSC signature (reference: herdr `src/detect/manifests/claude.toml`,
/// facts re-implemented fresh):
/// - a Braille-prefixed title is the animated spinner → Working,
/// - OSC 9 progress `4;0;` is Claude's explicit idle marker → Idle,
/// - anything else → no opinion.
///
/// Both positive signals are absent from Claude 2.x, which emits no OSC 9 and
/// whose title carries the session's name behind a status glyph (`✳` when
/// settled, geometric spinner frames like `◐` while working, not Braille). A
/// title therefore carries no reliable liveness information, so this returns None rather than
/// inferring Idle from it. Inferring Idle made the fused state machine stale
/// every hook-reported Working back to Idle after OSC_STALE, which suppressed
/// the in-progress badge for every Claude tab. The two positive branches stay
/// so the detector self-heals if either signal returns.
///
/// Claude does not surface "blocked" via the OSC title; that comes from its OSC
/// 7501 report.
fn state_from_osc(view: &OscView) -> Option<OscState> {
    let first = view.title.trim_start().chars().next();
    if first.is_some_and(is_braille) {
        return Some(OscState::Working);
    }
    if view.progress.starts_with("4;0;") {
        return Some(OscState::Idle);
    }
    None
}


/// Every flag `claude --help` offers that a resumed session may be started
/// with, and what happens to it.
///
/// `Drop` is for the flags that pick a conversation: the template supplies one
/// and a second opinion about which session to open would either collide with
/// it or fork it. The flags that create something for the session to live in
/// are dropped for the same reason, since whatever they created is still there.
///
/// A flag that is in neither list refuses the resume. `--print` and `-p` are
/// the ones to notice: a one-shot run has no conversation to come back to, so
/// the tab comes back as a plain shell rather than as a command that would run
/// itself again and exit.
static FLAGS: &[(&str, FlagPolicy)] = &[
    // The session the template is about to supply.
    ("--continue", FlagPolicy::Drop),
    ("-c", FlagPolicy::Drop),
    ("--resume", FlagPolicy::Drop),
    ("-r", FlagPolicy::Drop),
    ("--session-id", FlagPolicy::Drop),
    ("--fork-session", FlagPolicy::Drop),
    // One-time startup work whose result outlived the process.
    ("--file", FlagPolicy::Drop),
    ("--from-pr", FlagPolicy::Drop),
    ("--worktree", FlagPolicy::Drop),
    ("-w", FlagPolicy::Drop),
    ("--teleport", FlagPolicy::Drop),
    ("--tmux", FlagPolicy::Drop),
    // Everything else about how the session was configured.
    ("--add-dir", FlagPolicy::Keep),
    ("--agent", FlagPolicy::Keep),
    ("--agents", FlagPolicy::Keep),
    ("--allow-dangerously-skip-permissions", FlagPolicy::Keep),
    ("--allowed-tools", FlagPolicy::Keep),
    ("--allowedTools", FlagPolicy::Keep),
    ("--append-system-prompt", FlagPolicy::Keep),
    ("--autocompact", FlagPolicy::Keep),
    ("--ax-screen-reader", FlagPolicy::Keep),
    ("--bare", FlagPolicy::Keep),
    ("--betas", FlagPolicy::Keep),
    ("--brief", FlagPolicy::Keep),
    ("--chrome", FlagPolicy::Keep),
    ("--dangerously-skip-permissions", FlagPolicy::Keep),
    ("--debug", FlagPolicy::Keep),
    ("--debug-file", FlagPolicy::Keep),
    ("--disable-slash-commands", FlagPolicy::Keep),
    ("--disallowed-tools", FlagPolicy::Keep),
    ("--disallowedTools", FlagPolicy::Keep),
    ("--effort", FlagPolicy::Keep),
    ("--exclude-dynamic-system-prompt-sections", FlagPolicy::Keep),
    ("--fallback-model", FlagPolicy::Keep),
    ("--ide", FlagPolicy::Keep),
    ("--mcp-config", FlagPolicy::Keep),
    ("--model", FlagPolicy::Keep),
    ("--name", FlagPolicy::Keep),
    ("--no-chrome", FlagPolicy::Keep),
    ("--permission-mode", FlagPolicy::Keep),
    ("--plugin-dir", FlagPolicy::Keep),
    ("--plugin-url", FlagPolicy::Keep),
    ("--prompt-suggestions", FlagPolicy::Keep),
    ("--remote-control", FlagPolicy::Keep),
    ("--remote-control-session-name-prefix", FlagPolicy::Keep),
    ("--restricted", FlagPolicy::Keep),
    ("--safe-mode", FlagPolicy::Keep),
    ("--setting-sources", FlagPolicy::Keep),
    ("--settings", FlagPolicy::Keep),
    ("--strict-mcp-config", FlagPolicy::Keep),
    ("--system-prompt", FlagPolicy::Keep),
    ("--system-prompt-snapshot", FlagPolicy::Keep),
    ("--tools", FlagPolicy::Keep),
    ("--verbose", FlagPolicy::Keep),
    ("-d", FlagPolicy::Keep),
    ("-n", FlagPolicy::Keep),
];

/// Every command `claude --help` lists, each of which runs as a `claude`
/// process and so is seen by the scan exactly like a session is.
///
/// None of them is a conversation. Most are a one-shot tool run that has
/// already finished by the time anything would resume it, and the ones that
/// manage a background session (`attach`, `logs`, `stop`, `rm`, `respawn`)
/// name a session that `--resume` would reopen in the wrong place. Rebuilding
/// any of them as `claude --resume <id>` would silently turn an install check
/// or a plugin listing into an agent with the project's history loaded.
///
/// Aliases are listed beside the names they alias, because the scan sees the
/// word the user typed and nothing expands it on the way.
static EXCEPT: &[&str] = &[
    "agents",
    "attach",
    "auth",
    "auto-mode",
    "doctor",
    "gateway",
    "import",
    "install",
    "kill",
    "logs",
    "mcp",
    "plugin",
    "plugins",
    "purge",
    "respawn",
    "rm",
    "setup-token",
    "stop",
    "ultrareview",
    "update",
    "upgrade",
];

pub static PROFILE: AgentProfile = AgentProfile {
    id: "claude-code",
    display_name: "Claude Code",
    process_names: &["claude"],
    runtime_wrapped: false,
    hook: None,
    osc: Some(state_from_osc),
    resume: Some(ResumeRecipe {
        template: &["claude", "--resume", "SESSION"],
        flags: FLAGS,
        except: EXCEPT,
        env_keep: &["CLAUDE_CONFIG_DIR"],
        session: SessionSource::ClaudeProjectDir,
    }),
    interrupt_ends_turn: true,
};

#[cfg(test)]
mod tests {
    use super::state_from_osc;
    use crate::agents::{OscState, OscView};

    fn view<'a>(title: &'a str, progress: &'a str) -> OscView<'a> {
        OscView { title, progress }
    }

    #[test]
    fn braille_title_is_working() {
        // U+2802 Braille glyph prefix, as Claude paints while working.
        assert_eq!(state_from_osc(&view("\u{2802} Claude", "")), Some(OscState::Working));
    }

    #[test]
    fn progress_marker_is_idle() {
        assert_eq!(state_from_osc(&view("", "4;0;")), Some(OscState::Idle));
    }

    #[test]
    fn settled_title_yields_no_opinion() {
        // A settled Claude 2.x title (U+2733, not Braille) says nothing about
        // liveness. Reading Idle out of it vetoed the hook channel's Working
        // state and hid the in-progress badge outright.
        assert_eq!(state_from_osc(&view("\u{2733} Claude Code", "")), None);
        assert_eq!(state_from_osc(&view("~/project", "")), None);
    }

    #[test]
    fn empty_signals_are_unknown() {
        assert_eq!(state_from_osc(&view("", "")), None);
    }
}
