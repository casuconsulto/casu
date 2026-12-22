#!/usr/bin/env python3
"""panel action runner (vm side) — executes signed panel requests, fixed argv only.

contract (kb/panel-actions.md, oz 2026-12-22): each hosted panel instance
keeps a panel-actions dir beside its auth store on cloudzy:

  canonical infra.casuconsulto.click         port 8098  /srv/projects/infra
    auth store /srv/projects/casu-auth/passkeys.json
    panel-actions /srv/projects/casu-auth/panel-actions/
  preview   infra.preview.casuconsulto.click port 8095  /srv/preview/infra
    auth store /srv/preview/infra/passkeys.json
    panel-actions /srv/preview/infra/panel-actions/

the panel appends signed requests to outbox.jsonl:
  {v:1, id, action, params, created_at, expires_at, nonce, origin_host,
   signature}
signature = ed25519 over canonical json (sorted keys, compact separators,
utf-8) of the request without the signature field; public key in
panel-actions.pub in the same dir (pem spki, openssh line, or raw
base64/hex 32 bytes). this runner fetches outbox+pubkey over ssh (casu ssh
conventions, kb/ssh.md: explicit /home/hatch identity, durable hatch
known_hosts, accept-new, ProxyCommand=none, tacitus@cloud.casuconsulto.click:22),
verifies signature/expiry/schema/allowlist/origin, executes FIXED argv only
(never request-supplied strings beyond allowlisted enum params), and appends
{id, action, ok, finished_at, lines, error?} to results.jsonl on the host.

idempotent: processed ids in ~/.cache/casu/panel-actions-processed.json
(result payload cached there until the results append is delivered, so a
failed append retries delivery without re-executing). single-flight flock.
local audit jsonl beside the processed store. stdlib only.

usage: panel-action-runner.py [--once] [--dry-run] [--interval SECONDS]
       [--instance canonical|preview] [--state-dir DIR] [--repo DIR]
default is one pass (--once). --interval >0 loops. --dry-run fetches and
verifies, prints what would run, writes nothing anywhere.
"""
import argparse, base64, binascii, fcntl, hashlib, json, os, re, shlex
import subprocess, sys, time
from datetime import datetime, timezone
from pathlib import Path

# --- instances: registry infra entry (deploy-budget registry.json) ---------
SSH_TARGET = "tacitus@cloud.casuconsulto.click"
SSH_IDENTITY = "/home/hatch/.ssh/id_ed25519"      # ozmos343 key = cloudzy login
KNOWN_HOSTS = "/home/hatch/.ssh/known_hosts"      # durable, survives vm swap
INSTANCES = {
    "canonical": {
        "origin_host": "infra.casuconsulto.click", "port": 8098,
        "instance_dir": "/srv/projects/infra",
        "auth_store": "/srv/projects/casu-auth/passkeys.json",
        "panel_actions_dir": "/srv/projects/casu-auth/panel-actions",
    },
    "preview": {
        "origin_host": "infra.preview.casuconsulto.click", "port": 8095,
        "instance_dir": "/srv/preview/infra",
        "auth_store": "/srv/preview/infra/passkeys.json",
        "panel_actions_dir": "/srv/preview/infra/panel-actions",
    },
}

# --- allowlist: action -> (param schema, timeout seconds) -------------------
# param schema: name -> ("bool",) | ("enum", {values}) ; all params optional
# unless listed in REQUIRED. unknown params are refused, never passed on.
ALLOWLIST = {
    "rag-reindex":      ({"embed": ("bool",)}, 1800),
    "delegate-ingest":  ({"host": ("enum", {"cloudzy", "ec2", "both"})}, 900),
    "publish-doctor":   ({}, 900),
    "report-generate":  ({"kind": ("enum", {"infra"})}, 900),
}
REQUIRED = {"delegate-ingest": {"host"}, "report-generate": {"kind"}}
SSH_TIMEOUT = 60
MAX_LINES, MAX_LINE_CHARS = 200, 500
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$")

