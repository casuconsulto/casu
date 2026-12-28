/**
 * casu paste (spec casu-paste). paste verbs over the service
 * api (dpaste dialect native): create rides the scoped token
 * (tacitus: create+manage; tcpbot's create-only token never
 * lands here), list/disable/delete need manage scope, doctor
 * is healthz + manage-list probe. content goes up, never
 * comes back: results are url + metadata, and any body/content
 * field is dropped client-side too, so a service regression
 * cannot print one here. no direct db access.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const PASTE_USAGE =
  "casu paste create [file|-] [--title T] [--lexer L] [--slug S] [--expires E] [--burn] | list | disable <id> | delete <id> | doctor [--json] (content never echoed; list/manage need manage scope)";
/** paste host directly until promotion wires api.../paste;
 * CASU_PASTE_URL overrides either way. */
export const DEFAULT_PASTE_URL = "https://paste.casuconsulto.click";

export function pasteBase(opts = {}) {
  return (opts.base || process.env.CASU_PASTE_URL ||
    process.env.PASTE_URL || DEFAULT_PASTE_URL).replace(/\/$/, "");
}

export function pasteTokenPath(opts = {}) {
  return opts.tokenPath ||
    join(homedir(), ".config", "paste", "agent-token");
}

/** presence only for callers that print; value stays local. */
export function pasteToken(opts = {}) {
  if (opts.token !== undefined) return opts.token;
  if (process.env.CASU_PASTE_TOKEN) return process.env.CASU_PASTE_TOKEN;
  const p = pasteTokenPath(opts);
  if (existsSync(p)) {
    const t = readFileSync(p, "utf8").trim();
    if (t) return t;
  }
  return null;
}

export function pasteConfig(opts = {}) {
  const token = pasteToken(opts);
  return {
    base: pasteBase(opts),
    token_present: !!token,
    token_source: opts.token !== undefined && opts.token ? "opts"
      : process.env.CASU_PASTE_TOKEN ? "CASU_PASTE_TOKEN"
      : token ? "~/.config/paste/agent-token" : null,
    url_source: opts.base ? "opts"
      : process.env.CASU_PASTE_URL ? "CASU_PASTE_URL"
      : process.env.PASTE_URL ? "PASTE_URL" : "default (paste host)",
  };
}

const stripBody = (row) => {
  if (!row || typeof row !== "object") return row;
  const { body, content, data, ...rest } = row;
  return rest;
};

async function call(opts, path, init = {}) {
  const f = opts.fetch || fetch;
  const token = pasteToken(opts);
  const headers = { ...(init.headers || {}) };
  if (token) headers.authorization = `Bearer ${token}`;
  let r, data = null, text = null;
  try {
    r = await f(`${pasteBase(opts)}${path}`, {
      ...init, headers, signal: AbortSignal.timeout(10000) });
    text = await r.text();
    try { data = JSON.parse(text); } catch { /* plain-text error */ }
  } catch {
    return { unreachable: true, status: 0, data: null };
  }
  return { status: r.status, data, text };
}

const tokenMissing = (cmd, opts) => ({ cmd, ok: false, ...pasteConfig(opts),
  error: "paste-token-missing: no CASU_PASTE_TOKEN / ~/.config/paste/agent-token" });

/** create through the dpaste dialect, format=json back.
 * returns url + metadata only. */
export async function pasteCreate(content, opts = {}) {
  if (!pasteToken(opts)) return tokenMissing("create", opts);
  if (!content)
    return { cmd: "create", ok: false, error: `usage: ${PASTE_USAGE}` };
  const form = new FormData();
  form.set("content", content);
  form.set("format", "json");
  if (opts.title) form.set("title", opts.title);
  if (opts.lexer) form.set("lexer", opts.lexer);
  if (opts.slug) form.set("slug", opts.slug);
  if (opts.expires) form.set("expires", String(opts.expires));
  if (opts.burn) form.set("burn", "1");
  const r = await call(opts, "/api/", { method: "POST", body: form });
  if (r.unreachable)
    return { cmd: "create", ok: false, base: pasteBase(opts),
      error: `paste api unreachable at ${pasteBase(opts)}/api/` };
  if (r.status !== 200 || !r.data?.url)
    return { cmd: "create", ok: false, base: pasteBase(opts),
      status: r.status,
      error: r.data?.error || (r.text || "").trim() ||
        `create_http_${r.status}` };
  return { cmd: "create", ok: true, base: pasteBase(opts),
    paste: stripBody(r.data) };
}

