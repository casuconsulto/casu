#!/usr/bin/env bun
/**
 * casu cli — deterministic front gate and librarian for casuconsulto infrastructure.
 * doctor-core + stage1 deploy + stage2 examples/scaffold: explain, status, doctor, workpath, where, index, panel, deploy, examples, new.
 */
import { existsSync, readFileSync, readdirSync, appendFileSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
export const KB_DIR = join(ROOT, "kb");
export const AUDIT_LOG = join(ROOT, "audit", "audit.jsonl");
export const DEFAULT_REGISTRY = join(homedir(), "workspace/deploy-budget/registry.json");
const BACKEND_NAMES = ["ssr-host", "ssr-kit", "vercel-shim", "deploy-budget"];

/** expand a leading ~/ in a path. */
export function expandHome(p) { return p?.startsWith("~/") ? join(homedir(), p.slice(2)) : p; }

/** load the existing deployment registry manifests. casu reads, never reinvents. */
export function loadRegistry(path = process.env.CASU_REGISTRY || DEFAULT_REGISTRY) {
  const raw = readFileSync(path, "utf8");
  const data = JSON.parse(raw);
  return { path, meta: data._meta || {}, projects: data.projects || {} };
}

/**
 * infer project type from on-disk signature files (stage2
 * examples/templates): distinctive file combos per taxonomy
 * type, manifest casu.json deliberately ignored so inference is
 * independent proof. returns null when no strong signature.
 */
export function inferTypeFromSignature(sourceDir) {
  const dir = expandHome(sourceDir || "");
  if (!dir || !existsSync(dir)) return null;
  const has = (rel) => existsSync(join(dir, rel));
  const readJson = (rel) => { try { return JSON.parse(readFileSync(join(dir, rel), "utf8")); } catch { return null; } };
  if (has("app.json") && readJson("app.json")?.update_channel) return "client/app";
  if (has("delegate.json") && has("jobs")) return "delegate-backed";
  if (has("module.js") && has("templates") && has("lib")) return "ssr-module";
  if (has("data/records.jsonl") && has("data/schema.json")) return "corpus";
  if (has("onboarding.md") && has("kb") && has("tools.json")) return "agent";
  if (has("policy.md") && has("rules.json")) return "system";
  if (has("content") && has("src/render.js")) return "content";
  if (has("src/service.js") && readdirSync(dir).some((f) => f.endsWith(".service"))) return "service";
  const pkg = readJson("package.json");
  if (pkg?.bin && has("src/lib.js")) return "library/cli";
  if (has("index.html") && !has("src/service.js") && !has("module.js")) return "static";
  return null;
}

/** infer project type: declared, then signature, then name/host heuristics. */
export function inferType(name, p) {
  if (p.type) return p.type;
  const sig = p.source_dir ? inferTypeFromSignature(p.source_dir) : null;
  if (sig) return sig;
  if (/kinesys|pond|stems|render/.test(name)) return "delegate-backed";
  if (/corpus|lyrics-database|archive/.test(name)) return "corpus";
  if (/journal|essays|wiki|docs|daily|blog/.test(name)) return "content";
  if (/agent|onboarding/.test(name)) return "agent";
  if (/themes|registry|deploy|casu/.test(name)) return "system";
  if (p.service || p.preview_mode === "service") return "service";
  if (p.deploy_set || p.preview_set) return "static";
  return "static";
}

/** infer policy tier from canonical/preview exposure. */
export function inferTier(name, p) {
  if (p.tier) return p.tier;
  if (!p.canonical_host) return "preview-only";
  return "personal-canonical";
}

/** check git enrollment for a source dir via git + gh facts. read-only. */
export function gitState(sourceDir) {
  const dir = expandHome(sourceDir || "");
  if (!dir || !existsSync(dir)) return { exists: false, isRepo: false, remote: null, unpushed: null, dirty: null };
  const git = (args) => { try { return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 3000 }).trim(); } catch { return null; } };
  const top = git(["rev-parse", "--show-toplevel"]);
  if (!top) return { exists: true, isRepo: false, remote: null, unpushed: null, dirty: null };
  const remote = git(["remote", "get-url", "origin"]);
  const dirty = (git(["status", "--porcelain"]) || "").length > 0;
  let unpushed = null;
  const count = git(["rev-list", "--count", "@{upstream}..HEAD"]);
  if (count !== null && count !== "") unpushed = Number(count);
  return { exists: true, isRepo: true, top, remote, unpushed, dirty };
}

