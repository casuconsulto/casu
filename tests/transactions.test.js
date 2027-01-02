import { test, expect, beforeAll } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

process.env.CASU_TX_STORE = mkdtempSync(join(tmpdir(), "casu-tx-"));
const { open, turn, doAction, close, abort, load, children, descendants, reconcile, summary, scopeParentFor, CLOSE_MODULES, bypassDebt, snapshotDirectory, diffDirectory, touchScope, refreshScopes, diffRecords, RECORD_SCOPE_KINDS, progress, status, statusOpen, formatStatus, parseSurface, witnessAdd, witnessList, witnessRemove, witnessPoll, witnessRun, formatWitnessPoll, WITNESS_KINDS, suspend, resume, progressRollup, TX_KINDS } = await import("../src/transactions.js");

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
  const deferred = close(a.parent, { summaryPath: join(d, "s.md") });
  expect(deferred.deferred).toBe(true);
  expect(deferred.state).toBe("close-requested");
  expect(deferred.openChildren.map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
  close(a.id, {}); close(b.id, {});
  expect(load(a.parent).state).toBe("closed"); // sealed on last child
  const rec = reconcile(a.parent);
  expect(rec.children.length).toBe(2);
  expect(rec.scopes[d].actions.length).toBe(2);
  expect(rec.scopes[d].overlaps.some((o) => o.file === "a.txt")).toBe(true);
  const closed = load(a.parent); closed.summary = summary(a.parent); closed.reconciliation = reconcile(a.parent);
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
}, 30000);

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

test("witness: results dir 0/5 -> 5/5 emits on change only, restart no duplicates", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-tx-witness-results-"));
  const tx = open({ title: "bake-off", autonomous: true });
  witnessAdd(tx.id, [`dir:${dir}?phase=bake-off&total=5&label=results`]);
  let r = witnessPoll(tx.id); // baseline 0/5
  expect(r.changed.length).toBe(1);
  expect(r.changed[0]).toMatchObject({ phase: "bake-off", done: 0, total: 5, state: "running" });
  r = witnessPoll(tx.id); // unchanged: no event
  expect(r.changed.length).toBe(0);
  expect(r.unchanged).toBe(1);
  expect(formatWitnessPoll(r)).toContain("no change");
  for (let i = 1; i <= 5; i++) {
    writeFileSync(join(dir, `model-${i}.json`), "{}");
    r = witnessPoll(tx.id);
    expect(r.changed.length).toBe(1);
    expect(r.changed[0].done).toBe(i);
    expect(r.changed[0].note).toContain(`+model-${i}.json`);
  }
  expect(r.changed[0].state).toBe("done"); // meter reached total
  expect(status(tx.id).meter).toEqual({ done: 5, total: 5, percent: 100 });
  // restart = fresh poll from persisted snapshot: no duplicate events
  r = witnessPoll(tx.id);
  expect(r.changed.length).toBe(0);
  expect(load(tx.id).progress.length).toBe(6);
  abort(tx.id);
});

test("witness: log matches, json field meter, cmd probe, proc presence", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-tx-witness-mixed-"));
  const log = join(dir, "install.log");
  const report = join(dir, "install-report.json");
  writeFileSync(log, "start\n");
  writeFileSync(report, JSON.stringify({ sections: { whisperx: "ok" } }));
  const tx = open({ title: "install" });
  witnessAdd(tx.id, [
    `log:${log}?phase=install&label=install-log`,
    `json:${report}?phase=install&total=5&field=sections&label=install-report`,
  ], { pattern: "FAILED|ok:" });
  witnessAdd(tx.id, [`cmd:echo ready?phase=probe&pattern=ready`]);
  let r = witnessPoll(tx.id);
  expect(r.changed.length).toBe(3);
  const jsonEvent = r.changed.find((e) => e.note.includes("install-report"));
  expect(jsonEvent.done).toBe(1); // one section key
  writeFileSync(log, "start\nok: qwen3\nFAILED ctc\n");
  writeFileSync(report, JSON.stringify({ sections: { whisperx: "ok", qwen3: "ok", ctc: "failed" } }));
  r = witnessPoll(tx.id);
  expect(r.changed.length).toBe(2); // cmd probe unchanged
  expect(r.changed.find((e) => e.note.includes("install-log")).done).toBe(2);
  expect(r.changed.find((e) => e.note.includes("install-report")).done).toBe(3);
  // proc: match this test process's own runtime name via a marker cmdline
  const tx2 = open({ title: "proc watch" });
  witnessAdd(tx2.id, ["proc:casu-witness-marker-absent?phase=render"]);
  r = witnessPoll(tx2.id);
  expect(r.changed[0].note).toContain("absent");
  abort(tx.id); abort(tx2.id);
});

