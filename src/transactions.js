// work transactions + casu-shell (spec: casu-work-transactions.md).
// nested transactions, actions with declared provenance, close modules
// dispatched by scope+conditions over a lazy footprint.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { surface } from "./conventions.js";
import { fire, staleProposals } from "./tx-lifecycle.js";
import { logWrite } from "./shell-log.js";
import { report as progressReport, maybePush, show as progressShow,
  terminalizeForTx } from "./progress.js";
import { appendAction, autoStatus, buildAction, captureExec,
  classifyCommand, OutputCapture, pruneExpiredBlobs, recordBypass,
  scrubCommand }
  from "./capture-record.js";
export { autoStatus } from "./capture-record.js";

// lifecycle -> progress (oz 2026-12-31): finishing captures
// itself. tx close/abort/seal terminalizes bound progress
// records through the history append path; failure is named
// on the tx, never blocks the close.
/** test-context guard: a tmp CASU_TX_STORE with no explicit
 * progress store is a test run — its feed must not write the
 * prod progress store (fixture tx rows leaked that way). */
const progressFeedEnabled = () =>
  !(process.env.CASU_TX_STORE && !process.env.CASU_PROGRESS_STORE);
function feedTerminal(tx, terminal) {
  if (!progressFeedEnabled()) {
    tx.progressFeed = { skipped: "test tx store, no progress store" };
    return;
  }
  try {
    const rows = terminalizeForTx(tx.id, terminal, { label: tx.title });
    for (const row of rows) maybePush(row);
    tx.progressFeed = { terminal, records: rows.map((r) => r.id) };
  } catch (e) {
    (tx.flags ||= []).push({ class: "warning", kind: "progress-feed",
      detail: `terminal feed failed: ${e.message}` });
  }
}

export const STORE = process.env.CASU_TX_STORE || join(import.meta.dirname, "..", "snapshots", "transactions");
const id = () => "tx-" + createHash("sha256").update(String(Date.now()) + Math.random()).digest("hex").slice(0, 12);
const now = () => new Date().toISOString();
const hash = (s) => createHash("sha256").update(s).digest("hex");

function ensure() { mkdirSync(join(STORE, "outputs"), { recursive: true }); }
function save(tx) { ensure(); writeFileSync(join(STORE, tx.id + ".json"), JSON.stringify(tx, null, 2)); return tx; }
export function load(txId) {
  if (!txId) throw new Error("unknown transaction (no id given; pass positional <tx-id> or --tx <tx-id>)");
  const p = join(STORE, txId + ".json");
  if (!existsSync(p)) throw new Error(`unknown transaction ${txId}`);
  return JSON.parse(readFileSync(p, "utf8"));
}
export function list() {
  ensure();
  return readdirSync(STORE).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(STORE, f), "utf8")))
    .sort((a, b) => a.opened.localeCompare(b.opened));
}

// path/title signals -> task types, dispatch table (oz 2026-12-28: tx captures
// path, work types inferred, conventions auto-surface at session/task start)
export const TYPE_SIGNALS = [
  [/panel|themes|hub|ui|frontend|\.css|\.html/i, ["ui"]],
  [/deploy|driver|manifest|caddy/i, ["deploy"]],
  [/specs?\//i, ["spec"]],
  [/readme|docs?\//i, ["readme"]],
  [/cron|schedule/i, ["cron"]],
  [/audio|music|playa|suno/i, ["audio"]],
  [/auth|passkey|vault|login/i, ["auth"]],
  [/pet/i, ["pet"]],
  [/ssh/i, ["ssh"]],
];
export function inferTypes(path = "", title = "") {
  const hay = `${path} ${title}`;
  const out = new Set();
  for (const [re, types] of TYPE_SIGNALS) if (re.test(hay)) types.forEach((t) => out.add(t));
  return [...out];
}

// shared scope (spec concurrency, oz 2026-12-28): parallel transactions
// touching one scope nest under a common scope parent; attribution by
// action record; parent close reconciles the union footprint.
/** test-fixture guard (oz 2026-12-31): explicit test flag,
 * test origin/chat, test: id, or a tmp path. fixtures never
 * surface in live/history, panel, or doctor by default —
 * includeTest is the explicit opt-in, same as progress. */
export const classifyTx = (t = {}) =>
  (t.test === true || t.origin === "test" || t.chat === "test"
    || String(t.id || "").startsWith("test:")
    || /^(?:\/tmp|\/private\/tmp|\/var\/folders)\//.test(String(t.path || "")))
    ? "test" : "prod";
export const isTestTx = (t) => classifyTx(t) === "test";
/** outcome capture (oz 2026-12-31): every seal/abort records
 * {state, reason, at, via} on the tx itself, not only in the
 * progress terminal string. reason may be empty — that is
 * exactly what the empty-receipt doctor flag names. */
export function captureOutcome(tx, state, reason = "", via = null) {
  tx.outcome = { state, reason: String(reason || ""), at: tx.closed || now(),
    via: via || (state === "aborted" ? "abort" : "close") };
  return tx.outcome;
}
/** evidence-only outcome derivation for txs sealed before
 * outcome capture: abortReason / sealSummary / dischargedBy /
 * progressFeed terminal / summary. never invents a reason —
 * no evidence, no outcome. */
export function deriveOutcome(t = {}) {
  if (t.outcome?.state) return { ...t.outcome, evidence: "outcome" };
  if (t.state === "open" || !t.state) return null;
  const state = t.state === "aborted" ? "aborted" : "sealed";
  const feed = String(t.progressFeed?.terminal || "");
  const feedReason = feed.replace(/^(done|aborted)(?::\s*|\s*\((?:tx closed|tx aborted|tx sealed by exec\.post)\))/, "").trim();
  const evidence = t.abortReason ? ["abortReason", t.abortReason]
    : t.sealSummary ? ["sealSummary", t.sealSummary]
    : t.dischargedBy ? ["dischargedBy", `sealed by ${t.dischargedBy}`]
    : feedReason && feedReason !== feed ? ["progressFeed.terminal", feedReason]
    : t.summary?.outcome ? ["summary.outcome", t.summary.outcome] : null;
  if (!evidence) return null;
  return { state, reason: String(evidence[1]), at: t.closed || null,
    via: "backfill", evidence: evidence[0] };
}
/** backfill outcomes onto sealed txs, evidence only.
 * dry-run unless apply; rows without evidence stay untouched
 * and are named, never filled with a guessed reason. */
export function backfillOutcomes({ txs = null, apply = false } = {}) {
  const rows = txs || list();
  const filled = [], noEvidence = [];
  for (const t of rows) {
    if (t.state === "open" || t.outcome?.state || isTestTx(t)) continue;
    const outcome = deriveOutcome(t);
    if (!outcome) { noEvidence.push(t.id); continue; }
    filled.push({ id: t.id, outcome });
    if (apply && !txs) { const tx = load(t.id); tx.outcome = outcome; save(tx); }
    else if (apply) t.outcome = outcome;
  }
  return { apply, filled, filled_count: filled.length,
    no_evidence: noEvidence, no_evidence_count: noEvidence.length };
}
/** empty receipt: sealed/aborted with no outcome reason and
 * no story (turns/actions/progress) — a terminal receipt
 * that proves nothing happened. doctor flags it. */
export const isEmptyReceipt = (t = {}) =>
  t.state !== "open" && !isTestTx(t)
  && !String(deriveOutcome(t)?.reason || "").trim()
  && !(t.turns || []).length && !(t.actions || []).length
  && !(t.progress || []).length;
export function receiptDebt({ txs = null, store = null } = {}) {
  const rows = txs || (store
    ? readdirSync(store).filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(store, f), "utf8")))
    : list());
  const empty = rows.filter(isEmptyReceipt);
  return { empty_receipts: empty.map((t) => t.id),
    flags: empty.length ? [{ kind: "tx-empty-receipt",
      flagClass: "informational", count: empty.length,
      detail: `${empty.length} sealed tx(s) with empty receipt (no outcome reason, no turns/actions/progress): ${empty.map((t) => `${t.id} "${t.title || ""}"`).join(", ")}` }] : [] };
}
/** expanded tx story: every field, normalized defaults, so
 * consumers render the whole record not a lean projection. */
export function txStory(t = {}) {
  return { id: t.id, kind: t.kind || "task",
    lifecycleType: t.lifecycleType || null, title: t.title || "",
    parent: t.parent || null, chat: t.chat || null,
    path: t.path || null, sharedScope: t.sharedScope || null,
    taskTypes: t.taskTypes || [], inferredTypes: t.inferredTypes || [],
    conventions: t.conventions || null,
    autonomous: !!t.autonomous, origin: t.origin || null,
    owner: t.owner || null,
    reconcileEvidence: t.reconcileEvidence || null,
    idleMark: t.idleMark || null,
    state: t.state, opened: t.opened || null, closed: t.closed || null,
    outcome: deriveOutcome(t), abortReason: t.abortReason || null,
    sealSummary: t.sealSummary || null,
    dischargedBy: t.dischargedBy || null,
    turns: t.turns || [], actions: t.actions || [],
    progress: t.progress || [], witnesses: t.witnesses || [],
    touchedFiles: t.touchedFiles || [], footprint: t.footprint || {},
    scopeDiffs: t.scopeDiffs || {}, reconciliation: t.reconciliation || null,
    closeResults: t.closeResults || [], flags: t.flags || [],
    firings: t.firings || [], progressFeed: t.progressFeed || null,
    staleProposal: t.staleProposal || null, summary: t.summary || null,
    test: isTestTx(t) };
}
/** live/history split (oz 2026-12-31): live = open,
 * history = sealed/aborted newest-closed first. consumers
 * render from this, never re-derive. test fixtures excluded
 * unless includeTest. */
