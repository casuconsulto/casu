import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, statSync,
  existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, vaultCli, vaultDebt, formatVault,
  renderVaultWidget, decryptPull, verifyManifest, derToRaw,
  normalizeVaultFormFields, createVaultFillSender,
  VAULT_FORM_BUILDER,
  VAULT_SUITE, vaultWidgetTemplateHash } from "../src/vault.js";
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

  test("cancel posts agent-auth /cancel, bad id refused", async () => {
    const calls = [];
    const out = await vaultCli(["cancel", "req-9"],
      { token: "t", fetch: fakeFetch({
          "/api/requests/req-9/cancel": { request: {
            id: "req-9", status: "cancelled", name: "dummy-v9",
            recipient: "casu-dns", fields: [] } } }, calls) });
    expect(out.ok).toBe(true);
    expect(out.request.status).toBe("cancelled");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].auth).toBe("Bearer t");
    expect(formatVault(out)).toContain("[cancelled] dummy-v9");
    const bad = await vaultCli(["cancel", "../etc"],
      { token: "t", fetch: fakeFetch({}) });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("usage: casu vault cancel");
  });
});

describe("generic widget form builder", () => {
  test("one builder surface, field kinds declared", () => {
    expect(VAULT_FORM_BUILDER.builder).toBe("casu vault widget <id>");
    expect(VAULT_FORM_BUILDER.fieldKinds).toEqual(
      { secret: "password", text: "text", textarea: "textarea" });
  });
  test("normalize: defaults secret+required, keeps kinds", () => {
    const r = normalizeVaultFormFields([
      { name: "API_KEY" },
      { name: "NOTE", kind: "textarea", required: false },
      { name: "USER", kind: "text", label: "username" }]);
    expect(r.ok).toBe(true);
    expect(r.fields[0]).toEqual({ name: "API_KEY", label: "API_KEY",
      kind: "secret", required: true });
    expect(r.fields[1].required).toBe(false);
    expect(r.fields[2].label).toBe("username");
  });
  test("normalize refuses unknown kind, dup, bad name, empty", () => {
    expect(normalizeVaultFormFields([{ name: "A", kind: "file" }]).ok)
      .toBe(false);
    expect(normalizeVaultFormFields([{ name: "A" }, { name: "A" }]).ok)
      .toBe(false);
    expect(normalizeVaultFormFields([{ name: "1A" }]).ok).toBe(false);
    expect(normalizeVaultFormFields([]).ok).toBe(false);
    expect(normalizeVaultFormFields(null).ok).toBe(false);
  });
  test("template embeds normalizer + kind controls + required gate", () => {
    const html = renderVaultWidget({ requestId: "req-9",
      fillToken: "t", base: "https://vault.dev",
      identityPubkey: "pin",
      manifestEnvelope: { manifest: { request_id: "req-9",
        fields: [{ name: "NOTE", kind: "textarea" }] },
        signature_b64: "sig", sig_format: "ecdsa-der" } });
    expect(html).toContain("normalizeVaultFormFields");
    expect(html).toContain("textarea");
    expect(html).toContain("data-vault-required");
    expect(html).toContain("required field empty");
    // fields ride only inside the embedded signed manifest
    expect(html).toContain("NOTE");
    expect(html).not.toContain("API_KEY");
  });
  test("render without signed envelope refuses (fail closed)", () => {
    expect(() => renderVaultWidget({ requestId: "req-9",
      fillToken: "t", base: "https://vault.dev",
      identityPubkey: "pin" }))
      .toThrow("vault_manifest_envelope_required");
    expect(() => renderVaultWidget({ requestId: "req-9",
      fillToken: "t", base: "https://vault.dev",
      identityPubkey: "pin",
      manifestEnvelope: { manifest: { request_id: "req-9" } } }))
      .toThrow("vault_manifest_envelope_required");
  });
});

