// casu server self-logging + doctor silent-producer (spec
// polybius-log-viewer producer sweep slice 3). run:
// bun test tests/logs-self.test.js
import { expect, test, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingest, query, rotate, selfLog, resetSelfLogThrottle,
  propertyRows, silentProducerFlags, logsDebt, consultLogs,
  enrolledProperties, SELF_LOG_KINDS } from "../src/logs.js";
import { createCasuServer } from "../src/server.js";

const store = () =>
  join(mkdtempSync(join(tmpdir(), "casu-self-")), "logs.db");
const NOW = "2026-12-31T12:00:00.000Z";
beforeEach(() => resetSelfLogThrottle());

test("selfLog: vocabulary closed, writes casu line, never throws", () => {
  const s = store();
  expect(SELF_LOG_KINDS).toEqual({
    "casu.ingest_rejected": "warning",
    "casu.rotate": "info",
    "casu.consult_unavailable": "warning" });
  const out = selfLog({ kind: "casu.ingest_rejected", store: s, now: NOW,
    msg: "ingest rejected: auth",
    fields: { reason: "auth", claimed_property: "hub" } });
  expect(out.logged).toBe(true);
  const rows = query({ property: "casu", store: s });
  expect(rows.length).toBe(1);
  expect(rows[0].level).toBe("warning");
  expect(rows[0].fields.claimed_property).toBe("hub");
  expect(selfLog({ kind: "casu.invented", store: s, now: NOW }).logged)
    .toBe(false);
  // store under a file: openDb fails, selfLog swallows it
  const f = join(mkdtempSync(join(tmpdir(), "casu-self-")), "file");
  writeFileSync(f, "x");
  const bad = selfLog({ kind: "casu.rotate", store: join(f, "logs.db"),
    now: NOW, throttleMs: 0 });
  expect(bad.logged).toBe(false);
  expect(bad.error).toBeTruthy();
});

test("selfLog: throttle per kind+reason, suppressed counted on next line", () => {
  const s = store();
  const at = (now) => selfLog({ kind: "casu.ingest_rejected", store: s,
    now, msg: "ingest rejected: auth", fields: { reason: "auth" } });
  expect(at(NOW).logged).toBe(true);
  expect(at("2026-12-31T12:00:10.000Z").throttled).toBe(true);
  expect(at("2026-12-31T12:00:20.000Z").suppressed).toBe(2);
  // different reason is a different lane
  expect(selfLog({ kind: "casu.ingest_rejected", store: s, now: NOW,
    msg: "ingest rejected: validation",
    fields: { reason: "validation" } }).logged).toBe(true);
  const later = at("2026-12-31T12:02:00.000Z");
  expect(later.logged).toBe(true);
  const rows = query({ property: "casu", kind: "casu.ingest_rejected",
    store: s });
  expect(rows.length).toBe(3);
  expect(rows.at(-1).fields.suppressed_since_last).toBe(2);
});

test("rotate: dry writes no line, apply drops aged + self-logs casu.rotate", () => {
  const s = store();
  ingest({ property: "hub", level: "info", kind: "boot", msg: "old",
    ts: "2026-10-01T00:00:00Z" }, { store: s, now: NOW });
  ingest({ property: "hub", level: "error", kind: "fetch-fail",
    msg: "recent", ts: NOW }, { store: s, now: NOW });
  const dry = rotate({ store: s, now: NOW });
  expect(dry.applied).toBe(false);
  expect(dry.dropped.info).toBe(1);
  expect(query({ property: "casu", store: s }).length).toBe(0);
  const applied = rotate({ store: s, now: NOW, apply: true });
  expect(applied.total).toBe(1);
  expect(applied.self_log.logged).toBe(true);
  const rows = query({ property: "casu", kind: "casu.rotate", store: s });
  expect(rows.length).toBe(1);
  expect(rows[0].level).toBe("info");
  expect(rows[0].fields.dropped_total).toBe(1);
  expect(rows[0].fields.dropped_info).toBe(1);
});

test("propertyRows + silent flags: enrollment is not coverage", () => {
  const s = store();
  const old = "2026-12-01T00:00:00.000Z";
  ingest({ events: [
    { property: "quiet", level: "info", kind: "logs.enrolled",
      msg: "enrolled", ts: old },
    { property: "stale", level: "info", kind: "logs.enrolled",
      msg: "enrolled", ts: old },
    { property: "stale", level: "info", kind: "estate.load",
      msg: "load", ts: old },
    { property: "live", level: "info", kind: "estate.load",
      msg: "load", ts: NOW },
    { property: "fresh", level: "info", kind: "logs.enrolled",
      msg: "enrolled", ts: "2026-12-30T00:00:00.000Z" },
  ] }, { store: s, now: NOW });
  const rows = propertyRows({ store: s });
  const quiet = rows.find((r) => r.property === "quiet");
  expect(quiet.non_enrollment_count).toBe(0);
  expect(quiet.last_non_enrollment).toBeNull();
  expect(quiet.enrolled_at).toBe(old);
  const flags = silentProducerFlags({
    enrolled: ["quiet", "stale", "live", "fresh", "ghost"],
    propertyRows: rows, now: NOW, days: 14 });
  expect(flags.map((f) => f.kind).sort()).toEqual(
    ["log-silent-ghost", "log-silent-quiet", "log-silent-stale"]);
  expect(flags.find((f) => f.property === "ghost").detail)
    .toContain("no central lines at all");
  expect(flags.find((f) => f.property === "quiet").detail)
    .toContain("only its logs.enrolled line");
});

