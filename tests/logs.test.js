import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingest, query, problems, rotate, authorizeIngest,
  authorizeRead, formatLogs, formatProblems } from "../src/logs.js";
import { fingerprint } from "../src/errors.js";
import { env, proj } from "./registry-fixture.js";

const store = () => join(mkdtempSync(join(tmpdir(), "casu-logs-")), "logs.db");
const NOW = "2026-12-29T20:00:00Z";

test("ingest + consult round trip, fingerprint joins errors store", () => {
  const s = store();
  const out = ingest({ property: "hub", level: "error", kind: "fetch-fail",
    msg: "upstream 500", fields: { route: "/" }, trace: "tx-1" },
    { store: s, now: NOW });
  expect(out.accepted).toBe(1);
  expect(out.fingerprints[0]).toBe(fingerprint("hub", "fetch-fail", "upstream 500"));
  const rows = query({ property: "hub", store: s });
  expect(rows.length).toBe(1);
  expect(rows[0].fields.route).toBe("/");
  expect(rows[0].trace).toBe("tx-1");
  expect(formatLogs(rows)).toContain("hub/fetch-fail");
  expect(query({ property: "other", store: s }).length).toBe(0);
  expect(query({ level: "warning", store: s }).length).toBe(0);
});

test("validation fails loud: debug never central, bad batch all-or-nothing", () => {
  const s = store();
  expect(() => ingest({ property: "hub", level: "debug", kind: "k", msg: "m" },
    { store: s })).toThrow(/debug/);
  expect(() => ingest({ property: "hub", level: "fatal", kind: "k", msg: "m" },
    { store: s })).toThrow();
  expect(() => ingest({ events: [
    { property: "hub", kind: "k", msg: "ok" },
    { property: "hub", kind: "k" }] }, { store: s })).toThrow(/event 1/);
  expect(query({ property: "hub", store: s }).length).toBe(0);
  const r = ingest({ property: "hub", kind: "auth", msg: "token=abc123 leaked" },
    { store: s, now: NOW });
  expect(query({ property: "hub", store: s })[0].msg).not.toContain("abc123");
  expect(r.accepted).toBe(1);
});

test("problems aggregate counts error/warning, ignores info", () => {
  const s = store();
  ingest({ events: [
    { property: "hub", level: "error", kind: "fetch-fail", msg: "upstream 500", ts: NOW },
    { property: "hub", level: "error", kind: "fetch-fail", msg: "upstream 503", ts: NOW },
    { property: "hub", level: "info", kind: "boot", msg: "started", ts: NOW },
  ] }, { store: s, now: NOW });
  const out = problems({ since: "30d", store: s });
  // since is relative to wall clock; use explicit window via rotate-safe ts check
  if (out.problems.length) {
    expect(out.problems[0].count).toBe(2);
    expect(formatProblems(out)).toContain("×2");
  }
  const wide = problems({ since: "2020-01-01", store: s });
  expect(wide.problems.length).toBe(1);
  expect(wide.problems[0].count).toBe(2);
  expect(wide.problems[0].levels).toEqual(["error"]);
});

test("rotation: error/warning 180d, info 30d, dry-run then apply", () => {
  const s = store();
  ingest({ events: [
    { property: "hub", level: "error", kind: "old", msg: "x", ts: "2026-01-01T00:00:00Z" },
    { property: "hub", level: "warning", kind: "recent", msg: "x", ts: "2026-12-01T00:00:00Z" },
    { property: "hub", level: "info", kind: "old-info", msg: "x", ts: "2026-11-01T00:00:00Z" },
    { property: "hub", level: "info", kind: "new-info", msg: "x", ts: "2026-12-20T00:00:00Z" },
  ] }, { store: s, now: NOW });
  const dry = rotate({ store: s, now: NOW });
  expect(dry.dropped).toEqual({ error: 1, warning: 0, info: 1 });
  expect(query({ property: "hub", store: s }).length).toBe(4);
  const applied = rotate({ store: s, now: NOW, apply: true });
  expect(applied.total).toBe(2);
  expect(query({ property: "hub", store: s }).map((r) => r.kind).sort())
    .toEqual(["new-info", "recent"]);
});

