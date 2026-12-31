import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.CASU_PROGRESS_STORE = join(mkdtempSync(join(tmpdir(), "prog-")), "progress.json");
const { report, list, show, prune, progressDebt, aggregate,
  pushCentral, centralConfig } = await import("../src/progress.js");
const { renderComponent, buildComponent } = await import("../src/components.js");
const { PANEL_SECTIONS } = await import("../src/panel.js");

test("report/list roundtrip, percent, terminal, stale; test rows excluded by default", () => {
  report({ id: "a", owner: "test", label: "job a", done: 3, total: 10 });
  report({ id: "b", owner: "test", label: "job b", done: 10, total: 10, terminal: "done" });
  expect(list().length).toBe(0);
  const rows = list({ includeTest: true });
  expect(rows[0].id).toBe("a"); expect(rows[0].percent).toBe(30);
  expect(rows[0].test).toBe(true); expect(rows[0].class).toBe("agent");
  expect(rows[1].terminal).toBe("done");
  expect(list({ includeTest: true, now: Date.now() + 60 * 60 * 1000 })[0].stale).toBe(true);
  expect(() => report({ id: "x", owner: "t", label: "x", done: 11, total: 10 })).toThrow();
});

test("v2: class/phase/note, filters, show, unknown fields fail loud", () => {
  report({ id: "m1", owner: "doctor", label: "doctor core", class: "machine",
    phase: "running", note: "battery", done: 0, total: 1 });
  report({ id: "g1", owner: "agent-x", label: "build x", class: "agent",
    phase: "tests", done: 2, total: 5 });
  expect(list({ class: "machine" }).map((r) => r.id)).toEqual(["m1"]);
  expect(list({ active: true }).length).toBe(2);
  expect(show("g1").phase).toBe("tests");
  expect(show("g1").age_seconds).toBeLessThan(5);
  expect(() => show("nope")).toThrow();
  expect(() => report({ id: "z", owner: "o", label: "l", bogus: 1 })).toThrow(/unknown field/);
  expect(() => report({ id: "z", owner: "o", label: "l", class: "robot" })).toThrow(/class unknown/);
  expect(() => list({ class: "robot" })).toThrow(/class unknown/);
  // machine stale threshold is tighter than agent
  const later = Date.now() + 5 * 60 * 1000;
  expect(list({ class: "machine", now: later })[0].stale).toBe(true);
  expect(list({ class: "agent", now: later })[0].stale).toBe(false);
  expect(list({ stale: true, now: later }).map((r) => r.id)).toEqual(["m1"]);
});

test("heartbeat moves heartbeat_at only, never progress", () => {
  const before = show("g1");
  const hb = report({ id: "g1", heartbeat: true },
    { now: Date.now() + 60_000 });
  expect(hb.heartbeat_at).not.toBeNull();
  expect(hb.updated).toBe(before.updated);
  expect(hb.done).toBe(before.done);
  expect(hb.phase).toBe(before.phase);
  expect(() => report({ id: "ghost", heartbeat: true })).toThrow(/unknown id/);
});

test("prune terminal past retention, dry-run default", () => {
  const old = Date.now() - 30 * 86400_000;
  report({ id: "old-done", owner: "o", label: "old", done: 1, total: 1,
    terminal: "done" }, { now: old });
  expect(prune({}).pruned).toEqual(["old-done"]);
  expect(show("old-done").terminal).toBe("done");
  expect(prune({ apply: true }).count).toBe(1);
  expect(() => show("old-done")).toThrow();
});

test("doctor debt: stale active informational, unreadable store named", () => {
  const d = progressDebt({ now: Date.now() + 60 * 60 * 1000 });
  expect(d.flags[0].kind).toBe("progress-stale-active");
  expect(d.flags[0].flagClass).toBe("informational");
  const bad = join(mkdtempSync(join(tmpdir(), "prog-")), "bad.json");
  writeFileSync(bad, "{nope");
  expect(progressDebt({ store: bad }).flags[0].kind)
    .toBe("progress-store-unreadable");
});

test("aggregate groups machine/agent/terminal", () => {
  const agg = aggregate(list({ includeTest: true }));
  expect(agg.machine.map((r) => r.id)).toEqual(["m1"]);
  expect(agg.agent.map((r) => r.id)).toContain("g1");
  expect(agg.terminal.map((r) => r.id)).toContain("b");
});

test("central push: unconfigured labeled, configured posts record", async () => {
  expect(centralConfig({ CASU_PROGRESS_TOKENS_FILE: "/nonexistent/x.json" }))
    .toBeNull();
  const no = await pushCentral({ id: "g1" }, { config: null });
  expect(no.pushed).toBe(false); expect(no.reason).toContain("not configured");
  let seen = null;
  const yes = await pushCentral({ id: "g1" }, {
    config: { url: "https://api.example/casu", token: "t" },
    fetchFn: async (url, opts) => { seen = { url, opts };
      return { ok: true, status: 200 }; } });
  expect(yes.pushed).toBe(true);
  expect(seen.url).toBe("https://api.example/casu/progress/report");
  expect(seen.opts.headers.authorization).toBe("Bearer t");
  const fail = await pushCentral({ id: "g1" }, {
    config: { url: "https://api.example/casu", token: "t" },
    fetchFn: async () => ({ ok: false, status: 401 }) });
  expect(fail.pushed).toBe(false); expect(fail.reason).toContain("401");
});

