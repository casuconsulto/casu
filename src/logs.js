// central structured logging (spec central-logging, slice 1).
// one event schema, sqlite store, per-property bearer ingest,
// retention errors/warnings 180d info 30d, debug never central.
// javascript/bun; bun:sqlite with node:sqlite fallback so the
// cli verb loads under node too. fingerprint normalisation is
// shared with errors.js so log lines and error records join.
import { timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fingerprint, redact } from "./errors.js";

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
    return { applied: !!apply, retention_days: RETENTION_DAYS, dropped,
      total: Object.values(dropped).reduce((a, b) => a + b, 0) };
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