describe("casu vault signed-manifest widget", () => {
  function identity() {
    const { publicKey, privateKey } = generateKeyPairSync("ec",
      { namedCurve: "P-256" });
    return { pubB64: publicKey.export({ type: "spki", format: "der" })
        .toString("base64"),
      privateKey };
  }
  function manifestFor(pubB64, over = {}) {
    return { request_id: "req-1", name: "demo-key", purpose: "demo",
      recipient: "demo", scope: SCOPE, suite: VAULT_SUITE,
      recipient_pubkey_spki_b64: pubB64,
      fields: [{ name: "API_KEY", label: "API_KEY", kind: "secret",
        required: true }],
      fill_endpoint: "/api/requests/req-1/fill",
      expires_at: new Date(Date.now() + 3600e3).toISOString(),
      ...over };
  }
  function envelope(manifest, privateKey) {
    // sign like the server: ECDSA P-256 SHA-256, DER signature
    const sig = sign("sha256",
      Buffer.from(canonicalJson(manifest), "utf8"),
      { key: privateKey, dsaEncoding: "der" });
    return { manifest, signature_b64: sig.toString("base64"),
      sig_format: "ecdsa-der" };
  }

  // pull the cfg object back out of generated html exactly
  // as the widget script receives it
  function cfgOf(html) {
    const m = html.match(/const cfg = (\{.*\});/);
    expect(m).toBeTruthy();
    return JSON.parse(m[1]);
  }

  test("v7 template embeds signed manifest verbatim, zero manifest fetch", () => {
    const { pubB64: recipientPub } = keypair();
    const idn = identity();
    const env = envelope(manifestFor(recipientPub), idn.privateKey);
    const html = renderVaultWidget({ requestId: "req-1",
      fillToken: "fill-tok", base: "https://vault.dev",
      identityPubkey: idn.pubB64, manifestEnvelope: env });
    expect(html).toContain("req-1");
    expect(html).toContain("fill-tok");
    expect(html).toContain(idn.pubB64);
    expect(html).toContain("vault-widget/9");
    expect(html).toContain(vaultWidgetTemplateHash());
    // envelope embedded verbatim: signature, recipient key,
    // fields all ride inside it, byte-exact after cfg parse
    expect(html).toContain(env.signature_b64);
    expect(html).toContain(recipientPub);
    expect(cfgOf(html).manifestEnvelope).toEqual(env);
    expect(cfgOf(html).templateVersion).toBe("vault-widget/9");
    // zero manifest fetch in widget (ios iframe fetch hang):
    // no /manifest url, no fetching state; the only fetch
    // left is the fill POST through the timed sender
    expect(html).not.toContain("/manifest");
    expect(html).not.toContain("fetching signed manifest");
    expect(html).toContain("◆ verifying…");
    expect(html).toContain("cfg.manifestEnvelope");
    // submit: 10s AbortController timeout + visible retry
    expect(html).toContain("data-vault-retry");
    expect(html).toContain("retry send");
    expect(html).toContain("AbortController");
    expect(html).toContain("10000");
    expect(html).toContain("send failed");
    expect(html).toContain("retry send");
    // no paste-back fallback; ciphertext rides state bridge
    expect(html).not.toContain("pasteback"); expect(html).not.toContain("data-vault-copy");
    expect(html).toContain("hatchWidget");
    expect(html).toContain("setState");
    expect(html).toContain("vault_fill");
    expect(html).not.toContain("localStorage");
    expect(html).not.toContain("sessionStorage");
    // generated script must parse: v3 shipped single-escaped
    // quotes inside the template literal, so the widget
    // script never ran and sat at its initial status forever
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
    expect(() => new Function(script)).not.toThrow();
  });

  test("embedded manifest verifies; tampered embedded refuses before inputs", async () => {
    const { pubB64 } = keypair();
    const idn = identity();
    const env = envelope(manifestFor(pubB64), idn.privateKey);
    const good = renderVaultWidget({ requestId: "req-1",
      fillToken: "fill-tok", base: "https://vault.dev",
      identityPubkey: idn.pubB64, manifestEnvelope: env });
    const v = await verifyManifest(cfgOf(good).manifestEnvelope,
      cfgOf(good).identityPubkey, { requestId: "req-1" });
    expect(v.ok).toBe(true);
    // agent swaps recipient key/scope after generation:
    // signature no longer verifies vs the pin -> refusal,
    // and the template only renders inputs after verify
    const tamperedEnv = { ...env, manifest: { ...env.manifest,
      recipient: "attacker",
      recipient_pubkey_spki_b64: keypair().pubB64 } };
    const bad = renderVaultWidget({ requestId: "req-1",
      fillToken: "fill-tok", base: "https://vault.dev",
      identityPubkey: idn.pubB64, manifestEnvelope: tamperedEnv });
    const bv = await verifyManifest(cfgOf(bad).manifestEnvelope,
      cfgOf(bad).identityPubkey, { requestId: "req-1" });
    expect(bv.ok).toBe(false);
    expect(bv.error).toBe("manifest_signature_mismatch");
    expect(bad.indexOf("verifyManifest(cfg.manifestEnvelope"))
      .toBeLessThan(bad.indexOf("data-vault-field="));
  });

  test("fill sender: timeout aborts, retry re-POSTs same sealed body", async () => {
    const body = JSON.stringify({ scope: SCOPE,
      ciphertext_b64: "Y2lwaGVy", iv_b64: "aXY=",
      wrapped_key_b64: "d3JhcA==" });
    const calls = [];
    let attempt = 0;
    const hangingThenOk = (url, init) => {
      calls.push({ url, init });
      attempt++;
      if (attempt === 1)
        // ios-style hang: never resolves until aborted
        return new Promise((_, reject) => {
          init.signal.addEventListener("abort", () =>
            reject(new Error("aborted")));
        });
      return Promise.resolve({ ok: true, status: 200 });
    };
    const sender = createVaultFillSender(hangingThenOk,
      "https://vault.dev/api/requests/req-1/fill",
      "fill-tok", body, 25);
    await expect(sender.send())
      .rejects.toThrow("send timed out after 25ms");
    const r = await sender.retry();
    expect(r.ok).toBe(true);
    expect(calls.length).toBe(2);
    // retry is byte-identical sealed ciphertext, same token
    expect(calls[1].init.body).toBe(calls[0].init.body);
    expect(calls[1].init.body).toBe(body);
    expect(calls[1].init.headers["x-fill-token"]).toBe("fill-tok");
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    // http error surfaces by name, body still retryable
    const httpFail = createVaultFillSender(
      async () => ({ ok: false, status: 503 }),
      "https://vault.dev/fill", "fill-tok", body, 1000);
    await expect(httpFail.send()).rejects.toThrow("http 503");
    expect(httpFail.bodyText).toBe(body);
  });

  test("verify: good manifest passes, tampered/wrong refused", async () => {
    const { pubB64 } = keypair();
    const idn = identity();
    const m = manifestFor(pubB64);
    const env = envelope(m, idn.privateKey);
    const ok = await verifyManifest(env, idn.pubB64,
      { requestId: "req-1" });
    expect(ok.ok).toBe(true);
    expect(ok.manifest.recipient).toBe("demo");
    // tamper after signing
    const tampered = { ...env,
      manifest: { ...m, recipient: "attacker" } };
    expect((await verifyManifest(tampered, idn.pubB64,
      { requestId: "req-1" })).error)
      .toBe("manifest_signature_mismatch");
    // wrong pin
    expect((await verifyManifest(env, identity().pubB64,
      { requestId: "req-1" })).ok).toBe(false);
    // request id mismatch, unknown suite, expired: refused
    // before/regardless of signature
    expect((await verifyManifest(env, idn.pubB64,
      { requestId: "other" })).error)
      .toBe("manifest_request_id_mismatch");
    const badSuite = envelope(manifestFor(pubB64,
      { suite: "ROT13" }), idn.privateKey);
    expect((await verifyManifest(badSuite, idn.pubB64,
      { requestId: "req-1" })).error)
      .toContain("manifest_suite_unknown");
    const expired = envelope(manifestFor(pubB64,
      { expires_at: Math.floor(Date.now() / 1000) - 60 }),
      idn.privateKey);
    expect((await verifyManifest(expired, idn.pubB64,
      { requestId: "req-1" })).error).toBe("manifest_expired");
    expect(derToRaw(Buffer.from(env.signature_b64, "base64")).length)
      .toBe(64);
  });

  test("widget verb pins identity, output token-free", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vault-test-"));
    const idn = identity();
    const outPath = join(dir, "req-1.html");
    const { pubB64 } = keypair();
    const env = envelope(manifestFor(pubB64), idn.privateKey);
    const out = await vaultCli(["widget", "req-1", "--out", outPath],
      { token: "t", recipientsDir: dir,
        fetch: fakeFetch({
          "/api/identity": { identity_pubkey_spki_b64: idn.pubB64 },
          "/api/requests/req-1/fill-token":
            { fill_token: "fill-tok", fill_url: "https://x/f" },
          "/api/requests/req-1/manifest": env,
        }) });
    expect(out.ok).toBe(true);
    expect(out.template_version).toBe("vault-widget/9");
    expect(JSON.stringify(out)).not.toContain("fill-tok");
    expect(formatVault(out)).not.toContain("fill-tok");
    const html = readFileSync(outPath, "utf8");
    expect(html).toContain("fill-tok");
    expect(html).toContain(idn.pubB64);
    // generator fetched the signed manifest from vault and
    // embedded it verbatim; widget itself never fetches it
    expect(cfgOf(html).manifestEnvelope).toEqual(env);
    expect(html).not.toContain("/manifest");
    expect(statSync(outPath).mode & 0o777).toBe(0o600);
    // identity endpoint down: fail closed, no widget
    const down = await vaultCli(["widget", "req-1",
      "--out", join(dir, "nope.html")],
      { token: "t", recipientsDir: dir, fetch: fakeFetch({}) });
    expect(down.ok).toBe(false);
    expect(down.error).toContain("vault_identity_unavailable");
    expect(existsSync(join(dir, "nope.html"))).toBe(false);
  });

  test("simulated e2e: manifest -> verify -> seal -> fill -> pull",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "vault-test-"));
      const { pubB64, pem } = keypair();
      writeFileSync(join(dir, "demo.pem"), pem, { mode: 0o600 });
      writeFileSync(join(dir, "demo.pub.b64"), pubB64);
      const idn = identity();
      const m = manifestFor(pubB64);
      const env = envelope(m, idn.privateKey);
      let stored = null;
      // fake vault service: identity, request, fill-token,
      // manifest, fill, pull
      const svc = async (url, init = {}) => {
        const method = init.method || "GET";
        const body = init.body ? JSON.parse(init.body) : null;
        const reply = (b, status = 200) =>
          ({ status, json: async () => b });
        if (url.endsWith("/api/identity"))
          return reply({ identity_pubkey_spki_b64: idn.pubB64 });
        if (url.endsWith("/api/requests") && method === "POST")
          return reply({ request: { id: "req-1",
            fill_url: "https://vault.dev/fill/req-1" } });
        if (url.endsWith("/fill-token"))
          return reply({ fill_token: "fill-tok" });
        if (url.endsWith("/manifest")) {
          if (init.headers?.["x-fill-token"] !== "fill-tok")
            return reply({ error: "unauthorized" }, 401);
          return reply(env);
        }
        if (url.endsWith("/fill")) {
          if (init.headers?.["x-fill-token"] !== "fill-tok")
            return reply({ error: "unauthorized" }, 401);
          stored = body;
          return reply({ ok: true });
        }
        if (url.endsWith("/pull")) {
          if (canonicalJson(body.scope) !== canonicalJson(SCOPE))
            return reply({ error: "scope_mismatch" }, 403);
          return reply({ name: "demo-key", fields: m.fields,
            scope: SCOPE, ...stored });
        }
        return reply({ error: "not_found" }, 404);
      };
      const opts = { token: "t", recipientsDir: dir, fetch: svc,
        base: "https://vault.dev" };
      const req = await vaultCli(
        ["request", "--name", "demo-key", "--purpose", "demo",
         "--recipient", "demo", "--scope", JSON.stringify(SCOPE),
         "--fields", "API_KEY"], opts);
      expect(req.ok).toBe(true);
      const widgetPath = join(dir, "req-1.html");
      const w = await vaultCli(
        ["widget", "req-1", "--out", widgetPath], opts);
      expect(w.ok).toBe(true);
      const html = readFileSync(widgetPath, "utf8");
      expect(html).not.toContain(SECRET);
      // v4: signed manifest embedded verbatim, no fetch
      expect(html).toContain(pubB64);
      expect(html).not.toContain("/manifest");
      const cfg = cfgOf(html);
      expect(cfg.manifestEnvelope).toEqual(env);
      // widget flow: verify embedded vs pin, tamper refuses
      const tampered = { ...cfg.manifestEnvelope, manifest:
        { ...cfg.manifestEnvelope.manifest,
          recipient: "attacker" } };
      expect((await verifyManifest(tampered, cfg.identityPubkey,
        { requestId: "req-1" })).error)
        .toBe("manifest_signature_mismatch");
      const v = await verifyManifest(cfg.manifestEnvelope,
        cfg.identityPubkey, { requestId: "req-1" });
      expect(v.ok).toBe(true);
      const sealed = await sealLikeWidget(
        v.manifest.recipient_pubkey_spki_b64, v.manifest.scope,
        { API_KEY: SECRET });
      // widget submit: timed sender POSTs sealed body
      const sender = createVaultFillSender(
        async (u, init) => {
          const r = await svc(u, init);
          return { ok: r.status < 400, status: r.status };
        },
        cfg.base + v.manifest.fill_endpoint, cfg.fillToken,
        JSON.stringify({ scope: v.manifest.scope, ...sealed }),
        10000);
      expect((await sender.send()).ok).toBe(true);
      expect(JSON.stringify(stored)).not.toContain(SECRET);
      const outPath = join(dir, "out.env");
      const pull = await vaultCli(
        ["pull-to-env", "req-1", "--scope", JSON.stringify(SCOPE),
         "--out", outPath, "--recipient", "demo"], opts);
      expect(pull.ok).toBe(true);
      expect(readFileSync(outPath, "utf8"))
        .toBe(`API_KEY=${SECRET}\n`);
      expect(JSON.stringify(pull)).not.toContain(SECRET);
      expect(formatVault(pull)).not.toContain(SECRET);
    });

  test("state-bridge e2e: seal -> block -> fill-paste -> pull",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "vault-test-"));
      const { pubB64, pem } = keypair();
      writeFileSync(join(dir, "demo.pem"), pem, { mode: 0o600 });
      const idn = identity();
      const m = manifestFor(pubB64);
      let stored = null;
      const svc = async (url, init = {}) => {
        const reply = (b, status = 200) =>
          ({ status, json: async () => b });
        if (url.endsWith("/fill-token"))
          return reply({ fill_token: "fresh-tok" });
        if (url.endsWith("/fill")) {
          if (init.headers?.["x-fill-token"] !== "fresh-tok")
            return reply({ error: "unauthorized" }, 401);
          stored = JSON.parse(init.body);
          return reply({ ok: true });
        }
        if (url.endsWith("/pull"))
          return reply({ name: "demo-key", scope: SCOPE, ...stored });
        return reply({ error: "not_found" }, 404);
      };
      const opts = { token: "t", recipientsDir: dir, fetch: svc,
        base: "https://vault.dev" };
      const sealed = await sealLikeWidget(pubB64, SCOPE,
        { API_KEY: SECRET });
      const blockPath = join(dir, "paste.json");
      writeFileSync(blockPath, JSON.stringify({ vault_fill: 1,
        request_id: "req-1", scope: SCOPE, ...sealed }));
      expect(readFileSync(blockPath, "utf8")).not.toContain(SECRET);
      const fill = await vaultCli(["fill-paste", blockPath], opts);
      expect(fill.ok).toBe(true);
      expect(JSON.stringify(stored)).not.toContain(SECRET);
      const outPath = join(dir, "out.env");
      const pull = await vaultCli(["pull-to-env", "req-1",
        "--scope", JSON.stringify(SCOPE), "--out", outPath,
        "--recipient", "demo"], opts);
      expect(pull.ok).toBe(true);
      expect(readFileSync(outPath, "utf8"))
        .toBe(`API_KEY=${SECRET}\n`);
      // plaintext block refused
      writeFileSync(blockPath, JSON.stringify({ request_id: "req-1",
        scope: SCOPE, ...sealed, fields: { API_KEY: SECRET } }));
      const bad = await vaultCli(["fill-paste", blockPath], opts);
      expect(bad.ok).toBe(false);
      expect(bad.error).toContain("plaintext_refused");
      expect(idn.pubB64).toBeTruthy();
      expect(m.recipient).toBe("demo");
    });

  test("infra tenant tab + shell render", () => {
    const html = renderAuditSection(null, { __unit: "vault" },
      "ec2", null);
    expect(html).toContain('data-audit-unit="vault"');
    expect(html).toContain('id="va-status"');
    expect(html).toContain('id="va-requests"');
  });

  test("wait long-polls and returns on fill (wake path)", async () => {
    const calls = [];
    const fetch = fakeFetch({ "/api/requests/req-1/wait?timeout=30":
      { request: { id: "req-1", name: "demo", status: "filled",
        recipient: "demo", fields: ["API_KEY"] } } }, calls);
    const out = await vaultCli(["wait", "req-1", "--timeout", "30"],
      { token: "t", fetch, base: "https://vault.dev" });
    expect(out.ok).toBe(true);
    expect(out.request.status).toBe("filled");
    expect(calls[0].url).toContain("/wait?timeout=30");
  });

  test("v8 widget: scope chips, no raw json/explanation", () => {
    const html = renderVaultWidget({ requestId: "req-1",
      fillToken: "ft", base: "https://vault.dev",
      identityPubkey: "pk",
      manifestEnvelope: { manifest: { name: "x" },
        signature_b64: "AA==" } });
    expect(html).toContain("vault-widget/9");
    expect(html).toContain("scopeChips");
    expect(html).not.toContain("canonicalJson(m.scope || {}) + \"</code>");
    expect(html).not.toContain("fields stay on this device");
    expect(html).not.toContain("sealed + sent. fields cleared");
  });
});