export function splitTx(txs = list(), { includeTest = false } = {}) {
  const rows = includeTest ? txs : txs.filter((t) => !isTestTx(t));
  const live = rows.filter(isActive);
  const history = rows.filter((t) => !isActive(t))
    .sort((a, b) => String(b.closed || b.opened || "")
      .localeCompare(String(a.closed || a.opened || "")));
  return { live, history, counts: { live: live.length,
    history: history.length, total: rows.length,
    excluded_test: txs.length - rows.length } };
}
export function queryTx({ view = "all", search = null, limit = 20,
  offset = 0, txs = null, includeTest = false } = {}) {
  if (!["live", "history", "all"].includes(view))
    throw new Error(`tx view unknown: ${view} (live|history|all)`);
  const split = splitTx(txs || list(), { includeTest });
  let pane = view === "all" ? [...split.live, ...split.history] : split[view];
  if (search) {
    const q = String(search).toLowerCase();
    pane = pane.filter((t) => [t.id, t.title, t.kind, t.state, t.path,
      deriveOutcome(t)?.reason,
      ...(t.turns || []).flatMap((e) => [e.ask, e.decision, e.action]),
      ...(t.actions || []).map((e) => e.command),
      ...(t.progress || []).flatMap((e) => [e.phase, e.note])]
      .filter(Boolean).join(" ").toLowerCase().includes(q));
  }
  const lim = Math.max(1, Math.min(200, Number(limit) || 20));
  const off = Math.max(0, Number(offset) || 0);
  return { view, search: search || null, total: pane.length,
    counts: split.counts, limit: lim, offset: off,
    rows: pane.slice(off, off + lim) };
}
export function children(txId) { return list().filter((t) => t.parent === txId); }
export function descendants(txId) {
  const out = [];
  const walk = (pid) => { for (const c of children(pid)) { out.push(c); walk(c.id); } };
  walk(txId);
  return out;
}
// nested kinds (oz 2027-01-01): named kinds primary taxonomy,
// slice > feature-set > feature, beside session/task/prototype.
// depth/ancestors derived, secondary. active = not terminal.
export const TX_KINDS = ["session", "task", "prototype", "slice", "feature-set", "feature"];
export const KIND_RANK = { slice: 3, "feature-set": 2, feature: 1 };
export const ACTIVE_STATES = ["open", "close-requested", "suspended"];
export const isActive = (t) => ACTIVE_STATES.includes(t.state);
export function ancestorsOf(tx) {
  const out = []; let cur = tx;
  while (cur?.parent) { try { cur = load(cur.parent); } catch { break; } out.push(cur); }
  return out;
}
export const depthOf = (tx) => ancestorsOf(tx).length;
/** progress rollup derived from children: counts by state +
 * summed meter where children report one. never stored. */
export function progressRollup(txId) {
  const kids = children(txId);
  const byState = {};
  let done = 0, total = 0, metered = 0;
  for (const k of kids) {
    byState[k.state] = (byState[k.state] || 0) + 1;
    const last = (k.progress || []).at(-1);
    if (last?.total != null) { done += last.done || 0; total += last.total; metered++; }
  }
  return { children: kids.length, byState,
    open: kids.filter((k) => k.state === "open").length,
    meter: metered ? { done, total } : null };
}
export function scopeParentFor(scope) {
  const root = resolve(scope);
  return list().find((t) => t.state === "open" && t.kind === "session" && t.sharedScope === root) || null;
}

// owner binding (spec casu-progress/pending owner-binding,
// oz ratified 2027-01-02): every new tx carries owner
// {type, id}; binding is by owner type, never uniform.
// terminal leaf dies with its session, delegate binds to job
// liveness, machine heartbeats, slice/feature-set/project
// stale by inactivity only. thresholds ratified: 30m
// leaf/delegate/agent idle, machine 3x declared heartbeat
// interval, 24h feature-set, 72h slice/project.
export const OWNER_TYPES = ["terminal", "delegate", "machine",
  "slice", "feature-set", "project", "agent"];
export const OWNER_IDLE_MS = { terminal: 30 * 60e3,
  delegate: 30 * 60e3, agent: 30 * 60e3,
  "feature-set": 24 * 3600e3, slice: 72 * 3600e3,
  project: 72 * 3600e3, machine: null };
export function resolveOwner({ kind = "task", owner = null,
  chat = null, origin = null, txId = null,
  env = process.env } = {}) {
  if (owner) {
    if (!OWNER_TYPES.includes(owner.type) || !owner.id)
      throw new Error(`tx owner invalid: ${JSON.stringify(owner)} (type ${OWNER_TYPES.join("|")}, id required)`);
    return { type: owner.type, id: String(owner.id),
      ...(owner.heartbeatIntervalMs
        ? { heartbeatIntervalMs: Number(owner.heartbeatIntervalMs) } : {}) };
  }
  if (env.CASU_TX_OWNER_TYPE && env.CASU_TX_OWNER_ID)
    return resolveOwner({ owner: { type: env.CASU_TX_OWNER_TYPE,
      id: env.CASU_TX_OWNER_ID,
      heartbeatIntervalMs: env.CASU_HEARTBEAT_INTERVAL_MS
        ? Number(env.CASU_HEARTBEAT_INTERVAL_MS) : null } });
  if (kind === "slice" || kind === "feature-set")
    return { type: kind, id: txId || kind };
  const delegateId = env.CASU_DELEGATE_JOB_ID || env.BIDIPOQO_JOB_ID;
  if (delegateId) return { type: "delegate", id: String(delegateId) };
  if (env.CASU_MACHINE_PRODUCER_ID)
    return { type: "machine", id: String(env.CASU_MACHINE_PRODUCER_ID),
      ...(env.CASU_HEARTBEAT_INTERVAL_MS
        ? { heartbeatIntervalMs: Number(env.CASU_HEARTBEAT_INTERVAL_MS) } : {}) };
  const sessionId = env.CASU_SHELL_SESSION_ID || env.JARVIS_SESSION_ID;
  if (sessionId) return { type: "terminal", id: String(sessionId) };
  if (kind === "session") return { type: "terminal", id: txId || "session" };
  return { type: "agent", id: String(chat || origin || "local-cli") };
}
export const ownerThresholdMs = (tx) => {
  const type = tx.owner?.type;
  if (type === "machine")
    return tx.owner.heartbeatIntervalMs
      ? 3 * Number(tx.owner.heartbeatIntervalMs) : null;
  if (type && OWNER_IDLE_MS[type] != null) return OWNER_IDLE_MS[type];
  // legacy ownerless: kind inactivity thresholds
  if (tx.kind === "slice") return OWNER_IDLE_MS.slice;
  if (tx.kind === "feature-set") return OWNER_IDLE_MS["feature-set"];
  return OWNER_IDLE_MS.terminal;
};
export const lastActivityAt = (tx) => Math.max(
  Date.parse(tx.opened) || 0,
  ...(tx.turns || []).map((t) => Date.parse(t.at) || 0),
  ...(tx.actions || []).map((a) => Date.parse(a.at) || 0),
  ...(tx.progress || []).map((e) => Date.parse(e.at) || 0),
  tx.owner?.lastHeartbeatAt ? Date.parse(tx.owner.lastHeartbeatAt) || 0 : 0);

export function open({ kind = "task", lifecycleType = null, title, parent = null, chat = null, taskTypes = [], autonomous = false, origin = null, path = null, sharedScope = null, owner = null } = {}) {
  if (!title) throw new Error("transaction requires title");
  if (!TX_KINDS.includes(kind)) throw new Error(`unknown transaction kind ${kind} (${TX_KINDS.join("|")})`);
  if (sharedScope && !parent && kind !== "session") {
    // nest under the common scope parent, creating it if none is open
    const root = resolve(sharedScope);
    parent = (scopeParentFor(root) || open({ kind: "session",
      title: `shared scope: ${root}`, path: root, sharedScope: root })).id;
  }
  let parentTx = null;
  if (parent) {
    parentTx = load(parent);
    if (parentTx.state !== "open") throw new Error(`parent transaction ${parent} is ${parentTx.state}`);
    if (KIND_RANK[parentTx.kind] && KIND_RANK[kind] && KIND_RANK[kind] >= KIND_RANK[parentTx.kind])
      throw new Error(`${kind} cannot nest under ${parentTx.kind} (slice > feature-set > feature)`);
  }
  const inferredTypes = inferTypes(path || "", title || "");
  taskTypes = [...new Set([...taskTypes, ...inferredTypes])];
  let conventions = null;
  if (taskTypes.length) {
    const r = surface(taskTypes);
    if (!r.ok) throw new Error(r.error);
    conventions = { task_types: r.task_types, matched: r.matched, surfaced: r.surfaced,
      omitted: r.omitted, entry_ids: r.entries.map((e) => e.id) };
  }
  const txId0 = id();
  const tx0 = { id: txId0, kind,
    owner: resolveOwner({ kind, owner, chat, origin, txId: txId0 }), lifecycleType: lifecycleType || (KIND_RANK[kind] ? kind : null),
    depth: parentTx ? (parentTx.depth ?? depthOf(parentTx)) + 1 : 0,
    parentKind: parentTx?.kind || null,
    ancestors: parentTx ? [parentTx.id, ...(parentTx.ancestors || [])] : [],
    ancestorKinds: parentTx ? [parentTx.kind, ...(parentTx.ancestorKinds || [])] : [], title, parent, chat, path, sharedScope: sharedScope ? resolve(sharedScope) : null, taskTypes, inferredTypes, conventions, autonomous, origin, state: "open",
    opened: now(), closed: null, turns: [], actions: [], progress: [], witnesses: [], touchedFiles: [], footprint: {}, closeResults: [], flags: [], firings: [] };
  tx0.firings.push(...fire("tx.open", { tx: tx0 }).firings);
  return save(tx0);
}

// progress surface (oz 2026-12-30): delegates/tasks emit structured
// progress events on their tx; "update?" queries status, never liveness.
// slice 2: witness poller diffs declared surfaces (logs, results dirs,
// process tables, report files) and emits these same events on change.
export const PROGRESS_STATES = ["running", "blocked", "failed", "done"];
export function progress(txId, { phase, done = null, total = null, note = "", state = "running", next = null } = {}) {
  if (!phase) throw new Error("progress requires --phase");
  if (!PROGRESS_STATES.includes(state))
    throw new Error(`unknown progress state ${state} (${PROGRESS_STATES.join("|")})`);
  for (const [k, v] of [["done", done], ["total", total]])
    if (v !== null && (!Number.isFinite(v) || v < 0))
      throw new Error(`progress --${k} must be a non-negative number`);
  if (total !== null && total === 0) throw new Error("progress --total must be > 0");
  if (done !== null && total !== null && done > total)
    throw new Error(`progress --done ${done} exceeds --total ${total}`);
  const tx = load(txId);
  if (!["open", "close-requested"].includes(tx.state))
    throw new Error(`transaction ${txId} is ${tx.state}${tx.state === "suspended" ? " (resume before reporting progress)" : ""}`);
  const rec = { at: now(), phase, done, total, note, state, next };
  (tx.progress ||= []).push(rec);
  const saved = save(tx).progress.at(-1);
  // tx progress feeds casu progress (oz 2026-12-30): one-way,
  // class agent source push, id tx:<tx-id>; casu progress
  // pushes to the central ec2 apparatus when configured.
  // infra reads central, never tx state directly. a progress
  // store failure must not lose the tx event — named, not silent.
  let feed;
  try {
    if (!progressFeedEnabled()) throw new Error("test tx store, no progress store");
    const row = progressReport({ id: `tx:${txId}`, owner: "tx",
      label: tx.title, class: "agent", source: "push", phase,
      note: note || next || null,
      done: done ?? undefined, total: total ?? undefined,
      terminal: state === "done" || state === "failed"
        ? `${state}${note ? `: ${note}` : ""}` : null });
    feed = { id: row.id, central: maybePush(row) };
  } catch (e) { feed = { error: `progress feed failed: ${e.message}` }; }
  return { tx: txId, ...saved, progress_feed: feed };
}

/** machine heartbeat on the tx record: moves
 * owner.lastHeartbeatAt only; stale reads 3x declared interval. */
