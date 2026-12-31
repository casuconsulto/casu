/**
 * per-property store inventory (gap g2): what state each property
 * holds, where it lives, whether it is backed up, and how it would
 * be restored. derivation only, from three named sources:
 *
 *   1. deploy-budget registry.json manifests: service/preview/dev
 *      remote_dir + ssh host, env_files env-var NAMES only (never
 *      values, never local credential paths), type/traits when the
 *      manifest carries them, preview_mode/channels, and explicit
 *      store hints in manifest notes (sqlite/db/kv.json/state
 *      jsons/file store/blobs/never-in-sync-set box data).
 *   2. live server-casu stores endpoints (ec2
 *      api.casuconsulto.click/casu/stores.json, cloudzy
 *      casu-host.preview.casuconsulto.click/stores.json; kb
 *      server): db-like file names/sizes/mtimes only, no content.
 *      that collector only sees .db/.sqlite/.sqlite3/.jsonl at
 *      <root>/<project>/ and <root>/<project>/{data,etc,archive}/,
 *      so absence from live data proves nothing about json/files
 *      stores; it is never used as evidence of "no store".
 *   3. documented backup status, only where a document actually
 *      says so (DOCUMENTED below). absence of a documented backup
 *      is backup_status "unknown", never "not-backed-up": casu
 *      does not invent either direction.
 *
 * preview dists / staged statics are rebuildable (deploy-budget
 * docs/backup.md: "preview dists are not backed up; they are
 * rebuildable"), so a property with no stateful evidence whose
 * hosted surface is a preview dist, staged content, canonical
 * statics, or a switch shell is none-known + rebuildable, restore
 * = redeploy from source. a property with an api surface whose
 * state the manifest does not describe is unknown + unknown.
 *
 * live store files that map to no registry property are kept as
 * registered:false entries, not dropped and not force-mapped.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { HOSTS } from "./migration.js";
import { channelsOf, envOf, primaryComponent, specsOf as registrySpecsOf } from "./registry.js";

export const STORE_KINDS = ["sqlite", "jsonl", "json", "files", "none-known", "unknown"];
export const BACKUP_STATUSES = ["backed-up", "rebuildable", "not-backed-up", "unknown"];

/** backup status a document actually states. everything else unknown. */
export const DOCUMENTED = {
  "deploy-budget": {
    backup_status: "backed-up",
    restore_route: "deploy-budget driver/backup.py drill --dest s3|r2 (restore + verify), then boot against restored data; credentials are not in the backup and must be re-supplied",
    evidence: "documented: deploy-budget docs/backup.md — ledger sqlite + ingest bundles + switch state backed up hourly (budget-backup.timer) to s3 + cloudflare r2, either sufficient",
  },
  "casu-gitlog": {
    backup_status: "not-backed-up",
    restore_route: "none documented; gitlog-events.jsonl is host-local only, loss = event history gone (discord feed config itself is in git)",
    evidence: "documented: casu-gitlog event store has no backup route (g2 brief); live file observed on ec2",
  },
};

/** host label from a manifest ssh_host. names only, no credentials. */
export function hostLabel(sshHost = "") {
  if (/cloud\.casuconsulto\.click/.test(sshHost)) return "cloudzy";
  if (/54\.204\.96\.124/.test(sshHost)) return "ec2";
  return sshHost ? "unknown-host" : null;
}

/** env-var names from env_files specs. names only: env_var, else the
 * local file's basename; never a value, never a credential path. */
export function envNames(p = {}, name = "") {
  const names = new Set();
  for (const { spec } of registrySpecsOf(name, p)) {
    for (const e of spec?.env_files || []) {
      if (typeof e === "string") names.add(e.split("/").pop());
      else if (e?.env_var) names.add(e.env_var);
      else if (e?.local) names.add(e.local.split("/").pop());
    }
  }
  return [...names].sort();
}

/** service specs of a project, labeled by environment. */
export function specsOf(p = {}, name = "") {
  return registrySpecsOf(name, p)
    .map(({ environment: channel, spec: s }) => ({ channel, remote_dir: s.remote_dir || null,
      host: hostLabel(s.ssh_host), mkdirs: s.mkdirs || [],
      sync_dsts: (s.sync_sets || []).map((x) => x?.dst).filter((x) => x != null),
      stage_items: s.stage_items || null }));
}

