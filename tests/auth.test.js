import { test, expect } from "bun:test";
import { authDebt, evaluateAuthSurface, authProbe,
  evaluateUnifiedAuth, legacyOzSessionFlags, authRun,
  AUTH_ISSUER } from "../src/auth.js";
import { env, proj } from "./registry-fixture.js";

const registry = { projects: {
  infra: proj("infra", { prod: env("infra.casuconsulto.click") }, {},
    { auth: { mode: "passkey+passcode", surfaces: [
      { host: "infra.casuconsulto.click", store: "/srv/passkeys.json",
        status_url: "https://infra.casuconsulto.click/api/auth",
        passkey_url: "https://infra.casuconsulto.click/api/auth/passkey" }] } }),
  ransom: proj("ransom", { prod: env("ransom.casuconsulto.click") },
    { notes: "RANSOM_PASSCODE_HASH" }),
} };

test("sync debt: undeclared passcode surface flagged", () => {
  const d = authDebt(registry);
  expect(d.flags.map(f => f.kind)).toContain("auth-undeclared");
  expect(d.checked).toBe(0);
});

test("evaluate: apex rpId is mismatch, legacy + unenrolled named", () => {
  const s = registry.projects.infra.components[0].auth.surfaces[0];
  const res = evaluateAuthSurface(s,
    { auth: { configured: true,
      enrolled_by_rp: { "casuconsulto.click (legacy apex)": 2 } } },
    { options: { rpId: "casuconsulto.click" } });
  const kinds = res.flags.map(f => f.kind);
  expect(kinds).toContain("auth-rp-mismatch");
  expect(kinds).toContain("auth-legacy-apex-credentials");
  expect(kinds).toContain("auth-unenrolled");
});

test("probe: shared store deduped in enrolled_by_rp", async () => {
  const surfaces = [
    { project: "infra", declared: true, host: "infra.casuconsulto.click",
      store: "/srv/passkeys.json", status_url: "https://x/api/auth" },
    { project: "harness-gate", declared: true,
      host: "harness.casuconsulto.click", store: "/srv/passkeys.json",
      status_url: "https://y/api/auth" }];
  const fetchImpl = async () => ({ json: async () => ({ auth: {
    configured: true,
    enrolled_by_rp: { "infra.casuconsulto.click": 1,
      "harness.casuconsulto.click": 1 } } }) });
  const probe = await authProbe(surfaces, { fetchImpl });
  expect(probe.checked).toBe(2);
  expect(probe.enrolled_by_rp["infra.casuconsulto.click"]).toBe(1);
});

// ---- unified auth slice 1 (spec unified-auth) ----
const healthyHealth = { ok: true, principals: 1, sessions: 2,
  signup_mode: "invite" };
const healthyDiscovery = { issuer: AUTH_ISSUER };
const healthyJwks = { keys: [{ kty: "EC", crv: "P-256", alg: "ES256",
  kid: "k1" }] };

test("unified: healthy idp evaluates clean with counts", () => {
  const r = evaluateUnifiedAuth(healthyHealth, healthyDiscovery,
    healthyJwks);
  expect(r.ok).toBe(true);
  expect(r.flags).toEqual([]);
  expect(r.issuer_match).toBe(true);
  expect(r.principals).toBe(1);
  expect(r.sessions).toBe(2);
  expect(r.signup_mode).toBe("invite");
  expect(r.jwks_keys).toBe(1);
  expect(r.es256_keys).toBe(1);
});

test("unified: issuer mismatch, open signup, no ES256 all flag", () => {
  const r = evaluateUnifiedAuth(
    { ok: true, signup_mode: "open" },
    { issuer: "https://evil.example.com" },
    { keys: [{ kty: "RSA", alg: "RS256", kid: "k1" }] });
  const kinds = r.flags.map(f => f.kind);
  expect(r.ok).toBe(false);
  expect(kinds).toContain("auth-unified-issuer-mismatch");
  expect(kinds).toContain("auth-unified-signup-open");
  expect(kinds).toContain("auth-unified-jwks-no-es256");
  expect(r.flags.find(f => f.kind === "auth-unified-signup-open")
    .detail).toContain("open signup enabled");
});

test("unified: unreachable healthz and empty jwks flag", () => {
  const r = evaluateUnifiedAuth(null, null, { keys: [] });
  const kinds = r.flags.map(f => f.kind);
  expect(kinds).toContain("auth-unified-unreachable");
  expect(kinds).toContain("auth-unified-issuer-mismatch");
  expect(kinds).toContain("auth-unified-jwks-empty");
  // array-shaped counts normalize too
  const r2 = evaluateUnifiedAuth(
    { ok: true, principals: [{ id: "p1" }], sessions: [] },
    healthyDiscovery, healthyJwks);
  expect(r2.principals).toBe(1);
  expect(r2.sessions).toBe(0);
});

