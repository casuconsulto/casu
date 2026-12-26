#!/usr/bin/env python3
"""authenticated public gate for the 343-harness shell.

oz 2026-12-20: harness.casuconsulto.click, passkey thing too.
the harness itself stays loopback-only (127.0.0.1:8085); this gate is
the only public surface. auth is the infra panel pattern reused, not
reinvented: Auth from preview-server.py (passcode sha256 hash +
passkey webauthn rp harness.casuconsulto.click (per-host rp, oz 2026-12-22), attestation none, stdlib
verify, enrollment only from a session, hmac session cookie 24h).
passcode is the enrollment bootstrap + fallback; passkey is the
daily login once oz enrolls from phone/lenovo.

exposure is an allowlist, fail-closed: shell + views api + the
kernel read/command/approve surfaces the chat view needs. inference
(/v1/*), usage/quota/provider/sessions/files, kernel health/recover,
and the slice-4 operator surfaces (registry/promotions/candidates/
deploy) are never proxied, authenticated or not — promotion stays
operator-token territory server-side, never browser-reachable.
operator token lives in this service's env
(HARNESS_OPERATOR_TOKEN) and is injected server-side on every
authenticated allowlisted proxied request (client authorization
stripped first), so a passkey-authenticated oz never types it;
it never reaches the browser, a url, or a bundle. client
cookies/forwarding headers never reach upstream.

one-box wave4 (2026-12-25): socket-activated on ec2, idle exit
after 10m with no active request (an open sse stream counts as
active the whole time) — the gate is a K tenant, not always-on;
that demotion is the 8mb that brings the A bucket to 205.
upstream on ec2 is the harness-tunnel port to cloudzy harness.
"""
import argparse, http.client, importlib.util, json, os, re, socket
import threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qs

_spec = importlib.util.spec_from_file_location(
    "preview_server", Path(__file__).with_name("preview-server.py"))
_ps = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_ps)
Auth = _ps.Auth

UPSTREAM = ("127.0.0.1", 8085)

# authenticated allowlist: (method-set or None=all, regex on path)
ALLOW = [
    ({"GET", "HEAD"}, re.compile(r"^/views(/.*)?$")),
    (None, re.compile(r"^/api/views(/.*)?$")),
    ({"GET", "HEAD"}, re.compile(r"^/api/events(/stream)?$")),
    (None, re.compile(r"^/api/tasks(/.*)?$")),
    (None, re.compile(r"^/api/runs(/.*)?$")),
    (None, re.compile(r"^/api/approvals(/.*)?$")),
    (None, re.compile(r"^/api/grants(/.*)?$")),
    ({"GET", "HEAD"}, re.compile(r"^/api/artifacts(/.*)?$")),
    (None, re.compile(r"^/api/processes(/.*)?$")),
    ({"GET", "HEAD"}, re.compile(r"^/api/roots$")),
    (None, re.compile(r"^/api/agent/(turn|approve|cancel|events)$")),
]
STRIP_REQ = {"host", "cookie", "connection", "content-length",
             "x-forwarded-for", "x-forwarded-proto", "x-forwarded-host",
             "x-real-ip", "forwarded"}
STRIP_RESP = {"connection", "transfer-encoding", "content-length",
              "keep-alive"}

