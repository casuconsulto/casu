import importlib.util, unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location("preview_server", Path(__file__).parent.parent / "scripts" / "preview-server.py")
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
BUNDLE = {"live": True, "fetched_at": "2026-12-19T23:20:00Z", "endpoint": "https://api.casuconsulto.click/casu/status.json",
 "status": {"generated_at": "2026-12-19T23:20:00Z", "source": "server structure derived", "structure_count": 2, "processes_total": 9, "stores_count": 1, "logs_count": 1,
            "host": {"loadavg": [0.1, 0.2, 0.3], "disk_free": 10, "disk_total": 20, "memory": {"MemTotal": "1 kB"}}, "auth": "public read-only"},
 "structure": {"items": [{"name": "casu", "markers": ["app.py"], "units": ["casu.service"], "has_data": True}]},
 "processes": {"total": 9, "by_name": {"python3": 4}},
 "stores": {"items": [{"project": "casu", "file": "data/x.db", "bytes": 3, "mtime": "2026-12-19T00:00:00Z"}]},
 "logs": {"items": [{"project": "casu", "file": "x.log", "bytes": 2, "mtime": "2026-12-19T00:00:00Z"}]}}
class PreviewLiveTest(unittest.TestCase):
    def test_render_live_counts_freshness(self):
        h = mod.render_live_html(BUNDLE)
        for marker in ["live fetched", "2026-12-19T23:20:00Z", "hosted structure", "processes", "state stores", "log inventory", "casu.service", "python3"]:
            self.assertIn(marker, h)
    def test_inject_replaces_marker(self):
        page = "a<!--casu-live-server:start-->old<!--casu-live-server:end-->b"
        out = mod.inject_live_html(page, BUNDLE)
        self.assertNotIn("old", out); self.assertIn("live fetched", out)
    def test_merge_labels_sources(self):
        out = mod.merge_panel_json({"generated_at": "snap"}, BUNDLE)
        self.assertEqual(out["snapshot_generated_at"], "snap")
        self.assertEqual(out["live_server_fetched_at"], BUNDLE["fetched_at"])
        self.assertIn("live", out["data_sources"]["server"])
    def test_health_live_counts(self):
        h = mod.health_payload(BUNDLE)
        self.assertTrue(h["ok"]); self.assertEqual(h["processes_total"], 9)
    def test_problems_banner_live_failure_outranks_snapshot(self):
        page = "<!--casu-problems:start-->snapshot<!--casu-problems:end-->"
        out = mod.inject_problems_banner(page, {"live": False, "error": "Timeout", "fetched_at": "t"})
        self.assertIn("live-failure (band 0)", out); self.assertIn("snapshot", out)
        self.assertEqual(mod.inject_problems_banner(page, BUNDLE), page)
    def test_fallback_labeled_not_live(self):
        h = mod.render_live_html({"live": False, "error": "Timeout", "fetched_at": "t"})
        self.assertIn("unavailable", h); self.assertIn("fallback snapshot", h)

