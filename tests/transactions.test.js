import { test, expect, beforeAll } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

process.env.CASU_TX_STORE = mkdtempSync(join(tmpdir(), "casu-tx-"));
const { open, turn, doAction, close, abort, load, CLOSE_MODULES } = await import("../src/transactions.js");

function repo() {
  const d = mkdtempSync(join(tmpdir(), "casu-tx-repo-"));
  spawnSync("git", ["init", "-q"], { cwd: d });
  spawnSync("git", ["config", "user.email", "t@t"], { cwd: d });
  spawnSync("git", ["config", "user.name", "t"], { cwd: d });
  writeFileSync(join(d, "a.txt"), "one\n");
  spawnSync("git", ["add", "-A"], { cwd: d });
  spawnSync("git", ["commit", "-qm", "init"], { cwd: d });
  return d;
}

test("action without provenance refused", () => {
  const tx = open({ title: "t" });
  expect(() => doAction(tx.id, { command: "true" })).toThrow("provenance");
});

test("action recorded with return, hash, tail", () => {
  const tx = open({ title: "t" });
  const r = doAction(tx.id, { command: "echo hello", provenance: "test" });
  expect(r.exit).toBe(0);
  expect(r.outputSummary).toBe("hello");
  expect(r.outputHash.length).toBe(64);
  expect(load(tx.id).actions.length).toBe(1);
});

test("dangling provenance pointer warns, runs", () => {
  const tx = open({ title: "t" });
  const r = doAction(tx.id, { command: "true", provenance: "specs/nope-missing.md" });
  expect(r.exit).toBe(0);
  expect(r.flags[0].kind).toBe("dangling-provenance");
});

test("turn structured fields", () => {
  const tx = open({ title: "t" });
  turn(tx.id, { ask: "a", decision: "d", action: "x" });
  expect(load(tx.id).turns[0].decision).toBe("d");
});

test("task close commits dirty repo with message", () => {
  const d = repo();
  const tx = open({ title: "t" });
  doAction(tx.id, { command: "echo two >> a.txt", provenance: "test", cwd: d });
  const closed = close(tx.id, { message: "tx commit" });
  expect(closed.state).toBe("closed");
  const log = spawnSync("git", ["log", "--oneline", "-1"], { cwd: d, encoding: "utf8" }).stdout;
  expect(log).toContain("tx commit");
});

test("error-class close failure refuses seal", () => {
  const d = repo();
  const tx = open({ title: "t" });
  doAction(tx.id, { command: "echo two >> a.txt", provenance: "test", cwd: d });
  expect(() => close(tx.id, {})).toThrow("close refused");
  expect(load(tx.id).state).toBe("open");
  abort(tx.id, "test cleanup");
  expect(load(tx.id).state).toBe("aborted");
});

test("close modules dispatch table declares scope/conditions/prerequisites", () => {
  for (const mod of Object.values(CLOSE_MODULES)) {
    expect(mod.scope).toBeTruthy();
    expect(typeof mod.condition).toBe("function");
    expect(typeof mod.prerequisites).toBe("function");
  }
});

test("tx open surfaces conventions for task types, recorded", () => {
  const tx = open({ title: "t", taskTypes: ["deploy"] });
  expect(tx.conventions.surfaced).toBeGreaterThan(0);
  expect(tx.conventions.entry_ids).toContain("prod-direct-default");
  expect(load(tx.id).conventions.matched).toBe(tx.conventions.matched);
});

test("tx open unknown task type fails loud", () => {
  expect(() => open({ title: "t", taskTypes: ["nope"] })).toThrow("unknown task-type");
});

test("autonomous prototype tx recorded, origin kept", () => {
  const tx = open({ kind: "prototype", title: "p", autonomous: true, origin: "concept: test" });
  expect(tx.autonomous).toBe(true);
  expect(load(tx.id).origin).toBe("concept: test");
});

test("property-declared close module runs at close", () => {
  const d = repo();
  writeFileSync(join(d, "tx-modules.json"), JSON.stringify([{ name: "marker", kinds: ["task"], command: "echo ran > marker.txt" }]));
  const tx = open({ title: "t" });
  doAction(tx.id, { command: "true", provenance: "test", cwd: d });
  const closed = close(tx.id, { message: "tx property module" });
  expect(closed.closeResults.some((r) => r.module === "property:marker" && r.result === "ok")).toBe(true);
});

test("path capture infers types and auto-surfaces conventions", () => {
  const tx = open({ title: "panel work", path: "/home/hatch/workspace/casu/src/panel.js" });
  expect(tx.path).toContain("panel.js");
  expect(tx.inferredTypes).toContain("ui");
  expect(tx.conventions.surfaced).toBeGreaterThan(0);
});
