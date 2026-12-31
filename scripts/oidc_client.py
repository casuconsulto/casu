#!/usr/bin/env python3
"""shared unified-auth oidc-lite client for the python surfaces
(spec unified-auth slice 2, cluster A: infra panel + harness gate).

authorization code + PKCE (S256) redirect to the IdP at
auth.casuconsulto.click; the property then mints its own opaque
server-side session (24h, then silent re-authorize against the IdP
session). properties never see a passcode and never run a webauthn
ceremony. fail closed: unconfigured client secret or IdP unreachable
= no new login; existing property sessions keep working until expiry
(introspection is cached, a network failure never kills a live
session, a definitive active:false does).

python mirror of deploy-budget router/modules/_shared/oidc.js.
stdlib only: ES256 id_token verification is implemented here directly
(p-256 point math, JOSE raw r||s signature).
"""
import base64, hashlib, hmac, json, os, re, secrets, threading, time
import urllib.error, urllib.parse, urllib.request
from pathlib import Path

ISSUER = "https://auth.casuconsulto.click"
SESSION_S = 24 * 3600
PENDING_S = 600
INTROSPECT_CACHE_S = 300


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s):
    if not isinstance(s, str) or len(s) > 65536 or \
            not re.fullmatch(r"[A-Za-z0-9_-]+={0,2}", s or ""):
        raise ValueError("bad base64url")
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def scope_allowed(granted, wanted):
    """granted scope list vs wanted scope; segment wildcards, *:* all."""
    w = wanted.split(":")
    for g in granted or []:
        if g == "*:*":
            return True
        gp = g.split(":")
        if len(gp) == len(w) and all(
                seg == "*" or seg == w[i] for i, seg in enumerate(gp)):
            return True
    return False


def parse_cookies(headers):
    raw = headers.get("cookie") if hasattr(headers, "get") else None
    out = {}
    for part in (raw or "").split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            out[k.strip()] = v.strip()
    return out


# ---- p-256 verify (JOSE raw signature), stdlib only -----------------
_P256 = (0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF,
         0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFC,
         0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B,
         0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
         0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5,
         0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551)


def _ec_add(p, q, prime, a):
    if p is None:
        return q
    if q is None:
        return p
    x1, y1 = p
    x2, y2 = q
    if x1 == x2 and (y1 + y2) % prime == 0:
        return None
    if p == q:
        m = (3 * x1 * x1 + a) * pow(2 * y1, -1, prime) % prime
    else:
        m = (y2 - y1) * pow(x2 - x1, -1, prime) % prime
    x3 = (m * m - x1 - x2) % prime
    return x3, (m * (x1 - x3) - y1) % prime


def _ec_mul(k, point, prime, a):
    result, addend = None, point
    while k:
        if k & 1:
            result = _ec_add(result, addend, prime, a)
        addend = _ec_add(addend, addend, prime, a)
        k >>= 1
    return result


def verify_es256_jose(x_bytes, y_bytes, signing_input, sig):
    """sig is JOSE raw r||s (64 bytes), signing_input the ascii
    header.payload bytes; sha256 digest inside, per JWS ES256."""
    prime, a, _b, gx, gy, n = _P256
    if len(sig) != 64:
        return False
    r = int.from_bytes(sig[:32], "big")
    s = int.from_bytes(sig[32:], "big")
    if not (1 <= r < n and 1 <= s < n):
        return False
    q = (int.from_bytes(x_bytes, "big"), int.from_bytes(y_bytes, "big"))
    z = int.from_bytes(hashlib.sha256(signing_input).digest(), "big")
    w = pow(s, -1, n)
    point = _ec_add(_ec_mul(z * w % n, (gx, gy), prime, a),
                    _ec_mul(r * w % n, q, prime, a), prime, a)
    return point is not None and point[0] % n == r


def _http_json(url, data=None, headers=None, timeout=10):
    """default transport: (status, parsed-json-or-{}). data=dict sends
    form-encoded POST; data=None sends GET."""
    body = None
    hdrs = {"user-agent": "casu-oidc-client", **(headers or {})}
    if data is not None:
        body = urllib.parse.urlencode(data).encode()
        hdrs["content-type"] = "application/x-www-form-urlencoded"
    req = urllib.request.Request(url, data=body, headers=hdrs)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except Exception:
            return e.code, {}


