import { test, expect } from "bun:test";
import { greet, add } from "../src/lib.js";
import { main } from "../src/cli.js";
test("library import + cli argv", () => {
  expect(greet("oz")).toBe("hello oz");
  expect(add(2, 3)).toBe(5);
  expect(main(["add", "2", "3"])).toBe("5");
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("library/cli");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