test("witness validation fails loud; list/remove", () => {
  const tx = open({ title: "t" });
  expect(WITNESS_KINDS).toEqual(["dir", "file", "log", "json", "proc", "cmd"]);
  expect(() => parseSurface("bogus:/tmp")).toThrow("unknown witness surface kind");
  expect(() => parseSurface("dir:")).toThrow("empty target");
  expect(() => parseSurface("log:/tmp/x.log")).toThrow("requires --pattern");
  expect(() => parseSurface("dir:/tmp?total=0")).toThrow("positive integer");
  expect(() => parseSurface("log:/tmp/x?pattern=[")).toThrow("bad witness --pattern");
  expect(() => witnessAdd("tx-unknown", ["dir:/tmp"])).toThrow("unknown transaction");
  expect(() => witnessPoll(tx.id)).toThrow("has no witnesses");
  const { added } = witnessAdd(tx.id, ["file:/tmp/casu-witness-nope?phase=render"]);
  expect(witnessList(tx.id).witnesses.length).toBe(1);
  expect(() => witnessRemove(tx.id, "wit-nope")).toThrow("unknown witness");
  expect(witnessRemove(tx.id, added[0].id).remaining).toBe(0);
  abort(tx.id);
  expect(() => witnessAdd(tx.id, ["dir:/tmp"])).toThrow("aborted");
  expect(() => witnessPoll(tx.id)).toThrow("aborted");
});

test("witness run loop: bounded polls, change counting, no state of its own", async () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-tx-witness-run-"));
  const tx = open({ title: "render" });
  witnessAdd(tx.id, [`dir:${dir}?phase=frames&total=2`]);
  let n = 0;
  const r = await witnessRun(tx.id, { intervalSeconds: 0.001, maxPolls: 3,
    sleep: async () => { n++; if (n === 1) writeFileSync(join(dir, "f1.png"), "x"); } });
  expect(r).toEqual({ tx: tx.id, polls: 3, changes: 2 }); // baseline + 1 file
  await expect(witnessRun(tx.id, { intervalSeconds: 0 })).rejects.toThrow("--interval");
  abort(tx.id);
});

test("nested kinds: slice > feature-set > feature, rank + depth derived", () => {
  expect(TX_KINDS).toContain("feature-set");
  const slice = open({ kind: "slice", title: "s" });
  const fs = open({ kind: "feature-set", title: "fs", parent: slice.id });
  const f = open({ kind: "feature", title: "f", parent: fs.id });
  expect([slice.depth, fs.depth, f.depth]).toEqual([0, 1, 2]);
  expect(f.parentKind).toBe("feature-set");
  expect(f.ancestorKinds).toEqual(["feature-set", "slice"]);
  expect(() => open({ kind: "slice", title: "x", parent: f.id })).toThrow("cannot nest");
  abort(slice.id, "cleanup");
});