class OidcClient:
    """one property client. config: client_id, secret (value, may be
    None = unconfigured/fail-closed), redirect_uri, scopes (surface
    scopes; openid+profile added), cookie (session cookie name,
    __Host- prefixed), session_file (server-side store path),
    issuer override, old_cookies (legacy cookie names cleared on
    login/logout, never accepted), transport (injectable for tests:
    fn(url, data=None, headers=None) -> (status, dict))."""

    def __init__(self, *, client_id, secret, redirect_uri, scopes,
                 cookie, session_file, issuer=ISSUER, old_cookies=(),
                 transport=None):
        self.client_id = client_id
        self.secret = secret or None
        self.redirect_uri = redirect_uri
        self.scopes = list(scopes)
        self.cookie = cookie
        self.session_file = Path(session_file)
        self.issuer = (issuer or ISSUER).rstrip("/")
        self.old_cookies = list(old_cookies)
        self.transport = transport or _http_json
        self._lock = threading.Lock()
        self._jwks = None  # (fetched_at, keys)

    @property
    def configured(self):
        return bool(self.secret)

    def summary(self):
        return {"configured": self.configured, "client_id": self.client_id,
                "issuer": self.issuer, "scopes": self.scopes,
                "session": f"{self.cookie} opaque server-side "
                           f"{SESSION_S // 3600}h"}

    # ---- server-side sessions (json file, hashed ids) ---------------
    def _load(self):
        try:
            data = json.loads(self.session_file.read_text())
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def _save(self, sessions):
        self.session_file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.session_file.with_suffix(
            f".tmp-{os.getpid()}-{threading.get_ident()}")
        tmp.write_text(json.dumps(sessions))
        os.chmod(tmp, 0o600)
        tmp.replace(self.session_file)

    @staticmethod
    def _prune(sessions):
        now = time.time()
        return {k: v for k, v in sessions.items()
                if isinstance(v, dict) and v.get("expires_at", 0) > now}

    def mint_session(self, *, principal_id, username=None, display=None,
                     scopes=(), roles=(), access_token=None,
                     auth_time=None):
        """create a property session; returns (token, session). the
        callback path is the only production caller."""
        token = b64u(secrets.token_bytes(32))
        now = int(time.time())
        session = {"principal_id": principal_id, "username": username,
                   "display": display, "scopes": list(scopes),
                   "roles": list(roles), "access_token": access_token,
                   "auth_time": auth_time, "csrf": b64u(secrets.token_bytes(24)),
                   "created_at": now, "expires_at": now + SESSION_S,
                   "introspected_at": now}
        with self._lock:
            sessions = self._prune(self._load())
            sessions[hashlib.sha256(token.encode()).hexdigest()] = session
            self._save(sessions)
        return token, session

    def session_from_headers(self, headers):
        token = parse_cookies(headers).get(self.cookie)
        if not token:
            return None
        session = self._prune(self._load()).get(
            hashlib.sha256(token.encode()).hexdigest())
        return session

    def live_session(self, headers):
        """session, introspection-checked when stale. network failure
        keeps the session; definitive active:false kills it."""
        session = self.session_from_headers(headers)
        if not session or not session.get("access_token"):
            return session
        if time.time() - session.get("introspected_at", 0) < INTROSPECT_CACHE_S:
            return session
        try:
            status, data = self.transport(
                f"{self.issuer}/introspect",
                data={"token": session["access_token"],
                      "client_id": self.client_id,
                      "client_secret": self.secret or ""})
        except Exception:
            return session  # idp trouble: session stands
        if status != 200:
            return session
        token = parse_cookies(headers).get(self.cookie)
        key = hashlib.sha256(token.encode()).hexdigest()
        with self._lock:
            sessions = self._prune(self._load())
            if not data.get("active"):
                sessions.pop(key, None)
                self._save(sessions)
                return None
            if key in sessions:
                sessions[key]["introspected_at"] = int(time.time())
                self._save(sessions)
        return session

    @staticmethod
    def require(session, scope):
        return bool(session) and scope_allowed(session.get("scopes"), scope)

    @staticmethod
    def csrf_ok(headers, session, form_value=None):
        if not session:
            return False
        given = form_value or headers.get("x-csrf-token") or ""
        want = session.get("csrf") or ""
        return bool(want) and hmac.compare_digest(str(given), want)

    # ---- login redirect + callback ----------------------------------
    def _sign_pending(self, payload):
        body = b64u(json.dumps(payload, separators=(",", ":")).encode())
        mac = b64u(hmac.new((self.secret or "unconfigured").encode(),
                            body.encode(), hashlib.sha256).digest())
        return f"{body}.{mac}"

    def _read_pending(self, value):
        if not value or "." not in value:
            return None
        body, mac = value.rsplit(".", 1)
        want = b64u(hmac.new((self.secret or "unconfigured").encode(),
                             body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(mac, want):
            return None
        try:
            payload = json.loads(unb64u(body))
        except Exception:
            return None
        return payload if payload.get("exp", 0) > time.time() else None

    def _cookie(self, name, value, max_age):
        return (f"{name}={value}; Path=/; HttpOnly; Secure; "
                f"SameSite=Lax; Max-Age={max_age}")

    def begin_login(self, return_to="/", prompt=None):
        """(status, location, [set-cookie...]). unconfigured = 503,
        fail closed, never a local fallback."""
        if not self.configured:
            return 503, None, []
        if not (isinstance(return_to, str) and return_to.startswith("/")
                and not return_to.startswith("//")):
            return_to = "/"
        verifier = b64u(secrets.token_bytes(48))
        challenge = b64u(hashlib.sha256(verifier.encode()).digest())
        state, nonce = b64u(secrets.token_bytes(24)), b64u(secrets.token_bytes(24))
        pending = self._sign_pending(
            {"state": state, "nonce": nonce, "verifier": verifier,
             "returnTo": return_to, "exp": int(time.time()) + PENDING_S})
        params = {"client_id": self.client_id, "response_type": "code",
                  "redirect_uri": self.redirect_uri,
                  "scope": " ".join(["openid", "profile", *self.scopes]),
                  "state": state, "nonce": nonce,
                  "code_challenge": challenge,
                  "code_challenge_method": "S256"}
        if prompt:
            params["prompt"] = prompt
        location = f"{self.issuer}/authorize?" + urllib.parse.urlencode(params)
        return 303, location, [self._cookie(
            f"{self.cookie}_pending", pending, PENDING_S)]

    def _verify_id_token(self, id_token, nonce):
        parts = str(id_token or "").split(".")
        if len(parts) != 3:
            raise ValueError("id_token malformed")
        header = json.loads(unb64u(parts[0]))
        claims = json.loads(unb64u(parts[1]))
        if header.get("alg") != "ES256":
            raise ValueError("id_token alg")
        def fetch_jwks():
            status, data = self.transport(f"{self.issuer}/jwks.json")
            if status != 200:
                raise ValueError("jwks fetch failed")
            self._jwks = (time.time(), data.get("keys") or [])
        if not self._jwks or time.time() - self._jwks[0] > 3600:
            fetch_jwks()
        def verify_with(keys):
            jwk = next((k for k in keys
                        if k.get("kid") == header.get("kid")), None)
            return bool(jwk) and verify_es256_jose(
                unb64u(jwk["x"]), unb64u(jwk["y"]),
                f"{parts[0]}.{parts[1]}".encode(), unb64u(parts[2]))
        # key rotation: one jwks refetch on kid/signature miss
        if not verify_with(self._jwks[1]):
            fetch_jwks()
            if not verify_with(self._jwks[1]):
                raise ValueError("id_token signature")
        if claims.get("iss") != self.issuer \
                or claims.get("aud") != self.client_id \
                or claims.get("exp", 0) < time.time() \
                or (nonce and claims.get("nonce") != nonce):
            raise ValueError("id_token claims")
        return claims

    def handle_callback(self, query, headers):
        """query: dict of first-values. returns (status, location,
        [set-cookie...], error). on success location is the pending
        returnTo and cookies carry the new session; legacy cookies
        are cleared on sight, never accepted again."""
        clear = [self._cookie(f"{self.cookie}_pending", "", 0)]
        clear += [f"{name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
                  for name in self.old_cookies]
        if not self.configured:
            return 503, None, clear, "auth client unconfigured"
        if query.get("error"):
            return 401, None, clear, str(query["error"])
        pending = self._read_pending(
            parse_cookies(headers).get(f"{self.cookie}_pending"))
        if not pending or query.get("state") != pending["state"]:
            return 400, None, clear, "state mismatch"
        code = query.get("code")
        if not code:
            return 400, None, clear, "no code"
        try:
            status, tok = self.transport(
                f"{self.issuer}/token",
                data={"grant_type": "authorization_code", "code": code,
                      "client_id": self.client_id,
                      "client_secret": self.secret,
                      "redirect_uri": self.redirect_uri,
                      "code_verifier": pending["verifier"]})
        except Exception:
            return 503, None, clear, "identity provider unreachable"
        if status != 200:
            return 401, None, clear, "token exchange refused"
        try:
            claims = self._verify_id_token(tok.get("id_token"),
                                           pending["nonce"])
        except Exception as e:
            return 401, None, clear, str(e)
        profile = {}
        try:
            status, data = self.transport(
                f"{self.issuer}/userinfo",
                headers={"authorization": f"Bearer {tok.get('access_token')}"})
            if status == 200:
                profile = data
        except Exception:
            pass  # claims suffice
        token, _session = self.mint_session(
            principal_id=claims.get("sub"),
            username=claims.get("preferred_username")
                     or profile.get("preferred_username"),
            display=claims.get("name") or profile.get("name"),
            scopes=(tok.get("scope") or "").split(),
            roles=profile.get("roles") or [],
            access_token=tok.get("access_token"),
            auth_time=claims.get("auth_time"))
        cookies = [self._cookie(self.cookie, token, SESSION_S), *clear]
        return 303, pending["returnTo"], cookies, None

    def end_session(self, headers):
        token = parse_cookies(headers).get(self.cookie)
        if token:
            with self._lock:
                sessions = self._prune(self._load())
                sessions.pop(hashlib.sha256(token.encode()).hexdigest(),
                             None)
                self._save(sessions)
        cookies = [self._cookie(self.cookie, "", 0)]
        cookies += [f"{name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
                    for name in self.old_cookies]
        return cookies
