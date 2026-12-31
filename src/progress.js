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
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export const STORE = process.env.CASU_PROGRESS_STORE || join(import.meta.dirname, "..", "snapshots", "progress.json");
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
const FIELDS = ["id", "owner", "label", "class", "phase", "note",
  "done", "total", "terminal", "heartbeat", "test",
  "source", "endpoint", "query_address", "update_kind"];

function load(store = STORE) {
  if (!existsSync(store)) return {};
  const all = JSON.parse(readFileSync(store, "utf8"));
  if (!all || typeof all !== "object" || Array.isArray(all))
    throw new Error("progress store malformed: expected object keyed by id");
  return all;
}
function save(all, store = STORE) {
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
    test: r.test === true || r.owner === "test",
    age_seconds: Number.isFinite(ageMs) ? Math.max(0, Math.round(ageMs / 1000)) : null,
    heartbeat_age_seconds: hbMs == null || !Number.isFinite(hbMs) ? null
      : Math.max(0, Math.round(hbMs / 1000)),
    stale: !r.terminal && Number.isFinite(ageMs) && ageMs > STALE_MS[cls],
    percent: r.total > 0 ? Math.round((r.done / r.total) * 100) : 0 };
}

export function report(input = {}, { store = STORE, now = Date.now() } = {}) {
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
    const rec = { ...prev, heartbeat_at: iso };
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
  const rec = { id, owner, label, class: cls, source,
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
    phase: phase ?? prev?.phase ?? null,
    note: note ?? prev?.note ?? null,
    done, total, started: prev?.started || iso, updated: iso,
    heartbeat_at: prev?.heartbeat_at || null,
    terminal: terminal || null, test: test === true || owner === "test" };
  all[id] = rec; save(all, store);
  return normalize(rec, now);
}

export function list({ now = Date.now(), store = STORE, class: cls = null,
  active = false, stale = false, includeTest = false } = {}) {
  if (cls && !CLASSES.includes(cls))
    throw new Error(`progress class unknown: ${cls} (${CLASSES.join("|")})`);
  return Object.values(load(store)).map((r) => normalize(r, now))
    .filter((r) => includeTest || !r.test)
    .filter((r) => !cls || r.class === cls)
    .filter((r) => !active || !r.terminal)
    .filter((r) => !stale || r.stale)
    .sort((a, b) => (a.terminal ? 1 : 0) - (b.terminal ? 1 : 0)
      || b.updated.localeCompare(a.updated));
}

export function show(id, { now = Date.now(), store = STORE } = {}) {
  const rec = load(store)[id];
  if (!rec) throw new Error(`progress unknown id: ${id}`);
  return normalize(rec, now);
}

/** prune terminal records older than retention. dry-run unless apply. */
export function prune({ retentionDays = RETENTION_DAYS, apply = false,
  now = Date.now(), store = STORE } = {}) {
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

/** doctor surface: store readable + stale active, informational. */
export function progressDebt({ store = STORE, now = Date.now() } = {}) {
  try {
    const rows = list({ now, store });
    const staleRows = rows.filter((r) => r.stale);
    return { store, active: rows.filter((r) => !r.terminal).length,
      terminal: rows.filter((r) => r.terminal).length,
      stale_active: staleRows.map((r) => r.id),
      flags: staleRows.length ? [{ kind: "progress-stale-active",
        flagClass: "informational",
        detail: `${staleRows.length} active progress producer(s) stale: ${staleRows.map((r) => `${r.id} (${r.class}, ${r.age_seconds}s)`).join(", ")}` }] : [] };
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
  if (env.CASU_PROGRESS_URL && env.CASU_PROGRESS_TOKEN)
    return { url: env.CASU_PROGRESS_URL.replace(/\/$/, ""),
      token: env.CASU_PROGRESS_TOKEN, source: "env" };
  const file = env.CASU_PROGRESS_TOKENS_FILE ||
    join(homedir(), ".config", "casu", "progress-tokens.json");
  try {
    const c = JSON.parse(readFileSync(file, "utf8"));
    if (c.url && c.token)
      return { url: String(c.url).replace(/\/$/, ""), token: c.token,
        source: file };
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
  const config = centralConfig();
  if (!config) return { pushed: false, reason: "central not configured" };
  pushCentral(record, { config }).catch(() => {});
  return { pushed: "queued", url: config.url };
}

/** central intake tokens (server side): vars CASU_PROGRESS_TOKENS
 * json {owner: token}, CASU_PROGRESS_TOKEN single (write+read),
 * CASU_PROGRESS_READ_TOKEN, or token file beside the store
 * {tokens:{}, read_token}. fail closed when none configured. */
export function loadTokens(vars = {}, store = STORE) {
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

/** on-demand query (oz seq amendment): relay "update on job
 * <id>" to the owning machine/harness at query_address
 * (tailnet http url) and pull current state back. attempt
 * with timeout, never guaranteed: failure serves last-known
 * + age labeled, outcome recorded on the record. plain
 * machine jobs answer directly at their endpoint. never
 * blocks aggregate render — callers opt in per record. */
export async function queryProducer(id, { store = STORE,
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
export async function sweepStaleQueries({ store = STORE,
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
  return { machine: active.filter((r) => r.class === "machine"),
    agent: active.filter((r) => r.class !== "machine"),
    terminal: rows.filter((r) => r.terminal),
    stale: active.filter((r) => r.stale).length,
    total: rows.length };
}
