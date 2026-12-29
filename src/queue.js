// infra queue tracker (seed 8 slice 1, spec infra-queue-tracker).
// parked = explicitly not now; held = blocked uncontrollable. distinct.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";

export const QUEUE_STATES = ["open", "parked", "held", "done"];
export const storePath = () => process.env.CASU_QUEUE_STORE || join(import.meta.dirname, "..", "snapshots", "queue.json");
const now = () => new Date().toISOString();
const id = () => "q-" + createHash("sha256").update(String(Date.now()) + Math.random()).digest("hex").slice(0, 10);

function loadAll() {
  const p = storePath(); if (!existsSync(p)) return [];
  return JSON.parse(readFileSync(p, "utf8"));
}
function saveAll(items) {
  const p = storePath(); mkdirSync(dirname(p), { recursive: true });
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

export function add({ title, owner = null, state = "open" } = {}) {
  if (!title) throw new Error("queue item requires title");
  checkState(state);
  const items = loadAll();
  const item = { id: id(), title, state, owner, events: [{ at: now(), kind: "created", state }], created: now(), updated: now() };
  items.push(item); saveAll(items); return item;
}
export function list({ state = null } = {}) {
  if (state) checkState(state);
  const items = loadAll();
  return state ? items.filter((i) => i.state === state) : items;
}
export function event(itemId, { note = "", kind = "note" } = {}) {
  const items = loadAll(); const it = find(items, itemId);
  it.events.push({ at: now(), kind, note }); it.updated = now();
  saveAll(items); return it;
}
export function setState(itemId, state, { note = "" } = {}) {
  checkState(state);
  const items = loadAll(); const it = find(items, itemId);
  it.state = state; it.updated = now();
  it.events.push({ at: now(), kind: "state", state, note });
  saveAll(items); return it;
}
export function counts() {
  const c = Object.fromEntries(QUEUE_STATES.map((s) => [s, 0]));
  for (const i of loadAll()) c[i.state]++;
  return c;
}
