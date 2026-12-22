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
actions v2 (oz 2026-12-21): POST /api/actions executes only proven
safe actions with existing paths from this host — audit-run subset
(server casu collectors), registry-doctor-refresh (re-fetch, never
republish), cloudzy-watch (evaluateWatch port, thresholds from build
snapshot). login required, confirm:true required server-side, every
attempt audit-logged jsonl beside the instance. no raw deploy/dns/
secrets/canonical flips; rag reindex + delegate ingest + publish-doctor
republish are vm-only with no authenticated panel->vm path, named
not-wired in the catalog instead of faked.
"""
import argparse, base64, calendar, hashlib, hmac, html, json, os, re, secrets, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

BASE = os.environ.get("CASU_SERVER_BASE", "https://api.casuconsulto.click/casu")
CLOUDZY_BASE = os.environ.get("CASU_CLOUDZY_BASE", "https://casu-host.preview.casuconsulto.click")
HOST_BASES = {"ec2": BASE, "cloudzy": CLOUDZY_BASE}
# spa tab slugs (oz 2026-12-21): direct slug loads panel at that tab;
# in-ui navigation is pushState, no page load. keep in sync with
# src/panel.js PANEL_TABS.
TAB_SLUGS = {"overview", "doctor", "git-discord", "environments",
             "projects", "problems", "server-ec2", "server-cloudzy",
             "migration", "host-audit", "actions", "workpaths", "rag",
             "kb", "audit"}
ENDPOINTS = ["status", "structure", "processes", "stores", "logs", "units"]
_cache = {"at": 0.0, "bundle": None, "bundles": None}

def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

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

def esc(v):
    return html.escape(str(v if v is not None else ""), quote=True)

def render_live_html(bundle, label="ec2"):
    """render detailed live server section matching src/panel.js shape, source-labeled."""
    if not bundle or not bundle.get("live"):
        return f'<p class="muted">▲ live server casu ({esc(label)}) unavailable at request time ({esc((bundle or {}).get("error", "unknown"))}); fallback snapshot below build time. source {esc((bundle or {}).get("endpoint", HOST_BASES.get(label, BASE) + "/status.json"))} · attempted {esc((bundle or {}).get("fetched_at", ""))}</p>'
    st = bundle.get("status", {})
    structure = bundle.get("structure", {}).get("items", [])
    processes = sorted(bundle.get("processes", {}).get("by_name", {}).items(), key=lambda kv: -kv[1])[:20]
    stores = bundle.get("stores", {}).get("items", [])
    logs = bundle.get("logs", {}).get("items", [])
    host = st.get("host", {})
    load = " · ".join(f"{float(n):.2f}" for n in host.get("loadavg", []))
    mem = " · ".join(f"{k}: {v}" for k, v in host.get("memory", {}).items())
    rows = lambda items, fn: "".join(fn(i) for i in items)
    return f'''<p>● live fetched <strong>{esc(bundle.get("fetched_at"))}</strong> from <code>{esc(bundle.get("endpoint"))}</code> · source label <strong>{esc(st.get("host_label", bundle.get("label", label)))}</strong> · {esc(st.get("source", "server casu"))} · server generated {esc(st.get("generated_at", ""))} · load/core {esc(str(round(host["load_per_core"] * 100)) + "%" if isinstance(host.get("load_per_core"), (int, float)) else "")} · units running {esc(st.get("units_running", ""))} failed {esc(st.get("units_failed", []))} · freshness 0s at request (5s cache)</p>
<div class="cards"><div class="card"><div class="big">{esc(st.get("structure_count", len(structure)))}</div>hosted structure</div><div class="card"><div class="big">{esc(st.get("processes_total", bundle.get("processes", {}).get("total", "")))}</div>processes</div><div class="card"><div class="big">{esc(st.get("stores_count", len(stores)))}</div>state stores</div><div class="card"><div class="big">{esc(st.get("logs_count", len(logs)))}</div>log files</div>
<div class="card"><strong>host load</strong><br>{esc(load)}<br><span class="muted">disk free {esc(str(round(host["disk_free_ratio"] * 100)) + "%" if isinstance(host.get("disk_free_ratio"), (int, float)) else "")}</span></div>
<div class="card"><strong>memory</strong><br>{esc(mem)}</div></div>
<details><summary>hosted structure ({len(structure)})</summary><div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>project</th><th>markers</th><th>units</th><th>data</th></tr></thead><tbody>{rows(structure, lambda i: f'<tr data-search-item data-search="{esc(label + " structure " + str(i.get("name","")) + " " + " ".join(i.get("markers", [])) + " " + " ".join(i.get("units", []))).lower()}"><td data-label="project"><strong>{esc(i.get("name"))}</strong></td><td data-label="markers">{esc(", ".join(i.get("markers", [])))}</td><td data-label="units">{esc(", ".join(i.get("units", [])))}</td><td data-label="data">{"● yes" if i.get("has_data") else "—"}</td></tr>')}</tbody></table></div></details>
<details><summary>processes by name (top {len(processes)})</summary><div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>name</th><th>count</th></tr></thead><tbody>{rows(processes, lambda kv: f'<tr data-search-item data-search="{esc(label + " process " + str(kv[0])).lower()}"><td data-label="name">{esc(kv[0])}</td><td data-label="count">{kv[1]}</td></tr>')}</tbody></table></div></details>
<details><summary>state stores ({len(stores)})</summary><div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>project</th><th>file</th><th>bytes</th><th>mtime</th></tr></thead><tbody>{rows(stores, lambda i: f'<tr data-search-item data-search="{esc(label + " store " + str(i.get("project","")) + " " + str(i.get("file",""))).lower()}"><td data-label="project">{esc(i.get("project"))}</td><td data-label="file">{esc(i.get("file"))}</td><td data-label="bytes">{esc(i.get("bytes"))}</td><td data-label="mtime">{esc(i.get("mtime"))}</td></tr>')}</tbody></table></div></details>
<details><summary>log inventory ({len(logs)}, content never shown)</summary><div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>project</th><th>file</th><th>bytes</th><th>mtime</th></tr></thead><tbody>{rows(logs, lambda i: f'<tr data-search-item data-search="{esc(label + " log " + str(i.get("project","")) + " " + str(i.get("file",""))).lower()}"><td data-label="project">{esc(i.get("project"))}</td><td data-label="file">{esc(i.get("file"))}</td><td data-label="bytes">{esc(i.get("bytes"))}</td><td data-label="mtime">{esc(i.get("mtime"))}</td></tr>')}</tbody></table></div></details>
<p class="muted">{esc(st.get("auth", ""))}</p>'''

def inject_problems_banner(page, bundle, bundles=None):
    """live failure at request time outranks snapshot problems: banner first in section."""
    down = [bundles[k] for k in ("ec2", "cloudzy") if k in (bundles or {}) and not bundles[k].get("live")] if bundles else ([] if bundle and bundle.get("live") else [bundle or {}])
    if not down:
        return page
    who = ", ".join(f'{esc(b.get("label", "ec2"))} ({esc(b.get("error", "unknown"))}, attempted {esc(b.get("fetched_at", ""))})' for b in down)
    banner = f'<p>▲ <strong>live-failure (band 0) at request time:</strong> server casu unreachable: {who}; snapshot ranking below is build-time.</p>'
    if "<!--casu-problems:start-->" in page:
        return page.replace("<!--casu-problems:start-->", "<!--casu-problems:start-->" + banner, 1)
    return page

def inject_live_html(page, bundle, bundles=None):
    live = render_live_html(bundle, "ec2")
    if "<!--casu-live-server:start-->" in page:
        page = re.sub(r"<!--casu-live-server:start-->.*?<!--casu-live-server:end-->",
                      "<!--casu-live-server:start-->" + live + "<!--casu-live-server:end-->", page, flags=re.S)
    else:
        page = page.replace("</main>", f'<section aria-label="server casu"><h2>◆ server casu — live (ec2)</h2>{live}</section></main>')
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
            '<p class="muted">◆ loading audit viewers over live captured data… '
            'raw data: /api/audit.json</p></div>')

def _table(head, rows):
    return ('<div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0">'
            f'<table><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table></div>')

def _readme_freshness_html(doc):
    """readme freshness summary line (oz 2026-12-21): whole percentages."""
    rf = (doc or {}).get("readme_freshness") or {}
    if not rf:
        return ""
    return (f'<p data-search-item data-search="readme freshness stale overridden interval">'
            f'◆ readme freshness: {esc(rf.get("checked"))} checked · '
            f'{esc(rf.get("fresh"))} fresh ({esc(rf.get("fresh_percent"))}%) · '
            f'▲ {esc(rf.get("stale"))} stale ({esc(rf.get("stale_percent"))}%) · '
            f'{esc(rf.get("overridden"))} overridden ({esc(rf.get("overridden_percent"))}%) · '
            f'{esc(rf.get("missing"))} missing · interval {esc(rf.get("interval_days"))}d</p>')

def render_registry_doctor_html(rd):
    """status/doctor/git-discord/projects fragments from live payload."""
    st, doc = rd.get("status") or {}, rd.get("doctor") or {}
    counts = lambda o: " · ".join(f"{k}: {v}" for k, v in sorted((o or {}).items(), key=lambda kv: -kv[1])) or "none"
    gh = st.get("gh") or {}
    status_html = (
      '<div class="cards">'
      f'<div class="card"><div class="big">{esc(st.get("projects"))}</div>projects<br>'
      f'<span class="muted">manifest v{esc(st.get("manifest_version"))}</span></div>'
      f'<div class="card"><strong>types</strong><br>{esc(counts(st.get("byType")))}</div>'
      f'<div class="card"><strong>tiers</strong><br>{esc(counts(st.get("byTier")))}</div>'
      f'<div class="card"><strong>gh</strong><br>{"● authed" if gh.get("authed") else "▲ not authed"}<br>'
      f'<span class="muted">available={esc(gh.get("available"))}</span></div></div>')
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
        "doctor": _readme_freshness_html(doc) + _table("<th>flag</th><th>count</th><th>share</th><th>deadline / gate</th>", debt_rows),
        "git-discord": _table("<th>flag</th><th>count</th><th>deadline / gate</th>", git_rows),
        "projects": _table("<th>project</th><th>type</th><th>tier</th><th>hosting</th><th>canonical</th><th>preview</th><th>flags</th>", proj_rows),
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
        source = (f'● registry/doctor live: vm-computed {esc(rd.get("generated_at"))} '
                  f'(age {esc(rd.get("age_seconds"))}s, stale after {esc(rd.get("stale_after_seconds"))}s), '
                  f'fetched at request time from server casu ({esc(rd.get("fetched_from"))}) · '
                  f'{esc((rd.get("status") or {}).get("projects"))} projects')
    else:
        if rd and rd.get("generated_at"):
            why = f'stale: generated {esc(rd.get("generated_at"))} age {esc(rd.get("age_seconds"))}s'
        else:
            why = f'unavailable ({esc((rd or {}).get("error", "no payload"))})'
        source = (f'▲ registry/doctor live source {why}; showing build snapshot '
                  f'{esc(snapshot_generated_at or "unknown")} — stale fallback, not current')
    return _replace_marker(page, "registry-doctor-source", source)

def inject_audit(page, audit):
    return _replace_marker(page, "audit", audit_data_html(audit))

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
            "mode": f"login required; sensitive absent logged out ({env}) live-server",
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

# ------------------------------------------------------------- actions v2 --
# proven safe only (oz 2026-12-21): each action rides an existing path
# reachable from the panel host. catalog ids mirror src/panel.js
# PANEL_ACTIONS (python test pins the two lists equal).
COLLECTOR_IDS = ["specs", "memory", "cpu", "load", "uptime", "storage",
                 "storage-audit", "historical"]
CHEAP_COLLECTORS = [c for c in COLLECTOR_IDS if c != "storage-audit"]
ACTION_CATALOG = [
    {"id": "audit-run", "label": "◆ run host audit collectors",
     "confirm": True, "cooldown_s": 15,
     "detail": "run a collector subset (or full battery) on ec2/cloudzy "
               "via server casu /audit/run.json; results cached per "
               "collector server-side, heavy storage-audit daily-cached "
               "and advised against ad hoc"},
    {"id": "registry-doctor-refresh", "label": "◆ refresh registry/doctor",
     "confirm": True, "cooldown_s": 5,
     "detail": "bust panel cache and re-fetch vm-published "
               "registry-doctor.json from both hosts, report age/live; "
               "refresh only — republishing is vm publish-doctor hourly"},
    {"id": "cloudzy-watch", "label": "◆ cloudzy watch check",
     "confirm": True, "cooldown_s": 5,
     "detail": "evaluate cloudzy migration tripwire signals (load, "
               "storage, memory, failed units, reachability) from live "
               "bundles + audit history; report only, no migration"},
]
ACTION_IDS = [a["id"] for a in ACTION_CATALOG]
ACTIONS_NOT_WIRED = [
    {"id": "rag-reindex", "reason": "vm-only (casu rag index); no "
     "authenticated panel->vm path exists, not faked"},
    {"id": "delegate-ingest", "reason": "vm-only (casu delegate ingest); "
     "no authenticated panel->vm path exists, not faked"},
    {"id": "publish-doctor-republish", "reason": "vm-only (casu "
     "publish-doctor, hourly); panel refresh re-fetches, never republishes"},
    {"id": "deploy-dns-secrets-canonical", "reason": "never panel actions; "
     "driver/cli + oz authority only"},
]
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
            "republish stays vm publish-doctor hourly",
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
                    "user": {"id": b64u(b"oz"), "name": "oz", "displayName": "oz"},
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
    """canonical instance serves the same dist without the preview pill."""
    if environment != "prod":
        return page
    page = re.sub(r'<div aria-label="under development"[^>]*>.*?</div>', "", page, flags=re.S)
    return page.replace("under development · preview · live server data",
                        "canonical · live server data")


STATIC_MIME = {".png": "image/png", ".jpg": "image/jpeg",
               ".jpeg": "image/jpeg", ".gif": "image/gif",
               ".webp": "image/webp", ".svg": "image/svg+xml",
               ".ico": "image/x-icon",
               ".webmanifest": "application/manifest+json",
               ".json": "application/json", ".css": "text/css",
               ".js": "text/javascript"}

def make_handler(root, token, auth=None):
    auth = auth if auth is not None else Auth(root=root)
    class H(BaseHTTPRequestHandler):
        def log_message(self, *args): pass
        def do_GET(self): self.handle_req()
        def do_HEAD(self): self.handle_req(head=True)
        def do_POST(self): self.handle_req()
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
                        "mode": "login required; sensitive absent logged out",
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
                        "actions": ACTION_CATALOG,
                        "actions_not_wired": ACTIONS_NOT_WIRED}, head)
                if path == "/api/actions" and method in ("GET", "HEAD"):
                    return self.send_json(200, {"ok": True,
                        "actions": ACTION_CATALOG,
                        "not_wired": ACTIONS_NOT_WIRED,
                        "collectors": COLLECTOR_IDS,
                        "recent_audit": read_actions_audit(root, auth),
                        "detail": "actions v2: login + confirm:true required, "
                                  "every attempt audit-logged; no deploy/dns/"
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
                              "params": {k: body.get(k) for k in ("host", "collectors")
                                         if k in body}}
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
                    spec = next(a for a in ACTION_CATALOG if a["id"] == action_id)
                    cool_key = action_id + ":" + str(body.get("host") or "")
                    now = time.time()
                    wait = spec["cooldown_s"] - (now - _actions_last.get(cool_key, 0))
                    if wait > 0:
                        return finish(429, {"ok": False,
                            "error": f"cooldown: {action_id} ran recently, "
                                     f"retry in {int(wait) + 1}s",
                            "retry_after_s": int(wait) + 1})
                    _actions_last[cool_key] = now
                    try:
                        code, result = run_action(action_id, body, root)
                    except ValueError as e:
                        return finish(400, {"ok": False, "error": str(e)})
                    except RuntimeError as e:
                        return finish(502, {"ok": False, "error": str(e)})
                    record["result"] = {
                        k: result.get(k) for k in
                        ("host", "collectors", "heavy", "cached", "live",
                         "generated_at", "age_seconds", "projects",
                         "overall", "tripwire") if k in result}
                    return finish(code, {"ok": True, "action": action_id,
                                         "result": result})
                return self.send_json(405, {"ok": False, "error": "method not allowed"})
            if path == "/api/audit.json" and method in ("GET", "HEAD"):
                if not auth.authed(self.headers):
                    return self.send_json(401, {"ok": False, "error": "unauthorized",
                        "detail": "login required: sensitive payload absent logged out"})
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
                    return self.send_json(401, {"ok": False, "error": "▲ login required: audit runs are sensitive, absent logged out. full battery / storage-audit are heavy, daily-cached, advised against ad hoc."})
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
                        "detail": "login required: sensitive payload absent logged out"}, head)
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
                    inject_audit(inject_registry_doctor(
                        inject_problems_banner(inject_live_html(index.read_text(), bundle, bundles), bundle, bundles),
                        bundles.get("registry_doctor"), snap), bundles.get("audit")),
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
    ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(Path(a.root).resolve(), Path(a.token))).serve_forever()

if __name__ == "__main__":
    main()