export function heartbeat(txId, { atMs = Date.now(),
  heartbeatIntervalMs = null } = {}) {
  const tx = load(txId);
  if (!tx.owner) tx.owner = resolveOwner({ kind: tx.kind, txId });
  if (heartbeatIntervalMs)
    tx.owner.heartbeatIntervalMs = Number(heartbeatIntervalMs);
  tx.owner.lastHeartbeatAt = new Date(atMs).toISOString();
  save(tx);
  return { tx: txId, owner: tx.owner };
}

const ageSeconds = (iso, atMs) => Math.max(0, Math.round((atMs - Date.parse(iso)) / 1000));
export function status(txId, { atMs = Date.now(), staleAfterSeconds = null } = {}) {
  const tx = load(txId);
  const events = tx.progress || [];
  const last = events.at(-1) || null;
  const age = last ? ageSeconds(last.at, atMs) : ageSeconds(tx.opened, atMs);
  // terminal projection (slice 0, oz 2027-01-02): a sealed/aborted/
  // suspended tx's current phase/state is its terminal state, never
  // the last progress event's running phase. prior phases stay in
  // history (tx.progress) and surface as lastPhase/lastProgressState.
  const terminal = !["open", "close-requested"].includes(tx.state);
  // idle-alive (ratified thresholds): owner-type threshold,
  // explicit staleAfterSeconds overrides. suspended/terminal
  // never idle/stale. idle is waiting, never "still running".
  const thresholdMs = staleAfterSeconds != null
    ? staleAfterSeconds * 1000 : ownerThresholdMs(tx);
  const idleMs = atMs - lastActivityAt(tx);
  const idle = tx.state === "open" && thresholdMs != null
    && idleMs > thresholdMs;
  return { id: tx.id, kind: tx.kind, title: tx.title, state: tx.state,
    owner: tx.owner || null,
    idle: idle ? { idle: true,
      reason: `no activity for ${fmtAge(Math.round(idleMs / 1000))} past ${tx.owner?.type || "legacy"} threshold ${fmtAge(Math.round(thresholdMs / 1000))}; waiting on owner update`,
      severity: idleMs > 4 * thresholdMs ? "escalated" : "idle",
      thresholdMs, idleMs,
      prompt: "worker: report progress or suspend with waiting reason" } : null,
    depth: tx.depth ?? depthOf(tx), parentKind: tx.parentKind || null,
    rollup: progressRollup(txId),
    suspended: tx.state === "suspended"
      ? { reason: tx.suspendReason || "", resumeCondition: tx.resumeCondition || "" } : null,
    autonomous: !!tx.autonomous, parent: tx.parent || null,
    phase: terminal ? tx.state : last?.phase || null,
    progressState: terminal ? tx.state : last?.state || null,
    lastPhase: last?.phase || null, lastProgressState: last?.state || null,
    meter: last && last.total !== null
      ? { done: last.done, total: last.total,
          percent: last.done === null ? null : Math.round((last.done / last.total) * 100) }
      : null,
    note: last?.note || null,
    next: [...events].reverse().find((e) => e.next)?.next || null,
    problems: events.filter((e) => e.state === "failed" || e.state === "blocked")
      .map((e) => ({ at: e.at, phase: e.phase, state: e.state, note: e.note })),
    events: events.length, lastEventAt: last?.at || null,
    actions: (tx.actions || []).length,
    auto: autoStatus(tx, { nowMs: atMs }),
    lastConcrete: autoStatus(tx, { nowMs: atMs }).fact?.lastConcrete || null,
    filesTouched: autoStatus(tx, { nowMs: atMs }).fact?.filesTouched || [],
    freshnessMs: autoStatus(tx, { nowMs: atMs }).freshnessMs,
    lastExit: autoStatus(tx, { nowMs: atMs }).fact?.exit ?? null,
    lastEventAgeSeconds: age,
    stale: idle,
    staleAfterSeconds: thresholdMs == null ? null
      : Math.round(thresholdMs / 1000) };
}
export function statusOpen(opts = {}) {
  return list().filter(isActive).map((t) => status(t.id, opts));
}
const fmtAge = (s) => s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m`
  : s < 172800 ? `${(s / 3600).toFixed(1)}h` : `${(s / 86400).toFixed(1)}d`;
export function formatStatus(rows) {
  const one = (r) => {
    const meter = r.meter ? ` ${r.meter.done ?? "?"}/${r.meter.total}` +
      (r.meter.percent !== null ? ` (${r.meter.percent}%)` : "") : "";
    const lines = [`${r.id} [${r.kind}/${r.state}] ${r.title}`,
      `  phase: ${r.phase || "(none reported)"}${meter}` +
      (r.progressState ? ` state=${r.progressState}` : "") +
      ` last-event ${fmtAge(r.lastEventAgeSeconds)} ago` +
      (r.stale ? ` STALE (>${fmtAge(r.staleAfterSeconds)} without progress)` : "") +
      (r.suspended ? ` SUSPENDED: ${r.suspended.reason} (resume: ${r.suspended.resumeCondition || "unspecified"})` : "")];
    if (r.owner) lines.push(`  owner: ${r.owner.type}:${r.owner.id}`);
    if (r.idle) lines.push(`  IDLE/WAITING (${r.idle.severity}): ${r.idle.reason}`);
    if (r.note) lines.push(`  note: ${r.note}`);
    for (const p of r.problems) lines.push(`  ${p.state}: [${p.phase}] ${p.note}`);
    if (r.next) lines.push(`  next: ${r.next}`);
    return lines.join("\n");
  };
  return (Array.isArray(rows) ? rows : [rows]).map(one).join("\n") || "(no open transactions)";
}

// witness poller (slice 2, oz 2026-12-30): for work that cannot or will
// not report itself. a tx declares surfaces; poll snapshots them, diffs
// against the snapshot persisted on the tx, and emits progress events
// only on change. dumb supervisor: the poller holds no state of its own,
// restart resumes from the persisted snapshot with no duplicate events.
// surface spec: <kind>:<target>[?phase=P&total=N&pattern=R&field=a.b&
// label=L&next=N&state=S] — cli flags override query params.
// kinds: dir (file set+sizes, count is the meter), file (exists/size/
// mtime), log (regex match count + last match), json (field value;
// number or key-count is the meter), proc (cmdline substring presence),
// cmd (probe command exit + expected-pattern match).
export const WITNESS_KINDS = ["dir", "file", "log", "json", "proc", "cmd"];
export function parseSurface(spec, defaults = {}) {
  if (!spec || typeof spec !== "string") throw new Error("witness requires --surface <kind>:<target>");
  const ci = spec.indexOf(":");
  if (ci < 1) throw new Error(`bad witness surface ${spec} (want <kind>:<target>, kinds ${WITNESS_KINDS.join("|")})`);
  const kind = spec.slice(0, ci);
  if (!WITNESS_KINDS.includes(kind))
    throw new Error(`unknown witness surface kind ${kind} (${WITNESS_KINDS.join("|")})`);
  let target = spec.slice(ci + 1);
  const params = {};
  const qi = target.indexOf("?");
  if (qi >= 0) {
    for (const [k, v] of new URLSearchParams(target.slice(qi + 1))) params[k] = v;
    target = target.slice(0, qi);
  }
  if (!target) throw new Error(`witness surface ${spec} has empty target`);
  const get = (k) => defaults[k] ?? params[k] ?? null;
  const totalRaw = get("total");
  const total = totalRaw === null ? null : Number(totalRaw);
  if (total !== null && (!Number.isInteger(total) || total <= 0))
    throw new Error(`witness --total must be a positive integer, got ${totalRaw}`);
  const pattern = get("pattern");
  if (pattern) { try { new RegExp(pattern); } catch (e) { throw new Error(`bad witness --pattern: ${e.message}`); } }
  if (kind === "log" && !pattern) throw new Error("witness log surface requires --pattern");
  const state = get("state") || "running";
  if (!PROGRESS_STATES.includes(state))
    throw new Error(`unknown witness --state ${state} (${PROGRESS_STATES.join("|")})`);
  return { kind, target, phase: get("phase") || kind, total, pattern,
    field: get("field"), label: get("label") || `${kind}:${target}`,
    next: get("next"), state,
    completeAtTotal: !(defaults.completeAtTotal === false || params.complete === "0") };
}

export function witnessAdd(txId, specs, defaults = {}) {
  const list = (Array.isArray(specs) ? specs : [specs]).filter(Boolean);
  if (!list.length) throw new Error("witness add requires at least one --surface");
  const parsed = list.map((s) => parseSurface(s, defaults));
  const tx = load(txId);
  if (tx.state !== "open") throw new Error(`transaction ${txId} is ${tx.state}`);
  tx.witnesses ||= [];
  const added = parsed.map((p) => {
    const w = { id: "wit-" + hash(txId + p.kind + p.target + now() + Math.random()).slice(0, 8),
      ...p, addedAt: now(), snapshot: null, lastPolledAt: null, lastChangeAt: null };
    tx.witnesses.push(w);
    return w;
  });
  save(tx);
  return { tx: txId, added: added.map(({ snapshot, ...w }) => w) };
}
export function witnessList(txId) {
  const tx = load(txId);
  return { tx: txId, witnesses: (tx.witnesses || []).map((w) => ({
    id: w.id, kind: w.kind, target: w.target, phase: w.phase, total: w.total,
    pattern: w.pattern, field: w.field, label: w.label,
    addedAt: w.addedAt, lastPolledAt: w.lastPolledAt, lastChangeAt: w.lastChangeAt,
    snapshot: w.snapshot })) };
}
export function witnessRemove(txId, ref) {
  if (!ref) throw new Error("witness remove requires a witness id or --surface <spec>");
  const tx = load(txId);
  const before = (tx.witnesses || []).length;
  tx.witnesses = (tx.witnesses || []).filter((w) =>
    w.id !== ref && `${w.kind}:${w.target}` !== ref);
  if (tx.witnesses.length === before) throw new Error(`unknown witness ${ref} on ${txId}`);
  save(tx);
  return { tx: txId, removed: before - tx.witnesses.length, remaining: tx.witnesses.length };
}

function snapshotSurface(w) {
  try {
    if (w.kind === "dir") {
      if (!existsSync(w.target)) return { exists: false, files: {} };
      const files = {};
      for (const name of readdirSync(w.target).sort()) {
        try { const st = statSync(join(w.target, name)); if (st.isFile()) files[name] = st.size; } catch {}
      }
      return { exists: true, files };
    }
    if (w.kind === "file") {
      if (!existsSync(w.target)) return { exists: false };
      const st = statSync(w.target);
      return { exists: true, size: st.size, mtimeMs: Math.round(st.mtimeMs) };
    }
    if (w.kind === "log") {
      if (!existsSync(w.target)) return { exists: false, matches: 0, last: null };
      const re = new RegExp(w.pattern, "g");
      const lines = readFileSync(w.target, "utf8").split("\n");
      let matches = 0, last = null;
      for (const line of lines) { const m = line.match(re); if (m) { matches += m.length; last = line.trim().slice(0, 200); } }
      return { exists: true, matches, last };
    }
    if (w.kind === "json") {
      if (!existsSync(w.target)) return { exists: false, value: null };
      let v = JSON.parse(readFileSync(w.target, "utf8"));
      if (w.field) for (const k of w.field.split(".")) v = v?.[k];
      return { exists: true, value: v === undefined ? null : v };
    }
    if (w.kind === "proc") {
      const r = spawnSync("ps", ["-eo", "args="], { encoding: "utf8", timeout: 10000 });
      if (r.status !== 0) return { error: `ps exit ${r.status}` };
      const hits = r.stdout.split("\n").map((s) => s.trim()).filter((s) =>
        s && s.includes(w.target) && !s.includes("tx witness") && !s.startsWith("ps "));
      return { present: hits.length > 0, count: hits.length,
        cmds: [...new Set(hits.map((h) => hash(h).slice(0, 12)))].sort() };
    }
    if (w.kind === "cmd") {
      const r = spawnSync(w.target, { shell: true, encoding: "utf8", timeout: 30000 });
      const out = ((r.stdout || "") + (r.stderr || "")).slice(-2000);
      return { exit: r.status, matched: w.pattern ? new RegExp(w.pattern).test(out) : null,
        tail: out.trim().split("\n").at(-1)?.slice(0, 200) || "" };
    }
  } catch (e) { return { error: String(e.message || e).slice(0, 300) }; }
  throw new Error(`unknown witness surface kind ${w.kind}`);
}

// meter reading for a snapshot, or null when the surface is not countable
function witnessMeter(w, snap) {
  if (!snap || snap.error) return null;
  if (w.kind === "dir") return Object.keys(snap.files || {}).length;
  if (w.kind === "log") return snap.matches;
  if (w.kind === "json") {
    if (typeof snap.value === "number") return snap.value;
    if (snap.value && typeof snap.value === "object") return Object.keys(snap.value).length;
  }
  return null;
}
function witnessNote(w, prev, snap) {
  const base = w.label;
  if (snap.error) return `${base}: probe error ${snap.error}`;
  if (prev === null) { // baseline
    const m = witnessMeter(w, snap);
    return `${base}: witness baseline` + (m !== null ? ` ${m}${w.total ? "/" + w.total : ""}` : "") +
      (snap.exists === false ? " (absent)" : "") +
      (w.kind === "proc" ? (snap.present ? ` present x${snap.count}` : " absent") : "") +
      (w.kind === "cmd" ? ` exit=${snap.exit}` + (snap.matched !== null ? ` matched=${snap.matched}` : "") : "");
  }
  if (w.kind === "dir") {
    const a = prev.files || {}, b = snap.files || {};
    const added = Object.keys(b).filter((f) => !(f in a));
    const removed = Object.keys(a).filter((f) => !(f in b));
    const changed = Object.keys(b).filter((f) => f in a && a[f] !== b[f]);
    return `${base}: ${Object.keys(b).length}${w.total ? "/" + w.total : ""} files` +
      (added.length ? ` +${added.join(",")}` : "") +
      (removed.length ? ` -${removed.join(",")}` : "") +
      (changed.length ? ` ~${changed.join(",")}` : "");
  }
  if (w.kind === "file") return snap.exists
    ? `${base}: ${prev.exists ? "changed" : "appeared"} size=${snap.size}`
    : `${base}: disappeared`;
  if (w.kind === "log") return `${base}: ${snap.matches} match(es) of /${w.pattern}/` +
    (snap.last ? ` last: ${snap.last}` : "");
  if (w.kind === "json") return `${base}: ${w.field || "value"}=${JSON.stringify(snap.value)?.slice(0, 200)}`;
  if (w.kind === "proc") return snap.present
    ? `${base}: present x${snap.count}` : `${base}: gone`;
  if (w.kind === "cmd") return `${base}: exit=${snap.exit}` +
    (snap.matched !== null ? ` matched=${snap.matched}` : "") +
    (snap.tail ? ` ${snap.tail}` : "");
  return `${base}: changed`;
}

export function witnessPoll(txId, { atMs = Date.now() } = {}) {
  const tx = load(txId);
  if (tx.state !== "open") throw new Error(`transaction ${txId} is ${tx.state}`);
  const witnesses = tx.witnesses || [];
  if (!witnesses.length) throw new Error(`transaction ${txId} has no witnesses (casu tx witness add ${txId} --surface <kind>:<target>)`);
  const changed = [];
  let unchanged = 0;
  for (const w of witnesses) {
    const snap = snapshotSurface(w);
    const prev = w.snapshot;
    w.lastPolledAt = now();
    if (prev !== null && JSON.stringify(prev) === JSON.stringify(snap)) { unchanged++; continue; }
    const meter = witnessMeter(w, snap);
    const done = meter === null ? null : (w.total ? Math.min(meter, w.total) : meter);
    let state = snap.error ? "blocked" : w.state;
    if (w.completeAtTotal && w.total && meter !== null && meter >= w.total) state = "done";
    if (w.kind === "proc" && prev?.present && !snap.present && state === "running") state = "done";
    const rec = { at: now(), phase: w.phase, done, total: w.total,
      note: witnessNote(w, prev, snap), state, next: w.next, witness: w.id };
    (tx.progress ||= []).push(rec);
    w.snapshot = snap;
    w.lastChangeAt = rec.at;
    changed.push(rec);
  }
  save(tx);
  const last = (tx.progress || []).at(-1) || null;
  return { tx: txId, polledAt: now(), changed, unchanged,
    events: (tx.progress || []).length,
    lastEventAt: last?.at || null,
    lastEventAgeSeconds: last ? ageSeconds(last.at, atMs) : null };
}
export function formatWitnessPoll(r) {
  if (!r.changed.length)
    return `${r.tx}: no change (${r.unchanged} surface(s) unchanged, last event ${r.lastEventAgeSeconds === null ? "never" : fmtAge(r.lastEventAgeSeconds) + " ago"})`;
  return r.changed.map((e) =>
    `${r.tx} [${e.phase}]${e.total ? ` ${e.done}/${e.total}` : ""} state=${e.state} ${e.note}`).join("\n");
}

// foreground loop; background use is the caller backgrounding this.
// holds no state beyond the tx record, so killing/restarting is safe.
export async function witnessRun(txId, { intervalSeconds = 30, maxPolls = Infinity,
  sleep = (ms) => new Promise((res) => setTimeout(res, ms)),
  onPoll = null, shouldStop = () => false } = {}) {
  if (!(intervalSeconds > 0)) throw new Error("witness run --interval must be > 0 seconds");
  let polls = 0, changes = 0;
  while (polls < maxPolls && !shouldStop()) {
    const r = witnessPoll(txId);
    polls++; changes += r.changed.length;
    if (onPoll) onPoll(r);
    if (polls >= maxPolls || shouldStop()) break;
    await sleep(intervalSeconds * 1000);
  }
  return { tx: txId, polls, changes };
}

export function turn(txId, { ask = "", decision = "", action = "" } = {}) {
  const tx = load(txId);
  if (tx.state !== "open") throw new Error(`transaction ${txId} is ${tx.state}`);
  tx.turns.push({ at: now(), ask, decision, action });
  (tx.firings ||= []).push(...fire("tx.turn", { tx }).firings);
  return save(tx);
}

function snapshotRepo(tx, cwd) {
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  if (top.status !== 0) return null;
  const root = top.stdout.trim();
  if (!tx.footprint[root]) {
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
    const status = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout;
    tx.footprint[root] = { kind: "repo", head, dirtyAtOpen: status.split("\n").filter(Boolean) };
  }
  return root;
}

// scope adapters: dispatch table by scope kind. repo = git footprint;
// directory = recursive file snapshot (hash+size), diff at close.
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist"]);
export function snapshotDirectory(dir) {
  const files = {};
  const walk = (d) => {
    let entries = [];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(join(d, e.name)); continue; }
      if (!e.isFile()) continue;
      const full = join(d, e.name);
      try {
        const st = statSync(full);
        files[relative(dir, full)] = { size: st.size,
          hash: st.size <= 5 * 1024 * 1024 ? hash(readFileSync(full)) : null };
      } catch {}
    }
  };
  walk(dir);
  return files;
}
export function diffDirectory(before, after) {
  const added = [], removed = [], changed = [];
  for (const f of Object.keys(after)) {
    if (!(f in before)) added.push(f);
    else if (before[f].hash !== after[f].hash || before[f].size !== after[f].size) changed.push(f);
  }
  for (const f of Object.keys(before)) if (!(f in after)) removed.push(f);
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
}
export const SCOPE_ADAPTERS = {
  repo: { snapshot: (tx, cwd) => snapshotRepo(tx, cwd) },
  directory: { snapshot: (tx, cwd) => {
    const dir = resolve(cwd);
    if (!tx.footprint[dir]) tx.footprint[dir] = { kind: "directory", files: snapshotDirectory(dir) };
    return dir;
  } },
};

// scope kinds beyond repos (spec footprint): service/registry/queue/
// calendar. each adapter snapshots records {id: hash} lazily on first
// touch; refresh at close diffs added/removed/changed, catching side
// effects the action record missed. providers injectable for tests;
// defaults read the live surfaces (queue local store, registry api,
// agenda api, switch ledger + optional service health url).
export const RECORD_SCOPE_KINDS = ["service", "registry", "queue", "calendar"];
export function diffRecords(before = {}, after = {}) {
  const added = [], removed = [], changed = [];
  for (const k of Object.keys(after)) {
    if (!(k in before)) added.push(k);
    else if (before[k] !== after[k]) changed.push(k);
  }
  for (const k of Object.keys(before)) if (!(k in after)) removed.push(k);
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
}
const recordHashes = (records) => Object.fromEntries(
  Object.entries(records).map(([k, v]) => [k, hash(JSON.stringify(v))]));
async function fetchJson(opts, url, headers = {}) {
  const f = opts.fetch || fetch;
  const r = await f(url, { headers: { accept: "application/json", ...headers } });
  if (!r.ok) throw new Error(`GET ${url} -> ${r.status}`);
  return r.json();
}
function tokenFile(rel) {
  const p = join(process.env.HOME || "", ".config", rel);
  return existsSync(p) ? readFileSync(p, "utf8").trim() || null : null;
}
export const SCOPE_PROVIDERS = {
  queue: async (target, opts = {}) => {
    const p = opts.queueStore || process.env.CASU_QUEUE_STORE
      || join(import.meta.dirname, "..", "snapshots", "queue.json");
    const items = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : [];
    return Object.fromEntries(items.filter((i) => !target || target === "all" || i.id === target)
      .map((i) => [i.id, i]));
  },
  registry: async (target, opts = {}) => {
    const base = opts.base || process.env.CASU_API_URL || "https://api.casuconsulto.click";
    const body = await fetchJson(opts, `${base}/registry/projects.json`);
    const rows = Array.isArray(body) ? body : body.projects || [];
    return Object.fromEntries(rows.filter((r) => !target || target === "all" || r.id === target)
      .map((r) => [r.id, r]));
  },
  calendar: async (target, opts = {}) => {
    const token = opts.token || process.env.CASU_AGENDA_TOKEN || tokenFile("agenda/read-token");
    if (!token) throw new Error("calendar scope: agenda token missing (CASU_AGENDA_TOKEN or ~/.config/agenda/read-token)");
    const base = opts.base || process.env.CASU_API_URL || "https://api.casuconsulto.click";
    const body = await fetchJson(opts, `${base}/agenda/events.json`,
      { authorization: `Bearer ${token}` });
    return Object.fromEntries((body.events || [])
      .filter((e) => !target || target === "all" || e.date === target)
      .map((e, i) => [e.id || `${e.date}T${e.time || ""}:${e.title || i}`, e]));
  },
  service: async (target, opts = {}) => {
    const records = {};
    const p = opts.switchesPath || join(import.meta.dirname, "..", "snapshots", "switches.json");
    if (existsSync(p)) {
      const raw = JSON.parse(readFileSync(p, "utf8"));
      const rows = Array.isArray(raw) ? raw : raw.switches || Object.entries(raw)
        .map(([id, v]) => ({ id, ...(typeof v === "object" ? v : { value: v }) }));
      for (const r of rows) {
        const key = r.id || r.slug || r.name;
        if (key && (!target || target === "all" || key === target)) records[key] = r;
      }
    }
    if (target && /^https?:\/\//.test(target)) {
      const f = opts.fetch || fetch;
      try {
        const r = await f(target);
        records[target] = { status: r.status, bodyHash: hash(await r.text()) };
      } catch (e) { records[target] = { unreachable: String(e.message || e) }; }
    }
    return records;
  },
};
for (const kind of RECORD_SCOPE_KINDS)
  SCOPE_ADAPTERS[kind] = { records: true, provider: SCOPE_PROVIDERS[kind], diff: diffRecords };

/** lazy first-touch snapshot of a record scope into the footprint. */
export async function touchScope(txId, kind, target = "all", opts = {}) {
  if (!RECORD_SCOPE_KINDS.includes(kind))
    throw new Error(`unknown record scope kind ${kind} (${RECORD_SCOPE_KINDS.join("|")})`);
  const tx = load(txId);
  if (tx.state !== "open") throw new Error(`transaction ${txId} is ${tx.state}`);
  const key = `${kind}:${target}`;
  if (!tx.footprint[key]) {
    const provider = opts.provider || SCOPE_PROVIDERS[kind];
    const records = await provider(target, opts);
    tx.footprint[key] = { kind, target, records: recordHashes(records),
      count: Object.keys(records).length, at: now() };
    save(tx);
  }
  return { scope: key, kind, target, count: tx.footprint[key].count };
}

/** re-snapshot every record scope in the footprint; diff vs first touch. */
export async function refreshScopes(txId, opts = {}) {
  const tx = load(txId);
  tx.scopeDiffs ||= {};
  for (const [key, fp] of Object.entries(tx.footprint)) {
    if (!RECORD_SCOPE_KINDS.includes(fp.kind)) continue;
    try {
      const provider = opts.providers?.[fp.kind] || opts.provider || SCOPE_PROVIDERS[fp.kind];
      const records = await provider(fp.target, opts);
      tx.scopeDiffs[key] = diffRecords(fp.records, recordHashes(records));
    } catch (e) {
      tx.scopeDiffs[key] = { error: String(e.message || e) };
      tx.flags.push({ class: "warning", kind: "scope-refresh", detail: `${key}: ${e.message}` });
    }
  }
  save(tx);
  return tx.scopeDiffs;
}

export function doAction(txId, { command, provenance, cwd = process.cwd(),
  retain = false, summary = null } = {}) {
  if (!provenance) throw new Error("refused: action requires provenance");
  const tx = load(txId);
  if (tx.state !== "open") throw new Error(`transaction ${txId} is ${tx.state}`);
  if (!command) throw new Error("refused: action requires command");
  const flags = [];
  const pointer = provenance.match(/[\w./-]+\.md/);
  if (pointer && !existsSync(join(cwd, pointer[0])) && !existsSync(pointer[0]))
    flags.push({ class: "warning", kind: "dangling-provenance", detail: pointer[0] });
  const repo = snapshotRepo(tx, cwd);
  const scope = repo ? { kind: "repo", root: repo }
    : { kind: "directory", root: SCOPE_ADAPTERS.directory.snapshot(tx, cwd) };
  const started = Date.now();
  const r = spawnSync("bash", ["-c", command],
    { cwd, encoding: "buffer", maxBuffer: 16 * 1024 * 1024 });
  const capture = new OutputCapture({ retain });
  if (r.stdout) capture.write(r.stdout);
  if (r.stderr) capture.write(r.stderr);
  const action = buildAction({ command, cwd, exit: r.status,
    signal: r.signal || null, durationMs: Date.now() - started,
    capture, provenance, summary, source: "casu-do" });
  action.repo = repo; action.scope = scope; action.flags = flags;
  if (retain) action._retain = true;
  const rec = appendAction(tx, action, { store: STORE });
  tx.flags.push(...flags);
  save(tx);
  return rec;
}

/** streaming do: output never whole-buffered (capture-record). */
export async function doActionAsync(txId, { command, provenance,
  cwd = process.cwd(), retain = false, summary = null,
  onRunning = null } = {}) {
  if (!provenance) throw new Error("refused: action requires provenance");
  const tx = load(txId);
  if (tx.state !== "open") throw new Error(`transaction ${txId} is ${tx.state}`);
  if (!command) throw new Error("refused: action requires command");
  const flags = [];
  const pointer = provenance.match(/[\w./-]+\.md/);
  if (pointer && !existsSync(join(cwd, pointer[0])) && !existsSync(pointer[0]))
    flags.push({ class: "warning", kind: "dangling-provenance", detail: pointer[0] });
  const repo = snapshotRepo(tx, cwd);
  const scope = repo ? { kind: "repo", root: repo }
    : { kind: "directory", root: SCOPE_ADAPTERS.directory.snapshot(tx, cwd) };
  const { capture, exit, signal, durationMs } =
    await captureExec(command, { cwd, retain, onRunning });
  const fresh = load(txId);
  const action = buildAction({ command, cwd, exit, signal, durationMs,
    capture, provenance, summary, source: "casu-do" });
  action.repo = repo; action.scope = scope; action.flags = flags;
  if (retain) action._retain = true;
  const rec = appendAction(fresh, action, { store: STORE });
  fresh.flags.push(...flags);
  save(fresh);
  return rec;
}

/** captured action from cash/delegate exec (capture-record):
 * action arrives scrubbed+glossed from the capture surface;
 * re-scrubbed here fail-closed before it lands on the tx. */
export function recordCapturedAction(txId, action = {}) {
  const tx = load(txId);
  if (tx.state !== "open")
    return { recorded: false, reason: `transaction ${txId} is ${tx.state}` };
  const rec = appendAction(tx, {
    ...action,
    command: scrubCommand(action.command || (action.argv || []).join(" ")),
    argv: undefined,
  }, { store: STORE });
  tx.touchedFiles = [...new Set([...(tx.touchedFiles || []),
    ...(rec.extract?.paths || []), ...(rec.dirtyDelta || [])])];
  try { pruneExpiredBlobs(STORE); } catch {}
  save(tx);
  return { recorded: true, tx: txId, action: rec };
}

export function recordTxBypass(entry = {}) {
  return recordBypass(STORE, entry);
}

/** tx bound to a cash session / delegate job: explicit env id
 * wins, else owner terminal:<session> / delegate:<job>. */
export function boundTx({ session = null, job = null,
  env = process.env } = {}) {
  if (env.CASU_TX_ID) {
    try { const t = load(env.CASU_TX_ID);
      if (t.state === "open") return t; } catch {}
  }
  return list().filter((t) => t.state === "open" && t.owner &&
    ((session && t.owner.type === "terminal" && t.owner.id === session) ||
     (job && t.owner.type === "delegate" && t.owner.id === job)))
    .at(-1) || null;
}

export const repoRoots = (tx) => Object.entries(tx.footprint).filter(([, v]) => v.kind === "repo").map(([k]) => k);

// union footprint over tx + descendants, attribution by action record.
// directory overlaps = same file in >1 child's diff, named not merged away.
export function reconcile(txId) {
  const tx = load(txId);
  const all = [tx, ...descendants(txId)];
  const scopes = {};
  for (const t of all) {
    for (const [root, fp] of Object.entries(t.footprint || {})) {
      const s = scopes[root] ||= { kind: fp.kind, txIds: [], actions: [], overlaps: [] };
      if (!s.txIds.includes(t.id)) s.txIds.push(t.id);
      for (const a of t.actions || [])
        if (a.scope?.root === root || a.repo === root)
          s.actions.push({ tx: t.id, command: a.command, exit: a.exit, at: a.at });
      if (fp.kind === "directory") {
        const diff = t.scopeDiffs?.[root] || diffDirectory(fp.files, snapshotDirectory(root));
        s.diff ||= { added: {}, removed: {}, changed: {} };
        for (const k of ["added", "removed", "changed"])
          for (const f of diff[k]) (s.diff[k][f] ||= []).push(t.id);
      }
      if (fp.kind === "repo") {
        s.heads ||= {}; s.heads[t.id] = fp.head;
        s.dirtyNow = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" })
          .stdout.split("\n").filter(Boolean);
      }
    }
  }
  for (const s of Object.values(scopes)) {
    if (!s.diff) continue;
    const seen = {};
    for (const k of ["added", "removed", "changed"])
      for (const [f, txs] of Object.entries(s.diff[k])) {
        s.diff[k][f] = txs;
        if (txs.length > 1) s.overlaps.push({ file: f, change: k, txIds: txs });
        seen[f] = true;
      }
    for (const k of ["added", "removed", "changed"])
      s.diff[k] = Object.fromEntries(Object.entries(s.diff[k]).sort());
  }
  return { tx: txId, sharedScope: tx.sharedScope || null,
    children: all.slice(1).map((t) => ({ id: t.id, parent: t.parent, kind: t.kind,
      title: t.title, state: t.state, turns: t.turns.length,
      actions: t.actions.length, flags: t.flags.length })),
    scopes };
}

export function summary(txId) {
  const tx = load(txId);
  const kids = descendants(txId);
  return { id: tx.id, kind: tx.kind, title: tx.title, state: tx.state,
    sharedScope: tx.sharedScope || null,
    turns: (tx.turns||[]).length, actions: (tx.actions||[]).length, flags: (tx.flags||[]).length,
    children: kids.map((t) => ({ id: t.id, parent: t.parent, kind: t.kind, title: t.title,
      state: t.state, turns: (t.turns||[]).length, actions: (t.actions||[]).length, flags: (t.flags||[]).length })),
    rollup: progressRollup(txId),
    totals: { transactions: 1 + kids.length,
      turns: (tx.turns||[]).length + kids.reduce((n, t) => n + (t.turns||[]).length, 0),
      actions: (tx.actions||[]).length + kids.reduce((n, t) => n + (t.actions||[]).length, 0),
      flags: (tx.flags||[]).length + kids.reduce((n, t) => n + (t.flags||[]).length, 0) } };
}

// open siblings (same parent) whose footprint touches root: committing now
// would sweep their unsealed work, so child close defers to parent close.
function openSiblingsSharing(tx, root) {
  if (!tx.parent) return [];
  const siblings = children(tx.parent).filter((s) => s.id !== tx.id && s.state === "open"
    && root in (s.footprint || {}));
  if (siblings.length) return siblings;
  // under a scope parent, parent close always commits the union: even the
  // last child committing would sweep siblings' sealed work into its commit
  try { if (load(tx.parent).sharedScope) return [{ id: tx.parent }]; } catch {}
  return [];
}
const unionRepoRoots = (tx) => [...new Set([tx, ...descendants(tx.id)].flatMap(repoRoots))];

// close modules: dispatch table, scope+conditions+prerequisites declared.
export const CLOSE_MODULES = {
  "git-commit": {
    scope: "repo", flagClass: "error",
    prerequisites: (tx) => unionRepoRoots(tx).length > 0,
    // hierarchy kinds never take the blunt add-A path: feature/
    // feature-set auto-commit scoped touched files via lifecycle
    // binding; slice is a claim, not a git op (oz 2027-01-01).
    condition: (tx) => tx.kind === "task" || tx.kind === "prototype"
      || (tx.kind === "session" && descendants(tx.id).length > 0),
    run(tx, { message }) {
      const results = [];
      for (const root of unionRepoRoots(tx)) {
        const siblings = openSiblingsSharing(tx, root);
        if (siblings.length) { results.push({ repo: root, result: "deferred-shared-scope",
          parent: tx.parent, openSiblings: siblings.map((s) => s.id) }); continue; }
        const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout.trim();
        if (!dirty) { results.push({ repo: root, result: "clean" }); continue; }
        if (!message) throw new Error(`close requires --message to commit ${root}`);
        spawnSync("git", ["add", "-A"], { cwd: root, encoding: "utf8" });
        const c = spawnSync("git", ["commit", "-m", message], { cwd: root, encoding: "utf8" });
        if (c.status !== 0) throw new Error(`commit failed in ${root}: ${(c.stderr || c.stdout).slice(0, 300)}`);
        results.push({ repo: root, result: "committed",
          head: spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim() });
      }
      return results;
    },
  },
  "tests-gate": {
    scope: "repo", flagClass: "error",
    prerequisites: () => true,
    condition: (tx) => tx.kind === "feature-set",
    run(tx, opts = {}) {
      if (opts.testsGreen === true) return { result: "tests-green", via: "declared" };
      const cmd = opts.testCommand || tx.testCommand;
      if (cmd) {
        const r = spawnSync("bash", ["-c", cmd],
          { cwd: opts.cwd || tx.path || process.cwd(), encoding: "utf8", timeout: 300000 });
        if (r.status !== 0) throw new Error(`tests gate failed: ${cmd} exit ${r.status}: ${(r.stdout || "").slice(-200)}${(r.stderr || "").slice(-200)}`);
        return { result: "tests-green", via: cmd };
      }
      const acted = (tx.actions || []).some((a) => /test/.test(a.command) && a.exit === 0);
      if (acted) return { result: "tests-green", via: "recorded test action" };
      throw new Error("feature-set close requires tests gate: --tests-green, --test-command <cmd>, or a recorded passing test action");
    },
  },
  "slice-digest": {
    scope: "chat", flagClass: "error",
    prerequisites: () => true,
    condition: (tx) => tx.kind === "slice",
    run(tx, opts = {}) {
      const digest = opts.digest || opts.message;
      if (!digest) throw new Error("slice close requires --digest naming blockers verified (claim, not a git op)");
      return { result: "digest", digest, rollup: progressRollup(tx.id) };
    },
  },
  "git-push": {
    scope: "repo", flagClass: "error",
    prerequisites: (tx) => unionRepoRoots(tx).length > 0,
    condition: (tx) => tx.kind === "feature-set",
    run(tx) {
      const results = [];
      for (const root of unionRepoRoots(tx)) {
        const siblings = openSiblingsSharing(tx, root);
        if (siblings.length) { results.push({ repo: root, result: "deferred-shared-scope",
          parent: tx.parent, openSiblings: siblings.map((s) => s.id) }); continue; }
        const p = spawnSync("git", ["push", "origin", "HEAD"], { cwd: root, encoding: "utf8" });
        if (p.status !== 0) throw new Error(`push failed in ${root}: ${(p.stderr || "").slice(0, 300)}`);
        results.push({ repo: root, result: "pushed" });
      }
      return results;
    },
  },
  "session-summary": {
    scope: "chat", flagClass: "warning",
    prerequisites: () => true,
    condition: (tx) => tx.kind === "session",
    run(tx, opts = {}) {
      const decisions = tx.turns.map((t) => t.decision).filter(Boolean);
      const summaryPath = opts.summaryPath || process.env.CASU_SESSION_SUMMARIES
        || join(import.meta.dirname, "..", "kb", "session-summaries.md");
      mkdirSync(join(summaryPath, ".."), { recursive: true });
      if (!existsSync(summaryPath))
        writeFileSync(summaryPath, "# session summaries\n\nappended by casu tx session close.\n");
      const kids = descendants(tx.id);
      const lines = [`\n## ${now().slice(0, 10)} ${tx.title} (${tx.id})`, "",
        `- turns: ${tx.turns.length}, actions: ${tx.actions.length}, flags: ${tx.flags.length}`,
        ...decisions.map((d) => `- decision: ${d}`),
        ...tx.actions.map((a) => `- action: ${a.command} (exit ${a.exit})`),
        ...kids.map((k) => `- child ${k.id} [${k.kind}/${k.state}] ${k.title}: turns ${k.turns.length}, actions ${k.actions.length}, flags ${k.flags.length}`),
        ...kids.flatMap((k) => k.turns.map((t) => t.decision).filter(Boolean)
          .map((d) => `- child decision (${k.id}): ${d}`)), ""];
      appendFileSync(summaryPath, lines.join("\n"));
      return { turns: tx.turns.length, decisions, actions: tx.actions.length,
        children: kids.map((k) => k.id), summaryPath };
    },
  },
};

