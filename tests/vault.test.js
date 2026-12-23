import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, statSync,
  existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, vaultCli, vaultDebt, formatVault,
  renderVaultWidget, decryptPull } from "../src/vault.js";
import { renderAuditSection } from "../src/audit-viewers.js";

/** casu vault (oz 2026-12-23): crypto roundtrip encrypting
 * exactly like the widget (webcrypto), pull-to-env decrypts
 * locally, values never printed. fetch faked. */
const SCOPE = { service: "demo", env: "dev", nested: { b: 1, a: [2, 3] } };
const SECRET = "s3cr3t-value-never-printed";

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa",
    { modulusLength: 2048 });
  return {
    pubB64: publicKey.export({ type: "spki", format: "der" })
      .toString("base64"),
    pem: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}

/** encrypt like the browser widget: AES-256-GCM, AAD canonical
 * scope, data key wrapped RSA-OAEP SHA-256. */
async function sealLikeWidget(pubB64, scope, fields) {
  const subtle = globalThis.crypto.subtle;
  const pub = await subtle.importKey("spki",
    Buffer.from(pubB64, "base64"),
    { name: "RSA-OAEP", hash: "SHA-256" }, false, ["wrapKey"]);
  const key = await subtle.generateKey(
    { name: "AES-GCM", length: 256 }, true, ["encrypt", "wrapKey"]);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt(
    { name: "AES-GCM", iv,
      additionalData: new TextEncoder().encode(canonicalJson(scope)) },
    key, new TextEncoder().encode(JSON.stringify({ fields })));
  const wrapped = await subtle.wrapKey("raw", key, pub,
    { name: "RSA-OAEP" });
  const b64 = (b) => Buffer.from(b).toString("base64");
  return { ciphertext_b64: b64(ct), iv_b64: b64(iv),
    wrapped_key_b64: b64(wrapped) };
}

function fakeFetch(routes, calls = []) {
  return async (url, init = {}) => {
    const method = init.method || "GET";
    calls.push({ url, method, auth: init.headers?.authorization,
      body: init.body ? JSON.parse(init.body) : null });
    for (const [suffix, body] of Object.entries(routes))
      if (url.endsWith(suffix))
        return { status: 200, json: async () => body };
    return { status: 404, json: async () => ({ error: "not_found" }) };
  };
}

describe("casu vault crypto", () => {
  test("canonical scope json: recursive sorted keys, compact", () => {
    expect(canonicalJson(SCOPE)).toBe(
      '{"env":"dev","nested":{"a":[2,3],"b":1},"service":"demo"}');
    expect(canonicalJson({ b: { d: 1, c: 2 }, a: 1 }))
      .toBe(canonicalJson({ a: 1, b: { c: 2, d: 1 } }));
  });
  test("widget-sealed payload decrypts; wrong scope fails", async () => {
    const { pubB64, pem } = keypair();
    const sealed = await sealLikeWidget(pubB64, SCOPE,
      { API_KEY: SECRET });
    expect(decryptPull(sealed, SCOPE, pem)).toEqual({ API_KEY: SECRET });
    expect(() => decryptPull(sealed, { ...SCOPE, env: "prod" }, pem))
      .toThrow();
  });
});

