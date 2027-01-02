import { describe, test, expect } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createScriptableHandler, countsWidgetSource,
  statusWidgetSource, statusFacts, classifyProbeStatus,
  probeHosts, resetStatusProbeCache, SCRIPTABLE_WIDGETS,
  todayWidgetSource, todayFacts, resetTodayFactsCache,
  queueWidgetSource, queueFacts, queueTerminalKind,
  batteryWidgetSource, batteryGraphWidgetSource, batteryFacts,
  resetBatteryFactsCache,
  BOOTSTRAP_SOURCE, dispatchTarget, mintToken, verifyToken } from "../src/scriptable.js";
import { streakDay, countsFacts, countsText, countsHtml, statusText,
  todayText, queueText, batteryText, FACTS_TYPES, countableFacts, countText,
  countHtml, dayCountValue, dayCountFacts, dayCountText,
  SOBER_COUNTS_COMPOSITION,
  negotiateComponent, renderComponentAs, validateComponentRegistry,
  SCRIPTABLE_ADAPTER } from "../src/components.js";

const FACTS = { soberSince: "2026-09-14", nicotineSince: "2026-11-03",
  nicotineNote: { date: "2026-11-11", label: "~6 hits, streak stands" } };

describe("counts logic (oz ruling: from start dates at render)", () => {
  test("fixture dates match dashboard + goal numbers", () => {
    // 2026-11-18: goal file 65 elapsed sober / nicotine day 16;
    // dashboard inclusive day number: sober 66, nicotine 16.
    expect(streakDay("2026-11-03", new Date(2026, 10, 18))).toBe(16);
    expect(streakDay("2026-09-14", new Date(2026, 10, 18))).toBe(66);
    // 2026-12-18 dashboard rendered 96 sober / 46 nicotine-free
    const f = countsFacts({ ...FACTS, now: new Date(2026, 11, 18) });
    expect(f.sober).toBe(96);
    expect(f.nicotine).toBe(46);
    // oz 2027-01-01: note dropped everywhere; facts carry no
    // note/strict even when a nicotineNote prop is passed,
    // definition count stands unchanged
    expect(f.note).toBeUndefined();
    const nov18 = countsFacts({ ...FACTS, now: new Date(2026, 10, 18) });
    expect(nov18.note).toBeUndefined();
    expect(nov18.nicotine).toBe(16);
  });
  test("invalid/future start is null, never a baked count", () => {
    expect(streakDay("nope")).toBeNull();
    expect(streakDay("2999-01-01", new Date(2026, 0, 1))).toBeNull();
    expect(countsText({ ...FACTS, now: new Date(2026, 11, 18) }))
      .toContain("● 96 days sober");
    expect(countsText({ ...FACTS, now: new Date(2026, 11, 18) }))
      .not.toContain("strict");
    expect(countsText({ ...FACTS, now: new Date(2026, 11, 18) }))
      .not.toContain("note");
    const html = countsHtml({ ...FACTS, now: new Date(2026, 11, 18) });
    expect(html).toContain("46</strong> days nicotine-free");
    expect(html).not.toContain("strict");
    expect(html).not.toContain("note");
  });
});

describe("countable facts type + count/day-count (oz 2027-01-01)", () => {
  test("countable schema: fields, direction enum fails loud, null unknown", () => {
    expect(FACTS_TYPES.countable.fields)
      .toEqual(["value", "label", "unit", "glyph", "direction"]);
    expect(countableFacts({ value: 3, label: "widgets", unit: "live",
      glyph: "■", direction: "up" }))
      .toEqual({ type: "countable", value: 3, label: "widgets",
        unit: "live", glyph: "■", direction: "up" });
    expect(countableFacts({ label: "x" }).value).toBeNull();
    expect(() => countableFacts({ direction: "sideways" }))
      .toThrow("unknown direction");
    expect(countText({ value: null, label: "sober", unit: "days",
      glyph: "●" })).toBe("● ? days sober");
    expect(countHtml({ value: 110, label: "sober", unit: "days",
      glyph: "●" })).toContain("<strong>● 110</strong> days sober");
  });
  test("day-count since/until boundary fixtures", () => {
    // known: 2026-12-18 = 96/46, 2027-01-01 = 110/60
    expect(dayCountValue("2026-09-14", "since", new Date(2026, 11, 18))).toBe(96);
    expect(dayCountValue("2026-11-03", "since", new Date(2026, 11, 18))).toBe(46);
    expect(dayCountValue("2026-09-14", "since", new Date(2027, 0, 1))).toBe(110);
    expect(dayCountValue("2026-11-03", "since", new Date(2027, 0, 1))).toBe(60);
    // since inclusive: start date day 1, day before null
    expect(dayCountValue("2027-01-01", "since", new Date(2027, 0, 1))).toBe(1);
    expect(dayCountValue("2027-01-02", "since", new Date(2027, 0, 1))).toBeNull();
    // until: date itself 0, tomorrow 1, past null
    expect(dayCountValue("2027-01-01", "until", new Date(2027, 0, 1))).toBe(0);
    expect(dayCountValue("2027-01-04", "until", new Date(2027, 0, 1))).toBe(3);
    expect(dayCountValue("2026-12-31", "until", new Date(2027, 0, 1))).toBeNull();
    expect(dayCountValue("nope", "since", new Date(2027, 0, 1))).toBeNull();
    expect(() => dayCountValue("2027-01-01", "around")).toThrow("unknown mode");
    const f = dayCountFacts({ date: "2027-01-04", mode: "until",
      label: "launch", glyph: "▸", now: new Date(2027, 0, 1) });
    expect(f).toMatchObject({ type: "countable", value: 3,
      direction: "down", unit: "days" });
    expect(dayCountText({ date: "2026-09-14", mode: "since",
      label: "sober", glyph: "●", now: new Date(2027, 0, 1) }))
      .toBe("● 110 days sober");
  });
  test("sober-counts is a composition of two day-counts, text floor", () => {
    expect(SOBER_COUNTS_COMPOSITION.kind).toBe("aggregate");
    expect(SOBER_COUNTS_COMPOSITION.children.map((c) => c.component))
      .toEqual(["day-count", "day-count"]);
    expect(SOBER_COUNTS_COMPOSITION.children.map((c) => c.props.date))
      .toEqual(["2026-09-14", "2026-11-03"]);
    // composition params alone render both counts (no private config)
    expect(countsText({ now: new Date(2027, 0, 1) }))
      .toBe("● 110 days sober\n◆ 60 days nicotine-free");
    const f = countsFacts({ now: new Date(2026, 11, 18) });
    expect(f.counts.map((c) => c.value)).toEqual([96, 46]);
    expect(f.counts.every((c) => c.type === "countable")).toBe(true);
    // count/day-count negotiate every face incl scriptable + text floor
    for (const id of ["count", "day-count"]) {
      const props = id === "count"
        ? { value: 3, label: "widgets", unit: "live", glyph: "■" }
        : { date: "2026-09-14", label: "sober", glyph: "●",
            now: new Date(2027, 0, 1) };
      for (const cap of ["ssr", "widget", "deck", "scriptable", "text"]) {
        const r = renderComponentAs(id, props, { capabilities: [cap] });
        expect(r.rendering).toBe(cap);
      }
      const floor = negotiateComponent(id, { capabilities: ["enhance"] });
      expect(floor.rendering).toBe("text");
    }
  });
});

describe("registry scriptable rendering", () => {
  test("sober-counts negotiates scriptable, text floor holds", () => {
    expect(validateComponentRegistry()).toBe(true);
    const n = negotiateComponent("sober-counts",
      { capabilities: ["scriptable", "text"] });
    expect(n.rendering).toBe("scriptable");
    const floor = negotiateComponent("sober-counts",
      { capabilities: ["deck"] });
    expect(floor.rendering).toBe("text");
    const r = renderComponentAs("sober-counts",
      { ...FACTS, now: new Date(2026, 11, 18) },
      { capabilities: ["scriptable"], family: "small" });
    expect(r.body.kind).toBe("scriptable");
    expect(r.body.losses).toEqual(SCRIPTABLE_ADAPTER.losses);
    expect(r.body.lines[0]).toContain("96 days sober");
  });
});

// mock scriptable runtime: capture widget text tree per family
async function runWidgetSource(source, family, extraGlobals = {}) {
  const texts = [];
  class Stack {
    addText(t) { texts.push(t);
      return { set font(v) {}, set textColor(v) {},
        set minimumScaleFactor(v) {} }; }
    addStack() { return new Stack(); }
    addSpacer() {}
    layoutVertically() {}
    layoutHorizontally() {}
  }
  const drawn = { texts: [], rects: [], paths: 0, images: 0 };
  class Stack2 extends Stack {
    addImage(img) { drawn.images++; return { set imageSize(v) {} }; }
  }
  class ListWidget extends Stack2 {
    setPadding() {}
  }
  const g = globalThis;
  const saved = { ListWidget: g.ListWidget, Color: g.Color,
    Font: g.Font, config: g.config, Script: g.Script,
    DrawContext: g.DrawContext, Path: g.Path, Size: g.Size,
    Rect: g.Rect, Point: g.Point };
  g.Size = class { constructor(w, h) { this.width = w; this.height = h; } };
  g.Rect = class { constructor(x, y, w, h) {
    this.x = x; this.y = y; this.width = w; this.height = h; } };
  g.Point = class { constructor(x, y) { this.x = x; this.y = y; } };
  g.Path = class { move() {} addLine() {} };
  g.DrawContext = class {
    setFillColor() {} setStrokeColor() {} setLineWidth() {}
    setLineDash() {} setFont() {} setTextColor() {}
    fillRect(r) { drawn.rects.push(r); }
    addPath() { drawn.paths++; }
    strokePath() {}
    drawTextInRect(t) { drawn.texts.push(t); }
    getImage() { return {}; }
  };
  let widget = null;
  g.ListWidget = ListWidget;
  g.Color = class { constructor(c) { this.c = c; } };
  g.Font = { boldSystemFont: (s) => s, systemFont: (s) => s };
  g.config = { widgetFamily: family, runsInWidget: true, runsInApp: false };
  g.Script = { setWidget: (w) => { widget = w; }, complete: () => {} };
  const savedExtra = {};
  for (const [k, v] of Object.entries(extraGlobals)) {
    savedExtra[k] = g[k]; g[k] = v;
  }
  try {
    eval(source);
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    Object.assign(g, saved);
    for (const k of Object.keys(extraGlobals)) {
      if (savedExtra[k] === undefined) delete g[k];
      else g[k] = savedExtra[k];
    }
  }
  return { widget, texts, drawn };
}

describe("widget script source", () => {
  test("1.0.1: every size renders counts, no note (oz 2027-01-01)", async () => {
    const src = countsWidgetSource(FACTS, "1.0.1");
    // note facts never ship to the phone in 1.0.1+
    expect(src).not.toContain(FACTS.nicotineNote.date);
    expect(src).not.toContain(FACTS.nicotineNote.label);
    expect(() => new Function(src)).not.toThrow();
    for (const family of ["small", "medium", "large", "accessoryRectangular"]) {
      const { widget, texts } = await runWidgetSource(src, family);
      expect(widget).toBeTruthy();
      expect(widget.refreshAfterDate instanceof Date).toBe(true);
      const joined = texts.join(" | ");
      expect(joined).toContain("sober");
      expect(joined).toContain("nicotine-free");
      expect(joined).not.toContain("strict");
      expect(joined).not.toContain("note 2026");
      if (family === "medium" || family === "large")
        expect(joined).toContain("casu · sober-counts v1.0.1");
    }
  });
  test("1.1.0: generic composition, params in script, face unchanged", async () => {
    const src = countsWidgetSource(null, "1.1.0");
    expect(src).toContain("composition of day-counts");
    expect(src).toContain("2026-09-14"); // params in composition (not private)
    expect(src).not.toContain("strict");
    expect(() => new Function(src)).not.toThrow();
    for (const family of ["small", "medium", "large", "accessoryRectangular"]) {
      const { widget, texts } = await runWidgetSource(src, family);
      expect(widget).toBeTruthy();
      const joined = texts.join(" | ");
      expect(joined).toContain("sober");
      expect(joined).toContain("nicotine-free");
      expect(joined).not.toContain("strict");
      if (family === "medium" || family === "large") {
        expect(joined).toContain("days sober");
        expect(joined).toContain("casu · sober-counts v1.1.0");
      }
      if (family === "large") {
        expect(joined).toContain("● sober since 2026-09-14");
        expect(joined).toContain("◆ nicotine-free since 2026-11-03");
      }
    }
  });
  test("rollback 1.0.0 keeps note, 0.9.0 has none (prior shapes)", async () => {
    const { texts: t100 } = await runWidgetSource(
      countsWidgetSource(FACTS, "1.0.0"), "medium");
    expect(t100.join(" ")).toContain("strict");
    const { texts } = await runWidgetSource(
      countsWidgetSource(FACTS, "0.9.0"), "medium");
    expect(texts.join(" ")).not.toContain("strict");
  });
  test("bootstrap contains no secret and no start dates", () => {
    expect(() => new Function(BOOTSTRAP_SOURCE)).not.toThrow();
    expect(BOOTSTRAP_SOURCE).not.toContain("2026-09-14");
    expect(BOOTSTRAP_SOURCE).not.toContain("2026-11-03");
    expect(BOOTSTRAP_SOURCE).toContain("Keychain");
    expect(BOOTSTRAP_SOURCE).toContain("manifest.json");
  });
});

describe("signed token", () => {
  test("mint/verify round-trip, tamper refused", () => {
    const t = mintToken("s3cret", "dev-1");
    expect(verifyToken("s3cret", t).sub).toBe("dev-1");
    expect(verifyToken("wrong", t)).toBeNull();
    expect(verifyToken("s3cret", t + "x")).toBeNull();
    expect(verifyToken("s3cret", "garbage")).toBeNull();
  });
});

