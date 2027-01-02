/**
 * casu auth debt (kb/auth): per-host rp every passkey surface,
 * never shared apex (oz dec 22, reaffirmed dec 24 after approve
 * login enrollment associated casuconsulto.click). sync layer
 * reads registry declarations; live probe (doctorWithDns path)
 * checks ceremony rpId == host + enrolled_by_rp summary shape.
 * probe is read-only: status GET + login-options POST only,
 * never register-options, never a passcode attempt, counts only.
 */
import { hostOf, primaryComponent, projectEnvironments } from "./registry.js";

export function authSurfaces(registry) {
  const surfaces = [];
  for (const [name, p] of Object.entries(registry.projects || {})) {
    const declared = (p.components || []).flatMap((c) =>
      (c.auth?.surfaces || []).map((s) => ({ component: c.name, ...s })));
    for (const s of declared)
      surfaces.push({ project: name, declared: true, ...s });
    if (!declared.length && /PASSCODE_HASH|passkey/i.test(JSON.stringify(p)))
      surfaces.push({ project: name, declared: false,
        host: hostOf(name, p, "prod") || hostOf(name, p, "preview") });
  }
  return surfaces;
}

// ---- unified auth (spec unified-auth, slice 1 casu side) ----
// one idp at auth.casuconsulto.click; properties are oidc-lite
// clients, scope checks never identity checks. casu reads only:
// status probes the public endpoints, sessions/grants need a
// read token minted on the box (the cli cannot mint an admin
// session cookie), grants mutate only from oz's web tap.
export const AUTH_HOST = "auth.casuconsulto.click";
export const AUTH_ISSUER = `https://${AUTH_HOST}`;
export const AUTH_USAGE =
  "usage: casu auth status|sessions|grants | mint " +
  "token|client|grant|list|revoke (tacitus minter, oz " +
  "2027-01-02; --instruction '<oz ref>' required, secret to " +
  "vault is THE destination [--to-vault <recipient>] " +
  "[--ingest-to <~/.config/casu/...> pulls from vault], " +
  "never printed)";

const countOf = (v) => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (Array.isArray(v)) return v.length;
  if (v && typeof v === "object") return countOf(v.total ?? v.count);
  return null;
};

/** registry declares the auth host (dns expectation is
 * registry-driven; the live unified probe follows the same
 * gate so doctor stays silent until the idp is registered). */
export function registryDeclaresAuthHost(registry) {
  for (const [name, p] of Object.entries(registry?.projects || {})) {
    const hosts = projectEnvironments(name, p).map(({ env }) => env.host);
    if (hosts.includes(AUTH_HOST)) return true;
  }
  return false;
}

const OZ_SESSION_RE = /oz[-_]session/gi;
const OZ_SESSION_NEGATED =
  /\b(removed|retired|dropped|no longer|not accepted|gone)\b/i;

/** true when text still declares oz-session; a mention that
 * says it was removed/retired is the clearing, not evidence. */
function declaresOzSession(text) {
  if (typeof text !== "string") return false;
  for (const m of text.matchAll(OZ_SESSION_RE)) {
    const window = text.slice(Math.max(0, m.index - 40),
      m.index + m[0].length + 40);
    if (!OZ_SESSION_NEGATED.test(window)) return true;
  }
  return false;
}

/** legacy oz-session evidence in registry notes / auth mode,
 * one flag per project still declaring it. admin/store slice 2
 * cutover clears its declaration; the flag follows the registry. */
export function legacyOzSessionFlags(registry) {
  const flags = [];
  for (const [name, p] of Object.entries(registry?.projects || {})) {
    const auth = primaryComponent(name, p)?.auth;
    const mode = typeof auth === "string" ? auth : auth?.mode;
    const where = declaresOzSession(mode) ? "auth mode"
      : declaresOzSession(auth?.notes) ? "auth notes"
      : declaresOzSession(p.notes) ? "notes" : null;
    if (where) flags.push({ kind: "auth-legacy-oz-session",
      detail: `${name}: legacy oz-session still declared in ${where}; ` +
        "unified auth cutover removes it (spec unified-auth)" });
  }
  return flags;
}

