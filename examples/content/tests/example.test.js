import { test, expect } from "bun:test";
import { render } from "../src/render.js";
import { readFileSync } from "node:fs";
test("content renders to presented view matching index.html shape", () => {
  const md = readFileSync(new URL("../content/hello.md", import.meta.url), "utf8");
  const html = render(md);
  expect(html).toContain("<h1>hello</h1>");
  expect(readFileSync(new URL("../index.html", import.meta.url), "utf8")).toContain("<h1>hello</h1>");
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("content");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
