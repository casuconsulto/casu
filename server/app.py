#!/usr/bin/env python3
"""casu server read-only slice v1 + stage4 cloudzy counterpart.

server-side casu interface mirroring hosted structure: ec2 under the
existing api host (/casu, /casu-preview), cloudzy counterpart as its
own preview property (casu-host.preview, base ""), same code, source
label per host (CASU_HOST_LABEL). structure/status/process/store/log/
unit inventory derived from hosted filesystem structure
(CASU_SCAN_ROOTS, colon-separated; ec2 /home/ubuntu, cloudzy /srv/*).
GET/HEAD only. public summary only: no env values, no process args,
no log content, no secret/private fields. actions are v2.
"""
import json, os, shutil, subprocess, time
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

BASE = os.environ.get("CASU_BASE", "/casu")
PORT = int(os.environ.get("CASU_PORT", "8034"))
HOST_LABEL = os.environ.get("CASU_HOST_LABEL", "ec2")
ROOTS = [Path(p) for p in os.environ.get(
    "CASU_SCAN_ROOTS", os.environ.get("CASU_SCAN_ROOT", "/home/ubuntu")
).split(":") if p]
ROOT = ROOTS[0]
TOKEN_FILE = os.environ.get("CASU_DEPLOY_TOKEN_FILE", "")

def now(): return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
def safe_stat(p):
    try: s=p.stat(); return s.st_size, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(s.st_mtime))
    except OSError: return None, None
def _roots(roots):
    if roots is None: return ROOTS
    return roots if isinstance(roots, (list, tuple)) else [roots]

def structure(roots=None):
    """derive hosted projects from top-level structure + markers, per root."""
    roots = _roots(roots); items = []; root_rows = []
    multi = len(roots) > 1
    for root in roots:
        count = 0
        if root.exists():
            for p in sorted(root.iterdir(), key=lambda x: x.name.lower()):
                if p.name.startswith(".") or not p.is_dir(): continue
                markers=[m for m in ["app.py","package.json","index.md","README.md","data",".deploy-token","dist"] if (p/m).exists()]
                units=sorted(x.name for x in p.glob("*.service"))[:5]
                items.append({"name": f"{root.name}/{p.name}" if multi else p.name,
                              "root": str(root), "markers": markers, "units": units,
                              "has_data": (p/"data").is_dir()})
                count += 1
        root_rows.append({"root": str(root), "exists": root.exists(), "count": count})
    return {"host_label": HOST_LABEL, "root": str(roots[0]), "roots": root_rows,
            "exists": any(r["exists"] for r in root_rows), "count": len(items),
            "items": items, "source": f"{HOST_LABEL} filesystem-structure",
            "generated_at": now()}

def processes():
    """process name counts + rss by name from /proc, never args/environ."""
    names=Counter(); rss=Counter(); total=0
    proc=Path("/proc")
    if proc.exists():
        for p in proc.iterdir():
            if not p.name.isdigit(): continue
            try: name=(p/"comm").read_text().strip()
            except OSError: continue
            if not name: continue
            names[name]+=1; total+=1
            try:
                for line in (p/"status").read_text().splitlines():
                    if line.startswith("VmRSS:"):
                        rss[name]+=int(line.split()[1]); break
            except (OSError, ValueError, IndexError): pass
    return {"host_label": HOST_LABEL, "total": total,
            "by_name": dict(names.most_common(40)),
            "rss_kb_by_name": dict(rss.most_common(20)),
            "rss_kb_total": sum(rss.values()),
            "source": f"{HOST_LABEL} /proc comm names + VmRSS only",
            "generated_at": now()}

def units():
    """running/failed systemd unit names only, no unit file contents."""
    def names(state):
        try:
            out = subprocess.run(
                ["systemctl","list-units","--type=service",f"--state={state}",
                 "--no-legend","--plain"],
                capture_output=True, text=True, timeout=10).stdout
            return sorted(l.split()[0] for l in out.splitlines() if l.split())
        except (OSError, subprocess.TimeoutExpired):
            return []
    running, failed = names("running"), names("failed")
    return {"host_label": HOST_LABEL, "running_count": len(running),
            "running": running, "failed": failed,
            "source": f"{HOST_LABEL} systemctl unit names only",
            "generated_at": now()}

def stores(roots=None):
    """state store inventory: db-like files name/size/mtime only, no content."""
    out=[]
    for root in _roots(roots):
        if not root.exists(): continue
        for p in root.glob("*/*"):
            if p.is_file() and p.suffix.lower() in {".db",".sqlite",".sqlite3",".jsonl"} and ".env" not in p.name:
                size,mtime=safe_stat(p); out.append({"project":p.parent.name,"root":str(root),"file":p.name,"bytes":size,"mtime":mtime})
            elif p.is_dir() and p.name in {"data","etc","archive"}:
                for q in p.iterdir():
                    if q.is_file() and q.suffix.lower() in {".db",".sqlite",".sqlite3",".jsonl"}:
                        size,mtime=safe_stat(q); out.append({"project":p.parent.name,"root":str(root),"file":p.name+"/"+q.name,"bytes":size,"mtime":mtime})
    out=sorted(out,key=lambda x:(x["root"],x["project"],x["file"]))
    return {"host_label": HOST_LABEL, "count":len(out),
            "bytes_total": sum(i["bytes"] or 0 for i in out),
            "items":out[:200], "source":f"{HOST_LABEL} filesystem-structure",
            "generated_at":now()}

