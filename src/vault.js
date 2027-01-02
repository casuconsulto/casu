/**
 * casu vault (kb vault). oz ratified vault 2026-12-23: scoped
 * secret drop — oz fills a request in a widget, plaintext is
 * encrypted in the widget (AES-256-GCM, AAD = canonical scope
 * json, data key wrapped RSA-OAEP SHA-256 to the recipient
 * pubkey), service stores ciphertext only, tacitus pulls and
 * decrypts locally to an env file. secret values are never
 * printed or logged; widget state carries ciphertext only,
 * never plaintext, and no localStorage: plaintext lives
 * only in the input elements and local vars cleared on submit.
 */
import { existsSync, readFileSync, writeFileSync, renameSync,
  mkdirSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { privateDecrypt, createDecipheriv, constants,
  createHash, createCipheriv, publicEncrypt, randomBytes,
  createPublicKey } from "node:crypto";

export const VAULT_USAGE =
  "casu vault request --name N --purpose P --recipient R " +
  "--scope '<json>' --fields A,B [--expires-hours H] | list | " +
  "status <id> | wait <id> [--timeout S] | cancel <id> | doctor | " +
  "pull-to-env <id> --scope '<json>' --out <path> [--recipient R] | " +
  "widget <id> [--out path] | fill-paste <file> (kb vault)";
export const DEFAULT_VAULT_BASE = "https://vault.casuconsulto.click";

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
        "content-type": "application/json", ...(opts.headers||{}) },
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

/** signed-manifest widget (oz 2026-12-23 12:18: client-side
 * manifest; 16:25 ios chat widget "manifest fetch failed
 * (Load failed)": root cause was missing CORS on
 * manifest/identity — fixed server-side (ACAO * no
 * credentials, errors + preflight), oz: no fallback, make
 * fetch+POST work. v2/v3: widget fetched signed manifest,
 * verified ECDSA P-256 SHA-256 vs pinned identity, sealed,
 * POSTed fill. v4 (2026-12-23 evening): ios widget sat at
 * "fetching signed manifest…" >40min while server-side
 * preflight/manifest/healthz all verified fine and the
 * template fetch had no timeout — an ios iframe fetch can
 * hang indefinitely with no error. (also found in v4
 * dummy e2e: v3's generated script did not parse at all —
 * single-escaped quotes inside the template literal in the
 * field-rendering code — so it sat at the initial status
 * forever regardless of fetch; parse regression test now
 * pins the generated script.) root-cause fix: zero
 * manifest fetch in the widget. the generator fetches the
 * vault-signed manifest envelope from vault and embeds it
 * verbatim in cfg; the widget verifies the signature vs
 * the pinned identity before rendering any input, so the
 * agent transporting it cannot forge or alter recipient/
 * scope/fields — tampering refuses. the one remaining
 * network call, POST fill, carries a 10s AbortController
 * timeout, a visible error, and a retry button that
 * re-POSTs the same sealed ciphertext (no re-entry).
 * sealed ciphertext also rides the widget state bridge
 * (setState, ciphertext only) so the agent can land it via
 * fill-paste if POST is blocked — in-chat transport, never
 * paste-back, never plaintext. */
export const VAULT_WIDGET_TEMPLATE_VERSION = "vault-widget/9";

/** generic widget form builder (oz 2026-12-23): one callable
 * builder, `casu vault widget <id>` / renderVaultWidget, presents
 * every vault request — never rebuilt per request. the fixed
 * template + signed manifest drive everything: name/purpose/
 * recipient/scope display, declared fields, submit. per-request
 * cfg is only {requestId, fillToken, base, identityPubkey,
 * manifestEnvelope, templateVersion, templateHash}, where
 * manifestEnvelope is the vault-signed envelope fetched from
 * vault by the generator and embedded verbatim — transport
 * only, widget-side signature verification vs the pin is
 * what makes it trustworthy. field kinds: secret (password
 * input), text, textarea; unknown kind refuses before inputs.
 * required fields must be non-empty to seal. submit seals
 * client-side and POSTs ciphertext (10s timeout, retry
 * re-POSTs the same sealed body); state bridge ciphertext
 * only. spec vault-secret-store "generic widget form builder". */