/** pure evaluation of the idp's healthz + discovery + jwks. */
export function evaluateUnifiedAuth(health, discovery, jwks, opts = {}) {
  const expectedIssuer = opts.issuer || AUTH_ISSUER;
  const flags = [];
  if (!health)
    flags.push({ kind: "auth-unified-unreachable",
      detail: `${AUTH_HOST}: healthz unreachable or unparseable` });
  else if (health.ok === false)
    flags.push({ kind: "auth-unified-unhealthy",
      detail: `${AUTH_HOST}: healthz reports ok=false` });
  const signupMode = health?.signup_mode ?? health?.signupMode ?? null;
  if (signupMode === "open")
    flags.push({ kind: "auth-unified-signup-open",
      detail: `${AUTH_HOST}: open signup enabled (signup_mode=open); ` +
        "invite-only until oz flips it (spec unified-auth fork 6)" });
  const issuer = discovery?.issuer || null;
  if (issuer !== expectedIssuer)
    flags.push({ kind: "auth-unified-issuer-mismatch",
      detail: `${AUTH_HOST}: discovery issuer ${issuer || "(missing)"} ` +
        `!= ${expectedIssuer}` });
  const keys = Array.isArray(jwks?.keys) ? jwks.keys : [];
  const es256 = keys.filter((k) => k?.alg === "ES256" ||
    (k?.kty === "EC" && k?.crv === "P-256" && !k?.alg));
  if (!keys.length)
    flags.push({ kind: "auth-unified-jwks-empty",
      detail: `${AUTH_HOST}: jwks empty or unreachable, no signing keys` });
  else if (!es256.length)
    flags.push({ kind: "auth-unified-jwks-no-es256",
      detail: `${AUTH_HOST}: jwks has ${keys.length} key(s), none ES256` });
  return { ok: flags.length === 0, host: AUTH_HOST,
    issuer, expected_issuer: expectedIssuer,
    issuer_match: issuer === expectedIssuer,
    signup_mode: signupMode,
    principals: countOf(health?.principals ?? health?.principal_count),
    sessions: countOf(health?.sessions ?? health?.session_count),
    jwks_keys: keys.length, es256_keys: es256.length, flags };
}

async function fetchJson(fetchImpl, url, opts = {}) {
  try {
    const r = await fetchImpl(url, { ...opts,
      signal: opts.signal || AbortSignal.timeout(5000) });
    const body = await r.json().catch(() => null);
    return { status: r.status, ok: r.ok, body };
  } catch (e) {
    return { status: null, ok: false, body: null, error: e.message };
  }
}

/** live read-only probe of the idp public endpoints. base url
 * override (CASU_AUTH_URL) is for tests/local; the issuer
 * expectation stays the canonical issuer either way. */
export async function unifiedAuthProbe(opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const base = String(opts.baseUrl || AUTH_ISSUER).replace(/\/$/, "");
  const [health, discovery, jwks] = await Promise.all([
    fetchJson(fetchImpl, `${base}/healthz`),
    fetchJson(fetchImpl, `${base}/.well-known/openid-configuration`),
    fetchJson(fetchImpl, `${base}/jwks.json`),
  ]);
  const evaluated = evaluateUnifiedAuth(
    health.ok ? health.body : null,
    discovery.ok ? discovery.body : null,
    jwks.ok ? jwks.body : null, opts);
  let host = AUTH_HOST;
  try { host = new URL(base).host; } catch {}
  return { ...evaluated, host, base_url: base,
    health_ok: !!(health.ok && health.body?.ok !== false),
    endpoints: { healthz: health.status,
      discovery: discovery.status, jwks: jwks.status } };
}

const SECRET_KEY_RE = /token|secret|password|cookie|hash|credential/i;
/** strip secret-shaped fields and any exact token value before
 * printing; session/grant rows are ids and scopes, never values. */
function redact(value, token) {
  if (typeof value === "string")
    return token ? value.split(token).join("[redacted]") : value;
  if (Array.isArray(value)) return value.map((v) => redact(v, token));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) =>
      [k, SECRET_KEY_RE.test(k) ? "[redacted]" : redact(v, token)]));
  return value;
}

function formatAuthStatus(out) {
  const lines = [
    `casu auth status: ${out.ok ? "ok" : "flags"} host=${out.host} ` +
      `healthz=${out.endpoints.healthz ?? "unreachable"} ` +
      `principals=${out.principals ?? "?"} sessions=${out.sessions ?? "?"} ` +
      `signup_mode=${out.signup_mode ?? "?"}`,
    `  discovery issuer=${out.issuer ?? "(missing)"} ` +
      `match=${out.issuer_match} jwks_keys=${out.jwks_keys} ` +
      `es256_keys=${out.es256_keys}`,
  ];
  for (const f of out.flags) lines.push(`  ▲ ${f.kind}: ${f.detail}`);
  return lines.join("\n");
}