test("legacy oz-session: mode + notes flag, removed does not", () => {
  const reg = { projects: {
    store: proj("store", { prod: env(null) }, {}, { auth: { mode: "oz-session" } }),
    vault: proj("vault", { prod: env(null) },
      { notes: "agent proposals versioned, accept oz-session only" }),
    cutover: proj("cutover", { prod: env(null) },
      { notes: "unified auth live; oz-session removed" }),
    clean: proj("clean", { prod: env(null) }, { notes: "nothing here" },
      { auth: { mode: "passkey+passcode" } }),
  } };
  const flags = legacyOzSessionFlags(reg);
  expect(flags.map(f => f.kind)).toEqual(
    ["auth-legacy-oz-session", "auth-legacy-oz-session"]);
  expect(flags[0].detail).toContain("store:");
  expect(flags[0].detail).toContain("auth mode");
  expect(flags[1].detail).toContain("vault:");
  const d = authDebt(reg);
  expect(d.legacy_oz_session).toEqual(["store", "vault"]);
  expect(d.unified.declared).toBe(false);
  const declared = authDebt({ projects: {
    auth: proj("auth", { prod: env("auth.casuconsulto.click") }) } });
  expect(declared.unified.declared).toBe(true);
});

function mockFetch(routes, seen = []) {
  return async (url, opts = {}) => {
    seen.push({ url, opts });
    const hit = Object.entries(routes)
      .find(([suffix]) => url.endsWith(suffix));
    if (!hit) return { ok: false, status: 404,
      json: async () => ({ error: "not found" }) };
    const { status = 200, body } = hit[1];
    return { ok: status < 400, status, json: async () => body };
  };
}
const statusRoutes = {
  "/healthz": { body: healthyHealth },
  "/.well-known/openid-configuration": { body: healthyDiscovery },
  "/jwks.json": { body: healthyJwks },
};

test("verb: auth status probes the three public endpoints", async () => {
  const seen = [];
  const out = await authRun({ arg: "status", args: ["auth", "status"] },
    { CASU_AUTH_URL: "http://idp.test/" },
    { fetchImpl: mockFetch(statusRoutes, seen) });
  expect(out.ok).toBe(true);
  expect(out.cmd).toBe("status");
  expect(out.host).toBe("idp.test");
  expect(seen.map(s => s.url).sort()).toEqual([
    "http://idp.test/.well-known/openid-configuration",
    "http://idp.test/healthz",
    "http://idp.test/jwks.json"]);
  expect(out.text).toContain("signup_mode=invite");
  expect(out.text).toContain("jwks_keys=1");
  // bare `casu auth` defaults to status
  const bare = await authRun({ arg: undefined, args: ["auth"] },
    { CASU_AUTH_URL: "http://idp.test" },
    { fetchImpl: mockFetch(statusRoutes) });
  expect(bare.cmd).toBe("status");
});

test("verb: sessions/grants without read token refuse honestly", async () => {
  for (const sub of ["sessions", "grants"])
    await expect(authRun({ arg: sub, args: ["auth", sub] }, {},
      { fetchImpl: mockFetch({}) }))
      .rejects.toThrow("needs CASU_AUTH_READ_TOKEN");
  await expect(authRun({ arg: "sessions", args: ["auth", "sessions"] }, {}))
    .rejects.toThrow("or use the web ui");
});

test("verb: sessions/grants read via bearer, token never printed", async () => {
  const token = "read-token-value-123";
  const seen = [];
  const fetchImpl = mockFetch({
    "/api/admin/sessions": { body: { sessions: [
      { id: "s1", principal: "oz", token: "session-secret",
        note: `echo ${token}` }] } },
    "/api/admin/grants": { body: { grants: [
      { id: "g1", principal: "oz", scope: "*:*" },
      { id: "g2", principal: "oz", scope: "store:read" }] } },
  }, seen);
  const env = { CASU_AUTH_URL: "http://idp.test",
    CASU_AUTH_READ_TOKEN: token };
  const sessions = await authRun(
    { arg: "sessions", args: ["auth", "sessions"] }, env, { fetchImpl });
  expect(sessions.count).toBe(1);
  expect(sessions.sessions[0].token).toBe("[redacted]");
  expect(JSON.stringify(sessions)).not.toContain(token);
  expect(JSON.stringify(sessions)).not.toContain("session-secret");
  expect(seen[0].opts.headers.authorization).toBe(`Bearer ${token}`);
  const grants = await authRun(
    { arg: "grants", args: ["auth", "grants"] }, env, { fetchImpl });
  expect(grants.count).toBe(2);
  expect(grants.grants[0].scope).toBe("*:*");
});

