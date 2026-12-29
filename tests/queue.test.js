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
