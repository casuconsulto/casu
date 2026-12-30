import importlib.util, unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location("preview_server", Path(__file__).parent.parent / "scripts" / "preview-server.py")
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
BUNDLE = {"live": True, "fetched_at": "2026-12-19T23:20:00Z", "endpoint": "https://api.casuconsulto.click/casu/status.json",
 "status": {"generated_at": "2026-12-19T23:20:00Z", "source": "ec2 server structure derived, registry fallback in vm casu", "structure_count": 2, "processes_total": 9, "stores_count": 1, "logs_count": 1,
            "units_running": 62, "units_failed": [],
            "host": {"loadavg": [0.1, 0.2, 0.3], "load_per_core": 0.05, "disk_free_ratio": 0.15,
                     "mem_total_kb": 931292, "mem_available_kb": 231116,
                     "memory": {"MemTotal": "931292 kB", "MemFree": "47792 kB", "MemAvailable": "231116 kB"}},
            "auth": "public read-only summary, sensitive fields excluded; auth owed before actions/private fields"},
 "structure": {"items": [{"name": "casu", "markers": ["app.py"], "units": ["casu.service"], "has_data": True}]},
 "processes": {"total": 9, "by_name": {"python3": 4}},
 "stores": {"items": [{"project": "casu", "file": "data/x.db", "bytes": 3, "mtime": "2026-12-19T00:00:00Z"}]},
 "logs": {"items": [{"project": "casu", "file": "x.log", "bytes": 2, "mtime": "2026-12-19T00:00:00Z"}]}}
class PreviewLiveTest(unittest.TestCase):
    def test_render_live_plain_no_mockup_language(self):
        # oz 2026-12-23: plain status/cards/tables; bundle source/auth/
        # endpoint strings and raw iso/meminfo never render
        h = mod.render_live_html(BUNDLE)
        for marker in ["● live · dec 19, 2026, 5:20 pm cst", "load/core 5%",
                       "units running 62", "● no failed units",
                       "226 MB available of 909 MB", "hosted structure",
                       "processes", "state stores", "logs (1)",
                       "casu.service", "python3"]:
            self.assertIn(marker, h)
        for banned in ["live fetched", "source label", "server generated",
                       "freshness", "at request", "content never shown",
                       "log inventory", "public read-only",
                       "sensitive fields excluded", "auth owed",
                       "registry fallback", "structure derived",
                       "MemTotal", "MemFree", "MemAvailable",
                       "2026-12-19T", "api.casuconsulto.click/casu/status.json"]:
            self.assertNotIn(banned, h)
    def test_inject_replaces_marker(self):
        page = "a<!--casu-live-server:start-->old<!--casu-live-server:end-->b"
        out = mod.inject_live_html(page, BUNDLE)
        self.assertNotIn("old", out); self.assertIn("● live", out); self.assertNotIn("live fetched", out)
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
        self.assertIn("unreachable", out); self.assertIn("may be stale", out)
        for banned in ["live-failure", "band 0", "at request time", "build-time"]:
            self.assertNotIn(banned, out)
        self.assertEqual(mod.inject_problems_banner(page, BUNDLE), page)
    def test_fallback_labeled_not_live(self):
        h = mod.render_live_html({"live": False, "error": "Timeout", "fetched_at": "t"})
        self.assertIn("unavailable", h); self.assertNotIn("fallback snapshot", h)

class ActionsV2Test(unittest.TestCase):
    def _server(self, tmp, dns_transport=None,
                settings_transport=None):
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
                                     mod.make_handler(root, token, auth=auth,
                                                      dns_transport=dns_transport,
                                                      settings_transport=settings_transport))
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
        root = Path(__file__).parent.parent
        panel_js = (root / "src" / "panel.js").read_text() + (root / "src" / "panel-actions.js").read_text()
        for aid in mod.ACTION_IDS:
            self.assertIn(f'id: "{aid}"', panel_js)
        self.assertEqual(mod.ACTION_IDS,
                         ["audit-run", "registry-doctor-refresh", "cloudzy-watch",
                          "rag-reindex", "delegate-ingest", "publish-doctor",
                          "report-generate", "schedule-create",
                          "schedule-cancel"])
        self.assertEqual(mod.VM_ACTIONS,
                         ["rag-reindex", "delegate-ingest", "publish-doctor",
                          "report-generate"])
        for src in ("src/panel.js", "scripts/preview-server.py"):
            text = (Path(__file__).parent.parent / src).read_text().lower()
            self.assertNotIn("not wired", text, src)
            self.assertNotIn("not-wired", text, src)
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
                self.assertEqual(out["queue"], [])
                self.assertEqual(out["results"], [])
                self.assertEqual(out["schedules"], [])
                self.assertEqual(out["reports"], [])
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
        self.assertNotIn("source label", out)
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
        page = ('x<div class="under-dev" aria-label="preview">◆ preview</div>'
                '<header><h1>casu admin panel</h1><span class="muted">preview</span></header>'
                '<footer class="muted">preview · generated dec 22, 2026, 3:07 am cst</footer>y')
        prod = mod.inject_environment(page, "prod")
        self.assertNotIn("◆ preview", prod)
        # header marker and footer agree (oz 2026-12-23 screenshot)
        self.assertIn('<span class="muted">canonical</span>', prod)
        self.assertNotIn('<span class="muted">preview</span>', prod)
        self.assertIn(">canonical · generated dec 22, 2026, 3:07 am cst</footer>", prod)
        self.assertIn("◆ preview", mod.inject_environment(page, "preview"))
        self.assertEqual(mod.local_time_label("2026-12-22T09:07:45.663Z"),
                         "dec 22, 2026, 3:07 am cst")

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
        self.assertIn("registry/doctor live · generated dec 20, 2026, 2:00 pm cst · 67 projects", out)
        self.assertNotIn("vm-computed", out); self.assertNotIn("fetched at request", out)
        self.assertIn("missing-index", out); self.assertIn("casu", out)
        self.assertNotIn("oldstatus", out); self.assertNotIn("olddoctor", out)
    def test_stale_keeps_snapshot_labeled_not_current(self):
        page = ("<!--casu-registry-doctor-source:start-->snap<!--casu-registry-doctor-source:end-->"
                "<!--casu-doctor:start-->snapshotdoctor<!--casu-doctor:end-->")
        rd = dict(RD_LIVE, live=False, stale=True, age_seconds=99999)
        out = mod.inject_registry_doctor(page, rd, "2026-12-20T00:00:00Z")
        self.assertIn("registry/doctor stale · generated dec 20, 2026, 2:00 pm cst", out)
        self.assertIn("snapshotdoctor", out)
        out2 = mod.inject_registry_doctor(page, {"live": False, "error": "Timeout"},
                                          "2026-12-20T00:00:00Z")
        self.assertIn("registry/doctor stale · generated dec 19, 2026, 6:00 pm cst", out2)
        self.assertIn("snapshotdoctor", out2)
    def test_audit_data_embed_for_client_viewers(self):
        # viewer layer is client-side (src/audit-viewers.js); hosted
        # server embeds captured data only, no python markup mirror
        h = mod.audit_data_html(AUDIT_FIXTURE)
        for marker in ['id="audit-live"', 'id="audit-data"', "/srv/projects",
                       "2026-12-20T20:00:00Z", "◆ loading…"]:
            self.assertIn(marker, h)
        for banned in ["loading audit viewers", "live captured data",
                       "raw data: /api/audit.json"]:
            self.assertNotIn(banned, h)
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


