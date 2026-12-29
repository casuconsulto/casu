// orient receipt, scoped to shell session / agent instance (oz
// 2026-12-29), never the day: a subagent (fresh agent instance) or
// fresh shell starts unoriented even if another session oriented
// minutes ago. session id resolution mirrors casu-shell orient.go:
// CASU_SHELL_SESSION_ID (explicit; shell exports it to children),
// else JARVIS_SESSION_ID (runtime per-agent-instance id). no
// session id = no receipt. receipt file:
// ~/.cache/casu-shell/orient-sessions/<sha256(session id)>.
// CASU_SHELL_ORIENT_MARKER pins an exact file (tests/toy),
// CASU_SHELL_ORIENT_SESSION_DIR relocates the directory.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

export function resolveSessionId(ctx = {}, env = process.env) {
  return ctx.sessionId || ctx.session || env.CASU_SHELL_SESSION_ID ||
    env.JARVIS_SESSION_ID || null;
}

export function orientReceiptPath(sessionId, env = process.env) {
  if (env.CASU_SHELL_ORIENT_MARKER) return env.CASU_SHELL_ORIENT_MARKER;
  const dir = env.CASU_SHELL_ORIENT_SESSION_DIR ||
    join(env.HOME || "", ".cache/casu-shell/orient-sessions");
  return join(dir, createHash("sha256").update(sessionId).digest("hex"));
}

export function orientReceiptDone(ctx = {}, env = process.env) {
  const sessionId = resolveSessionId(ctx, env);
  if (!sessionId) return false;
  return existsSync(orientReceiptPath(sessionId, env));
}

// writeOrientReceipt: called when casu orient actually runs, so a
// direct `casu orient` (bash, shim path) orients this session too,
// not only orient run inside casu-shell. returns path or null.
export function writeOrientReceipt(ctx = {}, env = process.env) {
  const sessionId = resolveSessionId(ctx, env);
  if (!sessionId) return null;
  const path = orientReceiptPath(sessionId, env);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${sessionId}\n${new Date().toISOString()}\n`,
    { mode: 0o600 });
  return path;
}
