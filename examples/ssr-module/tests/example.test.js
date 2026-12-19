import { test, expect } from "bun:test";
import { render } from "../module.js";
test("ssr render fills template from data", () => {
  const html = render();
  expect(html).toContain("casu-example-ssr-module");
  expect(html).not.toContain("{{title}}");
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("ssr-module");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
