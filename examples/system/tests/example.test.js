import { test, expect } from "bun:test";
import { evaluate } from "../src/policy.js";
test("system policy allow / owner-only / unknown deny", () => {
  expect(evaluate("deploy-dev").decision).toBe("allow");
  expect(evaluate("flip-canonical").decision).toBe("owner-only");
  expect(evaluate("whatever").decision).toBe("deny");
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("system");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