const CLOSE_OPTS = ["message", "digest", "testsGreen", "testCommand", "summaryPath", "cwd", "via"];
/** parent close defers (oz 2027-01-01): seals when last child
 * closes/aborts. called after every terminal transition. */
function sealParentIfReady(tx) {
  if (!tx.parent) return null;
  let parent; try { parent = load(tx.parent); } catch { return null; }
  if (parent.state !== "close-requested") return null;
  if (descendants(parent.id).some(isActive)) return null;
  return close(parent.id, { ...(parent.closeOpts || {}), via: "deferred-parent-close" });
}
export function close(txId, opts = {}) {
  const tx = load(txId);
  if (!["open", "close-requested"].includes(tx.state))
    throw new Error(`transaction ${txId} is ${tx.state}`);
  const openKids = descendants(txId).filter(isActive);
  if (openKids.length) {
    tx.state = "close-requested";
    tx.closeOpts = Object.fromEntries(CLOSE_OPTS.filter((k) => opts[k] !== undefined).map((k) => [k, opts[k]]));
    tx.closeRequestedAt = now();
    save(tx);
    return { ...tx, deferred: true,
      openChildren: openKids.map((t) => ({ id: t.id, kind: t.kind, state: t.state, title: t.title })) };
  }
  // close-requested bindings first: git.auto-commit lands the commit
  // before close modules (git-push) run.
  (tx.firings ||= []).push(...fire("tx.close-requested",
    { tx, testsGreen: opts.testsGreen, testCommand: opts.testCommand,
      txChildrenOpen: 0, cwd: opts.cwd || tx.path,
      message: opts.message }).firings);
  tx.scopeDiffs = { ...(tx.scopeDiffs || {}) };
  for (const [root, fp] of Object.entries(tx.footprint))
    if (fp.kind === "directory") tx.scopeDiffs[root] = diffDirectory(fp.files, snapshotDirectory(root));
  save(tx);
  tx.reconciliation = reconcile(txId);
  for (const [name, mod] of Object.entries(CLOSE_MODULES)) {
    if (!mod.condition(tx)) continue;
    if (!mod.prerequisites(tx)) { tx.closeResults.push({ module: name, result: "inapplicable" }); continue; }
    try {
      tx.closeResults.push({ module: name, result: mod.run(tx, opts) });
    } catch (e) {
      tx.closeResults.push({ module: name, result: "failed", detail: String(e.message || e) });
      if (mod.flagClass === "error") { save(tx); throw new Error(`close refused: ${name}: ${e.message}`); }
      tx.flags.push({ class: mod.flagClass, kind: "close-module", detail: `${name}: ${e.message}` });
    }
  }
  // property-declared close modules: tx-modules.json in touched repo root
  // [{name, kinds:[task|feature|session|prototype], command, flagClass}]
  for (const root of repoRoots(tx)) {
    const declPath = join(root, "tx-modules.json");
    if (!existsSync(declPath)) continue;
    let decls;
    try { decls = JSON.parse(readFileSync(declPath, "utf8")); }
    catch (e) { tx.flags.push({ class: "warning", kind: "tx-modules-parse", detail: `${root}: ${e.message}` }); continue; }
    for (const d of decls) {
      if (!d.name || !d.command) { tx.flags.push({ class: "warning", kind: "tx-modules-invalid", detail: `${root}: ${JSON.stringify(d).slice(0,120)}` }); continue; }
      if (d.kinds && !d.kinds.includes(tx.kind)) continue;
      const r = spawnSync("bash", ["-c", d.command], { cwd: root, encoding: "utf8" });
      const ok = r.status === 0;
      tx.closeResults.push({ module: `property:${d.name}`, repo: root, result: ok ? "ok" : "failed", exit: r.status, tail: ((r.stdout||"")+(r.stderr||"")).slice(-300) });
      if (!ok && (d.flagClass || "warning") === "error") { save(tx); throw new Error(`close refused: property:${d.name} exit ${r.status}`); }
      if (!ok) tx.flags.push({ class: d.flagClass || "warning", kind: "property-close-module", detail: d.name });
    }
  }
  tx.state = "closed"; tx.closed = now();
  captureOutcome(tx, "sealed", opts.message || "", opts.via || "close");
  tx.firings.push(...fire("tx.sealed", { tx }).firings);
  feedTerminal(tx, `done${opts.digest || opts.message ? `: ${opts.digest || opts.message}` : " (tx closed)"}`);
  save(tx);
  tx.summary = summary(txId);
  const sealed = save(tx);
  sealParentIfReady(sealed);
  return sealed;
}

