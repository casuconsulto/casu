import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  formatTriSurface, triSurfaceCli, triSurfaceDebt,
} from "../src/tri-surface.js";
import { env, proj } from "./registry-fixture.js";

/** casu tri-surface stub: registry debt + known-extension
 * enumeration + manifest freshness. all local, no network. */
const ENTRY = proj("tri-surface", { prod: env(null) },
  { label: "tri-surface" }, { kind: "library",
    lazy: { mode: "static", cap_mb: 0 } });
const reg = (entry) => ({ projects: entry ? { "tri-surface": entry } : {} });

const fakeExtension = (service, ops) => ({
  extension: { service, declaration_version: 1, operations: ops },
  source: `src/${service}-operations.js`,
  manifest: `manifests/${service}-operations.json`,
  generate: () => ({ service, operations: ops.map((o) => o.name) }),
});
const op = (name) => ({ name, surfaces: ["cli", "mcp"],
  cli: { verb: name.split(".") }, api: null });

function rootWithManifests(known, contents) {
  const root = mkdtempSync(join(tmpdir(), "casu-tri-surface-"));
  mkdirSync(join(root, "manifests"));
  for (const [i, k] of known.entries())
    if (contents[i] !== null)
      writeFileSync(join(root, k.manifest),
        JSON.stringify(contents[i]));
  return root;
}

describe("casu tri-surface registry debt", () => {
  test("unregistered named", () => {
    const d = triSurfaceDebt(reg(null), { extensions: [] });
    expect(d.flags.map((f) => f.kind))
      .toEqual(["tri-surface-unregistered"]);
  });
  test("non-static laziness flagged: library has no process", () => {
    const d = triSurfaceDebt(reg(proj("tri-surface", { prod: env(null) },
      { label: "tri-surface" },
      { kind: "library", lazy: { mode: "always-on", reason: "no" } })),
      { extensions: [] });
    expect(d.flags.map((f) => f.kind))
      .toEqual(["tri-surface-lazy-unjustified"]);
  });
  test("registered static + fresh manifests clears debt", () => {
    const known = [fakeExtension("alpha", [op("alpha.list")])];
    const root = rootWithManifests(known, [known[0].generate()]);
    const d = triSurfaceDebt(reg(ENTRY), { extensions: known, root });
    expect(d.flags).toEqual([]);
    expect(d.extensions[0].manifest_state).toBe("fresh");
    expect(d.extensions[0].operations[0].tier).toBeNull();
  });
  test("missing and stale manifests named per service", () => {
    const known = [fakeExtension("alpha", [op("alpha.list")]),
      fakeExtension("beta", [op("beta.list")])];
    const root = rootWithManifests(known,
      [null, { service: "beta", operations: ["beta.old"] }]);
    const d = triSurfaceDebt(reg(ENTRY), { extensions: known, root });
    expect(d.flags.map((f) => f.kind)).toEqual([
      "tri-surface-manifest-missing", "tri-surface-manifest-stale"]);
    expect(d.flags[0].detail).toContain("alpha");
    expect(d.flags[1].detail).toContain("beta");
  });
  test("duplicate operation names across extensions fail by name", () => {
    const known = [fakeExtension("alpha", [op("shared.list")]),
      fakeExtension("beta", [op("shared.list")])];
    const root = rootWithManifests(known,
      known.map((k) => k.generate()));
    const d = triSurfaceDebt(reg(ENTRY), { extensions: known, root });
    expect(d.flags.map((f) => f.kind))
      .toEqual(["tri-surface-duplicate-operation"]);
    expect(d.flags[0].detail).toContain("shared.list");
  });
  test("cli list|doctor over known extensions, unknown refuses", () => {
    const known = [fakeExtension("alpha", [op("alpha.list")])];
    const root = rootWithManifests(known, [known[0].generate()]);
    const opts = { registry: reg(ENTRY), extensions: known, root };
    const list = triSurfaceCli(["list"], opts);
    expect(list.registered).toBe(true);
    expect(list.extensions[0].operations[0].name).toBe("alpha.list");
    expect(formatTriSurface(list)).toContain("alpha.list");
    const doc = triSurfaceCli(["doctor"], opts);
    expect(doc.ok).toBe(true);
    expect(doc.extensions[0].operations).toBe(1);
    const bad = triSurfaceCli(["frobnicate"], opts);
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("casu tri-surface list|doctor");
  });
  test("real known extensions: fetch + go, manifests fresh", () => {
    const d = triSurfaceDebt(reg(ENTRY));
    expect(d.extensions.map((e) => e.service))
      .toEqual(["delegate-fetch", "go"]);
    expect(d.flags).toEqual([]);
    const names = d.extensions.flatMap((e) =>
      e.operations.map((o) => o.name));
    expect(names).toContain("fetch.submit");
    expect(names).toContain("go.create");
  });
});
