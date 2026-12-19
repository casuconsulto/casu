import { test, expect } from "bun:test";
import { validateJob, runJob } from "../src/worker.js";
import job from "../jobs/example-job.json" with { type: "json" };
test("delegate job validates and runs locally as proof", () => {
  expect(validateJob(job)).toEqual([]);
  expect(runJob(job).output.echoed).toBe("hello");
  expect(runJob({}).ok).toBe(false);
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("delegate-backed");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