LOGIN_HTML = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>343-harness</title>
<meta name="description" content="343-harness shell, passkey gated">
<meta property="og:title" content="343-harness">
<meta property="og:description" content="343-harness shell, passkey gated">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary">
<meta name="theme-color" content="#0b0e11">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%230b0e11'/%3E%3Ctext x='8' y='12' font-size='10' text-anchor='middle' fill='%2339ff88'%3E343%3C/text%3E%3C/svg%3E">
<style>
body{background:#0b0e11;color:#e6edf3;font-family:system-ui,sans-serif;
margin:0;display:grid;place-items:center;min-height:100dvh}
main{width:min(92vw,24rem)}h1{font-size:1.4rem}
button,input{width:100%;min-height:3.5rem;font-size:1.05rem;margin:.4rem 0;
border-radius:.6rem;border:1px solid #30363d;background:#161b22;color:#e6edf3;
box-sizing:border-box;padding:.6rem}
button{cursor:pointer}button:focus-visible,input:focus-visible{outline:2px solid #39ff88}
#msg{min-height:1.4em;color:#ffb86b}.hidden{display:none}
</style></head><body><main>
<h1>343-harness</h1>
<p id="state">checking session…</p>
<div id="passcode-box" class="hidden">
<label for="passcode">passcode</label>
<input id="passcode" type="password" autocomplete="current-password">
<button id="passcode-btn" type="button">unlock with passcode</button></div>
<div id="passkey-box" class="hidden">
<button id="passkey-btn" type="button">unlock with passkey</button></div>
<div id="enroll-box" class="hidden">
<button id="enroll-btn" type="button">enroll a passkey</button>
<button id="enter-btn" type="button">enter the shell</button>
<button id="logout-btn" type="button">log out</button></div>
<p id="msg" aria-live="polite"></p>
</main><script>
const $=id=>document.getElementById(id);
const msg=t=>{$('msg').textContent=t||''};
const b64uToBuf=s=>{s=s.replace(/-/g,'+').replace(/_/g,'/');
  while(s.length%4)s+='=';const bin=atob(s),buf=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)buf[i]=bin.charCodeAt(i);return buf.buffer};
