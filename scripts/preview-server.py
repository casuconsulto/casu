#!/usr/bin/env python3
"""casu panel preview server: live server-casu data at request time.

registry/doctor fetched live at request time from server casu
/registry-doctor.json (vm-computed, publish-doctor hourly, age/stale
labeled; build snapshot fallback only, labeled stale/unavailable).
host audit collectors (docs/audit-spec.md) fetched live both hosts,
per-collector/subset run via /api/audit/run (login required;
full + storage-audit heavy, advised against).
server structure/process/store/log/host/unit data is fetched per request
(5s cache) from both hosts, source-labeled: ec2
api.casuconsulto.click/casu/*.json + cloudzy counterpart
casu-host.preview.casuconsulto.click/*.json (stage4), injected into
html/api/healthz.
login required (oz 2026-12-22): /login own page is the only
surface logged out; sensitive sections/payloads absent, not
disabled — panel html, /api/panel.json, /api/audit.json,
/api/audit/run, full /healthz all session-gated. passcode+passkey auth
(stage5, dashboard pattern: sha256 passcode hash, hmac session cookie,
webauthn rp per property host (oz 2026-12-22), attestation none, ES256/EdDSA/RS256
verified stdlib-only). no secrets/log content/process args rendered;
auth fails closed when hash/secret env is absent. same server serves
dev/preview/canonical instances; CASU_PANEL_ENV=prod strips the
under-development pill.
actions (oz 2026-12-21, panel-actions wiring oz 2026-12-22):
POST /api/actions, login + confirm:true, every attempt audit-logged
jsonl beside the instance, cooldown brake. panel-side immediate:
audit-run subset (server casu collectors), registry-doctor-refresh
(re-fetch), cloudzy-watch (evaluateWatch port). vm-bound: rag-reindex,
delegate-ingest, publish-doctor, report-generate enqueue an ed25519
signed request {v,id,action,params,created_at,expires_at,nonce,
origin_host,signature} to panel-actions/outbox.jsonl beside the auth
store (CASU_PANEL_ACTIONS_DIR override); vm runner executes the
allowlist and appends results.jsonl (reports ride in results).
schedule-create/schedule-cancel are panel-side immediate; schedules
materialize due entries into the outbox (vm actions) or execute
panel-side (existing actions) via a 60s background thread + on api
hit. GET /api/actions returns catalog+queue+results+schedules+
reports. no raw deploy/secrets/canonical flips in the catalog.
dns editor (oz 2026-12-23): GET /api/dns.json live porkbun zone
list + POST /api/dns create/edit/delete, session-gated, csrf
json+origin like actions, confirm:true required edit/delete,
every mutation attempt audit-logged to actions-audit. porkbun
api v3 pk/sk pair (PORKBUN_API_KEY/PORKBUN_SECRET_API_KEY) read
from this host's env at request time, server-side only — never
in any response or audit record; unconfigured/upstream failure
is a named error state, never fabricated records.
agent settings (oz 2026-12-24): GET/PUT /page/settings/<node>,
session-gated (passkey/passcode session), proxies server-side to
the casu-mcp relay settings endpoint
(CASU_SETTINGS_RELAY_URL, default
https://mcp.casuconsulto.click/local-agent/relay/v1, +
/page/settings/<node>; optional CASU_SETTINGS_TOKEN bearer,
server-side only). contract {node_id, settings:{max_live_ssh,
ssh_ttl_default_seconds, ssh_ttl_max_seconds,
proposal_expiry_seconds, queue_max_queued, queued_ttl_seconds},
updated_at, updated_by}; panel-side bounds mirror src/panel.js
AGENT_SETTINGS_FIELDS, relay/agent is final validator. PUT needs
json + allowlisted origin (csrf brake, like actions/dns) and
every attempt is audit-logged to actions-audit. unconfigured /
unreachable / bad shape is a named error, never fabricated
settings.
harness ledger (oz 2026-12-22): GET /api/harness-ledger.json,
session-gated 401 unauth, fetches the 343 harness infra report +
ledger server-side (CASU_HARNESS_URL + CASU_HARNESS_TOKEN env on
this host, bearer header only, token never in any response),
forwards allowlisted filter params, timeout-bounded; harness
unconfigured/unreachable is a named error state in the payload,
never fabricated rows. ui is a tenant in the host-audit tab bar.
"""
import argparse, base64, calendar, datetime, hashlib, hmac, html, json, os, re, secrets, socket, threading, time, urllib.error, urllib.request, uuid
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlencode, urlsplit

BASE = os.environ.get("CASU_SERVER_BASE", "https://api.casuconsulto.click/casu")
CLOUDZY_BASE = os.environ.get("CASU_CLOUDZY_BASE", "https://casu-host.preview.casuconsulto.click")
HOST_BASES = {"ec2": BASE, "cloudzy": CLOUDZY_BASE}
# spa tab slugs (oz 2026-12-21): direct slug loads panel at that tab;
# in-ui navigation is pushState, no page load. keep in sync with
# src/panel.js PANEL_TABS.
# oz 2026-12-24: reference is the one reference section; legacy
# environments/workpaths/kb slugs still serve the shell and the
# client maps them onto reference.
TAB_SLUGS = {"overview", "dashboard", "estate", "admin", "datastore",
             "doctor", "git-discord",
             "projects", "problems", "server-ec2", "aws", "server-cloudzy",
             "migration", "host-audit", "actions", "settings", "dns",
             "rag", "audit", "progress", "limits", "errors", "logs", "queue", "lifecycle", "reference",
             "environments", "workpaths", "kb"}
ENDPOINTS = ["status", "structure", "processes", "stores", "logs", "units"]
_cache = {"at": 0.0, "bundle": None, "bundles": None}

def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

def local_time_label(iso):
    """generated time in oz local time (america/chicago), plain
    label for header/footer chrome (oz 2026-12-22)."""
    try:
        dt = datetime.datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        from zoneinfo import ZoneInfo
        local = dt.astimezone(ZoneInfo("America/Chicago"))
    except Exception:
        return "unknown"
    hour = local.strftime("%I").lstrip("0") or "12"
    return (local.strftime("%b %-d, %Y, ").lower() + hour +
            local.strftime(":%M %p %Z").lower())

def _fetch_one(arg):
    base, name = arg
    req = urllib.request.Request(f"{base}/{name}.json", headers={"cache-control": "no-cache", "user-agent": "casu-panel-preview"})
    with urllib.request.urlopen(req, timeout=4) as r:
        return name, json.loads(r.read().decode())

def _fetch_bundle(label, base):
    try:
        with ThreadPoolExecutor(max_workers=6) as ex:
            bundle = dict(ex.map(_fetch_one, [(base, n) for n in ENDPOINTS]))
        bundle.update({"label": label, "endpoint": f"{base}/status.json", "fetched_at": now_iso(), "live": True, "freshness_seconds": 0})
    except Exception as e:  # fallback is labeled, never placeholder-as-live
        bundle = {"label": label, "endpoint": f"{base}/status.json", "fetched_at": now_iso(), "live": False, "error": type(e).__name__}
    return bundle

