/**
 * casu host audit client (oz 2026-12-20, docs/audit-spec.md).
 * collectors live on server casu (ec2 + cloudzy, server/app.py);
 * this module gathers/runs them from the vm. partial audits are
 * preferred ad hoc; full battery + storage-audit are heavy,
 * daily-cached, and advised against for routine use. vm host later.
 */
import { HOSTS } from "./migration.js";

export const COLLECTOR_IDS = ["specs", "memory", "cpu", "load", "uptime",
  "storage", "storage-audit", "historical"];
export const HEAVY_COLLECTORS = ["storage-audit"];
export const AUDIT_ADVICE =
  "partial audits preferred ad hoc; full battery + storage-audit are heavy, daily-cached, advised against routine use, incident/migration use";

/** fetch cached latest audit for one host. never triggers a run. */
export async function fetchAudit(label, fetchFn = fetch) {
  const base = HOSTS[label].base;
  try {
    const r = await fetchFn(`${base}/audit.json`, {
      signal: AbortSignal.timeout(8000), headers: { "cache-control": "no-cache" } });
    if (!r.ok) throw new Error(`audit ${r.status}`);
    return { label, live: true, fetched_at: new Date().toISOString(), ...(await r.json()) };
  } catch (e) {
    return { label, live: false, fetched_at: new Date().toISOString(),
      error: String(e?.message || e), collectors: {} };
  }
}

/** run a collector subset (or "full") on one host. host enforces
 * cooldown/single-flight/budget; cached results come back labeled. */
export async function runAudit(label, collectors, fetchFn = fetch) {
  const base = HOSTS[label].base;
  const list = collectors === "full" ? "full" : collectors.join(",");
  const r = await fetchFn(`${base}/audit/run.json?collectors=${encodeURIComponent(list)}&trigger=cli`, {
    signal: AbortSignal.timeout(60000), headers: { "cache-control": "no-cache" } });
  const out = await r.json();
  if (!r.ok && !out.results) throw new Error(out.error || `audit run ${r.status}`);
  return { label, ...out };
}

/** fetch audit history series for one host/collector (watch trends). */
export async function fetchAuditHistory(label, collector, limit = 200, fetchFn = fetch) {
  const base = HOSTS[label].base;
  try {
    const r = await fetchFn(`${base}/audit/history.json?collector=${encodeURIComponent(collector)}&limit=${limit}`, {
      signal: AbortSignal.timeout(8000), headers: { "cache-control": "no-cache" } });
    if (!r.ok) throw new Error(`history ${r.status}`);
    return await r.json();
  } catch (e) {
    return { ok: false, label, collector, count: 0, records: [], error: String(e?.message || e) };
  }
}

/**
 * audit report across hosts. collectors null = cached latest only;
 * named subset/full = run first (partial preferred), then latest.
 */
export async function auditReport({ hosts = ["ec2", "cloudzy"], collectors = null } = {}) {
  const runs = {};
  if (collectors) {
    for (const h of hosts) {
      try { runs[h] = await runAudit(h, collectors); }
      catch (e) { runs[h] = { label: h, ok: false, error: String(e?.message || e) }; }
    }
  }
  const audits = {};
  for (const h of hosts) audits[h] = await fetchAudit(h);
  return { generated_at: new Date().toISOString(), advice: AUDIT_ADVICE,
    mode: collectors ? (collectors === "full" ? "full battery (advised against)" : "partial run") : "cached latest, no run",
    hosts: audits, runs };
}

/** human summary: per host/collector last-run, headline, trend shape+number. */
export function formatAudit(report) {
  const lines = [`casu audit: ${report.mode}`, `  ${report.advice}`];
  for (const [label, audit] of Object.entries(report.hosts)) {
    lines.push(`  ${label}: live=${audit.live}${audit.error ? ` (${audit.error})` : ""}`);
    for (const [cid, c] of Object.entries(audit.collectors || {})) {
      const t = c.trend || {};
      const delta = t.delta_previous == null ? "" :
        ` ${t.delta_previous > 0 ? "▲" : t.delta_previous < 0 ? "▼" : "●"}${t.delta_previous >= 0 ? "+" : ""}${t.delta_previous} vs prev`;
      lines.push(`    ${c.ok === false ? "▲" : "●"} ${cid} [${c.cost}] last=${c.last_run || "never"} age=${c.age_seconds ?? "?"}s trigger=${c.trigger || "-"} ${t.key}=${t.last ?? "?"}${delta} points=${t.points ?? 0}`);
    }
    const run = report.runs?.[label];
    if (run?.results) for (const [cid, r] of Object.entries(run.results))
      lines.push(`    run ${cid}: ${r.cached ? `cached age=${r.age_seconds}s (cooldown)` : `fresh ${r.duration_ms}ms`}`);
    if (run?.error) lines.push(`    ▲ run failed: ${run.error}`);
  }
  return lines.join("\n");
}