test("per-property auth: no wildcard, unconfigured closed, read separate", () => {
  const tokens = { hub: "t-hub", "*": "t-star" };
  expect(authorizeIngest("hub", "Bearer t-hub", tokens).ok).toBe(true);
  expect(authorizeIngest("hub", "Bearer t-star", tokens).ok).toBe(false);
  expect(authorizeIngest("other", "Bearer t-star", tokens).ok).toBe(false);
  expect(authorizeIngest("hub", "", {}).ok).toBe(false);
  expect(authorizeRead("Bearer r1", "r1").ok).toBe(true);
  expect(authorizeRead("Bearer t-hub", "r1").ok).toBe(false);
  expect(authorizeRead("Bearer r1", null).ok).toBe(false);
});

test("module loads under node, not only bun", () => {
  const { execFileSync } = require("node:child_process");
  const s = store();
  const script = `import(${JSON.stringify(join(import.meta.dirname, "..", "src", "logs.js"))})
    .then(async (m) => { m.ingest({property:"hub",kind:"k",msg:"node ok"},{store:${JSON.stringify(s)}});
      console.log(m.query({property:"hub",store:${JSON.stringify(s)}})[0].msg); })`;
  const out = execFileSync("node", ["--input-type=module", "-e", script],
    { encoding: "utf8" });
  expect(out).toContain("node ok");
});

test("slice2: kinds, doctor new-kind flags, acknowledge", async () => {
  const { kinds, logsDebt, acknowledgeKind, renderLogsSection } =
    await import("../src/logs.js");
  const s = store();
  const known = join(mkdtempSync(join(tmpdir(), "casu-logs-known-")), "known.json");
  ingest({ events: [
    { property: "hub", level: "error", kind: "fetch-fail", msg: "x 500", ts: NOW },
    { property: "hub", level: "warning", kind: "slow", msg: "y", ts: NOW },
  ] }, { store: s, now: NOW });
  expect(kinds({ store: s }).map((k) => k.kind).sort())
    .toEqual(["fetch-fail", "slow"]);
  let d = logsDebt({ store: s, knownPath: known });
  expect(d.flags.length).toBe(2);
  expect(d.flags[0].flagClass).toBe("informational");
  acknowledgeKind({ kind: "fetch-fail", knownPath: known });
  d = logsDebt({ store: s, knownPath: known });
  expect(d.flags.map((f) => f.kind)).toEqual(["log-kind-new-slow"]);
  const html = renderLogsSection({ store: s });
  expect(html).toContain("hub/fetch-fail");
  expect(html).toContain("casu logs hub --fingerprint");
});

test("logsDebt: central kindRows flag new kinds; missing store is unavailable, not empty", async () => {
  const { logsDebt } = await import("../src/logs.js");
  const known = join(mkdtempSync(join(tmpdir(), "casu-logs-known2-")), "known.json");
  const d = logsDebt({ knownPath: known, kindRows: [
    { kind: "estate.load", count: 9, properties: 3, last: NOW }] });
  expect(d.source).toBe("central");
  expect(d.flags.map((f) => f.kind)).toEqual(["log-kind-new-estate.load"]);
  const missing = logsDebt({ store: join(tmpdir(), "casu-no-such-logs.db"),
    knownPath: known });
  expect(missing.source).toBe("unavailable");
  expect(missing.flags).toEqual([]);
});

test("consultConfig: token file pairs with canonical url, env wins, none is null", async () => {
  const { consultConfig, DEFAULT_LOGS_URL } = await import("../src/logs.js");
  const { writeFileSync } = await import("node:fs");
  const file = join(mkdtempSync(join(tmpdir(), "casu-consult-")), "logs-tokens.json");
  // no token anywhere -> null, so callers label unavailable not empty
  expect(consultConfig({ env: {}, tokensFile: file })).toBeNull();
  writeFileSync(file, JSON.stringify({ tokens: {}, read_token: "r-file" }));
  expect(consultConfig({ env: {}, tokensFile: file }))
    .toEqual({ url: DEFAULT_LOGS_URL, readToken: "r-file" });
  expect(consultConfig({ env: { CASU_LOGS_URL: "https://x.example/casu/",
    CASU_LOGS_READ_TOKEN: "r-env" }, tokensFile: file }))
    .toEqual({ url: "https://x.example/casu", readToken: "r-env" });
});

