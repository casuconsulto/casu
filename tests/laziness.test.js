import { test, expect } from "bun:test";
import { lazinessDebt } from "../src/laziness.js";

test("service without lazy declaration flagged", () => {
  const d = lazinessDebt({ projects: {
    a: { service: "a.service" },
    b: { service: "b.service", lazy: { mode: "lazy-module", idle_eviction: "10m" } },
    c: { service: "c.service", lazy: { mode: "always-on" } },
    d: { service: "d.service", lazy: { mode: "always-on", reason: "stateful worker" } },
    e: {},
    f: { service: "f.service", lazy: { mode: "resident" } },
  }});
  expect(d.undeclared).toEqual(["a"]);
  expect(d.unjustified).toEqual(["c"]);
  expect(d.invalid).toEqual(["f"]);
  expect(d.flags.map((f) => f.kind)).toEqual(
    ["always-on-undeclared", "always-on-unjustified",
     "always-on-invalid-mode"]);
});

test("empty registry clean", () => {
  expect(lazinessDebt({}).flags).toEqual([]);
  expect(lazinessDebt(null).flags).toEqual([]);
});
