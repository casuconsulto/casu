import { test, expect } from "bun:test";
import { dashboardSummary, renderDashboardSection } from "../src/dashboard.js";
import { PANEL_SECTIONS } from "../src/panel.js";

test("summary composes owning module shapes", () => {
  const s = dashboardSummary({ doctorLedger: [{ kind: "a", count: 3 }, { kind: "b", count: 9 }],
    archiveEligible: 4, progress: [{ terminal: null, stale: true }, { terminal: "done" }],
    limits: { entries: 10, drift: 1, unreadable: 2 },
    errors: { flags: [{ count: 5 }] }, queue: { open: 2, parked: 1, held: 0, done: 3 } });
  expect(s.progress).toEqual({ active: 1, live: 1, history: 1, stale: 1, total: 2 });
  expect(s.doctor.flags).toBe(12);
  expect(s.doctor.top[0].kind).toBe("b");
  expect(s.archive.candidates).toBe(4);
  const html = renderDashboardSection(s);
  expect(html).toContain("▲ 1 drift");
  expect(html).toContain("4 candidates");
});
test("archive unscanned labeled, not faked", () => {
  const s = dashboardSummary({ progress: [], limits: { entries: 0, drift: 0, unreadable: 0 }, errors: { flags: [] }, queue: {} });
  expect(renderDashboardSection(s)).toContain("not scanned");
});
test("dashboard section registered in dispatch registry", () => {
  expect(PANEL_SECTIONS.get("dashboard").order).toBe(15);
});
