/**
 * casu go (kb go). born-visible stub for the link minifier:
 * list reads config presence only, doctor is the live probe.
 * creation/management is oz-only in the service; the agent
 * token is create-only (no list/edit/disable/delete), so no
 * casu verb lists links and the token never rides a read.
 * create/disable are declared debt until wired through the
 * create-only token / oz session respectively.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const GO_USAGE =
  "casu go list|doctor [--json] (kb go; create/disable declared debt)";
/** preview until oz flips canonical; CASU_GO_URL overrides. */
export const DEFAULT_GO_URL = "https://go.preview.casuconsulto.click";
export const GO_CANONICAL_URL = "https://go.casuconsulto.click";

export function goBase(opts = {}) {
  return (opts.base || process.env.CASU_GO_URL ||
    process.env.GO_URL || DEFAULT_GO_URL).replace(/\/$/, "");
}

export function goTokenPath(opts = {}) {
  return opts.tokenPath ||
    join(homedir(), ".config", "go", "agent-token");
}

/** presence only for callers that print; value stays local. */
export function goToken(opts = {}) {
  if (opts.token !== undefined) return opts.token;
  if (process.env.CASU_GO_TOKEN) return process.env.CASU_GO_TOKEN;
  const p = goTokenPath(opts);
  if (existsSync(p)) {
    const t = readFileSync(p, "utf8").trim();
    if (t) return t;
  }
  return null;
}

/** config presence, sync-cheap, no network, no secret values. */
export function goConfig(opts = {}) {
  const token = goToken(opts);
  return {
    base: goBase(opts),
    canonical: GO_CANONICAL_URL,
    token_present: !!token,
    token_source: opts.token !== undefined && opts.token ? "opts"
      : process.env.CASU_GO_TOKEN ? "CASU_GO_TOKEN"
      : token ? "~/.config/go/agent-token" : null,
    url_source: opts.base ? "opts"
      : process.env.CASU_GO_URL ? "CASU_GO_URL"
      : process.env.GO_URL ? "GO_URL" : "default (preview)",
  };
}

/** doctor debt, sync-cheap: token presence only, no network.
 * live probe is `casu go doctor`. registry env wiring for the
 * infra tenant is checked in casu.js beside elicit/vault. */
export function goDebt(opts = {}) {
  const flags = [];
  if (!goToken(opts))
    flags.push({ kind: "go-token-missing",
      detail: "no CASU_GO_TOKEN / ~/.config/go/agent-token on this host" });
  return { flags };
}

async function getJson(url, fetchImpl) {
  const f = fetchImpl || fetch;
  const r = await f(url, { signal: AbortSignal.timeout(8000) });
  let body = null;
  try { body = await r.json(); } catch { /* named by status */ }
  return { status: r.status, body };
}

/** live probe: healthz + auth status, both unauthenticated.
 * the create-only agent token is never sent on a read. */
export async function goProbe(opts = {}) {
  const cfg = goConfig(opts);
  const out = { base: cfg.base, token_present: cfg.token_present,
    health: null, auth: null, errors: [] };
  try {
    const h = await getJson(`${cfg.base}/healthz`, opts.fetch);
    if (h.status === 200 && h.body?.ok) out.health = h.body;
    else out.errors.push(`healthz_http_${h.status}`);
  } catch { out.errors.push("healthz_unreachable"); }
  try {
    const a = await getJson(`${cfg.base}/api/auth`, opts.fetch);
    if (a.status === 200 && a.body &&
        typeof a.body.configured === "boolean") out.auth = a.body;
    else out.errors.push(`auth_http_${a.status}`);
  } catch { out.errors.push("auth_unreachable"); }
  return out;
}

export function goDoctorFrom(probe) {
  const flags = [];
  if (!probe.health)
    flags.push({ kind: "go-unreachable",
      detail: `${probe.base}/healthz not ok (${probe.errors.join(", ") || "unknown"})` });
  else if (!probe.health.auth_configured)
    flags.push({ kind: "go-auth-unconfigured",
      detail: "healthz reports auth_configured false; management fails closed" });
  const enrolled = probe.auth?.enrolled_by_rp || null;
  const enrolledTotal = enrolled
    ? Object.values(enrolled).reduce((n, v) => n + (Number(v) || 0), 0)
    : null;
  if (probe.health?.auth_configured && enrolledTotal === 0)
    flags.push({ kind: "go-auth-unenrolled",
      detail: "no passkey enrolled on any rp; oz enrolls from an authenticated session, per surface" });
  if (!probe.token_present)
    flags.push({ kind: "go-token-missing",
      detail: "no CASU_GO_TOKEN / ~/.config/go/agent-token; create path unchecked" });
  return { ok: flags.length === 0, base: probe.base,
    health: probe.health
      ? { ok: !!probe.health.ok, service: probe.health.service || null,
          auth_configured: !!probe.health.auth_configured }
      : null,
    auth_configured: probe.auth?.configured ?? null,
    enrolled_by_rp: enrolled, enrolled_total: enrolledTotal,
    token_present: probe.token_present, flags };
}

export async function goCli(args, opts = {}) {
  const cmd = args[0] || "doctor";
  if (cmd === "list") {
    // stub: config presence only. links are oz-session only in
    // the service and the agent token is create-only, so there
    // is no link list to read here; never invent one.
    const cfg = goConfig(opts);
    const flags = goDebt(opts).flags;
    return { cmd, ok: flags.length === 0, ...cfg, links: null,
      debt: ["go-create-unwired", "go-disable-unwired",
        "go-list-session-only"], flags };
  }
  if (cmd === "doctor") {
    const probe = await goProbe(opts);
    return { cmd, ...goDoctorFrom(probe) };
  }
  if (cmd === "create" || cmd === "disable")
    return { cmd, ok: false,
      error: `go ${cmd} is declared debt, not wired yet (kb go): ` +
        (cmd === "create"
          ? "create lands through the create-only agent token"
          : "disable is oz-session only in the service") };
  return { cmd, ok: false, error: `usage: ${GO_USAGE}` };
}

export function formatGo(out) {
  if (out.error) return out.error;
  const lines = [`casu go ${out.cmd}: ${out.base}`];
  if (out.cmd === "list") {
    lines.push(`  ${out.token_present ? "●" : "▲"} agent token ${out.token_present ? `present (${out.token_source})` : "missing"}`);
    lines.push(`  ◆ links: not listable from casu (oz-session only; agent token create-only)`);
    lines.push(`  ◆ declared debt: ${out.debt.join(", ")}`);
  } else {
    if (out.health)
      lines.push(`  ● healthz ok · service ${out.health.service || "?"} · auth ${out.health.auth_configured ? "configured" : "▲ unconfigured"}`);
    lines.push(`  passkeys enrolled: ${out.enrolled_total ?? "?"}${out.enrolled_by_rp ? ` ${JSON.stringify(out.enrolled_by_rp)}` : ""}`);
    lines.push(`  ${out.token_present ? "●" : "▲"} agent token ${out.token_present ? "present" : "missing"}`);
  }
  for (const f of out.flags || []) lines.push(`  ▲ ${f.kind}: ${f.detail}`);
  if (out.cmd === "doctor" && !(out.flags || []).length)
    lines.push("  ● no go debt");
  return lines.join("\n");
}
