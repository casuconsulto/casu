/**
 * casu examples/scaffold module — stage2 (oz approved order
 * 2026-12-19 17:29 cst): real bare-minimum example of every
 * taxonomy type under examples/, examples become templates.
 * `casu new <type> <name>` scaffolds from the base project
 * structure (copy + rename) instead of abstract manifesting a
 * template. fixtures live in the casu repo, not separate repos:
 * they inherit casu discord git logging, no separate enrollment,
 * no canonical hosts, no secrets. deployable types prove dev/
 * preview gates dry-run + local behavior; web examples ship
 * og/embed metadata + assets, non-web declare embed.exempt
 * (oz 2026-12-19 18:37 cst); live host deployment
 * applies when a scaffolded project enrolls in the registry
 * (dev public dns *.dev wildcard still owed porkbun).
 */
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, statSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { ROOT, inferTypeFromSignature, indexCheck, appendAudit } from "./casu.js";
import { evaluateDeploy, runTests } from "./deploy.js";
import { evaluateEmbed } from "./embed.js";

export const EXAMPLES_DIR = join(ROOT, "examples");

/** every taxonomy type: type string, example slug, proof route. */
export const EXAMPLE_TYPES = [
  { type: "static", slug: "static", proof: "deploy gates dev/preview dry-run + local file/health", deployEnvs: ["dev", "preview", "prod"] },
  { type: "ssr-module", slug: "ssr-module", proof: "deploy gates dev/preview dry-run + render", deployEnvs: ["dev", "preview", "prod"] },
  { type: "service", slug: "service", proof: "deploy gates dev/preview dry-run + handler health", deployEnvs: ["dev", "preview", "prod"] },
  { type: "delegate-backed", slug: "delegate-backed", proof: "package/test: job validation + local worker", deployEnvs: [] },
  { type: "library/cli", slug: "library-cli", proof: "package/test: import + cli argv", deployEnvs: [] },
  { type: "agent", slug: "agent", proof: "package/test: onboarding/kb/tools readable", deployEnvs: [] },
  { type: "system", slug: "system", proof: "package/test: policy allow/deny", deployEnvs: [] },
  { type: "corpus", slug: "corpus", proof: "package/test: records parse + schema validation", deployEnvs: [] },
  { type: "content", slug: "content", proof: "deploy gates dev/preview dry-run + render", deployEnvs: ["dev", "preview", "prod"] },
  { type: "client/app", slug: "client-app", proof: "package/test: app manifest + update-channel check", deployEnvs: [] },
  { type: "mcp-connector", slug: "mcp-connector", proof: "package/test: mcp.json endpoint/auth/tools + CONNECTOR.md declared", deployEnvs: [] },
];

/** resolve a type string or slug to its example entry, else null. */
export function exampleFor(typeOrSlug) {
  return EXAMPLE_TYPES.find((e) => e.type === typeOrSlug || e.slug === typeOrSlug) || null;
}

/** list example templates with manifest facts. */
export function listExamples() {
  return EXAMPLE_TYPES.map((e) => {
    const dir = join(EXAMPLES_DIR, e.slug);
    let manifest = null;
    try { manifest = JSON.parse(readFileSync(join(dir, "casu.json"), "utf8")); } catch { /* flagged in verify */ }
    return { ...e, dir, name: manifest?.name || null, tier: manifest?.tier || null,
      inferred_type: inferTypeFromSignature(dir) };
  });
}

/**
 * verify one example fixture: manifest type == declared ==
 * signature-inferred, required scaffold files, plug-in contract,
 * index coverage, optionally run its tests (counts read) and
 * dev/preview deploy-gate dry-runs for deployable types.
 */
