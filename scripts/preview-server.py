#!/usr/bin/env python3
"""casu panel preview server: live server-casu data at request time.

registry/doctor/kb/audit come from build snapshot, labeled snapshot_generated_at.
server structure/process/store/log/host data is fetched per request (5s cache)
from api.casuconsulto.click/casu/*.json and injected into html/api/healthz.
read/audit only, GET/HEAD, no actions/secrets/log content/process args.
"""
import argparse, html, json, mimetypes, os, re, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE = os.environ.get("CASU_SERVER_BASE", "https://api.casuconsulto.click/casu")
ENDPOINTS = ["status", "structure", "processes", "stores", "logs"]
_cache = {"at": 0.0, "bundle": None}

def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

def _fetch_one(name):
    req = urllib.request.Request(f"{BASE}/{name}.json", headers={"cache-control": "no-cache", "user-agent": "casu-panel-preview"})
    with urllib.request.urlopen(req, timeout=4) as r:
        return name, json.loads(r.read().decode())

def fetch_live_bundle(cache_seconds=5):
    """fetch live server casu bundle, short cache, fallback error bundle."""
    now = time.time()
    if _cache["bundle"] and now - _cache["at"] < cache_seconds:
        return _cache["bundle"]
    try:
        with ThreadPoolExecutor(max_workers=5) as ex:
            bundle = dict(ex.map(_fetch_one, ENDPOINTS))
        bundle.update({"endpoint": f"{BASE}/status.json", "fetched_at": now_iso(), "live": True, "freshness_seconds": 0})
    except Exception as e:  # fallback is labeled, never placeholder-as-live
        bundle = {"endpoint": f"{BASE}/status.json", "fetched_at": now_iso(), "live": False, "error": type(e).__name__}
    _cache.update({"at": now, "bundle": bundle})
    return bundle

def esc(v):
    return html.escape(str(v if v is not None else ""), quote=True)

def render_live_html(bundle):
    """render detailed live server section matching src/panel.js shape."""
    if not bundle or not bundle.get("live"):
        return f'<p class="muted">▲ live server casu unavailable at request time ({esc((bundle or {}).get("error", "unknown"))}); fallback snapshot below build time. source {esc(BASE)}/status.json · attempted {esc((bundle or {}).get("fetched_at", ""))}</p>'
    st = bundle.get("status", {})
    structure = bundle.get("structure", {}).get("items", [])
    processes = sorted(bundle.get("processes", {}).get("by_name", {}).items(), key=lambda kv: -kv[1])[:20]
    stores = bundle.get("stores", {}).get("items", [])
    logs = bundle.get("logs", {}).get("items", [])
    host = st.get("host", {})
    load = " · ".join(f"{float(n):.2f}" for n in host.get("loadavg", []))
    mem = " · ".join(f"{k}: {v}" for k, v in host.get("memory", {}).items())
    rows = lambda items, fn: "".join(fn(i) for i in items)
    return f'''<p>● live fetched <strong>{esc(bundle.get("fetched_at"))}</strong> from <code>{esc(bundle.get("endpoint"))}</code> · source {esc(st.get("source", "server casu"))} · server generated {esc(st.get("generated_at", ""))} · freshness 0s at request (5s cache)</p>
<div class="cards"><div class="card"><div class="big">{esc(st.get("structure_count", len(structure)))}</div>hosted structure</div><div class="card"><div class="big">{esc(st.get("processes_total", bundle.get("processes", {}).get("total", "")))}</div>processes</div><div class="card"><div class="big">{esc(st.get("stores_count", len(stores)))}</div>state stores</div><div class="card"><div class="big">{esc(st.get("logs_count", len(logs)))}</div>log files</div>
<div class="card"><strong>host load</strong><br>{esc(load)}<br><span class="muted">disk free {esc(host.get("disk_free", ""))} / {esc(host.get("disk_total", ""))} bytes</span></div>
<div class="card"><strong>memory</strong><br>{esc(mem)}</div></div>
<details open><summary>hosted structure ({len(structure)})</summary><table><thead><tr><th>project</th><th>markers</th><th>units</th><th>data</th></tr></thead><tbody>{rows(structure, lambda i: f'<tr><td><strong>{esc(i.get("name"))}</strong></td><td>{esc(", ".join(i.get("markers", [])))}</td><td>{esc(", ".join(i.get("units", [])))}</td><td>{"● yes" if i.get("has_data") else "—"}</td></tr>')}</tbody></table></details>
<details><summary>processes by name (top {len(processes)})</summary><table><thead><tr><th>name</th><th>count</th></tr></thead><tbody>{rows(processes, lambda kv: f'<tr><td>{esc(kv[0])}</td><td>{kv[1]}</td></tr>')}</tbody></table></details>
<details><summary>state stores ({len(stores)})</summary><table><thead><tr><th>project</th><th>file</th><th>bytes</th><th>mtime</th></tr></thead><tbody>{rows(stores, lambda i: f'<tr><td>{esc(i.get("project"))}</td><td>{esc(i.get("file"))}</td><td>{esc(i.get("bytes"))}</td><td>{esc(i.get("mtime"))}</td></tr>')}</tbody></table></details>
<details><summary>log inventory ({len(logs)}, content never shown)</summary><table><thead><tr><th>project</th><th>file</th><th>bytes</th><th>mtime</th></tr></thead><tbody>{rows(logs, lambda i: f'<tr><td>{esc(i.get("project"))}</td><td>{esc(i.get("file"))}</td><td>{esc(i.get("bytes"))}</td><td>{esc(i.get("mtime"))}</td></tr>')}</tbody></table></details>
<p class="muted">{esc(st.get("auth", ""))}</p>'''

