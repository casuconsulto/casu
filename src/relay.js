/**
 * casu relay: read surface over the relay-mcp mailbox + tacitus
 * delivery watcher. health/doctor/status read the watcher
 * heartbeat (authority for "delivery alive", not process table)
 * and optionally one authenticated list call. token read from
 * ~/.config/relay-mcp/tacitus.enroll.json, never printed.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const RELAY_USAGE =
  "casu relay health|doctor|status [--online] [--json] (watcher heartbeat + optional relay list; token never printed)";
const WATCHER_DIR = join(homedir(), "workspace", "relay-watcher");
const HEARTBEAT = join(WATCHER_DIR, "state", "heartbeat.json");
const ENDPOINT = "https://mcp.casuconsulto.click/relay";
export const STALE_SECONDS = 45;

export function readHeartbeat(path = HEARTBEAT) {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}
export function heartbeatAgeSeconds(hb, now = Date.now()) {
  const t = Date.parse(hb?.updated_at || "");
  return Number.isNaN(t) ? null : Math.round((now - t) / 1000);
}
function countJson(dir) {
  try { return readdirSync(dir).filter(f => f.endsWith(".json")).length; }
  catch { return 0; }
}
async function listOnline() {
  const p = join(homedir(), ".config", "relay-mcp", "tacitus.enroll.json");
  if (!existsSync(p)) return { ok: false, error: "token file missing" };
  let token;
  try { token = JSON.parse(readFileSync(p, "utf8")).token; } catch {}
  if (!token) return { ok: false, error: "token unreadable" };
  try {
    const r = await fetch(`${ENDPOINT}/v1/items?limit=200`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000), redirect: "error" });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status,
      pending: data?.count ?? null,
      error: r.ok ? null : (data?.error?.code || `http ${r.status}`) };
  } catch (e) { return { ok: false, error: e.message }; }
}

export async function relayCli(args = [], opts = {}) {
  const cmd = args.find(a => !a.startsWith("--")) || "health";
  const online = args.includes("--online") || cmd === "status";
  const hb = readHeartbeat(opts.heartbeatPath);
  const age = heartbeatAgeSeconds(hb, opts.now);
  const fresh = age !== null && age >= 0 && age <= STALE_SECONDS;
  const quarantine = countJson(join(WATCHER_DIR, "quarantine"));
  const inbox = countJson(join(WATCHER_DIR, "inbox"));
  const checks = [
    { name: "heartbeat exists", ok: !!hb },
    { name: `heartbeat fresh <=${STALE_SECONDS}s`, ok: fresh, detail: age === null ? "no timestamp" : `${age}s old` },
    { name: "watcher connected", ok: hb?.state === "connected" || hb?.connected === true, detail: hb?.state || null },
    { name: "no auth_error", ok: hb?.state !== "auth_error" },
    { name: "quarantine empty", ok: quarantine === 0, detail: `${quarantine} quarantined` },
  ];
  let list = null;
  if (online) {
    list = await listOnline();
    checks.push({ name: "relay list (token+reachability)", ok: list.ok,
      detail: list.ok ? `${list.pending} pending` : list.error });
  }
  const ok = checks.every(c => c.ok);
  return { cmd, ok, endpoint: ENDPOINT, heartbeat_age_seconds: age,
    state: hb?.state ?? null, instance: hb?.instance ?? null,
    delivered_total: hb?.delivered_total ?? hb?.delivered ?? null,
    quarantine_count: quarantine, inbox_count: inbox,
    pending: list?.pending ?? hb?.pending_count ?? null,
    last_error: hb?.last_error ?? null, checks };
}
export function formatRelay(out) {
  const lines = [`relay ${out.cmd}: ${out.ok ? "ok" : "DEGRADED"} ` +
    `state=${out.state} heartbeat_age=${out.heartbeat_age_seconds}s ` +
    `delivered_total=${out.delivered_total} inbox=${out.inbox_count} ` +
    `quarantine=${out.quarantine_count} pending=${out.pending}`];
  for (const c of out.checks || [])
    lines.push(`  ${c.ok ? "ok " : "FAIL"} ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
  return lines.join("\n");
}
