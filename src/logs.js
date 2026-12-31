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
  aggregate: wantAggregate = true,
  cfg = consultConfig(), fetchImpl = fetch, timeoutMs = 10000,
  now = () => new Date().toISOString() } = {}) {
  const fetched_at = now();
  if (!cfg)
    return { source: "unavailable", fetched_at, aggregate: null,
      kindRows: null,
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
    return { source: "central", fetched_at, aggregate, kindRows };
  } catch (e) {
    return { source: "unavailable", fetched_at, aggregate: null,
      kindRows: null,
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

export const KNOWN_KINDS = process.env.CASU_LOGS_KNOWN ||
  join(import.meta.dirname, "..", "snapshots", "logs-known-kinds.json");

/** doctor: new central log kinds informational, never debt —
 * same shape as errorsDebt so doctor/panel treat them alike. */
export function logsDebt({ store = STORE, knownPath = KNOWN_KINDS,
  kindRows = null } = {}) {
  const known = existsSync(knownPath)
    ? new Set(JSON.parse(readFileSync(knownPath, "utf8"))) : new Set();
  if (!kindRows && !existsSync(store))
    return { flags: [], source: "unavailable",
      unavailable: "no local logs store; central kinds not consulted" };
  return { source: kindRows ? "central" : "local",
    flags: (kindRows || kinds({ store })).filter((k) => !known.has(k.kind))
    .map((k) => ({ kind: `log-kind-new-${k.kind}`,
      flagClass: "informational", count: k.count,
      detail: `new central log kind ${k.kind} ×${k.count} from ${k.properties} propert${k.properties === 1 ? "y" : "ies"}, last ${String(k.last).slice(0, 10)}; acknowledge: casu logs acknowledge --kind ${k.kind}` })) };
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
    .filter(([, p]) => !p.retired && p.canonical_host &&
      (p.channels || []).includes("service"))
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
