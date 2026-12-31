/**
 * casu canonical/auth flip criterion (stage5, oz approved order
 * 2026-12-19 17:29 cst): flip infra.casuconsulto.click only when
 * fully functional and working as supposed — live panel data,
 * preview proof, unified auth gating private/actions,
 * rollback known, tests/docs current, registry/doctor source
 * labeled, missing-plugin clear, dev dns + cloudzy load assessed.
 * evaluateCanonical is pure over gathered facts; gatherCanonical
 * reads live preview/auth/dns/doctor/audit. blockers stop the flip,
 * warnings are named owed items that do not (snapshot registry,
 * dev dns, oz IdP login device act, cloudzy watch).
 * no fake flip: dns absent or auth unconfigured = not ready.
 */
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { AUDIT_LOG, doctor, loadRegistry } from "./casu.js";
import { docsState } from "./deploy.js";
import { serviceOf } from "./registry.js";

export const CANONICAL_HOST = "infra.casuconsulto.click";
export const PREVIEW_HOST = "infra.preview.casuconsulto.click";
export const CLOUDZY_IP = "172.86.85.253";

/** pure criterion evaluation over facts. statuses pass|warn|block. */
export function evaluateCanonical(facts = {}) {
  const items = [];
  const add = (id, status, detail) => items.push({ id, status, detail });
  const h = facts.previewHealth || {};
  add("live-panel-data",
    h.live && h.cloudzy?.live ? "pass" : "block",
    h.live
      ? `preview healthz live ec2 structure=${h.structure_count} cloudzy live=${!!h.cloudzy?.live} structure=${h.cloudzy?.structure_count} fetched=${h.live_server_fetched_at}`
      : "preview healthz not live (ec2 bundle unreachable); fix server casu first");
  add("preview-proof",
    facts.previewToken && h.ok ? "pass" : "block",
    facts.previewToken
      ? `preview deploy token observed live ${facts.previewToken}, health ok=${!!h.ok}`
      : "no preview deploy token observed; casu deploy infra preview first");
  const a = facts.auth || {};
  add("auth-unified",
    a.configured && a.privateUnauthStatus === 401
      && a.loginRedirectHost === "auth.casuconsulto.click"
      && a.passkeyEndpointStatus === 410 ? "pass" : "block",
    a.configured
      ? `unified auth client=${a.clientId} private unauth=${a.privateUnauthStatus} login redirect host=${a.loginRedirectHost} passkey endpoint=${a.passkeyEndpointStatus}; oidc flow synthetic-IdP tested, oz login is device proof owed`
      : "auth not configured on preview (AUTH_CLIENT_INFRA_PREVIEW_SECRET env absent); provision via manifest env_files, redeploy preview, re-check");
  add("rollback",
    facts.rollbackProof ? "pass" : "block",
    facts.rollbackProof
      ? `rollback declared + proven: ${facts.rollbackProof}`
      : "no deploy-rollback audit record; casu deploy rollback infra preview proof first");
  const t = facts.tests || {};
  add("tests-docs",
    t.ran && t.fail === 0 && facts.docs?.index && !facts.docs?.stale ? "pass" : "block",
    `tests ran=${!!t.ran} pass=${t.pass ?? "?"} fail=${t.fail ?? "?"} index=${!!facts.docs?.index} docs stale=${!!facts.docs?.stale}`);
  const rd = facts.registryDoctor || {};
  add("registry-doctor-source",
    rd.live ? "pass"
      : facts.snapshotAgeSeconds != null && facts.snapshotAgeSeconds < 7 * 86400 ? "warn" : "block",
    rd.live
      ? `registry/doctor live: vm-computed ${rd.generated_at} age ${rd.age_seconds}s fetched at request time from server casu; kb/problems/migration build snapshot labeled`
      : `▲ registry/doctor live source stale/unavailable (${rd.error || "stale"}, generated ${rd.generated_at ?? "unknown"} age ${rd.age_seconds ?? "unknown"}s); panel shows build snapshot age ${facts.snapshotAgeSeconds ?? "unknown"}s labeled stale fallback, never current; fix casu publish-doctor hourly cron`);
  add("embed-metadata",
    !(facts.infraFlags || []).some((k) => k.startsWith("embed-")) ? "pass" : "block",
    (facts.infraFlags || []).some((k) => k.startsWith("embed-"))
      ? "infra og/embed metadata missing/invalid; casu explain embed, fix panel metadata/assets, redeploy preview"
      : "infra og/twitter/favicon/theme/manifest metadata + assets pass doctor embed gate");
  add("missing-plugin",
    !(facts.infraFlags || []).includes("missing-plugin") ? "pass" : "block",
    `infra doctor flags: ${(facts.infraFlags || []).join(",") || "clear"}`);
  add("dev-dns",
    facts.devDns ? "pass" : "warn",
    facts.devDns
      ? "*.dev resolves; dev route public proof possible"
      : "*.dev dns wildcard absent (porkbun browser task owed); dev proof box-local labeled, canonical unaffected");
  const load = h.cloudzy?.load_per_core;
  add("cloudzy-load",
    load != null && load < 2 && !(h.cloudzy?.units_failed || []).length ? "pass" : "warn",
    `cloudzy load/core=${load ?? "unknown"} units_failed=${JSON.stringify(h.cloudzy?.units_failed ?? null)}; watch trigger per casu cloudzy, canonical instance is one small python service beside preview`);
  add("canonical-dns",
    facts.canonicalDns === CLOUDZY_IP ? "pass" : "block",
    facts.canonicalDns
      ? `${CANONICAL_HOST} -> ${facts.canonicalDns}`
      : `${CANONICAL_HOST} has no dns record (porkbun A ${CANONICAL_HOST.split(".")[0]} -> ${CLOUDZY_IP} via saved-login browser task; tacitus job, oz only if verification code demanded)`);
  add("canonical-service-manifest",
    facts.serviceManifest ? "pass" : "block",
    facts.serviceManifest
      ? "registry infra service channel spec present (unit/caddy canonical/auth env/token verify); deploy via driver service channel after dns"
      : "registry infra lacks service channel spec; add manifest first, never hand-copy canonical");
  add("switch-state",
    facts.switchMode === "prod" ? "pass" : "warn",
    `budget switch infra mode=${facts.switchMode || "unknown"} (preview at birth, canonical reserved); flip sequence: dns -> driver service deploy (--force-target named, switch still preview) -> canonical token/health/auth verify -> switch.py flip infra prod --reason "<oz criterion proof>" -> re-verify; failure = switch back preview + rollback`);
  add("oz-idp-login",
    a.loginRedirectHost === "auth.casuconsulto.click" ? "pass" : "warn",
    a.loginRedirectHost === "auth.casuconsulto.click"
      ? "preview /login redirects to the IdP; oz login through it is the device proof"
      : "preview /login does not redirect to auth.casuconsulto.click yet");
  const blockers = items.filter((i) => i.status === "block");
  const warnings = items.filter((i) => i.status === "warn");
  return {
    criterion: "oz: flip whenever fully functional and working as supposed (2026-12-19)",
    host: CANONICAL_HOST, preview_host: PREVIEW_HOST,
    items, blockers: blockers.map((i) => i.id), warnings: warnings.map((i) => i.id),
    flip_ready: blockers.length === 0,
    verdict: blockers.length === 0
      ? "flip ready: dns + service deploy + token/health verify canonical, oz informed"
      : `not flip-ready: blockers ${blockers.map((i) => i.id).join(", ")}; canonical untouched, no fake flip`,
  };
}