export function abort(txId, reason = "", { byParent = null } = {}) {
  const tx = load(txId);
  if (!isActive(tx)) throw new Error(`transaction ${txId} is ${tx.state}`);
  // abort cascades (oz 2027-01-01): descendants first, each
  // recording aborted-by-parent.
  const kids = descendants(txId).filter(isActive)
    .sort((a, b) => (b.depth || 0) - (a.depth || 0));
  for (const k of kids) {
    if (!isActive(load(k.id))) continue;
    abort(k.id, `aborted-by-parent ${txId}${reason ? `: ${reason}` : ""}`, { byParent: txId });
  }
  if (byParent) tx.abortedByParent = byParent;
  (tx.firings ||= []).push(...fire("tx.abort", { tx }).firings);
  tx.state = "aborted"; tx.closed = now(); tx.abortReason = reason;
  captureOutcome(tx, "aborted", reason, "abort");
  feedTerminal(tx, `aborted${reason ? `: ${reason}` : " (tx aborted)"}`);
  save(tx);
  tx.summary = summary(txId);
  const sealed = save(tx);
  if (!byParent) sealParentIfReady(sealed);
  return sealed;
}

/** suspend/resume cascade (oz 2027-01-01): suspended is a
 * first-class stale-exempt state; note carries resume
 * condition; resume re-snapshots footprint so dirtied-while-
 * suspended is dirty-at-resume, excluded from auto-commit
 * unless touched after resume. */
