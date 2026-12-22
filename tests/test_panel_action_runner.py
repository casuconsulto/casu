import base64, hashlib, importlib.util, json, tempfile, unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "panel_action_runner",
    Path(__file__).parent.parent / "scripts" / "panel-action-runner.py")
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)

# --- ed25519 signing, test-only (rfc 8032 reference math over runner curve) --
def _encode_point(P):
    x, y = P
    bits = [(y >> i) & 1 for i in range(255)] + [x & 1]
    return bytes(sum(bits[i * 8 + j] << j for j in range(8)) for i in range(32))

def keypair(seed32):
    h = hashlib.sha512(seed32).digest()
    a = 2**254 + sum(2**i * ((h[i // 8] >> (i % 8)) & 1) for i in range(3, 254))
    return a, _encode_point(mod._scalarmult(mod._B, a)), h[32:]

def sign(seed32, message):
    a, pk, prefix = keypair(seed32)
    r = int.from_bytes(hashlib.sha512(prefix + message).digest(), "little")
    r_enc = _encode_point(mod._scalarmult(mod._B, r))
    k = int.from_bytes(hashlib.sha512(r_enc + pk + message).digest(), "little")
    s = (r + k * a) % mod._L
    return pk, r_enc + s.to_bytes(32, "little")

SEED = bytes(range(32))
PK, _ = sign(SEED, b"")
NOW = datetime(2026, 12, 22, 3, 0, tzinfo=timezone.utc)
INSTANCE = mod.INSTANCES["preview"]

def make_req(base=NOW, **over):
    req = {"v": 1, "id": "req-00000001", "action": "rag-reindex",
           "params": {"embed": False},
           "created_at": (base - timedelta(minutes=1)).isoformat(),
           "expires_at": (base + timedelta(minutes=9)).isoformat(),
           "nonce": "n-1", "origin_host": INSTANCE["origin_host"]}
    req.update(over)
    _, sig = sign(SEED, mod.canonical_json(req))
    req["signature"] = base64.b64encode(sig).decode()
    return req

class Ed25519Test(unittest.TestCase):
    def test_rfc8032_vector(self):
        pk = bytes.fromhex("d75a980182b10ab7d54bfed3c964073a"
                           "0ee172f3daa62325af021a68f707511a")
        sig = bytes.fromhex(
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
            "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b")
        self.assertTrue(mod.ed25519_verify(pk, b"", sig))
        self.assertFalse(mod.ed25519_verify(pk, b"x", sig))

    def test_sign_verify_roundtrip_and_tamper(self):
        pk, sig = sign(SEED, b"hello")
        self.assertTrue(mod.ed25519_verify(pk, b"hello", sig))
        self.assertFalse(mod.ed25519_verify(pk, b"hellp", sig))
        bad = bytearray(sig); bad[40] ^= 1
        self.assertFalse(mod.ed25519_verify(pk, b"hello", bytes(bad)))

    def test_pubkey_formats(self):
        self.assertEqual(mod.parse_public_key(base64.b64encode(PK).decode()), PK)
        self.assertEqual(mod.parse_public_key(PK.hex()), PK)
        der = bytes.fromhex("302a300506032b6570032100") + PK
        pem = ("-----BEGIN PUBLIC KEY-----\n"
               + base64.b64encode(der).decode()
               + "\n-----END PUBLIC KEY-----\n")
        self.assertEqual(mod.parse_public_key(pem), PK)
        blob = (11).to_bytes(4, "big") + b"ssh-ed25519" \
            + (32).to_bytes(4, "big") + PK
        line = "ssh-ed25519 " + base64.b64encode(blob).decode() + " panel"
        self.assertEqual(mod.parse_public_key(line), PK)
        self.assertIsNone(mod.parse_public_key("nope"))
        self.assertIsNone(mod.parse_public_key(None))

class ValidateTest(unittest.TestCase):
    def test_valid_request(self):
        self.assertIsNone(mod.validate_request(make_req(), INSTANCE, PK, NOW))

    def test_bad_signature_refused(self):
        req = make_req()
        req["params"] = {"embed": True}  # tamper after signing
        self.assertIn("signature", mod.validate_request(req, INSTANCE, PK, NOW))
        other_pk, _ = sign(bytes([9]) * 32, b"")
        self.assertIn("signature",
                      mod.validate_request(make_req(), INSTANCE, other_pk, NOW))

    def test_expired_and_future_refused(self):
        req = make_req(expires_at=(NOW - timedelta(seconds=1)).isoformat())
        self.assertEqual(mod.validate_request(req, INSTANCE, PK, NOW), "expired")
        req = make_req(created_at=(NOW + timedelta(hours=1)).isoformat(),
                       expires_at=(NOW + timedelta(hours=2)).isoformat())
        self.assertIn("future", mod.validate_request(req, INSTANCE, PK, NOW))

    def test_allowlist_refusal(self):
        for action in ("deploy", "dns", "audit-run", "shell", ""):
            req = make_req(action=action, params={})
            self.assertIn("allowlist",
                          mod.validate_request(req, INSTANCE, PK, NOW), action)

    def test_param_schema_refusals(self):
        cases = [
            ({"action": "rag-reindex", "params": {"embed": "no"}}, "bool"),
            ({"action": "rag-reindex", "params": {"path": "/etc"}}, "unknown param"),
            ({"action": "delegate-ingest", "params": {}}, "missing required"),
            ({"action": "delegate-ingest", "params": {"host": "prod; rm -rf /"}},
             "must be one of"),
            ({"action": "report-generate", "params": {"kind": "secrets"}},
             "must be one of"),
            ({"action": "publish-doctor", "params": {"force": True}},
             "unknown param"),
        ]
        for over, needle in cases:
            self.assertIn(needle,
                          mod.validate_request(make_req(**over), INSTANCE, PK, NOW),
                          over)

    def test_origin_and_schema_refusals(self):
        req = make_req(origin_host="infra.casuconsulto.click")  # canonical req on preview
        self.assertIn("origin_host", mod.validate_request(req, INSTANCE, PK, NOW))
        self.assertIn("unsupported v",
                      mod.validate_request(make_req(v=2), INSTANCE, PK, NOW))
        self.assertIn("bad id",
                      mod.validate_request(make_req(id="../x"), INSTANCE, PK, NOW))
        self.assertIn("no usable",
                      mod.validate_request(make_req(), INSTANCE, None, NOW))

class ArgvTest(unittest.TestCase):
    def test_fixed_argv_mapping(self):
        base = ["bun", "run", "src/casu.js"]
        self.assertEqual(mod.argv_for("rag-reindex", {}),
                         base + ["rag", "index"])
        self.assertEqual(mod.argv_for("rag-reindex", {"embed": True}),
                         base + ["rag", "index"])
        self.assertEqual(mod.argv_for("rag-reindex", {"embed": False}),
                         base + ["rag", "index", "--no-embed"])
        self.assertEqual(mod.argv_for("delegate-ingest", {"host": "cloudzy"}),
                         base + ["delegate", "ingest", "cloudzy", "--spot"])
        self.assertEqual(mod.argv_for("publish-doctor", {}),
                         base + ["publish-doctor"])
        self.assertIsNone(mod.argv_for("report-generate", {"kind": "infra"}))

    def test_ssh_argv_pinning(self):
        argv = mod.ssh_argv("true")
        joined = " ".join(argv)
        self.assertIn("/home/hatch/.ssh/id_ed25519", joined)
        self.assertIn("UserKnownHostsFile=/home/hatch/.ssh/known_hosts", joined)
        self.assertIn("StrictHostKeyChecking=accept-new", joined)
        self.assertIn("ProxyCommand=none", joined)
        self.assertIn("tacitus@cloud.casuconsulto.click", argv)

    def test_instance_paths(self):
        self.assertEqual(mod.INSTANCES["canonical"]["port"], 8098)
        self.assertEqual(mod.INSTANCES["canonical"]["panel_actions_dir"],
                         "/srv/projects/casu-auth/panel-actions")
        self.assertEqual(mod.INSTANCES["preview"]["port"], 8095)
        self.assertEqual(mod.INSTANCES["preview"]["panel_actions_dir"],
                         "/srv/preview/infra/panel-actions")

class ProcessTest(unittest.TestCase):
    def _run_pass(self, state, lines, appended, executed, append_ok=True):
        return mod.process_instance(
            "preview", INSTANCE, state, Path("."),
            fetch=lambda inst: (PK, lines),
            append=lambda inst, result: (appended.append(result), append_ok)[1],
            execute_fn=lambda req, repo: (executed.append(req["id"]),
                                          (True, ["done"], None))[1],
            log=lambda *a: None)

    def test_idempotency_and_delivery(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = mod.State(tmp)
            line = json.dumps(make_req(base=datetime.now(timezone.utc)))
            appended, executed = [], []
            s1 = self._run_pass(state, [line], appended, executed)
            self.assertEqual((s1["executed"], s1["delivered"]), (1, 1))
            self.assertEqual(appended[0]["id"], "req-00000001")
            self.assertTrue(appended[0]["ok"])
            # second pass over the same outbox: no re-execute, no re-append
            state2 = mod.State(tmp)  # reload from disk like a fresh cron run
            s2 = self._run_pass(state2, [line], appended, executed)
            self.assertEqual((s2["skipped"], s2["executed"]), (1, 0))
            self.assertEqual(len(executed), 1)
            self.assertEqual(len(appended), 1)
            audit = (Path(tmp) / "panel-actions-audit.jsonl").read_text()
            self.assertIn('"executed"', audit)

    def test_failed_append_retries_delivery_not_execution(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = mod.State(tmp)
            line = json.dumps(make_req(base=datetime.now(timezone.utc)))
            appended, executed = [], []
            s1 = self._run_pass(state, [line], appended, executed,
                                append_ok=False)
            self.assertEqual(s1["executed"], 1)
            self.assertTrue(s1["errors"])
            state2 = mod.State(tmp)
            s2 = self._run_pass(state2, [line], appended, executed,
                                append_ok=True)
            self.assertEqual(s2["executed"], 0)      # not re-executed
            self.assertEqual(s2["delivered"], 1)     # delivery retried
            self.assertEqual(len(executed), 1)

    def test_refusal_appended_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = mod.State(tmp)
            bad = make_req(action="deploy", params={})
            appended, executed = [], []
            s1 = self._run_pass(state, [json.dumps(bad)], appended, executed)
            self.assertEqual((s1["refused"], s1["executed"]), (1, 0))
            self.assertFalse(appended[0]["ok"])
            self.assertIn("allowlist", appended[0]["error"])
            s2 = self._run_pass(mod.State(tmp), [json.dumps(bad)],
                                appended, executed)
            self.assertEqual(s2["skipped"], 1)
            self.assertEqual(len(appended), 1)

    def test_dry_run_writes_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = mod.State(tmp)
            logs = []
            s = mod.process_instance(
                "preview", INSTANCE, state, Path("."), dry_run=True,
                fetch=lambda inst: (PK, [json.dumps(make_req(base=datetime.now(timezone.utc)))]),
                append=lambda *a: self.fail("dry-run must not append"),
                execute_fn=lambda *a: self.fail("dry-run must not execute"),
                log=logs.append)
            self.assertEqual(s["executed"], 1)
            self.assertIn("--no-embed", logs[0])
            self.assertEqual(list(Path(tmp).iterdir()), [])

class ReportTest(unittest.TestCase):
    def test_compose_whole_percentages(self):
        payloads = {
            "doctor": {"projects": 87, "gh": {"authed": True},
                       "ledger": [{"kind": "readme-stale", "count": 3,
                                   "percent": 3.4, "deadline": "2027-01-01"}]},
            "delegate": {"ok": True, "hosts": [
                {"host": "cloudzy", "ok": True, "divergence_count": 0,
                 "divergence_percent": 0.0, "disk_free_percent": 41.6}]},
            "cloudzy": {"overall": "watch", "tripwire": False,
                        "signals": [{"id": "disk", "level": "watch",
                                     "detail": "free 18%"}],
                        "verdict": "watch only"},
        }
        ok, lines = mod.compose_infra_report(
            Path("."), run_json=lambda argv, repo, t: payloads[argv[3]])
        self.assertTrue(ok)
        joined = "\n".join(lines)
        self.assertIn("87 projects", joined)
        self.assertIn("(3%)", joined)
        self.assertIn("disk_free=42%", joined)
        self.assertIn("overall=watch", joined)
        self.assertNotRegex(joined, r"\d+\.\d+%")

    def test_compose_unavailable_labeled(self):
        ok, lines = mod.compose_infra_report(
            Path("."), run_json=lambda argv, repo, t: None)
        self.assertFalse(ok)
        self.assertIn("doctor: unavailable", lines)
        self.assertIn("cloudzy watch: unavailable", lines)

if __name__ == "__main__":
    unittest.main()
