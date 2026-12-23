/**
 * casu vault (kb vault). oz ratified vault 2026-12-23: scoped
 * secret drop — oz fills a request in a widget, plaintext is
 * encrypted in the widget (AES-256-GCM, AAD = canonical scope
 * json, data key wrapped RSA-OAEP SHA-256 to the recipient
 * pubkey), service stores ciphertext only, tacitus pulls and
 * decrypts locally to an env file. secret values are never
 * printed, logged, or put in widget state: the widget fragment
 * uses no state bridge and no localStorage, plaintext lives
 * only in the input elements and local vars cleared on submit.
 */
import { existsSync, readFileSync, writeFileSync, renameSync,
  mkdirSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { privateDecrypt, createDecipheriv, constants }
  from "node:crypto";

export const VAULT_USAGE =
  "casu vault request --name N --purpose P --recipient R " +
  "--scope '<json>' --fields A,B [--expires-hours H] | list | " +
  "status <id> | wait <id> [--timeout S] | doctor | " +
  "pull-to-env <id> --scope '<json>' --out <path> [--recipient R] | " +
  "widget <id> [--out path] [--mode client|vault-side] (kb vault)";
export const DEFAULT_VAULT_BASE = "https://vault.dev.casuconsulto.click";

export function vaultBase(opts = {}) {
  return (opts.base || process.env.VAULT_API_BASE ||
    process.env.CASU_VAULT_URL || DEFAULT_VAULT_BASE).replace(/\/$/, "");
}

export function vaultToken(opts = {}) {
  if (opts.token !== undefined) return opts.token;
  if (process.env.CASU_VAULT_TOKEN) return process.env.CASU_VAULT_TOKEN;
  const p = opts.tokenPath ||
    join(homedir(), ".config", "vault", "agent-token");
  if (existsSync(p)) {
    const t = readFileSync(p, "utf8").trim();
    if (t) return t;
  }
  return null;
}

export function recipientsDir(opts = {}) {
  return opts.recipientsDir ||
    join(homedir(), ".config", "casu", "vault-recipients");
}

const SLUG = /^[a-z0-9][a-z0-9_-]*$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** canonical json: recursive sorted keys, compact. the scope
 * AAD bytes, identical in widget, service, and pull decrypt. */
export function canonicalJson(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(v).sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`)
    .join(",")}}`;
}

/** one agent-api call. token required; missing token is a named
 * refusal, never a guess. */
export async function vaultApi(method, path, body, opts = {}) {
  const base = vaultBase(opts);
  const token = vaultToken(opts);
  if (!token) return { ok: false, base,
    error: "vault_token_missing: no CASU_VAULT_TOKEN / ~/.config/vault/agent-token" };
  const f = opts.fetch || fetch;
  try {
    const r = await f(base + path, { method,
      headers: { authorization: `Bearer ${token}`,
        "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs || 15000) });
    let data = null;
    try { data = await r.json(); } catch { /* named by status */ }
    if (r.status >= 400)
      return { ok: false, base, status: r.status,
        error: data?.error || `http_${r.status}`, data };
    return { ok: true, base, status: r.status, data };
  } catch { return { ok: false, base, error: "vault_unreachable" }; }
}

/** metadata allowlist for anything printed/logged: no ciphertext,
 * no pubkey, no token ever rides along. */
export function publicRequest(r) {
  if (!r || typeof r !== "object") return r;
  const out = {};
  for (const k of ["id", "name", "purpose", "recipient", "scope",
    "fields", "status", "created_at", "expires_at", "filled_at",
    "fill_url"])
    if (r[k] !== undefined) out[k] = r[k];
  return out;
}

const reqOf = (data) => data?.request || data || null;
const reqsOf = (data) => data?.requests ||
  (Array.isArray(data) ? data : null);

/** doctor debt, sync-cheap: token presence only, no network.
 * live probe is `casu vault doctor`. registry env wiring for
 * the infra tenant is checked in casu.js beside elicit. */
export function vaultDebt(opts = {}) {
  const flags = [];
  if (!vaultToken(opts))
    flags.push({ kind: "vault-token-missing",
      detail: "no CASU_VAULT_TOKEN / ~/.config/vault/agent-token on this host" });
  return { flags };
}

function parseFlags(args) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) out[a.slice(2)] = args[++i];
    else out._.push(a);
  }
  return out;
}

function parseScope(text) {
  if (!text) return { error: "--scope '<json>' required" };
  try {
    const scope = JSON.parse(text);
    if (!scope || typeof scope !== "object" || Array.isArray(scope))
      return { error: "--scope must be a json object" };
    return { scope };
  } catch (e) { return { error: `--scope unreadable: ${e.message}` }; }
}

/** decrypt a pull payload locally. returns {fields} plaintext
 * object; caller writes it out, never prints it. ciphertext is
 * webcrypto shape: gcm tag appended, last 16 bytes. */
export function decryptPull(payload, scope, privateKeyPem) {
  const dataKey = privateDecrypt(
    { key: privateKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256" },
    Buffer.from(payload.wrapped_key_b64, "base64"));
  const ct = Buffer.from(payload.ciphertext_b64, "base64");
  const decipher = createDecipheriv("aes-256-gcm", dataKey,
    Buffer.from(payload.iv_b64, "base64"));
  decipher.setAAD(Buffer.from(canonicalJson(scope), "utf8"));
  decipher.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([
    decipher.update(ct.subarray(0, ct.length - 16)),
    decipher.final()]);
  const parsed = JSON.parse(plain.toString("utf8"));
  if (!parsed || typeof parsed.fields !== "object" || !parsed.fields)
    throw new Error("vault plaintext shape: expected {fields:{...}}");
  return parsed.fields;
}

const ENV_SAFE = /^[A-Za-z0-9_.\/:@%+=,-]*$/;
export function envFileText(fields) {
  const lines = [];
  for (const [name, value] of Object.entries(fields)) {
    if (!FIELD_NAME.test(name))
      throw new Error(`field name not env-safe: ${name}`);
    const v = String(value);
    lines.push(ENV_SAFE.test(v) ? `${name}=${v}`
      : `${name}='${v.replaceAll("'", "'\\''")}'`);
  }
  return lines.join("\n") + "\n";
}

/** atomic env write, mode 600, overwrite ok. */
export function writeEnvFile(path, fields) {
  const text = envFileText(fields);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  chmodSync(path, 0o600);
}

const escHtml = (s) => String(s ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** WAITING (oz 2026-12-23 12:18, discussing): client-side vs
 * vault-side encryption not finalized. client (default) seals
 * in-widget per the contract; vault-side posts plaintext fields
 * over tls with the fill token and the service seals. envelope
 * downstream is identical either way, so pull-to-env does not
 * care. only this generator's submit path waits on the call.
 *
 * self-contained widget fragment. hard rules: no state bridge
 * (no hatchWidget.setState anywhere), no localStorage, inputs
 * type=password autocomplete=off, encrypt in-widget per the
 * contract, POST ciphertext only with x-fill-token, clear
 * fields after submit, ciphertext paste-back fallback if the
 * fetch fails. contains only pubkey + scope + field names +
 * fill token + endpoint. */
export function renderVaultWidget({ request, fillToken, base, mode = "client" }) {
  const uid = String(request.id).replace(/[^A-Za-z0-9_-]/g, "-");
  const fields = request.fields || [];
  const cfg = {
    id: request.id, base, mode,
    fillUrl: `${base}/api/requests/${request.id}/fill`,
    fillToken,
    ...(mode === "client"
      ? { scope: request.scope || {},
          pubkey: request.recipient_pubkey_spki_b64 }
      : {}),
    fields: fields.map((f) => f.name),
  };
  const cfgJson = JSON.stringify(cfg).replaceAll("<", "\\u003c");
  const inputs = fields.map((f) => `
    <label style="display:block;margin:10px 0 2px">${escHtml(f.label || f.name)}${f.required === false ? " (optional)" : ""}
      <input type="password" autocomplete="off" data-vault-field="${escHtml(f.name)}"
        style="display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:10px;border:1px solid var(--hatch-widget-border,#555);border-radius:8px;background:var(--hatch-widget-surface,#1a1a1a);color:var(--hatch-widget-text,#eee);font:inherit">
    </label>`).join("");
  return `<div id="vault-${uid}" style="box-sizing:border-box;max-width:560px;color:var(--hatch-widget-text,#eee);font:inherit">
  <div><strong>${escHtml(request.name || "vault")}</strong></div>
  ${request.purpose ? `<div style="margin-top:4px">${escHtml(request.purpose)}</div>` : ""}
  <div style="margin-top:8px;font-size:13px;color:var(--hatch-widget-muted,#aaa)">
    recipient ${escHtml(request.recipient || "?")} · scope <code>${escHtml(canonicalJson(request.scope || {}))}</code>
  </div>${inputs}
  <button type="button" data-vault-submit
    style="margin-top:14px;padding:10px 18px;border:1px solid var(--hatch-widget-border,#555);border-radius:8px;background:var(--hatch-widget-surface,#222);color:var(--hatch-widget-text,#eee);font:inherit;cursor:pointer">seal + send</button>
  <p data-vault-status role="status" aria-live="polite" style="margin-top:10px"></p>
  <div data-vault-fallback hidden>
    <p>${mode === "client"
      ? "couldn't reach vault. this block is ciphertext only — safe to paste back in chat."
      : "couldn't reach vault. nothing was sent; try again."}</p>
    <textarea readonly rows="6" data-vault-pasteback
      style="display:block;width:100%;box-sizing:border-box;padding:10px;border:1px solid var(--hatch-widget-border,#555);border-radius:8px;background:var(--hatch-widget-surface,#1a1a1a);color:var(--hatch-widget-text,#eee);font:inherit;font-size:12px"></textarea>
  </div>
  <script>
  (() => {
    const cfg = ${cfgJson};
    const root = document.getElementById("vault-${uid}");
    const status = root.querySelector("[data-vault-status]");
    const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
    const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const canonical = (v) => v === null || typeof v !== "object"
      ? JSON.stringify(v)
      : Array.isArray(v)
        ? "[" + v.map(canonical).join(",") + "]"
        : "{" + Object.keys(v).sort()
            .map((k) => JSON.stringify(k) + ":" + canonical(v[k]))
            .join(",") + "}";
    root.querySelector("[data-vault-submit]")
      .addEventListener("click", async () => {
        const inputs = [...root.querySelectorAll("[data-vault-field]")];
        let values = {};
        for (const i of inputs) values[i.dataset.vaultField] = i.value;
        for (const i of inputs) i.value = "";
        status.textContent = "sealing…";
        let sealed = null;
        if (cfg.mode === "vault-side") {
          // WAITING variant: plaintext over tls, service seals.
          // no paste-back fallback — plaintext never goes in chat.
          try {
            const r = await fetch(cfg.fillUrl, { method: "POST",
              headers: { "content-type": "application/json",
                "x-fill-token": cfg.fillToken },
              body: JSON.stringify({ fields: values }) });
            if (!r.ok) throw new Error("http " + r.status);
            status.textContent = "● sent. fields cleared.";
          } catch (e) {
            status.textContent = "▲ send failed: " + e.message;
            root.querySelector("[data-vault-fallback]").hidden = false;
          }
          values = {};
          return;
        }
        try {
          const pub = await crypto.subtle.importKey("spki",
            unb64(cfg.pubkey),
            { name: "RSA-OAEP", hash: "SHA-256" }, false, ["wrapKey"]);
          const key = await crypto.subtle.generateKey(
            { name: "AES-GCM", length: 256 }, true,
            ["encrypt", "wrapKey"]);
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const ct = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv,
              additionalData: new TextEncoder()
                .encode(canonical(cfg.scope)) },
            key,
            new TextEncoder().encode(JSON.stringify({ fields: values })));
          const wrapped = await crypto.subtle.wrapKey(
            "raw", key, pub, { name: "RSA-OAEP" });
          sealed = { ciphertext_b64: b64(ct), iv_b64: b64(iv),
            wrapped_key_b64: b64(wrapped) };
        } catch (e) {
          values = {};
          status.textContent = "▲ sealing failed: " + e.message;
          return;
        }
        values = {};
        try {
          const r = await fetch(cfg.fillUrl, { method: "POST",
            headers: { "content-type": "application/json",
              "x-fill-token": cfg.fillToken },
            body: JSON.stringify(sealed) });
          if (!r.ok) throw new Error("http " + r.status);
          status.textContent = "● sealed + sent. fields cleared.";
        } catch (e) {
          status.textContent = "▲ send failed: " + e.message;
          const fb = root.querySelector("[data-vault-fallback]");
          fb.hidden = false;
          fb.querySelector("[data-vault-pasteback]").value =
            JSON.stringify({ request_id: cfg.id, ...sealed });
        }
        sealed = null;
      });
  })();
  </script>
</div>
`;
}

const PENDING = new Set(["pending", "open", "waiting", "created",
  "unfilled", undefined, null]);

export async function vaultCli(args, opts = {}) {
  const cmd = args[0] || "doctor";
  const flags = parseFlags(args.slice(1));
  const base = vaultBase(opts);

  if (cmd === "request") {
    const { name, purpose, recipient } = flags;
    if (!name || !purpose || !recipient || !flags.fields)
      return { cmd, ok: false, error: `usage: ${VAULT_USAGE}` };
    if (!SLUG.test(recipient))
      return { cmd, ok: false, error: `bad recipient: ${recipient}` };
    const { scope, error } = parseScope(flags.scope);
    if (error) return { cmd, ok: false, error };
    const fieldNames = flags.fields.split(",").map((s) => s.trim())
      .filter(Boolean);
    if (!fieldNames.length ||
        fieldNames.some((n) => !FIELD_NAME.test(n)))
      return { cmd, ok: false,
        error: "--fields A,B: env-safe names only" };
    const pubPath = join(recipientsDir(opts), `${recipient}.pub.b64`);
    let pubkey = opts.pubkey;
    if (!pubkey) {
      if (!existsSync(pubPath))
        return { cmd, ok: false,
          error: `vault_recipient_pubkey_missing: ${pubPath}` };
      pubkey = readFileSync(pubPath, "utf8").trim();
    }
    const body = { name, purpose, recipient, scope,
      recipient_pubkey_spki_b64: pubkey,
      fields: fieldNames.map((n) =>
        ({ name: n, label: n, kind: "secret", required: true })) };
    if (flags["expires-hours"] !== undefined) {
      const h = Number(flags["expires-hours"]);
      if (!Number.isFinite(h) || h <= 0)
        return { cmd, ok: false, error: "--expires-hours must be > 0" };
      body.expires_hours = h;
    }
    const r = await vaultApi("POST", "/api/requests", body, opts);
    if (!r.ok) return { cmd, ...r };
    const request = publicRequest(reqOf(r.data));
    return { cmd, ok: true, base, request,
      id: request?.id, fill_url: request?.fill_url };
  }

  if (cmd === "list") {
    const r = await vaultApi("GET", "/api/requests", undefined, opts);
    if (!r.ok) return { cmd, ...r };
    const requests = (reqsOf(r.data) || []).map(publicRequest);
    return { cmd, ok: true, base, requests };
  }

  if (cmd === "status" || cmd === "wait") {
    const id = flags._[0];
    if (!id || !ID.test(id))
      return { cmd, ok: false, error: `usage: casu vault ${cmd} <id>` };
    let path = `/api/requests/${id}`;
    const callOpts = { ...opts };
    if (cmd === "wait") {
      const t = flags.timeout !== undefined
        ? Number(flags.timeout) : undefined;
      if (t !== undefined && (!Number.isFinite(t) || t < 0))
        return { cmd, ok: false, error: "--timeout seconds >= 0" };
      if (t !== undefined) {
        path += `/wait?timeout=${t}`;
        callOpts.timeoutMs = Math.max(opts.timeoutMs || 0,
          t * 1000 + 10000);
      } else path += "/wait";
    }
    const r = await vaultApi("GET", path, undefined, callOpts);
    if (!r.ok) return { cmd, id, ...r };
    return { cmd, ok: true, base, id,
      request: publicRequest(reqOf(r.data)) };
  }

  if (cmd === "doctor") {
    const flagsOut = [...vaultDebt(opts).flags];
    let service = null, requests = null;
    const d = await vaultApi("GET", "/api/doctor", undefined, opts);
    if (d.ok) {
      service = d.data;
      const sf = d.data?.flags || [];
      if (Array.isArray(sf))
        for (const f of sf)
          flagsOut.push(typeof f === "string"
            ? { kind: f, detail: "service doctor flag" } : f);
      else
        for (const [k, v] of Object.entries(sf))
          if (Array.isArray(v) && v.length)
            flagsOut.push({ kind: `vault-${k.replaceAll("_", "-")}`,
              detail: `${v.length} request(s): ${v.map((x) =>
                typeof x === "string" ? x : x.id || "?").join(", ")}` });
    } else if (!d.error?.startsWith("vault_token_missing"))
      flagsOut.push({ kind: "vault-unreachable",
        detail: `${base}/api/doctor failed (${d.error})` });
    const l = await vaultApi("GET", "/api/requests", undefined, opts);
    if (l.ok) {
      requests = reqsOf(l.data) || [];
      const missingKeys = new Set();
      for (const req of requests) {
        if (!PENDING.has(req.status) || !req.recipient) continue;
        if (!SLUG.test(req.recipient)) continue;
        const pem = join(recipientsDir(opts), `${req.recipient}.pem`);
        if (!existsSync(pem)) missingKeys.add(req.recipient);
      }
      for (const recipient of missingKeys)
        flagsOut.push({ kind: "vault-recipient-key-missing",
          detail: `pending request recipient ${recipient}: no ${join(recipientsDir(opts), `${recipient}.pem`)}` });
    }
    return { cmd, ok: flagsOut.length === 0, base,
      service_flags: service?.flags ?? null,
      requests_total: requests?.length ?? null,
      requests_pending: requests
        ? requests.filter((r) => PENDING.has(r.status)).length : null,
      flags: flagsOut };
  }

  if (cmd === "pull-to-env") {
    const id = flags._[0];
    if (!id || !ID.test(id) || !flags.out)
      return { cmd, ok: false,
        error: "usage: casu vault pull-to-env <id> --scope '<json>' --out <path> [--recipient R]" };
    const { scope, error } = parseScope(flags.scope);
    if (error) return { cmd, ok: false, error };
    let recipient = flags.recipient;
    if (!recipient) {
      const s = await vaultApi("GET", `/api/requests/${id}`,
        undefined, opts);
      if (!s.ok) return { cmd, id, ...s };
      recipient = reqOf(s.data)?.recipient;
    }
    if (!recipient || !SLUG.test(recipient))
      return { cmd, ok: false,
        error: "recipient unknown: pass --recipient R" };
    const pemPath = join(recipientsDir(opts), `${recipient}.pem`);
    if (!existsSync(pemPath))
      return { cmd, ok: false,
        error: `vault_recipient_key_missing: ${pemPath}` };
    const r = await vaultApi("POST", `/api/requests/${id}/pull`,
      { scope }, opts);
    if (!r.ok) return { cmd, id, ...r };
    let fields;
    try {
      fields = decryptPull(r.data, scope, readFileSync(pemPath, "utf8"));
    } catch (e) {
      return { cmd, ok: false, id,
        error: `vault_decrypt_failed: ${e.message}` };
    }
    try { writeEnvFile(flags.out, fields); }
    catch (e) { return { cmd, ok: false, id, error: e.message }; }
    // name/out/count only — values never leave the env file
    return { cmd, ok: true, base, id, name: r.data?.name || null,
      out: flags.out, fields: Object.keys(fields).length };
  }

  if (cmd === "widget") {
    const id = flags._[0];
    if (!id || !ID.test(id))
      return { cmd, ok: false, error: "usage: casu vault widget <id> [--out path]" };
    const mode = flags.mode || "client";
    if (!["client", "vault-side"].includes(mode))
      return { cmd, ok: false, id,
        error: "--mode client|vault-side (default client; choice waiting on oz, kb vault)" };
    const s = await vaultApi("GET", `/api/requests/${id}`,
      undefined, opts);
    if (!s.ok) return { cmd, id, ...s };
    const request = { ...reqOf(s.data) };
    if (!request.recipient_pubkey_spki_b64 && request.recipient &&
        SLUG.test(request.recipient)) {
      const pubPath = join(recipientsDir(opts),
        `${request.recipient}.pub.b64`);
      if (existsSync(pubPath))
        request.recipient_pubkey_spki_b64 =
          readFileSync(pubPath, "utf8").trim();
    }
    if (mode === "client" && !request.recipient_pubkey_spki_b64)
      return { cmd, ok: false, id,
        error: "vault_recipient_pubkey_missing: metadata and local .pub.b64 both absent" };
    const t = await vaultApi("POST",
      `/api/requests/${id}/fill-token`, {}, opts);
    if (!t.ok) return { cmd, id, ...t };
    const fillToken = t.data?.fill_token;
    if (!fillToken)
      return { cmd, ok: false, id,
        error: "vault_fill_token_missing: service returned none" };
    const out = flags.out ||
      join(homedir(), "workspace", "vault-widgets", `${id}.html`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, renderVaultWidget(
      { request, fillToken, base, mode }), { mode: 0o600 });
    chmodSync(out, 0o600);
    // path only — the fill token lives in the file, not the log
    return { cmd, ok: true, base, id, name: request.name || null,
      out, mode, fields: (request.fields || []).length };
  }

  return { cmd, ok: false, error: `usage: ${VAULT_USAGE}` };
}

export function formatVault(out) {
  if (out.error && out.cmd !== "doctor") return out.error;
  const lines = [`casu vault ${out.cmd}: ${out.base}`];
  const reqLine = (r) => `  ${r.status === "filled" ? "●" : "◆"} ${r.id} [${r.status || "?"}] ${r.name || ""} recipient=${r.recipient || "?"} fields=${(r.fields || []).map((f) => f.name).join(",")}`;
  if (out.cmd === "request")
    lines.push(`  ● created ${out.id}`, `  fill: ${out.fill_url}`);
  else if (out.cmd === "list") {
    if (!out.requests?.length) lines.push("  ● no requests");
    for (const r of out.requests || []) lines.push(reqLine(r));
  } else if (out.cmd === "status" || out.cmd === "wait") {
    if (out.request) lines.push(reqLine(out.request));
    if (out.request?.scope)
      lines.push(`  scope ${canonicalJson(out.request.scope)}`);
  } else if (out.cmd === "pull-to-env")
    lines.push(`  ● ${out.name || out.id}: ${out.fields} field(s) -> ${out.out} (mode 600)`);
  else if (out.cmd === "widget")
    lines.push(`  ● widget ${out.name || out.id} [${out.mode || "client"}]: ${out.fields} field(s) -> ${out.out}`);
  else if (out.cmd === "doctor") {
    lines.push(`  requests: ${out.requests_pending ?? "?"} pending / ${out.requests_total ?? "?"} total`);
    for (const f of out.flags) lines.push(`  ▲ ${f.kind}: ${f.detail}`);
    if (!out.flags.length) lines.push("  ● no vault debt");
  }
  return lines.join("\n");
}