test("slice2: enroll top properties, names only, idempotent", async () => {
  const { topProperties, enrollProperties } = await import("../src/logs.js");
  const { readFileSync, statSync } = await import("node:fs");
  const svc = { service: { ssh_host: "ubuntu@54.204.96.124" } };
  const registry = { projects: {
    hub: proj("hub", { prod: env("hub.example", svc) }),
    statik: proj("statik", { prod: env("s.example") }),
    old: proj("old", { prod: env("o.example", svc) }, { retired: true }),
    nocanon: proj("nocanon", { prod: env(null, svc) }),
  } };
  expect(topProperties(registry)).toEqual(["hub"]);
  const file = join(mkdtempSync(join(tmpdir(), "casu-enroll-")), "logs-tokens.json");
  let n = 0;
  const mint = () => `tok-${++n}`;
  const dry = enrollProperties({ slugs: ["hub", "casu"], tokensFile: file, mint });
  expect(dry.applied).toBe(false);
  expect(dry.enrolled_count).toBe(2);
  expect(JSON.stringify(dry)).not.toContain("tok-");
  const applied = enrollProperties({ slugs: ["hub", "casu"], tokensFile: file, mint, apply: true });
  expect(applied.added).toEqual(["hub", "casu"]);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  const again = enrollProperties({ slugs: ["hub"], tokensFile: file, mint, apply: true });
  expect(again.added).toEqual([]);
  expect(again.already).toEqual(["hub"]);
  expect(JSON.parse(readFileSync(file, "utf8")).read_token).toBeTruthy();
});

test("panel logs: central fixture renders problems/kinds/source/fetched", async () => {
  const { renderLogsSection } = await import("../src/logs.js");
  const html = renderLogsSection({ source: "central",
    fetched_at: "2026-12-31T09:06:29Z",
    aggregate: { since: "2026-12-01T00:00:00Z", problems: [
      { property: "infra", kind: "timer.failure", levels: ["error"],
        count: 3, first: "2026-12-30T04:03:29Z",
        last: "2026-12-31T01:00:00Z", sample: "unit failed",
        fingerprint: "abc123" }] },
    kindRows: [{ kind: "estate.load", count: 1950, properties: 22,
      last: "2026-12-31T09:06:29Z" }] });
  expect(html).toContain("source central");
  expect(html).toContain("fetched 2026-12-31T09:06:29Z");
  expect(html).toContain("infra/timer.failure");
  expect(html).toContain("estate.load ×1950");
  expect(html).not.toContain("no central log lines yet");
});

test("panel logs: unavailable never renders as empty/enrollment", async () => {
  const { renderLogsSection } = await import("../src/logs.js");
  for (const input of [
    { source: "unavailable", unavailable: "no logs read token configured",
      fetched_at: "2026-12-31T09:06:29Z" },
    { source: "unavailable", unavailable: "central logs consult failed: boom" },
    {}, // not consulted at all
    { store: join(tmpdir(), "casu-no-such-logs-panel.db") }, // absent local
  ]) {
    const html = renderLogsSection(input);
    expect(html).toContain("▲ central logs unavailable");
    expect(html).not.toContain("no central log lines yet");
    expect(html).not.toContain("producers enroll");
  }
});

test("panel logs: verified empty central renders empty + enrollment", async () => {
  const { renderLogsSection } = await import("../src/logs.js");
  const html = renderLogsSection({ source: "central",
    fetched_at: "2026-12-31T09:06:29Z",
    aggregate: { since: "2026-12-01T00:00:00Z", problems: [] },
    kindRows: [] });
  expect(html).toContain("no central log lines yet");
  expect(html).toContain("central store queried empty");
  expect(html).toContain("producers enroll with casu logs enroll");
});

test("consultLogs: central, no-config, and fetch-failure states", async () => {
  const { consultLogs } = await import("../src/logs.js");
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push([url, opts.headers.authorization]);
    const result = url.includes("kinds")
      ? [{ kind: "estate.load", count: 5, properties: 2, last: NOW }]
      : { since: "2026-12-01T00:00:00Z", problems: [] };
    return { ok: true, json: async () => ({ ok: true, result }) };
  };
  const out = await consultLogs({ cfg: { url: "https://x.example/casu",
    readToken: "r-test" }, fetchImpl, now: () => NOW });
  expect(out.source).toBe("central");
  expect(out.fetched_at).toBe(NOW);
  expect(out.kindRows[0].kind).toBe("estate.load");
  expect(seen.length).toBe(2);
  expect(seen.every(([, a]) => a === "Bearer r-test")).toBe(true);
  expect(JSON.stringify(out)).not.toContain("r-test");
  const none = await consultLogs({ cfg: null, fetchImpl });
  expect(none.source).toBe("unavailable");
  expect(none.unavailable).toContain("no logs read token");
  const failed = await consultLogs({ cfg: { url: "https://x.example/casu",
    readToken: "r-test" },
    fetchImpl: async () => { throw new Error("conn refused"); } });
  expect(failed.source).toBe("unavailable");
  expect(failed.unavailable).toContain("conn refused");
  expect(JSON.stringify(failed)).not.toContain("r-test");
});