const bufToB64u=b=>{const u=new Uint8Array(b);let s='';
  for(const c of u)s+=String.fromCharCode(c);
  return btoa(s).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')};
async function post(path,body){const r=await fetch(path,{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||('http '+r.status));return d}
const next=(()=>{const n=new URLSearchParams(location.search).get('next');
  return n&&n.startsWith('/')&&!n.startsWith('//')?n:'/views'})();
async function refresh(){
  const r=await fetch('/gate/auth');const d=await r.json();
  const enrolled=d.auth&&d.auth.enrolled>0;
  $('passkey-box').classList.toggle('hidden',d.authed||!enrolled);
  $('passcode-box').classList.toggle('hidden',d.authed);
  $('enroll-box').classList.toggle('hidden',!d.authed);
  $('state').textContent=d.authed
    ?'logged in. enroll a passkey (synced, works across devices), or enter the shell.'
    :(enrolled?'passkey enrolled — unlock with it, passcode as fallback.'
              :'no passkey enrolled yet — passcode first, then enroll.');}
$('passcode-btn').onclick=async()=>{msg('');
  try{await post('/gate/auth',{passcode:$('passcode').value});
    $('passcode').value='';await refresh();}
  catch(e){msg(e.message)}};
$('passkey-btn').onclick=async()=>{msg('');
  try{const o=await post('/gate/auth/passkey',{action:'login-options'});
    const opts=o.options;opts.challenge=b64uToBuf(opts.challenge);
    opts.allowCredentials=(opts.allowCredentials||[]).map(c=>
      ({type:c.type,id:b64uToBuf(c.id),transports:c.transports||['internal','hybrid']}));
    const cred=await navigator.credentials.get({publicKey:opts});
    await post('/gate/auth/passkey',{action:'login',token:o.token,
      credential:{id:cred.id,response:{
        clientDataJSON:bufToB64u(cred.response.clientDataJSON),
        authenticatorData:bufToB64u(cred.response.authenticatorData),
        signature:bufToB64u(cred.response.signature)}}});
    location.href=next;}
  catch(e){msg(e.message)}};
$('enroll-btn').onclick=async()=>{msg('');
  try{const o=await post('/gate/auth/passkey',{action:'register-options'});
    const opts=o.options;opts.challenge=b64uToBuf(opts.challenge);
    opts.user.id=b64uToBuf(opts.user.id);
    opts.excludeCredentials=(opts.excludeCredentials||[]).map(c=>
      ({type:c.type,id:b64uToBuf(c.id),transports:c.transports||['internal','hybrid']}));
    const cred=await navigator.credentials.create({publicKey:opts});
    await post('/gate/auth/passkey',{action:'register',token:o.token,
      label:navigator.platform||'device',
      transports:(cred.response.getTransports?cred.response.getTransports():[]),
      credential:{id:cred.id,response:{
        clientDataJSON:bufToB64u(cred.response.clientDataJSON),
        attestationObject:bufToB64u(cred.response.attestationObject)}}});
    msg('passkey enrolled — synced passkeys work on your other devices too.');await refresh();}
  catch(e){msg(e.message)}};
$('enter-btn').onclick=()=>{location.href=next};
$('logout-btn').onclick=async()=>{await fetch('/gate/auth',{method:'DELETE'});
  await refresh();};
refresh().catch(e=>msg(e.message));
</script></body></html>
"""


def allowed(method, path):
    return any((methods is None or method in methods) and rx.match(path)
               for methods, rx in ALLOW)


class Activity:
    """active-request count + last-activity clock for idle exit.
    a proxied sse stream holds active>0 for its whole life, so the
    gate never idle-exits under an open shell."""

    def __init__(self):
        self._lock = threading.Lock()
        self.active = 0
        self.last = time.monotonic()

    def start(self):
        with self._lock:
            self.active += 1
            self.last = time.monotonic()

    def finish(self):
        with self._lock:
            self.active -= 1
            self.last = time.monotonic()

    def idle_for(self, now=None):
        with self._lock:
            if self.active > 0:
                return 0.0
            return (now or time.monotonic()) - self.last


def make_handler(auth=None, upstream=UPSTREAM, token_file=None,
                 activity=None):
    auth = auth if auth is not None else Auth()
    operator_token = (os.environ.get("HARNESS_OPERATOR_TOKEN") or "").strip()

    class H(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def do_GET(self): self.handle_req()
        def do_HEAD(self): self.handle_req(head=True)
        def do_POST(self): self.handle_req()
        def do_DELETE(self): self.handle_req()
        def do_PUT(self): self.handle_req()
        def do_PATCH(self): self.handle_req()

        def is_https(self):
            proto = self.headers.get("x-forwarded-proto") or ""
            host = self.headers.get("host") or ""
            return proto == "https" or not (
                host.startswith("localhost") or host.startswith("127."))

        def read_body(self, limit=8 * 1024 * 1024):
            length = int(self.headers.get("content-length") or 0)
            if length > limit:
                raise ValueError("body too large")
            return self.rfile.read(length) if length else b""

        def send_bytes(self, code, body, ctype, head=False, extra=()):
            self.send_response(code)
            self.send_header("content-type", ctype)
            self.send_header("cache-control", "no-store")
            self.send_header("x-content-type-options", "nosniff")
            self.send_header("referrer-policy", "no-referrer")
            for k, v in extra:
                self.send_header(k, v)
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            if not head:
                self.wfile.write(body)

        def send_json(self, code, obj, head=False, cookie=None):
            extra = [("set-cookie", cookie)] if cookie else []
            self.send_bytes(code, (json.dumps(obj) + "\n").encode(),
                            "application/json", head, extra)

        def handle_req(self, head=False):
            if activity is not None:
                activity.start()
                try:
                    return self._handle_req(head)
                finally:
                    activity.finish()
            return self._handle_req(head)

        def _handle_req(self, head=False):
            parsed = urlsplit(self.path)
            path, method = parsed.path, self.command
            if path == "/.deploy-token" and method in ("GET", "HEAD"):
                if token_file and Path(token_file).is_file():
                    return self.send_bytes(
                        200, Path(token_file).read_bytes(),
                        "text/plain; charset=utf-8", head)
                return self.send_bytes(404, b"not found\n", "text/plain", head)
            if path == "/healthz" and method in ("GET", "HEAD"):
                return self.send_json(200, {
                    "ok": True, "service": "harness-gate",
                    "auth_configured": auth.configured,
                    "enrolled": (len(auth.load_creds())
                                 if auth.configured else None)}, head)
            if path == "/login" and method in ("GET", "HEAD"):
                return self.send_bytes(200, LOGIN_HTML.encode(),
                                       "text/html; charset=utf-8", head)
            if path == "/gate/auth":
                return self.gate_auth(method, head)
            if path == "/gate/auth/passkey":
                return self.gate_passkey(method)
            # everything else: session first, allowlist second.
            if not auth.authed(self.headers):
                if method in ("GET", "HEAD") and not path.startswith(
                        ("/api/", "/v1/")):
                    nxt = path + (("?" + parsed.query) if parsed.query else "")
                    from urllib.parse import quote
                    return self.send_bytes(
                        302, b"", "text/plain", head,
                        [("location", "/login?next=" + quote(nxt, safe="/"))])
                return self.send_json(401, {"ok": False,
                                            "error": "unauthorized"})
            if path == "/" and method in ("GET", "HEAD"):
                return self.send_bytes(302, b"", "text/plain", head,
                                       [("location", "/views")])
            if not allowed(method, path):
                return self.send_json(404, {"ok": False,
                                            "error": "not exposed"})
            return self.proxy(method, parsed, head)

        def gate_auth(self, method, head):
            if method in ("GET", "HEAD"):
                return self.send_json(200, {
                    "ok": True, "authed": auth.authed(self.headers),
                    "auth": auth.summary()}, head)
            if method == "DELETE":
                return self.send_json(200, {"ok": True},
                                      cookie=auth.clear_cookie(self.is_https()))
            if method != "POST":
                return self.send_json(405, {"ok": False,
                                            "error": "method not allowed"})
            if not auth.configured:
                return self.send_json(503, {"ok": False,
                                            "error": "auth not configured"})
            ip = self.headers.get("x-forwarded-for", "").split(",")[0].strip() \
                or self.client_address[0]
            if auth.rate_limited(ip):
                return self.send_json(429, {"ok": False,
                                            "error": "too many attempts"})
            try:
                body = json.loads(self.read_body(262144) or b"{}")
            except Exception:
                return self.send_json(400, {"ok": False,
                                            "error": "invalid json"})
            if not auth.passcode_matches(body.get("passcode")):
                auth.note_fail(ip)
                return self.send_json(401, {"ok": False,
                                            "error": "unauthorized"})
            auth.note_success(ip)
            token, exp = auth.sign_session()
            return self.send_json(200, {"ok": True, "exp": exp},
                                  cookie=auth.cookie(token, self.is_https()))

        def gate_passkey(self, method):
            if method != "POST":
                return self.send_json(405, {"ok": False,
                                            "error": "method not allowed"})
            try:
                body = json.loads(self.read_body(262144) or b"{}")
            except Exception:
                return self.send_json(400, {"ok": False,
                                            "error": "invalid json"})
            code, payload = auth.passkey_action(body, auth.authed(self.headers),
                                                origin=self.headers.get("origin"),
                                                host=self.headers.get("host"))
            cookie = None
            if code == 200 and payload.pop("login", False):
                token, exp = auth.sign_session()
                payload["exp"] = exp
                cookie = auth.cookie(token, self.is_https())
            return self.send_json(code, payload, cookie=cookie)

        def proxy(self, method, parsed, head):
            try:
                body = self.read_body() if method not in ("GET", "HEAD") else b""
            except ValueError:
                return self.send_json(413, {"ok": False,
                                            "error": "body too large"})
            headers = {}
            for k, v in self.headers.items():
                if k.lower() not in STRIP_REQ:
                    headers[k] = v
            # proxy() only runs authenticated + allowlisted (handle_req
            # gates both), so inject operator bearer unconditionally:
            # strip any client authorization first, never let a client
            # credential ride upstream or shadow the injected one.
            headers.pop("Authorization", None)
            headers.pop("authorization", None)
            if operator_token:
                headers["Authorization"] = "Bearer " + operator_token
            target = parsed.path + (("?" + parsed.query) if parsed.query else "")
            conn = http.client.HTTPConnection(upstream[0], upstream[1],
                                              timeout=120)
            try:
                conn.request(method, target, body=body or None,
                             headers=headers)
                resp = conn.getresponse()
            except Exception:
                return self.send_json(502, {"ok": False,
                                            "error": "harness unreachable"})
            self.send_response(resp.status)
            ctype = resp.getheader("content-type") or ""
            for k, v in resp.getheaders():
                if k.lower() not in STRIP_RESP:
                    self.send_header(k, v)
            if "text/event-stream" in ctype:
                self.send_header("cache-control", "no-store")
                self.send_header("x-accel-buffering", "no")
                self.end_headers()
                try:
                    while True:
                        chunk = resp.read1(65536)
                        if not chunk:
                            break
                        if not head:
                            self.wfile.write(chunk)
                            self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    pass
                finally:
                    conn.close()
                self.close_connection = True
                return
            data = resp.read()
            conn.close()
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            if not head:
                self.wfile.write(data)

    return H


class _FdServer(ThreadingHTTPServer):
    """threading http server on a systemd-passed listening socket
    (fd 3, LISTEN_FDS protocol) instead of binding its own."""
    daemon_threads = True

    def __init__(self, sock, handler):
        self.socket = sock
        # skip TCPServer.__init__'s bind/activate; set what it sets
        import socketserver
        socketserver.BaseServer.__init__(
            self, sock.getsockname(), handler)
        self.server_name = "127.0.0.1"
        self.server_port = sock.getsockname()[1]


def systemd_socket():
    """the passed listening socket, or None when not socket-
    activated (plain --port bind, the cloudzy/rollback shape)."""
    try:
        fds = int(os.environ.get("LISTEN_FDS") or 0)
        pid = int(os.environ.get("LISTEN_PID") or 0)
    except ValueError:
        return None
    if fds < 1 or pid != os.getpid():
        return None
    return socket.socket(fileno=3)


def idle_watchdog(activity, idle_secs, exit_fn=None):
    """exit the process after idle_secs with no active request;
    systemd's socket stays listening and re-activates on demand."""
    while True:
        time.sleep(min(5.0, max(0.05, idle_secs / 10)))
        if activity.idle_for() >= idle_secs:
            (exit_fn or (lambda: os._exit(0)))()
            return


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8099)
    ap.add_argument("--token", default=None)
    ap.add_argument("--upstream-port", type=int, default=8085)
    ap.add_argument("--idle-secs", type=float, default=None,
                    help="idle exit seconds; default 600 when "
                         "socket-activated, off otherwise")
    a = ap.parse_args()
    auth = Auth()
    if not auth.configured:
        raise SystemExit("harness-gate: auth not configured "
                         "(CASU_UI_PASSCODE_HASH/CASU_UI_SECRET); refusing")
    activity = Activity()
    handler = make_handler(auth, ("127.0.0.1", a.upstream_port),
                           a.token, activity)
    sock = systemd_socket()
    idle = a.idle_secs
    if idle is None:
        idle = 600.0 if sock is not None else 0.0
    if idle > 0:
        threading.Thread(target=idle_watchdog,
                         args=(activity, idle), daemon=True,
                         name="idle-exit").start()
    if sock is not None:
        _FdServer(sock, handler).serve_forever()
    else:
        ThreadingHTTPServer(("127.0.0.1", a.port),
                            handler).serve_forever()


if __name__ == "__main__":
    main()
