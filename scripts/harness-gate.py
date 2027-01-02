#!/usr/bin/env python3
"""authenticated public gate for the 343-harness shell.

oz 2026-12-20: harness.casuconsulto.click. the harness itself stays
loopback-only (127.0.0.1:8085); this gate is the only public
surface. auth is unified-auth oidc-lite (spec unified-auth slice 2,
cluster A): client "harness" at auth.casuconsulto.click, code+PKCE
via scripts/oidc_client.py, scopes harness:shell:use (shell + views
+ tasks/runs/processes/agent turn) and harness:approvals:write
(approvals/grants/agent-approve mutations), opaque server-side
session 24h. no passcode form, no per-host passkey ceremony, old
infra_session cookie never accepted. unconfigured client secret =
refuse to start (fail closed).

exposure is an allowlist, fail-closed: shell + views api + the
kernel read/command/approve surfaces the chat view needs. inference
(/v1/*), usage/quota/provider/sessions/files, kernel health/recover,
and the slice-4 operator surfaces (registry/promotions/candidates/
deploy) are never proxied, authenticated or not — promotion stays
operator-token territory server-side, never browser-reachable.
operator token lives in this service's env
(HARNESS_OPERATOR_TOKEN) and is injected server-side on every
authenticated allowlisted proxied request (client authorization
stripped first), so a logged-in oz never types it; it never reaches
the browser, a url, or a bundle. client cookies/forwarding headers
never reach upstream. proxied mutations need csrf evidence (session
csrf token header, or same-origin fetch metadata / origin+json —
the upstream shell js is not ours to instrument); approval writes
audit principal_id to stderr (journal).

one-box wave4 (2026-12-25): socket-activated on ec2, idle exit
after 10m with no active request (an open sse stream counts as
active the whole time) — the gate is a K tenant, not always-on;
that demotion is the 8mb that brings the A bucket to 205.
upstream on ec2 is the harness-tunnel port to cloudzy harness.
"""
import argparse, http.client, json, os, re, socket, sys
import threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qs

sys.path.insert(0, str(Path(__file__).resolve().parent))
from oidc_client import OidcClient, scope_allowed

HARNESS_SCOPES = ["harness:shell:use", "harness:approvals:write"]
APPROVAL_WRITE = re.compile(r"^/api/(approvals|grants)(/.*)?$"
                            r"|^/api/agent/approve$")


def make_auth(env=None, transport=None):
    e = os.environ if env is None else env
    session_file = e.get("CASU_OIDC_SESSION_STORE")
    if not session_file:
        store = e.get("CASU_AUTH_STORE")
        base = Path(store).parent if store else \
            Path.home() / ".cache" / "casu"
        session_file = str(base / "oidc-sessions-harness.json")
    return OidcClient(
        client_id="harness",
        secret=e.get("AUTH_CLIENT_HARNESS_SECRET"),
        redirect_uri="https://harness.casuconsulto.click/auth/callback",
        scopes=HARNESS_SCOPES, cookie="__Host-harness_session",
        session_file=session_file,
        issuer=e.get("AUTH_ISSUER") or "https://auth.casuconsulto.click",
        old_cookies=["infra_session"], transport=transport)

UPSTREAM = ("127.0.0.1", 8085)

# authenticated allowlist: (method-set or None=all, regex on path)
ALLOW = [
    ({"GET", "HEAD"}, re.compile(r"^/views(/.*)?$")),
    ({"GET", "HEAD"}, re.compile(r"^/probe$")),
    ({"GET", "HEAD"}, re.compile(r"^/api/probe(/.*)?$")),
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
             "x-csrf-token",
             "x-forwarded-for", "x-forwarded-proto", "x-forwarded-host",
             "x-real-ip", "forwarded"}
