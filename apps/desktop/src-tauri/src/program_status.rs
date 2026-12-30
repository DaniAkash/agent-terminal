//! OSC 7501 Program Status: the payload parser and the capability probe.
//!
//! The agent reports its own lifecycle on the stream the terminal already owns:
//! `ESC ] 7501 ; state=working:app=claude-code:msg=<base64> ST`. OSC framing and
//! both terminators (BEL and `ESC \`) are already handled by
//! [`crate::mod_engine::osc_parser`], so everything here operates on the
//! argument string after `7501;`.
//!
//! Pinned to spec revision 0.4. Claude Code probes for support before it starts
//! reporting; Codex reports unconditionally, so parsing is never gated on a
//! probe having been answered.

use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig};
use base64::engine::DecodePaddingMode;
use base64::Engine;

/// Agents have been observed sending both padded and unpadded base64 for the
/// same field, so neither form can be rejected.
const B64: GeneralPurpose = GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent),
);

/// Reply to the capability probe. Advertises every state and kind this
/// implementation renders; claiming one it does not act on would make the agent
/// stop looking for another channel.
pub const PROBE_REPLY: &str =
    "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";

const PROBE_BEL: &[u8] = b"\x1b]7501;?\x07";
const PROBE_ST: &[u8] = b"\x1b]7501;?\x1b\\";
/// Bytes of the previous chunk a probe scan must keep to still match a probe
/// split across a read boundary.
const PROBE_CARRY: usize = PROBE_ST.len() - 1;