describe("handler: enroll -> approve -> manifest -> pin -> revoke", () => {
  const vars = () => ({
    CASU_BASE: "/casu",
    CASU_ENV: "prod",
    CASU_SCRIPTABLE_STORE: path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "scriptable-")), "store.json"),
    CASU_SCRIPTABLE_SIGNING_SECRET: "test-signing",
    CASU_SCRIPTABLE_ADMIN_TOKEN: "test-admin",
    CASU_SCRIPTABLE_SOBER_SINCE: FACTS.soberSince,
    CASU_SCRIPTABLE_NICOTINE_SINCE: FACTS.nicotineSince,
    CASU_SCRIPTABLE_NICOTINE_NOTE_DATE: FACTS.nicotineNote.date,
    CASU_SCRIPTABLE_NICOTINE_NOTE_LABEL: FACTS.nicotineNote.label,
  });
  const call = (h, method, rel, { token, body } = {}) => {
    const url = new URL("https://api.example.test" + rel);
    return h(new Request(url, { method,
      headers: { "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }),
      url.pathname.replace(/^\/casu/, ""), url);
  };

  test("full flow with auth gates and rollback pin", async () => {
    const h = createScriptableHandler(vars());
    // unauth manifest/script 401
    expect((await call(h, "GET", "/casu/scriptable/manifest.json")).status)
      .toBe(401);
    expect((await call(h, "GET",
      "/casu/scriptable/script/sober-counts/1.0.0.js")).status).toBe(401);
    // enroll
    const secret = "a".repeat(64);
    const en = await call(h, "POST", "/casu/scriptable/enroll",
      { body: { label: "iphone", secret } });
    expect(en.status).toBe(201);
    const { pairing_code } = await en.json();
    expect(pairing_code).toMatch(/^\d{6}$/);
    // pending: no token yet
    const st1 = await (await call(h, "GET",
      "/casu/scriptable/enroll/status", { token: secret })).json();
    expect(st1.state).toBe("pending");
    expect(st1.token).toBeUndefined();
    // approve needs admin + right code
    expect((await call(h, "POST", "/casu/scriptable/approve",
      { body: { code: pairing_code } })).status).toBe(401);
    expect((await call(h, "POST", "/casu/scriptable/approve",
      { token: "test-admin", body: { code: "000000" === pairing_code
        ? "111111" : "000000" } })).status).toBe(404);
    const ap = await call(h, "POST", "/casu/scriptable/approve",
      { token: "test-admin", body: { code: pairing_code } });
    expect(ap.status).toBe(200);
    const { device_id } = await ap.json();
    // status now mints signed token
    const st2 = await (await call(h, "GET",
      "/casu/scriptable/enroll/status", { token: secret })).json();
    expect(st2.state).toBe("approved");
    expect(st2.token).toStartWith("v1.");
    // manifest + script with token
    const man = await (await call(h, "GET",
      "/casu/scriptable/manifest.json?component=sober-counts",
      { token: st2.token })).json();
    expect(man.component).toBe("sober-counts");
    expect(man.version).toBe("1.5.1");
    expect(man.script_url).toContain("/casu/scriptable/script/sober-counts/1.5.1.js");
    expect(man.script_url).toBe(
      "https://api.casuconsulto.click/casu/scriptable/script/sober-counts/1.5.1.js");
    expect(man.sha256).toMatch(/^[0-9a-f]{64}$/);
    const script = await call(h, "GET",
      "/casu/scriptable/script/sober-counts/1.5.1.js",
      { token: st2.token });
    expect(script.status).toBe(200);
    expect(await script.text()).toContain("buildCountsWidget");
    // rollback: pin 0.9.0, manifest points back
    const pin = await (await call(h, "POST", "/casu/scriptable/pin",
      { token: "test-admin",
        body: { component: "sober-counts", version: "0.9.0" } })).json();
    expect(pin.version).toBe("0.9.0");
    const man2 = await (await call(h, "GET",
      "/casu/scriptable/manifest.json", { token: st2.token })).json();
    expect(man2.version).toBe("0.9.0");
    // pin forward again, then revoke kills token
    await call(h, "POST", "/casu/scriptable/pin",
      { token: "test-admin",
        body: { component: "sober-counts", version: "1.5.1" } });
    await call(h, "POST", "/casu/scriptable/revoke",
      { token: "test-admin", body: { device_id } });
    expect((await call(h, "GET", "/casu/scriptable/manifest.json",
      { token: st2.token })).status).toBe(401);
  });

  test("unconfigured fails closed 503, health names it", async () => {
    const h = createScriptableHandler({ CASU_BASE: "/casu",
      CASU_SCRIPTABLE_STORE: path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "scriptable-")), "s.json") });
    expect((await call(h, "GET", "/casu/scriptable/manifest.json")).status)
      .toBe(503);
    const health = await (await call(h, "GET",
      "/casu/scriptable/health")).json();
    expect(health.configured).toBe(false);
  });
});

// ---------- status widget + multi-widget plumbing ----------

const STATUS_NOW = Date.parse("2027-01-01T18:00:00Z");
function registryFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scriptable-status-"));
  const file = path.join(dir, "registry-doctor.json");
  fs.writeFileSync(file, JSON.stringify({
    generated_at: "2027-01-01T15:36:00Z", // 2.4h before STATUS_NOW: stale
    status: { projects: 7, byType: {}, byTier: {} },
    doctor: {
      items: [
        { name: "alpha", type: "property", tier: "personal-canonical",
          hosting: "ec2", canonical_host: "alpha.example",
          preview_host: "alpha.preview.example",
          source_dir: "/secret/alpha", flags: [{ kind: "x" }] },
        { name: "beta", canonical_host: "beta.example" },
        { name: "gamma", canonical_host: "gamma.example" },
        { name: "delta", canonical_host: "delta.example" },
        { name: "eta", canonical_host: "alpha.example" }, // dup host
        { name: "epsilon", canonical_host: null,
          preview_host: "epsilon.preview.example" },
        { name: "zeta", tier: "retired",
          canonical_host: "zeta.example" },
      ],
      undeployed: { rows: [
        { property: "alpha", last_deploy: "2026-12-31T10:00:00Z",
          evidence: "audit" },
        { property: "beta", last_deploy: "2027-01-01T09:00:00Z",
          evidence: "ledger" },
        { property: "gamma", last_deploy: "2026-12-30T10:00:00Z",
          evidence: "audit" },
        { property: "epsilon", last_deploy: null, evidence: null },
      ] },
    },
  }));
  return file;
}
const statusFetch = (calls = []) => async (url, init = {}) => {
  calls.push(`${init.method || "GET"} ${url}`);
  if (String(url).endsWith("/units.json"))
    return { status: 200,
      json: async () => ({ failed: ["casu-maintenance.service"] }) };
  const host = new URL(url).hostname;
  const status = { "alpha.example": 200,
    "beta.example": init.method === "HEAD" ? 405 : 200,
    "gamma.example": 503, "delta.example": 404 }[host] ?? 500;
  return { status, body: { cancel: async () => {} } };
};
const statusVars = (file) => ({ CASU_ENV: "prod",
  CASU_REGISTRY_DOCTOR_FILE: file });

describe("status facts (registry-doctor + cached probe)", () => {
  test("cold render pending, then done: totals/down/unknown/deploys", async () => {
    resetStatusProbeCache();
    const file = registryFixture();
    const calls = [];
    const opts = { now: STATUS_NOW, fetchImpl: statusFetch(calls),
      publicBase: "https://api.example.test/casu" };
    const cold = await statusFacts(statusVars(file), opts);
    expect(cold.ok).toBe(true);
    expect(cold.env).toBe("prod");
    expect(cold.probe.state).toBe("pending"); // never blocks on probe
    expect(cold.totals).toEqual({ projects: 7, prod: 4, up: null,
      down: null, unknown: null, preview_only: 1, retired: 1 });
    expect(cold.registry.stale).toBe(true); // 2.4h > 2h, labeled
    expect(cold.registry.age_s).toBe(8640);
    const done = await statusFacts(statusVars(file),
      { ...opts, awaitProbe: true });
    expect(done.probe.state).toBe("done");
    expect(done.probe.hosts).toBe(4); // deduped, retired/preview excluded
    expect(done.totals.up).toBe(2); // alpha 200, beta 405 HEAD -> GET 200
    expect(done.totals.down).toBe(1);
    expect(done.totals.unknown).toBe(1); // delta 404, never down
    expect(done.down).toEqual([{ name: "gamma", host: "gamma.example",
      signal: "http 503", last_deploy: "2026-12-30T10:00:00Z",
      evidence: "audit" }]);
    expect(done.unknown).toEqual([{ name: "delta", signal: "http 404" }]);
    expect(done.failed_units).toEqual(["casu-maintenance.service"]);
    expect(done.recent_deploys.map((r) => r.name))
      .toEqual(["beta", "alpha", "gamma"]);
    expect(done.latest_deploy).toEqual(
      { name: "beta", at: "2027-01-01T09:00:00Z" });
    expect(calls).toContain("GET https://beta.example/");
    expect(calls.some((c) => c.includes("zeta"))).toBe(false);
    expect(calls.some((c) => c.includes("epsilon"))).toBe(false);
    const wire = JSON.stringify(done);
    expect(wire).not.toContain("/secret");
    expect(wire).not.toContain("source_dir");
    expect(wire).not.toContain("flags");
    // text floor: unknown distinct from down, stale labeled
    const text = statusText(done);
    expect(text).toContain("▲ 1 down · ● 2/4 up");
    expect(text).toContain("◆ delta · http 404 (unknown, not down)");
    expect(text).toContain("◆ registry stale");
    expect(statusText(cold)).toContain("◆ probe pending");
    expect(statusText(null)).toContain("▲ status unavailable");
  });

  test("missing/corrupt registry is unavailable, never zeros", async () => {
    resetStatusProbeCache();
    const missing = await statusFacts(
      statusVars("/nonexistent/registry-doctor.json"),
      { now: STATUS_NOW, fetchImpl: statusFetch() });
    expect(missing.ok).toBe(false);
    expect(missing.totals.projects).toBeNull();
    expect(missing.totals.down).toBeNull();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scriptable-status-"));
    const bad = path.join(dir, "registry-doctor.json");
    fs.writeFileSync(bad, JSON.stringify({ doctor: { items: "nope" } }));
    const corrupt = await statusFacts(statusVars(bad),
      { now: STATUS_NOW, fetchImpl: statusFetch() });
    expect(corrupt.ok).toBe(false);
    expect(corrupt.error).toContain("corrupt");
  });

  test("failed-units fetch failure is unknown (null), not none/down", async () => {
    resetStatusProbeCache();
    const file = registryFixture();
    const fetchImpl = async (url, init) => {
      if (String(url).endsWith("/units.json"))
        return { status: 500, json: async () => ({}) };
      return statusFetch()(url, init);
    };
    const f = await statusFacts(statusVars(file),
      { now: STATUS_NOW, fetchImpl, awaitProbe: true,
        publicBase: "https://api.example.test/casu" });
    expect(f.failed_units).toBeNull();
    expect(statusText(f)).toContain("◆ failed units unknown");
  });

  test("probe classification + error signals", async () => {
    for (const s of [200, 301, 401, 403])
      expect(classifyProbeStatus(s).state).toBe("up");
    expect(classifyProbeStatus(404).state).toBe("unknown");
    expect(classifyProbeStatus(429).state).toBe("unknown");
    expect(classifyProbeStatus(503).state).toBe("down");
    const dns = await probeHosts(["gone.example"], {
      fetchImpl: async () => {
        const e = new Error("getaddrinfo ENOTFOUND gone.example");
        e.code = "ENOTFOUND"; throw e;
      } });
    expect(dns.get("gone.example")).toEqual(
      { host: "gone.example", state: "down", signal: "dns" });
    const slow = await probeHosts(["slow.example"], {
      probeTimeoutMs: 5, fetchImpl: () => new Promise(() => {}) });
    expect(slow.get("slow.example").signal).toBe("timeout");
    expect(slow.get("slow.example").state).toBe("down");
  });
});

