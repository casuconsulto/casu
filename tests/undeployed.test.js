import { test, expect } from "bun:test";
import { businessDaysBetween, scanUndeployed, undeployedDebt,
  renderUndeployed, undeployedLine } from "../src/undeployed.js";

const registry = { projects: {
  aged: { channels: ["service"], source_dir: "~/x/aged" },
  fresh: { canonical_host: "fresh.casuconsulto.click", source_dir: "~/x/fresh" },
  current: { channels: ["prod"], source_dir: "~/x/current" },
  unknown: { channels: ["prod"], source_dir: "~/x/unknown" },
  retired: { retired: true, channels: ["prod"], source_dir: "~/x/retired" },
  library: { source_dir: "~/x/library" },
} };
const touched = {
  aged: { hash: "a1", date: "2026-12-01T12:00:00Z", subject: "add widget", dirty: 2 },
  fresh: { hash: "b2", date: "2026-12-30T12:00:00Z", subject: "tweak copy", dirty: 0 },
  current: { hash: "c3", date: "2026-12-01T12:00:00Z", subject: "ship it", dirty: 0 },
  unknown: { hash: "d4", date: "2026-12-01T12:00:00Z", subject: "mystery", dirty: 0 },
};
const artifacts = new Map([
  ["aged", { ts: "2026-11-20T12:00:00Z", source: "casu-audit" }],
  ["fresh", { ts: "2026-12-29T12:00:00Z", source: "casu-audit" }],
  ["current", { ts: "2026-12-02T12:00:00Z", source: "driver-pending" }],
]);
const opts = { now: new Date("2026-12-31T12:00:00Z"), artifacts,
  lastTouched: (name) => touched[name] || null };

test("business days skip weekends", () => {
  expect(businessDaysBetween("2026-12-25T12:00:00Z", "2026-12-31T12:00:00Z"))
    .toBeGreaterThanOrEqual(3);
});

test("scan verdicts: aged, fresh, current, unknown; retired/library skipped", () => {
  const rows = scanUndeployed(registry, opts);
  const by = Object.fromEntries(rows.map((r) => [r.property, r.verdict]));
  expect(by).toEqual({ aged: "built-undeployed", fresh: "undeployed-fresh",
    current: "deployed-current", unknown: "deploy-evidence-unknown" });
});

test("doctor debt flags aged only, named with last thing + date", () => {
  const d = undeployedDebt(registry, opts);
  expect(d.aged).toBe(1);
  expect(d.flags[0].kind).toBe("built-undeployed");
  expect(d.flags[0].detail).toContain('aged: last thing "add widget" 2026-12-01');
});

test("one line per property + three shapes", () => {
  const rows = scanUndeployed(registry, opts);
  const aged = rows.find((r) => r.property === "aged");
  expect(undeployedLine(aged)).toContain("aged — add widget (2026-12-01,");
  expect(undeployedLine(aged)).toContain("+2 dirty");
  expect(renderUndeployed(rows, "full")).toContain("- aged — add widget");
  expect(renderUndeployed(rows, "weekly-stale")).toContain("named in weekly");
  expect(renderUndeployed(rows, "daily-collapsed")).toContain("aged (1): aged —");
  expect(() => renderUndeployed(rows, "nope")).toThrow("unknown undeployed shape");
});