/** cli verb: read-only. status probes public endpoints;
 * sessions/grants read via CASU_AUTH_READ_TOKEN bearer (minted
 * on box, mode-600 env) or not at all — the cli cannot mint an
 * admin session cookie, and grants never mutate from here. */
/** tacitus minter verb (oz 2027-01-02). token from
 * ~/.config/casu/tacitus-auth-token (mode 600) or
 * TACITUS_AUTH_TOKEN env. secret destination: --to-file
 * (allowlist ~/.config/casu/ + /tmp/) written mode 600, or
 * --to-vault <recipient> relayed sealed into casu vault.
 * output carries path/principal/scopes only, never secret. */
export async function authMintRun(args, env = process.env,
    opts = {}) {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const os = await import("node:os");
  const kind = args[2];
  if (!["token", "client", "grant", "list", "revoke"].includes(kind))
    throw new Error(AUTH_USAGE);
  const flags = {};
  const positional = [];
  for (let i = 3; i < args.length; i++) {
    if (args[i].startsWith("--")) flags[args[i].slice(2)] = args[++i];
    else positional.push(args[i]);
  }
  const tokenFile = env.TACITUS_AUTH_TOKEN_FILE ||
    path.join(os.homedir(), ".config", "casu", "tacitus-auth-token");
  const token = env.TACITUS_AUTH_TOKEN ||
    (fs.existsSync(tokenFile)
      ? fs.readFileSync(tokenFile, "utf8").trim() : null);
  if (!token) throw new Error(
    `tacitus minter token missing: ${tokenFile} (mode 600)`);
  const base = String(env.CASU_AUTH_URL || AUTH_ISSUER)
    .replace(/\/$/, "");
  const fetchImpl = opts.fetchImpl || fetch;
  const recipient = flags["to-vault"] || "tacitus-minter";
  const ingestTo = flags["ingest-to"] || flags["to-file"];
  const destination = `vault:${recipient}` +
    (ingestTo ? ` ingest:${ingestTo}` : "");
  let body = null;
  if (kind === "token") body = {
    principal: flags.principal, label: flags.label,
    scopes: (flags.scopes || "").split(/[\s,]+/).filter(Boolean),
    days: flags.days ? Number(flags.days) : undefined };
  else if (kind === "client") body = {
    client_id: flags["client-id"], name: flags.name,
    environment: flags.environment || "prod",
    kind: flags.kind || "public",
    redirect_uris: (flags.redirects || "").split(/[\s,]+/)
      .filter(Boolean),
    scopes: (flags.scopes || "").split(/[\s,]+/).filter(Boolean) };
  else if (kind === "grant") body = {
    principal: flags.principal,
    create_service: flags["create-service"] === "true",
    scopes: (flags.scopes || "").split(/[\s,]+/).filter(Boolean) };
  else if (kind === "revoke") body = {
    kind: flags.kind || positional[0], id: flags.id || positional[1] };
  if (body) {
    if (!flags.instruction)
      throw new Error("--instruction '<oz ref>' required");
    body.instruction_ref = flags.instruction;
    body.destination = destination;
  }
  const res = await fetchImpl(`${base}/api/mint/${kind}`, {
    method: kind === "list" ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`,
      "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok)
    throw new Error(`casu auth mint ${kind}: ${res.status} ` +
      `${data?.error || "unreachable"}`);
  const secret = data.secret;
  delete data.secret;
  let delivered = null;
  if (secret) {
    // vault is THE secret destination (oz 2027-01-02): relay
    // sealed into vault first; env file populated by ingesting
    // (pull+decrypt) from vault, never direct mint-to-env.
    const vault = await import("./vault.js");
    const field = flags["vault-field"] || "SECRET";
    const scope = { relay: "minted-secret", kind,
      principal: data.principal || data.client_id || null,
      scopes: data.scopes || [] };
    const relay = await (opts.vaultRelay || vault.vaultRelaySecret)(
      { [field]: secret }, {
        recipient,
        name: `minted ${kind} ${data.principal || data.client_id || ""}`.trim(),
        purpose: `tacitus minter relay; instruction: ${flags.instruction}`,
        scope, ...(opts.vaultOpts || {}) });
    if (!relay.ok) throw new Error(
      `minted but vault relay failed: ${relay.error} ` +
      `(revoke via casu auth mint revoke; secret not printed)`);
    delivered = { vault_request_id: relay.id, recipient };
    if (ingestTo) {
      const dest = ingestTo.replace(/^~/, os.homedir());
      const allowed = [
        path.join(os.homedir(), ".config", "casu") + path.sep,
        "/tmp/"];
      if (!allowed.some((p) => dest.startsWith(p)))
        throw new Error(
          `--ingest-to allowlist: ~/.config/casu/ or /tmp/ (got ${dest}); ` +
          `secret is in vault request ${relay.id}`);
      const pull = await (opts.vaultPull || vault.vaultPullSecret)(
        relay.id, scope, recipient, opts.vaultOpts || {});
      if (!pull.ok) throw new Error(
        `vault ingest failed: ${pull.error}; ` +
        `secret remains in vault request ${relay.id}`);
      const value = pull.fields[field];
      fs.mkdirSync(path.dirname(dest),
        { recursive: true, mode: 0o700 });
      const text = flags["env-name"]
        ? `${flags["env-name"]}=${value}\n` : `${value}\n`;
      const tmp = `${dest}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, text, { mode: 0o600 });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, dest);
      fs.chmodSync(dest, 0o600);
      delivered.ingested_to = dest;
      delivered.mode = "600";
    }
  }
  const out = { ok: true, cmd: `mint-${kind}`, ...data,
    ...(delivered ? { delivered } : {}) };
  out.text = `casu auth mint ${kind}: ok` +
    (data.principal ? ` principal=${data.principal}` : "") +
    (data.client_id ? ` client=${data.client_id}` : "") +
    (data.scopes ? ` scopes=${data.scopes.join(" ")}` : "") +
    (delivered?.vault_request_id
      ? ` -> vault request ${delivered.vault_request_id} ` +
        `recipient=${delivered.recipient}` : "") +
    (delivered?.ingested_to
      ? ` -> ingested ${delivered.ingested_to} (mode 600)` : "") +
    " (secret never printed)";
  return out;
}