/** check gh cli availability/auth. read-only, no token values. */
export function ghState() {
  try {
    const out = execFileSync("gh", ["auth", "status"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] });
    return { available: true, authed: /Logged in/.test(out) };
  } catch (e) {
    const text = `${e.stdout || ""}${e.stderr || ""}`;
    return { available: existsSync("/usr/bin/gh"), authed: /Logged in/.test(text) };
  }
}

/** parse owner/repo slug from a github remote url, else null. */
export function repoSlug(remote) {
  const m = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec((remote || "").trim());
  return m ? m[1] : null;
}

/**
 * load discord git-feed verification sources from casu-gitlog: registry
 * allowlist seed (#git-log) + misc repos (#git-misc). local files only;
 * returns null when neither source is readable (feed state unverified).
 */
export function loadDiscordFeeds(dir = process.env.CASU_GITLOG_DIR || join(homedir(), "workspace/casu-gitlog")) {
  const read = (f) => { try { const v = JSON.parse(readFileSync(join(dir, f), "utf8")); return Array.isArray(v) ? v : null; } catch { return null; } };
  const registry = read("allowlist-seed.json"), misc = read("misc-repos.json");
  if (!registry && !misc) return null;
  return { registry: new Set(registry || []), misc: new Set(misc || []) };
}

/** flag one project: index/docs/tests/plug-in/vercel residue/backend leak/git enrollment. */
export function flagProject(name, p, opts = {}) {
  const flags = [];
  const dir = expandHome(p.source_dir || "");
  const has = (rel) => dir && existsSync(join(dir, rel));
  if (p.vercel_project || p.vercel_link_dir) flags.push({ kind: "vercel-residue", detail: `vercel_project=${p.vercel_project || p.vercel_link_dir}` });
  if ((p.deploy_set || []).some((x) => /vercel/.test(x)) || (p.preview_set || []).some((x) => /vercel/.test(x))) flags.push({ kind: "vercel-residue", detail: "vercel file in deploy/preview set" });
  for (const host of [p.canonical_host, p.preview_host]) {
    if (host && BACKEND_NAMES.some((b) => host.startsWith(b + "."))) flags.push({ kind: "backend-name-leak", detail: host });
  }
  if (!dir || !existsSync(dir)) flags.push({ kind: "source-missing", detail: p.source_dir || "no source_dir" });
  else {
    if (!has("index.md")) flags.push({ kind: "missing-index", detail: "no index.md at project root" });
    if (!has("README.md") && !has("readme.md") && !has("docs")) flags.push({ kind: "missing-docs", detail: "no README.md or docs/" });
    if (!has("tests") && !has("test") && !readdirSync(dir).some((f) => /_test\.|\.test\./.test(f))) flags.push({ kind: "missing-tests", detail: "no tests/ or test files" });
    if (!has("casu-plugin.js") && !has("casu/plugin.js") && !p.casu_plugin) flags.push({ kind: "missing-plugin", detail: "no vendored casu plug-in declared" });
    const sigType = inferTypeFromSignature(dir);
    if (p.type && sigType && sigType !== p.type) flags.push({ kind: "type-signature-mismatch", detail: `declared ${p.type}, signature infers ${sigType}; fix manifest or structure (casu explain examples)` });
  }
  let slug = opts.slug || null;
  if (opts.git !== false) {
    const g = gitState(p.source_dir);
    slug = slug || repoSlug(g.remote);
    if (g.exists && !g.isRepo) flags.push({ kind: "not-in-git", detail: "source dir is not a git repo; enroll via casu workpath git-enrollment (gh)" });
    if (g.isRepo && !g.remote) flags.push({ kind: "git-no-remote", detail: "git repo without origin remote; gh repo create / remote add via casu" });
    if (g.unpushed > 0) flags.push({ kind: "git-unpushed", detail: `${g.unpushed} unpushed commit(s)` });
    if (g.remote && !/github\.com[:/]ozmos343\//.test(g.remote) && !/github\.com[:/]tacitus343\//.test(g.remote)) flags.push({ kind: "git-remote-mismatch", detail: `origin not ozmos343/tacitus343: ${g.remote}` });
  }
  const feeds = opts.discordFeeds !== undefined ? opts.discordFeeds : loadDiscordFeeds();
  if (!feeds) flags.push({ kind: "discord-git-logging-unverified", detail: "casu-gitlog feed sources unreadable; verify #git-log/#git-misc enrollment" });
  else if (!slug) flags.push({ kind: "discord-git-logging-unverified", detail: "no github remote slug to check against casu-gitlog feeds" });
  else if (!feeds.registry.has(slug) && !feeds.misc.has(slug)) flags.push({ kind: "discord-git-logging-missing", detail: `${slug} in neither casu-gitlog registry allowlist (#git-log) nor misc-repos (#git-misc); enroll via git-enrollment workpath` });
  return flags;
}

/** build status summary from registry. */
export function status(registry) {
  const names = Object.keys(registry.projects);
  const byType = {}, byTier = {};
  for (const [name, p] of Object.entries(registry.projects)) {
    byType[inferType(name, p)] = (byType[inferType(name, p)] || 0) + 1;
    byTier[inferTier(name, p)] = (byTier[inferTier(name, p)] || 0) + 1;
  }
  return { registry: registry.path, manifest_version: registry.meta.manifest_version || null, projects: names.length, byType, byTier, gh: ghState() };
}

/** run doctor inventory and debt ledger. read-only except audit append when requested. */
export function doctor(registry, opts = {}) {
  const projects = [];
  const debt = {};
  const flagOpts = opts.discordFeeds !== undefined ? opts : { ...opts, discordFeeds: loadDiscordFeeds() };
  for (const [name, p] of Object.entries(registry.projects)) {
    const flags = flagProject(name, p, flagOpts);
    for (const f of flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
    projects.push({ name, type: inferType(name, p), tier: inferTier(name, p), canonical_host: p.canonical_host || null, preview_host: p.preview_host || null, source_dir: p.source_dir || null, flags });
  }
  const gh = ghState();
  const result = { projects: projects.length, gh, debt, ledger: Object.entries(debt).sort((a, b) => b[1] - a[1]).map(([kind, count]) => ({ kind, count, deadline: deadlineFor(kind) })), items: projects };
  if (opts.audit) appendAudit({ verb: "doctor", projects: result.projects, debt, gh_authed: gh.authed });
  return result;
}

/** casu policy deadline per flag kind. casu enforces, projects do not move goalposts. */
export function deadlineFor(kind) {
  if (kind === "backend-name-leak" || kind === "not-in-git") return "prod: immediate block";
  if (kind.startsWith("git-")) return "preview: generous; prod: strict";
  if (kind === "vercel-residue") return "core migration wave 0";
  return "preview: generous flag; prod: immediate block for docs/tests";
}

/** list kb topics. */
export function kbTopics() { return readdirSync(KB_DIR).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, "")).sort(); }

