/**
 * casu dns core — provider-agnostic dns record model, ensure/conflict
 * semantics, doctor, cli logic. oz 2026-12-20 22:53 cst: core must
 * not know porkbun shapes; providers are adapters implementing the
 * interface below (src/dns-porkbun.js is the first). a second
 * provider is a new adapter file + one registry entry here, no core
 * changes.
 *
 * provider interface (all async, records in core shape):
 *   { name, list(zone) -> [record], create(zone, record) -> record,
 *     edit(zone, id, record) -> record, delete(zone, id) -> {id} }
 * core record: { id?, zone, name, type, value, ttl, priority? }
 *   name = label inside zone ("" = apex, "*" = wildcard), never fqdn.
 *   type uppercase, value verbatim string, ttl seconds int.
 *
 * semantics:
 * - ensure is idempotent: exact match (name+type+value, ttl ignored
 *   unless desired ttl set and differs -> edit) is a no-op.
 * - conflict refuses: same name+type with different value is a named
 *   conflict, never silent overwrite. --force turns conflict into
 *   edit of the single existing record; multiple existing = refuse
 *   even with force (ambiguous which to edit).
 * - mutations dry-run by default at cli layer; core takes dryRun and
 *   returns the plan without calling provider writes.
 * - credentials never enter core: adapters own env names/transport.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deriveDns, dohObserve } from "./snapshots.js";

export const RECORD_TYPES = ["A", "AAAA", "CNAME", "TXT", "MX", "NS",
  "ALIAS", "SRV", "TLSA", "CAA", "HTTPS", "SVCB", "SSHFP"];
export const DEFAULT_ZONE = "casuconsulto.click";
export const DEFAULT_TTL = 600;

/** normalize a desired/existing record into core shape. throws named. */
export function normalizeRecord(input, { zone = DEFAULT_ZONE } = {}) {
  if (!input || typeof input !== "object") throw new Error("dns record: object required");
  const z = String(input.zone || zone).toLowerCase().replace(/\.$/, "");
  let name = String(input.name ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (name === z || name === "@") name = "";
  else if (name.endsWith(`.${z}`)) name = name.slice(0, -(z.length + 1));
  const type = String(input.type || "").trim().toUpperCase();
  if (!RECORD_TYPES.includes(type))
    throw new Error(`dns record: unsupported type ${JSON.stringify(input.type)} (allowed: ${RECORD_TYPES.join(" ")})`);
  const value = String(input.value ?? "").trim();
  if (!value) throw new Error("dns record: value required");
  if (name && !/^(\*|[a-z0-9_-]+)(\.[a-z0-9_-]+)*$/.test(name))
    throw new Error(`dns record: invalid name ${JSON.stringify(name)}`);
  const ttl = input.ttl == null ? DEFAULT_TTL : Number(input.ttl);
  if (!Number.isInteger(ttl) || ttl < 60)
    throw new Error(`dns record: ttl must be integer >= 60, got ${JSON.stringify(input.ttl)}`);
  const rec = { zone: z, name, type, value, ttl };
  if (input.id != null) rec.id = String(input.id);
  if (input.priority != null) {
    const p = Number(input.priority);
    if (!Number.isInteger(p) || p < 0) throw new Error("dns record: priority must be integer >= 0");
    rec.priority = p;
  }
  return rec;
}

export const fqdn = (rec) => rec.name ? `${rec.name}.${rec.zone}` : rec.zone;
const sameSlot = (a, b) => a.name === b.name && a.type === b.type;
const sameValue = (a, b) =>
  a.value.replace(/\.$/, "").toLowerCase() === b.value.replace(/\.$/, "").toLowerCase()
  // porkbun reports prio "0" for records where priority is
  // meaningless; 0 and absent are the same slot value, else
  // ensure refuses an identical record instead of no-op.
  && (a.priority || null) === (b.priority || null);

/** pure ensure plan against an existing record list. no provider. */
export function planEnsure(existing, desiredInput, { zone, force = false } = {}) {
  const desired = normalizeRecord(desiredInput, { zone });
  const slot = existing.map((r) => normalizeRecord(r, { zone: desired.zone }))
    .filter((r) => sameSlot(r, desired));
  const exact = slot.find((r) => sameValue(r, desired));
  if (exact) {
    if (desiredInput.ttl != null && exact.ttl !== desired.ttl)
      return { action: "edit", reason: "ttl-drift", desired, existing: exact };
    return { action: "none", reason: "already-present", desired, existing: exact };
  }
  if (slot.length === 0) return { action: "create", reason: "absent", desired };
  if (!force)
    return { action: "conflict", reason: "different-value-exists", desired, existing: slot,
      detail: `${fqdn(desired)} ${desired.type} exists as ${slot.map((r) => r.value).join(", ")}; desired ${desired.value}. refusing silent overwrite — re-run with --force to edit, or edit/delete explicitly.` };
  if (slot.length > 1)
    return { action: "conflict", reason: "multiple-existing", desired, existing: slot,
      detail: `${fqdn(desired)} ${desired.type} has ${slot.length} records; --force cannot pick one. edit/delete by id explicitly.` };
  return { action: "edit", reason: "force-overwrite", desired, existing: slot[0] };
}

/** ensure one record through a provider. dryRun returns plan only. */
export async function ensureRecord(provider, desiredInput,
    { zone = DEFAULT_ZONE, force = false, dryRun = false } = {}) {
  const existing = await provider.list(zone);
  const plan = planEnsure(existing, desiredInput, { zone, force });
  const out = { provider: provider.name, zone, dry_run: dryRun, ...plan };
  if (plan.action === "conflict") return { ok: false, ...out };
  if (dryRun || plan.action === "none") return { ok: true, applied: false, ...out };
  const record = plan.action === "create"
    ? await provider.create(zone, plan.desired)
    : await provider.edit(zone, plan.existing.id, plan.desired);
  return { ok: true, applied: true, record, ...out };
}

/** driver-deploy helper: ensure <host> A <target> in zone. host may
 * be fqdn or label. returns ensureRecord result; conflict = ok:false
 * with named detail, deploy should stop on it, not guess. */
export async function ensureHost(provider, host, target,
    { zone = DEFAULT_ZONE, ttl = DEFAULT_TTL, force = false, dryRun = false } = {}) {
  return ensureRecord(provider, { name: host, type: "A", value: target, ttl },
    { zone, force, dryRun });
}

/** expected records from registry (snapshots deriveDns): canonical +
 * known infra A records, wildcards excluded (covered, not records). */
export function expectedFromRegistry(projects, { zone = DEFAULT_ZONE } = {}) {
  const { records } = deriveDns(projects);
  return records.filter((r) => !r.wildcard && r.name.endsWith(zone))
    .map((r) => ({ ...normalizeRecord(
      { name: r.name, type: r.type_derived, value: r.target }, { zone }),
      provenance: r.provenance }));
}

/** external ec2 public hostname encodes its ip:
 * ec2-<a-b-c-d>.compute[-N].amazonaws.com -> a.b.c.d, else null. */
function ec2HostnameIp(host) {
  const m = /^ec2-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,3})\.compute(?:-\d+)?\.amazonaws\.com$/
    .exec(host);
  if (!m || m.slice(1).some((o) => Number(o) > 255)) return null;
  return m.slice(1).map((o) => String(Number(o))).join(".");
}

