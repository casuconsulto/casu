import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { report, list, errorsDebt, fingerprint, renderErrorsSection } from "../src/errors.js";

const store = () => join(mkdtempSync(join(tmpdir(), "casu-errors-")), "errors.json");

test("report dedupes by fingerprint, count/first/last", () => {
  const s = store();
  const a = report({ surface: "hub", kind: "fetch-fail", message: "upstream 500", store: s, now: "2026-12-28T00:00:00Z" });
  const b = report({ surface: "hub", kind: "fetch-fail", message: "upstream 503", store: s, now: "2026-12-28T01:00:00Z" });
  expect(b.fingerprint).toBe(a.fingerprint);
  expect(b.count).toBe(2);
  expect(b.first).toBe("2026-12-28T00:00:00Z");
  expect(list({ store: s }).length).toBe(1);
});

test("validation fails loud, secrets redacted", () => {
  const s = store();
  expect(() => report({ surface: "hub", store: s })).toThrow();
  expect(() => report({ surface: "hub", kind: "k", message: "m", severity: "fatal", store: s })).toThrow();
  const r = report({ surface: "hub", kind: "auth", message: "token=abc123 rejected", store: s });
  expect(r.message).not.toContain("abc123");
});

test("doctor flags new kinds informational, known kinds silent", () => {
  const s = store();
  report({ surface: "hub", kind: "fetch-fail", message: "x", store: s });
  let d = errorsDebt({ store: s, knownPath: join(tmpdir(), "nope-known.json") });
  expect(d.flags.length).toBe(1);
  expect(d.flags[0].flagClass).toBe("informational");
  const known = join(mkdtempSync(join(tmpdir(), "casu-known-")), "known.json");
  writeFileSync(known, JSON.stringify(["fetch-fail"]));
  d = errorsDebt({ store: s, knownPath: known });
  expect(d.flags.length).toBe(0);
});

test("section renders grouped rows, empty state", () => {
  expect(renderErrorsSection([])).toContain("no errors");
  const s = store();
  report({ surface: "hub", kind: "fetch-fail", message: "<b>x</b>", store: s });
  const html = renderErrorsSection(list({ store: s }));
  expect(html).toContain("hub/fetch-fail");
  expect(html).not.toContain("<b>x</b>");
  expect(fingerprint("a", "k", "m 1")).toBe(fingerprint("a", "k", "m 2"));
});

test("module loads under node, not only bun (import.meta.dirname)", () => {
  const { execFileSync } = require("node:child_process");
  const out = execFileSync("node", ["-e",
    "import('./src/errors.js').then(m=>{if(!m.STORE.endsWith('snapshots/errors.json'))process.exit(2);console.log('ok')})"],
    { cwd: join(import.meta.dirname, ".."), encoding: "utf8" });
  expect(out.trim()).toBe("ok");
});

import { acknowledge, retention, authorizeIntake } from "../src/errors.js";
test("acknowledge writes known-kinds, doctor silent after", () => {
  const s = store(); const known = join(mkdtempSync(join(tmpdir(), "k-")), "known.json");
  report({ surface: "hub", kind: "fetch-fail", message: "x", store: s });
  expect(errorsDebt({ store: s, knownPath: known }).flags.length).toBe(1);
  acknowledge({ kind: "fetch-fail", knownPath: known });
  expect(errorsDebt({ store: s, knownPath: known }).flags.length).toBe(0);
});
test("retention dry-run then apply drops old + over-cap", () => {
  const s = store();
  report({ surface: "a", kind: "k", message: "old", store: s, now: "2026-01-01T00:00:00Z" });
  report({ surface: "a", kind: "k", message: "new", store: s, now: "2026-12-28T00:00:00Z" });
  const dry = retention({ store: s, now: "2026-12-28T00:00:00Z" });
  expect(dry.dropped).toBe(1); expect(list({ store: s }).length).toBe(2);
  retention({ store: s, now: "2026-12-28T00:00:00Z", apply: true });
  expect(list({ store: s }).length).toBe(1);
});
test("intake auth per-surface, closed when unconfigured", () => {
  expect(authorizeIntake("hub", "Bearer t1", { hub: "t1" }).ok).toBe(true);
  expect(authorizeIntake("hub", "Bearer nope", { hub: "t1" }).ok).toBe(false);
  expect(authorizeIntake("hub", "Bearer t1", {}).ok).toBe(false);
  expect(authorizeIntake("other", "Bearer t1", { hub: "t1" }).ok).toBe(false);
});

test("listWithLogs joins aggregate, max count never summed", async () => {
  const { listWithLogs } = await import("../src/errors.js");
  const s = store();
  const rec = report({ surface: "hub", kind: "fetch-fail",
    message: "upstream 500", store: s, now: "2026-12-28T00:00:00Z" });
  const aggregate = { problems: [
    { property: "hub", kind: "fetch-fail", fingerprint: rec.fingerprint,
      count: 10, first: "2026-12-27T00:00:00Z", last: "2026-12-29T00:00:00Z",
      levels: ["error"], sample: "upstream 500" },
    { property: "blog", kind: "slow", fingerprint: "fplogonly",
      count: 4, first: "2026-12-28T00:00:00Z", last: "2026-12-29T00:00:00Z",
      levels: ["warning"], sample: "p95" },
  ] };
  const rows = listWithLogs({ logAggregate: aggregate, store: s });
  expect(rows.length).toBe(2);
  const joined = rows.find((r) => r.fingerprint === rec.fingerprint);
  expect(joined.count).toBe(10);
  expect(joined.sources).toEqual(["errors", "logs"]);
  const logOnly = rows.find((r) => r.fingerprint === "fplogonly");
  expect(logOnly.sources).toEqual(["logs"]);
  expect(logOnly.severity).toBe("warning");
});
