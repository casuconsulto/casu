// casu-shell automatic logging (spec polybius-log-viewer
// slice 2b, fork 9): system bindings inherited by default,
// no opt-out, argv scrub fail-closed, stderr/output never
// captured, counted-drop when ingest unreachable, logging
// never blocks or fails the command. non-buffering emit:
// the log-producer store-and-forward buffer is the wrong
// shape here — a shell line either lands now or is counted
// dropped, with a shell.log_dropped summary on next success.
// javascript/bun.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { emitConfig, emitEvent, scrubCommandSafe } from "./log-emit.js";

export const STATE_CHANGING = ["write", "git-push", "ssh", "deploy", "dns", "rm"];
export const SHELL_RATE_PER_MIN = 60;
const COALESCE_WINDOW_MS = 60000;

export function statePath(env = process.env) {
  return env.CASU_SHELL_LOG_STATE ||
    join(homedir(), ".cache", "casu-shell", "log-state.json");
}
function loadState(env) {
  try { return JSON.parse(readFileSync(statePath(env), "utf8")); }
  catch { return { dropped: 0, window: [], coalesce: {} }; }
}
function saveState(env, st) {
  try {
    mkdirSync(dirname(statePath(env)), { recursive: true });
    writeFileSync(statePath(env), JSON.stringify(st), { mode: 0o600 });
  } catch { /* state loss must never break a command */ }
}

/** read-class success is noise (oz: not every line);
 * state-changing classes and any nonzero exit log.
 * recursion guard: suppress_auto_log marking in exec
 * context, never command string matching. */
export function shouldAutoLog(ctx = {}) {
  if (ctx.suppress_auto_log || ctx.fields?.suppress_auto_log)
    return { log: false, reason: "suppress_auto_log (recursion guard)" };
  const cls = ctx.class || "read";
  if (STATE_CHANGING.includes(cls)) return { log: true, reason: `class ${cls}` };
  if (Number(ctx.exit || 0) !== 0) return { log: true, reason: "nonzero exit" };
  return { log: false, reason: "read-class success" };
}

// credential-handling: class+exit only, command omitted
// entirely (fork 9). detection here only ever omits more;
// it is not the recursion guard.
const CREDENTIAL_RE = /\b(vault|escrow|totp|passkey|logs\s+(emit|ingest|enroll)|token[- ]?minter|auth\s+(login|grant))\b/i;
export function isCredentialClass(ctx = {}) {
  return ctx.credentialClass === true ||
    CREDENTIAL_RE.test(String(ctx.command || ""));
}

export function relativeCwd(cwd, home = homedir()) {
  if (!cwd) return null;
  const s = String(cwd);
  return s === home ? "~" : s.startsWith(home + "/") ? "~" + s.slice(home.length) : s;
}
export function propertyOf(ctx = {}) {
  if (ctx.property) return String(ctx.property);
  if (ctx.tx?.property) return String(ctx.tx.property);
  const root = ctx.repoRoot || ctx.cwd;
  return root ? basename(String(root)) || "casu" : "casu";
}

export function buildShellExecEvent(ctx = {}) {
  const cls = ctx.class || "read";
  const exit = Number(ctx.exit || 0);
  const fields = { class: cls, exit,
    ...(ctx.duration_ms != null ? { duration_ms: Number(ctx.duration_ms) } : {}),
    ...(ctx.cwd ? { cwd: relativeCwd(ctx.cwd) } : {}),
    ...(ctx.tx?.id || ctx.txId ? { tx: ctx.tx?.id || ctx.txId } : {}),
    ...(ctx.chat ? { chat: String(ctx.chat) } : {}) };
  let level = exit === 0 ? "info" : cls === "rm" ? "error" : "warning";
  if (isCredentialClass(ctx)) {
    fields.command_omitted = "credential-class";
  } else if (ctx.command) {
    const scrubbed = scrubCommandSafe(String(ctx.command), ctx._scrub);
    if (scrubbed.redaction_failed) {
      fields.command_omitted = "redaction-failed";
      fields.redaction_failed = true;
      if (level === "info") level = "warning";
    } else fields.command = scrubbed.command;
  }
  return { property: propertyOf(ctx), level, kind: "shell.exec",
    msg: `shell.exec ${cls} exit ${exit}`, fields };
}

export function buildShellRefusedEvent(ctx = {}) {
  const fields = { class: ctx.class || "read",
    binding: ctx.binding || ctx.refusal?.binding || null,
    ...(ctx.tx?.id || ctx.txId ? { tx: ctx.tx?.id || ctx.txId } : {}),
    ...(ctx.chat ? { chat: String(ctx.chat) } : {}) };
  if (ctx.command && !isCredentialClass(ctx)) {
    const scrubbed = scrubCommandSafe(String(ctx.command), ctx._scrub);
    if (scrubbed.redaction_failed) {
      fields.command_omitted = "redaction-failed";
      fields.redaction_failed = true;
    } else fields.command = scrubbed.command;
  } else if (ctx.command) fields.command_omitted = "credential-class";
  const reason = String(ctx.reason || ctx.refusal?.reason || "refused").slice(0, 200);
  return { property: propertyOf(ctx), level: "warning", kind: "shell.refused",
    msg: `shell.refused ${fields.class}: ${reason}`, fields };
}