/**
 * expected A satisfied by a CNAME at the same name whose chain
 * resolves to the same ip (music CNAME cloud…, cloud A <ip> is
 * present, not missing). chain follows zone records only —
 * in-zone targets hop through their A/CNAME records, loop-safe
 * via visited labels — plus external ec2 hostnames, whose ip is
 * parsed from the name. other external targets are unresolved
 * from zone truth alone: named in targets, never claimed present.
 * returns null when no CNAME sits at the expected name; else
 * { satisfied, targets (chain hostnames), resolved (terminal
 * ips), consumed (same-name CNAME records that satisfied, for
 * extra exclusion) }. intermediate chain records are not
 * consumed: they stay extra unless they satisfy their own row.
 */
function cnameChain(zoneRecords, exp) {
  if (exp.type !== "A") return null;
  const atName = (name, type) =>
    zoneRecords.filter((r) => r.name === name && r.type === type);
  const cnames = atName(exp.name, "CNAME");
  if (!cnames.length) return null;
  const follow = (value, visited) => {
    const raw = String(value).trim().toLowerCase().replace(/\.$/, "");
    const label = raw === exp.zone ? ""
      : raw.endsWith(`.${exp.zone}`) ? raw.slice(0, -(exp.zone.length + 1))
      : !raw.includes(".") ? raw : null; // bare label = zone-relative
    const host = label == null ? raw : label ? `${label}.${exp.zone}` : exp.zone;
    const ec2 = ec2HostnameIp(host);
    if (ec2) return { targets: [host], resolved: [ec2] };
    if (label == null || visited.has(label))
      return { targets: [host], resolved: [] }; // external-unknown / loop
    const seen = new Set(visited).add(label);
    const candidates = [];
    const aValues = atName(label, "A").map((r) => r.value);
    if (aValues.length) candidates.push({ targets: [host], resolved: aValues });
    for (const next of atName(label, "CNAME")) {
      const rest = follow(next.value, seen);
      candidates.push({ targets: [host, ...rest.targets], resolved: rest.resolved });
    }
    if (!candidates.length) return { targets: [host], resolved: [] };
    return candidates.find((c) => c.resolved.includes(exp.value))
      || candidates.find((c) => c.resolved.length) || candidates[0];
  };
  const results = cnames.map((rec) => ({ rec, ...follow(rec.value, new Set([exp.name])) }));
  const satisfying = results.filter((r) => r.resolved.includes(exp.value));
  const chosen = satisfying[0]
    || results.find((r) => r.resolved.length) || results[0];
  return { satisfied: satisfying.length > 0, targets: chosen.targets,
    resolved: chosen.resolved, consumed: satisfying.map((r) => r.rec) };
}