export function suspend(txId, { reason = "", resumeCondition = "" } = {}) {
  const tx = load(txId);
  if (!["open", "close-requested"].includes(tx.state))
    throw new Error(`transaction ${txId} is ${tx.state}`);
  for (const k of descendants(txId).filter((t) => ["open", "close-requested"].includes(t.state))
      .sort((a, b) => (b.depth || 0) - (a.depth || 0))) {
    const kid = load(k.id);
    if (!["open", "close-requested"].includes(kid.state)) continue;
    kid.stateBeforeSuspend = kid.state;
    kid.state = "suspended"; kid.suspendedByParent = txId;
    kid.suspendReason = reason; kid.resumeCondition = resumeCondition;
    kid.suspendedAt = now(); save(kid);
  }
  tx.stateBeforeSuspend = tx.state;
  tx.state = "suspended"; tx.suspendReason = reason;
  tx.resumeCondition = resumeCondition; tx.suspendedAt = now();
  (tx.firings ||= []).push(...fire("tx.suspend", { tx }).firings);
  return save(tx);
}
export function resume(txId) {
  const tx = load(txId);
  if (tx.state !== "suspended") throw new Error(`transaction ${txId} is ${tx.state}`);
  const resnapshot = (t) => {
    for (const [root, fp] of Object.entries(t.footprint || {})) {
      if (fp.kind !== "repo") continue;
      fp.dirtyAtOpen = spawnSync("git", ["status", "--porcelain"],
        { cwd: root, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
      fp.dirtyAtResume = [...fp.dirtyAtOpen];
    }
    t.touchedFiles = [];
  };
  resnapshot(tx);
  tx.state = tx.stateBeforeSuspend || "open";
  tx.resumedAt = now(); delete tx.stateBeforeSuspend;
  (tx.firings ||= []).push(...fire("tx.resume", { tx }).firings);
  save(tx);
  for (const k of descendants(txId).filter((t) => t.state === "suspended" && t.suspendedByParent === txId)
      .sort((a, b) => (a.depth || 0) - (b.depth || 0))) {
    const kid = load(k.id);
    resnapshot(kid);
    kid.state = kid.stateBeforeSuspend || "open";
    kid.resumedAt = now(); delete kid.stateBeforeSuspend; delete kid.suspendedByParent;
    save(kid);
  }
  return load(txId);
}

// session end (oz 2026-12-31): closing the terminal closes
// the transaction. clean exit seals via close() (terminal
// progress feed included); orphan/crash aborts with reason —
// never silently done. already-sealed tx is a no-op receipt.
export function sessionEnd(txId, { clean = true, reason = "" } = {}) {
  const tx = load(txId);
  if (!isActive(tx))
    return { tx: txId, state: tx.state, action: "none (already sealed)" };
  if (clean) {
    const closed = close(txId,
      { message: reason || "session ended (clean exit)" });
    return { tx: txId, state: closed.state, action: "closed",
      progress_feed: closed.progressFeed || null };
  }
  const aborted = abort(txId,
    reason || "orphan: session ended without clean exit");
  return { tx: txId, state: aborted.state, action: "aborted-orphan",
    progress_feed: aborted.progressFeed || null };
}

// casu-shell: agent-native repl. stdin lines are JSON action records
// {command, provenance, cwd?} or {turn:{ask,decision,action}}; each line
// returns one JSON record. capture is physical: inside = recorded.
// stdin EOF = clean session end: open tx closes itself.
export async function shell(txId, input = process.stdin, output = process.stdout,
  { closeOnEnd = true } = {}) {
  load(txId);
  let buf = "";
  for await (const chunk of input) {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const rec = JSON.parse(line);
        const result = rec.turn ? { turn: turn(txId, rec.turn).turns.length } : doAction(txId, rec);
        output.write(JSON.stringify({ ok: true, result }) + "\n");
      } catch (e) {
        output.write(JSON.stringify({ ok: false, error: String(e.message || e) }) + "\n");
      }
    }
  }
  if (closeOnEnd) {
    try {
      const end = sessionEnd(txId, { clean: true });
      output.write(JSON.stringify({ ok: true, session_end: end }) + "\n");
    } catch (e) {
      output.write(JSON.stringify({ ok: false,
        session_end_error: String(e.message || e) }) + "\n");
    }
  }
}

