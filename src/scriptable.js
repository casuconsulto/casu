/**
 * scriptable adapter (spec component-registry-generalization,
 * scriptable rendering; oz go 2027-01-01): ios home/lock
 * widgets via Scriptable, delivered bootstrap + manifest.
 * one bootstrap pasted once fetches the manifest (component
 * id, version, script url, sha256), caches the versioned
 * widget script in scriptable's icloud folder, runs it; each
 * refresh checks the manifest first. rollback = manifest pin
 * points back. offline runs cache with failure state shown.
 *
 * auth: device secret generated on-phone into scriptable
 * keychain (never chat/logs/bootstrap file), pairing code
 * approved through the admin-gated path, server issues an
 * hmac-signed token (device id + scriptable:read) stored in
 * keychain. manifest + script require it; device must still
 * be approved. unauth 401, unconfigured 503 fail-closed.
 *
 * first payload sober-counts: counts computed on-device at
 * render from dates alone (oz ruling 2026-12-18). oz
 * 2027-01-01: sober-counts is not a custom component — it is
 * a named composition of two day-counts over the countable
 * facts type, params (start dates) in the composition
 * definition; the sober date is not private, no private-
 * config seam for counts. versions <=1.0.1 keep the legacy
 * private-config shape for rollback only. javascript/bun.
 *
 * multi-widget (slice 1 of 4, 2027-01-01): one bootstrap,
 * args.widgetParameter selects the component id (default
 * sober-counts, so the existing slot keeps working). dynamic
 * facts are never baked into a widget script: a widget that
 * declares facts gets an auth-gated GET
 * /scriptable/facts/<component>.json (same deviceGate, token
 * scope scriptable:read); the manifest gains facts_url, the
 * bootstrap fetches facts each run with the keychain token,
 * caches them beside the script, and passes
 * globalThis.__casuFacts + __casuFactsNote before eval. only
 * an ok:true response overwrites cached facts; failure serves
 * cached facts with a stale note + age, no cache is facts
 * null and the widget renders its unavailable state. the
 * token never enters a widget script. second payload: status.
 *
 * third payload: today (slice 2 of 4, 2027-01-01). oz ruling:
 * last-known-good bus plan + day calendar pre-rendered/decided
 * beginning of day with occasional recheck, NOT live-fetch on
 * widget render. facts handler reads the dashboard producer
 * feed's lkg agenda+travel server-side (scope=public only;
 * plain get serves lkg, stale triggers dash background
 * revalidate, so the widget fetch is the occasional recheck),
 * trims to 1-4kb, and serves auth-gated to oz's phone only.
 * appointments are private: never logged, never in repo/tests
 * (synthetic fixtures only), never on a public surface.
 *
 * fourth payload: queue (slice 3 of 4, 2027-01-01). tx/agent
 * progress at a glance, read in-process from the progress
 * store (src/progress.js list + splitLiveHistory). labels and
 * phases may carry private-ish text, so facts ship truncated
 * label + phase only — never note, owner, id, endpoint, or
 * history — auth-served to oz's phone only, never logged.
 * fresh / stale-recent / stale-old (>24h, count only, the
 * zombie bucket) / recently finished are distinct; a store
 * that cannot be read is ok:false unavailable, never zeros.
 *
 * fifth payload: battery (slice 4 of 4, 2027-01-01). last
 * cads values per axis, read server-side from the cads
 * latest.json (public by oz call, no credential server-side,
 * never the write token) and served ONLY through the pairing
 * deviceGate to oz's phone. values are private: never logged,
 * never in repo/tests (synthetic fixtures only), never on a
 * public surface. axes are last-known per dimension and can
 * differ in time (partial check-ins first-class), so no face
 * implies one moment: as-of is the newest axis, per-axis age
 * on large. null renders —, never 0. upstream cache 60s
 * accepted (memo below). stale marker past 36h is inference
 * from the noon+daily check-in cadence, not an oz ruling:
 * age is always labeled, ◆ only past that threshold.
 *
 * dumb bootstrap (oz ruling 2027-01-01 18:26 cst): the
 * bootstrapper has no opinion and just loads the things; it
 * should never need to change. all selection/dispatch logic
 * lives in the server-served entry script. the bootstrap
 * hardcoded to the sober-counts entry is therefore final:
 * it enrolls, fetches that manifest, caches, evals — and
 * because eval runs in the bootstrap's own context,
 * args.widgetParameter is visible to the served script.
 * sober-counts 1.2.0+ is that dispatcher: blank/sober-counts
 * renders counts, any other parameter fetches that
 * component's manifest+script+facts with the keychain token,
 * caches per component, evals it; unknown/invalid parameter
 * is a named error widget, never a crash. this supersedes
 * the multi-widget slice's parameter-selecting bootstrap:
 * oz never re-pastes for a new widget, slots differ only by
 * parameter on the existing "casu counts" script.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, createHmac, randomInt, randomUUID,
  timingSafeEqual } from "node:crypto";
import { streakDay, dayCountValue,
  SOBER_COUNTS_COMPOSITION } from "./components.js";
import { list as progressList, splitLiveHistory,
  defaultStore as progressDefaultStore } from "./progress.js";

export const SCRIPTABLE_USAGE =
  "casu scriptable status|devices|approve <pairing-code>|revoke <device-id>|pin <component> <version> (scriptable widget adapter; approve is oz pairing-code relay, admin token file ~/.config/casu/CASU_SCRIPTABLE_ADMIN_TOKEN)";

export const PAIRING_TTL_MS = 15 * 60 * 1000;
const ENROLL_PENDING_CAP = 5;
const ENROLL_RATE_PER_HOUR = 20;

// ---------- widget script source (runs in scriptable) ----------

/** generic day-count composition widget source (1.1.0+,
 * oz 2027-01-01): renders a composition of day-count
 * children (countable facts) — params ride in the script,
 * values computed on-device at render. adapter owns
 * styling/layout per family; labels + glyphs carry meaning,
 * never color alone (protanomaly). visual face unchanged
 * from 1.0.1 for the sober-counts composition. */
export function dayCountCompositionWidgetSource(composition, version) {
  const children = composition.children.map((c) => c.props);
  return `// casu widget: ${composition.id} v${version} (scriptable rendering,
// component registry). composition of day-counts over the
// countable facts type; values computed on-device from date
// params at render; deployed via manifest, do not edit on phone.
const COMPOSITION = ${JSON.stringify({ id: composition.id, children })};
const VERSION = ${JSON.stringify(version)};
${dayCountValue.toString()}
function countsNow() {
  const now = new Date();
  return COMPOSITION.children.map((p) => ({
    glyph: p.glyph, label: p.label, unit: p.unit || "days",
    date: p.date, mode: p.mode || "since",
    value: dayCountValue(p.date, p.mode || "since", now),
  }));
}
function buildCountsWidget(family, statusNote) {
  const counts = countsNow();
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(16, 18, 16, 18);
  const ink = new Color("#f2f2f2");
  const dim = new Color("#b8bcc4");
  const line = (parent, text, size, bold, color) => {
    const t = parent.addText(text);
    t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
    t.textColor = color || ink;
    t.minimumScaleFactor = 0.6;
    return t;
  };
  const block = (parent, c, size, labelSize) => {
    const s = parent.addStack();
    s.layoutVertically();
    line(s, c.glyph + " " + (c.value == null ? "?" : c.value), size, true);
    line(s, c.unit + " " + c.label, labelSize || 12, false, dim);
    return s;
  };
  if (family && family.indexOf("accessory") === 0) {
    line(w, counts.map((c) =>
      c.glyph + " " + c.value + " " + c.label).join(" · "), 13, true);
  } else if (family === "small") {
    w.addSpacer();
    counts.forEach((c, i) => {
      if (i) w.addSpacer(10);
      block(w, c, 34, 12);
    });
    w.addSpacer();
    if (statusNote) line(w, statusNote, 10, false, dim);
  } else {
    const big = family === "large" ? 64 : 52;
    w.addSpacer();
    const row = w.addStack();
    row.layoutHorizontally();
    counts.forEach((c, i) => {
      if (i) row.addSpacer();
      block(row, c, big, 14);
    });
    if (family === "large") {
      w.addSpacer(14);
      for (const c of counts)
        line(w, c.glyph + " " + c.label + " since " + c.date, 13, false, dim);
    }
    w.addSpacer();
    line(w, statusNote || ("casu · " + COMPOSITION.id + " v" + VERSION),
      10, false, dim);
  }
  const next = new Date();
  next.setHours(24, 5, 0, 0);
  const hour = new Date(Date.now() + 60 * 60 * 1000);
  w.refreshAfterDate = next < hour ? next : hour;
  return w;
}
(async () => {
  const family = (typeof globalThis !== "undefined" &&
    globalThis.__casuPresentFamily) ||
    (typeof config !== "undefined" && config.widgetFamily) || "medium";
  const note = typeof globalThis !== "undefined" ? globalThis.__casuStatusNote : null;
  const w = buildCountsWidget(family, note || null);
  if (typeof config !== "undefined" && config.runsInWidget) Script.setWidget(w);
  else if (typeof config !== "undefined" && config.runsInApp) {
    if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
  Script.complete();
})();
`;
}

/** dispatch decision for a widget parameter (oz 2027-01-01
 * 18:26 cst: bootstrap dumb, served script decides). blank
 * or sober-counts renders counts in place; a well-formed id
 * dispatches to that component; anything else is a named
 * error, never fetched. unknown-but-well-formed is decided
 * by the manifest 404 at dispatch time, also named. */
export function dispatchTarget(parameter) {
  const param = String(parameter ?? "").trim();
  if (!param || param === "sober-counts") return { kind: "counts" };
  if (!/^[\w-]+$/.test(param)) return { kind: "invalid", param };
  return { kind: "component", id: param };
}

/** sober-counts 1.2.0+: counts face + dispatcher. the dumb
 * bootstrap evals this entry script in its own context, so
 * args.widgetParameter is visible here. blank/sober-counts
 * renders the composition exactly as 1.1.0 (footer version
 * aside); any other parameter fetches that component's
 * manifest + script + facts with the keychain token, caches
 * per component beside the counts cache, passes facts
 * globals, evals it. facts failure serves cached facts
 * stale-labeled, offline serves cached script + facts
 * labeled, unknown component is a named error widget. */