/** doctor: expected vs provider zone truth (+ optional resolver
 * observation injected as observe(fqdn)->{a:[],cname:[]} | null).
 * provider may be null (no credentials): then checks are
 * expected-vs-resolver only and provider absence is a named check,
 * never silently ok. */
export async function dnsDoctor({ projects = {}, provider = null,
    zone = DEFAULT_ZONE, observe = null } = {}) {
  const expected = expectedFromRegistry(projects, { zone });
  const { intentional_no_record, missing_prod_host } =
    deriveDns(projects);
  const checks = [];
  checks.push({ id: "web-prod-host", ok: !missing_prod_host.length,
    detail: missing_prod_host.length
      ? `web component(s) missing prod host (onboarding debt, oz 2027-01-01 prod record at onboarding): ${missing_prod_host.map((m) => `${m.project}/${m.component}`).join(", ")}`
      : "every web component declares a prod host" });
  let live = null;
  if (provider) {
    try {
      live = (await provider.list(zone)).map((r) => normalizeRecord(r, { zone }));
      checks.push({ id: "provider-list", ok: true,
        detail: `${provider.name} zone ${zone}: ${live.length} records` });
    } catch (e) {
      checks.push({ id: "provider-list", ok: false,
        detail: `${provider.name} list failed: ${e.message}` });
    }
  } else {
    checks.push({ id: "provider-list", ok: false,
      detail: "no dns provider configured (env contract in kb/dns.md); zone truth unchecked, resolver observation only" });
  }
  const missing = [], mismatched = [], unobserved = [];
  for (const exp of expected) {
    if (live) {
      const slot = live.filter((r) => sameSlot(r, exp));
      if (!slot.some((r) => sameValue(r, exp))) {
        const chain = cnameChain(live, exp);
        if (!chain?.satisfied) {
          if (!slot.length && !chain?.resolved.length) missing.push(fqdn(exp));
          else mismatched.push({ name: fqdn(exp), expected: exp.value,
            actual: [...slot.map((r) => r.value),
              ...(chain ? [...chain.targets, ...chain.resolved] : [])] });
        }
      }
    }
    if (observe) {
      const obs = await observe(fqdn(exp));
      if (!obs || !(obs.a || []).length) unobserved.push(fqdn(exp));
      else if (exp.type === "A" && !obs.a.includes(exp.value))
        mismatched.push({ name: fqdn(exp), expected: exp.value, observed: obs.a });
    }
  }
  checks.push({ id: "expected-records", ok: !missing.length && !mismatched.length,
    detail: missing.length || mismatched.length
      ? `missing=${JSON.stringify(missing)} mismatched=${JSON.stringify(mismatched)}`
      : `${expected.length} expected records present${live ? " in zone" : ""}${observe ? " and resolving" : ""}` });
  if (observe) checks.push({ id: "resolution", ok: !unobserved.length,
    detail: unobserved.length ? `unobserved: ${unobserved.join(", ")}`
      : "all expected names resolve" });
  return { ok: checks.every((c) => c.ok), zone, provider: provider?.name ?? null,
    expected: expected.length, checks, missing, mismatched, unobserved,
    intentional_no_record, missing_prod_host };
}