export const VAULT_FORM_BUILDER = {
  builder: "casu vault widget <id>",
  render: "renderVaultWidget",
  templateVersion: VAULT_WIDGET_TEMPLATE_VERSION,
  fieldKinds: { secret: "password", text: "text",
    textarea: "textarea" },
  manifest: "vault-signed envelope embedded verbatim at " +
    "generation, verified in widget vs pinned identity, " +
    "zero manifest fetch in widget",
  scopeDisplay: "small chips under the subtitle from " +
    "manifest scope; never raw json, no explanation copy " +
    "(oz 2026-12-23)",
  visual: "muse secure-entry language (oz screenshot " +
    "2026-12-23): centered lock icon, title, muted purpose " +
    "subtitle, grouped rounded surface fields with " +
    "placeholder labels + dividers, ~20px padding, big " +
    "pill primary submit, cancel affordance (local " +
    "terminal: state {status:cancelled} persisted, no " +
    "server communication; request expires unfilled), " +
    "tiny hash " +
    "footer; sent collapses to title + chips + ● sent",
  submit: "seal client-side, POST ciphertext to fill_endpoint " +
    "with 10s timeout; retry re-POSTs same sealed ciphertext",
};

/** validate/normalize manifest fields for the generic form.
 * self-contained: source embedded in the widget verbatim, so
 * the widget runs exactly this tested code. returns
 * {ok:true, fields:[{name,label,kind,required}]} or refusal. */
export function normalizeVaultFormFields(fields) {
  const kinds = { secret: 1, text: 1, textarea: 1 };
  if (!Array.isArray(fields) || !fields.length)
    return { ok: false, error: "manifest_fields_missing" };
  const seen = {};
  const out = [];
  for (const f of fields) {
    const name = f && typeof f.name === "string" ? f.name : "";
    const kind = (f && f.kind) || "secret";
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name))
      return { ok: false, error: "manifest_field_name_bad: " + name };
    if (seen[name])
      return { ok: false, error: "manifest_field_duplicate: " + name };
    if (!kinds[kind])
      return { ok: false, error: "manifest_field_kind_unknown: " + kind };
    seen[name] = 1;
    out.push({ name, label: (f && f.label) || name, kind,
      required: !(f && f.required === false) });
  }
  return { ok: true, fields: out };
}
export const VAULT_SUITE = "RSA-OAEP-3072-SHA256+AES-256-GCM";

/** DER ECDSA signature -> raw r||s (64 bytes) for webcrypto.
 * self-contained: source is embedded in the widget verbatim. */
export function derToRaw(der) {
  const b = der instanceof Uint8Array ? der : new Uint8Array(der);
  let i = 0;
  if (b[i++] !== 0x30) throw new Error("bad der signature");
  let len = b[i++];
  if (len & 0x80) { const n = len & 0x7f; len = 0;
    for (let j = 0; j < n; j++) len = (len << 8) | b[i++]; }
  const readInt = () => {
    if (b[i++] !== 0x02) throw new Error("bad der signature");
    const l = b[i++];
    let v = b.subarray(i, i + l); i += l;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    if (v.length > 32) throw new Error("bad der signature");
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const raw = new Uint8Array(64);
  raw.set(readInt(), 0); raw.set(readInt(), 32);
  return raw;
}

/** verify a manifest envelope against the pinned identity
 * pubkey (spki b64). envelope: {manifest, signature_b64,
 * sig_format} or flat manifest fields + signature fields.
 * signature covers canonical manifest json. refuses on bad
 * signature, unknown suite, request_id mismatch, expiry.
 * self-contained apart from canonicalJson/derToRaw, whose
 * sources are embedded beside it in the widget — the widget
 * runs exactly this tested code. */
export async function verifyManifest(envelope, identityPubkeyB64,
    opts = {}) {
  const fail = (error) => ({ ok: false, error });
  if (!envelope || typeof envelope !== "object")
    return fail("manifest_missing");
  const manifest = envelope.manifest ||
    Object.fromEntries(Object.entries(envelope).filter(([k]) =>
      !["signature_b64", "signature", "sig_format", "ok"]
        .includes(k)));
  const sigB64 = envelope.signature_b64 || envelope.signature;
  const sigFormat = envelope.sig_format ||
    manifest.sig_format || "ecdsa-der";
  if (!sigB64) return fail("manifest_signature_missing");
  if (sigFormat !== "ecdsa-der")
    return fail(`manifest_sig_format_unknown: ${sigFormat}`);
  if (manifest.template_version !== undefined &&
      manifest.template_version !== 1)
    return fail(
      `manifest_template_version_unknown: ${manifest.template_version}`);
  if (manifest.suite !== "RSA-OAEP-3072-SHA256+AES-256-GCM")
    return fail(`manifest_suite_unknown: ${manifest.suite}`);
  if (opts.requestId && manifest.request_id !== opts.requestId)
    return fail("manifest_request_id_mismatch");
  const now = opts.now ? new Date(opts.now) : new Date();
  const exp = typeof manifest.expires_at === "number"
    ? new Date(manifest.expires_at < 1e12
        ? manifest.expires_at * 1000 : manifest.expires_at)
    : manifest.expires_at ? new Date(manifest.expires_at) : null;
  if (exp && exp <= now) return fail("manifest_expired");
  const unb64 = (s) => Uint8Array.from(
    typeof atob === "function" ? atob(s)
      : Buffer.from(s, "base64").toString("binary"),
    (c) => c.charCodeAt(0));
  let valid = false;
  try {
    const pub = await crypto.subtle.importKey("spki",
      unb64(identityPubkeyB64),
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, pub,
      derToRaw(unb64(sigB64)),
      new TextEncoder().encode(canonicalJson(manifest)));
  } catch { return fail("manifest_signature_unverifiable"); }
  if (!valid) return fail("manifest_signature_mismatch");
  return { ok: true, manifest };
}

/** fill sender: POSTs one sealed body with an
 * AbortController timeout (default 10s — an ios iframe
 * fetch can hang forever with no error, so no vault fetch
 * is ever unbounded). the body text is captured once at
 * construction: retry is the same send, byte-identical
 * sealed ciphertext, never a re-seal and never re-entry.
 * self-contained: source embedded in the widget verbatim. */
export function createVaultFillSender(fetchFn, url, fillToken,
    bodyText, timeoutMs = 10000) {
  const send = async () => {
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true; ctl.abort();
    }, timeoutMs);
    try {
      const r = await fetchFn(url, { method: "POST",
        headers: { "content-type": "application/json",
          "x-fill-token": fillToken },
        body: bodyText, signal: ctl.signal });
      if (!r.ok) throw new Error("http " + r.status);
      return { ok: true, status: r.status };
    } catch (e) {
      if (timedOut)
        throw new Error("send timed out after " +
          (timeoutMs % 1000 === 0
            ? timeoutMs / 1000 + "s" : timeoutMs + "ms"));
      throw e;
    } finally { clearTimeout(timer); }
  };
  return { send, retry: send, bodyText };
}