export function countsDispatcherSource(version) {
  const counts = dayCountCompositionWidgetSource(
    SOBER_COUNTS_COMPOSITION, version);
  return `// casu entry widget: sober-counts v${version} (scriptable
// rendering, component registry). dispatcher: the bootstrap
// is a dumb loader with no opinion (oz 2027-01-01); all
// selection lives here, server-served. blank parameter (or
// sober-counts) renders counts; any other parameter loads
// that component. deployed via manifest, do not edit.
(async () => {
  let __param = String(
    (typeof args !== "undefined" && args.widgetParameter) || "").trim();
  // tap menu (oz 2027-01-01 19:01 cst): widget tap action
  // "run script" lands here in-app; view / act / open web
  // per component. bootstrap stays dumb; menu is served.
  const __MENU = {
    "sober-counts": { title: "counts",
      web: "https://dashboard.casuconsulto.click/", act: null,
      actWhy: "no action for counts yet" },
    "status": { title: "status",
      web: "https://infra.casuconsulto.click/", act: null,
      actWhy: "no action for status yet" },
    "today": { title: "today",
      web: "https://dashboard.casuconsulto.click/", act: null,
      actWhy: "no action for today yet" },
    "queue": { title: "queue",
      web: "https://infra.casuconsulto.click/", act: null,
      actWhy: "no action for queue yet" },
    "battery": { title: "battery",
      web: "https://dashboard.casuconsulto.click/",
      act: "log check-in" },
    "battery-now": { title: "battery now",
      web: "https://dashboard.casuconsulto.click/",
      act: "log check-in" },
    "battery-rolling": { title: "battery rolling",
      web: "https://dashboard.casuconsulto.click/",
      act: "log check-in" },
  };
  let __id = __param || "sober-counts";
  let __choice = null;
  if (typeof config !== "undefined" && config.runsInApp) {
    // tap-run in-app carries no widget parameter (oz device
    // report 19:22: tapping queue just opened scriptable):
    // never dead-end — picker first when parameter absent.
    if (!__param) {
      const __pick = new Alert();
      __pick.title = "casu";
      __pick.message = "which widget?";
      const __ids = Object.keys(__MENU);
      for (const __cid of __ids)
        __pick.addAction(__MENU[__cid].title);
      __pick.addCancelAction("cancel");
      const __pickedId = await __pick.presentAlert();
      if (__pickedId === -1) { Script.complete(); return; }
      __id = __ids[__pickedId];
      __param = __id === "sober-counts" ? "" : __id;
    }
    const __entry = __MENU[__id];
    if (!__entry) {
      const __a = new Alert();
      __a.title = "▲ casu: unknown component";
      __a.message = "parameter: " + __param + "\\nknown: " +
        Object.keys(__MENU).join(", ");
      __a.addAction("ok");
      await __a.presentAlert();
      Script.complete();
      return;
    }
    const __a = new Alert();
    __a.title = "casu · " + __entry.title;
    __a.message = "view detail, act, or open web";
    __a.addAction("view");
    __a.addAction(__entry.act ? "act · " + __entry.act
      : "act · unavailable");
    __a.addAction("open web");
    __a.addCancelAction("cancel");
    const __picked = await __a.presentAlert();
    if (__picked === -1) { Script.complete(); return; }
    __choice = ["view", "act", "open"][__picked];
    if (__choice === "open") {
      Safari.open(__entry.web);
      Script.complete();
      return;
    }
    if (__choice === "act" && !__entry.act) {
      const __b = new Alert();
      __b.title = "◆ act unavailable";
      __b.message = __entry.actWhy;
      __b.addAction("ok");
      await __b.presentAlert();
      Script.complete();
      return;
    }
    if (__choice === "act" && __entry.act === "log check-in") {
      const __axes = [["craving","💉 craving"],["nicotine","🚬 nicotine"],
        ["anxiety","😬 anxiety"],["depression","😔 depression"],
        ["discontent","⏭️ discontent"],["satisfaction","😌 satisfaction"],
        ["comfort","🫠 comfort"],["inspiration","✨ inspiration"],
        ["contentment","▶️ contentment"]];
      const __f = new Alert();
      __f.title = "log check-in";
      __f.message = "0-10 each, blank skips that axis";
      for (const __ax of __axes) __f.addTextField(__ax[1], "");
      __f.addAction("log");
      __f.addCancelAction("cancel");
      if (await __f.presentAlert() === -1) {
        Script.complete(); return;
      }
      const __scores = {};
      let __bad = null;
      __axes.forEach((__ax, __i) => {
        const __raw = String(__f.textFieldValue(__i) || "").trim();
        if (!__raw) return;
        if (!/^\\d{1,2}$/.test(__raw) || Number(__raw) > 10)
          __bad = __ax[1];
        else __scores[__ax[0]] = Number(__raw);
      });
      const __done = async (__title, __msg) => {
        const __b = new Alert();
        __b.title = __title; __b.message = __msg;
        __b.addAction("ok");
        await __b.presentAlert();
        Script.complete();
      };
      if (__bad) {
        await __done("▲ not logged",
          __bad + " must be an integer 0-10"); return;
      }
      if (!Object.keys(__scores).length) {
        await __done("◆ nothing to log",
          "every axis was blank"); return;
      }
      try {
        if (!Keychain.contains("casu.scriptable.token"))
          throw new Error("not paired yet; run casu counts in app");
        const __r = new Request(
          "https://api.casuconsulto.click/casu/scriptable" +
          "/actions/battery-checkin");
        __r.method = "POST";
        __r.headers = { "content-type": "application/json",
          authorization: "Bearer " +
            Keychain.get("casu.scriptable.token") };
        __r.body = JSON.stringify({ scores: __scores });
        try { __r.timeoutInterval = 15; } catch (e) {}
        const __text = await __r.loadString();
        const __status = __r.response ? __r.response.statusCode : 0;
        if (__status !== 200)
          throw new Error("check-in failed: http " + __status);
        await __done("■ check-in logged",
          Object.keys(__scores).length + " axes recorded");
      } catch (e) {
        await __done("▲ check-in not logged",
          String(e.message || e));
      }
      return;
    }
    if (__choice === "view" && __id === "sober-counts")
      globalThis.__casuPresentFamily = "large";
  }
  if (!__param || __param === "sober-counts") {
${counts}
    return;
  }
  const __BASE = "https://api.casuconsulto.click/casu/scriptable";
  const __present = async (w) => {
    if (config.runsInWidget) Script.setWidget(w);
    else await w.presentMedium();
    Script.complete();
  };
  const __message = (title, lines) => {
    const w = new ListWidget();
    w.backgroundColor = new Color("#0d1014");
    w.setPadding(16, 18, 16, 18);
    const t = w.addText(title);
    t.font = Font.boldSystemFont(15);
    t.textColor = new Color("#f2f2f2");
    for (const line of lines) {
      w.addSpacer(6);
      const x = w.addText(line);
      x.font = Font.systemFont(12);
      x.textColor = new Color("#b8bcc4");
      x.minimumScaleFactor = 0.6;
    }
    w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
    return w;
  };
  if (!/^[\\w-]+$/.test(__param)) {
    await __present(__message("▲ casu: bad widget parameter",
      ["parameter: " + __param,
       "set it to a component id, e.g. status or sober-counts"]));
    return;
  }
  // cache stores: icloud first (counts-era cache), local
  // fallback. a cache write must never break render (oz
  // 2027-01-01 18:38 cst: "offline - cached widget - failed
  // writing to disk" on a parameter slot): writes are
  // best-effort per store, fresh script/facts render from
  // memory, failure is labeled cache-write-failed, never
  // offline. reads check both stores.
  const __stores = [];
  try { __stores.push(FileManager.iCloud()); } catch (e) {}
  try { __stores.push(FileManager.local()); } catch (e) {}
  const __dirOf = (__fm) =>
    __fm.joinPath(__fm.documentsDirectory(), "casu-widgets");
  const __ensureDir = (__fm) => {
    const __dir = __dirOf(__fm);
    if (!__fm.fileExists(__dir)) __fm.createDirectory(__dir, true);
    return __dir;
  };
  const __readCached = async (__name) => {
    for (const __fm of __stores) {
      try {
        const __path = __fm.joinPath(__dirOf(__fm), __name);
        if (!__fm.fileExists(__path)) continue;
        try { await __fm.downloadFileFromiCloud(__path); } catch (e) {}
        const __text = __fm.readString(__path);
        if (__text == null) continue;
        let __modified = null;
        try { __modified = __fm.modificationDate(__path); } catch (e) {}
        return { text: __text, modified: __modified };
      } catch (e) {}
    }
    return null;
  };
  let __cacheWriteError = null;
  const __writeCached = async (__name, __text) => {
    for (const __fm of __stores) {
      try {
        const __path = __fm.joinPath(__ensureDir(__fm), __name);
        // existing icloud placeholder must materialize before
        // overwrite, else writeString throws failed-writing.
        if (__fm.fileExists(__path)) {
          try { await __fm.downloadFileFromiCloud(__path); }
          catch (e) {}
        }
        __fm.writeString(__path, __text);
        return true;
      } catch (e) { __cacheWriteError = String(e.message || e); }
    }
    return false;
  };
  const __req = async (url, headers) => {
    const r = new Request(url);
    r.method = "GET";
    r.headers = Object.assign({ "content-type": "application/json" },
      headers || {});
    try { r.timeoutInterval = 15; } catch (e) {}
    const text = await r.loadString();
    let data = null;
    try { data = JSON.parse(text); } catch (e) {}
    return { status: r.response ? r.response.statusCode : 0, text, data };
  };
  const __ageLabel = (ageS) => {
    if (ageS == null) return "age unknown";
    const s = Math.max(0, Math.round(ageS));
    if (s < 90) return s + "s ago";
    if (s < 3600) return Math.round(s / 60) + "m ago";
    if (s < 86400) return (Math.round(s / 360) / 10) + "h ago";
    return (Math.round(s / 8640) / 10) + "d ago";
  };
  const __cachedFacts = async () => {
    try {
      const __hit = await __readCached(__param + ".facts.json");
      if (!__hit) return null;
      const facts = JSON.parse(__hit.text);
      if (!facts || facts.ok !== true) return null;
      let ageS = null;
      if (__hit.modified)
        ageS = (Date.now() - __hit.modified.getTime()) / 1000;
      if (ageS == null && facts.as_of) {
        const parsed = Date.parse(facts.as_of);
        if (parsed) ageS = (Date.now() - parsed) / 1000;
      }
      return { facts, ageS };
    } catch (e) { return null; }
  };
  let __note = null;
  let __facts = null;
  let __factsNote = null;
  let __scriptText = null;
  try {
    if (!Keychain.contains("casu.scriptable.token"))
      throw new Error("not paired yet; run casu counts in app");
    const __auth = { authorization:
      "Bearer " + Keychain.get("casu.scriptable.token") };
    const __man = await __req(
      __BASE + "/manifest.json?component=" + __param, __auth);
    if (__man.status === 401) {
      Keychain.remove("casu.scriptable.token");
      throw new Error("token refused; re-pair on next run");
    }
    if (__man.status === 404) {
      await __present(__message("▲ casu: unknown component",
        ["parameter: " + __param,
         "known: sober-counts, status, today, queue, battery, " +
         "battery-rolling, battery-now"]));
      return;
    }
    if (__man.status !== 200 || !__man.data || !__man.data.script_url)
      throw new Error("manifest failed: http " + __man.status);
    let __meta = null;
    try {
      const __hit = await __readCached(__param + ".json");
      if (__hit) __meta = JSON.parse(__hit.text);
    } catch (e) {}
    if (__meta && __meta.version === __man.data.version) {
      const __hit = await __readCached(__param + ".js");
      if (__hit) __scriptText = __hit.text;
    }
    if (!__scriptText) {
      const __script = await __req(__BASE + "/script/" + __param +
        "/" + __man.data.version + ".js", __auth);
      if (__script.status !== 200 || !__script.text)
        throw new Error("script download failed: http " + __script.status);
      __scriptText = __script.text;
      const __wroteScript =
        await __writeCached(__param + ".js", __script.text);
      const __wroteMeta = await __writeCached(__param + ".json",
        JSON.stringify({ version: __man.data.version,
          sha256: __man.data.sha256 }));
      if (!__wroteScript || !__wroteMeta)
        __note = "◆ cache write failed · fresh widget · " +
          (__cacheWriteError || "unknown");
    }
    if (__man.data.facts_url) {
      let __reason = null;
      try {
        const __got = await __req(
          __BASE + "/facts/" + __param + ".json", __auth);
        if (__got.status === 200 && __got.data && __got.data.ok === true) {
          __facts = __got.data;
          if (!await __writeCached(__param + ".facts.json",
              JSON.stringify(__got.data)))
            __factsNote = "◆ cache write failed · fresh facts · " +
              (__cacheWriteError || "unknown");
        } else {
          __reason = (__got.data && __got.data.error) ||
            ("facts failed: http " + __got.status);
        }
      } catch (e) { __reason = String(e.message || e); }
      if (!__facts) {
        const __cached = await __cachedFacts();
        if (__cached) {
          __facts = __cached.facts;
          __factsNote = "◆ stale facts · cached " +
            __ageLabel(__cached.ageS) + " · " + __reason;
        } else {
          __factsNote = "◆ facts unavailable · " + __reason;
        }
      }
    }
  } catch (e) {
    if (!__scriptText) {
      const __hit = await __readCached(__param + ".js");
      if (__hit) __scriptText = __hit.text;
    }
    if (!__scriptText) {
      await __present(__message("▲ casu unavailable",
        [__param + ": " + String(e.message || e),
         "no cached widget yet; run in app on wifi"]));
      return;
    }
    __note = "◆ offline · cached widget · " + String(e.message || e);
    if (!__facts) {
      const __cached = await __cachedFacts();
      if (__cached) {
        __facts = __cached.facts;
        __factsNote = "◆ stale facts · cached " +
          __ageLabel(__cached.ageS) + " · offline";
      }
    }
  }
  globalThis.__casuStatusNote = __note;
  globalThis.__casuFacts = __facts;
  globalThis.__casuFactsNote = __factsNote;
  if (__choice === "view") {
    // rich in-app detail from facts, table rows; history
    // series summarized by point count, never dumped raw.
    const __table = new UITable();
    __table.showSeparators = true;
    const __row = (__a, __b) => {
      const __r = new UITableRow();
      __r.height = 44;
      __r.addText(String(__a), String(__b == null ? "—" : __b));
      __table.addRow(__r);
    };
    __row("casu · " + __param, __factsNote || __note || "detail");
    const __f = __facts;
    if (!__f) __row("▲ facts unavailable", __factsNote || "no facts");
    else if (Array.isArray(__f.axes)) {
      for (const __ax of __f.axes)
        __row(__ax.emoji + " " + __ax.label,
          (__ax.value == null ? "—" : __ax.value) +
          (__ax.timestamp ? " · " + __ax.timestamp : ""));
      if (__f.history && __f.history.series)
        __row("rolling history",
          Object.values(__f.history.series)
            .reduce((__n, __pts) => __n + __pts.length, 0) +
          " points · " + (__f.history.window_days || 30) + "d");
      else if (__f.history_error)
        __row("▲ history unavailable", __f.history_error);
    } else {
      let __count = 0;
      const __walk = (__obj, __prefix) => {
        for (const [__k, __v] of Object.entries(__obj || {})) {
          if (__count >= 60) return;
          const __key = __prefix ? __prefix + "." + __k : __k;
          if (__v && typeof __v === "object" &&
              !Array.isArray(__v)) __walk(__v, __key);
          else {
            __count++;
            __row(__key, Array.isArray(__v)
              ? __v.length + " items"
              : String(__v).slice(0, 80));
          }
        }
      };
      __walk(__f, "");
    }
    await __table.present();
    Script.complete();
    return;
  }
  eval(__scriptText);
})();
`;
}

/** counts widget source for one version. 1.2.0+ is the
 * dispatcher (counts + parameter dispatch, oz 2027-01-01
 * dumb-bootstrap ruling); 1.1.0 is the generic day-count
 * composition (params in composition, no private config);
 * <=1.0.1 legacy shapes take facts (start dates) injected
 * from private config, rollback only. */
export function countsWidgetSource(facts, version) {
  if (["1.2.0", "1.2.1", "1.3.0", "1.3.1"].includes(version))
    return countsDispatcherSource(version);
  if (version === "1.1.0")
    return dayCountCompositionWidgetSource(SOBER_COUNTS_COMPOSITION, version);
  // note line only in 1.0.0 (rollback shape); oz 2027-01-01:
  // "that note doesn't have to be there at all" — 1.0.1+ drops
  // it at every size and the note facts never reach the phone.
  const showNote = version === "1.0.0";
  const shipped = showNote ? facts
    : { soberSince: facts.soberSince, nicotineSince: facts.nicotineSince };
  return `// casu widget: sober-counts v${version} (scriptable rendering,
// component registry). counts computed on-device from start
// dates at render; deployed via manifest, do not edit on phone.
const FACTS = ${JSON.stringify(shipped)};
const VERSION = ${JSON.stringify(version)};
const SHOW_NOTE = ${showNote};
${streakDay.toString()}
function countsNow() {
  const now = new Date();
  const strict = FACTS.nicotineNote && FACTS.nicotineNote.date
    ? streakDay(FACTS.nicotineNote.date, now) : null;
  return {
    sober: streakDay(FACTS.soberSince, now),
    nicotine: streakDay(FACTS.nicotineSince, now),
    strictDays: strict != null ? strict - 1 : null,
  };
}
function buildCountsWidget(family, statusNote) {
  const c = countsNow();
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(16, 18, 16, 18);
  const ink = new Color("#f2f2f2");
  const dim = new Color("#b8bcc4");
  const line = (parent, text, size, bold, color) => {
    const t = parent.addText(text);
    t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
    t.textColor = color || ink;
    t.minimumScaleFactor = 0.6;
    return t;
  };
  const block = (parent, glyph, count, label, size, labelSize) => {
    const s = parent.addStack();
    s.layoutVertically();
    line(s, glyph + " " + (count == null ? "?" : count), size, true);
    line(s, label, labelSize || 12, false, dim);
    return s;
  };
  if (family && family.indexOf("accessory") === 0) {
    line(w, "● " + c.sober + " sober · ◆ " + c.nicotine + " nicotine-free", 13, true);
  } else if (family === "small") {
    w.addSpacer();
    block(w, "●", c.sober, "days sober", 34, 12);
    w.addSpacer(10);
    block(w, "◆", c.nicotine, "days nicotine-free", 34, 12);
    w.addSpacer();
    if (statusNote) line(w, statusNote, 10, false, dim);
  } else {
    const big = family === "large" ? 64 : 52;
    w.addSpacer();
    const row = w.addStack();
    row.layoutHorizontally();
    block(row, "●", c.sober, "days sober", big, 14);
    row.addSpacer();
    block(row, "◆", c.nicotine, "days nicotine-free", big, 14);
    if (SHOW_NOTE && FACTS.nicotineNote) {
      w.addSpacer(8);
      line(w, "▸ note " + FACTS.nicotineNote.date + ": " +
        FACTS.nicotineNote.label +
        (c.strictDays != null ? " · strict " + c.strictDays + " days since" : ""),
        11, false, dim);
    }
    if (family === "large") {
      w.addSpacer(14);
      line(w, "● sober since " + FACTS.soberSince, 13, false, dim);
      line(w, "◆ nicotine-free since " + FACTS.nicotineSince, 13, false, dim);
    }
    w.addSpacer();
    line(w, statusNote || ("casu · sober-counts v" + VERSION), 10, false, dim);
  }
  const next = new Date();
  next.setHours(24, 5, 0, 0);
  const hour = new Date(Date.now() + 60 * 60 * 1000);
  w.refreshAfterDate = next < hour ? next : hour;
  return w;
}
(async () => {
  const family = (typeof config !== "undefined" && config.widgetFamily) || "medium";
  const note = typeof globalThis !== "undefined" ? globalThis.__casuStatusNote : null;
  const w = buildCountsWidget(family, note || null);
  if (typeof config !== "undefined" && config.runsInWidget) Script.setWidget(w);
  else if (typeof config !== "undefined" && config.runsInApp) {
    if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
  Script.complete();
})();
`;
}

/** status widget source for one version. static script: all
 * dynamic data arrives as globalThis.__casuFacts (fetched by
 * the bootstrap from the auth-gated facts endpoint, cached
 * beside the script) + __casuFactsNote when stale/offline.
 * shape + label carry meaning, never color alone. */