/* ---------------- standing-debt surfacing (oz 2026-12-22) ----------------
 * the module shipped 2026-12-20 but was never provisioned, and
 * nothing said so until elicit canonical NXDOMAIN'd while its dev
 * host resolved (oz critique 2026-12-22 23:19 cst: "casu should
 * already have reported this"). built-unprovisioned is standing
 * debt: main doctor names it, DoH names registry hosts with no
 * record, prod deploy blocks on a missing canonical record by
 * name. kb/dns.md. */

export const DNS_ENV_FILE = join(homedir(), ".config/casu/dns.env");
export const DNS_CREDENTIAL_NAMES = ["PORKBUN_API_KEY",
  "PORKBUN_SECRET_API_KEY"]; // pk1_/sk1_ pair; bearer refused live 2026-12-23

/** provisioning state, names only — values never read into a
 * return value, logged, or compared. env vars or the env file
 * (CASU_DNS_ENV_FILE, default ~/.config/casu/dns.env) carrying
 * both pair names with non-empty values = provisioned. */
export function dnsProvisioning({ env = process.env, envFile } = {}) {
  const file = envFile ?? env.CASU_DNS_ENV_FILE ?? DNS_ENV_FILE;
  const filePresent = existsSync(file);
  let fileNames = [];
  if (filePresent) {
    try {
      fileNames = [...readFileSync(file, "utf8").matchAll(
        /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(\S.*)?$/gm)]
        .filter((m) => (m[2] || "").replace(/^["']|["']$/g, "").trim())
        .map((m) => m[1]);
    } catch { fileNames = []; }
  }
  const missing = DNS_CREDENTIAL_NAMES.filter(
    (n) => !env[n] && !fileNames.includes(n));
  return { provisioned: missing.length === 0, env_file: file,
    env_file_present: filePresent, missing };
}

export const unprovisionedFlag = (prov) => ({
  kind: "dns-unprovisioned",
  detail: `dns module unprovisioned: no porkbun credentials (${prov.env_file} ${prov.env_file_present ? "present but missing " + prov.missing.join("+") : "absent"}), zone truth unchecked; provision per kb/dns.md (porkbun api key + per-domain api access, env file chmod 600), then casu dns doctor`,
});

/** exact record a canonical host needs, registry convention
 * (snapshots deriveDns target/box). label is zone-relative. */
export function requiredRecord(host, projects = {}, { zone = DEFAULT_ZONE } = {}) {
  const { records } = deriveDns(projects);
  const rec = records.find((r) => r.name === host && !r.wildcard);
  const target = rec?.target || "172.86.85.253";
  const label = host === zone ? "@"
    : host.endsWith(`.${zone}`) ? host.slice(0, -(zone.length + 1)) : host;
  return { name: label, type: "A", value: target, ttl: DEFAULT_TTL, zone,
    detail: `${host} needs dns record: ${label} A ${target} ttl ${DEFAULT_TTL} in zone ${zone}` };
}

/** bounded-concurrency map with an overall deadline: work not
 * started by the deadline is reported unchecked, never waited on.
 * doctor must not hang on dns. */
async function boundedMap(items, fn, { concurrency = 12, deadlineMs = 15000 } = {}) {
  const out = new Array(items.length).fill(undefined);
  const start = Date.now();
  let i = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) }, async () => {
      for (let idx = i++; idx < items.length; idx = i++) {
        if (Date.now() - start > deadlineMs) return;
        out[idx] = await fn(items[idx]);
      }
    });
  await Promise.all(workers);
  return out;
}

/** per-process observation memo (panel/doctor repeat calls);
 * 60s, successes and NXDOMAIN alike, failures not cached. */
const _observeCaches = new WeakMap();
const _defaultObserve = (host) =>
  dohObserve(host, fetch, { timeoutMs: 2500, attempts: 1 });