def _fetch_json_url(url, timeout=4):
    req = urllib.request.Request(url, headers={"cache-control": "no-cache", "user-agent": "casu-panel-preview"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())

def fetch_audit(label):
    base = HOST_BASES[label]
    try:
        data = _fetch_json_url(f"{base}/audit.json")
        return {"label": label, "live": True, "fetched_at": now_iso(), **data}
    except Exception as e:
        return {"label": label, "live": False, "fetched_at": now_iso(),
                "error": type(e).__name__, "collectors": {}}

def fetch_registry_doctor():
    """cloudzy first (panel host), ec2 fallback. live only when the
    payload itself says live (age <= stale threshold); stale payload
    returned labeled, never presented current."""
    errors = []
    for label in ("cloudzy", "ec2"):
        try:
            data = _fetch_json_url(f"{HOST_BASES[label]}/registry-doctor.json")
            data["fetched_from"] = label
            data["fetched_at"] = now_iso()
            return data
        except Exception as e:
            errors.append(f"{label}:{type(e).__name__}")
    return {"ok": False, "live": False, "stale": True, "generated_at": None,
            "age_seconds": None, "error": ",".join(errors), "fetched_at": now_iso()}

def fetch_live_bundles(cache_seconds=5):
    """fetch both host bundles + audit + registry/doctor, short cache."""
    now = time.time()
    if _cache["bundles"] and now - _cache["at"] < cache_seconds:
        return _cache["bundles"]
    with ThreadPoolExecutor(max_workers=5) as ex:
        futs = {label: ex.submit(_fetch_bundle, label, base) for label, base in HOST_BASES.items()}
        futs["audit_ec2"] = ex.submit(fetch_audit, "ec2")
        futs["audit_cloudzy"] = ex.submit(fetch_audit, "cloudzy")
        futs["registry_doctor"] = ex.submit(fetch_registry_doctor)
        bundles = {k: f.result() for k, f in futs.items()}
    bundles["audit"] = {"ec2": bundles.pop("audit_ec2"), "cloudzy": bundles.pop("audit_cloudzy")}
    _cache.update({"at": now, "bundles": bundles, "bundle": bundles["ec2"]})
    return bundles

def fetch_live_bundle(cache_seconds=5):
    """ec2 bundle (compat); cloudzy via fetch_live_bundles."""
    return fetch_live_bundles(cache_seconds)["ec2"]

# harness ledger explorer (oz 2026-12-22): the panel server is the
# only holder of CASU_HARNESS_TOKEN; it fetches the harness infra
# report + ledger (spec harness-model-selector-infra-ledger §3-4)
# server-side and serves them session-gated. filter params are an
# allowlist forwarded verbatim (first value, non-empty); anything
# else in the query string is dropped, never proxied.
HARNESS_FILTER_PARAMS = ("limit", "offset", "provider", "family",
                         "model", "status", "turn_type", "client",
                         "since", "until", "q")
HARNESS_TIMEOUT_S = 5

def _fetch_harness_json(url, token, timeout=HARNESS_TIMEOUT_S):
    req = urllib.request.Request(url, headers={
        "cache-control": "no-cache", "user-agent": "casu-panel-preview",
        "authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())

def _harness_error_name(exc, part):
    """named failure, status/type only — response bodies and env
    values never ride into the payload."""
    if isinstance(exc, urllib.error.HTTPError):
        return f"harness_{part}_http_{exc.code}"
    if isinstance(exc, (TimeoutError, socket.timeout)):
        return f"harness_{part}_timeout"
    return f"harness_{part}_unreachable"

def harness_ledger_payload(params=None, env=None, fetch=None):
    """report + ledger for GET /api/harness-ledger.json.

    params: parse_qs-shaped {name: [values]} or plain {name: value}.
    env defaults to os.environ read at request time, so wiring
    CASU_HARNESS_URL/CASU_HARNESS_TOKEN on the host needs no code
    change. unconfigured/unreachable -> ok:false with a named error
    and null halves, never fabricated rows; a half that answered is
    included beside the other half's named failure."""
    e = os.environ if env is None else env
    fetch = fetch or _fetch_harness_json
    forwarded = {}
    for name in HARNESS_FILTER_PARAMS:
        raw = (params or {}).get(name)
        value = raw[0] if isinstance(raw, (list, tuple)) and raw else raw
        if value is not None and str(value).strip() != "":
            forwarded[name] = str(value)
    base = (e.get("CASU_HARNESS_URL") or "").strip().rstrip("/")
    token = (e.get("CASU_HARNESS_TOKEN") or "").strip()
    out = {"ok": False, "v": 1, "generated_at": now_iso(),
           "filters": forwarded, "report": None, "ledger": None}
    missing = [name for name, value in
               (("CASU_HARNESS_URL", base), ("CASU_HARNESS_TOKEN", token))
               if not value]
    if missing:
        out.update({"error": "harness_unconfigured",
                    "detail": "not set on panel host: " + ", ".join(missing)})
        return out
    if urlsplit(base).scheme not in ("http", "https") or not urlsplit(base).netloc:
        out.update({"error": "harness_unconfigured",
                    "detail": "CASU_HARNESS_URL is not an http(s) url"})
        return out
    ledger_url = f"{base}/api/infra/ledger"
    if forwarded:
        ledger_url += "?" + urlencode(forwarded)
    results, errors = {}, {}
    with ThreadPoolExecutor(max_workers=2) as ex:
        futs = {"report": ex.submit(fetch, f"{base}/api/infra/report", token),
                "ledger": ex.submit(fetch, ledger_url, token)}
        for part, fut in futs.items():
            try:
                results[part] = fut.result()
            except Exception as exc:  # named state, never invented rows
                errors[part] = _harness_error_name(exc, part)
    out["report"] = results.get("report")
    out["ledger"] = results.get("ledger")
    if errors:
        out["error"] = errors.get("ledger") or errors.get("report")
        out["detail"] = "; ".join(errors[p] for p in ("report", "ledger")
                                  if p in errors)
        return out
    out["ok"] = True
    return out


# elicit tenant (oz 2026-12-23): panel server holds
# CASU_ELICIT_TOKEN, fetches healthz + session list server-side,
# serves session-gated. unconfigured/unreachable -> named error,
# never fabricated sessions. read-only.
def elicit_payload(env=None, fetch=None):
    e = os.environ if env is None else env
    fetch = fetch or _fetch_harness_json
    base = (e.get("CASU_ELICIT_URL") or "").strip().rstrip("/")
    token = (e.get("CASU_ELICIT_TOKEN") or "").strip()
    out = {"ok": False, "v": 1, "generated_at": now_iso(),
           "health": None, "sessions": None}
    missing = [n for n, v in (("CASU_ELICIT_URL", base),
               ("CASU_ELICIT_TOKEN", token)) if not v]
    if missing:
        out.update({"error": "elicit_unconfigured",
                    "detail": "not set on panel host: " + ", ".join(missing)})
        return out
    if urlsplit(base).scheme not in ("http", "https") or not urlsplit(base).netloc:
        out.update({"error": "elicit_unconfigured",
                    "detail": "CASU_ELICIT_URL is not an http(s) url"})
        return out
    errors = {}
    # parallel halves, bounded total (oz 2026-12-23 stuck-loading:
    # sequential hairpin fetches stacked past client patience)
    with ThreadPoolExecutor(max_workers=2) as ex:
        futs = {"health": ex.submit(fetch, f"{base}/healthz", token),
                "sessions": ex.submit(fetch, f"{base}/api/sessions", token)}
        got = {}
        for part, fut in futs.items():
            try:
                got[part] = fut.result(timeout=HARNESS_TIMEOUT_S + 1)
            except Exception as exc:
                errors[part] = _harness_error_name(exc, f"elicit_{part}")
    out["health"] = got.get("health")
    try:
        body = got.get("sessions")
        if body is None:
            raise ValueError("sessions fetch failed")
        sessions = body.get("sessions") if isinstance(body, dict) else None
        if not isinstance(sessions, list):
            errors["sessions"] = "elicit_sessions_bad_shape"
        else:
            # allowlist fields; purpose/decision text stays in elicit
            out["sessions"] = [{k: x.get(k) for k in
                ("id", "title", "status", "created_by", "progress",
                 "created_at", "updated_at")} for x in sessions]
    except Exception as exc:
        errors["sessions"] = _harness_error_name(exc, "elicit_sessions")
    if errors:
        out["error"] = errors.get("sessions") or errors.get("health")
        out["detail"] = "; ".join(errors[k] for k in
                                   ("health", "sessions") if k in errors)
        return out
    out["ok"] = True
    return out


# progress aggregate (oz 2026-12-30): panel server holds
# CASU_PROGRESS_TOKEN, fetches central ec2 apparatus
# /casu/progress.json server-side, serves session-gated.
# infra reads central only; tx/doctor feed in as records.
# unconfigured/unreachable -> named error, never fabricated.
def progress_payload(env=None, fetch=None):
    e = os.environ if env is None else env
    fetch = fetch or _fetch_harness_json
    base = (e.get("CASU_PROGRESS_URL")
            or "https://api.casuconsulto.click/casu").strip().rstrip("/")
    token = (e.get("CASU_PROGRESS_TOKEN") or "").strip()
    out = {"ok": False, "v": 1, "generated_at": now_iso(),
           "records": None, "aggregate": None}
    if not token:
        out.update({"error": "progress_unconfigured",
                    "detail": "not set on panel host: CASU_PROGRESS_TOKEN"})
        return out
    try:
        body = fetch(f"{base}/progress.json", token)
        if not isinstance(body, dict) or not body.get("ok"):
            raise ValueError("progress fetch failed")
        out.update({"ok": True, "records": body.get("records"),
                    "aggregate": body.get("aggregate"),
                    "central_generated_at": body.get("generated_at")})
    except Exception as exc:
        out.update({"error": _harness_error_name(exc, "progress"),
                    "detail": "central progress apparatus unreachable"})
    return out


# vault tenant (oz 2026-12-23): panel server holds
# CASU_VAULT_TOKEN, fetches doctor flags + request list
# server-side, serves session-gated. unconfigured/unreachable
# -> named error, never fabricated requests. read-only,
# metadata allowlist: no ciphertext, pubkey, or fill url.
def vault_payload(env=None, fetch=None):
    e = os.environ if env is None else env
    fetch = fetch or _fetch_harness_json
    base = (e.get("CASU_VAULT_URL") or "").strip().rstrip("/")
    token = (e.get("CASU_VAULT_TOKEN") or "").strip()
    out = {"ok": False, "v": 1, "generated_at": now_iso(),
           "doctor": None, "requests": None}
    missing = [n for n, v in (("CASU_VAULT_URL", base),
               ("CASU_VAULT_TOKEN", token)) if not v]
    if missing:
        out.update({"error": "vault_unconfigured",
                    "detail": "not set on panel host: " + ", ".join(missing)})
        return out
    if urlsplit(base).scheme not in ("http", "https") or not urlsplit(base).netloc:
        out.update({"error": "vault_unconfigured",
                    "detail": "CASU_VAULT_URL is not an http(s) url"})
        return out
    errors = {}
    with ThreadPoolExecutor(max_workers=2) as ex:
        futs = {"doctor": ex.submit(fetch, f"{base}/api/doctor", token),
                "requests": ex.submit(fetch, f"{base}/api/requests", token)}
        got = {}
        for part, fut in futs.items():
            try:
                got[part] = fut.result(timeout=HARNESS_TIMEOUT_S + 1)
            except Exception as exc:
                errors[part] = _harness_error_name(exc, f"vault_{part}")
    out["doctor"] = got.get("doctor")
    try:
        body = got.get("requests")
        if body is None:
            raise ValueError("requests fetch failed")
        requests = body.get("requests") if isinstance(body, dict) else None
        if not isinstance(requests, list):
            errors["requests"] = "vault_requests_bad_shape"
        else:
            out["requests"] = [{
                **{k: x.get(k) for k in
                   ("id", "name", "purpose", "status", "recipient",
                    "scope", "created_at", "expires_at", "filled_at")},
                "fields": [{k: f.get(k) for k in
                            ("name", "label", "kind", "required")}
                           for f in (x.get("fields") or [])
                           if isinstance(f, dict)],
            } for x in requests if isinstance(x, dict)]
    except Exception as exc:
        errors["requests"] = _harness_error_name(exc, "vault_requests")
    if errors:
        out["error"] = errors.get("requests") or errors.get("doctor")
        out["detail"] = "; ".join(errors[k] for k in
                                   ("doctor", "requests") if k in errors)
        return out
    out["ok"] = True
    return out


# go tenant: panel server holds CASU_GO_URL only — no token.
# the agent token is create-only and stays off the panel host;
# healthz + auth status are unauthenticated in the service.
# fetches both server-side, serves session-gated, field
# allowlist, unconfigured/unreachable -> named error, never
# fabricated status. read-only; no link rows (oz-session only).
def _fetch_public_json(url, token=None, timeout=HARNESS_TIMEOUT_S):
    req = urllib.request.Request(url, headers={
        "cache-control": "no-cache", "user-agent": "casu-panel-preview"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())

def go_payload(env=None, fetch=None):
    e = os.environ if env is None else env
    fetch = fetch or _fetch_public_json
    base = (e.get("CASU_GO_URL") or "").strip().rstrip("/")
    out = {"ok": False, "v": 1, "generated_at": now_iso(),
           "health": None, "auth": None}
    if not base:
        out.update({"error": "go_unconfigured",
                    "detail": "not set on panel host: CASU_GO_URL"})
        return out
    if urlsplit(base).scheme not in ("http", "https") or not urlsplit(base).netloc:
        out.update({"error": "go_unconfigured",
                    "detail": "CASU_GO_URL is not an http(s) url"})
        return out
    errors = {}
    with ThreadPoolExecutor(max_workers=2) as ex:
        futs = {"health": ex.submit(fetch, f"{base}/healthz", None),
                "auth": ex.submit(fetch, f"{base}/api/auth", None)}
        got = {}
        for part, fut in futs.items():
            try:
                got[part] = fut.result(timeout=HARNESS_TIMEOUT_S + 1)
            except Exception as exc:
                errors[part] = _harness_error_name(exc, f"go_{part}")
    health = got.get("health")
    if isinstance(health, dict) and health.get("ok"):
        out["health"] = {k: health.get(k) for k in
                         ("ok", "service", "auth_configured")}
    elif "health" not in errors:
        errors["health"] = "go_health_bad_shape"
    auth = got.get("auth")
    if isinstance(auth, dict) and isinstance(
            auth.get("configured"), bool):
        enrolled = auth.get("enrolled_by_rp")
        out["auth"] = {
            "configured": auth["configured"],
            "enrolled_by_rp": {
                str(k): int(v) for k, v in enrolled.items()
                if isinstance(v, (int, float))}
            if isinstance(enrolled, dict) else {},
            "rp_id": auth.get("rp_id")}
    elif "auth" not in errors:
        errors["auth"] = "go_auth_bad_shape"
    if errors:
        out["error"] = errors.get("health") or errors.get("auth")
        out["detail"] = "; ".join(errors[k] for k in
                                   ("health", "auth") if k in errors)
        return out
    out["ok"] = True
    return out


# agent settings (oz 2026-12-24): session-gated GET/PUT
# /page/settings/<node> on this host, proxied server-side to the
# casu-mcp relay settings endpoint (same path under
# CASU_SETTINGS_RELAY_URL). the browser never talks to the relay
# directly: no cors surface, session cookie stays same-origin,
# optional bearer (CASU_SETTINGS_TOKEN) never leaves this host.
# responses are allowlisted to the contract shape; upstream error
# bodies never ride through (named error + status only).
SETTINGS_RELAY_DEFAULT = ("https://mcp.casuconsulto.click"
                          "/local-agent/relay/v1")
SETTINGS_TIMEOUT_S = 10
# field -> (min, max); mirrors src/panel.js AGENT_SETTINGS_FIELDS
SETTINGS_BOUNDS = {
    "max_live_ssh": (1, 8),
    "ssh_ttl_default_seconds": (60, 86400),
    "ssh_ttl_max_seconds": (60, 604800),
    "proposal_expiry_seconds": (60, 86400),
    "queue_max_queued": (1, 64),
    "queued_ttl_seconds": (60, 604800),
}
_SETTINGS_NODE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")

def validate_agent_settings(settings):
    """panel-side bounds + ttl default <= max. returns refusal
    lines; empty = forwardable. relay/agent validates finally."""
    if not isinstance(settings, dict):
        return ["settings object required"]
    errors = []
    for field, (lo, hi) in SETTINGS_BOUNDS.items():
        v = settings.get(field)
        if not isinstance(v, int) or isinstance(v, bool):
            errors.append(f"{field}: whole number required")
        elif v < lo or v > hi:
            errors.append(f"{field}: {lo}-{hi}")
    extra = sorted(set(settings) - set(SETTINGS_BOUNDS))
    if extra:
        errors.append("unknown settings: " + ", ".join(extra))
    if not errors and (settings["ssh_ttl_default_seconds"]
                       > settings["ssh_ttl_max_seconds"]):
        errors.append("ssh_ttl_default_seconds above "
                      "ssh_ttl_max_seconds")
    return errors

def _settings_transport(method, url, token, body, timeout):
    """real transport: (http_status, parsed_json_dict). http
    errors return their status + parsed body instead of raising,
    so the proxy can name them; network failures raise."""
    data = json.dumps(body).encode() if body is not None else None
    headers = {"cache-control": "no-cache",
               "user-agent": "casu-panel-preview"}
    if data is not None:
        headers["content-type"] = "application/json"
    if token:
        headers["authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, method=method,
                                 headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "{}")
        except Exception:
            return e.code, {}

def settings_proxy(node_id, method="GET", body=None, env=None,
                   transport=None):
    """one settings read/write through the relay. returns
    (http_status, payload). payload is the contract shape on
    success, {ok:false, error, detail?} named refusal otherwise;
    settings values are never fabricated."""
    e = os.environ if env is None else env
    transport = transport or _settings_transport
    if not _SETTINGS_NODE.match(node_id or ""):
        return 400, {"ok": False, "error": "settings_bad_node",
                     "detail": "node id required"}
    settings = None
    if method == "PUT":
        raw = body.get("settings") if isinstance(body, dict) else None
        errors = validate_agent_settings(raw)
        if errors:
            return 400, {"ok": False, "error": "settings_invalid",
                         "detail": "; ".join(errors)}
        settings = {k: raw[k] for k in SETTINGS_BOUNDS}
    base = (e.get("CASU_SETTINGS_RELAY_URL")
            or SETTINGS_RELAY_DEFAULT).strip().rstrip("/")
    if urlsplit(base).scheme not in ("http", "https") \
            or not urlsplit(base).netloc:
        return 503, {"ok": False, "error": "settings_unconfigured",
                     "detail": "CASU_SETTINGS_RELAY_URL is not an "
                               "http(s) url"}
    token = (e.get("CASU_SETTINGS_TOKEN") or "").strip()
    url = f"{base}/page/settings/{quote(node_id, safe='')}"
    upstream_body = ({"node_id": node_id, "settings": settings}
                     if method == "PUT" else None)
    try:
        code, data = transport(method, url, token, upstream_body,
                               SETTINGS_TIMEOUT_S)
    except Exception as exc:
        name = ("settings_timeout"
                if isinstance(exc, (TimeoutError, socket.timeout))
                else "settings_unreachable")
        return 502, {"ok": False, "error": name,
                     "detail": "relay settings endpoint did not answer"}
    if code == 404:
        return 404, {"ok": False, "error": "settings_node_unknown",
                     "detail": f"no settings for node {node_id}"}
    if not 200 <= code < 300:
        detail = data.get("error") if isinstance(data, dict) else None
        return 502, {"ok": False,
                     "error": f"settings_relay_http_{code}",
                     "detail": str(detail)[:200] if detail else
                     "relay refused the settings request"}
    got = data.get("settings") if isinstance(data, dict) else None
    errors = validate_agent_settings(got)
    if errors or data.get("node_id") not in (None, node_id):
        return 502, {"ok": False, "error": "settings_bad_shape",
                     "detail": "; ".join(errors) or
                     "relay answered for a different node"}
    return 200, {"ok": True, "node_id": node_id,
                 "settings": {k: got[k] for k in SETTINGS_BOUNDS},
                 "updated_at": data.get("updated_at"),
                 "updated_by": data.get("updated_by")}


# dns editor (oz 2026-12-23): live porkbun zone records behind the
# session. the pk/sk pair lives only in this host's env
# (PORKBUN_API_KEY/PORKBUN_SECRET_API_KEY, read at request time)
# and only ever rides the x-api-key/x-secret-api-key headers to
# porkbun api v3 — responses and audit records carry allowlisted
# record fields and error names only, never keys or upstream
# bodies. zone is server-chosen (CASU_DNS_ZONE, default
# casuconsulto.click), never client-supplied. transport injectable
# for tests: transport(url, headers, body, timeout) ->
# (http_status, parsed_json_dict).
DNS_ZONE_DEFAULT = "casuconsulto.click"
PORKBUN_BASE_DEFAULT = "https://api.porkbun.com/api/json/v3"
DNS_RECORD_TYPES = ("A", "AAAA", "CNAME", "TXT", "MX", "NS", "ALIAS",
                    "SRV", "TLSA", "CAA", "HTTPS", "SVCB", "SSHFP")
DNS_MIN_TTL = 600
DNS_TIMEOUT_S = 15
_DNS_LABEL = re.compile(r"^_?[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$")

class _DnsFailure(Exception):
    """named dns failure: http status for the panel response plus
    an error name (detail carries names/field rules only)."""
    def __init__(self, status, error, detail=None):
        super().__init__(error)
        self.status, self.error, self.detail = status, error, detail

def _dns_config(env):
    e = os.environ if env is None else env
    zone = (e.get("CASU_DNS_ZONE") or DNS_ZONE_DEFAULT).strip().lower().rstrip(".")
    base = (e.get("CASU_PORKBUN_BASE") or PORKBUN_BASE_DEFAULT).strip().rstrip("/")
    api_key = (e.get("PORKBUN_API_KEY") or "").strip()
    secret = (e.get("PORKBUN_SECRET_API_KEY") or "").strip()
    missing = [name for name, value in
               (("PORKBUN_API_KEY", api_key),
                ("PORKBUN_SECRET_API_KEY", secret)) if not value]
    if missing:
        raise _DnsFailure(503, "dns_unconfigured",
                          "not set on panel host: " + ", ".join(missing))
    if not zone or len(zone) > 253 or not all(
            _DNS_LABEL.match(label) for label in zone.split(".")):
        raise _DnsFailure(503, "dns_unconfigured",
                          "CASU_DNS_ZONE is not a valid zone name")
    # keys must never ride plaintext or a lookalike base from a
    # stray env value: https only, named refusal otherwise
    if urlsplit(base).scheme != "https" or not urlsplit(base).netloc:
        raise _DnsFailure(503, "dns_unconfigured",
                          "CASU_PORKBUN_BASE is not an https url")
    return zone, base, api_key, secret

def _porkbun_transport(url, headers, body, timeout):
    req = urllib.request.Request(
        url, data=json.dumps(body).encode(), method="POST",
        headers={"content-type": "application/json",
                 "user-agent": "casu-panel-preview", **headers})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return r.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, json.loads(exc.read() or b"{}")
        except Exception:
            return exc.code, {}

def _porkbun_call(op, path, body, env, transport):
    """one porkbun v3 call; returns the parsed success payload or
    raises _DnsFailure with an error name only — upstream message
    text and header values never propagate."""
    zone, base, api_key, secret = _dns_config(env)
    transport = transport or _porkbun_transport
    try:
        status, data = transport(
            f"{base}/{path}",
            {"x-api-key": api_key, "x-secret-api-key": secret},
            body, DNS_TIMEOUT_S)
    except (TimeoutError, socket.timeout):
        raise _DnsFailure(502, f"dns_{op}_timeout")
    except (urllib.error.URLError, OSError):
        raise _DnsFailure(502, f"dns_{op}_unreachable")
    if not isinstance(data, dict):
        data = {}
    if status != 200:
        raise _DnsFailure(502, f"dns_{op}_http_{status}")
    if data.get("status") != "SUCCESS":
        raise _DnsFailure(502, f"dns_{op}_failed")
    return zone, data

def _dns_label(name, zone):
    """zone-relative label from a client name: @/zone -> apex "",
    fqdn in-zone -> label, bare label kept; anything else named."""
    if name is None:
        name = ""
    if not isinstance(name, str):
        raise _DnsFailure(400, "dns_name_invalid: name must be a string")
    label = name.strip().lower().rstrip(".")
    if label in ("", "@", zone):
        return ""
    if label.endswith("." + zone):
        label = label[:-(len(zone) + 1)]
    labels = label.split(".")
    if len(label) > 253 or not all(
            part == "*" and i == 0 or
            len(part) <= 63 and _DNS_LABEL.match(part)
            for i, part in enumerate(labels)):
        raise _DnsFailure(400, f"dns_name_invalid: {label!r} is not a "
                               f"label in {zone} (use @ for apex)")
    return label

def _dns_int(value, field):
    if isinstance(value, bool):
        raise _DnsFailure(400, f"dns_{field}_invalid: integer required")
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if isinstance(value, str) and re.fullmatch(r"[0-9]+", value.strip()):
        value = int(value.strip())
    if not isinstance(value, int):
        raise _DnsFailure(400, f"dns_{field}_invalid: integer required")
    return value

def _validate_dns_record(body, zone):
    """create/edit fields -> normalized record + ttl_clamped flag.
    ttl below the porkbun floor clamps to 600 and says so by name
    in the response/audit, never silently."""
    rtype = body.get("type")
    rtype = rtype.strip().upper() if isinstance(rtype, str) else ""
    if rtype not in DNS_RECORD_TYPES:
        raise _DnsFailure(400, "dns_type_invalid: type must be one of "
                               + " ".join(DNS_RECORD_TYPES))
    value = body.get("value")
    if not isinstance(value, str) or not value.strip():
        raise _DnsFailure(400, "dns_value_invalid: value required")
    value = value.strip()
    if len(value) > 4096 or any(ord(c) < 32 or ord(c) == 127
                                 for c in value):
        raise _DnsFailure(400, "dns_value_invalid: value too long or "
                               "contains control characters")
    ttl = DNS_MIN_TTL if body.get("ttl") is None else _dns_int(body["ttl"], "ttl")
    if ttl < 0 or ttl > 2**31 - 1:
        raise _DnsFailure(400, "dns_ttl_invalid: ttl out of range")
    clamped = ttl < DNS_MIN_TTL
    record = {"zone": zone, "name": _dns_label(body.get("name"), zone),
              "type": rtype, "value": value,
              "ttl": max(DNS_MIN_TTL, ttl)}
    if body.get("priority") is not None:
        priority = _dns_int(body["priority"], "priority")
        if priority < 0 or priority > 65535:
            raise _DnsFailure(400, "dns_priority_invalid: 0-65535 required")
        record["priority"] = priority
    return record, clamped

def _dns_record_out(record):
    """panel shape: name is the fqdn for display, label the
    zone-relative name the edit form round-trips."""
    label = record["name"]
    out = {"zone": record["zone"], "label": label,
           "name": f"{label}.{record['zone']}" if label else record["zone"],
           "type": record["type"], "value": record["value"],
           "ttl": record["ttl"]}
    if record.get("id") is not None:
        out["id"] = str(record["id"])
    if record.get("priority") is not None:
        out["priority"] = record["priority"]
    return out

def dns_payload(env=None, transport=None):
    """live zone list for GET /api/dns.json. unconfigured or
    upstream failure -> ok:false, named error, empty records —
    never a snapshot presented as zone truth."""
    out = {"ok": False, "v": 1, "generated_at": now_iso(),
           "provider": "porkbun", "zone": None, "records": []}
    try:
        zone, _base, _k, _s = _dns_config(env)
        out["zone"] = zone
        _zone, data = _porkbun_call(
            "list", f"dns/retrieve/{quote(zone, safe='')}", {}, env, transport)
    except _DnsFailure as exc:
        out["error"] = exc.error
        if exc.detail:
            out["detail"] = exc.detail
        return out
    raw = data.get("records")
    if not isinstance(raw, list):
        out["error"] = "dns_list_bad_shape"
        return out
    records = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        try:
            ttl = int(item.get("ttl") or DNS_MIN_TTL)
        except (TypeError, ValueError):
            ttl = DNS_MIN_TTL
        prio = item.get("prio")
        try:
            priority = int(prio) if prio not in (None, "") else None
        except (TypeError, ValueError):
            priority = None
        name = str(item.get("name") or zone).strip().lower().rstrip(".")
        label = "" if name == zone else (
            name[:-(len(zone) + 1)] if name.endswith("." + zone) else name)
        record = {"zone": zone, "name": label,
                  "type": str(item.get("type") or "").upper(),
                  "value": str(item.get("content") or ""), "ttl": ttl,
                  "id": item.get("id"), "priority": priority}
        records.append(_dns_record_out(record))
    records.sort(key=lambda r: (r["name"], r["type"], r["value"]))
    out.update({"ok": True, "records": records, "count": len(records)})
    return out

def dns_mutate(body, env=None, transport=None):
    """POST /api/dns: create|edit|delete one record. returns
    (http_status, payload); validation/confirm refusals happen
    before any upstream call."""
    try:
        if not isinstance(body, dict):
            raise _DnsFailure(400, "dns_body_invalid: object required")
        unknown = sorted(set(body) - {"action", "id", "name", "type",
                                      "value", "ttl", "priority",
                                      "confirm"})
        if unknown:
            raise _DnsFailure(400, "dns_fields_invalid: unknown fields "
                                   + ", ".join(unknown))
        action = body.get("action")
        if action not in ("create", "edit", "delete"):
            raise _DnsFailure(400, "dns_action_invalid: action must be "
                                   "create, edit, or delete")
        if action in ("edit", "delete") and body.get("confirm") is not True:
            raise _DnsFailure(400, "confirm_required: dns edit/delete "
                                   "need an explicit confirm step "
                                   "(confirm:true)")
        zone, _base, _k, _s = _dns_config(env)
        record_id = body.get("id")
        if action in ("edit", "delete"):
            if isinstance(record_id, int) and not isinstance(record_id, bool):
                record_id = str(record_id)
            if not isinstance(record_id, str) or not re.fullmatch(
                    r"[A-Za-z0-9_-]+", record_id.strip()):
                raise _DnsFailure(400, f"dns_id_invalid: {action} requires "
                                       "a record id from the zone list")
            record_id = record_id.strip()
        if action == "delete":
            _porkbun_call("delete",
                          f"dns/delete/{quote(zone, safe='')}/"
                          f"{quote(record_id, safe='')}",
                          {}, env, transport)
            return 200, {"ok": True, "action": action, "zone": zone,
                         "id": record_id, "deleted": True}
        record, clamped = _validate_dns_record(body, zone)
        porkbun_body = {"name": record["name"], "type": record["type"],
                        "content": record["value"],
                        "ttl": str(record["ttl"])}
        if record.get("priority") is not None:
            porkbun_body["prio"] = str(record["priority"])
        if action == "create":
            _zone, data = _porkbun_call(
                "create", f"dns/create/{quote(zone, safe='')}",
                porkbun_body, env, transport)
            if data.get("id") is not None:
                record["id"] = data["id"]
        else:
            _porkbun_call("edit",
                          f"dns/edit/{quote(zone, safe='')}/"
                          f"{quote(record_id, safe='')}",
                          porkbun_body, env, transport)
            record["id"] = record_id
        payload = {"ok": True, "action": action, "zone": zone,
                   "record": _dns_record_out(record)}
        if record.get("id") is not None:
            payload["id"] = str(record["id"])
        if clamped:
            payload["ttl_clamped"] = True
            payload["detail"] = (f"ttl_clamped_to_{DNS_MIN_TTL}: porkbun "
                                 f"minimum ttl is {DNS_MIN_TTL}")
        return 200, payload
    except _DnsFailure as exc:
        payload = {"ok": False, "error": exc.error}
        if exc.detail:
            payload["detail"] = exc.detail
        return exc.status, payload

def esc(v):
    return html.escape(str(v if v is not None else ""), quote=True)

def human_bytes(n):
    if not isinstance(n, (int, float)):
        return "—"
    units = ["B", "KB", "MB", "GB", "TB"]
    v, i = abs(n), 0
    while v >= 1024 and i < len(units) - 1:
        v /= 1024; i += 1
    text = str(round(v)) if i == 0 else f"{v:.{0 if v >= 100 else 1}f}"
    return f"{'-' if n < 0 else ''}{text} {units[i]}"

def human_kb(v):
    try:
        return human_bytes(float(str(v).split()[0]) * 1024)
    except Exception:
        return "—"

def render_live_html(bundle, label="ec2"):
    """live server section, plain (oz 2026-12-23): status line +
    cards + expandable tables; bundle source/auth/endpoint strings
    never render, whatever the bundle carries."""
    if not bundle or not bundle.get("live"):
        return f'<p class="muted">▲ {esc(label)} unavailable</p>'
    st = bundle.get("status", {})
    structure = bundle.get("structure", {}).get("items", [])
    processes = sorted(bundle.get("processes", {}).get("by_name", {}).items(), key=lambda kv: -kv[1])[:20]
    stores = bundle.get("stores", {}).get("items", [])
    logs = bundle.get("logs", {}).get("items", [])
    host = st.get("host", {})
    mem = host.get("memory", {})
    failed = st.get("units_failed") or []
    when = st.get("generated_at") or bundle.get("fetched_at") or ""
    load = " · ".join(f"{float(n):.2f}" for n in host.get("loadavg", []))
    rows = lambda items, fn: "".join(fn(i) for i in items)
    def file_table(items, kind):
        body = rows(items, lambda i: f'<tr data-search-item data-search="{esc(label + " " + kind + " " + str(i.get("project","")) + " " + str(i.get("file",""))).lower()}"><td data-label="project">{esc(i.get("project"))}</td><td data-label="file">{esc(i.get("file"))}</td><td data-label="size">{esc(human_bytes(i.get("bytes")))}</td><td data-label="updated">{esc(local_time_label(i.get("mtime")) if i.get("mtime") else "—")}</td></tr>')
        return f'<div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>project</th><th>file</th><th>size</th><th>updated</th></tr></thead><tbody>{body}</tbody></table></div>'
    pct = lambda v: str(round(v * 100)) + "%" if isinstance(v, (int, float)) else "—"
    return f'''<p>● live{" · " + esc(local_time_label(when)) if when else ""} · load/core {esc(pct(host.get("load_per_core")))} · units running {esc(st.get("units_running", "—"))} · {"▲ failed: " + esc(", ".join(str(f) for f in failed)) if failed else "● no failed units"}</p>
<div class="cards"><div class="card"><div class="big">{esc(st.get("structure_count", len(structure)))}</div>hosted structure</div><div class="card"><div class="big">{esc(st.get("processes_total", bundle.get("processes", {}).get("total", "")))}</div>processes</div><div class="card"><div class="big">{esc(st.get("stores_count", len(stores)))}</div>state stores</div><div class="card"><div class="big">{esc(st.get("logs_count", len(logs)))}</div>log files</div>
<div class="card wide"><strong>host load</strong><br>{esc(load)}<br><span class="muted">disk free {esc(pct(host.get("disk_free_ratio")))}</span></div>
<div class="card wide"><strong>memory</strong><br>{esc(human_kb(host.get("mem_available_kb", mem.get("MemAvailable"))))} available of {esc(human_kb(host.get("mem_total_kb", mem.get("MemTotal"))))}<br><span class="muted">{esc(human_kb(mem.get("MemFree")))} free</span></div></div>
<div data-unit-tabs="{esc(label)}"><div class="unit-tabbar" role="tablist" aria-label="{esc(label)}"><button type="button" role="tab" data-unit-tab="structure" aria-selected="true">structure ({len(structure)})</button><button type="button" role="tab" data-unit-tab="processes" aria-selected="false">processes (top {len(processes)})</button><button type="button" role="tab" data-unit-tab="stores" aria-selected="false">stores ({len(stores)})</button><button type="button" role="tab" data-unit-tab="logs" aria-selected="false">logs ({len(logs)})</button></div><div data-unit-pane="structure"><div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>project</th><th>markers</th><th>units</th><th>data</th></tr></thead><tbody>{rows(structure, lambda i: f'<tr data-search-item data-search="{esc(label + " structure " + str(i.get("name","")) + " " + " ".join(i.get("markers", [])) + " " + " ".join(i.get("units", []))).lower()}"><td data-label="project"><strong>{esc(i.get("name"))}</strong></td><td data-label="markers">{esc(", ".join(i.get("markers", [])))}</td><td data-label="units">{esc(", ".join(i.get("units", [])))}</td><td data-label="data">{"● yes" if i.get("has_data") else "—"}</td></tr>')}</tbody></table></div></div><div data-unit-pane="processes" hidden><div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>name</th><th>count</th></tr></thead><tbody>{rows(processes, lambda kv: f'<tr data-search-item data-search="{esc(label + " process " + str(kv[0])).lower()}"><td data-label="name">{esc(kv[0])}</td><td data-label="count">{kv[1]}</td></tr>')}</tbody></table></div></div><div data-unit-pane="stores" hidden>{file_table(stores, "store")}</div><div data-unit-pane="logs" hidden>{file_table(logs, "log")}</div></div>'''

def inject_problems_banner(page, bundle, bundles=None):
    """live failure at request time outranks snapshot problems: banner first in section."""
    down = [bundles[k] for k in ("ec2", "cloudzy") if k in (bundles or {}) and not bundles[k].get("live")] if bundles else ([] if bundle and bundle.get("live") else [bundle or {}])
    if not down:
        return page
    who = ", ".join(f'{esc(b.get("label", "ec2"))} ({esc(b.get("error", "unknown"))})' for b in down)
    banner = f'<p>▲ <strong>{who} unreachable</strong> — live problems unavailable; ranking below may be stale.</p>'
    if "<!--casu-problems:start-->" in page:
        return page.replace("<!--casu-problems:start-->", "<!--casu-problems:start-->" + banner, 1)
    return page

def inject_live_html(page, bundle, bundles=None):
    live = render_live_html(bundle, "ec2")
    if "<!--casu-live-server:start-->" in page:
        page = re.sub(r"<!--casu-live-server:start-->.*?<!--casu-live-server:end-->",
                      "<!--casu-live-server:start-->" + live + "<!--casu-live-server:end-->", page, flags=re.S)
    else:
        page = page.replace("</main>", f'<section aria-label="server ec2"><h2>server ec2</h2>{live}</section></main>')
    cloudzy = (bundles or {}).get("cloudzy")
    if cloudzy is not None and "<!--casu-live-cloudzy:start-->" in page:
        page = re.sub(r"<!--casu-live-cloudzy:start-->.*?<!--casu-live-cloudzy:end-->",
                      "<!--casu-live-cloudzy:start-->" + render_live_html(cloudzy, "cloudzy") + "<!--casu-live-cloudzy:end-->", page, flags=re.S)
    return page

def audit_data_html(audit):
    """host audit live data embed. viewer layer is client-side
    (src/audit-viewers.js inlined in panel page): data captured
    separate, selectable viewers render over it. no python mirror
    of audit markup. raw data also at /api/audit.json."""
    payload = json.dumps(audit or {}).replace("<", "\\u003c")
    return ('<div id="audit-live">'
            f'<script type="application/json" id="audit-data">{payload}</script>'
            '<p class="muted">◆ loading…</p></div>')

def _table(head, rows):
    return ('<div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0">'
            f'<table><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table></div>')

def _readme_freshness_html(doc):
    """readme freshness summary line (oz 2026-12-21): whole percentages."""
    rf = (doc or {}).get("readme_freshness") or {}
    if not rf:
        return ""
    parts = [f'{esc(rf.get("checked"))} checked',
             f'{esc(rf.get("fresh"))} fresh ({esc(rf.get("fresh_percent"))}%)']
    if rf.get("stale"):
        parts.append(f'▲ {esc(rf.get("stale"))} stale ({esc(rf.get("stale_percent"))}%)')
    if rf.get("overridden"):
        parts.append(f'{esc(rf.get("overridden"))} overridden')
    if rf.get("missing"):
        parts.append(f'▲ {esc(rf.get("missing"))} missing')
    return ('<p data-search-item data-search="readme freshness stale overridden missing">'
            '◆ readme freshness: ' + ' · '.join(parts) + '</p>')

def render_registry_doctor_html(rd):
    """status/doctor/git-discord/projects fragments from live payload."""
    st, doc = rd.get("status") or {}, rd.get("doctor") or {}
    counts = lambda o: " · ".join(f"{k}: {v}" for k, v in sorted((o or {}).items(), key=lambda kv: -kv[1])) or "none"
    gh = st.get("gh") or {}
    status_html = (
      '<div class="cards">'
      f'<div class="card"><div class="big">{esc(st.get("projects"))}</div>projects</div>'
      f'<div class="card"><strong>types</strong><br>{esc(counts(st.get("byType")))}</div>'
      f'<div class="card"><strong>tiers</strong><br>{esc(counts(st.get("byTier")))}</div>'
      f'<div class="card"><strong>github</strong><br>'
      f'{"● logged in" if gh.get("authed") else "▲ not logged in" if gh.get("available") else "▲ unavailable"}</div></div>')
    debt_rows = "".join(
        f'<tr data-search-item data-search="{esc("flag " + str(l.get("kind")) + " " + str(l.get("deadline"))).lower()}">'
        f'<td data-label="flag">▲ {esc(l.get("kind"))}</td><td data-label="count">{esc(l.get("count"))}</td>'
        f'<td data-label="share">{esc(str(l.get("percent")) + "%" if l.get("percent") is not None else "")}</td>'
        f'<td data-label="deadline / gate">{esc(l.get("deadline"))}</td></tr>'
        for l in doc.get("ledger") or [])
    git_rows = "".join(
        f'<tr data-search-item data-search="{esc("git discord flag " + str(l.get("kind"))).lower()}">'
        f'<td data-label="flag">▲ {esc(l.get("kind"))}</td><td data-label="count">{esc(l.get("count"))}</td>'
        f'<td data-label="deadline / gate">{esc(l.get("deadline"))}</td></tr>'
        for l in rd.get("gitDiscord") or []) or '<tr><td data-label="status" colspan="3">● clear</td></tr>'
    proj_rows = ""
    for p in doc.get("items") or []:
        flags = "<br>".join("▲ " + esc(f.get("kind")) for f in p.get("flags") or []) or "● clear"
        search = esc("project " + str(p.get("name")) + " " + str(p.get("type")) + " " +
                     str(p.get("tier")) + " " + str(p.get("hosting") or "") + " " +
                     " ".join(f.get("kind", "") for f in p.get("flags") or [])).lower()
        proj_rows += (
          f'<tr data-search-item data-search="{search}">'
          f'<td data-label="project"><strong>{esc(p.get("name"))}</strong></td>'
          f'<td data-label="type">{esc(p.get("type"))}</td>'
          f'<td data-label="tier">{esc(p.get("tier"))}</td>'
          f'<td data-label="hosting">{esc(p.get("hosting") or "")}</td>'
          f'<td data-label="canonical">{esc(p.get("canonical_host") or "—")}</td>'
          f'<td data-label="preview">{esc(p.get("preview_host") or "—")}</td>'
          f'<td data-label="flags">{flags}</td></tr>')
    return {
        "status": status_html,
        "doctor": f'<p>{len(doc.get("ledger") or [])} flags</p>' + _readme_freshness_html(doc) + _table("<th>flag</th><th>count</th><th>share</th><th>deadline / gate</th>", debt_rows),
        "git-discord": f'<p>{len(rd.get("gitDiscord") or [])} flags</p>' + _table("<th>flag</th><th>count</th><th>deadline / gate</th>", git_rows),
        "projects": f'<p>{len(doc.get("items") or [])} projects</p>' + _table("<th>project</th><th>type</th><th>tier</th><th>hosting</th><th>canonical</th><th>preview</th><th>flags</th>", proj_rows),
    }

def _replace_marker(page, name, inner):
    pat = f"<!--casu-{name}:start-->.*?<!--casu-{name}:end-->"
    if re.search(pat, page, flags=re.S):
        return re.sub(pat, lambda m: f"<!--casu-{name}:start-->{inner}<!--casu-{name}:end-->",
                      page, count=1, flags=re.S)
    return page

def inject_registry_doctor(page, rd, snapshot_generated_at=None):
    """live registry/doctor replaces snapshot sections; stale or
    unavailable keeps snapshot, labeled stale, never current."""
    if rd and rd.get("live") and rd.get("doctor"):
        for name, inner in render_registry_doctor_html(rd).items():
            page = _replace_marker(page, name, inner)
        source = (f'● registry/doctor live · generated '
                  f'{esc(local_time_label(rd.get("generated_at")))} · '
                  f'{esc((rd.get("status") or {}).get("projects"))} projects')
    else:
        generated = (rd or {}).get("generated_at") or snapshot_generated_at
        source = (f'▲ registry/doctor stale · generated '
                  f'{esc(local_time_label(generated))}')
    return _replace_marker(page, "registry-doctor-source", source)

def inject_audit(page, audit):
    return _replace_marker(page, "audit", audit_data_html(audit))

def inject_aws(page, root):
    """aws budget embed from the file published beside this panel
    instance (vm daily collect + publish; login-gated page only,
    no public endpoint — credit balances stay off public routes).
    missing/unreadable keeps the build-snapshot embed, age labeled
    by the renderer."""
    try:
        f = Path(os.environ.get("CASU_AWS_BUDGET_FILE") or (root / "aws-budget.json"))
        data = json.loads(f.read_text())
    except Exception:
        return page
    payload = json.dumps(data).replace("<", "\\u003c")
    embed = ('<div id="aws-live">'
             f'<script type="application/json" id="aws-data">{payload}</script>'
             '<p class="muted">◆ loading…</p></div>')
    return _replace_marker(page, "aws", embed)

def merge_panel_json(snapshot, bundle, bundles=None):
    out = dict(snapshot)
    rd = (bundles or {}).get("registry_doctor") or {}
    if rd.get("live") and rd.get("doctor"):
        out["status"] = rd["status"]; out["doctor"] = rd["doctor"]
        out["gitDiscord"] = rd.get("gitDiscord") or []
    out["registry_doctor"] = {k: rd.get(k) for k in
        ("live", "stale", "generated_at", "age_seconds", "stale_after_seconds",
         "fetched_from", "fetched_at", "error", "source")}
    out["audit"] = (bundles or {}).get("audit")
    out["snapshot_generated_at"] = snapshot.get("snapshot_generated_at") or snapshot.get("generated_at")
    out["live_server_fetched_at"] = bundle.get("fetched_at")
    out["server"] = bundle
    if bundles:
        out["server_cloudzy"] = bundles.get("cloudzy")
    out["data_sources"] = {
        "registry_doctor": (f"live vm-computed {rd.get('generated_at')} age {rd.get('age_seconds')}s fetched at request time from server casu ({rd.get('fetched_from')})"
                            if rd.get("live") else
                            f"▲ stale/unavailable live source ({rd.get('error') or 'stale'}); build snapshot {out['snapshot_generated_at']} fallback, not current"),
        "kb_audit_migration_problems": f"build snapshot {out['snapshot_generated_at']}",
        "host_audit": "live collectors both hosts fetched at request time; cached per collector, last-run labeled",
        "server": f"live {BASE}/*.json fetched at request time {bundle.get('fetched_at')}, live={bundle.get('live')}",
        "server_ec2": f"live {BASE}/*.json fetched at request time {bundle.get('fetched_at')}, live={bundle.get('live')}",
        "server_cloudzy": f"live cloudzy {CLOUDZY_BASE}/*.json fetched at request time {(bundles or {}).get('cloudzy', {}).get('fetched_at')}, live={(bundles or {}).get('cloudzy', {}).get('live')}",
    }
    return out

def health_payload(bundle, bundles=None, auth=None, snapshot_generated_at=None):
    st = bundle.get("status", {}) if bundle.get("live") else {}
    cz = (bundles or {}).get("cloudzy", {})
    czst = cz.get("status", {}) if cz.get("live") else {}
    env = (auth or {}).get("environment") or os.environ.get("CASU_PANEL_ENV", "preview")
    snap_age = None
    if snapshot_generated_at:
        try:
            snap_age = max(0, int(time.time() - calendar.timegm(time.strptime(snapshot_generated_at, "%Y-%m-%dT%H:%M:%SZ"))))
        except Exception:
            snap_age = None
    return {"ok": bool(bundle.get("live")), "service": "casu-admin-panel",
            "mode": "login required",
            "environment": env,
            "auth_configured": bool((auth or {}).get("configured")) if auth is not None else None,
            "snapshot_generated_at": snapshot_generated_at, "snapshot_age_seconds": snap_age,
            "live_server_fetched_at": bundle.get("fetched_at"), "live": bundle.get("live", False),
            "structure_count": st.get("structure_count"), "processes_total": st.get("processes_total"),
            "stores_count": st.get("stores_count"), "logs_count": st.get("logs_count"),
            "server_generated_at": st.get("generated_at"), "source": f"{BASE}/status.json",
            "registry_doctor": {k: ((bundles or {}).get("registry_doctor") or {}).get(k) for k in
                ("live", "stale", "generated_at", "age_seconds", "fetched_from", "error")} | {
                "projects": (((bundles or {}).get("registry_doctor") or {}).get("status") or {}).get("projects")},
            "audit": {label: {"live": ((bundles or {}).get("audit") or {}).get(label, {}).get("live", False),
                "collectors_with_data": sum(1 for c in (((bundles or {}).get("audit") or {}).get(label, {}).get("collectors") or {}).values() if c.get("last_run")),
                "storage_audit_last_run": (((bundles or {}).get("audit") or {}).get(label, {}).get("collectors") or {}).get("storage-audit", {}).get("last_run")}
                for label in ("ec2", "cloudzy")},
            "cloudzy": {"live": cz.get("live", False), "fetched_at": cz.get("fetched_at"),
                        "structure_count": czst.get("structure_count"),
                        "processes_total": czst.get("processes_total"),
                        "units_running": czst.get("units_running"),
                        "units_failed": czst.get("units_failed"),
                        "load_per_core": czst.get("host", {}).get("load_per_core"),
                        "source": f"{CLOUDZY_BASE}/status.json"}}

# ------------------------------------------------------------ actions --
# panel-side immediate + vm-bound signed queue + schedules
# (oz 2026-12-21, wiring oz 2026-12-22). catalog ids mirror
# src/panel.js PANEL_ACTIONS (python test pins the two lists equal).
COLLECTOR_IDS = ["specs", "memory", "cpu", "load", "uptime", "storage",
                 "storage-audit", "historical"]
CHEAP_COLLECTORS = [c for c in COLLECTOR_IDS if c != "storage-audit"]
ACTION_CATALOG = [
    {"id": "audit-run", "label": "◆ run host audit collectors",
     "kind": "panel", "confirm": True, "cooldown_s": 15,
     "params": {"host": "ec2|cloudzy",
                "collectors": "full|subset of collector ids"},
     "detail": "run a collector subset (or full battery) on ec2/cloudzy "
               "via server casu /audit/run.json; results cached per "
               "collector server-side, heavy storage-audit daily-cached "
               "and advised against ad hoc"},
    {"id": "registry-doctor-refresh", "label": "◆ refresh registry/doctor",
     "kind": "panel", "confirm": True, "cooldown_s": 5, "params": {},
     "detail": "bust panel cache and re-fetch vm-published "
               "registry-doctor.json from both hosts, report age/live; "
               "refresh only — republishing is the publish-doctor action"},
    {"id": "cloudzy-watch", "label": "◆ cloudzy watch check",
     "kind": "panel", "confirm": True, "cooldown_s": 5, "params": {},
     "detail": "evaluate cloudzy migration tripwire signals (load, "
               "storage, memory, failed units, reachability) from live "
               "bundles + audit history; report only, no migration"},
    {"id": "rag-reindex", "label": "◆ rag reindex",
     "kind": "vm", "confirm": True, "cooldown_s": 60,
     "params": {"embed": "bool"},
     "detail": "queue a signed vm request to rebuild the casu rag "
               "index on the vm; embed:true also refreshes embeddings; "
               "result lands in the results queue below"},
    {"id": "delegate-ingest", "label": "◆ delegate ingest",
     "kind": "vm", "confirm": True, "cooldown_s": 60,
     "params": {"host": "cloudzy|ec2|both"},
     "detail": "queue a signed vm request to ingest delegate reports "
               "from the chosen host(s); result lands in the results "
               "queue below"},
    {"id": "publish-doctor", "label": "◆ publish doctor",
     "kind": "vm", "confirm": True, "cooldown_s": 60, "params": {},
     "detail": "queue a signed vm request to recompute and republish "
               "registry/doctor from the vm; result lands in the "
               "results queue below"},
    {"id": "report-generate", "label": "◆ generate report",
     "kind": "vm", "confirm": True, "cooldown_s": 60,
     "params": {"kind": "infra"},
     "detail": "queue a signed vm request to generate an infra "
               "report; the report rides back in results and shows "
               "under reports below"},
    {"id": "schedule-create", "label": "◆ schedule an action",
     "kind": "schedule", "confirm": True, "cooldown_s": 5,
     "params": {"action": "vm allowlist or audit-run/cloudzy-watch/"
                          "registry-doctor-refresh",
                "params": "params for that action",
                "cadence": "once|daily|weekly|interval",
                "at": "iso timestamp of first run",
                "interval_hours": "required for interval cadence"},
     "detail": "schedule a vm or panel-side action once, daily, "
               "weekly, or every interval_hours; due schedules "
               "materialize into the vm outbox or execute panel-side"},
    {"id": "schedule-cancel", "label": "◆ cancel a schedule",
     "kind": "schedule", "confirm": True, "cooldown_s": 5,
     "params": {"schedule_id": "id from schedules list"},
     "detail": "disable a schedule by id; it stays listed, "
               "disabled, and never fires again"},
]
ACTION_IDS = [a["id"] for a in ACTION_CATALOG]
# vm runner allowlist (shared contract, oz 2026-12-22): the vm only
# executes these, only from signed, unexpired outbox requests.
VM_ACTIONS = ["rag-reindex", "delegate-ingest", "publish-doctor",
              "report-generate"]
PANEL_SIDE_ACTIONS = ["audit-run", "registry-doctor-refresh",
                      "cloudzy-watch"]
SCHEDULABLE_ACTIONS = VM_ACTIONS + PANEL_SIDE_ACTIONS
SCHEDULE_CADENCES = ["once", "daily", "weekly", "interval"]
REQUEST_TTL_S = 7 * 24 * 60 * 60
# fallback only; build snapshot panel.json watch_thresholds (from
# src/migration.js WATCH_THRESHOLDS) is the source when present.
DEFAULT_WATCH_THRESHOLDS = {
    "load_per_core": {"near": 1.5, "watch": 2.0,
                      "fired": "load/core >2 sustained 24h with failures"},
    "disk_free_ratio": {"watch": 0.20, "near": 0.15, "fired": 0.10},
    "mem_available_ratio": {"watch": 0.25, "near": 0.15, "fired": 0.10},
}
_actions_lock = threading.Lock()
_actions_last = {}  # cooldown key -> epoch

def actions_audit_path(root, auth=None):
    env = os.environ.get("CASU_ACTIONS_AUDIT")
    if env:
        return Path(env)
    if auth is not None and getattr(auth, "store", None):
        return Path(auth.store).parent / "actions-audit.jsonl"
    return Path(root).resolve().parent.parent / "actions-audit.jsonl"

def append_actions_audit(root, auth, record):
    """append-only jsonl beside the instance; failure is reported in
    the record result, never silently swallowed by callers."""
    path = actions_audit_path(root, auth)
    with _actions_lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a") as f:
            f.write(json.dumps(record) + "\n")
    return str(path)

def read_actions_audit(root, auth, limit=20):
    path = actions_audit_path(root, auth)
    if not path.is_file():
        return []
    out = []
    for line in path.read_text().splitlines():
        try:
            out.append(json.loads(line))
        except Exception:
            continue
    return out[-limit:][::-1]

# panel-actions queue + schedules (oz 2026-12-22) ----------------------
# layout: panel-actions dir beside the auth store
# (CASU_PANEL_ACTIONS_DIR override) holding outbox.jsonl (signed vm
# requests), results.jsonl (vm results, reports ride inside),
# schedules.json. the ed25519 private key lives beside the auth
# store, outside the queue dir (the dir is the panel<->vm channel;
# the private key never enters it), mode 0600, base64url seed text.
# public key file panel-actions.pub (base64url raw 32-byte key) sits
# beside the auth store and is copied into the queue dir for the vm
# runner. signature: ed25519 over canonical json (sorted keys,
# compact separators, utf-8) of the request excluding "signature";
# signature and nonce are base64url.
_materialize_lock = threading.Lock()
_scheduler_keys = set()
_scheduler_lock = threading.Lock()

def _auth_store_dir(root, auth=None):
    if auth is not None and getattr(auth, "store", None):
        return Path(auth.store).parent
    return Path(root).resolve().parent.parent

def panel_actions_dir(root, auth=None):
    env = os.environ.get("CASU_PANEL_ACTIONS_DIR")
    if env:
        return Path(env)
    return _auth_store_dir(root, auth) / "panel-actions"

def panel_action_key_paths(root, auth=None):
    base = _auth_store_dir(root, auth)
    return base / "panel-actions.key", base / "panel-actions.pub"

def canonical_json(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=False).encode()

def _ed_encode_point(x, y):
    b = bytearray(y.to_bytes(32, "little"))
    if x & 1:
        b[31] |= 0x80
    return bytes(b)

def _ed_mul_fast(k, point):
    """scalar mul in extended coordinates (a=-1 twisted edwards);
    same curve as verify_eddsa below, fast enough to sign inline."""
    q, d = _ED_Q, _ED_D
    def add(p, r):
        x1, y1, z1, t1 = p
        x2, y2, z2, t2 = r
        a_ = (y1 - x1) * (y2 - x2) % q
        b_ = (y1 + x1) * (y2 + x2) % q
        c_ = 2 * d * t1 * t2 % q
        d_ = 2 * z1 * z2 % q
        e_, f_, g_, h_ = b_ - a_, d_ - c_, d_ + c_, b_ + a_
        return e_ * f_ % q, g_ * h_ % q, f_ * g_ % q, e_ * h_ % q
    result = (0, 1, 1, 0)
    addend = (point[0], point[1], 1, point[0] * point[1] % q)
    while k:
        if k & 1:
            result = add(result, addend)
        addend = add(addend, addend)
        k >>= 1
    x, y, z, _t = result
    zinv = pow(z, -1, q)
    return x * zinv % q, y * zinv % q

def ed25519_sign(seed, msg):
    """rfc 8032 sign from a 32-byte seed; returns (public, signature)."""
    if len(seed) != 32:
        raise ValueError("ed25519 seed must be 32 bytes")
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    pub = _ed_encode_point(*_ed_mul_fast(a, _ED_B))
    r = int.from_bytes(hashlib.sha512(h[32:] + msg).digest(),
                       "little") % _ED_L
    r_enc = _ed_encode_point(*_ed_mul_fast(r, _ED_B))
    k = int.from_bytes(hashlib.sha512(r_enc + pub + msg).digest(), "little")
    s = (r + k * a) % _ED_L
    return pub, r_enc + s.to_bytes(32, "little")

def _read_seed(path):
    raw = path.read_bytes().strip()
    if len(raw) == 32:
        return raw
    try:
        seed = unb64u(raw.decode())
    except Exception:
        try:
            seed = bytes.fromhex(raw.decode())
        except Exception:
            raise ValueError("panel-actions private key unreadable")
    if len(seed) != 32:
        raise ValueError("panel-actions private key unreadable")
    return seed

def ensure_panel_action_key(root, auth=None):
    """generate the panel-side keypair on first use; private 0600
    beside the auth store, public panel-actions.pub beside it and
    copied into the queue dir. returns (seed, public_bytes)."""
    priv_path, pub_path = panel_action_key_paths(root, auth)
    queue_dir = panel_actions_dir(root, auth)
    with _actions_lock:
        priv_path.parent.mkdir(parents=True, exist_ok=True)
        if priv_path.is_file():
            seed = _read_seed(priv_path)
            try:
                os.chmod(priv_path, 0o600)
            except OSError:
                pass
        else:
            seed = secrets.token_bytes(32)
            try:
                fd = os.open(priv_path,
                             os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                # sibling instance (preview/canonical sharing the
                # auth store) generated first; adopt its key
                for _ in range(50):
                    try:
                        seed = _read_seed(priv_path)
                        break
                    except (ValueError, OSError):
                        time.sleep(0.02)
                else:
                    raise
            else:
                try:
                    os.write(fd, (b64u(seed) + "\n").encode())
                finally:
                    os.close(fd)
                os.chmod(priv_path, 0o600)
        pub, _sig = ed25519_sign(seed, b"")
        queue_dir.mkdir(parents=True, exist_ok=True)
        for target in (pub_path, queue_dir / "panel-actions.pub"):
            if not target.is_file() or target.read_text().strip() != b64u(pub):
                target.write_text(b64u(pub) + "\n")
        return seed, pub

def sign_panel_action_request(seed, request):
    pub, sig = ed25519_sign(seed, canonical_json(request))
    return {**request, "signature": b64u(sig)}, pub

def verify_panel_action_request(request, pub):
    """vm-side check, mirrored here for tests: signature over
    canonical json excluding the signature field itself."""
    if not isinstance(request, dict) or not request.get("signature"):
        return False
    unsigned = {k: v for k, v in request.items() if k != "signature"}
    try:
        return verify_eddsa(pub, canonical_json(unsigned),
                            unb64u(request["signature"]))
    except Exception:
        return False

def validate_action_params(action_id, params):
    """normalize + validate params for one vm/panel-side action.
    unknown keys and bad values are refusals, never coerced."""
    if params is None:
        params = {}
    if not isinstance(params, dict):
        raise ValueError("params must be an object")
    allowed = {
        "audit-run": {"host", "collectors"},
        "registry-doctor-refresh": set(),
        "cloudzy-watch": set(),
        "rag-reindex": {"embed"},
        "delegate-ingest": {"host"},
        "publish-doctor": set(),
        "report-generate": {"kind"},
    }
    if action_id not in allowed:
        raise ValueError(f"unknown action; catalog: {', '.join(ACTION_IDS)}")
    unknown = sorted(set(params) - allowed[action_id])
    if unknown:
        raise ValueError(f"unknown params for {action_id}: "
                         f"{', '.join(unknown)}")
    if action_id == "audit-run":
        host, collectors = params.get("host"), params.get("collectors")
        if host not in HOST_BASES:
            raise ValueError("host must be ec2 or cloudzy")
        if collectors == "full":
            return {"host": host, "collectors": "full"}
        if isinstance(collectors, list) and collectors and \
                all(c in COLLECTOR_IDS for c in collectors):
            return {"host": host,
                    "collectors": list(dict.fromkeys(collectors))}
        raise ValueError("collectors must be full or a non-empty subset "
                         f"of {','.join(COLLECTOR_IDS)}")
    if action_id == "rag-reindex":
        embed = params.get("embed", False)
        if type(embed) is not bool:
            raise ValueError("embed must be a bool")
        return {"embed": embed}
    if action_id == "delegate-ingest":
        host = params.get("host", "both")
        if host not in ("cloudzy", "ec2", "both"):
            raise ValueError("host must be cloudzy, ec2, or both")
        return {"host": host}
    if action_id == "report-generate":
        kind = params.get("kind", "infra")
        if kind != "infra":
            raise ValueError("kind must be infra")
        return {"kind": kind}
    return {}

def _iso(epoch):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(epoch))

def _parse_iso(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("at must be an iso timestamp")
    text = value.strip()
    try:
        dt = datetime.datetime.fromisoformat(
            text[:-1] + "+00:00" if text.endswith(("Z", "z")) else text)
    except ValueError:
        raise ValueError("at must be an iso timestamp")
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.timezone.utc)
    return dt.timestamp()

def _read_jsonl(path):
    if not path.is_file():
        return []
    out = []
    for line in path.read_text().splitlines():
        if not line.strip():
            continue
        try:
            out.append(json.loads(line))
        except Exception:
            continue
    return out

def _append_jsonl(path, record):
    with _actions_lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a") as f:
            f.write(json.dumps(record) + "\n")

def enqueue_vm_action(root, auth, action_id, params, origin_host=None,
                      now=None):
    """sign + append one vm-bound request to outbox.jsonl (202)."""
    if action_id not in VM_ACTIONS:
        raise ValueError(f"{action_id} is not a vm action; "
                         f"vm allowlist: {', '.join(VM_ACTIONS)}")
    params = validate_action_params(action_id, params)
    now = time.time() if now is None else now
    seed, _pub = ensure_panel_action_key(root, auth)
    request = {
        "v": 1,
        "id": str(uuid.uuid4()),
        "action": action_id,
        "params": params,
        "created_at": _iso(now),
        "expires_at": _iso(now + REQUEST_TTL_S),
        "nonce": b64u(secrets.token_bytes(16)),
        # env pin wins: the vm runner refuses origin_host != the
        # instance host, so deployment pins it per instance
        "origin_host": os.environ.get("CASU_PANEL_ORIGIN_HOST") or
            origin_host or socket.gethostname(),
    }
    signed, _pub = sign_panel_action_request(seed, request)
    _append_jsonl(panel_actions_dir(root, auth) / "outbox.jsonl", signed)
    return {**signed, "queued": True,
            "lines": [f"◆ queued {action_id} for the vm · id {signed['id']}",
                      f"◆ signed request expires {signed['expires_at']}; "
                      "result lands in the results queue"]}

def load_schedules(root, auth=None):
    path = panel_actions_dir(root, auth) / "schedules.json"
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text())
    except Exception:
        return []
    if isinstance(data, dict):
        data = data.get("schedules") or []
    return data if isinstance(data, list) else []

def save_schedules(root, auth, schedules):
    path = panel_actions_dir(root, auth) / "schedules.json"
    with _actions_lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"v": 1, "schedules": schedules},
                                  indent=2) + "\n")
        tmp.replace(path)
    return path