class ActionsV2Test(unittest.TestCase):
    def _server(self, tmp):
        import threading
        from http.server import ThreadingHTTPServer
        root = _Path(tmp) / "dist" / "preview-dist"
        (root / "api").mkdir(parents=True)
        (root / "index.html").write_text("<main>casu admin panel doctor debt ledger</main>")
        (root / "login.html").write_text("<main>casu admin panel — login unlock with passkey</main>")
        (root / "api" / "panel.json").write_text(
            '{"generated_at":"2026-12-21T00:00:00Z","watch_thresholds":'
            '{"load_per_core":{"near":1.5,"watch":2.0,"fired":"x"},'
            '"disk_free_ratio":{"watch":0.2,"near":0.15,"fired":0.1},'
            '"mem_available_ratio":{"watch":0.25,"near":0.15,"fired":0.1}}}')
        token = _Path(tmp) / "token"; token.write_text("t")
        auth = make_auth(str(tmp))
        server = ThreadingHTTPServer(("127.0.0.1", 0),
                                     mod.make_handler(root, token, auth=auth))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server, root, auth, f"http://127.0.0.1:{server.server_address[1]}"

    def _call(self, base, path, method="GET", body=None, cookie=None,
              headers=None):
        import urllib.request, urllib.error
        req = urllib.request.Request(
            base + path, method=method,
            data=_json.dumps(body).encode() if body is not None else None,
            headers={"content-type": "application/json",
                     **({"cookie": cookie} if cookie else {}),
                     **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, _json.loads(r.read() or b"{}"), r.headers.get("set-cookie")
        except urllib.error.HTTPError as e:
            return e.code, _json.loads(e.read() or b"{}"), e.headers.get("set-cookie")

    def test_catalog_mirrors_panel_js(self):
        panel_js = (Path(__file__).parent.parent / "src" / "panel.js").read_text()
        for aid in mod.ACTION_IDS:
            self.assertIn(f'id: "{aid}"', panel_js)
        self.assertEqual(mod.ACTION_IDS,
                         ["audit-run", "registry-doctor-refresh", "cloudzy-watch"])
        self.assertIn('"actions"', panel_js)
        self.assertIn('"actions"', (Path(__file__).parent.parent /
                        "scripts" / "preview-server.py").read_text().split("TAB_SLUGS")[1][:400])

    def test_watch_evaluation_levels_and_whole_percent(self):
        cz = {"live": True, "status": {"units_failed": [], "host": {
            "load_per_core": 2.6, "disk_free_ratio": 0.19,
            "mem_available_ratio": 0.3}}}
        ec = {"live": True, "status": {}}
        out = mod.evaluate_watch(ec, cz, {"collectors": {}})
        by_id = {s["id"]: s for s in out["signals"]}
        self.assertEqual(by_id["load-sustained"]["level"], "watch")
        self.assertEqual(by_id["load-sustained"]["value_percent"], "260%")
        self.assertEqual(by_id["storage"]["level"], "watch")
        self.assertEqual(by_id["storage"]["value_percent"], "19%")
        self.assertEqual(out["overall"], "watch")
        down = mod.evaluate_watch(ec, {"live": False, "error": "Timeout"}, {})
        self.assertEqual(down["overall"], "fired")
        self.assertTrue(down["tripwire"])

    def test_actions_gate_confirm_execute_audit(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            server, root, auth, base = self._server(tmp)
            orig_fetch, orig_bundles = mod._fetch_json_url, mod.fetch_live_bundles
            mod._fetch_json_url = lambda url, timeout=4: {
                "results": {"load": {"ok": True, "last_run": "2026-12-21T20:00:00Z",
                                     "cached": False}}}
            mod.fetch_live_bundles = lambda cache_seconds=5: {
                "ec2": {"live": True, "status": {}},
                "cloudzy": {"live": True, "status": {"units_failed": [], "host": {
                    "load_per_core": 0.5, "disk_free_ratio": 0.5,
                    "mem_available_ratio": 0.5}}},
                "audit": {"cloudzy": {"collectors": {}}},
                "registry_doctor": {"live": True, "stale": False,
                    "generated_at": "2026-12-21T20:00:00Z", "age_seconds": 60,
                    "fetched_from": "cloudzy", "status": {"projects": 64},
                    "doctor": {"debt": {"missing-tests": 3}}}}
            try:
                # unauth: catalog + execute both 401
                self.assertEqual(self._call(base, "/api/actions")[0], 401)
                self.assertEqual(self._call(base, "/api/actions", "POST",
                    {"action": "cloudzy-watch", "confirm": True})[0], 401)
                code, _, cookie = self._call(base, "/api/auth", "POST",
                                             {"passcode": "test-passcode-123"})
                self.assertEqual(code, 200)
                session = cookie.split(";")[0]
                code, out, _ = self._call(base, "/api/actions", cookie=session)
                self.assertEqual(code, 200)
                self.assertEqual([a["id"] for a in out["actions"]], mod.ACTION_IDS)
                self.assertTrue(any(n["id"] == "rag-reindex"
                                    for n in out["not_wired"]))
                # confirm step enforced server-side
                code, out, _ = self._call(base, "/api/actions", "POST",
                    {"action": "cloudzy-watch"}, cookie=session)
                self.assertEqual(code, 400)
                self.assertIn("confirm_required", out["error"])
                # unknown / deploy refused
                code, out, _ = self._call(base, "/api/actions", "POST",
                    {"action": "deploy", "confirm": True}, cookie=session)
                self.assertEqual(code, 400)
                # bad origin refused (csrf brake)
                code, _, _ = self._call(base, "/api/actions", "POST",
                    {"action": "cloudzy-watch", "confirm": True},
                    cookie=session, headers={"origin": "https://evil.example"})
                self.assertEqual(code, 403)
                # execute each proven action
                code, out, _ = self._call(base, "/api/actions", "POST",
                    {"action": "audit-run", "confirm": True, "host": "cloudzy",
                     "collectors": ["load"]}, cookie=session)
                self.assertEqual(code, 200)
                self.assertIn("audit-run cloudzy: load", out["result"]["lines"][0])
                code, out, _ = self._call(base, "/api/actions", "POST",
                    {"action": "registry-doctor-refresh", "confirm": True},
                    cookie=session)
                self.assertEqual(code, 200)
                self.assertTrue(out["result"]["live"])
                self.assertIn("refresh only", out["result"]["lines"][2])
                code, out, _ = self._call(base, "/api/actions", "POST",
                    {"action": "cloudzy-watch", "confirm": True}, cookie=session)
                self.assertEqual(code, 200)
                self.assertEqual(out["result"]["overall"], "ok")
                self.assertIn("build snapshot", out["result"]["thresholds_source"])
                # cooldown brake
                code, out, _ = self._call(base, "/api/actions", "POST",
                    {"action": "cloudzy-watch", "confirm": True}, cookie=session)
                self.assertEqual(code, 429)
                # every attempt audit-logged beside instance
                log = mod.actions_audit_path(root, auth)
                records = [_json.loads(l) for l in log.read_text().splitlines()]
                verbs = [(r["action"], r["status"]) for r in records]
                self.assertIn(("cloudzy-watch", 400), verbs)
                self.assertIn(("deploy", 400), verbs)
                self.assertIn(("audit-run", 200), verbs)
                self.assertIn(("cloudzy-watch", 429), verbs)
                self.assertTrue(all(r["verb"] == "panel-action" for r in records))
                code, out, _ = self._call(base, "/api/actions", cookie=session)
                self.assertTrue(out["recent_audit"])
            finally:
                server.shutdown()
                mod._fetch_json_url, mod.fetch_live_bundles = orig_fetch, orig_bundles

if __name__ == "__main__":
    unittest.main()
class Stage4DualHostTest(unittest.TestCase):
    def test_cloudzy_render_and_inject(self):
        cz = dict(BUNDLE, label="cloudzy", endpoint="https://casu-host.preview.casuconsulto.click/status.json")
        cz["status"] = dict(BUNDLE["status"], host_label="cloudzy", units_running=39, units_failed=[],
                            host=dict(BUNDLE["status"]["host"], load_per_core=2.6))
        page = "x<!--casu-live-cloudzy:start-->old<!--casu-live-cloudzy:end-->y"
        out = mod.inject_live_html(page, BUNDLE, {"ec2": BUNDLE, "cloudzy": cz})
        self.assertIn("source label <strong>cloudzy</strong>", out)
        self.assertIn("load/core 260%", out)
    def test_health_and_merge_carry_cloudzy(self):
        cz = {"live": True, "fetched_at": "t2", "status": {"structure_count": 61, "processes_total": 135,
              "units_running": 39, "units_failed": [], "host": {"load_per_core": 2.6}}}
        bundles = {"ec2": BUNDLE, "cloudzy": cz}
        h = mod.health_payload(BUNDLE, bundles)
        self.assertTrue(h["cloudzy"]["live"]); self.assertEqual(h["cloudzy"]["structure_count"], 61)
        merged = mod.merge_panel_json({"generated_at": "snap"}, BUNDLE, bundles)
        self.assertIn("server_cloudzy", merged); self.assertIn("cloudzy", merged["data_sources"]["server_cloudzy"])
    def test_banner_names_down_host(self):
        page = "<!--casu-problems:start-->snap"
        out = mod.inject_problems_banner(page, BUNDLE,
            {"ec2": BUNDLE, "cloudzy": {"live": False, "label": "cloudzy", "error": "Timeout", "fetched_at": "t"}})
        self.assertIn("cloudzy (Timeout", out)

# stage5 auth: synthetic ES256 authenticator, dashboard pattern.
import hashlib, json as _json, os, tempfile
from pathlib import Path as _Path

def _cbor(v):
    if isinstance(v, int):
        if v >= 0:
            return _cbor_head(0, v)
        return _cbor_head(1, -1 - v)
    if isinstance(v, bytes):
        return _cbor_head(2, len(v)) + v
    if isinstance(v, str):
        b = v.encode(); return _cbor_head(3, len(b)) + b
    if isinstance(v, dict):
        out = _cbor_head(5, len(v))
        for k, val in v.items():
            out += _cbor(k) + _cbor(val)
        return out
    raise TypeError(v)

def _cbor_head(major, arg):
    mt = major << 5
    if arg < 24: return bytes([mt | arg])
    if arg < 256: return bytes([mt | 24, arg])
    if arg < 65536: return bytes([mt | 25]) + arg.to_bytes(2, "big")
    return bytes([mt | 26]) + arg.to_bytes(4, "big")

class SyntheticAuthenticator:
    """ES256 passkey: register + login assertions, counter monotonic."""
    def __init__(self, rp_id="infra.preview.casuconsulto.click", origin="https://infra.preview.casuconsulto.click", cred_id=b"casu-test-credential-0001"):
        prime, a, _b, gx, gy, n = mod._P256
        self.prime, self.a, self.n = prime, a, n
        self.d = 0xC0FFEE1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF12345678 % n
        self.q = mod._ec_mul(self.d, (gx, gy), prime, a)
        self.cred_id = cred_id
        self.counter = 0
        self.rp_id, self.origin = rp_id, origin
    def _auth_data(self, flags, attested=False):
        out = hashlib.sha256(self.rp_id.encode()).digest() + bytes([flags]) \
            + self.counter.to_bytes(4, "big")
        if attested:
            cose = {1: 2, 3: -7, -1: 1,
                    -2: self.q[0].to_bytes(32, "big"),
                    -3: self.q[1].to_bytes(32, "big")}
            out += b"\x00" * 16 + len(self.cred_id).to_bytes(2, "big") \
                + self.cred_id + _cbor(cose)
        return out
    def _client_data(self, typ, challenge, origin=None):
        return _json.dumps({"type": typ, "challenge": challenge,
                            "origin": origin or self.origin,
                            "crossOrigin": False}).encode()
    def register_credential(self, challenge, origin=None):
        self.counter += 1
        att = _cbor({"fmt": "none", "attStmt": {},
                     "authData": self._auth_data(0x41, attested=True)})
        return {"id": mod.b64u(self.cred_id), "response": {
            "clientDataJSON": mod.b64u(self._client_data("webauthn.create", challenge, origin)),
            "attestationObject": mod.b64u(att)}}
    def login_credential(self, challenge, origin=None, bad_sig=False):
        self.counter += 1
        auth_data = self._auth_data(0x01)
        client = self._client_data("webauthn.get", challenge, origin)
        signed = auth_data + hashlib.sha256(client).digest()
        z = int.from_bytes(hashlib.sha256(signed).digest(), "big")
        k = 0xABCDEF1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF1234567890 % self.n
        prime, a, _b, gx, gy, n = mod._P256
        r = mod._ec_mul(k, (gx, gy), prime, a)[0] % n
        s = pow(k, -1, n) * (z + r * self.d) % n
        if bad_sig:
            s = (s + 1) % n
        def der_int(x):
            b = x.to_bytes((x.bit_length() + 7) // 8 or 1, "big")
            if b[0] & 0x80: b = b"\x00" + b
            return b"\x02" + bytes([len(b)]) + b
        body = der_int(r) + der_int(s)
        sig = b"\x30" + bytes([len(body)]) + body
        return {"id": mod.b64u(self.cred_id), "response": {
            "clientDataJSON": mod.b64u(client),
            "authenticatorData": mod.b64u(auth_data),
            "signature": mod.b64u(sig)}}

def make_auth(tmp, passcode="test-passcode-123"):
    env = {"CASU_UI_PASSCODE_HASH": hashlib.sha256(passcode.encode()).hexdigest(),
           "CASU_UI_SECRET": "test-secret-not-real",
           "CASU_AUTH_STORE": str(_Path(tmp) / "passkeys.json"),
           "CASU_PANEL_ENV": "preview",
           "CASU_PASSKEY_ORIGINS": "https://infra.preview.casuconsulto.click,https://infra.casuconsulto.click,https://harness.casuconsulto.click"}
    return mod.Auth(env=env)

class AuthTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.auth = make_auth(self.tmp)
    def test_not_configured_fails_closed(self):
        a = mod.Auth(env={})
        self.assertFalse(a.configured)
        self.assertFalse(a.passcode_matches("anything"))
        self.assertEqual(a.passkey_action({"action": "login-options"}, False)[0], 503)
    def test_passcode_and_session(self):
        self.assertTrue(self.auth.passcode_matches(" test-passcode-123 "))
        self.assertFalse(self.auth.passcode_matches("wrong"))
        token, _exp = self.auth.sign_session()
        self.assertTrue(self.auth.verify_session(token))
        self.assertFalse(self.auth.verify_session(token + "x"))
        self.assertTrue(self.auth.authed({"cookie": f"infra_session={token}"}))
        self.assertFalse(self.auth.authed({"cookie": "infra_session=nope"}))
    def test_rate_limit_brake(self):
        for _ in range(10):
            self.auth.note_fail("1.2.3.4")
        self.assertTrue(self.auth.rate_limited("1.2.3.4"))
        self.auth.note_success("1.2.3.4")
        self.assertFalse(self.auth.rate_limited("1.2.3.4"))
    def test_passkey_register_login_flow(self):
        authn = SyntheticAuthenticator()
        # enrollment requires session
        code, _ = self.auth.passkey_action({"action": "register-options"}, authed=False)
        self.assertEqual(code, 401)
        code, opts = self.auth.passkey_action({"action": "register-options"}, authed=True)
        self.assertEqual(code, 200)
        self.assertEqual(opts["options"]["rp"]["id"], "infra.preview.casuconsulto.click")
        # discoverable required: one synced passkey, any device
        sel = opts["options"]["authenticatorSelection"]
        self.assertEqual(sel["residentKey"], "required")
        self.assertTrue(sel["requireResidentKey"])
        cred = authn.register_credential(opts["options"]["challenge"])
        code, out = self.auth.passkey_action(
            {"action": "register", "token": opts["token"], "credential": cred,
             "label": "test", "transports": ["internal", "bogus"]}, authed=True)
        self.assertEqual((code, out["count"]), (200, 1), out)
        # login public, mints session flag for handler
        code, opts = self.auth.passkey_action({"action": "login-options"}, authed=False)
        self.assertEqual(code, 200)
        # discoverable/usernameless (oz 2026-12-22): empty allowlist,
        # platform offers only this host's passkey (per-host rp);
        # store-id allowlist offered nothing on iphone
        self.assertEqual(opts["options"]["allowCredentials"], [])
        cred = authn.login_credential(opts["options"]["challenge"])
        code, out = self.auth.passkey_action(
            {"action": "login", "token": opts["token"], "credential": cred}, authed=False)
        self.assertEqual(code, 200, out)
        self.assertTrue(out["login"])
        # list/remove session-gated
        self.assertEqual(self.auth.passkey_action({"action": "list"}, False)[0], 401)
        code, out = self.auth.passkey_action({"action": "list"}, True)
        self.assertEqual(out["credentials"][0]["label"], "test")
        code, out = self.auth.passkey_action(
            {"action": "remove", "id": out["credentials"][0]["id"]}, True)
        self.assertEqual(out["count"], 0)
    def test_passkey_refusals(self):
        authn = SyntheticAuthenticator()
        code, opts = self.auth.passkey_action({"action": "register-options"}, True)
        cred = authn.register_credential(opts["options"]["challenge"],
                                         origin="https://evil.example")
        code, out = self.auth.passkey_action(
            {"action": "register", "token": opts["token"], "credential": cred}, True)
        self.assertEqual(code, 400)
        self.assertIn("origin", out["error"])
        code, opts = self.auth.passkey_action({"action": "register-options"}, True)
        cred = authn.register_credential(opts["options"]["challenge"])
        self.auth.passkey_action({"action": "register", "token": opts["token"],
                                  "credential": cred}, True)
        code, opts = self.auth.passkey_action({"action": "login-options"}, False)
        cred = authn.login_credential(opts["options"]["challenge"], bad_sig=True)
        code, out = self.auth.passkey_action(
            {"action": "login", "token": opts["token"], "credential": cred}, False)
        self.assertEqual(code, 401)
        # unknown credential
        code, opts = self.auth.passkey_action({"action": "login-options"}, False)
        cred = authn.login_credential(opts["options"]["challenge"])
        cred["id"] = mod.b64u(b"unknown-credential")
        code, out = self.auth.passkey_action(
            {"action": "login", "token": opts["token"], "credential": cred}, False)
        self.assertEqual(code, 401); self.assertIn("enroll passkey on this device", out["error"])
    def test_per_host_rp_isolation(self):
        # oz 2026-12-22: shared apex rp meant enrolling infra would
        # overwrite the harness resident credential. per-host rp:
        # infra enroll leaves harness slot/store scope untouched,
        # legacy apex records are excluded, cross-host login refused.
        infra = SyntheticAuthenticator(rp_id="infra.casuconsulto.click",
                                       origin="https://infra.casuconsulto.click")
        code, opts = self.auth.passkey_action(
            {"action": "register-options"}, True,
            origin="https://infra.casuconsulto.click")
        self.assertEqual(opts["options"]["rp"]["id"], "infra.casuconsulto.click")
        self.assertEqual(opts["options"]["excludeCredentials"], [])
        cred = infra.register_credential(opts["options"]["challenge"])
        code, out = self.auth.passkey_action(
            {"action": "register", "token": opts["token"], "credential": cred}, True)
        self.assertEqual((code, out["count"]), (200, 1), out)
        stored = self.auth.load_creds()
        self.assertEqual(stored[0]["rp_id"], "infra.casuconsulto.click")
        # harness scope: no exclude of infra cred, login rp is harness
        code, opts = self.auth.passkey_action(
            {"action": "register-options"}, True,
            origin="https://harness.casuconsulto.click")
        self.assertEqual(opts["options"]["rp"]["id"], "harness.casuconsulto.click")
        self.assertEqual(opts["options"]["excludeCredentials"], [])
        code, out = self.auth.passkey_action(
            {"action": "list"}, True, origin="https://harness.casuconsulto.click")
        self.assertEqual(out["credentials"], [])
        # infra credential cannot log in at harness origin
        code, opts = self.auth.passkey_action(
            {"action": "login-options"}, False,
            origin="https://harness.casuconsulto.click")
        self.assertEqual(opts["options"]["rpId"], "harness.casuconsulto.click")
        cred = infra.login_credential(opts["options"]["challenge"],
                                      origin="https://harness.casuconsulto.click")
        code, out = self.auth.passkey_action(
            {"action": "login", "token": opts["token"], "credential": cred}, False)
        self.assertEqual(code, 400)  # rp id hash mismatch
        # legacy apex record (no rp_id) never matches a per-host scope
        creds = self.auth.load_creds()
        creds.append({"id": "legacy-apex", "alg": -7, "counter": 1})
        self.auth.save_creds(creds)
        code, out = self.auth.passkey_action(
            {"action": "list"}, True, origin="https://infra.casuconsulto.click")
        self.assertEqual([c["id"] for c in out["credentials"]],
                         [stored[0]["id"]])
        self.assertEqual(self.auth.summary()["enrolled_by_rp"],
                         {"infra.casuconsulto.click": 1,
                          "casuconsulto.click (legacy apex)": 1})
    def test_prod_pill_strip(self):
        page = 'x<div aria-label="under development" style="p">◆ under development · preview · live server data</div>y'
        self.assertNotIn("under development", mod.inject_environment(page, "prod"))
        self.assertIn("under development", mod.inject_environment(page, "preview"))

class AuthHttpTest(unittest.TestCase):
    def test_http_gate_flow(self):
        import threading, urllib.request, urllib.error
        from http.server import ThreadingHTTPServer
        tmp = _Path(tempfile.mkdtemp())
        root = tmp / "dist" / "preview-dist"
        (root / "api").mkdir(parents=True)
        (root / "index.html").write_text("<main>casu admin panel doctor debt ledger</main>")
        (root / "login.html").write_text("<main>casu admin panel — login unlock with passkey</main>")
        (root / "api" / "panel.json").write_text('{"generated_at":"2026-12-19T00:00:00Z"}')
        token = tmp / ".deploy-token"; token.write_text("token=test\n")
        auth = make_auth(str(tmp))
        orig = mod.fetch_live_bundles
        mod.fetch_live_bundles = lambda cache_seconds=5: {"ec2": BUNDLE, "cloudzy": BUNDLE}
        server = ThreadingHTTPServer(("127.0.0.1", 0), mod.make_handler(root, token, auth=auth))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_address[1]}"
        def call(path, method="GET", body=None, cookie=None):
            req = urllib.request.Request(base + path, method=method,
                data=_json.dumps(body).encode() if body is not None else None,
                headers={"content-type": "application/json",
                         **({"cookie": cookie} if cookie else {})})
            try:
                with urllib.request.urlopen(req, timeout=5) as r:
                    return r.status, _json.loads(r.read() or b"{}"), r.headers.get("set-cookie")
            except urllib.error.HTTPError as e:
                return e.code, _json.loads(e.read() or b"{}"), e.headers.get("set-cookie")
        def raw(path, cookie=None):
            req = urllib.request.Request(base + path, headers={**( {"cookie": cookie} if cookie else {})})
            class NoRedirect(urllib.request.HTTPRedirectHandler):
                def redirect_request(self, *a, **k): return None
            opener = urllib.request.build_opener(NoRedirect)
            try:
                with opener.open(req, timeout=5) as r:
                    return r.status, r.read().decode(), r.headers.get("location")
            except urllib.error.HTTPError as e:
                return e.code, e.read().decode(), e.headers.get("location")
        try:
            # logged out: sensitive absent (oz 2026-12-22) — panel
            # routes redirect to /login, payloads 401, health minimal
            code, body, loc = raw("/")
            self.assertEqual((code, loc), (302, "/login?next=overview"))
            self.assertNotIn("doctor", body)
            code, body, loc = raw("/host-audit")
            self.assertEqual((code, loc), (302, "/login?next=host-audit"))
            code, body, _ = raw("/login")
            self.assertEqual(code, 200); self.assertIn("login", body)
            self.assertNotIn("doctor debt", body)
            self.assertEqual(call("/api/panel.json")[0], 401)
            self.assertEqual(call("/api/audit.json")[0], 401)
            self.assertEqual(call("/api/audit/run", "POST", {"host": "ec2", "collectors": ["cpu"]})[0], 401)
            code, out, _ = call("/healthz")
            self.assertTrue(out["auth_configured"])
            self.assertNotIn("structure_count", out)
            self.assertEqual(call("/api/private.json")[0], 401)
            self.assertEqual(call("/api/actions", "POST", {})[0], 401)
            code, out, _ = call("/api/auth")
            self.assertEqual((code, out["authed"], out["auth"]["configured"]), (200, False, True))
            self.assertEqual(call("/api/auth", "POST", {"passcode": "wrong"})[0], 401)
            code, out, cookie = call("/api/auth", "POST", {"passcode": "test-passcode-123"})
            self.assertEqual(code, 200)
            self.assertIn("infra_session=", cookie)
            self.assertIn("HttpOnly", cookie)
            session = cookie.split(";")[0]
            code, out, _ = call("/api/private.json", cookie=session)
            self.assertEqual((code, out["mode"]), (200, "private (session)"))
            code, out, _ = call("/api/actions", "POST", {"action": "deploy"}, cookie=session)
            self.assertEqual(code, 400)  # unknown action refused, catalog only
            code, out, _ = call("/api/auth/passkey", "POST", {"action": "login-options"})
            self.assertEqual((code, out["options"]["rpId"]), (200, "infra.preview.casuconsulto.click"))
            self.assertEqual(call("/api/auth/passkey", "POST",
                                  {"action": "register-options"})[0], 401)
            code, body, _ = raw("/", cookie=session)
            self.assertEqual(code, 200); self.assertIn("doctor debt", body)
            self.assertEqual(call("/api/panel.json", cookie=session)[0], 200)
            code, out, _ = call("/healthz", cookie=session)
            self.assertTrue(out["auth_configured"])
        finally:
            server.shutdown()
            mod.fetch_live_bundles = orig

class EmbedAssetsHttpTest(unittest.TestCase):
    def test_assets_served_traversal_refused(self):
        import tempfile, urllib.request, urllib.error
        from http.server import ThreadingHTTPServer
        from pathlib import Path as _P
        with tempfile.TemporaryDirectory() as td:
            root = _P(td); (root / "assets").mkdir()
            (root / "assets" / "og.png").write_bytes(b"\x89PNG")
            (root / "assets" / "manifest.webmanifest").write_text("{}")
            (root / "index.html").write_text("panel")
            token = root / ".deploy-token"; token.write_text("token=x")
            server = ThreadingHTTPServer(("127.0.0.1", 0), mod.make_handler(root, token))
            import threading; threading.Thread(target=server.serve_forever, daemon=True).start()
            base = f"http://127.0.0.1:{server.server_address[1]}"
            try:
                with urllib.request.urlopen(base + "/assets/og.png") as r:
                    self.assertEqual(r.status, 200)
                    self.assertEqual(r.headers.get_content_type(), "image/png")
                with urllib.request.urlopen(base + "/assets/manifest.webmanifest") as r:
                    self.assertEqual(r.headers.get_content_type(), "application/manifest+json")
                for bad in ["/assets/../index.html", "/assets/nope.png", "/assets/og.txt"]:
                    try:
                        urllib.request.urlopen(base + bad); self.fail(bad)
                    except urllib.error.HTTPError as e:
                        self.assertEqual(e.code, 404)
            finally:
                server.shutdown()

class CollapsedSearchableLiveTest(unittest.TestCase):
    def test_live_rows_collapsed_searchable_labeled_wrapped(self):
        h = mod.render_live_html(BUNDLE)
        self.assertNotIn("<details open", h)
        self.assertEqual(h.count("data-search-item"), 4)  # structure/process/store/log
        for marker in ['data-search="ec2 structure casu', 'data-search="ec2 process python3',
                       'data-search="ec2 store casu', 'data-search="ec2 log casu']:
            self.assertIn(marker, h)
        self.assertEqual(h.count("<table"), h.count('class="table-scroll"'))
        self.assertEqual(h.count("<td"), h.count("<td data-label="))

RD_LIVE = {"live": True, "stale": False, "generated_at": "2026-12-20T20:00:00Z",
 "age_seconds": 60, "stale_after_seconds": 7200, "fetched_from": "cloudzy",
 "status": {"projects": 67, "manifest_version": 1, "byType": {"static": 40},
            "byTier": {"personal-canonical": 50}, "gh": {"authed": True, "available": True}},
 "doctor": {"ledger": [{"kind": "missing-index", "count": 62, "deadline": "preview: generous"}],
            "items": [{"name": "casu", "type": "system", "tier": "external", "hosting": "cloudzy",
                       "canonical_host": "infra.casuconsulto.click", "preview_host": None,
                       "flags": [{"kind": "missing-index"}]}]},
 "gitDiscord": [{"kind": "git-unpushed", "count": 3, "deadline": "preview: generous"}]}
AUDIT_FIXTURE = {"ec2": {"live": True, "fetched_at": "t", "collectors": {
  "load": {"collector": "load", "cost": "cheap", "ok": True, "description": "loadavg",
           "last_run": "2026-12-20T20:00:00Z", "age_seconds": 30, "trigger": "scheduled",
           "duration_ms": 2, "values": {"load_per_core": 0.5},
           "trend": {"key": "load_per_core", "last": 0.5, "previous": 0.4,
                     "delta_previous": 0.1, "spark": [0.4, 0.5]}, "detail": {}},
  "storage-audit": {"collector": "storage-audit", "cost": "heavy", "ok": True,
           "description": "where usage sits", "last_run": "2026-12-20T00:00:00Z",
           "age_seconds": 3600, "trigger": "scheduled", "duration_ms": 900,
           "values": {"scanned_bytes": 123}, "detail": {"top_dirs": [{"path": "/srv/projects", "bytes": 100}]},
           "trend": {"key": "scanned_bytes", "last": 123, "spark": [100, 123]}}}},
 "cloudzy": {"live": False, "error": "Timeout", "collectors": {}}}
class LiveRegistryDoctorAuditTest(unittest.TestCase):
    def test_live_injection_replaces_snapshot_sections(self):
        page = ("<!--casu-registry-doctor-source:start-->snap<!--casu-registry-doctor-source:end-->"
                "<!--casu-status:start-->oldstatus<!--casu-status:end-->"
                "<!--casu-doctor:start-->olddoctor<!--casu-doctor:end-->"
                "<!--casu-projects:start-->oldprojects<!--casu-projects:end-->"
                "<!--casu-git-discord:start-->oldgit<!--casu-git-discord:end-->")
        out = mod.inject_registry_doctor(page, RD_LIVE, "2026-12-20T00:00:00Z")
        self.assertIn("registry/doctor live", out); self.assertIn("67 projects", out)
        self.assertIn("missing-index", out); self.assertIn("casu", out)
        self.assertNotIn("oldstatus", out); self.assertNotIn("olddoctor", out)
    def test_stale_keeps_snapshot_labeled_not_current(self):
        page = ("<!--casu-registry-doctor-source:start-->snap<!--casu-registry-doctor-source:end-->"
                "<!--casu-doctor:start-->snapshotdoctor<!--casu-doctor:end-->")
        rd = dict(RD_LIVE, live=False, stale=True, age_seconds=99999)
        out = mod.inject_registry_doctor(page, rd, "2026-12-20T00:00:00Z")
        self.assertIn("stale fallback, not current", out); self.assertIn("snapshotdoctor", out)
        out2 = mod.inject_registry_doctor(page, {"live": False, "error": "Timeout"}, "snap")
        self.assertIn("unavailable", out2); self.assertIn("snapshotdoctor", out2)
    def test_audit_data_embed_for_client_viewers(self):
        # viewer layer is client-side (src/audit-viewers.js); hosted
        # server embeds captured data only, no python markup mirror
        h = mod.audit_data_html(AUDIT_FIXTURE)
        for marker in ['id="audit-live"', 'id="audit-data"', "/srv/projects",
                       "2026-12-20T20:00:00Z", "/api/audit.json"]:
            self.assertIn(marker, h)
        self.assertNotIn("data-audit-run", h)
        page = "<!--casu-audit:start-->old<!--casu-audit:end-->"
        out = mod.inject_audit(page, AUDIT_FIXTURE)
        self.assertIn('id="audit-data"', out); self.assertNotIn("old", out)
        evil = mod.audit_data_html({"ec2": {"live": False, "error": "</script><b>"}})
        self.assertNotIn("</script><b>", evil)
    def test_merge_and_health_carry_live_sources(self):
        bundles = {"ec2": BUNDLE, "cloudzy": BUNDLE, "registry_doctor": RD_LIVE, "audit": AUDIT_FIXTURE}
        merged = mod.merge_panel_json({"generated_at": "snap", "status": {"projects": 1},
                                       "doctor": {"ledger": []}}, BUNDLE, bundles)
        self.assertEqual(merged["status"]["projects"], 67)
        self.assertIn("live vm-computed", merged["data_sources"]["registry_doctor"])
        h = mod.health_payload(BUNDLE, bundles)
        self.assertTrue(h["registry_doctor"]["live"]); self.assertEqual(h["registry_doctor"]["projects"], 67)
        self.assertEqual(h["audit"]["ec2"]["collectors_with_data"], 2)
        self.assertEqual(h["audit"]["ec2"]["storage_audit_last_run"], "2026-12-20T00:00:00Z")
