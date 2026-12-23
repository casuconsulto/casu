import { test, expect } from "bun:test";
import { MCP } from "../src/connector.js";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
const root = join(dirname(new URL(import.meta.url).pathname), "..");
test("mcp.json declares endpoint/auth/tools + connector doc", () => {
  expect(MCP.endpoint).toContain("https://");
  expect(MCP.auth).toBeTruthy();
  expect(MCP.tools.length).toBeGreaterThan(0);
  expect(existsSync(join(root, "CONNECTOR.md"))).toBe(true);
});
test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("mcp-connector");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