class PanelActionsWiringTest(unittest.TestCase):
    """panel-actions queue/schedules (oz 2026-12-22): signed vm
    requests, schedule materialize, enqueue validation refusals."""
    def setUp(self):
        import os
        self._env = dict(os.environ)
        os.environ.pop("CASU_PANEL_ACTIONS_DIR", None)
        mod._actions_last.clear()
    def tearDown(self):
        import os
        os.environ.clear(); os.environ.update(self._env)
        mod._actions_last.clear()

    def test_signing_canonical_and_tamper_refused(self):
        seed = bytes(range(32))
        self.assertEqual(mod.canonical_json({"b": 1, "a": {"d": 2, "c": 3}}),
                         b'{"a":{"c":3,"d":2},"b":1}')
        req = {"v": 1, "id": "x", "action": "rag-reindex",
               "params": {"embed": True}, "nonce": "n"}
        signed, pub = mod.sign_panel_action_request(seed, req)
        # cross-checked by the independent passkey eddsa verifier
        self.assertTrue(mod.verify_panel_action_request(signed, pub))
        self.assertFalse(mod.verify_panel_action_request(
            {**signed, "params": {"embed": False}}, pub))
        self.assertFalse(mod.verify_panel_action_request(
            {**signed, "action": "publish-doctor"}, pub))
        self.assertFalse(mod.verify_panel_action_request(req, pub))

    def test_enqueue_validation_refusals(self):
        for action, params in [
                ("rag-reindex", {"embed": "yes"}),
                ("rag-reindex", {"embed": 1}),
                ("delegate-ingest", {"host": "moon"}),
                ("report-generate", {"kind": "weekly"}),
                ("publish-doctor", {"force": True}),
                ("audit-run", {"host": "both", "collectors": ["load"]}),
                ("deploy", {})]:
            with self.assertRaises(ValueError, msg=f"{action} {params}"):
                mod.validate_action_params(action, params)
        self.assertEqual(mod.validate_action_params("rag-reindex", {}),
                         {"embed": False})
        self.assertEqual(mod.validate_action_params("delegate-ingest", {}),
                         {"host": "both"})
        self.assertEqual(mod.validate_action_params("report-generate", {}),
                         {"kind": "infra"})

    def test_enqueue_signed_outbox_key_layout_and_state(self):
        import os, stat
        with tempfile.TemporaryDirectory() as tmp:
            root = _Path(tmp) / "dist" / "preview-dist"
            auth = make_auth(tmp)
            first = mod.enqueue_vm_action(root, auth, "rag-reindex",
                                          {"embed": True},
                                          origin_host="infra.example")
            second = mod.enqueue_vm_action(root, auth, "delegate-ingest",
                                           {"host": "both"},
                                           origin_host="infra.example")
            queue_dir = _Path(tmp) / "panel-actions"
            self.assertEqual(mod.panel_actions_dir(root, auth), queue_dir)
            outbox = [_json.loads(l) for l in
                      (queue_dir / "outbox.jsonl").read_text().splitlines()]
            self.assertEqual([r["id"] for r in outbox],
                             [first["id"], second["id"]])
            for req in outbox:
                self.assertEqual(set(req), {"v", "id", "action", "params",
                    "created_at", "expires_at", "nonce", "origin_host",
                    "signature"})
                self.assertEqual(req["v"], 1)
                self.assertEqual(req["origin_host"], "infra.example")
                self.assertGreater(req["expires_at"], req["created_at"])
            # private beside auth store 0600, never in the queue dir;
            # public panel-actions.pub beside it and copied into dir
            priv = _Path(tmp) / "panel-actions.key"
            pub_file = _Path(tmp) / "panel-actions.pub"
            self.assertTrue(priv.is_file())
            self.assertEqual(stat.S_IMODE(priv.stat().st_mode), 0o600)
            self.assertFalse((queue_dir / "panel-actions.key").exists())
            self.assertEqual(pub_file.read_text(),
                             (queue_dir / "panel-actions.pub").read_text())
            pub = mod.unb64u(pub_file.read_text().strip())
            self.assertEqual(len(pub), 32)
            for req in outbox:
                self.assertTrue(mod.verify_panel_action_request(req, pub))
            # vm result + report: queue drops completed, report surfaces
            with (queue_dir / "results.jsonl").open("a") as f:
                f.write(_json.dumps({
                    "id": first["id"], "action": "report-generate",
                    "ok": True, "finished_at": "2026-12-22T01:00:00Z",
                    "lines": ["infra report", "● doctor ok"]}) + "\n")
            state = mod.actions_state(root, auth)
            self.assertEqual([q["id"] for q in state["queue"]],
                             [second["id"]])
            self.assertEqual(len(state["results"]), 1)
            self.assertEqual(state["reports"][0]["report"],
                             "infra report\n● doctor ok")
            self.assertEqual(state["schedules"], [])

    def test_actions_dir_env_override_key_stays_beside_auth(self):
        import os
        with tempfile.TemporaryDirectory() as tmp:
            root = _Path(tmp) / "dist"
            auth = make_auth(tmp)
            custom = _Path(tmp) / "custom-queue"
            os.environ["CASU_PANEL_ACTIONS_DIR"] = str(custom)
            try:
                mod.enqueue_vm_action(root, auth, "publish-doctor", {})
            finally:
                os.environ.pop("CASU_PANEL_ACTIONS_DIR", None)
            self.assertTrue((custom / "outbox.jsonl").is_file())
            self.assertTrue((_Path(tmp) / "panel-actions.key").is_file())
            self.assertFalse((custom / "panel-actions.key").exists())

    def test_schedule_validation_refusals(self):
        now = 1_800_000_000
        future = mod._iso(now + 3600)
        base = {"action": "rag-reindex", "params": {"embed": False},
                "cadence": "daily", "at": future}
        self.assertEqual(mod.validate_schedule_spec(base, now=now)["at"],
                         future)
        for spec in [{**base, "action": "deploy"},
                     {**base, "action": "schedule-create"},
                     {**base, "cadence": "hourly"},
                     {**base, "at": mod._iso(now - 60)},
                     {**base, "at": "not-a-time"},
                     {**base, "params": {"embed": "yes"}},
                     {**base, "cadence": "interval"},
                     {**base, "cadence": "interval", "interval_hours": 0},
                     {**base, "interval_hours": 6}]:
            with self.assertRaises(ValueError, msg=str(spec)):
                mod.validate_schedule_spec(spec, now=now)
        ok = mod.validate_schedule_spec(
            {**base, "cadence": "interval", "interval_hours": 6}, now=now)
        self.assertEqual(ok["interval_hours"], 6)

    def test_schedule_materialize_vm_once_and_panel_daily(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = _Path(tmp) / "dist"
            auth = make_auth(tmp)
            t0 = 1_800_000_000
            once = mod.create_schedule(root, auth, {
                "action": "rag-reindex", "params": {"embed": True},
                "cadence": "once", "at": mod._iso(t0 + 10)}, now=t0)
            self.assertEqual(mod.materialize_due_schedules(
                root, auth, now=t0 + 5), [])
            fired = mod.materialize_due_schedules(root, auth, now=t0 + 20)
            self.assertEqual(len(fired), 1)
            self.assertEqual((fired[0]["status"], fired[0]["queued"]),
                             (202, True))
            outbox = [_json.loads(l) for l in
                      (_Path(tmp) / "panel-actions" / "outbox.jsonl")
                      .read_text().splitlines()]
            self.assertEqual(outbox[0]["id"], fired[0]["id"])
            self.assertEqual(outbox[0]["params"], {"embed": True})
            sched = mod.load_schedules(root, auth)[0]
            self.assertEqual(sched["id"], once["id"])
            self.assertFalse(sched["enabled"])  # once disables after fire
            self.assertIsNone(sched["next_run"])
            self.assertEqual(mod.materialize_due_schedules(
                root, auth, now=t0 + 30), [])
            # daily panel-side: missed slots skipped, fires once
            mod.create_schedule(root, auth, {
                "action": "cloudzy-watch", "params": {},
                "cadence": "daily", "at": mod._iso(t0 + 10)}, now=t0)
            calls = []
            def runner(action, body, root_):
                calls.append(action)
                return 200, {"lines": ["● ok"]}
            fired = mod.materialize_due_schedules(
                root, auth, now=t0 + 10 + 2 * 86400, panel_runner=runner)
            self.assertEqual(calls, ["cloudzy-watch"])
            self.assertEqual(len(fired), 1)
            sched = [s for s in mod.load_schedules(root, auth)
                     if s["action"] == "cloudzy-watch"][0]
            self.assertTrue(sched["enabled"])
            self.assertEqual(sched["next_run"], mod._iso(t0 + 10 + 3 * 86400))
            self.assertTrue(sched["last_result"]["ok"])
            audit = mod.read_actions_audit(root, auth)
            self.assertTrue(any(r["actor"] == "panel-schedule"
                                for r in audit))
            # interval advance
            mod.create_schedule(root, auth, {
                "action": "publish-doctor", "params": {},
                "cadence": "interval", "at": mod._iso(t0 + 3600),
                "interval_hours": 6}, now=t0)
            mod.materialize_due_schedules(root, auth,
                                          now=t0 + 3600 + 13 * 3600)
            sched = [s for s in mod.load_schedules(root, auth)
                     if s["action"] == "publish-doctor"][0]
            self.assertEqual(sched["next_run"],
                             mod._iso(t0 + 3600 + 18 * 3600))
            # cancel: disables, unknown refused
            cancelled = mod.cancel_schedule(root, auth, sched["id"])
            self.assertFalse(cancelled["enabled"])
            with self.assertRaises(ValueError):
                mod.cancel_schedule(root, auth, "no-such-id")

    def test_http_enqueue_schedule_and_refusals(self):
        import time as _time
        helper = ActionsV2Test()
        with tempfile.TemporaryDirectory() as tmp:
            server, root, auth, base = helper._server(tmp)
            try:
                code, _, cookie = helper._call(
                    base, "/api/auth", "POST",
                    {"passcode": "test-passcode-123"})
                self.assertEqual(code, 200)
                session = cookie.split(";")[0]
                # vm enqueue: 202 queued with id, visible in queue
                code, out, _ = helper._call(base, "/api/actions", "POST", {
                    "action": "rag-reindex", "confirm": True,
                    "embed": True}, cookie=session)
                self.assertEqual(code, 202, out)
                self.assertTrue(out["queued"])
                self.assertEqual(out["id"], out["result"]["id"])
                code, out, _ = helper._call(base, "/api/actions",
                                            cookie=session)
                self.assertEqual([q["action"] for q in out["queue"]],
                                 ["rag-reindex"])
                self.assertEqual(out["queue"][0]["origin_host"], "127.0.0.1")
                # validation refusals (before cooldown: rag just ran)
                for body in [
                        {"action": "rag-reindex", "confirm": True,
                         "embed": "yes"},
                        {"action": "delegate-ingest", "confirm": True,
                         "host": "moon"},
                        {"action": "report-generate", "confirm": True,
                         "kind": "weekly"},
                        {"action": "publish-doctor", "confirm": True,
                         "params": {"force": True}},
                        {"action": "schedule-cancel", "confirm": True,
                         "schedule_id": "nope"}]:
                    code, out, _ = helper._call(base, "/api/actions", "POST",
                                                body, cookie=session)
                    self.assertEqual(code, 400, body)
                # schedule create (nested spec) + cancel immediate
                future = mod._iso(_time.time() + 3600)
                code, out, _ = helper._call(base, "/api/actions", "POST", {
                    "action": "schedule-create", "confirm": True,
                    "params": {"action": "delegate-ingest",
                               "params": {"host": "both"},
                               "cadence": "daily", "at": future,
                               "interval_hours": None}}, cookie=session)
                self.assertEqual(code, 200, out)
                schedule_id = out["result"]["schedule_id"]
                code, out, _ = helper._call(base, "/api/actions",
                                            cookie=session)
                self.assertEqual([s["id"] for s in out["schedules"]],
                                 [schedule_id])
                self.assertTrue(out["schedules"][0]["enabled"])
                code, out, _ = helper._call(base, "/api/actions", "POST", {
                    "action": "schedule-cancel", "confirm": True,
                    "schedule_id": schedule_id}, cookie=session)
                self.assertEqual(code, 200, out)
                self.assertFalse(out["result"]["enabled"])
                # schedule refusals: unschedulable target, past at
                for spec in [
                        {"action": "deploy", "params": {},
                         "cadence": "once", "at": future},
                        {"action": "rag-reindex", "params": {},
                         "cadence": "once",
                         "at": mod._iso(_time.time() - 60)}]:
                    code, out, _ = helper._call(base, "/api/actions", "POST", {
                        "action": "schedule-create", "confirm": True,
                        "params": spec}, cookie=session)
                    self.assertEqual(code, 400, spec)
            finally:
                server.shutdown()

class HarnessLedgerTest(unittest.TestCase):
    """oz 2026-12-22: session-gated /api/harness-ledger.json proxying
    the harness infra report + ledger server-side; named error
    states, filter forwarding, token never in the payload."""
    ENV = {"CASU_HARNESS_URL": "https://harness.example/",
           "CASU_HARNESS_TOKEN": "test-harness-token-not-real"}
    REPORT = {"v": 1, "generated_at": "2026-12-22T22:00:00Z",
              "service": "343-harness",
              "providers": [{"family": "gemini", "entries": [
                  {"name": "gemini", "protocol": "gemini", "priority": 1,
                   "configured": True, "lanes": ["root"], "capabilities": [],
                   "model_pin": None, "in_rotation": True, "paused": False,
                   "cooling_down": False, "cooldown_remaining_secs": 0}]}],
              "usage": {}, "quotas": [], "health": {}}
    LEDGER = {"v": 1, "generated_at": "2026-12-22T22:00:00Z", "total": 1,
              "rows": [{"id": 1, "timestamp": "2026-12-22T21:59:00Z",
                        "client": "panel-test", "user": "oz",
                        "provider_entry": "gemini", "family": "gemini",
                        "key_alias": "gemini-1", "model": "gemini-test",
                        "requested_model": "gemini-test",
                        "served_model": "gemini-test", "prompt_tokens": 10,
                        "completion_tokens": 5, "total_tokens": 15,
                        "cost_usd": 0.001, "pricing_source": "test",
                        "status": "ok", "turn_type": "root",
                        "duration_ms": 120, "error": None,
                        "request_id": "r1", "task_id": None, "run_id": None}]}

    def test_unconfigured_named_no_fabricated_rows(self):
        for env in ({}, {"CASU_HARNESS_URL": "https://harness.example"},
                    {"CASU_HARNESS_TOKEN": "x"},
                    {"CASU_HARNESS_URL": "ftp://harness.example",
                     "CASU_HARNESS_TOKEN": "x"}):
            out = mod.harness_ledger_payload({}, env=env,
                                             fetch=lambda *a: self.fail("fetched"))
            self.assertFalse(out["ok"], env)
            self.assertEqual(out["error"], "harness_unconfigured", env)
            self.assertIsNone(out["report"]); self.assertIsNone(out["ledger"])

    def test_filter_forwarding_bearer_and_urls(self):
        calls = []
        def fake_fetch(url, token, timeout=mod.HARNESS_TIMEOUT_S):
            calls.append((url, token))
            return self.REPORT if url.endswith("/api/infra/report") else self.LEDGER
        out = mod.harness_ledger_payload(
            {"limit": ["100"], "offset": ["200"], "family": ["gemini"],
             "status": ["error"], "turn_type": ["root"], "q": ["gemini test"],
             "since": ["2026-12-22T00:00:00Z"], "until": [""],
             "evil": ["drop-me"], "token": ["drop-me-too"]},
            env=self.ENV, fetch=fake_fetch)
        self.assertTrue(out["ok"], out)
        self.assertEqual(out["report"], self.REPORT)
        self.assertEqual(out["ledger"], self.LEDGER)
        self.assertEqual(out["filters"], {
            "limit": "100", "offset": "200", "family": "gemini",
            "status": "error", "turn_type": "root", "q": "gemini test",
            "since": "2026-12-22T00:00:00Z"})
        urls = sorted(u for u, _ in calls)
        self.assertEqual(urls[0], "https://harness.example/api/infra/ledger?"
                         "limit=100&offset=200&family=gemini&status=error&"
                         "turn_type=root&since=2026-12-22T00%3A00%3A00Z&"
                         "q=gemini+test")
        self.assertEqual(urls[1], "https://harness.example/api/infra/report")
        self.assertTrue(all(t == self.ENV["CASU_HARNESS_TOKEN"]
                            for _, t in calls))
        self.assertNotIn(self.ENV["CASU_HARNESS_TOKEN"], _json.dumps(out))

    def test_unreachable_and_partial_named_states(self):
        import urllib.error
        def down(url, token, timeout=mod.HARNESS_TIMEOUT_S):
            raise urllib.error.URLError("connection refused")
        out = mod.harness_ledger_payload({}, env=self.ENV, fetch=down)
        self.assertFalse(out["ok"])
        self.assertEqual(out["error"], "harness_ledger_unreachable")
        self.assertIn("harness_report_unreachable", out["detail"])
        self.assertIsNone(out["report"]); self.assertIsNone(out["ledger"])
        def ledger_503(url, token, timeout=mod.HARNESS_TIMEOUT_S):
            if url.endswith("/api/infra/report"):
                return self.REPORT
            raise urllib.error.HTTPError(url, 503, "down", None, None)
        out = mod.harness_ledger_payload({}, env=self.ENV, fetch=ledger_503)
        self.assertFalse(out["ok"])
        self.assertEqual(out["error"], "harness_ledger_http_503")
        self.assertEqual(out["report"], self.REPORT)  # answered half kept
        self.assertIsNone(out["ledger"])              # never fabricated

    def test_http_gate_401_then_authed_tenant_slug(self):
        import tempfile
        helper = ActionsV2Test()
        with tempfile.TemporaryDirectory() as tmp:
            server, root, auth, base = helper._server(tmp)
            orig_fetch = mod._fetch_harness_json
            orig_bundles = mod.fetch_live_bundles
            mod.fetch_live_bundles = lambda cache_seconds=5: {
                "ec2": BUNDLE, "cloudzy": BUNDLE}
            fetched = []
            def fake_fetch(url, token, timeout=mod.HARNESS_TIMEOUT_S):
                fetched.append(url)
                return self.REPORT if url.endswith("/report") else self.LEDGER
            mod._fetch_harness_json = fake_fetch
            old_env = {k: os.environ.get(k) for k in self.ENV}
            os.environ.update(self.ENV)
            try:
                # unauth: 401, payload absent, harness not fetched
                code, out, _ = helper._call(
                    base, "/api/harness-ledger.json?family=gemini")
                self.assertEqual(code, 401)
                self.assertNotIn("ledger", out); self.assertNotIn("report", out)
                self.assertEqual(fetched, [])
                code, _, cookie = helper._call(
                    base, "/api/auth", "POST", {"passcode": "test-passcode-123"})
                self.assertEqual(code, 200)
                session = cookie.split(";")[0]
                code, out, _ = helper._call(
                    base, "/api/harness-ledger.json?family=gemini&limit=100",
                    cookie=session)
                self.assertEqual(code, 200, out)
                self.assertTrue(out["ok"])
                self.assertEqual(out["ledger"]["total"], 1)
                self.assertEqual(out["filters"],
                                 {"family": "gemini", "limit": "100"})
                self.assertNotIn(self.ENV["CASU_HARNESS_TOKEN"],
                                 _json.dumps(out))
                # tenant inside host-audit, not its own tab slug
                self.assertNotIn("harness-ledger", mod.TAB_SLUGS)
                self.assertIn("host-audit", mod.TAB_SLUGS)
                import urllib.request, urllib.error
                class NoRedirect(urllib.request.HTTPRedirectHandler):
                    def redirect_request(self, *a, **k):
                        return None
                opener = urllib.request.build_opener(NoRedirect)
                try:
                    opener.open(base + "/host-audit", timeout=5)
                    self.fail("logged-out tab slug should redirect")
                except urllib.error.HTTPError as e:
                    self.assertEqual(e.code, 302)
                    self.assertIn("/login?next=host-audit",
                                  e.headers.get("location") or "")
                req = urllib.request.Request(
                    base + "/host-audit", headers={"cookie": session})
                with urllib.request.urlopen(req, timeout=5) as r:
                    self.assertEqual(r.status, 200)
                    self.assertIn("casu admin panel", r.read().decode())
            finally:
                server.shutdown()
                mod._fetch_harness_json = orig_fetch
                mod.fetch_live_bundles = orig_bundles
                for k, v in old_env.items():
                    if v is None:
                        os.environ.pop(k, None)
                    else:
                        os.environ[k] = v

class ElicitTenantTest(unittest.TestCase):
    """oz 2026-12-23: session-gated /api/elicit.json, server-side
    fetch, field allowlist, named errors, token never in payload."""
    ENV = {"CASU_ELICIT_URL": "https://elicit.example/",
           "CASU_ELICIT_TOKEN": "test-elicit-token-not-real"}

    def test_unconfigured_named_no_fabricated_sessions(self):
        for env in ({}, {"CASU_ELICIT_URL": "https://elicit.example"},
                    {"CASU_ELICIT_URL": "ftp://elicit.example",
                     "CASU_ELICIT_TOKEN": "x"}):
            out = mod.elicit_payload(env=env,
                                     fetch=lambda *a: self.fail("fetched"))
            self.assertFalse(out["ok"], env)
            self.assertEqual(out["error"], "elicit_unconfigured", env)
            self.assertIsNone(out["sessions"])

    def test_sessions_allowlisted_token_absent(self):
        calls = []
        def fake_fetch(url, token, timeout=mod.HARNESS_TIMEOUT_S):
            calls.append((url, token))
            if url.endswith("/healthz"):
                return {"ok": True, "channel": "prod",
                        "auth_configured": True}
            return {"sessions": [{"id": "s1", "title": "t",
                    "status": "open", "created_by": "tacitus",
                    "purpose": "long text stays out",
                    "progress": {"answered": 1, "total": 2}}]}
        out = mod.elicit_payload(env=self.ENV, fetch=fake_fetch)
        self.assertTrue(out["ok"], out)
        self.assertEqual(out["sessions"][0]["id"], "s1")
        self.assertNotIn("purpose", out["sessions"][0])
        self.assertNotIn("test-elicit-token-not-real", _json.dumps(out))
        self.assertTrue(all(t == "test-elicit-token-not-real"
                            for _, t in calls))

    def test_unreachable_named(self):
        def down(url, token, timeout=mod.HARNESS_TIMEOUT_S):
            raise OSError("nope")
        out = mod.elicit_payload(env=self.ENV, fetch=down)
        self.assertFalse(out["ok"])
        self.assertIn("elicit_sessions_unreachable", out["detail"])
        self.assertIsNone(out["sessions"])

class VaultTenantTest(unittest.TestCase):
    """oz 2026-12-23: session-gated /api/vault.json, server-side
    fetch, metadata allowlist (no ciphertext/pubkey/fill url),
    named errors, token never in payload."""
    ENV = {"CASU_VAULT_URL": "https://vault.example/",
           "CASU_VAULT_TOKEN": "test-vault-token-not-real"}

    def test_unconfigured_named_no_fabricated_requests(self):
        for env in ({}, {"CASU_VAULT_URL": "https://vault.example"},
                    {"CASU_VAULT_URL": "ftp://vault.example",
                     "CASU_VAULT_TOKEN": "x"}):
            out = mod.vault_payload(env=env,
                                    fetch=lambda *a: self.fail("fetched"))
            self.assertFalse(out["ok"], env)
            self.assertEqual(out["error"], "vault_unconfigured", env)
            self.assertIsNone(out["requests"])

    def test_requests_allowlisted_token_absent(self):
        calls = []
        def fake_fetch(url, token, timeout=mod.HARNESS_TIMEOUT_S):
            calls.append((url, token))
            if url.endswith("/api/doctor"):
                return {"flags": []}
            return {"requests": [{"id": "r1", "name": "demo-key",
                    "status": "pending", "recipient": "demo",
                    "scope": {"service": "demo"},
                    "ciphertext_b64": "CT-STAYS-OUT",
                    "recipient_pubkey_spki_b64": "PUB-STAYS-OUT",
                    "fill_url": "https://vault.example/f/r1?t=x",
                    "fields": [{"name": "API_KEY", "label": "API_KEY",
                                "kind": "secret", "required": True,
                                "value": "VALUE-STAYS-OUT"}]}]}
        out = mod.vault_payload(env=self.ENV, fetch=fake_fetch)
        self.assertTrue(out["ok"], out)
        self.assertEqual(out["requests"][0]["id"], "r1")
        dumped = _json.dumps(out)
        for banned in ("CT-STAYS-OUT", "PUB-STAYS-OUT",
                       "VALUE-STAYS-OUT", "fill_url",
                       "test-vault-token-not-real"):
            self.assertNotIn(banned, dumped)
        self.assertTrue(all(t == "test-vault-token-not-real"
                            for _, t in calls))

    def test_unreachable_named(self):
        def down(url, token, timeout=mod.HARNESS_TIMEOUT_S):
            raise OSError("nope")
        out = mod.vault_payload(env=self.ENV, fetch=down)
        self.assertFalse(out["ok"])
        self.assertIn("vault_requests_unreachable", out["detail"])
        self.assertIsNone(out["requests"])

class GoTenantTest(unittest.TestCase):
    """session-gated /api/go.json, server-side fetch of healthz
    + auth status, field allowlist, named errors. no token is
    held or sent panel-side: the agent token is create-only."""
    ENV = {"CASU_GO_URL": "https://go.example/"}

    def test_unconfigured_named_no_fabricated_status(self):
        for env in ({}, {"CASU_GO_URL": "ftp://go.example"}):
            out = mod.go_payload(env=env,
                                 fetch=lambda *a: self.fail("fetched"))
            self.assertFalse(out["ok"], env)
            self.assertEqual(out["error"], "go_unconfigured", env)
            self.assertIsNone(out["health"])
            self.assertIsNone(out["auth"])

    def test_status_allowlisted_no_token_sent(self):
        calls = []
        def fake_fetch(url, token, timeout=mod.HARNESS_TIMEOUT_S):
            calls.append((url, token))
            if url.endswith("/healthz"):
                return {"ok": True, "service": "go",
                        "auth_configured": True,
                        "secret_hint": "STAYS-OUT"}
            return {"configured": True,
                    "enrolled_by_rp": {"go.example": 1, "bad": "x"},
                    "rp_id": "per-host", "logged_in": True}
        out = mod.go_payload(env=self.ENV, fetch=fake_fetch)
        self.assertTrue(out["ok"], out)
        self.assertEqual(out["health"]["service"], "go")
        self.assertEqual(out["auth"]["enrolled_by_rp"],
                         {"go.example": 1})
        dumped = _json.dumps(out)
        for banned in ("STAYS-OUT", "logged_in"):
            self.assertNotIn(banned, dumped)
        self.assertTrue(all(t is None for _, t in calls))

    def test_unreachable_named(self):
        def down(url, token, timeout=mod.HARNESS_TIMEOUT_S):
            raise OSError("nope")
        out = mod.go_payload(env=self.ENV, fetch=down)
        self.assertFalse(out["ok"])
        self.assertIn("go_health_unreachable", out["detail"])
        self.assertIsNone(out["health"])

class DnsApiTest(unittest.TestCase):
    """oz 2026-12-23: session-gated /api/dns.json + POST /api/dns,
    porkbun v3 pk/sk server-side only, confirm on edit/delete,
    ttl floor clamp named, audit without secrets."""
    PK = "pk1_test-not-real"
    SK = "sk1_test-not-real"

    def _fake(self, calls, fail=False):
        def transport(url, headers, body, timeout):
            calls.append({"url": url, "headers": headers,
                          "body": body, "timeout": timeout})
            if fail:
                return 500, {"status": "ERROR",
                             "message": f"upstream said {self.SK}"}
            if "/dns/retrieve/" in url:
                return 200, {"status": "SUCCESS", "records": [
                    {"id": "11", "name": "casuconsulto.click",
                     "type": "A", "content": "172.86.85.253",
                     "ttl": "600", "prio": "0"},
                    {"id": "12", "name": "infra.casuconsulto.click",
                     "type": "A", "content": "172.86.85.253",
                     "ttl": "600", "prio": "0"},
                    {"id": "13", "name": "casuconsulto.click",
                     "type": "MX", "content": "mail.example",
                     "ttl": "3600", "prio": "10"}]}
            if "/dns/create/" in url:
                return 200, {"status": "SUCCESS", "id": 99}
            return 200, {"status": "SUCCESS"}
        return transport

    def _run(self, fn, fail=False, env=None):
        import os
        from unittest import mock
        helper = ActionsV2Test()
        calls = []
        with tempfile.TemporaryDirectory() as tmp:
            server, root, auth, base = helper._server(
                tmp, dns_transport=self._fake(calls, fail=fail))
            full_env = {"PORKBUN_API_KEY": self.PK,
                        "PORKBUN_SECRET_API_KEY": self.SK}
            if env is not None:
                full_env = env
            try:
                with mock.patch.dict(os.environ, full_env, clear=False):
                    if env is not None:
                        for name in ("PORKBUN_API_KEY",
                                     "PORKBUN_SECRET_API_KEY"):
                            if name not in env:
                                os.environ.pop(name, None)
                    code, _, cookie = helper._call(
                        base, "/api/auth", "POST",
                        {"passcode": "test-passcode-123"})
                    self.assertEqual(code, 200)
                    fn(helper, base, root, auth, cookie.split(";")[0],
                       calls)
            finally:
                server.shutdown()

    def _assert_no_keys(self, *objs):
        dumped = _json.dumps(objs)
        self.assertNotIn(self.PK, dumped)
        self.assertNotIn(self.SK, dumped)

    def test_unauth_401_no_upstream_call(self):
        def check(helper, base, root, auth, session, calls):
            self.assertEqual(helper._call(base, "/api/dns.json")[0], 401)
            self.assertEqual(helper._call(base, "/api/dns", "POST",
                {"action": "create", "name": "x", "type": "A",
                 "value": "192.0.2.1", "ttl": 600})[0], 401)
            self.assertEqual(calls, [])
        self._run(check)

    def test_list_normalized_headers_no_key_leakage(self):
        def check(helper, base, root, auth, session, calls):
            code, out, _ = helper._call(base, "/api/dns.json",
                                        cookie=session)
            self.assertEqual(code, 200, out)
            self.assertTrue(out["ok"])
            self.assertEqual(out["zone"], "casuconsulto.click")
            self.assertEqual(out["count"], 3)
            by_id = {r["id"]: r for r in out["records"]}
            self.assertEqual(by_id["11"]["name"], "casuconsulto.click")
            self.assertEqual(by_id["11"]["label"], "")
            self.assertEqual(by_id["12"]["label"], "infra")
            self.assertEqual(by_id["12"]["value"], "172.86.85.253")
            self.assertEqual(by_id["13"]["priority"], 10)
            self.assertEqual(by_id["13"]["ttl"], 3600)
            self.assertEqual(len(calls), 1)
            self.assertTrue(calls[0]["url"].endswith(
                "/api/json/v3/dns/retrieve/casuconsulto.click"))
            self.assertEqual(calls[0]["headers"],
                             {"x-api-key": self.PK,
                              "x-secret-api-key": self.SK})
            self.assertEqual(calls[0]["timeout"], mod.DNS_TIMEOUT_S)
            self._assert_no_keys(out)
        self._run(check)

    def test_unconfigured_named_no_upstream_call(self):
        def check(helper, base, root, auth, session, calls):
            code, out, _ = helper._call(base, "/api/dns.json",
                                        cookie=session)
            self.assertEqual(code, 200)
            self.assertFalse(out["ok"])
            self.assertEqual(out["error"], "dns_unconfigured")
            self.assertIn("PORKBUN_API_KEY", out["detail"])
            self.assertIn("PORKBUN_SECRET_API_KEY", out["detail"])
            self.assertEqual(out["records"], [])
            code, out, _ = helper._call(base, "/api/dns", "POST",
                {"action": "create", "name": "x", "type": "A",
                 "value": "192.0.2.1", "ttl": 600}, cookie=session)
            self.assertEqual(code, 503)
            self.assertEqual(out["error"], "dns_unconfigured")
            self.assertEqual(calls, [])
        self._run(check, env={})

    def test_create_edit_delete_confirm_csrf_audit(self):
        def check(helper, base, root, auth, session, calls):
            # csrf brakes like actions: bad origin, non-json
            code, _, _ = helper._call(base, "/api/dns", "POST",
                {"action": "create", "name": "x", "type": "A",
                 "value": "192.0.2.1", "ttl": 600}, cookie=session,
                headers={"origin": "https://evil.example"})
            self.assertEqual(code, 403)
            code, _, _ = helper._call(base, "/api/dns", "POST",
                {"action": "create", "name": "x", "type": "A",
                 "value": "192.0.2.1", "ttl": 600}, cookie=session,
                headers={"content-type": "text/plain"})
            self.assertEqual(code, 403)
            self.assertEqual(calls, [])
            # create: fqdn name normalized, ttl 60 clamps named
            code, out, _ = helper._call(base, "/api/dns", "POST",
                {"action": "create", "name": "Foo.casuconsulto.click",
                 "type": "a", "value": "192.0.2.1", "ttl": 60},
                cookie=session)
            self.assertEqual(code, 200, out)
            self.assertTrue(out["ok"])
            self.assertEqual(out["id"], "99")
            self.assertTrue(out["ttl_clamped"])
            self.assertIn("ttl_clamped_to_600", out["detail"])
            self.assertEqual(out["record"]["label"], "foo")
            self.assertEqual(out["record"]["ttl"], 600)
            self.assertTrue(calls[-1]["url"].endswith(
                "/dns/create/casuconsulto.click"))
            self.assertEqual(calls[-1]["body"],
                             {"name": "foo", "type": "A",
                              "content": "192.0.2.1", "ttl": "600"})
            # validation refusals never reach porkbun
            before = len(calls)
            for body in (
                    {"action": "create", "name": "bad name",
                     "type": "A", "value": "192.0.2.1", "ttl": 600},
                    {"action": "create", "name": "x", "type": "PTR",
                     "value": "192.0.2.1", "ttl": 600},
                    {"action": "create", "name": "x", "type": "A",
                     "value": "", "ttl": 600},
                    {"action": "create", "name": "x", "type": "A",
                     "value": "192.0.2.1", "ttl": "soon"},
                    {"action": "nuke", "confirm": True}):
                code, out, _ = helper._call(base, "/api/dns", "POST",
                                            body, cookie=session)
                self.assertEqual(code, 400, body)
                self.assertIn("dns_", out["error"])
            self.assertEqual(len(calls), before)
            # edit/delete: confirm required, then success
            for body in (
                    {"action": "edit", "id": "12", "name": "infra",
                     "type": "A", "value": "192.0.2.2", "ttl": 600},
                    {"action": "delete", "id": "12"}):
                code, out, _ = helper._call(base, "/api/dns", "POST",
                                            body, cookie=session)
                self.assertEqual(code, 400, body)
                self.assertIn("confirm_required", out["error"])
            self.assertEqual(len(calls), before)
            code, out, _ = helper._call(base, "/api/dns", "POST",
                {"action": "edit", "id": "12", "confirm": True,
                 "name": "infra", "type": "A", "value": "192.0.2.2",
                 "ttl": 900}, cookie=session)
            self.assertEqual(code, 200, out)
            self.assertTrue(calls[-1]["url"].endswith(
                "/dns/edit/casuconsulto.click/12"))
            self.assertEqual(calls[-1]["body"]["content"], "192.0.2.2")
            code, out, _ = helper._call(base, "/api/dns", "POST",
                {"action": "delete", "id": "12", "confirm": True},
                cookie=session)
            self.assertEqual(code, 200, out)
            self.assertTrue(out["deleted"])
            self.assertTrue(calls[-1]["url"].endswith(
                "/dns/delete/casuconsulto.click/12"))
            # audit appended beside instance, no secrets anywhere
            log = mod.actions_audit_path(root, auth)
            records = [_json.loads(l)
                       for l in log.read_text().splitlines()]
            dns_records = [r for r in records
                           if r["verb"] == "panel-dns"]
            verbs = [(r["action"], r["status"]) for r in dns_records]
            self.assertIn(("create", 200), verbs)
            self.assertIn(("edit", 400), verbs)
            self.assertIn(("delete", 200), verbs)
            self.assertTrue(any(r.get("ttl_clamped")
                                for r in dns_records))
            self._assert_no_keys(records, out)
        self._run(check)

    def test_upstream_failure_error_name_only(self):
        def check(helper, base, root, auth, session, calls):
            code, out, _ = helper._call(base, "/api/dns.json",
                                        cookie=session)
            self.assertEqual(code, 200)
            self.assertFalse(out["ok"])
            self.assertEqual(out["error"], "dns_list_http_500")
            self.assertEqual(out["records"], [])
            code, out, _ = helper._call(base, "/api/dns", "POST",
                {"action": "create", "name": "x", "type": "A",
                 "value": "192.0.2.1", "ttl": 600}, cookie=session)
            self.assertEqual(code, 502)
            self.assertEqual(out["error"], "dns_create_http_500")
            self._assert_no_keys(out)
            self.assertNotIn("upstream said", _json.dumps(out))
        self._run(check, fail=True)


class AgentSettingsTest(unittest.TestCase):
    """oz 2026-12-24: session-gated GET/PUT /page/settings/<node>
    proxied to the casu-mcp relay settings endpoint; contract
    shape allowlisted, bounds enforced, PUT audit-logged, token
    server-side only, named errors never fabricated settings."""
    GOOD = {"max_live_ssh": 2, "ssh_ttl_default_seconds": 3600,
            "ssh_ttl_max_seconds": 14400,
            "proposal_expiry_seconds": 900, "queue_max_queued": 8,
            "queued_ttl_seconds": 14400}
    TOKEN = "settings-token-not-real"

    def _fake(self, calls, mode="ok"):
        def transport(method, url, token, body, timeout):
            calls.append({"method": method, "url": url,
                          "token": token, "body": body,
                          "timeout": timeout})
            if mode == "down":
                raise ConnectionError("nope")
            if mode == "unknown":
                return 404, {"ok": False, "error": "no such node"}
            if mode == "badshape":
                return 200, {"node_id": "other",
                             "settings": dict(self.GOOD)}
            stored = dict(self.GOOD)
            if method == "PUT":
                stored.update(body["settings"])
            return 200, {"node_id": "lenovo", "settings": stored,
                         "updated_at": "2026-12-24T08:00:00Z",
                         "updated_by": "oz", "extra": "dropped"}
        return transport

    def _run(self, fn, mode="ok", env=None):
        import os
        from unittest import mock
        helper = ActionsV2Test()
        calls = []
        with tempfile.TemporaryDirectory() as tmp:
            server, root, auth, base = helper._server(
                tmp, settings_transport=self._fake(calls, mode))
            full_env = {"CASU_SETTINGS_RELAY_URL":
                        "https://relay.example/local-agent/relay/v1",
                        "CASU_SETTINGS_TOKEN": self.TOKEN}
            if env is not None:
                full_env = env
            try:
                with mock.patch.dict(os.environ, full_env, clear=False):
                    if env is not None:
                        for name in ("CASU_SETTINGS_RELAY_URL",
                                     "CASU_SETTINGS_TOKEN"):
                            if name not in env:
                                os.environ.pop(name, None)
                    code, _, cookie = helper._call(
                        base, "/api/auth", "POST",
                        {"passcode": "test-passcode-123"})
                    self.assertEqual(code, 200)
                    fn(helper, base, root, auth,
                       cookie.split(";")[0], calls)
            finally:
                server.shutdown()

    def test_unauth_401_no_upstream_call(self):
        def check(helper, base, root, auth, session, calls):
            self.assertEqual(
                helper._call(base, "/page/settings/lenovo")[0], 401)
            self.assertEqual(helper._call(
                base, "/page/settings/lenovo", "PUT",
                {"settings": self.GOOD})[0], 401)
            self.assertEqual(calls, [])
        self._run(check)

    def test_get_contract_allowlisted_token_server_side(self):
        def check(helper, base, root, auth, session, calls):
            code, out, _ = helper._call(base, "/page/settings/lenovo",
                                        cookie=session)
            self.assertEqual(code, 200, out)
            self.assertEqual(out["node_id"], "lenovo")
            self.assertEqual(out["settings"], self.GOOD)
            self.assertEqual(out["updated_by"], "oz")
            self.assertNotIn("extra", out)
            self.assertNotIn(self.TOKEN, _json.dumps(out))
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0]["method"], "GET")
            self.assertTrue(calls[0]["url"].endswith(
                "/local-agent/relay/v1/page/settings/lenovo"))
            self.assertEqual(calls[0]["token"], self.TOKEN)
        self._run(check)

    def test_put_validates_forwards_audits(self):
        def check(helper, base, root, auth, session, calls):
            bad = dict(self.GOOD, max_live_ssh=99)
            code, out, _ = helper._call(
                base, "/page/settings/lenovo", "PUT",
                {"node_id": "lenovo", "settings": bad},
                cookie=session)
            self.assertEqual(code, 400, out)
            self.assertEqual(out["error"], "settings_invalid")
            self.assertEqual(calls, [])  # refused before upstream
            code, out, _ = helper._call(
                base, "/page/settings/lenovo", "PUT",
                {"node_id": "lenovo",
                 "settings": dict(self.GOOD, max_live_ssh=3)},
                cookie=session)
            self.assertEqual(code, 200, out)
            self.assertEqual(out["settings"]["max_live_ssh"], 3)
            self.assertEqual(calls[0]["method"], "PUT")
            self.assertEqual(calls[0]["body"]["settings"]
                             ["max_live_ssh"], 3)
            self.assertNotIn(self.TOKEN, _json.dumps(out))
            records = mod.read_actions_audit(root, auth)
            puts = [r for r in records
                    if r["verb"] == "panel-settings"]
            self.assertEqual([(r["status"], r["ok"]) for r in puts],
                             [(200, True), (400, False)])  # newest first
            self.assertNotIn(self.TOKEN, _json.dumps(records))
        self._run(check)

    def test_put_csrf_origin_brake(self):
        def check(helper, base, root, auth, session, calls):
            code, _, _ = helper._call(
                base, "/page/settings/lenovo", "PUT",
                {"settings": self.GOOD}, cookie=session,
                headers={"origin": "https://evil.example"})
            self.assertEqual(code, 403)
            self.assertEqual(calls, [])
        self._run(check)

    def test_unknown_node_and_bad_shape_named(self):
        def check(helper, base, root, auth, session, calls):
            code, out, _ = helper._call(base, "/page/settings/ghost",
                                        cookie=session)
            self.assertEqual(code, 404)
            self.assertEqual(out["error"], "settings_node_unknown")
            self.assertNotIn("settings", out)
        self._run(check, mode="unknown")
        def check2(helper, base, root, auth, session, calls):
            code, out, _ = helper._call(base, "/page/settings/lenovo",
                                        cookie=session)
            self.assertEqual(code, 502)
            self.assertEqual(out["error"], "settings_bad_shape")
        self._run(check2, mode="badshape")

    def test_unreachable_named_no_fabricated_settings(self):
        def check(helper, base, root, auth, session, calls):
            code, out, _ = helper._call(base, "/page/settings/lenovo",
                                        cookie=session)
            self.assertEqual(code, 502)
            self.assertEqual(out["error"], "settings_unreachable")
            self.assertNotIn("settings", out)
        self._run(check, mode="down")

    def test_validate_bounds_and_cross_field(self):
        self.assertEqual(mod.validate_agent_settings(self.GOOD), [])
        self.assertTrue(mod.validate_agent_settings(
            dict(self.GOOD, ssh_ttl_default_seconds=99999)))
        self.assertTrue(mod.validate_agent_settings(
            dict(self.GOOD, max_live_ssh=True)))
        self.assertTrue(mod.validate_agent_settings(
            dict(self.GOOD, signable_slots=1)))
        self.assertTrue(mod.validate_agent_settings(None))
