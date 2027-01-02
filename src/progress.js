// progress producers system (spec infra-progress-viewer, oz
// 2026-12-30 amendments): producers are their own system — casu
// verb + mcp surface over one store, infra is a consumer.
// two classes, never blurred: machine (realtime-ish, witness/
// push) and agent (last-known update + age, no fake liveness).
// heartbeat is distinct from progress: it moves heartbeat_at
// only, never updated/done/phase. tx progress feeds in here
// (class agent, id tx:<tx-id>); records needing central
// visibility push to the ec2 apparatus (api intake, token
// gated, fail closed server-side; push failure is labeled in
// the verb output, never silent, local record still lands).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";

export const DEFAULT_STORE = join(import.meta.dirname, "..", "snapshots", "progress.json");
export const STORE = process.env.CASU_PROGRESS_STORE || DEFAULT_STORE;
/** test classification (oz 2026-12-31): explicit test flag,
 * owner "test", or test: id prefix. test records never land
 * in the prod store and never push central — they belong in
 * an explicit test store only. */
export const classifyRecord = (r = {}) =>
  (r.test === true || r.owner === "test"
    || String(r.id || "").startsWith("test:")) ? "test" : "prod";
export const isProdStore = (store = defaultStore()) =>
  resolve(store) === resolve(DEFAULT_STORE);
/** store resolves at call time, not import time: a consumer
 * importing progress before CASU_PROGRESS_STORE is set must
 * not pin the prod store (that import-order leak put test
 * rows a/b in prod). explicit store arg always wins. */
export const defaultStore = () =>
  process.env.CASU_PROGRESS_STORE || DEFAULT_STORE;
export const CLASSES = ["machine", "agent"];
// read path per producer (oz correction 2026-12-30): push =
// producer reports through casu progress to central (agent
// work, tx progress); direct = infra/ec2 reads the thing's
// own queryable endpoint/socket/local state — the realtime
// path for machine producers. record names which + endpoint.
export const SOURCES = ["push", "direct"];
// two update kinds (oz seq amendment): advancing = meter/phase
// moves; state = state-of-affairs freeform note, meter
// unchanged (ambient shell command-stream updates land here).
export const UPDATE_KINDS = ["advancing", "state"];
// stale thresholds by class: machine rows should be near-live,
// agent rows are last-known and age honestly.
export const STALE_MS = { machine: 2 * 60 * 1000, agent: 30 * 60 * 1000 };
export const RETENTION_DAYS = 7;
// history (oz 2026-12-31): every accepted report appends an
// event; current state is the last event's projection, never
// a second truth. capped per job, older folded to a count.
export const HISTORY_CAP = 200;
const FIELDS = ["id", "owner", "label", "class", "phase", "note",
  "done", "total", "terminal", "heartbeat", "test",
  "source", "endpoint", "query_address", "update_kind",
  "tx_id", "history", "history_dropped", "heartbeat_interval_ms",
  // server-set attribution (central intake overwrites any
  // producer-supplied value): api-token | legacy + principal
  "auth_via", "auth_principal"];

const eventKey = (e) => [e.at, e.phase, e.done, e.total, e.note,
  e.kind, e.terminal].join("|");
const sameStep = (a, b) => a && b && a.phase === b.phase
  && a.done === b.done && a.total === b.total && a.note === b.note
  && a.kind === b.kind && (a.terminal || null) === (b.terminal || null);
function cleanEvent(e) {
  if (!e || typeof e !== "object" || !e.at) return null;
  return { at: String(e.at), phase: e.phase || null,
    done: Number(e.done) || 0, total: Number(e.total) || 0,
    note: e.note || null,
    kind: UPDATE_KINDS.includes(e.kind) ? e.kind : "advancing",
    terminal: e.terminal || null };
}
/** merge histories (local + replicated central push): union,
 * deduped, chronological, capped with dropped folded. */
export function mergeHistory(prevHist, incoming, droppedBase = 0) {
  const seen = new Set(); const merged = [];
  for (const raw of [...(prevHist || []), ...(incoming || [])]) {
    const e = cleanEvent(raw);
    if (!e || seen.has(eventKey(e))) continue;
    seen.add(eventKey(e)); merged.push(e);
  }
  merged.sort((a, b) => a.at.localeCompare(b.at));
  const excess = Math.max(0, merged.length - HISTORY_CAP);
  return { history: excess ? merged.slice(excess) : merged,
    history_dropped: droppedBase + excess };
}