export async function authRun({ arg, args = [] }, env = process.env,
    opts = {}) {
  const sub = arg || "status";
  if (sub === "mint") return authMintRun(args, env, opts);
  if (!["status", "sessions", "grants"].includes(sub) || args.length > 2)
    throw new Error(AUTH_USAGE);
  const base = String(env.CASU_AUTH_URL || AUTH_ISSUER).replace(/\/$/, "");
  if (sub === "status") {
    const out = await unifiedAuthProbe(
      { baseUrl: base, fetchImpl: opts.fetchImpl });
    return { ...out, cmd: "status", text: formatAuthStatus(out) };
  }
  const token = env.CASU_AUTH_READ_TOKEN;
  if (!token) throw new Error(
    `casu auth ${sub} needs CASU_AUTH_READ_TOKEN ` +
    `(minted on box, mode-600 env) or use the web ui at ${AUTH_ISSUER}/`);
  const fetchImpl = opts.fetchImpl || fetch;
  const res = await fetchJson(fetchImpl, `${base}/api/admin/${sub}`,
    { headers: { authorization: `Bearer ${token}`,
        accept: "application/json" } });
  if (!res.ok) {
    const detail = res.body?.error
      ? `: ${String(res.body.error).split(token).join("[redacted]")}` : "";
    throw new Error(`casu auth ${sub}: idp returned ` +
      `${res.status ?? "unreachable"}${detail}`);
  }
  const rows = Array.isArray(res.body) ? res.body
    : Array.isArray(res.body?.[sub]) ? res.body[sub] : null;
  const count = rows ? rows.length : countOf(res.body?.count);
  let host = AUTH_HOST;
  try { host = new URL(base).host; } catch {}
  const out = { ok: true, cmd: sub, host, count,
    text: `casu auth ${sub}: ${count ?? "?"} row(s) via read token ` +
      "(token value never printed)" };
  if (rows) out[sub] = redact(rows, token);
  else out.result = redact(res.body, token);
  return out;
}

