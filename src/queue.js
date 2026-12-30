// infra queue tracker (seed 8 slice 1, spec infra-queue-tracker).
// parked = explicitly not now; held = blocked uncontrollable. distinct.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";

export const QUEUE_AGING_STALE_DAYS = 14;
export const QUEUE_STATES = ["open", "parked", "held", "done"];
export const storePath = () => process.env.CASU_QUEUE_STORE || join(import.meta.dirname, "..", "snapshots", "queue.json");
const now = () => new Date().toISOString();
const id = () => "q-" + createHash("sha256").update(String(Date.now()) + Math.random()).digest("hex").slice(0, 10);

function loadAll(store) {
  const p = store || storePath(); if (!existsSync(p)) return [];
  return JSON.parse(readFileSync(p, "utf8"));
}
function saveAll(items, store) {
  const p = store || storePath(); mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(items, null, 2));
}
function checkState(s) {
  if (!QUEUE_STATES.includes(s)) throw new Error(`unknown queue state: ${s} (known: ${QUEUE_STATES.join(", ")})`);
}
function find(items, itemId) {
  const it = items.find((i) => i.id === itemId);
  if (!it) throw new Error(`unknown queue item: ${itemId}`);
  return it;
}

export function add({ title, owner = null, state = "open", store = null } = {}) {
  if (!title) throw new Error("queue item requires title");
  checkState(state);
  const items = loadAll(store);
  const item = { id: id(), title, state, owner, events: [{ at: now(), kind: "created", state }], created: now(), updated: now() };
  items.push(item); saveAll(items, store); return item;
}
export function list({ state = null, store = null } = {}) {
  if (state) checkState(state);
  const items = loadAll(store);
  return state ? items.filter((i) => i.state === state) : items;
}
export function event(itemId, { note = "", kind = "note", store = null } = {}) {
  const items = loadAll(store); const it = find(items, itemId);
  it.events.push({ at: now(), kind, note }); it.updated = now();
  saveAll(items, store); return it;
}
export function setState(itemId, state, { note = "", store = null } = {}) {
  checkState(state);
  const items = loadAll(store); const it = find(items, itemId);
  it.state = state; it.updated = now();
  it.events.push({ at: now(), kind: "state", state, note });
  saveAll(items, store); return it;
}
export function counts(store = null) {
  const c = Object.fromEntries(QUEUE_STATES.map((s) => [s, 0]));
  for (const i of loadAll(store)) c[i.state]++;
  return c;
}

/** aging report: age/idle per item, stale = not done and idle
 * >= staleDays. standup surfacing reads this. */
export function aging({ now = new Date().toISOString(), staleDays = QUEUE_AGING_STALE_DAYS, store = null } = {}) {
  const t = Date.parse(now), day = 86400000;
  const items = loadAll(store).map((i) => ({ id: i.id, title: i.title, state: i.state, owner: i.owner,
    age_days: Math.floor((t - Date.parse(i.created)) / day),
    idle_days: Math.floor((t - Date.parse(i.updated)) / day) }))
    .sort((a, b) => b.idle_days - a.idle_days);
  const stale = items.filter((i) => i.state !== "done" && i.idle_days >= staleDays);
  return { stale_days: staleDays, counts: counts(store), stale, items };
}

/** queue consuming the central logs aggregate (spec
 * central-logging slice 2): one open item per fingerprint at/over
 * threshold (error >=1, warning >= minWarning), deduped by
 * fingerprint marker in the title; a known fingerprint whose
 * count grew gets an event, never a second item. done items are
 * not reopened automatically — recurrence after done is a new
 * item only when count exceeds the done item's recorded count. */
