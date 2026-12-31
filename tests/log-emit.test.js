// polybius log viewer slice C: emit identity, argv scrub,
// shell auto-log counted-drop. bun test tests/log-emit.test.js
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleEmit, scrubArgv, buildEmitEvent, _resetEmitRate }
  from "../src/log-emit.js";
import { shouldAutoLog, buildShellExecEvent, autoLogEvent, logWrite,
  drainShellLog } from "../src/shell-log.js";
import { query } from "../src/logs.js";
import { ACTIONS, GLOBAL_BINDINGS, resolveBindings, execPre }
  from "../src/tx-lifecycle.js";

const tmp = () => mkdtempSync(join(tmpdir(), "casu-emit-"));
const idp = (claims) => async () => ({ ok: true,
  json: async () => claims });
const PRINCIPAL = { sub: "principal-tacitus", name: "tacitus",
  scopes: ["logs:emit"], roles: [] };

test("emit stamps identity from credential, spoofed body agent ignored", async () => {
  _resetEmitRate();
  const store = join(tmp(), "logs.db");
  const out = await handleEmit({ authHeader: "Bearer whatever",
    body: { property: "paste", kind: "agent.proof", msg: "verified live",
      tx: "tx-abc", fields: { agent: "evil-spoof", principal: "oz" } },
    store, fetchImpl: idp(PRINCIPAL) });
  expect(out.status).toBe(200);
  expect(out.body.agent).toBe("principal-tacitus");
  expect(out.body.spoofed_identity_fields_ignored).toContain("agent");
  const rows = query({ property: "paste", store });
  expect(rows.length).toBe(1);
  expect(rows[0].fields.agent).toBe("principal-tacitus");
  expect(rows[0].fields.tx).toBe("tx-abc");
  expect(JSON.stringify(rows[0])).not.toContain("evil-spoof");
});

test("emit fail-closed: no scope 403, bad credential 401, idp down 503", async () => {
  _resetEmitRate();
  const store = join(tmp(), "logs.db");
  const body = { property: "casu", kind: "agent.note", msg: "x" };
  expect((await handleEmit({ authHeader: "Bearer t", body, store,
    fetchImpl: idp({ sub: "p1", scopes: ["logs:read"] }) })).status).toBe(403);
  expect((await handleEmit({ authHeader: "", body, store,
    fetchImpl: idp(PRINCIPAL) })).status).toBe(401);
  expect((await handleEmit({ authHeader: "Bearer t", body, store,
    fetchImpl: async () => { throw new Error("down"); } })).status).toBe(503);
  expect(query({ property: "casu", store }).length).toBe(0);
});

test("emit vocabulary: defaults, terminal warning floor, closed shell kinds", () => {
  const p = { id: "principal-tacitus" };
  expect(buildEmitEvent({ property: "casu", kind: "agent.blocked", msg: "m" }, p)
    .event.level).toBe("warning");
  expect(buildEmitEvent({ property: "casu", kind: "agent.custom", msg: "m" }, p)
    .event.level).toBe("info");
  expect(() => buildEmitEvent({ property: "casu",
    kind: "progress.terminal", msg: "m", level: "info" }, p)).toThrow(/warning/);
  expect(() => buildEmitEvent({ property: "casu",
    kind: "shell.invented", msg: "m" }, p)).toThrow(/unknown emit kind/);
  expect(() => buildEmitEvent({ property: "casu",
    kind: "estate.load", msg: "m" }, p)).toThrow(/vocabulary/);
  expect(() => buildEmitEvent({ property: "casu", kind: "agent.note",
    msg: "m", level: "debug" }, p)).toThrow(/debug/);
});

test("argv scrub canary: secret flag, url userinfo, env, bearer, header", () => {
  const canary = "CANARY-TOKEN-12345";
  for (const cmd of [
    `curl --token ${canary} https://x`,
    `curl --token=${canary} https://x`,
    `git clone https://user:${canary}@github.com/x/y`,
    `API_KEY=${canary} run thing`,
    `curl -H "Authorization: Bearer ${canary}" https://x`,
    `deploy -p ${canary} now`,
  ]) {
    const scrubbed = scrubArgv(cmd);
    expect(scrubbed).not.toContain(canary);
    expect(scrubbed).toContain("[redacted]");
  }
  expect(scrubArgv("git push origin main")).toBe("git push origin main");
});

test("shell gate: read success none, write + nonzero log, suppress guard", () => {
  expect(shouldAutoLog({ class: "read", exit: 0 }).log).toBe(false);
  expect(shouldAutoLog({ class: "write", exit: 0 }).log).toBe(true);
  expect(shouldAutoLog({ class: "read", exit: 2 }).log).toBe(true);
  expect(shouldAutoLog({ class: "write", exit: 0,
    suppress_auto_log: true }).log).toBe(false);
});

