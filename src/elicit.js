/**
 * casu elicit (kb elicit). standing practice (oz 2026-12-23):
 * new infrastructure gets at least a stub casu module + infra
 * viewer entry, born visible, debt by name. the stub grows
 * verbs by interacting with the elicit api (oz 2026-12-23
 * 00:24): list/doctor/create/results/close/reopen. answers
 * and done are oz's — no respond/done verb ever. mcp tools
 * are for other agents too; casu is almost entirely for
 * tacitus, with an mcp layer exposed as well (casu-mcp /casu).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const ELICIT_USAGE =
  "casu elicit list|doctor|create [--file F|-]|results <id>|close <id>|reopen <id> [--json] (kb elicit)";
export const DEFAULT_ELICIT_URL = "https://elicit.casuconsulto.click";

export function elicitBase(opts = {}) {
  return (opts.base || process.env.CASU_ELICIT_URL ||
    process.env.ELICIT_URL || DEFAULT_ELICIT_URL).replace(/\/$/, "");
}

export function elicitToken(opts = {}) {
  if (opts.token !== undefined) return opts.token;
  if (process.env.CASU_ELICIT_TOKEN) return process.env.CASU_ELICIT_TOKEN;
  for (const p of [join(homedir(), ".config", "elicit", "agent-token"),
                   join(homedir(), ".config", "ratify", "agent-token")]) {
    if (existsSync(p)) {
      const t = readFileSync(p, "utf8").trim();
      if (t) return t;
    }
  }
  return null;
}

async function getJson(url, token, fetchImpl) {
  const f = fetchImpl || fetch;
  const r = await f(url, { headers: token
    ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(8000) });
  let body = null;
  try { body = await r.json(); } catch { /* named by status */ }
  return { status: r.status, body };
}

/** probe healthz + (token permitting) session list. failures are
 * named states, never fabricated sessions. */
export async function elicitProbe(opts = {}) {
  const base = elicitBase(opts);
  const token = elicitToken(opts);
  const out = { base, token_present: !!token, health: null,
    sessions: null, errors: [] };
  try {
    const h = await getJson(`${base}/healthz`, null, opts.fetch);
    if (h.status === 200 && h.body?.ok) out.health = h.body;
    else out.errors.push(`healthz_http_${h.status}`);
  } catch { out.errors.push("healthz_unreachable"); }
  if (!token) {
    out.errors.push("elicit_token_missing");
    return out;
  }
  try {
    const s = await getJson(`${base}/api/sessions`, token, opts.fetch);
    if (s.status === 200 && Array.isArray(s.body?.sessions))
      out.sessions = s.body.sessions;
    else out.errors.push(`sessions_http_${s.status}`);
  } catch { out.errors.push("sessions_unreachable"); }
  return out;
}

export function elicitDoctorFrom(probe) {
  const flags = [];
  if (!probe.health)
    flags.push({ kind: "elicit-unreachable",
      detail: `${probe.base}/healthz not ok (${probe.errors.join(", ") || "unknown"})` });
  else if (!probe.health.auth_configured)
    flags.push({ kind: "elicit-auth-unconfigured",
      detail: "healthz reports auth_configured false; api fails closed" });
  if (!probe.token_present)
    flags.push({ kind: "elicit-token-missing",
      detail: "no CASU_ELICIT_TOKEN / ~/.config/elicit/agent-token; session list unchecked" });
  else if (probe.health && !probe.sessions)
    flags.push({ kind: "elicit-sessions-unreadable",
      detail: `agent api session list failed (${probe.errors.join(", ")})` });
  const open = (probe.sessions || []).filter((s) => s.status === "open");
  return { ok: flags.length === 0, base: probe.base,
    health: probe.health, sessions_total: probe.sessions?.length ?? null,
    sessions_open: probe.sessions ? open.length : null, flags };
}

/** doctor debt, sync-cheap: env/file wiring only, no network.
 * live probe is `casu elicit doctor`. registry env wiring for the
 * infra tenant is checked in casu.js beside harness-ledger. */
export function elicitDebt(opts = {}) {
  const flags = [];
  if (!elicitToken(opts))
    flags.push({ kind: "elicit-token-missing",
      detail: "no CASU_ELICIT_TOKEN / ~/.config/elicit/agent-token on this host" });
  return { flags };
}

const SLUG = /^[a-z0-9][a-z0-9_-]*$/;

/** one agent-api call. token required for everything but
 * healthz; missing token is a named refusal, never a guess. */
