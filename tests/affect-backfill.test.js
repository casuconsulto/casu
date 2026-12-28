import { test, expect } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveBackfill, loadBackfill, simulate, writeBackfill } from "../src/affect-backfill.js";

const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
function fixture() {
  const d = mkdtempSync(join(tmpdir(), "casu-affect-backfill-"));
  writeFileSync(join(d, "baseline.jsonl"), [
    { date: "2026-12-22", corrections: 13, proposals_responded: 47, unexamined_agreements: 12, pushbacks: 12, echo: 1, servant: 0, oz_friction_signals: 8, gap: false },
    { date: "2026-12-23", corrections: 2, proposals_responded: 10, unexamined_agreements: 1, pushbacks: 3, echo: null, servant: 0, oz_friction_signals: 1, gap: false },
  ].map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(join(d, "events.jsonl"),
    JSON.stringify({ id: "live1", ts: "2026-12-22T03:08:18Z", persona: "tacitus-main", kind: "verification", source: "mechanism:verification" }) + "\n");
  const syco = join(d, "syco.json");
  writeFileSync(syco, JSON.stringify({ daily_counts: { "2026-12-22": 85 } }));
  return { d, syco };
}
const opts = (f) => ({ dir: f.d, from: "2026-12-22", to: "2026-12-23", sycophancyPath: f.syco, noGit: true });

test("backfill derives provenance-marked simulated events, gaps named", () => {
  const f = fixture();
  const { events, gaps } = deriveBackfill(opts(f));
  expect(events.length).toBeGreaterThan(5);
  for (const e of events) {
    expect(e.simulated).toBe(true);
    expect(e.derived).toBe(true);
    expect(e.provenance).toBeTruthy();
    expect(e.source.startsWith("derived:")).toBe(true);
  }
  expect(events.find((e) => e.kind === "claim-corrected" && e.count === 13)).toBeTruthy();
  expect(gaps.join(" ")).toContain("echo count null");
  expect(gaps.join(" ")).toContain("sycophancy daily counts end 2026-12-22");
  expect(gaps.join(" ")).toContain("load-snapshot");
});

test("backfill write is deterministic and never mutates live log", () => {
  const f = fixture();
  const liveBefore = sha(join(f.d, "events.jsonl"));
  const w1 = writeBackfill(opts(f));
  const h1 = sha(w1.file);
  const w2 = writeBackfill(opts(f));
  expect(sha(w2.file)).toBe(h1);
  expect(sha(join(f.d, "events.jsonl"))).toBe(liveBefore);
  expect(loadBackfill({ dir: f.d }).events.length).toBe(w1.count);
});

test("simulate steps trajectory, policy firings, counterfactuals; deterministic", () => {
  const f = fixture();
  const { events } = deriveBackfill(opts(f));
  const sim = simulate(events, { from: "2026-12-22", to: "2026-12-23" });
  expect(sim.simulated).toBe(true);
  expect(Object.keys(sim.runs)).toContain("census-normalized-x0.1");
  const raw = sim.runs.raw;
  expect(raw.trajectory.length).toBe(2);
  // census counts saturate sparse-event scales at raw weights
  expect(raw.trajectory[0].percentages.uncertainty).toBe(100);
  expect(raw.firings.length).toBeGreaterThan(0);
  const norm = sim.runs["census-normalized-x0.1"];
  expect(norm.trajectory[0].percentages.uncertainty).toBeLessThan(100);
  const again = simulate(events, { from: "2026-12-22", to: "2026-12-23" });
  expect(JSON.stringify(again)).toBe(JSON.stringify(sim));
  const hourly = simulate(events, { from: "2026-12-22", to: "2026-12-23", step: "hour" });
  expect(hourly.runs.raw.trajectory.length).toBe(25);
});