test("logsDebt: silent named with inputs, unavailable without them", () => {
  const known = join(mkdtempSync(join(tmpdir(), "casu-self-")), "k.json");
  const rows = [{ property: "quiet", count: 1, first: "2026-12-01",
    last: "2026-12-01", non_enrollment_count: 0,
    last_non_enrollment: null, enrolled_at: "2026-12-01T00:00:00.000Z" }];
  const d = logsDebt({ knownPath: known, kindRows: [], propertyRows: rows,
    enrolled: ["quiet"], now: NOW });
  expect(d.flags.map((f) => f.kind)).toEqual(["log-silent-quiet"]);
  expect(d.silent).toEqual({ source: "central", days: 14,
    enrolled_count: 1, silent_count: 1 });
  // kinds consulted but per-property not: labeled, never healthy
  const noRows = logsDebt({ knownPath: known, kindRows: [],
    enrolled: ["quiet"], now: NOW });
  expect(noRows.flags).toEqual([]);
  expect(noRows.silent.unavailable).toContain("not consulted");
  const noEnrolled = logsDebt({ knownPath: known, kindRows: [],
    propertyRows: rows, now: NOW });
  expect(noEnrolled.silent.unavailable).toContain("enrolled list unknown");
  const partial = logsDebt({ knownPath: known, kindRows: [],
    propertiesUnavailable: "central per-property consult failed: 404",
    enrolled: ["quiet"], now: NOW });
  expect(partial.silent.unavailable).toContain("404");
  const missing = logsDebt({ store: join(tmpdir(), "casu-no-self.db"),
    knownPath: known });
  expect(missing.silent.source).toBe("unavailable");
});

test("consultLogs: properties opt-in, partial failure labeled", async () => {
  const okFetch = async (url) => ({ ok: true, status: 200,
    json: async () => ({ ok: true, result:
      url.includes("properties") ? [{ property: "hub" }]
        : url.includes("kinds") ? [] : { since: NOW, problems: [] } }) });
  const cfg = { url: "https://api.example/casu", readToken: "r" };
  const out = await consultLogs({ cfg, fetchImpl: okFetch,
    properties: true, now: () => NOW });
  expect(out.source).toBe("central");
  expect(out.propertyRows).toEqual([{ property: "hub" }]);
  const partialFetch = async (url) => url.includes("properties")
    ? { ok: false, status: 404,
        json: async () => ({ ok: false, error: "unknown casu endpoint" }) }
    : okFetch(url);
  const partial = await consultLogs({ cfg, fetchImpl: partialFetch,
    properties: true, now: () => NOW });
  expect(partial.source).toBe("central");
  expect(partial.propertyRows).toBeNull();
  expect(partial.properties_unavailable).toContain("unknown casu endpoint");
  const down = await consultLogs({ cfg, properties: true, now: () => NOW,
    fetchImpl: async () => { throw new Error("conn refused"); } });
  expect(down.source).toBe("unavailable");
  expect(down.propertyRows).toBeNull();
});

test("enrolledProperties: names only, absent file is null", () => {
  const file = join(mkdtempSync(join(tmpdir(), "casu-self-")), "t.json");
  writeFileSync(file, JSON.stringify(
    { tokens: { hub: "x", casu: "y" }, read_token: "z" }));
  expect(enrolledProperties({ tokensFile: file })).toEqual(["casu", "hub"]);
  expect(enrolledProperties({ tokensFile: join(tmpdir(), "nope.json") }))
    .toBeNull();
});