/** fixed template body; per-request cfg is substituted into
 * the __VAULT_CFG__ slot only. hash pins this exact body. */
const WIDGET_TEMPLATE = `<div data-vault-widget style="box-sizing:border-box;width:100%;max-width:560px;margin:0 auto;padding:20px;color:var(--hatch-widget-text,#eee);font:inherit;line-height:1.45">
  <div style="text-align:center">
    <div aria-hidden="true" style="display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:14px;background:var(--hatch-widget-surface-muted,var(--hatch-widget-surface,#2a2a2a));color:var(--hatch-widget-text,#eee)"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z"/><rect x="9.2" y="10.6" width="5.6" height="4.6" rx="1"/><path d="M10.4 10.6V9a1.6 1.6 0 0 1 3.2 0v1.6"/></svg></div>
    <div data-vault-head style="margin-top:12px"></div>
  </div>
  <p data-vault-status role="status" aria-live="polite" style="margin:14px 0 0;text-align:center;font-size:13px;color:var(--hatch-widget-muted,#aaa)">◆ verifying…</p>
  <div data-vault-fields style="margin-top:16px"></div>
  <button type="button" data-vault-submit hidden
    style="width:100%;margin-top:20px;padding:15px 18px;font-weight:600;font-size:16px;border:0;border-radius:999px;background:var(--hatch-widget-accent,#2f6fed);color:var(--hatch-widget-on-accent,#fff);font:inherit;cursor:pointer">seal + send</button>
  <button type="button" data-vault-retry hidden
    style="width:100%;margin-top:20px;padding:15px 18px;font-weight:600;font-size:16px;border:0;border-radius:999px;background:var(--hatch-widget-accent,#2f6fed);color:var(--hatch-widget-on-accent,#fff);font:inherit;cursor:pointer">retry send</button>
  <button type="button" data-vault-cancel hidden
    style="display:none;margin:14px auto 0;padding:6px 12px;border:0;background:none;color:var(--hatch-widget-muted,#aaa);font:inherit;cursor:pointer">cancel</button>
  <div data-vault-footer style="margin-top:18px;text-align:center;overflow-wrap:anywhere;font-size:11px;color:var(--hatch-widget-muted,#aaa)"></div>
  <script>
  (() => {
    const cfg = __VAULT_CFG__;
    const canonicalJson = __VAULT_CANONICAL__;
    const derToRaw = __VAULT_DER__;
    const verifyManifest = __VAULT_VERIFY__;
    const normalizeVaultFormFields = __VAULT_FIELDS__;
    const createVaultFillSender = __VAULT_SENDER__;
    const root = document.currentScript.closest("[data-vault-widget]");
    const status = root.querySelector("[data-vault-status]");
    const esc = (s) => String(s ?? "").replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
    root.querySelector("[data-vault-footer]").textContent =
      cfg.templateVersion + " · sha256:" + cfg.templateHash.slice(0, 12);
    const refuse = (msg) => {
      status.textContent = "▲ refused: " + msg;
      root.querySelector("[data-vault-fields]").innerHTML = "";
      root.querySelector("[data-vault-submit]").hidden = true;
      root.querySelector("[data-vault-retry]").hidden = true;
      root.querySelector("[data-vault-cancel]").style.display = "none";
    };
    (async () => {
      // embedded verbatim at generation; no manifest fetch.
      // signature vs pinned identity decides, before inputs.
      const v = await verifyManifest(cfg.manifestEnvelope,
        cfg.identityPubkey, { requestId: cfg.requestId });
      if (!v.ok) { refuse(v.error.replaceAll("_", " ")); return; }
      const m = v.manifest;
      const chip = (label, val) =>
        "<span style=\\"display:inline-block;margin:2px 4px 2px 0;"
        + "padding:2px 8px;border:1px solid "
        + "var(--hatch-widget-border,#555);border-radius:999px;"
        + "font-size:11px;color:var(--hatch-widget-muted,#aaa)\\">"
        + esc(label) + " · "
        + esc(val) + "</span>";
      const scopeChips = [];
      if (m.recipient) scopeChips.push(chip("for", m.recipient));
      for (const [k, val] of Object.entries(m.scope || {}))
        scopeChips.push(chip(k, Array.isArray(val)
          ? val.join(", ") : (val && typeof val === "object"
            ? Object.entries(val).map(([a, b]) => a + ": " + b)
              .join(", ") : val)));
      root.querySelector("[data-vault-head]").innerHTML =
        "<div style=\\"font-size:20px;font-weight:600\\">"
        + esc(m.name || "vault") + "</div>"
        + (m.purpose ? "<div style=\\"margin-top:4px;"
            + "color:var(--hatch-widget-muted,#aaa)\\">"
            + esc(m.purpose) + "</div>" : "")
        + "<div style=\\"margin-top:10px\\">"
        + scopeChips.join("") + "</div>";
      let prior = null;
      try { prior = await window.hatchWidget?.getState({}); } catch {}
      if (prior && prior.status === "filled" &&
          prior.request_id === cfg.requestId) {
        status.textContent = "● sent";
        return;
      }
      if (prior && prior.status === "cancelled" &&
          prior.request_id === cfg.requestId) {
        status.textContent = "● cancelled";
        return;
      }
      // server status authoritative on replay: even if
      // widget state was lost, a cancelled/filled request
      // renders terminal-only, never the form again.
      // bounded 3s; unreachable server falls through to form
      // (state bridge above is the primary persistence).
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 3000);
        const r = await fetch(cfg.base + "/api/requests/" +
          cfg.requestId + "/status",
          { headers: { "x-fill-token": cfg.fillToken },
            signal: ctl.signal });
        clearTimeout(timer);
        if (r.ok) {
          const d = await r.json();
          if (d.status === "cancelled" || d.status === "filled") {
            try { window.hatchWidget?.setState(
              { request_id: cfg.requestId, status: d.status }); }
            catch {}
            status.textContent = d.status === "filled"
              ? "● sent" : "● cancelled";
            return;
          }
        }
      } catch {}
      const humanLabel = (f) => f.label && f.label !== f.name
        ? f.label : f.name.toLowerCase().replaceAll("_", " ");
      const norm = normalizeVaultFormFields(m.fields);
      if (!norm.ok) { refuse(norm.error.replaceAll("_", " ")); return; }
      // grouped rounded surface, placeholder labels,
      // dividers between rows — muse secure-entry shape.
      const fieldStyle = "display:block;width:100%;box-sizing:border-box;"
        + "padding:15px 2px;border:0;outline:none;"
        + "background:transparent;"
        + "color:var(--hatch-widget-text,#eee);font:inherit";
      const fieldsEl = root.querySelector("[data-vault-fields]");
      fieldsEl.innerHTML =
        "<div style=\\"border-radius:16px;padding:2px 16px;"
        + "background:var(--hatch-widget-surface-muted,"
        + "var(--hatch-widget-surface,#2a2a2a))\\">"
        + norm.fields.map((f, idx) => {
          const label = humanLabel(f)
            + (f.required ? "" : " (optional)");
          const divider = idx === 0 ? ""
            : "border-top:1px dashed "
              + "var(--hatch-widget-border,#555);";
          const control = f.kind === "textarea"
            ? "<textarea rows=\\"4\\" autocomplete=\\"off\\""
              + " placeholder=\\"" + esc(label) + "\\""
              + " aria-label=\\"" + esc(label) + "\\""
              + " data-vault-field=\\"" + esc(f.name) + "\\""
              + " data-vault-required=\\"" + (f.required ? "1" : "") + "\\""
              + " style=\\"" + divider + fieldStyle
              + ";resize:vertical\\"></textarea>"
            : "<input type=\\""
              + (f.kind === "secret" ? "password" : "text") + "\\""
              + " autocomplete=\\"off\\""
              + " placeholder=\\"" + esc(label) + "\\""
              + " aria-label=\\"" + esc(label) + "\\""
              + " data-vault-field=\\"" + esc(f.name) + "\\""
              + " data-vault-required=\\"" + (f.required ? "1" : "") + "\\""
              + " style=\\"" + divider + fieldStyle + "\\">";
          return control;
        }).join("") + "</div>";
      const submit = root.querySelector("[data-vault-submit]");
      const retry = root.querySelector("[data-vault-retry]");
      const cancel = root.querySelector("[data-vault-cancel]");
      submit.hidden = false;
      cancel.style.display = "block";
      status.textContent = "● verified";
      // cancel is local-only terminal state (oz redesign
      // 2026-12-23): no server communication required.
      // widget state {status:cancelled} persists across
      // replay and is the agent's cancel signal; the
      // server request simply expires unfilled and doctor
      // reconciles it. no retry/error surface: nothing
      // can fail. no reopen; rotation is a new request.
      cancel.addEventListener("click", () => {
        for (const i of root.querySelectorAll("[data-vault-field]"))
          i.value = "";
        fieldsEl.innerHTML = "";
        submit.hidden = true;
        retry.hidden = true;
        cancel.style.display = "none";
        try { window.hatchWidget?.setState(
          { request_id: cfg.requestId, status: "cancelled" }); }
        catch {}
        status.textContent = "● cancelled";
      });
      let attemptSend = null;
      retry.addEventListener("click", () => {
        if (attemptSend) attemptSend();
      });
      submit.addEventListener("click", async () => {
        if (submit.disabled) return;
        const inputs = [...root.querySelectorAll("[data-vault-field]")];
        let values = {};
        for (const i of inputs) values[i.dataset.vaultField] = i.value;
        const missing = inputs.filter((i) =>
          i.dataset.vaultRequired && !i.value.trim());
        if (missing.length) {
          status.textContent = "▲ required field empty: "
            + missing.map((i) => i.dataset.vaultField).join(", ");
          return;
        }
        submit.disabled = true;
        status.textContent = "sealing…";
        const b64 = (buf) =>
          btoa(String.fromCharCode(...new Uint8Array(buf)));
        const unb64 = (s) =>
          Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
        let sealed = null;
        try {
          const pub = await crypto.subtle.importKey("spki",
            unb64(m.recipient_pubkey_spki_b64),
            { name: "RSA-OAEP", hash: "SHA-256" }, false, ["wrapKey"]);
          const key = await crypto.subtle.generateKey(
            { name: "AES-GCM", length: 256 }, true,
            ["encrypt", "wrapKey"]);
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const ct = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv,
              additionalData: new TextEncoder()
                .encode(canonicalJson(m.scope || {})) },
            key,
            new TextEncoder()
              .encode(JSON.stringify({ fields: values })));
          const wrapped = await crypto.subtle.wrapKey(
            "raw", key, pub, { name: "RSA-OAEP" });
          sealed = { ciphertext_b64: b64(ct), iv_b64: b64(iv),
            wrapped_key_b64: b64(wrapped) };
        } catch (e) {
          // inputs keep their values: sealing never landed,
          // so nothing is lost and submit can be retried.
          values = {};
          submit.disabled = false;
          status.textContent = "▲ sealing failed: " + e.message;
          return;
        }
        values = {};
        for (const i of inputs) i.value = "";
        submit.hidden = true;
        // ciphertext-only state bridge: agent can land this
        // in-chat if the POST below is blocked. no plaintext,
        // in-chat only.
        const block = { vault_fill: 1, request_id: cfg.requestId,
          scope: m.scope, ...sealed, status: "sealed" };
        try { window.hatchWidget?.setState(block); } catch {}
        const url = m.fill_endpoint.startsWith("http")
          ? m.fill_endpoint : cfg.base + m.fill_endpoint;
        // body captured once; retry re-POSTs these exact
        // sealed bytes, no re-entry, no re-seal.
        const sender = createVaultFillSender(
          (u, init) => fetch(u, init), url, cfg.fillToken,
          JSON.stringify({ scope: m.scope, ...sealed }), 10000);
        sealed = null;
        attemptSend = async () => {
          retry.hidden = true;
          status.textContent = "◆ sending…";
          try {
            await sender.send();
            try { window.hatchWidget?.setState(
              { request_id: cfg.requestId, status: "filled" }); }
            catch {}
            fieldsEl.innerHTML = "";
            submit.hidden = true;
            retry.hidden = true;
            cancel.style.display = "none";
            status.textContent = "● sent";
          } catch (e) {
            try { window.hatchWidget?.setState(
              { ...block, status: "sealed_send_failed" }); }
            catch {}
            status.textContent = "▲ send failed (" + e.message + ")";
            retry.hidden = false;
          }
        };
        attemptSend();
      });
    })();
  })();
  </script>
</div>
`;