describe("casu vault verbs", () => {
  test("request posts contract body, prints id + fill_url", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vault-test-"));
    const { pubB64 } = keypair();
    writeFileSync(join(dir, "demo.pub.b64"), pubB64);
    const calls = [];
    const out = await vaultCli(
      ["request", "--name", "demo-key", "--purpose", "demo",
       "--recipient", "demo", "--scope", JSON.stringify(SCOPE),
       "--fields", "API_KEY,OTHER", "--expires-hours", "24"],
      { token: "t", recipientsDir: dir,
        fetch: fakeFetch({ "/api/requests": { request: {
          id: "req-1", fill_url: "https://vault.dev/f/req-1" } } },
          calls) });
    expect(out.ok).toBe(true);
    expect(out.id).toBe("req-1");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].auth).toBe("Bearer t");
    expect(calls[0].body.recipient_pubkey_spki_b64).toBe(pubB64);
    expect(calls[0].body.fields).toEqual([
      { name: "API_KEY", label: "API_KEY", kind: "secret",
        required: true },
      { name: "OTHER", label: "OTHER", kind: "secret",
        required: true }]);
    expect(calls[0].body.expires_hours).toBe(24);
    expect(formatVault(out)).toContain("fill: https://vault.dev/f/req-1");
  });

  test("pull-to-env decrypts to mode-600 env, never prints value", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vault-test-"));
    const { pubB64, pem } = keypair();
    writeFileSync(join(dir, "demo.pem"), pem, { mode: 0o600 });
    const sealed = await sealLikeWidget(pubB64, SCOPE,
      { API_KEY: SECRET, PLAIN: "abc" });
    const outPath = join(dir, "out.env");
    const out = await vaultCli(
      ["pull-to-env", "req-1", "--scope", JSON.stringify(SCOPE),
       "--out", outPath, "--recipient", "demo"],
      { token: "t", recipientsDir: dir,
        fetch: fakeFetch({ "/api/requests/req-1/pull":
          { name: "demo-key", fields: [], scope: SCOPE, ...sealed } }) });
    expect(out.ok).toBe(true);
    expect(out.fields).toBe(2);
    expect(readFileSync(outPath, "utf8"))
      .toBe(`API_KEY=${SECRET}\nPLAIN=abc\n`);
    expect(statSync(outPath).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(formatVault(out)).not.toContain(SECRET);
  });

  test("pull scope mismatch / missing key refused by name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vault-test-"));
    const outPath = join(dir, "out.env");
    const noKey = await vaultCli(
      ["pull-to-env", "req-1", "--scope", "{}", "--out", outPath,
       "--recipient", "demo"],
      { token: "t", recipientsDir: dir, fetch: fakeFetch({}) });
    expect(noKey.ok).toBe(false);
    expect(noKey.error).toContain("vault_recipient_key_missing");
    expect(existsSync(outPath)).toBe(false);
    const noTok = await vaultCli(["list"],
      { token: null, fetch: fakeFetch({}) });
    expect(noTok.ok).toBe(false);
    expect(noTok.error).toContain("vault_token_missing");
    expect(vaultDebt({ token: null }).flags[0].kind)
      .toBe("vault-token-missing");
    expect(vaultDebt({ token: "t" }).flags).toEqual([]);
  });

  test("doctor: service flags + pending recipient key missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vault-test-"));
    const out = await vaultCli(["doctor"],
      { token: "t", recipientsDir: dir,
        fetch: fakeFetch({
          "/api/doctor": { ok: true, flags: {
            unfilled: ["r1"], filled_never_pulled: [],
            expired_unfilled: [], pull_refused_recent: [] } },
          "/api/requests": { requests: [
            { id: "r1", status: "pending", recipient: "demo" },
            { id: "r2", status: "filled", recipient: "gone" }] },
        }) });
    expect(out.ok).toBe(false);
    const kinds = out.flags.map((f) => f.kind);
    expect(kinds).toContain("vault-unfilled");
    expect(kinds).toContain("vault-recipient-key-missing");
    expect(out.requests_pending).toBe(1);
    expect(formatVault(out)).toContain("vault-recipient-key-missing");
  });
});

describe("casu vault widget", () => {
  const request = { id: "req-1", name: "demo-key", purpose: "demo",
    recipient: "demo", scope: SCOPE,
    recipient_pubkey_spki_b64: "PUBKEYB64",
    fields: [{ name: "API_KEY", label: "API_KEY", kind: "secret",
      required: true }] };

  test("fragment: scope/token/endpoint in, state bridge out", () => {
    const html = renderVaultWidget({ request, fillToken: "fill-tok",
      base: "https://vault.dev.casuconsulto.click" });
    expect(html).toContain(
      canonicalJson(SCOPE).replaceAll('"', "&quot;"));
    expect(html).toContain("fill-tok");
    expect(html).toContain(
      "https://vault.dev.casuconsulto.click/api/requests/req-1/fill");
    expect(html).toContain("PUBKEYB64");
    expect(html).toContain('type="password"');
    expect(html).toContain('autocomplete="off"');
    expect(html).toContain("x-fill-token");
    expect(html).not.toContain("setState");
    expect(html).not.toContain("hatchWidget");
    expect(html).not.toContain("localStorage");
    expect(html).not.toContain("sessionStorage");
  });

  test("widget verb mints token, writes file, output token-free", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vault-test-"));
    const outPath = join(dir, "req-1.html");
    const out = await vaultCli(["widget", "req-1", "--out", outPath],
      { token: "t", recipientsDir: dir,
        fetch: fakeFetch({
          "/api/requests/req-1/fill-token":
            { fill_token: "fill-tok", fill_url: "https://x/f" },
          "/api/requests/req-1": { request },
        }) });
    expect(out.ok).toBe(true);
    expect(out.out).toBe(outPath);
    expect(JSON.stringify(out)).not.toContain("fill-tok");
    expect(formatVault(out)).not.toContain("fill-tok");
    const html = readFileSync(outPath, "utf8");
    expect(html).toContain("fill-tok");
    expect(html).not.toContain("setState");
    expect(statSync(outPath).mode & 0o777).toBe(0o600);
  });

  test("vault-side variant: no pubkey, plaintext-over-tls submit", () => {
    // WAITING on oz's client-vs-vault-side call (2026-12-23);
    // client stays default, this pins the variant's shape.
    const html = renderVaultWidget({ request, fillToken: "fill-tok",
      base: "https://vault.dev.casuconsulto.click",
      mode: "vault-side" });
    expect(html).toContain('"mode":"vault-side"');
    expect(html).toContain("JSON.stringify({ fields: values })");
    expect(html).not.toContain("PUBKEYB64");
    expect(html).not.toContain("setState");
    expect(html).not.toContain("localStorage");
    expect(html).not.toContain("safe to paste back");
  });

  test("infra tenant tab + shell render", () => {
    const html = renderAuditSection(null, { __unit: "vault" },
      "ec2", null);
    expect(html).toContain('data-audit-unit="vault"');
    expect(html).toContain('id="va-status"');
    expect(html).toContain('id="va-requests"');
  });
});