test("nested close: feature commits no push, feature-set tests gate, slice digest, defer seals", () => {
  const d = repo();
  const bare = join(mkdtempSync(join(tmpdir(), "casu-tx-bare-")), "remote.git");
  spawnSync("git", ["init", "-q", "--bare", bare]);
  spawnSync("git", ["remote", "add", "origin", bare], { cwd: d });
  spawnSync("git", ["push", "-q", "-u", "origin", "HEAD"], { cwd: d });
  const slice = open({ kind: "slice", title: "slice", path: d });
  const fs = open({ kind: "feature-set", title: "fs", parent: slice.id, path: d });
  const f = open({ kind: "feature", title: "feat", parent: fs.id, path: d });
  doAction(f.id, { command: "echo feat >> a.txt", provenance: "test", cwd: d });
  progress(f.id, { phase: "build", done: 1, total: 2 });
  expect(progressRollup(fs.id)).toMatchObject({ children: 1, open: 1, meter: { done: 1, total: 2 } });
  const deferred = close(slice.id, { digest: "blockers verified" });
  expect(deferred.deferred).toBe(true);
  const closedF = close(f.id, { message: "feat" });
  expect(closedF.state).toBe("closed");
  expect(spawnSync("git", ["status", "--porcelain"], { cwd: d, encoding: "utf8" }).stdout.trim()).toBe("");
  expect(() => close(fs.id, {})).toThrow("tests gate");
  const closedFs = close(fs.id, { testsGreen: true });
  expect(closedFs.closeResults.some((r) => r.module === "tests-gate")).toBe(true);
  expect(load(slice.id).state).toBe("closed"); // deferred seal on last child
  expect(load(slice.id).closeResults.some((r) => r.module === "slice-digest")).toBe(true);
}, 30000);

test("abort cascades with aborted-by-parent", () => {
  const slice = open({ kind: "slice", title: "s" });
  const f = open({ kind: "feature", title: "f", parent: slice.id });
  abort(slice.id, "stop");
  expect(load(f.id).state).toBe("aborted");
  expect(load(f.id).abortedByParent).toBe(slice.id);
  expect(load(f.id).abortReason).toContain("aborted-by-parent");
});

test("suspend/resume cascade, stale-exempt, footprint re-snapshot", () => {
  const d = repo();
  const fs = open({ kind: "feature-set", title: "fs", path: d });
  const f = open({ kind: "feature", title: "f", parent: fs.id, path: d });
  doAction(f.id, { command: "echo one >> a.txt", provenance: "test", cwd: d });
  suspend(fs.id, { reason: "waiting", resumeCondition: "oz says go" });
  expect(load(f.id).state).toBe("suspended");
  const st = status(fs.id, { atMs: Date.now() + 86400000 });
  expect(st.stale).toBe(false);
  expect(st.suspended.resumeCondition).toBe("oz says go");
  expect(() => progress(f.id, { phase: "x" })).toThrow("suspended");
  writeFileSync(join(d, "while-suspended.txt"), "x\n");
  resume(fs.id);
  expect(load(f.id).state).toBe("open");
  const fp = Object.values(load(f.id).footprint)[0];
  expect(fp.dirtyAtResume.join(" ")).toContain("while-suspended.txt");
  expect(load(f.id).touchedFiles).toEqual([]);
  abort(fs.id, "cleanup");
});

test("tx.* conditions fire at one level only", async () => {
  const { CONDITIONS, TX_TYPES } = await import("../src/tx-lifecycle.js");
  const feat = { kind: "feature", depth: 2, parentKind: "feature-set", ancestorKinds: ["feature-set", "slice"], ancestors: ["a", "b"] };
  expect(CONDITIONS["tx.kind"].test({ tx: feat }, { kind: "feature" })).toBe(true);
  expect(CONDITIONS["tx.kind"].test({ tx: feat }, { kind: "feature-set" })).toBe(false);
  expect(CONDITIONS["tx.depth"].test({ tx: feat }, { op: "=", value: 2 })).toBe(true);
  expect(CONDITIONS["tx.parent.kind"].test({ tx: feat }, { kind: "feature-set" })).toBe(true);
  expect(CONDITIONS["tx.children.open"].test({ txChildrenOpen: 0 }, { op: "=", value: 0 })).toBe(true);
  expect(CONDITIONS["tx.ancestors"].test({ tx: feat }, { kind: "slice" })).toBe(true);
  const autoCommit = TX_TYPES.feature.bindings.find((b) => b.id === "feature.close-auto-commit");
  expect(JSON.stringify(autoCommit.conditions)).toContain("tx.kind");
});