test("shell.exec event: scrubbed, credential omitted, redaction fail-closed", () => {
  const ev = buildShellExecEvent({ class: "deploy", exit: 0,
    command: "deploy --token CANARY-TOKEN-12345", cwd: "/home/x/workspace/casu",
    tx: { id: "tx-1" }, duration_ms: 42 });
  expect(JSON.stringify(ev)).not.toContain("CANARY-TOKEN-12345");
  expect(ev.fields.tx).toBe("tx-1");
  expect(ev.fields.duration_ms).toBe(42);
  const cred = buildShellExecEvent({ class: "write", exit: 0,
    command: "casu vault pull secret" });
  expect(cred.fields.command).toBeUndefined();
  expect(cred.fields.command_omitted).toBe("credential-class");
  const failed = buildShellExecEvent({ class: "write", exit: 0,
    command: "touch x", _scrub: () => { throw new Error("boom"); } });
  expect(failed.fields.command).toBeUndefined();
  expect(failed.fields.redaction_failed).toBe(true);
  expect(failed.level).toBe("warning");
  const rmFail = buildShellExecEvent({ class: "rm", exit: 1, command: "rm x" });
  expect(rmFail.level).toBe("error");
});

test("counted-drop: ingest down drops counted, summary on next success", async () => {
  const env = { CASU_SHELL_LOG_STATE: join(tmp(), "state.json"),
    CASU_LOGS_EMIT_TOKEN: "t" };
  const sent = [];
  let down = true;
  const emitImpl = async (ev) => down
    ? { sent: false, dropped: true, error: "unreachable" }
    : (sent.push(ev), { sent: true, ids: [sent.length] });
  const ev = () => buildShellExecEvent({ class: "write", exit: 0,
    command: "touch a" });
  const r1 = await autoLogEvent(ev(), { env, emitImpl });
  expect(r1.dropped).toBe(true);
  expect(r1.dropped_total).toBe(1);
  down = false;
  const r2 = await autoLogEvent(
    buildShellExecEvent({ class: "write", exit: 0, command: "touch b" }),
    { env, emitImpl });
  expect(r2.logged).toBe(true);
  expect(r2.dropped_summary).toBe(1);
  expect(sent.map((e) => e.kind)).toEqual(["shell.exec", "shell.log_dropped"]);
  expect(sent[1].fields.dropped).toBe(1);
});

test("exactly one + coalesce repeats inside window", async () => {
  const env = { CASU_SHELL_LOG_STATE: join(tmp(), "state.json"),
    CASU_LOGS_EMIT_TOKEN: "t" };
  const sent = [];
  const emitImpl = async (ev) => (sent.push(ev), { sent: true, ids: [1] });
  const ctx = { class: "read", exit: 1, command: "grep x missing" };
  const a = await logWrite({ ...ctx, actionParams: { template: "shell.exec" } },
    { env, emitImpl, await: true });
  expect(a.logged).toBe(true);
  const b = await logWrite({ ...ctx, actionParams: { template: "shell.exec" } },
    { env, emitImpl, await: true });
  expect(b.coalesced).toBe(true);
  expect(sent.length).toBe(1);
  const read = logWrite({ class: "read", exit: 0, command: "ls",
    actionParams: { template: "shell.exec" } }, { env, emitImpl });
  expect(read.logWrite).toBe("skipped");
});

test("system bindings non-loosenable, log.write core action exists", () => {
  expect(ACTIONS["log.write"].namespace).toBe("core");
  for (const id of ["global.shell-log-exec", "global.shell-log-tx-open",
      "global.shell-log-tx-sealed", "global.shell-log-tx-abort"]) {
    expect(GLOBAL_BINDINGS.some((b) => b.id === id && b.nonLoosenable)).toBe(true);
    expect(() => resolveBindings({ instance: [{ remove: id }] }))
      .toThrow(/non-loosenable/);
  }
});

test("execPre refusal emits shell.refused counted, decision unchanged", async () => {
  const state = join(tmp(), "state.json");
  const prev = { ...process.env };
  process.env.CASU_SHELL_LOG_STATE = state;
  process.env.CASU_LOGS_EMIT_TOKEN = "t";
  process.env.CASU_LOGS_URL = "http://127.0.0.1:1/casu";
  try {
    const out = execPre({ command: "git push", class: "git-push",
      stateChanging: true, doctor: "ok", txState: null,
      orientReceipt: true });
    expect(out.allow).toBe(false);
    await drainShellLog();
    const { readFileSync } = await import("node:fs");
    expect(JSON.parse(readFileSync(state, "utf8")).dropped).toBe(1);
  } finally {
    for (const k of ["CASU_SHELL_LOG_STATE", "CASU_LOGS_EMIT_TOKEN", "CASU_LOGS_URL"])
      prev[k] === undefined ? delete process.env[k] : process.env[k] = prev[k];
  }
});
