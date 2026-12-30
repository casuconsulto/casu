import { test, expect, beforeAll } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

process.env.CASU_TX_STORE = mkdtempSync(join(tmpdir(), "casu-tx-"));
const { open, turn, doAction, close, abort, load, children, descendants, reconcile, summary, scopeParentFor, CLOSE_MODULES, bypassDebt, snapshotDirectory, diffDirectory, touchScope, refreshScopes, diffRecords, RECORD_SCOPE_KINDS, progress, status, statusOpen, formatStatus } = await import("../src/transactions.js");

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

test("directory scope snapshot and diff at close", () => {
  const d = mkdtempSync(join(tmpdir(), "casu-tx-dir-"));
  writeFileSync(join(d, "a.txt"), "one\n");
  const tx = open({ kind: "session", title: "dir" });
  doAction(tx.id, { command: "echo two > b.txt && echo changed > a.txt", provenance: "test", cwd: d });
  const closed = close(tx.id, { summaryPath: join(d, "summaries.md") });
  const diff = closed.scopeDiffs[d];
  expect(diff.added).toContain("b.txt");
  expect(diff.changed).toContain("a.txt");
  expect(closed.footprint[d].kind).toBe("directory");
});

test("session close appends wiki summary", () => {
  const d = mkdtempSync(join(tmpdir(), "casu-tx-sum-"));
  const tx = open({ kind: "session", title: "sumtest" });
  turn(tx.id, { ask: "a", decision: "ship it", action: "x" });
  const closed = close(tx.id, { summaryPath: join(d, "kb", "session-summaries.md") });
  const text = require("node:fs").readFileSync(join(d, "kb", "session-summaries.md"), "utf8");
  expect(text).toContain("sumtest");
  expect(text).toContain("decision: ship it");
});

test("bypass debt flags dirty repo without tx, informational", () => {
  const d = repo();
  writeFileSync(join(d, "dirty.txt"), "x\n");
  const store = mkdtempSync(join(tmpdir(), "casu-tx-empty-"));
  const r = bypassDebt({ roots: [d], store });
  expect(r.flags[0].kind).toBe("tx-bypass-dirty-repo");
  expect(r.flags[0].flagClass).toBe("informational");
  const covered = bypassDebt({ roots: [d], store: process.env.CASU_TX_STORE });
  expect(Array.isArray(covered.bypassed)).toBe(true);
});

test("shared scope: common parent auto-created and reused", () => {
  const d = repo();
  const a = open({ title: "lane a", sharedScope: d });
  const b = open({ title: "lane b", sharedScope: d });
  expect(a.parent).toBeTruthy();
  expect(b.parent).toBe(a.parent);
  expect(scopeParentFor(d).id).toBe(a.parent);
  expect(children(a.parent).map((t) => t.id).sort()).toEqual([a.id, b.id].sort());
  abort(a.id, "cleanup"); abort(b.id, "cleanup"); abort(a.parent, "cleanup");
});

test("shared scope: parent close refuses open children, summary includes children", () => {
  const d = mkdtempSync(join(tmpdir(), "casu-tx-shared-"));
  writeFileSync(join(d, "a.txt"), "one\n");
  const a = open({ title: "lane a", sharedScope: d });
  const b = open({ title: "lane b", sharedScope: d });
  turn(a.id, { ask: "x", decision: "a decided", action: "y" });
  doAction(a.id, { command: "echo a > a.txt", provenance: "test", cwd: d });
  doAction(b.id, { command: "echo b > a.txt && echo b > b.txt", provenance: "test", cwd: d });
  expect(() => close(a.parent, { summaryPath: join(d, "s.md") })).toThrow("open subtransaction");
  close(a.id, {}); close(b.id, {});
  const rec = reconcile(a.parent);
  expect(rec.children.length).toBe(2);
  expect(rec.scopes[d].actions.length).toBe(2);
  expect(rec.scopes[d].overlaps.some((o) => o.file === "a.txt")).toBe(true);
  const closed = close(a.parent, { summaryPath: join(d, "s.md") });
  expect(closed.summary.children.length).toBe(2);
  expect(closed.summary.totals.actions).toBe(2);
  expect(closed.reconciliation.children.length).toBe(2);
  const text = require("node:fs").readFileSync(join(d, "s.md"), "utf8");
  expect(text).toContain("lane a");
  expect(text).toContain("child decision");
  expect(summary(a.parent).totals.transactions).toBe(3);
  expect(descendants(a.parent).length).toBe(2);
});

