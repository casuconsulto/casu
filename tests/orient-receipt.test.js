import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import {
  resolveSessionId, orientReceiptPath, orientReceiptDone,
  writeOrientReceipt,
} from "../src/orient-receipt.js";
import { CONDITIONS, execPre } from "../src/tx-lifecycle.js";
import { orient } from "../src/orient.js";

const envFor = (dir, extra = {}) => ({
  HOME: dir, CASU_SHELL_ORIENT_SESSION_DIR: join(dir, "sessions"), ...extra,
});

test("orient receipt per session/agent instance, not per day", () => {
  const dir = mkdtempSync(join(tmpdir(), "orient-session-"));
  const env = envFor(dir);
  // session A orients; session B (fresh subagent) does not inherit
  const path = writeOrientReceipt({ sessionId: "agent-a" }, env);
  assert.ok(path);
  assert.equal(orientReceiptDone({ sessionId: "agent-a" }, env), true);
  assert.equal(orientReceiptDone({ sessionId: "agent-b" }, env), false);
  // no session identity = no receipt, even same day
  assert.equal(orientReceiptDone({}, env), false);
  assert.equal(writeOrientReceipt({}, env), null);
  // env resolution: explicit wins over runtime agent-instance id
  assert.equal(resolveSessionId({}, { JARVIS_SESSION_ID: "runtime-1" }),
    "runtime-1");
  assert.equal(resolveSessionId({}, {
    CASU_SHELL_SESSION_ID: "explicit-1", JARVIS_SESSION_ID: "runtime-1",
  }), "explicit-1");
  assert.equal(resolveSessionId({ sessionId: "ctx-1" },
    { CASU_SHELL_SESSION_ID: "explicit-1" }), "ctx-1");
  // hashed filename: traversal in session id stays in receipt dir
  assert.equal(dirname(orientReceiptPath("../../etc/passwd", env)),
    join(dir, "sessions"));
});

test("orient.receipt condition + exec.pre veto by session", () => {
  const dir = mkdtempSync(join(tmpdir(), "orient-veto-"));
  process.env.CASU_SHELL_ORIENT_SESSION_DIR = join(dir, "sessions");
  delete process.env.CASU_SHELL_ORIENT_MARKER;
  writeOrientReceipt({ sessionId: "agent-a" });
  assert.equal(CONDITIONS["orient.receipt"].test({ sessionId: "agent-a" }), true);
  assert.equal(CONDITIONS["orient.receipt"].test({ sessionId: "agent-b" }), false);
  assert.equal(CONDITIONS["orient.not-received"].test({ sessionId: "agent-b" }), true);
  const deny = execPre({ command: "touch x", class: "write",
    stateChanging: true, doctor: "ok", sessionId: "agent-b" });
  assert.equal(deny.decision, "deny");
  assert.equal(deny.binding, "global.orient-receipt");
  assert.match(deny.remedy, /casu orient in this session/);
  const allow = execPre({ command: "touch x", class: "write",
    stateChanging: true, doctor: "ok", sessionId: "agent-a" });
  assert.equal(allow.decision, "allow");
  // reads never vetoed for orient; injection binding fires instead
  const read = execPre({ command: "ls", class: "read",
    stateChanging: false, doctor: "ok", sessionId: "agent-b", trivial: false });
  assert.equal(read.decision, "allow");
  assert.ok(read.firings.some((f) => f.binding === "global.orient-inject" &&
    f.outcome === "ran"));
});

test("casu orient writes receipt only for its session", () => {
  const dir = mkdtempSync(join(tmpdir(), "orient-run-"));
  const env = envFor(dir, { CASU_SHELL_SESSION_ID: "agent-c" });
  const state = { doctor: "ok", doctor_red_kinds: [], tx: "none", tx_open: [] };
  const friction = { open: 0, total: 0, reviewDue: false };
  const out = orient({ task: "", path: dir, state, friction,
    writeReceipt: true, env });
  assert.equal(out.session, "agent-c");
  assert.ok(out.orient_receipt);
  assert.equal(orientReceiptDone({ sessionId: "agent-c" }, env), true);
  assert.equal(orientReceiptDone({ sessionId: "agent-d" }, env), false);
  // library call without writeReceipt writes nothing
  const env2 = envFor(mkdtempSync(join(tmpdir(), "orient-run2-")),
    { CASU_SHELL_SESSION_ID: "agent-e" });
  orient({ task: "", path: dir, state, friction, env: env2 });
  assert.equal(orientReceiptDone({ sessionId: "agent-e" }, env2), false);
});
