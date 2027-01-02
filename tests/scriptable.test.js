import { describe, test, expect } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createScriptableHandler, countsWidgetSource,
  statusWidgetSource, statusFacts, classifyProbeStatus,
  probeHosts, resetStatusProbeCache, SCRIPTABLE_WIDGETS,
  todayWidgetSource, todayFacts, resetTodayFactsCache,
  BOOTSTRAP_SOURCE, mintToken, verifyToken } from "../src/scriptable.js";
import { streakDay, countsFacts, countsText, countsHtml, statusText,
  todayText,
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
    expect(medText).toContain("unknown (not down): delta");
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
    expect(SCRIPTABLE_WIDGETS.status.latest).toBe("1.0.0");
    expect(SCRIPTABLE_WIDGETS.status.versions).toEqual(["1.0.0"]);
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
    expect(man.version).toBe("1.0.0");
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
    // sober-counts alone is closed without its config
    expect((await call(h, "GET",
      "/casu/scriptable/script/sober-counts/1.0.1.js", { token })).status)
      .toBe(503);
    const countsMan = await (await call(h, "GET",
      "/casu/scriptable/manifest.json?component=sober-counts",
      { token })).json();
    expect(countsMan.sha256).toBeNull();
  });
});

// mock bootstrap runtime: parameter selection + facts
// fetch/cache/offline against an in-memory icloud folder.
async function runBootstrap({ parameter, routes, files = new Map(),
  modified = new Map() }) {
  const g = globalThis;
  const texts = [], requests = [];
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
  const fm = {
    joinPath: (a, b) => `${a}/${b}`,
    documentsDirectory: () => "docs",
    fileExists: (p) => files.has(p) || p === "docs/casu-widgets",
    createDirectory: () => {},
    readString: (p) => files.get(p),
    writeString: (p, s) => { files.set(p, s); modified.set(p, new Date()); },
    downloadFileFromiCloud: async () => {},
    modificationDate: (p) => modified.get(p) || null,
  };
  class Request {
    constructor(url) { this.url = url; }
    async loadString() {
      requests.push(this.url);
      const r = routes(this.url);
      if (r instanceof Error) throw r;
      this.response = { statusCode: r.status };
      return typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    }
  }
  const keychain = new Map([["casu.scriptable.token", "tok-123"]]);
  const saved = {};
  const set = (k, v) => { saved[k] = g[k]; g[k] = v; };
  set("FileManager", { iCloud: () => fm });
  set("Keychain", { contains: (k) => keychain.has(k),
    get: (k) => keychain.get(k), set: (k, v) => keychain.set(k, v),
    remove: (k) => keychain.delete(k) });
  set("Request", Request);
  set("ListWidget", ListWidget);
  set("Color", class { constructor(c) { this.c = c; } });
  set("Font", { boldSystemFont: (s) => s, systemFont: (s) => s });
  set("config", { widgetFamily: "medium", runsInWidget: true,
    runsInApp: false });
  set("Script", { setWidget: () => {}, complete: () => {} });
  set("args", { widgetParameter: parameter });
  set("UUID", { string: () => "uuid" });
  set("Alert", class { addAction() {} async presentAlert() {} });
  delete g.__seen; delete g.__casuFacts;
  delete g.__casuFactsNote; delete g.__casuStatusNote;
  try {
    eval(BOOTSTRAP_SOURCE);
    await new Promise((r) => setTimeout(r, 30));
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete g[k]; else g[k] = v;
    }
  }
  return { texts, requests, files, seen: g.__seen };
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

describe("bootstrap: parameter + facts cache/offline", () => {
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
    expect(JSON.parse(r.files.get(
      "docs/casu-widgets/status.facts.json"))).toEqual(facts);
  });
  test("blank parameter defaults sober-counts, no facts fetch", async () => {
    const r = await runBootstrap({ parameter: "",
      routes: bootstrapRoutes({ status: 500, body: {} }) });
    expect(r.requests.some((u) => u.includes("component=sober-counts")))
      .toBe(true);
    expect(r.requests.some((u) => u.includes("/facts/"))).toBe(false);
    expect(r.seen.facts).toBeNull();
  });
  test("facts failure serves cache stale, cache not overwritten", async () => {
    const cached = { ok: true, component: "status",
      as_of: "2027-01-01T17:30:00Z", totals: { down: 1 } };
    const files = new Map([["docs/casu-widgets/status.facts.json",
      JSON.stringify(cached)]]);
    const modified = new Map([["docs/casu-widgets/status.facts.json",
      new Date(Date.now() - 30 * 60000)]]);
    const r = await runBootstrap({ parameter: "status", files, modified,
      routes: bootstrapRoutes({ status: 503,
        body: { ok: false, error: "registry-doctor not published yet" } }) });
    expect(r.seen.facts).toEqual(cached);
    expect(r.seen.factsNote).toContain("◆ stale facts · cached 30m ago");
    expect(r.files.get("docs/casu-widgets/status.facts.json"))
      .toBe(JSON.stringify(cached));
  });
  test("facts failure, no cache: facts null + unavailable note", async () => {
    const r = await runBootstrap({ parameter: "status",
      routes: bootstrapRoutes(new Error("network down")) });
    // facts request throws inside bootstrap req -> stale path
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
    const r = await runBootstrap({ parameter: "status", files, modified,
      routes: () => new Error("offline") });
    expect(r.seen.facts).toEqual(cached);
    expect(r.seen.factsNote).toContain("stale facts · cached 2h ago");
    expect(r.seen.statusNote).toContain("◆ offline · cached widget");
  });
  test("invalid parameter is a named message, no fetch", async () => {
    const r = await runBootstrap({ parameter: "../etc",
      routes: bootstrapRoutes({ status: 200, body: {} }) });
    expect(r.texts.join(" ")).toContain("bad widget parameter");
    expect(r.requests.length).toBe(0);
  });
  test("bootstrap source: parameter + facts plumbing, no secret", () => {
    expect(BOOTSTRAP_SOURCE).toContain("args.widgetParameter");
    expect(BOOTSTRAP_SOURCE).toContain("__casuFacts");
    expect(BOOTSTRAP_SOURCE).toContain("facts_url");
    expect(BOOTSTRAP_SOURCE).not.toContain("2026-09-14");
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
    expect(SCRIPTABLE_WIDGETS.today.latest).toBe("1.0.0");
    expect(SCRIPTABLE_WIDGETS.today.versions).toEqual(["1.0.0"]);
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
      expect(man.version).toBe("1.0.0");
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