/** store kind from a live file name extension. */
export function kindFromFile(file = "") {
  if (/\.(db|sqlite3?)$/i.test(file)) return "sqlite";
  if (/\.jsonl$/i.test(file)) return "jsonl";
  if (/\.json$/i.test(file)) return "json";
  return "files";
}

/**
 * explicit store hints in manifest notes + env names + mkdirs.
 * returns [{kind, evidence}] strongest first; empty = no stateful
 * evidence in the manifest (not proof of no store).
 */
export function manifestHints(name, p = {}) {
  const notes = p.notes || "";
  const env = envNames(p, name);
  const hints = [];
  const add = (kind, evidence) => hints.push({ kind, evidence });
  if (/\bsqlite\b/i.test(notes)) add("sqlite", "manifest notes name sqlite");
  const dbFile = notes.match(/(?:data|modules\/[\w-]+\/data)\/[\w.-]+\.(?:db|sqlite3?)\b/)?.[0]
    || notes.match(/\b[\w-]+\.db\b/)?.[0];
  if (dbFile && !hints.length) add("sqlite", `manifest notes name box db ${dbFile}`);
  if (/\bkv\.json\b/.test(notes)) add("json", "manifest notes name kv.json on box, never in sync set");
  if (/state jsons/i.test(notes)) add("json", "manifest notes name state jsons as box data, never in sync sets");
  if (/\bdata\.json on box\b/.test(notes)) add("json", "manifest notes name data.json on box, not synced");
  if (/\bpasskeys\.json\b/.test(notes)) add("json", "manifest notes name shared passkeys.json registry on box");
  if (env.some((e) => /^KV_REST_API_/.test(e))) add("json", "env names KV_REST_API_*: external kv store (names only)");
  if (env.some((e) => /STORE_FILE$/.test(e))) add("json", "env name *_STORE_FILE: file-backed store (name only)");
  if (/file store/i.test(notes)) add("files", "manifest notes name a file store");
  if (/clown-state/.test(notes)) add("files", "manifest notes name shared clown-state in the service tree");
  if (/refresh token in box data\//.test(notes)) add("files", "manifest notes: oauth refresh token file in box data/, never in sync set (file name withheld)");
  if (/\bblobs\b/.test(notes) && /never in sync|shared|symlink/i.test(notes))
    add("files", "manifest notes name blob corpus as box data outside sync sets");
  if (/\bbox db\b/i.test(notes) && !hints.length) add("sqlite", "manifest notes name a box db, never in a sync set");
  if (/empty store|separate (?:db|unit|store)|store starts empty/i.test(notes) && !hints.length)
    add("unknown", "manifest notes name a separate preview store, kind not stated");
  const mkdirs = specsOf(p, name).flatMap((s) => s.mkdirs);
  if (!hints.length && mkdirs.some((m) => /^(data|exports)(\/|$)/.test(m)))
    add("unknown", `manifest mkdirs ${mkdirs.join(",")}: box data dir declared, store kind not stated`);
  if (!hints.length && /passkey/i.test(notes) && registrySpecsOf(name, p).length
      && !/api is separate|separate \w+ entry/i.test(notes))
    add("unknown", "manifest notes name passkey auth; passkey registry location not in manifest");
  return hints;
}

/** hosted-surface shape when the manifest shows no stateful store. */
export function surfaceShape(name, p = {}) {
  const specs = specsOf(p, name);
  const notes = p.notes || "";
  const sets = [...(primaryComponent(name, p)?.deploy_set || []), ...(envOf(name, p, "preview")?.deploy_set || [])];
  const apiInSet = sets.some((s) => /^api(\/|$)/.test(s));
  if (specs.some((s) => /canonical-shell/.test(s.remote_dir || "")))
    return { shape: "switch-shell", evidence: "canonical-shell switch proxy; state lives in the origin services it proxies to" };
  if (/single store, no fork|proxies to .*api|read prod api|both web instances read/i.test(notes))
    return { shape: "proxy-to-store-owner", evidence: "manifest notes: serves/proxies a store owned by another property, no store of its own" };
  if (specs.some((s) => /vercel-shim/.test(s.remote_dir || "")))
    return { shape: "shim-api-tenant", evidence: "vercel-shim api tenant; manifest describes no store for its handlers" };
  if (specs.length && specs.every((s) => s.stage_items || /\/srv\/(preview|dev)\//.test(s.remote_dir || "")))
    return { shape: "staged-preview", evidence: "preview/dev service stages content from source; dist rebuildable" };
  if (envOf(name, p, "preview")?.mode === "generic" && !envOf(name, p, "prod")?.service && apiInSet)
    return { shape: "generic-with-api", evidence: "generic preview plus api/ in deploy/preview set; api state not described in manifest" };
  if (envOf(name, p, "preview")?.mode === "generic" && !envOf(name, p, "prod")?.service)
    return { shape: "generic-preview", evidence: "generic preview dist only; preview dists are rebuildable (deploy-budget docs/backup.md)" };
  if (specs.length && /canonical statics|file_server|static ui/i.test(notes))
    return { shape: "canonical-statics", evidence: "service syncs statics only; api state, if any, is a separate property" };
  if (name === "preview-host")
    return { shape: "preview-host", evidence: "generic preview vhost server; caddy blocks managed separately, not in manifest" };
  if (specs.length)
    return { shape: "service-undescribed", evidence: "service manifest describes no store; state, if any, is not in the manifest" };
  return { shape: "undescribed", evidence: "manifest describes no hosted store surface" };
}

const REBUILDABLE_SHAPES = new Set(["switch-shell", "proxy-to-store-owner",
  "staged-preview", "generic-preview", "canonical-statics"]);

/** location class from hosts + remote dirs + shape. */
export function locationClass(p, specs, shape, env) {
  if (env.some((e) => /^KV_REST_API_/.test(e))) return "external-kv+box";
  const hosts = [...new Set(specs.map((s) => s.host).filter(Boolean))];
  if (shape === "generic-preview" || shape === "generic-with-api") return "ec2-preview-dist";
  if (!hosts.length) return "unknown";
  if (hosts.length > 1) return "multi-host-box";
  return `${hosts[0]}-box`;
}

/**
 * classify one registry property. liveFiles = matched live store
 * files [{host, project, file, bytes, mtime}]. pure.
 */
export function classifyProperty(name, p = {}, liveFiles = []) {
  const specs = specsOf(p, name);
  const env = envNames(p, name);
  const hints = manifestHints(name, p);
  const evidence = hints.map((h) => h.evidence);
  for (const f of liveFiles)
    evidence.push(`live ${f.host} stores.json: ${f.project}/${f.file} ${f.bytes} bytes, mtime ${f.mtime}`);
  const doc = DOCUMENTED[name];
  if (doc) evidence.push(doc.evidence);

  let kind, backup, restore, stateful;
  const liveKind = liveFiles.length ? kindFromFile(liveFiles[0].file) : null;
  if (liveKind || hints.length) {
    stateful = true;
    kind = liveKind || hints[0].kind;
    // a live db outranks a json hint for the primary kind; both stay in evidence
    if (liveFiles.some((f) => kindFromFile(f.file) === "sqlite")) kind = "sqlite";
    backup = doc?.backup_status || "unknown";
    restore = doc?.restore_route
      || "unknown: no documented backup/restore route; redeploy restores code, not box data (never in sync sets where the manifest says so)";
  } else {
    const { shape, evidence: shapeEvidence } = surfaceShape(name, p);
    evidence.push(shapeEvidence);
    if (REBUILDABLE_SHAPES.has(shape)) {
      stateful = false; kind = "none-known"; backup = doc?.backup_status || "rebuildable";
      restore = "redeploy from source/git through the driver; preview dists and staged statics are rebuildable, no state to restore";
    } else {
      stateful = true; kind = "unknown"; backup = doc?.backup_status || "unknown";
      restore = "unknown: manifest does not describe this surface's state, so no restore route can be stated";
    }
    var shapeName = shape;
  }
  return {
    property: name, registered: true,
    type: p.type || null, traits: p.traits || null,
    preview_mode: envOf(name, p, "preview")?.mode || null, channels: channelsOf(p),
    source_dir: p.source_dir || null,
    store_kind: kind, stateful,
    location_class: liveFiles.length && !specs.length
      ? `${liveFiles[0].host}-box`
      : stateful && !specs.length ? "unknown"
      : locationClass(p, specs, shapeName, env),
    hosts: [...new Set([...specs.map((s) => s.host), ...liveFiles.map((f) => f.host)].filter(Boolean))],
    remote_dirs: specs.map((s) => s.remote_dir).filter(Boolean),
    env_names: env,
    backup_status: backup, restore_route: restore,
    verification_status: liveFiles.length ? "live-observed"
      : doc ? "documented" : "manifest-derived",
    preview_instance: /-preview$/.test(name),
    live_files: liveFiles, evidence,
  };
}

/** map live store files to registry properties. exact remote_dir
 * (live root/project) first — shell preview labels collide with api
 * property names (blog shell vs blog-api at /home/ubuntu/blog), so
 * label/basename aliases only count when unambiguous. unmatched
 * stay unmatched. */
export function matchLiveFiles(registry, liveByHost = {}) {
  const byRemoteDir = new Map(), aliasCandidates = new Map();
  const addAlias = (alias, name) => {
    if (!alias) return;
    (aliasCandidates.get(alias) || aliasCandidates.set(alias, new Set()).get(alias)).add(name);
  };
  for (const [name, p] of Object.entries(registry.projects || {})) {
    addAlias(name, name);
    addAlias(envOf(name, p, "preview")?.label, name);
    for (const comp of p.components || []) {
      addAlias(comp.name, name);
      addAlias(comp.former_entry, name);
    }
    addAlias(p.label, name);
    for (const s of specsOf(p, name)) {
      if (!s.remote_dir) continue;
      byRemoteDir.set(s.remote_dir.replace(/\/+$/, ""), name);
      addAlias(s.remote_dir.replace(/\/+$/, "").split("/").pop(), name);
    }
  }
  const matched = new Map(), unmatched = [];
  for (const [host, payload] of Object.entries(liveByHost)) {
    for (const item of payload?.items || []) {
      const file = { host, project: item.project, file: item.file,
        bytes: item.bytes ?? null, mtime: item.mtime || null };
      const dir = item.root ? `${item.root.replace(/\/+$/, "")}/${item.project}` : null;
      const candidates = aliasCandidates.get(item.project);
      const property = (dir && byRemoteDir.get(dir))
        || (registry.projects?.[item.project] ? item.project : null)
        || (candidates?.size === 1 ? [...candidates][0] : null);
      if (property) (matched.get(property) || matched.set(property, []).get(property)).push(file);
      else unmatched.push(file);
    }
  }
  return { matched, unmatched };
}

/** entry for a live store with no registry property. never force-mapped. */
export function unregisteredEntry(file) {
  const doc = DOCUMENTED[file.project];
  return {
    property: file.project, registered: false, type: null, traits: null,
    preview_mode: null, channels: [], source_dir: null,
    store_kind: kindFromFile(file.file), stateful: true,
    location_class: `${file.host}-box`, hosts: [file.host], remote_dirs: [],
    env_names: [], backup_status: doc?.backup_status || "unknown",
    restore_route: doc?.restore_route
      || "unknown: live store with no registry manifest, so no documented backup/restore route",
    verification_status: "live-observed", preview_instance: false,
    live_files: [file],
    evidence: [`live ${file.host} stores.json: ${file.project}/${file.file} ${file.bytes} bytes, mtime ${file.mtime}`,
      "no registry property matches this live project name or any service remote_dir basename",
      ...(doc ? [doc.evidence] : [])],
  };
}

/** full inventory over a registry + live payloads. pure. */
export function buildInventory(registry, { liveByHost = {}, liveChecked = false,
    liveErrors = {}, generatedAt = new Date().toISOString() } = {}) {
  const { matched, unmatched } = matchLiveFiles(registry, liveByHost);
  const entries = Object.entries(registry.projects || {})
    .map(([name, p]) => classifyProperty(name, p, matched.get(name) || []));
  // merge unmatched files of the same live project into one entry
  const extraByProject = new Map();
  for (const f of unmatched) {
    const e = extraByProject.get(f.project);
    if (e) { e.live_files.push(f);
      e.evidence.push(`live ${f.host} stores.json: ${f.project}/${f.file} ${f.bytes} bytes, mtime ${f.mtime}`);
      if (kindFromFile(f.file) === "sqlite") e.store_kind = "sqlite"; }
    else extraByProject.set(f.project, unregisteredEntry(f));
  }
  entries.push(...extraByProject.values());
  entries.sort((a, b) => a.property.localeCompare(b.property));
  const count = (key) => entries.reduce((acc, e) => (acc[e[key]] = (acc[e[key]] || 0) + 1, acc), {});
  const statefulUnknowns = entries
    .filter((e) => e.stateful && e.backup_status === "unknown")
    .map((e) => e.property);
  return {
    generated_at: generatedAt,
    generator: "casu stores (src/stores.js)",
    sources: {
      registry: registry.path || null,
      registry_properties: Object.keys(registry.projects || {}).length,
      live_checked: liveChecked,
      live: Object.fromEntries(Object.entries(liveByHost).map(([h, v]) => [h, {
        endpoint: `${HOSTS[h].base}/stores.json`, count: v?.count ?? null,
        bytes_total: v?.bytes_total ?? null, generated_at: v?.generated_at || null }])),
      live_errors: liveErrors,
      documented: "deploy-budget docs/backup.md (ledger backed up, preview dists rebuildable); casu-gitlog not backed up (g2 brief)",
      note: "env-var names only, store file names/sizes only; no secret values, no store content. live collector sees only .db/.sqlite/.sqlite3/.jsonl, so live absence proves nothing.",
    },
    counts: { entries: entries.length,
      registered: entries.filter((e) => e.registered).length,
      unregistered_live: entries.filter((e) => !e.registered).length,
      by_backup_status: count("backup_status"), by_store_kind: count("store_kind"),
      stateful: entries.filter((e) => e.stateful).length },
    stateful_unknowns: statefulUnknowns,
    entries,
  };
}

/** fetch both hosts' stores.json, labeled. read-only GET. */
export async function fetchLiveStores(fetchFn = fetch) {
  const liveByHost = {}, liveErrors = {};
  await Promise.all(Object.keys(HOSTS).map(async (label) => {
    try {
      const r = await fetchFn(`${HOSTS[label].base}/stores.json`,
        { signal: AbortSignal.timeout(8000), headers: { "cache-control": "no-cache" } });
      if (!r.ok) throw new Error(`stores ${r.status}`);
      liveByHost[label] = await r.json();
    } catch (e) { liveErrors[label] = String(e?.message || e); }
  }));
  return { liveByHost, liveErrors, liveChecked: true };
}

/** write the generated snapshot json. returns the path. */
export function writeSnapshot(inventory, path) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(inventory, null, 2) + "\n");
  return path;
}

export const SNAPSHOT_REL = join("snapshots", "stores.json");

/** human summary: counts first, stateful unknowns named. */
export function formatStores(inv) {
  const lines = [
    `casu stores: ${inv.counts.entries} entries (${inv.counts.registered} registry properties, ${inv.counts.unregistered_live} unregistered live), live_checked=${inv.sources.live_checked}`,
    `  backup: ${Object.entries(inv.counts.by_backup_status).map(([k, v]) => `${k}=${v}`).join(" ")}`,
    `  kind: ${Object.entries(inv.counts.by_store_kind).map(([k, v]) => `${k}=${v}`).join(" ")}`,
  ];
  for (const [h, v] of Object.entries(inv.sources.live))
    lines.push(`  live ${h}: ${v.count} store files, ${v.bytes_total} bytes, generated ${v.generated_at}`);
  for (const [h, e] of Object.entries(inv.sources.live_errors))
    lines.push(`  live ${h}: UNREACHABLE (${e}); entries for that host are manifest-derived only`);
  lines.push(`  stateful, backup unknown (${inv.stateful_unknowns.length}): ${inv.stateful_unknowns.join(", ") || "none"}`);
  for (const e of inv.entries)
    lines.push(`  ${e.property}${e.registered ? "" : " [unregistered-live]"} kind=${e.store_kind} backup=${e.backup_status} loc=${e.location_class} verify=${e.verification_status}`);
  return lines.join("\n");
}