export function statusWidgetSource(version) {
  return `// casu widget: status v${version} (scriptable rendering,
// component registry). facts fetched per run by the bootstrap
// (auth-gated), never baked in; do not edit on phone.
const VERSION = ${JSON.stringify(version)};
function ageLabel(ageS) {
  if (ageS == null) return "age unknown";
  const s = Math.max(0, Math.round(ageS));
  if (s < 90) return s + "s ago";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  if (s < 86400) return (Math.round(s / 360) / 10) + "h ago";
  return (Math.round(s / 8640) / 10) + "d ago";
}
function buildStatusWidget(family, facts, factsNote, statusNote) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(16, 18, 16, 18);
  const ink = new Color("#f2f2f2");
  const dim = new Color("#b8bcc4");
  const line = (parent, text, size, bold, color) => {
    const t = parent.addText(text);
    t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
    t.textColor = color || ink;
    t.minimumScaleFactor = 0.6;
    return t;
  };
  const footer = () => line(w, "casu · status v" + VERSION, 10, false, dim);
  const note = statusNote || factsNote;
  const f = facts && facts.ok === true ? facts : null;
  if (!f) {
    const why = facts && facts.error ? facts.error : "no facts fetched yet";
    if (family && family.indexOf("accessory") === 0) {
      line(w, "▲ status unavailable", 13, true);
    } else {
      line(w, "▲ status unavailable", family === "small" ? 16 : 20, true);
      w.addSpacer(6);
      line(w, why, 12, false, dim);
      if (note) { w.addSpacer(6); line(w, note, 11, false, dim); }
      w.addSpacer();
      footer();
    }
    w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
    return w;
  }
  const t = f.totals || {};
  const pending = !f.probe || f.probe.state === "pending";
  const down = f.down || [];
  const unknown = f.unknown || [];
  const units = f.failed_units;
  const headline = pending
    ? "◆ probe pending · ■ " + t.prod + " prod"
    : t.down > 0 ? "▲ " + t.down + " down · ● " + t.up + "/" + t.prod + " up"
    : t.unknown > 0 ? "◆ " + t.unknown + " unknown · ● " + t.up + "/" + t.prod + " up"
    : t.prod > 0 ? "● all up · " + t.up + "/" + t.prod
    : "■ no prod hosts";
  const registryLine = (f.registry && f.registry.stale
      ? "◆ registry stale · " : "■ registry · ") +
    ageLabel(f.registry ? f.registry.age_s : null);
  if (family && family.indexOf("accessory") === 0) {
    line(w, headline +
      (units && units.length ? " · ▲ " + units.length + " units" : ""), 13, true);
  } else if (family === "small") {
    line(w, "■ status", 14, true, dim);
    w.addSpacer();
    line(w, headline, 20, true);
    w.addSpacer(6);
    line(w, "■ " + t.projects + " projects · preview-only " +
      t.preview_only + " · retired " + t.retired, 11, false, dim);
    line(w, registryLine, 11, false, dim);
    if (units == null) line(w, "◆ failed units unknown", 11, false, dim);
    else if (units.length)
      line(w, "▲ failed units: " + units.length, 11, false, dim);
    w.addSpacer();
    if (note) line(w, note, 10, false, dim);
    footer();
  } else {
    const large = family === "large";
    line(w, "■ status" + (f.env ? " · " + f.env : ""), 14, true, dim);
    w.addSpacer(4);
    line(w, headline, large ? 30 : 26, true);
    line(w, "■ " + t.projects + " projects · preview-only " +
      t.preview_only + " · retired " + t.retired, 12, false, dim);
    const probeOld = f.probe && f.probe.state === "done" &&
      f.probe.age_s != null && f.probe.age_s > 900;
    if (large && (pending || probeOld ||
        (f.registry && f.registry.stale))) {
      w.addSpacer(6);
      line(w, "◆ " + [pending ? "probe pending" : null,
        probeOld ? "probe " + ageLabel(f.probe.age_s) : null,
        f.registry && f.registry.stale
          ? "registry stale · " + ageLabel(f.registry.age_s) : null]
        .filter(Boolean).join(" · "), 12, true, dim);
    }
    w.addSpacer(8);
    if (pending) {
      line(w, "◆ up/down not probed yet; totals are registry only",
        12, false, dim);
    } else if (down.length) {
      for (const d of down.slice(0, large ? 8 : 3))
        line(w, "▲ " + d.name + " · " + d.signal +
          (large && d.host ? " · " + d.host : "") +
          (large && d.last_deploy
            ? " · last deploy " + String(d.last_deploy).slice(0, 10) : ""),
          large ? 12 : 13, false);
      if (!large && down.length > 3)
        line(w, "▲ +" + (down.length - 3) + " more down", 12, false, dim);
    } else {
      line(w, "● no hosts down", 13, false);
    }
    if (!pending && unknown.length) {
      w.addSpacer(4);
      line(w, "◆ unknown: " +
        unknown.slice(0, large ? 8 : 3)
          .map((u) => u.name + " " + u.signal).join(", ") +
        (unknown.length > (large ? 8 : 3)
          ? " +" + (unknown.length - (large ? 8 : 3)) + " more" : ""),
        12, false, dim);
    }
    if (large) {
      w.addSpacer(8);
      line(w, "▸ recent deploys", 12, true, dim);
      if (f.recent_deploys && f.recent_deploys.length) {
        for (const r of f.recent_deploys.slice(0, 5))
          line(w, "▸ " + r.name + " · " + String(r.at).slice(0, 10) +
            (r.evidence ? " · " + r.evidence : ""), 12, false);
      } else line(w, "■ no deploy evidence", 12, false, dim);
      w.addSpacer(8);
      if (units == null) line(w, "◆ failed units unknown", 12, false, dim);
      else if (!units.length) line(w, "● no failed units", 12, false);
      else line(w, "▲ failed units: " + units.slice(0, 6).join(", ") +
        (units.length > 6 ? " +" + (units.length - 6) + " more" : ""),
        12, false);
    } else if (f.latest_deploy) {
      w.addSpacer(6);
      line(w, "▸ latest deploy " + f.latest_deploy.name + " · " +
        String(f.latest_deploy.at).slice(0, 10), 12, false, dim);
    } else {
      w.addSpacer(6);
      line(w, "■ no deploy evidence", 12, false, dim);
    }
    if (!large && units && units.length) {
      w.addSpacer(4);
      line(w, "▲ failed units: " + units.length, 12, false, dim);
    }
    w.addSpacer();
    line(w, registryLine +
      (f.probe && f.probe.state === "done"
        ? " · probe " + ageLabel(f.probe.age_s) : ""), 11, false, dim);
    if (note) line(w, note, 10, false, dim);
    footer();
  }
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  return w;
}
(async () => {
  const family = (typeof config !== "undefined" && config.widgetFamily) || "medium";
  const facts = typeof globalThis !== "undefined" ? globalThis.__casuFacts : null;
  const factsNote = typeof globalThis !== "undefined" ? globalThis.__casuFactsNote : null;
  const note = typeof globalThis !== "undefined" ? globalThis.__casuStatusNote : null;
  const w = buildStatusWidget(family, facts || null,
    factsNote || null, note || null);
  if (typeof config !== "undefined" && config.runsInWidget) Script.setWidget(w);
  else if (typeof config !== "undefined" && config.runsInApp) {
    if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
  Script.complete();
})();
`;
}

/** today widget source for one version. static script: facts
 * arrive as globalThis.__casuFacts (lkg agenda + bus plan,
 * trimmed server-side). next event + leave-by derive on-device
 * against now; passed leave-bys drop to the next chain. as-of
 * always shown; stale/yesterday/unavailable/no-events/no-bus
 * are distinct shape+label states, never color alone. */
export function todayWidgetSource(version) {
  return `// casu widget: today v${version} (scriptable rendering,
// component registry). lkg agenda + bus plan facts fetched per
// run by the bootstrap (auth-gated), never baked in, never
// live-fetched on render; do not edit on phone.
const VERSION = ${JSON.stringify(version)};
function pad2(n) { return (n < 10 ? "0" : "") + n; }
function chicagoDate(d) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA",
      { timeZone: "America/Chicago", year: "numeric",
        month: "2-digit", day: "2-digit" }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t).value;
    return get("year") + "-" + get("month") + "-" + get("day");
  } catch (e) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) +
      "-" + pad2(d.getDate());
  }
}
function chicagoClock(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-GB",
      { timeZone: "America/Chicago", hour: "2-digit",
        minute: "2-digit", hour12: false }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t).value;
    return pad2(Number(get("hour")) % 24) + ":" + get("minute");
  } catch (e) {
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
}
// parse an agenda/travel time: ISO instant, or HH:MM / h:mm
// am-pm on the plan date (device-local, chicago in practice).
function parseWhen(value, dateStr) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (s.indexOf("T") > 0) {
    const t = Date.parse(s);
    return isNaN(t) ? null : t;
  }
  const m = s.match(/^(\\d{1,2}):(\\d{2})\\s*([aApP][mM])?/);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) {
    const pm = m[3].toLowerCase() === "pm";
    if (pm && h < 12) h += 12;
    if (!pm && h === 12) h = 0;
  }
  const dp = String(dateStr || "").split("-").map(Number);
  const base = dp.length === 3 && dp.every(isFinite)
    ? new Date(dp[0], dp[1] - 1, dp[2]) : new Date();
  base.setHours(h, Number(m[2]), 0, 0);
  return base.getTime();
}
function fmtWhen(value, dateStr) {
  if (value == null) return "?";
  const s = String(value).trim();
  if (s.indexOf("T") > 0) return chicagoClock(s) || s;
  return s;
}
function buildTodayWidget(family, facts, factsNote, statusNote) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(16, 18, 16, 18);
  const ink = new Color("#f2f2f2");
  const dim = new Color("#b8bcc4");
  const line = (parent, text, size, bold, color) => {
    const t = parent.addText(text);
    t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
    t.textColor = color || ink;
    t.minimumScaleFactor = 0.6;
    return t;
  };
  const footer = () => line(w, "casu · today v" + VERSION, 10, false, dim);
  const note = statusNote || factsNote;
  const now = Date.now();
  const f = facts && facts.ok === true ? facts : null;
  if (!f) {
    const why = facts && facts.error ? facts.error : "no facts fetched yet";
    if (family && family.indexOf("accessory") === 0) {
      line(w, "▲ today unavailable", 13, true);
    } else {
      line(w, "▲ today unavailable", family === "small" ? 16 : 20, true);
      w.addSpacer(6);
      line(w, why, 12, false, dim);
      if (note) { w.addSpacer(6); line(w, note, 11, false, dim); }
      w.addSpacer();
      footer();
    }
    w.refreshAfterDate = new Date(now + 15 * 60 * 1000);
    return w;
  }
  const agenda = f.agenda || {};
  const travel = f.travel || {};
  const todayEvents = agenda.today || [];
  const upcoming = agenda.upcoming || [];
  const items = travel.items || [];
  const fetched = [agenda.fetched_at, travel.fetched_at]
    .filter(Boolean).sort();
  const asOf = fetched.length ? chicagoClock(fetched[0]) : null;
  const asOfLabel = "as of " + (asOf || "unknown");
  const minFetchedMs = fetched.length ? Date.parse(fetched[0]) : NaN;
  const stale = agenda.state === "stale" || travel.state === "stale" ||
    (isFinite(minFetchedMs) && now - minFetchedMs > 15 * 60 * 1000);
  const deviceDate = chicagoDate(new Date(now));
  const wrongDay = f.date && f.date !== deviceDate;
  const yesterday = chicagoDate(new Date(now - 86400000));
  const dayLabel = !wrongDay ? null
    : f.date === yesterday ? "▲ yesterday's plan"
    : "▲ plan dated " + f.date;
  const header = dayLabel ? dayLabel + " · " + asOfLabel
    : stale ? "◆ stale · today · " + asOfLabel
    : "■ today · " + asOfLabel;
  const eventMs = (e) => parseWhen(e.time, f.date);
  const timed = todayEvents
    .map((e) => ({ e, at: eventMs(e) }))
    .filter((x) => x.at != null)
    .sort((a, b) => a.at - b.at);
  const next = timed.find((x) => x.at > now) || null;
  const norm = (s) => String(s || "").toLowerCase().trim();
  const matchItem = (ev) => {
    if (!ev) return null;
    const at = eventMs(ev);
    return items.find((i) => norm(i.name) === norm(ev.title)) ||
      items.find((i) => at != null &&
        parseWhen(i.start, f.date) === at) || null;
  };
  const chainsOf = (item) => item
    ? [item.chosen].concat(item.next || []).filter(Boolean) : [];
  // effective chain: first whose leave-by has not passed
  const effective = (item) => chainsOf(item).find((c) => {
    const leave = parseWhen(c.leave, f.date);
    return leave != null && leave >= now - 60000;
  }) || null;
  const nextItem = next ? matchItem(next.e) : null;
  const nextChain = nextItem ? effective(nextItem) : null;
  const routeOf = (chain) => {
    const legs = (chain && chain.legs) || [];
    const routes = legs.map((l) => l.route).filter(Boolean);
    return routes.length ? routes.join(" → ") : "bus";
  };
  const busLine = () => {
    if (travel.state === "unavailable") return "▲ bus plan unavailable";
    if (!next) return null;
    if (!nextItem) return "■ no bus plan for this";
    if (!nextChain) return chainsOf(nextItem).length
      ? "◆ bus plan passed for this" : "◆ no bus chain for this";
    return "▸ leave " + fmtWhen(nextChain.leave, f.date) +
      " · " + routeOf(nextChain) +
      " · arrive " + fmtWhen(nextChain.arrive_at, f.date) +
      (nextChain.slack_min != null
        ? " · slack " + nextChain.slack_min + "m" : "") +
      (nextChain.realtime ? " · realtime" : "");
  };
  const nextLabel = () => {
    if (agenda.state === "unavailable") return "▲ agenda unavailable";
    if (!todayEvents.length) return "● no events today";
    if (!next) return "■ no more events today";
    return "▸ " + fmtWhen(next.e.time, f.date) + " " + (next.e.title || "");
  };
  if (family && family.indexOf("accessory") === 0) {
    const bits = [dayLabel || (stale ? "◆ stale" : null),
      nextLabel(),
      nextChain ? "leave " + fmtWhen(nextChain.leave, f.date) : null,
      asOfLabel].filter(Boolean);
    line(w, bits.join(" · "), 13, true);
  } else if (family === "small") {
    line(w, header, 12, true, dim);
    w.addSpacer();
    line(w, nextLabel(), 17, true);
    const bl = busLine();
    if (bl) { w.addSpacer(6); line(w, bl, 13, false); }
    if (todayEvents.length)
      line(w, "■ " + todayEvents.length + " event" +
        (todayEvents.length === 1 ? "" : "s") + " today", 11, false, dim);
    w.addSpacer();
    if (note) line(w, note, 10, false, dim);
    footer();
  } else {
    const large = family === "large";
    line(w, header, 14, true, dim);
    w.addSpacer(6);
    if (agenda.state === "unavailable") {
      line(w, "▲ agenda unavailable", large ? 18 : 16, true);
    } else if (!todayEvents.length) {
      line(w, "● no events today", large ? 20 : 17, true);
    } else {
      const cap = large ? 10 : 4;
      for (const e of todayEvents.slice(0, cap)) {
        const at = eventMs(e);
        const past = at != null && at <= now;
        line(w, "▸ " + fmtWhen(e.time, f.date) + " " + (e.title || "") +
          (large && e.detail ? " · " + e.detail : "") +
          (past ? " · past" : ""), large ? 13 : 14,
          !!next && e === next.e, past ? dim : ink);
      }
      if (todayEvents.length > cap)
        line(w, "▸ +" + (todayEvents.length - cap) + " more",
          12, false, dim);
    }
    const bl = busLine();
    if (bl) { w.addSpacer(8); line(w, bl, large ? 14 : 13, true); }
    if (large) {
      if (nextChain && nextChain.legs && nextChain.legs.length) {
        w.addSpacer(4);
        for (const leg of nextChain.legs)
          line(w, "▸ " + (leg.route || leg.mode || "leg") + " " +
            fmtWhen(leg.depart, f.date) + " " + (leg.from || "") +
            " → " + fmtWhen(leg.arrive, f.date) + " " + (leg.to || ""),
            12, false, dim);
      }
      const later = nextItem ? chainsOf(nextItem)
        .filter((c) => c !== nextChain &&
          parseWhen(c.leave, f.date) >= now - 60000) : [];
      if (later.length) {
        w.addSpacer(4);
        line(w, "▸ next departures: " + later
          .map((c) => fmtWhen(c.leave, f.date)).join(", "), 12, false, dim);
      }
      if (nextItem && nextItem.return_chain) {
        const r = nextItem.return_chain;
        line(w, "▸ return leave " + fmtWhen(r.leave, f.date) +
          " · arrive " + fmtWhen(r.arrive_at, f.date), 12, false, dim);
      }
      if (nextItem && nextItem.fallback) {
        const fb = nextItem.fallback;
        line(w, "◆ fallback: " + (typeof fb === "string" ? fb
          : fb.leave ? "leave " + fmtWhen(fb.leave, f.date)
          : "see plan"), 12, false, dim);
      }
      if (upcoming.length) {
        w.addSpacer(8);
        line(w, "▸ upcoming", 12, true, dim);
        for (const e of upcoming.slice(0, 3))
          line(w, "▸ " + (e.date || "") + " " + (e.title || ""), 12, false);
      }
    }
    w.addSpacer();
    if (note) line(w, note, 10, false, dim);
    footer();
  }
  const candidates = [now + 30 * 60 * 1000];
  if (next) candidates.push(next.at);
  if (nextChain) {
    const leave = parseWhen(nextChain.leave, f.date);
    if (leave != null) candidates.push(leave);
  }
  w.refreshAfterDate = new Date(
    Math.max(now + 60000, Math.min.apply(null, candidates)));
  return w;
}
(async () => {
  const family = (typeof config !== "undefined" && config.widgetFamily) || "medium";
  const facts = typeof globalThis !== "undefined" ? globalThis.__casuFacts : null;
  const factsNote = typeof globalThis !== "undefined" ? globalThis.__casuFactsNote : null;
  const note = typeof globalThis !== "undefined" ? globalThis.__casuStatusNote : null;
  const w = buildTodayWidget(family, facts || null,
    factsNote || null, note || null);
  if (typeof config !== "undefined" && config.runsInWidget) Script.setWidget(w);
  else if (typeof config !== "undefined" && config.runsInApp) {
    if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
  Script.complete();
})();
`;
}

