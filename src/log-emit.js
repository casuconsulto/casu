// agent/shell emit path (spec polybius-log-viewer slice 2/2b).
// one emit path, two callers: `casu logs emit` (deliberate
// agent.* lines) and casu-shell automatic logging via the
// log.write lifecycle action (shell.* lines). identity is
// stamped server-side from the unified-auth logs:emit
// principal (fork 3) — body-supplied fields.agent/principal
// are stripped, never trusted. attribution is dual-stamped
// (fork 2): property = the property the work concerns,
// fields.agent = principal id, agent facet first-class.
// javascript/bun. token values never logged or returned.
import { ingest as ingestLogs, normalizeLevel } from "./logs.js";
import { redactText } from "./log-producer.js";

export const AGENT_KINDS = {
  "agent.note": "info",
  "agent.decision": "info",
  "agent.blocked": "warning",
  "agent.failed": "error",
  "agent.proof": "info",
};
export const SHELL_KINDS = {
  "shell.exec": "info",
  "shell.refused": "warning",
  "shell.tx": "info",
  "shell.log_dropped": "warning",
};
// read audit (fork 4: mcp + non-admin reads audited, no
// contents) and the progress terminal summary (fork 5:
// warning-or-above retention class) ride the same path.
export const AUDIT_KINDS = {
  "logs.read": "info",
  "progress.terminal": "warning",
};
export const EMIT_KINDS = { ...AGENT_KINDS, ...SHELL_KINDS, ...AUDIT_KINDS };
export const EMIT_RATE_PER_MIN = 120;
const FIELDS_MAX = 4000;
const MSG_MAX = 1000;

// ---- argv scrubbing (fork 9: fail-closed, stderr never) ----
// stricter than msg redaction: secret-flag values, url
// userinfo, env-assignment values for secret-shaped names,
// bearer-shaped strings, authorization headers. the scrubbed
// command is the only copy that exists in the pipeline.
const SECRET_FLAG = /^--?(token|password|passwd|secret|api[-_]?key|auth|credential|private[-_]?key|access[-_]?key)$/i;
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL|PRIVATE|BEARER|SESSION|COOKIE)/;
export function scrubArgv(command) {
  if (typeof command !== "string") throw new Error("command must be a string");
  let s = command;
  // url userinfo: scheme://user:pass@host -> scheme://[redacted]@host
  s = s.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1[redacted]@");
  // authorization header values
  s = s.replace(/(authorization\s*[:=]\s*)(bearer\s+)?\S+/gi, "$1[redacted]");
  s = s.replace(/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "bearer [redacted]");
  // env assignments NAME=value with secret-shaped NAME
  s = s.replace(/\b([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|\S+)/g,
    (m, name) => SECRET_NAME.test(name) ? `${name}=[redacted]` : m);
  // --flag value / --flag=value / -p value (password-shaped)
  const parts = s.split(/(\s+)/);
  for (let i = 0; i < parts.length; i++) {
    const eq = /^([^=\s]+)=([\s\S]*)$/.exec(parts[i]);
    if (eq && SECRET_FLAG.test(eq[1])) { parts[i] = `${eq[1]}=[redacted]`; continue; }
    if (SECRET_FLAG.test(parts[i]) || parts[i] === "-p") {
      // next non-space token is the value
      for (let j = i + 1; j < parts.length; j++) {
        if (/^\s+$/.test(parts[j])) continue;
        parts[j] = "[redacted]"; break;
      }
    }
  }
  s = parts.join("");
  // producer redaction backstop (token=/secret= shapes etc.)
  return redactText(s).slice(0, MSG_MAX);
}

/** fail-closed wrapper: scrub error => command omitted,
 * redaction_failed flagged, never raw (spec). */
export function scrubCommandSafe(command, scrub = scrubArgv) {
  try { return { command: scrub(command), redaction_failed: false }; }
  catch { return { command: null, redaction_failed: true }; }
}

function redactFields(fields) {
  if (fields == null) return {};
  if (typeof fields !== "object" || Array.isArray(fields))
    throw new Error("fields must be an object");
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = /token|secret|password|api[_-]?key|authorization|credential/i.test(k)
      ? "[redacted]"
      : typeof v === "string" ? redactText(v).slice(0, 500) : v;
  }
  return out;
}