STRIP_RESP = {"connection", "transfer-encoding", "content-length",
              "keep-alive"}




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
    auth = auth if auth is not None else make_auth()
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
            extra = [("set-cookie", c) for c in
                     ([cookie] if isinstance(cookie, str)
                      else cookie or [])]
            self.send_bytes(code, (json.dumps(obj) + "\n").encode(),
                            "application/json", head, extra)

        def redirect(self, location, head=False, cookies=()):
            self.send_bytes(303, b"", "text/plain", head,
                            [("location", location),
                             *[("set-cookie", c) for c in cookies]])

        def begin_login(self, return_to, head=False):
            status, location, cookies = auth.begin_login(return_to)
            if status != 303:
                return self.send_json(status, {"ok": False,
                    "error": "auth not configured"}, head)
            return self.redirect(location, head, cookies)

        def csrf_ok(self, session):
            """proxied-mutation csrf evidence: session csrf token, or
            same-origin fetch metadata, or matching origin + json
            content-type (cross-site forms can produce none of
            these; the upstream shell js is not ours to instrument)."""
            if auth.csrf_ok(self.headers, session):
                return True
            if self.headers.get("sec-fetch-site") == "same-origin":
                return True
            origin = self.headers.get("origin") or ""
            ctype = (self.headers.get("content-type") or "") \
                .split(";")[0].strip()
            return origin == "https://harness.casuconsulto.click" \
                and ctype == "application/json"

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
                    "auth_configured": auth.configured}, head)
            if path == "/auth/callback" and method in ("GET", "HEAD"):
                query = {k: v[0] for k, v in
                         parse_qs(parsed.query).items()}
                status, location, cookies, error = \
                    auth.handle_callback(query, self.headers)
                if status == 303:
                    return self.redirect(location, head, cookies)
                return self.send_json(status, {"ok": False,
                    "error": f"login failed: {error}"}, head,
                    cookie=cookies)
            if path == "/login" and method in ("GET", "HEAD"):
                nxt = parse_qs(parsed.query).get("next", ["/views"])[0]
                if not (nxt.startswith("/") and not nxt.startswith("//")):
                    nxt = "/views"
                session = auth.live_session(self.headers)
                if session and scope_allowed(session.get("scopes"),
                                             "harness:shell:use"):
                    return self.redirect(nxt, head)
                return self.begin_login(nxt, head)
            if path == "/gate/auth":
                return self.gate_auth(method, head)
            if path == "/gate/auth/passkey":
                return self.send_json(410, {"ok": False,
                    "error": "per-host passkey login removed; unified "
                             "auth via /login"})
            # everything else: session + scope first, allowlist second.
            session = auth.live_session(self.headers)
            if not session:
                if method in ("GET", "HEAD") and not path.startswith(
                        ("/api/", "/v1/")):
                    nxt = path + (("?" + parsed.query)
                                  if parsed.query else "")
                    return self.begin_login(nxt, head)
                return self.send_json(401, {"ok": False,
                                            "error": "unauthorized",
                                            "login": "/login"})
            if path == "/" and method in ("GET", "HEAD"):
                return self.redirect("/views", head)
            if not allowed(method, path):
                return self.send_json(404, {"ok": False,
                                            "error": "not exposed"})
            if not scope_allowed(session.get("scopes"),
                                 "harness:shell:use"):
                return self.send_json(403, {"ok": False,
                    "error": "missing scope harness:shell:use"})
            if method not in ("GET", "HEAD"):
                if APPROVAL_WRITE.match(path) and not scope_allowed(
                        session.get("scopes"),
                        "harness:approvals:write"):
                    return self.send_json(403, {"ok": False,
                        "error": "missing scope "
                                 "harness:approvals:write"})
                if not self.csrf_ok(session):
                    return self.send_json(403, {"ok": False,
                        "error": "csrf check failed"})
                if APPROVAL_WRITE.match(path):
                    print(json.dumps({
                        "kind": "harness-approval-write",
                        "principal_id": session.get("principal_id"),
                        "username": session.get("username"),
                        "method": method, "path": path}),
                        file=sys.stderr, flush=True)
            return self.proxy(method, parsed, head)

        def gate_auth(self, method, head):
            session = auth.live_session(self.headers)
            if method in ("GET", "HEAD"):
                return self.send_json(200, {
                    "ok": True,
                    "authed": bool(session) and scope_allowed(
                        session.get("scopes"), "harness:shell:use"),
                    "principal_id": session.get("principal_id")
                        if session else None,
                    "username": session.get("username")
                        if session else None,
                    "scopes": session.get("scopes") if session else [],
                    "csrf": session.get("csrf") if session else None,
                    "auth": auth.summary()}, head)
            if method == "DELETE":
                if session and not auth.csrf_ok(self.headers, session):
                    return self.send_json(403, {"ok": False,
                        "error": "csrf check failed"})
                return self.send_json(200, {"ok": True},
                                      cookie=auth.end_session(self.headers))
            if method == "POST":
                return self.send_json(410, {"ok": False,
                    "error": "passcode login removed; unified auth "
                             "via /login"})
            return self.send_json(405, {"ok": False,
                                        "error": "method not allowed"})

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
    auth = make_auth()
    if not auth.configured:
        raise SystemExit("harness-gate: auth not configured "
                         "(AUTH_CLIENT_HARNESS_SECRET); refusing")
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