def validate_schedule_spec(spec, now=None):
    """normalize a schedule-create spec; refusals raise ValueError."""
    if not isinstance(spec, dict):
        raise ValueError("schedule spec must be an object")
    now = time.time() if now is None else now
    action = spec.get("action")
    if action not in SCHEDULABLE_ACTIONS:
        raise ValueError("scheduled action must be one of "
                         f"{', '.join(SCHEDULABLE_ACTIONS)}")
    params = validate_action_params(action, spec.get("params") or {})
    cadence = spec.get("cadence")
    if cadence not in SCHEDULE_CADENCES:
        raise ValueError(f"cadence must be one of "
                         f"{', '.join(SCHEDULE_CADENCES)}")
    at_epoch = _parse_iso(spec.get("at"))
    if at_epoch <= now:
        raise ValueError("at must be in the future")
    interval = spec.get("interval_hours")
    if cadence == "interval":
        if isinstance(interval, bool) or \
                not isinstance(interval, (int, float)) or \
                not 0 < interval <= 24 * 366:
            raise ValueError("interval_hours must be a number in "
                             "(0, 8784] for interval cadence")
        if float(interval).is_integer():
            interval = int(interval)
    elif interval is not None:
        raise ValueError("interval_hours only applies to interval cadence")
    return {"action": action, "params": params, "cadence": cadence,
            "at": _iso(at_epoch), "interval_hours": interval}