/** build the central event from a request body + verified
 * principal. identity fields come only from the principal;
 * spoofed body identity is stripped and named in the result
 * so the attempt is visible, not silent. */
export function buildEmitEvent(body, principal) {
  if (!body || typeof body !== "object") throw new Error("emit body must be an object");
  const property = String(body.property || "").trim();
  const kind = String(body.kind || "").trim();
  const msg = String(body.msg ?? body.message ?? "").trim();
  if (!property) throw new Error("emit requires property (dual-stamped attribution)");
  if (!kind) throw new Error("emit requires kind");
  if (!msg) throw new Error("emit requires msg");
  const ns = kind.split(".")[0];
  if (!["agent", "shell", "logs", "progress"].includes(ns) || !kind.includes("."))
    throw new Error(`emit kind ${kind} outside agent.*|shell.*|logs.read|progress.terminal vocabulary`);
  if (kind === "logs.read" || kind === "progress.terminal") {
    // exact kinds only in audit namespaces
  } else if (!EMIT_KINDS[kind] && ns !== "agent")
    throw new Error(`unknown emit kind ${kind} (shell/audit vocabulary is closed; agent.* free-form is doctor-visible)`);
  const level = normalizeLevel(body.level || EMIT_KINDS[kind] || "info");
  if (kind === "progress.terminal" && level === "info")
    throw new Error("progress.terminal retains at warning-or-above (fork 5)");
  const rawFields = body.fields || {};
  const spoofed = ["agent", "principal", "principal_id"]
    .filter((k) => rawFields[k] != null && String(rawFields[k]) !== String(principal.id));
  const fields = redactFields(rawFields);
  delete fields.principal; delete fields.principal_id;
  fields.agent = principal.id;
  if (principal.display) fields.agent_display = String(principal.display).slice(0, 80);
  // attachment foreign keys: tx/progress/chat. chat is a claim
  // unless the credential itself carries it — labeled.
  for (const k of ["tx", "progress", "chat"])
    if (body[k] != null) fields[k] = String(body[k]).slice(0, 200);
  if (fields.chat && fields.chat !== principal.chat)
    fields.chat_unverified = true;
  if (JSON.stringify(fields).length > FIELDS_MAX)
    throw new Error(`emit fields over cap ${FIELDS_MAX} (fail loud, never truncated silently)`);
  return {
    event: { property, level, kind, msg: redactText(msg).slice(0, MSG_MAX),
      fields, ...(body.trace ? { trace: String(body.trace).slice(0, 200) } : {}) },
    spoofed_identity_fields: spoofed,
  };
}

// scope check, same grammar as oidc.js scopeAllowed.
export function scopeAllowed(granted, wanted) {
  const w = wanted.split(":");
  for (const g of granted || []) {
    if (g === "*:*") return true;
    const gp = g.split(":");
    if (gp.length !== w.length) continue;
    if (gp.every((seg, i) => seg === "*" || seg === w[i])) return true;
  }
  return false;
}

/** verify a bearer credential against unified auth userinfo:
 * principal + scopes from the IdP, never from the body.
 * fail closed: unconfigured/unreachable/invalid = no emit. */