def logs(roots=None):
    """log inventory summary only: file/size/mtime, never content."""
    out=[]
    for root in _roots(roots):
        if not root.exists(): continue
        for p in list(root.glob("*/*.log"))+list(root.glob("*/logs/*.log")):
            size,mtime=safe_stat(p); out.append({"project":p.parent.name if p.parent.name!="logs" else p.parent.parent.name,"root":str(root),"file":p.name,"bytes":size,"mtime":mtime})
    out=sorted(out,key=lambda x:(x["root"],x["project"],x["file"]))
    return {"host_label": HOST_LABEL, "count":len(out),
            "bytes_total": sum(i["bytes"] or 0 for i in out),
            "items":out[:200], "source":f"{HOST_LABEL} filesystem-structure",
            "generated_at":now()}

def _mem_kb():
    mem={}
    try:
        for line in Path("/proc/meminfo").read_text().splitlines()[:3]:
            k,v=line.split(":",1); mem[k.strip()]=v.strip()
    except OSError: pass
    return mem

def status():
    disk=shutil.disk_usage(str(ROOT) if ROOT.exists() else "/")
    mem=_mem_kb()
    def kb(k):
        try: return int(mem[k].split()[0])
        except (KeyError, ValueError, IndexError): return None
    total_kb, avail_kb = kb("MemTotal"), kb("MemAvailable")
    load=list(os.getloadavg()); cores=os.cpu_count() or 1
    st, pr, un = structure(), processes(), units()
    return {"ok":True,"service":"casu-server","mode":"read-only v1, no actions",
      "host_label":HOST_LABEL,"base":BASE,
      "generated_at":now(),"source":f"{HOST_LABEL} server structure derived, registry fallback in vm casu",
      "host":{"loadavg":load,"cpu_count":cores,
              "load_per_core":round(load[0]/cores,3),
              "disk_total":disk.total,"disk_free":disk.free,
              "disk_free_ratio":round(disk.free/disk.total,4) if disk.total else None,
              "memory":mem,"mem_total_kb":total_kb,"mem_available_kb":avail_kb,
              "mem_available_ratio":round(avail_kb/total_kb,4) if total_kb and avail_kb else None},
      "structure_count":st.get("count",0),"processes_total":pr["total"],
      "rss_kb_total":pr["rss_kb_total"],
      "units_running":un["running_count"],"units_failed":un["failed"],
      "stores_count":stores()["count"],"logs_count":logs()["count"],
      "auth":"public read-only summary, sensitive fields excluded; auth owed before actions/private fields",
      "endpoints":[BASE+"/health",BASE+"/status.json",BASE+"/structure.json",BASE+"/processes.json",BASE+"/stores.json",BASE+"/logs.json",BASE+"/units.json",BASE+"/manifest.json"]}

def manifest():
    s=status(); return {"name":"casu-server","version":"0.2.0","mode":s["mode"],
      "host_label":HOST_LABEL,"base":BASE,"endpoints":s["endpoints"],
      "auth":s["auth"],"generated_at":now()}

ROUTES={"/health":lambda:{"ok":True,"service":"casu-server","host_label":HOST_LABEL,"mode":"read-only v1","generated_at":now()},
"/status.json":status,"/structure.json":structure,"/processes.json":processes,
"/stores.json":stores,"/logs.json":logs,"/units.json":units,
"/manifest.json":manifest,"":manifest,"/":manifest}

class H(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def _send(self,code,body,ctype="application/json"):
        b=body if isinstance(body,bytes) else body.encode()
        self.send_response(code); self.send_header("Content-Type",ctype); self.send_header("Content-Length",str(len(b)))
        self.send_header("Cache-Control","no-store"); self.send_header("Access-Control-Allow-Origin","*"); self.end_headers()
        if self.command!="HEAD": self.wfile.write(b)
    def _handle(self):
        path=urlparse(self.path).path
        if path==BASE+"/.deploy-token" and TOKEN_FILE and Path(TOKEN_FILE).exists():
            return self._send(200,Path(TOKEN_FILE).read_text(),"text/plain")
        if BASE and not (path==BASE or path.startswith(BASE+"/")):
            return self._send(404,json.dumps({"error":"not found"}))
        fn=ROUTES.get(path[len(BASE):])
        if not fn: return self._send(404,json.dumps({"error":"unknown casu endpoint","endpoints":status()["endpoints"]}))
        return self._send(200,json.dumps(fn(),indent=2)+"\n")
    do_GET=_handle; do_HEAD=_handle
    def _405(self): self._send(405,json.dumps({"error":"read-only v1, GET/HEAD only"}))
    do_POST=do_PUT=do_DELETE=do_PATCH=_405

if __name__=="__main__":
    ThreadingHTTPServer(("127.0.0.1",PORT),H).serve_forever()