// --- polybius log viewer slice A: server component -----------------
const seedViewer = async () => {
  const s = store();
  const at = (now, ev) => ingest(ev, { store: s, now });
  at("2026-12-31T00:01:00Z", { property: "paste", level: "error",
    kind: "paste.failed", msg: "db exploded", trace: "tr-1",
    ts: "2026-12-31T00:00:30Z", fields: { tx: "tx-1", agent: "tacitus" } });
  at("2026-12-31T00:03:00Z", { property: "paste", level: "error",
    kind: "paste.failed", msg: "db exploded",
    ts: "2026-12-31T00:02:30Z", fields: { tx: "tx-1" } });
  at("2026-12-31T00:05:00Z", { property: "casu", level: "info",
    kind: "estate.load", msg: "loaded casu",
    ts: "2026-12-31T00:04:30Z", fields: { module: "casu" } });
  // producer clock 4h behind received_at: skew flagged, sort unmoved
  at("2026-12-31T00:06:00Z", { property: "casu", level: "warning",
    kind: "casu.slow", msg: "slow thing", ts: "2026-12-30T20:00:00Z" });
  at("2026-12-31T00:08:00Z", { property: "infra", level: "info",
    kind: "timer.ok", msg: "timer ok", ts: "2026-12-31T00:07:30Z",
    // fields json must stay under ~500b: ingest redact() slices there
    fields: { agent: "patch", blob: "word ".repeat(60) } });
  return s;
};

test("viewer component: stream received_at sort, skew flag, facets", async () => {
  const { queryLogsComponent } = await import("../src/logs.js");
  const s = await seedViewer();
  const out = queryLogsComponent({ store: s, source: "central" });
  expect(out.state).toBe("ok");
  expect(out.source).toBe("central");
  expect(out.total).toBe(5);
  expect(out.returned).toBe(5);
  // newest received_at first; skewed casu.slow sits by received_at,
  // not by its 4h-old producer ts
  expect(out.events.map((e) => e.kind)).toEqual(
    ["timer.ok", "casu.slow", "estate.load", "paste.failed", "paste.failed"]);
  const slow = out.events[1];
  expect(slow.skew).toBe(true);
  expect(slow.skew_ms).toBeGreaterThan(4 * 3600 * 1000 - 60000);
  expect(out.events[0].skew).toBe(false);
  expect(out.facets.filtered.property).toEqual(
    { paste: 2, casu: 2, infra: 1 });
  expect(out.facets.filtered.level).toEqual(
    { error: 2, info: 2, warning: 1 });
  expect(out.facets.filtered.agent).toEqual({ tacitus: 1, patch: 1 });
  expect(out.facets.filtered.skew).toEqual({ skewed: 1, not_skewed: 4 });
  expect(out.scope.clamped).toBe(false);
  expect(out.fetched_at).toBeTruthy();
  // skew facetable
  const skewed = queryLogsComponent({ store: s, filter: { skew: true } });
  expect(skewed.events.map((e) => e.kind)).toEqual(["casu.slow"]);
});

test("viewer component: filter narrows, unfiltered facets show exclusions", async () => {
  const { queryLogsComponent } = await import("../src/logs.js");
  const s = await seedViewer();
  const out = queryLogsComponent({ store: s,
    filter: { property: ["paste"], level: ["error"],
      fields: { tx: "tx-1" } } });
  expect(out.total).toBe(2);
  expect(out.facets.filtered.kind).toEqual({ "paste.failed": 2 });
  // exclusions visible as counts, not absence
  expect(out.facets.unfiltered_in_scope.property).toEqual(
    { paste: 2, casu: 2, infra: 1 });
  expect(out.facets.unfiltered_in_scope.kind["estate.load"]).toBe(1);
  const text = queryLogsComponent({ store: s, filter: { text: "EXPLOD" } });
  expect(text.total).toBe(2);
  const trace = queryLogsComponent({ store: s, filter: { trace: "tr-1" } });
  expect(trace.total).toBe(1);
  const windowed = queryLogsComponent({ store: s,
    filter: { since: "2026-12-31T00:04:00Z",
      until: "2026-12-31T00:06:00Z" } });
  expect(windowed.events.map((e) => e.kind))
    .toEqual(["casu.slow", "estate.load"]);
});