export async function elicitApi(method, path, body, opts = {}) {
  const base = elicitBase(opts);
  const token = elicitToken(opts);
  if (!token) return { ok: false, base,
    error: "elicit_token_missing: no CASU_ELICIT_TOKEN / ~/.config/elicit/agent-token" };
  const f = opts.fetch || fetch;
  try {
    const r = await f(base + path, { method,
      headers: { authorization: `Bearer ${token}`,
        "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000) });
    let data = null;
    try { data = await r.json(); } catch { /* named by status */ }
    if (r.status >= 400)
      return { ok: false, base, status: r.status,
        error: data?.error || `http_${r.status}`, data };
    return { ok: true, base, status: r.status, data };
  } catch { return { ok: false, base, error: "elicit_unreachable" }; }
}

export async function elicitCli(args, opts = {}) {
  const cmd = args[0] || "doctor";
  if (cmd === "list") {
    const probe = await elicitProbe(opts);
    return { cmd, base: probe.base, health: probe.health,
      sessions: probe.sessions, errors: probe.errors,
      ok: !!probe.sessions };
  }
  if (cmd === "doctor") {
    const probe = await elicitProbe(opts);
    return { cmd, ...elicitDoctorFrom(probe) };
  }
  if (cmd === "create") {
    // payload passthrough: json file, "-" stdin, or opts.payload
    // (tests). shape is the elicit api's: {title, items, purpose?,
    // created_by?, decision_rule?, id?}. sealed mappings never
    // enter the payload — caller's contract, kb elicit.
    let payload = opts.payload;
    if (payload === undefined) {
      const fi = args.indexOf("--file");
      const src = fi >= 0 ? args[fi + 1] : "-";
      try {
        const text = src === "-"
          ? readFileSync(0, "utf8") : readFileSync(src, "utf8");
        payload = JSON.parse(text);
      } catch (e) {
        return { cmd, ok: false,
          error: `create payload unreadable (${src}): ${e.message}` };
      }
    }
    if (!payload || typeof payload !== "object" ||
        !Array.isArray(payload.items) || !payload.items.length)
      return { cmd, ok: false,
        error: "create payload needs {title, items:[{kind,payload},...]}" };
    const r = await elicitApi("POST", "/api/sessions", payload, opts);
    return { cmd, ...r, session: r.data?.session || r.data || null };
  }
  if (["results", "close", "reopen"].includes(cmd)) {
    const id = args[1];
    if (!id || !SLUG.test(id))
      return { cmd, ok: false, error: `usage: casu elicit ${cmd} <session-id>` };
    const r = cmd === "results"
      ? await elicitApi("GET", `/api/sessions/${id}/results`, undefined, opts)
      : await elicitApi("POST", `/api/sessions/${id}/${cmd}`, {}, opts);
    return { cmd, id, ...r };
  }
  return { cmd, ok: false, error: `usage: ${ELICIT_USAGE}` };
}

export function formatElicit(out) {
  if (out.error) return out.error;
  const lines = [`casu elicit ${out.cmd}: ${out.base}`];
  if (out.health)
    lines.push(`  ● healthz ok · channel ${out.health.channel || "?"} · auth ${out.health.auth_configured ? "configured" : "▲ unconfigured"}`);
  if (out.cmd === "list") {
    if (!out.sessions) lines.push(`  ▲ sessions unavailable (${out.errors.join(", ")})`);
    for (const s of out.sessions || [])
      lines.push(`  ${s.status === "open" ? "●" : "◆"} ${s.id} [${s.status}] ${s.progress?.answered ?? "?"}/${s.progress?.total ?? "?"} ${s.title || ""}`);
  } else if (out.cmd === "create") {
    const s = out.session || {};
    lines.push(out.ok
      ? `  ● created ${s.id || "?"} [${s.status || "?"}] ${s.url || ""}`
      : `  ▲ create failed: ${out.error}`);
  } else if (out.cmd === "results") {
    lines.push(out.ok
      ? `  ${out.id}: ${JSON.stringify(out.data?.counts || out.data?.progress || {})}`
      : `  ▲ results failed: ${out.error}`);
  } else if (out.cmd === "close" || out.cmd === "reopen") {
    lines.push(out.ok ? `  ● ${out.id} ${out.cmd}d`.replace("reopend", "reopened")
      : `  ▲ ${out.cmd} failed: ${out.error}`);
  } else {
    lines.push(`  sessions: ${out.sessions_open ?? "?"} open / ${out.sessions_total ?? "?"} total`);
    for (const f of out.flags) lines.push(`  ▲ ${f.kind}: ${f.detail}`);
    if (!out.flags.length) lines.push("  ● no elicit debt");
  }
  return lines.join("\n");
}