export async function pasteList(opts = {}) {
  if (!pasteToken(opts)) return tokenMissing("list", opts);
  const r = await call(opts, "/api/pastes");
  if (r.unreachable)
    return { cmd: "list", ok: false, ...pasteConfig(opts),
      error: `paste api unreachable at ${pasteBase(opts)}/api/pastes` };
  if (r.status !== 200 || !Array.isArray(r.data?.pastes))
    return { cmd: "list", ok: false, ...pasteConfig(opts),
      status: r.status,
      error: r.data?.error || `list_http_${r.status}` };
  const pastes = r.data.pastes.map(stripBody);
  return { cmd: "list", ok: true, ...pasteConfig(opts),
    pastes, count: pastes.length };
}

export async function pasteDisable(id, opts = {}) {
  if (!pasteToken(opts)) return tokenMissing("disable", opts);
  if (!id) return { cmd: "disable", ok: false,
    error: `usage: ${PASTE_USAGE}` };
  const r = await call(opts, `/api/pastes/${encodeURIComponent(id)}`, {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ disabled: true }) });
  if (r.unreachable || r.status !== 200)
    return { cmd: "disable", ok: false, base: pasteBase(opts),
      status: r.status,
      error: r.unreachable ? "paste api unreachable"
        : r.data?.error || `disable_http_${r.status}` };
  return { cmd: "disable", ok: true, base: pasteBase(opts),
    id: r.data?.id || id, disabled: true };
}

export async function pasteDelete(id, opts = {}) {
  if (!pasteToken(opts)) return tokenMissing("delete", opts);
  if (!id) return { cmd: "delete", ok: false,
    error: `usage: ${PASTE_USAGE}` };
  const r = await call(opts, `/api/pastes/${encodeURIComponent(id)}`,
    { method: "DELETE" });
  if (r.unreachable || r.status !== 200)
    return { cmd: "delete", ok: false, base: pasteBase(opts),
      status: r.status,
      error: r.unreachable ? "paste api unreachable"
        : r.data?.error || `delete_http_${r.status}` };
  return { cmd: "delete", ok: true, base: pasteBase(opts),
    id: r.data?.id || id, deleted: true };
}

/** doctor: healthz + token validity via manage list; counts
 * expiry/burn, names secret-flagged ids. token never sent to
 * healthz, never printed. */
export async function pasteDoctor(opts = {}) {
  const cfg = pasteConfig(opts);
  const flags = [];
  const f = opts.fetch || fetch;
  let health = null;
  try {
    const r = await f(`${cfg.base}/healthz`,
      { signal: AbortSignal.timeout(8000) });
    if (r.status === 200) health = { ok: true };
  } catch { /* named below */ }
  if (!health)
    flags.push({ kind: "paste-unreachable",
      detail: `${cfg.base}/healthz not ok` });
  if (!cfg.token_present)
    flags.push({ kind: "paste-token-missing",
      detail: "no CASU_PASTE_TOKEN / ~/.config/paste/agent-token; create/manage unchecked" });
  let counts = null, secretFlagged = [];
  if (health && cfg.token_present) {
    const list = await pasteList(opts);
    if (!list.ok)
      flags.push({ kind: "paste-token-invalid",
        detail: `manage list refused (${list.error}); token needs create+manage scope` });
    else {
      const now = Date.now();
      counts = {
        total: list.count,
        burn: list.pastes.filter((p) => p.burn).length,
        disabled: list.pastes.filter((p) => p.disabled_at).length,
        deleted: list.pastes.filter((p) => p.deleted_at).length,
        expired: list.pastes.filter((p) =>
          p.expires_at && p.expires_at <= now && !p.deleted_at).length,
        never_expires: list.pastes.filter((p) => !p.expires_at).length,
      };
      secretFlagged = list.pastes.filter((p) => p.secret_flag)
        .map((p) => ({ id: p.id, secret_flag: p.secret_flag }));
      if (secretFlagged.length)
        flags.push({ kind: "paste-secret-flagged",
          detail: `secret-shaped content flagged: ${secretFlagged.map((p) => p.id).join(", ")}` });
    }
  }
  return { cmd: "doctor", ok: flags.length === 0, ...cfg,
    health, counts, secret_flagged: secretFlagged, flags };
}