async function fetchJson(url, opts = {}, fetchImpl) {
  try {
    const r = await (fetchImpl || fetch)(url, {
      ...opts, signal: AbortSignal.timeout(10000),
      headers: { "cache-control": "no-cache", ...(opts.headers || {}) },
    });
    let body = null;
    try { body = await r.json(); } catch { /* status still counts */ }
    return { status: r.status, body };
  } catch (e) {
    return { status: null, body: null, error: String(e.cause?.code || e.message || e) };
  }
}

/** dns A lookup via dns-over-https (vm dig @1.1.1.1 is blocked). */
export async function dnsA(name, fetchImpl) {
  const r = await fetchJson(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=A`,
    { headers: { accept: "application/dns-json" } }, fetchImpl);
  const answer = (r.body?.Answer || []).find((x) => x.type === 1);
  return answer?.data || null;
}

/** gather live facts for the criterion. read-only. */
export async function gatherCanonical(opts = {}) {
  const registry = opts.registry || loadRegistry(opts.registryPath);
  const entry = registry.projects.infra || {};
  const preview = `https://${PREVIEW_HOST}`;
  const [health, tokenRes, authRes, priv, loginRedirect, passkeyEndpoint, canonicalDns, devDns] =
    await Promise.all([
      fetchJson(`${preview}/healthz`, {}, opts.fetchImpl),
      (async () => {
        try {
          const r = await (opts.fetchImpl || fetch)(`${preview}/.deploy-token`,
            { signal: AbortSignal.timeout(10000) });
          const text = await r.text();
          return /token=(\S+)/.exec(text)?.[1] || null;
        } catch { return null; }
      })(),
      fetchJson(`${preview}/api/auth`, {}, opts.fetchImpl),
      fetchJson(`${preview}/api/private.json`, {}, opts.fetchImpl),
      (async () => {
        try {
          const r = await (opts.fetchImpl || fetch)(`${preview}/login`,
            { redirect: "manual", signal: AbortSignal.timeout(10000) });
          const loc = r.headers.get("location") || "";
          return { status: r.status,
            host: loc ? new URL(loc).hostname : null };
        } catch { return { status: null, host: null }; }
      })(),
      fetchJson(`${preview}/api/auth/passkey`,
        { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "login-options" }) }, opts.fetchImpl),
      dnsA(CANONICAL_HOST, opts.fetchImpl),
      dnsA("infra.dev.casuconsulto.click", opts.fetchImpl),
    ]);
  const doc = doctor(registry, opts.doctorOpts || {});
  const infra = doc.items.find((i) => i.name === "infra");
  let rollbackProof = null;
  if (existsSync(opts.auditLog || AUDIT_LOG)) {
    for (const line of readFileSync(opts.auditLog || AUDIT_LOG, "utf8").split("\n").filter(Boolean)) {
      try {
        const e = JSON.parse(line);
        if (e.verb === "deploy-rollback" && e.ok) {
          rollbackProof = `${e.ts} ${e.previous_token} -> ${e.deploy_token}`;
        }
      } catch { /* malformed counted elsewhere */ }
    }
  }
  return {
    previewHealth: health.body || {},
    previewToken: tokenRes,
    auth: {
      configured: !!authRes.body?.auth?.configured,
      clientId: authRes.body?.auth?.client_id ?? null,
      privateUnauthStatus: priv.status,
      loginRedirectHost: loginRedirect.host,
      passkeyEndpointStatus: passkeyEndpoint.status,
    },
    rollbackProof,
    tests: opts.tests || { ran: false, pass: 0, fail: 0 },
    docs: docsState(entry.source_dir),
    snapshotAgeSeconds: health.body?.snapshot_age_seconds ?? null,
    registryDoctor: health.body?.registry_doctor || null,
    infraFlags: (infra?.flags || []).map((f) => f.kind),
    devDns, canonicalDns,
    serviceManifest: !!serviceOf("infra", entry, "prod"),
    switchMode: opts.switchMode ?? (() => {
      try {
        const out = execFileSync("python3",
          [join(homedir(), "workspace/deploy-budget/driver/switch.py"), "status", "infra"],
          { encoding: "utf8", timeout: 20000 });
        return JSON.parse(out)?.switch?.mode || null;
      } catch { return null; }
    })(),
  };
}

/** gather + evaluate. tests fact injected by caller (counts read). */
export async function canonicalCheck(opts = {}) {
  const facts = await gatherCanonical(opts);
  return { ...evaluateCanonical(facts), facts };
}
