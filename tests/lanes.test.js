import { describe, test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateBrief, laneCli, loadBriefs, EXCLUDED_LANES } from "../src/lanes.js";

const tmp = () => join(mkdtempSync(join(tmpdir(), "lanes-")), "lane-briefs.json");
const NOW = new Date("2026-12-26T18:00:00Z");
const good = { lane_id: "casu-deck", property_ids: ["casu-deck"],
  current_work: "daemon stop wedge fix", blocked_on: [{ who: "oz-device", what: "snapshot pull" }],
  pending_oz: [], last_touched: NOW.toISOString(), updated_by: "casu-deck" };

describe("lane briefs (spec lane-status-relay slice 1)", () => {
  test("valid brief passes; malformed rejected with field named", () => {
    expect(validateBrief(good).ok).toBe(true);
    const noWho = validateBrief({ ...good, blocked_on: [{ what: "x" }] });
    expect(noWho.ok).toBe(false);
    expect(noWho.errors.join()).toContain("blocked_on[0].who");
    const narrative = validateBrief({ ...good, current_work: "x".repeat(200) });
    expect(narrative.errors.join()).toContain("current_work");
    const multiline = validateBrief({ ...good, current_work: "a\nb" });
    expect(multiline.ok).toBe(false);
  });

  test("pinned/peer lanes excluded by construction", () => {
    for (const id of ["cad-pems", "lifelog", "dashboard", "peer"])
      expect(validateBrief({ ...good, lane_id: id }).ok).toBe(false);
    const file = tmp();
    const r = laneCli(["set", "lifelog", "--work", "x"], { file, now: NOW });
    expect(r.ok).toBe(false);
    expect(loadBriefs({ file }).briefs).toEqual([]);
    expect(EXCLUDED_LANES).toContain("dashboard");
  });

  test("one-call set round-trips; omitted lists keep prior values", () => {
    const file = tmp();
    const r = laneCli(["set", "casu-deck", "--work", "daemon stop wedge fix",
      "--blocked", "oz-device:snapshot 473 pull", "--pending", "prod flip call",
      "--properties", "casu-deck,la-pet"], { file, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.brief.stale).toBe(false);
    const show = laneCli(["show", "casu-deck"], { file, now: NOW });
    expect(show.brief.blocked_on).toEqual([{ who: "oz-device", what: "snapshot 473 pull" }]);
    expect(show.brief.pending_oz).toEqual(["prod flip call"]);
    const r2 = laneCli(["set", "casu-deck", "--work", "component-scoped apply"],
      { file, now: new Date(NOW.getTime() + 3600000) });
    expect(r2.brief.pending_oz).toEqual(["prod flip call"]); // kept
    const r3 = laneCli(["set", "casu-deck", "--work", "done", "--clear-blocked", "--clear-pending"],
      { file, now: NOW });
    expect(r3.brief.blocked_on).toEqual([]);
    expect(r3.brief.pending_oz).toEqual([]);
  });

  test("unknown lane reads unknown, not idle; stale labeled with age", () => {
    const file = tmp();
    expect(laneCli(["show", "nope"], { file, now: NOW }).error).toContain("unknown, not idle");
    laneCli(["set", "suno", "--work", "explorer flip"], { file, now: NOW });
    const later = new Date(NOW.getTime() + 8 * 86400000);
    const list = laneCli(["list"], { file, now: later });
    expect(list.briefs[0].stale).toBe(true);
    expect(list.briefs[0].age_hours).toBe(192);
    expect(list.stale_count).toBe(1);
  });

  test("seeded record: census seed, stale from birth, no excluded lanes", () => {
    const store = loadBriefs();
    expect(store.seed_source).toBe("pending-census-2026-12-26");
    expect(store.briefs.length).toBeGreaterThanOrEqual(30);
    for (const b of store.briefs) {
      expect(validateBrief(b).ok).toBe(true);
      expect(EXCLUDED_LANES).not.toContain(b.lane_id);
    }
    const list = laneCli(["list"], { now: NOW });
    const seeds = list.briefs.filter((b) => b.seed);
    expect(seeds.length).toBeGreaterThan(0);
    expect(seeds.every((b) => b.stale)).toBe(true);
  });
});
