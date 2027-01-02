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

test("history: appends steps in order, dedupes identical, heartbeat no-append", () => {
  const t0 = Date.now();
  report({ id: "h1", owner: "o", label: "h", phase: "read",
    done: 1, total: 4, note: "started" }, { now: t0 });
  report({ id: "h1", owner: "o", label: "h", phase: "read",
    done: 1, total: 4, note: "started" }, { now: t0 + 1000 });
  report({ id: "h1", owner: "o", label: "h",
    note: "waiting on deploy" }, { now: t0 + 2000 });
  report({ id: "h1", heartbeat: true }, { now: t0 + 3000 });
  const row = report({ id: "h1", owner: "o", label: "h", phase: "ship",
    done: 4, total: 4, terminal: "done" }, { now: t0 + 4000 });
  expect(row.history.map((e) => [e.phase, e.done, e.kind])).toEqual([
    ["read", 1, "advancing"], ["read", 1, "state"],
    ["ship", 4, "advancing"]]);
  expect(row.history.at(-1).terminal).toBe("done");
  expect(row.history_count).toBe(3);
  // terminal re-report idempotent, no extra step
  expect(report({ id: "h1", owner: "o", label: "h", phase: "ship",
    done: 4, total: 4, terminal: "done" },
    { now: t0 + 5000 }).history.length).toBe(3);
  // lean reads strip history, keep count
  expect(show("h1", { includeHistory: false }).history).toBeUndefined();
  expect(show("h1", { includeHistory: false }).history_count).toBe(3);
  expect(list({ includeHistory: false })
    .find((r) => r.id === "h1").history).toBeUndefined();
});

test("history: cap folds older steps to dropped count", () => {
  const { HISTORY_CAP } = { HISTORY_CAP: 200 };
  for (let i = 1; i <= HISTORY_CAP + 5; i++)
    report({ id: "cap1", owner: "o", label: "cap", phase: `p${i}`,
      done: i, total: HISTORY_CAP + 5 }, { now: Date.now() + i });
  const row = show("cap1");
  expect(row.history.length).toBe(HISTORY_CAP);
  expect(row.history_dropped).toBe(5);
  expect(row.history_count).toBe(HISTORY_CAP + 5);
  expect(row.history[0].phase).toBe("p6");
});

test("history: central replication merges, old records read empty", () => {
  const store2 = join(mkdtempSync(join(tmpdir(), "prog-")), "p.json");
  const local = report({ id: "c1", owner: "o", label: "c", phase: "a",
    done: 1, total: 2, note: "one" });
  // central intake replays the producer record (history rides)
  const { age_seconds, heartbeat_age_seconds, stale, percent,
    last_query_at, last_query_outcome, query_attempts,
    last_advance_at, last_state_at, test, history_count,
    started, updated, heartbeat_at, ...input } = local;
  const central = report(input, { store: store2 });
  expect(central.history.length).toBe(1);
  expect(central.history[0].note).toBe("one");
  // old v2 record without history
  const store3 = join(mkdtempSync(join(tmpdir(), "prog-")), "p.json");
  writeFileSync(store3, JSON.stringify({ old: { id: "old", owner: "o",
    label: "old", class: "agent", done: 1, total: 2,
    started: "2026-12-30T00:00:00.000Z",
    updated: "2026-12-30T00:00:00.000Z", terminal: null } }));
  const old = show("old", { store: store3 });
  expect(old.history).toEqual([]); expect(old.history_count).toBe(0);
  const next = report({ id: "old", owner: "o", label: "old", done: 2,
    total: 2, terminal: "done" }, { store: store3 });
  expect(next.history.length).toBe(1);
});

test("history timeline renders in progress-viewer, paginated folds", () => {
  const html = renderComponent("progress-viewer", { report: show("h1") });
  expect(html).toContain("data-progress-history");
  expect(html).toContain("history (3 steps)");
  expect(html).toContain("▶ advancing");
  expect(html).toContain("◐ info");
  expect(html).toContain("waiting on deploy");
  const cap = renderComponent("progress-viewer", { report: show("cap1") });
  expect(cap).toContain("steps 21–40 of 200");
  expect(cap).toContain("5 earlier steps folded");
});

