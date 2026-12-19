import { test, expect } from "bun:test";
import { AGENT, bootstrap } from "../src/agent.js";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
const root = join(dirname(new URL(import.meta.url).pathname), "..");
test("agent onboarding/kb/tools exist in read order", () => {
  for (const f of bootstrap()) expect(existsSync(join(root, f))).toBe(true);
  expect(AGENT.name).toContain("agent");
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("agent");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
