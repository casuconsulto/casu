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
      ["catalog-reader", "unit-tabs", "unit-section", "status-language", "progress-viewer", "search-filter", "error-report", "count", "day-count", "sober-counts", "status", "today", "queue", "battery", "battery-rolling", "battery-now"]);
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
    expect(componentDocs().length).toBe(16);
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

describe("generalization: role/renderings/negotiation/actions (spec component-registry-generalization)", () => {
  const { RENDERINGS, validateComponentRegistry, negotiateComponent,
    renderComponentAs, actionsFor, componentTrialSet,
    renderComponentTrialHtml, errorFacts } = require("../src/components.js");

  test("integrity: every component role + mandatory text + preference", () => {
    expect(validateComponentRegistry()).toBe(true);
    for (const [id, c] of Object.entries(COMPONENTS)) {
      expect(c.role.job.length, id).toBeGreaterThan(5);
      expect(typeof c.text, id).toBe("function");
      expect(Object.keys(c.renderings), id).toEqual(RENDERINGS);
      expect(c.preference, id).toContain("text");
    }
    const broken = { x: { ...COMPONENTS["error-report"], text: null } };
    expect(() => validateComponentRegistry(broken)).toThrow("text rendering is mandatory");
    const noRole = { x: { ...COMPONENTS["error-report"], role: null } };
    expect(() => validateComponentRegistry(noRole)).toThrow("role metadata incomplete");
  });

  test("negotiation: component preference, surface override named, text floor, loud unknowns", () => {
    const n1 = negotiateComponent("error-report", { capabilities: ["ssr", "widget", "text"] });
    expect(n1.rendering).toBe("widget"); expect(n1.reason).toBe("component preference");
    const n2 = negotiateComponent("error-report",
      { capabilities: ["ssr", "widget"], prefer: "ssr" });
    expect(n2.rendering).toBe("ssr"); expect(n2.reason).toBe("surface preference");
    const n3 = negotiateComponent("unit-tabs", { capabilities: ["deck"] });
    expect(n3.rendering).toBe("text"); expect(n3.reason).toContain("text floor");
    expect(() => negotiateComponent("nope", {})).toThrow("unknown component");
    expect(() => negotiateComponent("error-report", { capabilities: ["hologram"] }))
      .toThrow("unknown surface capability");
    expect(() => negotiateComponent("error-report", { prefer: "hologram" }))
      .toThrow("unknown surface preference");
  });

  test("error-report ssr/widget/deck/text same props; face + verbatim; gloss labeling", () => {
    const props = { kind: "task-failure", what: "maintenance rejected",
      surface: "task-runner", streak: 3, owner: "tacitus", needsOz: false,
      verbatim: "exit=1 <boom>" };
    const ssr = renderComponentAs("error-report", props, { capabilities: ["ssr"] });
    expect(ssr.body).toContain("▲ maintenance rejected");
    expect(ssr.body).toContain("streak 3"); expect(ssr.body).toContain("needs oz: no");
    expect(ssr.body).toContain("exit=1 &lt;boom&gt;");
    expect(ssr.body).not.toContain("agent gloss");
    const widget = renderComponentAs("error-report", props,
      { capabilities: ["widget"], permissions: ["error:ack"] });
    expect(widget.body.kind).toBe("widget");
    expect(widget.body.html).toContain('data-component-action="ack"');
    expect(widget.body.text).toContain("verbatim:");
    const deck = renderComponentAs("error-report", props, { capabilities: ["deck"] });
    expect(deck.body.kind).toBe("deck"); expect(deck.body.title).toContain("▲");
    const text = renderComponentAs("error-report", props, { capabilities: ["text"] });
    expect(text.contentType).toBe("text/plain");
    expect(text.body).toContain("on it: tacitus");
    const unknown = errorFacts({ kind: "warp", gloss: "looks inverted" });
    expect(unknown.declared).toBe(false); expect(unknown.glossIsAgent).toBe(true);
    expect(renderComponent("error-report", { kind: "warp", gloss: "looks inverted" }))
      .toContain("agent gloss (unknown kind)");
  });

  test("error-report structured expand: sections above frozen verbatim, unknown preserved (oz 2027-01-02)", () => {
    // fixture shape: casu-maintenance streak5 receipt
    // ~/tasks.d/state/runs/casu-maintenance/20270102T021441-bd9879.json
    const props = { kind: "task-failure", what: "casu-maintenance rejected",
      surface: "task-runner", streak: 5, owner: "tacitus", needsOz: false,
      verbatim: "casu-maintenance hard failures: delegate-ec2 exit=1",
      timing: { startedAt: "2027-01-02T02:14:41.795Z",
        finishedAt: "2027-01-02T02:16:48.561Z", durationSecs: 126.8 },
      steps: ["publish-doctor=ok", "snapshot=info", "delegate-ec2=hard"],
      divergences: [{ host: "ec2", id: "cads/cads@prod", kind: "dir-missing" },
        "ec2/vault/vault@prod/dir-missing"],
      snapshotDiffs: ["snapshots/lifecycle-jobs.jsonl", "snapshots/progress.json"],
      receiptPath: "~/tasks.d/state/runs/casu-maintenance/20270102T021441-bd9879.json",
      outputTail: "delegate ec2 ok=false",
      threshold: ["alert eq true (got true)"],
      mysteryField: { nested: 1 } };
    const ssr = renderComponentAs("error-report", props, { capabilities: ["ssr"] });
    for (const s of ["timing", "duration 126.8s", "steps",
      "✓ publish-doctor — ok", "✗ delegate-ec2 — hard", "▸ snapshot — info",
      "divergences", "ec2/cads/cads@prod (dir-missing)",
      "snapshot diffs", "snapshots/progress.json", "receipt",
      "20270102T021441-bd9879.json", "threshold", "alert eq true",
      "other fields", "mysteryField", "output tail", "delegate ec2 ok=false"])
      expect(ssr.body, s).toContain(s);
    // structured sections render above the frozen verbatim
    expect(ssr.body.indexOf("steps"))
      .toBeLessThan(ssr.body.indexOf("error-verbatim"));
    expect(ssr.body).toContain("hard failures: delegate-ec2 exit=1");
    const text = renderComponentAs("error-report", props, { capabilities: ["text"] });
    for (const s of ["timing:", "  duration 126.8s", "steps:",
      "  ✓ publish-doctor — ok", "  ✗ delegate-ec2 — hard",
      "divergences:", "snapshot diffs:", "receipt: ~/tasks.d",
      "threshold: alert eq true", "other fields:", "output tail:",
      "verbatim:"])
      expect(text.body, s).toContain(s);
    // collapsed face unchanged
    expect(text.body.split("\n")[0]).toContain("▲ casu-maintenance rejected");
    expect(text.body.split("\n")[0]).toContain("streak 5");
    const f = errorFacts(props);
    expect(f.extra.mysteryField).toEqual({ nested: 1 });
    expect(f.steps[2]).toEqual({ name: "delegate-ec2", status: "hard" });
  });

  test("error-report missing structured fields degrade labeled, verbatim intact", () => {
    const props = { kind: "task-failure", what: "bare failure",
      verbatim: "exit=1 <boom>" };
    const ssr = renderComponentAs("error-report", props, { capabilities: ["ssr"] });
    expect(ssr.body).toContain("structured details: none supplied");
    expect(ssr.body).toContain("exit=1 &lt;boom&gt;");
    const text = renderComponentAs("error-report", props, { capabilities: ["text"] });
    expect(text.body).toContain("structured details: none supplied");
    expect(text.body).toContain("  exit=1 <boom>");
  });

  test("actions permission-checked per rendering; denied named", () => {
    const none = actionsFor("error-report", "widget", []);
    expect(none.runnable).toEqual([]);
    expect(none.denied.map((a) => a.id)).toEqual(["ack", "assign", "silence"]);
    expect(none.denied[0].missing).toBe("error:ack");
    const ack = actionsFor("error-report", "widget", ["error:ack"]);
    expect(ack.runnable.map((a) => a.id)).toEqual(["ack"]);
    const deck = actionsFor("error-report", "deck",
      ["error:ack", "error:assign", "error:silence"]);
    expect(deck.runnable.map((a) => a.id)).toEqual(["ack", "silence"]); // assign not declared for deck
    expect(() => actionsFor("error-report", "hologram", [])).toThrow("unknown rendering");
  });

  test("existing components gain text/widget/deck; docs query matches role", () => {
    const prog = renderComponentAs("progress-viewer",
      { report: { id: "p", owner: "tacitus", label: "build", done: 1, total: 2,
        updated: "2027-01-01T00:00:00Z" } }, { capabilities: ["text"] });
    expect(prog.body).toContain("1/2 (50%)");
    expect(componentDocs("present a failure")[0].id).toBe("error-report");
    expect(componentDocs("error-report")[0].actions.map((a) => a.id))
      .toEqual(["ack", "assign", "silence"]);
  });

  test("trial set: different components, widget + text twin + negotiation", () => {
    const trials = componentTrialSet(["error:ack"]);
    expect(trials.length).toBe(6);
    expect(new Set(trials.map((t) => t.component)).size).toBe(5);
    for (const t of trials) {
      expect(t.negotiation.rendering).toBe("widget");
      expect(t.widget.kind).toBe("widget");
      expect(t.widget.html).toContain("data-widget-component");
      expect(t.text.length).toBeGreaterThan(3);
    }
    expect(trials[0].actions.map((a) => a.id)).toEqual(["ack"]);
    expect(trials[0].deniedActions.map((a) => a.id)).toEqual(["assign", "silence"]);
    const html = renderComponentTrialHtml();
    expect(html).toContain("component registry trial");
    expect(html).toContain("text twin");
    expect(html).toContain("trial actions are inert");
    expect(html).toContain("agent gloss (unknown kind)");
  });
});