export function cachedObserve(observe = _defaultObserve, ttlMs = 60000) {
  // cache is per-observer: an injected fake must never read the
  // real resolver's answers (or another fake's).
  let cache = _observeCaches.get(observe);
  if (!cache) { cache = new Map(); _observeCaches.set(observe, cache); }
  return async (host) => {
    const hit = cache.get(host);
    if (hit && Date.now() - hit.at < ttlMs) return hit.obs;
    const obs = await observe(host);
    if (obs) cache.set(host, { at: Date.now(), obs });
    return obs;
  };
}

/**
 * dns standing debt for main doctor/problems/panel: unprovisioned
 * state + registry hosts DoH says have no record. canonical
 * NXDOMAIN is prod-blocking debt; dev/preview hosts are
 * wildcard-covered, so their absence names the wildcard, not a
 * per-project record. observe injectable; default cloudflare DoH
 * short-timeout single-attempt. observe() null (resolver failure)
 * or deadline-skipped = unchecked, named as a count, never
 * claimed NXDOMAIN and never silently ok.
 */
export async function dnsDebt({ projects = {}, env, envFile, zone = DEFAULT_ZONE,
    observe, deadlineMs = 15000, concurrency = 8 } = {}) {
  const prov = dnsProvisioning({ env, envFile });
  const flags = prov.provisioned ? [] : [unprovisionedFlag(prov)];
  const { records, covered, intentional_no_record,
    missing_prod_host } = deriveDns(projects);
  for (const m of missing_prod_host)
    flags.push({ kind: "dns-missing-prod-host",
      project: m.project, component: m.component,
      detail: `${m.project}/${m.component} (kind ${m.kind || "legacy"}) is web but declares no prod host — onboarding debt: per-property prod record + placeholder tenant from birth (oz 2027-01-01); onboard via driver/new-project.py or declare dns_intentional_no_record with reason` });
  const canonical = records.filter((r) => !r.wildcard && r.name.endsWith(zone));
  const wildcards = records.filter((r) => r.wildcard);
  const obs = cachedObserve(observe);
  const targets = [
    ...canonical.map((r) => ({ host: r.name, role: "canonical", target: r.target })),
    ...covered.map((c) => ({ host: c.name, role: "wildcard-covered", covered_by: c.covered_by })),
    ...wildcards.map((r) => ({
      host: r.name.replace("*", "casu-dns-probe"), role: "wildcard-probe",
      wildcard: r.name, target: r.target })),
  ];
  const seen = new Set();
  const uniq = targets.filter((t) => !seen.has(t.host) && seen.add(t.host));
  const results = await boundedMap(uniq, async (t) => ({ ...t, obs: await obs(t.host) }),
    { concurrency, deadlineMs });
  const canonicalNxdomain = [], coveredNxdomain = [], wildcardMissing = [];
  let unchecked = 0, checked = 0;
  results.forEach((r, idx) => {
    if (!r || !r.obs) { unchecked++; return; }
    checked++;
    if (r.obs.a.length || r.obs.cname.length) return;
    const t = uniq[idx];
    if (t.role === "canonical") {
      canonicalNxdomain.push(t.host);
      flags.push({ kind: "dns-canonical-nxdomain", host: t.host,
        detail: `${requiredRecord(t.host, projects, { zone }).detail}; canonical host does not resolve (prod-blocking) — create via casu dns ensure-host ${t.host} --target ${t.target} --apply once provisioned, or porkbun ui` });
    } else if (t.role === "wildcard-probe") {
      wildcardMissing.push(t.wildcard);
      flags.push({ kind: "dns-wildcard-missing", host: t.wildcard,
        detail: `${t.wildcard} wildcard does not resolve (probe ${t.host} NXDOMAIN); every dev/preview host under it is down — needs record: ${t.wildcard.slice(0, -(zone.length + 1))} A ${t.target} ttl ${DEFAULT_TTL} in zone ${zone}` });
    } else coveredNxdomain.push(t.host);
  });
  // covered hosts absent while their wildcard resolves = anomaly
  // worth naming; when the wildcard itself is gone, the wildcard
  // flag above is the debt, not 60 copies of it.
  const orphaned = coveredNxdomain.filter((h) =>
    !wildcardMissing.some((w) => h.endsWith(w.slice(1))));
  for (const host of orphaned)
    flags.push({ kind: "dns-covered-nxdomain", host,
      detail: `${host} does not resolve although its wildcard does; check for a conflicting explicit record shadowing the wildcard` });
  if (unchecked)
    flags.push({ kind: "dns-unchecked",
      detail: `${unchecked} registry host(s) dns-unchecked (DoH failure or doctor deadline ${deadlineMs}ms); resolution unknown, not claimed ok — casu dns doctor re-checks` });
  return { ...prov, zone, checked, unchecked,
    canonical_hosts: canonical.length, covered_hosts: covered.length,
    intentional_no_record, missing_prod_host,
    canonical_nxdomain: canonicalNxdomain.sort(),
    wildcard_missing: wildcardMissing.sort(),
    covered_nxdomain: coveredNxdomain.sort(), flags };
}