export function vaultWidgetTemplateHash() {
  return createHash("sha256").update(WIDGET_TEMPLATE).digest("hex");
}

/** generate the fixed template: id + fill token + base +
 * pinned identity pubkey + the vault-signed manifest
 * envelope embedded verbatim + version/hash. the envelope
 * is required — no envelope, no widget (fail closed; the
 * widget never fetches a manifest). the generator is only
 * transport for it: recipient pubkey/scope/fields are
 * trusted in the widget solely because the vault signature
 * verifies against the pin before inputs render, so an
 * agent cannot forge or alter them. state bridge carries
 * ciphertext only; no localStorage. */
export function renderVaultWidget({ requestId, fillToken, base,
    identityPubkey, manifestEnvelope }) {
  if (!manifestEnvelope || typeof manifestEnvelope !== "object" ||
      !manifestEnvelope.manifest ||
      !(manifestEnvelope.signature_b64 ||
        manifestEnvelope.signature))
    throw new Error("vault_manifest_envelope_required: " +
      "generator must fetch the signed manifest from vault " +
      "and embed it verbatim");
  const cfg = { requestId, fillToken, base, identityPubkey,
    manifestEnvelope,
    templateVersion: VAULT_WIDGET_TEMPLATE_VERSION,
    templateHash: vaultWidgetTemplateHash() };
  // function sources first, cfg last, replacer functions
  // throughout: cfg content (manifest text, token) can
  // contain slot-shaped strings or $-patterns and must
  // land byte-exact, never be re-scanned or $-expanded.
  return WIDGET_TEMPLATE
    .replace("__VAULT_CANONICAL__", () => canonicalJson.toString())
    .replace("__VAULT_DER__", () => derToRaw.toString())
    .replace("__VAULT_VERIFY__", () => verifyManifest.toString())
    .replace("__VAULT_FIELDS__",
      () => normalizeVaultFormFields.toString())
    .replace("__VAULT_SENDER__",
      () => createVaultFillSender.toString())
    .replace("__VAULT_CFG__",
      () => JSON.stringify(cfg).replaceAll("<", "\\u003c"));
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
    if (cmd === "status") {
      const r = await vaultApi("GET", `/api/requests/${id}`,
        undefined, opts);
      if (!r.ok) return { cmd, id, ...r };
      return { cmd, ok: true, base, id,
        request: publicRequest(reqOf(r.data)) };
    }
    // wait: server long-poll caps ~60s per call, so the
    // client re-waits in chunks until the request leaves
    // pending or the caller's timeout budget runs out.
    const t = flags.timeout !== undefined
      ? Number(flags.timeout) : 3600;
    if (!Number.isFinite(t) || t < 0)
      return { cmd, ok: false, error: "--timeout seconds >= 0" };
    const deadline = Date.now() + t * 1000;
    for (;;) {
      const remaining = Math.max(0,
        Math.ceil((deadline - Date.now()) / 1000));
      const chunk = Math.min(remaining, 50);
      const r = await vaultApi("GET",
        `/api/requests/${id}/wait?timeout=${chunk}`, undefined,
        { ...opts, timeoutMs: Math.max(opts.timeoutMs || 0,
          chunk * 1000 + 10000) });
      if (!r.ok) return { cmd, id, ...r };
      const request = publicRequest(reqOf(r.data));
      if (!PENDING.has(request?.status) ||
          Date.now() >= deadline)
        return { cmd, ok: true, base, id, request,
          timed_out: PENDING.has(request?.status) };
    }
  }

  if (cmd === "cancel") {
    // agent withdraws its own dummy/test/superseded request
    // (server accepts agent bearer on /cancel, oz 2026-12-23);
    // real pending requests are oz's to fill or cancel in the
    // widget — this verb is for known noise, ids from list.
    const id = flags._[0];
    if (!id || !ID.test(id))
      return { cmd, ok: false, error: "usage: casu vault cancel <id>" };
    const r = await vaultApi("POST", `/api/requests/${id}/cancel`,
      {}, opts);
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
                typeof x === "string" ? x : x.id || x.request_id || "?").join(", ")}` });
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
    const ident = await vaultApi("GET", "/api/identity",
      undefined, opts);
    if (!ident.ok) return { cmd, id, ...ident,
      error: `vault_identity_unavailable: ${ident.error}` };
    const identityPubkey = ident.data?.identity_pubkey_spki_b64 ||
      ident.data?.pubkey_spki_b64 ||
      ident.data?.identity?.pubkey_spki_b64 ||
      ident.data?.identity?.identity_pubkey_spki_b64 ||
      ident.data?.public_key_spki_b64;
    if (!identityPubkey)
      return { cmd, ok: false, id,
        error: "vault_identity_missing: /api/identity carried no pubkey" };
    const t = await vaultApi("POST",
      `/api/requests/${id}/fill-token`, {}, opts);
    if (!t.ok) return { cmd, id, ...t };
    const fillToken = t.data?.fill_token;
    if (!fillToken)
      return { cmd, ok: false, id,
        error: "vault_fill_token_missing: service returned none" };
    const man = await vaultApi("GET",
      `/api/requests/${id}/manifest`, undefined,
      { ...opts, headers: { "x-fill-token": fillToken } });
    if (!man.ok) return { cmd, id, ...man,
      error: `vault_manifest_unavailable: ${man.error}` };
    // generator-side verification too (fail closed before
    // writing), then the envelope rides verbatim — the
    // widget re-verifies against the pin before inputs.
    const v = await verifyManifest(man.data, identityPubkey,
      { requestId: id });
    if (!v.ok) return { cmd, ok: false, id,
      error: `vault_manifest_refused: ${v.error}` };
    const out = flags.out ||
      join(homedir(), "workspace", "vault-widgets", `${id}.html`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, renderVaultWidget(
      { requestId: id, fillToken, base, identityPubkey,
        manifestEnvelope: man.data }),
      { mode: 0o600 });
    chmodSync(out, 0o600);
    // path/version only — token + pin live in the file, not the log
    return { cmd, ok: true, base, id, out,
      template_version: VAULT_WIDGET_TEMPLATE_VERSION,
      template_hash: vaultWidgetTemplateHash() };
  }

  if (cmd === "fill-paste") {
    // land a widget paste-back block: ciphertext only, agent
    // mints a fresh fill token (widget token stays in widget)
    const file = flags._[0];
    if (!file) return { cmd, ok: false,
      error: "usage: casu vault fill-paste <file>" };
    let block;
    try { block = JSON.parse(readFileSync(file, "utf8")); }
    catch (e) { return { cmd, ok: false,
      error: `vault_paste_unreadable: ${e.message}` }; }
    const id = block.request_id;
    if (!id || !ID.test(id) || !block.ciphertext_b64 ||
        !block.iv_b64 || !block.wrapped_key_b64 || !block.scope)
      return { cmd, ok: false,
        error: "vault_paste_malformed: need request_id, scope, ciphertext_b64, iv_b64, wrapped_key_b64" };
    if (block.fields || block.plaintext || block.values)
      return { cmd, ok: false,
        error: "vault_paste_plaintext_refused: ciphertext only" };
    const t = await vaultApi("POST",
      `/api/requests/${id}/fill-token`, {}, opts);
    if (!t.ok) return { cmd, id, ...t };
    const r = await vaultApi("POST", `/api/requests/${id}/fill`,
      { scope: block.scope, ciphertext_b64: block.ciphertext_b64,
        iv_b64: block.iv_b64,
        wrapped_key_b64: block.wrapped_key_b64 },
      { ...opts, headers: { "x-fill-token": t.data.fill_token } });
    if (!r.ok) return { cmd, id, ...r };
    return { cmd, ok: true, base, id, filled: true };
  }

  return { cmd, ok: false, error: `usage: ${VAULT_USAGE}` };
}

/** relay a minted secret into vault (oz 2027-01-02: "the
 * secrets can be relayed into vault if need be"): create a
 * request for recipient, verify signed manifest, seal fields
 * locally (same crypto contract as widget), POST ciphertext
 * fill. plaintext never printed/logged/returned. returns
 * {ok, id, recipient} metadata only. */
export async function vaultRelaySecret(fields, opts = {}) {
  const recipient = opts.recipient;
  if (!recipient || !SLUG.test(recipient))
    return { ok: false, error: `bad recipient: ${recipient}` };
  const scope = opts.scope || { relay: "minted-secret" };
  const fieldNames = Object.keys(fields || {});
  if (!fieldNames.length ||
      fieldNames.some((n) => !FIELD_NAME.test(n)))
    return { ok: false, error: "fields: env-safe names only" };
  const pubPath = join(recipientsDir(opts), `${recipient}.pub.b64`);
  const pubkey = opts.pubkey || (existsSync(pubPath)
    ? readFileSync(pubPath, "utf8").trim() : null);
  if (!pubkey)
    return { ok: false,
      error: `vault_recipient_pubkey_missing: ${pubPath}` };
  const created = await vaultApi("POST", "/api/requests", {
    name: opts.name || "minted secret relay",
    purpose: opts.purpose || "minted secret relayed into vault",
    recipient, scope, recipient_pubkey_spki_b64: pubkey,
    fields: fieldNames.map((n) => ({ name: n, label: n,
      kind: "secret", required: true })),
  }, opts);
  if (!created.ok) return { ok: false, ...created };
  const id = reqOf(created.data)?.id;
  if (!id) return { ok: false, error: "vault_request_no_id" };
  const ident = await vaultApi("GET", "/api/identity",
    undefined, opts);
  const identityPubkey = ident.data?.identity_pubkey_spki_b64 ||
    ident.data?.pubkey_spki_b64 ||
    ident.data?.identity?.pubkey_spki_b64;
  if (!ident.ok || !identityPubkey)
    return { ok: false, id, error: "vault_identity_unavailable" };
  const t = await vaultApi("POST",
    `/api/requests/${id}/fill-token`, {}, opts);
  if (!t.ok || !t.data?.fill_token)
    return { ok: false, id, error: "vault_fill_token_missing" };
  const man = await vaultApi("GET",
    `/api/requests/${id}/manifest`, undefined,
    { ...opts, headers: { "x-fill-token": t.data.fill_token } });
  if (!man.ok)
    return { ok: false, id, error: "vault_manifest_unavailable" };
  const v = await verifyManifest(man.data, identityPubkey,
    { requestId: id });
  if (!v.ok)
    return { ok: false, id, error: `vault_manifest_refused: ${v.error}` };
  const m = v.manifest;
  const dataKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dataKey, iv);
  cipher.setAAD(Buffer.from(canonicalJson(m.scope || scope), "utf8"));
  const ct = Buffer.concat([cipher.update(
    JSON.stringify({ fields }), "utf8"), cipher.final(),
    cipher.getAuthTag()]);
  const wrapped = publicEncrypt({
    key: createPublicKey({
      key: Buffer.from(m.recipient_pubkey_spki_b64, "base64"),
      format: "der", type: "spki" }),
    padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256",
  }, dataKey);
  const fillPath = (m.fill_endpoint || `/api/requests/${id}/fill`)
    .replace(/^https?:\/\/[^/]+/, "");
  const r = await vaultApi("POST", fillPath, {
    scope: m.scope || scope,
    ciphertext_b64: ct.toString("base64"),
    iv_b64: iv.toString("base64"),
    wrapped_key_b64: wrapped.toString("base64"),
  }, { ...opts, headers: { "x-fill-token": t.data.fill_token } });
  if (!r.ok) return { ok: false, id, ...r };
  return { ok: true, id, recipient, filled: true };
}

/** pull + decrypt a filled request locally (ingestion step:
 * vault is THE secret destination, env files are populated
 * from vault as necessary — oz 2027-01-02). returns fields
 * object to the caller for immediate file write; caller must
 * never print/log values. */
export async function vaultPullSecret(id, scope, recipient,
    opts = {}) {
  const pemPath = join(recipientsDir(opts), `${recipient}.pem`);
  if (!existsSync(pemPath))
    return { ok: false,
      error: `vault_recipient_key_missing: ${pemPath}` };
  const r = await vaultApi("POST", `/api/requests/${id}/pull`,
    { scope }, opts);
  if (!r.ok) return { ok: false, id, ...r };
  try {
    const fields = decryptPull(r.data, scope,
      readFileSync(pemPath, "utf8"));
    return { ok: true, id, fields };
  } catch (e) {
    return { ok: false, id,
      error: `vault_decrypt_failed: ${e.message}` };
  }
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
  } else if (out.cmd === "status" || out.cmd === "wait" ||
             out.cmd === "cancel") {
    if (out.request) lines.push(reqLine(out.request));
    if (out.request?.scope)
      lines.push(`  scope ${canonicalJson(out.request.scope)}`);
  } else if (out.cmd === "pull-to-env")
    lines.push(`  ● ${out.name || out.id}: ${out.fields} field(s) -> ${out.out} (mode 600)`);
  else if (out.cmd === "fill-paste")
    lines.push(`  ● filled ${out.id} via paste-back ciphertext`);
  else if (out.cmd === "widget")
    lines.push(`  ● widget ${out.id} [${out.template_version} sha256:${out.template_hash.slice(0, 12)}] -> ${out.out}`);
  else if (out.cmd === "doctor") {
    lines.push(`  requests: ${out.requests_pending ?? "?"} pending / ${out.requests_total ?? "?"} total`);
    for (const f of out.flags) lines.push(`  ▲ ${f.kind}: ${f.detail}`);
    if (!out.flags.length) lines.push("  ● no vault debt");
  }
  return lines.join("\n");
}
