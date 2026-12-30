// central error apparatus (infra seed 4 slice 1, spec
// infra-central-errors). one store, fingerprint-deduped records
// {fingerprint,surface,kind,message,severity,first,last,count};
// local intake slice 1, http intake later. file store.
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const STORE = process.env.CASU_ERRORS_STORE || join(import.meta.dirname, "..", "snapshots", "errors.json");
export const KNOWN_KINDS = process.env.CASU_ERRORS_KNOWN || join(import.meta.dirname, "..", "snapshots", "errors-known-kinds.json");
export const SEVERITIES = ["error", "warning", "informational"];
export const ERRORS_RETENTION_DAYS = 90;
export const ERRORS_MAX_FINGERPRINTS = 1000;
export const ERRORS_INTAKE_RATE_PER_MIN = 60;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// producer redaction is the real boundary; intake strips obvious
// secret-shaped tokens as a backstop, never stores them.
export function redact(message) {
  return String(message)
    .replace(/\b(bearer|token|secret|password|api[_-]?key)\s*[:=]?\s*\S+/gi, "$1 [redacted]")
    .slice(0, 500);
}

export function fingerprint(surface, kind, message) {
  const norm = redact(message).toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  return createHash("sha256").update(`${surface}|${kind}|${norm}`).digest("hex").slice(0, 16);
}

function load(store) {
  if (!existsSync(store)) return {};
  return JSON.parse(readFileSync(store, "utf8"));
}
function save(store, all) {
  mkdirSync(dirname(store), { recursive: true });
  writeFileSync(store, JSON.stringify(all, null, 2));
}

export function report({ surface, kind, message, severity = "error", store = STORE, now = new Date().toISOString() } = {}) {
  if (!surface || !kind || !message) throw new Error("errors report requires surface, kind, message");
  if (!SEVERITIES.includes(severity)) throw new Error(`unknown severity ${severity} (${SEVERITIES.join("|")})`);
  const fp = fingerprint(surface, kind, message);
  const all = load(store);
  const prev = all[fp];
  const rec = { fingerprint: fp, surface, kind, message: redact(message), severity,
    first: prev?.first || now, last: now, count: (prev?.count || 0) + 1 };
  all[fp] = rec;
  save(store, all);
  return rec;
}

export function list({ surface = null, kind = null, store = STORE } = {}) {
  return Object.values(load(store))
    .filter((r) => (!surface || r.surface === surface) && (!kind || r.kind === kind))
    .sort((a, b) => b.last.localeCompare(a.last) || b.count - a.count);
}

/** doctor: new error kinds informational, never debt-blocking.
 * kind is new when absent from known-kinds list; no list yet =
 * every kind new until acknowledged. */
export function errorsDebt({ store = STORE, knownPath = KNOWN_KINDS } = {}) {
  const known = existsSync(knownPath) ? new Set(JSON.parse(readFileSync(knownPath, "utf8"))) : new Set();
  const byKind = new Map();
  for (const r of list({ store })) {
    if (known.has(r.kind)) continue;
    const e = byKind.get(r.kind) || { kind: `error-kind-new-${r.kind}`, flagClass: "informational", count: 0, surfaces: new Set() };
    e.count += r.count; e.surfaces.add(r.surface); byKind.set(r.kind, e);
  }
  return { flags: [...byKind.values()].map((f) => ({ ...f, surfaces: [...f.surfaces].sort() })) };
}

/** errors list consuming the central logs aggregate (spec
 * central-logging slice 2): fingerprints join on the shared
 * normalisation. a fingerprint in both stores is one failure —
 * count is max, never summed (no double count); log-only
 * fingerprints appear with source "logs". */
export function listWithLogs({ logAggregate = null, surface = null,
  kind = null, store = STORE } = {}) {
  const rows = list({ surface, kind, store })
    .map((r) => ({ ...r, sources: ["errors"] }));
  const byFp = new Map(rows.map((r) => [r.fingerprint, r]));
  for (const p of logAggregate?.problems || []) {
    if (surface && p.property !== surface) continue;
    if (kind && p.kind !== kind) continue;
    const prev = byFp.get(p.fingerprint);
    if (prev) {
      prev.count = Math.max(prev.count, p.count);
      prev.last = prev.last > p.last ? prev.last : p.last;
      prev.sources = ["errors", "logs"];
    } else {
      const rec = { fingerprint: p.fingerprint, surface: p.property,
        kind: p.kind, message: p.sample || "",
        severity: (p.levels || []).includes("error") ? "error" : "warning",
        first: p.first, last: p.last, count: p.count, sources: ["logs"] };
      rows.push(rec); byFp.set(p.fingerprint, rec);
    }
  }
  return rows.sort((a, b) =>
    b.last.localeCompare(a.last) || b.count - a.count);
}

const GLYPH = { error: "▲", warning: "◆", informational: "▸" };
export function renderErrorsSection(rows = list()) {
  if (!rows.length) return "<p>● no errors reported</p>";
  return `<p>${rows.length} fingerprints · ${rows.reduce((n, r) => n + r.count, 0)} reports</p>` +
    rows.map((r) => `<div><strong>${GLYPH[r.severity] || "▲"} ${esc(r.surface)}/${esc(r.kind)}</strong> ×${r.count} · first ${esc(String(r.first||"").slice(0,10))} · last ${esc(String(r.last||"").slice(0,10))}<br><span class="muted">${esc(r.message)} · fp ${esc(r.fingerprint)}</span></div>`).join("");
}

/** acknowledge a kind: doctor stops flagging it informational.
 * writes known-kinds list (sorted, deduped). */
export function acknowledge({ kind, knownPath = KNOWN_KINDS } = {}) {
  if (!kind) throw new Error("errors acknowledge requires --kind");
  const known = existsSync(knownPath) ? JSON.parse(readFileSync(knownPath, "utf8")) : [];
  const next = [...new Set([...known, kind])].sort();
  mkdirSync(dirname(knownPath), { recursive: true });
  writeFileSync(knownPath, JSON.stringify(next, null, 2));
  return { acknowledged: kind, known: next };
}

/** retention: drop fingerprints last seen > days ago, then cap
 * count keeping most-recent. dry-run default; apply writes. */
export function retention({ days = ERRORS_RETENTION_DAYS, max = ERRORS_MAX_FINGERPRINTS,
  store = STORE, now = new Date().toISOString(), apply = false } = {}) {
  if (!(days > 0) || !(max > 0)) throw new Error("retention days/max must be positive");
  const cutoff = Date.parse(now) - days * 86400000;
  const rows = list({ store });
  const fresh = rows.filter((r) => Date.parse(r.last) >= cutoff);
  const kept = fresh.slice(0, max);
  const dropped = rows.length - kept.length;
  if (apply && dropped) save(store, Object.fromEntries(kept.map((r) => [r.fingerprint, r])));
  return { days, max, before: rows.length, kept: kept.length, dropped, applied: !!apply };
}

/** per-surface bearer auth for http intake. tokens: {surface: token}
 * or {"*": token}. no token configured = intake closed, fail loud
 * at the route, never open. constant-time compare. */
export function authorizeIntake(surface, authHeader, tokens = {}) {
  const want = tokens[surface] ?? tokens["*"];
  if (!want) return { ok: false, reason: "intake not configured for surface" };
  const got = String(authHeader || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(got), b = Buffer.from(String(want));
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return { ok: false, reason: "bad bearer token" };
  return { ok: true };
}