def create_schedule(root, auth, spec, origin_host=None, now=None):
    now = time.time() if now is None else now
    norm = validate_schedule_spec(spec, now=now)
    schedule = {
        "id": str(uuid.uuid4()),
        **norm,
        "next_run": norm["at"],
        "enabled": True,
        "created_at": _iso(now),
        "last_run": None,
        "last_result": None,
        # env pin wins: the vm runner refuses origin_host != the
        # instance host, so deployment pins it per instance
        "origin_host": os.environ.get("CASU_PANEL_ORIGIN_HOST") or
            origin_host or socket.gethostname(),
    }
    schedules = load_schedules(root, auth)
    schedules.append(schedule)
    save_schedules(root, auth, schedules)
    return {**schedule, "schedule_id": schedule["id"],
            "lines": [f"◆ scheduled {schedule['action']} "
                      f"({schedule['cadence']}) · id {schedule['id']}",
                      f"◆ next run {schedule['next_run']}"]}

def cancel_schedule(root, auth, schedule_id, now=None):
    if not isinstance(schedule_id, str) or not schedule_id.strip():
        raise ValueError("schedule_id required")
    schedules = load_schedules(root, auth)
    target = next((s for s in schedules if s.get("id") == schedule_id),
                  None)
    if target is None:
        raise ValueError(f"unknown schedule_id {schedule_id}")
    if target.get("enabled"):
        target["enabled"] = False
        target["next_run"] = None
        target["cancelled_at"] = _iso(time.time() if now is None else now)
        save_schedules(root, auth, schedules)
        lines = [f"◆ cancelled schedule {schedule_id} "
                 f"({target.get('action')}); it will not fire again"]
    else:
        lines = [f"◆ schedule {schedule_id} already disabled"]
    return {**target, "schedule_id": schedule_id, "lines": lines}

