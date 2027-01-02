#!/usr/bin/env node
/**
 * casu delegate model v1 (oz go 2026-12-21 04:14 cst).
 * spec: docs/delegate-model-spec.md. one file, no deps, runs both
 * sides: on the delegate host (cloudzy, ec2) as `report`, on the vm as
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

/** https urls a spot check may treat as declared-live for one
 * component-environment: verify/health urls the environment itself
 * declares. host alone is NOT proof of a live host — manual entries
 * may carry a nominal host with no caddy vhost (2026-12-21). pure. */
export function spotUrlsForEnv(env) {
  const urls = [...(env?.verify_urls || []),
    ...(env?.service?.verify_urls || []), ...(env?.service?.health_urls || [])];
  return [...new Set(urls.filter((u) => /^https:\/\//.test(u)))];
}

/** resident prod only is spot-checkable https state: dev/preview
 * and on-demand tenants rest idle-evicted by design, so their urls
 * being down is resting, not a mismatch (2027-01-01: spot sample
 * was 4/5 dev/preview on-demand). entries with no declared
 * environment/tenancy are legacy reports, judged as before. pure. */
export function isResidentSpotEntry(e) {
  if (e?.environment && e.environment !== "prod") return false;
  if (e?.tenancy && e.tenancy !== "resident") return false;
  return true;
}

/** spot sample: first declared url per resident prod entry,
 * spread across entries. pure. */
export function spotSampleUrls(entries, limit = 5) {
  const urls = [];
  for (const e of entries || []) {
    if (!isResidentSpotEntry(e)) continue;
    if (e.spot_urls?.length) urls.push(e.spot_urls[0]);
    else if (e.host && e.mode !== "manual") urls.push(`https://${e.host}/`);
    if (urls.length >= limit) break;
  }
  return [...new Set(urls)];
}

/** unit name a service spec declares: unit field, else unit_file,
 * else first *.service in sync_sets. registry-declared only, never
 * guessed from project name (blog-api -> blog, casu-api -> casu;
 * ec2 specs mostly carry unit_file, not unit — 2026-12-21). pure. */
export function unitForSpec(spec) {
  if (!spec) return null;
  if (typeof spec.unit === "string") return spec.unit;
  if (spec.unit?.name) return spec.unit.name;
  const base = (p) => p.split("/").pop().replace(/\.service$/, "");
  if (spec.unit_file?.endsWith(".service")) return base(spec.unit_file);
  for (const set of spec.sync_sets || [])
    for (const src of set.src || [])
      if (src.endsWith(".service")) return base(src);
  return null;
}

/** desired manifest for a host from registry v2: one entry per
 * component-environment placed on that host, addressed
 * project/component@environment. placement.host decides, never
 * environment (environments are logical separation on one host).
 * vacuous entries (no unit, no dir expected) are not desired state.
 * pure. */
export function desiredForHost(registry, host = "ec2") {
  const entries = [];
  for (const [name, p] of Object.entries(registry.projects || {})) {
    if (p.retired) continue; // retired keep rollback trees, not desired
    for (const comp of p.components || [])
      for (const [environment, env] of Object.entries(comp.environments || {})) {
        const placement = env.placement || {};
        if (placement.host !== host) continue;
        const id = `${name}/${comp.name}@${environment}`;
        // shared-services tenants live inside their host unit;
        // socket-activated tenants are idle-dead by design, so the
        // socket is the desired-active unit. registry-declared only.
        const unit = placement.host_unit
          || (placement.socket ? `${placement.socket}.socket` : null)
          || placement.unit || unitForSpec(env.service) || null;
        const remoteDir = placement.dir || env.service?.remote_dir || null;
        if (!unit && !remoteDir) continue;
        let expectedInactive = null;
        const ei = env.expected_inactive;
        if (ei && (ei.host === host || ei.host === "*")) {
          if (!ei.reason || !ei.until || Number.isNaN(Date.parse(ei.until)))
            throw new Error(`expected_inactive for ${id} needs reason + parseable until`);
          expectedInactive = { reason: ei.reason, until: ei.until };
        }
        entries.push({ id, project: name, component: comp.name, environment,
          unit, remote_dir: remoteDir, host: env.host || null,
          mode: env.mode || null, tenancy: env.tenancy || null,
          pool: placement.pool || null,
          ...(expectedInactive ? { expected_inactive: expectedInactive } : {}),
          // spot_urls are declared-live resident urls only: dev/
          // preview/on-demand rest by design, never spot https.
          // filtering here (vm-side) holds even when the host's
          // delegate.mjs copy is older than this code.
          spot_urls: isResidentSpotEntry({ environment, tenancy: env.tenancy })
            ? spotUrlsForEnv(env) : [] });
      }
  }
  entries.sort((a, b) => a.id.localeCompare(b.id));
  const manifest = { schema: "casu.delegate.desired", version: 2, host, entries };
  return { ...manifest, desired_hash: evidenceHash(manifest) };
}

/* ---- delegate-side collectors (run on host) ---- */
export function collectDisk(mount = "/") {
  const s = statfsSync(mount);
  const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
  return { mount, total_bytes: total, free_bytes: free,
    used_bytes: total - s.bfree * s.bsize,
    free_percent: Math.round((free / total) * 100) };
}
export function parseUnits(text) {
  const running = [], failed = [];
  for (const line of text.split("\n")) {
    const m = line.trim().match(/^(\S+\.(?:service|socket))\s+\S+\s+(\S+)\s+(\S+)/);
    if (!m) continue;
    // services keep bare names; sockets keep suffix (desired units
    // name them that way, service/socket name collision is real)
    const name = m[1].replace(/\.service$/, "");
    if (m[2] === "active") running.push(name);
    if (m[2] === "failed") failed.push(name);
  }
  return { running: running.sort(), failed: failed.sort(),
    running_count: running.length, failed_count: failed.length };
}
export function collectServices(runner = execFileSync) {
  const out = runner("systemctl",
    ["list-units", "--type=service,socket", "--all", "--no-legend", "--plain"],
    { encoding: "utf8", timeout: 30000 });
  return parseUnits(out);
}
export function collectApplied(desired, { exists = existsSync,
    read = readFileSync, runner = execFileSync, services = null } = {}) {
  const running = new Set(services?.running || []);
  const entries = desired.entries.map((e) => {
    const dirExists = e.remote_dir ? exists(e.remote_dir) : null;
    let tokenHash = null;
    if (e.remote_dir && exists(join(e.remote_dir, ".deploy-token"))) {
      try { tokenHash = sha256(read(join(e.remote_dir, ".deploy-token"), "utf8").trim()).slice(0, 16); }
      catch { tokenHash = null; }
    }
    let unitActive = null;
    if (e.unit) {
      if (services) unitActive = running.has(e.unit);
      else try { unitActive = runner("systemctl", ["is-active", e.unit],
        { encoding: "utf8", timeout: 10000 }).trim() === "active"; }
      catch { unitActive = false; }
    }
    return { id: e.id, project: e.project, component: e.component,
      environment: e.environment, tenancy: e.tenancy || null,
      remote_dir: e.remote_dir,
      dir_exists: dirExists, deploy_token_hash: tokenHash, unit: e.unit,
      unit_active: unitActive, host: e.host || null,
      mode: e.mode || null, spot_urls: e.spot_urls || [] };
  });
  const desiredUnits = new Set(desired.entries.map((e) => e.unit).filter(Boolean));
  const systemUnit = /^(systemd-|cloud-|snapd|snap\.|apparmor|apport|acpid|chrony|cron|dbus|getty@|serial-getty@|irqbalance|keyboard-setup|console-setup|finalrd|fwupd|kmod-|ldconfig|lvm2-|ModemManager|multipathd|networkd-dispatcher|plymouth|polkit|qemu-|rsyslog|setvtrgb|ssh|sysstat|tailscaled|udisks2|ufw|unattended-|user@|user-runtime-dir@|blk-availability|dev-infra)/;
  const extraUnits = [...running].filter((u) => !u.endsWith(".socket")
    && !desiredUnits.has(u) && !systemUnit.test(u)).sort();
  return { entries, extra_units: extraUnits, extra_units_count: extraUnits.length };
}

/** build + redact + sign a report. collectors injectable for tests. */
export function buildReport({ delegateId, host, desired, privatePem,
    disk, services, applied, now = new Date() }) {
  const counter = { removed: 0 };
  const mk = (type, data) => { const d = redact(data, counter);
    return { type, collected_at: now.toISOString(), data: d, evidence_hash: evidenceHash(d) }; };
  const unsigned = { schema: SCHEMA, version: VERSION, delegate_id: delegateId,
    host, generated_at: now.toISOString(), desired_hash: desired.desired_hash,
    sections: [mk("disk.v1", disk), mk("services.v1", services),
      mk("applied_registry.v1", applied)],
    redaction: { policy: REDACTION_POLICY, fields_removed: counter.removed } };
  return signReport(unsigned, privatePem);
}

/** flag kinds that are information, never divergence/hard:
 * running units outside desired, resolved baseline debt,
 * expected-inactive absence, on-demand tenants resting. every
 * consumer (doctor ok, human glyph, maintenance detail) judges
 * against this one list. */
export const INFORMATIONAL_FLAG_KINDS = ["delegate-extra",
  "delegate-divergence-resolved", "delegate-expected-inactive",
  "delegate-on-demand-resting"];

/* ---- core-side doctor ---- */
/** desired-vs-applied divergence + stale/no-report/bad-signature flags. pure. */
export function delegateDoctor({ desired, report, publicPem = null,
    now = new Date(), spot = null, baseline = null }) {
  const flags = [];
  const add = (kind, detail, extra = {}) => flags.push({ kind, detail, ...extra });
  if (!report) {
    add("delegate-no-report", "no report ingested for this delegate");
    return { ok: false, flags, counts: { "delegate-no-report": 1 } };
  }
  const v = validateReport(report);
  if (!v.ok) add("delegate-invalid-report", v.errors.join("; "));
  if (publicPem) {
    const s = verifyReport(report, publicPem);
    if (!s.ok) add("delegate-bad-signature", s.error);
  }
  const ageS = Math.round((now - Date.parse(report.generated_at)) / 1000);
  if (ageS > STALE_AFTER_S)
    add("delegate-stale", `report age ${ageS}s > ${STALE_AFTER_S}s (2x interval)`, { age_seconds: ageS });
  if (desired && report.desired_hash !== desired.desired_hash)
    add("delegate-desired-stale", "delegate checked against older desired manifest");
  const sec = Object.fromEntries((report.sections || []).map((s) => [s.type, s.data]));
  const disk = sec["disk.v1"];
  if (disk && disk.free_percent < DISK_FREE_FLOOR_PERCENT)
    add("delegate-disk-low", `disk free ${disk.free_percent}% < ${DISK_FREE_FLOOR_PERCENT}% floor`);
  const applied = sec["applied_registry.v1"];
  const divergence = [];
  const expectedInactive = [];
  const resting = [];
  if (applied && desired) {
    const byId = new Map(applied.entries.map((e) => [e.id, e]));
    for (const d of desired.entries) {
      const a = byId.get(d.id);
      if (!a) { divergence.push({ id: d.id, issue: "missing-from-report" }); continue; }
      const absent = (d.remote_dir && a.dir_exists === false)
        || (d.unit && a.unit_active === false);
      // expected-inactive: absence is desired state until expiry;
      // informational flag, never divergence. expired = divergence
      // again, named so the declaration gets reconciled, not renewed
      // by silence.
      if (absent && d.expected_inactive
          && now <= new Date(`${d.expected_inactive.until}T23:59:59.999Z`)) {
        expectedInactive.push({ id: d.id, ...d.expected_inactive });
        continue;
      }
      // on-demand tenants (preview/dev) rest idle-evicted by
      // design: absent dir / inactive non-socket unit is resting,
      // not divergence. a socket unit inactive is divergence:
      // the socket is the wake path and must stay up.
      if (d.remote_dir && a.dir_exists === false) {
        if (d.tenancy === "on-demand") resting.push({ id: d.id, issue: "dir-not-materialized" });
        else divergence.push({ id: d.id, issue: "dir-missing", remote_dir: d.remote_dir,
          ...(d.expected_inactive ? { expected_inactive_expired: d.expected_inactive.until } : {}) });
      }
      if (d.unit && a.unit_active === false) {
        if (d.tenancy === "on-demand" && !d.unit.endsWith(".socket"))
          resting.push({ id: d.id, issue: "unit-resting", unit: d.unit });
        else divergence.push({ id: d.id, issue: "unit-inactive", unit: d.unit,
          ...(d.expected_inactive ? { expected_inactive_expired: d.expected_inactive.until } : {}) });
      }
    }
    for (const a of applied.entries)
      if (!desired.entries.some((d) => d.id === a.id))
        divergence.push({ id: a.id, issue: "extra-in-report" });
  }
  // divergence baseline slice 2: with a baseline, ok means no new
  // and no expired; acknowledged are a count, resolved named once
  // (informational), new/expired named in full. baseline=null is the
  // old full-list form (--full-divergence, one-week escape hatch).
  const diff = baseline != null ? classifyDivergences({
    host: desired?.host || report.host, observed: divergence, baseline, now }) : null;
  if (diff) {
    if (diff.errors.length)
      add("delegate-baseline-invalid", diff.errors.join("; "), { errors: diff.errors });
    if (diff.new.length)
      add("delegate-divergence-new",
        `${diff.new.length} new divergence(s): ${diff.new.map((d) => d.id).join(", ")}`,
        { divergence: diff.new });
    if (diff.expired.length)
      add("delegate-divergence-expired",
        `${diff.expired.length} expired baseline divergence(s): ${diff.expired.map((d) => d.id).join(", ")}`,
        { divergence: diff.expired });
    if (diff.resolved.length)
      add("delegate-divergence-resolved",
        `${diff.resolved.length} resolved: ${diff.resolved.map((d) => d.id).join(", ")}`,
        { divergence: diff.resolved });
  } else if (divergence.length)
    add("delegate-divergence",
      `${divergence.length} desired-vs-applied divergences`, { divergence });
  if (resting.length)
    add("delegate-on-demand-resting",
      `${resting.length} on-demand tenant(s) resting (informational): ${resting.map((e) => e.id).join(", ")}`,
      { resting });
  if (expectedInactive.length)
    add("delegate-expected-inactive",
      `${expectedInactive.length} expected-inactive (informational): ${expectedInactive.map((e) => `${e.id} until ${e.until}`).join(", ")}`,
      { expected_inactive: expectedInactive });
  if (applied?.extra_units_count)
    add("delegate-extra",
      `${applied.extra_units_count} running units not in desired (informational)`,
      { extra_units: applied.extra_units });
  if (spot && !spot.ok)
    add("delegate-spot-mismatch", spot.mismatches.map((m) => m.detail).join("; "),
      { mismatches: spot.mismatches });
  const counts = {};
  for (const f of flags) counts[f.kind] = (counts[f.kind] || 0) + 1;
  const hard = flags.filter((f) =>
    !INFORMATIONAL_FLAG_KINDS.includes(f.kind));
  return { ok: hard.length === 0, delegate_id: report.delegate_id,
    generated_at: report.generated_at, age_seconds: ageS,
    disk_free_percent: disk?.free_percent ?? null,
    applied_entries: applied?.entries.length ?? null,
    divergence_count: divergence.length, flags, counts,
    ...(diff ? { divergence_diff: diff } : {}) };
}

/* ---- divergence baseline (spec divergence-baseline, slice 1) ----
 * known divergences are acknowledged debt recorded once in
 * snapshots/delegate-divergence-baseline.json; ingest classifies
 * observed-vs-baseline so only change is signal. slice 2: ok = no new and no expired;
 * acknowledged counted, resolved named once, new/expired full
 * volume. --full-divergence keeps the old full-list form. */
export const BASELINE_MAX_DAYS = 45;
export const baselineId = (host, entry, kind) => `${host}/${entry}/${kind}`;
/** date-only expiry is valid through that day (utc); iso instants as-is. */
const expiryInstant = (expiry) => /^\d{4}-\d{2}-\d{2}$/.test(expiry || "")
  ? Date.parse(`${expiry}T23:59:59.999Z`) : Date.parse(expiry);

/** baseline entry validation. reason and expiry are mandatory —
 * no entry without both, no span over BASELINE_MAX_DAYS. pure. */
export function validateBaseline(entries) {
  const errors = [];
  if (!Array.isArray(entries)) return { ok: false, errors: ["baseline entries must be an array"] };
  const seen = new Set();
  for (const e of entries) {
    const id = baselineId(e?.host, e?.entry, e?.kind);
    for (const f of ["host", "entry", "kind", "reason", "owner"])
      if (!e?.[f] || typeof e[f] !== "string" || !e[f].trim())
        errors.push(`${id}: ${f} required`);
    const recorded = Date.parse(e?.recorded || "");
    if (Number.isNaN(recorded)) errors.push(`${id}: recorded must be a date`);
    if (!e?.expiry || Number.isNaN(expiryInstant(e.expiry)))
      errors.push(`${id}: expiry required (date)`);
    else if (!Number.isNaN(recorded)) {
      const spanDays = (expiryInstant(e.expiry) - recorded) / 86400000;
      if (spanDays <= 0) errors.push(`${id}: expiry must be after recorded`);
      if (spanDays > BASELINE_MAX_DAYS + 1)
        errors.push(`${id}: expiry span ${Math.floor(spanDays)}d > max ${BASELINE_MAX_DAYS}d`);
    }
    if (seen.has(id)) errors.push(`${id}: duplicate baseline entry`);
    seen.add(id);
  }
  return { ok: errors.length === 0, errors };
}

/** classify observed divergences against the baseline for one host.
 * pure in (observed, baseline, now): new (observed, unrecorded),
 * resolved (recorded, no longer observed), acknowledged (both,
 * unexpired — count only, never listed), expired (both, past
 * expiry — full volume again). ok = no new and no expired. an
 * invalid baseline acknowledges nothing (fail closed). */
export function classifyDivergences({ host, observed = [], baseline = [], now = new Date() }) {
  const mine = (baseline || []).filter((e) => e?.host === host);
  const v = validateBaseline(mine);
  const obs = observed.map((d) => ({ id: baselineId(host, d.id, d.issue),
    host, entry: d.id, kind: d.issue }));
  if (!v.ok)
    return { ok: false, host, errors: v.errors, new: obs, resolved: [],
      expired: [], acknowledged_count: 0,
      counts: { new: obs.length, resolved: 0, expired: 0, acknowledged: 0 } };
  const byId = new Map(mine.map((e) => [baselineId(e.host, e.entry, e.kind), e]));
  const obsIds = new Set(obs.map((o) => o.id));
  const fresh = [], expired = [];
  let acknowledged = 0;
  for (const o of obs) {
    const b = byId.get(o.id);
    if (!b) fresh.push(o);
    else if (now > expiryInstant(b.expiry)) expired.push({ id: o.id, ...b });
    else acknowledged++;
  }
  const resolved = mine.filter((e) => !obsIds.has(baselineId(e.host, e.entry, e.kind)))
    .map((e) => ({ id: baselineId(e.host, e.entry, e.kind), ...e }));
  return { ok: fresh.length === 0 && expired.length === 0, host, errors: [],
    new: fresh, resolved, expired, acknowledged_count: acknowledged,
    counts: { new: fresh.length, resolved: resolved.length,
      expired: expired.length, acknowledged } };
}

/** baseline entries from the versioned record; missing file = empty. */
export function loadBaseline(file = join(dirname(fileURLToPath(import.meta.url)),
    "..", "snapshots/delegate-divergence-baseline.json")) {
  if (!existsSync(file)) return [];
  const doc = JSON.parse(readFileSync(file, "utf8"));
  return Array.isArray(doc) ? doc : doc.entries || [];
}

/** compare independent spot measurements against report claims. pure. */
export function compareSpot(report, spot) {
  const mismatches = [];
  const sec = Object.fromEntries((report.sections || []).map((s) => [s.type, s.data]));
  if (spot.disk_free_bytes != null && sec["disk.v1"]) {
    const claimed = sec["disk.v1"].free_bytes;
    const drift = Math.abs(spot.disk_free_bytes - claimed);
    if (drift > Math.max(claimed * 0.05, 256 * 1024 * 1024))
      mismatches.push({ check: "disk", detail:
        `disk free claimed ${claimed} spot ${spot.disk_free_bytes}` });
  }
  const applied = sec["applied_registry.v1"];
  for (const [unit, active] of Object.entries(spot.units || {})) {
    const e = applied?.entries.find((x) => x.unit === unit);
    if (e && e.unit_active !== active)
      mismatches.push({ check: "unit", detail:
        `unit ${unit} claimed active=${e.unit_active} spot=${active}` });
  }
  for (const [host, status] of Object.entries(spot.https || {}))
    if (!(status >= 200 && status < 500))
      mismatches.push({ check: "https", detail: `https ${host} status ${status}` });
  return { ok: mismatches.length === 0, mismatches,
    checked: { disk: spot.disk_free_bytes != null,
      units: Object.keys(spot.units || {}).length,
      https: Object.keys(spot.https || {}).length } };
}

/* ---- cli ---- */
/** delegate hosts: second host = new config only, same shape.
 * ec2 added 2026-12-21 (oz go): ubuntu, aws pem, home-dir delegate. */
export const DELEGATE_HOSTS = {
  cloudzy: { target: "tacitus@cloud.casuconsulto.click",
    identity: "/home/hatch/.ssh/id_ed25519",
    remoteDir: "/srv/projects/casu-delegate" },
  ec2: { target: "ubuntu@44.217.154.1",
    identity: "/home/hatch/.ssh/bouncer-aws.pem",
    remoteDir: "/home/ubuntu/casu-delegate" },
};
function sshRun(host, cmd, input = null) {
  const h = DELEGATE_HOSTS[host];
  if (!h) throw new Error(`unknown delegate host ${host}`);
  return execFileSync("ssh", ["-i", h.identity, "-o", "IdentitiesOnly=yes",
    "-o", "UserKnownHostsFile=/home/hatch/.ssh/known_hosts",
    "-o", "StrictHostKeyChecking=accept-new", "-o", "ProxyCommand=none",
    "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", h.target, cmd],
    { encoding: "utf8", timeout: 60000, ...(input != null ? { input } : {}) });
}
async function spotCheck(report, host = "cloudzy") {
  const sec = Object.fromEntries(report.sections.map((s) => [s.type, s.data]));
  const units = (sec["applied_registry.v1"]?.entries || [])
    .filter((e) => e.unit && isResidentSpotEntry(e))
    .slice(0, 5).map((e) => e.unit);
  const out = sshRun(host,
    `df -B1 --output=avail / | tail -1; for u in ${units.join(" ")}; do echo "$u $(systemctl is-active $u 2>/dev/null || true)"; done`);
  const lines = out.trim().split("\n");
  const spot = { disk_free_bytes: Number(lines[0].trim()), units: {}, https: {} };
  for (const l of lines.slice(1)) { const [u, s] = l.trim().split(/\s+/);
    if (u) spot.units[u] = s === "active"; }
  for (const u of spotSampleUrls(sec["applied_registry.v1"]?.entries || [])) {
    // one retry: a single transient fetch failure (proxy blip) is not
    // a dead host — agent.casuconsulto.click spot-0'd 2026-12-21 while
    // curl GET+HEAD were 200 seconds later.
    for (let attempt = 0; attempt < 2; attempt++) {
      // GET, not HEAD: tenant handlers may 501 HEAD while serving
      // GET fine (affect/health 2026-12-28: HEAD 501, GET 200)
      try { const r = await fetch(u,
        { method: "GET", signal: AbortSignal.timeout(8000), redirect: "manual" });
        spot.https[u] = r.status; await r.body?.cancel(); break; }
      catch { spot.https[u] = 0; }
    }
  }
  return { ...compareSpot(report, spot), spot };
}

export const DELEGATE_USAGE =
  "casu delegate list [--no-probe] [--timeout-ms n] | [status|doctor|ingest] [cloudzy|ec2|both] [--spot] [--no-refresh] [--registry f] [--json]";
const wholePercent = (n) => n == null || Number.isNaN(n) ? null : Math.round(n);

/** cached latest report for a host, or null. */
export function loadCachedReport(host, cacheDir = join(homedir(), ".cache/casu/delegate")) {
  const f = join(cacheDir, host, "latest.json");
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
}
export function pinnedKey(host, pinFile = join(dirname(fileURLToPath(import.meta.url)),
    "..", "snapshots/delegate-keys.json")) {
  return existsSync(pinFile)
    ? JSON.parse(readFileSync(pinFile, "utf8"))[host] || null : null;
}

/** ingest one host: push current desired + delegate re-observes now
 * (timer still reports hourly if vm/cron down), fetch + cache report.
 * refresh=false fetches the standing report only. run injectable. */
export function ingestReport(host, { desired, refresh = true,
    cacheDir = join(homedir(), ".cache/casu/delegate"), run = sshRun } = {}) {
  const dir = DELEGATE_HOSTS[host]?.remoteDir;
  let report = null, fetchError = null, refreshError = null;
  if (refresh) {
    try {
      report = JSON.parse(run(host,
        `cat > ${dir}/desired.json.tmp && mv ${dir}/desired.json.tmp ${dir}/desired.json` +
        ` && /usr/bin/node ${dir}/delegate.mjs report --delegate ${host} --host ${host}` +
        ` --desired ${dir}/desired.json --key ${dir}/delegate-key.pem` +
        ` --out ${dir}/report.json >/dev/null && cat ${dir}/report.json`,
        JSON.stringify(desired, null, 2) + "\n"));
    } catch (e) { refreshError = String(e.stderr || e.message || e).slice(0, 300); }
  }
  if (!report) {
    try { report = JSON.parse(run(host, `cat ${dir}/report.json`)); }
    catch (e) { fetchError = String(e.stderr || e.message || e).slice(0, 300); }
  }
  if (report) {
    const cache = join(cacheDir, host);
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, "latest.json"), JSON.stringify(report, null, 2) + "\n");
    writeFileSync(join(cache, `report-${report.generated_at.replace(/[:]/g, "")}.json`),
      JSON.stringify(report, null, 2) + "\n");
  }
  return { report, fetch_error: fetchError, refresh_error: refreshError };
}

/** casu delegate verb core. status/doctor judge the cached latest
 * report per host (hourly maintenance ingest keeps it fresh);
 * ingest refreshes over ssh first. percentages whole. deps
 * injectable for tests: registry object, cacheDir, pinFile, now,
 * ingest(host, desired), spot(report, host). */
export async function delegateCli(args = [], opts = {}) {
  const flag = (name) => { const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null; };
  const positional = args.filter((a, i) =>
    !a.startsWith("--") && args[i - 1] !== "--registry");
  const cmd = positional[0] || "status";
  const hostArg = positional[1] || "both";
  if (!["status", "doctor", "ingest"].includes(cmd) ||
      !["cloudzy", "ec2", "both"].includes(hostArg) || positional.length > 2)
    return { ok: false, error: `usage: ${DELEGATE_USAGE}` };
  const registry = opts.registry || JSON.parse(readFileSync(
    flag("--registry") || join(homedir(), "workspace/deploy-budget/registry.json"), "utf8"));
  const hosts = [];
  for (const host of hostArg === "both" ? Object.keys(DELEGATE_HOSTS) : [hostArg]) {
    const desired = desiredForHost(registry, host);
    let report, extra = {};
    if (cmd === "ingest") {
      const r = opts.ingest
        ? await opts.ingest(host, desired)
        : ingestReport(host, { desired, refresh: !args.includes("--no-refresh"),
            cacheDir: opts.cacheDir });
      report = r.report;
      if (r.fetch_error) extra.fetch_error = r.fetch_error;
      if (r.refresh_error) extra.refresh_error = r.refresh_error;
    } else report = opts.reportFor
      ? opts.reportFor(host) : loadCachedReport(host, opts.cacheDir);
    const spot = args.includes("--spot") && report
      ? await (opts.spot || spotCheck)(report, host) : null;
    const d = delegateDoctor({ desired, report,
      publicPem: pinnedKey(host, opts.pinFile)?.public_pem || null,
      now: opts.now || new Date(), spot,
      baseline: args.includes("--full-divergence") ? null
        : opts.baseline ?? loadBaseline(opts.baselineFile) });
    hosts.push({ host, ...d,
      disk_free_percent: wholePercent(d.disk_free_percent),
      desired_entries: desired.entries.length,
      divergence_percent: wholePercent(desired.entries.length
        ? (d.divergence_count / desired.entries.length) * 100 : 0),
      ...(spot ? { spot } : {}), ...extra });
  }
  return { ok: hosts.every((h) => h.ok), verb: "delegate", cmd, hosts,
    usage: DELEGATE_USAGE };
}

/** human delegate summary: one line per host, flags under doctor/ingest. */
export function formatDelegate(out) {
  if (out.error) return `casu delegate: ${out.error}`;
  const lines = [`casu delegate ${out.cmd}: ok=${out.ok} hosts=${out.hosts.length}`];
  for (const h of out.hosts) {
    lines.push(`  ${h.host}: ok=${h.ok} divergence=${h.divergence_count ?? "?"}` +
      ` (${h.divergence_percent ?? "?"}%) disk_free=${h.disk_free_percent ?? "?"}%` +
      ` applied=${h.applied_entries ?? "?"}/${h.desired_entries}` +
      ` age=${h.age_seconds ?? "?"}s generated=${h.generated_at || "none"}` +
      ` flags=${Object.entries(h.counts || {}).map(([k, n]) => `${k} x${n}`).join(",") || "none"}` +
      (h.divergence_diff ? ` diff=new:${h.divergence_diff.counts.new}` +
        ` expired:${h.divergence_diff.counts.expired}` +
        ` resolved:${h.divergence_diff.counts.resolved}` +
        ` acknowledged:${h.divergence_diff.counts.acknowledged}` : "") +
      (h.fetch_error ? ` fetch_error=${h.fetch_error}` : "") +
      (h.refresh_error ? ` refresh_error=${h.refresh_error}` : ""));
    if (out.cmd !== "status")
      for (const f of h.flags || [])
        lines.push(`    ${INFORMATIONAL_FLAG_KINDS.includes(f.kind) ? "◆" : "▲"} ${f.kind}: ${f.detail}`);
  }
  return lines.join("\n");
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
    let report = null, fetchError = null, refreshError = null;
    if (cmd === "ingest") {
      const r = ingestReport(host, { desired: loadDesired(),
        refresh: !rest.includes("--no-refresh") });
      report = r.report; fetchError = r.fetch_error; refreshError = r.refresh_error;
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
        publicPem: pin?.public_pem || null, spot,
        baseline: rest.includes("--full-divergence") ? null : loadBaseline(arg("--baseline",
          join(dirname(fileURLToPath(import.meta.url)),
            "..", "snapshots/delegate-divergence-baseline.json"))) });
      if (fetchError) out.fetch_error = fetchError;
      if (refreshError) out.refresh_error = refreshError;
      if (spot) out.spot = spot;
    }
  } else out = { error: "usage: delegate keygen|desired|report|verify|ingest|doctor|spot-check [--host cloudzy|ec2] [--registry f] [--desired f] [--key f] [--report f] [--out f] [--spot] [--no-refresh]" };
  console.log(JSON.stringify(out, null, 2));
  if (out?.ok === false || out?.error) process.exitCode = 1;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  main(process.argv.slice(2));
