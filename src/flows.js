// casu flows: task-flows management surface (slice 4).
// talks to task-flows scheduler http api; local server ratifies,
// live route is same contract. status names source/scope/freshness
// and distinguishes empty vs unavailable vs partial: unreachable
// scheduler is unavailable, never empty.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const FLOWS_DEFAULT_URL = "https://api.casuconsulto.click/task-flows";

export function flowsClientConfig(env = process.env) {
  if (env.TASK_FLOWS_URL && env.TASK_FLOWS_TOKEN)
    return { url: env.TASK_FLOWS_URL.replace(/\/$/, ""),
      token: env.TASK_FLOWS_TOKEN, source: "env" };
  const jsonFile = env.TASK_FLOWS_CONFIG_FILE ||
    path.join(os.homedir(), ".config", "casu", "task-flows.json");
  try {
    const c = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
    if (c.url && c.token)
      return { url: String(c.url).replace(/\/$/, ""),
        token: String(c.token), source: jsonFile };
  } catch { /* fall through to token file */ }
  const tokenFiles = env.TASK_FLOWS_TOKEN_FILE
    ? [env.TASK_FLOWS_TOKEN_FILE]
    : [path.join(os.homedir(), ".config", "casu", "TASK_FLOWS_TOKEN"),
       path.join(os.homedir(), ".config", "task-flows", "token")];
  for (const tokenFile of tokenFiles) {
    try {
      const token = fs.readFileSync(tokenFile, "utf8").trim();
      if (token)
        return { url: (env.TASK_FLOWS_URL || FLOWS_DEFAULT_URL)
          .replace(/\/$/, ""), token, source: tokenFile };
    } catch { /* try next */ }
  }
  return null;
}

const iso = (t) => new Date(t).toISOString();

function deadlineSecs(unit, byName) {
  let best = null;
  for (const d of unit.depends_on || []) {
    let secs = d.deadline_secs || null;
    if (!secs) {
      const up = byName.get(d.unit);
      const sch = up?.schedule;
      if (sch?.kind === "daily") secs = 86400;
      else if (sch?.kind === "interval") secs = 2 * sch.every_secs;
      else if (sch?.kind === "weekly") secs = 2 * 7 * 86400;
      else secs = 86400;
    }
    best = best === null ? secs : Math.min(best, secs);
  }
  return best;
}

export function enrichStatus(raw, { url, configSource, fetchedAtMs }) {
  const byName = new Map((raw.units || []).map(u => [u.name, u]));
  const eventsByUnit = new Map();
  for (const ev of raw.events || []) {
    if (!eventsByUnit.has(ev.unit)) eventsByUnit.set(ev.unit, []);
    eventsByUnit.get(ev.unit).push(ev);
  }
  const units = (raw.units || []).map(u => {
    const evs = eventsByUnit.get(u.name) || [];
    const dl = deadlineSecs(u, byName);
    return {
      name: u.name, enabled: u.enabled, schedule: u.schedule,
      offset_secs: u.offset_secs, next_due: u.next_due,
      edges: (u.depends_on || []).map(d => ({
        unit: d.unit, mode: d.mode || "watermark",
        requires: d.requires || [],
        on_upstream_failure: d.on_upstream_failure || "block",
        deadline_secs: d.deadline_secs || null })),
      capabilities: {
        required: [...(u.needs || []),
          ...(u.depends_on || []).flatMap(d => d.requires || [])],
        advertised_outputs: u.outputs || {} },
      last_settlement: u.last_settlement || (u.last_sequence
        ? { sequence: u.last_sequence, status: u.last_status } : null),
      consumed: u.consumed || {}, watermarks: u.watermarks || {},
      blocked: u.blocked || [],
      blocked_since: u.blocked_since || null,
      escalation_due: u.blocked_since && dl
        ? iso(Date.parse(u.blocked_since) + dl * 1000) : null,
      deadline_secs: dl,
      retry: u.retry || null,
      expected_duration_secs: u.expected_duration_secs || null,
      lease_ack: evs.map(ev => ({ event: ev.id, status: ev.status,
        reason: ev.reason, attempts: ev.attempts,
        blocked_no_advertiser: !!ev.blocked_no_advertiser,
        lease: ev.lease, ack: ev.ack })),
      errors: u.errors || [],
    };
  });
  const partial = units.some(u => u.errors.length ||
    u.lease_ack.some(e => e.blocked_no_advertiser));
  return {
    ok: true,
    state: units.length === 0 ? "empty" : partial ? "partial" : "ok",
    source: { url, config_source: configSource,
      service: raw.service || "task-flows-scheduler" },
    scope: "all units, edges, events, subscribers",
    freshness: { fetched_at: iso(fetchedAtMs),
      scheduler_at: raw.at || null,
      age_ms: raw.at ? fetchedAtMs - Date.parse(raw.at) : null },
    counts: raw.counts || { units: units.length },
    next_deadline: raw.next_deadline || null,
    units,
    subscribers: raw.subscribers || [],
    duplicates: raw.duplicates || [],
  };
}

