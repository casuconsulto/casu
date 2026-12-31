import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingest, query, problems, rotate, authorizeIngest,
  authorizeRead, formatLogs, formatProblems } from "../src/logs.js";
import { fingerprint } from "../src/errors.js";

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
  const registry = { projects: {
    hub: { channels: ["service"], canonical_host: "hub.example" },
    statik: { channels: ["prod"], canonical_host: "s.example" },
    old: { channels: ["service"], canonical_host: "o.example", retired: true },
    nocanon: { channels: ["service"] },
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