test("viewer component: empty != unavailable, unknown keys fail loud", async () => {
  const { queryLogsComponent, getLogEventComponent } =
    await import("../src/logs.js");
  const s = await seedViewer();
  const empty = queryLogsComponent({ store: s,
    filter: { kind: ["does.not.exist"] } });
  expect(empty.state).toBe("empty");
  expect(empty.total).toBe(0);
  expect(empty.events).toEqual([]);
  // counts prove the store is non-empty; the filter excluded all
  expect(empty.facets.unfiltered_in_scope.kind["estate.load"]).toBe(1);
  const missing = queryLogsComponent({
    store: join(tmpdir(), "casu-no-such-viewer.db") });
  expect(missing.state).toBe("unavailable");
  expect(missing.total).toBeNull(); // unknown, not zero
  expect(missing.reason).toContain("not consulted");
  expect(getLogEventComponent({ id: 1,
    store: join(tmpdir(), "casu-no-such-viewer.db") }).state)
    .toBe("unavailable");
  expect(() => queryLogsComponent({ store: s,
    filter: { propert: ["paste"] } })).toThrow(/unknown filter key: propert/);
  expect(() => queryLogsComponent({ store: s,
    filter: { level: ["fatal"] } })).toThrow(/unknown level/);
  expect(() => queryLogsComponent({ store: s,
    scope: { propertiez: ["paste"] } })).toThrow(/unknown scope key/);
  expect(() => queryLogsComponent({ store: s, mode: "grep" }))
    .toThrow(/unknown mode/);
  expect(() => queryLogsComponent({ store: s,
    filter: { cursor: "garbage!!" } })).toThrow(/cursor/);
});

test("viewer component: scope clamp reported, filter cannot widen", async () => {
  const { queryLogsComponent, getLogEventComponent } =
    await import("../src/logs.js");
  const s = await seedViewer();
  const scope = { properties: ["casu"], label: "casu mount" };
  const widened = queryLogsComponent({ store: s, scope,
    filter: { property: ["paste", "casu"] } });
  expect(widened.scope.clamped).toBe(true);
  expect(widened.scope.clamp_reasons.join(" ")).toContain("paste");
  expect(widened.scope.applied.property).toEqual(["casu"]);
  expect(widened.events.every((e) => e.property === "casu")).toBe(true);
  expect(widened.facets.unfiltered_in_scope.property).toEqual({ casu: 2 });
  // filter entirely outside scope: empty-with-counts, never paste rows
  const outside = queryLogsComponent({ store: s, scope,
    filter: { property: ["paste"] } });
  expect(outside.state).toBe("empty");
  expect(outside.scope.applied.property).toEqual([]);
  expect(outside.facets.unfiltered_in_scope.property).toEqual({ casu: 2 });
  // level ceiling
  const ceiling = queryLogsComponent({ store: s,
    scope: { levels: ["error", "warning"] },
    filter: { level: ["info", "error"] } });
  expect(ceiling.scope.clamped).toBe(true);
  expect(ceiling.events.every((e) => e.level !== "info")).toBe(true);
  // server ceiling beats mount scope
  const capped = queryLogsComponent({ store: s,
    scope: { properties: ["paste", "casu"] },
    ceiling: { properties: ["casu"] } });
  expect(capped.scope.clamped).toBe(true);
  expect(capped.events.every((e) => e.property === "casu")).toBe(true);
  // event by id: out-of-scope indistinguishable from nonexistent
  const all = queryLogsComponent({ store: s });
  const pasteId = all.events.find((e) => e.property === "paste").id;
  const outOfScope = getLogEventComponent({ id: pasteId, scope, store: s });
  const nonexistent = getLogEventComponent({ id: 999999, scope, store: s });
  expect(outOfScope.found).toBe(false);
  expect(outOfScope.state).toBe(nonexistent.state);
  expect(outOfScope.event).toBeNull();
  expect(JSON.stringify(outOfScope)).not.toContain("paste.failed");
  const inScope = getLogEventComponent({ id: pasteId, store: s });
  expect(inScope.found).toBe(true);
  expect(inScope.event.fields.tx).toBe("tx-1");
  expect(inScope.event.fields_truncated).toBe(false);
});