describe("vault wait re-loop + widget v8", () => {
  test("wait re-waits past server cap until filled", async () => {
    let n = 0;
    const fetchFn = async () => ({ status: 200, ok: true,
      json: async () => ({ request: { id: "abc123",
        status: ++n < 3 ? "pending" : "filled" } }) });
    const r = await vaultCli(["wait", "abc123", "--timeout", "7200"],
      { fetch: fetchFn, token: "t", base: "https://vault.test" });
    expect(r.ok).toBe(true);
    expect(r.request.status).toBe("filled");
    expect(r.timed_out).toBe(false);
    expect(n).toBe(3);
  });
  test("widget v8 padding, human labels, sent collapse", () => {
    const html = renderVaultWidget({ requestId: "abc123",
      fillToken: "tok", base: "https://vault.test",
      identityPubkey: "pk",
      manifestEnvelope: { manifest: {}, signature_b64: "x" } });
    expect(html).toContain("padding:20px");
    expect(html).toContain("humanLabel");
    expect(html).toContain('prior.status === "filled"');
    expect(html).toContain('fieldsEl.innerHTML = ""');
    expect(html).toContain("vault-widget/9");
  });
  test("widget v8 secure-entry visual language", () => {
    const html = renderVaultWidget({ requestId: "abc123",
      fillToken: "tok", base: "https://vault.test",
      identityPubkey: "pk",
      manifestEnvelope: { manifest: {}, signature_b64: "x" } });
    // centered lock icon, pill submit, terminal cancel
    expect(html).toContain("<svg");
    expect(html).toContain("border-radius:999px");
    expect(html).toContain("data-vault-cancel");
    expect(html).not.toContain("data-vault-reopen");
    expect(html).toContain('"cancelled"');
    // grouped rounded surface, placeholder labels, dividers
    expect(html).toContain("border-radius:16px");
    expect(html).toContain("placeholder=");
    expect(html).toContain("border-top:1px dashed");
    // muted subtitle + small chips + tiny footer
    expect(html).toContain("font-size:20px");
    expect(html).toContain("font-size:11px");
    // sent collapse + timeout/retry kept from v6
    expect(html).toContain('status.textContent = "● sent"');
    expect(html).toContain("AbortController");
    expect(html).toContain("data-vault-retry");
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
    expect(() => new Function(script)).not.toThrow();
  });
});

