import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.CASU_PROGRESS_STORE = join(mkdtempSync(join(tmpdir(), "prog-")), "progress.json");
const { report, list } = await import("../src/progress.js");
const { renderComponent, buildComponent } = await import("../src/components.js");
const { PANEL_SECTIONS } = await import("../src/panel.js");

test("report/list roundtrip, percent, terminal, stale", () => {
  report({ id: "a", owner: "test", label: "job a", done: 3, total: 10 });
  report({ id: "b", owner: "test", label: "job b", done: 10, total: 10, terminal: "done" });
  const rows = list();
  expect(rows[0].id).toBe("a"); expect(rows[0].percent).toBe(30);
  expect(rows[1].terminal).toBe("done");
  expect(list({ now: Date.now() + 60 * 60 * 1000 })[0].stale).toBe(true);
  expect(() => report({ id: "x", owner: "t", label: "x", done: 11, total: 10 })).toThrow();
});

test("progress-viewer component + panel section registered", () => {
  const html = renderComponent("progress-viewer", { report: list()[0] });
  expect(html).toContain("3/10 (30%)");
  expect(typeof buildComponent("progress-viewer", "enhance")).toBe("function");
  expect(PANEL_SECTIONS.get("progress").auth).toBe("authed");
});