test("terminal state overwrites phase in status projection; history retains prior phase", () => {
  const d = repo();
  const sealed = open({ title: "sealed job", path: d });
  progress(sealed.id, { phase: "deploy", state: "running" });
  close(sealed.id, { message: "done" });
  const s = status(sealed.id);
  expect(s.state).toBe("closed");
  expect(s.phase).toBe("closed");
  expect(s.progressState).toBe("closed");
  expect(s.lastPhase).toBe("deploy");
  expect(formatStatus(s)).not.toContain("state=running");
  expect(load(sealed.id).progress.at(-1).phase).toBe("deploy");

  const aborted = open({ title: "aborted job", path: d });
  progress(aborted.id, { phase: "deploy", state: "running" });
  abort(aborted.id, "stop");
  expect(status(aborted.id).phase).toBe("aborted");
  expect(formatStatus(status(aborted.id))).not.toContain("state=running");

  const parked = open({ title: "parked job", path: d });
  progress(parked.id, { phase: "deploy", state: "running" });
  suspend(parked.id, { reason: "waiting", resumeCondition: "oz says go" });
  expect(status(parked.id).phase).toBe("suspended");
  expect(formatStatus(status(parked.id))).not.toContain("state=running");
  resume(parked.id);
  abort(parked.id, "cleanup");
});

test("cli positional tx id parity with --tx; unknown id named, never null", () => {
  const d = repo();
  const tx = open({ title: "parity job", path: d });
  const run = (argv) => spawnSync(process.execPath,
    ["src/casu.js", ...argv],
    { cwd: join(import.meta.dirname, ".."), encoding: "utf8",
      env: { ...process.env, CASU_TX_STORE: process.env.CASU_TX_STORE } });
  for (const sub of ["show", "children", "summary", "status"]) {
    const positional = run(["tx", sub, tx.id, "--json"]);
    expect(positional.status).toBe(0);
    expect(positional.stdout).not.toContain("unknown transaction");
    const flagged = run(["tx", sub, "--tx", tx.id, "--json"]);
    expect(flagged.status).toBe(0);
  }
  const unknown = run(["tx", "show", "tx-nope123", "--json"]);
  expect(unknown.stdout).toContain("unknown transaction tx-nope123");
  const missing = run(["tx", "show", "--json"]);
  expect(missing.stdout).toContain("no id given");
  expect(missing.stdout).not.toContain("unknown transaction null");
  const closed = run(["tx", "close", tx.id, "--message", "parity close", "--json"]);
  expect(closed.status).toBe(0);
  expect(load(tx.id).state).toBe("closed");
});

test("cli large stdout survives a pipe past 64k (no exit truncation)", () => {
  for (let i = 0; i < 900; i++) {
    const id = `tx-seed${String(i).padStart(6, "0")}`;
    writeFileSync(join(process.env.CASU_TX_STORE, id + ".json"),
      JSON.stringify({ id, kind: "task", state: "closed",
        title: `seeded closed transaction number ${i} for stdout volume`,
        path: "/workspace/seed", opened: "2027-01-01T00:00:00.000Z",
        actions: [], turns: [], progress: [] }));
  }
  const r = spawnSync(process.execPath,
    ["src/casu.js", "tx", "list", "--json"],
    { cwd: join(import.meta.dirname, ".."), encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, CASU_TX_STORE: process.env.CASU_TX_STORE } });
  expect(r.status).toBe(0);
  expect(r.stdout.length).toBeGreaterThan(65536);
  const rows = JSON.parse(r.stdout);
  expect(rows.some((t) => t.id === "tx-seed000899")).toBe(true);
});

// ---- spec 1 owner-binding (oz ratified 2027-01-02) ----
const ownerMod = await import("../src/transactions.js");