export async function verifyExample(entry, opts = {}) {
  const dir = join(EXAMPLES_DIR, entry.slug);
  const problems = [];
  const required = ["index.md", "README.md", "casu.json", "casu-plugin.js", "package.json",
    "docs/index.md", "docs/code.md", "scripts/docgen.js", "scripts/index.md",
    "src/index.md", "tests/index.md"];
  for (const f of required) if (!existsSync(join(dir, f))) problems.push(`missing ${f}`);
  if (!readdirSync(join(dir, "tests")).some((f) => f.endsWith(".test.js"))) problems.push("no tests/*.test.js");
  let manifest = null;
  try { manifest = JSON.parse(readFileSync(join(dir, "casu.json"), "utf8")); }
  catch { problems.push("casu.json unparseable"); }
  if (manifest) {
    if (manifest.type !== entry.type) problems.push(`manifest type ${manifest.type} != ${entry.type}`);
    for (const f of manifest.signature || []) if (!existsSync(join(dir, f))) problems.push(`missing signature ${f}`);
    if (manifest.canonical_host) problems.push("fixture must not declare a canonical host");
  }
  const inferred = inferTypeFromSignature(dir);
  if (inferred !== entry.type) problems.push(`signature inference ${inferred} != ${entry.type}`);
  const embed = evaluateEmbed({ name: manifest?.name, type: entry.type,
    tier: manifest?.tier, sourceDir: dir });
  if (!embed.declaration) problems.push("no embed declaration in casu.json (web metadata or exempt reason)");
  for (const f of embed.flags) problems.push(`${f.kind}: ${f.detail}`);
  let plugin = null;
  try { plugin = (await import(join(dir, "casu-plugin.js"))).default; }
  catch (e) { problems.push(`plug-in import failed: ${e.message}`); }
  if (plugin && plugin.type !== entry.type) problems.push(`plug-in type ${plugin.type} != ${entry.type}`);
  const idx = indexCheck(dir);
  if (idx.missing.length) problems.push(`index.md missing in: ${idx.missing.join(", ")}`);
  let tests = null;
  if (opts.runTests !== false) {
    tests = runTests(dir, opts);
    if (!tests.ran || tests.fail > 0) problems.push(`tests ${tests.pass} pass/${tests.fail} fail`);
  }
  let gates = null;
  if (entry.deployEnvs.length && opts.deployGates !== false) {
    gates = {};
    for (const env of entry.deployEnvs) {
      const r = evaluateDeploy({ projects: {} }, `casu-example-${entry.slug}`, env, {
        source: dir,
        entry: { label: `casu-example-${entry.slug}`, channels: ["dev", "preview"], source_dir: dir },
        approved: env === "preview" ? "oz approved stage2 example templates 2026-12-19" : null,
        tests: tests || undefined,
        flagOpts: { git: false, slug: "ozmos343/casu", discordFeeds: { registry: new Set(), misc: new Set(["ozmos343/casu"]) } },
      });
      gates[env] = { blocked: r.blocked, blockers: r.blockers.map((b) => b.kind),
        nags: r.nags.map((n) => n.kind), flags: r.flags.map((f) => f.kind), host: r.host };
      if (r.blocked) problems.push(`${env} gate blocked: ${gates[env].blockers.join(",")}`);
    }
  }
  return { type: entry.type, slug: entry.slug, proof: entry.proof, dir,
    embed: { applicable: embed.applicable, exempt: embed.exempt,
      reason: embed.reason, entry: embed.entry, problems: embed.problems },
    inferred_type: inferred, manifest_type: manifest?.type || null,
    plugin_type: plugin?.type || null, index_present: idx.present.length,
    tests, gates, problems, ok: problems.length === 0 };
}

/** verify every example; audit appended unless opts.noAudit. */
export async function verifyExamples(opts = {}) {
  const results = [];
  for (const e of EXAMPLE_TYPES) results.push(await verifyExample(e, opts));
  const out = { ok: results.every((r) => r.ok), examples: results,
    totals: { types: results.length,
      tests_pass: results.reduce((a, r) => a + (r.tests?.pass || 0), 0),
      tests_fail: results.reduce((a, r) => a + (r.tests?.fail || 0), 0) },
    owed: ["live dev/preview host deploy per scaffolded project at registry enrollment (fixtures are not registry properties; no canonical flips)",
      "*.dev dns wildcard owed porkbun; dev public verify fails honestly until then, box-local/preview proof only"] };
  if (!opts.noAudit) appendAudit({ verb: "examples-verify", ok: out.ok,
    types: results.map((r) => r.type), tests_pass: out.totals.tests_pass,
    tests_fail: out.totals.tests_fail }, opts.auditLog);
  return out;
}