test("shared scope: child commit defers while sibling open, parent commits union", () => {
  const d = repo();
  const a = open({ title: "lane a", sharedScope: d });
  const b = open({ title: "lane b", sharedScope: d });
  doAction(a.id, { command: "echo a >> a.txt", provenance: "test", cwd: d });
  doAction(b.id, { command: "echo b > b.txt", provenance: "test", cwd: d });
  const closedA = close(a.id, { message: "should defer" });
  expect(closedA.closeResults.some((r) => JSON.stringify(r).includes("deferred-shared-scope"))).toBe(true);
  let log = spawnSync("git", ["log", "--oneline", "-1"], { cwd: d, encoding: "utf8" }).stdout;
  expect(log).toContain("init");
  close(b.id, { message: "b close" });
  const dir = mkdtempSync(join(tmpdir(), "casu-tx-shared-sum-"));
  const closedParent = close(a.parent, { message: "shared union", summaryPath: join(dir, "s.md") });
  expect(closedParent.state).toBe("closed");
  const status = spawnSync("git", ["status", "--porcelain"], { cwd: d, encoding: "utf8" }).stdout.trim();
  expect(status).toBe("");
  log = spawnSync("git", ["log", "--oneline", "-2"], { cwd: d, encoding: "utf8" }).stdout;
  expect(log).toContain("shared union");
});

test("open under closed parent fails loud", () => {
  const p = open({ kind: "session", title: "p" });
  const dir = mkdtempSync(join(tmpdir(), "casu-tx-closed-parent-"));
  close(p.id, { summaryPath: join(dir, "s.md") });
  expect(() => open({ title: "orphan", parent: p.id })).toThrow("is closed");
});

test("record scope kinds: touch snapshot, refresh diffs side effects", async () => {
  expect(RECORD_SCOPE_KINDS).toEqual(["service", "registry", "queue", "calendar"]);
  const tx = open({ title: "scopes" });
  let state = { a: { v: 1 }, b: { v: 2 } };
  const provider = async () => state;
  for (const kind of RECORD_SCOPE_KINDS) {
    const r = await touchScope(tx.id, kind, "all", { provider });
    expect(r.count).toBe(2);
  }
  state = { a: { v: 9 }, c: { v: 3 } };
  const diffs = await refreshScopes(tx.id, { provider });
  for (const kind of RECORD_SCOPE_KINDS)
    expect(diffs[`${kind}:all`]).toEqual({ added: ["c"], removed: ["b"], changed: ["a"] });
  const closed = close(tx.id, {});
  expect(closed.scopeDiffs["queue:all"].changed).toEqual(["a"]);
  await expect(touchScope(tx.id, "bogus")).rejects.toThrow("unknown record scope kind");
  expect(diffRecords({ x: "1" }, { x: "1" })).toEqual({ added: [], removed: [], changed: [] });
});

test("queue scope provider reads local store", async () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-tx-queue-"));
  const store = join(dir, "queue.json");
  writeFileSync(store, JSON.stringify([{ id: "q-1", title: "t", state: "open" }]));
  const tx = open({ title: "q" });
  const r = await touchScope(tx.id, "queue", "all", { queueStore: store });
  expect(r.count).toBe(1);
  writeFileSync(store, JSON.stringify([{ id: "q-1", title: "t", state: "done" }, { id: "q-2", title: "u", state: "open" }]));
  const diffs = await refreshScopes(tx.id, { queueStore: store });
  expect(diffs["queue:all"]).toEqual({ added: ["q-2"], removed: [], changed: ["q-1"] });
  abort(tx.id, "test");
});

test("progress events + status meter, problems, next", () => {
  const tx = open({ title: "delegate job", autonomous: true });
  progress(tx.id, { phase: "install", done: 2, total: 5, note: "whisperx in", next: "qwen3" });
  progress(tx.id, { phase: "install", done: 2, total: 5, state: "failed", note: "ctc failed both routes" });
  const s = status(tx.id);
  expect(s.phase).toBe("install");
  expect(s.meter).toEqual({ done: 2, total: 5, percent: 40 });
  expect(s.progressState).toBe("failed");
  expect(s.problems.length).toBe(1);
  expect(s.problems[0].note).toContain("ctc");
  expect(s.next).toBe("qwen3");
  expect(s.events).toBe(2);
  expect(s.stale).toBe(false);
  expect(formatStatus(s)).toContain("2/5 (40%)");
  expect(formatStatus(s)).toContain("failed: [install] ctc failed both routes");
  abort(tx.id, "test done");
});

test("progress validation fails loud", () => {
  const tx = open({ title: "t" });
  expect(() => progress(tx.id, {})).toThrow("--phase");
  expect(() => progress(tx.id, { phase: "x", state: "nope" })).toThrow("unknown progress state");
  expect(() => progress(tx.id, { phase: "x", done: 6, total: 5 })).toThrow("exceeds");
  expect(() => progress("tx-unknown", { phase: "x" })).toThrow("unknown transaction");
  abort(tx.id);
  expect(() => progress(tx.id, { phase: "x" })).toThrow("aborted");
});

test("status staleness by last progress event age; status --open lists open only", () => {
  const tx = open({ title: "quiet job" });
  progress(tx.id, { phase: "render" });
  const later = Date.now() + 31 * 60 * 1000;
  expect(status(tx.id, { atMs: later }).stale).toBe(true);
  expect(status(tx.id, { atMs: later, staleAfterSeconds: 3600 }).stale).toBe(false);
  expect(formatStatus(status(tx.id, { atMs: later }))).toContain("STALE");
  expect(statusOpen().some((r) => r.id === tx.id)).toBe(true);
  abort(tx.id);
  expect(statusOpen().some((r) => r.id === tx.id)).toBe(false);
});
