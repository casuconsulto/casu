#!/usr/bin/env node
/**
 * casu delegate model v1 (oz go 2026-12-21 04:14 cst).
 * spec: docs/delegate-model-spec.md. one file, no deps, runs both
 * sides: on the delegate host (cloudzy) as `report`, on the vm as
 * desired/verify/ingest/doctor/spot-check. read-only observation;
 * delegate takes no orders in v1. mcp exposure discussion only.
 */
import { createHash, generateKeyPairSync, sign, verify, createPublicKey, createPrivateKey } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, statfsSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA = "casu.delegate.report";
export const VERSION = 1;
export const REPORT_INTERVAL_S = 3600;
export const STALE_AFTER_S = 2 * REPORT_INTERVAL_S;
export const DISK_FREE_FLOOR_PERCENT = 15;
export const REDACTION_POLICY = "delegate-redaction-v1";

/** canonical json: sorted keys recursively, stable bytes for hash/sign. */
export function canonical(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
}
export const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export const evidenceHash = (data) => sha256(canonical(data));

const SECRET_KEY = /(token|secret|password|passwd|credential|api[_-]?key|private[_-]?key|(^|_)env($|_))/i;
const SECRET_VALUE = /^(bearer\s+|sk-[a-z0-9]|ghp_|github_pat_)/i;
/** strip secret-shaped keys/values recursively. *_hash and public_key
 * survive (hashes are evidence, not secrets). returns count removed. */
export function redact(v, counter = { removed: 0 }) {
  if (Array.isArray(v)) return v.map((x) => redact(x, counter));
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (SECRET_KEY.test(k) && !/_hash$/i.test(k) && k !== "public_key") { counter.removed++; continue; }
      out[k] = redact(val, counter);
    }
    return out;
  }
  if (typeof v === "string" && SECRET_VALUE.test(v)) { counter.removed++; return "[redacted]"; }
  return v;
}

/** ed25519 keypair. private pem stays on delegate host, 0600. */
export function keygen() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = publicKey.export({ type: "spki", format: "pem" });
  return { private_pem: privateKey.export({ type: "pkcs8", format: "pem" }),
    public_pem: pub, key_id: sha256(pub).slice(0, 16) };
}
export function signReport(unsigned, privatePem) {
  const value = sign(null, Buffer.from(canonical(unsigned)),
    createPrivateKey(privatePem)).toString("base64");
  return { ...unsigned, signature: { alg: "ed25519",
    key_id: sha256(createPublicKey(createPrivateKey(privatePem))
      .export({ type: "spki", format: "pem" })).slice(0, 16), value } };
}
export function verifyReport(report, publicPem) {
  if (!report?.signature?.value || report.signature.alg !== "ed25519")
    return { ok: false, error: "missing ed25519 signature" };
  const { signature, ...unsigned } = report;
  const keyId = sha256(publicPem).slice(0, 16);
  if (signature.key_id !== keyId)
    return { ok: false, error: `key_id ${signature.key_id} != pinned ${keyId}` };
  let ok = false;
  try { ok = verify(null, Buffer.from(canonical(unsigned)),
    createPublicKey(publicPem), Buffer.from(signature.value, "base64")); }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
  return { ok, error: ok ? null : "signature does not verify" };
}

/** schema validation. typed sections, evidence hashes recomputed. */
export function validateReport(r) {
  const errors = [];
  if (r?.schema !== SCHEMA) errors.push(`schema ${r?.schema} != ${SCHEMA}`);
  if (r?.version !== VERSION) errors.push(`version ${r?.version} != ${VERSION}`);
  if (!r?.delegate_id || !r?.host) errors.push("delegate_id/host required");
  if (!r?.generated_at || Number.isNaN(Date.parse(r.generated_at)))
    errors.push("generated_at must be iso timestamp");
  if (!/^[0-9a-f]{64}$/.test(r?.desired_hash || "")) errors.push("desired_hash must be sha256 hex");
  const types = new Set();
  for (const s of r?.sections || []) {
    if (!/^[a-z_]+\.v\d+$/.test(s.type || "")) errors.push(`untyped section ${s.type}`);
    types.add(s.type);
    if (s.evidence_hash !== evidenceHash(s.data))
      errors.push(`evidence_hash mismatch ${s.type}`);
  }
  for (const t of ["disk.v1", "services.v1", "applied_registry.v1"])
    if (!types.has(t)) errors.push(`missing section ${t}`);
  return { ok: errors.length === 0, errors };
}

/** https urls a spot check may treat as declared-live for an entry:
 * verify/health urls the manifest itself declares. preview_host alone
 * is NOT proof of a live host — manual entries may carry a nominal
 * preview_host with no caddy vhost (aohell-shell/approve, 2026-12-21:
 * wildcard dns resolves, caddy closes unknown sni, curl 000 while
 * canonical + real preview origin were 200). pure. */