export function buildShellTxEvent(ctx = {}) {
  const transition = ctx.transition || ctx.hook || "tx";
  return { property: propertyOf(ctx), level: "info", kind: "shell.tx",
    msg: `shell.tx ${transition}`,
    fields: { transition,
      ...(ctx.tx?.id || ctx.txId ? { tx: ctx.tx?.id || ctx.txId } : {}),
      ...(ctx.chat ? { chat: String(ctx.chat) } : {}) } };
}

const pending = new Set();
export function drainShellLog() { return Promise.allSettled([...pending]); }

/** counted-drop emit core. never throws. returns
 * {logged|skipped|dropped, ...}. coalesces identical
 * command+exit repeats inside the window into a count on
 * the next line; rate bound drops counted, never silent. */
export async function autoLogEvent(event, { env = process.env,
  emitImpl = null, now = Date.now() } = {}) {
  try {
    const cfg = emitConfig(env);
    if (!emitImpl && !cfg.token)
      return { logged: false, skipped: true,
        reason: "logs:emit credential not configured (facility present, identity credential owed)" };
    const emit = emitImpl || ((ev) => emitEvent(ev, cfg));
    const st = loadState(env);
    st.window = (st.window || []).filter((t) => now - t < 60000);
    // coalesce repeats (failing-loop flood shape)
    const fp = `${event.kind}|${event.fields?.command || ""}|${event.fields?.exit ?? ""}`;
    const prev = st.coalesce?.[fp];
    if (prev && now - prev.at < COALESCE_WINDOW_MS && event.kind === "shell.exec") {
      prev.count += 1; prev.at = now;
      saveState(env, st);
      return { logged: false, coalesced: true, count: prev.count };
    }
    if (st.window.length >= SHELL_RATE_PER_MIN) {
      st.dropped = (st.dropped || 0) + 1;
      saveState(env, st);
      return { logged: false, dropped: true, reason: "shell rate bound",
        dropped_total: st.dropped };
    }
    const repeatCount = prev?.count || 0;
    if (repeatCount > 1) event = { ...event,
      fields: { ...event.fields, coalesced_count: repeatCount } };
    const out = await emit(event);
    if (!out.sent) {
      st.dropped = (st.dropped || 0) + 1;
      saveState(env, st);
      return { logged: false, dropped: true, error: out.error,
        dropped_total: st.dropped };
    }
    st.window.push(now);
    st.coalesce = { ...(st.coalesce || {}), [fp]: { at: now, count: 1 } };
    const droppedBefore = st.dropped || 0;
    st.dropped = 0;
    saveState(env, st);
    let summary = null;
    if (droppedBefore > 0) {
      summary = await emit({ property: event.property, level: "warning",
        kind: "shell.log_dropped",
        msg: `shell.log_dropped ${droppedBefore} line(s) dropped while ingest unreachable`,
        fields: { dropped: droppedBefore,
          ...(event.fields?.tx ? { tx: event.fields.tx } : {}) } });
      if (!summary.sent) {
        const st2 = loadState(env);
        st2.dropped = (st2.dropped || 0) + droppedBefore;
        saveState(env, st2);
      }
    }
    return { logged: true, ids: out.ids || null,
      ...(droppedBefore ? { dropped_summary: droppedBefore } : {}) };
  } catch (e) {
    return { logged: false, dropped: true,
      error: `auto-log failed closed: ${String(e?.message || e)}` };
  }
}

/** log.write action core: template from binding params,
 * fields from hook context. fire-and-forget by default so
 * hook budgets never wait on ingest; drainShellLog() for
 * tests/shutdown. */
export function logWrite(ctx = {}, opts = {}) {
  const params = ctx.actionParams || {};
  const template = params.template || ctx.template;
  let event;
  if (template === "shell.exec") {
    const gate = shouldAutoLog(ctx);
    if (!gate.log) return { logWrite: "skipped", reason: gate.reason };
    event = buildShellExecEvent(ctx);
  } else if (template === "shell.refused") {
    event = buildShellRefusedEvent(ctx);
  } else if (template === "shell.tx") {
    event = buildShellTxEvent({ ...ctx, transition: params.transition || ctx.hook });
  } else {
    // generic log.write: kind/level/msg/fields template from
    // the binding; identity still stamped server-side.
    event = { property: params.property || propertyOf(ctx),
      level: params.level || "info", kind: params.kind || "agent.note",
      msg: params.msg || "log.write",
      fields: { ...(params.fields || {}),
        ...(ctx.tx?.id ? { tx: ctx.tx.id } : {}) } };
  }
  const p = autoLogEvent(event, opts);
  pending.add(p); p.finally(() => pending.delete(p));
  if (opts.await) return p;
  return { logWrite: "queued", kind: event.kind };
}