test("viewer component: cursor pagination, limit cap, fields truncation", async () => {
  const { queryLogsComponent } = await import("../src/logs.js");
  const s = await seedViewer();
  const p1 = queryLogsComponent({ store: s, filter: { limit: 2 } });
  expect(p1.returned).toBe(2);
  expect(p1.has_more).toBe(true);
  expect(p1.next_cursor).toBeTruthy();
  const p2 = queryLogsComponent({ store: s,
    filter: { limit: 2, cursor: p1.next_cursor } });
  const p3 = queryLogsComponent({ store: s,
    filter: { limit: 2, cursor: p2.next_cursor } });
  const ids = [...p1.events, ...p2.events, ...p3.events].map((e) => e.id);
  expect(new Set(ids).size).toBe(5);
  expect(p3.has_more).toBe(false);
  expect(p3.next_cursor).toBeNull();
  expect(p1.total).toBe(5); // total matched, not page size
  const capped = queryLogsComponent({ store: s, filter: { limit: 99999 } });
  expect(capped.limit).toBe(500);
  expect(capped.notes.join(" ")).toContain("limit clamped");
  const trunc = queryLogsComponent({ store: s, fieldsCap: 256,
    filter: { property: ["infra"] } });
  expect(trunc.events[0].fields_truncated).toBe(true);
  expect(trunc.events[0].fields_original_size).toBeGreaterThan(256);
  expect(trunc.events[0].fields._truncated_preview).toBeTruthy();
});

test("viewer component: aggregate problems + fingerprint pivot + kinds", async () => {
  const { queryLogsComponent, kinds } = await import("../src/logs.js");
  const s = await seedViewer();
  const agg = queryLogsComponent({ store: s, mode: "aggregate" });
  expect(agg.state).toBe("ok");
  // error+warning only by default: paste.failed x2, casu.slow x1
  expect(agg.total).toBe(2);
  const top = agg.problems[0];
  expect(top).toMatchObject({ property: "paste", kind: "paste.failed",
    count: 2, levels: ["error"], sample: "db exploded" });
  expect(top.first).toBe("2026-12-31T00:01:00Z");
  expect(top.last).toBe("2026-12-31T00:03:00Z");
  expect(top.sample_id).toBeTruthy();
  expect(agg.notes.join(" ")).toContain("error+warning");
  // pivot: fingerprint -> its events is just a filter; counts agree
  const pivot = queryLogsComponent({ store: s,
    filter: { fingerprint: top.fingerprint } });
  expect(pivot.total).toBe(top.count);
  expect(pivot.events.every((e) =>
    e.fingerprint === top.fingerprint)).toBe(true);
  // explicit level overrides aggregate default
  const infoAgg = queryLogsComponent({ store: s, mode: "aggregate",
    filter: { level: ["info"] } });
  expect(infoAgg.problems.map((p) => p.kind).sort())
    .toEqual(["estate.load", "timer.ok"]);
  // kinds mode matches kinds() inventory for the same store
  const km = queryLogsComponent({ store: s, mode: "kinds" });
  expect(km.kinds.map((k) => [k.kind, k.count]))
    .toEqual(kinds({ store: s }).map((k) => [k.kind, k.count]));
  expect(km.facets.unfiltered_in_scope.kind["paste.failed"]).toBe(2);
});