/**
 * prod-flip dns gate for one canonical host: resolves / missing
 * (blocker, exact record named) / unchecked (resolver failure —
 * named, not a blocker: never block a flip on DoH being down,
 * never claim the record exists either).
 */
export async function canonicalDnsGate(host, { projects = {}, observe,
    zone = DEFAULT_ZONE } = {}) {
  const obs = observe
    || ((h) => dohObserve(h, fetch, { timeoutMs: 4000, attempts: 2 }));
  const required = requiredRecord(host, projects, { zone });
  const intentional = deriveDns(projects).intentional_no_record
    .find((r) => r.name === host);
  if (intentional) return { host, status: "intentional-no-record", required,
    intentional,
    detail: `${host} intentionally has no dns record (registry dns_intentional_no_record of ${intentional.project}: ${intentional.reason}); not a blocker, remove the declaration to restore the expectation` };
  const got = await obs(host);
  if (!got) return { host, status: "unchecked", required,
    detail: `${host} dns unchecked (DoH unreachable); record existence unknown — verify before flip: ${required.detail}` };
  if (got.a.length || got.cname.length)
    return { host, status: "resolves", observed: got, required,
      detail: `${host} resolves (${[...got.a, ...got.cname].join(", ")})` };
  return { host, status: "missing", required,
    blocker: { kind: "dns-canonical-nxdomain", host,
      detail: `${required.detail}; canonical host does not resolve — create the record before prod flip (casu dns ensure-host ${host} --target ${required.value} --apply once provisioned, or porkbun ui), then re-run; flipping now fails later at token verify` },
    detail: required.detail };
}

/**
 * read/report slice for panel/audit (oz 2026-12-22 23:20 cst):
 * zone records vs registry expected, missing/conflict by name,
 * unprovisioned state. read-only — mutations stay cli/driver
 * gated (ensure-host --apply). provider null (unprovisioned) =
 * expected-vs-DoH only, zone truth labeled unchecked, never
 * presented as zone state. observe/provider injectable.
 */
