import { test, expect } from "bun:test";
import { handle } from "../src/service.js";
test("service health + read-only + 404", () => {
  expect(handle("GET", "/healthz").body.ok).toBe(true);
  expect(handle("POST", "/").status).toBe(405);
  expect(handle("GET", "/nope").status).toBe(404);
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("service");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
