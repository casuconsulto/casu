// estate archiving slice 1: candidate scan only (spec estate-archiving).
// proposals for manual review; no shipping, no deletion, no upload.
// score = untouched-window ratio x load, load = sqrt(size_mb + 1) so
// big-and-idle beats small-and-ancient without size swamping age.
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const ARCHIVE_WINDOWS = { project: 90, service: 60, data: 180, queue: 30 };
const DAY = 86400000;

// kind classification dispatch: first match wins, reason carried in output
const KIND_RULES = [
  [(name) => name === "response-queue", "queue", "response-queue ledger"],
  [(name, dir) => /-(service|api)$/.test(name) || readdirSync(dir).some((f) => f.endsWith(".service")), "service", "service/api name or systemd unit"],
  [(name, dir) => !existsSync(join(dir, ".git")) && /(data|corpus|backup|archive|media|exports?)$/.test(name), "data", "no git, data-shaped name"],
  [() => true, "project", "default"],
];
export function classifyKind(name, dir) {
  for (const [test, kind, reason] of KIND_RULES) {
    try { if (test(name, dir)) return { kind, reason }; } catch { /* unreadable dir falls through */ }
  }
  return { kind: "project", reason: "default" };
}

import { spawn } from "node:child_process";
function run(cmd, args) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args);
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", () => resolve({ status: 1, stdout: "" }));
    setTimeout(() => { p.kill(); resolve({ status: 124, stdout: out }); }, 15000).unref?.();
    p.on("close", (status) => resolve({ status, stdout: out }));
  });
}
async function gitSignal(dir) {
  if (!existsSync(join(dir, ".git"))) return { lastCommit: null, dirty: false };
  const [log, status] = await Promise.all([
    run("git", ["-C", dir, "log", "-1", "--format=%cI"]),
    run("git", ["-C", dir, "status", "--porcelain", "--untracked-files=no"]),
  ]);
  return {
    lastCommit: log.status === 0 && log.stdout.trim() ? log.stdout.trim() : null,
    dirty: status.status === 0 && status.stdout.trim().length > 0,
  };
}
// one du pass over the root, not per-dir (99g estate: serial du timed out)
async function sizeMap(root) {
  const du = await run("du", ["-B1", "--apparent-size", "--max-depth=1", root]);
  const map = new Map();
  for (const line of du.stdout.split("\n")) {
    const m = line.match(/^(\d+)\t(.+)$/);
    if (m) map.set(m[2], Number(m[1]));
  }
  return map;
}

export async function scanEntry(root, name, now = Date.now(), sizes = null) {
  const dir = join(root, name);
  const st = statSync(dir);
  const { kind, reason } = classifyKind(name, dir);
  const { lastCommit, dirty } = await gitSignal(dir);
  const bytes = sizes?.get(dir) ?? 0;
  // dirty tree = touched now; else newest of last commit / dir mtime
  const touched = dirty ? now : Math.max(st.mtimeMs, lastCommit ? Date.parse(lastCommit) : 0);
  const untouchedDays = Math.max(0, Math.floor((now - touched) / DAY));
  const windowDays = ARCHIVE_WINDOWS[kind];
  const sizeMb = bytes / 1048576;
  const score = Math.round((untouchedDays / windowDays) * Math.sqrt(sizeMb + 1) * 100) / 100;
  return {
    name, kind, kind_reason: reason, path: dir,
    size_bytes: bytes, size_mb: Math.round(sizeMb * 10) / 10, size_known: bytes > 0,
    last_commit: lastCommit, mtime: st.mtime.toISOString(), dirty,
    untouched_days: untouchedDays, window_days: windowDays,
    eligible: untouchedDays >= windowDays, score,
  };
}

export async function scan({ root = join(homedir(), "workspace"), limit = 20, all = false, now = Date.now() } = {}) {
  const names = readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name);
  const sizes = await sizeMap(root);
  const entries = [];
  const errors = [];
  let i = 0;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (i < names.length) {
      const name = names[i++];
      try { entries.push(await scanEntry(root, name, now, sizes)); }
      catch (e) { errors.push({ name, error: e.message }); }
    }
  }));
  entries.sort((a, b) => b.score - a.score);
  const eligible = entries.filter((e) => e.eligible);
  return {
    root, windows: ARCHIVE_WINDOWS, scanned: entries.length,
    eligible: eligible.length, errors,
    note: "proposals for manual review only; nothing shipped or deleted",
    proposals: (all ? entries : eligible).slice(0, limit),
  };
}

// ---- slice 2: ship to r2 cold storage + restore ----
// credentials: BACKUP_R2_* env, else ~/.config/deploy-budget/backup-r2-*
// files (existing budget-backup credential, bucket-scoped). values never
// logged or returned. single-put (r2 limit 5gb); larger fails loud.
import { createHash, createHmac } from "node:crypto";
import { readFileSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

export const TOMBSTONE_STORE = process.env.CASU_ARCHIVE_TOMBSTONES
  || join(dirname(new URL(import.meta.url).pathname), "..", "snapshots", "archive-tombstones.json");

export function sha256(buf) { return createHash("sha256").update(buf).digest("hex"); }

function cred(name, file) {
  if (process.env[name]) return process.env[name].trim();
  try { return readFileSync(join(homedir(), ".config", "deploy-budget", file), "utf8").trim(); }
  catch { return null; }
}
export function r2Config() {
  const cfg = {
    endpoint: cred("BACKUP_R2_ENDPOINT", "backup-r2-endpoint"),
    bucket: cred("BACKUP_R2_BUCKET", "backup-r2-bucket"),
    accessKeyId: cred("BACKUP_R2_ACCESS_KEY_ID", "backup-r2-access-key-id"),
    secretAccessKey: cred("BACKUP_R2_SECRET_ACCESS_KEY", "backup-r2-secret-access-key"),
  };
  const missing = Object.entries(cfg).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`r2 credentials missing: ${missing.join(", ")} (BACKUP_R2_* env or ~/.config/deploy-budget/backup-r2-*)`);
  return cfg;
}

