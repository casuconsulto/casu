import { test, expect } from "bun:test";
import { APP, compareVersion, updateAvailable } from "../src/app.js";
import channel from "../update.json" with { type: "json" };
test("client/app manifest + update check", () => {
  expect(APP.update_channel).toBe("stable");
  expect(compareVersion("0.2.0", "0.1.0")).toBe(1);
  expect(updateAvailable(channel)).toBe(false);
  expect(updateAvailable({ channel: "stable", latest: "0.2.0" })).toBe(true);
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("client/app");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
