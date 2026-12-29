import { describe, test, expect } from "bun:test";
import { COMPONENTS, renderComponent, componentDocs, catalogReader,
  unitTabs, statusLabel, wholePercent, countLabel } from "../src/components.js";

describe("component registry harvest slice 1 (spec component-registry-harvest)", () => {
  test("every registry entry carries full caps-like documentation", () => {
    for (const [id, c] of Object.entries(COMPONENTS)) {
      for (const field of ["purpose", "when", "how", "shadow", "nojs", "data"])
        expect(c[field]?.length, `${id}.${field}`).toBeGreaterThan(10);
      expect(typeof c.render).toBe("function");
      expect(c.anti_patterns.length).toBeGreaterThan(0);
    }
    expect(Object.keys(COMPONENTS)).toEqual(
      ["catalog-reader", "unit-tabs", "unit-section", "status-language", "progress-viewer", "search-filter"]);
  });

  test("dispatch render by id; unknown id fails loud", () => {
    const html = renderComponent("catalog-reader", { kind: "kb",
      entries: [{ id: "a", title: "alpha", summary: "s", body: "<p>b</p>" }] });
    expect(html).toContain('data-catalog="kb"');
    expect(html).toContain("alpha");
    expect(() => renderComponent("nope")).toThrow("unknown component: nope");
  });

  test("catalog-reader: content in markup without js, search attrs on rows", () => {
    const html = catalogReader("kb", [{ id: "x", title: "t<1>", summary: "sum", body: "body-text" }]);
    expect(html).toContain("body-text"); // reader body present, not fetch-on-open
    expect(html).toContain("data-search-item");
    expect(html).toContain("t&lt;1&gt;"); // escaped, data never markup
    expect(html).toContain('data-catalog-back="kb"');
  });

  test("unit-tabs: first pane visible, counts ride labels", () => {
    const html = unitTabs("hosts", [
      { id: "ec2", label: countLabel("ec2", 3), body: "a" },
      { id: "cloudzy", label: "cloudzy (1)", body: "b" }]);
    expect(html).toContain("ec2 (3)");
    expect(html).toContain('data-unit-pane="ec2">a');
    expect(html).toContain('data-unit-pane="cloudzy" hidden');
  });

  test("status language: glyph+text never color alone, whole percents", () => {
    expect(statusLabel("ok", "live")).toBe("● live");
    expect(statusLabel("bad", "down")).toBe("▲ down");
    expect(() => statusLabel("purple", "x")).toThrow("unknown status state");
    expect(wholePercent(1, 3)).toBe(33);
    expect(wholePercent(0, 0)).toBe(0);
  });

  test("docs query: by id and by need", () => {
    expect(componentDocs("catalog-reader")[0].id).toBe("catalog-reader");
    expect(componentDocs("browse entries").map((d) => d.id)).toContain("catalog-reader");
    expect(componentDocs().length).toBe(6);
    expect(componentDocs("catalog-reader")[0].render).toBeUndefined();
  });

  test("panel re-exports harvested components (compatibility)", async () => {
    const panel = await import("../src/panel.js");
    expect(panel.catalogReader).toBe(catalogReader);
    expect(panel.unitTabs).toBe(unitTabs);
  });
});

describe("builders per presentation layer (slice 2)", () => {
  const { buildComponent, clientRuntimeSource, enhanceCatalog, enhanceUnitTabs } =
    require("../src/components.js");

  test("every component declares ssr/client/enhance builders", () => {
    for (const [id, c] of Object.entries(COMPONENTS)) {
      expect(Object.keys(c.builders), id).toEqual(["ssr", "client", "enhance"]);
      for (const fn of Object.values(c.builders)) expect(typeof fn).toBe("function");
    }
    expect(componentDocs("unit-tabs")[0].layers).toEqual(["ssr", "client", "enhance"]);
  });

  test("buildComponent dispatch; unknown layer fails loud", () => {
    expect(buildComponent("status-language", "ssr", { state: "warn", text: "stale" }))
      .toBe("◆ stale");
    expect(buildComponent("search-filter", "client", { text: "KB Alpha" }))
      .toEqual({ "data-search-item": "", "data-search": "kb alpha" });
    expect(() => buildComponent("catalog-reader", "wpf", {})).toThrow("unknown layer: wpf");
    expect(() => buildComponent("nope", "ssr", {})).toThrow("unknown component: nope");
  });

  test("client builder: live element from same props, enhanced", () => {
    const listeners = {};
    const el = { addEventListener: (t, fn) => { listeners[t] = fn; },
      removeEventListener: () => {} };
    const doc = { createElement: (tag) => tag === "template"
      ? { set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
          content: { firstElementChild: el } }
      : { tag, textContent: "" } };
    const built = buildComponent("catalog-reader", "client",
      { kind: "kb", entries: [{ id: "a", title: "t", summary: "", body: "b" }] }, doc);
    expect(built).toBe(el);
    expect(typeof listeners.click).toBe("function"); // enhance wired
    const status = buildComponent("status-language", "client",
      { state: "ok", text: "live" }, doc);
    expect(status.textContent).toBe("● live");
  });

  test("enhance catalog: open shows reader hides list, back reverses, onOpen fires", () => {
    const reader = { dataset: { reader: "kb:a" }, hidden: true };
    const list = { hidden: false };
    const wrap = { querySelectorAll: () => [reader], querySelector: () => list };
    const openBtn = { dataset: { catalogOpen: "kb:a" },
      closest: (sel) => sel === "[data-catalog-open]" ? openBtn
        : sel === "[data-catalog]" ? wrap : null };
    const backBtn = { dataset: { catalogBack: "kb" },
      closest: (sel) => sel === "[data-catalog-back]" ? backBtn
        : sel === "[data-catalog]" ? wrap : null };
    let handler; const root = { addEventListener: (t, fn) => { handler = fn; } };
    const seen = [];
    enhanceCatalog(root, { onOpen: (k, id) => seen.push([k, id]) });
    handler({ target: openBtn });
    expect(reader.hidden).toBe(false); expect(list.hidden).toBe(true);
    handler({ target: backBtn });
    expect(reader.hidden).toBe(true); expect(list.hidden).toBe(false);
    expect(seen).toEqual([["kb", "a"], ["kb", ""]]);
  });

  test("enhance unit-tabs: click switches pane + aria", () => {
    const panes = [{ dataset: { unitPane: "a" }, hidden: false },
                   { dataset: { unitPane: "b" }, hidden: true }];
    const tabs = [{ dataset: { unitTab: "a" }, setAttribute(k, v) { this[k] = v; } },
                  { dataset: { unitTab: "b" }, setAttribute(k, v) { this[k] = v; } }];
    const wrap = { querySelectorAll: (sel) => sel.includes("pane") ? panes : tabs };
    tabs[1].closest = (sel) => sel === "[data-unit-tab]" ? tabs[1] : wrap;
    let handler; enhanceUnitTabs({ addEventListener: (t, fn) => { handler = fn; } });
    handler({ target: tabs[1] });
    expect(panes.map((p) => p.hidden)).toEqual([true, false]);
    expect(tabs[1]["aria-selected"]).toBe("true");
  });

  test("client runtime source is includable js wiring both enhances", () => {
    const src = clientRuntimeSource();
    expect(src).toContain("window.CasuComponentsEnhance");
    expect(src).toContain("data-catalog-open");
    expect(src).toContain("data-unit-tab");
    expect(() => new Function(src)).not.toThrow();
  });
});
