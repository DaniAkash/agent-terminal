#!/usr/bin/env python3
"""Minimal OSC 7501 consumer: answers the capability probe on a PTY and logs
every Program Status report an agent emits. Reference harness for agent-terminal."""
import os, pty, sys, select, time, base64, re, signal, argparse, json

PROBE_REPLY = (b"\x1b]7501;?:states=idle,working,done,blocked,error"
               b":kinds=permission,question,auth\x1b\\")
# OSC 7501 ; <payload> (ST = ESC \  or BEL)
SEQ = re.compile(rb"\x1b\]7501;(.*?)(?:\x1b\\|\x07)", re.S)

def decode(payload: bytes):
    if payload.strip() == b"?":
        return {"_probe": True}
    rec = {}
    for pair in payload.split(b":"):
        if b"=" not in pair:
            continue
        k, _, v = pair.partition(b"=")
        k = k.strip().decode("ascii", "replace")
        v = v.strip()
        if k in ("title", "msg"):
            try:
                pad = v + b"=" * (-len(v) % 4)
                rec[k] = base64.b64decode(pad).decode("utf-8", "replace")
            except Exception:
                rec[k] = f"<undecodable {v!r}>"
        else:
            rec[k] = v.decode("ascii", "replace")
    return rec

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=float, default=60)
    ap.add_argument("--send", action="append", default=[],
                    help="text to type after startup delay, repeatable")
    ap.add_argument("--delay", type=float, default=6, help="delay before first send")
    ap.add_argument("--out", default="-")
    ap.add_argument("cmd", nargs=argparse.REMAINDER)
    a = ap.parse_args()
    cmd = a.cmd[1:] if a.cmd and a.cmd[0] == "--" else a.cmd
    if not cmd:
        sys.exit("need a command after --")

    pid, fd = pty.fork()
    if pid == 0:
        os.environ["TERM"] = "xterm-256color"
        os.environ["TERM_PROGRAM"] = "agent-terminal"
        os.environ["TERM_PROGRAM_VERSION"] = "osc7501-harness"
        os.execvp(cmd[0], cmd)

    try:
        import termios, struct, fcntl
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
    except Exception:
        pass

    buf, events, t0 = b"", [], time.time()
    sends = list(a.send)
    sent_at = t0 + a.delay
    probes = 0
    while time.time() - t0 < a.seconds:
        if sends and time.time() >= sent_at:
            os.write(fd, sends.pop(0).encode() + b"\r")
            sent_at = time.time() + 25
        r, _, _ = select.select([fd], [], [], 0.2)
        if not r:
            continue
        try:
            chunk = os.read(fd, 65536)
        except OSError:
            break
        if not chunk:
            break
        buf += chunk
        for m in SEQ.finditer(buf):
            rec = decode(m.group(1))
            if rec.get("_probe"):
                probes += 1
                os.write(fd, PROBE_REPLY)
                rec = {"_event": "PROBE -> replied"}
            events.append({"t": round(time.time() - t0, 2),
                           "raw": m.group(0).decode("latin1"), **rec})
        last = list(SEQ.finditer(buf))
        buf = buf[last[-1].end():] if last else buf[-8192:]

    os.kill(pid, signal.SIGTERM)
    time.sleep(0.3)
    try: os.kill(pid, signal.SIGKILL)
    except Exception: pass

    out = {"cmd": cmd, "probes_answered": probes,
           "report_count": len([e for e in events if "_event" not in e]),
           "events": events}
    txt = json.dumps(out, indent=2)
    if a.out == "-": print(txt)
    else:
        open(a.out, "w").write(txt); print(f"wrote {a.out}: {out['report_count']} reports, {probes} probes")

main()
