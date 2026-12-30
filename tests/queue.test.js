import { test, expect, beforeAll } from "bun:test";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
process.env.CASU_QUEUE_STORE = join(mkdtempSync(join(tmpdir(), "q-")), "queue.json");
const q = await import("../src/queue.js");
test("add/list/event/state, parked vs held distinct", () => {
  const a = q.add({ title: "decision x", owner: "oz" });
  const b = q.add({ title: "blocked y", state: "held" });
  q.setState(a.id, "parked", { note: "not now" });
  q.event(b.id, { note: "still blocked" });
  expect(q.counts()).toEqual({ open: 0, parked: 1, held: 1, done: 0 });
  expect(q.list({ state: "parked" })[0].events.at(-1).kind).toBe("state");
  expect(() => q.setState(a.id, "waiting")).toThrow(/unknown queue state/);
  expect(() => q.event("q-nope", { note: "x" })).toThrow(/unknown queue item/);
});
test("aging stale + mcp tools declaration", () => {
  const a = q.aging({ staleDays: 0 });
  expect(a.items.length).toBeGreaterThan(0);
  expect(a.stale.length).toBeGreaterThan(0);
  const tools = q.queueMcpTools();
  expect(tools.map((t) => t.name)).toContain("queue_aging");
  expect(q.QUEUE_HANDLERS["queue.list"]().counts).toBeDefined();
  expect(() => q.QUEUE_HANDLERS["queue.state"]({ id: "q-nope", state: "open" })).toThrow();
});
test("sync-logs: aggregate -> queue items, dedupe, threshold, growth event", () => {
  const store = join(mkdtempSync(join(tmpdir(), "q-logs-")), "queue.json");
  const agg = (count) => ({ since: "2026-11-29", problems: [
    { property: "hub", kind: "fetch-fail", fingerprint: "fp123", count,
      first: "2026-12-28", last: "2026-12-29", levels: ["error"], sample: "x" },
    { property: "hub", kind: "slow", fingerprint: "fp456", count: 2,
      first: "2026-12-28", last: "2026-12-29", levels: ["warning"], sample: "y" },
  ] });
  const first = q.syncLogProblems(agg(5), { store });
  expect(first.created.length).toBe(1); // warning x2 below threshold 3
  expect(first.skipped).toBe(1);
  const again = q.syncLogProblems(agg(5), { store });
  expect(again.created.length).toBe(0);
  expect(again.updated.length).toBe(0);
  const grown = q.syncLogProblems(agg(9), { store });
  expect(grown.created.length).toBe(0);
  expect(grown.updated.length).toBe(1);
  const items = q.list({ store });
  expect(items.length).toBe(1);
  expect(items[0].title).toContain("[log fp fp123]");
  expect(items[0].events.at(-1).log_count).toBe(9);
});
