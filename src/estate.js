/**
 * casu estate (one-process bun estate slice 6, spec
 * one-process-bun-estate): the module enumeration surface.
 * deploy-budget router/modules/<name>/manifest.js is the
 * declaration; router/estate.mjs generates
 * modules-enumeration.json from it; this verb, casu doctor, the
 * infra panel sidebar section, and casu-mcp casu_estate_modules
 * all read that one enumeration — never a hand-maintained list.
 * secret values never enter it (env_needs names/flags only).
 * doctor rules over tenant code (process.env ban, internals
 * import ban, manifest completeness) run in deploy-budget
 * `bun router/estate.mjs --doctor`; casu doctor re-checks the
 * enumeration rows it can verify sync-cheap and names the rest.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const ESTATE_USAGE =
  "casu estate modules|doctor [--json] (one-process bun estate enumeration; manifests are source)";

const CANDIDATES = [
  process.env.CASU_ESTATE_ENUMERATION,
  join(homedir(), "workspace/deploy-budget/router/modules-enumeration.json"),
  "/home/ubuntu/host-router/router/modules-enumeration.json",
].filter(Boolean);

/** load the enumeration, or null naming every path tried. */
export function loadEstateEnumeration(opts = {}) {
  const paths = opts.path ? [opts.path] : CANDIDATES;
  for (const p of paths) {
    if (!existsSync(p)) continue;
    try {
      const data = JSON.parse(readFileSync(p, "utf8"));
      if (Array.isArray(data.modules)) return { path: p, ...data };
    } catch { /* unreadable candidate: try the next, named below */ }
  }
  return { path: null, modules: null, tried: paths };
}

/** admin/store declarations (enricher-modules, oz 2026-12-28):
 * enumeration modules[] may carry admin:{extension,sections}
 * and store:{tables:[{name,writable}]}. normalized here so the
 * panel mounts and any other reader share one shape; absent or
 * empty declaration = null, never invented. */
const declName = (x) => typeof x === "string" ? x
  : (x?.name || x?.id || x?.label || null);
export function normalizeAdmin(admin) {
  if (!admin || typeof admin !== "object") return null;
  const sections = (Array.isArray(admin.sections) ? admin.sections : [])
    .map(declName).filter(Boolean);
  if (!admin.extension && !sections.length) return null;
  return { extension: !!admin.extension, sections };
}
export function normalizeStore(store) {
  if (!store || typeof store !== "object") return null;
  const tables = (Array.isArray(store.tables) ? store.tables : [])
    .map((t) => { const name = declName(t);
      return name ? { name, writable: !!(t && typeof t === "object" && t.writable) } : null; })
    .filter(Boolean);
  return tables.length ? { tables } : null;
}

export function estateModules(opts = {}) {
  const e = loadEstateEnumeration(opts);
  if (!e.modules) return { ok: false, cmd: "modules",
    error: `estate enumeration not found (tried ${e.tried.join(", ")}); generate: bun router/estate.mjs --write in deploy-budget`,
    flags: [{ kind: "estate-enumeration-missing",
      detail: e.tried.join(", ") }] };
  return { ok: true, cmd: "modules", path: e.path,
    hot_cap_mb: e.hot_cap_mb, totals: e.totals,
    modules: e.modules.map((m) => ({
      name: m.name, isolation: m.isolation,
      handler_style: m.handler_style, cap_mb: m.cap_mb,
      hosts: m.hosts, host_dispatch: m.host_dispatch,
      envs: Object.keys(m.envs || {}),
      operations: (m.operations || []).map((o) => o.name),
      env_needs: (m.env_needs || []).map((n) => n.name),
      admin: normalizeAdmin(m.admin),
      store: normalizeStore(m.store),
    })) };
}

/** doctor debt, sync only: enumeration present, every row
 * complete (hosts/paths/operations/env_needs/notes), paste
 * registered once it declares host_dispatch. tenant-code rules
 * are deploy-budget estate doctor's, named not duplicated. */
export function estateDebt(registry, opts = {}) {
  const e = loadEstateEnumeration(opts);
  const flags = [];
  if (!e.modules) {
    flags.push({ kind: "estate-enumeration-missing",
      detail: `no modules-enumeration.json (tried ${e.tried.join(", ")})` });
    return { flags, modules: 0, path: null };
  }
  for (const m of e.modules) {
    const miss = [];
    if (!m.hosts?.length) miss.push("hosts");
    if (!m.paths?.length) miss.push("paths");
    if (!m.operations?.length) miss.push("operations");
    if (!Array.isArray(m.env_needs)) miss.push("env_needs");
    if (!m.notes) miss.push("notes");
    if (miss.length) flags.push({ kind: "estate-manifest",
      detail: `${m.name} incomplete: ${miss.join(", ")}` });
    if (m.host_dispatch && registry
        && !registry.projects?.[m.name])
      flags.push({ kind: "estate-unregistered",
        detail: `${m.name} declares host_dispatch (${m.hosts.join(", ")}) but has no registry entry` });
  }
  return { flags, modules: e.modules.length, path: e.path,
    totals: e.totals, hot_cap_mb: e.hot_cap_mb };
}

export function estateCli(args, opts = {}) {
  const cmd = args[0] || "modules";
  if (cmd === "modules") return estateModules(opts);
  if (cmd === "doctor") {
    const debt = estateDebt(opts.registry, opts);
    return { ok: debt.flags.length === 0, cmd: "doctor", ...debt,
      tenant_code_rules: "deploy-budget: bun router/estate.mjs --doctor (estate-process-env, estate-internals, estate-manifest)" };
  }
  return { ok: false, cmd, error: `unknown estate cmd: ${cmd} (known: modules, doctor)` };
}