/** queue widget source for one version. static script: facts
 * arrive as globalThis.__casuFacts (truncated label+phase
 * only). glyph + label carry meaning, never color alone:
 * ▶ fresh, ◆ stale, ■ finished-kind. done/total sits beside
 * every pct, and 100% on a live item never reads as finished
 * (no terminal receipt, no done claim). age derives on-device
 * from upd epoch-ms. empty (0 fresh, live store) vs
 * unavailable vs partial (stale-only / old zombies / capped
 * items) are distinct states. */
export function queueWidgetSource(version) {
  return `// casu widget: queue v${version} (scriptable rendering,
// component registry). tx/agent progress facts fetched per
// run by the bootstrap (auth-gated), never baked in; labels
// truncated server-side, notes never ship; do not edit on phone.
const VERSION = ${JSON.stringify(version)};
function ageLabel(ms) {
  if (ms == null || !isFinite(ms)) return "age unknown";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return s + "s ago";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  if (s < 86400) return (Math.round(s / 360) / 10) + "h ago";
  return (Math.round(s / 8640) / 10) + "d ago";
}
function meter(done, total, pct) {
  if (pct == null) return "■ no meter";
  const filled = Math.round(pct / 10);
  let bar = "";
  for (let i = 0; i < 10; i++) bar += i < filled ? "█" : "░";
  return bar + " " + done + "/" + total + " · " + pct + "%";
}
function itemLine(item) {
  const glyph = item.stale ? "◆ stale" : "▶ fresh";
  const bits = [glyph + " " + (item.label || "(unlabeled)")];
  if (item.phase) bits.push(item.phase);
  bits.push(item.kind || "agent");
  bits.push(ageLabel(item.upd));
  return bits.join(" · ");
}
function buildQueueWidget(family, facts, factsNote, statusNote) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(16, 18, 16, 18);
  const ink = new Color("#f2f2f2");
  const dim = new Color("#b8bcc4");
  const line = (parent, text, size, bold, color) => {
    const t = parent.addText(text);
    t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
    t.textColor = color || ink;
    t.minimumScaleFactor = 0.6;
    return t;
  };
  const footer = () => line(w, "casu · queue v" + VERSION, 10, false, dim);
  const note = statusNote || factsNote;
  const f = facts && facts.ok === true ? facts : null;
  if (!f) {
    const why = facts && facts.error ? facts.error : "no facts fetched yet";
    if (family && family.indexOf("accessory") === 0) {
      line(w, "▲ queue unavailable", 13, true);
    } else {
      line(w, "▲ queue unavailable", family === "small" ? 16 : 20, true);
      w.addSpacer(6);
      line(w, why, 12, false, dim);
      if (note) { w.addSpacer(6); line(w, note, 11, false, dim); }
      w.addSpacer();
      footer();
    }
    w.refreshAfterDate = new Date(Date.now() + 10 * 60 * 1000);
    return w;
  }
  const c = f.counts || {};
  const fresh = c.fresh || 0;
  const staleRecent = c.stale || 0;
  const old = c.old || 0;
  const staleAll = staleRecent + old;
  const done2h = c.done_2h || 0;
  const items = f.items || [];
  const recent = f.recent || [];
  const liveTotal = fresh + staleAll;
  const countsLine = "▶ " + fresh + " fresh · ◆ " + staleAll + " stale";
  if (family && family.indexOf("accessory") === 0) {
    line(w, countsLine +
      (done2h ? " · ■ " + done2h + " done 2h" : ""), 13, true);
  } else if (family === "small") {
    line(w, "■ queue", 14, true, dim);
    w.addSpacer();
    line(w, countsLine, 17, true);
    if (old) line(w, "◆ " + old + " stale >24h", 11, false, dim);
    w.addSpacer(6);
    if (!liveTotal) {
      line(w, "● queue empty · nothing live", 13, false);
    } else if (!fresh) {
      line(w, "◆ nothing fresh · " + staleAll + " stale live", 13, false);
      if (items.length) line(w, itemLine(items[0]), 11, false, dim);
    } else if (items.length) {
      line(w, itemLine(items[0]), 12, false);
      line(w, meter(items[0].done, items[0].total, items[0].pct),
        12, false, dim);
    }
    if (done2h) line(w, "■ " + done2h + " finished · last 2h",
      11, false, dim);
    w.addSpacer();
    if (note) line(w, note, 10, false, dim);
    footer();
  } else {
    const large = family === "large";
    line(w, "■ queue · " + countsLine, 14, true, dim);
    w.addSpacer(6);
    if (!liveTotal) {
      line(w, "● queue empty · nothing live", large ? 18 : 16, true);
    } else {
      if (!fresh)
        line(w, "◆ nothing fresh · stale live only", 13, true);
      const cap = large ? 8 : 4;
      for (const item of items.slice(0, cap)) {
        line(w, itemLine(item), large ? 12 : 13, !item.stale,
          item.stale ? dim : ink);
        line(w, "  " + meter(item.done, item.total, item.pct),
          11, false, dim);
      }
      const shownLive = Math.min(items.length, cap);
      const hiddenLive = liveTotal - shownLive;
      if (hiddenLive > 0)
        line(w, "▸ +" + hiddenLive + " more live not shown" +
          (old ? " (incl. " + old + " stale >24h, count only)" : ""),
          12, false, dim);
      else if (old)
        line(w, "◆ " + old + " stale >24h · count only", 12, false, dim);
    }
    if (large) {
      w.addSpacer(8);
      line(w, "■ recently finished · last 2h (" + done2h + ")",
        12, true, dim);
      if (recent.length) {
        for (const r of recent.slice(0, 3))
          line(w, "■ " + (r.label || "(unlabeled)") + " · " +
            (r.kind || "other") + " · " + ageLabel(r.upd), 12, false);
      } else line(w, "■ none finished in last 2h", 12, false, dim);
    } else if (done2h) {
      w.addSpacer(6);
      line(w, "■ " + done2h + " finished · last 2h", 12, false, dim);
    }
    w.addSpacer();
    if (note) line(w, note, 10, false, dim);
    footer();
  }
  w.refreshAfterDate = new Date(Date.now() + 10 * 60 * 1000);
  return w;
}
(async () => {
  const family = (typeof config !== "undefined" && config.widgetFamily) || "medium";
  const facts = typeof globalThis !== "undefined" ? globalThis.__casuFacts : null;
  const factsNote = typeof globalThis !== "undefined" ? globalThis.__casuFactsNote : null;
  const note = typeof globalThis !== "undefined" ? globalThis.__casuStatusNote : null;
  const w = buildQueueWidget(family, facts || null,
    factsNote || null, note || null);
  if (typeof config !== "undefined" && config.runsInWidget) Script.setWidget(w);
  else if (typeof config !== "undefined" && config.runsInApp) {
    if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
  Script.complete();
})();
`;
}


/** battery widget source for one version. static script: facts
 * arrive as globalThis.__casuFacts (last cads values per axis,
 * auth-served to oz's phone only, never baked in, never
 * logged). emoji + label carry meaning, never color alone.
 * axes can differ in time: as-of = newest axis, age always
 * labeled, ◆ stale past 36h (inference from noon+daily
 * cadence). empty (no check-in yet) vs unavailable vs partial
 * (some axes null, rendered — never 0) are distinct. */
export function batteryWidgetSource(version) {
  return `// casu widget: battery v${version} (scriptable rendering,
// component registry). last cads values fetched per run by the
// bootstrap (auth-gated, oz phone only), never baked in,
// never logged; do not edit on phone.
const VERSION = ${JSON.stringify(version)};
function ageLabel(iso) {
  const t = iso ? Date.parse(iso) : NaN;
  if (!isFinite(t)) return "age unknown";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 90) return s + "s ago";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  if (s < 86400) return (Math.round(s / 360) / 10) + "h ago";
  return (Math.round(s / 8640) / 10) + "d ago";
}
function buildBatteryWidget(family, facts, factsNote, statusNote) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(16, 18, 16, 18);
  const ink = new Color("#f2f2f2");
  const dim = new Color("#b8bcc4");
  const line = (parent, text, size, bold, color) => {
    const t = parent.addText(text);
    t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
    t.textColor = color || ink;
    t.minimumScaleFactor = 0.6;
    return t;
  };
  const footer = () => line(w, "casu · battery v" + VERSION, 10, false, dim);
  const note = statusNote || factsNote;
  const f = facts && facts.ok === true ? facts : null;
  if (!f) {
    const why = facts && facts.error ? facts.error : "no facts fetched yet";
    if (family && family.indexOf("accessory") === 0) {
      line(w, "▲ battery unavailable", 13, true);
    } else {
      line(w, "▲ battery unavailable", family === "small" ? 16 : 20, true);
      w.addSpacer(6);
      line(w, why, 12, false, dim);
      if (note) { w.addSpacer(6); line(w, note, 11, false, dim); }
      w.addSpacer();
      footer();
    }
    w.refreshAfterDate = new Date(Date.now() + 20 * 60 * 1000);
    return w;
  }
  const axes = f.axes || [];
  const byId = {};
  for (const a of axes) byId[a.id] = a;
  const negatives = axes.filter((a) => a.polarity === "negative");
  const present = axes.filter((a) => a.value != null).length;
  const empty = present === 0;
  const partial = !empty && present < axes.length;
  const latestMs = f.latest_timestamp
    ? Date.parse(f.latest_timestamp) : NaN;
  const stale = isFinite(latestMs) &&
    Date.now() - latestMs > 36 * 3600 * 1000;
  const asOf = empty ? "no check-in yet"
    : "as of " + ageLabel(f.latest_timestamp);
  const header = (stale ? "◆ stale · battery · " : "■ battery · ") + asOf;
  const val = (a) => a && a.value != null ? String(a.value) : "—";
  const cell = (a) => a.emoji + " " + val(a);
  if (family && family.indexOf("accessory") === 0) {
    line(w, empty ? "● battery · no check-in yet"
      : negatives.map(cell).join(" · ") + " · " +
        (stale ? "◆ stale · " : "") + asOf, 13, true);
  } else if (family === "small") {
    line(w, header, 12, true, dim);
    w.addSpacer();
    if (empty) {
      line(w, "● no check-in yet", 17, true);
    } else {
      // 5 negatives grid: 3 + 2 cells, emoji+value+label
      for (const rowAxes of [negatives.slice(0, 3), negatives.slice(3)]) {
        const row = w.addStack();
        row.layoutHorizontally();
        for (const a of rowAxes) {
          const c = row.addStack();
          c.layoutVertically();
          line(c, cell(a), 20, true);
          line(c, a.label, 10, false, dim);
          row.addSpacer();
        }
        w.addSpacer(8);
      }
      if (partial)
        line(w, "◆ partial · " + present + "/" + axes.length + " axes",
          11, false, dim);
    }
    w.addSpacer();
    if (note) line(w, note, 10, false, dim);
    footer();
  } else if (family === "large") {
    line(w, header, 14, true, dim);
    w.addSpacer(6);
    if (empty) {
      line(w, "● no check-in yet", 18, true);
    } else {
      for (const a of axes)
        line(w, a.emoji + " " + a.label + " " + val(a) + " · " +
          (a.value != null ? ageLabel(a.timestamp) : "no value yet"),
          13, false, a.value != null ? ink : dim);
      if (partial) {
        w.addSpacer(4);
        line(w, "◆ partial · " + present + "/" + axes.length +
          " axes", 12, false, dim);
      }
    }
    w.addSpacer(8);
    line(w, "💉↔😌 😬↔🫠 😔↔✨ ⏭️↔▶️ 🚬",
      11, false, dim);
    w.addSpacer();
    if (note) line(w, note, 10, false, dim);
    footer();
  } else {
    line(w, header, 14, true, dim);
    w.addSpacer(6);
    if (empty) {
      line(w, "● no check-in yet", 17, true);
    } else {
      const pairs = [["craving", "satisfaction"],
        ["anxiety", "comfort"], ["depression", "inspiration"],
        ["discontent", "contentment"]];
      for (const pair of pairs) {
        const neg = byId[pair[0]], pos = byId[pair[1]];
        if (neg && pos)
          line(w, neg.emoji + " " + neg.label + " " + val(neg) +
            " ↔ " + pos.emoji + " " + pos.label + " " + val(pos),
            14, false);
      }
      const nic = byId.nicotine;
      if (nic)
        line(w, nic.emoji + " " + nic.label + " " + val(nic) +
          " · unpaired", 14, false);
      if (partial) {
        w.addSpacer(4);
        line(w, "◆ partial · " + present + "/" + axes.length +
          " axes", 12, false, dim);
      }
    }
    w.addSpacer();
    if (note) line(w, note, 10, false, dim);
    footer();
  }
  w.refreshAfterDate = new Date(Date.now() + 20 * 60 * 1000);
  return w;
}
(async () => {
  const family = (typeof config !== "undefined" && config.widgetFamily) || "medium";
  const facts = typeof globalThis !== "undefined" ? globalThis.__casuFacts : null;
  const factsNote = typeof globalThis !== "undefined" ? globalThis.__casuFactsNote : null;
  const note = typeof globalThis !== "undefined" ? globalThis.__casuStatusNote : null;
  const w = buildBatteryWidget(family, facts || null,
    factsNote || null, note || null);
  if (typeof config !== "undefined" && config.runsInWidget) Script.setWidget(w);
  else if (typeof config !== "undefined" && config.runsInApp) {
    if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
  Script.complete();
})();
`;
}

/** battery graph widgets (oz 2027-01-01 18:41-18:56 cst):
 * two parameters/slots — battery-rolling and battery-now —
 * existing battery values widget stays. each widget graphs
 * only its own graph, full height (oz 18:56 correction:
 * rolling does not belong in battery-now; v1.0.0 medium
 * split height across both and compressed the y-scale).
 * large single graph + legend; small single graph.
 * dashboard conventions (rolling only): 30d window, points
 * at actual check-in times, line breaks on gaps >36h and
 * unscored dimensions, no zero-fill; positives on +y,
 * negatives flipped on -y. battery-now is NOT flipped
 * (oz 19:15 correction): x = emoji per dimension along
 * the bottom axis, y = absolute value/magnitude, bars
 * rise from the bottom axis, nothing below it.
 * emoji + label + dash pattern per axis, never
 * color alone (protanomaly). null current = no bar + —.
 * facts auth-served phone-only, never baked in or logged. */
