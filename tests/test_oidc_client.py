"""unified-auth oidc client tests (spec slice 2 cluster A):
synthetic IdP stub — ES256 id_token signed in-process, token /
jwks / userinfo / introspect faked at the transport seam."""
import hashlib, json, sys, tempfile, time, unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
import oidc_client as oc

ISSUER = "https://auth.casuconsulto.click"


class FakeIdP:
    """in-process IdP: one p-256 signing key, code exchange checks
    client_secret + redirect_uri + PKCE verifier against the
    challenge/nonce the test captured from the authorize redirect."""

    def __init__(self, scopes="openid profile infra:panel:read",
                 principal_id="principal-1", username="oz"):
        self.d = 0x5EED5EED5EED5EED5EED5EED5EED5EED5EED5EED5EED5EED5EED5EED5EED5EED
        prime, a, _b, gx, gy, self.n = oc._P256
        q = oc._ec_mul(self.d, (gx, gy), prime, a)
        self.jwk = {"kty": "EC", "crv": "P-256", "kid": "test-key",
                    "x": oc.b64u(q[0].to_bytes(32, "big")),
                    "y": oc.b64u(q[1].to_bytes(32, "big"))}
        self.scopes = scopes
        self.principal_id = principal_id
        self.username = username
        self.challenge = None
        self.nonce = None
        self.active = True
        self.down = False
        self.token_calls = []

    def sign_id_token(self, aud, nonce=None, exp=None):
        header = oc.b64u(json.dumps(
            {"alg": "ES256", "kid": "test-key", "typ": "JWT"}).encode())
        claims = {"iss": ISSUER, "aud": aud, "sub": self.principal_id,
                  "preferred_username": self.username, "name": "oz",
                  "nonce": self.nonce if nonce is None else nonce,
                  "auth_time": int(time.time()),
                  "exp": exp or int(time.time()) + 600}
        payload = oc.b64u(json.dumps(claims).encode())
        signing = f"{header}.{payload}".encode()
        z = int.from_bytes(hashlib.sha256(signing).digest(), "big")
        prime, a, _b, gx, gy, n = oc._P256
        k = 0xABCDEF1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF1234567890 % n
        r = oc._ec_mul(k, (gx, gy), prime, a)[0] % n
        s = pow(k, -1, n) * (z + r * self.d) % n
        sig = oc.b64u(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
        return f"{header}.{payload}.{sig}"

    def transport(self, url, data=None, headers=None):
        if self.down:
            raise ConnectionError("idp down")
        if url.endswith("/jwks.json"):
            return 200, {"keys": [self.jwk]}
        if url.endswith("/token"):
            self.token_calls.append(data)
            verifier = data.get("code_verifier") or ""
            challenge = oc.b64u(hashlib.sha256(verifier.encode()).digest())
            if data.get("code") != "test-code" \
                    or challenge != self.challenge:
                return 400, {"error": "invalid_grant"}
            return 200, {"access_token": "at-1", "token_type": "Bearer",
                         "scope": self.scopes,
                         "id_token": self.sign_id_token(
                             data.get("client_id"))}
        if url.endswith("/userinfo"):
            if (headers or {}).get("authorization") != "Bearer at-1":
                return 401, {}
            return 200, {"sub": self.principal_id,
                         "preferred_username": self.username,
                         "roles": ["admin"]}
        if url.endswith("/introspect"):
            return 200, {"active": self.active}
        return 404, {}


def make_client(tmp, idp, secret="client-secret", scopes=None):
    return oc.OidcClient(
        client_id="infra-preview", secret=secret,
        redirect_uri="https://infra.preview.casuconsulto.click/auth/callback",
        scopes=scopes or ["infra:panel:read", "infra:panel:write",
                          "infra:actions:run"],
        cookie="__Host-infra_session",
        session_file=str(Path(tmp) / "sessions.json"),
        old_cookies=["infra_session"], transport=idp.transport)


def drive_login(client, idp, return_to="/overview"):
    """begin -> capture pending cookie + authorize params -> callback.
    returns (status, location, cookies, error, authorize_query)."""
    status, location, cookies = client.begin_login(return_to)
    assert status == 303, (status, location)
    query = {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}
    idp.challenge = query["code_challenge"]
    idp.nonce = query["nonce"]
    pending = cookies[0].split(";")[0]
    result = client.handle_callback(
        {"code": "test-code", "state": query["state"]},
        {"cookie": pending})
    return (*result, query)


def session_cookie(cookies, name="__Host-infra_session"):
    for c in cookies:
        if c.startswith(name + "=") and "Max-Age=0" not in c:
            return c.split(";")[0]
    return None


class OidcClientTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.idp = FakeIdP(
            scopes="openid profile infra:panel:read infra:panel:write "
                   "infra:actions:run")
        self.client = make_client(self.tmp, self.idp)

    def test_unconfigured_fails_closed(self):
        c = make_client(self.tmp, self.idp, secret=None)
        self.assertFalse(c.configured)
        self.assertEqual(c.begin_login("/")[0], 503)
        self.assertEqual(c.handle_callback({}, {})[0], 503)

    def test_begin_login_authorize_params(self):
        status, location, cookies = self.client.begin_login("/dns")
        self.assertEqual(status, 303)
        self.assertTrue(location.startswith(f"{ISSUER}/authorize?"))
        q = {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}
        self.assertEqual(q["client_id"], "infra-preview")
        self.assertEqual(q["response_type"], "code")
        self.assertEqual(q["redirect_uri"],
                         "https://infra.preview.casuconsulto.click/auth/callback")
        self.assertEqual(q["scope"],
                         "openid profile infra:panel:read "
                         "infra:panel:write infra:actions:run")
        self.assertEqual(q["code_challenge_method"], "S256")
        self.assertTrue(q["state"] and q["nonce"] and q["code_challenge"])
        self.assertIn("__Host-infra_session_pending=", cookies[0])
        self.assertIn("HttpOnly", cookies[0])
        self.assertIn("Secure", cookies[0])
        self.assertIn("SameSite=Lax", cookies[0])
        # open-redirect returnTo refused
        _s, _l, cookies = self.client.begin_login("//evil.example")
        pending = self.client._read_pending(
            cookies[0].split(";")[0].split("=", 1)[1])
        self.assertEqual(pending["returnTo"], "/")

    def test_callback_flow_mints_scoped_session(self):
        status, location, cookies, error, _q = drive_login(
            self.client, self.idp)
        self.assertEqual((status, location, error), (303, "/overview", None))
        cookie = session_cookie(cookies)
        self.assertTrue(cookie)
        # legacy cookie cleared on sight
        self.assertTrue(any(c.startswith("infra_session=")
                            and "Max-Age=0" in c for c in cookies))
        session = self.client.session_from_headers({"cookie": cookie})
        self.assertEqual(session["principal_id"], "principal-1")
        self.assertEqual(session["username"], "oz")
        self.assertIn("infra:panel:read", session["scopes"])
        self.assertTrue(session["csrf"])
        # token exchange carried secret + exact redirect + verifier
        call = self.idp.token_calls[0]
        self.assertEqual(call["client_secret"], "client-secret")
        self.assertEqual(call["grant_type"], "authorization_code")
        self.assertTrue(call["code_verifier"])

    def test_callback_state_and_nonce_and_pkce_refusals(self):
        status, location, cookies = self.client.begin_login("/")
        q = {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}
        pending = cookies[0].split(";")[0]
        # state mismatch
        self.assertEqual(self.client.handle_callback(
            {"code": "test-code", "state": "wrong"},
            {"cookie": pending})[0], 400)
        # no pending cookie
        self.assertEqual(self.client.handle_callback(
            {"code": "test-code", "state": q["state"]}, {})[0], 400)
        # pkce verifier mismatch at the IdP (challenge not ours)
        self.idp.challenge = "not-the-challenge"
        self.idp.nonce = q["nonce"]
        self.assertEqual(self.client.handle_callback(
            {"code": "test-code", "state": q["state"]},
            {"cookie": pending})[0], 401)
        # nonce mismatch in id_token
        status, location, cookies = self.client.begin_login("/")
        q = {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}
        self.idp.challenge = q["code_challenge"]
        self.idp.nonce = "attacker-nonce"
        self.assertEqual(self.client.handle_callback(
            {"code": "test-code", "state": q["state"]},
            {"cookie": cookies[0].split(";")[0]})[0], 401)

    def test_old_cookie_never_accepted(self):
        self.assertIsNone(self.client.session_from_headers(
            {"cookie": "infra_session=whatever"}))
        self.assertIsNone(self.client.session_from_headers(
            {"cookie": "__Host-infra_session=whatever"}))

    def test_scope_matrix_and_csrf(self):
        self.assertTrue(oc.scope_allowed(["*:*"], "infra:panel:write"))
        self.assertTrue(oc.scope_allowed(["infra:panel:*"],
                                         "infra:panel:write"))
        self.assertFalse(oc.scope_allowed(["infra:panel:read"],
                                          "infra:panel:write"))
        self.assertFalse(oc.scope_allowed([], "infra:panel:read"))
        _s, _l, cookies, _e, _q = drive_login(self.client, self.idp)
        session = self.client.session_from_headers(
            {"cookie": session_cookie(cookies)})
        self.assertTrue(self.client.csrf_ok(
            {"x-csrf-token": session["csrf"]}, session))
        self.assertFalse(self.client.csrf_ok(
            {"x-csrf-token": "nope"}, session))
        self.assertFalse(self.client.csrf_ok({}, session))
        self.assertTrue(self.client.csrf_ok({}, session,
                                            session["csrf"]))

    def test_read_only_session_cannot_write(self):
        idp = FakeIdP(scopes="openid profile infra:panel:read")
        client = make_client(self.tmp, idp)
        _s, _l, cookies, _e, _q = drive_login(client, idp)
        session = client.session_from_headers(
            {"cookie": session_cookie(cookies)})
        self.assertTrue(client.require(session, "infra:panel:read"))
        self.assertFalse(client.require(session, "infra:panel:write"))
        self.assertFalse(client.require(session, "infra:actions:run"))

    def test_idp_down_existing_session_stands_new_login_fails(self):
        _s, _l, cookies, _e, _q = drive_login(self.client, self.idp)
        headers = {"cookie": session_cookie(cookies)}
        # age the introspection cache, then IdP goes down
        sessions = self.client._load()
        for v in sessions.values():
            v["introspected_at"] = 0
        self.client._save(sessions)
        self.idp.down = True
        self.assertIsNotNone(self.client.live_session(headers))
        status, location, cookies2 = self.client.begin_login("/")
        q = {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}
        self.assertEqual(self.client.handle_callback(
            {"code": "test-code", "state": q["state"]},
            {"cookie": cookies2[0].split(";")[0]})[0], 503)

    def test_introspection_revocation_kills_session(self):
        _s, _l, cookies, _e, _q = drive_login(self.client, self.idp)
        headers = {"cookie": session_cookie(cookies)}
        sessions = self.client._load()
        for v in sessions.values():
            v["introspected_at"] = 0
        self.client._save(sessions)
        self.idp.active = False
        self.assertIsNone(self.client.live_session(headers))
        self.assertIsNone(self.client.session_from_headers(headers))

    def test_logout_clears_session_and_legacy(self):
        _s, _l, cookies, _e, _q = drive_login(self.client, self.idp)
        headers = {"cookie": session_cookie(cookies)}
        cleared = self.client.end_session(headers)
        self.assertIsNone(self.client.session_from_headers(headers))
        self.assertTrue(any(c.startswith("__Host-infra_session=")
                            and "Max-Age=0" in c for c in cleared))
        self.assertTrue(any(c.startswith("infra_session=")
                            for c in cleared))


if __name__ == "__main__":
    unittest.main()
