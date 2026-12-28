import { test, expect } from "bun:test";
import { createPanelActionRegistry, PANEL_ACTION_REGISTRY } from "../src/panel-actions.js";
import { PANEL_ACTIONS, PANEL_SCHEDULABLE, dispatchPanelAction, getPanelAction, renderActionsSection } from "../src/panel.js";

test("actions dispatch table: catalog pinned, derived views", () => {
  expect(PANEL_ACTIONS.map((a) => a.id)).toEqual(["audit-run", "registry-doctor-refresh",
    "cloudzy-watch", "rag-reindex", "delegate-ingest", "publish-doctor",
    "report-generate", "schedule-create", "schedule-cancel"]);
  expect(PANEL_SCHEDULABLE).toEqual(["rag-reindex", "delegate-ingest", "publish-doctor",
    "report-generate", "audit-run", "cloudzy-watch", "registry-doctor-refresh"]);
  for (const a of PANEL_ACTIONS) {
    expect(a.label).toBeTruthy(); expect(a.auth).toBe("admin");
    expect(typeof a.run).toBe("function");
  }
});

test("unknown/duplicate/invalid fail loud, auth dispatch enforced", () => {
  expect(() => getPanelAction("nope")).toThrow(/unknown panel action: nope/);
  expect(() => dispatchPanelAction("nope", {})).toThrow(/unknown panel action/);
  expect(() => dispatchPanelAction("audit-run", {}, "authed")).toThrow(/requires admin/);
  expect(() => dispatchPanelAction("audit-run", {}, "bogus")).toThrow(/unknown panel role/);
  const e = { id: "x", label: "x", auth: "admin", run: () => "" };
  expect(() => createPanelActionRegistry([e, e])).toThrow(/duplicate registration: x/);
  expect(() => createPanelActionRegistry([{ id: "y", label: "y", auth: "admin" }])).toThrow(/run\(ctx\) required/);
  expect(PANEL_ACTION_REGISTRY.visible("authed")).toEqual([]);
});

test("test-only action derives into section shape via registry", () => {
  const reg = createPanelActionRegistry([
    { id: "probe", label: "◆ probe", auth: "authed", run: () => "<p>probe</p>" }]);
  expect(reg.dispatch("probe", {}, "authed")).toBe("<p>probe</p>");
  const html = renderActionsSection();
  for (const a of PANEL_ACTIONS) {
    expect(html).toContain(`data-action-tab="${a.id}"`);
    expect(html).toContain(`data-action-card="${a.id}"`);
  }
});
