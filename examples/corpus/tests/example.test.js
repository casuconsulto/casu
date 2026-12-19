import { test, expect } from "bun:test";
import { loadRecords, validateRecord } from "../src/corpus.js";
test("corpus records parse and validate", () => {
  const records = loadRecords();
  expect(records.length).toBe(2);
  for (const r of records) expect(validateRecord(r)).toEqual([]);
  expect(validateRecord({}).length).toBe(2);
});

test("manifest + plug-in signature declare type", async () => {
  const manifest = JSON.parse((await import("node:fs")).readFileSync(new URL("../casu.json", import.meta.url), "utf8"));
  const plugin = (await import("../casu-plugin.js")).default;
  expect(manifest.type).toBe("corpus");
  expect(plugin.type).toBe(manifest.type);
  expect(manifest.canonical_host).toBeNull();
});
