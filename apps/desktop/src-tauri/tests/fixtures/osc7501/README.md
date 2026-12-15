# OSC 7501 wire fixtures, captured live on 2026-12-15

Captured with `probe_harness.py` against the locally installed agents.
Claude Code 2.1.332, Codex 0.174.0.

## Layout

`*.json` are the harness captures as recorded, with timestamps and decoded base64.
`raw/*.osc` are the same captures reduced to the raw byte stream, sequences concatenated in
the order they arrived. The Rust tests `include_bytes!` the raw files and feed them through
the same `OscParser` the reader thread uses, so the fixtures exercise framing and parsing
together.

## Verified first-hand

| # | Bytes (escaped) | Source | Covers |
|---|---|---|---|
| 1 | `\x1b]7501;?\x07` | Claude Code | Capability probe, **BEL** terminated |
| 2 | `\x1b]7501;state=idle:app=claude-code\x07` | Claude Code | idle, BEL |
| 3 | `\x1b]7501;state=working:app=claude-code\x07` | Claude Code | working |
| 4 | `\x1b]7501;state=done:app=claude-code\x07` | Claude Code | done |
| 5 | `\x1b]7501;state=blocked:app=codex:kind=permission:id=startup/hooks\x1b\\` | Codex | blocked + kind + **nested id** + **ST** terminator |
| 6 | `\x1b]7501;state=clear:id=startup/hooks\x1b\\` | Codex | targeted clear by id |
| 7 | `\x1b]7501;state=working:app=claude-code:msg=TGlzdGluZyBhbGwgZmlsZXMgaW4gY3VycmVudCBkaXJlY3Rvcnk=\x07` | Claude Code | `msg`, padded base64, decodes to "Listing all files in current directory" |
| 8 | `\x1b]7501;state=working:app=claude-code:msg=Q291bnRpbmcgZmlsZXMgaW4gZGlyZWN0b3J5\x07` | Claude Code | `msg`, unpadded base64 |
| 9 | `\x1b]7501;state=working:app=claude-code:id=a3170343c86b73e4d:title=Q291bnQgZmlsZXMgaW4gZGlyZWN0b3J5\x07` | Claude Code | child record: **flat id** + `title` |
| 10 | `\x1b]7501;state=clear:id=a3170343c86b73e4d\x07` | Claude Code | clear a child by flat id |

Probe reply we sent, which Claude Code accepted:

```
\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\
```

## Behavioural facts that constrain the implementation

1. **The probe arrives 0.32s after spawn** and Claude Code answers it 0.03s later. The reply path must be fast and must not sit behind a bounded queue.
2. **Claude Code probes, Codex does not.** Codex emits unconditionally. A consumer that only parses after a successful probe would see nothing from Codex. Parse always.
3. **The two agents use different terminators.** Claude Code uses BEL, Codex uses `ESC \`. Both must be accepted.
4. **Codex uses the nested `id` form in the wild** (`startup/hooks`), so hierarchy is not theoretical.
5. **`state=clear` carries an `id`**, removing that record and its descendants rather than everything.
6. **Claude ids are flat, Codex ids are slash-nested.** `a3170343c86b73e4d` against `startup/hooks`. Both forms must parse.
7. **A report replaces its record wholesale.** The root re-reports `working` without its `msg` while the child is still live, so a field a record previously had can disappear.
8. **`done` carries no `msg`** in any capture.

## Not captured first-hand, documented only

`progress` did not appear in any run. It is in the spec, so its handling is spec-driven and
covered by synthetic tests only; add a fixture once an agent is seen sending it.

## Reproducing

```sh
python3 -I probe_harness.py --seconds 55 --delay 8 \
  --send "What is 17 times 23? Just the number." \
  --out claude-capture.json -- claude
```
