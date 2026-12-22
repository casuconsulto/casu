import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendEvent, baselineAppend, baselineSummary, computeState, doctor,
  importEvents, loadEvents, readInBlock, replay, setMode, shadowLog } from "../src/affect.js";

const dir = () => mkdtempSync(join(tmpdir(), "casu-affect-"));
const T0 = "2026-12-22T12:00:00Z";

test("decay: same log read later reads lower, no cron mutation", () => {
  const d = dir();
  appendEvent({ kind: "claim-corrected", source: "chat", ts: T0 }, { dir: d });
  const { events } = loadEvents({ dir: d });
  const now = computeState(events, { at: T0 });
  const later = computeState(events, { at: "2026-12-28T12:00:00Z" });
  expect(now.dimensions.uncertainty.percent).toBe(33);
  expect(later.dimensions.uncertainty.percent).toBeLessThan(now.dimensions.uncertainty.percent);
});

test("thresholds: unexamined agreement rules at 30/60, pushback discharges", () => {
  const d = dir();
  for (let i = 0; i < 2; i++) appendEvent({ kind: "proposal-validated-unexamined", source: "self", ts: T0 }, { dir: d });
  let s = computeState(loadEvents({ dir: d }).events, { at: T0 });
  expect(s.dimensions.unexamined_agreement.percent).toBe(67);
  expect(s.rules_in_force.join(" ")).toContain("weak spot or check");
  appendEvent({ kind: "pushback", source: "chat", ts: T0 }, { dir: d });
  appendEvent({ kind: "pushback", source: "chat", ts: T0 }, { dir: d });
  s = computeState(loadEvents({ dir: d }).events, { at: T0 });
  expect(s.dimensions.unexamined_agreement.percent).toBe(0);
});

test("edit-as-event: oz manual-adjust traces in log, moves state", () => {
  const d = dir();
  appendEvent({ kind: "manual-adjust", source: "oz", dimension: "friction", delta: 0.5, ts: T0 }, { dir: d });
  const { events } = loadEvents({ dir: d });
  expect(events[0].source).toBe("oz");
  expect(computeState(events, { at: T0 }).dimensions.friction.percent).toBe(50);
});

test("privacy doctor: battery reference rejected at append, flagged if planted", () => {
  const d = dir();
  expect(() => appendEvent({ kind: "clean-ship", source: "self", note: "cads craving high" }, { dir: d })).toThrow(/privacy/);
  writeFileSync(join(d, "events.jsonl"),
    JSON.stringify({ ts: T0, persona: "tacitus-main", kind: "clean-ship", source: "self", note: "battery trend" }) + "\n");
  const doc = doctor({ dir: d });
  expect(doc.ok).toBe(false);
  expect(doc.flags.map((f) => f.kind)).toContain("privacy-battery-reference");
});

test("shadow labeling: computed/logged, never injected, live refused in baseline", () => {
  const d = dir();
  const r = shadowLog({ dir: d, at: T0 });
  expect(r.shadow).toBe(true);
  expect(r.block).toContain("shadow, not in force");
  const rows = readFileSync(join(d, "shadow.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  expect(rows[0].injected).toBe(false);
  expect(() => setMode("live", { dir: d, now: T0 })).toThrow(/baseline/);
  expect(setMode("off", { dir: d }).affect).toBe("off"); // kill switch
});

test("replay determinism + counterfactual weights do not mutate log", () => {
  const d = dir();
  appendEvent({ kind: "deploy-failed", source: "mechanism:deploy", ts: T0, ref: "x1" }, { dir: d });
  appendEvent({ kind: "clean-ship", source: "mechanism:deploy", ts: T0, ref: "x2" }, { dir: d });
  const before = readFileSync(join(d, "events.jsonl"), "utf8");
  const { events } = loadEvents({ dir: d });
  const a = replay(events, { at: T0 });
  const b = replay(events, { at: T0 });
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  expect(a.simulated).toBe(true);
  const cf = replay(events, { at: T0, weights: { friction: 4 } });
  expect(cf.state.dimensions.friction.percent).toBeGreaterThan(a.state.dimensions.friction.percent);
  expect(readFileSync(join(d, "events.jsonl"), "utf8")).toBe(before);
});

test("imported provenance: required, marked, deduped", () => {
  const d = dir();
  const row = { kind: "claim-corrected", source: "tally-chat", ts: "2026-12-10T12:00:00Z",
    ref: "msg-1", provenance: "echo tally chat export; gaps: corrections before dec not recorded" };
  const r1 = importEvents([row, { kind: "pushback", ts: T0 }], { dir: d });
  expect(r1.imported).toBe(1);
  expect(r1.rejected.length).toBe(1);
  const r2 = importEvents([row], { dir: d });
  expect(r2.skipped_duplicates).toBe(1);
  const { events } = loadEvents({ dir: d });
  expect(events[0].imported).toBe(true);
  expect(events[0].source).toBe("imported:tally-chat");
});

test("partial progress: corrupt line costs that line only", () => {
  const d = dir();
  appendEvent({ kind: "clean-ship", source: "mechanism:deploy", ts: T0 }, { dir: d });
  writeFileSync(join(d, "events.jsonl"),
    readFileSync(join(d, "events.jsonl"), "utf8") + "{broken\n");
  const { events, errors } = loadEvents({ dir: d });
  expect(events.length).toBe(1);
  expect(errors.length).toBe(1);
  expect(computeState(events, { at: T0 }).dimensions.momentum.percent).toBe(25);
});

test("baseline log + summary rates, gap named not backfilled", () => {
  const d = dir();
  baselineAppend({ date: "2026-12-22", corrections: 2, checkable_claims: 20,
    unexamined_agreements: 1, proposals_responded: 4, pushbacks: 3 }, { dir: d });
  baselineAppend({ date: "2026-12-23", gap: true }, { dir: d });
  const s = baselineSummary({ dir: d });
  expect(s.correction_rate_percent).toBe(10);
  expect(s.unexamined_agreement_rate_percent).toBe(25);
  expect(s.gap_days).toEqual(["2026-12-23"]);
});

test("read-in block compact, unknown is not zero", () => {
  const s = computeState([], { at: T0 });
  const b = readInBlock(s, { config: { affect: "shadow" } });
  expect(b.approx_tokens).toBeLessThanOrEqual(200);
  expect(b.block).toContain("uncertainty 0%?");
  expect(b.injected).toBe(false);
  expect(s.dimensions.staleness.percent).toBe(100); // never verified
});