describe("status widget face", () => {
  const facts = {
    ok: true, component: "status", env: "prod",
    as_of: "2027-01-01T18:00:00Z",
    registry: { generated_at: "2027-01-01T15:36:00Z",
      age_s: 8640, stale: true },
    probe: { state: "done", at: "2027-01-01T17:59:00Z",
      age_s: 60, hosts: 4 },
    totals: { projects: 7, prod: 4, up: 2, down: 1, unknown: 1,
      preview_only: 1, retired: 1 },
    down: [{ name: "gamma", host: "gamma.example", signal: "http 503",
      last_deploy: "2026-12-30T10:00:00Z", evidence: "audit" }],
    unknown: [{ name: "delta", signal: "http 404" }],
    failed_units: ["casu-maintenance.service"],
    recent_deploys: [{ name: "beta", at: "2027-01-01T09:00:00Z",
      evidence: "ledger" }],
    latest_deploy: { name: "beta", at: "2027-01-01T09:00:00Z" },
  };
  test("every family renders shape+label, footer, ~15m refresh", async () => {
    const src = statusWidgetSource("1.0.0");
    expect(() => new Function(src)).not.toThrow();
    expect(src).not.toContain("gamma.example"); // facts never baked in
    const acc = await runWidgetSource(src, "accessoryRectangular",
      { __casuFacts: facts });
    expect(acc.texts.join(" ")).toContain("▲ 1 down · ● 2/4 up");
    const small = await runWidgetSource(src, "small",
      { __casuFacts: facts });
    expect(small.texts.join(" | ")).toContain("7 projects");
    expect(small.texts.join(" | ")).toContain("registry stale");
    expect(small.texts.join(" | ")).toContain("casu · status v1.0.0");
    const med = await runWidgetSource(src, "medium",
      { __casuFacts: facts });
    const medText = med.texts.join(" | ");
    expect(medText).toContain("▲ gamma · http 503");
    expect(medText).toContain("unknown: delta");
    expect(medText).toContain("latest deploy beta");
    expect(medText).toContain("casu · status v1.0.0");
    const mins = (med.widget.refreshAfterDate - Date.now()) / 60000;
    expect(mins).toBeGreaterThan(14);
    expect(mins).toBeLessThanOrEqual(15);
    const large = await runWidgetSource(src, "large",
      { __casuFacts: facts, __casuFactsNote: "◆ stale facts · cached 30m ago" });
    const largeText = large.texts.join(" | ");
    expect(largeText).toContain("registry stale"); // stale banner
    expect(largeText).toContain("▲ gamma · http 503 · gamma.example");
    expect(largeText).toContain("▸ beta · 2027-01-01 · ledger");
    expect(largeText).toContain("▲ failed units: casu-maintenance.service");
    expect(largeText).toContain("stale facts");
  });
  test("unavailable / pending / all-up are distinct states", async () => {
    const src = statusWidgetSource("1.0.0");
    const un = await runWidgetSource(src, "medium", { __casuFacts: null });
    expect(un.texts.join(" ")).toContain("▲ status unavailable");
    const pending = { ...facts, probe: { state: "pending", at: null,
        age_s: null, hosts: 4 },
      totals: { ...facts.totals, up: null, down: null, unknown: null },
      down: [], unknown: [] };
    const pen = await runWidgetSource(src, "accessoryRectangular",
      { __casuFacts: pending });
    expect(pen.texts.join(" ")).toContain("◆ probe pending");
    const allUp = { ...facts, down: [], unknown: [], failed_units: [],
      totals: { ...facts.totals, up: 4, down: 0, unknown: 0 } };
    const up = await runWidgetSource(src, "accessoryRectangular",
      { __casuFacts: allUp });
    expect(up.texts.join(" ")).toContain("● all up · 4/4");
    const upLarge = await runWidgetSource(src, "large",
      { __casuFacts: allUp });
    expect(upLarge.texts.join(" | ")).toContain("● no hosts down");
    expect(upLarge.texts.join(" | ")).toContain("● no failed units");
  });
  test("status negotiates scriptable, text floor holds", () => {
    expect(validateComponentRegistry()).toBe(true);
    const n = negotiateComponent("status",
      { capabilities: ["scriptable", "text"] });
    expect(n.rendering).toBe("scriptable");
    expect(negotiateComponent("status", { capabilities: ["deck"] })
      .rendering).toBe("text");
    expect(SCRIPTABLE_WIDGETS.status.latest).toBe("1.0.1");
    expect(SCRIPTABLE_WIDGETS.status.versions).toEqual(["1.0.0", "1.0.1"]);
  });
});

describe("handler: status manifest/facts, sober gate decoupled", () => {
  const call = (h, method, rel, { token, body } = {}) => {
    const url = new URL("https://api.example.test" + rel);
    return h(new Request(url, { method,
      headers: { "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }),
      url.pathname.replace(/^\/casu/, ""), url);
  };
  async function approvedToken(h) {
    const secret = "b".repeat(64);
    const en = await (await call(h, "POST", "/casu/scriptable/enroll",
      { body: { label: "iphone", secret } })).json();
    await call(h, "POST", "/casu/scriptable/approve",
      { token: "test-admin", body: { code: en.pairing_code } });
    const st = await (await call(h, "GET",
      "/casu/scriptable/enroll/status", { token: secret })).json();
    return st.token;
  }
  const baseVars = (file, extra = {}) => ({
    CASU_BASE: "/casu", CASU_ENV: "prod",
    CASU_SCRIPTABLE_STORE: path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "scriptable-")), "store.json"),
    CASU_SCRIPTABLE_SIGNING_SECRET: "test-signing",
    CASU_SCRIPTABLE_ADMIN_TOKEN: "test-admin",
    CASU_REGISTRY_DOCTOR_FILE: file, ...extra,
  });

  test("facts route auth-gated, manifest facts_url, pin works", async () => {
    resetStatusProbeCache();
    const h = createScriptableHandler(baseVars(registryFixture(), {
      CASU_SCRIPTABLE_SOBER_SINCE: FACTS.soberSince,
      CASU_SCRIPTABLE_NICOTINE_SINCE: FACTS.nicotineSince,
    }), { fetchImpl: statusFetch(), now: () => STATUS_NOW,
      awaitProbe: true });
    expect((await call(h, "GET",
      "/casu/scriptable/facts/status.json")).status).toBe(401);
    const token = await approvedToken(h);
    const man = await (await call(h, "GET",
      "/casu/scriptable/manifest.json?component=status",
      { token })).json();
    expect(man.version).toBe("1.0.1");
    expect(man.facts_url).toBe(
      "https://api.casuconsulto.click/casu/scriptable/facts/status.json");
    expect(man.sha256).toMatch(/^[0-9a-f]{64}$/);
    const countsMan = await (await call(h, "GET",
      "/casu/scriptable/manifest.json?component=sober-counts",
      { token })).json();
    expect(countsMan.facts_url).toBeUndefined();
    const script = await call(h, "GET",
      "/casu/scriptable/script/status/1.0.0.js", { token });
    expect(script.status).toBe(200);
    const scriptText = await script.text();
    expect(scriptText).toContain("buildStatusWidget");
    expect(scriptText).not.toContain(token); // token never in script
    expect(scriptText).not.toContain("gamma.example");
    const factsRes = await call(h, "GET",
      "/casu/scriptable/facts/status.json", { token });
    expect(factsRes.status).toBe(200);
    const facts = await factsRes.json();
    expect(facts.component).toBe("status");
    expect(facts.totals.down).toBe(1);
    expect((await call(h, "GET",
      "/casu/scriptable/facts/sober-counts.json", { token })).status)
      .toBe(404);
    const pin = await (await call(h, "POST", "/casu/scriptable/pin",
      { token: "test-admin",
        body: { component: "status", version: "1.0.0" } })).json();
    expect(pin.version).toBe("1.0.0");
    expect(pin.facts_url).toContain("/facts/status.json");
  });

  test("sober-counts env 503 never blocks status", async () => {
    resetStatusProbeCache();
    const h = createScriptableHandler(baseVars(registryFixture()),
      { fetchImpl: statusFetch(), now: () => STATUS_NOW,
        awaitProbe: true });
    const token = await approvedToken(h);
    const man = await (await call(h, "GET",
      "/casu/scriptable/manifest.json?component=status",
      { token })).json();
    expect(man.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await call(h, "GET",
      "/casu/scriptable/script/status/1.0.0.js", { token })).status)
      .toBe(200);
    expect((await call(h, "GET",
      "/casu/scriptable/facts/status.json", { token })).status).toBe(200);
    // sober-counts 1.2.0 dispatcher needs no private config
    // (oz 2027-01-01: dates not private, params in composition)
    expect((await call(h, "GET",
      "/casu/scriptable/script/sober-counts/1.2.0.js", { token })).status)
      .toBe(200);
    const countsMan = await (await call(h, "GET",
      "/casu/scriptable/manifest.json?component=sober-counts",
      { token })).json();
    expect(countsMan.version).toBe("1.5.1");
    expect(countsMan.sha256).toMatch(/^[0-9a-f]{64}$/);
    // legacy <=1.0.1 rollback shapes still fail closed
    // without their private-config env
    expect((await call(h, "GET",
      "/casu/scriptable/script/sober-counts/1.0.1.js", { token })).status)
      .toBe(503);
  });
});

// mock scriptable runtime: dispatcher parameter selection +
// facts fetch/cache/offline against an in-memory icloud
// folder. default source is the served entry script
// (sober-counts 1.2.0 dispatcher) the dumb bootstrap evals.
async function runBootstrap({ parameter, routes, files = new Map(),
  localSeed = new Map(),
  modified = new Map(), writeMode = null, runsInApp = false,
  alertPicks = [], textFields = [],
  source = countsWidgetSource(null, "1.5.1") }) {
  const g = globalThis;
  const texts = [], requests = [], alerts = [], safari = [],
    tableRows = [], requestBodies = [], webViews = [];
  class Stack {
    addText(t) { texts.push(t);
      return { set font(v) {}, set textColor(v) {},
        set minimumScaleFactor(v) {} }; }
    addStack() { return new Stack(); }
    addSpacer() {}
    layoutVertically() {}
    layoutHorizontally() {}
  }
  class ListWidget extends Stack { setPadding() {} }
  const localFiles = new Map(localSeed);
  const mkFm = (store, throws) => ({
    joinPath: (a, b) => `${a}/${b}`,
    documentsDirectory: () => "docs",
    fileExists: (p) => store.has(p) || p === "docs/casu-widgets",
    createDirectory: () => {},
    readString: (p) => store.get(p),
    writeString: (p, s) => {
      if (throws) throw new Error("failed writing to disk");
      store.set(p, s); modified.set(p, new Date());
    },
    downloadFileFromiCloud: async () => {},
    modificationDate: (p) => modified.get(p) || null,
  });
  const fm = mkFm(files,
    writeMode === "icloud-throws" || writeMode === "all-throw");
  const localFm = mkFm(localFiles, writeMode === "all-throw");
  class Request {
    constructor(url) { this.url = url; }
    async loadString() {
      requests.push(this.url);
      if (this.body) requestBodies.push(this.body);
      const r = routes(this.url);
      if (r instanceof Error) throw r;
      this.response = { statusCode: r.status };
      return typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    }
  }
  const keychain = new Map([["casu.scriptable.token", "tok-123"]]);
  const saved = {};
  const set = (k, v) => { saved[k] = g[k]; g[k] = v; };
  set("FileManager", { iCloud: () => fm, local: () => localFm });
  set("Keychain", { contains: (k) => keychain.has(k),
    get: (k) => keychain.get(k), set: (k, v) => keychain.set(k, v),
    remove: (k) => keychain.delete(k) });
  set("Request", Request);
  set("ListWidget", ListWidget);
  set("Color", class { constructor(c) { this.c = c; } });
  set("Font", { boldSystemFont: (s) => s, systemFont: (s) => s });
  set("config", { widgetFamily: "medium", runsInWidget: !runsInApp,
    runsInApp });
  set("Script", { setWidget: () => {}, complete: () => {} });
  set("args", { widgetParameter: parameter });
  set("UUID", { string: () => "uuid" });
  set("Alert", class {
    constructor() { this.actions = []; this.fields = [];
      alerts.push(this); }
    addAction(a) { this.actions.push(a); }
    addCancelAction(a) { this.cancel = a; }
    addTextField(ph) { this.fields.push(ph); }
    textFieldValue(i) { return textFields[i] || ""; }
    async presentAlert() { return alertPicks.shift() ?? 0; }
    async presentSheet() { return alertPicks.shift() ?? -1; }
  });
  set("Safari", { open: (u) => safari.push(u) });
  set("WebView", class {
    async loadURL(u) { this.url = u; webViews.push(u); }
    async present() {}
  });
  set("UITable", class {
    addRow(r) { tableRows.push(r.cells); }
    async present() {}
  });
  set("UITableRow", class {
    addText(a, b) { this.cells = [a, b]; }
  });
  delete g.__seen; delete g.__casuFacts;
  delete g.__casuFactsNote; delete g.__casuStatusNote;
  try {
    eval(source);
    await new Promise((r) => setTimeout(r, 30));
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete g[k]; else g[k] = v;
    }
  }
  return { texts, requests, files, localFiles, seen: g.__seen,
    alerts, safari, tableRows, requestBodies, webViews };
}
const seenScript = "globalThis.__seen = { facts: globalThis.__casuFacts," +
  " factsNote: globalThis.__casuFactsNote," +
  " statusNote: globalThis.__casuStatusNote }; Script.complete();";
const bootstrapRoutes = (factsResponse) => (url) => {
  if (url.includes("/manifest.json")) {
    const component = new URL(url).searchParams.get("component");
    return { status: 200, body: { ok: true, component,
      version: component === "status" ? "1.0.0" : "1.0.1",
      script_url: "https://x/script.js",
      ...(component === "status"
        ? { facts_url: "https://x/facts/status.json" } : {}) } };
  }
  if (url.includes("/facts/")) return factsResponse;
  if (url.includes("/script/")) return { status: 200, body: seenScript };
  return { status: 404, body: { ok: false } };
};

