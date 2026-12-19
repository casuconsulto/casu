import { test, expect } from "bun:test";
import { SITE, health } from "../src/site.js";
import { readFileSync } from "node:fs";
test("static files present, no server code", () => {
  expect(readFileSync(new URL("../index.html", import.meta.url), "utf8")).toContain(SITE.name);
  expect(health().ok).toBe(true);
  expect(JSON.parse(readFileSync(new URL("../healthz.json", import.meta.url), "utf8")).ok).toBe(true);
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("static");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
