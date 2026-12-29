import { test, expect } from "bun:test";
import { checkSource, classify } from "../src/doctor-ast.js";

test("empty catch flagged, handled catch not", () => {
  expect(checkSource("x.js", "try{a()}catch(e){}").length).toBe(1);
  expect(checkSource("x.js", "try{a()}catch(e){log(e)}").length).toBe(0);
  expect(checkSource("x.js", "try{a()}catch(e){/* best effort */}")[0].kind).toBe("empty-catch");
});

test("switch over kind flagged, closed-set annotated informational", () => {
  const f = checkSource("x.js", 'switch(a.kind){case "x":break;default:break}');
  expect(f.length).toBe(1);
  expect(f[0].flagClass).toBe("warning");
  const a = checkSource("x.js", '// closed-set: lifecycle\nswitch(a.kind){case "x":break}');
  expect(a[0].flagClass).toBe("informational");
  expect(checkSource("x.js", "switch(n){case 1:break}").length).toBe(0);
});

test("baseline classify legacy vs new", () => {
  const f = checkSource("x.js", "try{a()}catch(e){}");
  const base = [{ repo: "casu", file: "x.js", kind: f[0].kind, hash: f[0].hash, first_seen: "2026-12-28" }];
  expect(classify(f, base)[0].state).toBe("legacy");
  expect(classify(f, [])[0].state).toBe("new");
});

import { doctorAstDebt, businessDaysBetween, loadBaselineFile } from "../src/doctor-ast.js";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("business days skip weekends", () => {
  expect(businessDaysBetween("2026-12-28", "2026-12-28")).toBe(0); // mon
  expect(businessDaysBetween("2026-12-28", "2027-01-04")).toBe(5); // mon->mon
});

test("doctor nag: legacy counted, new named warning, nag_start recorded, no block in week", () => {
  const root = mkdtempSync(join(tmpdir(), "ast-"));
  writeFileSync(join(root, "a.js"), "try{a()}catch(e){}\ntry{b()}catch(e){}");
  const base = join(root, "baseline.json");
  const first = doctorAstDebt({ root, baselinePath: base, today: "2026-12-28" });
  expect(loadBaselineFile(base).meta.nag_start).toBe("2026-12-28");
  expect(first.new).toBe(2);
  expect(first.blocking).toBe(false);
  expect(first.flags.every((f) => f.flagClass === "warning")).toBe(true);
  expect(first.flags[0].detail).toContain("a.js:");
  // after one business week new findings turn error-class
  const later = doctorAstDebt({ root, baselinePath: base, today: "2027-01-05" });
  expect(later.blocking).toBe(true);
  expect(later.flags.every((f) => f.flagClass === "error")).toBe(true);
  // baseline entries -> legacy aggregated counted flag
  const entries = JSON.parse(readFileSync(base, "utf8"));
  entries.entries = [{ repo: "casu", file: "a.js", kind: "empty-catch", hash: "x", first_seen: "2026-12-28" }];
  writeFileSync(base, JSON.stringify(entries));
  const mixed = doctorAstDebt({ root, baselinePath: base, today: "2026-12-29" });
  expect(mixed.legacy + mixed.new).toBe(2);
});

import { checkPythonSource, checkGoSource, checkGoSources, checkPythonSources } from "../src/doctor-ast.js";

test("python empty-except flagged, handled except not", () => {
  expect(checkPythonSource("x.py", "try:\n a()\nexcept Exception:\n pass\n")[0].kind).toBe("empty-except");
  expect(checkPythonSource("x.py", "try:\n a()\nexcept Exception:\n log(e)\n").length).toBe(0);
  expect(checkPythonSource("x.py", "try:\n a()\nexcept Exception:\n ...\n").length).toBe(0);
});

test("python match over kind flagged, closed-set informational, numeric match not", () => {
  const f = checkPythonSource("y.py", 'match a.kind:\n case "x": pass\n case _: pass\n');
  expect(f.length).toBe(1);
  expect(f[0].kind).toBe("match-over-kind");
  expect(f[0].flagClass).toBe("warning");
  expect(checkPythonSource("z.py", '# closed-set: lifecycle\nmatch a.type:\n case "x": pass\n')[0].flagClass).toBe("informational");
  expect(checkPythonSource("n.py", "match n:\n case 1: pass\n").length).toBe(0);
});

test("python batch + unparsed named, never silent", () => {
  const f = checkPythonSources([
    { file: "a.py", text: "try:\n a()\nexcept:\n pass\n" },
    { file: "b.py", text: "def broken(:\n" }], "sample-repo");
  expect(f.map((x) => x.kind).sort()).toEqual(["empty-except", "python-unparsed"]);
  expect(f.every((x) => x.repo === "sample-repo")).toBe(true);
});

test("go adapter: empty-block + switch-over-kind, closed-set informational", () => {
  const src = `package a
func f(x S) {
  if x.Kind == "a" {}
  switch x.Kind {
  case "a":
    g()
  case "b":
    g()
  }
  // closed-set: wire enum, adjudicated
  switch x.Type {
  case "c":
    g()
  }
  switch y {
  case "d":
    g()
  }
}`;
  const f = checkGoSource("a.go", src, "sample");
  const kinds = f.map((x) => `${x.kind}:${x.flagClass}`);
  expect(kinds).toContain("empty-block:warning");
  expect(kinds).toContain("switch-over-kind:warning");
  expect(kinds).toContain("switch-over-kind:informational");
  expect(f.filter((x) => x.kind === "switch-over-kind").length).toBe(2);
  expect(checkGoSources([], "sample")).toEqual([]);
  const bad = checkGoSource("bad.go", "package a func {", "sample");
  expect(bad[0].kind).toBe("go-unparsed");
});
