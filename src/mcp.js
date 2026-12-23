/**
 * casu mcp — enumerate mcp sources (oz 2026-12-23 00:25).
 * mcp tools are for any agent, not tacitus only; casu keeps
 * the inventory: casu-mcp modules/endpoints, custom
 * connectors (mcp client vs plain api), hosted mcp servers.
 * doctor probes health + unauth refusal by name. project
 * type mcp-connector: signature mcp.json + CONNECTOR.md.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const MCP_USAGE = "casu mcp list|doctor|scan|dismiss <project> --reason <text> [--json] (kb mcp)";
export const MCP_BASE = "https://mcp.casuconsulto.click";

const ws = (opts) => opts.workspace || join(homedir(), "workspace");

/** tool names declared in a casu-mcp module file (cheap, static). */
export function moduleTools(text) {
  const names = [];
  const re = /async def ([a-z][a-z0-9_]*)\(/g;
  let m;
  while ((m = re.exec(text))) if (!m[1].startsWith("_")) names.push(m[1]);
  return names;
}

/** classify a custom connector from its doc head. */
export function classifyConnector(name, docHead) {
  const t = docHead.toLowerCase();
  if (/hosted mcp server/.test(t)) return "hosted-mcp";
  if (/shared mcp server|mcp server/.test(t)) return "mcp-client";
  return "api-connector";
}

export function enumerateMcp(opts = {}) {
  const sources = [];
  const modDir = join(ws(opts), "casu-mcp/casu_mcp/modules");
  if (existsSync(modDir)) {
    for (const f of readdirSync(modDir).sort()) {
      if (!f.endsWith(".py") || f.startsWith("_")) continue;
      const name = f.slice(0, -3);
      const tools = moduleTools(readFileSync(join(modDir, f), "utf8"));
      sources.push({ kind: "casu-mcp-module", name,
        endpoint: `${MCP_BASE}/${name}`, auth: "oauth2/bearer",
        tools: tools.length, tool_names: tools });
    }
  }
  const connDir = join(ws(opts), "custom-connectors");
  if (existsSync(connDir)) {
    for (const d of readdirSync(connDir).sort()) {
      const doc = join(connDir, d, "CONNECTOR.md");
      if (!existsSync(doc)) continue;
      const head = readFileSync(doc, "utf8").slice(0, 1200);
      const kind = classifyConnector(d, head);
      const urls = head.match(/https:\/\/[^\s`)]+/g) || [];
      const url = urls.find((u) => /\.ts\.net|\/mcp\b/.test(u))
        || urls[0] || null;
      const helpers = existsSync(join(connDir, d, "bin"))
        ? readdirSync(join(connDir, d, "bin"))
            .filter((x) => x.endsWith(".py")).length : 0;
      sources.push({ kind, name: d, endpoint: url,
        auth: /oauth2/.test(head) ? "oauth2"
          : /api_key|bearer/i.test(head) ? "api-key/bearer" : "none/other",
        helpers, connector_doc: `custom-connectors/${d}/CONNECTOR.md` });
    }
  }
  return sources;
}

/** probe: healthz properties vs modules on disk, unauth 401
 * per casu-mcp endpoint. failures named, never invented. */
export async function mcpDoctor(opts = {}) {
  const sources = enumerateMcp(opts);
  const flags = [];
  const f = opts.fetch || fetch;
  const modules = sources.filter((s) => s.kind === "casu-mcp-module");
  let health = null;
  try {
    const r = await f(`${MCP_BASE}/healthz`,
      { signal: AbortSignal.timeout(8000) });
    if (r.status === 200) health = await r.json();
    else flags.push({ kind: "mcp-healthz-http",
      detail: `healthz ${r.status}` });
  } catch { flags.push({ kind: "mcp-unreachable",
    detail: `${MCP_BASE}/healthz unreachable` }); }
  if (health) {
    const live = new Set(health.properties || []);
    for (const m of modules)
      if (!live.has(m.name)) flags.push({ kind: "mcp-module-not-live",
        detail: `${m.name} in repo, absent from healthz properties` });
    for (const p of live)
      if (!modules.some((m) => m.name === p))
        flags.push({ kind: "mcp-live-not-in-repo",
          detail: `${p} live, no module file in casu-mcp repo` });
    for (const m of modules) {
      try {
        const r = await f(m.endpoint, { method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}", signal: AbortSignal.timeout(8000) });
        m.unauth_status = r.status;
        if (r.status !== 401) flags.push({ kind: "mcp-unauth-not-401",
          detail: `${m.endpoint} unauth POST -> ${r.status}, want 401` });
      } catch { flags.push({ kind: "mcp-endpoint-unreachable",
        detail: m.endpoint }); }
    }
  }
  for (const s of sources)
    if (s.kind !== "api-connector" && !s.endpoint)
      flags.push({ kind: "mcp-endpoint-undeclared",
        detail: `${s.name}: no endpoint url in connector doc head` });
  return { ok: flags.length === 0, health, sources, flags };
}

export async function mcpCli(args, opts = {}) {
  const cmd = args[0] || "list";
  if (cmd === "list") {
    const sources = enumerateMcp(opts);
    return { cmd, ok: true, sources,
      counts: sources.reduce((a, s) =>
        (a[s.kind] = (a[s.kind] || 0) + 1, a), {}) };
  }
  if (cmd === "doctor") return { cmd, ...(await mcpDoctor(opts)) };
  if (cmd === "scan" || cmd === "dismiss") {
    const { scanMcp, dismissCandidate } =
      await import("./mcp-scan.js");
    if (!opts.registry)
      return { cmd, ok: false, error: "mcp scan needs the registry (casu cli passes it)" };
    if (cmd === "scan")
      return { ...scanMcp(opts.registry,
        { ...opts, useCache: args.includes("--cached") }),
        format: undefined };
    const ri = args.indexOf("--reason");
    const reason = ri >= 0 ? args.slice(ri + 1).join(" ") : null;
    return dismissCandidate(args[1], reason, opts);
  }
  return { cmd, ok: false, error: `usage: ${MCP_USAGE}` };
}

export function formatMcp(out) {
  if (out.error) return out.error;
  if (out.cmd === "scan" || out.cmd === "dismiss") {
    if (out.cmd === "dismiss")
      return `casu mcp dismiss: ${out.project} dismissed (${out.reason}); re-flags only if evidence changes`;
    const lines = [`casu mcp scan: ${out.counts.candidates} candidate(s), ` +
      `${out.counts.covered} covered, ${out.counts.dismissed} dismissed ` +
      `of ${out.scanned} scanned (advisory, never blocks)`];
    for (const c of out.candidates) {
      lines.push(`  ◆ ${c.project} score=${c.score}` +
        (c.previously_dismissed
          ? ` (previously dismissed: ${c.previously_dismissed.reason}; evidence changed)` : ""));
      for (const e of c.evidence)
        lines.push(`      [${e.layer}] ${e.kind}: ${e.detail}`);
    }
    for (const d of out.dismissed)
      lines.push(`  ○ ${d.project} dismissed: ${d.dismissal.reason}`);
    return lines.join("\n");
  }
  const lines = [`casu mcp ${out.cmd}:`];
  for (const s of out.sources || [])
    lines.push(`  ${s.kind} ${s.name} ${s.endpoint || ""}` +
      (s.tools !== undefined ? ` tools=${s.tools}` : "") +
      (s.unauth_status ? ` unauth=${s.unauth_status}` : "") +
      ` auth=${s.auth}`);
  for (const f of out.flags || [])
    lines.push(`  ▲ ${f.kind}: ${f.detail}`);
  if (out.cmd === "doctor" && !out.flags?.length)
    lines.push("  ● no mcp debt");
  return lines.join("\n");
}