/** walk a template dir: relative file list, skipping caches. */
export function templateFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === "__pycache__" || e.name === "node_modules" || e.name === ".git") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(relative(dir, p));
    }
  };
  walk(dir);
  return out.sort();
}

/**
 * scaffold a new project from an example base structure:
 * copy every file, rename casu-example-<slug> -> <name> in text
 * and file names, set tier in casu.json/package.json. dry-run
 * returns the plan and writes nothing. refuses a non-empty
 * target. git enrollment/registry/hosts are the next workpath
 * steps (casu workpath new-project), not done silently here.
 */
export function scaffold({ type, name, dir, dryRun = false, tier = "preview-only" } = {}) {
  const entry = exampleFor(type);
  if (!entry) return { ok: false, error: `unknown type ${type}; types: ${EXAMPLE_TYPES.map((e) => e.type).join(", ")}` };
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name || "")) return { ok: false, error: `invalid project name ${name}; lowercase letters/digits/hyphens` };
  const src = join(EXAMPLES_DIR, entry.slug);
  const target = resolve(dir || join(process.cwd(), name));
  const placeholder = `casu-example-${entry.slug}`;
  const files = templateFiles(src).map((f) => ({ from: f, to: f.split(placeholder).join(name) }));
  const plan = { ok: true, type: entry.type, slug: entry.slug, name, tier,
    from: src, dir: target, dry_run: !!dryRun, files: files.map((f) => f.to),
    next: ["git enrollment via gh (casu workpath git-enrollment)",
      "property creation: driver/new-project.py (one property, dev/preview/prod channels inherent + caddy)",
      "discord git logging evaluation (#git-misc/#git-projects public, #git-log registry)",
      "review casu.json embed.identity (title/description/canonical/og/twitter/favicon/theme) — scaffold renamed template identity, rendered metadata must match",
      "casu doctor verify (embed gate)"] };
  if (dryRun) return plan;
  if (existsSync(target) && readdirSync(target).length) {
    return { ok: false, error: `target ${target} exists and is not empty; refusing overwrite` };
  }
  for (const f of files) {
    const dest = join(target, f.to);
    mkdirSync(dirname(dest), { recursive: true });
    const raw = readFileSync(join(src, f.from));
    if (/\.(png|jpe?g|gif|webp|ico)$/i.test(f.from)) { writeFileSync(dest, raw); continue; }
    let text = raw.toString("utf8").split(placeholder).join(name);
    if (f.to === "casu.json" || f.to === "package.json") {
      const data = JSON.parse(text);
      if (f.to === "casu.json") {
        data.tier = tier;
        data.discord_git_logging = "owed: evaluate at git enrollment";
        // declared interfaces from birth (oz 2026-12-23): scan
        // reads these instead of inferring; edit as shape firms.
        if (!data.interfaces) data.interfaces =
          entry.type === "service" ? [{ kind: "http-api" }]
          : entry.type === "library/cli" ? [{ kind: "cli" }]
          : entry.type === "mcp-connector" ? [{ kind: "mcp" }]
          : entry.type === "corpus" ? [{ kind: "store" }] : [];
        // one property, channels inherent (oz 2027-01-01):
        // dev/preview/prod from birth, channel is a deploy
        // parameter, never twin properties.
        if (!data.channels) data.channels = {
          dev: { host: `${name}.dev.casuconsulto.click` },
          preview: { host: `${name}.preview.casuconsulto.click` },
          prod: { host: `${name}.casuconsulto.click`,
                  declared_only: true },
        };
        if (!data.mcp) data.mcp = entry.type === "mcp-connector"
          ? { status: "stub", endpoint: null }
          : { status: "none", endpoint: null };
      }
      if (data.casu) data.casu.tier = tier;
      text = JSON.stringify(data, null, 2) + "\n";
    }
    writeFileSync(dest, text);
  }
  return { ...plan, written: files.length,
    inferred_type: inferTypeFromSignature(target) };
}
