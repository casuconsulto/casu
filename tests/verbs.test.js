import { test, expect } from "bun:test";
import { VERBS, VERB_TABLE, verbUsage, main } from "../src/casu.js";

test("verb table: every entry declares name, usage, run; aliases resolve", () => {
  expect(VERBS.length).toBe(76);
  for (const v of VERBS) {
    expect(v.name).toBeTruthy();
    expect(v.usage).toContain("casu");
    expect(typeof v.run).toBe("function");
    expect(VERB_TABLE.get(v.name)).toBe(v);
    for (const a of v.aliases || []) expect(VERB_TABLE.get(a)).toBe(v);
  }
  expect(VERB_TABLE.get("scaffold").name).toBe("new");
  expect(VERB_TABLE.get("hosts").name).toBe("cloudzy");
  expect(VERB_TABLE.get("tx")).toBeTruthy();
  expect(VERB_TABLE.get("shell")).toBeTruthy();
  expect(VERB_TABLE.get("limits")).toBeTruthy();
  expect(VERB_TABLE.get("auth").usage).toContain("status|sessions|grants");
});

test("generated usage covers every verb and alias, no drift", () => {
  const u = verbUsage();
  for (const n of VERB_TABLE.keys()) expect(u).toContain(n);
  for (const v of VERBS) expect(u).toContain(v.usage);
});

test("unknown verb fails loud listing known verbs", async () => {
  const logs = [];
  const orig = console.log;
  console.log = (...a) => logs.push(a.join(" "));
  try { expect(await main(["bogusverb"])).toBe(1); } finally { console.log = orig; }
  const out = JSON.parse(logs.join("\n"));
  expect(out.error).toContain("unknown verb: bogusverb");
  expect(out.verbs).toContain("doctor");
  expect(out.verbs).toContain("tx");
});
