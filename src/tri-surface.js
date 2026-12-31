/**
 * casu tri-surface (kb tri-surface). born-visible stub for the
 * tri-surface library (casuconsulto/tri-surface, spec specs repo
 * tri-surface.md): the library is not a service — no host, no
 * process — so the verb enumerates what casu knows: the declared
 * extensions in this tree (fetch, go; hand-built prototypes and
 * the library's first conformance candidates) and their generated
 * manifests. doctor is registry + manifest-freshness debt by
 * name, sync-cheap, no network. retrofit queue, go library
 * slice, and discord git-feed registration are owed items named
 * in kb tri-surface / the registry entry, not doctor flags —
 * doctor flags only state it can verify here.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FETCH_EXTENSION, generateManifest as fetchManifest,
} from "./fetch-operations.js";
import {
  GO_EXTENSION, generateManifest as goManifest,
} from "./go-operations.js";
import { primaryComponent } from "./registry.js";

export const TRI_SURFACE_USAGE =
  "casu tri-surface list|doctor (kb tri-surface; declared extensions + manifest freshness)";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** extensions casu knows, by declaration in this tree. a service
 * adopting tri-surface adds its declaration here (or, once the
 * library loader lands in casu, registers its vendored extension)
 * — casu learns operations from the declaration, never up front. */
export const KNOWN_EXTENSIONS = [
  { extension: FETCH_EXTENSION, source: "src/fetch-operations.js",
    manifest: "manifests/fetch-operations.json",
    generate: () => fetchManifest() },
  { extension: GO_EXTENSION, source: "src/go-operations.js",
    manifest: "manifests/go-operations.json",
    generate: () => goManifest() },
];

/** registry entry for tri-surface, or null. */
export function triSurfaceEntry(registry) {
  const p = registry?.projects?.["tri-surface"];
  return p ? primaryComponent("tri-surface", p) : null;
}

function manifestState(known, root) {
  const path = join(root, known.manifest);
  if (!existsSync(path)) return "missing";
  let onDisk;
  try { onDisk = JSON.parse(readFileSync(path, "utf8")); }
  catch { return "stale"; }
  return JSON.stringify(onDisk) === JSON.stringify(known.generate())
    ? "fresh" : "stale";
}

function extensionView(known, root) {
  return {
    service: known.extension.service,
    declaration_version: known.extension.declaration_version,
    source: known.source,
    manifest: known.manifest,
    manifest_state: manifestState(known, root),
    operations: known.extension.operations.map((op) => ({
      name: op.name,
      surfaces: op.surfaces,
      // hand-built prototypes predate declared tiers; null is
      // the honest value until they conform onto the library.
      tier: op.tier ?? null,
      cli: op.cli?.verb?.join(" ") || null,
      api: op.api ? `${op.api.method} ${op.api.path}` : null,
    })),
  };
}

/** doctor debt, sync-cheap: registration + laziness shape +
 * manifest freshness + duplicate operation names across known
 * extensions, all read from the registry and this tree. */
export function triSurfaceDebt(registry, opts = {}) {
  const root = opts.root || ROOT;
  const known = opts.extensions || KNOWN_EXTENSIONS;
  const flags = [];
  const entry = triSurfaceEntry(registry);
  if (!entry)
    flags.push({ kind: "tri-surface-unregistered",
      detail: "no tri-surface entry in deploy-budget registry" });
  else if (entry.lazy?.mode !== "static")
    flags.push({ kind: "tri-surface-lazy-unjustified",
      detail: "registry lazy declaration must be static cap 0 (library: no process, no host, consumers import/vendor it)" });
  const extensions = known.map((k) => extensionView(k, root));
  for (const ext of extensions) {
    if (ext.manifest_state === "missing")
      flags.push({ kind: "tri-surface-manifest-missing",
        detail: `${ext.service}: ${ext.manifest} absent; regenerate from ${ext.source}, never hand-write` });
    else if (ext.manifest_state === "stale")
      flags.push({ kind: "tri-surface-manifest-stale",
        detail: `${ext.service}: ${ext.manifest} != declaration in ${ext.source}; regenerate and commit the diff` });
  }
  const seen = new Map();
  for (const ext of extensions)
    for (const op of ext.operations) {
      if (seen.has(op.name))
        flags.push({ kind: "tri-surface-duplicate-operation",
          detail: `${op.name} declared by both ${seen.get(op.name)} and ${ext.service}; operation names are unique fleet-wide` });
      else seen.set(op.name, ext.service);
    }
  return { flags, entry, extensions };
}

export function triSurfaceList(registry, opts = {}) {
  const { flags, entry, extensions } = triSurfaceDebt(registry, opts);
  return { ok: !!entry, cmd: "list", registered: !!entry,
    label: entry?.label || null, lazy: entry?.lazy || null,
    extensions, flags };
}

export function triSurfaceDoctor(registry, opts = {}) {
  const { flags, entry, extensions } = triSurfaceDebt(registry, opts);
  return { ok: flags.length === 0, cmd: "doctor",
    registered: !!entry,
    extensions: extensions.map(({ operations, ...rest }) => ({
      ...rest, operations: operations.length })),
    flags };
}

export function triSurfaceCli(args = [], opts = {}) {
  const cmd = args[0] || "list";
  if (cmd === "list") return triSurfaceList(opts.registry || null, opts);
  if (cmd === "doctor") return triSurfaceDoctor(opts.registry || null, opts);
  return { ok: false, cmd, error: TRI_SURFACE_USAGE, flags: [] };
}

export function formatTriSurface(out) {
  const lines = [
    `casu tri-surface ${out.cmd}: registered=${out.registered}`];
  for (const ext of out.extensions || []) {
    const ops = Array.isArray(ext.operations)
      ? ext.operations : null;
    lines.push(`  ${ext.service} (declaration v${ext.declaration_version}, ${ext.source}): manifest ${ext.manifest_state}, ${ops ? ops.length : ext.operations} operations`);
    for (const op of ops || [])
      lines.push(`    ${op.name} [${op.surfaces.join("+")}] tier=${op.tier ?? "undeclared"}`
        + (op.cli ? ` cli="casu ${op.cli}"` : "")
        + (op.api ? ` api="${op.api}"` : " api=none"));
  }
  for (const f of out.flags || [])
    lines.push(`  ▲ ${f.kind}: ${f.detail}`);
  if (out.error) lines.push(`  ${out.error}`);
  return lines.join("\n");
}