test("lifecycle: tx close/abort/session-end terminalize progress", async () => {
  process.env.CASU_TX_STORE = mkdtempSync(join(tmpdir(), "casu-tx-h-"));
  const txm = await import("../src/transactions.js");
  const tx = txm.open({ title: "history lifecycle job" });
  txm.progress(tx.id, { phase: "build", done: 2, total: 5, note: "mid" });
  report({ id: "bound1", owner: "o", label: "bound", done: 1, total: 3,
    tx_id: tx.id });
  const closed = txm.close(tx.id, { message: "landed" });
  expect(closed.state).toBe("closed");
  const feed = show(`tx:${tx.id}`);
  expect(feed.terminal).toContain("done");
  expect(feed.done).toBe(5);
  expect(feed.history.at(-1).terminal).toContain("done");
  expect(show("bound1").terminal).toContain("done");

  const tx2 = txm.open({ title: "orphan job" });
  txm.progress(tx2.id, { phase: "build", done: 1, total: 4 });
  const end = txm.sessionEnd(tx2.id, { clean: false });
  expect(end.action).toBe("aborted-orphan");
  expect(show(`tx:${tx2.id}`).terminal).toContain("aborted");
  expect(show(`tx:${tx2.id}`).done).toBe(1);

  const tx3 = txm.open({ title: "clean session job" });
  const end3 = txm.sessionEnd(tx3.id, { clean: true });
  expect(end3.action).toBe("closed");
  expect(show(`tx:${tx3.id}`).terminal).toContain("done");
  // already sealed: no-op receipt
  expect(txm.sessionEnd(tx3.id, { clean: true }).action)
    .toContain("already sealed");
});

test("panel tx rows expand in place to progress elements", async () => {
  const { renderLifecycleSection } = await import("../src/tx-lifecycle.js");
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const html = renderLifecycleSection(esc, { jobs: [], txs: [
    { id: "tx-abc", title: "progress producers system slice",
      kind: "task", state: "open", turns: [{}], actions: [{}, {}],
      progress: [
        { at: "2026-12-31T05:00:00.000Z", phase: "build", done: 3,
          total: 8, note: "verb v2", state: "running" },
        { at: "2026-12-31T05:27:00.000Z", phase: "build", done: 5,
          total: 8, note: "mcp tools", state: "running" }] },
    { id: "tx-def", title: "sealed job", kind: "task",
      state: "closed", closed: "2026-12-31T06:00:00.000Z",
      turns: [], actions: [], progress: [] }] });
  expect(html).toContain('data-tx-row="tx-abc"');
  expect(html).toContain("■ open");
  expect(html).toContain("progress producers system slice");
  expect(html).toContain("5/8");
  expect(html).toContain("mcp tools");
  expect(html).toContain("verb v2");
  expect(html).toContain("● closed");
  expect(html).toContain("no progress elements yet");
});

test("live/history split: query panes, search, pagination, panel+tx surfaces", async () => {
  const { query, splitLiveHistory, classifyRecord } =
    await import("../src/progress.js");
  const { renderProgressSection } = await import("../src/panel.js");
  const { renderLifecycleSection } = await import("../src/tx-lifecycle.js");
  const rows = list({ includeTest: true });
  const split = splitLiveHistory(rows);
  expect(split.counts.live + split.counts.history).toBe(rows.length);
  expect(split.live.every((r) => !r.terminal)).toBe(true);
  expect(split.history.every((r) => r.terminal)).toBe(true);
  const live = query({ view: "live", includeTest: true, limit: 2 });
  expect(live.rows.length).toBeLessThanOrEqual(2);
  expect(live.rows.every((r) => !r.terminal)).toBe(true);
  const hist = query({ view: "history", search: "job b", includeTest: true });
  expect(hist.rows.map((r) => r.id)).toContain("b");
  expect(() => query({ view: "sideways" })).toThrow(/view unknown/);
  const html = renderProgressSection(rows);
  expect(html).toContain('data-progress-pane="live"');
  expect(html).toContain('data-progress-pane="history"');
  expect(html).toContain("data-progress-search");
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const many = Array.from({ length: 45 }, (_, i) => ({
    id: `tx-h${i}`, title: `sealed ${i}`, kind: "task", state: "closed",
    closed: `2026-12-31T00:${String(i).padStart(2, "0")}:00.000Z`,
    turns: [], actions: [], progress: [] }));
  const txHtml = renderLifecycleSection(esc, { jobs: [], txs: many });
  expect(txHtml).toContain('data-tx-pane="live"');
  expect(txHtml).toContain('data-tx-pane="history"');
  expect(txHtml).toContain("data-tx-search");
  expect(txHtml).toContain("tx 21–40 of 45");
  expect(classifyRecord({ owner: "test" })).toBe("test");
  expect(classifyRecord({ id: "test:x", owner: "o" })).toBe("test");
  expect(classifyRecord({ id: "x", owner: "o" })).toBe("prod");
});

test("test records refused prod store + central push", async () => {
  const { DEFAULT_STORE, pushCentral: push, maybePush } =
    await import("../src/progress.js");
  expect(() => report({ id: "a", owner: "test", label: "job a" },
    { store: DEFAULT_STORE })).toThrow(/refused for prod store/);
  const no = await push({ id: "a", owner: "test", label: "job a" },
    { config: { url: "https://api.example/casu", token: "t" },
      fetchFn: async () => { throw new Error("must not fetch"); } });
  expect(no.pushed).toBe(false);
  expect(no.reason).toContain("test-classified");
  expect(maybePush({ id: "test:x", owner: "o" }).pushed).toBe(false);
});

