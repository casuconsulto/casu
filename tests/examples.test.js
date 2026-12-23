import { test, expect } from "bun:test";
import { mkdtempSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inferType, inferTypeFromSignature, flagProject, workpath, explain, ROOT } from "../src/casu.js";
import { EXAMPLE_TYPES, exampleFor, listExamples, verifyExamples, scaffold } from "../src/scaffold.js";
import { runTests } from "../src/deploy.js";

test("every taxonomy type has an example, signature inference matches", () => {
  expect(EXAMPLE_TYPES.map((e) => e.type)).toEqual([
    "static", "ssr-module", "service", "delegate-backed", "library/cli",
    "agent", "system", "corpus", "content", "client/app", "mcp-connector"]);
  for (const e of listExamples()) {
    expect(e.inferred_type).toBe(e.type);
    expect(existsSync(join(ROOT, "examples", e.slug, "casu-plugin.js"))).toBe(true);
  }
  expect(exampleFor("library/cli").slug).toBe("library-cli");
  expect(exampleFor("client-app").type).toBe("client/app");
  expect(exampleFor("nope")).toBeNull();
});

test("verify all examples: manifest/plugin/index/tests/gates, counts read", async () => {
  const r = await verifyExamples({ noAudit: true });
  expect(r.ok).toBe(true);
  expect(r.totals.types).toBe(11);
  expect(r.totals.tests_pass).toBe(22);
  expect(r.totals.tests_fail).toBe(0);
  for (const e of r.examples) {
    expect(e.problems).toEqual([]);
    if (e.gates) for (const env of ["dev", "preview"]) {
      expect(e.gates[env].blocked).toBe(false);
      expect(e.gates[env].nags).toEqual([]);
      expect(e.gates[env].flags).toEqual([]);
    }
  }
}, 60000);

test("doctor inference: signature wins over name, mismatch flags", () => {
  const dir = join(ROOT, "examples", "corpus");
  expect(inferType("whatever", { source_dir: dir })).toBe("corpus");
  expect(inferTypeFromSignature("/nonexistent")).toBeNull();
  const flags = flagProject("x", { type: "static", source_dir: dir },
    { git: false, slug: "ozmos343/casu", discordFeeds: { registry: new Set(), misc: new Set(["ozmos343/casu"]) } });
  expect(flags.map((f) => f.kind)).toContain("type-signature-mismatch");
  const clean = flagProject("x", { type: "corpus", source_dir: dir },
    { git: false, slug: "ozmos343/casu", discordFeeds: { registry: new Set(), misc: new Set(["ozmos343/casu"]) } });
  expect(clean).toEqual([]);
});

test("scaffold dry-run writes nothing, copy proof renames + tests pass", () => {
  const base = mkdtempSync(join(tmpdir(), "casu-scaffold-"));
  const dry = scaffold({ type: "service", name: "proof-service", dir: join(base, "proof-service"), dryRun: true });
  expect(dry.ok).toBe(true);
  expect(dry.files).toContain("proof-service.service");
  expect(existsSync(join(base, "proof-service"))).toBe(false);

  const target = join(base, "scaffold-proof");
  const real = scaffold({ type: "static", name: "scaffold-proof", dir: target });
  expect(real.ok).toBe(true);
  expect(real.inferred_type).toBe("static");
  expect(real.written).toBe(real.files.length);
  const manifest = JSON.parse(readFileSync(join(target, "casu.json"), "utf8"));
  expect(manifest.name).toBe("scaffold-proof");
  expect(manifest.discord_git_logging).toContain("owed");
  for (const f of real.files) {
    expect(readFileSync(join(target, f), "utf8")).not.toContain("casu-example-static");
  }
  const tests = runTests(target);
  expect(tests.pass).toBe(2);
  expect(tests.fail).toBe(0);
  expect(scaffold({ type: "static", name: "scaffold-proof", dir: target }).ok).toBe(false);
  expect(scaffold({ type: "nope", name: "x" }).ok).toBe(false);
  expect(scaffold({ type: "static", name: "Bad Name" }).ok).toBe(false);
  expect(readdirSync(target)).toContain("index.md");
}, 60000);

test("kb/workpath stage2 pointers", () => {
  expect(explain("examples").text).toContain("casu new");
  expect(workpath("example-templates").steps.join(" ")).toContain("casu examples verify");
  expect(workpath("new-project").steps.join(" ")).toContain("casu new <type> <name>");
});