export async function dnsReport({ projects = {}, provider = null,
    env, envFile, zone = DEFAULT_ZONE, observe, deadlineMs = 8000 } = {}) {
  const prov = dnsProvisioning({ env, envFile });
  const expected = expectedFromRegistry(projects, { zone });
  const { covered, intentional_no_record } = deriveDns(projects);
  let zoneRecords = null, providerError = null;
  if (provider) {
    try {
      zoneRecords = (await provider.list(zone))
        .map((r) => normalizeRecord(r, { zone }));
    } catch (e) { providerError = e.message; }
  }
  const obs = cachedObserve(observe);
  const observed = zoneRecords ? null
    : await boundedMap(expected, (e) => obs(fqdn(e)), { deadlineMs });
  const consumed = new Set(); // CNAMEs satisfying an expected A row
  const rows = expected.map((exp, i) => {
    const name = fqdn(exp);
    const base = { name, type: exp.type, expected: exp.value, ttl: exp.ttl,
      provenance: exp.provenance || null };
    if (zoneRecords) {
      const slot = zoneRecords.filter((r) => sameSlot(r, exp));
      if (slot.some((r) => sameValue(r, exp)))
        return { ...base, status: "present", actual: slot.map((r) => r.value) };
      const chain = cnameChain(zoneRecords, exp);
      if (chain?.satisfied) {
        for (const rec of chain.consumed) consumed.add(rec);
        return { ...base, status: "present",
          actual: [...chain.targets, ...chain.resolved] };
      }
      if (!slot.length && !chain?.resolved.length)
        return { ...base, status: "missing",
          actual: chain ? chain.targets : [] };
      return { ...base, status: "conflict",
        actual: [...slot.map((r) => r.value),
          ...(chain ? [...chain.targets, ...chain.resolved] : [])] };
    }
    const o = observed?.[i];
    if (!o) return { ...base, status: "unchecked", actual: [] };
    if (!o.a.length && !o.cname.length)
      return { ...base, status: "missing", actual: [] };
    if (exp.type === "A" && o.a.length && !o.a.includes(exp.value))
      return { ...base, status: "conflict", actual: o.a };
    return { ...base, status: "present", actual: [...o.a, ...o.cname] };
  });
  const expectedKeys = new Set(expected.map((e) => `${e.name}\0${e.type}`));
  const extra = zoneRecords
    ? zoneRecords.filter((r) => !consumed.has(r)
        && !expectedKeys.has(`${r.name}\0${r.type}`))
        .map((r) => ({ name: fqdn(r), type: r.type, value: r.value, ttl: r.ttl }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type))
    : null;
  const counts = { expected: rows.length,
    present: rows.filter((r) => r.status === "present").length,
    missing: rows.filter((r) => r.status === "missing").length,
    conflict: rows.filter((r) => r.status === "conflict").length,
    unchecked: rows.filter((r) => r.status === "unchecked").length,
    wildcard_covered: covered.length,
    intentional_no_record: intentional_no_record.length,
    zone_records: zoneRecords?.length ?? null,
    extra: extra?.length ?? null };
  return { zone, ...prov, provider: provider?.name ?? null,
    provider_error: providerError,
    source: zoneRecords ? "provider zone truth vs registry expected"
      : "registry expected vs cloudflare DoH; zone truth unchecked (unprovisioned or provider error)",
    counts, rows, extra, intentional_no_record,
    flags: prov.provisioned ? [] : [unprovisionedFlag(prov)] };
}

/** sync panel summary when no async report was computed:
 * provisioning + expected names, resolution labeled unchecked. */
export function dnsSummarySync({ projects = {}, env, envFile,
    zone = DEFAULT_ZONE } = {}) {
  const prov = dnsProvisioning({ env, envFile });
  const expected = expectedFromRegistry(projects, { zone });
  const { covered, intentional_no_record } = deriveDns(projects);
  return { zone, ...prov, provider: null, provider_error: null,
    source: "registry expected only; zone/resolution not checked in this render — casu doctor / casu dns doctor checks live",
    counts: { expected: expected.length, present: null, missing: null,
      conflict: null, unchecked: expected.length,
      wildcard_covered: covered.length,
      intentional_no_record: intentional_no_record.length,
      zone_records: null, extra: null },
    rows: expected.map((e) => ({ name: fqdn(e), type: e.type,
      expected: e.value, ttl: e.ttl, status: "unchecked", actual: [],
      provenance: e.provenance || null })),
    extra: null, intentional_no_record,
    flags: prov.provisioned ? [] : [unprovisionedFlag(prov)] };
}

/** provider registry: name -> async factory(env) -> provider|null.
 * adapters register here; core never imports adapter internals. */
const PROVIDERS = new Map();
export function registerProvider(name, factory) { PROVIDERS.set(name, factory); }
export function providerNames() { return [...PROVIDERS.keys()]; }
export async function loadProvider(name = process.env.CASU_DNS_PROVIDER || "porkbun",
    env = process.env) {
  if (!PROVIDERS.has(name)) {
    // lazy default adapter so core stays import-light in tests
    if (name === "porkbun") {
      const { porkbunProvider } = await import("./dns-porkbun.js");
      registerProvider("porkbun", (e) => porkbunProvider({ env: e }));
    } else throw new Error(`unknown dns provider ${name} (known: ${providerNames().join(", ") || "porkbun"})`);
  }
  return PROVIDERS.get(name)(env);
}

/** cli: casu dns list|ensure|ensure-host|create|edit|delete|doctor.
 * mutations dry-run unless --apply. provider/registry injected for
 * tests; returns result object, casu.js prints + audits. */
