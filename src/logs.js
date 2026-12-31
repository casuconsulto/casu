// central structured logging (spec central-logging, slice 1).
// one event schema, sqlite store, per-property bearer ingest,
// retention errors/warnings 180d info 30d, debug never central.
// javascript/bun; bun:sqlite with node:sqlite fallback so the
// cli verb loads under node too. fingerprint normalisation is
// shared with errors.js so log lines and error records join.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fingerprint, redact } from "./errors.js";
import { channelsOf, hostOf } from "./registry.js";

export const STORE = process.env.CASU_LOGS_STORE ||
  join(import.meta.dirname, "..", "snapshots", "logs.db");
export const LEVELS = ["error", "warning", "info"];
export const RETENTION_DAYS = { error: 180, warning: 180, info: 30 };
export const INGEST_RATE_PER_MIN = 120;
export const BATCH_MAX = 100;
const MSG_MAX = 1000;
const FIELDS_MAX = 4000;

const LEVEL_ALIASES = { warn: "warning", informational: "info", err: "error" };

export function normalizeLevel(level) {
  const l = LEVEL_ALIASES[String(level || "").toLowerCase()] ||
    String(level || "").toLowerCase();
  if (l === "debug")
    throw new Error("debug events stay local, never central (spec central-logging)");
  if (!LEVELS.includes(l))
    throw new Error(`unknown level ${level} (${LEVELS.join("|")})`);
  return l;
}