test("owner: every new tx carries owner {type,id}; census 0 ownerless among new", () => {
  const a = open({ title: "owner default" });
  expect(a.owner.type).toBeTruthy(); expect(a.owner.id).toBeTruthy();
  const b = open({ title: "owner terminal",
    owner: { type: "terminal", id: "sess-1" } });
  expect(load(b.id).owner).toEqual({ type: "terminal", id: "sess-1" });
  const slice = open({ kind: "slice", title: "owner slice" });
  expect(slice.owner).toEqual({ type: "slice", id: slice.id });
  expect(() => open({ title: "bad owner",
    owner: { type: "robot", id: "x" } })).toThrow("owner invalid");
  const census = ownerMod.ownerCensus([load(a.id), load(b.id), load(slice.id)]);
  expect(census.ownerless).toBe(0);
});

test("owner reconcile: dead terminal orphans leaf by evidence; parent inactivity-only", () => {
  const slice = open({ kind: "slice", title: "parent slice" });
  const fs = open({ kind: "feature-set", title: "parent fs", parent: slice.id });
  const landed = open({ kind: "feature", title: "landed feat", parent: fs.id,
    owner: { type: "terminal", id: "sess-dead" } });
  progress(landed.id, { phase: "build", done: 2, total: 2, state: "done" });
  const resumable = open({ title: "resumable task",
    owner: { type: "terminal", id: "sess-dead" } });
  turn(resumable.id, { ask: "a", decision: "d", action: "x" });
  const litter = open({ title: "t",
    owner: { type: "terminal", id: "sess-dead" } });
  const unknown = open({ title: "mystery work with a real title",
    owner: { type: "terminal", id: "sess-dead" } });
  const r = ownerMod.ownerReconcile({ apply: true,
    deadOwners: ["terminal:sess-dead"] });
  expect(load(landed.id).state).toBe("closed");
  expect(load(landed.id).reconcileEvidence.outcome).toBe("closed-landed");
  expect(load(landed.id).reconcileEvidence.evidence.length).toBeGreaterThan(0);
  expect(load(resumable.id).state).toBe("suspended");
  expect(load(resumable.id).reconcileEvidence.outcome)
    .toBe("suspended-resumable");
  expect(load(litter.id).state).toBe("aborted");
  expect(load(litter.id).reconcileEvidence.outcome).toBe("aborted-litter");
  // unknown: marked, never auto-acted
  expect(load(unknown.id).state).toBe("open");
  expect(load(unknown.id).reconcileEvidence.outcome).toBe("orphan-unknown");
  // parents not orphaned by child session death
  expect(load(fs.id).state).toBe("open");
  expect(load(slice.id).state).toBe("open");
  expect(r.counts.orphaned).toBeGreaterThanOrEqual(4);
});

test("owner reconcile: delegate death orphans; pid owner liveness probed", () => {
  const d = open({ title: "delegate work",
    owner: { type: "delegate", id: "job-9" } });
  turn(d.id, { ask: "a" });
  ownerMod.ownerReconcile({ apply: true, deadOwners: ["delegate:job-9"] });
  expect(load(d.id).state).toBe("suspended");
  const deadPid = open({ title: "pid work",
    owner: { type: "terminal", id: "pid:999999" } });
  turn(deadPid.id, { ask: "a" });
  expect(ownerMod.ownerLiveness(load(deadPid.id))).toBe("dead");
  const livePid = open({ title: "live pid work",
    owner: { type: "terminal", id: `pid:${process.pid}` } });
  expect(ownerMod.ownerLiveness(load(livePid.id))).toBe("alive");
});