export function authDebt(registry) {
  const surfaces = authSurfaces(registry);
  const flags = [];
  for (const s of surfaces) {
    if (!s.declared) flags.push({ kind: "auth-undeclared",
      detail: `${s.project}: passcode/passkey evidenced, no auth declaration in registry` });
    else if (!s.store) flags.push({ kind: "auth-store-undeclared",
      detail: `${s.project} ${s.host}: passkey surface, no credential store declared` });
  }
  for (const [name, p] of Object.entries(registry.projects || {}))
    if (JSON.stringify(p).includes("CASU_RP_ID"))
      flags.push({ kind: "auth-rp-pinned",
        detail: `${name}: CASU_RP_ID pinned in registry (tests/localhost only)` });
  // unified auth (spec unified-auth): legacy oz-session is
  // registry evidence, checked sync; the live idp probe runs
  // in doctorWithDns once the registry declares the auth host.
  const legacy = legacyOzSessionFlags(registry);
  flags.push(...legacy);
  const declared = registryDeclaresAuthHost(registry);
  return { surfaces, checked: 0, unchecked: surfaces.filter(s => s.declared).length,
    resolution: "not checked in sync doctor; casu doctor cli probes live rp",
    enrolled_by_rp: {}, flags,
    legacy_oz_session: legacy.map((f) => f.detail.split(":")[0]),
    unified: { host: AUTH_HOST, issuer: AUTH_ISSUER, declared,
      resolution: declared
        ? "live probe in doctorWithDns (healthz/discovery/jwks)"
        : "auth host not declared in registry yet; casu auth status probes live" } };
}

/** pure evaluation of one surface's live status + login-options. */
export function evaluateAuthSurface(surface, statusBody, optionsBody) {
  const flags = [];
  const host = surface.host;
  const auth = statusBody?.auth || statusBody || {};
  const options = optionsBody?.options || optionsBody?.publicKey || {};
  if (options.rpId && options.rpId !== host)
    flags.push({ kind: "auth-rp-mismatch",
      detail: `${surface.project} ${host}: live rpId ${options.rpId} != host` });
  const enrolledByRp = auth.enrolled_by_rp || null;
  if (surface.status_url && !enrolledByRp)
    flags.push({ kind: "auth-store-shape",
      detail: `${surface.project} ${host}: status summary missing enrolled_by_rp` });
  if (enrolledByRp) {
    for (const [rp, n] of Object.entries(enrolledByRp))
      if (rp.includes("legacy") || rp === "casuconsulto.click")
        flags.push({ kind: "auth-legacy-apex-credentials",
          detail: `${surface.project} ${host}: ${n} legacy apex credential(s) in store` });
    if (!enrolledByRp[host])
      flags.push({ kind: "auth-unenrolled",
        detail: `${surface.project} ${host}: no credential enrolled for this rp (oz device act)` });
  }
  if (auth.configured === false)
    flags.push({ kind: "auth-unconfigured",
      detail: `${surface.project} ${host}: auth not configured` });
  return { project: surface.project, host, store: surface.store || null,
    enrolled_by_rp: enrolledByRp || {}, flags };
}

export async function authProbe(surfaces, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const declared = surfaces.filter(s => s.declared && s.host);
  const results = [];
  const flags = [];
  const enrolledByRp = {};
  const seenStores = new Set();
  let checked = 0, unchecked = 0;
  for (const s of declared) {
    try {
      let statusBody = null, optionsBody = null;
      if (s.status_url) {
        const r = await fetchImpl(s.status_url);
        statusBody = await r.json();
      }
      if (s.passkey_url) {
        const r = await fetchImpl(s.passkey_url, { method: "POST",
          headers: { "content-type": "application/json",
            origin: `https://${s.host}` },
          body: JSON.stringify(s.login_options_body || { action: "login-options" }) });
        optionsBody = await r.json();
      }
      const res = evaluateAuthSurface(s, statusBody, optionsBody);
      results.push(res); flags.push(...res.flags); checked++;
      const storeKey = s.store || s.host;
      if (!seenStores.has(storeKey)) {
        seenStores.add(storeKey);
        for (const [rp, n] of Object.entries(res.enrolled_by_rp))
          enrolledByRp[rp] = (enrolledByRp[rp] || 0) + n;
      }
    } catch {
      unchecked++;
      flags.push({ kind: "auth-unchecked",
        detail: `${s.project} ${s.host}: live probe unreachable` });
    }
  }
  return { checked, unchecked, enrolled_by_rp: enrolledByRp,
    surfaces: results, flags };
}
