#!/usr/bin/env python3
"""casu panel preview server: live server-casu data at request time.

registry/doctor/kb/audit come from build snapshot, labeled snapshot_generated_at.
server structure/process/store/log/host/unit data is fetched per request
(5s cache) from both hosts, source-labeled: ec2
api.casuconsulto.click/casu/*.json + cloudzy counterpart
casu-host.preview.casuconsulto.click/*.json (stage4), injected into
html/api/healthz.
read/audit only, GET/HEAD, no actions/secrets/log content/process args.
"""
import argparse, html, json, mimetypes, os, re, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE = os.environ.get("CASU_SERVER_BASE", "https://api.casuconsulto.click/casu")
CLOUDZY_BASE = os.environ.get("CASU_CLOUDZY_BASE", "https://casu-host.preview.casuconsulto.click")
HOST_BASES = {"ec2": BASE, "cloudzy": CLOUDZY_BASE}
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

def fetch_live_bundles(cache_seconds=5):
    """fetch both host bundles source-labeled, short cache."""
    now = time.time()
    if _cache["bundles"] and now - _cache["at"] < cache_seconds:
        return _cache["bundles"]
    with ThreadPoolExecutor(max_workers=2) as ex:
        bundles = dict(zip(HOST_BASES, ex.map(lambda kv: _fetch_bundle(*kv), HOST_BASES.items())))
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
    return f'''<p>● live fetched <strong>{esc(bundle.get("fetched_at"))}</strong> from <code>{esc(bundle.get("endpoint"))}</code> · source label <strong>{esc(st.get("host_label", bundle.get("label", label)))}</strong> · {esc(st.get("source", "server casu"))} · server generated {esc(st.get("generated_at", ""))} · load/core {esc(host.get("load_per_core", ""))} · units running {esc(st.get("units_running", ""))} failed {esc(st.get("units_failed", []))} · freshness 0s at request (5s cache)</p>
<div class="cards"><div class="card"><div class="big">{esc(st.get("structure_count", len(structure)))}</div>hosted structure</div><div class="card"><div class="big">{esc(st.get("processes_total", bundle.get("processes", {}).get("total", "")))}</div>processes</div><div class="card"><div class="big">{esc(st.get("stores_count", len(stores)))}</div>state stores</div><div class="card"><div class="big">{esc(st.get("logs_count", len(logs)))}</div>log files</div>
<div class="card"><strong>host load</strong><br>{esc(load)}<br><span class="muted">disk free {esc(host.get("disk_free", ""))} / {esc(host.get("disk_total", ""))} bytes</span></div>
<div class="card"><strong>memory</strong><br>{esc(mem)}</div></div>
<details open><summary>hosted structure ({len(structure)})</summary><table><thead><tr><th>project</th><th>markers</th><th>units</th><th>data</th></tr></thead><tbody>{rows(structure, lambda i: f'<tr><td><strong>{esc(i.get("name"))}</strong></td><td>{esc(", ".join(i.get("markers", [])))}</td><td>{esc(", ".join(i.get("units", [])))}</td><td>{"● yes" if i.get("has_data") else "—"}</td></tr>')}</tbody></table></details>
<details><summary>processes by name (top {len(processes)})</summary><table><thead><tr><th>name</th><th>count</th></tr></thead><tbody>{rows(processes, lambda kv: f'<tr><td>{esc(kv[0])}</td><td>{kv[1]}</td></tr>')}</tbody></table></details>
<details><summary>state stores ({len(stores)})</summary><table><thead><tr><th>project</th><th>file</th><th>bytes</th><th>mtime</th></tr></thead><tbody>{rows(stores, lambda i: f'<tr><td>{esc(i.get("project"))}</td><td>{esc(i.get("file"))}</td><td>{esc(i.get("bytes"))}</td><td>{esc(i.get("mtime"))}</td></tr>')}</tbody></table></details>
<details><summary>log inventory ({len(logs)}, content never shown)</summary><table><thead><tr><th>project</th><th>file</th><th>bytes</th><th>mtime</th></tr></thead><tbody>{rows(logs, lambda i: f'<tr><td>{esc(i.get("project"))}</td><td>{esc(i.get("file"))}</td><td>{esc(i.get("bytes"))}</td><td>{esc(i.get("mtime"))}</td></tr>')}</tbody></table></details>
<p class="muted">{esc(st.get("auth", ""))}</p>'''