function openDb(store) {
  mkdirSync(dirname(store), { recursive: true });
  let db;
  try {
    const { Database } = require("bun:sqlite");
    db = new Database(store);
  } catch {
    const { DatabaseSync } = require("node:sqlite");
    db = new DatabaseSync(store);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL, received_at TEXT NOT NULL,
    property TEXT NOT NULL, level TEXT NOT NULL, kind TEXT NOT NULL,
    msg TEXT NOT NULL, fields TEXT, trace TEXT, fingerprint TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_events_property_ts ON events(property, ts);
    CREATE INDEX IF NOT EXISTS idx_events_fingerprint ON events(fingerprint);
    CREATE INDEX IF NOT EXISTS idx_events_kind_ts ON events(kind, ts);`);
  return db;
}

function validateEvent(ev, now) {
  if (!ev || typeof ev !== "object") throw new Error("event must be an object");
  const property = String(ev.property || "").trim();
  const kind = String(ev.kind || "").trim();
  const msg = String(ev.msg ?? ev.message ?? "").trim();
  if (!property) throw new Error("event requires property");
  if (!kind) throw new Error("event requires kind");
  if (!msg) throw new Error("event requires msg");
  const level = normalizeLevel(ev.level || "info");
  const ts = ev.ts ? new Date(ev.ts) : new Date(now);
  if (Number.isNaN(ts.getTime())) throw new Error(`bad ts ${ev.ts}`);
  let fields = null;
  if (ev.fields != null) {
    if (typeof ev.fields !== "object" || Array.isArray(ev.fields))
      throw new Error("fields must be an object");
    fields = redact(JSON.stringify(ev.fields)).slice(0, FIELDS_MAX);
    JSON.parse(fields); // redaction must not break json; fail loud if it does
  }
  const cleanMsg = redact(msg).slice(0, MSG_MAX);
  return {
    ts: ts.toISOString(), received_at: now, property, level, kind,
    msg: cleanMsg, fields,
    trace: ev.trace ? String(ev.trace).slice(0, 200) : null,
    fingerprint: fingerprint(property, kind, cleanMsg),
  };
}

/** ingest one event or a batch. all-or-nothing: a bad event in a
 * batch rejects the batch naming the index, nothing half-lands. */
export function ingest(input, { store = STORE, now = new Date().toISOString() } = {}) {
  const events = Array.isArray(input) ? input
    : Array.isArray(input?.events) ? input.events : [input];
  if (!events.length) throw new Error("no events");
  if (events.length > BATCH_MAX)
    throw new Error(`batch ${events.length} over cap ${BATCH_MAX}`);
  const rows = events.map((ev, i) => {
    try { return validateEvent(ev, now); }
    catch (e) { throw new Error(`event ${i}: ${e.message}`); }
  });
  const db = openDb(store);
  try {
    const stmt = db.prepare(`INSERT INTO events
      (ts, received_at, property, level, kind, msg, fields, trace, fingerprint)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const ids = [];
    db.exec("BEGIN");
    try {
      for (const r of rows) {
        const info = stmt.run(r.ts, r.received_at, r.property, r.level,
          r.kind, r.msg, r.fields, r.trace, r.fingerprint);
        ids.push(Number(info.lastInsertRowid));
      }
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
    return { accepted: rows.length, ids,
      fingerprints: [...new Set(rows.map((r) => r.fingerprint))] };
  } finally { db.close(); }
}

/** casu server self-logging vocabulary (spec polybius-log-viewer
 * producer sweep, slice 3): the apparatus logs itself under
 * property casu or its silence means nothing. kinds are a closed
 * vocabulary — an unknown self kind is refused, never invented at
 * a call site. deploy/doctor failure kinds are deliberately not
 * here yet: that seam is cli-side and needs the remote producer
 * path plus a gate-block-vs-failure distinction (held, named). */
export const SELF_LOG_KINDS = {
  "casu.ingest_rejected": "warning",
  "casu.rotate": "info",
  "casu.consult_unavailable": "warning",
};
export const SELF_LOG_THROTTLE_MS = 60000;
const selfLogState = new Map(); // kind+reason -> {last, suppressed}
export function resetSelfLogThrottle() { selfLogState.clear(); }

/** write one self-log line straight into the store this process
 * owns. never throws, never consults (logging a consult failure
 * must not itself consult — no recursion), redaction rides the
 * ingest validation path. rejection/consult lines are throttled
 * per kind+reason so an unauthenticated flood cannot turn the
 * log into a write amplifier; suppressed lines are counted and
 * the count rides the next line that lands, never silent. */
export function selfLog({ kind, msg, fields = null, store = STORE,
  now = new Date().toISOString(),
  throttleMs = SELF_LOG_THROTTLE_MS } = {}) {
  try {
    const level = SELF_LOG_KINDS[kind];
    if (!level) return { logged: false, error: `unknown self-log kind ${kind}` };
    // producer redaction boundary: scrub credential-shaped words
    // here — ingest fields redaction is a backstop and its
    // replacement can break the fields json when a value merely
    // mentions a token (auth reasons do).
    const scrub = (v) => String(v)
      .replace(/\b(bearer|token|secret|password|api[_-]?key|authorization)\b/gi,
        "[redacted]").slice(0, 200);
    const cleanFields = {};
    for (const [k, v] of Object.entries(fields || {}))
      cleanFields[k] = typeof v === "string" ? scrub(v) : v;
    const key = `${kind}:${cleanFields.reason || ""}`;
    const prev = selfLogState.get(key);
    const at = Date.parse(now);
    if (throttleMs > 0 && prev && at - prev.last < throttleMs) {
      prev.suppressed += 1;
      return { logged: false, throttled: true, suppressed: prev.suppressed };
    }
    if (prev?.suppressed)
      cleanFields.suppressed_since_last = prev.suppressed;
    const out = ingest({ property: "casu", level, kind,
      msg: scrub(msg || kind).slice(0, 300), fields: cleanFields,
      ts: now }, { store, now });
    selfLogState.set(key, { last: at, suppressed: 0 });
    return { logged: true, id: out.ids[0], fingerprint: out.fingerprints[0] };
  } catch (e) {
    return { logged: false, error: String(e?.message || e) };
  }
}

export function parseSince(since, now = Date.now()) {
  if (!since) return null;
  const m = /^(\d+(?:\.\d+)?)d$/.exec(String(since));
  if (m) return new Date(now - Number(m[1]) * 86400000).toISOString();
  const t = Date.parse(since);
  if (Number.isNaN(t)) throw new Error(`bad --since ${since} (iso or Nd)`);
  return new Date(t).toISOString();
}

/** consult: raw lines for a property, reading order (oldest first
 * within the returned window; window is the newest `limit`). */
export function query({ property = null, since = null, level = null,
  kind = null, fingerprint: fp = null, limit = 100, store = STORE } = {}) {
  if (!existsSync(store)) return [];
  const where = [], args = [];
  if (property) { where.push("property = ?"); args.push(property); }
  const sinceIso = parseSince(since);
  if (sinceIso) { where.push("ts >= ?"); args.push(sinceIso); }
  if (level) { where.push("level = ?"); args.push(normalizeLevel(level)); }
  if (kind) { where.push("kind = ?"); args.push(kind); }
  if (fp) { where.push("fingerprint = ?"); args.push(fp); }
  const lim = Math.min(Math.max(1, Number(limit) || 100), 1000);
  const db = openDb(store);
  try {
    const rows = db.prepare(`SELECT * FROM events
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY ts DESC, id DESC LIMIT ?`).all(...args, lim);
    return rows.reverse().map(shape);
  } finally { db.close(); }
}

function shape(r) {
  return { id: r.id, ts: r.ts, received_at: r.received_at,
    property: r.property, level: r.level, kind: r.kind, msg: r.msg,
    fields: r.fields ? JSON.parse(r.fields) : null,
    trace: r.trace, fingerprint: r.fingerprint };
}

/** problems aggregate: per property/kind/fingerprint counts over
 * the window. this is what problems/advisory consumes. */
export function problems({ since = "30d", store = STORE } = {}) {
  if (!existsSync(store)) return { since: parseSince(since), problems: [] };
  const sinceIso = parseSince(since);
  const db = openDb(store);
  try {
    const rows = db.prepare(`SELECT property, kind, fingerprint,
        COUNT(*) AS count, MIN(ts) AS first, MAX(ts) AS last,
        GROUP_CONCAT(DISTINCT level) AS levels
      FROM events WHERE ts >= ? AND level IN ('error','warning')
      GROUP BY property, kind, fingerprint
      ORDER BY count DESC, last DESC`).all(sinceIso);
    const sample = db.prepare(
      "SELECT msg FROM events WHERE fingerprint = ? ORDER BY ts DESC LIMIT 1");
    return { since: sinceIso, problems: rows.map((r) => ({
      property: r.property, kind: r.kind, fingerprint: r.fingerprint,
      count: r.count, first: r.first, last: r.last,
      levels: String(r.levels).split(","),
      sample: sample.get(r.fingerprint)?.msg || null })) };
  } finally { db.close(); }
}

/** retention rotation: aged rows per level deleted on --apply,
 * dry-run counts otherwise. vacuum on apply. */
export function rotate({ store = STORE, now = new Date().toISOString(),
  apply = false } = {}) {
  if (!existsSync(store))
    return { applied: !!apply, dropped: {}, total: 0, note: "no store yet" };
  const db = openDb(store);
  try {
    const dropped = {};
    for (const [level, days] of Object.entries(RETENTION_DAYS)) {
      const cutoff = new Date(Date.parse(now) - days * 86400000).toISOString();
      if (apply) {
        const info = db.prepare(
          "DELETE FROM events WHERE level = ? AND ts < ?").run(level, cutoff);
        dropped[level] = Number(info.changes);
      } else {
        dropped[level] = db.prepare(
          "SELECT COUNT(*) AS n FROM events WHERE level = ? AND ts < ?")
          .get(level, cutoff).n;
      }
    }
    if (apply) db.exec("VACUUM");
    const total = Object.values(dropped).reduce((a, b) => a + b, 0);
    const out = { applied: !!apply, retention_days: RETENTION_DAYS,
      dropped, total };
    // self-log after the deletes land (dry-run writes nothing,
    // including no line). throttleMs 0: rotation is an operator
    // act, every applied run is citable. never-throw via selfLog.
    if (apply) out.self_log = selfLog({ kind: "casu.rotate", store, now,
      throttleMs: 0,
      msg: `retention rotation applied, dropped ${total} aged line(s)`,
      fields: { dropped_error: dropped.error || 0,
        dropped_warning: dropped.warning || 0,
        dropped_info: dropped.info || 0, dropped_total: total } });
    return out;
  } finally { db.close(); }
}

/** per-property bearer auth. no wildcard: a "*" token in the map
 * is ignored on purpose (oz 2026-12-29, per property). unconfigured
 * property = closed. constant-time compare. */
export function authorizeIngest(property, authHeader, tokens = {}) {
  const want = property ? tokens[property] : null;
  if (!want) return { ok: false, reason: "ingest not configured for property" };
  const got = String(authHeader || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(got), b = Buffer.from(String(want));
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return { ok: false, reason: "bad bearer token" };
  return { ok: true };
}

export function authorizeRead(authHeader, readToken) {
  if (!readToken) return { ok: false, reason: "log consult not configured" };
  const got = String(authHeader || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(got), b = Buffer.from(String(readToken));
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return { ok: false, reason: "bad bearer token" };
  return { ok: true };
}

/** token map from vars: CASU_LOGS_TOKENS json, else token file
 * (CASU_LOGS_TOKENS_FILE or logs-tokens.json beside the store).
 * file shape {tokens: {property: token}, read_token: "..."}. */
export function loadTokens(vars = {}, store = STORE) {
  if (vars.CASU_LOGS_TOKENS) {
    try { return { tokens: JSON.parse(vars.CASU_LOGS_TOKENS),
      readToken: vars.CASU_LOGS_READ_TOKEN || null }; }
    catch { return { tokens: {}, readToken: null }; }
  }
  const file = vars.CASU_LOGS_TOKENS_FILE ||
    join(dirname(store), "..", "logs-tokens.json");
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      return { tokens: parsed.tokens || parsed,
        readToken: vars.CASU_LOGS_READ_TOKEN || parsed.read_token || null };
    } catch { return { tokens: {}, readToken: null }; }
  }
  return { tokens: {}, readToken: vars.CASU_LOGS_READ_TOKEN || null };
}

export const DEFAULT_LOGS_URL = "https://api.casuconsulto.click/casu";

/** consult wiring: where a reader (cli verb, aggregate consumers)
 * finds the central store. env wins; otherwise the read token
 * already minted into the enrollment token file pairs with the
 * canonical api url, so a plain `casu logs problems` consults
 * polybius instead of silently reading a nonexistent local store
 * (2026-12-30: every vm consult read empty that way). returns
 * null when no read token is configured anywhere — callers must
 * label that unavailable, never empty. token value never logged. */
export function consultConfig({ env = process.env,
  tokensFile = env.CASU_LOGS_TOKENS_FILE || DEFAULT_TOKENS_FILE } = {}) {
  let readToken = env.CASU_LOGS_READ_TOKEN || null;
  if (!readToken && existsSync(tokensFile)) {
    try {
      readToken = JSON.parse(readFileSync(tokensFile, "utf8")).read_token || null;
    } catch { readToken = null; }
  }
  if (!readToken) return null;
  return { url: (env.CASU_LOGS_URL || DEFAULT_LOGS_URL).replace(/\/$/, ""),
    readToken };
}

export function storeExists(store = STORE) { return existsSync(store); }

/** shared central consult for every reader (cli aggregate
 * consumers, doctor kinds, infra panel logs section): fetch
 * problems aggregate (+ kinds unless kinds:false) from central
 * with the read token server-side only. distinct outcomes:
 * source central with data (possibly truly empty), or source
 * unavailable with a reason — never silent-empty, never local
 * fallback dressed as central (2026-12-31: panel rendered the
 * enrollment message from an absent local store while central
 * held thousands of lines). token value never returned/logged. */
export async function consultLogs({ since = "30d", kinds: wantKinds = true,
  aggregate: wantAggregate = true, properties: wantProperties = false,
  cfg = consultConfig(), fetchImpl = fetch, timeoutMs = 10000,
  now = () => new Date().toISOString() } = {}) {
  const fetched_at = now();
  if (!cfg)
    return { source: "unavailable", fetched_at, aggregate: null,
      kindRows: null, propertyRows: null,
      unavailable: "no logs read token configured " +
        "(enroll or set CASU_LOGS_READ_TOKEN)" };
  const get = async (path) => {
    const res = await fetchImpl(`${cfg.url}${path}`, {
      headers: { authorization: `Bearer ${cfg.readToken}` },
      signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false)
      throw new Error(body.error || `logs consult ${res.status}`);
    return body.result;
  };
  try {
    const [aggregate, kindRows] = await Promise.all([
      wantAggregate
        ? get(`/logs/problems.json?since=${encodeURIComponent(since)}`)
        : Promise.resolve(null),
      wantKinds ? get("/logs/kinds.json") : Promise.resolve(null)]);
    // per-property rows are opt-in (doctor silent-producer) and
    // partial-failure labeled: a server without the route yet
    // must not take the whole consult down, and the silent check
    // reads unavailable, never silent-healthy.
    let propertyRows = null, propertiesUnavailable = null;
    if (wantProperties) {
      try { propertyRows = await get("/logs/properties.json"); }
      catch (e) {
        propertiesUnavailable =
          `central per-property consult failed: ${String(e?.message || e)}`;
      }
    }
    return { source: "central", fetched_at, aggregate, kindRows,
      propertyRows,
      ...(propertiesUnavailable
        ? { properties_unavailable: propertiesUnavailable } : {}) };
  } catch (e) {
    return { source: "unavailable", fetched_at, aggregate: null,
      kindRows: null, propertyRows: null,
      unavailable: `central logs consult failed: ${String(e?.message || e)}` };
  }
}

/** distinct kinds in the store with counts: doctor new-kind
 * flags + panel section read this (slice 2). */
export function kinds({ store = STORE } = {}) {
  if (!existsSync(store)) return [];
  const db = openDb(store);
  try {
    return db.prepare(`SELECT kind, COUNT(*) AS count,
        COUNT(DISTINCT property) AS properties,
        GROUP_CONCAT(DISTINCT level) AS levels, MAX(ts) AS last
      FROM events GROUP BY kind ORDER BY count DESC, kind`).all()
      .map((r) => ({ kind: r.kind, count: r.count,
        properties: r.properties, levels: String(r.levels).split(","),
        last: r.last }));
  } finally { db.close(); }
}

/** per-property activity: doctor silent-producer reads this.
 * last_non_enrollment excludes the logs.enrolled probe line —
 * enrollment without a producer is a token, not coverage. */
export function propertyRows({ store = STORE } = {}) {
  if (!existsSync(store)) return [];
  const db = openDb(store);
  try {
    return db.prepare(`SELECT property, COUNT(*) AS count,
        MIN(ts) AS first, MAX(ts) AS last,
        SUM(CASE WHEN kind != 'logs.enrolled' THEN 1 ELSE 0 END)
          AS non_enrollment_count,
        MAX(CASE WHEN kind != 'logs.enrolled' THEN ts END)
          AS last_non_enrollment,
        MIN(CASE WHEN kind = 'logs.enrolled' THEN ts END) AS enrolled_at
      FROM events GROUP BY property ORDER BY property`).all()
      .map((r) => ({ property: r.property, count: r.count,
        first: r.first, last: r.last,
        non_enrollment_count: r.non_enrollment_count,
        last_non_enrollment: r.last_non_enrollment,
        enrolled_at: r.enrolled_at }));
  } finally { db.close(); }
}

/** enrolled property names from the token file (names only,
 * values never read out). null = no readable token file, so the
 * enrolled set is unknown — callers label unavailable. */
export function enrolledProperties({ tokensFile = DEFAULT_TOKENS_FILE } = {}) {
  if (!existsSync(tokensFile)) return null;
  try {
    const parsed = JSON.parse(readFileSync(tokensFile, "utf8"));
    return Object.keys(parsed.tokens || {}).sort();
  } catch { return null; }
}

/** casu's own producer token from the token file, for cli acts
 * that write central as casu (rotate). value never printed. */
export function selfToken({ tokensFile = DEFAULT_TOKENS_FILE } = {}) {
  if (!existsSync(tokensFile)) return null;
  try {
    return JSON.parse(readFileSync(tokensFile, "utf8")).tokens?.casu || null;
  } catch { return null; }
}

export const SILENT_PRODUCER_DAYS = 14;

/** doctor silent-producer flags (spec polybius-log-viewer
 * producer sweep; N=14d is inference, labeled): an enrolled
 * property whose last non-enrollment line is older than the
 * window is named, not assumed healthy. a recent enrollment is
 * the baseline, so a just-enrolled property is not flagged
 * before it has had the window to emit. zero lines at all
 * (enrollment probe never landed) flags immediately. */
export function silentProducerFlags({ enrolled, propertyRows: rows,
  now = new Date().toISOString(), days = SILENT_PRODUCER_DAYS } = {}) {
  const byProperty = new Map((rows || []).map((r) => [r.property, r]));
  const cutoff = Date.parse(now) - days * 86400000;
  const flags = [];
  for (const property of enrolled || []) {
    const r = byProperty.get(property);
    const baseline = r?.last_non_enrollment || r?.enrolled_at || null;
    if (baseline && Date.parse(baseline) >= cutoff) continue;
    const detail = !r
      ? `enrolled property ${property} has no central lines at all ` +
        `(enrollment probe never landed); producer wiring owed`
      : !r.last_non_enrollment
        ? `enrolled property ${property} has only its logs.enrolled ` +
          `line (${String(r.enrolled_at).slice(0, 10)}), no producer ` +
          `line in ${days}d; enrollment is a token, not coverage`
        : `enrolled property ${property} last emitted ` +
          `${String(r.last_non_enrollment).slice(0, 10)}, no ` +
          `non-enrollment line in ${days}d`;
    flags.push({ kind: `log-silent-${property}`,
      flagClass: "informational", property,
      last_non_enrollment: r?.last_non_enrollment || null,
      enrolled_at: r?.enrolled_at || null, detail });
  }
  return flags;
}

export const KNOWN_KINDS = process.env.CASU_LOGS_KNOWN ||
  join(import.meta.dirname, "..", "snapshots", "logs-known-kinds.json");

/** doctor: new central log kinds + silent enrolled producers,
 * informational, never debt — same shape as errorsDebt so
 * doctor/panel treat them alike. the silent check is labeled
 * unavailable whenever its inputs were not consulted (no
 * per-property rows, no enrolled list, consult failure passed
 * in) — never silent-healthy. */
export function logsDebt({ store = STORE, knownPath = KNOWN_KINDS,
  kindRows = null, propertyRows: rows = null, enrolled = null,
  propertiesUnavailable = null, now = undefined,
  silentDays = SILENT_PRODUCER_DAYS } = {}) {
  const known = existsSync(knownPath)
    ? new Set(JSON.parse(readFileSync(knownPath, "utf8"))) : new Set();
  if (!kindRows && !existsSync(store))
    return { flags: [], source: "unavailable",
      unavailable: "no local logs store; central kinds not consulted",
      silent: { source: "unavailable", days: silentDays,
        unavailable: "silent-producer check unavailable: " +
          "no local logs store; central not consulted" } };
  const kindFlags = (kindRows || kinds({ store }))
    .filter((k) => !known.has(k.kind))
    .map((k) => ({ kind: `log-kind-new-${k.kind}`,
      flagClass: "informational", count: k.count,
      detail: `new central log kind ${k.kind} ×${k.count} from ${k.properties} propert${k.properties === 1 ? "y" : "ies"}, last ${String(k.last).slice(0, 10)}; acknowledge: casu logs acknowledge --kind ${k.kind}` }));
  const enrolledList = enrolled;
  const propRows = rows || (kindRows ? null : propertyRows({ store }));
  let silent, silentFlags = [];
  if (propertiesUnavailable)
    silent = { source: "unavailable", days: silentDays,
      unavailable: `silent-producer check unavailable: ${propertiesUnavailable}` };
  else if (!propRows)
    silent = { source: "unavailable", days: silentDays,
      unavailable: "silent-producer check unavailable: " +
        "per-property rows not consulted" };
  else if (!enrolledList)
    silent = { source: "unavailable", days: silentDays,
      unavailable: "silent-producer check unavailable: " +
        "enrolled list unknown (no readable logs token file)" };
  else {
    silentFlags = silentProducerFlags({ enrolled: enrolledList,
      propertyRows: propRows, now, days: silentDays });
    silent = { source: kindRows ? "central" : "local", days: silentDays,
      enrolled_count: enrolledList.length,
      silent_count: silentFlags.length };
  }
  return { source: kindRows ? "central" : "local",
    flags: [...kindFlags, ...silentFlags], silent };
}

export function acknowledgeKind({ kind, knownPath = KNOWN_KINDS } = {}) {
  if (!kind) throw new Error("logs acknowledge requires --kind");
  const known = existsSync(knownPath)
    ? JSON.parse(readFileSync(knownPath, "utf8")) : [];
  const next = [...new Set([...known, kind])].sort();
  mkdirSync(dirname(knownPath), { recursive: true });
  writeFileSync(knownPath, JSON.stringify(next, null, 2));
  return { acknowledged: kind, known: next };
}

/** top properties for enrollment: every registry property with a
 * service channel + canonical host (can produce server logs),
 * not retired. registry order preserved. */
export function topProperties(registry) {
  return Object.entries(registry?.projects || {})
    .filter(([name, p]) => !p.retired && hostOf(name, p, "prod") &&
      channelsOf(p).includes("service"))
    .map(([slug]) => slug);
}

export const DEFAULT_TOKENS_FILE = join(homedir(), ".config", "casu",
  "logs-tokens.json");

/** enroll properties: mint a per-property bearer for each slug
 * not already in the token file; existing tokens untouched
 * (rotation is a separate, named act). values never returned or
 * printed — names/count only. file mode 600, outside git.
 * dry-run default; apply writes. */
export function enrollProperties({ slugs, tokensFile = DEFAULT_TOKENS_FILE,
  apply = false, mint = () => randomBytes(24).toString("base64url") } = {}) {
  if (!Array.isArray(slugs) || !slugs.length)
    throw new Error("enroll requires property slugs");
  const parsed = existsSync(tokensFile)
    ? JSON.parse(readFileSync(tokensFile, "utf8")) : {};
  const tokens = { ...(parsed.tokens || {}) };
  const added = [], already = [];
  for (const slug of slugs) {
    if (tokens[slug]) already.push(slug);
    else { tokens[slug] = mint(); added.push(slug); }
  }
  const readToken = parsed.read_token || mint();
  if (apply && (added.length || !parsed.read_token)) {
    mkdirSync(dirname(tokensFile), { recursive: true });
    writeFileSync(tokensFile,
      JSON.stringify({ tokens, read_token: readToken }, null, 2),
      { mode: 0o600 });
    chmodSync(tokensFile, 0o600);
  }
  return { applied: !!apply, tokens_file: tokensFile,
    enrolled: Object.keys(tokens).sort(),
    enrolled_count: Object.keys(tokens).length,
    added, already, read_token_present: true };
}

/** panel section body: aggregate first, kinds, consult pointers.
 * shape+label, never color alone. distinct states, never merged:
 * central with lines; central queried truly empty (only state
 * that may show enrollment advice); unavailable (config missing /
 * fetch failed / not consulted / absent local store) labeled as
 * unavailable. local store read only when explicitly passed and
 * present — an absent local store alone must never render as
 * "no central log lines yet" (2026-12-31 panel bug). */
export function renderLogsSection({ aggregate = null, kindRows = null,
  source = null, fetched_at = null, unavailable = null,
  store = null } = {}) {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  if (unavailable || source === "unavailable")
    return `<p>▲ central logs unavailable — ${esc(unavailable || "consult failed")}` +
      `${fetched_at ? ` · checked ${esc(fetched_at)}` : ""}` +
      ` · consult: casu logs problems</p>`;
  let agg = aggregate, ks = kindRows, src = source;
  if (!agg && !ks) {
    if (store && existsSync(store)) {
      agg = problems({ since: "30d", store }); ks = kinds({ store });
      src = src || "local";
    } else {
      return `<p>▲ central logs unavailable — ` +
        `${store ? "no local logs store; central not consulted"
          : "central logs not consulted"} · consult: casu logs problems</p>`;
    }
  }
  agg = agg || { since: null, problems: [] }; ks = ks || [];
  const fresh = fetched_at ? ` · fetched ${esc(fetched_at)}` : "";
  if (!agg.problems.length && !ks.length) {
    if (src === "central")
      return `<p>● no central log lines yet — central store queried ` +
        `empty${fresh} · producers enroll with casu logs enroll, ` +
        `helper src/log-producer.js</p>`;
    return `<p>● no log lines in ${esc(src || "local")} store${fresh}</p>`;
  }
  const rows = agg.problems.slice(0, 25).map((p) =>
    `<div><strong>${p.levels.includes("error") ? "▲ error" : "◆ warning"} ${esc(p.property)}/${esc(p.kind)}</strong> ×${p.count} · first ${esc(p.first.slice(0, 10))} · last ${esc(p.last.slice(0, 10))}<br><span class="muted">${esc(p.sample)} · fp ${esc(p.fingerprint)} · consult: casu logs ${esc(p.property)} --fingerprint ${esc(p.fingerprint)}</span></div>`).join("");
  const kindLine = ks.length
    ? `<p>${ks.length} kind(s): ${ks.slice(0, 20).map((k) => `${esc(k.kind)} ×${k.count}`).join(" · ")}</p>` : "";
  return `<p>${src ? `● source ${esc(src)}${fresh} · ` : ""}${agg.problems.length} error/warning fingerprint(s) since ${esc(String(agg.since).slice(0, 10))} · retention error/warning 180d info 30d</p>${kindLine}${rows}`;
}

const GLYPH = { error: "▲", warning: "◆", info: "▸" };
export function formatLogs(rows) {
  if (!rows.length) return "● no log lines in window";
  return rows.map((r) =>
    `${GLYPH[r.level] || "▸"} ${r.ts} ${r.property}/${r.kind} ${r.msg}` +
    ` [id ${r.id} fp ${r.fingerprint}${r.trace ? ` trace ${r.trace}` : ""}]`)
    .join("\n");
}
export function formatProblems(out) {
  if (!out.problems.length) return `● no error/warning problems since ${out.since}`;
  return out.problems.map((p) =>
    `${p.levels.includes("error") ? "▲" : "◆"} ${p.property}/${p.kind} ×${p.count}` +
    ` first ${p.first.slice(0, 10)} last ${p.last.slice(0, 10)} fp ${p.fingerprint}\n  ${p.sample}`)
    .join("\n");
}

// ------------------------------------------------------------------
// polybius log viewer slice A (spec polybius-log-viewer): server
// component query/aggregate api. one predicate-shaped filter object
// in; stream page + facet counts (filtered and unfiltered-in-scope)
// + state envelope out. this is the only read path mounts use:
// polybius shell, infra embed, casu logs cli, tx/progress joins,
// mcp /logs all compile to this filter object and render this
// envelope. sort is received_at (fork 8); producer ts skew beyond
// SKEW_THRESHOLD_MS is flagged on the row and facetable, never
// allowed to reorder history silently.
//
// states are server-reported and never merged: ok (matched > 0),
// empty (store queried, scope valid, zero matched; unfiltered
// facet counts prove whether the store itself is empty),
// unavailable (no store / unreadable / central unreachable / no
// read config / auth failure, reason named, total null = unknown),
// partial (some named sources answered, some did not). unavailable
// never renders as empty in any mount, ever.
//
// scope is enforced here, server-side: mount scope (and an optional
// server ceiling) intersect to an allowed property/level/kind set;
// the filter object can only narrow inside it. widening attempts
// are clamped and the clamp is reported in envelope.scope —
// applied != requested is visible, never silent. the central read
// token lives only in consultConfig()/server vars; it is never in
// any returned envelope, event, or error string.

export const LOG_FILTER_KEYS = ["property", "level", "kind", "since",
  "until", "fingerprint", "trace", "fields", "text", "skew",
  "limit", "cursor"];
export const LOG_QUERY_LIMIT_DEFAULT = 100;
export const LOG_QUERY_LIMIT_CAP = 500;
// inference (spec says "beyond threshold", no number ratified):
// 5 minutes separates clock drift / backlog from ordinary latency.
export const SKEW_THRESHOLD_MS = 5 * 60 * 1000;

function filterError(message, code = "bad_filter", key = null) {
  const e = new Error(message);
  e.code = code;
  if (key) e.key = key;
  return e;
}

function toDimArray(value, name) {
  if (value == null) return null;
  const arr = Array.isArray(value) ? value : [value];
  if (!arr.length) return [];
  if (arr.some((v) => typeof v !== "string" || !v.trim()))
    throw filterError(`filter ${name} must be a string or array of strings`,
      "bad_filter", name);
  return [...new Set(arr.map((v) => v.trim()))];
}

/** validate + normalise the predicate filter object. unknown keys
 * fail loud with a named error — a typo'd filter silently returning
 * everything is the empty-lie in reverse. returns the normalised
 * filter (levels canonical, limit capped, since/until iso). */
export function validateLogFilter(filter = {}) {
  if (filter == null) filter = {};
  if (typeof filter !== "object" || Array.isArray(filter))
    throw filterError("filter must be an object", "bad_filter");
  for (const key of Object.keys(filter))
    if (!LOG_FILTER_KEYS.includes(key))
      throw filterError(
        `unknown filter key: ${key} (allowed: ${LOG_FILTER_KEYS.join(", ")})`,
        "unknown_filter_key", key);
  const scalar = (name) => {
    const v = filter[name];
    if (v == null) return null;
    if (typeof v !== "string" || !v.trim())
      throw filterError(`filter ${name} must be a non-empty string or null`,
        "bad_filter", name);
    return v.trim();
  };
  let fields = null;
  if (filter.fields != null) {
    if (typeof filter.fields !== "object" || Array.isArray(filter.fields))
      throw filterError("filter fields must be an object of exact-match scalars",
        "bad_filter", "fields");
    fields = {};
    for (const [k, v] of Object.entries(filter.fields)) {
      if (!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(k))
        throw filterError(`bad fields key: ${k}`, "bad_filter", "fields");
      const vals = Array.isArray(v) ? v : [v];
      if (!vals.length || vals.some((x) =>
        x !== null && !["string", "number", "boolean"].includes(typeof x)))
        throw filterError(
          `filter fields.${k} must be a scalar or array of scalars (exact match)`,
          "bad_filter", "fields");
      fields[k] = v;
    }
    if (!Object.keys(fields).length) fields = null;
  }
  let skew = null;
  if (filter.skew != null) {
    if (typeof filter.skew !== "boolean")
      throw filterError("filter skew must be true, false, or null",
        "bad_filter", "skew");
    skew = filter.skew;
  }
  let limit = LOG_QUERY_LIMIT_DEFAULT, limitClamped = false;
  if (filter.limit != null) {
    limit = Number(filter.limit);
    if (!Number.isFinite(limit) || limit < 1)
      throw filterError("filter limit must be a positive number",
        "bad_filter", "limit");
    limit = Math.floor(limit);
    if (limit > LOG_QUERY_LIMIT_CAP) {
      limit = LOG_QUERY_LIMIT_CAP;
      limitClamped = true;
    }
  }
  let cursor = null;
  if (filter.cursor != null) {
    if (typeof filter.cursor !== "string" || !filter.cursor)
      throw filterError("filter cursor must be an opaque string or null",
        "bad_filter", "cursor");
    cursor = decodeLogCursor(filter.cursor); // throws named on garbage
  }
  const parseWindow = (name) => {
    if (filter[name] == null) return null;
    try { return parseSince(filter[name]); }
    catch { throw filterError(`bad filter ${name}: ${filter[name]} (iso or Nd)`,
      "bad_filter", name); }
  };
  return {
    property: toDimArray(filter.property, "property"),
    level: toDimArray(filter.level, "level")?.map((l) => {
      try { return normalizeLevel(l); }
      catch (e) { throw filterError(e.message, "bad_filter", "level"); }
    }) ?? null,
    kind: toDimArray(filter.kind, "kind"),
    since: parseWindow("since"),
    until: parseWindow("until"),
    fingerprint: scalar("fingerprint"),
    trace: scalar("trace"),
    fields,
    text: scalar("text"),
    skew,
    limit,
    limit_clamped: limitClamped,
    cursor: filter.cursor ?? null,
    cursor_decoded: cursor,
  };
}

/** opaque keyset cursor on (received_at, id): stable under new
 * arrivals, unlike offset. clients pass it back verbatim. */
export function encodeLogCursor(row) {
  return Buffer.from(JSON.stringify({ r: row.received_at, i: row.id }))
    .toString("base64url");
}
export function decodeLogCursor(cursor) {
  try {
    const v = JSON.parse(Buffer.from(String(cursor), "base64url").toString());
    if (!v || typeof v.r !== "string" || Number.isNaN(Date.parse(v.r)) ||
        !Number.isInteger(v.i))
      throw new Error("shape");
    return { received_at: v.r, id: v.i };
  } catch {
    throw filterError("bad filter cursor (opaque, from next_cursor only)",
      "bad_filter", "cursor");
  }
}

/** mount scope: {properties, levels, kinds, label}; each dimension
 * null = unconstrained, [] = nothing allowed (distinct from null).
 * singular aliases property/level/kind accepted. unknown keys fail
 * loud — a typo'd scope silently widening is the failure this
 * component exists to prevent. */
export function validateLogScope(scope = null, what = "scope") {
  if (scope == null)
    return { properties: null, levels: null, kinds: null, label: null };
  if (typeof scope !== "object" || Array.isArray(scope))
    throw filterError(`${what} must be an object or null`, "bad_scope");
  const aliases = { property: "properties", level: "levels", kind: "kinds" };
  const out = { properties: null, levels: null, kinds: null, label: null };
  for (const [k, v] of Object.entries(scope)) {
    const dim = aliases[k] || k;
    if (!["properties", "levels", "kinds", "label"].includes(dim))
      throw filterError(`unknown ${what} key: ${k} ` +
        "(allowed: properties, levels, kinds, label)", "bad_scope", k);
    if (dim === "label") {
      if (v != null && typeof v !== "string")
        throw filterError(`${what} label must be a string`, "bad_scope", k);
      out.label = v ?? null;
      continue;
    }
    if (out[dim] !== null)
      throw filterError(`${what} ${dim} given twice (singular + plural)`,
        "bad_scope", k);
    out[dim] = toDimArray(v, `${what}.${dim}`);
    if (dim === "levels" && out.levels)
      out.levels = out.levels.map((l) => {
        try { return normalizeLevel(l); }
        catch (e) { throw filterError(e.message, "bad_scope", k); }
      });
  }
  return out;
}

// intersect filter dims with mount scope + server ceiling. returns
// applied dims (null = unconstrained, [] = matches nothing), the
// scope-only dims (for unfiltered-in-scope facets), and clamp
// reasons naming every widening attempt that was cut.
function applyScope(norm, scope, ceiling) {
  const dims = [["property", "properties"], ["level", "levels"],
    ["kind", "kinds"]];
  const applied = {}, scopeApplied = {}, reasons = [];
  for (const [fDim, sDim] of dims) {
    let allowed = null; // scope ∩ ceiling
    for (const [bound, boundName] of [[scope, "mount scope"],
        [ceiling, "server ceiling"]]) {
      const set = bound?.[sDim];
      if (set == null) continue;
      if (boundName === "server ceiling" && scope?.[sDim] != null) {
        const widened = scope[sDim].filter((v) => !set.includes(v));
        if (widened.length)
          reasons.push(`${fDim} ${widened.join(", ")} in mount scope ` +
            "outside server ceiling, clamped");
      }
      allowed = allowed == null ? [...set]
        : allowed.filter((v) => set.includes(v));
    }
    scopeApplied[fDim] = allowed;
    const requested = norm[fDim];
    if (requested == null) {
      applied[fDim] = allowed;
    } else if (allowed == null) {
      applied[fDim] = requested;
    } else {
      const cut = requested.filter((v) => !allowed.includes(v));
      if (cut.length)
        reasons.push(`${fDim} ${cut.join(", ")} outside mount scope, clamped`);
      applied[fDim] = requested.filter((v) => allowed.includes(v));
    }
  }
  return { applied, scopeApplied, reasons };
}

function scopeEnvelope(norm, scope, ceiling, appliedInfo) {
  return {
    label: scope?.label ?? null,
    requested: { property: norm.property, level: norm.level,
      kind: norm.kind },
    applied: appliedInfo.applied,
    clamped: appliedInfo.reasons.length > 0,
    clamp_reasons: appliedInfo.reasons,
  };
}

const SKEW_SQL = "ABS((julianday(received_at) - julianday(ts)) * 86400000)";

// where-clause builder. dims: applied property/level/kind sets.
// windowOnly: scope dims + since/until only (unfiltered-in-scope).
function buildWhere(norm, dims, { windowOnly = false } = {}) {
  const where = [], args = [];
  for (const dim of ["property", "level", "kind"]) {
    const set = dims[dim];
    if (set == null) continue;
    if (!set.length) { where.push("1 = 0"); continue; }
    where.push(`${dim} IN (${set.map(() => "?").join(", ")})`);
    args.push(...set);
  }
  // window is on received_at, the sort key (fork 8): a skewed
  // producer clock cannot move an event in or out of the window.
  // datetime() both sides: stored iso may or may not carry millis,
  // and text compare would misorder "00:06:00Z" vs "00:06:00.000Z".
  if (norm.since) { where.push("datetime(received_at) >= datetime(?)"); args.push(norm.since); }
  if (norm.until) { where.push("datetime(received_at) <= datetime(?)"); args.push(norm.until); }
  if (windowOnly) return { where, args };
  if (norm.fingerprint) {
    where.push("fingerprint = ?"); args.push(norm.fingerprint);
  }
  if (norm.trace) { where.push("trace = ?"); args.push(norm.trace); }
  if (norm.fields) {
    for (const [k, v] of Object.entries(norm.fields)) {
      const path = "$" + k.split(".").map((p) => `."${p}"`).join("");
      const vals = Array.isArray(v) ? v : [v];
      const bind = (x) => typeof x === "boolean" ? (x ? 1 : 0) : x;
      if (vals.length === 1 && vals[0] === null) {
        where.push("json_extract(fields, ?) IS NULL"); args.push(path);
      } else {
        where.push(`json_extract(fields, ?) IN (${vals.map(() => "?").join(", ")})`);
        args.push(path, ...vals.map(bind));
      }
    }
  }
  if (norm.text) {
    const pat = "%" + norm.text.replace(/[\\%_]/g, "\\$&") + "%";
    where.push("(msg LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\' " +
      "OR property LIKE ? ESCAPE '\\')");
    args.push(pat, pat, pat);
  }
  if (norm.skew != null)
    where.push(`${SKEW_SQL} ${norm.skew ? ">" : "<="} ${SKEW_THRESHOLD_MS}`);
  return { where, args };
}

const whereSql = ({ where }) => where.length ? `WHERE ${where.join(" AND ")}` : "";

function facetCounts(db, w) {
  const dim = (col) => Object.fromEntries(db.prepare(
    `SELECT ${col} AS k, COUNT(*) AS n FROM events ${whereSql(w)}
     GROUP BY ${col} ORDER BY n DESC, k`).all(...w.args)
    .map((r) => [r.k, r.n]));
  const agentRows = db.prepare(
    `SELECT json_extract(fields, '$."agent"') AS k, COUNT(*) AS n
     FROM events ${whereSql(w)} GROUP BY k ORDER BY n DESC, k`)
    .all(...w.args).filter((r) => r.k != null);
  const skewRow = db.prepare(
    `SELECT SUM(CASE WHEN ${SKEW_SQL} > ${SKEW_THRESHOLD_MS} THEN 1 ELSE 0 END) AS skewed,
            COUNT(*) AS total FROM events ${whereSql(w)}`).get(...w.args);
  const skewed = skewRow?.skewed ?? 0;
  return {
    property: dim("property"),
    level: dim("level"),
    kind: dim("kind"),
    agent: Object.fromEntries(agentRows.map((r) => [String(r.k), r.n])),
    skew: { skewed, not_skewed: (skewRow?.total ?? 0) - skewed },
  };
}

const emptyFacets = () => ({ property: {}, level: {}, kind: {},
  agent: {}, skew: { skewed: 0, not_skewed: 0 } });

function shapeEvent(r, { fieldsCap = null } = {}) {
  const skewMs = Date.parse(r.received_at) - Date.parse(r.ts);
  const ev = { ...shape(r), skew_ms: skewMs,
    skew: Math.abs(skewMs) > SKEW_THRESHOLD_MS,
    fields_truncated: false };
  if (fieldsCap && r.fields && r.fields.length > fieldsCap) {
    // truncation is labeled with original size, never presented as
    // whole (empty-lie at field scale); event-by-id is untruncated.
    ev.fields = { _truncated_preview: r.fields.slice(0, fieldsCap) };
    ev.fields_truncated = true;
    ev.fields_original_size = r.fields.length;
  }
  return ev;
}

function baseEnvelope({ source, fetched_at, norm, scopeEnv, notes }) {
  const { cursor_decoded, limit_clamped, ...filterEcho } = norm;
  return {
    state: "ok",
    source,
    fetched_at,
    scope: scopeEnv,
    filter: filterEcho,
    total: null,
    returned: 0,
    limit: norm.limit,
    has_more: false,
    next_cursor: null,
    reason: null,
    missing: [],
    retention_days: RETENTION_DAYS,
    notes,
  };
}

/** the server component. mode stream | aggregate | kinds.
 * aggregate = problems/fingerprint rows; pivot is stream with
 * filter.fingerprint set, not a separate endpoint family. when
 * filter.level is absent aggregate restricts to error+warning
 * (problems semantics, noted in the envelope); an explicit level
 * filter overrides. kinds = kind inventory within scope+window.
 * source is declared by the caller ("central" only when this store
 * really is central; default "local" so a local store can never
 * dress as central). validation errors throw named; store absence
 * or unreadability returns state unavailable, never empty. */
export function queryLogsComponent({ filter = {}, scope = null,
  ceiling = null, mode = "stream", store = STORE, source = "local",
  fieldsCap = null, now = () => new Date().toISOString() } = {}) {
  if (!["stream", "aggregate", "kinds"].includes(mode))
    throw filterError(`unknown mode: ${mode} (stream|aggregate|kinds)`,
      "bad_mode", "mode");
  if (fieldsCap != null &&
      (!Number.isFinite(Number(fieldsCap)) || Number(fieldsCap) < 256))
    throw filterError("fields_cap must be a number >= 256 or null",
      "bad_filter", "fields_cap");
  const norm = validateLogFilter(filter);
  const scopeV = validateLogScope(scope);
  const ceilingV = ceiling == null ? null
    : validateLogScope(ceiling, "ceiling");
  const info = applyScope(norm, scopeV, ceilingV);
  const notes = [];
  if (norm.limit_clamped)
    notes.push(`limit clamped to server cap ${LOG_QUERY_LIMIT_CAP}`);
  if (norm.since)
    notes.push("window is on received_at; retention info 30d, " +
      "warning/error 180d — aged-out vs never-happened is unknown " +
      "for windows older than retention");
  const env = baseEnvelope({ source, fetched_at: now(), norm,
    scopeEnv: scopeEnvelope(norm, scopeV, ceilingV, info), notes });
  env.mode = mode;
  const unavailable = (reason) => ({ ...env, state: "unavailable",
    reason, total: null, returned: 0,
    facets: { filtered: emptyFacets(), unfiltered_in_scope: emptyFacets() },
    ...(mode === "stream" ? { events: [] }
      : mode === "aggregate" ? { problems: [] } : { kinds: [] }) });
  if (!existsSync(store))
    return unavailable("no logs store at configured path; " +
      "central not consulted");
  // aggregate level default: error+warning unless filter says else.
  let dims = info.applied;
  if (mode === "aggregate" && norm.level == null) {
    const allowed = info.scopeApplied.level;
    dims = { ...dims, level: ["error", "warning"]
      .filter((l) => allowed == null || allowed.includes(l)) };
    notes.push("aggregate defaults to error+warning levels " +
      "(problems semantics); set filter.level to override");
  }
  let db;
  try {
    db = openDb(store);
    const wFull = buildWhere(norm, dims);
    const wScope = buildWhere(norm, info.scopeApplied, { windowOnly: true });
    const facets = { filtered: facetCounts(db, wFull),
      unfiltered_in_scope: facetCounts(db, wScope) };
    if (mode === "stream") {
      const total = db.prepare(
        `SELECT COUNT(*) AS n FROM events ${whereSql(wFull)}`)
        .get(...wFull.args).n;
      const pageWhere = { where: [...wFull.where], args: [...wFull.args] };
      if (norm.cursor_decoded) {
        pageWhere.where.push("(datetime(received_at) < datetime(?) OR " +
          "(datetime(received_at) = datetime(?) AND id < ?))");
        pageWhere.args.push(norm.cursor_decoded.received_at,
          norm.cursor_decoded.received_at, norm.cursor_decoded.id);
      }
      const rows = db.prepare(`SELECT * FROM events ${whereSql(pageWhere)}
        ORDER BY datetime(received_at) DESC, id DESC LIMIT ?`)
        .all(...pageWhere.args, norm.limit + 1);
      const hasMore = rows.length > norm.limit;
      const page = rows.slice(0, norm.limit);
      return { ...env, state: total === 0 ? "empty" : "ok", total,
        returned: page.length, has_more: hasMore,
        next_cursor: hasMore && page.length
          ? encodeLogCursor(page[page.length - 1]) : null,
        facets,
        events: page.map((r) => shapeEvent(r,
          { fieldsCap: fieldsCap ? Number(fieldsCap) : null })) };
    }
    if (mode === "kinds") {
      const total = db.prepare(`SELECT COUNT(DISTINCT kind) AS n
        FROM events ${whereSql(wFull)}`).get(...wFull.args).n;
      const rows = db.prepare(`SELECT kind, COUNT(*) AS count,
          COUNT(DISTINCT property) AS properties,
          GROUP_CONCAT(DISTINCT level) AS levels,
          MAX(received_at) AS last
        FROM events ${whereSql(wFull)} GROUP BY kind
        ORDER BY count DESC, kind LIMIT ?`).all(...wFull.args, norm.limit);
      return { ...env, state: total === 0 ? "empty" : "ok", total,
        returned: rows.length, has_more: total > rows.length, facets,
        kinds: rows.map((r) => ({ kind: r.kind, count: r.count,
          properties: r.properties,
          levels: String(r.levels).split(","), last: r.last })) };
    }
    // aggregate
    const total = db.prepare(`SELECT COUNT(*) AS n FROM (
        SELECT 1 FROM events ${whereSql(wFull)}
        GROUP BY property, kind, fingerprint)`)
      .get(...wFull.args).n;
    const rows = db.prepare(`SELECT property, kind, fingerprint,
        COUNT(*) AS count, MIN(received_at) AS first,
        MAX(received_at) AS last,
        GROUP_CONCAT(DISTINCT level) AS levels
      FROM events ${whereSql(wFull)}
      GROUP BY property, kind, fingerprint
      ORDER BY count DESC, last DESC, fingerprint LIMIT ?`)
      .all(...wFull.args, norm.limit);
    const sampleStmt = db.prepare(`SELECT id, msg, received_at FROM events
      ${whereSql({ where: [...wFull.where, "fingerprint = ?",
        "property = ?", "kind = ?"], args: [] })}
      ORDER BY received_at DESC, id DESC LIMIT 1`);
    return { ...env, state: total === 0 ? "empty" : "ok", total,
      returned: rows.length, has_more: total > rows.length, facets,
      problems: rows.map((r) => {
        const s = sampleStmt.get(...wFull.args, r.fingerprint,
          r.property, r.kind);
        return { property: r.property, kind: r.kind,
          fingerprint: r.fingerprint, count: r.count,
          first: r.first, last: r.last,
          levels: String(r.levels).split(","),
          sample: s?.msg ?? null, sample_id: s?.id ?? null,
          sample_received_at: s?.received_at ?? null };
      }) };
  } catch (e) {
    if (e.code) throw e;
    return unavailable(`logs store unreadable: ${String(e?.message || e)}`);
  } finally { db?.close(); }
}

/** one event by id, full structured object, untruncated. an id
 * outside the caller's scope is indistinguishable from nonexistent
 * (found:false, state empty, no existence leak across scope). */
export function getLogEventComponent({ id, scope = null, ceiling = null,
  store = STORE, source = "local",
  now = () => new Date().toISOString() } = {}) {
  if (!Number.isInteger(Number(id)) || Number(id) < 1)
    throw filterError("event id must be a positive integer", "bad_filter", "id");
  const scopeV = validateLogScope(scope);
  const ceilingV = ceiling == null ? null
    : validateLogScope(ceiling, "ceiling");
  const norm = validateLogFilter({});
  const info = applyScope(norm, scopeV, ceilingV);
  const env = baseEnvelope({ source, fetched_at: now(), norm,
    scopeEnv: scopeEnvelope(norm, scopeV, ceilingV, info), notes: [] });
  env.mode = "event";
  const notFound = { ...env, state: "empty", found: false, event: null,
    total: 0, returned: 0, facets: null };
  if (!existsSync(store))
    return { ...env, state: "unavailable", found: false, event: null,
      total: null, facets: null,
      reason: "no logs store at configured path; central not consulted" };
  let db;
  try {
    db = openDb(store);
    const row = db.prepare("SELECT * FROM events WHERE id = ?")
      .get(Number(id));
    if (!row) return notFound;
    for (const dim of ["property", "level", "kind"]) {
      const allowed = info.scopeApplied[dim];
      if (allowed != null && !allowed.includes(row[dim])) return notFound;
    }
    return { ...env, state: "ok", found: true, total: 1, returned: 1,
      facets: null, event: shapeEvent(row) };
  } catch (e) {
    if (e.code) throw e;
    return { ...env, state: "unavailable", found: false, event: null,
      total: null, facets: null,
      reason: `logs store unreadable: ${String(e?.message || e)}` };
  } finally { db?.close(); }
}

// ------------------------------------------------------------------
// consult side: mounts that do not hold the store (polybius shell,
// infra embed, cli, mcp) call central through here. read token from
// consultConfig(), server-side only, never in any returned value.
// unavailable is a returned envelope, never a throw and never an
// empty list; malformed filter/scope throws named before any fetch.
// sources: [{name, cfg}] for multi-source mounts — some answering
// and some not is state partial with the missing named.

async function consultOneSource({ name, cfg, path, body, fetchImpl,
  timeoutMs }) {
  if (!cfg)
    return { name, ok: false,
      reason: "no logs read token configured " +
        "(enroll or set CASU_LOGS_READ_TOKEN)" };
  try {
    const res = await fetchImpl(`${cfg.url}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.readToken}`,
        "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs) });
    const parsed = await res.json().catch(() => ({}));
    if (!res.ok || parsed.ok === false)
      return { name, ok: false,
        reason: parsed.error || `logs consult ${res.status}` };
    const result = parsed.result;
    if (result?.state === "unavailable")
      return { name, ok: false, reason: result.reason || "unavailable",
        result };
    return { name, ok: true, result };
  } catch (e) {
    return { name, ok: false,
      reason: `central logs consult failed: ${String(e?.message || e)}` };
  }
}

function mergeFacetCounts(a, b) {
  const out = emptyFacets();
  for (const src of [a, b]) {
    if (!src) continue;
    for (const dim of ["property", "level", "kind", "agent"])
      for (const [k, n] of Object.entries(src[dim] || {}))
        out[dim][k] = (out[dim][k] || 0) + n;
    out.skew.skewed += src.skew?.skewed ?? 0;
    out.skew.not_skewed += src.skew?.not_skewed ?? 0;
  }
  return out;
}

export async function consultLogQuery({ filter = {}, scope = null,
  mode = "stream", fieldsCap = null, cfg = consultConfig(),
  sources = null, fetchImpl = fetch, timeoutMs = 10000,
  now = () => new Date().toISOString() } = {}) {
  if (!["stream", "aggregate", "kinds"].includes(mode))
    throw filterError(`unknown mode: ${mode} (stream|aggregate|kinds)`,
      "bad_mode", "mode");
  const norm = validateLogFilter(filter); // typo fails loud pre-fetch
  const scopeV = validateLogScope(scope);
  const srcs = sources?.length ? sources : [{ name: "central", cfg }];
  const body = { filter, scope, mode,
    ...(fieldsCap != null ? { fields_cap: fieldsCap } : {}) };
  const outcomes = await Promise.all(srcs.map((s) =>
    consultOneSource({ ...s, path: "/logs/query.json", body,
      fetchImpl, timeoutMs })));
  const answered = outcomes.filter((o) => o.ok);
  const missing = outcomes.filter((o) => !o.ok)
    .map((o) => ({ source: o.name, reason: o.reason }));
  const sourceLabel = srcs.length === 1 ? srcs[0].name : "mixed";
  if (!answered.length) {
    const info = applyScope(norm, scopeV, null);
    const env = baseEnvelope({ source: sourceLabel, fetched_at: now(),
      norm, scopeEnv: scopeEnvelope(norm, scopeV, null, info), notes: [] });
    return { ...env, mode, state: "unavailable", total: null,
      reason: missing.map((m) => `${m.source}: ${m.reason}`).join("; "),
      missing,
      facets: { filtered: emptyFacets(),
        unfiltered_in_scope: emptyFacets() },
      ...(mode === "stream" ? { events: [] }
        : mode === "aggregate" ? { problems: [] } : { kinds: [] }) };
  }
  const first = answered[0].result;
  const notes = [...(first.notes || [])];
  let facets = { filtered: emptyFacets(),
    unfiltered_in_scope: emptyFacets() };
  for (const o of answered) {
    facets = {
      filtered: mergeFacetCounts(facets.filtered, o.result.facets?.filtered),
      unfiltered_in_scope: mergeFacetCounts(facets.unfiltered_in_scope,
        o.result.facets?.unfiltered_in_scope) };
  }
  const out = { ...first, source: sourceLabel, fetched_at: now(),
    facets, missing,
    reason: missing.length
      ? `partial: ${missing.map((m) => `${m.source} (${m.reason})`).join("; ")}`
      : null,
    notes };
  if (mode === "stream") {
    const events = answered.flatMap((o) => o.result.events || [])
      .sort((a, b) => b.received_at.localeCompare(a.received_at) ||
        b.id - a.id);
    out.total = answered.reduce((n, o) => n + (o.result.total ?? 0), 0);
    out.events = events.slice(0, norm.limit);
    out.returned = out.events.length;
    out.has_more = answered.some((o) => o.result.has_more) ||
      events.length > norm.limit;
    out.next_cursor = answered.length === 1 ? first.next_cursor : null;
    if (answered.length > 1 && out.has_more)
      notes.push("multi-source merge: next_cursor is per-source; " +
        "page each source separately");
  } else if (mode === "aggregate") {
    const byKey = new Map();
    for (const o of answered)
      for (const p of o.result.problems || []) {
        const k = `${p.property}\0${p.kind}\0${p.fingerprint}`;
        const prev = byKey.get(k);
        if (!prev) { byKey.set(k, { ...p }); continue; }
        prev.count += p.count;
        prev.first = prev.first < p.first ? prev.first : p.first;
        if (p.last > prev.last) {
          prev.last = p.last; prev.sample = p.sample;
          prev.sample_id = p.sample_id;
          prev.sample_received_at = p.sample_received_at;
        }
        prev.levels = [...new Set([...prev.levels, ...p.levels])];
      }
    const rows = [...byKey.values()]
      .sort((a, b) => b.count - a.count ||
        b.last.localeCompare(a.last));
    out.total = rows.length;
    out.problems = rows.slice(0, norm.limit);
    out.returned = out.problems.length;
    out.has_more = rows.length > norm.limit ||
      answered.some((o) => o.result.has_more);
    out.next_cursor = null;
  } else {
    const byKind = new Map();
    for (const o of answered)
      for (const r of o.result.kinds || []) {
        const prev = byKind.get(r.kind);
        if (!prev) { byKind.set(r.kind, { ...r }); continue; }
        prev.count += r.count;
        prev.properties += r.properties;
        prev.levels = [...new Set([...prev.levels, ...r.levels])];
        if (r.last > prev.last) prev.last = r.last;
      }
    if (answered.length > 1)
      notes.push("multi-source kinds: properties is a summed upper " +
        "bound, not distinct across sources");
    const rows = [...byKind.values()]
      .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
    out.total = rows.length;
    out.kinds = rows.slice(0, norm.limit);
    out.returned = out.kinds.length;
    out.has_more = rows.length > norm.limit ||
      answered.some((o) => o.result.has_more);
    out.next_cursor = null;
  }
  out.state = missing.length ? "partial"
    : out.total === 0 ? "empty" : "ok";
  return out;
}

export async function consultLogEvent({ id, scope = null,
  cfg = consultConfig(), sources = null, fetchImpl = fetch,
  timeoutMs = 10000, now = () => new Date().toISOString() } = {}) {
  if (!Number.isInteger(Number(id)) || Number(id) < 1)
    throw filterError("event id must be a positive integer", "bad_filter", "id");
  validateLogScope(scope);
  const srcs = sources?.length ? sources : [{ name: "central", cfg }];
  const outcomes = await Promise.all(srcs.map((s) =>
    consultOneSource({ ...s, path: "/logs/event.json",
      body: { id: Number(id), scope }, fetchImpl, timeoutMs })));
  const missing = outcomes.filter((o) => !o.ok)
    .map((o) => ({ source: o.name, reason: o.reason }));
  const found = outcomes.find((o) => o.ok && o.result.found);
  const answered = outcomes.filter((o) => o.ok);
  const sourceLabel = srcs.length === 1 ? srcs[0].name : "mixed";
  if (found)
    return { ...found.result, source: sourceLabel, fetched_at: now(),
      missing, state: missing.length ? "partial" : "ok",
      reason: missing.length
        ? `partial: ${missing.map((m) => m.source).join(", ")} did not answer`
        : null };
  if (!answered.length) {
    const norm = validateLogFilter({});
    const info = applyScope(norm, validateLogScope(scope), null);
    const env = baseEnvelope({ source: sourceLabel, fetched_at: now(),
      norm, scopeEnv: scopeEnvelope(norm, validateLogScope(scope),
        null, info), notes: [] });
    return { ...env, mode: "event", state: "unavailable", found: false,
      event: null, total: null, facets: null, missing,
      reason: missing.map((m) => `${m.source}: ${m.reason}`).join("; ") };
  }
  const first = answered[0].result;
  return { ...first, source: sourceLabel, fetched_at: now(), missing,
    state: missing.length ? "partial" : "empty",
    reason: missing.length
      ? `partial: ${missing.map((m) => m.source).join(", ")} did not answer; ` +
        "event may exist there"
      : null };
}