export function batteryGraphWidgetSource(kind, version) {
  const id = kind === "rolling" ? "battery-rolling" : "battery-now";
  return `// casu widget: ${id} v${version} (scriptable rendering,
// component registry). single graph only, full height.
// rolling: positives +y, negatives -y (dashboard shape).
// now: magnitude bars from bottom axis, nothing below.
// facts fetched per run auth-gated, oz phone only, never
// baked in, never logged; do not edit on phone.
const VERSION = ${JSON.stringify(version)};
const KIND = ${JSON.stringify(kind)};
const COMPONENT_ID = ${JSON.stringify(id)};
function ageLabel(iso) {
  const t = iso ? Date.parse(iso) : NaN;
  if (!isFinite(t)) return "age unknown";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 90) return s + "s ago";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  if (s < 86400) return (Math.round(s / 360) / 10) + "h ago";
  return (Math.round(s / 8640) / 10) + "d ago";
}
const AXIS_STYLE = {
  craving: ["#41ff70", []], nicotine: ["#ffd60a", [4, 3]],
  anxiety: ["#ff9f0a", [8, 3]], depression: ["#64d2ff", [2, 2]],
  discontent: ["#ff6482", [10, 3, 2, 3]],
  satisfaction: ["#30d158", []], comfort: ["#ffd60a", [4, 3]],
  inspiration: ["#bf5af2", [8, 3]], contentment: ["#0a84ff", [2, 2]],
};
function drawNow(f, width, height) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const axes = f.axes || [];
  // magnitude graph (oz 19:15): x = emoji per dimension
  // along the bottom axis, y = absolute value. bars rise
  // from the bottom axis only; nothing below it, no flip
  // for negatives. left gutter holds y labels.
  const labelH = 16, top = 13, gutter = 30;
  const plotH = height - labelH - top;
  const baseY = top + plotH;
  const scale = (plotH - 1) / 10;
  const plotW = width - gutter - 4;
  for (const gv of [10, 5, 0]) {
    const gy = baseY - gv * scale;
    ctx.setStrokeColor(new Color(gv === 0 ? "#8e8e93" : "#2c313a"));
    ctx.setLineWidth(1);
    const gl = new Path();
    gl.move(new Point(gutter, gy));
    gl.addLine(new Point(width - 4, gy));
    ctx.addPath(gl);
    ctx.strokePath();
    ctx.setFont(Font.systemFont(9));
    ctx.setTextColor(new Color("#b8bcc4"));
    ctx.drawTextInRect(String(gv),
      new Rect(2, gy - 5, gutter - 6, 10));
  }
  const slot = plotW / Math.max(1, axes.length);
  axes.forEach((a, i) => {
    const cx = gutter + slot * i + slot / 2;
    const style = AXIS_STYLE[a.id] || ["#f2f2f2", []];
    ctx.setTextColor(new Color("#f2f2f2"));
    ctx.setFont(Font.systemFont(12));
    ctx.drawTextInRect(a.emoji,
      new Rect(cx - slot / 2, height - labelH + 1, slot, labelH));
    if (a.value == null) {
      ctx.setTextColor(new Color("#b8bcc4"));
      ctx.setFont(Font.systemFont(11));
      ctx.drawTextInRect("—", new Rect(cx - 8, baseY - 14, 16, 12));
      return;
    }
    const barH = Math.abs(a.value) * scale;
    const barW = Math.min(24, slot * 0.6);
    ctx.setFillColor(new Color(style[0]));
    ctx.fillRect(new Rect(cx - barW / 2, baseY - barH, barW,
      Math.max(2, barH)));
    ctx.setTextColor(new Color("#f2f2f2"));
    ctx.setFont(Font.boldSystemFont(10));
    ctx.drawTextInRect(String(a.value),
      new Rect(cx - 8, baseY - barH - 12, 16, 11));
  });
  return ctx.getImage();
}
function drawRolling(f, width, height) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  // left gutter axis labels; legend under plot associates
  // emoji + measurement with color + dash pattern (oz
  // 19:20: end-emoji labels stack illegibly).
  const labelH = 14, top = 7, gutter = 30, endGutter = 4;
  const legendH = 30;
  const plotH = height - labelH - top - legendH;
  const zeroY = top + plotH / 2;
  const scale = (plotH / 2 - 1) / 10;
  const plotRight = width - endGutter;
  for (const gv of [10, 5, 0, -5, -10]) {
    const gy = zeroY - gv * scale;
    ctx.setStrokeColor(new Color(gv === 0 ? "#8e8e93" : "#2c313a"));
    ctx.setLineWidth(1);
    const gl = new Path();
    gl.move(new Point(gutter, gy));
    gl.addLine(new Point(plotRight, gy));
    ctx.addPath(gl);
    ctx.strokePath();
    ctx.setFont(Font.systemFont(9));
    ctx.setTextColor(new Color("#b8bcc4"));
    ctx.drawTextInRect(gv > 0 ? "+" + gv : String(gv),
      new Rect(2, gy - 5, gutter - 6, 10));
  }
  ctx.setFont(Font.systemFont(9));
  ctx.setTextColor(new Color("#b8bcc4"));
  const axisLabelY = top + plotH + 1;
  ctx.drawTextInRect("30d ago",
    new Rect(gutter, axisLabelY, 44, labelH));
  ctx.drawTextInRect("now",
    new Rect(plotRight - 30, axisLabelY, 30, labelH));
  // legend: 3 cols x 3 rows, dash swatch + emoji + label
  const legendTop = axisLabelY + labelH;
  const cellW = (width - gutter - 4) / 3;
  (f.axes || []).forEach((a, i) => {
    const style = AXIS_STYLE[a.id] || ["#f2f2f2", []];
    const lx = gutter + cellW * (i % 3);
    const ly = legendTop + Math.floor(i / 3) * 10;
    ctx.setStrokeColor(new Color(style[0]));
    ctx.setLineWidth(2);
    if (ctx.setLineDash) ctx.setLineDash(style[1]);
    const sw = new Path();
    sw.move(new Point(lx, ly + 4));
    sw.addLine(new Point(lx + 14, ly + 4));
    ctx.addPath(sw);
    ctx.strokePath();
    if (ctx.setLineDash) ctx.setLineDash([]);
    ctx.setFont(Font.systemFont(8));
    ctx.setTextColor(new Color("#f2f2f2"));
    ctx.drawTextInRect(a.emoji + " " + a.label.split(" ")[0],
      new Rect(lx + 17, ly, cellW - 18, 10));
  });
  const history = f.history;
  if (!history || !history.series) {
    ctx.setTextColor(new Color("#f2f2f2"));
    ctx.setFont(Font.systemFont(11));
    ctx.drawTextInRect("▲ history unavailable" +
      (f.history_error ? " · " + f.history_error : ""),
      new Rect(30, zeroY - 8, width - 40, 14));
    return ctx.getImage();
  }
  const fromMs = Date.parse(history.from);
  const toMs = Date.parse(history.to);
  const span = Math.max(1, toMs - fromMs);
  for (const a of f.axes || []) {
    const points = history.series[a.id] || [];
    if (!points.length) continue;
    const style = AXIS_STYLE[a.id] || ["#f2f2f2", []];
    ctx.setStrokeColor(new Color(style[0]));
    ctx.setLineWidth(1.6);
    if (ctx.setLineDash) ctx.setLineDash(style[1]);
    let path = null, prevT = null;
    const flush = () => {
      if (path) { ctx.addPath(path); ctx.strokePath(); path = null; }
    };
    for (const pt of points) {
      const t = pt[0], v = pt[1];
      const x = gutter + (plotRight - gutter) * (t - fromMs) / span;
      const signed = a.polarity === "negative" ? -v : v;
      const y = zeroY - signed * scale;
      if (!path || (prevT != null && t - prevT > 36 * 3600 * 1000)) {
        flush();
        path = new Path();
        path.move(new Point(x, y));
        // single point still visible: tiny segment
        path.addLine(new Point(x + 1.5, y));
      } else {
        path.addLine(new Point(x, y));
      }
      prevT = t;
    }
    flush();
    if (ctx.setLineDash) ctx.setLineDash([]);
  }
  return ctx.getImage();
}
function buildBatteryGraphWidget(family, facts, factsNote, statusNote) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(16, 18, 16, 18);
  const ink = new Color("#f2f2f2");
  const dim = new Color("#b8bcc4");
  const line = (text, size, bold, color) => {
    const t = w.addText(text);
    t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
    t.textColor = color || ink;
    t.minimumScaleFactor = 0.6;
    return t;
  };
  const note = statusNote || factsNote;
  const f = facts && facts.ok === true ? facts : null;
  w.refreshAfterDate = new Date(Date.now() + 20 * 60 * 1000);
  if (!f) {
    line("▲ " + COMPONENT_ID + " unavailable", 15, true);
    w.addSpacer(6);
    line(facts && facts.error ? facts.error : "no facts fetched yet",
      12, false, dim);
    if (note) { w.addSpacer(6); line(note, 11, false, dim); }
    w.addSpacer();
    line("casu · " + COMPONENT_ID + " v" + VERSION, 10, false, dim);
    return w;
  }
  const axes = f.axes || [];
  const present = axes.filter((a) => a.value != null).length;
  const latestMs = f.latest_timestamp
    ? Date.parse(f.latest_timestamp) : NaN;
  const stale = isFinite(latestMs) &&
    Date.now() - latestMs > 36 * 3600 * 1000;
  const title = KIND === "rolling" ? "battery rolling"
    : "battery now";
  line((stale ? "◆ stale · " : "■ ") + title + " · " +
    (present ? "as of " + ageLabel(f.latest_timestamp)
      : "no check-in yet"),
    12, true, dim);
  const legend = axes.map((a) => a.emoji + " " + a.label).join("  ");
  const addGraph = (width, height) => {
    const img = KIND === "rolling"
      ? drawRolling(f, width, height) : drawNow(f, width, height);
    const view = w.addImage(img);
    view.imageSize = new Size(width, height);
  };
  if (family && family.indexOf("accessory") === 0) {
    line(axes.filter((a) => a.polarity === "negative")
      .map((a) => a.emoji + " " +
        (a.value != null ? a.value : "—")).join(" · "), 13, true);
    return w;
  }
  // single graph only, full height (oz 18:56 correction).
  // extra note/partial lines shrink the graph, never overflow.
  const extraLines = ((present && present < axes.length) ? 1 : 0) +
    (note ? 1 : 0);
  if (family === "small") {
    addGraph(132, 92 - extraLines * 12);
  } else if (family === "large") {
    addGraph(320, 272 - extraLines * 12);
    if (KIND !== "rolling") {
      w.addSpacer(4);
      line(legend, 10, false, dim);
    }
  } else {
    addGraph(320, 104 - extraLines * 12);
  }
  if (present && present < axes.length)
    line("◆ partial · " + present + "/" + axes.length + " axes",
      10, false, dim);
  if (note) line(note, 10, false, dim);
  line("casu · " + COMPONENT_ID + " v" + VERSION, 10, false, dim);
  return w;
}
(async () => {
  const family = (typeof config !== "undefined" && config.widgetFamily) || "medium";
  const facts = typeof globalThis !== "undefined" ? globalThis.__casuFacts : null;
  const factsNote = typeof globalThis !== "undefined" ? globalThis.__casuFactsNote : null;
  const note = typeof globalThis !== "undefined" ? globalThis.__casuStatusNote : null;
  const w = buildBatteryGraphWidget(family, facts || null,
    factsNote || null, note || null);
  if (typeof config !== "undefined" && config.runsInWidget) Script.setWidget(w);
  else if (typeof config !== "undefined" && config.runsInApp) {
    if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
  Script.complete();
})();
`;
}

// ---------- status facts (registry-doctor + cached probe) ----------

const REGISTRY_STALE_S = 2 * 3600;
const PROBE_TTL_MS = 10 * 60 * 1000;
const nowMsOf = (opts = {}) => typeof opts.now === "function"
  ? opts.now() : Number.isFinite(opts.now) ? opts.now : Date.now();

/** classify one probe response status: answering hosts are up
 * (auth walls included), 404/other 4xx is unknown (host
 * answered, property unconfirmed), 5xx is down. */
export function classifyProbeStatus(status) {
  if ((status >= 200 && status < 400) || status === 401 || status === 403)
    return { state: "up", signal: `http ${status}` };
  if (status >= 500) return { state: "down", signal: `http ${status}` };
  return { state: "unknown", signal: `http ${status}` };
}
const probeErrorSignal = (e) => {
  const s = `${e?.name || ""} ${e?.code || ""} ${e?.message || e || ""}`;
  if (/abort|timeout|timed out/i.test(s)) return "timeout";
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|dns/i.test(s)) return "dns";
  if (/cert|tls|ssl|EPROTO|handshake/i.test(s)) return "tls";
  return "error";
};

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const ctl = typeof AbortController !== "undefined"
    ? new AbortController() : null;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { ctl?.abort(); } catch {}
      const e = new Error("timeout"); e.name = "TimeoutError";
      reject(e);
    }, timeoutMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([
      fetchImpl(url, { ...init, ...(ctl ? { signal: ctl.signal } : {}) }),
      timeout]);
  } finally { clearTimeout(timer); }
}

async function probeOneHost(host, opts) {
  const fetchImpl = opts.fetchImpl || opts.probeFetch || fetch;
  const timeoutMs = opts.probeTimeoutMs ?? 3500;
  const bare = String(host).replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const attempt = async (method) => {
    const res = await fetchWithTimeout(fetchImpl, `https://${bare}/`,
      { method, redirect: "manual",
        headers: { "user-agent": "casu-status-probe/1.0" } }, timeoutMs);
    try { await res.body?.cancel?.(); } catch {}
    return res.status;
  };
  try {
    let status = await attempt("HEAD");
    if (status === 405) status = await attempt("GET");
    return { host: bare, ...classifyProbeStatus(status) };
  } catch (e) {
    return { host: bare, state: "down", signal: probeErrorSignal(e) };
  }
}

/** probe hosts at bounded concurrency; never throws per host. */
export async function probeHosts(hosts, opts = {}) {
  const results = new Map();
  const queue = [...hosts];
  const workers = Array.from(
    { length: Math.min(opts.probeConcurrency ?? 8, queue.length) },
    async () => {
      while (queue.length) {
        const host = queue.shift();
        const r = await probeOneHost(host, opts);
        results.set(host, r);
      }
    });
  await Promise.all(workers);
  return results;
}

// module-level probe cache, stale-while-revalidate: a cold
// facts render serves registry totals + probe pending and
// never blocks on ~100 hosts; a stale cache serves its last
// results labeled by age while a refresh runs behind it.
let statusProbeCache = null; // {key, at, results, promise}
export function resetStatusProbeCache() { statusProbeCache = null; }

async function probeState(hosts, opts) {
  const key = hosts.join("\n");
  const ttl = opts.probeTtlMs ?? PROBE_TTL_MS;
  const kick = (keep) => {
    const promise = probeHosts(hosts, opts)
      .then((results) => {
        statusProbeCache = { key, at: nowMsOf(opts), results,
          promise: null };
        return results;
      })
      .catch(() => {
        if (statusProbeCache?.promise === promise)
          statusProbeCache = keep
            ? { ...statusProbeCache, promise: null } : null;
        return keep?.results || null;
      });
    statusProbeCache = keep
      ? { ...keep, promise }
      : { key, at: null, results: null, promise };
    return promise;
  };
  const cache = statusProbeCache;
  if (cache && cache.key === key && cache.results) {
    if (nowMsOf(opts) - cache.at > ttl && !cache.promise) kick(cache);
    return { state: "done", at: cache.at, results: cache.results };
  }
  const promise = cache && cache.key === key && cache.promise
    ? cache.promise : kick(null);
  if (opts.awaitProbe) {
    const results = await promise;
    if (results) return { state: "done",
      at: statusProbeCache?.at ?? nowMsOf(opts), results };
  }
  return { state: "pending", at: null, results: null };
}

async function failedUnits(opts) {
  if (!opts.publicBase) return null; // unknown, never "none"
  const fetchImpl = opts.fetchImpl || opts.probeFetch || fetch;
  try {
    const res = await fetchWithTimeout(fetchImpl,
      `${opts.publicBase}/units.json`, { method: "GET" },
      opts.unitsTimeoutMs ?? 2000);
    if (res.status !== 200) return null;
    const data = await res.json();
    if (!Array.isArray(data?.failed)) return null;
    return data.failed.filter((u) => typeof u === "string")
      .map((u) => u.slice(0, 100));
  } catch { return null; }
}

const statusUnavailable = (env, asOf, error) => ({
  ok: false, component: "status", env, as_of: asOf, error,
  registry: { generated_at: null, age_s: null, stale: true },
  probe: { state: "unavailable", at: null, age_s: null, hosts: null },
  totals: { projects: null, prod: null, up: null, down: null,
    unknown: null, preview_only: null, retired: null },
  down: [], unknown: [], failed_units: null,
  recent_deploys: [], latest_deploy: null,
});

/** status facts from registry-doctor.json beside the server
 * (same path rule as src/server.js) + cached host probe +
 * failed units. picked fields only: source_dir, flags, and
 * any deploy tokens never reach the phone. missing/corrupt
 * registry is the unavailable shape, never zeros. */
