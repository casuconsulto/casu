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