test("idle-alive past owner threshold shows idle/waiting; suspended exempt", () => {
  const tx = open({ title: "idle task",
    owner: { type: "terminal", id: "sess-live" } });
  const later = Date.now() + 31 * 60 * 1000;
  const st = status(tx.id, { atMs: later });
  expect(st.idle.idle).toBe(true);
  expect(st.idle.severity).toBe("idle");
  expect(st.stale).toBe(true);
  expect(formatStatus(st)).toContain("IDLE/WAITING");
  const esc = status(tx.id, { atMs: Date.now() + 3 * 3600 * 1000 });
  expect(esc.idle.severity).toBe("escalated");
  suspend(tx.id, { reason: "waiting", resumeCondition: "go" });
  const parked = status(tx.id, { atMs: later });
  expect(parked.idle).toBe(null); expect(parked.stale).toBe(false);
  // feature-set threshold is 24h, not 30m
  const fs = open({ kind: "feature-set", title: "fs idle check" });
  expect(status(fs.id, { atMs: later }).idle).toBe(null);
  expect(status(fs.id, { atMs: Date.now() + 25 * 3600 * 1000 }).idle.idle)
    .toBe(true);
});

test("machine heartbeat: stale at 3x declared interval, not running", () => {
  const tx = open({ title: "machine producer",
    owner: { type: "machine", id: "doctor", heartbeatIntervalMs: 60000 } });
  ownerMod.heartbeat(tx.id, { atMs: Date.now() });
  expect(status(tx.id, { atMs: Date.now() + 2 * 60000 }).idle).toBe(null);
  const stale = status(tx.id, { atMs: Date.now() + 4 * 60000 });
  expect(stale.idle.idle).toBe(true); expect(stale.stale).toBe(true);
});

test("session-end bound: evidence reconcile for session tx only", () => {
  const a = open({ title: "session bound work",
    owner: { type: "terminal", id: "sess-end-1" } });
  turn(a.id, { ask: "a" });
  const b = open({ title: "other session work",
    owner: { type: "terminal", id: "sess-end-2" } });
  turn(b.id, { ask: "a" });
  const r = ownerMod.sessionEndBound("sess-end-1", { clean: true });
  expect(r.reconciled.map((x) => x.tx)).toContain(a.id);
  expect(load(a.id).state).toBe("suspended");
  expect(load(b.id).state).toBe("open");
});

test("legacy classification: evidence layers, unknown listed, recent untouched", () => {
  const store = process.env.CASU_TX_STORE;
  const old = new Date(Date.now() - 3 * 86400e3).toISOString();
  const seed = (id, extra) => writeFileSync(join(store, id + ".json"),
    JSON.stringify({ id, kind: "task", state: "open", path: "/workspace/x",
      opened: old, actions: [], turns: [], progress: [], ...extra }));
  seed("tx-legacylanded1", { title: "legacy landed",
    progress: [{ at: old, phase: "done", state: "done", done: 1, total: 1 }] });
  seed("tx-legacyresum1", { title: "legacy resumable",
    turns: [{ at: old, ask: "a" }] });
  seed("tx-legacylitter1", { title: "t" });
  seed("tx-legacyunknown", { title: "legacy mystery real title" });
  seed("tx-legacyrecent1", { title: "t",
    opened: new Date().toISOString() });
  const dry = ownerMod.legacyClassification({});
  const byId = Object.fromEntries(dry.rows.map((r) => [r.tx, r]));
  expect(byId["tx-legacylanded1"].class).toBe("landed");
  expect(byId["tx-legacyresum1"].class).toBe("resumable");
  expect(byId["tx-legacylitter1"].class).toBe("litter");
  expect(byId["tx-legacyunknown"].class).toBe("unknown");
  expect(dry.unknown.map((r) => r.tx)).toContain("tx-legacyunknown");
  expect(load("tx-legacylanded1").state).toBe("open"); // dry: no action
  ownerMod.legacyClassification({ apply: true });
  expect(load("tx-legacylanded1").state).toBe("closed");
  expect(load("tx-legacylanded1").outcome.reason).toContain("landed");
  expect(load("tx-legacyresum1").state).toBe("suspended");
  expect(load("tx-legacyresum1").suspendReason).toContain("legacy-ownerless");
  expect(load("tx-legacylitter1").state).toBe("aborted");
  expect(load("tx-legacyunknown").state).toBe("open"); // never auto-acted
  expect(load("tx-legacyrecent1").state).toBe("open"); // 24h floor
});