# --- ed25519 verify, pure python (rfc 8032 reference math) ------------------
_Q = 2**255 - 19
_L = 2**252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _Q - 2, _Q) % _Q
_I = pow(2, (_Q - 1) // 4, _Q)

def _xrecover(y):
    xx = (y * y - 1) * pow(_D * y * y + 1, _Q - 2, _Q)
    x = pow(xx, (_Q + 3) // 8, _Q)
    if (x * x - xx) % _Q != 0:
        x = (x * _I) % _Q
    if (x * x - xx) % _Q != 0:
        raise ValueError("point not on curve")
    if x % 2 != 0:
        x = _Q - x
    return x

_BY = 4 * pow(5, _Q - 2, _Q) % _Q
_B = (_xrecover(_BY), _BY)

# extended coordinates (x=X/Z, y=Y/Z, T=XY/Z) — affine scalarmult with a
# modular inverse per add is seconds-slow in pure python; extended is ms.
_D2 = 2 * _D % _Q

def _ext(P):
    x, y = P
    return (x, y, x * y % _Q, 1)

def _affine(P):
    x, y, _t, z = P
    zi = pow(z, _Q - 2, _Q)
    return (x * zi % _Q, y * zi % _Q)

def _ext_add(P, Q):
    x1, y1, t1, z1 = P; x2, y2, t2, z2 = Q
    a = (y1 - x1) * (y2 - x2) % _Q
    b = (y1 + x1) * (y2 + x2) % _Q
    c = _D2 * t1 * t2 % _Q
    d = 2 * z1 * z2 % _Q
    e, f, g, h = b - a, d - c, d + c, b + a
    return (e * f % _Q, g * h % _Q, e * h % _Q, f * g % _Q)

def _edwards(P, Q):
    return _affine(_ext_add(_ext(P), _ext(Q)))

def _scalarmult(P, e):
    result, addend = (0, 1, 0, 1), _ext(P)
    while e:
        if e & 1:
            result = _ext_add(result, addend)
        addend = _ext_add(addend, addend)
        e >>= 1
    return _affine(result)

def _decode_point(s):
    if len(s) != 32:
        raise ValueError("point must be 32 bytes")
    y = int.from_bytes(s, "little") & (2**255 - 1)
    sign = s[31] >> 7
    if y >= _Q:
        raise ValueError("non-canonical y")
    x = _xrecover(y)
    if x & 1 != sign:
        x = _Q - x
    if (-x * x + y * y - 1 - _D * x * x * y * y) % _Q != 0:
        raise ValueError("point not on curve")
    return (x, y)

def ed25519_verify(public_key, message, signature):
    """true iff signature (64 bytes) is valid for message under public_key."""
    try:
        if len(public_key) != 32 or len(signature) != 64:
            return False
        r_point = _decode_point(signature[:32])
        a_point = _decode_point(public_key)
        s = int.from_bytes(signature[32:], "little")
        if s >= _L:
            return False
        h = int.from_bytes(hashlib.sha512(
            signature[:32] + public_key + message).digest(), "little")
        return _scalarmult(_B, s) == _edwards(r_point, _scalarmult(a_point, h))
    except (ValueError, ArithmeticError):
        return False

def parse_public_key(text):
    """panel-actions.pub -> 32 raw bytes. accepts pem spki, openssh line,
    raw base64/hex, or json {public_key|pubkey|key: <any of those>}."""
    if not text:
        return None
    text = text.strip()
    if text.startswith("{"):
        try:
            obj = json.loads(text)
            for k in ("public_key", "pubkey", "key"):
                if isinstance(obj.get(k), str):
                    return parse_public_key(obj[k])
        except ValueError:
            pass
        return None
    if "BEGIN PUBLIC KEY" in text:
        b64 = "".join(l.strip() for l in text.splitlines()
                      if l.strip() and "---" not in l)
        try:
            der = base64.b64decode(b64)
        except (ValueError, binascii.Error):
            return None
        return der[-32:] if len(der) >= 32 else None
    if text.startswith("ssh-ed25519 "):
        try:
            blob = base64.b64decode(text.split()[1])
        except (ValueError, binascii.Error, IndexError):
            return None
        # openssh blob: u32 len + "ssh-ed25519" + u32 len + 32-byte key
        if len(blob) >= 4:
            n = int.from_bytes(blob[:4], "big")
            rest = blob[4 + n:]
            if len(rest) >= 4:
                m = int.from_bytes(rest[:4], "big")
                if m == 32 and len(rest) >= 4 + 32:
                    return rest[4:36]
        return None
    raw = _decode_bytes(text)
    return raw if raw is not None and len(raw) == 32 else None

def _decode_bytes(text):
    """base64 (std or urlsafe, padding optional) or hex -> bytes | None."""
    if not isinstance(text, str):
        return None
    t = text.strip()
    # hex only at exact key/signature lengths: a base64url signature is 86
    # chars and could in principle be all hex digits — never misdecode it
    if re.fullmatch(r"[0-9a-fA-F]+", t) and len(t) in (64, 128):
        try:
            return bytes.fromhex(t)
        except ValueError:
            return None
    try:
        return base64.b64decode(t + "=" * (-len(t) % 4),
                                altchars=b"-_", validate=False)
    except (ValueError, binascii.Error):
        return None

def canonical_json(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=False).encode("utf-8")

# --- request validation ------------------------------------------------------
def parse_ts(value):
    if not isinstance(value, str):
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt

def validate_request(req, instance, public_key, now=None):
    """-> error string, or None if the request may execute. pure."""
    now = now or datetime.now(timezone.utc)
    if not isinstance(req, dict):
        return "request is not an object"
    if req.get("v") != 1:
        return "unsupported v (want 1)"
    if not isinstance(req.get("id"), str) or not ID_RE.match(req["id"]):
        return "bad id"
    action = req.get("action")
    if action not in ALLOWLIST:
        return f"action not allowlisted: {action!r}"
    params = req.get("params", {})
    if not isinstance(params, dict):
        return "params is not an object"
    schema, _ = ALLOWLIST[action]
    for key in params:
        if key not in schema:
            return f"unknown param for {action}: {key!r}"
    for key in REQUIRED.get(action, set()):
        if key not in params:
            return f"missing required param for {action}: {key}"
    for key, value in params.items():
        kind = schema[key]
        if kind[0] == "bool" and not isinstance(value, bool):
            return f"param {key} must be bool"
        if kind[0] == "enum" and value not in kind[1]:
            return f"param {key} must be one of {sorted(kind[1])}"
    if req.get("origin_host") != instance["origin_host"]:
        return (f"origin_host {req.get('origin_host')!r} != "
                f"{instance['origin_host']!r}")
    if not isinstance(req.get("nonce"), str) or not req["nonce"]:
        return "bad nonce"
    created, expires = parse_ts(req.get("created_at")), parse_ts(req.get("expires_at"))
    if created is None or expires is None:
        return "bad created_at/expires_at"
    if expires <= created:
        return "expires_at not after created_at"
    if expires <= now:
        return "expired"
    if (created - now).total_seconds() > 300:
        return "created_at too far in the future"
    if public_key is None:
        return "no usable panel-actions.pub on host"
    signature = _decode_bytes(req.get("signature"))
    if signature is None or len(signature) != 64:
        return "bad signature encoding"
    signed = {k: v for k, v in req.items() if k != "signature"}
    if not ed25519_verify(public_key, canonical_json(signed), signature):
        return "signature verification failed"
    return None

def argv_for(action, params):
    """fixed argv per action; only allowlisted enum values interpolate."""
    base = ["bun", "run", "src/casu.js"]
    if action == "rag-reindex":
        argv = base + ["rag", "index"]
        if params.get("embed") is False:
            argv.append("--no-embed")
        return argv
    if action == "delegate-ingest":
        return base + ["delegate", "ingest", params["host"], "--spot"]
    if action == "publish-doctor":
        return base + ["publish-doctor"]
    return None  # report-generate composes several fixed argv, see below

# --- execution ----------------------------------------------------------------
def _clip(lines):
    return [str(l)[:MAX_LINE_CHARS] for l in lines][-MAX_LINES:]

def run_argv(argv, repo, timeout):
    """-> (ok, lines). never shell."""
    try:
        p = subprocess.run(argv, cwd=str(repo), capture_output=True,
                           text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return False, [f"timeout after {timeout}s: {' '.join(argv)}"]
    except OSError as e:
        return False, [f"spawn failed: {e}"]
    lines = (p.stdout or "").splitlines()
    if p.returncode != 0:
        lines += [f"exit {p.returncode}"] + (p.stderr or "").splitlines()[-20:]
    return p.returncode == 0, _clip(lines)

def _run_json(argv, repo, timeout):
    try:
        p = subprocess.run(argv, cwd=str(repo), capture_output=True,
                           text=True, timeout=timeout)
        return json.loads(p.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None

def _pct(value):
    try:
        return f"{round(float(value))}%"
    except (TypeError, ValueError):
        return "?%"

def compose_infra_report(repo, run_json=_run_json):
    """report-generate kind=infra: doctor + delegate status + cloudzy watch
    if available. lines, whole percentages. -> (ok, lines)."""
    base = ["bun", "run", "src/casu.js"]
    lines, ok = ["infra report"], False
    doctor = run_json(base + ["doctor", "--json"], repo, 300)
    if isinstance(doctor, dict):
        ok = True
        lines.append(f"doctor: {doctor.get('projects', '?')} projects, "
                     f"gh authed={bool((doctor.get('gh') or {}).get('authed'))}")
        for entry in doctor.get("ledger") or []:
            lines.append(f"  debt {entry.get('kind')}: {entry.get('count')} "
                         f"({_pct(entry.get('percent'))}) deadline {entry.get('deadline')}")
        rf = doctor.get("readme_freshness")
        if isinstance(rf, dict):
            lines.append(f"  readme freshness: {rf.get('fresh')}/{rf.get('checked')} "
                         f"fresh ({_pct(rf.get('fresh_percent'))})")
    else:
        lines.append("doctor: unavailable")
    delegate = run_json(base + ["delegate", "status", "--json"], repo, 300)
    if isinstance(delegate, dict) and delegate.get("hosts") is not None:
        lines.append(f"delegate: ok={bool(delegate.get('ok'))} "
                     f"hosts={len(delegate['hosts'])}")
        for h in delegate["hosts"]:
            lines.append(f"  {h.get('host')}: ok={bool(h.get('ok'))} "
                         f"divergence={h.get('divergence_count', '?')} "
                         f"({_pct(h.get('divergence_percent'))}) "
                         f"disk_free={_pct(h.get('disk_free_percent'))}")
    else:
        lines.append("delegate: unavailable")
    watch = run_json(base + ["cloudzy", "watch", "--json"], repo, 300)
    if isinstance(watch, dict) and watch.get("overall"):
        lines.append(f"cloudzy watch: overall={watch['overall']} "
                     f"tripwire={watch.get('tripwire')}")
        for s in watch.get("signals") or []:
            if s.get("level") != "ok":
                lines.append(f"  {s.get('id')} [{s.get('level')}] {s.get('detail', '')}")
        if watch.get("verdict"):
            lines.append(f"  {watch['verdict']}")
    else:
        lines.append("cloudzy watch: unavailable")
    return ok, _clip(lines)

def execute(req, repo):
    """-> (ok, lines, error|None) for a validated request."""
    action, params = req["action"], req.get("params", {})
    if action == "report-generate":
        ok, lines = compose_infra_report(repo)
        return ok, lines, None if ok else "doctor unavailable"
    argv = argv_for(action, params)
    ok, lines = run_argv(argv, repo, ALLOWLIST[action][1])
    return ok, lines, None if ok else f"{' '.join(argv)} failed"

# --- ssh transport --------------------------------------------------------------
def ssh_argv(remote_cmd):
    """casu ssh conventions (kb/ssh.md): explicit identity + durable hatch
    known_hosts + accept-new + ProxyCommand=none, batch, no config reliance."""
    return ["ssh", "-i", SSH_IDENTITY, "-o", "IdentitiesOnly=yes",
            "-o", f"UserKnownHostsFile={KNOWN_HOSTS}",
            "-o", "StrictHostKeyChecking=accept-new",
            "-o", "ProxyCommand=none", "-o", "BatchMode=yes",
            "-o", "ConnectTimeout=15", "-p", "22", SSH_TARGET, remote_cmd]

_FETCH_PY = (
    "import json,sys,pathlib;"
    "d=pathlib.Path(sys.argv[1]);"
    "read=lambda n:(d/n).read_text() if (d/n).exists() else None;"
    "print(json.dumps({'pubkey':read('panel-actions.pub'),"
    "'outbox':read('outbox.jsonl')}))"
)
_APPEND_PY = (
    "import sys,pathlib,os;"
    "d=pathlib.Path(sys.argv[1]);d.mkdir(parents=True,exist_ok=True);"
    "line=sys.stdin.read().strip();"
    "assert line and '\\n' not in line;"
    "fd=os.open(d/'results.jsonl',os.O_WRONLY|os.O_CREAT|os.O_APPEND,0o644);"
    "os.write(fd,(line+'\\n').encode());os.fsync(fd);os.close(fd)"
)

def _remote(python_code, panel_dir):
    return " ".join(shlex.quote(t) for t in
                    ["python3", "-c", python_code, panel_dir])

def fetch_instance(instance, run=subprocess.run):
    """-> (public_key_bytes|None, [raw outbox lines]) or raises RuntimeError."""
    argv = ssh_argv(_remote(_FETCH_PY, instance["panel_actions_dir"]))
    try:
        p = run(argv, capture_output=True, text=True, timeout=SSH_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise RuntimeError(f"ssh fetch failed: {e}")
    if p.returncode != 0:
        raise RuntimeError(f"ssh fetch exit {p.returncode}: "
                           f"{(p.stderr or '').strip()[-300:]}")
    try:
        payload = json.loads(p.stdout)
    except ValueError:
        raise RuntimeError("ssh fetch returned non-json")
    outbox = payload.get("outbox") or ""
    return parse_public_key(payload.get("pubkey")), \
        [l for l in outbox.splitlines() if l.strip()]

def append_result(instance, result, run=subprocess.run):
    """append one result line to results.jsonl on the host. -> bool."""
    argv = ssh_argv(_remote(_APPEND_PY, instance["panel_actions_dir"]))
    try:
        p = run(argv, input=json.dumps(result, ensure_ascii=False),
                capture_output=True, text=True, timeout=SSH_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return p.returncode == 0

# --- state: processed ids + audit ----------------------------------------------
class State:
    def __init__(self, state_dir):
        self.dir = Path(state_dir)
        self.processed_path = self.dir / "panel-actions-processed.json"
        self.audit_path = self.dir / "panel-actions-audit.jsonl"
        self.processed = {}
        if self.processed_path.exists():
            try:
                self.processed = json.loads(self.processed_path.read_text())
            except ValueError:
                self.processed = {}

    def save(self):
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.processed_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self.processed, indent=1, sort_keys=True))
        os.replace(tmp, self.processed_path)

    def audit(self, record):
        self.dir.mkdir(parents=True, exist_ok=True)
        entry = {"ts": datetime.now(timezone.utc).isoformat(),
                 "agent": "panel-action-runner", **record}
        with open(self.audit_path, "a") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

def _result(req, ok, lines, error=None):
    result = {"id": req.get("id"), "action": req.get("action"), "ok": ok,
              "finished_at": datetime.now(timezone.utc).isoformat(),
              "lines": _clip(lines)}
    if error:
        result["error"] = str(error)[:MAX_LINE_CHARS]
    return result

def process_instance(name, instance, state, repo, dry_run=False,
                     fetch=fetch_instance, append=append_result,
                     execute_fn=execute, log=print):
    """one pass over one instance. -> summary dict."""
    summary = {"instance": name, "seen": 0, "executed": 0, "refused": 0,
               "skipped": 0, "delivered": 0, "errors": []}
    # retry undelivered results first; never re-execute for delivery
    if not dry_run:
        for key, entry in list(state.processed.items()):
            if entry.get("instance") == name and not entry.get("delivered"):
                if append(instance, entry["result"]):
                    entry["delivered"] = True
                    summary["delivered"] += 1
                    state.audit({"event": "delivered", "instance": name,
                                 "id": entry["result"].get("id")})
                else:
                    summary["errors"].append(f"append retry failed: {key}")
        state.save()
    try:
        public_key, raw_lines = fetch(instance)
    except RuntimeError as e:
        summary["errors"].append(str(e))
        if not dry_run:
            state.audit({"event": "fetch-failed", "instance": name,
                         "error": str(e)})
        return summary
    for raw in raw_lines:
        summary["seen"] += 1
        try:
            req = json.loads(raw)
        except ValueError:
            req = None
        req_id = req.get("id") if isinstance(req, dict) else None
        key = req_id if isinstance(req_id, str) and ID_RE.match(req_id) \
            else "sha256:" + hashlib.sha256(raw.encode()).hexdigest()
        if key in state.processed:
            summary["skipped"] += 1
            continue
        if req is None:
            error = "outbox line is not json"
        else:
            error = validate_request(req, instance, public_key)
        if dry_run:
            if error:
                summary["refused"] += 1
                log(f"[{name}] would refuse {req_id}: {error}")
            else:
                summary["executed"] += 1
                argv = argv_for(req["action"], req.get("params", {}))
                log(f"[{name}] would execute {req_id} {req['action']}: "
                    f"{' '.join(argv) if argv else 'compose infra report'}")
            continue
        if error:
            summary["refused"] += 1
            ok, lines, err = False, [f"refused: {error}"], error
        else:
            ok, lines, err = execute_fn(req, repo)
            summary["executed"] += 1
        result = _result(req if isinstance(req, dict) else {"id": None},
                         ok, lines, err)
        entry = {"instance": name, "action": result["action"], "ok": ok,
                 "finished_at": result["finished_at"], "result": result,
                 "delivered": False}
        state.processed[key] = entry
        state.save()  # before append: crash here retries delivery, not work
        state.audit({"event": "refused" if error else "executed",
                     "instance": name, "id": result["id"],
                     "action": result["action"], "ok": ok, "error": err})
        if isinstance(req, dict) and isinstance(req_id, str):
            if append(instance, result):
                entry["delivered"] = True
                summary["delivered"] += 1
                state.save()
            else:
                summary["errors"].append(f"append failed: {req_id}")
        else:
            entry["delivered"] = True  # nothing correlatable to deliver
            state.save()
    return summary

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--once", action="store_true",
                    help="single pass (the default)")
    ap.add_argument("--dry-run", action="store_true",
                    help="fetch+verify only, write nothing")
    ap.add_argument("--interval", type=int, default=0,
                    help="loop every N seconds instead of one pass")
    ap.add_argument("--instance", choices=sorted(INSTANCES),
                    help="only this instance")
    ap.add_argument("--state-dir",
                    # pinned to hatch: agent runs as root and /root does
                    # not survive vm replacement (kb/ssh.md known_hosts lesson)
                    default=os.environ.get(
                        "CASU_PANEL_ACTIONS_STATE_DIR",
                        "/home/hatch/.cache/casu"))
    ap.add_argument("--repo", default=str(Path(__file__).resolve().parent.parent))
    args = ap.parse_args(argv)
    state_dir = Path(args.state_dir)
    state_dir.mkdir(parents=True, exist_ok=True)
    lock_f = open(state_dir / "panel-actions.lock", "w")
    try:
        fcntl.flock(lock_f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("panel-action-runner: already running, skipping")
        return 0
    names = [args.instance] if args.instance else sorted(INSTANCES)
    while True:
        state = State(state_dir)
        for name in names:
            s = process_instance(name, INSTANCES[name], state,
                                 Path(args.repo), dry_run=args.dry_run)
            print(f"[{name}] seen={s['seen']} executed={s['executed']} "
                  f"refused={s['refused']} skipped={s['skipped']} "
                  f"delivered={s['delivered']} errors={s['errors']}")
        if not args.interval:
            return 0
        time.sleep(args.interval)

if __name__ == "__main__":
    sys.exit(main())
