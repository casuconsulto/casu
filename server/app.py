#!/usr/bin/env python3
"""casu server read-only slice v1.

server-side casu interface under existing api host: structure/status/process/
store/log inventory derived from hosted filesystem structure. GET/HEAD only.
public summary only: no env values, no process args, no log content, no
secret/private fields. actions are v2.
"""
import json, os, shutil, time
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

BASE = os.environ.get("CASU_BASE", "/casu")
PORT = int(os.environ.get("CASU_PORT", "8024"))
ROOT = Path(os.environ.get("CASU_SCAN_ROOT", "/home/ubuntu"))
TOKEN_FILE = os.environ.get("CASU_DEPLOY_TOKEN_FILE", "")

def now(): return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
def safe_stat(p):
    try: s=p.stat(); return s.st_size, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(s.st_mtime))
    except OSError: return None, None

def structure(root=ROOT):
    """derive hosted projects from top-level structure + markers."""
    items=[]
    if not root.exists(): return {"root":str(root),"exists":False,"items":[],"source":"filesystem-structure","generated_at":now()}
    for p in sorted(root.iterdir(), key=lambda x:x.name.lower()):
        if p.name.startswith(".") or not p.is_dir(): continue
        markers=[m for m in ["app.py","package.json","index.md","README.md","data",".deploy-token"] if (p/m).exists()]
        units=sorted(x.name for x in p.glob("*.service"))[:5]
        items.append({"name":p.name,"markers":markers,"units":units,"has_data":(p/"data").is_dir()})
    return {"root":str(root),"exists":True,"count":len(items),"items":items,"source":"filesystem-structure","generated_at":now()}

def processes():
    """process name counts from /proc comm only, never args/environ."""
    names=Counter(); total=0
    proc=Path("/proc")
    if proc.exists():
        for p in proc.iterdir():
            if not p.name.isdigit(): continue
            try: name=(p/"comm").read_text().strip()
            except OSError: continue
            if name: names[name]+=1; total+=1
    return {"total":total,"by_name":dict(names.most_common(40)),"source":"/proc comm names only","generated_at":now()}

def stores(root=ROOT):
    """state store inventory: db-like files name/size/mtime only, no content."""
    out=[]
    if root.exists():
        for p in root.glob("*/*"):
            if p.is_file() and p.suffix.lower() in {".db",".sqlite",".sqlite3",".jsonl"} and ".env" not in p.name:
                size,mtime=safe_stat(p); out.append({"project":p.parent.name,"file":p.name,"bytes":size,"mtime":mtime})
            elif p.is_dir() and p.name=="data":
                for q in p.iterdir():
                    if q.is_file() and q.suffix.lower() in {".db",".sqlite",".sqlite3",".jsonl"}:
                        size,mtime=safe_stat(q); out.append({"project":p.parent.name,"file":"data/"+q.name,"bytes":size,"mtime":mtime})
    return {"count":len(out),"items":sorted(out,key=lambda x:(x["project"],x["file"]))[:200],"source":"filesystem-structure","generated_at":now()}

def logs(root=ROOT):
    """log inventory summary only: file/size/mtime, never content."""
    out=[]
    if root.exists():
        for p in list(root.glob("*/*.log"))+list(root.glob("*/logs/*.log")):
            size,mtime=safe_stat(p); out.append({"project":p.parent.name if p.parent.name!="logs" else p.parent.parent.name,"file":p.name,"bytes":size,"mtime":mtime})
    return {"count":len(out),"items":sorted(out,key=lambda x:(x["project"],x["file"]))[:200],"source":"filesystem-structure","generated_at":now()}

def status():
    disk=shutil.disk_usage(str(ROOT) if ROOT.exists() else "/")
    mem={}
    try:
        for line in Path("/proc/meminfo").read_text().splitlines()[:3]:
            k,v=line.split(":",1); mem[k.strip()]=v.strip()
    except OSError: pass
    st=structure()
    return {"ok":True,"service":"casu-server","mode":"read-only v1, no actions","base":BASE,
      "generated_at":now(),"source":"server structure derived, registry fallback in vm casu",
      "host":{"loadavg":list(os.getloadavg()),"disk_total":disk.total,"disk_free":disk.free,"memory":mem},
      "structure_count":st.get("count",0),"processes_total":processes()["total"],
      "stores_count":stores()["count"],"logs_count":logs()["count"],
      "auth":"public read-only summary, sensitive fields excluded; auth owed before actions/private fields",
      "endpoints":[BASE+"/health",BASE+"/status.json",BASE+"/structure.json",BASE+"/processes.json",BASE+"/stores.json",BASE+"/logs.json",BASE+"/manifest.json"]}

def manifest():
    s=status(); return {"name":"casu-server","version":"0.1.0","mode":s["mode"],"base":BASE,"endpoints":s["endpoints"],"auth":s["auth"],"generated_at":now()}

ROUTES={"/health":lambda:{"ok":True,"service":"casu-server","mode":"read-only v1","generated_at":now()},
"/status.json":status,"/structure.json":structure,"/processes.json":processes,"/stores.json":stores,"/logs.json":logs,"/manifest.json":manifest,"":manifest,"/":manifest}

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
        if not (path==BASE or path.startswith(BASE+"/")): return self._send(404,json.dumps({"error":"not found"}))
        fn=ROUTES.get(path[len(BASE):])
        if not fn: return self._send(404,json.dumps({"error":"unknown casu endpoint","endpoints":status()["endpoints"]}))
        return self._send(200,json.dumps(fn(),indent=2)+"\n")
    do_GET=_handle; do_HEAD=_handle
    def _405(self): self._send(405,json.dumps({"error":"read-only v1, GET/HEAD only"}))
    do_POST=do_PUT=do_DELETE=do_PATCH=_405

if __name__=="__main__":
    ThreadingHTTPServer(("127.0.0.1",PORT),H).serve_forever()