/** explain a kb topic. markdown truth, provenance in file. */
export function explain(topic) {
  if (!topic) return { topics: kbTopics() };
  const file = join(KB_DIR, `${topic}.md`);
  if (!existsSync(file)) return { error: `unknown topic ${topic}`, topics: kbTopics() };
  return { topic, text: readFileSync(file, "utf8") };
}

/** workpath definitions: steps, prereqs, route, verification, audit, rollback. */
export const WORKPATHS = {
  "doctor-core": { purpose: "inventory core infrastructure and debt", prerequisites: ["registry readable", "gh auth checked"], steps: ["casu status", "casu doctor --json", "read debt ledger counts", "assign fix workpaths by tier"], route: "vm local", verification: "counts read, flags grouped, audit appended", audit: "doctor record", rollback: "read-only, none" },
  "deploy-routes": { purpose: "stage1 deploy routes proof: dev unlimited nag, preview oz-approved gates, prod strict block, rollback redeploy (oz approved 2026-12-19 17:29 cst)", prerequisites: ["registry manifest with dev/preview channels", "tests counts read", "docs/index checked", "oz approval recorded for dev->preview"], steps: ["casu deploy <project> dev", "casu deploy <project> preview --approved \"<oz words>\"", "casu deploy <project> prod (block proof, canonical flip withheld)", "casu deploy rollback <project> preview", "verify token/health each route", "audit"], route: "casu deploy module -> driver dev/preview channels, no vercel", verification: "token observed live public (dev box-local until *.dev dns) + health ok + audit", audit: "deploy + deploy-rollback records", rollback: "casu deploy rollback <project> <dev|preview> redeploys previous known-good, new token" },
  "deploy-preview": { purpose: "deploy candidate to preview through driver, oz-approved promotion", prerequisites: ["doctor clean or flags accepted with generous deadline", "tests counts read", "docs/index present or flagged", "oz approval recorded"], steps: ["casu doctor <project>", "casu explain environments", "casu deploy <project> preview --approved \"<oz words>\"", "verify token/health", "audit"], route: "casu deploy module -> driver preview channel", verification: "token observed live + health 200", audit: "deploy record", rollback: "casu deploy rollback <project> preview" },
  "cloudzy-to-ec2": { purpose: "plan cloudzy counterpart/migration to ec2, payment unreliable, no execution without oz go", prerequisites: ["casu doctor inventory cloudzy-hosted properties", "delegate routing/registry vs piece delegation logic decided", "ec2 capacity/resource guardrails checked"], steps: ["inventory cloudzy services/previews/caddy/dns", "classify move/stay/delegate per property", "casu delegate routing table in registry", "preview counterparts on ec2", "dns/switch per property with rollback", "decommission cloudzy only after verification"], route: "casu delegates + driver service", verification: "token/health per property, dns observed, rollback tested", audit: "migration record per property", rollback: "dns/switch back to cloudzy while retained" },
  "kinetic-video": { purpose: "kinetic typography video artifact", prerequisites: ["casu explain delegates", "delegate status current"], steps: ["query workpath", "route vm or delegate, never ec2 heavy render", "render", "verify artifact", "audit"], route: "vm/delegate list from casu delegates", verification: "artifact exists, duration/resolution checked", audit: "job record", rollback: "kill job, redo at safe size" },
  "new-project": { purpose: "onboard new project casu-legible from birth, scaffolded from a real example base structure", prerequisites: ["type template chosen (casu examples)", "tier declared"], steps: ["casu new <type> <name> --dry-run, then casu new <type> <name> (copies examples/<slug>, renames)", "bun test + bun run docgen in scaffold", "git enrollment via gh (see git-enrollment)", "registry entry", "dev/preview hosts", "discord git logging setup/evaluation", "casu doctor verify type-signature + flags"], route: "vm local + gh", verification: "doctor flags only accepted debt, signature inference matches declared type", audit: "scaffold + onboarding records", rollback: "delete scaffold before registry/hosts" },
  "example-templates": { purpose: "stage2 example templates every taxonomy type: real bare-minimum fixtures that become templates (oz approved order 2026-12-19 17:29 cst)", prerequisites: ["stage1 deploy routes proven", "taxonomy kb current"], steps: ["casu examples (list types/slugs/proof routes)", "casu examples verify (manifest/plugin/index/signature inference, tests counts, dev/preview gate dry-runs deployable types)", "casu new <type> <name> --dry-run then real copy proof one type", "docs/kb/spec/index updated, commits pushed batched"], route: "examples/ maintained fixtures in casu repo, no separate repos, inherit casu discord git logging", verification: "10/10 types verify ok, test counts read, scaffold copy tests pass + inference matches", audit: "examples-verify + scaffold records", rollback: "git revert fixture/scaffold commits; no canonical/hosts touched" },
  "git-enrollment": { purpose: "enroll project into git through gh, deterministic", prerequisites: ["gh auth status ok", "index/docs/tests scaffold present", "public/private decided (public default)"], steps: ["git init", "initial commit batched feature set", "gh repo create ozmos343/<name> --public --source=. --remote=origin", "git push -u origin main", "discord git logging: public non-registry -> #git-misc + #git-projects via casu-gitlog, registry -> #git-log", "branch/environment policy: main, dev/preview/prod gates", "casu doctor verify remote/unpushed/feed"], route: "gh cli, no manual web steps", verification: "gh repo view, git status clean, upstream set, doctor git flags clear", audit: "enrollment record", rollback: "gh repo delete only oz call; local repo retained" },
};

