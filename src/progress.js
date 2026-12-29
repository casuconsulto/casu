// progress reports (infra seed 2 slice 1, spec infra-progress-viewer).
// one store, record {id,owner,label,done,total,updated,terminal};
// stale labeled, last state held. file store slice 1.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const STORE = process.env.CASU_PROGRESS_STORE || join(import.meta.dirname, "..", "snapshots", "progress.json");
export const STALE_MS = 15 * 60 * 1000;

function load() {
  if (!existsSync(STORE)) return {};
  return JSON.parse(readFileSync(STORE, "utf8"));
}
function save(all) {
  mkdirSync(dirname(STORE), { recursive: true });
  writeFileSync(STORE, JSON.stringify(all, null, 2));
}

export function report({ id, owner, label, done, total, terminal = null } = {}) {
  if (!id || !owner || !label) throw new Error("progress report requires id, owner, label");
  done = Number(done); total = Number(total);
  if (!Number.isFinite(done) || !Number.isFinite(total) || done < 0 || total < 0 || done > total)
    throw new Error(`progress done/total invalid: ${done}/${total}`);
  const all = load();
  const now = new Date().toISOString();
  const rec = { id, owner, label, done, total, started: all[id]?.started || now, updated: now, terminal: terminal || null };
  all[id] = rec;
  save(all);
  return rec;
}

export function list({ now = Date.now() } = {}) {
  return Object.values(load())
    .map((r) => ({ ...r, stale: !r.terminal && now - Date.parse(r.updated) > STALE_MS,
      percent: r.total > 0 ? Math.round((r.done / r.total) * 100) : 0 }))
    .sort((a, b) => (a.terminal ? 1 : 0) - (b.terminal ? 1 : 0) || b.updated.localeCompare(a.updated));
}
