/**
 * casu go (kb go). link minifier verbs over the api surface
 * (api.casuconsulto.click/go): create + list ride the agent
 * token (scope: create + list-redacted), doctor is the live
 * probe. list rows are redacted server-side — codes, both
 * short urls, state, clicks, never a target — and this client
 * drops any url/target field again before returning, so a
 * service regression cannot print one here. inspect/edit/
 * disable/delete stay oz-session only; disable is declared
 * debt, not a verb.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const GO_USAGE =
  "casu go create <url> [--slug S] [--expires-at UNIX] | list [q] | doctor [--json] (kb go; list redacted, disable oz-session)";
/** api surface since oz's flip dec 28 2026; CASU_GO_URL overrides.
 * resolve/canonical host is GO_CANONICAL_URL, never the api host. */
export const DEFAULT_GO_URL = "https://api.casuconsulto.click/go";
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
      : process.env.GO_URL ? "GO_URL" : "default (api surface)",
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
 * the agent token is not sent on the probe. */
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

/** create through the api surface with the agent token.
 * returns the redacted link view (both short urls, go host,
 * no target read back). */
export async function goCreate(url, opts = {}) {
  const token = goToken(opts);
  if (!token)
    return { cmd: "create", ok: false,
      error: "go-token-missing: no CASU_GO_TOKEN / ~/.config/go/agent-token" };
  if (!url)
    return { cmd: "create", ok: false, error: `usage: ${GO_USAGE}` };
  const base = goBase(opts);
  const body = { url };
  if (opts.slug) body.slug = opts.slug;
  if (opts.expiresAt) body.expires_at = opts.expiresAt;
  const f = opts.fetch || fetch;
  let r, data = null;
  try {
    r = await f(`${base}/links`, { method: "POST",
      headers: { "content-type": "application/json",
        authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000) });
    try { data = await r.json(); } catch { /* named by status */ }
  } catch {
    return { cmd: "create", ok: false, base,
      error: `go api unreachable at ${base}/links` };
  }
  if (r.status !== 201)
    return { cmd: "create", ok: false, base, status: r.status,
      error: data?.error || `create_http_${r.status}` };
  return { cmd: "create", ok: true, base, link: data };
}

/** redacted list through the api surface with the agent token.
 * q matches code/slug server-side, never targets. any url/
 * target field is dropped client-side too (defense in depth). */
export async function goList(opts = {}) {
  const cfg = goConfig(opts);
  const token = goToken(opts);
  if (!token)
    return { cmd: "list", ok: false, ...cfg, links: null,
      flags: goDebt(opts).flags,
      error: "go-token-missing: no CASU_GO_TOKEN / ~/.config/go/agent-token" };
  const q = opts.q ? `?q=${encodeURIComponent(opts.q)}` : "";
  const f = opts.fetch || fetch;
  let r, data = null;
  try {
    r = await f(`${cfg.base}/links${q}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000) });
    try { data = await r.json(); } catch { /* named by status */ }
  } catch {
    return { cmd: "list", ok: false, ...cfg, links: null,
      error: `go api unreachable at ${cfg.base}/links` };
  }
  if (r.status !== 200 || !Array.isArray(data?.links))
    return { cmd: "list", ok: false, ...cfg, links: null,
      status: r.status, error: data?.error || `list_http_${r.status}` };
  const links = data.links.map(({ url, target, ...row }) => row);
  return { cmd: "list", ok: true, ...cfg, links,
    count: links.length, redacted: true,
    debt: ["go-disable-unwired"], flags: [] };
}

export async function goCli(args, opts = {}) {
  const cmd = args[0] || "doctor";
  if (cmd === "list") {
    let q = opts.q || null;
    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--q") q = args[++i];
      else if (!q && !args[i].startsWith("--")) q = args[i];
    }
    return goList({ ...opts, q });
  }
  if (cmd === "doctor") {
    const probe = await goProbe(opts);
    return { cmd, ...goDoctorFrom(probe) };
  }
  if (cmd === "create") {
    let url = null, slug = null, expiresAt = null;
    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--slug") slug = args[++i];
      else if (args[i] === "--expires-at") expiresAt = Number(args[++i]);
      else if (!url) url = args[i];
    }
    return goCreate(url, { ...opts, slug, expiresAt });
  }
  if (cmd === "disable")
    return { cmd, ok: false,
      error: "go disable is not a casu verb (kb go): disable is " +
        "oz-session only in the service; agent scope is create + " +
        "list-redacted" };
  return { cmd, ok: false, error: `usage: ${GO_USAGE}` };
}

export function formatGo(out) {
  if (out.error) return out.error;
  const lines = [`casu go ${out.cmd}: ${out.base}`];
  if (out.cmd === "create" && out.link) {
    lines.push(`  ● ${out.link.slug_url || out.link.id_url}`);
    if (out.link.slug_url) lines.push(`  ◆ id form: ${out.link.id_url}`);
  } else if (out.cmd === "list") {
    lines.push(`  ${out.token_present ? "●" : "▲"} agent token ${out.token_present ? `present (${out.token_source})` : "missing"}`);
    for (const l of out.links || []) {
      const state = l.state || (l.disabled ? "disabled" : "active");
      lines.push(`  ${state === "active" ? "●" : "◆"} ${l.slug_url || l.id_url} · ${state} · ${l.hits ?? 0} hits${l.slug ? ` · id ${l.id_url}` : ""}`);
    }
    lines.push(`  ◆ ${out.count ?? 0} links, targets redacted (agent scope)`);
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
