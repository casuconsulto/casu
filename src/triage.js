/**
 * casu triage (kb triage, spec triage-service). box info for
 * diagnosis without shell: reads existing server-casu +
 * host-audit surfaces on both hosts, no new box service v1.
 * read-only; gaps (log tail, per-unit restarts, caddy rates)
 * named in output, never faked.
 */
export const TRIAGE_USAGE =
  "casu triage box|services|logs <unit>|doctor [--host ec2|cloudzy|both] [--json] (kb triage)";
export const TRIAGE_HOSTS = {
  ec2: "https://api.casuconsulto.click/casu",
  cloudzy: "https://casu-host.preview.casuconsulto.click",
};
export const TRIAGE_GAPS = [
  "log-tail: inventory only, no content surface yet",
  "per-unit-health: running/failed names only, no restarts/since/exit",
  "caddy-error-rates: not collected anywhere yet",
  "deploy-state-join: registry-doctor/driver ledger not joined to units",
];

async function getJson(url, fetchImpl) {
  const f = fetchImpl || fetch;
  try {
    const r = await f(url, { signal: AbortSignal.timeout(10000) });
    let body = null;
    try { body = await r.json(); } catch { /* named by status */ }
    if (r.status !== 200 || !body)
      return { ok: false, error: `http_${r.status}`, url };
    return { ok: true, body, url };
  } catch { return { ok: false, error: "unreachable", url }; }
}

function hosts(opts) {
  const h = opts.host || "both";
  if (h === "both") return Object.keys(TRIAGE_HOSTS);
  return TRIAGE_HOSTS[h] ? [h] : null;
}

function ageS(iso, now) {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? Math.max(0, Math.round((now - t) / 1000)) : null;
}

/** box summary per host from status.json + audit memory collector
 * (swap lives there). partial failure named per host/section. */
export async function triageBox(opts = {}) {
  const names = hosts(opts);
  if (!names) return { cmd: "box", ok: false,
    error: `usage: ${TRIAGE_USAGE}` };
  const now = opts.now || Date.now();
  const out = {};
  for (const name of names) {
    const base = (opts.bases || TRIAGE_HOSTS)[name];
    const [st, au] = await Promise.all([
      getJson(`${base}/status.json`, opts.fetch),
      getJson(`${base}/audit.json`, opts.fetch)]);
    if (!st.ok) { out[name] = { host: name, ok: false,
      source: `${base}/status.json`, error: st.error }; continue; }
    const b = st.body, h = b.host || {};
    const mem = au.ok ? au.body.collectors?.memory?.values : null;
    out[name] = { host: name, ok: true, source: `${base}/status.json`,
      generated_at: b.generated_at, age_seconds: ageS(b.generated_at, now),
      loadavg: h.loadavg, load_per_core: h.load_per_core,
      cpu_count: h.cpu_count,
      mem_total_kb: h.mem_total_kb,
      mem_available_kb: h.mem_available_kb,
      mem_available_ratio: h.mem_available_ratio,
      swap: mem ? { swap_total_kb: mem.swap_total_kb ?? null,
        swap_used_kb: mem.swap_total_kb != null && mem.swap_free_kb != null
          ? mem.swap_total_kb - mem.swap_free_kb : null,
        swap_free_kb: mem.swap_free_kb ?? null,
        collector_age_seconds:
          au.body.collectors?.memory?.age_seconds ?? null }
        : { error: au.ok ? "memory_collector_missing" : au.error },
      disk_free_ratio: h.disk_free_ratio, disk_free: h.disk_free,
      processes_total: b.processes_total, rss_kb_total: b.rss_kb_total,
      units_running: b.units_running, units_failed: b.units_failed };
  }
  return { cmd: "box", ok: Object.values(out).some((x) => x.ok),
    hosts: out, gaps: TRIAGE_GAPS };
}

/** services per host: running/failed unit names, failed first. */
export async function triageServices(opts = {}) {
  const names = hosts(opts);
  if (!names) return { cmd: "services", ok: false,
    error: `usage: ${TRIAGE_USAGE}` };
  const out = {};
  for (const name of names) {
    const base = (opts.bases || TRIAGE_HOSTS)[name];
    const r = await getJson(`${base}/units.json`, opts.fetch);
    if (!r.ok) { out[name] = { host: name, ok: false,
      source: `${base}/units.json`, error: r.error }; continue; }
    out[name] = { host: name, ok: true, source: `${base}/units.json`,
      generated_at: r.body.generated_at,
      running_count: r.body.running_count,
      failed: r.body.failed || [], running: r.body.running || [] };
  }
  return { cmd: "services", ok: Object.values(out).some((x) => x.ok),
    hosts: out,
    gaps: ["per-unit-health: running/failed names only, no restarts/since/exit"] };
}