def _advance_next_run(schedule, now):
    """next_run after a fire; once disables, repeating cadences skip
    missed slots (fire once, next slot strictly after now)."""
    if schedule["cadence"] == "once":
        schedule["enabled"] = False
        schedule["next_run"] = None
        return
    step = {"daily": 86400, "weekly": 7 * 86400}.get(schedule["cadence"])
    if step is None:
        step = float(schedule["interval_hours"]) * 3600
    prev = _parse_iso(schedule["next_run"])
    nxt = prev + step * (int((now - prev) // step) + 1)
    schedule["next_run"] = _iso(nxt)

def materialize_due_schedules(root, auth, now=None, panel_runner=None):
    """fire every due schedule: vm actions enqueue signed requests,
    panel-side actions execute via run_action. each fire audit-logged
    (actor panel-schedule) and persisted before the next, so a crash
    costs one slice, never the whole pass. reentry-guarded."""
    if not _materialize_lock.acquire(blocking=False):
        return []
    try:
        now = time.time() if now is None else now
        fired = []
        schedules = load_schedules(root, auth)
        for schedule in schedules:
            if not schedule.get("enabled") or not schedule.get("next_run"):
                continue
            try:
                due = _parse_iso(schedule["next_run"]) <= now
            except ValueError:
                due = False
            if not due:
                continue
            action = schedule.get("action")
            status, summary = 200, {}
            try:
                if action in VM_ACTIONS:
                    queued = enqueue_vm_action(
                        root, auth, action, schedule.get("params") or {},
                        origin_host=schedule.get("origin_host"), now=now)
                    status = 202
                    summary = {"ok": True, "queued": True,
                               "id": queued["id"], "action": action}
                elif action in PANEL_SIDE_ACTIONS:
                    runner = panel_runner or run_action
                    status, result = runner(
                        action, dict(schedule.get("params") or {}), root)
                    summary = {"ok": status < 300, "action": action,
                               "lines": (result or {}).get("lines", [])[:8]}
                else:
                    raise ValueError(f"unschedulable action {action}")
            except Exception as e:
                status = 400 if isinstance(e, ValueError) else 502
                summary = {"ok": False, "action": action,
                           "error": str(e)[:300]}
            schedule["last_run"] = _iso(now)
            schedule["last_result"] = summary
            _advance_next_run(schedule, now)
            save_schedules(root, auth, schedules)
            try:
                append_actions_audit(root, auth, {
                    "ts": _iso(now), "verb": "panel-action",
                    "action": action, "environment":
                        getattr(auth, "environment", None),
                    "actor": "panel-schedule",
                    "schedule_id": schedule.get("id"),
                    "params": schedule.get("params") or {},
                    "ok": bool(summary.get("ok")), "status": status,
                    **({"error": summary["error"]}
                       if summary.get("error") else {})})
            except Exception:
                pass  # schedule state already persisted; audit is a copy
            fired.append({"schedule_id": schedule.get("id"),
                          "action": action, "status": status, **summary})
        return fired
    finally:
        _materialize_lock.release()

def ensure_scheduler(root, auth):
    """60s background materialize thread, one per queue dir; also
    fires once immediately so an api hit materializes due schedules."""
    key = str(panel_actions_dir(root, auth))
    with _scheduler_lock:
        if key in _scheduler_keys:
            return False
        _scheduler_keys.add(key)
    def loop():
        while True:
            try:
                materialize_due_schedules(root, auth)
            except Exception:
                pass
            time.sleep(60)
    threading.Thread(target=loop, daemon=True,
                     name="casu-panel-scheduler").start()
    return True

def actions_state(root, auth=None):
    """queue/results/schedules/reports for GET /api/actions. queue =
    outbox requests with no result yet; reports ride in results."""
    queue_dir = panel_actions_dir(root, auth)
    outbox = _read_jsonl(queue_dir / "outbox.jsonl")
    results = _read_jsonl(queue_dir / "results.jsonl")
    done_ids = {r.get("id") for r in results if isinstance(r, dict)}
    queue = [{k: r.get(k) for k in
              ("v", "id", "action", "params", "created_at", "expires_at",
               "origin_host")}
             for r in outbox if isinstance(r, dict)
             and r.get("id") not in done_ids]
    reports = [{"id": r.get("id"), "action": r.get("action"),
                "finished_at": r.get("finished_at") or r.get("at") or
                r.get("ts"), "ok": r.get("ok"), "status": r.get("status"),
                # vm runner reports ride in result lines; an explicit
                # report field wins when present
                "report": r.get("report") if r.get("report") is not None
                          else "\n".join(r.get("lines") or [])}
               for r in reversed(results)
               if isinstance(r, dict) and (r.get("report") is not None or
                                           r.get("action") ==
                                           "report-generate")]
    return {"queue": queue[-100:], "results": results[-50:][::-1],
            "schedules": load_schedules(root, auth),
            "reports": reports[:20]}

def _extract_params(action_id, body):
    if isinstance(body.get("params"), dict):
        return body["params"]
    if body.get("params") is not None:
        raise ValueError("params must be an object")
    keys = ("host", "collectors", "embed", "kind")
    return {k: body[k] for k in keys if k in body}

def _schedule_spec_from_body(body):
    params = body.get("params")
    if isinstance(params, dict) and ("cadence" in params or "at" in params):
        return params
    return {"action": body.get("target_action") or
            body.get("schedule_action") or body.get("scheduled_action"),
            "params": params or {}, "cadence": body.get("cadence"),
            "at": body.get("at"),
            "interval_hours": body.get("interval_hours")}

def validate_dispatch(action_id, body, root, auth):
    """validate one POST /api/actions body before cooldown/execute;
    returns the normalized payload execute_dispatch consumes."""
    if action_id in VM_ACTIONS or action_id in PANEL_SIDE_ACTIONS:
        return validate_action_params(action_id,
                                      _extract_params(action_id, body))
    if action_id == "schedule-create":
        return validate_schedule_spec(_schedule_spec_from_body(body))
    if action_id == "schedule-cancel":
        params = body.get("params") if isinstance(body.get("params"),
                                                  dict) else {}
        schedule_id = body.get("schedule_id") or params.get("schedule_id")
        if not isinstance(schedule_id, str) or not schedule_id.strip():
            raise ValueError("schedule_id required")
        if not any(s.get("id") == schedule_id
                   for s in load_schedules(root, auth)):
            raise ValueError(f"unknown schedule_id {schedule_id}")
        return {"schedule_id": schedule_id}
    raise ValueError(f"unknown action; catalog: {', '.join(ACTION_IDS)}")

def execute_dispatch(action_id, normalized, root, auth, origin_host=None):
    """execute one validated action; returns (status, result). vm
    actions queue (202), schedule actions + panel-side immediate."""
    if action_id in VM_ACTIONS:
        return 202, enqueue_vm_action(root, auth, action_id, normalized,
                                      origin_host=origin_host)
    if action_id == "schedule-create":
        return 200, create_schedule(root, auth, normalized,
                                    origin_host=origin_host)
    if action_id == "schedule-cancel":
        return 200, cancel_schedule(root, auth, normalized["schedule_id"])
    return run_action(action_id, normalized, root)


def _pct(ratio):
    return f"{round(ratio * 100)}%" if isinstance(ratio, (int, float)) else "unknown"

def evaluate_watch(ec2, cloudzy, audit, load_series=(), storage_series=(),
                   thresholds=None):
    """port of src/migration.js evaluateWatch (same signals/levels/
    verdicts); thresholds injected from build snapshot when present."""
    th = thresholds or DEFAULT_WATCH_THRESHOLDS
    rank = {"ok": 0, "watch": 1, "near": 2, "fired": 3}
    cz = (cloudzy or {}).get("status") or {}
    host = cz.get("host") or {}
    cz_live = (cloudzy or {}).get("live") is True
    ec_live = (ec2 or {}).get("live") is True
    collectors = (audit or {}).get("collectors") or {}
    signals = []
    signals.append({"id": "payment-failure",
        "level": "fired" if (not cz_live and ec_live) else "near" if not cz_live else "ok",
        "value": "cloudzy reachable" if cz_live else "cloudzy unreachable",
        "threshold": "payment failure / suspension notice",
        "detail": "no billing api exists; observable signal is suspension "
                  "symptoms (unreachable) + oz notice. reachable now = no "
                  "symptom, not proof payment is fine"})
    signals.append({"id": "cloudzy-unreachable",
        "level": "fired" if (not cz_live and ec_live) else "near" if not cz_live else "ok",
        "value": f"live={str(cz_live).lower()}",
        "threshold": "unreachable >1h with ec2 healthy",
        "detail": "counterpart bundle live" if cz_live else
                  f"bundle error {(cloudzy or {}).get('error', 'unknown')}; "
                  "confirm duration >1h before execution planning"})
    load = host.get("load_per_core")
    if load is None:
        load = ((collectors.get("load") or {}).get("values") or {}).get("load_per_core")
    day_ago = time.time() - 86400
    recent = [r["values"]["load_per_core"] for r in load_series
              if isinstance(r, dict) and isinstance(r.get("values"), dict)
              and r["values"].get("load_per_core") is not None
              and _epoch_s(r.get("ts")) >= day_ago]
    frac_over2 = (sum(1 for v in recent if v > 2) / len(recent)) if recent else None
    failed = cz.get("units_failed") or []
    load_near = (th.get("load_per_core") or {}).get("near", 1.5)
    signals.append({"id": "load-sustained",
        "level": "watch" if load is None else
                 "fired" if (load > 2 and frac_over2 is not None
                             and frac_over2 >= 0.8 and failed) else
                 "watch" if load > 2 else
                 "near" if load > load_near else "ok",
        "value": load, "value_percent": _pct(load) if load is not None else None,
        "threshold": (th.get("load_per_core") or {}).get("fired"),
        "detail": f"load/core {_pct(load)} · audit points 24h={len(recent)} · "
                  f"fraction>200%={_pct(frac_over2) if frac_over2 is not None else 'unknown (history building)'} · "
                  f"failed_units={json.dumps(failed)}"})
    disk = host.get("disk_free_ratio")
    if disk is None:
        disk = ((collectors.get("storage") or {}).get("values") or {}).get("disk_free_ratio")
    dth = th.get("disk_free_ratio") or {}
    signals.append({"id": "storage",
        "level": "watch" if disk is None else
                 "fired" if disk < dth.get("fired", 0.10) else
                 "near" if disk < dth.get("near", 0.15) else
                 "watch" if disk < dth.get("watch", 0.20) else "ok",
        "value": disk, "value_percent": _pct(disk) if disk is not None else None,
        "threshold": "disk free <10% fired, <15% near, <20% watch",
        "detail": f"disk free {_pct(disk)} · storage-audit last="
                  f"{(collectors.get('storage-audit') or {}).get('last_run') or 'never'}"})
    mem = host.get("mem_available_ratio")
    if mem is None:
        mem = ((collectors.get("memory") or {}).get("values") or {}).get("mem_available_ratio")
    mth = th.get("mem_available_ratio") or {}
    signals.append({"id": "memory",
        "level": "watch" if mem is None else
                 "fired" if mem < mth.get("fired", 0.10) else
                 "near" if mem < mth.get("near", 0.15) else
                 "watch" if mem < mth.get("watch", 0.25) else "ok",
        "value": mem, "value_percent": _pct(mem) if mem is not None else None,
        "threshold": "mem available <10% fired, <15% near, <25% watch",
        "detail": f"mem available {_pct(mem)}"})
    signals.append({"id": "failed-units",
        "level": "fired" if failed else "ok", "value": failed,
        "threshold": "any failed unit",
        "detail": f"units_failed={json.dumps(failed)}"})
    overall = max((s["level"] for s in signals), key=lambda l: rank[l])
    verdict = {
        "fired": "▲ trigger fired: execution planning with oz, named wave only, no auto-migration",
        "near": "▲ tripwire near: report to oz, prepare next wave, no migration execution",
        "watch": "◆ watch conditions present; plan parked, keep sampling",
        "ok": "● all signals ok; plan parked until trigger or oz go",
    }[overall]
    return {"generated_at": now_iso(), "overall": overall,
            "tripwire": overall in ("near", "fired"), "signals": signals,
            "thresholds": th, "verdict": verdict,
            "mode": "watch/report only; no migration execution, canonical, dns, or secrets action"}

def _epoch_s(iso):
    try:
        return calendar.timegm(time.strptime(str(iso), "%Y-%m-%dT%H:%M:%SZ"))
    except Exception:
        return 0

def _watch_thresholds(root):
    try:
        snap = json.loads((Path(root) / "api" / "panel.json").read_text())
        th = snap.get("watch_thresholds")
        if isinstance(th, dict) and th.get("disk_free_ratio"):
            return th, "build snapshot panel.json (src/migration.js WATCH_THRESHOLDS)"
    except Exception:
        pass
    return DEFAULT_WATCH_THRESHOLDS, "panel fallback defaults (snapshot thresholds absent)"

def run_action(action_id, body, root):
    """execute one catalog action; returns (status, result_dict).
    raises ValueError for bad params (400), RuntimeError upstream (502)."""
    if action_id == "audit-run":
        host = body.get("host")
        collectors = body.get("collectors")
        if host not in HOST_BASES:
            raise ValueError("host must be ec2 or cloudzy")
        if collectors == "full":
            coll, chosen = "full", list(COLLECTOR_IDS)
        elif isinstance(collectors, list) and collectors and \
                all(c in COLLECTOR_IDS for c in collectors):
            chosen = list(dict.fromkeys(collectors))
            coll = ",".join(chosen)
        else:
            raise ValueError(f"collectors must be full or a non-empty subset of {','.join(COLLECTOR_IDS)}")
        heavy = collectors == "full" or "storage-audit" in chosen
        try:
            run = _fetch_json_url(
                f"{HOST_BASES[host]}/audit/run.json?collectors={coll}&trigger=panel-actions",
                timeout=60)
        except Exception as e:
            raise RuntimeError(f"audit run on {host} failed: {type(e).__name__}")
        _cache["at"] = 0.0
        results = run.get("results") or {}
        cached = bool(results) and all(r.get("cached") for r in results.values()
                                       if isinstance(r, dict))
        lines = [f"{'▲ heavy' if heavy else '●'} audit-run {host}: "
                 f"{', '.join(chosen)}"
                 + (" (cached within cooldown, labeled)" if cached else "")]
        for cid in chosen:
            r = results.get(cid) or {}
            lines.append(f"{'●' if r.get('ok') is not False else '▲'} {cid}: "
                         f"last_run {r.get('last_run') or 'unknown'}"
                         + (" · cached" if r.get("cached") else " · fresh"))
        return 200, {"host": host, "collectors": chosen, "heavy": heavy,
                     "cached": cached, "run": run, "lines": lines}
    if action_id == "registry-doctor-refresh":
        _cache["at"] = 0.0
        bundles = fetch_live_bundles()
        rd = bundles.get("registry_doctor") or {}
        doc = rd.get("doctor") or {}
        lines = [
            f"{'● live' if rd.get('live') else '▲ stale/unavailable'} "
            f"registry/doctor generated {rd.get('generated_at') or 'unknown'} "
            f"age {rd.get('age_seconds')}s fetched from {rd.get('fetched_from') or 'none'}",
            f"◆ {(rd.get('status') or {}).get('projects')} projects · "
            f"doctor debt {json.dumps(doc.get('debt') or {})}",
            "◆ refresh only: panel re-fetched vm-published data; "
            "republish is the publish-doctor vm action (also hourly on the vm)",
        ]
        return 200, {"live": bool(rd.get("live")), "stale": bool(rd.get("stale")),
                     "generated_at": rd.get("generated_at"),
                     "age_seconds": rd.get("age_seconds"),
                     "fetched_from": rd.get("fetched_from"),
                     "projects": (rd.get("status") or {}).get("projects"),
                     "debt": doc.get("debt"), "lines": lines}
    if action_id == "cloudzy-watch":
        _cache["at"] = 0.0
        bundles = fetch_live_bundles()
        series = {}
        for name in ("load", "storage"):
            try:
                hist = _fetch_json_url(
                    f"{CLOUDZY_BASE}/audit/history.json?collector={name}&limit=200",
                    timeout=10)
                series[name] = hist.get("records") or []
            except Exception:
                series[name] = []
        thresholds, th_source = _watch_thresholds(root)
        out = evaluate_watch(bundles.get("ec2"), bundles.get("cloudzy"),
                             (bundles.get("audit") or {}).get("cloudzy"),
                             load_series=series["load"],
                             storage_series=series["storage"],
                             thresholds=thresholds)
        out["thresholds_source"] = th_source
        out["live"] = {"ec2": bool((bundles.get("ec2") or {}).get("live")),
                       "cloudzy": bool((bundles.get("cloudzy") or {}).get("live"))}
        shape = {"ok": "●", "watch": "◆", "near": "▲", "fired": "▲"}
        out["lines"] = [f"{shape[out['overall']]} overall {out['overall']} · "
                        f"tripwire {str(out['tripwire']).lower()}"] + \
            [f"{shape[s['level']]} {s['id']} [{s['level']}] {s['detail']}"
             for s in out["signals"]] + [out["verdict"]]
        return 200, out
    raise ValueError(f"unknown action; catalog: {', '.join(ACTION_IDS)}")

# ------------------------------------------------------------------ auth --
# stage5 passcode+passkey, dashboard pattern (api/dashboard/_auth.js +
# _passkey.js, dec 17 2026): passcode checked against sha256 hex hash env,
# session is hmac-signed {v,exp} cookie 24h, passkey enrollment only from
# a session (passcode is bootstrap + fallback forever), login mints the
# identical session. rp id is the property host itself (oz 2026-12-22:
# shared apex rp casuconsulto.click superseded — same rp + same user
# handle means one resident-credential slot, so enrolling infra would
# overwrite the harness credential and the picker offered the harness
# passkey at infra). each surface host is its own rp
# (infra.casuconsulto.click, infra.preview..., harness...); shared
# auth shape stays (residentKey required, transports internal/hybrid),
# credential store may be shared but records are keyed by rp_id and
# every ceremony/list/remove is scoped to the request host's rp.
# legacy records without rp_id are apex-rp credentials: dead for
# per-host surfaces, re-enroll once per surface via passcode bootstrap.
# origins allowlisted per property; rp derives from the allowlisted
# origin/host, never from client-supplied rp fields.
# python stdlib has no ecdsa/ed25519 verify, so ES256/EdDSA/RS256
# verification is implemented here directly; synthetic-authenticator
# tests in tests/test_preview_server.py prove register->login + refusals.
SESSION_COOKIE = "infra_session"
SESSION_TTL = 24 * 60 * 60
CHALLENGE_TTL = 5 * 60
PASSKEY_ALGS = [-7, -8, -257]
DEFAULT_ORIGINS = ["https://infra.casuconsulto.click",
                   "https://infra.preview.casuconsulto.click",
                   "https://infra.dev.casuconsulto.click"]

def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()

def unb64u(s):
    if not isinstance(s, str) or len(s) > 16384 or not re.fullmatch(r"[A-Za-z0-9_-]+={0,2}", s or ""):
        raise ValueError("bad base64url")
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

class Auth:
    """passcode+passkey gate. configured only when passcode hash env set;
    secret falls back to the hash (dashboard pattern), never a placeholder."""
    def __init__(self, root=None, env=None):
        e = os.environ if env is None else env
        self.passcode_hash = (e.get("CASU_UI_PASSCODE_HASH") or "").strip().lower()
        self.secret = e.get("CASU_UI_SECRET") or self.passcode_hash
        self.configured = bool(self.passcode_hash and self.secret)
        self.environment = e.get("CASU_PANEL_ENV", "preview")
        # explicit CASU_RP_ID pins one rp (tests/localhost escape
        # hatch); unset = per-host rp derived from allowlisted origin.
        self.rp_pin = (e.get("CASU_RP_ID") or "").strip() or None
        origins = (e.get("CASU_PASSKEY_ORIGINS") or "").strip()
        self.origins = [o.strip() for o in origins.split(",") if o.strip()] or list(DEFAULT_ORIGINS)
        store = e.get("CASU_AUTH_STORE")
        if not store and root is not None:
            store = str(Path(root).resolve().parent.parent / "passkeys.json")
        self.store = Path(store) if store else None
        self._fails = {}  # ip -> [timestamps], passcode brute-force brake

    def rp_for(self, origin=None, host=None):
        """rp id for a request: pinned env, else the allowlisted
        origin's hostname, else an allowlisted Host, else the first
        allowlisted origin's hostname (direct/local calls)."""
        if self.rp_pin:
            return self.rp_pin
        hosts = [urlsplit(o).hostname for o in self.origins]
        if origin in self.origins:
            return urlsplit(origin).hostname
        h = (host or "").split(":")[0].strip().lower()
        if h in hosts:
            return h
        return hosts[0]

    def creds_for(self, rp_id):
        return [c for c in self.load_creds() if c.get("rp_id") == rp_id]

    def summary(self):
        creds = self.load_creds() if self.configured else []
        by_rp = {}
        for c in creds:
            by_rp[c.get("rp_id") or "casuconsulto.click (legacy apex)"] = \
                by_rp.get(c.get("rp_id") or "casuconsulto.click (legacy apex)", 0) + 1
        return {"configured": self.configured, "environment": self.environment,
                "rp_id": self.rp_pin or "per-host",
                "rp_ids": [urlsplit(o).hostname for o in self.origins],
                "origins": self.origins,
                "enrolled": len(creds) if self.configured else None,
                "enrolled_by_rp": by_rp,
                "passcode": "sha256-hash env, fallback + enrollment bootstrap",
                "session": f"{SESSION_COOKIE} hmac cookie {SESSION_TTL // 3600}h"}

    # session ------------------------------------------------------------
    def sign_session(self, exp=None):
        exp = exp or int(time.time()) + SESSION_TTL
        payload = b64u(json.dumps({"v": 1, "exp": exp}, separators=(",", ":")).encode())
        sig = b64u(hmac.new(self.secret.encode(), payload.encode(), hashlib.sha256).digest())
        return f"{payload}.{sig}", exp

    def verify_session(self, token):
        if not token or not self.configured:
            return False
        try:
            payload, sig = str(token).split(".", 1)
        except ValueError:
            return False
        want = b64u(hmac.new(self.secret.encode(), payload.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, want):
            return False
        try:
            d = json.loads(unb64u(payload))
            return d.get("v") == 1 and isinstance(d.get("exp"), (int, float)) and d["exp"] > time.time()
        except Exception:
            return False

    def cookie(self, token, https):
        return (f"{SESSION_COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/; "
                f"Max-Age={SESSION_TTL}" + ("; Secure" if https else ""))

    def clear_cookie(self, https):
        return (f"{SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
                + ("; Secure" if https else ""))

    def authed(self, headers):
        cookies = {}
        for part in (headers.get("cookie") or "").split(";"):
            if "=" in part:
                k, v = part.split("=", 1)
                cookies[k.strip()] = v.strip()
        if self.verify_session(cookies.get(SESSION_COOKIE)):
            return True
        auth = headers.get("authorization") or ""
        return auth.startswith("Bearer ") and self.verify_session(auth[7:].strip())

    # passcode -----------------------------------------------------------
    def passcode_matches(self, passcode):
        if not self.configured or not isinstance(passcode, str):
            return False
        code = passcode.strip()  # dashboard copy-paste hardening
        if not code:
            return False
        digest = hashlib.sha256(code.encode()).hexdigest()
        return hmac.compare_digest(digest, self.passcode_hash)

    def rate_limited(self, ip):
        now = time.time()
        self._fails[ip] = [t for t in self._fails.get(ip, []) if now - t < 300]
        return len(self._fails[ip]) >= 10

    def note_fail(self, ip):
        self._fails.setdefault(ip, []).append(time.time())

    def note_success(self, ip):
        self._fails.pop(ip, None)

    # credential store (public keys only) --------------------------------
    def load_creds(self):
        if not self.store or not self.store.is_file():
            return []
        try:
            arr = json.loads(self.store.read_text())
            return arr if isinstance(arr, list) else []
        except Exception:
            return []

    def save_creds(self, creds):
        if not self.store:
            raise ValueError("auth store not configured")
        self.store.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.store.with_suffix(".tmp")
        tmp.write_text(json.dumps(creds, indent=2) + "\n")
        os.chmod(tmp, 0o600)
        tmp.replace(self.store)

    # challenge (stateless hmac token, dashboard pattern) -----------------
    def challenge_token(self, purpose, rp_id=None):
        nonce = secrets.token_bytes(32)
        payload = b64u(json.dumps({"v": 1, "purpose": purpose, "rp": rp_id,
                                   "exp": int(time.time()) + CHALLENGE_TTL,
                                   "n": b64u(nonce)}, separators=(",", ":")).encode())
        sig = b64u(hmac.new(self.secret.encode(), ("passkey:" + payload).encode(),
                            hashlib.sha256).digest())
        return b64u(nonce), f"{payload}.{sig}"

    def verify_challenge(self, token, purpose, challenge, rp_id=None):
        if not token or not self.configured:
            return False
        try:
            payload, sig = str(token).split(".", 1)
        except ValueError:
            return False
        want = b64u(hmac.new(self.secret.encode(), ("passkey:" + payload).encode(),
                             hashlib.sha256).digest())
        if not hmac.compare_digest(sig, want):
            return False
        try:
            d = json.loads(unb64u(payload))
            return (d.get("v") == 1 and d.get("purpose") == purpose
                    and d.get("exp", 0) > time.time()
                    and (rp_id is None or d.get("rp") == rp_id)
                    and hmac.compare_digest(str(d.get("n")), str(challenge)))
        except Exception:
            return False

    # webauthn ------------------------------------------------------------
    def check_client_data(self, client_data, typ, token, purpose):
        cd = json.loads(client_data)
        if cd.get("type") != typ:
            raise ValueError("wrong clientdata type")
        if cd.get("origin") not in self.origins:
            raise ValueError("origin not allowed")
        # rp is the clientData origin's host: the ceremony the
        # browser actually ran, bound into the challenge token.
        rp_id = self.rp_for(origin=cd.get("origin"))
        if not self.verify_challenge(token, purpose, cd.get("challenge"), rp_id):
            raise ValueError("challenge invalid or expired")
        return cd, rp_id

    def check_rp_flags(self, auth, rp_id):
        want = hashlib.sha256(rp_id.encode()).digest()
        if not hmac.compare_digest(auth["rp_id_hash"], want):
            raise ValueError("rp id mismatch")
        if not auth["flags"] & 0x01:
            raise ValueError("user presence missing")

    def passkey_action(self, body, authed, origin=None, host=None):
        """returns (status, payload). register/list/remove need session."""
        if not self.configured:
            return 503, {"ok": False, "error": "auth not configured"}
        action = body.get("action")
        rp_id = self.rp_for(origin=origin, host=host)
        try:
            if action == "login-options":
                challenge, token = self.challenge_token("login", rp_id)
                # discoverable/usernameless login (oz 2026-12-22
                # iphone): empty allowCredentials; rpId is this
                # host, so the platform offers only this surface's
                # passkey — never a sibling's (harness at infra).
                # server verifies against this rp's store records;
                # unknown gets enroll guidance, never a session.
                return 200, {"ok": True, "token": token, "options": {
                    "challenge": challenge, "rpId": rp_id, "timeout": 60000,
                    "userVerification": "preferred", "allowCredentials": []}}
            if action == "login":
                cred = body.get("credential") or {}
                resp = cred.get("response") or {}
                client_data = unb64u(resp.get("clientDataJSON"))
                auth_data = unb64u(resp.get("authenticatorData"))
                _cd, rp_id = self.check_client_data(client_data, "webauthn.get", body.get("token"), "login")
                auth = parse_auth_data(auth_data, False)
                self.check_rp_flags(auth, rp_id)
                creds = self.load_creds()
                stored = next((c for c in creds if c["id"] == cred.get("id")
                               and c.get("rp_id") == rp_id), None)
                if not stored:
                    return 401, {"ok": False, "error": f"unknown passkey for {rp_id} — log in with passcode, then enroll passkey on this device"}
                signed = auth_data + hashlib.sha256(client_data).digest()
                if not verify_signature(stored, signed, unb64u(resp.get("signature"))):
                    return 401, {"ok": False, "error": "passkey verification failed"}
                if auth["counter"] > 0 and stored.get("counter", 0) > 0 \
                        and auth["counter"] <= stored["counter"]:
                    return 401, {"ok": False, "error": "passkey counter regression"}
                stored["counter"] = auth["counter"]
                stored["lastUsed"] = now_iso()
                self.save_creds(creds)
                return 200, {"ok": True, "login": True}
            if not authed:
                return 401, {"ok": False, "error": "unauthorized"}
            if action == "register-options":
                challenge, token = self.challenge_token("register", rp_id)
                return 200, {"ok": True, "token": token, "options": {
                    "challenge": challenge,
                    "rp": {"id": rp_id, "name": rp_id},
                    "user": {"id": b64u(hashlib.sha256(
                        ("oz:" + rp_id).encode()).digest()[:16]),
                        "name": "oz@" + rp_id,
                        "displayName": "oz@" + rp_id},
                    "pubKeyCredParams": [{"type": "public-key", "alg": a} for a in PASSKEY_ALGS],
                    "timeout": 60000, "attestation": "none",
                    # discoverable (resident) required: one synced
                    # passkey must be findable on any device signed into
                    # the same passkey provider, no per-device enroll.
                    "authenticatorSelection": {"residentKey": "required",
                                               "requireResidentKey": True,
                                               "userVerification": "preferred"},
                    "excludeCredentials": [{"type": "public-key", "id": c["id"],
                                            "transports": sorted(
                                                set(c.get("transports") or [])
                                                | {"internal", "hybrid"})}
                                           for c in self.creds_for(rp_id)]}}
            if action == "register":
                cred = body.get("credential") or {}
                resp = cred.get("response") or {}
                client_data = unb64u(resp.get("clientDataJSON"))
                _cd, rp_id = self.check_client_data(client_data, "webauthn.create", body.get("token"), "register")
                att, _ = cbor_read(unb64u(resp.get("attestationObject")), 0)
                if att.get("fmt") != "none":
                    raise ValueError("attestation format unsupported")
                auth = parse_auth_data(att["authData"], True)
                self.check_rp_flags(auth, rp_id)
                key = cose_key(auth["cose"])
                if key["alg"] not in PASSKEY_ALGS:
                    raise ValueError("unsupported alg")
                cid = b64u(auth["cred_id"])
                creds = self.load_creds()
                if any(c["id"] == cid and c.get("rp_id") == rp_id for c in creds):
                    return 200, {"ok": True, "id": cid, "already": True,
                                 "count": len(self.creds_for(rp_id))}
                transports = [t for t in (body.get("transports") or [])
                              if t in ("internal", "hybrid", "usb", "nfc", "ble")]
                creds.append({"id": cid, **key, "rp_id": rp_id,
                              "counter": auth["counter"],
                              "created": now_iso(), "transports": transports,
                              "label": str(body.get("label") or "")[:80]})
                self.save_creds(creds)
                return 200, {"ok": True, "id": cid,
                             "count": len(self.creds_for(rp_id))}
            if action == "list":
                return 200, {"ok": True, "rp_id": rp_id, "credentials": [
                    {"id": c["id"], "alg": c["alg"], "rp_id": c.get("rp_id"),
                     "created": c.get("created"),
                     "transports": c.get("transports", []),
                     "label": c.get("label", ""), "lastUsed": c.get("lastUsed")}
                    for c in self.creds_for(rp_id)]}
            if action == "remove":
                creds = [c for c in self.load_creds()
                         if not (c["id"] == body.get("id")
                                 and c.get("rp_id") == rp_id)]
                self.save_creds(creds)
                return 200, {"ok": True, "count": len(self.creds_for(rp_id))}
            return 400, {"ok": False, "error": "unknown action"}
        except Exception as e:
            return 400, {"ok": False, "error": str(e) or "passkey error"}

# minimal cbor reader: attestation object + cose keys (dashboard port).
def cbor_read(buf, off):
    head = buf[off]
    major, arg = head >> 5, head & 0x1F
    off += 1
    if arg == 24:
        arg, off = buf[off], off + 1
    elif arg == 25:
        arg, off = int.from_bytes(buf[off:off + 2], "big"), off + 2
    elif arg == 26:
        arg, off = int.from_bytes(buf[off:off + 4], "big"), off + 4
    elif arg == 27:
        arg, off = int.from_bytes(buf[off:off + 8], "big"), off + 8
    elif arg > 27:
        raise ValueError("cbor: indefinite/reserved")
    if major == 0:
        return arg, off
    if major == 1:
        return -1 - arg, off
    if major == 2:
        return bytes(buf[off:off + arg]), off + arg
    if major == 3:
        return buf[off:off + arg].decode(), off + arg
    if major == 4:
        arr = []
        for _ in range(arg):
            v, off = cbor_read(buf, off)
            arr.append(v)
        return arr, off
    if major == 5:
        m = {}
        for _ in range(arg):
            k, off = cbor_read(buf, off)
            v, off = cbor_read(buf, off)
            m[k] = v
        return m, off
    if major == 7:
        if arg == 20:
            return False, off
        if arg == 21:
            return True, off
        if arg == 22:
            return None, off
        raise ValueError("cbor: simple/float unsupported")
    raise ValueError("cbor: bad major")

def parse_auth_data(buf, with_credential):
    if len(buf) < 37:
        raise ValueError("authdata too short")
    out = {"rp_id_hash": bytes(buf[:32]), "flags": buf[32],
           "counter": int.from_bytes(buf[33:37], "big")}
    if with_credential:
        if not out["flags"] & 0x40:
            raise ValueError("no attested credential data")
        cred_len = int.from_bytes(buf[53:55], "big")
        out["cred_id"] = bytes(buf[55:55 + cred_len])
        out["cose"], _ = cbor_read(buf, 55 + cred_len)
    return out

def cose_key(cose):
    """public key material from cose map, stored as base64url fields."""
    kty, alg = cose.get(1), cose.get(3)
    if kty == 2:  # EC2
        crv = cose.get(-1)
        if crv != 1:
            raise ValueError("unsupported curve (es256 p-256 only)")
        return {"alg": alg, "kty": "EC", "crv": "P-256",
                "x": b64u(cose[-2]), "y": b64u(cose[-3])}
    if kty == 1:  # OKP ed25519
        return {"alg": alg, "kty": "OKP", "crv": "Ed25519", "x": b64u(cose[-2])}
    if kty == 3:  # RSA
        return {"alg": alg, "kty": "RSA", "n": b64u(cose[-1]), "e": b64u(cose[-2])}
    raise ValueError("unsupported key type")

# signature verification, stdlib only --------------------------------------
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
    result = None
    addend = point
    while k:
        if k & 1:
            result = _ec_add(result, addend, prime, a)
        addend = _ec_add(addend, addend, prime, a)
        k >>= 1
    return result

def verify_es256(x_bytes, y_bytes, signed, sig_der):
    prime, a, _b, gx, gy, n = _P256
    # DER: 30 len 02 rlen r 02 slen s
    try:
        if sig_der[0] != 0x30:
            return False
        off = 2
        if sig_der[1] & 0x80:
            off += sig_der[1] & 0x7F
        if sig_der[off] != 0x02:
            return False
        rlen = sig_der[off + 1]
        r = int.from_bytes(sig_der[off + 2:off + 2 + rlen], "big")
        off += 2 + rlen
        if sig_der[off] != 0x02:
            return False
        slen = sig_der[off + 1]
        s = int.from_bytes(sig_der[off + 2:off + 2 + slen], "big")
    except (IndexError, ValueError):
        return False
    if not (1 <= r < n and 1 <= s < n):
        return False
    q = (int.from_bytes(x_bytes, "big"), int.from_bytes(y_bytes, "big"))
    z = int.from_bytes(hashlib.sha256(signed).digest(), "big")
    w = pow(s, -1, n)
    point = _ec_add(_ec_mul(z * w % n, (gx, gy), prime, a),
                    _ec_mul(r * w % n, q, prime, a), prime, a)
    return point is not None and point[0] % n == r

def verify_rs256(n_bytes, e_bytes, signed, sig):
    n = int.from_bytes(n_bytes, "big")
    e = int.from_bytes(e_bytes, "big")
    k = (n.bit_length() + 7) // 8
    if len(sig) != k:
        return False
    em = pow(int.from_bytes(sig, "big"), e, n).to_bytes(k, "big")
    digest_info = bytes.fromhex("3031300d060960864801650304020105000420") \
        + hashlib.sha256(signed).digest()
    expected = b"\x00\x01" + b"\xff" * (k - len(digest_info) - 3) + b"\x00" + digest_info
    return hmac.compare_digest(em, expected)

_ED_Q = 2 ** 255 - 19
_ED_L = 2 ** 252 + 27742317777372353535851937790883648493
_ED_D = (-121665 * pow(121666, -1, _ED_Q)) % _ED_Q
_ED_I = pow(2, (_ED_Q - 1) // 4, _ED_Q)

def _ed_xrecover(y):
    xx = (y * y - 1) * pow(_ED_D * y * y + 1, -1, _ED_Q) % _ED_Q
    x = pow(xx, (_ED_Q + 3) // 8, _ED_Q)
    if (x * x - xx) % _ED_Q != 0:
        x = x * _ED_I % _ED_Q
    if x % 2 != 0:
        x = _ED_Q - x
    return x

_ED_BY = 4 * pow(5, -1, _ED_Q) % _ED_Q
_ED_B = (_ed_xrecover(_ED_BY), _ED_BY)

def _ed_add(p, q):
    x1, y1 = p
    x2, y2 = q
    denom = pow(1 + _ED_D * x1 * x2 * y1 * y2, -1, _ED_Q)
    x3 = (x1 * y2 + x2 * y1) * denom % _ED_Q
    denom2 = pow(1 - _ED_D * x1 * x2 * y1 * y2, -1, _ED_Q)
    y3 = (y1 * y2 + x1 * x2) * denom2 % _ED_Q
    return x3, y3

def _ed_mul(k, point):
    result = (0, 1)
    addend = point
    while k:
        if k & 1:
            result = _ed_add(result, addend)
        addend = _ed_add(addend, addend)
        k >>= 1
    return result

def _ed_decode_point(data):
    if len(data) != 32:
        raise ValueError("bad ed25519 point")
    y = int.from_bytes(data, "little") & ((1 << 255) - 1)
    sign = data[31] >> 7
    x = _ed_xrecover(y)
    if x & 1 != sign:
        x = _ED_Q - x
    return x, y

def verify_eddsa(pub, signed, sig):
    if len(pub) != 32 or len(sig) != 64:
        return False
    try:
        a_point = _ed_decode_point(pub)
        r_point = _ed_decode_point(sig[:32])
    except Exception:
        return False
    s = int.from_bytes(sig[32:], "little")
    if s >= _ED_L:
        return False
    h = int.from_bytes(hashlib.sha512(sig[:32] + pub + signed).digest(), "little")
    return _ed_mul(s, _ED_B) == _ed_add(r_point, _ed_mul(h, a_point))

def verify_signature(stored, signed, sig):
    try:
        if stored.get("alg") == -7:
            return verify_es256(unb64u(stored["x"]), unb64u(stored["y"]), signed, sig)
        if stored.get("alg") == -8:
            return verify_eddsa(unb64u(stored["x"]), signed, sig)
        if stored.get("alg") == -257:
            return verify_rs256(unb64u(stored["n"]), unb64u(stored["e"]), signed, sig)
    except Exception:
        return False
    return False

def inject_environment(page, environment):
    """canonical instance serves the same dist without the preview
    pill; footer reads canonical instead of preview (oz 2026-12-22:
    plain canonical/preview + generated local time, nothing else)."""
    if environment != "prod":
        return page
    page = re.sub(r'<div[^>]*aria-label="(?:under development|preview)"[^>]*>.*?</div>',
                  "", page, flags=re.S)
    # header marker and footer must agree (oz 2026-12-23 screenshot:
    # header said preview over a canonical footer on prod)
    page = page.replace('<span class="muted">preview</span>',
                        '<span class="muted">canonical</span>')
    return page.replace(">preview · generated ", ">canonical · generated ")


STATIC_MIME = {".png": "image/png", ".jpg": "image/jpeg",
               ".jpeg": "image/jpeg", ".gif": "image/gif",
               ".webp": "image/webp", ".svg": "image/svg+xml",
               ".ico": "image/x-icon",
               ".webmanifest": "application/manifest+json",
               ".json": "application/json", ".css": "text/css",
               ".js": "text/javascript"}

def make_handler(root, token, auth=None, dns_transport=None,
                 settings_transport=None):
    auth = auth if auth is not None else Auth(root=root)
    class H(BaseHTTPRequestHandler):
        def log_message(self, *args): pass
        def do_GET(self): self.handle_req()
        def do_HEAD(self): self.handle_req(head=True)
        def do_POST(self): self.handle_req()
        def do_PUT(self): self.handle_req()
        def do_DELETE(self): self.handle_req()
        def is_https(self):
            proto = self.headers.get("x-forwarded-proto") or ""
            host = self.headers.get("host") or ""
            return proto == "https" or not (host.startswith("localhost") or host.startswith("127."))
        def read_json(self):
            length = int(self.headers.get("content-length") or 0)
            if length > 262144:
                raise ValueError("body too large")
            raw = self.rfile.read(length) if length else b""
            return json.loads(raw) if raw else {}
        def send_json(self, code, obj, head=False, cookie=None):
            body = (json.dumps(obj, indent=2) + "\n").encode()
            self.send_response(code)
            self.send_header("content-type", "application/json")
            self.send_header("cache-control", "no-store")
            if cookie:
                self.send_header("set-cookie", cookie)
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            if not head:
                self.wfile.write(body)
        def send_redirect(self, location, head=False):
            self.send_response(302)
            self.send_header("location", location)
            self.send_header("cache-control", "no-store")
            self.send_header("content-length", "0")
            self.end_headers()
        def handle_req(self, head=False):
            path = self.path.split("?", 1)[0]
            method = self.command
            if path == "/.deploy-token" and method in ("GET", "HEAD"):
                return self.send_file(token, "text/plain; charset=utf-8", head)
            if path == "/healthz" and method in ("GET", "HEAD"):
                if not auth.authed(self.headers):
                    summ = auth.summary()
                    return self.send_json(200, {"ok": True,
                        "service": "casu-admin-panel",
                        "mode": "login required",
                        "environment": summ["environment"],
                        "auth_configured": summ["configured"]}, head)
                bundles = fetch_live_bundles()
                snap = None
                snap_file = root / "api" / "panel.json"
                if snap_file.is_file():
                    snap = time.strftime("%Y-%m-%dT%H:%M:%SZ",
                                         time.gmtime(snap_file.stat().st_mtime))
                return self.send_json(200, health_payload(
                    bundles["ec2"], bundles, auth=auth.summary(),
                    snapshot_generated_at=snap), head)
            if path == "/api/auth":
                if method in ("GET", "HEAD"):
                    return self.send_json(200, {"ok": True,
                        "authed": auth.authed(self.headers),
                        "auth": auth.summary()}, head)
                if method == "DELETE":
                    return self.send_json(200, {"ok": True},
                                          cookie=auth.clear_cookie(self.is_https()))
                if method == "POST":
                    if not auth.configured:
                        return self.send_json(503, {"ok": False, "error": "auth not configured"})
                    ip = self.client_address[0]
                    if auth.rate_limited(ip):
                        return self.send_json(429, {"ok": False, "error": "too many attempts"})
                    try:
                        body = self.read_json()
                    except Exception:
                        return self.send_json(400, {"ok": False, "error": "invalid json"})
                    if not auth.passcode_matches(body.get("passcode")):
                        auth.note_fail(ip)
                        return self.send_json(401, {"ok": False, "error": "unauthorized"})
                    auth.note_success(ip)
                    token_s, exp = auth.sign_session()
                    return self.send_json(200, {"ok": True, "exp": exp},
                                          cookie=auth.cookie(token_s, self.is_https()))
                return self.send_json(405, {"ok": False, "error": "method not allowed"})
            if path == "/api/auth/passkey":
                if method != "POST":
                    return self.send_json(405, {"ok": False, "error": "method not allowed"})
                try:
                    body = self.read_json()
                except Exception:
                    return self.send_json(400, {"ok": False, "error": "invalid json"})
                code, payload = auth.passkey_action(
                    body, auth.authed(self.headers),
                    origin=self.headers.get("origin"),
                    host=self.headers.get("host"))
                cookie = None
                if code == 200 and payload.pop("login", False):
                    token_s, exp = auth.sign_session()
                    payload["exp"] = exp
                    cookie = auth.cookie(token_s, self.is_https())
                return self.send_json(code, payload, cookie=cookie)
            if path in ("/api/private.json", "/api/actions"):
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "private/actions gated: passcode or passkey session required"})
                if path == "/api/private.json" and method in ("GET", "HEAD"):
                    return self.send_json(200, {"ok": True,
                        "mode": "private (session)", "environment": auth.environment,
                        "auth": auth.summary(),
                        "credentials": [{"id": c["id"], "alg": c["alg"],
                                         "rp_id": c.get("rp_id"),
                                         "created": c.get("created"),
                                         "label": c.get("label", "")}
                                        for c in auth.load_creds()],
                        "actions": ACTION_CATALOG}, head)
                if path == "/api/actions" and method in ("GET", "HEAD"):
                    # api hit materializes due schedules (60s thread
                    # too); guarded + off-thread so a panel-side
                    # scheduled run never blocks this read
                    ensure_scheduler(root, auth)
                    threading.Thread(
                        target=lambda: materialize_due_schedules(root, auth),
                        daemon=True).start()
                    return self.send_json(200, {"ok": True,
                        "actions": ACTION_CATALOG,
                        "collectors": COLLECTOR_IDS,
                        **actions_state(root, auth),
                        "recent_audit": read_actions_audit(root, auth),
                        "detail": "login + confirm:true required, every "
                                  "attempt audit-logged; vm actions queue "
                                  "signed requests (202), schedules "
                                  "materialize due entries; no deploy/dns/"
                                  "secrets/canonical actions"}, head)
                if path == "/api/actions" and method == "POST":
                    # csrf brake: json content-type + origin allowlist
                    # when present (session cookie is SameSite=Strict too)
                    ctype = (self.headers.get("content-type") or "").split(";")[0].strip()
                    origin = self.headers.get("origin")
                    if ctype != "application/json" or \
                            (origin and origin not in auth.origins):
                        return self.send_json(403, {"ok": False,
                            "error": "actions require application/json from an allowlisted origin"})
                    try:
                        body = self.read_json()
                    except Exception:
                        return self.send_json(400, {"ok": False, "error": "invalid json"})
                    action_id = body.get("action")
                    record = {"ts": now_iso(), "verb": "panel-action",
                              "action": action_id if isinstance(action_id, str) else None,
                              "environment": auth.environment,
                              "actor": "panel-session",
                              "params": {k: body.get(k) for k in
                                         ("host", "collectors", "embed",
                                          "kind", "schedule_id", "cadence",
                                          "at", "interval_hours",
                                          "target_action")
                                         if k in body} |
                                        ({"params": body["params"]}
                                         if isinstance(body.get("params"),
                                                       dict) else {})}
                    def finish(code, payload):
                        record["ok"] = bool(payload.get("ok"))
                        record["status"] = code
                        if payload.get("error"):
                            record["error"] = str(payload["error"])[:300]
                        try:
                            payload["audit"] = {"ts": record["ts"],
                                "log": append_actions_audit(root, auth, record)}
                        except Exception as e:
                            payload["audit"] = {"ts": record["ts"],
                                "log": None, "error": type(e).__name__}
                        return self.send_json(code, payload)
                    if action_id not in ACTION_IDS:
                        return finish(400, {"ok": False,
                            "error": f"unknown action; catalog: {', '.join(ACTION_IDS)}"})
                    if body.get("confirm") is not True:
                        return finish(400, {"ok": False,
                            "error": "confirm_required: actions need an explicit "
                                     "confirm step (confirm:true)"})
                    # validation refusals land before the cooldown
                    # brake, so a bad request never consumes it
                    try:
                        normalized = validate_dispatch(action_id, body,
                                                       root, auth)
                    except ValueError as e:
                        return finish(400, {"ok": False, "error": str(e)})
                    record["params"] = normalized
                    spec = next(a for a in ACTION_CATALOG if a["id"] == action_id)
                    cool_disc = (normalized.get("host") or
                                 normalized.get("schedule_id") or
                                 normalized.get("action") or "")
                    cool_key = action_id + ":" + str(cool_disc)
                    now = time.time()
                    wait = spec["cooldown_s"] - (now - _actions_last.get(cool_key, 0))
                    if wait > 0:
                        return finish(429, {"ok": False,
                            "error": f"cooldown: {action_id} ran recently, "
                                     f"retry in {int(wait) + 1}s",
                            "retry_after_s": int(wait) + 1})
                    _actions_last[cool_key] = now
                    ensure_scheduler(root, auth)
                    origin_host = (self.headers.get("host") or "").split(":")[0] or None
                    try:
                        code, result = execute_dispatch(
                            action_id, normalized, root, auth,
                            origin_host=origin_host)
                    except ValueError as e:
                        return finish(400, {"ok": False, "error": str(e)})
                    except (RuntimeError, OSError) as e:
                        return finish(502, {"ok": False, "error": str(e)})
                    record["result"] = {
                        k: result.get(k) for k in
                        ("host", "collectors", "heavy", "cached", "live",
                         "generated_at", "age_seconds", "projects",
                         "overall", "tripwire", "id", "queued",
                         "schedule_id", "next_run", "enabled")
                        if k in result}
                    payload = {"ok": True, "action": action_id,
                               "result": result}
                    if result.get("id"):
                        payload["id"] = result["id"]
                    if result.get("queued"):
                        payload["queued"] = True
                    return finish(code, payload)
                return self.send_json(405, {"ok": False, "error": "method not allowed"})
            if path.startswith("/page/settings/"):
                # session first: settings absent logged out, relay
                # not even called for an unauth caller
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False,
                        "error": "unauthorized",
                        "detail": "login required"}, head)
                node_id = path[len("/page/settings/"):]
                if method in ("GET", "HEAD"):
                    code, payload = settings_proxy(
                        node_id, "GET",
                        transport=settings_transport)
                    return self.send_json(code, payload, head)
                if method == "PUT":
                    # csrf brake: json content-type + origin
                    # allowlist when present, same as actions/dns
                    ctype = (self.headers.get("content-type")
                             or "").split(";")[0].strip()
                    origin = self.headers.get("origin")
                    if ctype != "application/json" or \
                            (origin and origin not in auth.origins):
                        return self.send_json(403, {"ok": False,
                            "error": "settings require "
                                     "application/json from an "
                                     "allowlisted origin"})
                    try:
                        body = self.read_json()
                    except Exception:
                        return self.send_json(400, {"ok": False,
                            "error": "invalid json"})
                    if not isinstance(body, dict):
                        body = {}
                    record = {"ts": now_iso(),
                              "verb": "panel-settings",
                              "action": "put",
                              "environment": auth.environment,
                              "actor": "panel-session",
                              "params": {"node_id": node_id,
                                         "settings":
                                         body.get("settings")}}
                    code, payload = settings_proxy(
                        node_id, "PUT", body,
                        transport=settings_transport)
                    record["ok"] = bool(payload.get("ok"))
                    record["status"] = code
                    if payload.get("error"):
                        record["error"] = str(payload["error"])[:300]
                    if payload.get("settings"):
                        record["result"] = {
                            "settings": payload["settings"],
                            "updated_at": payload.get("updated_at"),
                            "updated_by": payload.get("updated_by")}
                    try:
                        payload["audit"] = {"ts": record["ts"],
                            "log": append_actions_audit(
                                root, auth, record)}
                    except Exception as e:
                        payload["audit"] = {"ts": record["ts"],
                            "log": None, "error": type(e).__name__}
                    return self.send_json(code, payload)
                return self.send_json(405, {"ok": False,
                    "error": "method not allowed"})
            if path in ("/api/dns.json", "/api/dns"):
                # session first: zone data absent logged out, and
                # porkbun is not even called for an unauth caller
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "login required"}, head)
                if path == "/api/dns.json" and method in ("GET", "HEAD"):
                    return self.send_json(
                        200, dns_payload(transport=dns_transport), head)
                if path == "/api/dns" and method == "POST":
                    # csrf brake: json content-type + origin
                    # allowlist when present, same as actions
                    ctype = (self.headers.get("content-type") or "").split(";")[0].strip()
                    origin = self.headers.get("origin")
                    if ctype != "application/json" or \
                            (origin and origin not in auth.origins):
                        return self.send_json(403, {"ok": False,
                            "error": "dns requires application/json from an allowlisted origin"})
                    try:
                        body = self.read_json()
                    except Exception:
                        return self.send_json(400, {"ok": False, "error": "invalid json"})
                    if not isinstance(body, dict):
                        body = {}
                    action = body.get("action")
                    record = {"ts": now_iso(), "verb": "panel-dns",
                              "action": action if isinstance(action, str) else None,
                              "environment": auth.environment,
                              "actor": "panel-session",
                              "params": {k: body.get(k) for k in
                                         ("id", "name", "type", "value",
                                          "ttl", "priority")
                                         if k in body}}
                    code, payload = dns_mutate(body, transport=dns_transport)
                    record["ok"] = bool(payload.get("ok"))
                    record["status"] = code
                    if payload.get("error"):
                        record["error"] = str(payload["error"])[:300]
                    if payload.get("record"):
                        record["result"] = payload["record"]
                    if payload.get("ttl_clamped"):
                        record["ttl_clamped"] = True
                    try:
                        payload["audit"] = {"ts": record["ts"],
                            "log": append_actions_audit(root, auth, record)}
                    except Exception as e:
                        payload["audit"] = {"ts": record["ts"],
                            "log": None, "error": type(e).__name__}
                    return self.send_json(code, payload)
                return self.send_json(405, {"ok": False, "error": "method not allowed"})
            if path == "/api/harness-ledger.json" and method in ("GET", "HEAD"):
                # session first: payload absent logged out, and the
                # harness is not even fetched for an unauth caller
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "login required"}, head)
                query = parse_qs(urlsplit(self.path).query)
                return self.send_json(200, harness_ledger_payload(query), head)
            if path == "/api/elicit.json" and method in ("GET", "HEAD"):
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "login required"}, head)
                return self.send_json(200, elicit_payload(), head)
            if path == "/api/vault.json" and method in ("GET", "HEAD"):
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "login required"}, head)
                return self.send_json(200, vault_payload(), head)
            if path == "/api/go.json" and method in ("GET", "HEAD"):
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "login required"}, head)
                return self.send_json(200, go_payload(), head)
            if path == "/api/progress.json" and method in ("GET", "HEAD"):
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "login required"}, head)
                return self.send_json(200, progress_payload(), head)
            if path == "/api/audit.json" and method in ("GET", "HEAD"):
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "login required"})
                bundles = fetch_live_bundles()
                return self.send_json(200, {"ok": True, "audit": bundles.get("audit"),
                    "registry_doctor": {k: (bundles.get("registry_doctor") or {}).get(k) for k in
                        ("live", "stale", "generated_at", "age_seconds", "fetched_from", "error")}}, head)
            if path == "/api/audit/run":
                if method != "POST":
                    return self.send_json(405, {"ok": False, "error": "POST {host, collectors} partial preferred; full/storage-audit login-gated, advised against"})
                try:
                    body = self.read_json()
                except Exception:
                    return self.send_json(400, {"ok": False, "error": "invalid json"})
                host = body.get("host"); collectors = body.get("collectors")
                if host not in HOST_BASES or not collectors:
                    return self.send_json(400, {"ok": False, "error": "host ec2|cloudzy and collectors list or full required; partial preferred"})
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "▲ login required. full battery / storage-audit are heavy, advised against ad hoc."})
                coll = "full" if collectors == "full" else ",".join(str(c) for c in collectors)
                try:
                    run = _fetch_json_url(f"{HOST_BASES[host]}/audit/run.json?collectors={coll}&trigger=panel", timeout=60)
                except Exception as e:
                    return self.send_json(502, {"ok": False, "error": f"audit run on {host} failed: {type(e).__name__}"})
                _cache["at"] = 0.0
                bundles = fetch_live_bundles()
                cached = bool(run.get("results")) and all(
                    r.get("cached") for r in run["results"].values())
                return self.send_json(200, {"ok": True, "host": host, "run": run,
                    "cached": cached, "audit": bundles.get("audit")})
            if method not in ("GET", "HEAD"):
                return self.send_bytes(405, b"login required; auth at /login and /api/auth\n",
                                       "text/plain")
            if path == "/api/panel.json":
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "login required"}, head)
                snap_file = root / "api" / "panel.json"
                if not snap_file.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
                bundles = fetch_live_bundles(); merged = merge_panel_json(json.loads(snap_file.read_text()), bundles["ec2"], bundles)
                merged["auth"] = auth.summary()
                merged["environment"] = auth.environment
                return self.send_bytes(200, (json.dumps(merged, indent=2) + "\n").encode(), "application/json", head)
            if path.startswith("/assets/"):
                # embed/static assets from the dist root only,
                # traversal refused, known mime types only.
                rel = path[len("/assets/"):]
                target = (root / "assets" / rel).resolve()
                assets_root = (root / "assets").resolve()
                mime = STATIC_MIME.get(target.suffix.lower())
                if (mime and str(target).startswith(str(assets_root) + "/")
                        and target.is_file()):
                    return self.send_file(target, mime, head)
                return self.send_bytes(404, b"not found\n", "text/plain", head)
            if path == "/login":
                login = root / "login.html"
                if not login.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
                page = inject_environment(login.read_text(), auth.environment)
                return self.send_bytes(200, page.encode(), "text/html; charset=utf-8", head)
            if path == "/" or path.strip("/") in TAB_SLUGS:
                if not auth.authed(self.headers):
                    nxt = path.strip("/") if path.strip("/") in TAB_SLUGS else "overview"
                    return self.send_redirect(f"/login?next={nxt}", head)
                index = root / "index.html"
                if not index.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
                bundles = fetch_live_bundles(); bundle = bundles["ec2"]
                snap_file = root / "api" / "panel.json"
                snap = (time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(snap_file.stat().st_mtime))
                        if snap_file.is_file() else None)
                page = inject_environment(
                    inject_aws(inject_audit(inject_registry_doctor(
                        inject_problems_banner(inject_live_html(index.read_text(), bundle, bundles), bundle, bundles),
                        bundles.get("registry_doctor"), snap), bundles.get("audit")), root),
                    auth.environment)
                return self.send_bytes(200, page.encode(), "text/html; charset=utf-8", head)
            return self.send_bytes(404, b"not found\n", "text/plain", head)
        def send_file(self, f, ctype, head):
            if not f.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
            self.send_bytes(200, f.read_bytes(), ctype, head)
        def send_bytes(self, code, body, ctype, head=False):
            self.send_response(code); self.send_header("content-type", ctype)
            self.send_header("cache-control", "no-store"); self.send_header("content-length", str(len(body))); self.end_headers()
            if not head: self.wfile.write(body)
    return H

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--root", required=True); ap.add_argument("--token", required=True); ap.add_argument("--port", type=int, default=8095); a = ap.parse_args()
    root = Path(a.root).resolve()
    auth = Auth(root=root)
    ensure_scheduler(root, auth)
    ThreadingHTTPServer(("127.0.0.1", a.port),
                        make_handler(root, Path(a.token), auth=auth)).serve_forever()

if __name__ == "__main__":
    main()