describe("vault cancel is agent-visible", () => {
  test("widget cancel is local terminal state, no server POST", () => {
    const html = renderVaultWidget({ requestId: "abc123",
      fillToken: "tok", base: "https://vault.test",
      identityPubkey: "pk",
      manifestEnvelope: { manifest: {}, signature_b64: "x" } });
    expect(html).toContain(
      '{ request_id: cfg.requestId, status: "cancelled" }');
    expect(html).not.toContain("m.cancel_endpoint");
    expect(html).not.toContain('"/cancel"');
    expect(html).toContain('prior.status === "cancelled"');
    expect(html).not.toContain("retry cancel");
    expect(html).not.toContain("cancel not recorded");
    expect(html).toContain('"/status"');
    expect(html).toContain('d.status === "cancelled"');
    expect(html).not.toContain("data-vault-reopen");
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
    expect(() => new Function(script)).not.toThrow();
  });
  test("wait returns on cancelled (wake path)", async () => {
    let n = 0;
    const fetchFn = async () => ({ status: 200, ok: true,
      json: async () => ({ request: { id: "abc123",
        status: ++n < 2 ? "pending" : "cancelled" } }) });
    const r = await vaultCli(["wait", "abc123", "--timeout", "7200"],
      { fetch: fetchFn, token: "t", base: "https://vault.test" });
    expect(r.request.status).toBe("cancelled");
    expect(r.timed_out).toBe(false);
  });
});