test("tx query split search pagination", async () => {
  const { queryTx, splitTx } = await import("../src/transactions.js");
  const txs = [
    { id: "tx-1", title: "alpha build", kind: "task", state: "open", progress: [] },
    { id: "tx-2", title: "beta ship", kind: "task", state: "closed", closed: "2026-12-31T01:00:00Z", progress: [{ phase: "deploy", note: "landed" }] },
    { id: "tx-3", title: "gamma", kind: "task", state: "aborted", closed: "2026-12-31T02:00:00Z", progress: [] }];
  expect(splitTx(txs).counts).toEqual({ live: 1, history: 2, total: 3, excluded_test: 0 });
  expect(queryTx({ view: "history", search: "landed", txs }).rows[0].id).toBe("tx-2");
  expect(queryTx({ view: "history", limit: 1, offset: 1, txs }).rows[0].id).toBe("tx-2");
  expect(() => queryTx({ view: "nope", txs })).toThrow(/view unknown/);
});

test("amend: outcome capture, story all fields, fixture guard, empty receipt, evidence backfill", async () => {
  const txm = await import("../src/transactions.js");
  const { renderLifecycleSection } = await import("../src/tx-lifecycle.js");
  const { backfillHistory } = await import("../src/progress.js");
  // outcome captured on seal + abort with reason
  const a = txm.open({ title: "outcome seal job" });
  txm.progress(a.id, { phase: "build", done: 1, total: 2 });
  const sealed = txm.close(a.id, { message: "landed clean" });
  expect(sealed.outcome).toMatchObject({ state: "sealed", reason: "landed clean", via: "close" });
  const b = txm.open({ title: "outcome abort job" });
  const aborted = txm.abort(b.id, "superseded by slice 2");
  expect(aborted.outcome).toMatchObject({ state: "aborted", reason: "superseded by slice 2", via: "abort" });
  // expanded story carries every field
  const story = txm.txStory(sealed);
  for (const k of ["id","kind","lifecycleType","title","parent","chat","path","sharedScope","taskTypes","inferredTypes","conventions","autonomous","origin","state","opened","closed","outcome","turns","actions","progress","witnesses","touchedFiles","footprint","scopeDiffs","reconciliation","closeResults","flags","firings","progressFeed","summary"])
    expect(k in story).toBe(true);
  expect(story.outcome.reason).toBe("landed clean");
  // fixture guard: tmp-path / test-origin txs excluded by default
  const fixture = { id: "tx-fix", title: "fixture", kind: "task", state: "closed",
    closed: "2026-12-31T03:00:00Z", path: "/tmp/casu-tx-x", turns: [], actions: [], progress: [] };
  const split = txm.splitTx([sealed, fixture]);
  expect(split.counts).toMatchObject({ history: 1, excluded_test: 1 });
  expect(txm.splitTx([sealed, fixture], { includeTest: true }).counts.history).toBe(2);
  expect(txm.classifyTx({ origin: "test" })).toBe("test");
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const html = renderLifecycleSection(esc, { jobs: [], txs: [sealed, fixture] });
  expect(html).toContain("data-tx-story");
  expect(html).toContain("landed clean");
  expect(html).toContain("closeResults");
  expect(html).toContain("1 test fixture(s) excluded");
  expect(html).not.toContain('data-tx-row="tx-fix"');
  // empty receipt doctor flag (tx + progress)
  const empty = { id: "tx-empty", title: "nothing", kind: "task", state: "closed",
    closed: "2026-12-31T04:00:00Z", turns: [], actions: [], progress: [] };
  const debt = txm.receiptDebt({ txs: [sealed, empty, fixture] });
  expect(debt.empty_receipts).toEqual(["tx-empty"]);
  expect(debt.flags[0].kind).toBe("tx-empty-receipt");
  // backfill evidence only: abortReason fills, no-evidence untouched
  const legacy = [
    { id: "tx-old1", title: "old abort", state: "aborted", closed: "2026-12-30T00:00:00Z", abortReason: "orphan", turns: [], actions: [], progress: [] },
    { id: "tx-old2", title: "old silent", state: "closed", closed: "2026-12-30T01:00:00Z", turns: [], actions: [], progress: [] }];
  const dry = txm.backfillOutcomes({ txs: legacy });
  expect(dry.filled_count).toBe(1);
  expect(dry.filled[0].outcome).toMatchObject({ reason: "orphan", evidence: "abortReason" });
  expect(dry.no_evidence).toEqual(["tx-old2"]);
  expect(legacy[0].outcome).toBeUndefined();
  txm.backfillOutcomes({ txs: legacy, apply: true });
  expect(legacy[0].outcome.reason).toBe("orphan");
  expect(legacy[1].outcome).toBeUndefined();
  // progress backfill evidence only + empty receipt flag
  const store4 = join(mkdtempSync(join(tmpdir(), "prog-bf-")), "progress.json");
  writeFileSync(store4, JSON.stringify({
    legacy: { id: "legacy", owner: "o", label: "legacy", done: 2, total: 2,
      phase: "done", note: "shipped", updated: "2026-12-30T00:00:00.000Z", terminal: "done: shipped" },
    hollow: { id: "hollow", owner: "o", label: "hollow", done: 0, total: 0,
      updated: "2026-12-30T00:00:00.000Z", terminal: "done (tx closed)" },
    bare: { id: "bare", owner: "o", label: "bare", done: 0, total: 0,
      updated: "2026-12-30T00:00:00.000Z", terminal: null } }));
  const bf = backfillHistory({ store: store4, apply: true });
  expect(bf.filled_count).toBe(2);
  expect(bf.no_evidence).toEqual(["bare"]);
  expect(show("legacy", { store: store4 }).history[0].note).toContain("backfilled from stored record fields");
  const pd = progressDebt({ store: store4 });
  expect(pd.empty_receipts).toEqual(["hollow"]);
  expect(pd.flags.some((f) => f.kind === "progress-empty-receipt")).toBe(true);
});