def inject_problems_banner(page, bundle):
    """live failure at request time outranks snapshot problems: banner first in section."""
    if bundle and bundle.get("live"):
        return page
    banner = f'<p>▲ <strong>live-failure (band 0) at request time:</strong> server casu unreachable ({esc((bundle or {}).get("error", "unknown"))}), attempted {esc((bundle or {}).get("fetched_at", ""))}; snapshot ranking below is build-time.</p>'
    if "<!--casu-problems:start-->" in page:
        return page.replace("<!--casu-problems:start-->", "<!--casu-problems:start-->" + banner, 1)
    return page

def inject_live_html(page, bundle):
    live = render_live_html(bundle)
    if "<!--casu-live-server:start-->" in page:
        return re.sub(r"<!--casu-live-server:start-->.*?<!--casu-live-server:end-->",
                      "<!--casu-live-server:start-->" + live + "<!--casu-live-server:end-->", page, flags=re.S)
    return page.replace("</main>", f'<section aria-label="server casu"><h2>◆ server casu — live</h2>{live}</section></main>')

def merge_panel_json(snapshot, bundle):
    out = dict(snapshot)
    out["snapshot_generated_at"] = snapshot.get("snapshot_generated_at") or snapshot.get("generated_at")
    out["live_server_fetched_at"] = bundle.get("fetched_at")
    out["server"] = bundle
    out["data_sources"] = {
        "registry_doctor_kb_audit": f"build snapshot {out['snapshot_generated_at']}",
        "server": f"live {BASE}/*.json fetched at request time {bundle.get('fetched_at')}, live={bundle.get('live')}",
    }
    return out

def health_payload(bundle):
    st = bundle.get("status", {}) if bundle.get("live") else {}
    return {"ok": bool(bundle.get("live")), "service": "casu-admin-panel", "mode": "read/audit v1 preview live-server",
            "live_server_fetched_at": bundle.get("fetched_at"), "live": bundle.get("live", False),
            "structure_count": st.get("structure_count"), "processes_total": st.get("processes_total"),
            "stores_count": st.get("stores_count"), "logs_count": st.get("logs_count"),
            "server_generated_at": st.get("generated_at"), "source": f"{BASE}/status.json"}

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
                return self.send_bytes(200, (json.dumps(health_payload(fetch_live_bundle())) + "\n").encode(), "application/json", head)
            if path == "/api/panel.json":
                snap_file = root / "api" / "panel.json"
                if not snap_file.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
                merged = merge_panel_json(json.loads(snap_file.read_text()), fetch_live_bundle())
                return self.send_bytes(200, (json.dumps(merged, indent=2) + "\n").encode(), "application/json", head)
            if path == "/":
                index = root / "index.html"
                if not index.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
                bundle = fetch_live_bundle(); page = inject_problems_banner(inject_live_html(index.read_text(), bundle), bundle)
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