// bypass doctor: estate changes without a tx record, informational only.
// dirty git repos (given roots) whose root appears in no tx footprint.
export function bypassDebt({ roots = [], store = STORE } = {}) {
  const covered = new Set();
  try {
    for (const f of readdirSync(store).filter((x) => x.endsWith(".json"))) {
      try {
        const tx = JSON.parse(readFileSync(join(store, f), "utf8"));
        for (const root of Object.keys(tx.footprint || {})) covered.add(resolve(root));
        for (const a of tx.actions || []) if (a.repo) covered.add(resolve(a.repo));
      } catch {}
    }
  } catch {}
  const bypassed = [];
  for (const root of [...new Set(roots.filter(Boolean).map((r) => resolve(r)))]) {
    if (covered.has(root) || !existsSync(join(root, ".git"))) continue;
    const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout.trim();
    if (dirty) bypassed.push({ root, dirty: dirty.split("\n").length });
  }
  return { bypassed, flags: bypassed.length ? [{ kind: "tx-bypass-dirty-repo",
    flagClass: "informational", count: bypassed.length,
    detail: `dirty repos with no tx record: ${bypassed.map((b) => b.root).join(", ")}` }] : [] };
}

// exec.post from casu-shell: git push discharges an open feature tx whose
// footprint/path matches the repo, when git.pushed holds. seal-summary
// action result recorded; tx sealed without re-running close modules.
export function execPost({ cwd, command = "", exit = 0, class: cls = null, events = [],
    duration_ms = null, suppress_auto_log = false, chat = null, txId = null,
    capture = null, session = null, job = null, overrideReason = null } = {}) {
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  const root = top.status === 0 ? top.stdout.trim() : cwd;
  const discharged = [];
  // shell auto-log (fork 9): exactly one shell.exec line per
  // command, tx-attached when a tx matches, logged even with
  // no open tx. per-tx firings below carry suppress_auto_log
  // so the system binding cannot double-log. never blocks.
  const matchedTx = list().find((t) => t.state === "open" &&
    (txId ? t.id === txId : t.lifecycleType === "feature" &&
      [...Object.keys(t.footprint || {}), t.path].filter(Boolean)
        .map((r) => resolve(r))
        .some((r) => r === resolve(root) ||
          resolve(root).startsWith(r + "/") || r.startsWith(resolve(root) + "/"))));
  const shellLog = logWrite({ cwd: root, repoRoot: root, command, exit,
    class: cls, duration_ms, chat, tx: matchedTx || (txId ? { id: txId } : null),
    suppress_auto_log, actionParams: { template: "shell.exec" } });
  for (const tx of list().filter((t) => t.state === "open" && t.lifecycleType === "feature")) {
    const roots = [...Object.keys(tx.footprint || {}), tx.path].filter(Boolean).map((r) => resolve(r));
    // containment either way: repo init'd inside tx path mid-session
    // (or tx opened inside repo) still matches, no rebinding.
    const rr = resolve(root);
    if (roots.length && !roots.some((r) => r === rr ||
      rr.startsWith(r + "/") || r.startsWith(rr + "/"))) continue;
    // touched-file tracking: exec.post file events accumulate on the tx
    // for git.auto-commit at close-requested.
    tx.touchedFiles = [...new Set([...(tx.touchedFiles || []),
      ...events.map((e) => e.file?.path || e.path).filter(Boolean)])];
    const r = fire("exec.post", { tx, cwd: root, command, exit, class: cls,
      events, event: events[0] || null, actor: "agent",
      suppress_auto_log: true });
    (tx.firings ||= []).push(...r.firings);
    const seal = r.firings.find((f) => f.action === "seal-summary" && f.outcome === "ran");
    if (seal) {
      tx.state = "closed"; tx.closed = now(); tx.dischargedBy = command;
      tx.sealSummary = seal.result.summary;
      captureOutcome(tx, "sealed", seal.result.summary || `sealed by ${command}`, "exec.post");
      discharged.push(tx.id);
      feedTerminal(tx, "done (tx sealed by exec.post)");
    }
    save(tx);
    // ambient state-of-affairs update (oz seq amendment):
    // command completion inside a tx context sends a state
    // update — command identity only, no args/secrets —
    // throttled 60s and deduped by note. meter untouched.
    try {
      if (!progressFeedEnabled()) throw new Error("test tx store");
      const ident = String(command || "").trim().split(/\s+/)
        .slice(0, 2).map((t) => t.split("/").pop())
        .filter((t) => /^[a-z0-9._-]+$/i.test(t)).join(" ");
      if (ident) {
        const note = `command stream: ${ident} exit ${exit} in ${root.split("/").pop()}`;
        let prev = null;
        try { prev = progressShow(`tx:${tx.id}`); } catch { /* first */ }
        const throttled = prev?.last_state_at
          && Date.now() - Date.parse(prev.last_state_at) < 60_000;
        if (!throttled && prev?.note !== note) {
          const row = progressReport({ id: `tx:${tx.id}`, owner: "tx",
            label: tx.title, class: "agent", source: "push",
            note, update_kind: "state" });
          maybePush(row);
        }
      }
    } catch { /* ambient only; never break exec.post */ }
  }
  // capture record: bound tx gets the action; no tx + ordinary
  // write/unknown records a bypass entry (presentation open).
  let captured = null, bypass = null;
  const bound = txId ? matchedTx : boundTx({ session, job }) || matchedTx;
  const gloss = classifyCommand(command);
  if (capture && bound && bound.state === "open" &&
      !discharged.includes(bound.id)) {
    captured = recordCapturedAction(bound.id,
      { ...capture, cwd, exit, durationMs: duration_ms });
  } else if (!bound && gloss.enforcement === "warn-record") {
    bypass = recordTxBypass({ command, class: gloss.class,
      tier: gloss.tier, cwd, exit, session, job,
      overrideReason: overrideReason || null });
  } else if (overrideReason) {
    bypass = recordTxBypass({ command, class: gloss.class,
      tier: gloss.tier, cwd, exit, session, job, overrideReason });
  }
  return { discharged, root, events: events.map((e) => e.kind),
    shell_log: shellLog, captured, bypass };
}