export async function dnsCli(args, { provider, projects = {}, observe = null } = {}) {
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const cmd = args[0] || "doctor";
  const zone = flag("--zone") || DEFAULT_ZONE;
  const apply = args.includes("--apply");
  const usage = "casu dns list|ensure|ensure-host|create|edit|delete|doctor [--zone Z] [--name N --type T --value V --ttl N --priority N] [--id ID] [--force] [--apply] [--no-resolve]";
  if (cmd === "doctor") {
    let prov = provider ?? null, providerError = null;
    if (!prov) {
      try { prov = await loadProvider(flag("--provider") || undefined); }
      catch (e) { providerError = e.message; }
    }
    const out = await dnsDoctor({ projects, provider: prov, zone,
      observe: args.includes("--no-resolve") ? null : observe });
    if (providerError) out.provider_error = providerError;
    return out;
  }
  const prov = provider ?? await loadProvider(flag("--provider") || undefined);
  if (!prov) return { ok: false, error: "dns provider not configured: env contract in kb/dns.md (PORKBUN_API_KEY + PORKBUN_SECRET_API_KEY server-side)", usage };
  const desired = { name: flag("--name") ?? "", type: flag("--type") || "A",
    value: flag("--value"), ttl: flag("--ttl") ? Number(flag("--ttl")) : undefined,
    priority: flag("--priority") ? Number(flag("--priority")) : undefined };
  if (cmd === "list") {
    const records = (await prov.list(zone)).map((r) => normalizeRecord(r, { zone }));
    return { ok: true, provider: prov.name, zone, count: records.length,
      records: records.sort((a, b) => fqdn(a).localeCompare(fqdn(b)) || a.type.localeCompare(b.type)) };
  }
  if (cmd === "ensure")
    return ensureRecord(prov, desired, { zone, force: args.includes("--force"), dryRun: !apply });
  if (cmd === "ensure-host") {
    const host = args[1], target = flag("--target") || flag("--value");
    if (!host || !target) return { ok: false, error: "usage: casu dns ensure-host <host> --target <ip> [--apply] [--force]", usage };
    return ensureHost(prov, host, target, { zone,
      ttl: flag("--ttl") ? Number(flag("--ttl")) : DEFAULT_TTL,
      force: args.includes("--force"), dryRun: !apply });
  }
  if (cmd === "create" || cmd === "edit" || cmd === "delete") {
    const rec = cmd === "delete" ? null : normalizeRecord(desired, { zone });
    const plan = { ok: true, provider: prov.name, zone, action: cmd,
      dry_run: !apply, applied: false, ...(rec ? { record: rec } : {}),
      ...(flag("--id") ? { id: flag("--id") } : {}) };
    if (!apply) return { ...plan, note: "dry-run; re-run with --apply" };
    if (cmd === "create") return { ...plan, applied: true, record: await prov.create(zone, rec) };
    if (!flag("--id")) return { ok: false, error: `casu dns ${cmd} requires --id (from casu dns list)`, usage };
    if (cmd === "edit") return { ...plan, applied: true, record: await prov.edit(zone, flag("--id"), rec) };
    return { ...plan, applied: true, result: await prov.delete(zone, flag("--id")) };
  }
  return { ok: false, error: usage, usage };
}

export function formatDns(out) {
  if (out.error) return `casu dns: ${out.error}`;
  if (out.checks) {
    const lines = [`casu dns doctor ${out.zone} provider=${out.provider ?? "none"} ok=${out.ok}`];
    for (const c of out.checks) lines.push(`  ${c.ok ? "●" : "▲"} ${c.id}: ${c.detail}`);
    return lines.join("\n");
  }
  if (out.records) {
    const lines = [`casu dns list ${out.zone} via ${out.provider}: ${out.count} records`];
    for (const r of out.records)
      lines.push(`  ${fqdn(r)} ${r.type} ${r.value} ttl=${r.ttl}${r.id ? ` id=${r.id}` : ""}`);
    return lines.join("\n");
  }
  return `casu dns ${out.action || ""} ${out.zone || ""} ok=${out.ok} applied=${!!out.applied} dry_run=${!!out.dry_run}${out.detail ? ` — ${out.detail}` : ""}${out.note ? ` — ${out.note}` : ""}`;
}
