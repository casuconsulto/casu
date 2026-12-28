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
      ["catalog-reader", "unit-tabs", "unit-section", "status-language", "search-filter"]);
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
    expect(componentDocs().length).toBe(5);
    expect(componentDocs("catalog-reader")[0].render).toBeUndefined();
  });

  test("panel re-exports harvested components (compatibility)", async () => {
    const panel = await import("../src/panel.js");
    expect(panel.catalogReader).toBe(catalogReader);
    expect(panel.unitTabs).toBe(unitTabs);
  });
});
