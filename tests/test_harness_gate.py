import hashlib, http.client, importlib.util, json, os, tempfile, threading, unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "harness_gate", Path(__file__).parent.parent / "scripts" / "harness-gate.py")
gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)
tspec = importlib.util.spec_from_file_location(
    "test_preview_server", Path(__file__).parent / "test_preview_server.py")
# only need SyntheticAuthenticator; loading runs no tests
tmod = importlib.util.module_from_spec(tspec); tspec.loader.exec_module(tmod)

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
        env = {
            "CASU_UI_PASSCODE_HASH": hashlib.sha256(b"1234").hexdigest(),
            "CASU_UI_SECRET": "test-secret",
            "CASU_AUTH_STORE": str(Path(cls.tmp.name) / "passkeys.json"),
            "CASU_PASSKEY_ORIGINS": "https://harness.casuconsulto.click",
            "CASU_PANEL_ENV": "prod",
        }
        cls.auth = gate.Auth(env=env)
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
        conn.request(method, path, body=raw, headers=h)
        r = conn.getresponse(); data = r.read(); hdrs = dict(r.getheaders())
        conn.close()
        return r.status, hdrs, data

    def login_cookie(self):
        code, hdrs, _ = self.req("POST", "/gate/auth", {"passcode": "1234"})
        self.assertEqual(code, 200)
        return hdrs["set-cookie"].split(";")[0]

    def test_unauth_refused(self):
        code, hdrs, _ = self.req("GET", "/views")
        self.assertEqual(code, 302); self.assertIn("/login?next=/views", hdrs["location"])
        code, _, body = self.req("GET", "/api/views/snapshot")
        self.assertEqual(code, 401)
        code, _, _ = self.req("POST", "/v1/chat/completions", {"x": 1})
        self.assertEqual(code, 401)
        code, _, body = self.req("GET", "/login")
        self.assertEqual(code, 200); self.assertIn(b"unlock with passkey", body)
        code, _, body = self.req("GET", "/healthz")
        self.assertEqual(code, 200)
        self.assertTrue(json.loads(body)["auth_configured"])

    def test_passcode_wrong_and_right(self):
        code, _, _ = self.req("POST", "/gate/auth", {"passcode": "nope"})
        self.assertEqual(code, 401)
        cookie = self.login_cookie()
        code, _, body = self.req("GET", "/views", cookie=cookie)
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body)["upstream"], "/views")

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

    def test_passkey_enroll_and_login(self):
        cookie = self.login_cookie()
        # register requires session
        code, _, _ = self.req("POST", "/gate/auth/passkey",
                              {"action": "register-options"})
        self.assertEqual(code, 401)
        code, _, body = self.req("POST", "/gate/auth/passkey",
                                 {"action": "register-options"}, cookie=cookie)
        self.assertEqual(code, 200)
        opts = json.loads(body)
        self.assertEqual(opts["options"]["rp"]["id"], "harness.casuconsulto.click")
        authr = tmod.SyntheticAuthenticator(rp_id="harness.casuconsulto.click")
        cred = authr.register_credential(opts["options"]["challenge"],
                              "https://harness.casuconsulto.click")
        code, _, body = self.req("POST", "/gate/auth/passkey",
                                 {"action": "register", "token": opts["token"],
                                  "credential": cred, "label": "test"},
                                 cookie=cookie)
        self.assertEqual(code, 200, body)
        # login without cookie
        code, _, body = self.req("POST", "/gate/auth/passkey",
                                 {"action": "login-options"})
        opts = json.loads(body)
        self.assertEqual(opts["options"]["rpId"], "harness.casuconsulto.click")
        self.assertEqual(opts["options"]["allowCredentials"], [])  # discoverable, per-host rp
        cred = authr.login_credential(opts["options"]["challenge"],
                           "https://harness.casuconsulto.click")
        code, hdrs, body = self.req("POST", "/gate/auth/passkey",
                                    {"action": "login", "token": opts["token"],
                                     "credential": cred})
        self.assertEqual(code, 200, body)
        self.assertIn("set-cookie", hdrs)
        # wrong origin refused
        code, _, body = self.req("POST", "/gate/auth/passkey",
                                 {"action": "login-options"})
        opts = json.loads(body)
        cred = authr.login_credential(opts["options"]["challenge"],
                           "https://evil.example")
        code, _, _ = self.req("POST", "/gate/auth/passkey",
                              {"action": "login", "token": opts["token"],
                               "credential": cred})
        self.assertEqual(code, 400)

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
        env = {
            "CASU_UI_PASSCODE_HASH": hashlib.sha256(b"1234").hexdigest(),
            "CASU_UI_SECRET": "test-secret",
            "CASU_AUTH_STORE": "/nonexistent/passkeys.json",
            "CASU_PASSKEY_ORIGINS": "https://harness.casuconsulto.click",
            "CASU_PANEL_ENV": "prod",
        }
        srv = gate._FdServer(
            lsock, gate.make_handler(gate.Auth(env=env),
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
