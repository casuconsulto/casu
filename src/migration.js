/**
 * casu stage4 — cloudzy counterpart + cloudzy-to-ec2 migration plan
 * (oz approved order 2026-12-19 17:29 cst; plan-now/execute-on-trigger
 * decided 17:16-17:22 cst, cloudzy payment unreliable).
 *
 * counterpart: same src/server.js read-only inventory on both hosts,
 * source-labeled (ec2 api.casuconsulto.click/casu/*.json, cloudzy
 * casu-host.preview.casuconsulto.click/*.json). this module classifies
 * registry entries by host, merges live bundles, evaluates ec2
 * capacity guardrails + migration triggers, and emits the wave plan.
 * it executes no migration, flips no canonical, touches no dns/secrets.
 * execution is a later workpath run, per property, on trigger + oz go.
 *
 * capacity truth (verified live 2026-12-19 ~17:49 cst): ec2 2 core,
 * MemTotal 931292 kB (~909 MiB), MemAvailable ~279 MB, disk 30.1 GB /
 * ~5.8 GB free, load ~0. cloudzy 1 core, MemTotal 984532 kB,
 * MemAvailable ~305 MB, disk 24.9 GB / ~5.3 GB free, load ~2.6/core,
 * no failed units. cloudzy is cpu-saturated, not dying: no immediate
 * migration execution; trigger conditions below govern.
 */
import { createHash } from "node:crypto";
import { envOf, hostOf, primaryComponent, projectEnvironments, specsOf } from "./registry.js";

export const HOSTS = {
  ec2: { label: "ec2", base: process.env.CASU_SERVER_BASE || "https://api.casuconsulto.click/casu",
    cores: 2, mem_total_kb: 931292, role: "api host, migration target" },
  cloudzy: { label: "cloudzy", base: process.env.CASU_CLOUDZY_BASE || "https://casu-host.preview.casuconsulto.click",
    cores: 1, mem_total_kb: 984532, role: "preview/canonical-static host, payment unreliable, migration source" },
};
export const HOST_ENDPOINTS = ["status", "structure", "processes", "stores", "logs", "units"];

/** ec2 capacity guardrails: hard ceilings a wave must not breach. */
export const EC2_GUARDRAILS = {
  cores: 2, mem_total_kb: 931292,
  mem_available_floor_kb: 200 * 1024,
  load_per_core_ceiling: 0.7,
  disk_free_floor_ratio: 0.15,
  wave_added_rss_budget_kb: 100 * 1024,
  wave_added_disk_budget_bytes: 1024 * 1024 * 1024,
  heavy_never_ec2: "renders/stems/kinetic/ffmpeg-class work routes vm/delegate, never ec2 by accident",
  one_wave_at_a_time: "next wave only after previous wave token/health + 24h guardrail observation",
};

/** trigger conditions: any one fires execution planning with oz; none = plan stays parked. */
export const MIGRATION_TRIGGERS = [
  { id: "payment-failure", condition: "cloudzy payment fails / suspension or termination notice / billing unreachable", action: "execute waves 1-3 immediately in order, oz informed at start" },
  { id: "cloudzy-unreachable", condition: "cloudzy casu-host + infra.preview both unreachable >1h with ec2 healthy", action: "treat as payment/host loss; execute from last verified inventory + registry, oz informed immediately" },
  { id: "cloudzy-degrading", condition: "cloudzy load/core >2 sustained 24h with failed units or disk_free_ratio <0.10 or mem_available_ratio <0.10", action: "accelerate next wave; heavy/delegate offload first" },
  { id: "ec2-headroom-proven", condition: "ec2 guardrails green 7d (mem_available >=200MB, load/core <0.7, disk free >=15%) and preview counterparts token-verified", action: "oz go/no-go on wave 2+ canonical-adjacent moves" },
  { id: "oz-go", condition: "oz says execute (any wave, named)", action: "execute named wave only, per-property rollback declared" },
];