export async function verifyEmitPrincipal(authHeader, {
  issuer = "https://auth.casuconsulto.click", fetchImpl = fetch,
  timeoutMs = 5000 } = {}) {
  const token = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { ok: false, status: 401, reason: "logs:emit credential required" };
  let res;
  try {
    res = await fetchImpl(`${issuer.replace(/\/$/, "")}/userinfo`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return { ok: false, status: 503, reason: "unified auth unreachable; emit fail-closed" };
  }
  if (!res.ok) return { ok: false, status: 401, reason: "invalid logs:emit credential" };
  const claims = await res.json().catch(() => null);
  if (!claims?.sub) return { ok: false, status: 401, reason: "credential carries no principal" };
  const scopes = claims.scopes || [];
  if (!scopeAllowed(scopes, "logs:emit"))
    return { ok: false, status: 403, reason: "principal lacks logs:emit scope" };
  return { ok: true, principal: { id: claims.sub,
    display: claims.name || claims.preferred_username || null,
    scopes, roles: claims.roles || [] } };
}

// per-principal rate bound, same shape as ingest per-property.
const rateWindows = new Map();
export function emitRateOk(principalId, cap = EMIT_RATE_PER_MIN, now = Date.now()) {
  const win = (rateWindows.get(principalId) || []).filter((t) => now - t < 60000);
  if (win.length >= cap) { rateWindows.set(principalId, win); return false; }
  win.push(now); rateWindows.set(principalId, win); return true;
}
export function _resetEmitRate() { rateWindows.clear(); }

/** server handler core: POST /logs/emit. returns
 * {status, body}; transport wiring lives in server.js. */
export async function handleEmit({ authHeader, body, vars = {},
  store = undefined, fetchImpl = fetch, ingestImpl = ingestLogs,
  rateCap = EMIT_RATE_PER_MIN } = {}) {
  const auth = await verifyEmitPrincipal(authHeader, {
    issuer: vars.AUTH_ISSUER || "https://auth.casuconsulto.click",
    fetchImpl });
  if (!auth.ok) return { status: auth.status,
    body: { ok: false, error: auth.reason } };
  if (!emitRateOk(auth.principal.id, rateCap))
    return { status: 429, body: { ok: false, error: "emit rate bound" } };
  let built;
  try { built = buildEmitEvent(body, auth.principal); }
  catch (e) { return { status: 400, body: { ok: false, error: e.message } }; }
  try {
    const out = ingestImpl(built.event, { store });
    return { status: 200, body: { ok: true, accepted: out.accepted,
      ids: out.ids, fingerprints: out.fingerprints,
      property: built.event.property, kind: built.event.kind,
      level: built.event.level, agent: auth.principal.id,
      ...(built.spoofed_identity_fields.length
        ? { spoofed_identity_fields_ignored: built.spoofed_identity_fields }
        : {}) } };
  } catch (e) { return { status: 400, body: { ok: false, error: e.message } }; }
}

/** client side: non-buffering emit (fork 9 counted-drop for
 * shell lines; deliberate emit fails loud to its caller).
 * never queues, never retries silently: one attempt, bounded
 * timeout, result names sent vs dropped. */
export async function emitEvent(event, { url, token, fetchImpl = fetch,
  timeoutMs = 3000 } = {}) {
  if (!token) return { sent: false, dropped: true,
    error: "no logs:emit credential configured (CASU_LOGS_EMIT_TOKEN)" };
  try {
    const res = await fetchImpl(`${url.replace(/\/$/, "")}/logs/emit`, {
      method: "POST",
      headers: { "content-type": "application/json",
        authorization: `Bearer ${token}` },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false)
      return { sent: false, dropped: true, status: res.status,
        error: body.error || `emit ${res.status}` };
    return { sent: true, dropped: false, ...body };
  } catch (e) {
    return { sent: false, dropped: true,
      error: `emit unreachable: ${String(e?.message || e)}` };
  }
}

export function emitConfig(env = process.env) {
  return { url: (env.CASU_LOGS_URL || "https://api.casuconsulto.click/casu")
      .replace(/\/$/, ""),
    token: env.CASU_LOGS_EMIT_TOKEN || null };
}

/** progress terminal summary (fork 5): one structured line at
 * warning retention class when a progress record terminalizes;
 * individual notes age out by level, this line persists.
 * fields.progress/tx are the join foreign keys. */
export function terminalSummaryEvent(rec) {
  return { property: rec.property || "casu", level: "warning",
    kind: "progress.terminal",
    msg: `progress.terminal ${rec.id}: ${String(rec.terminal).slice(0, 200)}`,
    fields: { progress: rec.id, agent: rec.owner,
      ...(rec.tx_id ? { tx: rec.tx_id } : {}),
      label: String(rec.label || "").slice(0, 120),
      done: rec.done ?? null, total: rec.total ?? null } };
}