export function spotUrlsForEntry(p) {
  const urls = [...(p.verify_urls || []), ...(p.preview_verify_urls || [])];
  for (const spec of [p.service, p.preview_service, p.dev_service]) {
    if (!spec) continue;
    urls.push(...(spec.verify_urls || []), ...(spec.health_urls || []));
  }
  return [...new Set(urls.filter((u) => /^https:\/\//.test(u)))];
}

/** spot sample: first declared url per entry, spread across entries
 * rather than five urls from the alphabetically-first project. pure. */
export function spotSampleUrls(entries, limit = 5) {
  const urls = spotSampleUrls(sec["applied_registry.v1"]?.entries || []);
  for (const u of urls) {
    // one retry: a single transient fetch failure (proxy blip) is not
    // a dead host — agent.casuconsulto.click spot-0'd 2026-12-21 while
    // curl GET+HEAD were 200 seconds later.
    for (let attempt = 0; attempt < 2; attempt++) {
      try { const r = await fetch(u,
        { method: "HEAD", signal: AbortSignal.timeout(8000), redirect: "manual" });
        spot.https[u] = r.status; break; }
      catch { spot.https[u] = 0; }
    }
  }
  return { ...compareSpot(report, spot), spot };
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const arg = (name, dflt = null) => { const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : dflt; };
  const registryPath = arg("--registry",
    join(homedir(), "workspace/deploy-budget/registry.json"));
  const loadDesired = () => desiredForHost(
    JSON.parse(readFileSync(registryPath, "utf8")), arg("--host", "cloudzy"));
  let out;
  if (cmd === "keygen") {
    const dir = arg("--out", "."); mkdirSync(dir, { recursive: true });
    const k = keygen();
    writeFileSync(join(dir, "delegate-key.pem"), k.private_pem, { mode: 0o600 });
    chmodSync(join(dir, "delegate-key.pem"), 0o600);
    writeFileSync(join(dir, "delegate-key.pub.json"),
      JSON.stringify({ key_id: k.key_id, public_pem: k.public_pem }, null, 2) + "\n");
    out = { ok: true, key_id: k.key_id, dir };
  } else if (cmd === "desired") {
    out = loadDesired();
    if (arg("--out")) writeFileSync(arg("--out"), JSON.stringify(out, null, 2) + "\n");
  } else if (cmd === "report") {
    const desired = JSON.parse(readFileSync(arg("--desired"), "utf8"));
    const services = collectServices();
    const report = buildReport({ delegateId: arg("--delegate", "cloudzy"),
      host: arg("--host", "cloudzy"), desired,
      privatePem: readFileSync(arg("--key"), "utf8"),
      disk: collectDisk(), services,
      applied: collectApplied(desired, { services }) });
    const dest = arg("--out", "report.json");
    writeFileSync(`${dest}.tmp`, JSON.stringify(report, null, 2) + "\n");
    renameSync(`${dest}.tmp`, dest);
    out = { ok: true, generated_at: report.generated_at,
      sections: report.sections.map((s) => s.type),
      redaction: report.redaction, key_id: report.signature.key_id };
  } else if (cmd === "verify" || cmd === "doctor" || cmd === "spot-check" || cmd === "ingest") {
    const host = arg("--host", "cloudzy");
    let report = null, fetchError = null;
    if (cmd === "ingest") {
      try { report = JSON.parse(sshRun(host, `cat ${SSH[host].remoteDir}/report.json`)); }
      catch (e) { fetchError = String(e.stderr || e.message || e).slice(0, 300); }
      if (report) {
        const dir = join(homedir(), ".cache/casu/delegate", host);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "latest.json"), JSON.stringify(report, null, 2) + "\n");
        writeFileSync(join(dir, `report-${report.generated_at.replace(/[:]/g, "")}.json`),
          JSON.stringify(report, null, 2) + "\n");
      }
    } else if (arg("--report")) report = JSON.parse(readFileSync(arg("--report"), "utf8"));
    else {
      const f = join(homedir(), ".cache/casu/delegate", host, "latest.json");
      if (existsSync(f)) report = JSON.parse(readFileSync(f, "utf8"));
    }
    const pinFile = arg("--pin", join(dirname(fileURLToPath(import.meta.url)),
      "..", "snapshots/delegate-keys.json"));
    const pin = existsSync(pinFile)
      ? JSON.parse(readFileSync(pinFile, "utf8"))[host] : null;
    if (cmd === "verify") out = { validation: validateReport(report),
      signature: pin ? verifyReport(report, pin.public_pem) : { ok: false, error: "no pinned key" } };
    else if (cmd === "spot-check") out = await spotCheck(report, host);
    else {
      const spot = rest.includes("--spot") && report ? await spotCheck(report, host) : null;
      out = delegateDoctor({ desired: loadDesired(), report,
        publicPem: pin?.public_pem || null, spot });
      if (fetchError) out.fetch_error = fetchError;
      if (spot) out.spot = spot;
    }
  } else out = { error: "usage: delegate keygen|desired|report|verify|ingest|doctor|spot-check [--host cloudzy] [--registry f] [--desired f] [--key f] [--report f] [--out f] [--spot]" };
  console.log(JSON.stringify(out, null, 2));
  if (out?.ok === false || out?.error) process.exitCode = 1;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  main(process.argv.slice(2));
