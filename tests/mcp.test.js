import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enumerateMcp, classifyConnector, moduleTools,
  mcpDoctor } from "../src/mcp.js";
import { inferTypeFromSignature, flagProject } from "../src/casu.js";

/** casu mcp (oz 2026-12-23): enumerate sources, doctor probes,
 * mcp-connector type signature + flags. fetch faked. */
function fixture() {
  const ws = mkdtempSync(join(tmpdir(), "casu-mcp-"));
  mkdirSync(join(ws, "casu-mcp/casu_mcp/modules"), { recursive: true });
  writeFileSync(join(ws, "casu-mcp/casu_mcp/modules/thing.py"),
    "async def thing_list(): pass\nasync def _helper(): pass\n" +
    "async def thing_get(): pass\n");
  mkdirSync(join(ws, "custom-connectors/custom.suno"), { recursive: true });
  writeFileSync(join(ws, "custom-connectors/custom.suno/CONNECTOR.md"),
    "# Suno\nconnects through its hosted MCP server at " +
    "`https://api.suno.com/mcp`. oauth2_code credential.\n");
  mkdirSync(join(ws, "custom-connectors/custom.gemini"), { recursive: true });
  writeFileSync(join(ws, "custom-connectors/custom.gemini/CONNECTOR.md"),
    "# Gemini\nREST api, api_key credential.\n");
  return ws;
}

describe("casu mcp", () => {
  test("enumerate modules + connectors classified", () => {
    const sources = enumerateMcp({ workspace: fixture() });
    const mod = sources.find((s) => s.kind === "casu-mcp-module");
    expect(mod.name).toBe("thing");
    expect(mod.tools).toBe(2);
    expect(mod.endpoint).toBe("https://mcp.casuconsulto.click/thing");
    expect(sources.find((s) => s.name === "custom.suno").kind)
      .toBe("hosted-mcp");
    expect(sources.find((s) => s.name === "custom.gemini").kind)
      .toBe("api-connector");
    expect(classifyConnector("x", "shared MCP server")).toBe("mcp-client");
    expect(moduleTools("async def a_b(): pass")).toEqual(["a_b"]);
  });
  test("doctor: healthz match + unauth 401 clean; drift flagged", async () => {
    const ws = fixture();
    const okFetch = async (url) => url.endsWith("/healthz")
      ? { status: 200, json: async () => ({ properties: ["thing"] }) }
      : { status: 401, json: async () => ({}) };
    const clean = await mcpDoctor({ workspace: ws, fetch: okFetch });
    expect(clean.ok).toBe(true);
    const driftFetch = async (url) => url.endsWith("/healthz")
      ? { status: 200, json: async () => ({ properties: ["other"] }) }
      : { status: 200, json: async () => ({}) };
    const drift = await mcpDoctor({ workspace: ws, fetch: driftFetch });
    const kinds = drift.flags.map((f) => f.kind);
    expect(kinds).toContain("mcp-module-not-live");
    expect(kinds).toContain("mcp-live-not-in-repo");
    expect(kinds).toContain("mcp-unauth-not-401");
  });
  test("mcp-connector signature + doctor flags", () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-mcptype-"));
    writeFileSync(join(dir, "mcp.json"), JSON.stringify(
      { endpoint: "https://mcp.example.invalid/x", auth: "oauth2",
        tools: ["x_list"] }));
    writeFileSync(join(dir, "CONNECTOR.md"), "# x\n");
    expect(inferTypeFromSignature(dir)).toBe("mcp-connector");
    const good = flagProject("x", { source_dir: dir, type: "mcp-connector" },
      { git: false, discordFeeds: { registry: new Set(), misc: new Set() },
        embed: false, readmeFreshness: false, readmeLint: false });
    expect(good.filter((f) => f.kind.startsWith("mcp-"))).toEqual([]);
    writeFileSync(join(dir, "mcp.json"), "{}");
    const bad = flagProject("x", { source_dir: dir, type: "mcp-connector" },
      { git: false, discordFeeds: { registry: new Set(), misc: new Set() },
        embed: false, readmeFreshness: false, readmeLint: false });
    const kinds = bad.map((f) => f.kind);
    expect(kinds).toContain("mcp-endpoint-undeclared");
    expect(kinds).toContain("mcp-auth-undeclared");
    expect(kinds).toContain("mcp-tools-undocumented");
  });
});

import { scanMcp, dismissCandidate, inferInterfaces }
  from "../src/mcp-scan.js";
import { doctor } from "../src/casu.js";
import { doctorProblems } from "../src/problems.js";
import { scaffold } from "../src/scaffold.js";

/** casu mcp scan advisory (oz 2026-12-23): declared >
 * inferred > usage, covered never flags, dismissal holds
 * until evidence changes, doctor/problems advisory only. */