test("api token migration: accept, scope refusal, legacy, attribution", async () => {
  const { authorizeWriteAsync, authorizeReadAsync } =
    await import("../src/progress.js");
  const mockUserinfo = (scope, client_id = "api") => async (url, opts) => {
    expect(String(url)).toContain("/userinfo");
    expect(opts.headers.authorization).toBe("Bearer tok-abc");
    return { ok: true, json: async () => ({ sub: "pr_1",
      preferred_username: "svc-progress", scope, client_id }) };
  };
  const tokens = { "*": "legacy-secret" };
  // api token with progress:report accepted + attributed
  let auth = await authorizeWriteAsync("tacitus", "Bearer tok-abc",
    tokens, { fetchFn: mockUserinfo("progress:report progress:read"),
      cache: new Map() });
  expect(auth).toMatchObject({ ok: true, via: "api-token",
    principal: "svc-progress" });
  // scope refusal: read-only token cannot report
  auth = await authorizeWriteAsync("tacitus", "Bearer tok-abc",
    tokens, { fetchFn: mockUserinfo("progress:read"),
      cache: new Map() });
  expect(auth.ok).toBe(false);
  expect(auth.reason).toContain("missing scope progress:report");
  // non-api token refused
  auth = await authorizeReadAsync("Bearer tok-abc", "legacy-secret",
    { fetchFn: mockUserinfo("progress:read", "dashboard"),
      cache: new Map() });
  expect(auth.ok).toBe(false);
  // legacy still works, labeled
  auth = await authorizeWriteAsync("tacitus", "Bearer legacy-secret",
    tokens, { fetchFn: async () => { throw new Error("no call"); } });
  expect(auth).toMatchObject({ ok: true, via: "legacy" });
  auth = await authorizeReadAsync("Bearer legacy-secret", "legacy-secret",
    { fetchFn: async () => { throw new Error("no call"); } });
  expect(auth).toMatchObject({ ok: true, via: "legacy" });
  // attribution recorded on record
  const rec = report({ id: "attr1", owner: "tacitus", label: "attr",
    done: 1, total: 2, auth_via: "api-token",
    auth_principal: "svc-progress" });
  expect(rec.auth_via).toBe("api-token");
  expect(rec.auth_principal).toBe("svc-progress");
  // producer config prefers api token env over legacy
  const cfg = centralConfig({ CASU_PROGRESS_URL: "https://x/casu",
    CASU_PROGRESS_TOKEN: "legacy-secret",
    CASU_PROGRESS_API_TOKEN: "tok-abc" });
  expect(cfg.via).toBe("api-token");
  expect(cfg.token).toBe("tok-abc");
});

test("machine heartbeat interval: stale at 3x declared interval", () => {
  const t0 = Date.now();
  report({ id: "hb1", owner: "doctor", label: "hb job", class: "machine",
    phase: "running", heartbeat_interval_ms: 60000 }, { now: t0 });
  report({ id: "hb1", owner: "doctor", label: "hb job", heartbeat: true },
    { now: t0 + 60000 });
  const at = (ms) => list({ now: t0 + ms }).find((r) => r.id === "hb1");
  expect(at(60000 + 2 * 60000).stale).toBe(false);
  expect(at(60000 + 4 * 60000).stale).toBe(true);
  expect(at(60000).heartbeat_interval_ms).toBe(60000);
});
