import { test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { flowsRun, flowsClientConfig, validateDefine, flowsDoctorFindings } from "../src/flows.js";

// contract test crosses the real seam: actual wake-trigger
// scheduler server, real field names both sides.
const { Scheduler } = await import(
  "../../wake-trigger/task-flows/scheduler.mjs");
const { createHandler } = await import(
  "../../wake-trigger/task-flows/server.mjs");

let server, base, env;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "flows-"));

beforeAll(() => {
  const sched = new Scheduler({ storePath: path.join(tmp, "store.json") });
  server = Bun.serve({ hostname: "127.0.0.1", port: 0,
    fetch: createHandler(sched, "test-token") });
  base = `http://127.0.0.1:${server.port}/task-flows`;
  env = { TASK_FLOWS_URL: base, TASK_FLOWS_TOKEN: "test-token",
    TASK_FLOWS_CONFIG_FILE: "/nonexistent/task-flows.json",
    TASK_FLOWS_TOKEN_FILE: "/nonexistent/token" };
});
afterAll(() => server.stop(true));

const run = (arg, args = []) =>
  flowsRun({ arg, args: ["flows", arg, ...args] }, { env });

test("empty scheduler is empty, not unavailable", async () => {
  const r = await run("list");
  expect(r.ok).toBe(true);
  expect(r.state).toBe("empty");
  expect(r.units).toEqual([]);
  expect(r.source.url).toBe(base);
  expect(r.freshness.scheduler_at).toBeTruthy();
});

test("define valid units, list shows edges/caps/blocked/lease-ack", async () => {
  const upFile = path.join(tmp, "backup.json");
  fs.writeFileSync(upFile, JSON.stringify({
    name: "chat-backup", schedule: { kind: "daily", time: "05:27" },
    outputs: { "backup.manifest@1": { type: "string" } },
    retry: { attempts: 2, backoff_secs: 600, on: ["transient"] },
    expected_duration_secs: 900 }));
  const d1 = await run("define", ["--file", upFile]);
  expect(d1.ok).toBe(true);
  const d2 = await run("define", ["--name", "wiki-scan",
    "--depends-on", "chat-backup:backup.manifest@1",
    "--needs", "agent-judgment"]);
  expect(d2.ok).toBe(true);
  const r = await run("list");
  // backup due event queued with no advertiser = partial, named
  expect(r.state).toBe("partial");
  const scan = r.units.find(u => u.name === "wiki-scan");
  expect(scan.edges[0].unit).toBe("chat-backup");
  expect(scan.edges[0].requires).toEqual(["backup.manifest@1"]);
  expect(scan.capabilities.required).toContain("agent-judgment");
  expect(scan.blocked.length).toBeGreaterThan(0);
  expect(scan.escalation_due).toBeTruthy();
  const backup = r.units.find(u => u.name === "chat-backup");
  expect(backup.capabilities.advertised_outputs["backup.manifest@1"])
    .toBeTruthy();
  expect(backup.retry.attempts).toBe(2);
  expect(Array.isArray(backup.lease_ack)).toBe(true);
});

test("show drill-down: declaration, state, settlements, events", async () => {
  const r = await run("show", ["chat-backup"]);
  expect(r.ok).toBe(true);
  expect(r.unit.name).toBe("chat-backup");
  expect(Array.isArray(r.settlements)).toBe(true);
  expect(Array.isArray(r.events)).toBe(true);
  const missing = await run("show", ["nope"]);
  expect(missing.ok).toBe(false);
  expect(missing.state).toBe("empty");
});

test("define invalid rejected naming why: shell, cycle, cap mismatch", async () => {
  const shellFile = path.join(tmp, "shell.json");
  fs.writeFileSync(shellFile, JSON.stringify(
    { name: "evil", command: ["rm", "-rf", "/"] }));
  const shell = await run("define", ["--file", shellFile]);
  expect(shell.ok).toBe(false);
  expect(shell.error).toContain("command");
  const cyc = await run("define", ["--name", "chat-backup",
    "--depends-on", "wiki-scan"]);
  expect(cyc.ok).toBe(false);
  expect(cyc.error.toLowerCase()).toContain("cycle");
  const cap = await run("define", ["--name", "needy",
    "--depends-on", "chat-backup:backup.nope@9"]);
  expect(cap.ok).toBe(false);
  expect(cap.error).toContain("backup.nope@9");
});

test("unavailable is not empty: unreachable and unconfigured", async () => {
  const down = await flowsRun({ arg: "list", args: ["flows", "list"] },
    { env: { ...env, TASK_FLOWS_URL: "http://127.0.0.1:1/task-flows" } });
  expect(down.ok).toBe(false);
  expect(down.state).toBe("unavailable");
  const bare = await flowsRun({ arg: "list", args: ["flows", "list"] },
    { env: { TASK_FLOWS_CONFIG_FILE: "/nonexistent/x.json",
      TASK_FLOWS_TOKEN_FILE: "/nonexistent/token" } });
  expect(bare.state).toBe("unavailable");
  expect(bare.error).toContain("unconfigured");
});

test("config resolution: env, json file, token file, token never in output", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flows-cfg-"));
  const jsonFile = path.join(dir, "task-flows.json");
  const tokenFile = path.join(dir, "TASK_FLOWS_TOKEN");
  fs.writeFileSync(tokenFile, "file-token\n");
  const fromToken = flowsClientConfig({
    TASK_FLOWS_CONFIG_FILE: jsonFile, TASK_FLOWS_TOKEN_FILE: tokenFile });
  expect(fromToken.url).toBe("https://api.casuconsulto.click/task-flows");
  fs.writeFileSync(jsonFile, JSON.stringify(
    { url: "http://x/task-flows/", token: "json-token" }));
  const fromJson = flowsClientConfig({
    TASK_FLOWS_CONFIG_FILE: jsonFile, TASK_FLOWS_TOKEN_FILE: tokenFile });
  expect(fromJson.url).toBe("http://x/task-flows");
  const r = await run("list");
  expect(JSON.stringify(r)).not.toContain("test-token");
});

test("validateDefine: self-dependency and cap format", () => {
  expect(validateDefine({ name: "a", depends_on: ["a"] }))
    .toContain("self-dependency");
  expect(validateDefine({ name: "a",
    depends_on: [{ unit: "b", requires: ["nocap"] }] }))
    .toContain("name@version");
  expect(validateDefine({ name: "a" })).toBeNull();
});

test("doctor findings: wedged, blocked, unacked, stale", () => {
  const now = Date.parse("2027-01-02T00:00:00Z");
  const iso = (t) => new Date(t).toISOString();
  const f = flowsDoctorFindings({ at: iso(now),
    next_deadline: iso(now + 60000),
    progress: { ticks: 3, last_tick_at: iso(now - 600000) },
    units: [{ name: "scan", enabled: true,
      blocked: [{ unit: "backup", reason: "rejected", deadline_secs: 86400 }],
      blocked_since: iso(now - 90000000) }],
    events: [{ id: "e1", unit: "scan", status: "queued",
      created_at: iso(now - 7200000) }],
    subscribers: [{ id: "vm", last_seen: iso(now - 3600000) }] },
    { nowMs: now }).map(x => x.check);
  expect(f).toContain("scheduler-wedged");
  expect(f).toContain("blocked-past-deadline");
  expect(f).toContain("unacked-events-aging");
  expect(f).toContain("subscriber-stale");
  expect(flowsDoctorFindings({ ok: false, error: "down" })[0].check)
    .toBe("scheduler-unavailable");
});