test("verb: idp error and bad subcommand fail without leaking token", async () => {
  const token = "read-token-value-123";
  const fetchImpl = mockFetch({ "/api/admin/sessions":
    { status: 401, body: { error: `bad bearer ${token}` } } });
  const err = await authRun({ arg: "sessions", args: ["auth", "sessions"] },
    { CASU_AUTH_URL: "http://idp.test", CASU_AUTH_READ_TOKEN: token },
    { fetchImpl }).catch(e => e);
  expect(err.message).toContain("401");
  expect(err.message).not.toContain(token);
  await expect(authRun({ arg: "revoke", args: ["auth", "revoke"] }, {}))
    .rejects.toThrow("usage: casu auth status|sessions|grants");
  await expect(authRun(
    { arg: "status", args: ["auth", "status", "extra"] }, {}))
    .rejects.toThrow("usage: casu auth status|sessions|grants");
});

test("doctor: declared auth host probes idp into the debt ledger", async () => {
  const { doctorWithDns } = await import("../src/casu.js");
  const registry = { path: "fixture", meta: {}, projects: {
    auth: proj("auth", { prod: env("auth.casuconsulto.click") },
      { source_dir: "/nonexistent/auth" }),
    store: proj("store", { prod: env(null) },
      { source_dir: "/nonexistent/store" }, { auth: { mode: "oz-session" } }),
  } };
  const fetchImpl = mockFetch({
    "/healthz": { body: { ok: true, signup_mode: "open" } },
    "/.well-known/openid-configuration": { body: healthyDiscovery },
    "/jwks.json": { body: healthyJwks },
  });
  const r = await doctorWithDns(registry, { git: false,
    discordFeeds: null, tabula: false, dns: false, logs: false,
    conventions: false, mcpScan: false, doctorAst: false,
    unifiedAuthFetch: fetchImpl, unifiedAuthUrl: "http://idp.test" });
  expect(r.debt["auth-unified-signup-open"]).toBe(1);
  expect(r.debt["auth-legacy-oz-session"]).toBe(1);
  expect(r.auth.unified.signup_mode).toBe("open");
  expect(r.auth.legacy_oz_session).toEqual(["store"]);
});

test("mint verb: writes secret file 600, never prints it", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dest = path.join(os.tmpdir(),
    `casu-mint-test-${process.pid}`);
  let seen = null;
  const fetchImpl = async (url, opts) => {
    seen = { url, body: JSON.parse(opts.body),
      auth: opts.headers.authorization };
    return { ok: true, status: 200, json: async () => ({
      ok: true, secret: "minted-secret-value-xyz",
      principal: "progress-producer",
      scopes: ["progress:report"] }) };
  };
  const out = await authRun({ arg: "mint", args: ["auth", "mint",
    "token", "--principal", "progress-producer",
    "--scopes", "progress:report", "--to-file", dest,
    "--instruction", "oz ruling 2027-01-02"] },
    { CASU_AUTH_URL: "http://idp.test",
      TACITUS_AUTH_TOKEN: "tacitus-token-abc" }, { fetchImpl });
  expect(seen.body.instruction_ref).toBe("oz ruling 2027-01-02");
  expect(seen.auth).toBe("Bearer tacitus-token-abc");
  expect(fs.readFileSync(dest, "utf8").trim())
    .toBe("minted-secret-value-xyz");
  expect(fs.statSync(dest).mode & 0o777).toBe(0o600);
  expect(JSON.stringify(out)).not.toContain("minted-secret-value-xyz");
  expect(JSON.stringify(out)).not.toContain("tacitus-token-abc");
  fs.unlinkSync(dest);
  // vault destination relays sealed, output metadata only
  let relayed = null;
  const out2 = await authRun({ arg: "mint", args: ["auth", "mint",
    "token", "--principal", "p", "--scopes", "a:b",
    "--to-vault", "some-recipient",
    "--instruction", "oz ruling 2027-01-02"] },
    { CASU_AUTH_URL: "http://idp.test",
      TACITUS_AUTH_TOKEN: "tacitus-token-abc" },
    { fetchImpl, vaultRelay: async (fields, o) => {
        relayed = { fields, recipient: o.recipient };
        return { ok: true, id: "req123", recipient: o.recipient };
      } });
  expect(relayed.fields.SECRET).toBe("minted-secret-value-xyz");
  expect(out2.delivered.vault_request_id).toBe("req123");
  expect(JSON.stringify(out2)).not.toContain("minted-secret-value-xyz");
});
