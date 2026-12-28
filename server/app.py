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

one-box wave 3 (cap 30mb, env-collapse 3->1 lazy python tenant):
config is read at request time from os.environ, so one module serves
every env inside the lazy tenant host (instance environ via the host
os shim) and as its own unit (process env) unchanged. payloads are
compact json behind a byte-capped ttl cache; audit history is
tail-read with a byte budget, never whole-file; storage-audit keeps
a bounded top-N heap; malloc_trim after heavy work. the audit
scheduler only runs under __main__ (own unit); a lazy tenant serves
cached reads + on-demand runs and never starts a second scheduler.
"""
import calendar, ctypes, gc, heapq, json, os, platform, shutil, subprocess, threading, time
from collections import Counter, OrderedDict, deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

BASE = os.environ.get("CASU_BASE", "/casu")
PORT = int(os.environ.get("CASU_PORT", "8034"))
HOST_LABEL = os.environ.get("CASU_HOST_LABEL", "ec2")
ROOTS = [Path(p) for p in os.environ.get(
    "CASU_SCAN_ROOTS", os.environ.get("CASU_SCAN_ROOT", "/home/ubuntu")
).split(":") if p]
ROOT = ROOTS[0]
TOKEN_FILE = os.environ.get("CASU_DEPLOY_TOKEN_FILE", "")

# request-time config: instance environ (lazy host shim) wins over the
# import-time globals, which stay as the own-unit/test fallback. this
# is what makes env data, not a second process: prod/preview/cloudzy
# differ only in these values.
def _base(): return os.environ.get("CASU_BASE", BASE)
def _host_label(): return os.environ.get("CASU_HOST_LABEL", HOST_LABEL)
def _token_file(): return os.environ.get("CASU_DEPLOY_TOKEN_FILE", TOKEN_FILE)
def _roots_cfg():
    raw = os.environ.get("CASU_SCAN_ROOTS") or os.environ.get("CASU_SCAN_ROOT")
    return [Path(x) for x in raw.split(":") if x] if raw else ROOTS

def malloc_trim():
    try: ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception: pass

# byte-capped ttl payload cache: serialized bytes are the charge, lru
# eviction, an entry bigger than half the cap is served uncached.
# cap via CASU_CACHE_MAX_BYTES (default 1MiB, inside the 30mb tenant
# cap with room for interpreter + one in-flight payload).
_cache = OrderedDict(); _cache_bytes = 0; _cache_lock = threading.Lock()
def _cache_max():
    try: return max(65536, int(os.environ.get("CASU_CACHE_MAX_BYTES", "1048576")))
    except ValueError: return 1048576
def _dumps(obj): return (json.dumps(obj, separators=(",", ":")) + "\n").encode()
def cached_payload(key, ttl, producer):
    """(obj, bytes) for key; producer() runs at most once per ttl."""
    global _cache_bytes
    now_s = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and hit[0] > now_s:
            _cache.move_to_end(key); return hit[1], hit[2]
    obj = producer(); data = _dumps(obj)
    cap = _cache_max()
    if len(data) <= cap // 2:
        evicted = 0
        with _cache_lock:
            old = _cache.pop(key, None)
            if old: _cache_bytes -= len(old[2])
            while _cache and _cache_bytes + len(data) > cap:
                _, victim = _cache.popitem(last=False)
                _cache_bytes -= len(victim[2]); evicted += len(victim[2])
            _cache[key] = (now_s + ttl, obj, data); _cache_bytes += len(data)
        if evicted > 65536: malloc_trim()
    return obj, data
def cache_drop(prefix):
    global _cache_bytes
    with _cache_lock:
        for key in [k for k in _cache if k.startswith(prefix)]:
            _cache_bytes -= len(_cache.pop(key)[2])
def cache_stats():
    with _cache_lock:
        return {"entries": len(_cache), "bytes": _cache_bytes,
                "max_bytes": _cache_max()}

def now(): return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
def safe_stat(p):
    try: s=p.stat(); return s.st_size, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(s.st_mtime))
    except OSError: return None, None
def _roots(roots):
    if roots is None: return _roots_cfg()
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
    return {"host_label": _host_label(), "root": str(roots[0]), "roots": root_rows,
            "exists": any(r["exists"] for r in root_rows), "count": len(items),
            "items": items, "source": f"{_host_label()} filesystem-structure",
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
    return {"host_label": _host_label(), "total": total,
            "by_name": dict(names.most_common(40)),
            "rss_kb_by_name": dict(rss.most_common(20)),
            "rss_kb_total": sum(rss.values()),
            "source": f"{_host_label()} /proc comm names + VmRSS only",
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
    return {"host_label": _host_label(), "running_count": len(running),
            "running": running, "failed": failed,
            "source": f"{_host_label()} systemctl unit names only",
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
    return {"host_label": _host_label(), "count":len(out),
            "bytes_total": sum(i["bytes"] or 0 for i in out),
            "items":out[:200], "source":f"{_host_label()} filesystem-structure",
            "generated_at":now()}

def logs(roots=None):
    """log inventory summary only: file/size/mtime, never content."""
    out=[]
    for root in _roots(roots):
        if not root.exists(): continue
        for p in list(root.glob("*/*.log"))+list(root.glob("*/logs/*.log")):
            size,mtime=safe_stat(p); out.append({"project":p.parent.name if p.parent.name!="logs" else p.parent.parent.name,"root":str(root),"file":p.name,"bytes":size,"mtime":mtime})
    out=sorted(out,key=lambda x:(x["root"],x["project"],x["file"]))
    return {"host_label": _host_label(), "count":len(out),
            "bytes_total": sum(i["bytes"] or 0 for i in out),
            "items":out[:200], "source":f"{_host_label()} filesystem-structure",
            "generated_at":now()}

def _mem_kb():
    mem={}
    try:
        for line in Path("/proc/meminfo").read_text().splitlines()[:3]:
            k,v=line.split(":",1); mem[k.strip()]=v.strip()
    except OSError: pass
    return mem

def status():
    root=_roots_cfg()[0]
    disk=shutil.disk_usage(str(root) if root.exists() else "/")
    mem=_mem_kb()
    def kb(k):
        try: return int(mem[k].split()[0])
        except (KeyError, ValueError, IndexError): return None
    total_kb, avail_kb = kb("MemTotal"), kb("MemAvailable")
    load=list(os.getloadavg()); cores=os.cpu_count() or 1
    st = cached_payload("structure", 15, structure)[0]
    pr = cached_payload("processes", 15, processes)[0]
    un = cached_payload("units", 15, units)[0]
    return {"ok":True,"service":"casu-server","mode":"read-only",
      "host_label":_host_label(),"base":_base(),
      "env":os.environ.get("CASU_ENV"),"cache":cache_stats(),
      "generated_at":now(),"source":_host_label(),
      "host":{"loadavg":load,"cpu_count":cores,
              "load_per_core":round(load[0]/cores,3),
              "disk_total":disk.total,"disk_free":disk.free,
              "disk_free_ratio":round(disk.free/disk.total,4) if disk.total else None,
              "memory":mem,"mem_total_kb":total_kb,"mem_available_kb":avail_kb,
              "mem_available_ratio":round(avail_kb/total_kb,4) if total_kb and avail_kb else None},
      "structure_count":st.get("count",0),"processes_total":pr["total"],
      "rss_kb_total":pr["rss_kb_total"],
      "units_running":un["running_count"],"units_failed":un["failed"],
      "stores_count":cached_payload("stores",15,stores)[0]["count"],
      "logs_count":cached_payload("logs",15,logs)[0]["count"],
      "auth":"login required for actions",
      "endpoints":[_base()+e for e in ("/health","/status.json","/structure.json","/processes.json","/stores.json","/logs.json","/units.json","/manifest.json","/audit.json","/audit/run.json","/audit/history.json","/registry-doctor.json")]}

def manifest():
    s=status(); return {"name":"casu-server","version":"0.2.0","mode":s["mode"],
      "host_label":_host_label(),"base":_base(),"endpoints":s["endpoints"],
      "auth":s["auth"],"generated_at":now()}

# ------------------------------------------------------------- host audit --
# docs/audit-spec.md (oz 2026-12-20): independent collectors, subset or
# full battery, partial preferred ad hoc, storage-audit daily cached,
# cooldown/single-flight/budget so heavy collectors never hammer prod.
# store: append-only jsonl beside app.py (CASU_AUDIT_STORE), 90d retention.
AUDIT_STORE = os.environ.get("CASU_AUDIT_STORE") or str(Path(__file__).resolve().parent / "audit-history.jsonl")
REGISTRY_DOCTOR_FILE = os.environ.get("CASU_REGISTRY_DOCTOR_FILE") or str(Path(__file__).resolve().parent / "registry-doctor.json")
REGISTRY_DOCTOR_STALE_S = 2 * 3600
def _audit_store(): return os.environ.get("CASU_AUDIT_STORE", AUDIT_STORE)
def _registry_doctor_file():
    return os.environ.get("CASU_REGISTRY_DOCTOR_FILE", REGISTRY_DOCTOR_FILE)
COLLECTORS = {
 "specs":         {"cost":"cheap","cooldown_s":3600,"schedule_s":86400,"headline":"mem_total_kb","description":"cpu model/cores, mem/disk totals, kernel, os, boot"},
 "memory":        {"cost":"cheap","cooldown_s":60,"schedule_s":900,"headline":"mem_available_ratio","description":"mem total/available/used, swap"},
 "cpu":           {"cost":"cheap","cooldown_s":60,"schedule_s":900,"headline":"usage_pct","description":"cpu usage % from /proc/stat delta, iowait/steal"},
 "load":          {"cost":"cheap","cooldown_s":60,"schedule_s":900,"headline":"load_per_core","description":"loadavg 1/5/15, load/core, tasks"},
 "uptime":        {"cost":"cheap","cooldown_s":60,"schedule_s":900,"headline":"uptime_s","description":"uptime, boot time, unit running/failed counts"},
 "storage":       {"cost":"cheap","cooldown_s":60,"schedule_s":900,"headline":"disk_free_ratio","description":"disk total/used/free per filesystem"},
 "storage-audit": {"cost":"heavy","cooldown_s":21600,"schedule_s":86400,"headline":"scanned_bytes","description":"where usage sits: top dirs, largest files (daily cached; ad hoc gated in panel)"},
 "historical":    {"cost":"cheap","cooldown_s":60,"schedule_s":900,"headline":"series_count","description":"series/trends derived from stored results"},
}
CHEAP_SAMPLE = ["memory","cpu","load","uptime","storage","historical"]
_audit_lock = threading.Lock()
_collector_locks = {c: threading.Lock() for c in COLLECTORS}
_last_cpu_stat = {"stat": None}

def _ts(epoch=None): return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(epoch or time.time()))
def _epoch(iso):
    try: return calendar.timegm(time.strptime(iso, "%Y-%m-%dT%H:%M:%SZ"))
    except Exception: return None

def _meminfo():
    out = {}
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            if ":" in line:
                k, v = line.split(":", 1); out[k.strip()] = int(v.split()[0])
    except (OSError, ValueError, IndexError): pass
    return out

def _boot_epoch():
    try:
        for line in Path("/proc/stat").read_text().splitlines():
            if line.startswith("btime "): return int(line.split()[1])
    except (OSError, ValueError, IndexError): pass
    return None

def _collect_specs():
    model = None
    try:
        for line in Path("/proc/cpuinfo").read_text().splitlines():
            if line.lower().startswith("model name"): model = line.split(":",1)[1].strip(); break
    except OSError: pass
    os_name = None
    try:
        for line in Path("/etc/os-release").read_text().splitlines():
            if line.startswith("PRETTY_NAME="): os_name = line.split("=",1)[1].strip().strip('"')
    except OSError: pass
    mem = _meminfo(); disk = shutil.disk_usage("/")
    boot = _boot_epoch()
    values = {"cpu_count": os.cpu_count() or 1, "mem_total_kb": mem.get("MemTotal"),
              "disk_total_bytes": disk.total}
    return values, {"cpu_model": model, "kernel": platform.release(), "os": os_name,
                    "python": platform.python_version(), "arch": platform.machine(),
                    "boot_time": _ts(boot) if boot else None, "host_label": _host_label()}

def _collect_memory():
    m = _meminfo(); total, avail = m.get("MemTotal"), m.get("MemAvailable")
    values = {"mem_total_kb": total, "mem_available_kb": avail,
              "mem_used_kb": (total - avail) if total and avail is not None else None,
              "mem_available_ratio": round(avail/total,4) if total and avail is not None else None,
              "swap_total_kb": m.get("SwapTotal"), "swap_free_kb": m.get("SwapFree")}
    return values, {"buffers_kb": m.get("Buffers"), "cached_kb": m.get("Cached")}

def _cpu_stat():
    try:
        for line in Path("/proc/stat").read_text().splitlines():
            if line.startswith("cpu "): return [int(x) for x in line.split()[1:]]
    except (OSError, ValueError): pass
    return None

def _collect_cpu():
    cur = _cpu_stat(); prev = _last_cpu_stat["stat"]
    if prev is None or cur is None or sum(cur) <= sum(prev):
        time.sleep(0.25); prev, cur = cur, _cpu_stat()
    _last_cpu_stat["stat"] = cur
    if not cur or not prev or sum(cur) <= sum(prev):
        return {"usage_pct": None, "cpu_count": os.cpu_count() or 1}, {"note": "cpu stat delta unavailable"}
    d = [c - p for c, p in zip(cur, prev)]; total = sum(d) or 1
    idle = d[3] + (d[4] if len(d) > 4 else 0)
    values = {"usage_pct": round(100*(total-idle)/total,2),
              "iowait_pct": round(100*d[4]/total,2) if len(d) > 4 else None,
              "steal_pct": round(100*d[7]/total,2) if len(d) > 7 else None,
              "cpu_count": os.cpu_count() or 1}
    return values, {"sample": "proc/stat delta"}

def _collect_load():
    load = list(os.getloadavg()); cores = os.cpu_count() or 1
    running = total_tasks = None
    try:
        parts = Path("/proc/loadavg").read_text().split()
        running, total_tasks = [int(x) for x in parts[3].split("/")]
    except (OSError, ValueError, IndexError): pass
    return {"load1": round(load[0],3), "load5": round(load[1],3), "load15": round(load[2],3),
            "load_per_core": round(load[0]/cores,3), "cpu_count": cores,
            "tasks_running": running, "tasks_total": total_tasks}, {}

def _collect_uptime():
    up = None
    try: up = float(Path("/proc/uptime").read_text().split()[0])
    except (OSError, ValueError, IndexError): pass
    un = units(); boot = _boot_epoch()
    return {"uptime_s": int(up) if up is not None else None,
            "units_running": un["running_count"], "units_failed": len(un["failed"])}, \
           {"boot_time": _ts(boot) if boot else None, "failed_units": un["failed"]}

def _collect_storage():
    seen, rows = set(), []
    for path in ["/"] + [str(r) for r in _roots_cfg()]:
        try:
            du = shutil.disk_usage(path); dev = os.stat(path).st_dev
        except OSError: continue
        if dev in seen: continue
        seen.add(dev)
        rows.append({"path": path, "total_bytes": du.total, "used_bytes": du.used,
                     "free_bytes": du.free,
                     "free_ratio": round(du.free/du.total,4) if du.total else None})
    root = rows[0] if rows else {}
    return {"disk_total_bytes": root.get("total_bytes"), "disk_free_bytes": root.get("free_bytes"),
            "disk_free_ratio": root.get("free_ratio")}, {"filesystems": rows}

def _collect_storage_audit(roots=None, max_entries=None, max_seconds=None):
    """where usage sits. bounded walk: scan roots, no symlink follow,
    entry + wall-clock budget, partial labeled. names/sizes only."""
    max_entries = int(max_entries or os.environ.get("CASU_AUDIT_MAX_ENTRIES", "250000"))
    max_seconds = float(max_seconds or os.environ.get("CASU_AUDIT_MAX_SECONDS", "25"))
    deadline = time.time() + max_seconds
    per_root, top_dirs, largest = [], {}, []  # largest: top-15 heap
    files = dirs = scanned = entries = 0; partial = False; reason = None
    for root in _roots(roots):
        root_bytes = root_files = 0
        if not root.exists():
            per_root.append({"root": str(root), "exists": False, "bytes": 0, "files": 0}); continue
        for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
            dirs += 1; entries += 1
            rel = Path(dirpath).relative_to(root)
            top = rel.parts[0] if rel.parts else "."
            for name in filenames:
                entries += 1; files += 1; root_files += 1
                try: size = os.lstat(os.path.join(dirpath, name)).st_size
                except OSError: continue
                scanned += size; root_bytes += size
                key = f"{root}/{top}"
                if key in top_dirs or len(top_dirs) < 4096:
                    top_dirs[key] = top_dirs.get(key, 0) + size
                entry = (size, str(Path(dirpath, name).relative_to(root)), str(root))
                if len(largest) < 15: heapq.heappush(largest, entry)
                elif size > largest[0][0]: heapq.heapreplace(largest, entry)
                if entries >= max_entries or time.time() > deadline:
                    partial = True
                    reason = "entry budget" if entries >= max_entries else "time budget"
                    break
            if partial: break
            if entries >= max_entries or time.time() > deadline:
                partial = True; reason = "entry budget" if entries >= max_entries else "time budget"; break
        per_root.append({"root": str(root), "exists": True, "bytes": root_bytes, "files": root_files})
        if partial: break
    largest.sort(reverse=True)  # <=15 entries by construction
    values = {"scanned_bytes": scanned, "files": files, "dirs": dirs,
              "entries": entries, "partial": 1 if partial else 0}
    detail = {"per_root": per_root, "partial": partial, "partial_reason": reason,
              "budget": {"max_entries": max_entries, "max_seconds": max_seconds},
              "top_dirs": [{"path": k, "bytes": v} for k, v in
                           sorted(top_dirs.items(), key=lambda kv: -kv[1])[:25]],
              "largest_files": [{"root": r, "file": f, "bytes": s} for s, f, r in largest[:15]]}
    return values, detail

def _series(records, collector, key):
    return [(r["ts"], r["values"].get(key)) for r in records
            if r.get("collector") == collector and r.get("ok") and r.get("values",{}).get(key) is not None]

def _collect_historical():
    records = read_audit_history(limit=5000)
    detail, count = {}, 0
    for collector, key in [("load","load_per_core"),("memory","mem_available_ratio"),
                           ("storage","disk_free_ratio"),("cpu","usage_pct"),
                           ("storage-audit","scanned_bytes")]:
        pts = _series(records, collector, key); count += len(pts)
        if not pts: detail[collector] = {"key": key, "points": 0}; continue
        last_ts, last = pts[-1]
        target = (_epoch(last_ts) or 0) - 86400
        day = min(pts, key=lambda p: abs((_epoch(p[0]) or 0) - target)) if len(pts) > 1 else None
        detail[collector] = {"key": key, "points": len(pts), "last": last, "last_ts": last_ts,
            "previous": pts[-2][1] if len(pts) > 1 else None,
            "delta_previous": round(last - pts[-2][1], 4) if len(pts) > 1 else None,
            "delta_24h": round(last - day[1], 4) if day and abs((_epoch(day[0]) or 0)-target) < 43200 else None,
            "spark": [v for _, v in pts[-24:]]}
    return {"series_count": count}, {"series": detail}

COLLECTOR_FNS = {"specs": _collect_specs, "memory": _collect_memory, "cpu": _collect_cpu,
 "load": _collect_load, "uptime": _collect_uptime, "storage": _collect_storage,
 "storage-audit": _collect_storage_audit, "historical": _collect_historical}

def read_audit_history(collector=None, limit=500):
    """tail-read with a byte budget: seek to the last
    CASU_AUDIT_TAIL_BYTES (default scaled by limit, capped 4MiB) and
    parse only that window into a bounded deque. the store is
    append-only, so the tail is the newest records; a collector
    sparser than the window returns fewer than limit, never a
    whole-file load."""
    path = Path(_audit_store())
    try: size = path.stat().st_size
    except OSError: return []
    try: budget = int(os.environ.get("CASU_AUDIT_TAIL_BYTES", "0"))
    except ValueError: budget = 0
    if budget <= 0: budget = min(4 * 1024 * 1024, max(256 * 1024, limit * 8192))
    out = deque(maxlen=max(1, limit))
    try:
        with path.open("rb") as f:
            start = max(0, size - budget)
            f.seek(start)
            raw = f.read(budget)
    except OSError: return []
    lines = raw.decode("utf-8", "ignore").splitlines()
    if start > 0 and lines: lines = lines[1:]  # partial first line
    for line in lines:
        try: r = json.loads(line)
        except ValueError: continue
        if collector and r.get("collector") != collector: continue
        out.append(r)
    return list(out)

def _append_audit_record(record):
    with _audit_lock:
        path = Path(_audit_store()); path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a") as f: f.write(json.dumps(record) + "\n")
        # retention prune only when file grows past cap: 90 days kept,
        # streamed line by line, never whole-file in heap.
        try:
            if path.stat().st_size > 8 * 1024 * 1024:
                cutoff = time.time() - 90 * 86400
                tmp = path.with_suffix(".tmp")
                with path.open() as src, tmp.open("w") as dst:
                    for line in src:
                        try: ts = json.loads(line).get("ts", "")
                        except ValueError: continue
                        if (_epoch(ts) or 0) >= cutoff: dst.write(line)
                tmp.replace(path); gc.collect(); malloc_trim()
        except OSError: pass
    cache_drop("audit")

def _latest_by_collector():
    latest = {}
    for r in read_audit_history(limit=5000): latest[r["collector"]] = r
    return latest

def run_collectors(ids, trigger="ad-hoc", force=False):
    """run subset independently. cooldown + single-flight: inside
    cooldown or already running, cached result returns labeled."""
    if ids == ["full"] or ids == "full": ids = list(COLLECTORS)
    unknown = [i for i in ids if i not in COLLECTORS]
    if unknown: return {"ok": False, "error": f"unknown collectors {unknown}",
                        "collectors": list(COLLECTORS)}
    latest = _latest_by_collector(); results = {}
    for cid in ids:
        meta, prev = COLLECTORS[cid], latest.get(cid)
        age = time.time() - (_epoch(prev["ts"]) or 0) if prev else None
        if prev and not force and age is not None and age < meta["cooldown_s"]:
            results[cid] = {**prev, "cached": True, "age_seconds": int(age),
                            "cooldown_s": meta["cooldown_s"]}; continue
        if not _collector_locks[cid].acquire(blocking=False):
            results[cid] = {**(prev or {"collector": cid, "ok": False}),
                            "cached": True, "running": True,
                            "age_seconds": int(age) if age is not None else None}; continue
        started = time.time()
        try:
            values, detail = COLLECTOR_FNS[cid]()
            record = {"ts": _ts(), "host_label": _host_label(), "collector": cid,
                      "trigger": trigger, "ok": True,
                      "duration_ms": int((time.time()-started)*1000),
                      "values": values, "detail": detail}
        except Exception as e:  # one collector never poisons the subset
            record = {"ts": _ts(), "host_label": _host_label(), "collector": cid,
                      "trigger": trigger, "ok": False, "error": type(e).__name__,
                      "duration_ms": int((time.time()-started)*1000),
                      "values": {}, "detail": {}}
        finally:
            _collector_locks[cid].release()
        _append_audit_record(record)
        if COLLECTORS[cid]["cost"] == "heavy": gc.collect(); malloc_trim()
        results[cid] = {**record, "cached": False, "age_seconds": 0}
    return {"ok": all(r.get("ok") for r in results.values()), "host_label": _host_label(),
            "generated_at": _ts(), "trigger": trigger, "results": results,
            "advice": "partial audits preferred ad hoc; full battery + storage-audit are heavy, daily-cached, incident/migration use"}

def audit_payload():
    """latest cached per collector + trends. never triggers a run."""
    records = read_audit_history(limit=5000); latest = {}
    for r in records: latest[r["collector"]] = r
    collectors = {}
    for cid, meta in COLLECTORS.items():
        r = latest.get(cid); key = meta["headline"]
        pts = _series(records, cid, key)
        entry = {"collector": cid, **meta, "last_run": r["ts"] if r else None,
                 "age_seconds": int(time.time() - (_epoch(r["ts"]) or 0)) if r else None,
                 "trigger": r.get("trigger") if r else None,
                 "ok": r.get("ok") if r else None,
                 "duration_ms": r.get("duration_ms") if r else None,
                 "values": r.get("values", {}) if r else {},
                 "detail": r.get("detail", {}) if r else {},
                 "trend": {"key": key, "points": len(pts),
                           "last": pts[-1][1] if pts else None,
                           "previous": pts[-2][1] if len(pts) > 1 else None,
                           "delta_previous": round(pts[-1][1]-pts[-2][1],4) if len(pts) > 1 else None,
                           "spark": [v for _, v in pts[-24:]]}}
        collectors[cid] = entry
    return {"ok": True, "host_label": _host_label(), "generated_at": _ts(),
            "source": f"{_host_label()} host audit collectors, cached latest (run via /audit/run.json?collectors=...)",
            "advice": "partial audits preferred ad hoc; full battery advised against, storage-audit daily cached",
            "collectors": collectors}

def audit_history_payload(collector=None, limit=96):
    records = read_audit_history(collector=collector, limit=max(1, min(limit, 1000)))
    return {"ok": True, "host_label": _host_label(), "collector": collector,
            "count": len(records), "records": records}

def registry_doctor():
    """live registry/doctor: vm-computed, published over ssh, served
    here, panel fetches at request time. age/stale always labeled."""
    path = Path(_registry_doctor_file())
    if not path.is_file():
        return {"ok": False, "live": False, "stale": True, "host_label": _host_label(),
                "error": "registry-doctor not published yet", "generated_at": None,
                "age_seconds": None, "source": "vm casu publish-doctor (hourly)"}
    try: cap = max(65536, int(os.environ.get(
        "CASU_REGISTRY_DOCTOR_MAX_BYTES", "2097152")))
    except ValueError: cap = 2097152
    try:
        if path.stat().st_size > cap:
            return {"ok": False, "live": False, "stale": True,
                    "host_label": _host_label(),
                    "error": f"registry-doctor payload over {cap} byte cap",
                    "generated_at": None, "age_seconds": None}
        chunks = []
        with path.open("rb") as f:
            while True:
                chunk = f.read(65536)
                if not chunk: break
                chunks.append(chunk)
        data = json.loads(b"".join(chunks))
    except (OSError, ValueError) as e:
        return {"ok": False, "live": False, "stale": True, "host_label": _host_label(),
                "error": type(e).__name__, "generated_at": None, "age_seconds": None}
    age = int(time.time() - (_epoch(data.get("generated_at","")) or 0))
    data.update({"ok": True, "live": age <= REGISTRY_DOCTOR_STALE_S,
                 "stale": age > REGISTRY_DOCTOR_STALE_S, "age_seconds": age,
                 "stale_after_seconds": REGISTRY_DOCTOR_STALE_S,
                 "served_by": _host_label(), "fetched_at": _ts()})
    return data

def run_due_once():
    """one scheduler pass: run collectors whose schedule_s elapsed.
    timer-owned (casu-audit.timer) since 2026-12-28 consolidation;
    the in-process thread below is rollback only."""
    latest = _latest_by_collector(); due = []
    for cid, meta in COLLECTORS.items():
        prev = latest.get(cid)
        age = time.time() - (_epoch(prev["ts"]) or 0) if prev else None
        if age is None or age >= meta["schedule_s"]: due.append(cid)
    due.sort(key=lambda c: COLLECTORS[c]["cost"] == "heavy")
    if due: run_collectors(due, trigger="scheduled", force=True)
    return due

def _scheduler():
    """daily storage-audit + specs, 15m cheap samples. checks store
    last-run each minute: restart/missed day catches up once."""
    while True:
        try: run_due_once()
        except Exception: pass
        time.sleep(60)


# route -> (ttl_s, producer); health uncached, audit/run + history
# uncached (run has side effects, history is tail-bounded already).
ROUTES={"/status.json":(15,status),"/structure.json":(15,structure),
"/processes.json":(15,processes),"/stores.json":(15,stores),
"/logs.json":(15,logs),"/units.json":(15,units),
"/manifest.json":(60,manifest),"":(60,manifest),"/":(60,manifest),
"/audit.json":(30,audit_payload),
"/registry-doctor.json":(30,registry_doctor)}

class H(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def _send(self,code,body,ctype="application/json"):
        b=body if isinstance(body,bytes) else body.encode()
        self.send_response(code); self.send_header("Content-Type",ctype); self.send_header("Content-Length",str(len(b)))
        self.send_header("Cache-Control","no-store"); self.send_header("Access-Control-Allow-Origin","*"); self.end_headers()
        if self.command!="HEAD": self.wfile.write(b)
    def _handle(self):
        parsed=urlparse(self.path); path=parsed.path
        query=parse_qs(parsed.query); base=_base(); token=_token_file()
        if path==base+"/.deploy-token" and token and Path(token).exists():
            return self._send(200,Path(token).read_text(),"text/plain")
        if base and not (path==base or path.startswith(base+"/")):
            return self._send(404,_dumps({"error":"not found"}))
        rel=path[len(base):]
        if rel=="/health":
            return self._send(200,_dumps({"ok":True,"service":"casu-server",
                "host_label":_host_label(),"mode":"read-only",
                "env":os.environ.get("CASU_ENV"),"generated_at":now()}))
        if rel=="/audit/run.json":
            ids=[c.strip() for c in (query.get("collectors",[""])[0]).split(",") if c.strip()]
            if not ids: return self._send(400,_dumps({"ok":False,"error":"collectors required, e.g. ?collectors=load,memory or full (advised against)","collectors":list(COLLECTORS)}))
            out=run_collectors(ids, trigger=query.get("trigger",["ad-hoc"])[0][:40])
            return self._send(200 if out.get("ok") or "results" in out else 400,_dumps(out))
        if rel=="/audit/history.json":
            try: limit=int(query.get("limit",["96"])[0])
            except ValueError: limit=96
            return self._send(200,_dumps(audit_history_payload(query.get("collector",[None])[0],limit)))
        route=ROUTES.get(rel)
        if not route: return self._send(404,_dumps({"error":"unknown casu endpoint","endpoints":status()["endpoints"]}))
        ttl,fn=route
        return self._send(200,cached_payload(rel or "/",ttl,fn)[1])
    do_GET=_handle; do_HEAD=_handle
    def _405(self): self._send(405,_dumps({"error":"read-only, GET/HEAD only"}))
    do_POST=do_PUT=do_DELETE=do_PATCH=_405

Handler = H  # lazy tenant host entry (config handler default)

if __name__=="__main__":
    import sys
    if "--audit-run-due" in sys.argv:
        print(_dumps({"ok":True,"ran":run_due_once()}).decode()); raise SystemExit(0)
    if os.environ.get("CASU_AUDIT_SCHEDULER","1")!="0":
        threading.Thread(target=_scheduler,daemon=True,name="casu-audit-scheduler").start()
    ThreadingHTTPServer(("127.0.0.1",PORT),H).serve_forever()