/** query a workpath by name. */
export function workpath(name) {
  if (!name) return { workpaths: Object.keys(WORKPATHS) };
  return WORKPATHS[name] ? { name, ...WORKPATHS[name] } : { error: `unknown workpath ${name}`, workpaths: Object.keys(WORKPATHS) };
}

/** where is a project/topic: registry facts + kb/workpath pointers. */
export function where(registry, query) {
  if (!query) return { error: "usage: casu where <project|topic>" };
  const p = registry.projects[query];
  if (p) return { project: query, type: inferType(query, p), tier: inferTier(query, p), source_dir: p.source_dir, canonical_host: p.canonical_host || null, preview_host: p.preview_host || null, git: gitState(p.source_dir) };
  if (kbTopics().includes(query)) return { topic: query, kb: `kb/${query}.md` };
  return { error: `not found: ${query}` };
}

/** check index.md coverage under a root (default casu repo). */
export function indexCheck(root = ROOT) {
  const missing = [], present = [];
  const walk = (dir, rel) => {
    if (rel.includes("node_modules") || rel.includes(".git") || rel.includes("preview-dist") || rel.includes("__pycache__")) return;
    (existsSync(join(dir, "index.md")) ? present : missing).push(rel || ".");
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) walk(join(dir, e.name), rel ? `${rel}/${e.name}` : e.name);
  };
  walk(root, "");
  return { root, present, missing };
}

