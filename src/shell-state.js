// casu-shell real state: doctor status + tx receipt, fast reads only.
// doctor red = unacknowledged error-severity kinds in central errors
// store (error-class debt); warnings/informational do not block.
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { list as errorsList } from "./errors.js";
import { statusReport } from "./doctor-service.js";

const TX_DIR = process.env.CASU_TX_STORE || join(import.meta.dirname, "..", "snapshots", "transactions");

export function openTransactions(dir = TX_DIR) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const t = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (t.state === "open") out.push({ id: t.id, kind: t.kind, title: t.title, path: t.path || null });
    } catch { /* corrupt tx named by doctor, not here */ }
  }
  return out;
}

export function shellState({ errors = null, txs = openTransactions(), doctorStore = undefined } = {}) {
  const rows = errors ?? errorsList();
  const knownPath = join(import.meta.dirname, "..", "snapshots", "errors-known-kinds.json");
  const known = existsSync(knownPath) ? new Set(JSON.parse(readFileSync(knownPath, "utf8"))) : new Set();
  const red = rows.filter((k) => k.severity === "error" && !known.has(k.kind));
  let svc = null;
  try { svc = statusReport(doctorStore ? { storePath: doctorStore } : {}); } catch { svc = null; }
  return {
    doctor: red.length ? "red" : "ok",
    doctor_pending: svc?.pending || [],
    doctor_stale: svc?.stale || [],
    doctor_last_good_at: svc ? Object.fromEntries(svc.checks.map((c) => [c.name, c.last_good_at])) : {},
    doctor_red_kinds: red.map((k) => `${k.surface}/${k.kind}`),
    tx: txs.length ? "open" : "none",
    tx_open: txs,
    ts: new Date().toISOString(),
  };
}

export function writeReceipt(state, path = process.env.CASU_SHELL_RECEIPT ||
  join(homedir(), ".cache", "casu-shell", "receipt.json")) {
  mkdirSync(dirname(path), { recursive: true });
  const receipt = { ...state, receipt_ts: new Date().toISOString() };
  writeFileSync(path, JSON.stringify(receipt, null, 2), { mode: 0o600 });
  return { receipt: path, ...receipt };
}
