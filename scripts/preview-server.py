#!/usr/bin/env python3
"""casu panel preview static server: read-only snapshot, token route for driver."""
import argparse, mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
ap = argparse.ArgumentParser(); ap.add_argument("--root", required=True); ap.add_argument("--token", required=True); ap.add_argument("--port", type=int, default=8095); a = ap.parse_args()
ROOT = Path(a.root).resolve(); TOKEN = Path(a.token)
class H(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self): self.handle_req()
    def do_HEAD(self): self.handle_req(head=True)
    def handle_req(self, head=False):
        path = self.path.split("?", 1)[0]
        if path == "/.deploy-token": return self.send_file(TOKEN, "text/plain; charset=utf-8", head)
        rel = {"/": "index.html", "/healthz": "healthz.json", "/api/panel.json": "api/panel.json"}.get(path)
        if not rel: return self.send_bytes(404, b"not found\n", "text/plain", head)
        f = (ROOT / rel).resolve()
        if ROOT not in f.parents and f != ROOT: return self.send_bytes(404, b"not found\n", "text/plain", head)
        self.send_file(f, mimetypes.guess_type(f.name)[0] or "application/octet-stream", head)
    def send_file(self, f, ctype, head):
        if not f.is_file(): return self.send_bytes(404, b"not found\n", "text/plain", head)
        self.send_bytes(200, f.read_bytes(), ctype, head)
    def send_bytes(self, code, body, ctype, head=False):
        self.send_response(code); self.send_header("content-type", ctype); self.send_header("cache-control", "no-store"); self.send_header("content-length", str(len(body))); self.end_headers()
        if not head: self.wfile.write(body)
    def do_POST(self): self.send_bytes(405, b"read/audit v1: method not allowed\n", "text/plain")
ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()