async function readContent(file, opts) {
  if (opts.content !== undefined) return opts.content;
  if (file && file !== "-")
    return (opts.readFile || ((p) => readFileSync(p, "utf8")))(file);
  if (opts.stdinText !== undefined) return opts.stdinText;
  if (typeof Bun !== "undefined" && Bun.stdin)
    return await Bun.stdin.text();
  return "";
}

export async function pasteCli(args, opts = {}) {
  const cmd = args[0] || "doctor";
  if (cmd === "list") return pasteList(opts);
  if (cmd === "doctor") return pasteDoctor(opts);
  if (cmd === "disable") return pasteDisable(args[1], opts);
  if (cmd === "delete") return pasteDelete(args[1], opts);
  if (cmd === "create") {
    let file = null;
    const o = { ...opts };
    for (let i = 1; i < args.length; i++) {
      if (args[i] === "--title") o.title = args[++i];
      else if (args[i] === "--lexer") o.lexer = args[++i];
      else if (args[i] === "--slug") o.slug = args[++i];
      else if (args[i] === "--expires") o.expires = args[++i];
      else if (args[i] === "--burn") o.burn = true;
      else if (!file) file = args[i];
    }
    let content;
    try { content = await readContent(file, o); }
    catch (e) {
      return { cmd, ok: false, error: `cannot read ${file}: ${e.message}` };
    }
    return pasteCreate(content, o);
  }
  return { cmd, ok: false, error: `usage: ${PASTE_USAGE}` };
}

export function formatPaste(out) {
  if (out.error) return out.error;
  const lines = [`casu paste ${out.cmd}: ${out.base}`];
  if (out.cmd === "create" && out.paste) {
    lines.push(`  ● ${out.paste.url}`);
    if (out.paste.slug)
      lines.push(`  ◆ slug ${out.paste.slug} · id ${out.paste.id}`);
    lines.push(`  ◆ ${out.paste.lexer || "text"} · expires ${out.paste.expires_at || "never"}`);
    for (const w of out.paste.warnings || [])
      lines.push(`  ▲ secret-scan warning: ${w}`);
  } else if (out.cmd === "list") {
    for (const p of out.pastes || []) {
      const state = p.deleted_at ? "deleted"
        : p.disabled_at ? "disabled" : p.burn ? "burn" : "active";
      lines.push(`  ${state === "active" ? "●" : "◆"} ${p.id}${p.slug ? ` (${p.slug})` : ""} · ${state} · ${p.language || "text"} · ${p.view_count ?? 0} views${p.secret_flag ? ` · ▲ secret: ${p.secret_flag}` : ""}${p.title ? ` · ${p.title}` : ""}`);
    }
    lines.push(`  ◆ ${out.count ?? 0} pastes, metadata only`);
  } else if (out.cmd === "disable" || out.cmd === "delete") {
    lines.push(`  ● ${out.id} ${out.cmd === "disable" ? "disabled (410, tombstone kept)" : "deleted (body purged, tombstone kept)"}`);
  } else {
    if (out.health) lines.push("  ● healthz ok");
    lines.push(`  ${out.token_present ? "●" : "▲"} token ${out.token_present ? `present (${out.token_source})` : "missing"}`);
    if (out.counts)
      lines.push(`  ◆ ${out.counts.total} pastes · ${out.counts.burn} burn · ${out.counts.disabled} disabled · ${out.counts.deleted} deleted · ${out.counts.expired} expired · ${out.counts.never_expires} never-expire`);
  }
  for (const f of out.flags || []) lines.push(`  ▲ ${f.kind}: ${f.detail}`);
  if (out.cmd === "doctor" && !(out.flags || []).length)
    lines.push("  ● no paste debt");
  return lines.join("\n");
}