export async function statusFacts(vars = {}, opts = {}) {
  const nowMs = nowMsOf(opts);
  const asOf = new Date(nowMs).toISOString();
  const env = vars.CASU_ENV || "unknown";
  const file = vars.CASU_REGISTRY_DOCTOR_FILE ||
    path.join(import.meta.dirname, "..", "registry-doctor.json");
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return statusUnavailable(env, asOf,
      e.code === "ENOENT" ? "registry-doctor not published yet"
        : "registry-doctor unreadable");
  }
  const items = data?.doctor?.items;
  if (!Array.isArray(items))
    return statusUnavailable(env, asOf, "registry-doctor corrupt");
  const generatedAt = data.generated_at || null;
  const genMs = generatedAt ? Date.parse(generatedAt) : NaN;
  const ageS = Number.isFinite(genMs)
    ? Math.max(0, Math.floor((nowMs - genMs) / 1000)) : null;
  const isRetired = (i) => i.retired === true ||
    i.tier === "retired" || i.hosting === "retired";
  const hostName = new Map(); // canonical host -> first item name
  let previewOnly = 0, retired = 0;
  for (const item of items) {
    if (!item || typeof item.name !== "string") continue;
    if (isRetired(item)) { retired++; continue; }
    const host = typeof item.canonical_host === "string" &&
      item.canonical_host ? item.canonical_host : null;
    if (host) { if (!hostName.has(host)) hostName.set(host, item.name); }
    else if (item.preview_host || item.tier === "preview-only")
      previewOnly++;
  }
  const hosts = [...hostName.keys()].sort();
  const rows = Array.isArray(data.doctor.undeployed?.rows)
    ? data.doctor.undeployed.rows : [];
  const deployOf = new Map(rows
    .filter((r) => r && typeof r.property === "string")
    .map((r) => [r.property,
      { last_deploy: r.last_deploy || null, evidence: r.evidence || null }]));
  const recent = rows
    .filter((r) => r?.last_deploy && typeof r.property === "string")
    .sort((a, b) => String(b.last_deploy).localeCompare(String(a.last_deploy)))
    .slice(0, 5)
    .map((r) => ({ name: r.property, at: r.last_deploy,
      evidence: r.evidence || null }));
  const probe = await probeState(hosts, opts);
  const down = [], unknown = [];
  let up = null, downCount = null, unknownCount = null;
  if (probe.state === "done") {
    up = 0; downCount = 0; unknownCount = 0;
    for (const host of hosts) {
      const r = probe.results.get(host) ||
        { state: "unknown", signal: "no result" };
      const name = hostName.get(host);
      if (r.state === "up") up++;
      else if (r.state === "down") {
        downCount++;
        down.push({ name, host, signal: r.signal,
          last_deploy: deployOf.get(name)?.last_deploy || null,
          evidence: deployOf.get(name)?.evidence || null });
      } else {
        unknownCount++;
        unknown.push({ name, signal: r.signal });
      }
    }
    down.sort((a, b) => a.name.localeCompare(b.name));
    unknown.sort((a, b) => a.name.localeCompare(b.name));
  }
  return {
    ok: true, component: "status", env, as_of: asOf,
    registry: { generated_at: generatedAt, age_s: ageS,
      stale: ageS == null || ageS > REGISTRY_STALE_S },
    probe: { state: probe.state,
      at: probe.at ? new Date(probe.at).toISOString() : null,
      age_s: probe.at
        ? Math.max(0, Math.floor((nowMs - probe.at) / 1000)) : null,
      hosts: hosts.length },
    totals: {
      projects: Number.isFinite(data.status?.projects)
        ? data.status.projects : items.length,
      prod: hosts.length, up, down: downCount, unknown: unknownCount,
      preview_only: previewOnly, retired },
    down: down.slice(0, 8), unknown: unknown.slice(0, 8),
    failed_units: await failedUnits(opts),
    recent_deploys: recent,
    latest_deploy: recent.length
      ? { name: recent[0].name, at: recent[0].at } : null,
  };
}

// ---------- today facts (dashboard lkg agenda + travel) ----------

const str = (v, cap = 120) => typeof v === "string" && v
  ? v.slice(0, cap) : null;
const num = (v) => Number.isFinite(v) ? v : null;
const unwrapValue = (node) =>
  node && typeof node === "object" && node.value &&
  typeof node.value === "object" ? node.value : node;

function trimLeg(leg) {
  if (!leg || typeof leg !== "object") return null;
  return { mode: str(leg.mode, 30), route: str(leg.route, 40),
    depart: str(leg.depart, 40), arrive: str(leg.arrive, 40),
    from: str(leg.from, 80), to: str(leg.to, 80) };
}
function trimChain(chain) {
  if (!chain || typeof chain !== "object") return null;
  return { leave: str(chain.leave, 40),
    arrive_at: str(chain.arrive_at, 40),
    slack_min: num(chain.slack_min),
    realtime: chain.realtime === true,
    legs: (Array.isArray(chain.legs) ? chain.legs : [])
      .map(trimLeg).filter(Boolean).slice(0, 6) };
}
function trimFallback(fallback) {
  if (typeof fallback === "string") return str(fallback, 160);
  if (!fallback || typeof fallback !== "object") return null;
  if (fallback.leave || fallback.legs) return trimChain(fallback);
  const picked = {};
  for (const [k, v] of Object.entries(fallback)) {
    if (["components", "reasons", "score", "pattern_id", "note"]
      .includes(k)) continue;
    if (typeof v === "string") picked[k] = v.slice(0, 120);
    else if (Number.isFinite(v)) picked[k] = v;
  }
  return Object.keys(picked).length ? picked : null;
}
const chainLeaveMs = (chain) => {
  const s = String(chain?.leave || "");
  const t = Date.parse(s);
  if (Number.isFinite(t)) return t;
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number.MAX_SAFE_INTEGER;
};
function trimTravelItem(item) {
  if (!item || typeof item !== "object") return null;
  const chosen = trimChain(item.chosen);
  const chains = (Array.isArray(item.chains) ? item.chains : [])
    .map(trimChain).filter(Boolean)
    .sort((a, b) => chainLeaveMs(a) - chainLeaveMs(b));
  // next = the 2 chains after the chosen one by leave time;
  // with no chosen chain, the first 2 (face labels no-chain)
  const next = chains.filter((c) => !chosen ||
    chainLeaveMs(c) > chainLeaveMs(chosen) ||
    (c.leave === chosen.leave && c.arrive_at !== chosen.arrive_at))
    .slice(0, 2);
  return { name: str(item.name, 80), start: str(item.start, 40),
    end: str(item.end, 40), place: str(item.place, 80),
    chosen, next,
    return_chain: trimChain(item.return_chain),
    fallback: trimFallback(item.fallback) };
}
const trimAgendaEvent = (e, dateKey) => e && typeof e === "object"
  ? { ...(dateKey ? { date: str(e.date, 20) }
        : { time: str(e.time, 40) }),
      title: str(e.title, 80), detail: str(e.detail, 120) }
  : null;

const todayUnavailable = (servedAt, error) => ({
  ok: false, component: "today", date: null, served_at: servedAt,
  error,
  agenda: { state: "unavailable", fetched_at: null,
    today: [], upcoming: [] },
  travel: { state: "unavailable", fetched_at: null,
    generated_at: null, realtime: false, items: [] },
});

// brief memo: widget refresh bursts share one producer read;
// keyed by base + token hash, never the token itself.
let todayFactsCache = null; // {key, at, facts}
export function resetTodayFactsCache() { todayFactsCache = null; }

const chicagoDateOf = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d)) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-CA",
      { timeZone: "America/Chicago", year: "numeric",
        month: "2-digit", day: "2-digit" }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t).value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch { return d.toISOString().slice(0, 10); }
};

/** today facts from the dashboard producer feed lkg
 * (scope=public only, never authed: authed adds affect).
 * plain get serves lkg immediately; a stale section triggers
 * dash background revalidate, so this fetch is the occasional
 * recheck, never a live recompute. only data.agenda,
 * data.travel, meta.freshness are read; trimmed facts go to
 * the phone. dash unreachable / token missing / bad payload
 * is the ok:false unavailable shape (bootstrap keeps cached
 * facts + stale note), never zeros, never a 500 widget.
 * facts contents are never logged. */
export async function todayFacts(vars = {}, opts = {}) {
  const nowMs = nowMsOf(opts);
  const servedAt = new Date(nowMs).toISOString();
  const token = vars.CASU_SCRIPTABLE_DASH_TOKEN ||
    vars.DASHBOARD_PRODUCER_TOKEN;
  if (!token)
    return todayUnavailable(servedAt,
      "today closed: dashboard producer token unconfigured");
  const base = (vars.CASU_SCRIPTABLE_DASH_BASE ||
    "https://dashboard.casuconsulto.click").replace(/\/+$/, "");
  const ttl = opts.todayCacheTtlMs ?? 60 * 1000;
  const key = `${base}\n${sha256(token).slice(0, 16)}`;
  if (ttl > 0 && todayFactsCache?.key === key &&
      nowMs - todayFactsCache.at < ttl)
    return todayFactsCache.facts;
  const fetchImpl = opts.fetchImpl || opts.todayFetch || fetch;
  let payload;
  try {
    const res = await fetchWithTimeout(fetchImpl,
      `${base}/api/dashboard/producer-feed?scope=public`,
      { method: "GET",
        headers: { authorization: `Bearer ${token}`,
          "user-agent": "casu-today-widget/1.0" } },
      opts.todayTimeoutMs ?? 5000);
    if (res.status !== 200)
      return todayUnavailable(servedAt,
        `dashboard producer feed http ${res.status}`);
    payload = await res.json();
  } catch (e) {
    return todayUnavailable(servedAt,
      probeErrorSignal(e) === "timeout"
        ? "dashboard producer feed timeout"
        : "dashboard producer feed unreachable");
  }
  const data = payload?.data;
  if (!data || typeof data !== "object")
    return todayUnavailable(servedAt,
      "dashboard producer feed payload unreadable");
  const freshness = payload?.meta?.freshness || {};
  const stateOf = (section) => {
    const s = freshness[section]?.state;
    return ["live", "stale", "unavailable"].includes(s)
      ? s : "unavailable";
  };
  const fetchedOf = (section) =>
    str(freshness[section]?.fetchedAt, 40);
  const agendaNode = unwrapValue(data.agenda);
  const agendaInner = agendaNode?.agenda &&
    typeof agendaNode.agenda === "object"
    ? agendaNode.agenda : agendaNode;
  const travelNode = unwrapValue(data.travel);
  const agendaState = agendaInner &&
    (Array.isArray(agendaInner.today) ||
     Array.isArray(agendaInner.upcoming))
    ? stateOf("agenda") : "unavailable";
  const travelState = travelNode && Array.isArray(travelNode.items)
    ? stateOf("travel") : "unavailable";
  if (agendaState === "unavailable" && travelState === "unavailable")
    return todayUnavailable(servedAt,
      "agenda and bus plan unavailable");
  const facts = {
    ok: true, component: "today",
    date: str(travelNode?.date, 20) ||
      (fetchedOf("agenda") ? chicagoDateOf(fetchedOf("agenda")) : null),
    served_at: servedAt,
    agenda: {
      state: agendaState, fetched_at: fetchedOf("agenda"),
      today: agendaState === "unavailable" ? []
        : (agendaInner.today || [])
          .map((e) => trimAgendaEvent(e, false)).filter(Boolean)
          .slice(0, 12),
      upcoming: agendaState === "unavailable" ? []
        : (agendaInner.upcoming || [])
          .map((e) => trimAgendaEvent(e, true)).filter(Boolean)
          .slice(0, 3),
    },
    travel: {
      state: travelState, fetched_at: fetchedOf("travel"),
      generated_at: travelState === "unavailable" ? null
        : str(travelNode.generated_at, 40),
      realtime: travelState !== "unavailable" &&
        travelNode.realtime === true,
      items: travelState === "unavailable" ? []
        : travelNode.items.map(trimTravelItem).filter(Boolean)
          .slice(0, 8),
    },
  };
  if (ttl > 0) todayFactsCache = { key, at: nowMs, facts };
  return facts;
}

// ---------- queue facts (progress store, in-process) ----------

const QUEUE_STALE_OLD_MS = 24 * 3600 * 1000;
const QUEUE_DONE_WINDOW_MS = 2 * 3600 * 1000;
const queueUnavailable = (generatedAt, error) => ({
  ok: false, component: "queue", generated_at: generatedAt,
  error,
  counts: { fresh: null, stale: null, old: null, done_2h: null },
  items: [], recent: [],
});
/** terminal text never ships: only its kind, from the prefix.
 * done/complete/finished/success -> done, abort -> aborted,
 * fail/error -> failed, anything else -> other. */
export function queueTerminalKind(terminal) {
  const s = String(terminal || "").trim().toLowerCase();
  if (/^(done|complete|finished|success)/.test(s)) return "done";
  if (/^abort/.test(s)) return "aborted";
  if (/^(fail|error)/.test(s)) return "failed";
  return "other";
}
const queueItem = (r, updMs, stale) => {
  const done = Number.isFinite(r.done) && r.done > 0 ? r.done : 0;
  const total = Number.isFinite(r.total) && r.total > 0 ? r.total : 0;
  return {
    label: (typeof r.label === "string" && r.label.trim()
      ? r.label.trim() : "(unlabeled)").slice(0, 48),
    phase: typeof r.phase === "string" && r.phase.trim()
      ? r.phase.trim().slice(0, 32) : null,
    done, total,
    // total=0 has no meter: pct null, never a fake 0%
    pct: total > 0
      ? Math.max(0, Math.min(100, Math.round((done / total) * 100)))
      : null,
    kind: r.class === "machine" ? "machine" : "agent",
    stale,
    upd: Number.isFinite(updMs) ? updMs : null,
  };
};

/** queue facts from the progress store, in-process. buckets:
 * fresh (live, not stale by class threshold), stale-recent
 * (stale, age <=24h), stale-old (age >24h, count only — the
 * zombie bucket never lists), recently finished (terminal
 * <=2h, cap 3, kind enum only). counts partition the live
 * set: fresh + stale + old = live; done_2h counts every
 * terminal in the window before the recent cap. items cap 8,
 * fresh first then stale-recent, updated desc in bucket.
 * truncated label+phase only: note/owner/id/endpoint/history
 * never leave the server. store unreadable is the ok:false
 * unavailable shape, never zeros. rows/store injectable. */
export function queueFacts(vars = {}, opts = {}) {
  const nowMs = nowMsOf(opts);
  let rows;
  try {
    if (Array.isArray(opts.rows)) rows = opts.rows;
    else {
      const store = opts.store ?? vars.CASU_PROGRESS_STORE ??
        progressDefaultStore();
      // progress.list reads a missing file as an empty store;
      // for the widget that would dress a wrong path as an
      // empty queue, so missing is unavailable here
      if (!fs.existsSync(store))
        return queueUnavailable(nowMs, "progress store missing");
      rows = progressList(
        { store, now: nowMs, includeHistory: false });
    }
  } catch {
    return queueUnavailable(nowMs, "progress store unreadable");
  }
  const { live, history } = splitLiveHistory(rows);
  const fresh = [], staleRecent = [];
  let old = 0;
  for (const r of live) {
    const updMs = Date.parse(r.updated);
    const ageMs = Number.isFinite(updMs) ? nowMs - updMs : null;
    // unknown age cannot claim fresh: stale-recent, labeled
    const stale = r.stale === true || ageMs == null;
    if (!stale) fresh.push({ r, updMs });
    else if (ageMs != null && ageMs > QUEUE_STALE_OLD_MS) old++;
    else staleRecent.push({ r, updMs });
  }
  const byUpdDesc = (a, b) =>
    (Number.isFinite(b.updMs) ? b.updMs : -Infinity) -
    (Number.isFinite(a.updMs) ? a.updMs : -Infinity);
  fresh.sort(byUpdDesc);
  staleRecent.sort(byUpdDesc);
  const items = [
    ...fresh.map(({ r, updMs }) => queueItem(r, updMs, false)),
    ...staleRecent.map(({ r, updMs }) => queueItem(r, updMs, true)),
  ].slice(0, 8);
  const finished = history
    .map((r) => ({ r, updMs: Date.parse(r.updated) }))
    .filter(({ updMs }) => Number.isFinite(updMs) &&
      nowMs - updMs >= 0 &&
      nowMs - updMs <= QUEUE_DONE_WINDOW_MS)
    .sort(byUpdDesc);
  return {
    ok: true, component: "queue", generated_at: nowMs,
    counts: { fresh: fresh.length, stale: staleRecent.length,
      old, done_2h: finished.length },
    items,
    recent: finished.slice(0, 3).map(({ r, updMs }) => ({
      label: (typeof r.label === "string" && r.label.trim()
        ? r.label.trim() : "(unlabeled)").slice(0, 48),
      kind: queueTerminalKind(r.terminal),
      upd: updMs,
    })),
  };
}


// ---------- battery facts (cads latest, phone-only serve) ----------

/** axes registry order: 5 negatives (nicotine unpaired), then
 * 4 positives paired back. aliases are upstream dimension
 * names, matched normalized (case/punct-insensitive). */