function load(store = defaultStore()) {
  if (!existsSync(store)) return {};
  const all = JSON.parse(readFileSync(store, "utf8"));
  if (!all || typeof all !== "object" || Array.isArray(all))
    throw new Error("progress store malformed: expected object keyed by id");
  return all;
}
function save(all, store = defaultStore()) {
  mkdirSync(dirname(store), { recursive: true });
  const tmp = `${store}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(all, null, 2) + "\n");
  renameSync(tmp, store);
}

/** normalize a stored (possibly v1) record for reading. */
export function normalize(r, now = Date.now()) {
  const cls = CLASSES.includes(r.class) ? r.class : "agent";
  const ageMs = now - Date.parse(r.updated);
  const hbMs = r.heartbeat_at ? now - Date.parse(r.heartbeat_at) : null;
  return { ...r, class: cls,
    source: SOURCES.includes(r.source) ? r.source : "push",
    endpoint: r.endpoint || null,
    query_address: r.query_address || null,
    last_query_at: r.last_query_at || null,
    last_query_outcome: r.last_query_outcome || null,
    query_attempts: r.query_attempts || 0,
    update_kind: UPDATE_KINDS.includes(r.update_kind)
      ? r.update_kind : "advancing",
    last_advance_at: r.last_advance_at || r.updated || null,
    last_state_at: r.last_state_at || null,
    phase: r.phase || null,
    note: r.note || null, heartbeat_at: r.heartbeat_at || null,
    tx_id: r.tx_id || null,
    history: Array.isArray(r.history)
      ? r.history.map(cleanEvent).filter(Boolean) : [],
    history_dropped: Number(r.history_dropped) || 0,
    history_count: (Array.isArray(r.history) ? r.history.length : 0)
      + (Number(r.history_dropped) || 0),
    test: classifyRecord(r) === "test",
    age_seconds: Number.isFinite(ageMs) ? Math.max(0, Math.round(ageMs / 1000)) : null,
    heartbeat_age_seconds: hbMs == null || !Number.isFinite(hbMs) ? null
      : Math.max(0, Math.round(hbMs / 1000)),
    // machine stale at 3x declared heartbeat interval
    // (ratified 2027-01-02); basis is last heartbeat, falling
    // back to updated. no declared interval: class default.
    stale: !r.terminal && (r.heartbeat_interval_ms
      ? (hbMs != null && Number.isFinite(hbMs) ? hbMs : ageMs)
          > 3 * Number(r.heartbeat_interval_ms)
      : Number.isFinite(ageMs) && ageMs > STALE_MS[cls]),
    heartbeat_interval_ms: r.heartbeat_interval_ms || null,
    percent: r.total > 0 ? Math.round((r.done / r.total) * 100) : 0 };
}

export function report(input = {}, { store = defaultStore(), now = Date.now(),
  allowTest = process.env.CASU_PROGRESS_ALLOW_TEST === "1" } = {}) {
  if (classifyRecord(input) === "test" && isProdStore(store) && !allowTest)
    throw new Error(`test-classified progress record refused for prod store: ${input.id || "?"} (use an explicit test store via CASU_PROGRESS_STORE)`);
  for (const k of Object.keys(input))
    if (!FIELDS.includes(k)) throw new Error(`progress report unknown field: ${k} (known: ${FIELDS.join(", ")})`);
  const { id, owner, label, phase = null, note = null,
    terminal = null, heartbeat = false, test = false } = input;
  const cls = input.class || "agent";
  if (!CLASSES.includes(cls))
    throw new Error(`progress class unknown: ${cls} (${CLASSES.join("|")})`);
  const source = input.source || "push";
  if (!SOURCES.includes(source))
    throw new Error(`progress source unknown: ${source} (${SOURCES.join("|")})`);
  if (source === "direct" && !input.endpoint)
    throw new Error("progress source direct requires endpoint (queryable url/socket/local path infra reads)");
  if (!id) throw new Error("progress report requires id");
  const all = load(store);
  const prev = all[id];
  const iso = new Date(now).toISOString();
  if (heartbeat) {
    // heartbeat only: alive, not advancing. never creates a
    // record out of nothing and never touches progress fields.
    if (!prev) throw new Error(`progress heartbeat for unknown id: ${id} (report progress first)`);
    const rec = { ...prev, heartbeat_at: iso,
      heartbeat_interval_ms: input.heartbeat_interval_ms
        ?? prev.heartbeat_interval_ms ?? null };
    all[id] = rec; save(all, store);
    return normalize(rec, now);
  }
  if (!owner || !label) throw new Error("progress report requires id, owner, label");
  // terminal receipt is final (oz settled): late updates are
  // anomalies, named; same terminal re-report is idempotent.
  if (prev?.terminal && terminal !== prev.terminal)
    throw new Error(`progress anomaly: ${id} already terminal (${prev.terminal}), late update refused`);
  const done = Number(input.done ?? prev?.done ?? 0);
  const total = Number(input.total ?? prev?.total ?? 0);
  if (!Number.isFinite(done) || !Number.isFinite(total) || done < 0 || total < 0 || done > total)
    throw new Error(`progress done/total invalid: ${done}/${total}`);
  if (input.update_kind && !UPDATE_KINDS.includes(input.update_kind))
    throw new Error(`progress update_kind unknown: ${input.update_kind} (${UPDATE_KINDS.join("|")})`);
  const moved = !prev || done !== prev.done || total !== prev.total
    || (phase != null && phase !== prev.phase) || terminal;
  const kind = input.update_kind || (moved ? "advancing" : "state");
  const curPhase = phase ?? prev?.phase ?? null;
  const curNote = note ?? prev?.note ?? null;
  // history append: merge replicated history first (central
  // intake receives the producer's whole record), then append
  // this step unless it repeats the last one verbatim —
  // identical consecutive reports and terminal re-reports
  // are not new steps. heartbeat never reaches here.
  const droppedBase = Math.max(Number(prev?.history_dropped) || 0,
    Number(input.history_dropped) || 0);
  let { history, history_dropped } = mergeHistory(
    prev?.history, input.history, droppedBase);
  const step = { at: iso, phase: curPhase, done, total,
    note: curNote, kind, terminal: terminal || null };
  const unchanged = prev && prev.phase === curPhase
    && prev.done === done && prev.total === total
    && (prev.note || null) === curNote
    && (prev.terminal || null) === (terminal || null)
    && history.length;
  if (!unchanged && !sameStep(history.at(-1), step)) {
    history = [...history, step];
    if (history.length > HISTORY_CAP) {
      history_dropped += history.length - HISTORY_CAP;
      history = history.slice(-HISTORY_CAP);
    }
  }
  const rec = { id, owner, label, class: cls, source,
    tx_id: input.tx_id ?? prev?.tx_id ?? null, history,
    history_dropped,
    endpoint: input.endpoint ?? prev?.endpoint ?? null,
    query_address: input.query_address ?? prev?.query_address ?? null,
    last_query_at: prev?.last_query_at || null,
    last_query_outcome: prev?.last_query_outcome || null,
    query_attempts: prev?.query_attempts || 0,
    update_kind: kind,
    last_advance_at: kind === "advancing" ? iso
      : prev?.last_advance_at || prev?.updated || null,
    last_state_at: kind === "state" ? iso
      : prev?.last_state_at || null,
    phase: curPhase,
    auth_via: input.auth_via ?? prev?.auth_via ?? null,
    auth_principal: input.auth_principal ?? prev?.auth_principal ?? null,
    note: curNote,
    done, total, started: prev?.started || iso, updated: iso,
    heartbeat_at: prev?.heartbeat_at || null,
    heartbeat_interval_ms: input.heartbeat_interval_ms
      ?? prev?.heartbeat_interval_ms ?? null,
    terminal: terminal || null, test: classifyRecord({ test, owner, id }) === "test" };
  all[id] = rec; save(all, store);
  // ntfy producers (oz 2027-01-01): terminal transition ->
  // queue-done; entering a blocked phase -> blocked-on-oz.
  // prod store only, fire-and-forget, never breaks report.
  if (isProdStore(store) && !rec.test) {
    import("./notify.js").then(({ publishQuiet }) => {
      if (terminal && !prev?.terminal)
        publishQuiet("queue-done", `${label} — ${terminal}`);
      else if (curPhase === "blocked" && prev?.phase !== "blocked")
        publishQuiet("blocked-on-oz", `${label} — blocked`);
    }).catch(() => {});
  }
  return normalize(rec, now);
}

const lean = (r) => { const { history, ...rest } = r; return rest; };
export function list({ now = Date.now(), store = defaultStore(), class: cls = null,
  active = false, stale = false, includeTest = false,
  includeHistory = true } = {}) {
  if (cls && !CLASSES.includes(cls))
    throw new Error(`progress class unknown: ${cls} (${CLASSES.join("|")})`);
  return Object.values(load(store)).map((r) => normalize(r, now))
    .map((r) => includeHistory ? r : lean(r))
    .filter((r) => includeTest || !r.test)
    .filter((r) => !cls || r.class === cls)
    .filter((r) => !active || !r.terminal)
    .filter((r) => !stale || r.stale)
    .sort((a, b) => (a.terminal ? 1 : 0) - (b.terminal ? 1 : 0)
      || b.updated.localeCompare(a.updated));
}

/** live/history split (oz 2026-12-31): live = non-terminal,
 * history = terminal, newest first. every consumer renders
 * from this split, never re-derives it. */
export function splitLiveHistory(rows = []) {
  const live = rows.filter((r) => !r.terminal);
  const history = rows.filter((r) => r.terminal)
    .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  return { live, history,
    counts: { live: live.length, history: history.length,
      total: rows.length } };
}
export const VIEWS = ["live", "history", "all"];
/** paginated/searchable query over one pane. */
export function query({ view = "all", search = null, limit = 20,
  offset = 0, ...listOpts } = {}) {
  if (!VIEWS.includes(view))
    throw new Error(`progress view unknown: ${view} (${VIEWS.join("|")})`);
  const rows = list(listOpts);
  const split = splitLiveHistory(rows);
  let pane = view === "all" ? rows : split[view];
  if (search) {
    const q = String(search).toLowerCase();
    pane = pane.filter((r) => [r.id, r.owner, r.label, r.phase,
      r.note, r.terminal, r.class].filter(Boolean).join(" ")
      .toLowerCase().includes(q));
  }
  const lim = Math.max(1, Math.min(200, Number(limit) || 20));
  const off = Math.max(0, Number(offset) || 0);
  return { view, search: search || null, total: pane.length,
    counts: split.counts, limit: lim, offset: off,
    rows: pane.slice(off, off + lim) };
}

export function show(id, { now = Date.now(), store = defaultStore(),
  includeHistory = true } = {}) {
  const rec = load(store)[id];
  if (!rec) throw new Error(`progress unknown id: ${id}`);
  const row = normalize(rec, now);
  return includeHistory ? row : lean(row);
}

/** lifecycle wiring (oz 2026-12-31): closing/aborting a tx
 * terminalizes its progress records — the tx:<id> feed and
 * any record bound via tx_id — through the same report path,
 * so the terminal step lands in history. already-terminal
 * records are left alone. returns updated rows for push. */
export function terminalizeForTx(txId, terminal,
  { store = defaultStore(), now = Date.now(), label = null } = {}) {
  const bound = Object.values(load(store))
    .filter((r) => !r.terminal
      && (r.id === `tx:${txId}` || r.tx_id === txId));
  if (!bound.length && label) {
    // no record ever reported: still leave a terminal receipt
    // so the job does not read as never-started/frozen.
    bound.push({ id: `tx:${txId}`, owner: "tx", label,
      class: "agent", source: "push", done: 0, total: 0 });
  }
  const done = /^done/.test(terminal);
  return bound.map((r) => report({ id: r.id, owner: r.owner,
    label: r.label, class: r.class || "agent",
    source: r.source || "push", endpoint: r.endpoint || null,
    query_address: r.query_address || null, tx_id: r.tx_id || txId,
    phase: done ? "done" : r.phase || null,
    note: terminal,
    done: done && r.total > 0 ? r.total : r.done,
    total: r.total, terminal }, { store, now }));
}

/** prune terminal records older than retention. dry-run unless apply. */
export function prune({ retentionDays = RETENTION_DAYS, apply = false,
  now = Date.now(), store = defaultStore() } = {}) {
  const cutoff = now - retentionDays * 86400_000;
  const all = load(store);
  const doomed = Object.values(all)
    .filter((r) => r.terminal && Date.parse(r.updated) < cutoff)
    .map((r) => r.id);
  if (apply && doomed.length) {
    for (const id of doomed) delete all[id];
    save(all, store);
  }
  return { retention_days: retentionDays, apply, pruned: doomed,
    count: doomed.length };
}

/** backfill history, evidence only (oz 2026-12-31): a record
 * with no history gets exactly one step synthesized from its
 * own stored fields (updated/phase/done/total/note/terminal),
 * marked kind state + note suffix. no stored evidence beyond
 * identity = untouched and named. dry-run unless apply.
 * test-classified records are never backfilled into prod. */
export function backfillHistory({ store = defaultStore(), apply = false } = {}) {
  const all = load(store);
  const filled = [], noEvidence = [];
  for (const r of Object.values(all)) {
    if (Array.isArray(r.history) && r.history.length) continue;
    if (classifyRecord(r) === "test") continue;
    if (!r.updated || (!r.phase && !r.note && !r.terminal
      && !(r.done > 0) && !(r.total > 0))) { noEvidence.push(r.id); continue; }
    const step = { at: r.updated, phase: r.phase || null,
      done: Number(r.done) || 0, total: Number(r.total) || 0,
      note: [r.note, "(backfilled from stored record fields)"]
        .filter(Boolean).join(" "),
      kind: "state", terminal: r.terminal || null };
    filled.push({ id: r.id, step });
    if (apply) { r.history = [step]; r.history_dropped = Number(r.history_dropped) || 0; }
  }
  if (apply && filled.length) save(all, store);
  return { apply, filled, filled_count: filled.length,
    no_evidence: noEvidence, no_evidence_count: noEvidence.length };
}
/** empty receipt: terminal with no meter, no phase, and at
 * most the terminal step itself — proves nothing happened. */
export const isEmptyReceipt = (r = {}) => !!r.terminal
  && !(r.done > 0) && !(r.total > 0) && !r.phase
  && (Array.isArray(r.history) ? r.history.length : 0) <= 1;

/** doctor surface: store readable + stale active + empty
 * receipts, informational. */
export function progressDebt({ store = defaultStore(), now = Date.now() } = {}) {
  try {
    const rows = list({ now, store });
    const staleRows = rows.filter((r) => r.stale);
    const emptyRows = rows.filter(isEmptyReceipt);
    return { store, active: rows.filter((r) => !r.terminal).length,
      terminal: rows.filter((r) => r.terminal).length,
      stale_active: staleRows.map((r) => r.id),
      empty_receipts: emptyRows.map((r) => r.id),
      flags: [...(staleRows.length ? [{ kind: "progress-stale-active",
        flagClass: "informational",
        detail: `${staleRows.length} active progress producer(s) stale: ${staleRows.map((r) => `${r.id} (${r.class}, ${r.age_seconds}s)`).join(", ")}` }] : []),
        ...(emptyRows.length ? [{ kind: "progress-empty-receipt",
          flagClass: "informational", count: emptyRows.length,
          detail: `${emptyRows.length} terminal progress receipt(s) empty (no meter/phase/history beyond terminal): ${emptyRows.map((r) => r.id).join(", ")}` }] : [])] };
  } catch (e) {
    return { store, active: 0, terminal: 0, stale_active: [],
      flags: [{ kind: "progress-store-unreadable",
        flagClass: "informational",
        detail: `progress store unreadable: ${e.message}` }] };
  }
}

/** central apparatus config: env wins, else ~/.config/casu/
 * progress-tokens.json {url, token}. null = not configured,
 * named by callers, never silent. */
export function centralConfig(env = process.env) {
  const url = env.CASU_PROGRESS_URL?.replace(/\/$/, "");
  // unified-auth api token wins over legacy bearer when present
  // (caller migration #1, oz 2027-01-02): env, else token file
  // ~/.config/casu/progress-api-token (raw token, mode 600).
  let apiToken = env.CASU_PROGRESS_API_TOKEN || null;
  if (!apiToken) {
    try {
      apiToken = readFileSync(env.CASU_PROGRESS_API_TOKEN_FILE ||
        join(homedir(), ".config", "casu", "progress-api-token"),
        "utf8").trim() || null;
    } catch { /* no api token file */ }
  }
  if (url && apiToken)
    return { url, token: apiToken, via: "api-token", source: "env/file" };
  if (url && env.CASU_PROGRESS_TOKEN)
    return { url, token: env.CASU_PROGRESS_TOKEN, via: "legacy",
      source: "env" };
  const file = env.CASU_PROGRESS_TOKENS_FILE ||
    join(homedir(), ".config", "casu", "progress-tokens.json");
  try {
    const c = JSON.parse(readFileSync(file, "utf8"));
    if (c.url && (apiToken || c.token))
      return { url: String(c.url).replace(/\/$/, ""),
        token: apiToken || c.token,
        via: apiToken ? "api-token" : "legacy", source: file };
  } catch { /* unconfigured */ }
  return null;
}

/** local outbox: central is truth, local store is cache/outbox
 * (oz settled). failed pushes queue here and flush on later
 * reports/sweeps; reporting never blocks the job. */
export const OUTBOX = process.env.CASU_PROGRESS_OUTBOX ||
  join(dirname(STORE), "progress-outbox.jsonl");
function queueOutbox(record, outbox = OUTBOX) {
  try {
    mkdirSync(dirname(outbox), { recursive: true });
    const lines = existsSync(outbox)
      ? readFileSync(outbox, "utf8").split("\n").filter(Boolean) : [];
    // dedupe by id: latest record wins
    const kept = lines.filter((l) => {
      try { return JSON.parse(l).id !== record.id; } catch { return false; }
    });
    kept.push(JSON.stringify(record));
    writeFileSync(outbox, kept.join("\n") + "\n");
    return kept.length;
  } catch { return null; }
}
export async function flushOutbox({ config = centralConfig(),
  fetchFn = fetch, outbox = OUTBOX } = {}) {
  if (!config || !existsSync(outbox)) return { flushed: 0, queued: 0 };
  const lines = readFileSync(outbox, "utf8").split("\n").filter(Boolean);
  const remaining = [];
  let flushed = 0;
  for (const l of lines) {
    let rec; try { rec = JSON.parse(l); } catch { continue; }
    const r = await pushCentral(rec, { config, fetchFn, outbox: null });
    if (r.pushed) flushed++; else remaining.push(l);
  }
  writeFileSync(outbox, remaining.length ? remaining.join("\n") + "\n" : "");
  return { flushed, queued: remaining.length };
}

/** push one record to the central ec2 apparatus. returns a
 * labeled result; never throws into the producer's path.
 * failure queues to the outbox (outbox:null disables, used by
 * flush itself). */
export async function pushCentral(record, { config = centralConfig(),
  fetchFn = fetch, outbox = OUTBOX } = {}) {
  if (classifyRecord(record) === "test")
    return { pushed: false, reason: "test-classified record never pushes central", outbox_queued: null };
  const fail = (reason) => ({ pushed: false, reason,
    outbox_queued: outbox ? queueOutbox(record, outbox) : null });
  if (!config) return fail("central not configured (CASU_PROGRESS_URL+TOKEN or ~/.config/casu/progress-tokens.json)");
  try {
    const r = await fetchFn(`${config.url}/progress/report`, {
      method: "POST",
      headers: { "content-type": "application/json",
        authorization: `Bearer ${config.token}` },
      body: JSON.stringify(record) });
    if (!r.ok) return fail(`central intake http ${r.status}`);
    return { pushed: true, url: config.url };
  } catch (e) {
    return fail(`central intake unreachable: ${e.message}`);
  }
}

/** fire-and-forget push for sync callers (tx progress). */
export function maybePush(record) {
  if (classifyRecord(record) === "test")
    return { pushed: false, reason: "test-classified record never pushes central" };
  const config = centralConfig();
  if (!config) return { pushed: false, reason: "central not configured" };
  pushCentral(record, { config }).catch(() => {});
  return { pushed: "queued", url: config.url };
}

/** central intake tokens (server side): vars CASU_PROGRESS_TOKENS
 * json {owner: token}, CASU_PROGRESS_TOKEN single (write+read),
 * CASU_PROGRESS_READ_TOKEN, or token file beside the store
 * {tokens:{}, read_token}. fail closed when none configured. */
export function loadTokens(vars = {}, store = defaultStore()) {
  let tokens = {}, readToken = vars.CASU_PROGRESS_READ_TOKEN || null;
  try { tokens = JSON.parse(vars.CASU_PROGRESS_TOKENS || "{}"); } catch { tokens = {}; }
  if (vars.CASU_PROGRESS_TOKEN) {
    tokens["*"] = vars.CASU_PROGRESS_TOKEN;
    readToken ||= vars.CASU_PROGRESS_TOKEN;
  }
  if (!Object.keys(tokens).length && !readToken) {
    const file = vars.CASU_PROGRESS_TOKENS_FILE ||
      join(dirname(store), "progress-tokens.json");
    try {
      const c = JSON.parse(readFileSync(file, "utf8"));
      tokens = c.tokens || (c.token ? { "*": c.token } : {});
      readToken = c.read_token || c.token || null;
    } catch { /* fail closed below */ }
  }
  return { tokens, readToken };
}
const bearer = (header) => {
  const m = /^Bearer\s+(.+)$/.exec(header || "");
  return m ? m[1] : null;
};
/** write auth: token must match owner entry or "*" entry. */
export function authorizeWrite(owner, header, tokens) {
  const t = bearer(header);
  if (!t) return { ok: false, reason: "progress intake bearer required" };
  if (!tokens || !Object.keys(tokens).length)
    return { ok: false, reason: "progress intake not configured" };
  if (tokens[owner] === t || tokens["*"] === t) return { ok: true };
  return { ok: false, reason: "progress intake token does not match owner" };
}
export function authorizeRead(header, readToken) {
  const t = bearer(header);
  if (!readToken) return { ok: false, reason: "progress read not configured" };
  if (!t || t !== readToken)
    return { ok: false, reason: "progress read bearer required" };
  return { ok: true };
}

/** unified-auth api token validation (caller migration #1):
 * bearer validated against auth /userinfo (token itself is
 * the credential, no client secret at this resource), must
 * be an api-minted token (client_id api) carrying the wanted
 * scope or progress:admin. 60s positive cache keyed by token
 * hash so report bursts don't hammer auth; revocation lands
 * within the cache window. */
const apiTokenCache = new Map();
export async function validateApiToken(header, scope,
  { fetchFn = fetch, authUrl = process.env.CASU_AUTH_URL
      || "https://auth.casuconsulto.click",
    cache = apiTokenCache, now = Date.now() } = {}) {
  const t = bearer(header);
  if (!t) return { ok: false, reason: "progress bearer required" };
  const key = createHash("sha256").update(t).digest("hex");
  let info = cache.get(key);
  if (!info || info.until < now) {
    let r;
    try {
      r = await fetchFn(`${authUrl.replace(/\/$/, "")}/userinfo`, {
        headers: { authorization: `Bearer ${t}` },
        signal: AbortSignal.timeout(5000) });
    } catch (e) {
      return { ok: false,
        reason: `progress api token validation unreachable: ${e.message}` };
    }
    if (!r.ok) return { ok: false, reason: "progress api token invalid" };
    const j = await r.json().catch(() => null);
    if (!j || j.client_id !== "api")
      return { ok: false, reason: "progress api token invalid" };
    info = { sub: j.sub, username: j.preferred_username || j.name,
      scopes: String(j.scope || "").split(/\s+/).filter(Boolean),
      until: now + 60000 };
    cache.set(key, info);
  }
  if (!info.scopes.includes(scope)
      && !info.scopes.includes("progress:admin"))
    return { ok: false,
      reason: `progress api token missing scope ${scope}` };
  return { ok: true, via: "api-token",
    principal: info.username || info.sub, sub: info.sub,
    scopes: info.scopes };
}
/** write: legacy owner bearer (labeled) or api token with
 * progress:report. legacy removal is a later oz call. */
export async function authorizeWriteAsync(owner, header, tokens, opts) {
  const legacy = authorizeWrite(owner, header, tokens);
  if (legacy.ok) return { ok: true, via: "legacy", principal: owner };
  const api = await validateApiToken(header, "progress:report", opts);
  return api.ok ? api : { ok: false, reason: api.reason };
}
export async function authorizeReadAsync(header, readToken, opts) {
  const legacy = authorizeRead(header, readToken);
  if (legacy.ok) return { ok: true, via: "legacy", principal: null };
  const api = await validateApiToken(header, "progress:read", opts);
  return api.ok ? api : { ok: false, reason: api.reason };
}

/** on-demand query (oz seq amendment): relay "update on job
 * <id>" to the owning machine/harness at query_address
 * (tailnet http url) and pull current state back. attempt
 * with timeout, never guaranteed: failure serves last-known
 * + age labeled, outcome recorded on the record. plain
 * machine jobs answer directly at their endpoint. never
 * blocks aggregate render — callers opt in per record. */
export async function queryProducer(id, { store = defaultStore(),
  fetchFn = fetch, timeoutMs = 5000, now = Date.now() } = {}) {
  const all = load(store);
  const prev = all[id];
  if (!prev) throw new Error(`progress unknown id: ${id}`);
  const target = prev.query_address || prev.endpoint;
  const stamp = (outcome) => {
    prev.last_query_at = new Date(now).toISOString();
    prev.last_query_outcome = outcome;
    prev.query_attempts = (prev.query_attempts || 0) + 1;
    all[id] = prev; save(all, store);
    return { record: normalize(prev, now), query: { outcome,
      target: target || null, at: prev.last_query_at } };
  };
  if (!target || !/^https?:\/\//.test(target))
    return stamp(target ? "no-query-mechanism: address is not http(s)"
      : "no-query-mechanism: no query_address/endpoint declared");
  try {
    const r = await fetchFn(target, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/json" } });
    if (!r.ok) return stamp(`query-failed: http ${r.status}`);
    const body = await r.json();
    const fresh = body?.record || body;
    if (!fresh || typeof fresh !== "object")
      return stamp("query-failed: bad shape");
    // pull current state back through the same validation;
    // identity fields stay the record's own.
    const row = report({ id, owner: prev.owner, label: prev.label,
      class: prev.class, source: prev.source,
      endpoint: prev.endpoint, query_address: prev.query_address,
      phase: fresh.phase ?? prev.phase, note: fresh.note ?? prev.note,
      done: fresh.done ?? prev.done, total: fresh.total ?? prev.total,
      terminal: fresh.terminal ?? prev.terminal }, { store, now });
    // stamp on the fresh record, not the stale prev object
    const all2 = load(store);
    all2[id].last_query_at = new Date(now).toISOString();
    all2[id].last_query_outcome = "ok";
    all2[id].query_attempts = 0;
    save(all2, store);
    return { record: normalize(all2[id], now),
      query: { outcome: "ok", target, at: all2[id].last_query_at } };
  } catch (e) {
    return stamp(`query-failed: ${e.name === "TimeoutError" || e.name === "AbortError" ? "timeout" : e.message}`);
  }
}

/** stale-triggered query sweep (oz seq amendment): agent
 * tasks primarily push; the apparatus initiates pull when an
 * active agent job crosses the no-update (stale) threshold.
 * attempts recorded on the record, exponential backoff
 * 15m -> 4h cap, no hammer loop. returns per-record outcomes;
 * callers fire it without blocking aggregate render. */
export async function sweepStaleQueries({ store = defaultStore(),
  fetchFn = fetch, now = Date.now(), timeoutMs = 5000 } = {}) {
  const due = list({ store, now, class: "agent", active: true,
    stale: true })
    .filter((r) => r.query_address || r.endpoint)
    .filter((r) => {
      if (!r.last_query_at) return true;
      const backoff = Math.min(30 * 60_000 * 2 ** (r.query_attempts || 0),
        4 * 3600_000);
      return now - Date.parse(r.last_query_at) >= backoff;
    });
  const results = [];
  for (const r of due) {
    const out = await queryProducer(r.id,
      { store, fetchFn, timeoutMs, now });
    results.push({ id: r.id, outcome: out.query.outcome });
  }
  return { swept: results.length, results };
}

/** aggregate rows for infra: central records only (tx and
 * doctor feed in as records), grouped machine/agent/terminal. */
export function aggregate(rows) {
  const active = rows.filter((r) => !r.terminal);
  const split = splitLiveHistory(rows);
  return { machine: active.filter((r) => r.class === "machine"),
    agent: active.filter((r) => r.class !== "machine"),
    live: split.live, history: split.history, counts: split.counts,
    terminal: split.history,
    stale: active.filter((r) => r.stale).length,
    total: rows.length };
}