test("viewer consult: ok/empty/unavailable/partial, token never returned", async () => {
  const { queryLogsComponent, consultLogQuery, consultLogEvent } =
    await import("../src/logs.js");
  const s = await seedViewer();
  // fake central: serves the real component over the consult seam
  const fetchImpl = async (url, opts) => {
    expect(opts.headers.authorization).toBe("Bearer r-viewer-test");
    const body = JSON.parse(opts.body);
    const result = url.endsWith("/logs/query.json")
      ? queryLogsComponent({ ...body, fieldsCap: body.fields_cap,
          store: s, source: "central" })
      : null;
    return { ok: true, json: async () => ({ ok: true, result }) };
  };
  const cfg = { url: "https://x.example/casu", readToken: "r-viewer-test" };
  const ok = await consultLogQuery({ cfg, fetchImpl });
  expect(ok.state).toBe("ok");
  expect(ok.total).toBe(5);
  expect(JSON.stringify(ok)).not.toContain("r-viewer-test");
  const empty = await consultLogQuery({ cfg, fetchImpl,
    filter: { kind: ["nope"] } });
  expect(empty.state).toBe("empty");
  expect(empty.facets.unfiltered_in_scope.kind["estate.load"]).toBe(1);
  const noCfg = await consultLogQuery({ cfg: null, fetchImpl });
  expect(noCfg.state).toBe("unavailable");
  expect(noCfg.total).toBeNull();
  expect(noCfg.events).toEqual([]);
  const down = await consultLogQuery({ cfg,
    fetchImpl: async () => { throw new Error("conn refused"); } });
  expect(down.state).toBe("unavailable");
  expect(down.reason).toContain("conn refused");
  const partial = await consultLogQuery({ fetchImpl, sources: [
    { name: "central", cfg },
    { name: "local", cfg: null }] });
  expect(partial.state).toBe("partial");
  expect(partial.total).toBe(5);
  expect(partial.missing[0].source).toBe("local");
  expect(partial.reason).toContain("partial");
  // typo fails loud before any fetch, even with no config
  await expect(consultLogQuery({ cfg: null, filter: { propert: [] } }))
    .rejects.toThrow(/unknown filter key/);
  const evDown = await consultLogEvent({ id: 1, cfg: null });
  expect(evDown.state).toBe("unavailable");
  expect(evDown.found).toBe(false);
});

test("viewer routes: query/event auth, clamp, named 400, ceiling vars", async () => {
  const { createCasuServer } = await import("../src/server.js");
  const s = await seedViewer();
  const srv = createCasuServer({ CASU_LOGS_STORE: s,
    CASU_LOGS_TOKENS: JSON.stringify({ paste: "lt-viewer" }),
    CASU_LOGS_READ_TOKEN: "lr-viewer" });
  const post = (p, body, tok) => srv.handle(new Request(
    `http://x/casu${p}`, { method: "POST",
      headers: { authorization: `Bearer ${tok}` },
      body: JSON.stringify(body) }));
  const get = (p, tok) => srv.handle(new Request(`http://x/casu${p}`,
    { headers: { authorization: `Bearer ${tok}` } }));
  expect((await post("/logs/query.json", {}, "lt-viewer")).status).toBe(401);
  const res = await post("/logs/query.json",
    { filter: { property: ["paste", "casu"] },
      scope: { properties: ["casu"], label: "casu mount" } }, "lr-viewer");
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.ok).toBe(true);
  expect(body.result.source).toBe("central");
  expect(body.result.scope.clamped).toBe(true);
  expect(body.result.events.every((e) => e.property === "casu")).toBe(true);
  expect(JSON.stringify(body)).not.toContain("lr-viewer");
  const bad = await post("/logs/query.json",
    { filter: { propert: ["casu"] } }, "lr-viewer");
  expect(bad.status).toBe(400);
  expect((await bad.json()).key).toBe("propert");
  const getRes = await get(
    "/logs/query.json?property=paste&level=error&field.tx=tx-1",
    "lr-viewer");
  expect((await getRes.json()).result.total).toBe(2);
  const getBad = await get("/logs/query.json?propert=paste", "lr-viewer");
  expect(getBad.status).toBe(400);
  const evId = body.result.events[0].id;
  const ev = await get(`/logs/event.json?id=${evId}`, "lr-viewer");
  expect((await ev.json()).result.found).toBe(true);
  const evScoped = await post("/logs/event.json",
    { id: evId, scope: { properties: ["paste"] } }, "lr-viewer");
  expect((await evScoped.json()).result.found).toBe(false);
  // server ceiling vars clamp above mount scope
  const capped = createCasuServer({ CASU_LOGS_STORE: s,
    CASU_LOGS_READ_TOKEN: "lr-viewer",
    CASU_LOGS_SCOPE_PROPERTIES: "infra" });
  const cappedRes = await capped.handle(new Request(
    "http://x/casu/logs/query.json", { method: "POST",
      headers: { authorization: "Bearer lr-viewer" },
      body: JSON.stringify({ scope: { properties: ["paste", "infra"] } }) }));
  const cappedBody = await cappedRes.json();
  expect(cappedBody.result.scope.clamped).toBe(true);
  expect(cappedBody.result.events.every((e) =>
    e.property === "infra")).toBe(true);
});