describe("dispatcher: parameter + facts cache/offline", () => {
  test("parameter selects status (trimmed), facts fetched + cached", async () => {
    const facts = { ok: true, component: "status", totals: {} };
    const r = await runBootstrap({ parameter: " status ",
      routes: bootstrapRoutes({ status: 200, body: facts }) });
    expect(r.requests.some((u) => u.includes("component=status")))
      .toBe(true);
    expect(r.requests.some((u) => u.includes("/facts/status.json")))
      .toBe(true);
    expect(r.seen.facts).toEqual(facts);
    expect(r.seen.factsNote).toBeNull();
    expect(JSON.parse(r.localFiles.get(
      "docs/casu-widgets/status.facts.json"))).toEqual(facts);
  });
  test("blank parameter renders counts in place, no fetch", async () => {
    const r = await runBootstrap({ parameter: "",
      routes: bootstrapRoutes({ status: 500, body: {} }) });
    expect(r.requests.length).toBe(0);
    const joined = r.texts.join(" | ");
    expect(joined).toContain("days sober");
    expect(joined).toContain("days nicotine-free");
    expect(joined).toContain("casu · sober-counts v1.5.1");
  });
  test("sober-counts parameter renders counts, no fetch", async () => {
    const r = await runBootstrap({ parameter: " sober-counts ",
      routes: bootstrapRoutes({ status: 500, body: {} }) });
    expect(r.requests.length).toBe(0);
    expect(r.texts.join(" ")).toContain("days sober");
  });
  test("counts face unchanged from 1.1.0 but footer version", async () => {
    const before = await runWidgetSource(
      countsWidgetSource(null, "1.1.0"), "medium");
    const after = await runBootstrap({ parameter: "",
      routes: () => new Error("no fetch expected") });
    expect(after.texts.map((t) => t.replace("v1.5.1", "v1.1.0")))
      .toEqual(before.texts);
  });
  test("unknown component is a named error widget, no crash", async () => {
    const r = await runBootstrap({ parameter: "nope",
      routes: () => ({ status: 404,
        body: { ok: false, error: "unknown component: nope" } }) });
    const joined = r.texts.join(" ");
    expect(joined).toContain("unknown component");
    expect(joined).toContain("parameter: nope");
    expect(joined).toContain("status, today, queue, battery");
  });
  test("dispatchTarget: blank/counts/component/invalid", () => {
    expect(dispatchTarget("")).toEqual({ kind: "counts" });
    expect(dispatchTarget(null)).toEqual({ kind: "counts" });
    expect(dispatchTarget(" sober-counts ")).toEqual({ kind: "counts" });
    expect(dispatchTarget(" battery "))
      .toEqual({ kind: "component", id: "battery" });
    expect(dispatchTarget("../etc").kind).toBe("invalid");
  });
  test("facts failure serves cache stale, cache not overwritten", async () => {
    const cached = { ok: true, component: "status",
      as_of: "2027-01-01T17:30:00Z", totals: { down: 1 } };
    const files = new Map([["docs/casu-widgets/status.facts.json",
      JSON.stringify(cached)]]);
    const modified = new Map([["docs/casu-widgets/status.facts.json",
      new Date(Date.now() - 30 * 60000)]]);
    const r = await runBootstrap({ parameter: "status",
      localSeed: files, modified,
      routes: bootstrapRoutes({ status: 503,
        body: { ok: false, error: "registry-doctor not published yet" } }) });
    expect(r.seen.facts).toEqual(cached);
    expect(r.seen.factsNote).toContain("◆ stale facts · cached 30m ago");
    expect(r.localFiles.get("docs/casu-widgets/status.facts.json"))
      .toBe(JSON.stringify(cached));
  });
  test("facts failure, no cache: facts null + unavailable note", async () => {
    const r = await runBootstrap({ parameter: "status",
      routes: bootstrapRoutes(new Error("network down")) });
    // facts request throws inside dispatcher req -> stale path
    expect(r.seen.facts).toBeNull();
    expect(r.seen.factsNote).toContain("◆ facts unavailable");
  });
  test("offline: cached script + cached facts, both labeled", async () => {
    const cached = { ok: true, component: "status", totals: {} };
    const files = new Map([
      ["docs/casu-widgets/status.js", seenScript],
      ["docs/casu-widgets/status.facts.json", JSON.stringify(cached)],
    ]);
    const modified = new Map([["docs/casu-widgets/status.facts.json",
      new Date(Date.now() - 2 * 3600000)]]);
    const r = await runBootstrap({ parameter: "status",
      localSeed: files, modified,
      routes: () => new Error("offline") });
    expect(r.seen.facts).toEqual(cached);
    expect(r.seen.factsNote).toContain("stale facts · cached 2h ago");
    expect(r.seen.statusNote).toContain("◆ offline · cached widget");
  });
  test("cache local-only: icloud never written, fresh render",
    async () => {
      // oz 2027-01-01 18:38 + 19:23 cst: disk-write failures,
      // phone storage full, icloud folder unavailable.
      // dispatcher cache is local FileManager only.
      const facts = { ok: true, component: "status", totals: {} };
      const r = await runBootstrap({ parameter: "status",
        writeMode: "icloud-throws",
        routes: bootstrapRoutes({ status: 200, body: facts }) });
      expect(r.seen.facts).toEqual(facts);
      expect(r.seen.statusNote).toBeNull();
      expect(r.seen.factsNote).toBeNull();
      expect(JSON.parse(r.localFiles.get(
        "docs/casu-widgets/status.facts.json"))).toEqual(facts);
      expect(r.localFiles.has("docs/casu-widgets/status.js")).toBe(true);
      expect(r.files.size).toBe(0); // icloud untouched
    });
  test("all writes throw: fresh render, cache-write-failed labels",
    async () => {
      const facts = { ok: true, component: "status", totals: {} };
      const r = await runBootstrap({ parameter: "status",
        writeMode: "all-throw",
        routes: bootstrapRoutes({ status: 200, body: facts }) });
      expect(r.seen.facts).toEqual(facts);
      expect(r.seen.statusNote).toContain(
        "◆ cache write failed · fresh widget · failed writing to disk");
      expect(r.seen.statusNote).not.toContain("offline");
      expect(r.seen.factsNote).toContain(
        "◆ cache write failed · fresh facts · failed writing to disk");
    });
  test("invalid parameter is a named message, no fetch", async () => {
    const r = await runBootstrap({ parameter: "../etc",
      routes: bootstrapRoutes({ status: 200, body: {} }) });
    expect(r.texts.join(" ")).toContain("bad widget parameter");
    expect(r.requests.length).toBe(0);
  });
  test("bootstrap is a dumb loader: no opinion, no secret", () => {
    // oz 2027-01-01 18:26 cst: bootstrapper just loads the
    // entry script; selection lives server-side, so the
    // bootstrap never reads the parameter or fetches facts.
    expect(BOOTSTRAP_SOURCE).not.toContain("widgetParameter");
    expect(BOOTSTRAP_SOURCE).not.toContain("__casuFacts");
    expect(BOOTSTRAP_SOURCE).not.toContain("facts_url");
    expect(BOOTSTRAP_SOURCE).toContain('COMPONENT = "sober-counts"');
    expect(BOOTSTRAP_SOURCE).not.toContain("2026-09-14");
  });
  test("dumb bootstrap evals entry script whatever the parameter", async () => {
    for (const parameter of ["", "status", "battery"]) {
      const r = await runBootstrap({ parameter,
        source: BOOTSTRAP_SOURCE,
        routes: bootstrapRoutes({ status: 200, body: {} }) });
      expect(r.requests.some((u) =>
        u.includes("component=sober-counts"))).toBe(true);
      expect(r.requests.some((u) => u.includes("/facts/"))).toBe(false);
    }
  });
});

// ---------- today widget: lkg agenda + bus plan ----------
// synthetic fixtures only: no real appointments anywhere here.

const TODAY_NOW = Date.parse("2027-01-02T16:00:00Z"); // 10:00 chicago
function producerPayload(over = {}) {
  const chain = (leave, arrive, slack) => ({
    leave, arrive_at: arrive, slack_min: slack, realtime: true,
    score: 99, pattern_id: "junk-pattern", note: "junk-note",
    components: [{ junk: true }], reasons: ["junk-reason"],
    legs: [{ mode: "bus", route: "7", depart: leave,
      arrive, from: "Alpha Stop", to: "Beta Stop",
      realtime: true, junk_leg: "x" }],
  });
  return {
    ok: true,
    data: {
      agenda: { live: true, travelEvents: [{ junk: 1 }],
        agenda: {
          today: [
            { time: "09:00", title: "Synthetic Past", detail: "done" },
            { time: "17:00", title: "Synthetic Next", detail: "bring card" },
            { time: "19:30", title: "Synthetic Later", detail: "" },
          ],
          upcoming: [1, 2, 3, 4].map((n) => ({
            date: `2027-01-0${n + 2}`, title: `Synthetic Up ${n}`,
            detail: "" })),
        } },
      travel: { date: "2027-01-02",
        generated_at: "2027-01-02T15:55:00Z", source: "synthetic",
        realtime: true,
        items: [{ name: "Synthetic Next", start: "17:00",
          end: "18:00", place: "Beta", destination_id: "junk-dest",
          out: { junk: 1 }, back: { junk: 2 },
          chains: [
            chain("16:50", "17:10", 1),
            chain("16:20", "16:45", 15),
            chain("16:35", "16:58", 2),
            chain("15:50", "16:15", 45),
          ],
          chosen: chain("16:20", "16:45", 15),
          return_chain: chain("18:10", "18:35", 5),
          fallback: "synthetic fallback text",
        }] },
      affect: { junk: "never read" },
    },
    meta: { freshness: {
      agenda: { state: "live", fetchedAt: "2027-01-02T15:58:00Z" },
      travel: { state: "stale", fetchedAt: "2027-01-02T15:55:00Z" },
    } },
    ...over,
  };
}
const todayFetch = (payload, calls = []) => async (url, init = {}) => {
  calls.push({ url: String(url), headers: init.headers || {} });
  return { status: 200, json: async () => payload };
};
const todayVars = { DASHBOARD_PRODUCER_TOKEN: "test-dash-token" };

describe("today facts (producer-feed lkg extraction + trim)", () => {
  test("extracts agenda/travel/freshness, trims junk, caps", async () => {
    resetTodayFactsCache();
    const calls = [];
    const f = await todayFacts(todayVars,
      { now: TODAY_NOW, fetchImpl: todayFetch(producerPayload(), calls) });
    expect(f.ok).toBe(true);
    expect(f.component).toBe("today");
    expect(f.date).toBe("2027-01-02");
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe(
      "https://dashboard.casuconsulto.click/api/dashboard/producer-feed?scope=public");
    expect(calls[0].headers.authorization).toBe("Bearer test-dash-token");
    expect(f.agenda.state).toBe("live");
    expect(f.agenda.fetched_at).toBe("2027-01-02T15:58:00Z");
    expect(f.agenda.today.map((e) => e.title))
      .toEqual(["Synthetic Past", "Synthetic Next", "Synthetic Later"]);
    expect(f.agenda.upcoming.length).toBe(3); // cap 3
    expect(f.travel.state).toBe("stale");
    expect(f.travel.realtime).toBe(true);
    const item = f.travel.items[0];
    expect(item.chosen.leave).toBe("16:20");
    expect(item.next.map((c) => c.leave)).toEqual(["16:35", "16:50"]);
    expect(item.return_chain.leave).toBe("18:10");
    expect(item.fallback).toBe("synthetic fallback text");
    expect(item.chosen.legs).toEqual([{ mode: "bus", route: "7",
      depart: "16:20", arrive: "16:45",
      from: "Alpha Stop", to: "Beta Stop" }]);
    const wire = JSON.stringify(f);
    for (const junk of ["junk-pattern", "junk-note", "junk-reason",
      "junk-dest", "junk_leg", "components", "pattern_id",
      "destination_id", "affect", "test-dash-token"])
      expect(wire).not.toContain(junk);
    expect(wire.length).toBeLessThan(4096);
    // brief memo: second call inside ttl does not refetch
    const again = await todayFacts(todayVars,
      { now: TODAY_NOW + 30000,
        fetchImpl: todayFetch(producerPayload(), calls) });
    expect(again).toBe(f);
    expect(calls.length).toBe(1);
    // text floor: stale labeled, as-of shown, bus line present
    const text = todayText(f);
    expect(text).toContain("◆ stale");
    expect(text).toContain("as of 2027-01-02T15:55:00Z");
    expect(text).toContain("leave 16:20");
    expect(todayText(null)).toContain("▲ today unavailable");
  });

  test("unavailable shapes: token, http, unreachable, both-down", async () => {
    resetTodayFactsCache();
    const noToken = await todayFacts({}, { now: TODAY_NOW,
      fetchImpl: todayFetch(producerPayload()) });
    expect(noToken.ok).toBe(false);
    expect(noToken.agenda.state).toBe("unavailable");
    expect(noToken.travel.items).toEqual([]);
    const http = await todayFacts(todayVars, { now: TODAY_NOW,
      fetchImpl: async () => ({ status: 500, json: async () => ({}) }) });
    expect(http.ok).toBe(false);
    expect(http.error).toContain("http 500");
    const down = await todayFacts(todayVars, { now: TODAY_NOW,
      fetchImpl: async () => { throw new Error("connect ECONNREFUSED"); } });
    expect(down.ok).toBe(false);
    expect(down.error).toContain("unreachable");
    const bothDown = producerPayload();
    bothDown.meta.freshness.agenda.state = "unavailable";
    bothDown.meta.freshness.travel.state = "unavailable";
    const bd = await todayFacts(todayVars, { now: TODAY_NOW,
      fetchImpl: todayFetch(bothDown) });
    expect(bd.ok).toBe(false);
  });

  test("partial: travel unavailable is ok:true, distinct from empty", async () => {
    resetTodayFactsCache();
    const p = producerPayload();
    p.meta.freshness.travel.state = "unavailable";
    const f = await todayFacts(todayVars,
      { now: TODAY_NOW, fetchImpl: todayFetch(p) });
    expect(f.ok).toBe(true);
    expect(f.travel.state).toBe("unavailable");
    expect(f.travel.items).toEqual([]);
    expect(f.agenda.today.length).toBe(3);
    expect(todayText(f)).toContain("▲ bus plan unavailable");
    // date falls back to agenda fetchedAt chicago date
    const p2 = producerPayload();
    delete p2.data.travel.date;
    resetTodayFactsCache();
    const f2 = await todayFacts(todayVars,
      { now: TODAY_NOW, fetchImpl: todayFetch(p2) });
    expect(f2.date).toBe("2027-01-02");
    // CASU_SCRIPTABLE_DASH_TOKEN wins over DASHBOARD_PRODUCER_TOKEN
    resetTodayFactsCache();
    const calls = [];
    await todayFacts({ CASU_SCRIPTABLE_DASH_TOKEN: "a-token",
      DASHBOARD_PRODUCER_TOKEN: "b-token",
      CASU_SCRIPTABLE_DASH_BASE: "https://dash.example.test/" },
      { now: TODAY_NOW, fetchImpl: todayFetch(producerPayload(), calls) });
    expect(calls[0].url).toStartWith("https://dash.example.test/");
    expect(calls[0].headers.authorization).toBe("Bearer a-token");
  });
});

