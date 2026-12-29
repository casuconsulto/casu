/**
 * casu dashboard-grammar: read surface over the canonical dashboard
 * grammar (dashboard.casuconsulto.click since 2026-12-29; preview
 * demo via CASU_DASHBOARD_GRAMMAR_URL override).
 * health/doctor are public probes; list-components/diagnostics ride
 * a wiring token (env CASU_DASHBOARD_GRAMMAR_TOKEN or
 * ~/.config/dashboard-grammar/wiring-token, never printed) through
 * the instance mcp endpoint, own instance only.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const DASHBOARD_GRAMMAR_USAGE =
  "casu dashboard-grammar health|doctor|list-components|diagnostics [--json] (canonical read surface; list/diagnostics need wiring token)";
export const DEFAULT_DASHBOARD_GRAMMAR_URL =
  "https://dashboard.casuconsulto.click";

export function dashboardGrammarBase(opts = {}) {
  return (opts.base || process.env.CASU_DASHBOARD_GRAMMAR_URL ||
    DEFAULT_DASHBOARD_GRAMMAR_URL).replace(/\/$/, "");
}

export function dashboardGrammarToken(opts = {}) {
  if (opts.token !== undefined) return opts.token;
  if (process.env.CASU_DASHBOARD_GRAMMAR_TOKEN) return process.env.CASU_DASHBOARD_GRAMMAR_TOKEN;
  const p = opts.tokenPath || join(homedir(), ".config", "dashboard-grammar", "wiring-token");
  if (existsSync(p)) {
    const t = readFileSync(p, "utf8").trim();
    if (t) return t;
  }
  return null;
}

async function probe(opts, path, init = {}) {
  const f = opts.fetch || fetch;
  try {
    const r = await f(`${dashboardGrammarBase(opts)}${path}`, {
      ...init, signal: AbortSignal.timeout(10000) });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* html */ }
    return { path, status: r.status, ok: r.ok, data, text };
  } catch (e) {
    return { path, status: 0, ok: false, data: null, text: "", error: e.message };
  }
}

async function mcpCall(opts, name) {
  const token = dashboardGrammarToken(opts);
  if (!token) return { ok: false, error: "wiring token missing: CASU_DASHBOARD_GRAMMAR_TOKEN or ~/.config/dashboard-grammar/wiring-token" };
  const res = await probe(opts, "/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name, arguments: {} } }),
  });
  if (!res.ok) return { ok: false, error: `mcp ${name} -> ${res.status}` };
  if (res.data?.error) return { ok: false, error: res.data.error.message };
  const result = res.data?.result;
  if (result?.isError) return { ok: false, error: result.content?.[0]?.text || "mcp tool error" };
  return { ok: true, result: result?.structuredContent ?? null };
}

export async function dashboardGrammarCli(args = [], opts = {}) {
  const cmd = args[0] || "health";
  const base = dashboardGrammarBase(opts);
  if (cmd === "health") {
    const healthz = await probe(opts, "/healthz");
    return { cmd, ok: healthz.ok && healthz.data?.ok === true, base,
      health: healthz.data, status: healthz.status, error: healthz.error || null };
  }
  if (cmd === "doctor") {
    const [healthz, login, og, view, me] = await Promise.all([
      probe(opts, "/healthz"), probe(opts, "/login"), probe(opts, "/og.png"),
      probe(opts, "/view/demo"), probe(opts, "/api/me"),
    ]);
    const checks = [
      { name: "healthz ok", ok: healthz.ok && healthz.data?.service === "dashboard-grammar" },
      { name: "login page + og identity", ok: login.ok && login.text.includes("og:image") && login.text.includes("use passkey") },
      { name: "og.png served", ok: og.ok },
      { name: "demo public view off (404)", ok: view.status === 404 },
      { name: "api requires login/token", ok: me.status === 401 },
    ];
    const flags = checks.filter((c) => !c.ok).map((c) => `▲ ${c.name}`);
    return { cmd, ok: flags.length === 0, base, checks, flags,
      instances: healthz.data?.instances ?? null };
  }
  if (cmd === "list-components") {
    const out = await mcpCall(opts, "list_components");
    if (!out.ok) return { cmd, ok: false, base, error: out.error };
    const components = (out.result.components || []).map((c) =>
      ({ id: c.id, source: c.source || "global", dataShape: c.dataShape }));
    return { cmd, ok: true, base, count: components.length, components,
      overlay: (out.result.overlay || []).map((o) => o.id) };
  }
  if (cmd === "diagnostics") {
    const out = await mcpCall(opts, "diagnostics");
    if (!out.ok) return { cmd, ok: false, base, error: out.error };
    return { cmd, ok: true, base, diagnostics: out.result };
  }
  return { cmd, ok: false, base, error: `unknown command ${cmd} (health|doctor|list-components|diagnostics)` };
}

export function formatDashboardGrammar(out) {
  if (out.cmd === "health")
    return `${out.ok ? "●" : "▲"} dashboard-grammar ${out.base} health=${JSON.stringify(out.health)}${out.error ? " " + out.error : ""}`;
  if (out.cmd === "doctor")
    return [`${out.ok ? "●" : "▲"} dashboard-grammar doctor ${out.base} instances=${out.instances}`,
      ...out.checks.map((c) => `  ${c.ok ? "●" : "▲"} ${c.name}`)].join("\n");
  if (out.cmd === "list-components" && out.ok)
    return [`● ${out.count} components (overlay: ${out.overlay.join(", ") || "none"})`,
      ...out.components.map((c) => `  ▸ ${c.id} (${c.source}, ${c.dataShape})`)].join("\n");
  return JSON.stringify(out, null, 2);
}