/** append audit record. append-only jsonl, secret/private excluded at write. */
export function appendAudit(record, log = AUDIT_LOG) {
  mkdirSync(dirname(log), { recursive: true });
  const entry = { ts: new Date().toISOString(), agent: "tacitus", ...record };
  entry.hash = createHash("sha256").update(JSON.stringify(entry)).digest("hex").slice(0, 16);
  appendFileSync(log, JSON.stringify(entry) + "\n");
  return entry;
}

/** cli entry. human summary default, --json structured. panel verb starts read/audit admin panel. */
export async function main(argv = process.argv.slice(2)) {
  const json = argv.includes("--json");
  const args = argv.filter((a) => a !== "--json");
  const [verb, arg] = args;
  let out;
  try {
    if (verb === "explain") out = explain(arg);
    else if (verb === "workpath") out = workpath(arg);
    else if (verb === "index") out = indexCheck(arg ? resolve(arg) : ROOT);
    else if (verb === "status") out = status(loadRegistry());
    else if (verb === "doctor") { const r = doctor(loadRegistry(), { audit: true }); out = arg ? { ...r, items: r.items.filter((i) => i.name === arg) } : r; }
    else if (verb === "where") out = where(loadRegistry(), arg);
    else if (verb === "panel") { const { startPanel } = await import("./panel.js"); startPanel(arg ? { port: Number(arg) } : {}); return 0; }
    else if (verb === "examples") {
      const { listExamples, verifyExamples } = await import("./scaffold.js");
      out = arg === "verify"
        ? await verifyExamples({ runTests: !args.includes("--no-tests") })
        : { examples: listExamples().map(({ dir, ...e }) => e), verify: "casu examples verify" };
    }
    else if (verb === "new" || verb === "scaffold") {
      const { scaffold } = await import("./scaffold.js");
      const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
      out = scaffold({ type: arg, name: args[2], dir: flag("--dir") || undefined,
        dryRun: args.includes("--dry-run"), tier: flag("--tier") || undefined });
      if (out.ok && !out.dry_run) appendAudit({ verb: "scaffold", type: out.type, name: out.name, dir: out.dir, files: out.written });
    }
    else if (verb === "deploy") {
      const { deployProject, rollbackProject } = await import("./deploy.js");
      const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
      const opts = { approved: flag("--approved"), what: flag("--what"),
        source: flag("--source") || undefined,
        dryRun: args.includes("--dry-run"), skipTests: args.includes("--skip-tests") };
      if (arg === "rollback") out = await rollbackProject(loadRegistry(), args[2], args[3] || "preview", opts);
      else out = await deployProject(loadRegistry(), arg, args[2] || "preview", opts);
    }
    else out = { error: "usage: casu explain|status|doctor|workpath|where|index|panel|deploy|examples|new [arg] [--json]; examples: casu examples [verify]; new: casu new <type> <name> [--dir <path>] [--tier <tier>] [--dry-run]; deploy: casu deploy <project> <dev|preview|prod> [--approved \"...\"] [--source <dir>] [--dry-run] | casu deploy rollback <project> [dev|preview]", verbs: ["explain", "status", "doctor", "workpath", "where", "index", "panel", "deploy", "examples", "new"] };
  } catch (e) { out = { error: String(e.message || e) }; }
  if (json || verb === "explain" && out.text) console.log(out.text || JSON.stringify(out, null, 2));
  else if (verb === "doctor") { console.log(`casu doctor: ${out.projects} projects, gh authed=${out.gh?.authed}`); for (const l of out.ledger || []) console.log(`  ${l.kind}: ${l.count} (${l.deadline})`); }
  else if (verb === "status") console.log(`casu status: ${out.projects} projects, manifest v${out.manifest_version}, types=${JSON.stringify(out.byType)}, tiers=${JSON.stringify(out.byTier)}, gh authed=${out.gh?.authed}`);
  else console.log(JSON.stringify(out, null, 2));
  return out.error || out.blocked || out.ok === false ? 1 : 0;
}

if (import.meta.main) main().then((code) => { if (!process.argv.includes("panel")) process.exit(code); });
