import { test, expect } from "bun:test";
import { orient } from "../src/orient.js";

const state = { doctor: "red", doctor_red_kinds: ["x/y"], tx: "none", tx_open: [] };
const friction = { open: 3, total: 5, reviewDue: 1 };

test("orient: doctor/tx/friction/next actions, inferred types", () => {
  const o = orient({ task: "deploy hub ui", path: "/tmp/hub", state, friction });
  expect(o.doctor).toBe("red");
  expect(o.task_types).toContain("deploy");
  expect(o.task_types).toContain("ui");
  expect(o.friction.open).toBe(3);
  expect(o.kb_pointers.length).toBeGreaterThan(0);
  expect(o.next_actions.join(" ")).toContain("doctor red");
  expect(o.next_actions.join(" ")).toContain("casu tx open");
  expect(o.text).toContain("casu orient: deploy hub ui");
});

test("orient: no signal defaults direction, tx open named", () => {
  const o = orient({ task: "", path: "/tmp", friction,
    state: { doctor: "ok", doctor_red_kinds: [], tx: "open",
      tx_open: [{ id: "tx-1", title: "work" }] } });
  expect(o.task_types).toEqual(["direction"]);
  expect(o.text).toContain("tx: open (1 open: work)");
});