describe("today widget face", () => {
  const iso = (ms) => new Date(ms).toISOString();
  const chicagoDate = (ms) => {
    const parts = new Intl.DateTimeFormat("en-CA",
      { timeZone: "America/Chicago", year: "numeric",
        month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
    const get = (t) => parts.find((p) => p.type === t).value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  };
  function faceFacts(over = {}) {
    const now = Date.now();
    const chain = (leaveMs) => ({ leave: iso(leaveMs),
      arrive_at: iso(leaveMs + 25 * 60000), slack_min: 12,
      realtime: false,
      legs: [{ mode: "bus", route: "7", depart: iso(leaveMs),
        arrive: iso(leaveMs + 25 * 60000),
        from: "Alpha Stop", to: "Beta Stop" }] });
    return { ok: true, component: "today", date: chicagoDate(now),
      served_at: iso(now),
      agenda: { state: "live", fetched_at: iso(now - 2 * 60000),
        today: [
          { time: iso(now - 3600000), title: "Synthetic Past", detail: "" },
          { time: iso(now + 2 * 3600000), title: "Synthetic Next",
            detail: "bring card" },
          { time: iso(now + 4 * 3600000), title: "Synthetic Later",
            detail: "" },
        ],
        upcoming: [{ date: "2099-01-03", title: "Synthetic Up",
          detail: "" }] },
      travel: { state: "live", fetched_at: iso(now - 2 * 60000),
        generated_at: iso(now - 5 * 60000), realtime: false,
        items: [{ name: "Synthetic Next",
          start: iso(now + 2 * 3600000), end: null, place: "Beta",
          chosen: chain(now + 90 * 60000),
          next: [chain(now + 105 * 60000)],
          return_chain: chain(now + 3 * 3600000),
          fallback: "synthetic fallback text" }] },
      ...over };
  }

  test("every family: next event + leave-by, as-of, footer", async () => {
    const src = todayWidgetSource("1.0.0");
    expect(() => new Function(src)).not.toThrow();
    expect(src).not.toContain("Synthetic Next"); // facts never baked
    const facts = faceFacts();
    const acc = await runWidgetSource(src, "accessoryRectangular",
      { __casuFacts: facts });
    expect(acc.texts.join(" ")).toContain("Synthetic Next");
    expect(acc.texts.join(" ")).toContain("leave");
    expect(acc.texts.join(" ")).toContain("as of");
    const small = await runWidgetSource(src, "small",
      { __casuFacts: facts });
    expect(small.texts.join(" | ")).toContain("Synthetic Next");
    expect(small.texts.join(" | ")).toContain("3 events today");
    expect(small.texts.join(" | ")).toContain("casu · today v1.0.0");
    const med = await runWidgetSource(src, "medium",
      { __casuFacts: facts });
    const medText = med.texts.join(" | ");
    expect(medText).toContain("■ today · as of");
    expect(medText).toContain("Synthetic Past");
    expect(medText).toContain("past");
    expect(medText).toContain("leave");
    expect(medText).toContain("7");
    expect(medText).toContain("slack 12m");
    // refresh: min(next leave +90m, next event +2h, +30m) = +30m
    const mins = (med.widget.refreshAfterDate - Date.now()) / 60000;
    expect(mins).toBeGreaterThan(29);
    expect(mins).toBeLessThanOrEqual(30);
    const large = await runWidgetSource(src, "large",
      { __casuFacts: facts });
    const largeText = large.texts.join(" | ");
    expect(largeText).toContain("Alpha Stop");
    expect(largeText).toContain("next departures");
    expect(largeText).toContain("return leave");
    expect(largeText).toContain("fallback: synthetic fallback text");
    expect(largeText).toContain("upcoming");
    expect(largeText).toContain("Synthetic Up");
  });

  test("stale / yesterday / unavailable / empty / no-bus distinct", async () => {
    const src = todayWidgetSource("1.0.0");
    const now = Date.now();
    const stale = faceFacts();
    stale.agenda.fetched_at = iso(now - 20 * 60000);
    stale.travel.fetched_at = iso(now - 20 * 60000);
    const st = await runWidgetSource(src, "medium",
      { __casuFacts: stale });
    expect(st.texts.join(" | ")).toContain("◆ stale · today · as of");
    const staleState = faceFacts();
    staleState.travel.state = "stale";
    const ss = await runWidgetSource(src, "medium",
      { __casuFacts: staleState });
    expect(ss.texts.join(" | ")).toContain("◆ stale");
    const yesterday = faceFacts();
    yesterday.date = chicagoDate(now - 86400000);
    const y = await runWidgetSource(src, "medium",
      { __casuFacts: yesterday });
    expect(y.texts.join(" | ")).toContain("▲ yesterday's plan · as of");
    const un = await runWidgetSource(src, "medium", { __casuFacts: null });
    expect(un.texts.join(" ")).toContain("▲ today unavailable");
    const empty = faceFacts();
    empty.agenda.today = [];
    empty.travel.items = [];
    const em = await runWidgetSource(src, "medium",
      { __casuFacts: empty });
    expect(em.texts.join(" | ")).toContain("● no events today");
    const agendaDown = faceFacts();
    agendaDown.agenda = { state: "unavailable", fetched_at: null,
      today: [], upcoming: [] };
    const ad = await runWidgetSource(src, "medium",
      { __casuFacts: agendaDown });
    expect(ad.texts.join(" | ")).toContain("▲ agenda unavailable");
    expect(ad.texts.join(" | ")).not.toContain("no events today");
    const noBus = faceFacts();
    noBus.travel.items = [];
    const nb = await runWidgetSource(src, "medium",
      { __casuFacts: noBus });
    expect(nb.texts.join(" | ")).toContain("■ no bus plan for this");
    const travelDown = faceFacts();
    travelDown.travel = { state: "unavailable", fetched_at: null,
      generated_at: null, realtime: false, items: [] };
    const td = await runWidgetSource(src, "medium",
      { __casuFacts: travelDown });
    expect(td.texts.join(" | ")).toContain("▲ bus plan unavailable");
    expect(td.texts.join(" | ")).not.toContain("no bus plan for this");
    const noChain = faceFacts();
    noChain.travel.items[0].chosen = null;
    noChain.travel.items[0].next = [];
    const nc = await runWidgetSource(src, "medium",
      { __casuFacts: noChain });
    expect(nc.texts.join(" | ")).toContain("◆ no bus chain for this");
  });

  test("passed leave-by drops to next chain; refresh at leave-by", async () => {
    const src = todayWidgetSource("1.0.0");
    const now = Date.now();
    const facts = faceFacts();
    facts.travel.items[0].chosen.leave = iso(now - 10 * 60000);
    facts.travel.items[0].next[0].leave = iso(now + 10 * 60000);
    const med = await runWidgetSource(src, "medium",
      { __casuFacts: facts });
    const mins = (med.widget.refreshAfterDate - Date.now()) / 60000;
    expect(mins).toBeGreaterThan(9);
    expect(mins).toBeLessThanOrEqual(10);
    // HH:MM plan times parse against the plan date (device-local;
    // pin plan date to device date so the subcase is tz-stable)
    const hhmm = faceFacts();
    const d = new Date();
    hhmm.date = `${d.getFullYear()}-${String(d.getMonth() + 1)
      .padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    hhmm.agenda.today = [{ time: "23:59", title: "Synthetic Late",
      detail: "" }];
    hhmm.travel.items = [];
    const hm = await runWidgetSource(src, "medium",
      { __casuFacts: hhmm });
    expect(hm.texts.join(" | ")).toContain("23:59 Synthetic Late");
  });

  test("today negotiates scriptable, private text floor", () => {
    expect(validateComponentRegistry()).toBe(true);
    expect(negotiateComponent("today",
      { capabilities: ["scriptable", "text"] }).rendering)
      .toBe("scriptable");
    expect(negotiateComponent("today", { capabilities: ["deck"] })
      .rendering).toBe("text");
    expect(SCRIPTABLE_WIDGETS.today.latest).toBe("1.0.1");
    expect(SCRIPTABLE_WIDGETS.today.versions).toEqual(["1.0.0", "1.0.1"]);
  });
});

describe("handler: today manifest/facts auth-gated", () => {
  const call = (h, method, rel, { token, body } = {}) => {
    const url = new URL("https://api.example.test" + rel);
    return h(new Request(url, { method,
      headers: { "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }),
      url.pathname.replace(/^\/casu/, ""), url);
  };
  test("401 unauth, facts_url manifest, trimmed facts, no token leak",
    async () => {
      resetTodayFactsCache();
      const h = createScriptableHandler({
        CASU_BASE: "/casu", CASU_ENV: "prod",
        CASU_SCRIPTABLE_STORE: path.join(
          fs.mkdtempSync(path.join(os.tmpdir(), "scriptable-")),
          "store.json"),
        CASU_SCRIPTABLE_SIGNING_SECRET: "test-signing",
        CASU_SCRIPTABLE_ADMIN_TOKEN: "test-admin",
        DASHBOARD_PRODUCER_TOKEN: "test-dash-token",
      }, { fetchImpl: todayFetch(producerPayload()),
        now: () => TODAY_NOW });
      expect((await call(h, "GET",
        "/casu/scriptable/facts/today.json")).status).toBe(401);
      const secret = "c".repeat(64);
      const en = await (await call(h, "POST", "/casu/scriptable/enroll",
        { body: { label: "iphone", secret } })).json();
      await call(h, "POST", "/casu/scriptable/approve",
        { token: "test-admin", body: { code: en.pairing_code } });
      const st = await (await call(h, "GET",
        "/casu/scriptable/enroll/status", { token: secret })).json();
      const man = await (await call(h, "GET",
        "/casu/scriptable/manifest.json?component=today",
        { token: st.token })).json();
      expect(man.version).toBe("1.0.1");
      expect(man.facts_url).toBe(
        "https://api.casuconsulto.click/casu/scriptable/facts/today.json");
      const script = await call(h, "GET",
        "/casu/scriptable/script/today/1.0.0.js", { token: st.token });
      expect(script.status).toBe(200);
      const scriptText = await script.text();
      expect(scriptText).toContain("buildTodayWidget");
      expect(scriptText).not.toContain("Synthetic Next");
      expect(scriptText).not.toContain("test-dash-token");
      expect(scriptText).not.toContain(st.token);
      const factsRes = await call(h, "GET",
        "/casu/scriptable/facts/today.json", { token: st.token });
      expect(factsRes.status).toBe(200);
      const facts = await factsRes.json();
      expect(facts.component).toBe("today");
      expect(facts.agenda.today.length).toBe(3);
      expect(JSON.stringify(facts)).not.toContain("test-dash-token");
    });
});

// ---------- queue widget: tx/agent progress ----------
// synthetic fixtures only: no real labels/notes anywhere here.

const QUEUE_NOW = Date.parse("2027-01-02T18:00:00Z");
const qIso = (agoMs) => new Date(QUEUE_NOW - agoMs).toISOString();
const qRow = (over = {}) => ({
  id: "synthetic-id-junk", owner: "synthetic-owner-junk",
  label: "synthetic job", class: "agent", phase: "building",
  note: "synthetic-note-junk", done: 1, total: 4,
  updated: qIso(60 * 1000), terminal: null, stale: false,
  endpoint: "https://synthetic-endpoint-junk.example",
  tx_id: "synthetic-tx-junk", history: [{ note: "history-junk" }],
  ...over,
});
function queueRows() {
  const rows = [];
  // 6 fresh, updated desc shuffled; long label/phase, no-meter,
  // 100%-live, and a machine row among them
  rows.push(qRow({ label: "fresh older", updated: qIso(10 * 60e3) }));
  rows.push(qRow({ label: "L".repeat(80), phase: "P".repeat(60),
    updated: qIso(1 * 60e3), done: 3, total: 4 }));
  rows.push(qRow({ label: "fresh no meter", done: 0, total: 0,
    phase: null, updated: qIso(2 * 60e3) }));
  rows.push(qRow({ label: "fresh full meter", done: 4, total: 4,
    updated: qIso(3 * 60e3) }));
  rows.push(qRow({ label: "fresh machine", class: "machine",
    updated: qIso(30e3) }));
  rows.push(qRow({ label: "fresh mid", updated: qIso(5 * 60e3) }));
  // 4 stale-recent (stale, age <= 24h)
  for (let i = 0; i < 4; i++)
    rows.push(qRow({ label: `stale recent ${i}`, stale: true,
      updated: qIso((i + 1) * 3600e3) }));
  // 3 stale-old zombies (age > 24h): count only, never listed
  for (let i = 0; i < 3; i++)
    rows.push(qRow({ label: `zombie ${i}`, stale: true,
      updated: qIso((25 + i * 24) * 3600e3) }));
  // 5 finished within 2h, every kind; raw terminal text is junk
  rows.push(qRow({ label: "finished done", terminal: "done: junk-raw",
    updated: qIso(10 * 60e3) }));
  rows.push(qRow({ label: "finished aborted",
    terminal: "aborted: junk-raw", updated: qIso(20 * 60e3) }));
  rows.push(qRow({ label: "finished failed",
    terminal: "failed: junk-raw", updated: qIso(30 * 60e3) }));
  rows.push(qRow({ label: "finished other",
    terminal: "closed somehow junk-raw", updated: qIso(40 * 60e3) }));
  rows.push(qRow({ label: "finished fifth", terminal: "done",
    updated: qIso(50 * 60e3) }));
  // outside the window: older, and future-dated
  rows.push(qRow({ label: "finished long ago", terminal: "done",
    updated: qIso(3 * 3600e3) }));
  rows.push(qRow({ label: "finished future", terminal: "done",
    updated: qIso(-3600e3) }));
  return rows;
}

describe("queue facts (progress buckets, truncated label+phase)", () => {
  test("bucketing, caps, pct-null, kind enum, no private fields", () => {
    const f = queueFacts({}, { rows: queueRows(), now: QUEUE_NOW });
    expect(f.ok).toBe(true);
    expect(f.component).toBe("queue");
    expect(f.generated_at).toBe(QUEUE_NOW);
    expect(f.counts).toEqual(
      { fresh: 6, stale: 4, old: 3, done_2h: 5 });
    // items cap 8: all 6 fresh first (updated desc), then
    // stale-recent; zombies count-only, never listed
    expect(f.items.length).toBe(8);
    expect(f.items.slice(0, 6).every((i) => !i.stale)).toBe(true);
    expect(f.items.slice(6).every((i) => i.stale)).toBe(true);
    expect(f.items[0].label).toBe("fresh machine");
    expect(f.items[0].kind).toBe("machine");
    expect(JSON.stringify(f)).not.toContain("zombie");
    // truncation: label <= 48, phase <= 32
    const long = f.items.find((i) => i.label.startsWith("LLL"));
    expect(long.label.length).toBe(48);
    expect(long.phase.length).toBe(32);
    expect(long.pct).toBe(75);
    // total=0: pct null, never a fake 0
    const noMeter = f.items.find((i) => i.label === "fresh no meter");
    expect(noMeter.pct).toBeNull();
    expect(noMeter.phase).toBeNull();
    expect(noMeter.done).toBe(0);
    expect(noMeter.total).toBe(0);
    // 100% live stays a live item, not a finish
    const full = f.items.find((i) => i.label === "fresh full meter");
    expect(full.pct).toBe(100);
    expect(full.stale).toBe(false);
    expect(f.recent.map((r) => r.label))
      .not.toContain("fresh full meter");
    // upd is epoch-ms
    expect(f.items[0].upd).toBe(QUEUE_NOW - 30e3);
    // recent cap 3, kind enum only, newest first
    expect(f.recent.length).toBe(3);
    expect(f.recent.map((r) => r.kind))
      .toEqual(["done", "aborted", "failed"]);
    expect(queueTerminalKind("error: x")).toBe("failed");
    expect(queueTerminalKind("complete")).toBe("done");
    expect(queueTerminalKind("whatever")).toBe("other");
    // privacy: note/owner/id/endpoint/tx/history/raw terminal
    // never ship
    const shipped = JSON.stringify(f);
    for (const junk of ["synthetic-note-junk", "synthetic-owner-junk",
      "synthetic-id-junk", "synthetic-endpoint-junk",
      "synthetic-tx-junk", "history-junk", "junk-raw"])
      expect(shipped).not.toContain(junk);
    for (const item of f.items)
      expect(Object.keys(item).sort()).toEqual(
        ["done", "kind", "label", "pct", "phase", "stale",
          "total", "upd"]);
  });
  test("empty live store is ok zeros, distinct from unavailable", () => {
    const f = queueFacts({}, { rows: [], now: QUEUE_NOW });
    expect(f.ok).toBe(true);
    expect(f.counts).toEqual(
      { fresh: 0, stale: 0, old: 0, done_2h: 0 });
    expect(f.items).toEqual([]);
    expect(f.recent).toEqual([]);
    expect(queueText(f)).toContain("● queue empty");
  });
  test("unreadable store is ok:false unavailable, never zeros", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scriptable-queue-"));
    const file = path.join(dir, "progress.json");
    fs.writeFileSync(file, "{not json");
    const f = queueFacts({ CASU_PROGRESS_STORE: file },
      { now: QUEUE_NOW });
    expect(f.ok).toBe(false);
    expect(f.error).toContain("unreadable");
    expect(f.counts).toEqual(
      { fresh: null, stale: null, old: null, done_2h: null });
    expect(f.items).toEqual([]);
    expect(queueText(f)).toContain("▲ queue unavailable");
  });
  test("store read in-process: class stale thresholds apply", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scriptable-queue-"));
    const file = path.join(dir, "progress.json");
    const rec = (id, over) => ({ id, owner: "synthetic",
      label: id, class: "agent", phase: "building", note: "junk",
      done: 1, total: 2, updated: qIso(60e3), terminal: null,
      ...over });
    fs.writeFileSync(file, JSON.stringify({
      a: rec("synthetic fresh agent", {}),
      // agent stale past 30m, still within 24h
      b: rec("synthetic stale agent", { updated: qIso(31 * 60e3) }),
      // machine stale past 2m
      c: rec("synthetic stale machine",
        { class: "machine", updated: qIso(3 * 60e3) }),
      d: rec("synthetic zombie", { updated: qIso(48 * 3600e3) }),
      e: rec("synthetic finished",
        { terminal: "done", updated: qIso(5 * 60e3) }),
    }));
    const f = queueFacts({ CASU_PROGRESS_STORE: file },
      { now: QUEUE_NOW });
    expect(f.ok).toBe(true);
    expect(f.counts).toEqual(
      { fresh: 1, stale: 2, old: 1, done_2h: 1 });
    expect(f.items.map((i) => i.label)).toEqual(
      ["synthetic fresh agent", "synthetic stale machine",
        "synthetic stale agent"]);
    expect(JSON.stringify(f)).not.toContain("junk");
  });
});

describe("queue widget face", () => {
  const factsNow = () => queueFacts({},
    { rows: queueRows().map((r) => ({
        ...r,
        updated: new Date(Date.now() -
          (QUEUE_NOW - Date.parse(r.updated))).toISOString(),
      })),
      now: Date.now() });
  test("every family: counts, items, meter, footer, ~10m refresh",
    async () => {
      const src = queueWidgetSource("1.0.0");
      expect(() => new Function(src)).not.toThrow();
      expect(src).not.toContain("fresh machine"); // facts not baked
      const facts = factsNow();
      const acc = await runWidgetSource(src, "accessoryRectangular",
        { __casuFacts: facts });
      // accessory stale counts recent + old zombies
      expect(acc.texts.join(" ")).toContain("▶ 6 fresh · ◆ 7 stale");
      const small = await runWidgetSource(src, "small",
        { __casuFacts: facts });
      const smallText = small.texts.join(" | ");
      expect(smallText).toContain("▶ 6 fresh · ◆ 7 stale");
      expect(smallText).toContain("◆ 3 stale >24h");
      expect(smallText).toContain("▶ fresh fresh machine");
      expect(smallText).toContain("1/4 · 25%");
      expect(smallText).toContain("casu · queue v1.0.0");
      const med = await runWidgetSource(src, "medium",
        { __casuFacts: facts });
      const medText = med.texts.join(" | ");
      expect(medText).toContain("■ no meter");
      expect(medText).toContain("4/4 · 100%");
      expect(medText).toContain("more live not shown");
      expect(medText).toContain("casu · queue v1.0.0");
      const mins = (med.widget.refreshAfterDate - Date.now()) / 60000;
      expect(mins).toBeGreaterThan(9);
      expect(mins).toBeLessThanOrEqual(10);
      const large = await runWidgetSource(src, "large",
        { __casuFacts: facts,
          __casuFactsNote: "◆ stale facts · cached 5m ago" });
      const largeText = large.texts.join(" | ");
      expect(largeText).toContain("◆ stale stale recent 0");
      expect(largeText).toContain("incl. 3 stale >24h, count only");
      expect(largeText).toContain("■ recently finished · last 2h (5)");
      expect(largeText).toContain("■ finished done · done ·");
      expect(largeText).toContain("■ finished aborted · aborted ·");
      expect(largeText).toContain("stale facts");
      expect(largeText).toContain("casu · queue v1.0.0");
      expect(largeText).not.toContain("zombie");
    });
  test("empty / unavailable / stale-only partial are distinct",
    async () => {
      const src = queueWidgetSource("1.0.0");
      const empty = queueFacts({}, { rows: [], now: Date.now() });
      const e = await runWidgetSource(src, "medium",
        { __casuFacts: empty });
      expect(e.texts.join(" ")).toContain("● queue empty");
      const un = await runWidgetSource(src, "medium",
        { __casuFacts: null });
      expect(un.texts.join(" ")).toContain("▲ queue unavailable");
      const unFacts = queueFacts(
        { CASU_PROGRESS_STORE: "/nonexistent-dir-queue/x.json" },
        { now: Date.now() });
      // missing store is unavailable, never an empty queue
      expect(unFacts.ok).toBe(false);
      expect(unFacts.counts.fresh).toBeNull();
      const staleOnly = queueFacts({}, { now: Date.now(), rows: [
        qRow({ label: "only stale", stale: true,
          updated: new Date(Date.now() - 3600e3).toISOString() }),
      ] });
      const s = await runWidgetSource(src, "small",
        { __casuFacts: staleOnly });
      expect(s.texts.join(" | "))
        .toContain("◆ nothing fresh · 1 stale live");
      expect(s.texts.join(" | ")).not.toContain("queue empty");
    });
  test("100% live never reads as finished; pct null is no meter",
    async () => {
      const src = queueWidgetSource("1.0.0");
      const facts = queueFacts({}, { now: Date.now(), rows: [
        qRow({ label: "full but live", done: 2, total: 2,
          updated: new Date(Date.now() - 60e3).toISOString() }),
        qRow({ label: "no meter live", done: 0, total: 0,
          updated: new Date(Date.now() - 120e3).toISOString() }),
      ] });
      const med = await runWidgetSource(src, "medium",
        { __casuFacts: facts });
      const text = med.texts.join(" | ");
      expect(text).toContain("▶ fresh full but live");
      expect(text).toContain("2/2 · 100%");
      expect(text).not.toContain("finished");
      expect(text).toContain("■ no meter");
      expect(text).not.toContain("· 0%");
    });
  test("queue negotiates scriptable, text floor holds", () => {
    expect(validateComponentRegistry()).toBe(true);
    expect(negotiateComponent("queue",
      { capabilities: ["scriptable", "text"] }).rendering)
      .toBe("scriptable");
    expect(negotiateComponent("queue", { capabilities: ["deck"] })
      .rendering).toBe("text");
    expect(SCRIPTABLE_WIDGETS.queue.latest).toBe("1.0.1");
    expect(SCRIPTABLE_WIDGETS.queue.versions).toEqual(["1.0.0", "1.0.1"]);
    const text = queueText(queueFacts({},
      { rows: queueRows(), now: QUEUE_NOW }));
    expect(text).toContain("▶ 6 fresh · ◆ 7 stale");
    expect(text).toContain("3 stale >24h, count only");
    expect(text).toContain("■ finished done · done");
    expect(text).not.toContain("synthetic-note-junk");
  });
});

describe("handler: queue manifest/facts auth-gated", () => {
  const call = (h, method, rel, { token, body } = {}) => {
    const url = new URL("https://api.example.test" + rel);
    return h(new Request(url, { method,
      headers: { "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }),
      url.pathname.replace(/^\/casu/, ""), url);
  };
  test("401 unauth, facts_url manifest, trimmed facts, no leak",
    async () => {
      const dir = fs.mkdtempSync(
        path.join(os.tmpdir(), "scriptable-queue-"));
      const storeFile = path.join(dir, "progress.json");
      fs.writeFileSync(storeFile, JSON.stringify({
        a: { id: "a", owner: "synthetic-owner-junk",
          label: "synthetic queued job", class: "agent",
          phase: "building", note: "synthetic-note-junk",
          done: 1, total: 4,
          updated: new Date(QUEUE_NOW - 60e3).toISOString(),
          terminal: null },
      }));
      const h = createScriptableHandler({
        CASU_BASE: "/casu", CASU_ENV: "prod",
        CASU_SCRIPTABLE_STORE: path.join(dir, "store.json"),
        CASU_SCRIPTABLE_SIGNING_SECRET: "test-signing-secret",
        CASU_SCRIPTABLE_ADMIN_TOKEN: "test-admin",
        CASU_PROGRESS_STORE: storeFile,
      }, { now: () => QUEUE_NOW });
      expect((await call(h, "GET",
        "/casu/scriptable/facts/queue.json")).status).toBe(401);
      const secret = "d".repeat(64);
      const en = await (await call(h, "POST",
        "/casu/scriptable/enroll",
        { body: { label: "iphone", secret } })).json();
      await call(h, "POST", "/casu/scriptable/approve",
        { token: "test-admin", body: { code: en.pairing_code } });
      const st = await (await call(h, "GET",
        "/casu/scriptable/enroll/status", { token: secret })).json();
      const man = await (await call(h, "GET",
        "/casu/scriptable/manifest.json?component=queue",
        { token: st.token })).json();
      expect(man.version).toBe("1.0.1");
      expect(man.facts_url).toBe(
        "https://api.casuconsulto.click/casu/scriptable/facts/queue.json");
      expect(man.sha256).toMatch(/^[0-9a-f]{64}$/);
      const script = await call(h, "GET",
        "/casu/scriptable/script/queue/1.0.0.js", { token: st.token });
      expect(script.status).toBe(200);
      const scriptText = await script.text();
      expect(scriptText).toContain("buildQueueWidget");
      expect(scriptText).not.toContain("synthetic queued job");
      expect(scriptText).not.toContain(st.token);
      const factsRes = await call(h, "GET",
        "/casu/scriptable/facts/queue.json", { token: st.token });
      expect(factsRes.status).toBe(200);
      const facts = await factsRes.json();
      expect(facts.component).toBe("queue");
      expect(facts.counts.fresh).toBe(1);
      expect(facts.items[0].label).toBe("synthetic queued job");
      expect(JSON.stringify(facts))
        .not.toContain("synthetic-note-junk");
      expect(JSON.stringify(facts))
        .not.toContain("synthetic-owner-junk");
    });
});


// ---- battery (slice 4 of 4): synthetic fixtures only, real
// values never in tests/report/logs ----
const BATTERY_NOW = Date.parse("2027-01-01T18:00:00Z");
const bIso = (ageMs) => new Date(BATTERY_NOW - ageMs).toISOString();
// synthetic payload in upstream dimension names; axes at
// differing times (partial check-in shape), one axis null
const batteryPayload = () => ({
  Cravings: { value: 3, timestamp: bIso(2 * 3600e3) },
  NicotineCraving: { value: 5, timestamp: bIso(2 * 3600e3) },
  Anxiety: { value: 4, timestamp: bIso(2 * 3600e3) },
  Depression: { value: 2, timestamp: bIso(26 * 3600e3) },
  Discontent: { value: 6, timestamp: bIso(2 * 3600e3) },
  Satisfaction: { value: 7, timestamp: bIso(26 * 3600e3) },
  Comfort: { value: 5, timestamp: bIso(26 * 3600e3) },
  Inspiration: { value: null, timestamp: null },
  Contentment: { value: 4, timestamp: bIso(26 * 3600e3) },
});
const batteryFetch = (payload, status = 200) => async (url, init) => {
  if (String(url).includes("/entries.json"))
    return { status: 200, json: async () => ({ entries: [] }) };
  batteryFetch.lastUrl = url;
  batteryFetch.lastInit = init;
  return { status, json: async () => payload };
};

describe("battery facts (cads latest mapping/validation)", () => {
  test("maps 9 axes in registry order, partial + differing times", async () => {
    resetBatteryFactsCache();
    const f = await batteryFacts({}, {
      now: BATTERY_NOW, fetchImpl: batteryFetch(batteryPayload()) });
    expect(batteryFetch.lastUrl)
      .toBe("https://api.casuconsulto.click/cads/latest.json");
    // no credential server-side, never the write token
    expect(JSON.stringify(batteryFetch.lastInit.headers))
      .not.toContain("authorization");
    expect(f.ok).toBe(true);
    expect(f.component).toBe("battery");
    expect(f.fetched_at).toBe(new Date(BATTERY_NOW).toISOString());
    expect(f.state).toBe("partial");
    expect(f.axes.map((a) => a.id)).toEqual(["craving", "nicotine",
      "anxiety", "depression", "discontent", "satisfaction",
      "comfort", "inspiration", "contentment"]);
    expect(f.axes.map((a) => a.emoji)).toEqual(
      ["💉", "🚬", "😬", "😔", "⏭️", "😌", "🫠", "✨", "▶️"]);
    expect(f.axes[0]).toEqual({ id: "craving", emoji: "💉",
      label: "craving", polarity: "negative", pair: "satisfaction",
      value: 3, timestamp: bIso(2 * 3600e3) });
    expect(f.axes[1].pair).toBeNull(); // nicotine unpaired
    expect(f.axes[1].label).toBe("nicotine craving");
    // null axis stays null, never 0
    expect(f.axes[7].value).toBeNull();
    expect(f.axes[7].timestamp).toBeNull();
    // latest = newest valued axis, not one implied moment
    expect(f.latest_timestamp).toBe(bIso(2 * 3600e3));
    const text = batteryText(f);
    expect(text).toContain("◆ partial · 8/9 axes");
    expect(text).toContain("💉 craving 3");
    expect(text).toContain("✨ inspiration —");
    expect(text).toContain("🚬 nicotine craving 5");
    expect(text).toContain("unpaired");
  });
  test("unknown/missing/invalid axes degrade per-axis, no 500", async () => {
    resetBatteryFactsCache();
    const f = await batteryFacts(
      { CASU_SCRIPTABLE_CADS_BASE: "https://example.test/cads/" }, {
        now: BATTERY_NOW,
        fetchImpl: batteryFetch({
          Anxiety: { value: 11, timestamp: bIso(0) }, // out of range
          Comfort: { value: 2.5, timestamp: bIso(0) }, // non-int
          Depression: { value: 1, timestamp: "not-a-date" },
          MysteryAxis: { value: 9, timestamp: bIso(0) }, // unknown
          // rest missing entirely
        }) });
    expect(batteryFetch.lastUrl)
      .toBe("https://example.test/cads/latest.json");
    expect(f.ok).toBe(true);
    expect(f.state).toBe("partial");
    const byId = Object.fromEntries(f.axes.map((a) => [a.id, a]));
    expect(byId.anxiety.value).toBeNull();
    expect(byId.comfort.value).toBeNull();
    expect(byId.depression.value).toBe(1);
    expect(byId.depression.timestamp).toBeNull();
    expect(byId.craving.value).toBeNull();
    expect(f.latest_timestamp).toBeNull();
    expect(JSON.stringify(f)).not.toContain("MysteryAxis");
  });
  test("all-null valid payload is ok empty, distinct from unavailable", async () => {
    resetBatteryFactsCache();
    const payload = Object.fromEntries(Object.keys(batteryPayload())
      .map((k) => [k, { value: null, timestamp: null }]));
    const f = await batteryFacts({}, {
      now: BATTERY_NOW, fetchImpl: batteryFetch(payload) });
    expect(f.ok).toBe(true);
    expect(f.state).toBe("empty");
    expect(f.latest_timestamp).toBeNull();
    expect(f.axes.every((a) => a.value === null)).toBe(true);
    expect(batteryText(f)).toContain("● battery · no check-in yet");
  });
  test("down/timeout/non-200/garbage is ok:false unavailable", async () => {
    const cases = [
      [batteryFetch({}, 500), "http 500"],
      [async () => { throw new Error("boom"); }, "unreachable"],
      [async () => { const e = new Error("timeout");
        e.name = "TimeoutError"; throw e; }, "timeout"],
      [batteryFetch({ nope: true }), "unreadable"],
      [batteryFetch(null), "unreadable"],
    ];
    for (const [fetchImpl, needle] of cases) {
      resetBatteryFactsCache();
      const f = await batteryFacts({}, { now: BATTERY_NOW, fetchImpl });
      expect(f.ok).toBe(false);
      expect(f.state).toBe("unavailable");
      expect(f.error).toContain(needle);
      expect(f.latest_timestamp).toBeNull();
      expect(f.axes.length).toBe(9);
      expect(f.axes.every((a) => a.value === null)).toBe(true);
      expect(batteryText(f)).toContain("▲ battery unavailable");
    }
  });
  test("60s memo: refresh burst shares one upstream read", async () => {
    resetBatteryFactsCache();
    let calls = 0;
    const fetchImpl = async () => { calls++;
      return { status: 200, json: async () => batteryPayload() }; };
    await batteryFacts({}, { now: BATTERY_NOW, fetchImpl });
    await batteryFacts({}, { now: BATTERY_NOW + 30e3, fetchImpl });
    expect(calls).toBe(2); // latest + entries history, memo shares both
    await batteryFacts({}, { now: BATTERY_NOW + 61e3, fetchImpl });
    expect(calls).toBe(4);
  });
});

describe("battery widget face", () => {
  const factsNow = async (ageH = 2) => {
    resetBatteryFactsCache();
    const payload = batteryPayload();
    for (const k of Object.keys(payload))
      if (payload[k].timestamp)
        payload[k].timestamp =
          new Date(Date.now() - ageH * 3600e3).toISOString();
    return batteryFacts({}, { fetchImpl: batteryFetch(payload) });
  };
  test("every family: negatives/pairs/ages/footer, ~20m refresh", async () => {
    const src = batteryWidgetSource("1.0.0");
    expect(() => new Function(src)).not.toThrow();
    const facts = await factsNow();
    const acc = await runWidgetSource(src, "accessoryRectangular",
      { __casuFacts: facts });
    const accText = acc.texts.join(" ");
    expect(accText).toContain("💉 3");
    expect(accText).toContain("🚬 5");
    expect(accText).toContain("⏭️ 6");
    expect(accText).toContain("as of");
    expect(accText).not.toContain("😌"); // accessory: negatives only
    const small = await runWidgetSource(src, "small",
      { __casuFacts: facts });
    const smallText = small.texts.join(" | ");
    expect(smallText).toContain("💉 3");
    expect(smallText).toContain("craving");
    expect(smallText).toContain("nicotine craving");
    expect(smallText).toContain("◆ partial · 8/9 axes");
    expect(smallText).toContain("casu · battery v1.0.0");
    const med = await runWidgetSource(src, "medium",
      { __casuFacts: facts });
    const medText = med.texts.join(" | ");
    expect(medText).toContain("💉 craving 3 ↔ 😌 satisfaction 7");
    expect(medText).toContain("😬 anxiety 4 ↔ 🫠 comfort 5");
    expect(medText).toContain("😔 depression 2 ↔ ✨ inspiration —");
    expect(medText).toContain("⏭️ discontent 6 ↔ ▶️ contentment 4");
    expect(medText).toContain("🚬 nicotine craving 5 · unpaired");
    expect(medText).toContain("casu · battery v1.0.0");
    const mins = (med.widget.refreshAfterDate - Date.now()) / 60000;
    expect(mins).toBeGreaterThan(19);
    expect(mins).toBeLessThanOrEqual(20);
    const large = await runWidgetSource(src, "large",
      { __casuFacts: facts,
        __casuFactsNote: "◆ stale facts · cached 5m ago" });
    const largeText = large.texts.join(" | ");
    for (const label of ["craving", "nicotine craving", "anxiety",
      "depression", "discontent", "satisfaction", "comfort",
      "inspiration", "contentment"])
      expect(largeText).toContain(label);
    expect(largeText).toContain("✨ inspiration — · no value yet");
    expect(largeText).toContain("💉↔😌");
    expect(largeText).not.toContain("legend:");
    expect(largeText).not.toContain("unpaired");
    expect(largeText).toContain("stale facts");
    expect(largeText).toContain("casu · battery v1.0.0");
  });
  test("empty / unavailable / partial / stale>36h are distinct", async () => {
    const src = batteryWidgetSource("1.0.0");
    resetBatteryFactsCache();
    const emptyPayload = Object.fromEntries(
      Object.keys(batteryPayload())
        .map((k) => [k, { value: null, timestamp: null }]));
    const empty = await batteryFacts({},
      { fetchImpl: batteryFetch(emptyPayload) });
    const e = await runWidgetSource(src, "medium",
      { __casuFacts: empty });
    expect(e.texts.join(" ")).toContain("● no check-in yet");
    expect(e.texts.join(" ")).not.toContain("unavailable");
    const un = await runWidgetSource(src, "medium",
      { __casuFacts: null });
    expect(un.texts.join(" ")).toContain("▲ battery unavailable");
    const staleFacts = await factsNow(40);
    const s = await runWidgetSource(src, "medium",
      { __casuFacts: staleFacts });
    expect(s.texts.join(" | ")).toContain("◆ stale · battery");
    expect(s.texts.join(" | ")).toContain("◆ partial");
    const freshFacts = await factsNow(2);
    const fr = await runWidgetSource(src, "medium",
      { __casuFacts: freshFacts });
    expect(fr.texts.join(" | ")).not.toContain("◆ stale · battery");
    expect(fr.texts.join(" | ")).toContain("as of");
  });
  test("battery negotiates scriptable, text floor holds", async () => {
    expect(validateComponentRegistry()).toBe(true);
    expect(negotiateComponent("battery",
      { capabilities: ["scriptable", "text"] }).rendering)
      .toBe("scriptable");
    expect(negotiateComponent("battery", { capabilities: ["deck"] })
      .rendering).toBe("text");
    expect(SCRIPTABLE_WIDGETS.battery.latest).toBe("1.0.1");
    expect(SCRIPTABLE_WIDGETS.battery.versions).toEqual(["1.0.0", "1.0.1"]);
    resetBatteryFactsCache();
    const f = await batteryFacts({}, {
      now: BATTERY_NOW, fetchImpl: batteryFetch(batteryPayload()) });
    expect(batteryText(f)).toContain("■ battery · as of 2h ago");
  });
});

describe("handler: battery manifest/facts auth-gated", () => {
  const call = (h, method, rel, { token, body } = {}) => {
    const url = new URL("https://api.example.test" + rel);
    return h(new Request(url, { method,
      headers: { "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined }),
      url.pathname.replace(/^\/casu/, ""), url);
  };
  test("401 unauth, facts_url manifest, facts phone-only serve",
    async () => {
      resetBatteryFactsCache();
      const dir = fs.mkdtempSync(
        path.join(os.tmpdir(), "scriptable-battery-"));
      const h = createScriptableHandler({
        CASU_BASE: "/casu", CASU_ENV: "prod",
        CASU_SCRIPTABLE_STORE: path.join(dir, "store.json"),
        CASU_SCRIPTABLE_SIGNING_SECRET: "test-signing-secret",
        CASU_SCRIPTABLE_ADMIN_TOKEN: "test-admin",
        CASU_SCRIPTABLE_CADS_BASE: "https://example.test/cads",
      }, { now: () => BATTERY_NOW,
        batteryFetch: batteryFetch(batteryPayload()) });
      // values serve only through the pairing gate
      expect((await call(h, "GET",
        "/casu/scriptable/facts/battery.json")).status).toBe(401);
      expect((await call(h, "GET",
        "/casu/scriptable/manifest.json?component=battery")).status)
        .toBe(401);
      const secret = "e".repeat(64);
      const en = await (await call(h, "POST",
        "/casu/scriptable/enroll",
        { body: { label: "iphone", secret } })).json();
      await call(h, "POST", "/casu/scriptable/approve",
        { token: "test-admin", body: { code: en.pairing_code } });
      const st = await (await call(h, "GET",
        "/casu/scriptable/enroll/status", { token: secret })).json();
      const man = await (await call(h, "GET",
        "/casu/scriptable/manifest.json?component=battery",
        { token: st.token })).json();
      expect(man.version).toBe("1.0.1");
      expect(man.facts_url).toBe(
        "https://api.casuconsulto.click/casu/scriptable/facts/battery.json");
      expect(man.sha256).toMatch(/^[0-9a-f]{64}$/);
      const script = await call(h, "GET",
        "/casu/scriptable/script/battery/1.0.0.js", { token: st.token });
      expect(script.status).toBe(200);
      const scriptText = await script.text();
      expect(scriptText).toContain("buildBatteryWidget");
      expect(scriptText).not.toContain(st.token);
      const factsRes = await call(h, "GET",
        "/casu/scriptable/facts/battery.json", { token: st.token });
      expect(factsRes.status).toBe(200);
      const facts = await factsRes.json();
      expect(facts.component).toBe("battery");
      expect(facts.axes.length).toBe(9);
      expect(facts.state).toBe("partial");
    });
});

describe("battery graph widgets (rolling + now, oz 2027-01-01)", () => {
  const graphFacts = () => {
    const now = Date.now();
    const axes = [
      ["craving","💉","craving","negative",3],["nicotine","🚬","nicotine craving","negative",5],
      ["anxiety","😬","anxiety","negative",4],["depression","😔","depression","negative",2],
      ["discontent","⏭️","discontent","negative",6],["satisfaction","😌","satisfaction","positive",7],
      ["comfort","🫠","comfort","positive",5],["inspiration","✨","inspiration","positive",null],
      ["contentment","▶️","contentment","positive",4],
    ].map(([id,emoji,label,polarity,value]) => ({ id, emoji, label,
      polarity, pair: null, value,
      timestamp: value == null ? null : new Date(now-3600e3).toISOString() }));
    const series = {};
    for (const a of axes)
      series[a.id] = a.value == null ? []
        : [[now-10*86400e3, 1],[now-9*86400e3, 2],[now-3600e3, a.value]];
    return { ok: true, component: "battery",
      fetched_at: new Date(now).toISOString(),
      latest_timestamp: new Date(now-3600e3).toISOString(),
      state: "partial", axes,
      history: { window_days: 30,
        from: new Date(now-30*86400e3).toISOString(),
        to: new Date(now).toISOString(), series } };
  };
  test("history facts: 30d series from entries, window + invalid trimmed", async () => {
    resetBatteryFactsCache();
    const entries = { entries: [
      { timestamp: bIso(2*3600e3), scores: { Cravings: 3, Anxiety: 4, Junk: 9 } },
      { timestamp: bIso(40*86400e3), scores: { Cravings: 8 } },
      { timestamp: bIso(26*3600e3), CADS: { Cravings: 11, Satisfaction: 7 } },
      { timestamp: "junk", scores: { Cravings: 1 } },
    ]};
    const fetchImpl = async (url) => String(url).includes("/entries.json")
      ? { status: 200, json: async () => entries }
      : { status: 200, json: async () => batteryPayload() };
    const f = await batteryFacts({}, { now: BATTERY_NOW, fetchImpl });
    expect(f.ok).toBe(true);
    expect(f.history.window_days).toBe(30);
    expect(f.history.series.craving).toEqual(
      [[BATTERY_NOW-2*3600e3, 3]]);
    expect(f.history.series.satisfaction).toEqual(
      [[BATTERY_NOW-26*3600e3, 7]]);
    expect(JSON.stringify(f.history)).not.toContain("Junk");
  });
  test("history failure degrades, current still ok", async () => {
    resetBatteryFactsCache();
    const fetchImpl = async (url) => String(url).includes("/entries.json")
      ? { status: 500, json: async () => ({}) }
      : { status: 200, json: async () => batteryPayload() };
    const f = await batteryFacts({}, { now: BATTERY_NOW, fetchImpl });
    expect(f.ok).toBe(true);
    expect(f.history).toBeNull();
    expect(f.history_error).toContain("cads entries");
  });
  test("medium single graph full height, both parameters", async () => {
    for (const [kind, id] of [["rolling","battery-rolling"],
        ["now","battery-now"]]) {
      const src = batteryGraphWidgetSource(kind, "1.0.2");
      expect(() => new Function(src)).not.toThrow();
      const r = await runWidgetSource(src, "medium",
        { __casuFacts: graphFacts() });
      const joined = r.texts.join(" | ");
      // no explanatory captions (oz 19:20 tell-not-show)
      expect(joined).not.toContain("negatives below axis");
      expect(joined).not.toContain("current · negatives");
      expect(joined).not.toContain("rolling · negatives");
      expect(joined).toContain("casu · " + id + " v1.0.2");
      expect(r.drawn.images).toBe(1); // own graph only (oz 18:56)
      if (kind === "rolling") {
        expect(r.drawn.texts).toContain("+10");
        expect(r.drawn.texts).toContain("-10");
      } else {
        // magnitude axis only: no negative y labels (oz 19:15)
        expect(r.drawn.texts).toContain("10");
        expect(r.drawn.texts).not.toContain("-10");
        expect(r.drawn.texts).not.toContain("+10");
      }
      if (kind === "now") {
        expect(r.drawn.texts).toContain("🚬");
        expect(r.drawn.texts).toContain("—");
        expect(r.drawn.rects.length).toBe(8);
        // magnitude (oz 19:15): bars rise from bottom axis,
        // nothing below it. medium graph 92pt (partial line
        // + safe inset oz 19:21), plot 63pt, baseY=76,
        // value 7 bar ~43pt.
        const baseY = 13 + (92 - 16 - 13);
        const tallest = Math.max(...r.drawn.rects.map((x) => x.height));
        expect(tallest).toBeGreaterThan(40);
        for (const rect of r.drawn.rects)
          expect(rect.y + rect.height).toBeLessThanOrEqual(baseY + 0.01);
        // negative-dimension bars also rise above the axis
        expect(r.drawn.rects.every((x) => x.y < baseY)).toBe(true);
      } else {
        expect(r.drawn.rects.length).toBe(0);
        expect(r.drawn.paths).toBeGreaterThan(8);
      }
    }
  });
  test("small single, large single + legend, unavailable named", async () => {
    const facts = graphFacts();
    const small = await runWidgetSource(
      batteryGraphWidgetSource("now", "1.0.2"), "small",
      { __casuFacts: facts });
    expect(small.drawn.images).toBe(1);
    const large = await runWidgetSource(
      batteryGraphWidgetSource("rolling", "1.0.2"), "large",
      { __casuFacts: facts });
    expect(large.drawn.images).toBe(1);
    // rolling legend is in-image: swatch + emoji + label
    expect(large.drawn.texts.join(" ")).toContain("🚬 nicotine");
    expect(large.drawn.texts.join(" ")).toContain("💉 craving");
    const un = await runWidgetSource(
      batteryGraphWidgetSource("rolling", "1.0.2"), "medium",
      { __casuFacts: { ok: false, error: "cads latest unreachable" } });
    expect(un.texts.join(" ")).toContain(
      "▲ battery-rolling unavailable");
    const noHist = graphFacts(); noHist.history = null;
    noHist.history_error = "cads entries unavailable";
    const nh = await runWidgetSource(
      batteryGraphWidgetSource("rolling", "1.0.2"), "medium",
      { __casuFacts: noHist });
    expect(nh.drawn.texts.join(" ")).toContain("history unavailable");
  });
  test("catalogue registers both with facts", () => {
    for (const id of ["battery-rolling", "battery-now"]) {
      expect(SCRIPTABLE_WIDGETS[id].latest).toBe("1.0.2");
      expect(typeof SCRIPTABLE_WIDGETS[id].facts).toBe("function");
      expect(SCRIPTABLE_WIDGETS[id].source("1.0.2")).toContain(id);
    }
  });
});

describe("tap menu (oz 2027-01-01 19:01 cst)", () => {
  const menuRoutes = (url) => {
    if (url.includes("/actions/battery-checkin"))
      return { status: 200, body: { ok: true, recorded_axes: 2 } };
    if (url.includes("/manifest.json")) {
      const component = new URL(url).searchParams.get("component");
      return { status: 200, body: { ok: true, component,
        version: "1.0.1", script_url: "https://x/s.js",
        facts_url: "https://x/facts.json" } };
    }
    if (url.includes("/facts/"))
      return { status: 200, body: { ok: true, component: "battery",
        axes: [{ id: "craving", emoji: "💉", label: "craving",
          value: 3, timestamp: "2027-01-01T00:00:00Z" }],
        history: { window_days: 30, series: { craving: [[1, 3]] } } } };
    if (url.includes("/script/")) return { status: 200, body: seenScript };
    return { status: 404, body: { ok: false } };
  };
  test("menu composition: act battery + queue only", async () => {
    for (const param of ["sober-counts", "status", "today", "queue",
        "battery", "battery-now", "battery-rolling"]) {
      const r = await runBootstrap({ parameter: param,
        routes: menuRoutes, runsInApp: true, alertPicks: [-1] });
      const battery = param.startsWith("battery");
      expect(r.alerts[0].actions).toEqual(battery
        ? ["view", "act · log check-in", "open web"]
        : param === "queue"
          ? ["view", "act · open explorer", "open web"]
          : ["view", "open web"]);
    }
  });
  test("queue act opens pythonista explorer", async () => {
    const r = await runBootstrap({ parameter: "queue",
      routes: menuRoutes, runsInApp: true, alertPicks: [1] });
    expect(r.safari).toEqual(
      ["pythonista3://queue_explorer?action=run&root=icloud"]);
    expect(r.webViews).toEqual([]);
    expect(r.requests.length).toBe(0);
  });
  test("tap-run no parameter: picker, never dead-end (oz 19:22)", async () => {
    const r = await runBootstrap({ parameter: "",
      routes: menuRoutes, runsInApp: true, alertPicks: [3, -1] });
    expect(r.alerts[0].title).toBe("casu");
    expect(r.alerts[0].actions).toContain("queue");
    expect(r.alerts[1].title).toContain("queue");
    expect(r.alerts[1].actions[0]).toBe("view");
  });
  test("unknown parameter menu is named error", async () => {
    const r = await runBootstrap({ parameter: "nope",
      routes: menuRoutes, runsInApp: true, alertPicks: [0] });
    expect(r.alerts[0].title).toContain("unknown component");
    expect(r.requests.length).toBe(0);
  });
  test("open web opens component page in safari", async () => {
    const open = await runBootstrap({ parameter: "status",
      routes: menuRoutes, runsInApp: true, alertPicks: [1] });
    expect(open.safari).toEqual(["https://infra.casuconsulto.click/"]);
    expect(open.webViews).toEqual([]);
  });
  test("view opens webview of real page, no facts fetch", async () => {
    for (const [param, url] of [["status",
        "https://infra.casuconsulto.click/"],
        ["battery-now", "https://dashboard.casuconsulto.click/"],
        ["sober-counts", "https://dashboard.casuconsulto.click/"]]) {
      const r = await runBootstrap({ parameter: param,
        routes: menuRoutes, runsInApp: true, alertPicks: [0] });
      expect(r.webViews).toEqual([url]);
      expect(r.tableRows).toEqual([]);
      expect(r.requests.length).toBe(0);
    }
  });
  test("battery act posts scores to auth action endpoint", async () => {
    const r = await runBootstrap({ parameter: "battery",
      routes: menuRoutes, runsInApp: true, alertPicks: [1, 0, 0],
      textFields: ["3", "", "4"] });
    expect(r.requests.some((u) =>
      u.includes("/actions/battery-checkin"))).toBe(true);
    expect(JSON.parse(r.requestBodies[0]).scores)
      .toEqual({ craving: 3, anxiety: 4 });
    expect(r.alerts.at(-1).title).toContain("check-in logged");
  });
  test("check-in endpoint: device gate, validation, forward", async () => {
    const vars = { CASU_BASE: "/casu", CASU_ENV: "prod",
      CASU_SCRIPTABLE_STORE: path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "scriptable-")), "store.json"),
      CASU_SCRIPTABLE_SIGNING_SECRET: "test-signing",
      CASU_SCRIPTABLE_ADMIN_TOKEN: "test-admin",
      CASU_SCRIPTABLE_CADS_WRITE_TOKEN: "wt" };
    const h = createScriptableHandler(vars,
      { fetchImpl: async (url, opts) => {
        expect(url).toContain("/entries");
        expect(opts.headers.authorization).toBe("Bearer wt");
        const body = JSON.parse(opts.body);
        expect(body.scores).toEqual({ Cravings: 3, Anxiety: 4 });
        return { ok: true, status: 201 };
      } });
    const call = (hh, method, rel, { token, body } = {}) => {
      const url = new URL("https://api.example.test" + rel);
      return hh(new Request(url, { method,
        headers: { "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }),
        url.pathname.replace(/^\/casu/, ""), url);
    };
    const secret = "b".repeat(64);
    const en = await (await call(h, "POST", "/casu/scriptable/enroll",
      { body: { label: "iphone", secret } })).json();
    await call(h, "POST", "/casu/scriptable/approve",
      { token: "test-admin", body: { code: en.pairing_code } });
    const { token } = await (await call(h, "GET",
      "/casu/scriptable/enroll/status", { token: secret })).json();
    const unauth = await call(h, "POST",
      "/casu/scriptable/actions/battery-checkin",
      { body: { scores: { craving: 3 } } });
    expect(unauth.status).toBe(401);
    const bad = await call(h, "POST",
      "/casu/scriptable/actions/battery-checkin",
      { token, body: { scores: { craving: 99 } } });
    expect(bad.status).toBe(400);
    const ok = await call(h, "POST",
      "/casu/scriptable/actions/battery-checkin",
      { token, body: { scores: { craving: 3, anxiety: 4 } } });
    expect(ok.status).toBe(200);
    expect((await ok.json()).recorded_axes).toBe(2);
  });
});