// server seams -------------------------------------------------
const makeServer = (s) => createCasuServer({
  CASU_BASE: "/casu", CASU_HOST_LABEL: "ec2",
  CASU_SCAN_ROOT: tmpdir(), CASU_LOGS_STORE: s,
  CASU_LOGS_TOKENS: JSON.stringify({ hub: "hub-token", casu: "casu-token" }),
  CASU_LOGS_READ_TOKEN: "read-token",
  CASU_AUDIT_STORE: join(mkdtempSync(join(tmpdir(), "casu-self-")), "a.jsonl"),
});
const post = (srv, path, body, token) => srv.handle(new Request(
  `https://api.example/casu${path}`, { method: "POST",
    headers: { "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body) }));
const get = (srv, path, token) => srv.handle(new Request(
  `https://api.example/casu${path}`,
  { headers: token ? { authorization: `Bearer ${token}` } : {} }));

test("server: ingest rejections self-log casu.ingest_rejected", async () => {
  const s = store();
  const srv = makeServer(s);
  let res = await post(srv, "/logs/ingest",
    { property: "hub", level: "error", kind: "k", msg: "m" }, "wrong");
  expect(res.status).toBe(401);
  res = await post(srv, "/logs/ingest",
    { property: "hub", level: "debug", kind: "k", msg: "secret msg" },
    "hub-token");
  expect(res.status).toBe(400);
  res = await post(srv, "/logs/ingest", "{not json", "hub-token");
  expect(res.status).toBe(400);
  const rows = query({ property: "casu", kind: "casu.ingest_rejected",
    store: s });
  expect(rows.map((r) => r.fields.reason).sort())
    .toEqual(["auth", "bad_json", "validation"]);
  expect(JSON.stringify(rows)).not.toContain("secret msg");
  expect(JSON.stringify(rows)).not.toContain("wrong");
  // a good ingest still lands and logs no rejection
  res = await post(srv, "/logs/ingest",
    { property: "hub", level: "error", kind: "k", msg: "m" }, "hub-token");
  expect(res.status).toBe(200);
  expect(query({ property: "casu", store: s }).length).toBe(3);
});

test("server: consult auth failure self-logs, properties route read-authed", async () => {
  const s = store();
  ingest({ property: "hub", level: "info", kind: "logs.enrolled",
    msg: "enrolled", ts: NOW }, { store: s, now: NOW });
  const srv = makeServer(s);
  let res = await get(srv, "/logs/kinds.json", "wrong");
  expect(res.status).toBe(401);
  const rows = query({ property: "casu",
    kind: "casu.consult_unavailable", store: s });
  expect(rows.length).toBe(1);
  expect(rows[0].fields.reason).toBe("read_auth");
  expect(rows[0].fields.route).toBe("/logs/kinds.json");
  res = await get(srv, "/logs/properties.json", "read-token");
  expect(res.status).toBe(200);
  const body = await res.json();
  const hub = body.result.find((r) => r.property === "hub");
  expect(hub.last_non_enrollment).toBeNull();
  expect(hub.non_enrollment_count).toBe(0);
  res = await get(srv, "/logs/properties.json", "hub-token");
  expect(res.status).toBe(401); // producer token is not a read token
});

test("server: rotate route casu-token only, dry no line, apply logs", async () => {
  const s = store();
  ingest({ property: "hub", level: "info", kind: "boot", msg: "old",
    ts: "2026-10-01T00:00:00Z" }, { store: s, now: NOW });
  const srv = makeServer(s);
  let res = await post(srv, "/logs/rotate", { apply: true }, "read-token");
  expect(res.status).toBe(401);
  res = await post(srv, "/logs/rotate", {}, "casu-token");
  expect(res.status).toBe(200);
  expect((await res.json()).result.applied).toBe(false);
  expect(query({ property: "casu", store: s }).length).toBe(0);
  res = await post(srv, "/logs/rotate", { apply: true }, "casu-token");
  const body = await res.json();
  expect(body.result.applied).toBe(true);
  expect(body.result.total).toBe(1);
  const rows = query({ property: "casu", kind: "casu.rotate", store: s });
  expect(rows.length).toBe(1);
  expect(rows[0].fields.dropped_total).toBe(1);
});

test("doctorWithDns: silent flags central, unavailable labeled on failure", async () => {
  const { doctorWithDns } = await import("../src/casu.js");
  const registry = { projects: {} };
  const base = { dns: false, auth: false, doctorAst: false,
    git: false, discordFeeds: null, tabula: false,
    conventions: false, mcpScan: false,
    logsEnrolled: ["quiet", "live"], logsNow: NOW,
    logsCfg: { url: "https://api.example/casu", readToken: "r" } };
  const fetchOk = async (url) => ({ ok: true, status: 200,
    json: async () => ({ ok: true, result: url.includes("properties")
      ? [{ property: "quiet", count: 1, non_enrollment_count: 0,
          last_non_enrollment: null,
          enrolled_at: "2026-12-01T00:00:00.000Z" },
         { property: "live", count: 5, non_enrollment_count: 5,
          last_non_enrollment: NOW, enrolled_at: null }]
      : [] }) });
  const r = await doctorWithDns(registry,
    { ...base, logsFetchImpl: fetchOk });
  expect(r.logs.source).toBe("central");
  expect(r.logs.flags.map((f) => f.kind)).toContain("log-silent-quiet");
  expect(r.logs.silent.silent_count).toBe(1);
  const down = await doctorWithDns(registry, { ...base,
    logsFetchImpl: async () => { throw new Error("conn refused"); } });
  expect(down.logs.source).toBe("unavailable");
  expect(down.logs.flags).toEqual([]);
  expect(down.logs.silent.unavailable)
    .toContain("silent-producer check unavailable");
}, 30000);
