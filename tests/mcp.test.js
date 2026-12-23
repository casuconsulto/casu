import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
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