const MAX_SEQUENCE: usize = 4096;
const MAX_KEY: usize = 16;
const MAX_ID: usize = 128;
const MAX_ID_SEGMENT: usize = 32;
const MAX_ID_DEPTH: usize = 8;
const MAX_APP: usize = 32;
pub(crate) const MAX_TITLE: usize = 192;
const MAX_MSG: usize = 2048;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PsState {
    Idle,
    Working,
    Done,
    Blocked,
    Error,
    Clear,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PsKind {
    Permission,
    Question,
    Auth,
}

impl PsKind {
    /// Wire name, shared by the notification payload and its signature so
    /// the two can never disagree.
    pub fn slug(self) -> &'static str {
        match self {
            Self::Permission => "permission",
            Self::Question => "question",
            Self::Auth => "auth",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PsReport {
    pub state: PsState,
    /// Slash-nested record path. Absent means the root record for the tab.
    pub id: Option<String>,
    pub kind: Option<PsKind>,
    pub app: Option<String>,
    pub title: Option<String>,
    pub msg: Option<String>,
    pub progress: Option<u8>,
}

/// True when the argument is the bare capability probe (`ESC ] 7501 ; ? ST`).
pub fn is_probe(arg: &str) -> bool {
    arg.trim() == "?"
}

/// Parses one OSC 7501 argument into a report.
///
/// Returns `None` for anything that must not be applied. A partially applied
/// report is worse than a dropped one here, because a report replaces its
/// record wholesale: applying one whose `id` or `msg` could not be trusted
/// would clobber good state with bad.
pub fn parse_report(arg: &str) -> Option<PsReport> {
    if arg.len() > MAX_SEQUENCE {
        return None;
    }

    let mut state: Option<PsState> = None;
    let mut id: Option<String> = None;
    let mut kind: Option<PsKind> = None;
    let mut app: Option<String> = None;
    let mut title: Option<String> = None;
    let mut msg: Option<String> = None;
    let mut progress: Option<u8> = None;

    for pair in arg.split(':') {
        let Some((key, value)) = pair.split_once('=') else { continue };
        let key = key.trim();
        let value = value.trim();
        if key.len() > MAX_KEY {
            continue;
        }
        match key {
            "state" => match value {
                "idle" => state = Some(PsState::Idle),
                "working" => state = Some(PsState::Working),
                "done" => state = Some(PsState::Done),
                "blocked" => state = Some(PsState::Blocked),
                "error" => state = Some(PsState::Error),
                "clear" => state = Some(PsState::Clear),
                // An unrecognised state voids the whole report: there is no
                // safe way to guess what the agent meant.
                _ => return None,
            },
            "id" => {
                if value.is_empty() {
                    id = None;
                } else {
                    if !valid_id(value) {
                        return None;
                    }
                    id = Some(value.to_string());
                }
            }
            "kind" => match value {
                "permission" => kind = Some(PsKind::Permission),
                "question" => kind = Some(PsKind::Question),
                "auth" => kind = Some(PsKind::Auth),
                _ => kind = None,
            },
            "app" => app = if valid_app(value) { Some(value.to_string()) } else { None },
            "title" => title = Some(decode_text(value, MAX_TITLE)?),
            "msg" => msg = Some(decode_text(value, MAX_MSG)?),
            "progress" => progress = value.parse::<u8>().ok().filter(|p| *p <= 100),
            _ => {}
        }
    }

    Some(PsReport { state: state?, id, kind, app, title, msg, progress })
}

/// Scans a raw PTY chunk for the capability probe, carrying enough of the
/// previous chunk's tail that a probe split across a read boundary still
/// matches. Updates `carry` in place.
///
/// Reports at most one probe per chunk, which is all an agent sends.
pub fn scan_probe(chunk: &[u8], carry: &mut Vec<u8>) -> bool {
    let mut found = contains_probe(chunk);

    if !carry.is_empty() {
        let head = &chunk[..chunk.len().min(PROBE_CARRY)];
        let mut window = [0u8; 2 * PROBE_CARRY];
        let n = carry.len();
        window[..n].copy_from_slice(carry);
        window[n..n + head.len()].copy_from_slice(head);
        found |= contains_probe(&window[..n + head.len()]);
    }

    let keep = chunk.len().min(PROBE_CARRY);
    carry.extend_from_slice(&chunk[chunk.len() - keep..]);
    if carry.len() > PROBE_CARRY {
        let excess = carry.len() - PROBE_CARRY;
        carry.drain(..excess);
    }

    found
}

fn contains_probe(data: &[u8]) -> bool {
    data.windows(PROBE_BEL.len()).any(|w| w == PROBE_BEL)
        || data.windows(PROBE_ST.len()).any(|w| w == PROBE_ST)
}

/// The spec's `app` alphabet, `[A-Za-z0-9_.+-]{1,32}`.
///
/// Enforced rather than length-checked because a reported `app` becomes the
/// tab's agent id when nothing else has claimed it, and that id is rendered as
/// a name and carried into a notification subtitle.
fn valid_app(app: &str) -> bool {
    !app.is_empty()
        && app.len() <= MAX_APP
        && app.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'+' | b'-'))
}

fn valid_id(id: &str) -> bool {
    if id.len() > MAX_ID {
        return false;
    }
    let mut depth = 0;
    for segment in id.split('/') {
        if segment.is_empty() || segment.len() > MAX_ID_SEGMENT {
            return false;
        }
        depth += 1;
        if depth > MAX_ID_DEPTH {
            return false;
        }
    }
    true
}

/// Decodes a base64 field. `None` on anything the agent should not have sent:
/// undecodable base64, non-UTF-8 bytes, an over-long value, or any control
/// character, which would otherwise be painted straight back into the terminal.
fn decode_text(value: &str, max: usize) -> Option<String> {
    let bytes = B64.decode(value).ok()?;
    if bytes.len() > max {
        return None;
    }
    let text = String::from_utf8(bytes).ok()?;
    if text.chars().any(is_control_char) {
        return None;
    }
    Some(text)
}

fn is_control_char(c: char) -> bool {
    matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}'..='\u{9f}')
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mod_engine::osc_parser::OscParser;

    const CLAUDE_CAPTURE: &[u8] = include_bytes!("../tests/fixtures/osc7501/raw/claude-capture.osc");
    const CLAUDE_MSG: &[u8] = include_bytes!("../tests/fixtures/osc7501/raw/claude-msg.osc");
    const CLAUDE_SUBAGENT: &[u8] =
        include_bytes!("../tests/fixtures/osc7501/raw/claude-subagent.osc");
    const CODEX_CAPTURE: &[u8] = include_bytes!("../tests/fixtures/osc7501/raw/codex-capture.osc");

    /// Frames a captured byte stream exactly as the reader thread does and
    /// returns the OSC 7501 arguments in order.
    fn args(stream: &[u8]) -> Vec<String> {
        let mut parser = OscParser::new();
        parser
            .feed(stream)
            .into_iter()
            .filter(|s| s.code == 7501)
            .map(|s| s.arg)
            .collect()
    }

    fn reports(stream: &[u8]) -> Vec<PsReport> {
        args(stream).iter().filter_map(|a| parse_report(a)).collect()
    }

    // ── Captured traffic, byte for byte ──────────────────────────────────────

    #[test]
    fn claude_capture_parses_bel_terminated_lifecycle() {
        let a = args(CLAUDE_CAPTURE);
        assert_eq!(a.len(), 4, "probe plus three reports");
        assert!(is_probe(&a[0]));
        assert!(parse_report(&a[0]).is_none(), "the probe is not a report");

        let r = reports(CLAUDE_CAPTURE);
        let states: Vec<PsState> = r.iter().map(|x| x.state).collect();
        assert_eq!(states, vec![PsState::Idle, PsState::Working, PsState::Done]);
        assert!(r.iter().all(|x| x.app.as_deref() == Some("claude-code")));
        assert!(r.iter().all(|x| x.id.is_none()), "root reports carry no id");
        assert!(r[2].msg.is_none(), "done carries no msg");
    }

    #[test]
    fn claude_capture_decodes_base64_msg() {
        let r = reports(CLAUDE_MSG);
        assert_eq!(r.len(), 4);
        assert_eq!(r[2].state, PsState::Working);
        assert_eq!(r[2].msg.as_deref(), Some("Listing all files in current directory"));
        assert_eq!(r[3].state, PsState::Done);
        assert!(r[3].msg.is_none());
    }

    #[test]
    fn claude_subagent_capture_carries_a_flat_child_id() {
        let r = reports(CLAUDE_SUBAGENT);
        assert_eq!(r.len(), 7);
        assert_eq!(r[2].msg.as_deref(), Some("Counting files in directory"));

        let child = &r[3];
        assert_eq!(child.id.as_deref(), Some("a3170343c86b73e4d"));
        assert_eq!(child.title.as_deref(), Some("Count files in directory"));

        // The root re-reports working without its msg: a report replaces its
        // record wholesale, so the field is genuinely absent.
        assert_eq!(r[4].state, PsState::Working);
        assert!(r[4].msg.is_none());

        assert_eq!(r[5].state, PsState::Clear);
        assert_eq!(r[5].id.as_deref(), Some("a3170343c86b73e4d"));
        assert_eq!(r[6].state, PsState::Done);
    }

    #[test]
    fn codex_capture_parses_st_terminated_blocked_with_nested_id() {
        let r = reports(CODEX_CAPTURE);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].state, PsState::Blocked);
        assert_eq!(r[0].kind, Some(PsKind::Permission));
        assert_eq!(r[0].app.as_deref(), Some("codex"));
        assert_eq!(r[0].id.as_deref(), Some("startup/hooks"));
        assert_eq!(r[1].state, PsState::Clear);
        assert_eq!(r[1].id.as_deref(), Some("startup/hooks"));
    }

    #[test]
    fn base64_cannot_smuggle_a_semicolon_past_the_framing() {
        // osc_parser splits code from argument on the first `;` only, which is
        // safe precisely because base64 has no `;` in its alphabet.
        let encoded = B64.encode("a;b");
        assert!(!encoded.contains(';'));
        let stream = format!("\x1b]7501;state=working:msg={encoded}\x07");
        let r = reports(stream.as_bytes());
        assert_eq!(r[0].msg.as_deref(), Some("a;b"));
    }

    // ── Parse rules ──────────────────────────────────────────────────────────

    #[test]
    fn malformed_pair_is_skipped_and_the_rest_applies() {
        let r = parse_report("state=working:garbage:app=claude-code").unwrap();
        assert_eq!(r.state, PsState::Working);
        assert_eq!(r.app.as_deref(), Some("claude-code"));
    }

    #[test]
    fn unknown_keys_are_ignored() {
        let r = parse_report("state=idle:future=whatever:app=codex").unwrap();
        assert_eq!(r.state, PsState::Idle);
        assert_eq!(r.app.as_deref(), Some("codex"));
    }

    #[test]
    fn repeated_key_takes_its_last_value() {
        let r = parse_report("state=idle:state=working").unwrap();
        assert_eq!(r.state, PsState::Working);
        let r = parse_report("app=one:app=two:state=idle").unwrap();
        assert_eq!(r.app.as_deref(), Some("two"));
    }

    #[test]
    fn unrecognised_state_voids_the_whole_report() {
        assert!(parse_report("state=pondering:app=claude-code").is_none());
    }

    #[test]
    fn missing_state_voids_the_whole_report() {
        assert!(parse_report("app=claude-code:msg=aGk=").is_none());
        assert!(parse_report("").is_none());
    }

    #[test]
    fn kind_slugs_are_the_spec_words() {
        assert_eq!(PsKind::Permission.slug(), "permission");
        assert_eq!(PsKind::Question.slug(), "question");
        assert_eq!(PsKind::Auth.slug(), "auth");
    }

    #[test]
    fn unrecognised_kind_drops_only_the_kind() {
        let r = parse_report("state=blocked:kind=mystery").unwrap();
        assert_eq!(r.state, PsState::Blocked);
        assert!(r.kind.is_none());
    }

    #[test]
    fn empty_id_reads_as_the_root_record() {
        let r = parse_report("state=clear:id=").unwrap();
        assert!(r.id.is_none());
    }

    #[test]
    fn progress_outside_the_range_is_dropped() {
        assert_eq!(parse_report("state=working:progress=40").unwrap().progress, Some(40));
        assert_eq!(parse_report("state=working:progress=0").unwrap().progress, Some(0));
        assert_eq!(parse_report("state=working:progress=100").unwrap().progress, Some(100));
        assert!(parse_report("state=working:progress=101").unwrap().progress.is_none());
        assert!(parse_report("state=working:progress=-1").unwrap().progress.is_none());
        assert!(parse_report("state=working:progress=soon").unwrap().progress.is_none());
    }

    // ── Rejections ───────────────────────────────────────────────────────────

    #[test]
    fn undecodable_base64_voids_the_whole_report() {
        assert!(parse_report("state=working:msg=not valid base64!!").is_none());
    }

    #[test]
    fn control_characters_in_decoded_text_void_the_whole_report() {
        for raw in ["hi\u{1b}[31m", "hi\u{0}", "hi\u{7f}", "hi\u{9f}"] {
            let arg = format!("state=working:msg={}", B64.encode(raw));
            assert!(parse_report(&arg).is_none(), "must reject {raw:?}");
        }
        // A tab or newline is still a control character under the spec.
        let arg = format!("state=working:msg={}", B64.encode("one\ntwo"));
        assert!(parse_report(&arg).is_none());
    }

    #[test]
    fn non_utf8_decoded_bytes_void_the_whole_report() {
        let arg = format!("state=working:msg={}", B64.encode([0xff, 0xfe]));
        assert!(parse_report(&arg).is_none());
    }

    // ── Limits ───────────────────────────────────────────────────────────────

    #[test]
    fn oversized_sequence_is_rejected() {
        let arg = format!("state=working:app=claude-code:pad={}", "x".repeat(MAX_SEQUENCE));
        assert!(parse_report(&arg).is_none());
    }

    #[test]
    fn oversized_key_is_skipped_not_fatal() {
        let long_key = "k".repeat(MAX_KEY + 1);
        let r = parse_report(&format!("state=working:{long_key}=v")).unwrap();
        assert_eq!(r.state, PsState::Working);
    }

    #[test]
    fn id_limits_void_the_whole_report() {
        // An id that cannot be trusted must not be dropped to None, or the
        // report would silently overwrite the root record instead.
        let too_long = format!("state=working:id={}", "a".repeat(MAX_ID + 1));
        assert!(parse_report(&too_long).is_none());

        let long_segment = format!("state=working:id=root/{}", "a".repeat(MAX_ID_SEGMENT + 1));
        assert!(parse_report(&long_segment).is_none());

        let too_deep = format!("state=working:id={}", vec!["a"; MAX_ID_DEPTH + 1].join("/"));
        assert!(parse_report(&too_deep).is_none());

        let empty_segment = "state=working:id=root//leaf";
        assert!(parse_report(empty_segment).is_none());
    }

    #[test]
    fn id_at_the_limits_is_accepted() {
        let max_depth = vec!["a"; MAX_ID_DEPTH].join("/");
        let r = parse_report(&format!("state=working:id={max_depth}")).unwrap();
        assert_eq!(r.id.as_deref(), Some(max_depth.as_str()));

        let max_segment = "a".repeat(MAX_ID_SEGMENT);
        let r = parse_report(&format!("state=working:id={max_segment}")).unwrap();
        assert_eq!(r.id.as_deref(), Some(max_segment.as_str()));
    }

    #[test]
    fn oversized_app_is_dropped_but_the_state_still_applies() {
        let arg = format!("state=working:app={}", "a".repeat(MAX_APP + 1));
        let r = parse_report(&arg).unwrap();
        assert_eq!(r.state, PsState::Working);
        assert!(r.app.is_none());
    }

    #[test]
    fn app_outside_the_spec_alphabet_is_dropped() {
        for app in ["claude code", "claude/code", "../etc", "cláude", "<b>cc</b>", "cc\u{7}"] {
            let r = parse_report(&format!("state=working:app={app}")).unwrap();
            assert_eq!(r.state, PsState::Working, "{app}: the state still applies");
            assert!(r.app.is_none(), "{app} is not a spec-shaped app");
        }
    }

    #[test]
    fn app_across_the_whole_spec_alphabet_is_kept() {
        for app in ["claude-code", "codex", "qwen_code", "copilot.cli", "c++", "Crush", "a"] {
            let r = parse_report(&format!("state=working:app={app}")).unwrap();
            assert_eq!(r.app.as_deref(), Some(app));
        }
        let max = "a".repeat(MAX_APP);
        let r = parse_report(&format!("state=idle:app={max}")).unwrap();
        assert_eq!(r.app.as_deref(), Some(max.as_str()));
    }

    #[test]
    fn oversized_decoded_text_voids_the_whole_report() {
        let long_title = format!("state=working:title={}", B64.encode("t".repeat(MAX_TITLE + 1)));
        assert!(parse_report(&long_title).is_none());

        let long_msg = format!("state=working:msg={}", B64.encode("m".repeat(MAX_MSG + 1)));
        assert!(parse_report(&long_msg).is_none());

        let at_cap = format!("state=working:title={}", B64.encode("t".repeat(MAX_TITLE)));
        assert!(parse_report(&at_cap).is_some());
    }

    #[test]
    fn unpadded_base64_is_accepted() {
        let padded = "TGlzdGluZyBhbGwgZmlsZXMgaW4gY3VycmVudCBkaXJlY3Rvcnk=";
        let unpadded = padded.trim_end_matches('=');
        let r = parse_report(&format!("state=working:msg={unpadded}")).unwrap();
        assert_eq!(r.msg.as_deref(), Some("Listing all files in current directory"));
    }

    // ── Probe ────────────────────────────────────────────────────────────────

    #[test]
    fn probe_is_recognised_and_is_not_a_report() {
        assert!(is_probe("?"));
        assert!(is_probe(" ? "));
        assert!(!is_probe("state=idle"));
        assert!(!is_probe("?:states=idle,working"));
    }

    #[test]
    fn probe_reply_is_a_well_formed_sequence() {
        let mut parser = OscParser::new();
        let seqs = parser.feed(PROBE_REPLY.as_bytes());
        assert_eq!(seqs.len(), 1);
        assert_eq!(seqs[0].code, 7501);
        assert!(seqs[0].arg.starts_with("?:states="));
    }

    #[test]
    fn scan_probe_matches_both_terminators_in_one_chunk() {
        let mut carry = Vec::new();
        assert!(scan_probe(b"noise\x1b]7501;?\x07more", &mut carry));
        let mut carry = Vec::new();
        assert!(scan_probe(b"noise\x1b]7501;?\x1b\\more", &mut carry));
    }

    #[test]
    fn scan_probe_ignores_ordinary_output_and_reports() {
        let mut carry = Vec::new();
        assert!(!scan_probe(CODEX_CAPTURE, &mut carry));
        let mut carry = Vec::new();
        assert!(!scan_probe(b"\x1b]7501;state=idle:app=claude-code\x07", &mut carry));
        let mut carry = Vec::new();
        assert!(!scan_probe(b"\x1b]7;file://host/tmp\x07", &mut carry));
    }

    #[test]
    fn scan_probe_matches_across_a_chunk_boundary() {
        let probe = b"\x1b]7501;?\x07";
        for split in 1..probe.len() {
            let mut carry = Vec::new();
            assert!(!scan_probe(&probe[..split], &mut carry), "split at {split}");
            assert!(scan_probe(&probe[split..], &mut carry), "split at {split}");
        }
    }

    #[test]
    fn scan_probe_matches_when_delivered_one_byte_at_a_time() {
        let stream = b"junk\x1b]7501;?\x1b\\junk";
        let mut carry = Vec::new();
        let mut found = false;
        for byte in stream {
            found |= scan_probe(&[*byte], &mut carry);
        }
        assert!(found);
        assert!(carry.len() <= PROBE_CARRY);
    }

    #[test]
    fn scan_probe_finds_the_probe_in_the_claude_capture() {
        let mut carry = Vec::new();
        assert!(scan_probe(CLAUDE_CAPTURE, &mut carry));
    }
}