export const BATTERY_AXES = [
  { id: "craving", emoji: "💉", label: "craving",
    polarity: "negative", pair: "satisfaction",
    aliases: ["cravings", "craving"] },
  { id: "nicotine", emoji: "🚬", label: "nicotine craving",
    polarity: "negative", pair: null,
    aliases: ["nicotinecraving", "nicotine"] },
  { id: "anxiety", emoji: "😬", label: "anxiety",
    polarity: "negative", pair: "comfort", aliases: ["anxiety"] },
  { id: "depression", emoji: "😔", label: "depression",
    polarity: "negative", pair: "inspiration",
    aliases: ["depression"] },
  { id: "discontent", emoji: "⏭️", label: "discontent",
    polarity: "negative", pair: "contentment",
    aliases: ["discontent"] },
  { id: "satisfaction", emoji: "😌", label: "satisfaction",
    polarity: "positive", pair: "craving",
    aliases: ["satisfaction"] },
  { id: "comfort", emoji: "🫠", label: "comfort",
    polarity: "positive", pair: "anxiety", aliases: ["comfort"] },
  { id: "inspiration", emoji: "✨", label: "inspiration",
    polarity: "positive", pair: "depression",
    aliases: ["inspiration"] },
  { id: "contentment", emoji: "▶️", label: "contentment",
    polarity: "positive", pair: "discontent",
    aliases: ["contentment"] },
];
const batterySkeleton = () => BATTERY_AXES.map((a) => ({
  id: a.id, emoji: a.emoji, label: a.label,
  polarity: a.polarity, pair: a.pair, value: null, timestamp: null }));
const batteryUnavailable = (fetchedAt, error) => ({
  ok: false, component: "battery", fetched_at: fetchedAt,
  latest_timestamp: null, state: "unavailable", error,
  axes: batterySkeleton() });

// brief memo: widget refresh bursts share one upstream read;
// upstream cache 60s accepted, so this never serves older
// than the upstream itself would.
let batteryFactsCache = null; // {key, at, facts}
export function resetBatteryFactsCache() { batteryFactsCache = null; }

const normAxisKey = (k) =>
  String(k || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const axisByAlias = new Map(BATTERY_AXES.flatMap(
  (a) => a.aliases.map((alias) => [alias, a])));

/** battery facts from cads latest.json: per-dimension
 * last-known {value, timestamp}, axes may differ in time.
 * read server-side with no credential (public by oz call;
 * never the cads write token), served only through the
 * pairing deviceGate. unknown/missing/invalid axes degrade
 * per-axis to null, never a 500; a valid payload with every
 * axis null is ok:true empty ("no check-in yet"), distinct
 * from upstream down/timeout/non-200/garbage, which is
 * ok:false unavailable (bootstrap keeps cached + stale note).
 * values are never logged. fetch injectable for tests. */
export async function batteryFacts(vars = {}, opts = {}) {
  const nowMs = nowMsOf(opts);
  const fetchedAt = new Date(nowMs).toISOString();
  const base = (vars.CASU_SCRIPTABLE_CADS_BASE ||
    "https://api.casuconsulto.click/cads").replace(/\/+$/, "");
  const ttl = opts.batteryCacheTtlMs ?? 60 * 1000;
  if (ttl > 0 && batteryFactsCache?.key === base &&
      nowMs - batteryFactsCache.at < ttl)
    return batteryFactsCache.facts;
  const fetchImpl = opts.fetchImpl || opts.batteryFetch || fetch;
  let payload;
  try {
    const res = await fetchWithTimeout(fetchImpl,
      `${base}/latest.json`,
      { method: "GET",
        headers: { "user-agent": "casu-battery-widget/1.0" } },
      opts.batteryTimeoutMs ?? 4000);
    if (res.status !== 200)
      return batteryUnavailable(fetchedAt,
        `cads latest http ${res.status}`);
    payload = await res.json();
  } catch (e) {
    return batteryUnavailable(fetchedAt,
      probeErrorSignal(e) === "timeout"
        ? "cads latest timeout" : "cads latest unreachable");
  }
  if (!payload || typeof payload !== "object")
    return batteryUnavailable(fetchedAt, "cads latest payload unreadable");
  const container = payload.axes ?? payload.latest ??
    payload.dimensions ?? payload.data ?? payload;
  const entries = new Map(); // axis id -> raw {value, timestamp}
  const take = (key, raw) => {
    const axis = axisByAlias.get(normAxisKey(key));
    if (axis && raw && typeof raw === "object" && !entries.has(axis.id))
      entries.set(axis.id, raw);
  };
  if (Array.isArray(container)) {
    for (const row of container)
      if (row && typeof row === "object")
        take(row.name ?? row.id ?? row.dimension ?? row.axis, row);
  } else if (container && typeof container === "object") {
    for (const [key, raw] of Object.entries(container)) take(key, raw);
  }
  // no known axis at all is garbage, not an empty check-in:
  // dressing it as "no check-in yet" would hide a broken read
  if (!entries.size)
    return batteryUnavailable(fetchedAt, "cads latest payload unreadable");
  let latestMs = null, present = 0;
  const axes = BATTERY_AXES.map((a) => {
    const raw = entries.get(a.id);
    const value = raw && Number.isInteger(raw.value) &&
      raw.value >= 0 && raw.value <= 10 ? raw.value : null;
    const tsMs = raw && typeof raw.timestamp === "string"
      ? Date.parse(raw.timestamp) : NaN;
    const timestamp = Number.isFinite(tsMs)
      ? new Date(tsMs).toISOString() : null;
    if (value != null) {
      present++;
      if (timestamp && (latestMs == null || tsMs > latestMs))
        latestMs = tsMs;
    }
    return { id: a.id, emoji: a.emoji, label: a.label,
      polarity: a.polarity, pair: a.pair, value,
      timestamp: value != null ? timestamp : null };
  });
  // rolling history (oz 2027-01-01 18:41 cst battery graph
  // widgets): last 30d per-axis series from entries.json,
  // dashboard window convention. points are [epochMs, value]
  // at actual check-in times; unscored dimensions simply
  // have no point (line breaks, never zero-fill). history
  // failure degrades to history:null + named error, current
  // values still serve. values never logged.
  let history = null, historyError = null;
  try {
    const res = await fetchWithTimeout(fetchImpl,
      `${base}/entries.json`,
      { method: "GET",
        headers: { "user-agent": "casu-battery-widget/1.0" } },
      opts.batteryTimeoutMs ?? 4000);
    if (res.status !== 200) throw new Error(`http ${res.status}`);
    const payload2 = await res.json();
    const rows = Array.isArray(payload2) ? payload2
      : payload2?.entries ?? payload2?.data;
    if (!Array.isArray(rows)) throw new Error("unreadable");
    const fromMs = nowMs - 30 * 86400000;
    const series = Object.fromEntries(BATTERY_AXES.map((a) => [a.id, []]));
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const tsMs = typeof row.timestamp === "string"
        ? Date.parse(row.timestamp) : NaN;
      if (!Number.isFinite(tsMs) || tsMs < fromMs || tsMs > nowMs)
        continue;
      const scores = row.scores ?? row.CADS ?? row.CAD ?? row;
      if (!scores || typeof scores !== "object") continue;
      for (const [key, value] of Object.entries(scores)) {
        const axis = axisByAlias.get(normAxisKey(key));
        if (axis && Number.isInteger(value) && value >= 0 && value <= 10)
          series[axis.id].push([tsMs, value]);
      }
    }
    for (const id of Object.keys(series)) {
      series[id].sort((a, b) => a[0] - b[0]);
      if (series[id].length > 200)
        series[id] = series[id].slice(-200);
    }
    history = { window_days: 30,
      from: new Date(fromMs).toISOString(),
      to: new Date(nowMs).toISOString(), series };
  } catch (e) {
    historyError = "cads entries " +
      (probeErrorSignal(e) === "timeout" ? "timeout" : "unavailable");
  }
  const facts = {
    ok: true, component: "battery", fetched_at: fetchedAt,
    latest_timestamp: latestMs == null
      ? null : new Date(latestMs).toISOString(),
    state: present === 0 ? "empty"
      : present < axes.length ? "partial" : "full",
    axes, history,
    ...(historyError ? { history_error: historyError } : {}),
  };
  if (ttl > 0) batteryFactsCache = { key: base, at: nowMs, facts };
  return facts;
}

/** widget catalogue: component id -> versions. latest is the
 * default manifest pin; admin pin overrides (rollback).
 * dispatch per component: source is static for facts widgets
 * (source(version)); sober-counts 1.1.0+ is static too
 * (composition params in script, oz 2027-01-01), only its
 * <=1.0.1 rollback shapes need private-config facts, and
 * that config gate applies to those versions only.
 * sourceFor(vars, version) returns source or null when a
 * legacy version's config is missing. facts(vars, opts)
 * declares the auth-gated facts endpoint for that component. */
export const SCRIPTABLE_WIDGETS = {
  "sober-counts": {
    component: "sober-counts",
    latest: "1.3.1",
    versions: ["0.9.0", "1.0.0", "1.0.1", "1.1.0", "1.2.0", "1.2.1", "1.3.0", "1.3.1"],
    source: (facts, version) => countsWidgetSource(facts, version),
    sourceFor: (vars, version) =>
      ["1.1.0", "1.2.0", "1.2.1", "1.3.0", "1.3.1"].includes(version)
      ? countsWidgetSource(null, version)
      : (() => { const f = factsOf(vars);
          return f ? countsWidgetSource(f, version) : null; })(),
    facts: null,
  },
  "status": {
    component: "status",
    latest: "1.0.1",
    versions: ["1.0.0", "1.0.1"],
    source: (version) => statusWidgetSource(version),
    facts: (vars, opts) => statusFacts(vars, opts),
  },
  "today": {
    component: "today",
    latest: "1.0.1",
    versions: ["1.0.0", "1.0.1"],
    source: (version) => todayWidgetSource(version),
    facts: (vars, opts) => todayFacts(vars, opts),
  },
  "queue": {
    component: "queue",
    latest: "1.0.1",
    versions: ["1.0.0", "1.0.1"],
    source: (version) => queueWidgetSource(version),
    facts: (vars, opts) => queueFacts(vars, opts),
  },
  "battery": {
    component: "battery",
    latest: "1.0.1",
    versions: ["1.0.0", "1.0.1"],
    source: (version) => batteryWidgetSource(version),
    facts: (vars, opts) => batteryFacts(vars, opts),
  },
  "battery-rolling": {
    component: "battery-rolling",
    latest: "1.0.2",
    versions: ["1.0.0", "1.0.1", "1.0.2"],
    source: (version) => batteryGraphWidgetSource("rolling", version),
    facts: (vars, opts) => batteryFacts(vars, opts),
  },
  "battery-now": {
    component: "battery-now",
    latest: "1.0.2",
    versions: ["1.0.0", "1.0.1", "1.0.2"],
    source: (version) => batteryGraphWidgetSource("now", version),
    facts: (vars, opts) => batteryFacts(vars, opts),
  },
};

const factsOf = (vars = {}) => {
  const soberSince = vars.CASU_SCRIPTABLE_SOBER_SINCE;
  const nicotineSince = vars.CASU_SCRIPTABLE_NICOTINE_SINCE;
  if (!soberSince || !nicotineSince) return null;
  return {
    soberSince, nicotineSince,
    nicotineNote: vars.CASU_SCRIPTABLE_NICOTINE_NOTE_DATE ? {
      date: vars.CASU_SCRIPTABLE_NICOTINE_NOTE_DATE,
      label: vars.CASU_SCRIPTABLE_NICOTINE_NOTE_LABEL || "",
    } : null,
  };
};

// ---------- store ----------

const storePathOf = (vars = {}) => vars.CASU_SCRIPTABLE_STORE ||
  path.join(os.homedir(), ".cache/casu",
    `scriptable-${(vars.CASU_BASE || "/casu").replace(/[^\w]+/g, "-")}.json`);

export function loadScriptableStore(p) {
  try {
    const d = JSON.parse(fs.readFileSync(p, "utf8"));
    return { devices: d.devices || [], pins: d.pins || {},
      enroll_attempts: d.enroll_attempts || [], audit: d.audit || [] };
  } catch {
    return { devices: [], pins: {}, enroll_attempts: [], audit: [] };
  }
}
export function saveScriptableStore(p, store) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, p);
}
const audit = (store, kind, fields = {}) => {
  store.audit.push({ at: new Date().toISOString(), kind, ...fields });
  if (store.audit.length > 200) store.audit = store.audit.slice(-200);
};

// ---------- auth ----------

const sha256 = (s) => createHash("sha256").update(String(s)).digest("hex");
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const bearerOf = (req) => {
  const h = req.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
};

/** hmac-signed device token: v1.<payload>.<sig>, scope
 * scriptable:read. revocation is store state checked at use. */
export function mintToken(secret, deviceId, now = Date.now()) {
  const payload = b64url(JSON.stringify(
    { sub: deviceId, scope: "scriptable:read", iat: Math.floor(now / 1000) }));
  const sig = b64url(createHmac("sha256", secret)
    .update(`v1.${payload}`).digest());
  return `v1.${payload}.${sig}`;
}
export function verifyToken(secret, token) {
  if (!secret || !token) return null;
  const parts = String(token).split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const sig = b64url(createHmac("sha256", secret)
    .update(`v1.${parts[1]}`).digest());
  if (!safeEq(sig, parts[2])) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    return claims.scope === "scriptable:read" && claims.sub ? claims : null;
  } catch { return null; }
}

// ---------- handler ----------

