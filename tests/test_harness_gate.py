import http.client, importlib.util, json, os, sys, tempfile, threading, unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).parent))
from test_oidc_client import FakeIdP

spec = importlib.util.spec_from_file_location(
    "harness_gate", Path(__file__).parent.parent / "scripts" / "harness-gate.py")
gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)

SEEN = []

class Upstream(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _go(self):
        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(length) if length else b""
        SEEN.append((self.command, self.path, dict(self.headers), body))
        if self.path.startswith("/api/events/stream"):
            data = b"event: x\ndata: {}\n\n"
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers(); self.wfile.write(data); return
        data = json.dumps({"upstream": self.path}).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)
    do_GET = do_POST = do_DELETE = do_HEAD = _go

class GateTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.up = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        threading.Thread(target=cls.up.serve_forever, daemon=True).start()
        cls.tmp = tempfile.TemporaryDirectory()
        cls.idp = FakeIdP(scopes="openid profile harness:shell:use "
                                 "harness:approvals:write")
        env = {
            "AUTH_CLIENT_HARNESS_SECRET": "test-secret",
            "CASU_AUTH_STORE": str(Path(cls.tmp.name) / "passkeys.json"),
        }
        cls.auth = gate.make_auth(env=env, transport=cls.idp.transport)
        os.environ["HARNESS_OPERATOR_TOKEN"] = "test-operator-token"
        cls.srv = ThreadingHTTPServer(
            ("127.0.0.1", 0),
            gate.make_handler(cls.auth, ("127.0.0.1", cls.up.server_address[1])))
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.port = cls.srv.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown(); cls.up.shutdown(); cls.tmp.cleanup()

    def req(self, method, path, body=None, cookie=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = dict(headers or {})
        if cookie: h["cookie"] = cookie
        raw = None
        if body is not None:
            raw = json.dumps(body).encode(); h["content-type"] = "application/json"
            if cookie and getattr(self, "csrf", None) \
                    and "x-csrf-token" not in h:
                h["x-csrf-token"] = self.csrf
        conn.request(method, path, body=raw, headers=h)
        r = conn.getresponse(); data = r.read()
        hdrs = {}
        for k, v in r.getheaders():
            hdrs.setdefault(k.lower(), []).append(v)
        hdrs = {k: (v[0] if len(v) == 1 else v) for k, v in hdrs.items()}
        conn.close()
        return r.status, hdrs, data

    def login_cookie(self, scopes=None):
        if scopes is not None:
            self.idp.scopes = scopes
        try:
            code, hdrs, _ = self.req("GET", "/login?next=/views")
            self.assertEqual(code, 303)
            q = {k: v[0] for k, v in parse_qs(
                urlsplit(hdrs["location"]).query).items()}
            self.idp.challenge = q["code_challenge"]
            self.idp.nonce = q["nonce"]
            pending = hdrs["set-cookie"].split(";")[0]
            code, hdrs, _ = self.req(
                "GET", f"/auth/callback?code=test-code&state={q['state']}",
                cookie=pending)
            self.assertEqual(code, 303)
            self.assertEqual(hdrs["location"], "/views")
            cookies = hdrs["set-cookie"]
            if isinstance(cookies, str): cookies = [cookies]
            cookie = next(c.split(";")[0] for c in cookies
                          if c.startswith("__Host-harness_session="))
            code, _, body = self.req("GET", "/gate/auth", cookie=cookie)
            self.assertEqual(code, 200)
            self.csrf = json.loads(body)["csrf"]
            return cookie
        finally:
            self.idp.scopes = ("openid profile harness:shell:use "
                               "harness:approvals:write")

    def test_unauth_refused(self):
        code, hdrs, _ = self.req("GET", "/views")
        self.assertEqual(code, 303)
        loc = urlsplit(hdrs["location"])
        self.assertEqual(loc.hostname, "auth.casuconsulto.click")
        q = {k: v[0] for k, v in parse_qs(loc.query).items()}
        self.assertEqual(q["client_id"], "harness")
        self.assertEqual(q["redirect_uri"],
                         "https://harness.casuconsulto.click/auth/callback")
        self.assertIn("harness:shell:use", q["scope"])
        self.assertEqual(q["code_challenge_method"], "S256")
        code, _, body = self.req("GET", "/api/views/snapshot")
        self.assertEqual(code, 401)
        code, _, _ = self.req("POST", "/v1/chat/completions", {"x": 1})
        self.assertEqual(code, 401)
        # old passcode-era cookie never accepted
        code, _, _ = self.req("GET", "/api/views/snapshot",
                              cookie="infra_session=whatever")
        self.assertEqual(code, 401)
        code, _, body = self.req("GET", "/healthz")
        self.assertEqual(code, 200)
        self.assertTrue(json.loads(body)["auth_configured"])

    def test_oidc_login_and_old_surfaces_gone(self):
        code, _, _ = self.req("POST", "/gate/auth", {"passcode": "1234"})
        self.assertEqual(code, 410)
        code, _, _ = self.req("POST", "/gate/auth/passkey",
                              {"action": "login-options"})
        self.assertEqual(code, 410)
        cookie = self.login_cookie()
        code, _, body = self.req("GET", "/views", cookie=cookie)
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body)["upstream"], "/views")
        code, _, body = self.req("GET", "/gate/auth", cookie=cookie)
        d = json.loads(body)
        self.assertTrue(d["authed"])
        self.assertEqual(d["principal_id"], "principal-1")

    def test_scope_and_csrf_gates(self):
        # shell-only session: approvals write refused, shell ok
        cookie = self.login_cookie(
            scopes="openid profile harness:shell:use")
        code, _, _ = self.req("POST", "/api/approvals/x/decide", {},
                              cookie=cookie)
        self.assertEqual(code, 403)
        code, _, _ = self.req("POST", "/api/agent/approve", {},
                              cookie=cookie)
        self.assertEqual(code, 403)
        code, _, _ = self.req("POST", "/api/agent/turn", {},
                              cookie=cookie)
        self.assertEqual(code, 200)
        # full session but no csrf evidence: mutation refused
        cookie = self.login_cookie()
        self.csrf = None
        code, _, _ = self.req("POST", "/api/approvals/x/decide", {},
                              cookie=cookie)
        self.assertEqual(code, 403)
        # same-origin fetch metadata is csrf evidence
        code, _, _ = self.req("POST", "/api/approvals/x/decide", {},
                              cookie=cookie,
                              headers={"sec-fetch-site": "same-origin"})
        self.assertEqual(code, 200)
        # cross-site fetch metadata is not
        code, _, _ = self.req("POST", "/api/approvals/x/decide", {},
                              cookie=cookie,
                              headers={"sec-fetch-site": "cross-site",
                                       "origin": "https://evil.example"})
        self.assertEqual(code, 403)

    def test_allowlist_denies_operator_surfaces(self):
        cookie = self.login_cookie()
        for method, path in [("POST", "/v1/chat/completions"),
                             ("GET", "/v1/models"), ("GET", "/usage"),
                             ("GET", "/quota"), ("POST", "/api/provider"),
                             ("GET", "/api/sessions"), ("GET", "/api/files"),
                             ("GET", "/api/kernel/health"),
                             ("GET", "/api/registry"),
                             ("POST", "/api/registry/x/promote"),
                             ("POST", "/api/promotions/p1/decide"),
                             ("POST", "/api/providers/candidates"),
                             ("POST", "/api/deploy/rollback"),
                             ("GET", "/health")]:
            code, _, _ = self.req(method, path, {} if method == "POST" else None,
                                  cookie=cookie)
            self.assertEqual(code, 404, f"{method} {path}")
        for method, path in [("GET", "/api/views/snapshot"),
                             ("GET", "/api/views"),
                             ("POST", "/api/views/chat/session"),
                             ("GET", "/api/tasks"), ("GET", "/api/roots"),
                             ("POST", "/api/agent/turn")]:
            code, _, _ = self.req(method, path, {} if method == "POST" else None,
                                  cookie=cookie)
            self.assertEqual(code, 200, f"{method} {path}")

    def test_cookie_and_forwarding_not_proxied(self):
        cookie = self.login_cookie(); SEEN.clear()
        code, _, _ = self.req("GET", "/api/views/snapshot", cookie=cookie,
                              headers={"x-forwarded-for": "1.2.3.4"})
        self.assertEqual(code, 200)
        _, _, hdrs, _ = SEEN[-1]
        self.assertNotIn("cookie", {k.lower() for k in hdrs})
        self.assertNotIn("x-forwarded-for", {k.lower() for k in hdrs})

    def test_operator_token_injected_all_allowlisted(self):
        cookie = self.login_cookie()
        for method, path in [("GET", "/views"),
                             ("GET", "/api/views/snapshot"),
                             ("GET", "/api/views/chat/bundle"),
                             ("GET", "/api/views"),
                             ("POST", "/api/views/chat/session"),
                             ("GET", "/api/tasks"),
                             ("POST", "/api/agent/turn")]:
            SEEN.clear()
            code, _, _ = self.req(
                method, path, {} if method == "POST" else None,
                cookie=cookie,
                headers={"authorization": "Bearer client-supplied"})
            self.assertEqual(code, 200, f"{method} {path}")
            _, _, hdrs, _ = SEEN[-1]
            self.assertEqual(hdrs.get("Authorization"),
                             "Bearer test-operator-token",
                             f"{method} {path}")
        # denied surfaces never reach upstream, token or not
        SEEN.clear()
        code, _, _ = self.req("POST", "/v1/chat/completions", {},
                              cookie=cookie)
        self.assertEqual(code, 404)
        self.assertEqual(SEEN, [])
        # unauthenticated never reaches upstream either
        code, _, _ = self.req("GET", "/api/views/snapshot")
        self.assertEqual(code, 401)
        self.assertEqual(SEEN, [])

    def test_sse_proxied(self):
        cookie = self.login_cookie()
        code, hdrs, body = self.req("GET", "/api/events/stream?after_seq=0",
                                    cookie=cookie)
        self.assertEqual(code, 200)
        self.assertIn("text/event-stream", hdrs["content-type"])
        self.assertIn(b"data: {}", body)