test("progress-viewer component + panel section registered", () => {
  const html = renderComponent("progress-viewer",
    { report: show("a") });
  expect(html).toContain("3/10 (30%)");
  expect(html).toContain("■ agent");
  const m = renderComponent("progress-viewer", { report: show("m1") });
  expect(m).toContain("◆ machine"); expect(m).toContain("phase running");
  expect(typeof buildComponent("progress-viewer", "enhance")).toBe("function");
  expect(PANEL_SECTIONS.get("progress").auth).toBe("authed");
});

test("query: no mechanism labeled, ok pulls fresh, failure serves last-known", async () => {
  const { queryProducer } = await import("../src/progress.js");
  const none = await queryProducer("g1");
  expect(none.query.outcome).toContain("no-query-mechanism");
  expect(none.record.last_query_outcome).toContain("no-query-mechanism");
  report({ id: "q1", owner: "agent-y", label: "job q", done: 1, total: 4,
    query_address: "http://100.64.0.1:9999/progress/q1" });
  const ok = await queryProducer("q1", { fetchFn: async () => ({
    ok: true, status: 200,
    json: async () => ({ phase: "deploy", done: 3, total: 4 }) }) });
  expect(ok.query.outcome).toBe("ok");
  expect(ok.record.done).toBe(3); expect(ok.record.phase).toBe("deploy");
  const fail = await queryProducer("q1", { fetchFn: async () => {
    throw new Error("connect refused"); } });
  expect(fail.query.outcome).toContain("query-failed");
  expect(fail.record.done).toBe(3);
  expect(fail.record.age_seconds).not.toBeNull();
});

test("sweep: stale agent queried once, backoff blocks hammering", async () => {
  const { sweepStaleQueries } = await import("../src/progress.js");
  const t0 = Date.now();
  report({ id: "s1", owner: "agent-z", label: "job s", done: 1, total: 9,
    query_address: "http://100.64.0.2:9999/p" },
    { now: t0 - 60 * 60 * 1000 });
  let calls = 0;
  const fetchFn = async () => { calls++;
    return { ok: true, status: 200,
      json: async () => ({ phase: "still", done: 2, total: 9 }) }; };
  const first = await sweepStaleQueries({ now: t0, fetchFn });
  expect(first.results.map((r) => r.id)).toContain("s1");
  expect(show("s1").done).toBe(2);
  // fresh after successful pull: not stale, no second query
  const second = await sweepStaleQueries({ now: t0 + 60_000, fetchFn });
  expect(second.results.map((r) => r.id)).not.toContain("s1");
  expect(calls).toBe(1);
});

test("update kinds: advancing moves meter, state is note-only", () => {
  const a = report({ id: "k1", owner: "o", label: "k", done: 1, total: 4,
    phase: "build" });
  expect(a.update_kind).toBe("advancing");
  const s = report({ id: "k1", owner: "o", label: "k",
    note: "command stream: git push exit 0 in casu" });
  expect(s.update_kind).toBe("state");
  expect(s.done).toBe(1); expect(s.last_state_at).not.toBeNull();
  expect(s.last_advance_at).toBe(a.last_advance_at);
  const a2 = report({ id: "k1", owner: "o", label: "k", done: 2, total: 4 });
  expect(a2.update_kind).toBe("advancing");
  expect(() => report({ id: "k1", owner: "o", label: "k",
    update_kind: "vibes" })).toThrow(/update_kind unknown/);
});

test("terminal final: late update anomaly, same terminal idempotent", () => {
  report({ id: "t1", owner: "o", label: "t", done: 1, total: 1,
    terminal: "done" });
  expect(report({ id: "t1", owner: "o", label: "t", done: 1, total: 1,
    terminal: "done" }).terminal).toBe("done");
  expect(() => report({ id: "t1", owner: "o", label: "t", done: 1,
    total: 1 })).toThrow(/anomaly/);
});

test("outbox: failed push queues, flush delivers and clears", async () => {
  const { flushOutbox } = await import("../src/progress.js");
  const outbox = join(mkdtempSync(join(tmpdir(), "prog-")), "outbox.jsonl");
  const cfg = { url: "https://api.example/casu", token: "t" };
  const bad = await pushCentral({ id: "o1", owner: "o", label: "o" },
    { config: cfg, outbox,
      fetchFn: async () => { throw new Error("down"); } });
  expect(bad.pushed).toBe(false); expect(bad.outbox_queued).toBe(1);
  const flushed = await flushOutbox({ config: cfg, outbox,
    fetchFn: async () => ({ ok: true, status: 200 }) });
  expect(flushed).toEqual({ flushed: 1, queued: 0 });
});
