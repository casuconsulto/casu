import { test, expect } from "bun:test";
import { LIMITS, listLimits, limitsDebt, validateLimits, formatLimits } from "../src/limits.js";
import { renderLimitsSection, getPanelSection } from "../src/panel.js";

test("registry entries complete: rationale/source/changeRoute, no dupes", () => {
  expect(validateLimits()).toEqual([]);
  expect(LIMITS.length).toBeGreaterThanOrEqual(12);
  for (const e of LIMITS) expect(e.rationale.length).toBeGreaterThan(20);
});

test("live-readable limits match registry (no drift today)", () => {
  const rows = listLimits();
  expect(rows.filter((r) => r.drift === "drift")).toEqual([]);
  expect(rows.find((r) => r.id === "conventions-output-cap").live).toBe(2048);
  expect(rows.find((r) => r.id === "tx-output-tail").drift).toBe("unreadable");
});

test("doctor drift flag fires on injected live mismatch", () => {
  const d = limitsDebt({ liveValues: { "conventions-output-cap": 9999 } });
  expect(d.flags.some((f) => f.kind === "limit-drift" && f.detail.includes("conventions-output-cap"))).toBe(true);
  expect(limitsDebt().flags).toEqual([]);
});

test("owner filter + format names browse-only", () => {
  const rows = listLimits({ owner: "conventions" });
  expect(rows.length).toBe(7);
  expect(formatLimits(rows)).toContain("browse only");
});

test("panel limits section registered, renders entries, no edit controls", () => {
  expect(getPanelSection("limits").auth).toBe("authed");
  const html = renderLimitsSection();
  expect(html).toContain("conventions-output-cap");
  expect(html).toContain("browse only");
  expect(html).not.toContain("<input");
  expect(html).not.toContain("<button");
});