export function syncLogProblems(aggregate, { store = null,
  minWarning = 3 } = {}) {
  const items = loadAll(store);
  const created = [], updated = [], skipped = [];
  for (const p of aggregate?.problems || []) {
    const isError = (p.levels || []).includes("error");
    if (!isError && p.count < minWarning) { skipped.push(p.fingerprint); continue; }
    const marker = `[log fp ${p.fingerprint}]`;
    const existing = items.filter((i) => i.title.includes(marker));
    const open = existing.find((i) => i.state !== "done");
    const recorded = Math.max(0, ...existing.flatMap((i) =>
      i.events.map((e) => e.log_count || 0)));
    if (open) {
      if (p.count > recorded) {
        open.events.push({ at: now(), kind: "log-count", log_count: p.count,
          note: `${p.property}/${p.kind} now ×${p.count}, last ${p.last}` });
        open.updated = now(); updated.push(open.id);
      } else skipped.push(p.fingerprint);
      continue;
    }
    if (existing.length && p.count <= recorded) {
      skipped.push(p.fingerprint); continue;
    }
    const item = { id: id(), state: "open", owner: null,
      title: `${isError ? "▲" : "◆"} log ${p.property}/${p.kind} ×${p.count} ${marker}`,
      events: [{ at: now(), kind: "created", state: "open", log_count: p.count,
        note: `central logs aggregate: first ${p.first} last ${p.last} sample: ${p.sample || ""} consult: casu logs ${p.property} --fingerprint ${p.fingerprint}` }],
      created: now(), updated: now() };
    items.push(item); created.push(item.id);
  }
  if (created.length || updated.length) saveAll(items, store);
  return { created, updated, skipped: skipped.length,
    counts: counts(store) };
}

/** tri-surface declaration (api + mcp + cli), fetch-operations
 * shape: declaration carries shape, handlers keyed by name. */
export const QUEUE_EXTENSION = {
  service: "casu-queue", declaration_version: 1,
  operations: [
    { name: "queue.list", description: "list queue items, optional state filter (open|parked|held|done distinct)",
      cli: { verb: ["queue", "list"] }, api: { method: "GET", path: "/queue.json" }, surfaces: ["cli", "api", "mcp"],
      input_schema: { type: "object", properties: { state: { type: "string" } } } },
    { name: "queue.add", description: "add queue item {title, owner?, state?}",
      cli: { verb: ["queue", "add"] }, api: { method: "POST", path: "/queue/add" }, surfaces: ["cli", "api", "mcp"],
      input_schema: { type: "object", properties: { title: { type: "string" }, owner: { type: "string" }, state: { type: "string" } }, required: ["title"] } },
    { name: "queue.event", description: "append event note to queue item",
      cli: { verb: ["queue", "event"] }, api: { method: "POST", path: "/queue/event" }, surfaces: ["cli", "api", "mcp"],
      input_schema: { type: "object", properties: { id: { type: "string" }, note: { type: "string" } }, required: ["id"] } },
    { name: "queue.state", description: "set queue item state open|parked|held|done with optional note",
      cli: { verb: ["queue", "state"] }, api: { method: "POST", path: "/queue/state" }, surfaces: ["cli", "api", "mcp"],
      input_schema: { type: "object", properties: { id: { type: "string" }, state: { type: "string" }, note: { type: "string" } }, required: ["id", "state"] } },
    { name: "queue.aging", description: "aging report: age/idle days, stale items idle >= stale_days",
      cli: { verb: ["queue", "aging"] }, api: { method: "GET", path: "/queue/aging.json" }, surfaces: ["cli", "api", "mcp"],
      input_schema: { type: "object", properties: { stale_days: { type: "number" } } } },
  ],
};
export function queueMcpTools() {
  return QUEUE_EXTENSION.operations.map((op) => ({
    name: op.name.replace(".", "_"), description: op.description, inputSchema: op.input_schema }));
}
export const QUEUE_HANDLERS = {
  "queue.list": (a = {}) => ({ counts: counts(a.store), items: list({ state: a.state || null, store: a.store }) }),
  "queue.add": (a = {}) => add(a),
  "queue.event": (a = {}) => event(a.id, { note: a.note || "", store: a.store }),
  "queue.state": (a = {}) => setState(a.id, a.state, { note: a.note || "", store: a.store }),
  "queue.aging": (a = {}) => aging({ staleDays: a.stale_days || QUEUE_AGING_STALE_DAYS, store: a.store }),
};