/** decision rules for classify/route, portable data (stage3 model inputs). */
export const MIGRATION_DECISION_RULES = {
  version: "casu-migration-v1",
  rules: [
    "static/generic-preview: move first; caddy file serving, near-zero marginal rss",
    "preview counterpart before canonical: every property proves token/health on ec2 preview before any dns/switch move",
    "stateful service: store backup + restore proof on ec2 before switch; db never in a sync set",
    "shim tenants move as a set or not at all: one vercel-shim node process serves all tenants; partial move keeps both processes",
    "heavy/delegate-backed: vm/delegate route, ec2 only as thin api/queue front",
    "unregistered hosted structure: reconcile registry first; never migrate what casu cannot name",
    "rollback per property: dns/switch back to cloudzy while retained; cloudzy decommission only after all waves verified + oz call",
    "boundary: dns/canonical/secrets moves are oz-authority, never advisory-autonomous",
  ],
};

const hash16 = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

/** host label for a registry entry from its manifest specs. pure. */
export function hostingFor(name, p = {}) {
  if (p.retired) return "retired";
  const hosts = [...new Set(projectEnvironments(name, p)
    .map(({ env }) => env.placement?.host).filter(Boolean))];
  if (hosts.length === 1) return hosts[0];
  if (hosts.includes("ec2")) return "ec2";
  if (hosts.length) return hosts[0];
  const comp = primaryComponent(name, p);
  if (comp?.kind === "library") return "library";
  if (envOf(name, p, "preview")?.mode === "manual") return "manual-unplaced";
  return "unknown";
}

/** wave + route for one registry entry. pure, decision rules above. */
export function classifyEntry(name, p = {}) {
  const hosting = hostingFor(name, p);
  const heavy = /^(kinesys|player)$/.test(name) || /stems|render/.test(name);
  if (heavy) return { hosting, wave: 4, route: "delegate-vm", reason: "heavy/audio work: vm/delegate, ec2 thin front only" };
  if (hosting === "ec2") return { hosting, wave: 0, route: "stay-ec2", reason: "already on ec2" };
  if (hosting === "vm") return { hosting, wave: 0, route: "stay-vm", reason: "vm/delegate placement named (wave4)" };
  if (hosting === "library") return { hosting, wave: 0, route: "library", reason: "library, not a hosted service" };
  if (hosting === "retired") return { hosting, wave: 0, route: "retired", reason: "retired, tenants moved (wave4)" };
  if (name === "preview-host") return { hosting, wave: 1, route: "ec2-preview-host-counterpart", reason: "preview routing counterpart lands before/with wave1 statics" };
  if (envOf(name, p, "preview")?.mode === "generic" && hosting !== "ec2")
    return { hosting, wave: 1, route: "ec2-static-preview", reason: "generic preview dist: caddy file serving, near-zero rss" };
  if (/vercel-shim/.test(JSON.stringify(specsOf(name, p).map((s) => s.spec))))
    return { hosting, wave: 3, route: "ec2-shim-set", reason: "vercel-shim tenant: moves as a set, one node process" };
  if (envOf(name, p, "preview")?.mode === "service" || envOf(name, p, "preview")?.service)
    return { hosting, wave: 2, route: "ec2-preview-service", reason: "preview service counterpart first, canonical later" };
  if (hosting === "cloudzy")
    return { hosting, wave: 3, route: "ec2-service", reason: "cloudzy service: preview counterpart, store backup/restore proof, then switch" };
  return { hosting, wave: null, route: "reconcile-registry", reason: "hosting unknown/manual: name it before migrating it" };
}

/** registry-wide host inventory + wave plan. pure over registry object. */
export function registryInventory(registry) {
  const items = Object.entries(registry.projects || {}).map(([name, p]) => ({
    name, canonical_host: hostOf(name, p, "prod"),
    preview_host: hostOf(name, p, "preview"),
    preview_mode: envOf(name, p, "preview")?.mode || null,
    components: (p.components || []).map((c) => c.name),
    addresses: projectEnvironments(name, p).map((e) => e.id),
    ...classifyEntry(name, p),
  }));
  const counts = {}, waves = {};
  for (const i of items) {
    counts[i.hosting] = (counts[i.hosting] || 0) + 1;
    const w = i.wave === null ? "reconcile" : `wave-${i.wave}`;
    (waves[w] = waves[w] || []).push(i.name);
  }
  return { projects: items.length, counts, waves, items };
}

