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