def inject_problems_banner(page, bundle, bundles=None):
    """live failure at request time outranks snapshot problems: banner first in section."""
    down = [b for b in (bundles or {}).values() if not b.get("live")] if bundles else ([] if bundle and bundle.get("live") else [bundle or {}])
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

def merge_panel_json(snapshot, bundle, bundles=None):
    out = dict(snapshot)
    out["snapshot_generated_at"] = snapshot.get("snapshot_generated_at") or snapshot.get("generated_at")
    out["live_server_fetched_at"] = bundle.get("fetched_at")
    out["server"] = bundle
    if bundles:
        out["server_cloudzy"] = bundles.get("cloudzy")
    out["data_sources"] = {
        "registry_doctor_kb_audit_migration": f"build snapshot {out['snapshot_generated_at']}",
        "server": f"live {BASE}/*.json fetched at request time {bundle.get('fetched_at')}, live={bundle.get('live')}",
        "server_ec2": f"live {BASE}/*.json fetched at request time {bundle.get('fetched_at')}, live={bundle.get('live')}",
        "server_cloudzy": f"live cloudzy {CLOUDZY_BASE}/*.json fetched at request time {(bundles or {}).get('cloudzy', {}).get('fetched_at')}, live={(bundles or {}).get('cloudzy', {}).get('live')}",
    }
    return out

def health_payload(bundle, bundles=None):
    st = bundle.get("status", {}) if bundle.get("live") else {}
    cz = (bundles or {}).get("cloudzy", {})
    czst = cz.get("status", {}) if cz.get("live") else {}
    return {"ok": bool(bundle.get("live")), "service": "casu-admin-panel", "mode": "read/audit v1 preview live-server",
            "live_server_fetched_at": bundle.get("fetched_at"), "live": bundle.get("live", False),
            "structure_count": st.get("structure_count"), "processes_total": st.get("processes_total"),
            "stores_count": st.get("stores_count"), "logs_count": st.get("logs_count"),
            "server_generated_at": st.get("generated_at"), "source": f"{BASE}/status.json",
            "cloudzy": {"live": cz.get("live", False), "fetched_at": cz.get("fetched_at"),
                        "structure_count": czst.get("structure_count"),
                        "processes_total": czst.get("processes_total"),
                        "units_running": czst.get("units_running"),
                        "units_failed": czst.get("units_failed"),
                        "load_per_core": czst.get("host", {}).get("load_per_core"),
                        "source": f"{CLOUDZY_BASE}/status.json"}}

def make_handler(root, token):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *args): pass
        def do_GET(self): self.handle_req()
        def do_HEAD(self): self.handle_req(head=True)
        def handle_req(self, head=False):
            path = self.path.split("?", 1)[0]
            if path == "/.deploy-token":
                return self.send_file(token, "text/plain; charset=utf-8", head)
            if path == "/healthz":
                bundles = fetch_live_bundles(); return self.send_bytes(200, (json.dumps(health_payload(bundles["ec2"], bundles)) + "\n").encode(), "application/json", head)
            if path == "/api/panel.json":
                snap_file = root / "api" / "panel.json"
                if not snap_file.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
                bundles = fetch_live_bundles(); merged = merge_panel_json(json.loads(snap_file.read_text()), bundles["ec2"], bundles)
                return self.send_bytes(200, (json.dumps(merged, indent=2) + "\n").encode(), "application/json", head)
            if path == "/":
                index = root / "index.html"
                if not index.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
                bundles = fetch_live_bundles(); bundle = bundles["ec2"]; page = inject_problems_banner(inject_live_html(index.read_text(), bundle, bundles), bundle, bundles)
                return self.send_bytes(200, page.encode(), "text/html; charset=utf-8", head)
            return self.send_bytes(404, b"not found\n", "text/plain", head)
        def send_file(self, f, ctype, head):
            if not f.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
            self.send_bytes(200, f.read_bytes(), ctype, head)
        def send_bytes(self, code, body, ctype, head=False):
            self.send_response(code); self.send_header("content-type", ctype)
            self.send_header("cache-control", "no-store"); self.send_header("content-length", str(len(body))); self.end_headers()
            if not head: self.wfile.write(body)
        def do_POST(self): self.send_bytes(405, b"read/audit v1: method not allowed\n", "text/plain")
    return H

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--root", required=True); ap.add_argument("--token", required=True); ap.add_argument("--port", type=int, default=8095); a = ap.parse_args()
    ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(Path(a.root).resolve(), Path(a.token))).serve_forever()

if __name__ == "__main__":
    main()