/** guardrail evaluation from a live ec2 status payload. pure. */
export function evaluateGuardrails(status) {
  const h = status?.host || {};
  const mb = (kb) => typeof kb === "number" ? `${Math.round(kb / 1024)} MB` : "unknown";
  const pct = (r) => typeof r === "number" ? `${Math.round(r * 100)}%` : "unknown";
  const failed = status?.units_failed || [];
  const checks = [
    { id: "mem-available", ok: (h.mem_available_kb ?? 0) >= EC2_GUARDRAILS.mem_available_floor_kb,
      detail: `${mb(h.mem_available_kb)} available, floor ${mb(EC2_GUARDRAILS.mem_available_floor_kb)}` },
    { id: "load-per-core", ok: (h.load_per_core ?? 99) < EC2_GUARDRAILS.load_per_core_ceiling,
      detail: `${pct(h.load_per_core)}, ceiling ${pct(EC2_GUARDRAILS.load_per_core_ceiling)}` },
    { id: "disk-free", ok: (h.disk_free_ratio ?? 0) >= EC2_GUARDRAILS.disk_free_floor_ratio,
      detail: `${pct(h.disk_free_ratio)} free, floor ${pct(EC2_GUARDRAILS.disk_free_floor_ratio)}` },
    { id: "no-failed-units", ok: !failed.length,
      detail: failed.length ? `failed: ${failed.join(", ")}` : "none failed" },
  ];
  return { ok: checks.every((c) => c.ok), checks, guardrails: EC2_GUARDRAILS };
}

/**
 * trigger evaluation from live bundles. immediate_risk only on proven
 * host loss/degradation; cpu saturation alone is watch, not execution.
 */
export function evaluateTriggers({ ec2, cloudzy } = {}) {
  const fired = [], watch = [];
  const cz = cloudzy?.status, ec = ec2?.status;
  if (cloudzy && cloudzy.live === false && ec2?.live)
    fired.push({ id: "cloudzy-unreachable", detail: `cloudzy bundle unreachable (${cloudzy.error || "no bundle"}), ec2 live; confirm >1h before execution` });
  if (cz) {
    const h = cz.host || {};
    if ((h.load_per_core ?? 0) > 2) watch.push({ id: "cloudzy-cpu-saturated", detail: `load/core ${Math.round(h.load_per_core * 100)}% on ${h.cpu_count} core(s); watch 24h, offload heavy first` });
    if ((cz.units_failed || []).length) fired.push({ id: "cloudzy-degrading", detail: `failed units: ${cz.units_failed.join(", ")}` });
    if ((h.disk_free_ratio ?? 1) < 0.10) fired.push({ id: "cloudzy-degrading", detail: `disk free ${Math.round(h.disk_free_ratio * 100)}%` });
    if ((h.mem_available_ratio ?? 1) < 0.10) fired.push({ id: "cloudzy-degrading", detail: `memory available ${Math.round(h.mem_available_ratio * 100)}%` });
  }
  const guard = ec ? evaluateGuardrails(ec) : null;
  return { fired, watch, ec2_guardrails: guard,
    immediate_risk: fired.length > 0,
    verdict: fired.length ? "trigger fired: execution planning with oz, waves in order"
      : watch.length ? "no immediate risk proven; watch conditions present, plan parked, counterpart inventory live"
      : "no trigger fired; plan parked until trigger or oz go" };
}

/** unregistered hosted structure: live structure names with no registry entry.
 * known = registry names + preview labels + service remote_dir basenames +
 * <known>-preview counterparts; children of a root that is itself a known
 * project dir (hardchats-prod/www) are that project's internals, not projects. */