class SocketActivationTest(unittest.TestCase):
    def test_activity_idle(self):
        import time
        act = gate.Activity()
        self.assertGreaterEqual(act.idle_for(), 0)
        act.start()
        self.assertEqual(act.idle_for(now=time.monotonic() + 9999), 0.0)
        act.finish()
        self.assertGreater(
            act.idle_for(now=time.monotonic() + 9999), 9000)

    def test_fd_server_serves(self):
        import socket as _socket
        lsock = _socket.socket()
        lsock.setsockopt(_socket.SOL_SOCKET, _socket.SO_REUSEADDR, 1)
        lsock.bind(("127.0.0.1", 0)); lsock.listen(5)
        port = lsock.getsockname()[1]
        env = {"AUTH_CLIENT_HARNESS_SECRET": "test-secret",
               "CASU_AUTH_STORE": "/nonexistent/passkeys.json"}
        srv = gate._FdServer(
            lsock, gate.make_handler(gate.make_auth(env=env),
                                     ("127.0.0.1", 1),
                                     activity=gate.Activity()))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port,
                                              timeout=10)
            conn.request("GET", "/healthz")
            r = conn.getresponse(); body = r.read(); conn.close()
            self.assertEqual(r.status, 200)
            self.assertTrue(json.loads(body)["ok"])
        finally:
            srv.shutdown(); srv.server_close()

    def test_idle_watchdog_exits(self):
        import time
        act = gate.Activity()
        act.last = time.monotonic() - 100
        fired = []
        gate.idle_watchdog(act, 10, exit_fn=lambda: fired.append(1))
        self.assertEqual(fired, [1])


if __name__ == "__main__":
    unittest.main()
