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
import { deriveDns } from "./snapshots.js";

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
  && (a.priority ?? null) === (b.priority ?? null);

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

/** doctor: expected vs provider zone truth (+ optional resolver
 * observation injected as observe(fqdn)->{a:[],cname:[]} | null).
 * provider may be null (no credentials): then checks are
 * expected-vs-resolver only and provider absence is a named check,
 * never silently ok. */
export async function dnsDoctor({ projects = {}, provider = null,
    zone = DEFAULT_ZONE, observe = null } = {}) {
  const expected = expectedFromRegistry(projects, { zone });
  const checks = [];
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
      if (!slot.length) missing.push(fqdn(exp));
      else if (!slot.some((r) => sameValue(r, exp)))
        mismatched.push({ name: fqdn(exp), expected: exp.value,
          actual: slot.map((r) => r.value) });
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
    expected: expected.length, checks, missing, mismatched, unobserved };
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
  if (!prov) return { ok: false, error: "dns provider not configured: env contract in kb/dns.md (PORKBUN_API_KEY/PORKBUN_SECRET_API_KEY server-side)", usage };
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