export function formatEstate(out) {
  if (out.cmd === "doctor")
    return out.flags.length
      ? out.flags.map((f) => `▲ ${f.kind}: ${f.detail}`).join("\n")
      : `● estate: ${out.modules} modules enumerated, rows complete (${out.path})`;
  if (!out.ok) return `▲ ${out.error}`;
  const lines = [`estate: ${out.totals.modules} modules, `
    + `${out.totals.operations} operations, hot cap ${out.hot_cap_mb}mb `
    + `(serveable caps ${out.totals.serveable_cap_mb}mb)`];
  for (const m of out.modules)
    lines.push(`  ${m.name} ${m.isolation}/${m.handler_style} cap${m.cap_mb} `
      + `${m.hosts.join(",")}${m.host_dispatch ? " [host-dispatch]" : ""} `
      + `ops:${m.operations.length}`);
  return lines.join("\n");
}

/** infra panel section body (sidebar derives from the panel
 * section registry; this is the enumeration rendered, compact
 * rows, shape+text not color alone). */
export function renderEstateSection(esc, opts = {}) {
  const out = estateModules(opts);
  if (!out.ok)
    return `<p>▲ estate enumeration unavailable: ${esc(out.error)}</p>`;
  const rows = out.modules.map((m) =>
    `<div><strong>${esc(m.name)}</strong> ${esc(m.isolation)}/${esc(m.handler_style)} `
    + `cap${m.cap_mb} · ${esc(m.hosts.join(", "))}`
    + `${m.host_dispatch ? " · ◆ host-dispatch" : ""} · ops ${m.operations.length}</div>`)
    .join("");
  return `<p>■ ${out.totals.modules} modules · ${out.totals.operations} operations · `
    + `hot cap ${out.hot_cap_mb}mb · serveable caps ${out.totals.serveable_cap_mb}mb</p>${rows}`;
}

/** infra mounts for the admin/store surfaces (enricher-modules,
 * oz 2026-12-28): one declaration, two mount points — the
 * property-local /admin and /admin/store, and these
 * estate-aggregated panes inside infra chrome. the pane is a
 * property selector populated from the enumeration plus an
 * iframe to the same rendered surface at the aggregated mount
 * on the api face (https://api.casuconsulto.click/host-router
 * /admin?property=<name>, .../admin/store?property=<name>) —
 * the infra host is served by this panel via caddy, not through
 * host-router, so same-origin /admin there 404s (live proof
 * 2026-12-28);
 * never a second implementation. properties declaring the
 * surface are listed; when no module declares it yet, every
 * module with hosts is listed and the pane says so. */
export const ADMIN_MOUNTS = {
  admin: { path: "https://api.casuconsulto.click/host-router/admin", noun: "admin" },
  datastore: { path: "https://api.casuconsulto.click/host-router/admin/store", noun: "datastore" },
};
export function mountProperties(kind, opts = {}) {
  const out = estateModules(opts);
  if (!out.ok) return { ok: false, error: out.error, properties: [] };
  const declared = out.modules.filter((m) =>
    kind === "admin" ? m.admin : m.store);
  const fallback = declared.length === 0;
  const rows = fallback
    ? out.modules.filter((m) => m.hosts?.length)
    : declared;
  return { ok: true, fallback, properties: rows.map((m) => ({
    name: m.name,
    detail: kind === "admin"
      ? (m.admin?.sections.length
          ? `sections: ${m.admin.sections.join(", ")}`
          : m.admin ? "extension" : (m.hosts || []).join(", "))
      : (m.store
          ? `tables: ${m.store.tables.map((t) =>
              `${t.name} (${t.writable ? "writable" : "read-only"})`).join(", ")}`
          : (m.hosts || []).join(", ")),
  })) };
}
export function renderAdminMountSection(esc, kind, opts = {}) {
  const mount = ADMIN_MOUNTS[kind];
  if (!mount) throw new Error(`unknown admin mount: ${kind} (known: ${Object.keys(ADMIN_MOUNTS).join(", ")})`);
  const { ok, error, fallback, properties } = mountProperties(kind, opts);
  if (!ok)
    return `<p>▲ estate enumeration unavailable: ${esc(error)}</p>`;
  const options = properties.map((p) =>
    `<option value="${esc(p.name)}">${esc(p.name)} — ${esc(p.detail)}</option>`).join("");
  const search = `${kind} ${mount.noun} property ${properties.map((p) => `${p.name} ${p.detail}`).join(" ")}`.toLowerCase();
  return `<div class="mount-pane" data-search-item data-search="${esc(search)}">`
    + (fallback
      ? `<p class="muted">▸ no ${mount.noun} declarations in the enumeration yet — listing every module with hosts</p>` : "")
    + `<label class="mount-field">property`
    + `<select data-admin-mount="${kind}" data-mount-path="${mount.path}" aria-label="${mount.noun} property">`
    + `<option value="">▸ select a property (${properties.length} ${fallback ? "modules" : "declared"})</option>${options}</select></label>`
    + `<p class="mount-status" data-mount-status="${kind}" role="status" aria-live="polite">▸ no property selected</p>`
    + `<p><a data-mount-open="${kind}" href="${mount.path}" hidden>↗ open full page</a></p>`
    + `<iframe class="mount-frame" data-mount-frame="${kind}" title="${mount.noun} surface" hidden></iframe>`
    + `</div>`;
}