export function unregisteredStructure(registry, bundle) {
  const known = new Set();
  for (const [name, p] of Object.entries(registry.projects || {})) {
    known.add(name);
    const previewLabel = envOf(name, p, "preview")?.label;
    if (previewLabel) known.add(previewLabel);
    if (p.label) known.add(p.label);
    for (const comp of p.components || []) {
      known.add(comp.name);
      if (comp.former_entry) known.add(comp.former_entry);
    }
    for (const { spec } of specsOf(name, p)) {
      const dir = spec?.remote_dir;
      if (dir) { const parts = dir.replace(/\/+$/, "").split("/");
        known.add(parts.pop());
        const parent = parts.pop();
        if (parent && !["srv", "home", "ubuntu", "preview", "projects", "dev"].includes(parent)) known.add(parent); }
    }
  }
  const isKnown = (leaf) => known.has(leaf) ||
    (leaf.endsWith("-preview") && known.has(leaf.slice(0, -"-preview".length)));
  const out = [];
  for (const item of bundle?.structure?.items || []) {
    const parts = item.name.split("/");
    const leaf = parts.pop();
    const rootLeaf = (item.root || "").replace(/\/+$/, "").split("/").pop();
    if (parts.length && !["preview", "projects", "dev"].includes(parts[parts.length - 1]) && isKnown(parts[parts.length - 1])) continue;
    if (rootLeaf && isKnown(rootLeaf) && !["preview", "projects", "dev", "ubuntu", "srv"].includes(rootLeaf)) continue;
    if (!isKnown(leaf)) out.push(item.name);
  }
  return out.sort();
}

/** fetch one host bundle, labeled. read-only GET, timeout, fallback labeled. */
export async function fetchHostBundle(label, fetchFn = fetch) {
  const base = HOSTS[label].base;
  try {
    const entries = await Promise.all(HOST_ENDPOINTS.map(async (name) => {
      const r = await fetchFn(`${base}/${name}.json`, {
        signal: AbortSignal.timeout(8000), headers: { "cache-control": "no-cache" } });
      if (!r.ok) throw new Error(`${name} ${r.status}`);
      return [name, await r.json()];
    }));
    return { label, ...Object.fromEntries(entries), endpoint: `${base}/status.json`,
      fetched_at: new Date().toISOString(), live: true };
  } catch (e) {
    return { label, endpoint: `${base}/status.json`, fetched_at: new Date().toISOString(),
      live: false, error: String(e?.message || e) };
  }
}

/** full stage4 plan record: inventory + guardrails + triggers + waves. */
export function migrationPlan(registry, bundles = {}) {
  const inv = registryInventory(registry);
  const triggers = evaluateTriggers(bundles);
  const plan = {
    generated_at: new Date().toISOString(),
    mode: "plan only; no migration execution, canonical, dns, or secrets action",
    hosts: HOSTS, inventory: inv,
    live: Object.fromEntries(Object.entries(bundles).map(([k, b]) => [k, b ? {
      live: !!b.live, fetched_at: b.fetched_at || null, endpoint: b.endpoint || null,
      structure_count: b.status?.structure_count ?? null,
      processes_total: b.status?.processes_total ?? null,
      units_running: b.status?.units_running ?? null,
      units_failed: b.status?.units_failed ?? null,
      host: b.status?.host || null, error: b.error || null,
      unregistered_structure: unregisteredStructure(registry, b),
    } : null])),
    triggers: MIGRATION_TRIGGERS, trigger_evaluation: triggers,
    decision_rules: MIGRATION_DECISION_RULES,
    waves: [
      { wave: 0, name: "counterpart + inventory", items: "casu-host cloudzy counterpart + ec2 casu, panel/doctor/problems, store backup inventory", proof: "both hosts live, token observed" },
      { wave: 1, name: "static/generic previews", items: inv.waves["wave-1"] || [], proof: "ec2 preview-host/caddy counterpart token/health per label; driver preview host env override; rollback dns/switch to cloudzy" },
      { wave: 2, name: "preview services", items: inv.waves["wave-2"] || [], proof: "preview counterpart unit on ec2 within rss budget, token/health, guardrails green 24h" },
      { wave: 3, name: "canonical services + shim set", items: inv.waves["wave-3"] || [], proof: "store backup/restore proof, preview counterpart first, per-property dns/switch with rollback, oz authority" },
      { wave: 4, name: "heavy/delegate", items: inv.waves["wave-4"] || [], proof: "vm/delegate route proven; ec2 thin front only, never heavy by accident" },
      { wave: "reconcile", name: "unknown/manual hosting", items: inv.waves["reconcile"] || [], proof: "registry hosting named before any move" },
    ],
    rollback: "per property dns/switch back to cloudzy while retained; preview counterparts stay; cloudzy decommission only after all waves verified + oz call",
  };
  plan.inputs_hash = hash16([inv.counts, inv.waves, triggers.fired, triggers.watch]);
  return plan;
}