export function createScriptableHandler(vars = {}, opts = {}) {
  const now = opts.now || (() => Date.now());
  const json = (status, obj) => new Response(JSON.stringify(obj, null, 1) + "\n",
    { status, headers: { "content-type": "application/json",
      "cache-control": "no-store" } });

  return async function handleScriptable(req, rel, url) {
    const p = storePathOf(vars);
    const store = loadScriptableStore(p);
    const save = () => saveScriptableStore(p, store);
    const signing = vars.CASU_SCRIPTABLE_SIGNING_SECRET;
    const admin = vars.CASU_SCRIPTABLE_ADMIN_TOKEN;
    const base = vars.CASU_BASE ?? "/casu";

    const deviceGate = () => {
      if (!signing) return { error: json(503, { ok: false,
        error: "scriptable closed: CASU_SCRIPTABLE_SIGNING_SECRET unconfigured" }) };
      const claims = verifyToken(signing, bearerOf(req));
      const device = claims &&
        store.devices.find((d) => d.id === claims.sub);
      if (!device || device.state !== "approved")
        return { error: json(401, { ok: false, error: "unauthorized" }) };
      return { device };
    };
    const adminGate = () => {
      if (!admin) return json(503, { ok: false,
        error: "scriptable admin closed: CASU_SCRIPTABLE_ADMIN_TOKEN unconfigured" });
      return safeEq(bearerOf(req) || "", admin) ? null
        : json(401, { ok: false, error: "unauthorized" });
    };
    // public base: host-router rewrites origin/base internally,
    // so urls must come from config/env, never req url.
    const publicBaseOf = () => vars.CASU_SCRIPTABLE_PUBLIC_BASE ||
      (vars.CASU_ENV === "preview"
        ? "https://api.casuconsulto.click/casu-preview"
        : vars.CASU_ENV === "prod"
          ? "https://api.casuconsulto.click/casu"
          : `${url.origin}${base}`);
    const manifestFor = (component) => {
      const w = SCRIPTABLE_WIDGETS[component];
      if (!w) return null;
      const version = store.pins[component] || w.latest;
      // legacy sober-counts config gate is legacy versions
      // only: manifest sha is null when a pinned <=1.0.1 has
      // no config; 1.1.0+ composition and other components
      // (static source + facts endpoint) never block on it.
      const source = w.sourceFor ? (w.sourceFor(vars, version) || "")
        : w.source(version);
      const publicBase = publicBaseOf();
      return { ok: true, component, version,
        rendering: "scriptable",
        script_url: `${publicBase}/scriptable/script/${component}/${version}.js`,
        ...(w.facts ? { facts_url:
          `${publicBase}/scriptable/facts/${component}.json` } : {}),
        sha256: source ? sha256(source) : null,
        generated_at: new Date(now()).toISOString() };
    };

    try {
      if (rel === "/scriptable/health")
        return json(200, { ok: true, service: "casu-scriptable",
          configured: !!signing });

      if (rel === "/scriptable/enroll" && req.method === "POST") {
        if (!signing) return json(503, { ok: false,
          error: "scriptable closed: CASU_SCRIPTABLE_SIGNING_SECRET unconfigured" });
        const body = await req.json().catch(() => ({}));
        const secret = String(body.secret || "");
        if (secret.length < 32)
          return json(400, { ok: false, error: "device secret too short" });
        const t = now();
        store.enroll_attempts = store.enroll_attempts
          .filter((a) => t - a < 3600000);
        if (store.enroll_attempts.length >= ENROLL_RATE_PER_HOUR)
          return json(429, { ok: false, error: "enrollment rate cap" });
        store.enroll_attempts.push(t);
        // re-enroll of a known secret returns its standing state
        const hash = sha256(secret);
        let device = store.devices.find((d) => safeEq(d.secret_hash, hash));
        if (device && device.state === "approved") {
          save();
          return json(200, { ok: true, device_id: device.id,
            state: "approved" });
        }
        const pending = store.devices.filter((d) =>
          d.state === "pending" && t - d.created_at < PAIRING_TTL_MS);
        if (!device && pending.length >= ENROLL_PENDING_CAP) {
          save();
          return json(429, { ok: false, error: "too many pending enrollments" });
        }
        if (!device) {
          device = { id: randomUUID(), secret_hash: hash,
            label: String(body.label || "iphone").slice(0, 40),
            state: "pending", created_at: t };
          store.devices.push(device);
        }
        device.pairing_code = String(randomInt(0, 1000000)).padStart(6, "0");
        device.pairing_expires_at = t + PAIRING_TTL_MS;
        device.state = "pending";
        audit(store, "enroll", { device_id: device.id });
        save();
        return json(201, { ok: true, device_id: device.id,
          state: "pending", pairing_code: device.pairing_code,
          pairing_expires_at: new Date(device.pairing_expires_at).toISOString() });
      }

      if (rel === "/scriptable/enroll/status" && req.method === "GET") {
        const secret = bearerOf(req) || "";
        const device = store.devices.find((d) =>
          safeEq(d.secret_hash, sha256(secret)));
        if (!device) return json(401, { ok: false, error: "unauthorized" });
        if (device.state !== "approved")
          return json(200, { ok: true, device_id: device.id,
            state: device.state });
        if (!signing) return json(503, { ok: false,
          error: "scriptable closed: CASU_SCRIPTABLE_SIGNING_SECRET unconfigured" });
        return json(200, { ok: true, device_id: device.id,
          state: "approved", token: mintToken(signing, device.id, now()) });
      }

      if (rel === "/scriptable/approve" && req.method === "POST") {
        const g = adminGate(); if (g) return g;
        const body = await req.json().catch(() => ({}));
        const code = String(body.code || "");
        const device = store.devices.find((d) =>
          d.state === "pending" && d.pairing_code &&
          safeEq(d.pairing_code, code) &&
          now() < d.pairing_expires_at);
        if (!device) return json(404, { ok: false,
          error: "no pending enrollment for that code (expired or wrong)" });
        device.state = "approved";
        device.approved_at = now();
        delete device.pairing_code;
        audit(store, "approve", { device_id: device.id });
        save();
        return json(200, { ok: true, device_id: device.id,
          label: device.label, state: "approved" });
      }

      if (rel === "/scriptable/revoke" && req.method === "POST") {
        const g = adminGate(); if (g) return g;
        const body = await req.json().catch(() => ({}));
        const device = store.devices.find((d) => d.id === body.device_id);
        if (!device) return json(404, { ok: false, error: "unknown device" });
        device.state = "revoked";
        audit(store, "revoke", { device_id: device.id });
        save();
        return json(200, { ok: true, device_id: device.id, state: "revoked" });
      }

      if (rel === "/scriptable/pin" && req.method === "POST") {
        const g = adminGate(); if (g) return g;
        const body = await req.json().catch(() => ({}));
        const w = SCRIPTABLE_WIDGETS[body.component];
        if (!w) return json(404, { ok: false, error: "unknown component" });
        if (!w.versions.includes(body.version))
          return json(400, { ok: false,
            error: `unknown version ${body.version} (known: ${w.versions.join(", ")})` });
        store.pins[body.component] = body.version;
        audit(store, "pin", { component: body.component, version: body.version });
        save();
        return json(200, manifestFor(body.component));
      }

      if (rel === "/scriptable/devices" && req.method === "GET") {
        const g = adminGate(); if (g) return g;
        return json(200, { ok: true, pins: store.pins,
          devices: store.devices.map((d) => ({ id: d.id, label: d.label,
            state: d.state,
            created_at: new Date(d.created_at).toISOString(),
            approved_at: d.approved_at
              ? new Date(d.approved_at).toISOString() : null })) });
      }

      if (rel === "/scriptable/manifest.json" && req.method === "GET") {
        const { error } = deviceGate(); if (error) return error;
        const component = url.searchParams.get("component") || "sober-counts";
        const m = manifestFor(component);
        return m ? json(200, m)
          : json(404, { ok: false, error: `unknown component: ${component}` });
      }

      const scriptMatch = rel.match(
        /^\/scriptable\/script\/([\w-]+)\/([\w.]+)\.js$/);
      if (scriptMatch && req.method === "GET") {
        const { error } = deviceGate(); if (error) return error;
        const [, component, version] = scriptMatch;
        const w = SCRIPTABLE_WIDGETS[component];
        if (!w || !w.versions.includes(version))
          return json(404, { ok: false, error: "unknown component/version" });
        // static source, or legacy version needing config:
        // sourceFor null is the fail-closed 503, named.
        const source = w.sourceFor ? w.sourceFor(vars, version)
          : w.source(version);
        if (!source) return json(503, { ok: false,
          error: "scriptable counts closed: start-date config unconfigured" });
        return new Response(source, { status: 200,
          headers: { "content-type": "text/javascript; charset=utf-8",
            "cache-control": "no-store" } });
      }

      const factsMatch = rel.match(
        /^\/scriptable\/facts\/([\w-]+)\.json$/);
      if (factsMatch && req.method === "GET") {
        const { error } = deviceGate(); if (error) return error;
        const w = SCRIPTABLE_WIDGETS[factsMatch[1]];
        if (!w?.facts) return json(404, { ok: false,
          error: `no facts for component: ${factsMatch[1]}` });
        const data = await w.facts(vars,
          { ...opts, now, publicBase: publicBaseOf() });
        return json(data.ok ? 200 : 503, data);
      }

      // tap-menu act: battery check-in (oz 2027-01-01 19:01).
      // device-gated; values phone -> here -> cads write api,
      // never logged/audited with values, count only.
      if (rel === "/scriptable/actions/battery-checkin" &&
          req.method === "POST") {
        const { error, device } = deviceGate(); if (error) return error;
        const body = await req.json().catch(() => ({}));
        const scores = body.scores || {};
        const names = { craving: "Cravings",
          nicotine: "NicotineCraving", anxiety: "Anxiety",
          depression: "Depression", discontent: "Discontent",
          satisfaction: "Satisfaction", comfort: "Comfort",
          inspiration: "Inspiration", contentment: "Contentment" };
        const payload = {};
        for (const [id, v] of Object.entries(scores)) {
          if (!names[id] || !Number.isInteger(v) || v < 0 || v > 10)
            return json(400, { ok: false,
              error: `invalid score for ${id} (integer 0-10)` });
          payload[names[id]] = v;
        }
        if (!Object.keys(payload).length)
          return json(400, { ok: false, error: "no scores to record" });
        const writeToken = vars.CASU_SCRIPTABLE_CADS_WRITE_TOKEN;
        if (!writeToken) return json(503, { ok: false,
          error: "check-in closed: cads write token unconfigured" });
        const base = (vars.CASU_SCRIPTABLE_CADS_BASE ||
          "https://api.casuconsulto.click/cads").replace(/\/+$/, "");
        const fetchImpl = opts.fetchImpl || fetch;
        let upstream;
        try {
          upstream = await fetchImpl(base + "/entries", {
            method: "POST",
            headers: { "content-type": "application/json",
              authorization: "Bearer " + writeToken },
            body: JSON.stringify({ scores: payload }),
            signal: AbortSignal.timeout(8000),
          });
        } catch {
          return json(502, { ok: false,
            error: "cads write unreachable" });
        }
        if (!upstream.ok) return json(502, { ok: false,
          error: `cads write http ${upstream.status}` });
        audit(store, "battery-checkin",
          { device_id: device.id, axes: Object.keys(payload).length });
        save();
        resetBatteryFactsCache();
        return json(200, { ok: true,
          recorded_axes: Object.keys(payload).length });
      }

      return json(404, { ok: false, error: "unknown scriptable route" });
    } catch (e) {
      return json(400, { ok: false, error: String(e.message || e) });
    }
  };
}

// ---------- bootstrap source (pasted once into scriptable) ----------

export const BOOTSTRAP_SOURCE = `// casu bootstrap \u2014 paste once into scriptable, name it
// "casu counts". dumb loader, no opinion (oz 2027-01-01):
// enrolls this phone, fetches the entry manifest from
// casuconsulto, caches the versioned entry script in the
// scriptable icloud folder, runs it. which widget a slot
// shows is decided by the served entry script from the
// slot's widget parameter \u2014 never here \u2014 so this file
// should never need to change or be re-pasted. contains
// no secret: device secret + signed token live in the
// ios keychain.
const BASE = "https://api.casuconsulto.click/casu/scriptable";
const COMPONENT = "sober-counts";
const K_SECRET = "casu.scriptable.deviceSecret";
const K_TOKEN = "casu.scriptable.token";
const K_CODE = "casu.scriptable.pairingCode";

const fm = FileManager.iCloud();
const dir = fm.joinPath(fm.documentsDirectory(), "casu-widgets");
if (!fm.fileExists(dir)) fm.createDirectory(dir, true);
const cachePath = fm.joinPath(dir, COMPONENT + ".js");
const metaPath = fm.joinPath(dir, COMPONENT + ".json");

async function req(url, opts) {
  const r = new Request(url);
  r.method = (opts && opts.method) || "GET";
  r.headers = Object.assign({ "content-type": "application/json" },
    (opts && opts.headers) || {});
  if (opts && opts.body) r.body = JSON.stringify(opts.body);
  try { r.timeoutInterval = 15; } catch (e) {}
  const text = await r.loadString();
  let data = null;
  try { data = JSON.parse(text); } catch (e) {}
  return { status: r.response ? r.response.statusCode : 0, text, data };
}

function messageWidget(title, lines) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(16, 18, 16, 18);
  const t = w.addText(title);
  t.font = Font.boldSystemFont(15);
  t.textColor = new Color("#f2f2f2");
  for (const line of lines) {
    w.addSpacer(6);
    const x = w.addText(line);
    x.font = Font.systemFont(12);
    x.textColor = new Color("#b8bcc4");
    x.minimumScaleFactor = 0.6;
  }
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
  return w;
}

async function present(w) {
  if (config.runsInWidget) Script.setWidget(w);
  else await w.presentMedium();
  Script.complete();
}

async function ensureToken(status) {
  if (Keychain.contains(K_TOKEN)) return Keychain.get(K_TOKEN);
  if (!Keychain.contains(K_SECRET)) {
    Keychain.set(K_SECRET,
      (UUID.string() + UUID.string()).replace(/-/g, ""));
  }
  const secret = Keychain.get(K_SECRET);
  const st = await req(BASE + "/enroll/status",
    { headers: { authorization: "Bearer " + secret } });
  if (st.status === 200 && st.data && st.data.token) {
    Keychain.set(K_TOKEN, st.data.token);
    return st.data.token;
  }
  if (st.status === 200 && st.data && st.data.state === "pending" &&
      Keychain.contains(K_CODE)) {
    status.pendingCode = Keychain.get(K_CODE);
    return null;
  }
  const en = await req(BASE + "/enroll", { method: "POST",
    body: { label: "iphone", secret } });
  if (en.data && en.data.state === "approved") {
    return ensureToken(status);
  }
  if (en.data && en.data.pairing_code) {
    Keychain.set(K_CODE, en.data.pairing_code);
    status.pendingCode = en.data.pairing_code;
    status.newCode = true;
    return null;
  }
  throw new Error("enroll failed: http " + en.status);
}

(async () => {
  const status = {};
  let note = null;
  try {
    const token = await ensureToken(status);
    if (!token) {
      if (config.runsInApp && status.newCode) {
        const a = new Alert();
        a.title = "casu pairing code";
        a.message = status.pendingCode +
          "\\n\\ntell tacitus this code to approve this phone. " +
          "it expires in 15 minutes.";
        a.addAction("ok");
        await a.presentAlert();
      }
      await present(messageWidget("\u25C6 casu counts: pairing",
        ["code " + (status.pendingCode || "?"),
         "tell tacitus this code to approve this phone"]));
      return;
    }
    const auth = { authorization: "Bearer " + token };
    const man = await req(BASE + "/manifest.json?component=" + COMPONENT,
      { headers: auth });
    if (man.status === 401) {
      Keychain.remove(K_TOKEN);
      throw new Error("token refused; re-pair on next run");
    }
    if (man.status !== 200 || !man.data || !man.data.script_url)
      throw new Error("manifest failed: http " + man.status);
    let meta = null;
    try {
      if (fm.fileExists(metaPath)) {
        await fm.downloadFileFromiCloud(metaPath);
        meta = JSON.parse(fm.readString(metaPath));
      }
    } catch (e) {}
    if (!meta || meta.version !== man.data.version ||
        !fm.fileExists(cachePath)) {
      // construct from own base: manifest script_url host is
      // advisory (host-router rewrites origins server-side).
      const scriptUrl = BASE + "/script/" + COMPONENT + "/" +
        man.data.version + ".js";
      const script = await req(scriptUrl, { headers: auth });
      if (script.status !== 200 || !script.text)
        throw new Error("script download failed: http " + script.status);
      fm.writeString(cachePath, script.text);
      fm.writeString(metaPath, JSON.stringify(
        { version: man.data.version, sha256: man.data.sha256 }));
    }
  } catch (e) {
    note = "\u25C6 offline \u00B7 cached widget \u00B7 " + String(e.message || e);
    if (!fm.fileExists(cachePath)) {
      await present(messageWidget("\u25B2 casu counts unavailable",
        [String(e.message || e), "no cached widget yet; run in app on wifi"]));
      return;
    }
  }
  await fm.downloadFileFromiCloud(cachePath);
  globalThis.__casuStatusNote = note;
  eval(fm.readString(cachePath));
})();
`;

// ---------- cli ----------

const adminTokenOf = (env) => {
  if (env.CASU_SCRIPTABLE_ADMIN_TOKEN) return env.CASU_SCRIPTABLE_ADMIN_TOKEN;
  try {
    return fs.readFileSync(path.join(os.homedir(),
      ".config/casu/CASU_SCRIPTABLE_ADMIN_TOKEN"), "utf8").trim();
  } catch { return null; }
};

export async function scriptableRun({ arg, args = [] },
  env = process.env, fetchImpl = fetch) {
  const sub = arg || "status";
  const rest = args[0] === "scriptable" ? args.slice(2) : args.slice(1);
  const base = env.CASU_SCRIPTABLE_URL ||
    "https://api.casuconsulto.click/casu/scriptable";
  const call = async (route, opts = {}) => {
    const token = adminTokenOf(env);
    if (!token && opts.admin)
      throw new Error("admin token missing: ~/.config/casu/CASU_SCRIPTABLE_ADMIN_TOKEN");
    const r = await fetchImpl(base + route, {
      method: opts.method || "GET",
      headers: { "content-type": "application/json",
        ...(opts.admin ? { authorization: `Bearer ${token}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `http ${r.status}`);
    return data;
  };
  if (sub === "status") return call("/health");
  if (sub === "devices") return call("/devices", { admin: true });
  if (sub === "approve") {
    if (!rest[0]) throw new Error("usage: casu scriptable approve <pairing-code>");
    return call("/approve", { admin: true, method: "POST",
      body: { code: rest[0] } });
  }
  if (sub === "revoke") {
    if (!rest[0]) throw new Error("usage: casu scriptable revoke <device-id>");
    return call("/revoke", { admin: true, method: "POST",
      body: { device_id: rest[0] } });
  }
  if (sub === "pin") {
    if (!rest[0] || !rest[1])
      throw new Error("usage: casu scriptable pin <component> <version>");
    return call("/pin", { admin: true, method: "POST",
      body: { component: rest[0], version: rest[1] } });
  }
  throw new Error(SCRIPTABLE_USAGE);
}