// ---- owner reconcile + legacy classification (spec 1) ----
// evidence classes, layered by strength (oz 2027-01-02):
// landed closes, resumable suspends, litter aborts, unknown
// listed never auto-acted. direct transitions, never close()
// modules: reconcile must not git-commit/sweep a dirty tree.
const LITTER_TITLES = new Set(["", "t", "p", "test", "untitled",
  "panel work", "dyn feature"]);
export function classifyEvidence(tx, all = []) {
  const evidence = [];
  const last = (tx.progress || []).at(-1);
  const hasWork = !!(tx.turns?.length || tx.actions?.length
    || tx.progress?.length || tx.touchedFiles?.length);
  if (isTestTx(tx)) return { class: "litter",
    evidence: ["test-classified record"] };
  if (last?.state === "done") evidence.push("last progress state=done");
  if (last?.total > 0 && last?.done >= last.total)
    evidence.push(`meter complete ${last.done}/${last.total}`);
  if (tx.sealSummary) evidence.push("sealSummary present");
  if (tx.dischargedBy) evidence.push(`dischargedBy ${tx.dischargedBy}`);
  if (evidence.length) return { class: "landed", evidence };
  const dupes = all.filter((t) => t.id !== tx.id && isActive(t)
    && t.kind === tx.kind && (t.title || "") === (tx.title || "")
    && (t.path || "") === (tx.path || ""));
  const newerDupe = dupes.some((t) =>
    String(t.opened) > String(tx.opened));
  if (!hasWork && LITTER_TITLES.has(String(tx.title || "").trim().toLowerCase()))
    return { class: "litter",
      evidence: [`empty record, litter title "${tx.title || ""}"`] };
  if (!hasWork && newerDupe)
    return { class: "litter",
      evidence: [`duplicate of newer active tx ${dupes.at(-1).id}, no recorded work`] };
  if (hasWork) return { class: "resumable", evidence: [
    `${tx.turns?.length || 0} turns, ${tx.actions?.length || 0} actions, ${tx.progress?.length || 0} progress, ${tx.touchedFiles?.length || 0} touched files`] };
  return { class: "unknown",
    evidence: ["title/path only, no recorded work, no terminal evidence"] };
}
const OUTCOME_BY_CLASS = { landed: "closed-landed",
  resumable: "suspended-resumable", litter: "aborted-litter" };
function applyEvidenceOutcome(tx, cls, evidence, trigger) {
  const outcome = OUTCOME_BY_CLASS[cls];
  tx.reconcileEvidence = { outcome, class: cls, evidence,
    trigger, at: now(), owner: tx.owner || null };
  delete tx.idleMark;
  if (cls === "landed") {
    tx.state = "closed"; tx.closed = now();
    captureOutcome(tx, "sealed",
      `reconciled landed: ${evidence.join("; ")}`, trigger);
    feedTerminal(tx, `done (reconciled landed: ${evidence.join("; ")})`);
  } else if (cls === "resumable") {
    tx.stateBeforeSuspend = tx.state;
    tx.state = "suspended"; tx.suspendedAt = now();
    tx.suspendReason = trigger === "legacy-ownerless"
      ? "legacy-ownerless: resumable, owner unknown"
      : `orphan: owner dead, resumable (${trigger})`;
    tx.resumeCondition = "resume explicitly when work continues";
  } else {
    tx.state = "aborted"; tx.closed = now();
    tx.abortReason = `reconciled litter: ${evidence.join("; ")}`;
    captureOutcome(tx, "aborted", tx.abortReason, trigger);
    feedTerminal(tx, `aborted (reconciled litter)`);
  }
  save(tx);
  tx.summary = summary(tx.id);
  const saved = save(tx);
  sealParentIfReady(saved);
  return saved;
}
const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === "EPERM"; }
};
/** owner liveness: declared-dead set wins; pid-bearing ids
 * (pid:N, shell-<pid>-...) probe the process table; opaque
 * ids are unknown, never assumed dead or alive. */
export function ownerLiveness(tx, deadOwners = []) {
  if (!tx.owner) return "legacy";
  const key = `${tx.owner.type}:${tx.owner.id}`;
  if (deadOwners.includes(key)) return "dead";
  const m = String(tx.owner.id).match(/^(?:pid:|shell-)(\d+)(?:-|$)/);
  if (m) return pidAlive(Number(m[1])) ? "alive" : "dead";
  if (["slice", "feature-set", "project"].includes(tx.owner.type))
    return "inactivity-only";
  return "unknown";
}
export function ownerCensus(txs = list()) {
  const byType = {}; let ownerless = 0;
  for (const t of txs) {
    if (t.owner?.type) byType[t.owner.type] = (byType[t.owner.type] || 0) + 1;
    else ownerless++;
  }
  return { total: txs.length, ownerless, byType };
}
/** one reconcile pass. children first (depth desc) so they
 * reconcile beneath parents; slice/feature-set/project
 * parents stale by inactivity only. apply=false is a dry
 * report. legacy=true includes ownerless pile with the
 * evidence layers; legacy auto-action requires idle past
 * the kind threshold with a 24h floor (72h slice) so live
 * lanes' recent tx are listed, never swept. */
export function ownerReconcile({ nowMs = Date.now(), deadOwners = [],
  apply = false, legacy = false } = {}) {
  const all = list();
  const active = all.filter(isActive)
    .sort((a, b) => (b.depth || 0) - (a.depth || 0)
      || String(a.opened).localeCompare(String(b.opened)));
  const rows = [];
  const counts = { orphaned: 0, idle: 0, escalated: 0,
    legacy: { landed: 0, resumable: 0, litter: 0, unknown: 0 },
    applied: 0 };
  for (const stub of active) {
    const tx = load(stub.id);
    if (!isActive(tx)) continue;
    if (tx.state === "suspended") continue;
    const thresholdMs = ownerThresholdMs(tx);
    const idleMs = nowMs - lastActivityAt(tx);
    const liveness = ownerLiveness(tx, deadOwners);
    const isLegacy = !tx.owner;
    if (isLegacy && !legacy) continue;
    const parentKind = ["slice", "feature-set", "project"]
      .includes(tx.owner?.type) || ["slice", "feature-set"].includes(tx.kind);
    let row = null;
    if (!isLegacy && liveness === "dead" && !parentKind) {
      const { class: cls, evidence } = classifyEvidence(tx, all);
      row = { tx: tx.id, title: tx.title, kind: tx.kind,
        owner: tx.owner, disposition: "orphan",
        outcome: cls === "unknown" ? "orphan-unknown" : OUTCOME_BY_CLASS[cls],
        class: cls, evidence,
        severity: cls === "unknown" ? "immediate" : "digest" };
      counts.orphaned++;
      if (apply && cls !== "unknown") {
        applyEvidenceOutcome(tx, cls, evidence, "owner-dead");
        row.applied = true; counts.applied++;
      } else if (apply) {
        tx.reconcileEvidence = { outcome: "orphan-unknown",
          class: cls, evidence, trigger: "owner-dead",
          at: now(), owner: tx.owner };
        save(tx); row.applied = "marked-unknown";
      }
    } else if (isLegacy) {
      const { class: cls, evidence } = classifyEvidence(tx, all);
      const floorMs = tx.kind === "slice" ? OWNER_IDLE_MS.slice
        : Math.max(thresholdMs || 0, 24 * 3600e3);
      const eligible = idleMs > floorMs;
      row = { tx: tx.id, title: tx.title, kind: tx.kind,
        owner: null, disposition: "legacy", class: cls,
        outcome: cls === "unknown" ? "listed-unknown"
          : OUTCOME_BY_CLASS[cls],
        evidence, idleDays: Math.round(idleMs / 86400e3 * 10) / 10,
        eligible,
        severity: cls === "unknown" && idleMs > 7 * 86400e3
          ? "digest-escalated" : "digest" };
      counts.legacy[cls]++;
      if (apply && eligible && cls !== "unknown") {
        applyEvidenceOutcome(tx, cls, evidence, "legacy-ownerless");
        row.applied = true; counts.applied++;
      }
    } else if (thresholdMs != null && idleMs > thresholdMs) {
      const severity = idleMs > 4 * thresholdMs ? "escalated" : "idle";
      row = { tx: tx.id, title: tx.title, kind: tx.kind,
        owner: tx.owner, disposition: "idle", severity,
        idleMs, thresholdMs,
        reason: `idle/waiting past ${tx.owner?.type || tx.kind} threshold; prompt worker to update or suspend with reason` };
      counts.idle++; if (severity === "escalated") counts.escalated++;
      if (apply) {
        tx.idleMark = { at: now(), severity, idleMs, thresholdMs,
          reason: row.reason,
          prompt: "worker: report progress or suspend with waiting reason" };
        save(tx); row.applied = true;
      }
    }
    if (row) rows.push(row);
  }
  return { at: new Date(nowMs).toISOString(), apply, legacy,
    census: ownerCensus(all), counts, rows };
}
/** session-end for every tx bound to a terminal session:
 * evidence reconcile per tx, children first. clean exit is
 * not blind close and crash is not blind abort — landed
 * closes, resumable suspends, litter aborts, unknown marks. */
export function sessionEndBound(sessionId, { clean = true,
  reason = "" } = {}) {
  const r = ownerReconcile({ apply: true,
    deadOwners: [`terminal:${sessionId}`] });
  return { session: sessionId, clean,
    reason: reason || (clean ? "session ended (clean exit)"
      : "orphan: session ended without clean exit"),
    reconciled: r.rows.filter((x) => x.disposition === "orphan"),
    counts: r.counts };
}
export function legacyClassification(opts = {}) {
  const r = ownerReconcile({ ...opts, legacy: true });
  return { ...r, report: "legacy-ownerless-classification",
    unknown: r.rows.filter((x) => x.class === "unknown") };
}

export function staleCheck({ now = Date.now(), applyAbortEmpty = false } = {}) {
  const proposals = staleProposals(list(), now);
  const aborted = [];
  for (const p of proposals) {
    const tx = load(p.tx);
    (tx.firings ||= []).push(...fire("tx.stale", { tx, now }).firings);
    tx.staleProposal = p; save(tx);
    if (applyAbortEmpty && p.proposal === "abort") {
      abort(p.tx, `stale: ${p.reason}`); aborted.push(p.tx);
    }
  }
  return { proposals, aborted };
}
