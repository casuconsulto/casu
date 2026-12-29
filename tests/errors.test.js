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
