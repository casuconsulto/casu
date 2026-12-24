import { test, expect } from "bun:test";
import { lazinessDebt } from "../src/laziness.js";

test("service without lazy declaration flagged", () => {
  const d = lazinessDebt({ projects: {
    a: { service: "a.service" },
    b: { service: "b.service", lazy: { mode: "on-demand", idle_eviction: "10m" } },
    c: { service: "c.service", lazy: { mode: "always-on" } },
    d: { service: "d.service", lazy: { mode: "always-on", reason: "stateful worker" } },
    e: {},
  }});
  expect(d.undeclared).toEqual(["a"]);
  expect(d.unjustified).toEqual(["c"]);
  expect(d.flags.map((f) => f.kind)).toEqual(
    ["always-on-undeclared", "always-on-unjustified"]);
});

test("empty registry clean", () => {
  expect(lazinessDebt({}).flags).toEqual([]);
  expect(lazinessDebt(null).flags).toEqual([]);
});
