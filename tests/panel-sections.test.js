import { test, expect } from "bun:test";
import { PANEL_SECTIONS, PANEL_TABS, PANEL_TAB_IDS, getPanelSection, panelSearchIndex, createPanelSectionRegistry } from "../src/panel.js";

test("26 sections: ids, order, labels", () => {
  expect(PANEL_TAB_IDS).toEqual(["overview", "dashboard", "doctor", "git-discord", "projects", "problems", "estate", "admin", "datastore", "dns", "server-ec2", "aws", "server-cloudzy", "migration", "host-audit", "actions", "settings", "rag", "audit", "progress", "limits", "errors", "logs", "queue", "lifecycle", "reference"]);
  expect(PANEL_TABS.map((t) => t.label)).toEqual(["■ overview", "■ dashboard", "▲ doctor", "◆ git / discord", "■ projects", "▲ problems", "◆ estate modules", "◆ admin", "◆ datastore", "▲ dns", "◆ server ec2", "◆ aws", "◆ server cloudzy", "◆ migration", "◆ host audit", "◆ actions", "◆ settings", "◆ rag", "■ audit log", "■ progress", "◆ limits", "▲ errors", "▲ logs", "◆ queue", "◆ lifecycle", "▸ reference"]);
  for (const s of PANEL_SECTIONS.sections) {
    expect(typeof s.order).toBe("number");
    expect(s.group).toBeTruthy();
    expect(["public", "authed", "admin"]).toContain(s.auth);
    expect(Array.isArray(s.actions)).toBe(true);
    expect(s.search.length).toBeGreaterThan(0);
  }
  expect(getPanelSection("actions").actions.length).toBeGreaterThan(0);
});

test("unknown section and duplicate registration fail loud", () => {
  expect(() => getPanelSection("nope")).toThrow(/unknown panel section: nope \(known: overview/);
  const entry = { id: "x", label: "■ x", order: 1, group: "g", auth: "authed", actions: [], search: "x", render: () => "" };
  expect(() => createPanelSectionRegistry([entry, entry])).toThrow(/duplicate registration: x/);
  expect(() => createPanelSectionRegistry([{ ...entry, auth: "root" }])).toThrow(/auth must be/);
  expect(() => createPanelSectionRegistry([{ ...entry, render: null }])).toThrow(/render/);
});

test("test-only section drops in: menu, search, render derive", () => {
  const reg = createPanelSectionRegistry([
    ...PANEL_SECTIONS.sections,
    { id: "test-only", label: "◆ test only", order: 5, group: "state", auth: "authed", actions: [], search: "zebra", render: () => `<div data-tab-panel="test-only">zebra</div>` },
  ]);
  expect(reg.ids[0]).toBe("test-only");
  expect(reg.menu()).toContain('data-tab="test-only"');
  expect(reg.searchIndex().find((s) => s.id === "test-only").search).toContain("zebra");
  const solo = createPanelSectionRegistry([reg.get("test-only")]);
  expect(solo.renderAll({})).toContain('data-tab-panel="test-only"');
});

test("auth visibility: authed role excludes admin sections everywhere", () => {
  expect(PANEL_SECTIONS.visible("authed").map((s) => s.id)).not.toContain("actions");
  expect(PANEL_SECTIONS.visible("authed").map((s) => s.id)).not.toContain("settings");
  expect(PANEL_SECTIONS.menu("authed")).not.toContain('data-tab="actions"');
  expect(panelSearchIndex("authed").map((s) => s.id)).not.toContain("settings");
  expect(panelSearchIndex()).toHaveLength(26);
  for (const id of ["admin", "datastore"]) {
    const sec = getPanelSection(id);
    expect(sec.group).toBe("infra");
    expect(sec.auth).toBe("authed");
    expect(sec.order).toBeGreaterThan(getPanelSection("estate").order);
    expect(sec.order).toBeLessThan(getPanelSection("dns").order);
  }
  expect(PANEL_SECTIONS.visible("authed").map((s) => s.id)).toContain("admin");
  expect(PANEL_SECTIONS.visible("authed").map((s) => s.id)).toContain("datastore");
  expect(() => PANEL_SECTIONS.visible("root")).toThrow(/unknown panel role/);
});
