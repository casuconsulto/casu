/**
 * casu fetch (kb fetch). delegate-fetch stub: spec ratified
 * 2026-12-28 (specs repo delegate-fetch.md), nothing built.
 * list reads the registry entry only; doctor names the debt
 * until instances are installed and reporting. no network:
 * instances bind the tailnet, presence is the auth, and there
 * is no public surface to probe.
 */
export const FETCH_USAGE =
  "casu fetch list|doctor [--json] (kb fetch; spec delegate-fetch.md)";
export const FETCH_KINDS = ["youtube-transcript", "article-text", "media"];
export const FETCH_PLANNED_INSTANCES = ["vm", "ec2", "cloud", "flyusa-32"];

/** registry entry for delegate-fetch, or null. */
export function fetchEntry(registry) {
  return registry?.projects?.["delegate-fetch"] || null;
}

/** doctor debt, sync-cheap: registration + laziness reason +
 * installed instances, all read from the registry entry.
 * instances land in the entry as they install (slice 3);
 * until then the debt names what is owed. */
export function fetchDebt(registry) {
  const flags = [];
  const entry = fetchEntry(registry);
  if (!entry) {
    flags.push({ kind: "delegate-fetch-unregistered",
      detail: "no delegate-fetch entry in deploy-budget registry" });
    return { flags, entry: null, instances: [] };
  }
  if (entry.lazy?.mode !== "always-on" || !entry.lazy?.reason)
    flags.push({ kind: "delegate-fetch-lazy-unjustified",
      detail: "registry lazy declaration must be always-on with named reason (instance reachable for delegated jobs)" });
  const instances = Array.isArray(entry.instances) ? entry.instances : [];
  if (instances.length === 0)
    flags.push({ kind: "delegate-fetch-no-instances",
      detail: `no fetch instances installed; planned ${FETCH_PLANNED_INSTANCES.join("/")} (spec delegate-fetch.md slices 1+3)` });
  return { flags, entry, instances };
}

export function fetchList(registry) {
  const { flags, entry, instances } = fetchDebt(registry);
  return { ok: !!entry, cmd: "list",
    registered: !!entry,
    label: entry?.label || null,
    lazy: entry?.lazy || null,
    kinds: FETCH_KINDS,
    planned_instances: FETCH_PLANNED_INSTANCES,
    instances,
    flags };
}

export function fetchDoctor(registry) {
  const { flags, entry, instances } = fetchDebt(registry);
  return { ok: flags.length === 0, cmd: "doctor",
    registered: !!entry, instances, flags };
}

export async function fetchCli(args = [], opts = {}) {
  const cmd = args[0] || "list";
  const registry = opts.registry || null;
  if (cmd === "list") return fetchList(registry);
  if (cmd === "doctor") return fetchDoctor(registry);
  return { ok: false, cmd, error: FETCH_USAGE, flags: [] };
}

export function formatFetch(out) {
  const lines = [`casu fetch ${out.cmd}: registered=${out.registered} instances=${(out.instances || []).length}`];
  if (out.cmd === "list")
    lines.push(`  kinds: ${out.kinds.join(", ")}; planned: ${out.planned_instances.join(", ")}`);
  for (const f of out.flags || [])
    lines.push(`  ▲ ${f.kind}: ${f.detail}`);
  if (out.error) lines.push(`  ${out.error}`);
  return lines.join("\n");
}
