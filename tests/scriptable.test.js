import { describe, test, expect } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createScriptableHandler, countsWidgetSource,
  BOOTSTRAP_SOURCE, mintToken, verifyToken } from "../src/scriptable.js";
import { streakDay, countsFacts, countsText, negotiateComponent,
  renderComponentAs, validateComponentRegistry,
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
    // nov 11 note: strict elapsed days, definition count stands
    expect(f.note.strictDays).toBe(37);
    const nov18 = countsFacts({ ...FACTS, now: new Date(2026, 10, 18) });
    expect(nov18.note.strictDays).toBe(7);
    expect(nov18.nicotine).toBe(16);
  });
  test("invalid/future start is null, never a baked count", () => {
    expect(streakDay("nope")).toBeNull();
    expect(streakDay("2999-01-01", new Date(2026, 0, 1))).toBeNull();
    expect(countsText({ ...FACTS, now: new Date(2026, 11, 18) }))
      .toContain("● 96 days sober");
    expect(countsText({ ...FACTS, now: new Date(2026, 11, 18) }))
      .toContain("strict 37 days since");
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
async function runWidgetSource(source, family) {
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
  class ListWidget extends Stack {
    setPadding() {}
  }
  const g = globalThis;
  const saved = { ListWidget: g.ListWidget, Color: g.Color,
    Font: g.Font, config: g.config, Script: g.Script };
  let widget = null;
  g.ListWidget = ListWidget;
  g.Color = class { constructor(c) { this.c = c; } };
  g.Font = { boldSystemFont: (s) => s, systemFont: (s) => s };
  g.config = { widgetFamily: family, runsInWidget: true, runsInApp: false };
  g.Script = { setWidget: (w) => { widget = w; }, complete: () => {} };
  try {
    eval(source);
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    Object.assign(g, saved);
  }
  return { widget, texts };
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
    expect(man.version).toBe("1.0.1");
    expect(man.script_url).toContain("/casu/scriptable/script/sober-counts/1.0.1.js");
    expect(man.script_url).toBe(
      "https://api.casuconsulto.click/casu/scriptable/script/sober-counts/1.0.1.js");
    expect(man.sha256).toMatch(/^[0-9a-f]{64}$/);
    const script = await call(h, "GET",
      "/casu/scriptable/script/sober-counts/1.0.1.js",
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
        body: { component: "sober-counts", version: "1.0.1" } });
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