/** cloudzy watch thresholds (item 4, oz 2026-12-20): tripwire levels
 * ok/watch/near/fired with distance-to-threshold. audit history feeds
 * sustained-load + disk projection; payment failure has no billing
 * api, signal = suspension symptoms (unreachable) + oz notice. */
export const WATCH_THRESHOLDS = {
  load_per_core: { near: 1.5, watch: 2.0, fired: "load/core >2 sustained 24h with failures" },
  disk_free_ratio: { watch: 0.20, near: 0.15, fired: 0.10 },
  mem_available_ratio: { watch: 0.25, near: 0.15, fired: 0.10 },
};
const LEVEL_RANK = { ok: 0, watch: 1, near: 2, fired: 3 };

/** pure watch evaluation. bundles = host bundles, audit = cloudzy
 * audit payload, loadSeries/storageSeries = [{ts, values}] records. */
export function evaluateWatch({ ec2, cloudzy, audit, loadSeries = [], storageSeries = [] } = {}) {
  const signals = [];
  const cz = cloudzy?.status, h = cz?.host || {};
  const czLive = cloudzy?.live === true, ecLive = ec2?.live === true;
  signals.push({ id: "payment-failure",
    level: !czLive && ecLive ? "fired" : !czLive ? "near" : "ok",
    value: czLive ? "cloudzy reachable" : "cloudzy unreachable",
    threshold: "payment failure / suspension notice",
    detail: "no billing api exists; observable signal is suspension symptoms (unreachable) + oz notice. reachable now = no symptom, not proof payment is fine" });
  signals.push({ id: "cloudzy-unreachable",
    level: !czLive && ecLive ? "fired" : !czLive ? "near" : "ok",
    value: cloudzy ? `live=${czLive}` : "unchecked",
    threshold: "unreachable >1h with ec2 healthy",
    detail: czLive ? "counterpart bundle live" : `bundle error ${cloudzy?.error || "unknown"}; confirm duration >1h before execution planning` });
  const load = h.load_per_core ?? audit?.collectors?.load?.values?.load_per_core ?? null;
  const dayAgo = Date.now() - 86400e3;
  const recentLoad = loadSeries.filter((r) => Date.parse(r.ts) >= dayAgo)
    .map((r) => r.values?.load_per_core).filter((v) => v != null);
  const fracOver2 = recentLoad.length
    ? recentLoad.filter((v) => v > 2).length / recentLoad.length : null;
  const failed = cz?.units_failed || [];
  signals.push({ id: "load-sustained",
    level: load == null ? "watch"
      : load > 2 && fracOver2 !== null && fracOver2 >= 0.8 && failed.length ? "fired"
      : load > 2 ? "watch" : load > WATCH_THRESHOLDS.load_per_core.near ? "near" : "ok",
    value: load, threshold: WATCH_THRESHOLDS.load_per_core.fired,
    distance: load == null ? null : Number((2 - load).toFixed(3)),
    detail: `load/core=${load} audit points 24h=${recentLoad.length} fraction>2=${fracOver2 == null ? "unknown (history building)" : fracOver2.toFixed(2)} failed_units=${JSON.stringify(failed)}` });
  const disk = h.disk_free_ratio ?? audit?.collectors?.storage?.values?.disk_free_ratio ?? null;
  let projection = null;
  const diskPts = storageSeries.map((r) => [Date.parse(r.ts), r.values?.disk_free_ratio])
    .filter(([t, v]) => t && v != null);
  if (disk != null && diskPts.length >= 2) {
    const [t0, v0] = diskPts[0], [t1, v1] = diskPts[diskPts.length - 1];
    const slopePerDay = t1 > t0 ? (v1 - v0) / ((t1 - t0) / 86400e3) : 0;
    projection = slopePerDay < 0
      ? { days_to_fired: Number(((disk - 0.10) / -slopePerDay).toFixed(1)), slope_per_day: Number(slopePerDay.toFixed(5)) }
      : { days_to_fired: null, slope_per_day: Number(slopePerDay.toFixed(5)), note: "not declining in window" };
  }
  signals.push({ id: "storage",
    level: disk == null ? "watch" : disk < 0.10 ? "fired" : disk < 0.15 ? "near" : disk < 0.20 ? "watch" : "ok",
    value: disk, threshold: "disk_free_ratio <0.10 fired, <0.15 near, <0.20 watch",
    distance: disk == null ? null : Number((disk - 0.10).toFixed(4)),
    projection,
    detail: `disk_free_ratio=${disk} storage-audit last=${audit?.collectors?.["storage-audit"]?.last_run || "never"}` });
  const mem = h.mem_available_ratio ?? audit?.collectors?.memory?.values?.mem_available_ratio ?? null;
  signals.push({ id: "memory",
    level: mem == null ? "watch" : mem < 0.10 ? "fired" : mem < 0.15 ? "near" : mem < 0.25 ? "watch" : "ok",
    value: mem, threshold: "mem_available_ratio <0.10 fired, <0.15 near, <0.25 watch",
    distance: mem == null ? null : Number((mem - 0.10).toFixed(4)),
    detail: `mem_available_ratio=${mem}` });
  signals.push({ id: "failed-units",
    level: failed.length ? "fired" : "ok", value: failed,
    threshold: "any failed unit", detail: `units_failed=${JSON.stringify(failed)}` });
  const overall = signals.reduce((a, s) => LEVEL_RANK[s.level] > LEVEL_RANK[a] ? s.level : a, "ok");
  return { generated_at: new Date().toISOString(), overall,
    tripwire: overall === "near" || overall === "fired",
    signals, thresholds: WATCH_THRESHOLDS,
    verdict: overall === "fired" ? "▲ trigger fired: execution planning with oz, named wave only, no auto-migration"
      : overall === "near" ? "▲ tripwire near: report to oz, prepare next wave, no migration execution"
      : overall === "watch" ? "◆ watch conditions present; plan parked, keep sampling"
      : "● all signals ok; plan parked until trigger or oz go",
    mode: "watch/report only; no migration execution, canonical, dns, or secrets action" };
}

/** gather live watch inputs: bundles + cloudzy audit + history series. */
export async function cloudzyWatch() {
  const { fetchAudit, fetchAuditHistory } = await import("./audit.js");
  const [ec2, cloudzy, audit, loadHist, storageHist] = await Promise.all([
    fetchHostBundle("ec2"), fetchHostBundle("cloudzy"), fetchAudit("cloudzy"),
    fetchAuditHistory("cloudzy", "load", 200), fetchAuditHistory("cloudzy", "storage", 200)]);
  return { ...evaluateWatch({ ec2, cloudzy, audit,
      loadSeries: loadHist.records || [], storageSeries: storageHist.records || [] }),
    live: { ec2: ec2.live, cloudzy: cloudzy.live, audit: audit.live } };
}