// s3 sigv4 client, path-style, region auto (r2)
export function r2Client(cfg = r2Config(), fetchFn = fetch) {
  const host = new URL(cfg.endpoint).host;
  async function request(method, key, body = null, meta = {}) {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const date = amzDate.slice(0, 8);
    const payloadHash = sha256(body ?? Buffer.alloc(0));
    const uri = "/" + cfg.bucket + "/" + key.split("/").map(encodeURIComponent).join("/");
    const headers = { host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
    for (const [k, v] of Object.entries(meta)) headers[`x-amz-meta-${k}`] = v;
    const signed = Object.keys(headers).sort();
    const canonical = [method, uri, "", signed.map((h) => `${h}:${headers[h]}\n`).join(""), signed.join(";"), payloadHash].join("\n");
    const scope = `${date}/auto/s3/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(Buffer.from(canonical))].join("\n");
    let k = createHmac("sha256", "AWS4" + cfg.secretAccessKey).update(date).digest();
    for (const part of ["auto", "s3", "aws4_request"]) k = createHmac("sha256", k).update(part).digest();
    const signature = createHmac("sha256", k).update(toSign).digest("hex");
    const res = await fetchFn(cfg.endpoint.replace(/\/$/, "") + uri, {
      method,
      headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signed.join(";")}, Signature=${signature}` },
      body: body ?? undefined,
    });
    if (!res.ok) throw new Error(`r2 ${method} ${key}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res;
  }
  return {
    bucket: cfg.bucket,
    async put(key, body, meta) { await request("PUT", key, body, meta); },
    async head(key) {
      const res = await request("HEAD", key);
      return { size: Number(res.headers.get("content-length")), sha256: res.headers.get("x-amz-meta-sha256"), etag: res.headers.get("etag") };
    },
    async get(key) { return Buffer.from(await (await request("GET", key)).arrayBuffer()); },
  };
}

export function readTombstones(store = TOMBSTONE_STORE) {
  try { return JSON.parse(readFileSync(store, "utf8")); } catch { return {}; }
}
function writeTombstone(slug, record, store) {
  const all = readTombstones(store);
  all[slug] = record;
  mkdirSync(dirname(store), { recursive: true });
  writeFileSync(store, JSON.stringify(all, null, 1) + "\n");
}

export async function ship({ path, name, apply = false, client = null, store = TOMBSTONE_STORE } = {}) {
  if (!path || !name) throw new Error("usage: casu archive ship <path> --name <slug> [--apply]");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`bad slug: ${name}`);
  const abs = resolve(path);
  const body = readFileSync(abs);
  if (body.length > 5 * 1024 ** 3) throw new Error("bundle over 5gb single-put limit; multipart not built");
  const manifest = {
    slug: name, file: basename(abs), source_path: abs, size_bytes: body.length,
    sha256: sha256(body), shipped_at: new Date().toISOString(),
    key: `archive/${name}/${basename(abs)}`, manifest_key: `archive/${name}/manifest.json`,
  };
  if (!apply) return { dry_run: true, ...manifest, note: "dry-run: nothing uploaded or deleted; --apply ships, verifies, tombstones, then removes local" };
  client = client ?? r2Client();
  manifest.bucket = client.bucket;
  await client.put(manifest.key, body, { sha256: manifest.sha256 });
  const head = await client.head(manifest.key);
  if (head.size !== manifest.size_bytes) throw new Error(`remote size mismatch: ${head.size} != ${manifest.size_bytes}; local kept`);
  if (head.sha256 && head.sha256 !== manifest.sha256) throw new Error("remote sha256 metadata mismatch; local kept");
  manifest.remote = { size_bytes: head.size, sha256_meta: head.sha256, etag: head.etag };
  await client.put(manifest.manifest_key, Buffer.from(JSON.stringify(manifest, null, 1)));
  writeTombstone(name, manifest, store);
  rmSync(abs);
  return { dry_run: false, ...manifest, local_removed: true };
}

export async function restore({ slug, out = null, client = null, store = TOMBSTONE_STORE } = {}) {
  const record = readTombstones(store)[slug];
  if (!record) throw new Error(`no tombstone for ${slug} in ${store}`);
  client = client ?? r2Client();
  const body = await client.get(record.key);
  const digest = sha256(body);
  if (digest !== record.sha256) throw new Error(`restore hash mismatch: ${digest} != ${record.sha256}; nothing written`);
  const dest = out ? resolve(out) : join(homedir(), "workspace", "archive", record.file);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, body);
  return { slug, restored_to: dest, size_bytes: body.length, sha256: digest, verified: true };
}