function scanFixture() {
  const ws = fixture(); // casu-mcp module "thing" = covered
  const mk = (name, files) => {
    const dir = join(ws, name);
    mkdirSync(dir, { recursive: true });
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      writeFileSync(join(dir, f), text);
    }
    return dir;
  };
  const api = mk("api-thing", { "src/service.js":
    "app.get('/api/items'); app.post('/api/items');\n" });
  const declared = mk("declared-thing", { "casu.json": JSON.stringify(
    { interfaces: [{ kind: "http-api" }],
      mcp: { status: "none", endpoint: null } }) });
  const plain = mk("plain-thing", { "index.html": "<p>hi</p>" });
  const thing = mk("thing", { "src/service.js":
    "app.get('/api/x'); app.get('/api/y');\n" });
  const auditPath = join(ws, "audit.jsonl");
  writeFileSync(auditPath, Array.from({ length: 3 }, () =>
    JSON.stringify({ verb: "deploy", project: "api-thing" }))
    .join("\n") + "\n");
  const registry = { path: "fixture", meta: {}, projects: {
    "api-thing": { source_dir: api },
    "declared-thing": { source_dir: declared },
    "plain-thing": { source_dir: plain },
    thing: { source_dir: thing },
    "api-thing-preview": { source_dir: api },
  } };
  const opts = { workspace: ws, auditPath,
    dismissalsPath: join(ws, "dismissals.json"),
    cachePath: join(ws, "cache.json") };
  return { ws, registry, opts, api };
}

describe("casu mcp scan", () => {
  test("declared + inferred flag with evidence; covered/plain don't", () => {
    const { registry, opts } = scanFixture();
    const out = scanMcp(registry, opts);
    const names = out.candidates.map((c) => c.project);
    expect(names).toContain("declared-thing");
    expect(names).toContain("api-thing");
    expect(names).not.toContain("thing"); // covered by module
    expect(names).not.toContain("plain-thing");
    expect(names.filter((n) => n === "api-thing").length).toBe(1);
    const api = out.candidates.find((c) => c.project === "api-thing");
    expect(api.evidence.map((e) => e.layer))
      .toContain("inferred");
    expect(api.evidence.map((e) => e.layer)).toContain("usage");
    const dec = out.candidates
      .find((c) => c.project === "declared-thing");
    expect(dec.evidence[0].layer).toBe("declared");
    expect(out.advisory).toBe(true);
  });
  test("dismissal holds, evidence change re-flags", () => {
    const { registry, opts, api } = scanFixture();
    const dis = dismissCandidate("api-thing", "internal only",
      { ...opts, registry });
    expect(dis.ok).toBe(true);
    let out = scanMcp(registry, opts);
    expect(out.candidates.map((c) => c.project))
      .not.toContain("api-thing");
    expect(out.dismissed.map((c) => c.project))
      .toContain("api-thing");
    // new evidence kind: sqlite store appears
    writeFileSync(join(api, "data.sqlite"), "");
    out = scanMcp(registry, opts);
    const again = out.candidates
      .find((c) => c.project === "api-thing");
    expect(again).toBeTruthy();
    expect(again.previously_dismissed.reason).toBe("internal only");
    expect(dismissCandidate("x", null, { ...opts, registry }).ok)
      .toBe(false);
  });
  test("doctor advisory aggregated; problems dev-band, no blockers", () => {
    const { registry, opts } = scanFixture();
    const r = doctor(registry, { git: false, discordFeeds: null,
      tabula: false, dns: false, spec: false, elicit: false,
      harnessLedger: false, workspace: opts.workspace,
      auditPath: opts.auditPath,
      mcpDismissalsPath: opts.dismissalsPath,
      mcpScanCachePath: opts.cachePath });
    expect(r.debt["mcp-candidate"]).toBe(2);
    expect(r.mcp_scan.flags[0].advisory).toBe(true);
    const probs = doctorProblems(r, registry)
      .filter((p) => p.kind === "mcp-candidate");
    expect(probs.length).toBe(2);
    for (const p of probs) {
      expect(p.band_name).toBe("dev-nag");
      expect(p.fix_workpath).toContain("advisory only");
    }
    const off = doctor(registry, { git: false, discordFeeds: null,
      tabula: false, dns: false, spec: false, elicit: false,
      harnessLedger: false, mcpScan: false });
    expect(off.debt["mcp-candidate"]).toBeUndefined();
  });
  test("infer bounded; scaffold declares interfaces + mcp status", () => {
    const { api } = scanFixture();
    expect(inferInterfaces(api).map((e) => e.kind))
      .toContain("http-api");
    const dir = mkdtempSync(join(tmpdir(), "casu-scaffold-mcp-"));
    const out = scaffold({ type: "service", name: "scan-demo",
      dir: join(dir, "scan-demo") });
    expect(out.ok).toBe(true);
    const casu = JSON.parse(readFileSync(
      join(dir, "scan-demo/casu.json"), "utf8"));
    expect(casu.interfaces).toEqual([{ kind: "http-api" }]);
    expect(casu.mcp).toEqual({ status: "none", endpoint: null });
  });
});