/** logs for a unit/project: inventory rows matching, tail gap named. */
export async function triageLogs(unit, opts = {}) {
  if (!unit || !/^[a-z0-9][a-z0-9@._-]*$/i.test(unit))
    return { cmd: "logs", ok: false,
      error: "usage: casu triage logs <unit> [--host ec2|cloudzy|both]" };
  const names = hosts(opts);
  if (!names) return { cmd: "logs", ok: false,
    error: `usage: ${TRIAGE_USAGE}` };
  const needle = unit.replace(/\.service$/, "").toLowerCase();
  const out = {};
  for (const name of names) {
    const base = (opts.bases || TRIAGE_HOSTS)[name];
    const r = await getJson(`${base}/logs.json`, opts.fetch);
    if (!r.ok) { out[name] = { host: name, ok: false,
      source: `${base}/logs.json`, error: r.error }; continue; }
    out[name] = { host: name, ok: true, source: `${base}/logs.json`,
      generated_at: r.body.generated_at,
      matches: (r.body.items || []).filter((i) =>
        (i.project || "").toLowerCase().includes(needle) ||
        (i.file || "").toLowerCase().includes(needle)) };
  }
  return { cmd: "logs", unit, ok: Object.values(out).some((x) => x.ok),
    hosts: out, tail: null,
    gaps: ["log-tail: inventory only, no content surface yet (spec triage-service)"] };
}

export async function triageDoctor(opts = {}) {
  const box = await triageBox(opts);
  const flags = [];
  for (const [name, h] of Object.entries(box.hosts || {})) {
    if (!h.ok) flags.push({ kind: "triage-host-unreachable",
      detail: `${name}: ${h.error} (${h.source})` });
    else if (h.units_failed?.length)
      flags.push({ kind: "triage-units-failed",
        detail: `${name}: ${h.units_failed.join(", ")}` });
    else if (h.disk_free_ratio != null && h.disk_free_ratio < 0.15)
      flags.push({ kind: "triage-disk-low",
        detail: `${name}: disk free ratio ${h.disk_free_ratio}` });
  }
  return { cmd: "doctor", ok: flags.length === 0, flags,
    hosts: box.hosts, gaps: TRIAGE_GAPS };
}

export async function triageCli(args, opts = {}) {
  const cmd = args[0] || "box";
  const hi = args.indexOf("--host");
  if (hi >= 0) opts = { ...opts, host: args[hi + 1] };
  if (cmd === "box") return triageBox(opts);
  if (cmd === "services") return triageServices(opts);
  if (cmd === "logs") return triageLogs(args[1], opts);
  if (cmd === "doctor") return triageDoctor(opts);
  return { cmd, ok: false, error: `usage: ${TRIAGE_USAGE}` };
}

const gb = (kb) => kb == null ? "?" : (kb / 1048576).toFixed(2) + "g";

export function formatTriage(out) {
  if (out.error && !out.hosts) return out.error;
  const lines = [`casu triage ${out.cmd}`];
  for (const h of Object.values(out.hosts || {})) {
    if (!h.ok) { lines.push(`  ▲ ${h.host}: ${h.error} (${h.source})`); continue; }
    if (out.cmd === "box" || out.cmd === "doctor")
      lines.push(`  ● ${h.host} load/core ${h.load_per_core} · mem avail ${gb(h.mem_available_kb)}/${gb(h.mem_total_kb)} · swap used ${h.swap?.swap_used_kb != null ? gb(h.swap.swap_used_kb) : "?"} · disk free ${h.disk_free_ratio != null ? Math.round(h.disk_free_ratio * 100) + "%" : "?"} · units ${h.units_running} running, ${(h.units_failed || []).length} failed${h.units_failed?.length ? " ▲ " + h.units_failed.join(", ") : ""} · age ${h.age_seconds}s`);
    else if (out.cmd === "services")
      lines.push(`  ${h.failed.length ? "▲" : "●"} ${h.host} ${h.running_count} running, ${h.failed.length} failed${h.failed.length ? ": " + h.failed.join(", ") : ""}`);
    else if (out.cmd === "logs") {
      lines.push(`  ● ${h.host} ${h.matches.length} log file(s) matching ${out.unit}`);
      for (const m of h.matches)
        lines.push(`    ${m.project}/${m.file} ${m.bytes}b ${m.mtime}`);
    }
  }
  for (const f of out.flags || []) lines.push(`  ▲ ${f.kind}: ${f.detail}`);
  if (out.cmd === "doctor" && !out.flags?.length)
    lines.push("  ● no triage debt");
  for (const g of out.gaps || []) lines.push(`  ◆ gap: ${g}`);
  return lines.join("\n");
}