function unavailable(reason, cfg) {
  return { ok: false, state: "unavailable", error: reason,
    source: { url: cfg?.url || null,
      config_source: cfg?.source || null },
    scope: "all units, edges, events, subscribers",
    freshness: { fetched_at: iso(Date.now()), scheduler_at: null,
      age_ms: null },
    units: [] };
}

async function api(cfg, fetchImpl, route, opts = {}) {
  const res = await fetchImpl(`${cfg.url}${route}`, {
    ...opts,
    headers: { authorization: `Bearer ${cfg.token}`,
      "content-type": "application/json", ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

// client-side pre-validation: payload trust refused before the
// wire; server remains authority for cycle/capability negotiation.
export function validateDefine(unit) {
  if (!unit || typeof unit !== "object" || Array.isArray(unit))
    return "unit must be an object";
  if (!unit.name || !/^[a-z0-9][a-z0-9-]*$/.test(unit.name))
    return "unit name slug required";
  for (const k of ["command", "shell", "script", "run", "exec", "argv"])
    if (k in unit)
      return `unit declaration must not carry ${k}: registered unit + validated args only`;
  for (const d of unit.depends_on || []) {
    const dep = typeof d === "string" ? { unit: d } : d;
    if (!dep.unit) return "depends_on entry needs unit";
    if (dep.unit === unit.name) return "self-dependency refused";
    for (const cap of dep.requires || [])
      if (!/^[\w.-]+@\d+$/.test(cap))
        return `capability requirement must be name@version: ${cap}`;
  }
  for (const cap of Object.keys(unit.outputs || {}))
    if (!/^[\w.-]+@\d+$/.test(cap))
      return `output capability must be name@version: ${cap}`;
  return null;
}

function parseDefineArgs(args) {
  const flag = (n) => { const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : null; };
  const file = flag("--file");
  if (file) return JSON.parse(fs.readFileSync(file, "utf8"));
  const unit = { name: flag("--name") };
  const needs = flag("--needs");
  if (needs) unit.needs = needs.split(",").filter(Boolean);
  const dep = flag("--depends-on");
  if (dep) {
    const [u, caps] = dep.split(":");
    unit.depends_on = [{ unit: u,
      requires: caps ? caps.split(",").filter(Boolean) : [] }];
  }
  const interval = flag("--schedule-interval");
  if (interval) unit.schedule = { kind: "interval",
    every_secs: Number(interval) };
  const daily = flag("--schedule-daily");
  if (daily) unit.schedule = { kind: "daily", time: daily };
  const expected = flag("--expected-duration");
  if (expected) unit.expected_duration_secs = Number(expected);
  const outputs = flag("--outputs");
  if (outputs) unit.outputs = Object.fromEntries(
    outputs.split(",").filter(Boolean).map(c => [c, { type: "string" }]));
  return unit;
}

export async function flowsRun({ arg, args }, opts = {}) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetchImpl || fetch;
  const sub = arg || "list";
  const cfg = flowsClientConfig(env);
  if (!cfg) return unavailable(
    "task-flows client unconfigured: TASK_FLOWS_URL + TASK_FLOWS_TOKEN, "
    + "~/.config/casu/task-flows.json, or ~/.config/casu/TASK_FLOWS_TOKEN required",
    null);
  try {
    if (sub === "list" || sub === "status") {
      const r = await api(cfg, fetchImpl, "/status");
      if (r.status !== 200 || !r.body)
        return unavailable(`scheduler status ${r.status}: ${r.body?.error || "no body"}`, cfg);
      return enrichStatus(r.body, { url: cfg.url,
        configSource: cfg.source, fetchedAtMs: Date.now() });
    }
    if (sub === "show") {
      const name = args[2];
      if (!name) return { ok: false, error: "usage: casu flows show <unit>" };
      const r = await api(cfg, fetchImpl, `/units/${encodeURIComponent(name)}`);
      if (r.status === 404)
        return { ok: false, state: "empty",
          error: `unknown unit: ${name}`,
          source: { url: cfg.url, config_source: cfg.source } };
      if (r.status !== 200 || !r.body)
        return unavailable(`scheduler show ${r.status}: ${r.body?.error || "no body"}`, cfg);
      return { ok: true, state: "ok",
        source: { url: cfg.url, config_source: cfg.source },
        scope: `unit ${name}: declaration, state, settlements, events`,
        freshness: { fetched_at: iso(Date.now()),
          scheduler_at: r.body.at || null },
        ...r.body };
    }
    if (sub === "define" || sub === "add") {
      let unit;
      try { unit = parseDefineArgs(args); }
      catch (e) { return { ok: false, state: "rejected",
        error: `define input unreadable: ${e.message}` }; }
      const err = validateDefine(unit);
      if (err) return { ok: false, state: "rejected", error: err,
        unit: unit?.name || null };
      const r = await api(cfg, fetchImpl, "/units", {
        method: "POST", body: JSON.stringify({ unit }) });
      if (r.status !== 200)
        return { ok: false, state: "rejected",
          error: r.body?.error || `scheduler define ${r.status}`,
          unit: unit.name,
          source: { url: cfg.url, config_source: cfg.source } };
      return { ok: true, state: "defined", unit: unit.name,
        offset_secs: r.body.offset_secs,
        source: { url: cfg.url, config_source: cfg.source } };
    }
    return { ok: false,
      error: "usage: casu flows list|status|show <unit>|define --file <unit.json>|define --name <slug> [--needs a,b] [--depends-on unit:cap@1] [--schedule-interval secs|--schedule-daily HH:MM] [--outputs cap@1] [--expected-duration secs]" };
  } catch (e) {
    return unavailable(`scheduler unreachable: ${e.message}`, cfg);
  }
}

// doctor findings over a raw scheduler status document (slice 5):
// wedged = progress counter not advancing / last tick old, never
// health-green alone. mirrors wake-trigger task-flows/doctor.mjs.
export function flowsDoctorFindings(status, { nowMs = Date.now(),
  wedgeSecs = 180, unackedSecs = 3600, staleSecs = 300 } = {}) {
  if (!status || status.ok === false)
    return [{ check: "scheduler-unavailable",
      detail: status?.error || "no status document" }];
  const findings = [];
  const prog = status.progress || {};
  if (prog.last_tick_at &&
      nowMs - Date.parse(prog.last_tick_at) > wedgeSecs * 1000)
    findings.push({ check: "scheduler-wedged",
      detail: `last tick ${prog.last_tick_at}`, ticks: prog.ticks });
  if (status.next_deadline &&
      Date.parse(status.next_deadline) < nowMs - wedgeSecs * 1000)
    findings.push({ check: "scheduler-wedged",
      detail: `next_deadline ${status.next_deadline} in the past` });
  for (const u of status.units || []) {
    if (!u.enabled || !u.blocked?.length || !u.blocked_since) continue;
    const dl = Math.min(...u.blocked.map(b => b.deadline_secs || 86400));
    if ((nowMs - Date.parse(u.blocked_since)) / 1000 > dl)
      findings.push({ check: "blocked-past-deadline", unit: u.name,
        blocked_since: u.blocked_since, deadline_secs: dl });
  }
  for (const ev of status.events || []) {
    if (ev.status !== "queued" && ev.status !== "leased") continue;
    const age = (nowMs - Date.parse(ev.created_at)) / 1000;
    if (age > unackedSecs)
      findings.push({ check: "unacked-events-aging", unit: ev.unit,
        event: ev.id, age_secs: Math.round(age) });
  }
  for (const sub of status.subscribers || []) {
    if (!sub.last_seen) continue;
    const age = (nowMs - Date.parse(sub.last_seen)) / 1000;
    if (age > staleSecs)
      findings.push({ check: "subscriber-stale",
        subscriber: sub.id, age_secs: Math.round(age) });
  }
  return findings;
}

export async function flowsDoctor(env = process.env, fetchImpl = fetch) {
  const cfg = flowsClientConfig(env);
  if (!cfg) return { findings: [{ check: "scheduler-unavailable",
    detail: "task-flows client unconfigured" }], degraded: true };
  try {
    const r = await api(cfg, fetchImpl, "/status");
    if (r.status !== 200 || !r.body)
      return { findings: [{ check: "scheduler-unavailable",
        detail: `status ${r.status}` }], degraded: true };
    const findings = flowsDoctorFindings(r.body);
    return { findings, degraded: findings.length > 0,
      progress: r.body.progress || null, counts: r.body.counts };
  } catch (e) {
    return { findings: [{ check: "scheduler-unavailable",
      detail: String(e.message || e) }], degraded: true };
  }
}
