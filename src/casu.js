#!/usr/bin/env bun
/**
 * casu cli — deterministic front gate and librarian for casuconsulto infrastructure.
 * doctor-core + stage1 deploy + stage2 examples/scaffold + stage3 problems/advisory/decide + stage4 cloudzy counterpart/migration plan + stage5 canonical/auth criterion + rag v1 (two corpora one engine, kb rag): explain, status, doctor, workpath, where, index, panel, deploy, examples, new, problems, advisory, decide, cloudzy, canonical, ssh, rag, host audit, live registry/doctor publish, cloudzy watch, per-property store inventory (g2), dns core + provider adapters (kb dns), delegate model v1 verb (kb delegates).
 */
import { existsSync, readFileSync, readdirSync, appendFileSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { hostingFor } from "./migration.js";
import { assertRegistryV2, envOf, hostOf, primaryComponent, projectEnvironments, resolveAddress, specsOf } from "./registry.js";
import { evaluateEmbed } from "./embed.js";
import { tabulaStale } from "./automation.js";
import { evaluateReadme, loadReadmeOverrides, readmeSummary, readmeUpdatedAt, readmeFile, recordReadmeOverride, README_INTERVAL_DAYS } from "./readme-freshness.js";
import { evaluateReadmeLint, readmeLintSummary, README_LINT_KINDS } from "./readme-lint.js";
import { dnsProvisioning, unprovisionedFlag, dnsDebt } from "./dns.js";
import { specDebt } from "./spec.js";
import { kbDebt } from "./kb-provenance.js";
import { lazinessDebt } from "./laziness.js";
import { elicitDebt } from "./elicit.js";
import { vaultDebt } from "./vault.js";
import { goDebt } from "./go.js";
import { fetchDebt, FETCH_USAGE } from "./fetch.js";
import { RELAY_USAGE } from "./relay.js";
import { triSurfaceDebt, TRI_SURFACE_USAGE } from "./tri-surface.js";
import { estateDebt, ESTATE_USAGE } from "./estate.js";
import { authDebt, authProbe, unifiedAuthProbe } from "./auth.js";
import { mcpCandidateDebt } from "./mcp-scan.js";
import { conventionsDoctor } from "./conventions.js";
import { listLimits, limitsDebt, formatLimits } from "./limits.js";
import { errorsDebt } from "./errors.js";
import { progressDebt } from "./progress.js";
import { logsDebt, consultConfig as logsConsultConfig, consultLogs,
  enrolledProperties as logsEnrolledProperties } from "./logs.js";
import { frictionDebt } from "./friction.js";
import { shellBypassDebt } from "./shell-bypass.js";
import { undeployedDebt } from "./undeployed.js";
import { createRequire } from "node:module";
// doctor-ast pulls typescript; load lazily so non-doctor verbs
// don't pay for it (laziness default).
let _doctorAst = null;
const doctorAstDebt = (opts) => (_doctorAst ??= createRequire(import.meta.url)("./doctor-ast.js")).doctorAstDebt(opts);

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
  const data = assertRegistryV2(JSON.parse(raw));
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
  if (has("mcp.json") && has("CONNECTOR.md")) return "mcp-connector";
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
  const comp = primaryComponent(name, p);
  if (envOf(name, p, "prod")?.service || envOf(name, p, "preview")?.mode === "service") return "service";
  if (comp?.deploy_set || envOf(name, p, "preview")?.deploy_set) return "static";
  return "static";
}

/** infer policy tier from canonical/preview exposure. */
export function inferTier(name, p) {
  if (p.tier) return p.tier;
  if (!hostOf(name, p, "prod")) return "preview-only";
  return "personal-canonical";
}

/** check git enrollment for a source dir via git + gh facts. read-only. */
export function gitState(sourceDir) {
  const dir = expandHome(sourceDir || "");
  if (!dir || !existsSync(dir)) return { exists: false, isRepo: false, remote: null, unpushed: null, dirty: null };
  const git = (args) => { try { return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 3000 }).trim(); } catch { return null; } };
  // one status call carries branch/upstream/ahead/dirty (doctor over
  // 68 projects: 4 git execs each was minutes; 2 execs now)
  const status = git(["status", "--porcelain=v2", "--branch"]);
  if (status === null) return { exists: true, isRepo: false, remote: null, unpushed: null, dirty: null };
  const remote = git(["remote", "get-url", "origin"]);
  let unpushed = null, dirty = false;
  for (const line of status.split("\n")) {
    if (line.startsWith("# branch.ab ")) unpushed = Number(line.split(" ")[2].replace("+", ""));
    else if (line && !line.startsWith("#")) dirty = true;
  }
  // ahead-of-upstream is not unpushed when upstream tracks another
  // branch (player add-queue tracks origin/main, commits live on
  // origin/add-queue): count commits on no remote-tracking branch.
  if (unpushed > 0) {
    const n = git(["rev-list", "--count", "HEAD", "--not", "--remotes"]);
    if (n !== null && /^\d+$/.test(n)) unpushed = Number(n);
  }
  return { exists: true, isRepo: true, top: dir, remote, unpushed, dirty };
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

/**
 * repo visibility from gh api (verifiable source, names only):
 * "private" | "public" | null when gh/network cannot answer.
 * private repos are correctly unhooked from public discord git
 * logging (kb git-enrollment: private never hooked/named absent oz
 * override), so doctor exempts them from discord-git-logging-missing
 * only on a verified private answer; unknown stays flagged.
 * cached per slug for the process.
 */
const _visibilityCache = new Map();
export function repoVisibility(slug) {
  if (!slug) return null;
  if (_visibilityCache.has(slug)) return _visibilityCache.get(slug);
  let v = null;
  try {
    const out = execFileSync("gh", ["api", `repos/${slug}`, "--jq", ".private"], { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "pipe"] });
    if (out.trim() === "true") v = "private";
    else if (out.trim() === "false") v = "public";
  } catch { v = null; }
  _visibilityCache.set(slug, v);
  return v;
}

/** flag one project: index/docs/tests/plug-in/embed metadata/vercel residue/backend leak/git enrollment. */

/**
 * test presence: tests/ or test/ dir, or a test file at the root or
 * one level down (tools/test-pool.js). naming conventions in the
 * wild: x.test.js, x_test.py, test_x.py, test-x.mjs. the old regex
 * /_test\.|\.test\./ missed the test_/test- prefixes, flagging
 * casu-clown and gigglebitch as testless (doctor batch 2026-12-21).
 */
const TEST_FILE = /(^|[-_.])tests?([-_.]|$)/i;
export function hasTests(dir) {
  if (existsSync(join(dir, "tests")) || existsSync(join(dir, "test"))) return true;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  for (const e of entries) {
    if (e.isFile() && TEST_FILE.test(e.name)) return true;
    if (e.isDirectory() && !["node_modules", ".git", "__pycache__", "assets"].includes(e.name)) {
      try {
        if (readdirSync(join(dir, e.name)).some((f) => TEST_FILE.test(f))) return true;
      } catch { /* unreadable subdir: not evidence */ }
    }
  }
  return false;
}

export function flagProject(name, p, opts = {}) {
  const flags = [];
  const dir = expandHome(p.source_dir || "");
  const has = (rel) => dir && existsSync(join(dir, rel));
  if (p.vercel_project || p.vercel_link_dir) flags.push({ kind: "vercel-residue", detail: `vercel_project=${p.vercel_project || p.vercel_link_dir}` });
  // vercel.json in a deploy/preview set is not residue when the file
  // exists and carries rewrites/headers: it is the shell routing
  // config the box shim consumes today (legacy filename, current
  // architecture; named exception, kb vercel-exit, doctor debt
  // batch 2026-12-20). missing/dead vercel files still flag.
  const setFiles = [...(primaryComponent(name, p)?.deploy_set || []), ...(envOf(name, p, "preview")?.deploy_set || [])].filter((x) => /vercel/.test(x));
  const deadVercel = setFiles.filter((x) => {
    if (!/(^|\/)vercel\.json$/.test(x) || !has(x)) return true;
    try {
      const cfg = JSON.parse(readFileSync(join(dir, x), "utf8"));
      return !(cfg.rewrites || cfg.headers || cfg.redirects);
    } catch { return true; }
  });
  if (deadVercel.length) flags.push({ kind: "vercel-residue", detail: `dead vercel file in deploy/preview set: ${[...new Set(deadVercel)].join(", ")}` });
  for (const host of [hostOf(name, p, "prod"), hostOf(name, p, "preview")]) {
    if (host && BACKEND_NAMES.some((b) => host.startsWith(b + "."))) flags.push({ kind: "backend-name-leak", detail: host });
  }
  if (!dir || !existsSync(dir)) flags.push({ kind: "source-missing", detail: p.source_dir || "no source_dir" });
  else {
    if (!has("index.md")) flags.push({ kind: "missing-index", detail: "no index.md at project root" });
    if (!has("README.md") && !has("readme.md") && !has("docs")) flags.push({ kind: "missing-docs", detail: "no README.md or docs/" });
    if (opts.readmeFreshness !== false) {
      // readme freshness (oz 2026-12-21): 30d interval, recorded
      // override suppresses one interval then reflags. kb readme-freshness.
      const cache = opts._readmeCache || (opts._readmeCache = new Map());
      if (!cache.has(dir)) cache.set(dir, readmeFile(dir) ? readmeUpdatedAt(dir) : null);
      const ev = evaluateReadme({ name, sourceDir: dir, now: opts.now,
        intervalDays: opts.readmeIntervalDays || README_INTERVAL_DAYS,
        overrides: opts.readmeOverrides || loadReadmeOverrides(opts.readmeOverridesPath),
        updated: cache.get(dir) || undefined });
      if (opts.readmeEvals) opts.readmeEvals.push({ ...ev, source_dir: dir });
      if (ev.flag) flags.push(ev.flag);
    }
    if (opts.readmeLint !== false) {
      // readme lint (kb readme-lint): newcomer shape, heuristic
      // warn, nag only. no readme stays missing-docs above.
      const cache = opts._readmeLintCache || (opts._readmeLintCache = new Map());
      if (!cache.has(dir)) cache.set(dir, evaluateReadmeLint({ name, sourceDir: dir }));
      const ev = cache.get(dir);
      if (opts.readmeLintEvals) opts.readmeLintEvals.push({ ...ev, project: name, source_dir: dir });
      flags.push(...ev.flags);
    }
    if (!hasTests(dir)) flags.push({ kind: "missing-tests", detail: "no tests/ or test files" });
    if (!has("casu-plugin.js") && !has("casu/plugin.js") && !p.casu_plugin) flags.push({ kind: "missing-plugin", detail: "no vendored casu plug-in declared" });
    const sigType = inferTypeFromSignature(dir);
    if (p.type && sigType && sigType !== p.type) flags.push({ kind: "type-signature-mismatch", detail: `declared ${p.type}, signature infers ${sigType}; fix manifest or structure (casu explain examples)` });
    if (inferType(name, p) === "mcp-connector") {
      let mcp = null;
      try { mcp = JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8")); } catch { /* flagged below */ }
      if (!mcp?.endpoint) flags.push({ kind: "mcp-endpoint-undeclared", detail: "mcp.json missing endpoint (kb mcp)" });
      if (!mcp?.auth) flags.push({ kind: "mcp-auth-undeclared", detail: "mcp.json missing auth mode (kb mcp)" });
      if (!Array.isArray(mcp?.tools) || !mcp.tools.length) flags.push({ kind: "mcp-tools-undocumented", detail: "mcp.json tools[] empty; tool list is the contract (kb mcp)" });
      if (!has("CONNECTOR.md")) flags.push({ kind: "mcp-connector-doc-missing", detail: "no CONNECTOR.md (kb mcp)" });
    }
    if (opts.embed !== false) {
      const embed = evaluateEmbed({ name, type: inferType(name, p), tier: inferTier(name, p), sourceDir: dir, entry: p, canonicalHost: hostOf(name, p, "prod") });
      flags.push(...embed.flags);
    }
  }
  let slug = opts.slug || null;
  if (opts.git !== false) {
    const g = gitState(p.source_dir);
    slug = slug || repoSlug(g.remote);
    if (g.exists && !g.isRepo) flags.push({ kind: "not-in-git", detail: "source dir is not a git repo; enroll via casu workpath git-enrollment (gh)" });
    if (g.isRepo && !g.remote) flags.push({ kind: "git-no-remote", detail: "git repo without origin remote; gh repo create / remote add via casu" });
    if (g.unpushed > 0) flags.push({ kind: "git-unpushed", detail: `${g.unpushed} unpushed commit(s)` });
    if (g.remote && !/github\.com[:/]ozmos343\//.test(g.remote) && !/github\.com[:/]tacitus343\//.test(g.remote) && !/github\.com[:/]casuconsulto\//.test(g.remote)) flags.push({ kind: "git-remote-mismatch", detail: `origin not ozmos343/tacitus343/casuconsulto: ${g.remote}` });
  }
  const feeds = opts.discordFeeds !== undefined ? opts.discordFeeds : loadDiscordFeeds();
  if (!feeds) flags.push({ kind: "discord-git-logging-unverified", detail: "casu-gitlog feed sources unreadable; verify #git-log/#git-misc enrollment" });
  else if (!slug) flags.push({ kind: "discord-git-logging-unverified", detail: "no github remote slug to check against casu-gitlog feeds" });
  else if (!feeds.registry.has(slug) && !feeds.misc.has(slug)) {
    // fixture feeds (tests) never hit the network: visibility is
    // checked live only on the real path, or via injected checker.
    const visibility = opts.repoVisibility ? opts.repoVisibility(slug)
      : opts.discordFeeds === undefined ? repoVisibility(slug) : null;
    if (visibility !== "private") flags.push({ kind: "discord-git-logging-missing", detail: `${slug} in neither casu-gitlog registry allowlist (#git-log) nor misc-repos (#git-misc); enroll via git-enrollment workpath` });
  }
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
  return { registry: registry.path, registry_version: registry.meta.version || null, projects: names.length, byType, byTier, gh: ghState() };
}

/** run doctor inventory and debt ledger. read-only except audit append when requested. */
export function doctor(registry, opts = {}) {
  const projects = [];
  const debt = {};
  const flagOpts = { ...(opts.discordFeeds !== undefined ? opts : { ...opts, discordFeeds: loadDiscordFeeds(), repoVisibility: opts.repoVisibility || repoVisibility }),
    readmeEvals: [], _readmeCache: new Map(),
    readmeLintEvals: [], _readmeLintCache: new Map(),
    readmeOverrides: opts.readmeOverrides || loadReadmeOverrides(opts.readmeOverridesPath) };
  const counted = new Set();
  for (const [name, p] of Object.entries(registry.projects)) {
    const flags = flagProject(name, p, flagOpts);
    // registry entries sharing one source_dir (canonical/preview/api
    // faces of one repo) are one debt, not one per entry.
    for (const f of flags) {
      const key = `${f.kind}\0${p.source_dir || name}`;
      if (counted.has(key)) continue;
      counted.add(key);
      debt[f.kind] = (debt[f.kind] || 0) + 1;
    }
    projects.push({ name, type: inferType(name, p), tier: inferTier(name, p), hosting: hostingFor(name, p), canonical_host: hostOf(name, p, "prod"), preview_host: hostOf(name, p, "preview"), components: (p.components || []).map((c) => c.name), addresses: projectEnvironments(name, p).map((e) => e.id), source_dir: p.source_dir || null, flags });
  }
  const tabula = opts.tabula === false ? { flags: [], registry_projects: Object.keys(registry.projects).length, doc_counts: [], env_classes: [], host_classes: [] }
    : tabulaStale(registry, { docText: opts.tabulaDoc, docPath: opts.tabulaDocPath });
  for (const f of tabula.flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
  // dns standing debt (oz 2026-12-22): built-unprovisioned module
  // is debt until credentials exist; sync provisioning check here
  // so every doctor surface (cli/panel/publish/problems) names it.
  // host-resolution debt is async DoH: doctorWithDns merges it.
  const dns = opts.dns === false ? null : (() => {
    const prov = dnsProvisioning({ env: opts.dnsEnv, envFile: opts.dnsEnvFile });
    const flags = prov.provisioned ? [] : [unprovisionedFlag(prov)];
    for (const f of flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
    return { ...prov, checked: 0, unchecked: null, resolution: "not checked in sync doctor; casu doctor cli / doctorWithDns runs DoH", flags };
  })();
  const harness_ledger = opts.harnessLedger === false ? null
    : harnessLedgerWiring(registry, opts);
  if (harness_ledger) for (const f of harness_ledger.flags)
    debt[f.kind] = (debt[f.kind] || 0) + 1;
  // spec debt (oz 2026-12-23): aggregated one flag per kind,
  // names in detail; casu spec doctor lists per spec. kb spec.
  const spec = opts.spec === false ? null
    : specDebt({ specsDir: opts.specsDir, git: opts.specGit });
  if (spec) for (const f of spec.flags)
    debt[f.kind] = (debt[f.kind] || 0) + 1;
  // kb provenance debt (oz 2026-12-23): bodies carry rules,
  // twins carry quotes/dates/incidents; doctor names inline
  // provenance + missing/orphan twins. kb/provenance/.
  const kb = opts.kb === false ? null
    : kbDebt({ kbDir: opts.kbDir });
  if (kb) for (const f of kb.flags)
    debt[f.kind] = (debt[f.kind] || 0) + f.count;
  // laziness debt: backend nothing loaded at once; registry
  // services without a lazy declaration flagged. kb/laziness.
  const laziness = opts.laziness === false ? null
    : lazinessDebt(registry);
  if (laziness) for (const f of laziness.flags)
    debt[f.kind] = (debt[f.kind] || 0) + f.count;
  // elicit stub debt (oz 2026-12-23): token presence + infra
  // tenant env wiring, sync only; live probe casu elicit doctor.
  const elicit = opts.elicit === false ? null
    : { ...elicitDebt({ token: opts.elicitToken }),
        wiring: elicitWiring(registry, opts) };
  if (elicit) {
    elicit.flags = [...elicit.flags, ...elicit.wiring.flags];
    for (const f of elicit.flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
  }
  // vault debt (oz 2026-12-23): token presence + infra tenant
  // env wiring, sync only; live probe casu vault doctor.
  const vault = opts.vault === false ? null
    : { ...vaultDebt({ token: opts.vaultToken }),
        wiring: vaultWiring(registry, opts) };
  if (vault) {
    vault.flags = [...vault.flags, ...vault.wiring.flags];
    for (const f of vault.flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
  }
  // go stub debt: agent-token presence + infra tenant env
  // wiring, sync only, no network; live probe casu go doctor
  // (auth-unenrolled is live state, named there). kb go.
  const go = opts.go === false ? null
    : { ...goDebt({ token: opts.goToken }),
        wiring: goWiring(registry, opts) };
  if (go) {
    go.flags = [...go.flags, ...go.wiring.flags];
    for (const f of go.flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
  }
  // delegate-fetch debt (oz 2026-12-28): registry entry +
  // always-on reason + installed instances, sync only, no
  // network; live presence is casu delegate list. kb fetch.
  const fetchStub = opts.fetch === false ? null : fetchDebt(registry);
  if (fetchStub)
    for (const f of fetchStub.flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
  // tri-surface library debt (oz 2026-12-28): registry entry +
  // static laziness + known-extension manifest freshness, sync
  // only, no network; enumeration is casu tri-surface list.
  // kb tri-surface.
  const triSurface = opts.triSurface === false ? null
    : triSurfaceDebt(registry, { root: opts.triSurfaceRoot });
  if (triSurface)
    for (const f of triSurface.flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
  // estate enumeration debt (slice 6): modules-enumeration.json
  // present + rows complete + host_dispatch modules registered.
  // tenant-code rules run in deploy-budget estate doctor.
  const estate = opts.estate === false ? null
    : estateDebt(registry, { path: opts.estatePath });
  if (estate)
    for (const f of estate.flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
  // mcp-candidate advisory (oz 2026-12-23): projects that might
  // benefit from an mcp connector, evidence attached, cached
  // scan. advisory only — never blocks deploy or doctor.
  const mcp_scan = opts.mcpScan === false ? null
    : mcpCandidateDebt(registry, { workspace: opts.workspace,
        auditPath: opts.auditPath,
        dismissalsPath: opts.mcpDismissalsPath,
        cachePath: opts.mcpScanCachePath });
  if (mcp_scan) for (const f of mcp_scan.flags)
    debt[f.kind] = (debt[f.kind] || 0) + f.count;
  // auth debt (kb/auth): per-host rp, never apex. sync layer
  // reads registry declarations; live rp probe in doctorWithDns.
  const auth = opts.auth === false ? null : authDebt(registry);
  if (auth) for (const f of auth.flags)
    debt[f.kind] = (debt[f.kind] || 0) + 1;
  // convention surfacing (slice 2 + AGENTS size flag early):
  // map/kb-anchor drift + AGENTS.md size budget (flag >30kb,
  // hard >40kb). kb convention-surfacing.
  const conventions = opts.conventions === false ? null
    : conventionsDoctor({ root: opts.conventionsRoot,
        agentsPath: opts.agentsPath, missFile: opts.conventionMissFile });
  if (conventions) for (const f of conventions.flags)
    debt[f.kind] = (debt[f.kind] || 0) + 1;
  // doctor ast pilot slice 2: warning-class nag in doctor output;
  // legacy baseline counted, new findings named, block-new only
  // after one business week of nag. spec doctor-ast-pilot.
  const doctor_ast = opts.doctorAst === false ? null
    : doctorAstDebt({ root: opts.doctorAstRoot, baselinePath: opts.doctorAstBaselinePath,
        today: opts.doctorAstToday, writeMeta: opts.doctorAstWriteMeta });
  if (doctor_ast) for (const f of doctor_ast.flags)
    if (f.flagClass !== "informational") debt[f.kind] = (debt[f.kind] || 0) + (f.count || 1);
  // tx bypass: dirty estate repos with no transaction record,
  // informational only, never debt-blocking. spec casu-work-transactions.
  const tx_bypass = opts.txBypass === false ? null
    : createRequire(import.meta.url)("./transactions.js").bypassDebt({
        roots: opts.txBypassRoots || Object.values(registry.projects)
          .map((p) => expandHome(p.source_dir || "")).filter(Boolean),
        store: opts.txStore });
  // tx empty receipts: sealed with no outcome reason and no
  // story, informational only, never debt-blocking.
  const tx_receipt = opts.txReceipt === false ? null
    : createRequire(import.meta.url)("./transactions.js")
      .receiptDebt({ txs: opts.txReceiptTxs || null, store: opts.txStore });
  // limits registry drift (seed 3 browse): registry mirrors owner
  // values; flag where readable live value differs. spec
  // infra-limits-interface.
  const limits = opts.limits === false ? null : limitsDebt({ liveValues: opts.limitsLiveValues || {} });
  if (limits) for (const f of limits.flags) debt[f.kind] = (debt[f.kind] || 0) + 1;
  // central errors (seed 4): new kinds informational, never debt.
  const errors = opts.errors === false ? null : errorsDebt({ store: opts.errorsStore, knownPath: opts.errorsKnownPath });
  // progress producers: store readable + stale active,
  // informational only, never debt. spec infra-progress-viewer.
  const progress = opts.progress === false ? null
    : progressDebt({ store: opts.progressStore, now: opts.progressNow });
  // central logs (slice 2): new kinds informational, never debt.
  // silent-producer check rides along; enrolled names come from
  // the token file (opts.logsEnrolled overrides, tests/fixtures).
  const logs = opts.logs === false ? null : logsDebt({ store: opts.logsStore,
    knownPath: opts.logsKnownPath,
    enrolled: opts.logsEnrolled ?? logsEnrolledProperties(),
    now: opts.logsNow });
  // casu-shell dogfood friction: counts + weekly review-due,
  // informational only, never debt. kb/casu-shell-dogfood.
  const friction = opts.friction === false ? null
    : frictionDebt({ path: opts.frictionPath, now: opts.frictionNow });
  // casu-shell shim bypass: absolute-path state-changing recordings,
  // informational only. kb/casu-shell-dogfood.
  const shell_bypass = opts.shellBypass === false ? null
    : shellBypassDebt({ path: opts.shellBypassPath });
  // built-but-undeployed (oz 2026-12-31): aged prod-direct drift,
  // last-touched commit vs deploy artifacts. kb built-undeployed.
  const undeployed = opts.undeployed === false ? null
    : undeployedDebt(registry, { now: opts.undeployedNow,
        artifacts: opts.undeployedArtifacts,
        lastTouched: opts.undeployedLastTouched,
        auditPath: opts.auditPath, pendingPath: opts.undeployedPendingPath });
  if (undeployed) for (const f of undeployed.flags)
    debt[f.kind] = (debt[f.kind] || 0) + 1;
  const gh = ghState();
  const hosting = {};
  for (const i of projects) hosting[i.hosting] = (hosting[i.hosting] || 0) + 1;
  const readme_freshness = readmeSummary(flagOpts.readmeEvals, opts.readmeIntervalDays || README_INTERVAL_DAYS);
  const readme_lint = readmeLintSummary(flagOpts.readmeLintEvals);
  const result = { projects: projects.length, gh, hosting, debt, dns, harness_ledger, spec, kb, elicit, vault, go, fetch: fetchStub, tri_surface: triSurface, estate, auth, mcp_scan, conventions, doctor_ast, tx_bypass, tx_receipt, errors, progress, logs, friction, shell_bypass, undeployed, tabula_stale: tabula, readme_freshness, readme_lint, ledger: ledgerFor(debt, projects.length), items: projects };
  if (opts.audit) appendAudit({ verb: "doctor", projects: result.projects, debt, gh_authed: gh.authed, dns_provisioned: dns?.provisioned ?? null });
  return result;
}


/** harness ledger wiring debt (oz 2026-12-22): the explorer sat
 * built-but-unconfigured because nothing reported the missing env
 * wiring. doctor names it: infra registry env_files must carry
 * CASU_HARNESS_URL + CASU_HARNESS_TOKEN on every service channel,
 * and the local source files must exist non-empty. names only,
 * never values. opts.harnessLedger=false skips (tests/fixtures). */
export function harnessLedgerWiring(registry, opts = {}) {
  const infra = registry?.projects?.infra;
  const missing = [];
  if (!infra) missing.push("registry infra entry");
  for (const { environment: ch, spec } of specsOf("infra", infra)) {
    const vars = new Set((spec.env_files || []).map((e) => e.env_var));
    for (const v of ["CASU_HARNESS_URL", "CASU_HARNESS_TOKEN"])
      if (!vars.has(v)) missing.push(`${ch} env_files ${v}`);
    for (const e of spec.env_files || []) {
      if (!["CASU_HARNESS_URL", "CASU_HARNESS_TOKEN"].includes(e.env_var)) continue;
      const local = opts.harnessEnvDir ? join(opts.harnessEnvDir, e.local.split("/").pop())
        : expandHome(e.local);
      let ok = false;
      try { ok = existsSync(local) && readFileSync(local, "utf8").trim().length > 0; } catch {}
      if (!ok && !missing.includes(`local file for ${e.env_var}`))
        missing.push(`local file for ${e.env_var}`);
    }
  }
  const configured = missing.length === 0;
  return { configured, missing,
    flags: configured ? [] : [{ kind: "harness-ledger-unconfigured",
      detail: `harness ledger explorer unconfigured: missing ${missing.join(", ")}` }] };
}

/** elicit tenant wiring debt (oz 2026-12-23): infra env_files
 * must carry CASU_ELICIT_URL + CASU_ELICIT_TOKEN per channel and
 * local source files exist. names only, never values. */
export function elicitWiring(registry, opts = {}) {
  const infra = registry?.projects?.infra;
  const missing = [];
  if (!infra) missing.push("registry infra entry");
  for (const { environment: ch, spec } of specsOf("infra", infra)) {
    const vars = new Set((spec.env_files || []).map((e) => e.env_var));
    for (const v of ["CASU_ELICIT_URL", "CASU_ELICIT_TOKEN"])
      if (!vars.has(v)) missing.push(`${ch} env_files ${v}`);
    for (const e of spec.env_files || []) {
      if (!["CASU_ELICIT_URL", "CASU_ELICIT_TOKEN"].includes(e.env_var)) continue;
      const local = opts.elicitEnvDir ? join(opts.elicitEnvDir, e.local.split("/").pop())
        : expandHome(e.local);
      let ok = false;
      try { ok = existsSync(local) && readFileSync(local, "utf8").trim().length > 0; } catch {}
      if (!ok && !missing.includes(`local file for ${e.env_var}`))
        missing.push(`local file for ${e.env_var}`);
    }
  }
  const configured = missing.length === 0;
  return { configured, missing,
    flags: configured ? [] : [{ kind: "elicit-unconfigured",
      detail: `elicit infra tenant unconfigured: missing ${missing.join(", ")}` }] };
}

/** vault tenant wiring debt (oz 2026-12-23): infra env_files
 * must carry CASU_VAULT_URL + CASU_VAULT_TOKEN per channel and
 * local source files exist. names only, never values. */
export function vaultWiring(registry, opts = {}) {
  const infra = registry?.projects?.infra;
  const missing = [];
  if (!infra) missing.push("registry infra entry");
  for (const { environment: ch, spec } of specsOf("infra", infra)) {
    const vars = new Set((spec.env_files || []).map((e) => e.env_var));
    for (const v of ["CASU_VAULT_URL", "CASU_VAULT_TOKEN"])
      if (!vars.has(v)) missing.push(`${ch} env_files ${v}`);
    for (const e of spec.env_files || []) {
      if (!["CASU_VAULT_URL", "CASU_VAULT_TOKEN"].includes(e.env_var)) continue;
      const local = opts.vaultEnvDir ? join(opts.vaultEnvDir, e.local.split("/").pop())
        : expandHome(e.local);
      let ok = false;
      try { ok = existsSync(local) && readFileSync(local, "utf8").trim().length > 0; } catch {}
      if (!ok && !missing.includes(`local file for ${e.env_var}`))
        missing.push(`local file for ${e.env_var}`);
    }
  }
  const configured = missing.length === 0;
  return { configured, missing,
    flags: configured ? [] : [{ kind: "vault-unconfigured",
      detail: `vault infra tenant unconfigured: missing ${missing.join(", ")}` }] };
}

/** go tenant wiring debt: infra env_files must carry
 * CASU_GO_URL per channel and the local source file exist.
 * url only — the agent token stays off the panel
 * host; health/auth status needs no token. names only. */
export function goWiring(registry, opts = {}) {
  const infra = registry?.projects?.infra;
  const missing = [];
  if (!infra) missing.push("registry infra entry");
  for (const { environment: ch, spec } of specsOf("infra", infra)) {
    const vars = new Set((spec.env_files || []).map((e) => e.env_var));
    if (!vars.has("CASU_GO_URL"))
      missing.push(`${ch} env_files CASU_GO_URL`);
    for (const e of spec.env_files || []) {
      if (e.env_var !== "CASU_GO_URL") continue;
      const local = opts.goEnvDir ? join(opts.goEnvDir, e.local.split("/").pop())
        : expandHome(e.local);
      let ok = false;
      try { ok = existsSync(local) && readFileSync(local, "utf8").trim().length > 0; } catch {}
      if (!ok && !missing.includes("local file for CASU_GO_URL"))
        missing.push("local file for CASU_GO_URL");
    }
  }
  const configured = missing.length === 0;
  return { configured, missing,
    flags: configured ? [] : [{ kind: "go-unconfigured",
      detail: `go infra tenant unconfigured: missing ${missing.join(", ")}` }] };
}

const ledgerFor = (debt, projectCount) => Object.entries(debt)
  .sort((a, b) => b[1] - a[1])
  .map(([kind, count]) => ({ kind, count,
    percent: projectCount ? Math.round(100 * count / projectCount) : 0,
    deadline: deadlineFor(kind) }));

/**
 * doctor + dns resolution debt (oz 2026-12-22): DoH-checks
 * registry canonical + dev/preview hosts (bounded, cached) and
 * merges NXDOMAIN flags into the same debt ledger. cli doctor and
 * problems use this; sync doctor() callers (panel/publish) still
 * get the unprovisioned flag, resolution labeled not-checked.
 */
export async function doctorWithDns(registry, opts = {}) {
  const result = doctor(registry, { ...opts, audit: false });
  const dns = opts.dns === false ? result.dns : await dnsDebt({ projects: registry.projects,
    env: opts.dnsEnv, envFile: opts.dnsEnvFile,
    observe: opts.dnsObserve, deadlineMs: opts.dnsDeadlineMs });
  // sync doctor already counted dns-unprovisioned; recount dns
  // kinds from the full flag set, leave other debt untouched.
  if (dns) {
    for (const kind of Object.keys(result.debt))
      if (kind.startsWith("dns-")) delete result.debt[kind];
    for (const f of dns.flags) result.debt[f.kind] = (result.debt[f.kind] || 0) + 1;
    result.dns = dns;
  }
  if (opts.auth !== false && result.auth) {
    const probe = await authProbe(result.auth.surfaces,
      { fetchImpl: opts.authFetch });
    // unified auth idp probe (spec unified-auth slice 1): live
    // healthz/discovery/jwks, gated on the registry declaring
    // the auth host (same registry-driven gate as its dns
    // expectation) or an injected fetch / explicit opt-in, so
    // fixtures never network. opts.unifiedAuth=false skips.
    let unified = result.auth.unified;
    const unifiedFlags = [];
    if (opts.unifiedAuth !== false &&
        (unified?.declared || opts.unifiedAuth === true ||
         opts.unifiedAuthFetch)) {
      unified = await unifiedAuthProbe({
        baseUrl: opts.unifiedAuthUrl ||
          process.env.CASU_AUTH_URL || undefined,
        fetchImpl: opts.unifiedAuthFetch });
      unifiedFlags.push(...unified.flags);
    }
    for (const kind of Object.keys(result.debt))
      if (kind.startsWith("auth-")) delete result.debt[kind];
    const flags = [...result.auth.flags, ...probe.flags, ...unifiedFlags];
    for (const f of flags) result.debt[f.kind] = (result.debt[f.kind] || 0) + 1;
    result.auth = { ...result.auth, ...probe, unified, flags };
  }
  // central log kinds: sync doctor only sees a local store, which
  // the vm does not have — consult polybius here (async lane, like
  // dns/auth probes) so new-kind flags are real, labeled either way.
  if (opts.logs !== false && !opts.logsStore) {
    const cfg = opts.logsCfg ?? logsConsultConfig();
    if (cfg) {
      const out = await consultLogs({ cfg, aggregate: false,
        properties: true, fetchImpl: opts.logsFetchImpl,
        timeoutMs: opts.logsTimeoutMs || 5000 });
      result.logs = out.source === "central"
        ? logsDebt({ kindRows: out.kindRows,
            propertyRows: out.propertyRows,
            propertiesUnavailable: out.properties_unavailable || null,
            enrolled: opts.logsEnrolled ?? logsEnrolledProperties(),
            now: opts.logsNow,
            knownPath: opts.logsKnownPath })
        : { flags: [], source: "unavailable",
            unavailable: out.unavailable,
            silent: { source: "unavailable",
              unavailable: "silent-producer check unavailable: " +
                out.unavailable } };
    }
  }
  result.ledger = ledgerFor(result.debt, result.projects);
  if (opts.audit) appendAudit({ verb: "doctor", projects: result.projects,
    debt: result.debt, gh_authed: result.gh.authed,
    dns_provisioned: dns?.provisioned ?? null,
    dns_canonical_nxdomain: dns?.canonical_nxdomain ?? null,
    dns_unchecked: dns?.unchecked ?? null });
  return result;
}

/** casu policy deadline per flag kind. casu enforces, projects do not move goalposts. */
export function deadlineFor(kind) {
  if (kind === "backend-name-leak" || kind === "not-in-git") return "prod: immediate block";
  if (kind.startsWith("embed-")) return "dev: nag; preview: flag generous deadline; prod: immediate block (public web)";
  if (kind.startsWith("git-")) return "preview: generous; prod: strict";
  if (kind === "vercel-residue") return "core migration wave 0";
  if (kind === "readme-stale") return "30d freshness: update readme or recorded override (casu readme override); override reflags after interval; nag, no prod block";
  if (README_LINT_KINDS.includes(kind)) return "readme lint: newcomer shape (subject first, timeless, glossed, repo-relative paths; history to docs/history.md); heuristic warn, nag, no prod block";
  if (kind === "tabula-stale") return "doc drift: update docs/tabula-rasa.md same feature set; no prod block";
  if (kind === "dns-unprovisioned") return "standing debt until porkbun credentials provisioned (kb dns); zone truth unchecked meanwhile";
  if (kind === "dns-canonical-nxdomain") return "prod: immediate block (canonical host does not resolve)";
  if (kind === "dns-wildcard-missing") return "dev/preview: immediate block (wildcard gone, every covered host down)";
  if (kind.startsWith("dns-")) return "dns debt: casu dns doctor names record/state (kb dns)";
  if (kind === "harness-ledger-unconfigured") return "standing debt until infra env wiring carries CASU_HARNESS_URL/CASU_HARNESS_TOKEN (kb admin-panel)";
  if (kind === "mcp-candidate") return "advisory only: might benefit from an mcp connector (casu mcp scan; dismiss with reason); never blocks";
  if (kind.startsWith("mcp-")) return "mcp debt: casu mcp doctor names it (kb mcp); nag, no prod block";
  if (kind.startsWith("elicit-")) return "elicit debt: casu elicit doctor names it (kb elicit); nag, no prod block";
  if (kind.startsWith("vault-")) return "vault debt: casu vault doctor names it (kb vault); nag, no prod block";
  if (kind.startsWith("go-")) return "go debt: casu go doctor names it (kb go); nag, no prod block";
  if (kind === "auth-rp-mismatch") return "auth debt: live rpId != host, per-host rp ruling violated (kb auth); fix before next enrollment";
  if (kind === "auth-legacy-oz-session") return "auth debt: legacy oz-session still declared; unified auth cutover removes it per property, no silent second door (spec unified-auth)";
  if (kind.startsWith("auth-unified-")) return "auth debt: unified auth idp healthz/discovery/jwks or signup_mode wrong; casu auth status names it (spec unified-auth)";
  if (kind.startsWith("auth-")) return "auth debt: kb auth names surface/rp/store; unenrolled is oz device act, nag, no prod block";
  if (kind.startsWith("doctor-ast-")) return "ast debt: empty-catch/switch-over-kind, warning nag one business week from nag_start then block-new (spec doctor-ast-pilot)";
  if (kind.startsWith("spec-")) return "spec debt: casu spec doctor names slug/kind (kb spec); nag, no prod block";
  if (kind === "tx-empty-receipt" || kind === "progress-empty-receipt") return "empty receipt: sealed/terminal with no outcome reason or story; informational, capture outcome at seal/abort (kb progress)";
  if (kind.startsWith("always-on-")) return "laziness debt: declare lazy shape or collapse service (kb laziness); advisory, never blocks";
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
  "cloudzy-to-ec2": { purpose: "stage4 cloudzy counterpart + migration plan to ec2, payment unreliable; plan now, execute on trigger/oz go, no canonical/dns/secrets action in plan stage (oz approved order 2026-12-19 17:29 cst)", prerequisites: ["cloudzy counterpart casu-host.preview + ec2 api/casu bundles live source-labeled", "registry hosting inventory (casu cloudzy)", "ec2 guardrails: 2 core/909MiB, mem_available>=200MB, load/core<0.7, disk free>=15%, wave rss<=100MB", "store backup/restore proof per stateful property"], steps: ["casu cloudzy (inventory cloudzy/ec2 structure/processes/stores/logs/units, waves, triggers)", "wave0 counterpart+inventory+reconcile unregistered structure", "wave1 static/generic previews to ec2 preview counterpart, token/health per label", "wave2 preview services within rss budget, guardrails green 24h", "wave3 canonical services + vercel-shim tenant set, preview counterpart + store restore proof first, per-property dns/switch oz authority", "wave4 heavy/delegate to vm/delegate, ec2 thin front only", "decommission cloudzy only after all waves verified + oz call"], route: "casu migration module + driver manifests; casu delegate routing/registry decides route, piece delegation implements execution", verification: "token/health per property preview counterpart before switch, guardrails observed, rollback tested, audit per wave", audit: "cloudzy plan record + migration record per property/wave", rollback: "per-property dns/switch back to cloudzy while retained; preview counterparts stay" },
  "kinetic-video": { purpose: "kinetic typography video artifact", prerequisites: ["casu explain delegates", "delegate status current"], steps: ["query workpath", "route vm or delegate, never ec2 heavy render", "render", "verify artifact", "audit"], route: "vm/delegate list from casu delegates", verification: "artifact exists, duration/resolution checked", audit: "job record", rollback: "kill job, redo at safe size" },
  "new-project": { purpose: "onboard new project casu-legible from birth, scaffolded from a real example base structure", prerequisites: ["type template chosen (casu examples)", "tier declared"], steps: ["casu new <type> <name> --dry-run, then casu new <type> <name> (copies examples/<slug>, renames)", "bun test + bun run docgen in scaffold", "git enrollment via gh (see git-enrollment)", "registry entry", "dev/preview hosts", "discord git logging setup/evaluation", "casu doctor verify type-signature + flags"], route: "vm local + gh", verification: "doctor flags only accepted debt, signature inference matches declared type", audit: "scaffold + onboarding records", rollback: "delete scaffold before registry/hosts" },
  "example-templates": { purpose: "stage2 example templates every taxonomy type: real bare-minimum fixtures that become templates (oz approved order 2026-12-19 17:29 cst)", prerequisites: ["stage1 deploy routes proven", "taxonomy kb current"], steps: ["casu examples (list types/slugs/proof routes)", "casu examples verify (manifest/plugin/index/signature inference, tests counts, dev/preview gate dry-runs deployable types)", "casu new <type> <name> --dry-run then real copy proof one type", "docs/kb/spec/index updated, commits pushed batched"], route: "examples/ maintained fixtures in casu repo, no separate repos, inherit casu discord git logging", verification: "10/10 types verify ok, test counts read, scaffold copy tests pass + inference matches", audit: "examples-verify + scaffold records", rollback: "git revert fixture/scaffold commits; no canonical/hosts touched" },
  "problems-advisory": { purpose: "stage3 problems service hybrid doctor debt + log/process live adapter, ranked live failure > prod/external debt > preview deadline > dev nag; advisory fix assignments records only (oz approved order 2026-12-19 17:29 cst)", prerequisites: ["registry readable", "doctor ledger current", "server casu endpoints reachable or labeled unavailable"], steps: ["casu problems (live adapter default; --no-live labels live unchecked)", "read ranked bands/counts, top problem first", "casu advisory --limit 25 (assignment records, authority per environment)", "execute assignment only as its own workpath under its gates", "proof + doctor/live re-check + audit outcome"], route: "vm casu core; live adapter reads api.casuconsulto.click/casu/*.json inventory only", verification: "ranking band order holds (score capped in-band), live failure first, assignment authority matches env/flipped/promotion rules", audit: "problems + advisory records (assignment ids)", rollback: "records only, nothing executed; assignment superseded by newer advisory run" },
  "decision-model": { purpose: "portable decision rules+scores: route/fix/defer/escalate from type/tier/env/live/debt/delegate/resource/authority/rollback/history, anywhere, no muse/antigravity/q dependency", prerequisites: ["input facts gathered by local adapter (registry/doctor/live/history)", "kb decision-model current"], steps: ["casu decide '<json input>' or flags (--kind --env --tier --type --live-failing --flipped --promotion --approved --resource --rollback-declared --attempts)", "read action/route/environment/proof + hard gates blocked/clear", "fix blocked gate first, then retry; escalate boundary to oz", "audit record carries inputs hash + rules version"], route: "pure rules in src/problems.js, DECISION_RULES data travels with kb/state, adapters per environment", verification: "same input same output; hard gates named; provenance hash present", audit: "decide record", rollback: "decision is record only; action rollback declared per its workpath" },
  "canonical-flip": { purpose: "stage5 canonical/auth flip infra.casuconsulto.click only when fully functional and working as supposed (oz criterion 2026-12-19, approved order 17:29 cst): live panel data, preview proof, passkey/passcode auth gating private/actions, rollback known, tests/docs, registry/doctor source labeled, missing-plugin clear, dev dns + cloudzy load assessed", prerequisites: ["casu canonical checklist flip_ready (no blockers)", "porkbun dns infra -> 172.86.85.253 + *.dev wildcard (saved-login browser task, tacitus job)", "registry infra service channel manifest (unit/caddy/auth env/token verify)", "tests counts read, docs current"], steps: ["casu canonical (criterion checklist, blockers named, audit)", "deploy preview proof auth: casu deploy infra preview --approved \"<oz words>\" then /api/auth configured, /api/private.json 401 unauth, login-options rp casuconsulto.click", "porkbun dns records via browser task, verify dig from box", "driver service channel deploy infra canonical instance (--force-target named while switch preview), token observed live https://infra.casuconsulto.click/.deploy-token + healthz + auth endpoints, then switch.py flip infra prod with reason + re-verify", "oz passcode login + enroll passkey on canonical (device act)", "audit + docs/spec/kb/index update, preview stays"], route: "casu canonical criterion + driver service channel manifest; dns porkbun browser; no vercel, no hand-copy", verification: "canonical token/health/auth live, private 401 unauth, preview still live, rollback declared", audit: "canonical-check + deploy records", rollback: "service redeploy previous bundle; or remove canonical caddy snippet + dns revert, preview unaffected, oz informed immediately" },
  "embed-metadata": { purpose: "og/embed metadata is part of deployment (oz 2026-12-19 18:37 cst): public web surfaces ship og/twitter/favicon/theme/manifest + assets, missing/invalid flags and blocks prod", prerequisites: ["type/tier known (casu doctor)", "canonical host known or declared embed.web", "og image asset 1200x630 target in source"], steps: ["casu explain embed", "declare embed in casu.json or package.json casu.embed (web/entry/image_asset/pwa, or exempt reason for non-web)", "add title/description/canonical/og/twitter/favicon/theme-color (+manifest when pwa/client-app web) to html entry", "ship og image + favicon (+manifest/icons) assets in deploy set, verify reachable live after preview deploy", "casu doctor <project> embed flags clear; casu deploy <project> prod gate proof"], route: "vm casu doctor/deploy gates; assets through driver deploy set, no hand-copy", verification: "doctor embed flag clear, prod gate no embed blocker, preview og:image/favicon/manifest urls 200 live", audit: "doctor + deploy records", rollback: "metadata/assets revert with previous bundle; gate stays" },
  "host-audit": { purpose: "host audit collectors ec2+cloudzy (oz 2026-12-20, docs/audit-spec.md): specs/memory/cpu/load/uptime/storage/storage-audit/historical, independent subset or full battery, partial preferred ad hoc, storage-audit daily cached", prerequisites: ["server casu audit endpoints live both hosts", "panel auth session for full battery / ad hoc storage-audit"], steps: ["casu audit (cached latest, no run)", "casu audit cloudzy load,memory,storage (partial run, preferred)", "casu audit both full only incident/migration, advised against routine", "panel host audit section: per-collector run, last-run, trends", "storage-audit daily scheduled cached; check last-run age before ad hoc"], route: "vm casu audit verb + panel -> server casu collectors; cooldown/single-flight/budget host-side", verification: "collector last-run timestamps + trends labeled, cached labeled cached, storage-audit daily record present", audit: "host audit records on host store; casu audit verb record", rollback: "read-only measurement; disable scheduler env CASU_AUDIT_SCHEDULER=0" },
  "cloudzy-watch": { purpose: "cloudzy migration tripwire watch (oz 2026-12-20): load/storage/memory/failed-units/payment-failure signal vs thresholds, audit history sustained/trend, report when trigger nears; no migration execution", prerequisites: ["cloudzy counterpart + audit history sampling", "kb cloudzy-migration plan current"], steps: ["casu cloudzy watch", "read overall level + per-signal distance-to-threshold", "near/fired: report oz same turn, prepare named wave, execute only oz go", "hourly maintenance cron runs watch, surfaces near/fired only"], route: "casu migration watch + audit series; plan kb cloudzy-migration", verification: "signals carry value/threshold/distance, sustained load from series not spike, payment signal honesty named", audit: "cloudzy-watch record", rollback: "report only, nothing to roll back" },
  "export-import": { purpose: "portable map + rebuild strategy backup of agentic knowledge store (casu kb/docs/workpaths, registry, living wiki), not a data dump (oz 2026-12-20)", prerequisites: ["casu + living-wiki + deploy-budget checkouts present", "gh/ssh access to private living-wiki for restore clone", "embeddings route optional (BM25-only without)"], steps: ["casu export (private manifest ~/.cache/casu/exports/<date>/, ids+hashes+pointers only; --scope public strips private, leak-checked)", "casu import <manifest> (dry-run verify hashes, missing/diverged/extra, plan)", "casu import <manifest> --apply (clone missing, checkout manifest HEADs, casu rag index, rag doctor; diverged private refused without --force-diverged)", "weekly cron casu-export-weekly: casu export --retain 8, silent on success"], route: "vm local; manifest private/local, never committed to public casu repo", verification: "import dry-run clean + digest ok after restore; public-scope leak check empty", audit: "export/import records (counts only)", rollback: "manifest is read-only map; restore checkout returns repos to manifest HEAD, untracked extras untouched" },
  "snapshots": { purpose: "periodic git-side snapshots closing tabula-rasa g3 dns zone / g5 caddy / g6 switch positions (oz 2026-12-20)", prerequisites: ["registry readable", "casu ssh hosts cloudzy+ec2 reachable for caddy", "deploy-budget switch.py for live switch positions"], steps: ["casu snapshot all (dns derived+DoH-observed, caddy live fetch scrubbed, switches positions only)", "read residuals: dns non-derivable records need porkbun api/browser; caddy acme state undocumented; switches derived-labeled if ledger api down", "git diff snapshots/ — write-if-changed, diff means real change; commit batched with feature set", "hourly casu-maintenance cron runs casu snapshot all, surfaces failures only"], route: "vm casu snapshots module; caddy via casu ssh explicit key, switches via driver/switch.py, dns derived+DoH", verification: "snapshot files carry generated_at/source/residual; caddy header date fresh; grep outputs for token/password/key values empty", audit: "snapshot record (parts, counts, changed, live)", rollback: "snapshots are read-only exports; revert file in git, live systems untouched" },
  "store-inventory": { purpose: "per-property store inventory (gap g2): kind/location/backup/restore/verification per property, honest unknowns, no secret values", prerequisites: ["registry readable", "server casu stores endpoints reachable or labeled unreachable"], steps: ["casu stores (live both hosts; --no-live labels live unchecked)", "read counts by backup status + stateful unknowns list", "casu stores --write refreshes snapshots/stores.json", "close unknowns one property at a time: document backup/restore or record not-backed-up with evidence, never guess"], route: "vm casu core; live adapter reads api.casuconsulto.click/casu/stores.json + casu-host.preview.casuconsulto.click/stores.json names/sizes only", verification: "every registry entry + unregistered live entries named, counts sum to entries, stateful unknowns listed, snapshot regenerated", audit: "none (read-only; snapshot is the record)", rollback: "read-only inventory; snapshot revert via git" },
  "readme-freshness": { purpose: "readme freshness (oz 2026-12-21): flag readme not updated within 30d; recorded override date+reason suppresses one interval, then reflags", prerequisites: ["registry readable", "snapshots/readme-overrides.json record store"], steps: ["casu doctor (readme-stale flags + readme_freshness summary, whole percentages)", "casu readme (sweep: fresh/stale/overridden per project)", "update the readme, or casu readme override <project> --reason \"...\" (date+reason recorded, audit appended)", "commit snapshots/readme-overrides.json with the feature set; reflag arrives after the interval"], route: "vm casu doctor/readme verb; git commit date authoritative, mtime labeled fallback", verification: "doctor re-run: readme-stale cleared or overridden count moved, percentages read", audit: "readme-override record + doctor record", rollback: "override record is data; remove entry in git, flag returns" },
  "readme-lint": { purpose: "readme lint: every README legible to a zero-context reader — subject before status, no dated incident/ruling narration, no ~/workspace paths, estate jargon glossed once (heuristic warn, nag only, kb readme-lint)", prerequisites: ["registry readable", "project source_dir present"], steps: ["casu doctor (readme-* lint flags + readme_lint summary, whole percentages)", "casu readme (sweep: freshness + lint flagged list with lines/terms)", "rewrite the README: what it is first, timeless phrasing, gloss or drop jargon, repo-relative paths", "move valuable history/rationale to docs/history.md in the same repo, link it as history/design notes; never delete knowledge", "fresh-eyes loop: re-read README alone with zero context, fix undefined names/dangling refs/wrong commands, repeat until clean", "casu doctor re-run: lint flags clear for the project"], route: "vm casu doctor/readme verb; lint rules src/readme-lint.js", verification: "doctor re-run lint clean, commands in README verified against package.json/code, history relocated not deleted", audit: "doctor record", rollback: "readme/history revert in git; lint is read-only" },
  "delegate": { purpose: "delegate model v1 (oz 2026-12-21): cloudzy+ec2 hourly signed read-only reports (disk/services/applied-registry), desired-vs-applied divergence judged vm-side, no orders to delegates in v1", prerequisites: ["delegate timers live both hosts, public keys pinned snapshots/delegate-keys.json", "registry readable (desired manifest source)"], steps: ["casu delegate status (cached latest both hosts: divergence/disk whole percentages)", "casu delegate doctor [--spot] (flags detail; --spot independent disk/unit/https check)", "casu delegate ingest [cloudzy|ec2|both] [--spot] [--no-refresh] (push desired, delegate re-observes, fetch+cache; hourly maintenance cron runs both with spot checks)", "divergence/stale/bad-signature: fix registry or host, re-ingest, never hand-edit report/cache"], route: "vm casu delegate verb -> src/delegate.js (standalone node entry on delegate hosts as report)", verification: "status both hosts divergence read (0 = desired==applied), disk_free whole percent, age < 2h, spot match when run", audit: "delegate record (cmd, per-host ok/divergence/disk)", rollback: "read-only observation; disable casu-delegate timer on host, cached reports age out stale" },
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
  const resolved = resolveAddress(registry, query);
  if (resolved) { const p = resolved.projectEntry;
    return { project: resolved.project, component: resolved.component,
      environment: resolved.environment,
      address: `${resolved.project}/${resolved.component}` +
        (resolved.environment ? `@${resolved.environment}` : ""),
      type: inferType(resolved.project, p), tier: inferTier(resolved.project, p),
      source_dir: p.source_dir, canonical_host: hostOf(resolved.project, p, "prod"),
      preview_host: hostOf(resolved.project, p, "preview"),
      components: (p.components || []).map((c) => c.name),
      git: gitState(p.source_dir) }; }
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
/**
 * verb dispatch table (infra-dispatch-registry slice 1): open set,
 * declaration-populated. each entry {name, aliases?, usage, run}.
 * run(ctx) with ctx {verb, arg, args, json}; returns out object, or
 * a number for early exit (already printed / panel / ssh passthrough).
 * unknown verb fails loud listing known; usage generated from table.
 */
const txRun = async ({ verb, arg, args, json }) => { let out;
        const tx = await import("./transactions.js");
        const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
        // positional tx id parity (slice 0, oz 2027-01-02): every
        // tx subcommand taking an id accepts `casu tx <sub> <tx-id>`
        // and `--tx <tx-id>` interchangeably.
        const txId = () => flag("--tx") || (args[2] && !args[2].startsWith("--") ? args[2] : null);
        if (verb === "shell") { await tx.shell(arg); return 0; }
        else if (arg === "open") out = tx.open({ kind: flag("--kind") || "task", title: flag("--title"), parent: flag("--parent"), chat: flag("--chat"), taskTypes: (flag("--types") || "").split(",").filter(Boolean), autonomous: args.includes("--autonomous"), origin: flag("--origin"), path: flag("--path") || process.cwd(), sharedScope: flag("--shared-scope"), owner: flag("--owner-type") ? { type: flag("--owner-type"), id: flag("--owner-id"), heartbeatIntervalMs: flag("--heartbeat-interval-ms") ? Number(flag("--heartbeat-interval-ms")) : null } : null });
        else if (arg === "do") out = await tx.doActionAsync(txId(), { command: flag("--command"), provenance: flag("--provenance"), cwd: flag("--cwd") || process.cwd(), retain: args.includes("--retain"), summary: flag("--summary") });
        else if (arg === "turn") out = tx.turn(txId(), { ask: flag("--ask") || "", decision: flag("--decision") || "", action: flag("--action") || "" });
        else if (arg === "scope") out = await tx.touchScope(txId(), flag("--kind"), flag("--target") || "all");
        else if (arg === "close") { await tx.refreshScopes(txId()); out = tx.close(txId(), { message: flag("--message"), digest: flag("--digest"), testsGreen: args.includes("--tests-green") || undefined, testCommand: flag("--test-command") || undefined }); }
        else if (arg === "suspend") out = tx.suspend(txId(), { reason: flag("--reason") || "", resumeCondition: flag("--resume-condition") || "" });
        else if (arg === "resume") out = tx.resume(txId());
        else if (arg === "abort") out = tx.abort(txId(), flag("--reason") || "");
        else if (arg === "list") { const lean = (t) => ({ id: t.id, kind: t.kind, title: t.title, state: t.state, autonomous: !!t.autonomous, origin: t.origin || null, owner: t.owner || null, actions: t.actions.length, parent: t.parent || null, sharedScope: t.sharedScope || null, outcome: tx.deriveOutcome(t) });
          if (flag("--view") || flag("--search") || flag("--limit") || flag("--offset")) {
            const q = tx.queryTx({ view: flag("--view") || "all", search: flag("--search"),
              limit: Number(flag("--limit")) || 20, offset: Number(flag("--offset")) || 0,
              includeTest: args.includes("--include-test") });
            out = { ...q, rows: q.rows.filter((t) => !args.includes("--autonomous") || t.autonomous).map(lean) };
          } else out = tx.list().filter((t) => args.includes("--include-test") || !tx.isTestTx(t)).filter((t) => !args.includes("--autonomous") || t.autonomous).map(lean); }
        else if (arg === "show") out = tx.txStory(tx.load(txId()));
        else if (arg === "backfill-outcomes") out = tx.backfillOutcomes({ apply: args.includes("--apply") });
        else if (arg === "children") out = tx.children(txId());
        else if (arg === "reconcile") out = tx.reconcile(txId());
        else if (arg === "summary") out = tx.summary(txId());
        else if (arg === "progress") { const num = (n) => flag(n) === null ? null : Number(flag(n));
          out = tx.progress(txId(),
            { phase: flag("--phase"), done: num("--done"), total: num("--total"),
              note: flag("--note") || "", state: flag("--state") || "running", next: flag("--next") }); }
        else if (arg === "heartbeat") out = tx.heartbeat(txId(), { heartbeatIntervalMs: flag("--heartbeat-interval-ms") ? Number(flag("--heartbeat-interval-ms")) : null });
        else if (arg === "owner-census") out = tx.ownerCensus();
        else if (arg === "bound") { const b = tx.boundTx({ session: flag("--session"), job: flag("--job") }); out = b ? { tx: b.id, kind: b.kind, title: b.title, owner: b.owner } : { tx: null }; }
        else if (arg === "blobs") { const m = await import("./capture-record.js"); out = args.includes("prune") ? m.pruneExpiredBlobs(tx.STORE) : { blobDir: m.blobDir(tx.STORE) }; }
        else if (arg === "bypasses") { const m = await import("./capture-record.js"); out = m.listBypasses(tx.STORE); }
        else if (arg === "status") { const opts = flag("--stale-after") ? { staleAfterSeconds: Number(flag("--stale-after")) * 60 } : {};
          out = args.includes("--open") ? tx.statusOpen(opts)
            : tx.status(txId(), opts);
          if (!json) { console.log(tx.formatStatus(out)); return 0; } }
        else if (arg === "witness") { const sub = args[2];
          const wid = flag("--tx") || (args[3] && !args[3].startsWith("--") ? args[3] : null);
          const surfaces = args.flatMap((a, i) => a === "--surface" ? [args[i + 1]] : []);
          if (sub === "add") out = tx.witnessAdd(wid, surfaces,
            { phase: flag("--phase"), total: flag("--total"), pattern: flag("--pattern"),
              field: flag("--field"), label: flag("--label"), next: flag("--next"),
              state: flag("--state"), completeAtTotal: !args.includes("--no-complete") });
          else if (sub === "list") out = tx.witnessList(wid);
          else if (sub === "remove") out = tx.witnessRemove(wid, flag("--witness") || surfaces[0] ||
            (args[4] && !args[4].startsWith("--") ? args[4] : null));
          else if (sub === "poll") { out = tx.witnessPoll(wid);
            if (!json) { console.log(tx.formatWitnessPoll(out)); return 0; } }
          else if (sub === "run") { let stop = false;
            const onSig = () => { stop = true; };
            process.on("SIGINT", onSig);
            try { out = await tx.witnessRun(wid,
              { intervalSeconds: Number(flag("--interval")) || 30,
                maxPolls: flag("--max-polls") ? Number(flag("--max-polls")) : Infinity,
                shouldStop: () => stop,
                onPoll: (r) => console.log(json ? JSON.stringify(r) : tx.formatWitnessPoll(r)) }); }
            finally { process.off("SIGINT", onSig); }
            if (!json) { console.log(`${wid}: witness stopped after ${out.polls} poll(s), ${out.changes} change(s)`); return 0; } }
          else out = { error: "usage: casu tx witness add <tx-id> --surface <kind>:<target>[?phase=P&total=N&pattern=R&field=a.b] [--phase P] [--total N] [--pattern R] [--field F] [--label L] [--next N] [--state S] [--no-complete]|list <tx-id>|poll <tx-id>|run <tx-id> [--interval seconds] [--max-polls N]|remove <tx-id> <witness-id>|--surface <kind>:<target>; kinds dir|file|log|json|proc|cmd" }; }
        else out = { error: "usage: casu tx open [--parent id|--shared-scope path]|do|turn|progress <tx-id> --phase P [--done n --total n] [--note N] [--state running|blocked|failed|done] [--next N]|status [<tx-id>|--open] [--stale-after minutes]|witness add|list|poll|run|remove|scope|close --tx <tx-id> [--message M] [--digest D] [--tests-green|--test-command C]|abort --tx <tx-id> [--reason R]|suspend --tx <tx-id> [--reason R] [--resume-condition C]|resume --tx <tx-id>|list|show|children|reconcile|summary; casu shell <tx-id>" };
      return out; };

/** central logs aggregate for consumers (errors/queue/problems):
 * remote via logs.consultConfig() (env, else enrollment token
 * file + canonical url), else local store when one exists.
 * failure/no-config is labeled unavailable, never silently empty. */
const fetchLogAggregate = async (since = "30d") => {
  const logs = await import("./logs.js");
  const cfg = logs.consultConfig();
  if (cfg) {
    const out = await logs.consultLogs({ since, kinds: false, cfg });
    if (out.source === "central") return { ...out.aggregate, source: "central" };
    return { since: null, problems: [], unavailable: out.unavailable };
  }
  if (!logs.storeExists())
    return { since: null, problems: [],
      unavailable: "no logs read token configured and no local store" };
  return logs.problems({ since });
};

const errorsRun = async ({ arg, args }) => {
  const errors = await import("./errors.js");
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  if (arg === "report") return errors.report({ surface: flag("--surface"), kind: flag("--kind"), message: flag("--message"), severity: flag("--severity") || "error" });
  if (arg === "list") return errors.listWithLogs({
    logAggregate: args.includes("--no-logs") ? null : await fetchLogAggregate(flag("--since") || "30d"),
    surface: flag("--surface"), kind: flag("--kind") });
  if (arg === "acknowledge") return errors.acknowledge({ kind: flag("--kind") || args[2] });
  if (arg === "prune") return errors.retention({ days: Number(flag("--days")) || undefined, max: Number(flag("--max")) || undefined, apply: args.includes("--apply") });
  return { error: "usage: casu errors report|list|acknowledge --kind K|prune [--days n] [--max n] [--apply]" };
};

const logsRun = async ({ arg, args }) => {
  const logs = await import("./logs.js");
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const flags = (n) => args.flatMap((a, i) =>
    a === n && args[i + 1] ? [args[i + 1]] : []);
  const cfg = args.includes("--local") ? null : logs.consultConfig();
  const remote = !!cfg;
  const unavailable = args.includes("--local")
    ? "central logs unavailable: --local forced and no local store exists"
    : "central logs unavailable: no read token configured " +
      "and no local store (enroll or set CASU_LOGS_READ_TOKEN)";
  const fetchRemote = async (path) => {
    const res = await fetch(`${cfg.url}${path}`,
      { headers: { authorization: `Bearer ${cfg.readToken}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false)
      throw new Error(`logs consult ${res.status}: ${body.error || "failed"}`);
    return body.result;
  };
  // same server component as every mount (spec polybius-log-
  // viewer): remote POST /logs/query.json, local direct call
  // labeled local. no second read path, identical event ids
  // for identical filter objects.
  const queryComponent = async (filter, mode = "stream") => {
    if (remote) {
      const res = await fetch(`${cfg.url}/logs/query.json`, {
        method: "POST",
        headers: { "content-type": "application/json",
          authorization: `Bearer ${cfg.readToken}` },
        body: JSON.stringify({ filter, mode }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.ok === false)
        throw new Error(`logs query ${res.status}: ${body.error || "failed"}` +
          (body.key ? ` (key ${body.key})` : ""));
      return body.result;
    }
    if (!logs.storeExists())
      return { state: "unavailable", source: "local", mode,
        fetched_at: new Date().toISOString(), reason: unavailable,
        total: null, returned: 0, events: [], problems: [], kinds: [],
        facets: null, scope: null, filter, next_cursor: null };
    return logs.queryLogsComponent({ filter, mode, source: "local" });
  };
  const facetLine = (label, counts) => counts && Object.keys(counts).length
    ? `${label}: ${Object.entries(counts).sort((a, b) => b[1] - a[1])
        .slice(0, 15).map(([k, n]) => `${k} ×${n}`).join(" · ")}` : null;
  const envelopeText = (env) => [
    `${env.state === "ok" ? "●" : env.state === "empty" ? "○" : "▲"} ` +
      `state ${env.state} · source ${env.source} · fetched ${env.fetched_at}` +
      ` · total ${env.total ?? "unknown"} · returned ${env.returned}` +
      (env.scope?.clamped ? ` · scope clamped: ${JSON.stringify(env.scope.clamps || env.scope)}` : "") +
      (env.reason ? ` · reason: ${env.reason}` : ""),
    facetLine("property", env.facets?.filtered?.property),
    facetLine("level", env.facets?.filtered?.level),
    facetLine("kind", env.facets?.filtered?.kind),
    facetLine("agent", env.facets?.filtered?.agent),
    env.next_cursor ? `next page: --cursor ${env.next_cursor}` : null,
  ].filter(Boolean).join("\n");
  const parseFilter = (positionalProperty) => {
    const KNOWN = ["--property", "--level", "--kind", "--since", "--until",
      "--fingerprint", "--trace", "--text", "--field", "--limit",
      "--cursor", "--skew", "--local", "--json"];
    for (const a of args.slice(1))
      if (a.startsWith("--") && !KNOWN.includes(a))
        throw new Error(`logs unknown flag: ${a} (known: ${KNOWN.join(" ")})`);
    const dim = (n) => {
      const vals = flags(n).flatMap((v) => v.split(","))
        .map((v) => v.trim()).filter(Boolean);
      return vals.length ? vals : null;
    };
    const fields = {};
    for (const kv of flags("--field")) {
      const i = kv.indexOf("=");
      if (i <= 0) throw new Error(`logs --field wants k=v, got ${kv}`);
      fields[kv.slice(0, i)] = kv.slice(i + 1);
    }
    const property = dim("--property") ||
      (positionalProperty ? [positionalProperty] : null);
    return { ...(property ? { property } : {}),
      ...(dim("--level") ? { level: dim("--level") } : {}),
      ...(dim("--kind") ? { kind: dim("--kind") } : {}),
      ...(flag("--since") ? { since: logs.parseSince(flag("--since")) } : {}),
      ...(flag("--until") ? { until: logs.parseSince(flag("--until")) } : {}),
      ...(flag("--fingerprint") ? { fingerprint: flag("--fingerprint") } : {}),
      ...(flag("--trace") ? { trace: flag("--trace") } : {}),
      ...(flag("--text") ? { text: flag("--text") } : {}),
      ...(Object.keys(fields).length ? { fields } : {}),
      ...(args.includes("--skew") ? { skew: true } : {}),
      ...(flag("--cursor") ? { cursor: flag("--cursor") } : {}),
      limit: Number(flag("--limit")) || 100 };
  };
  if (arg === "emit") {
    // agent emit (fork 2/3): identity stamped server-side from
    // the unified-auth logs:emit credential, never from flags
    // or fields. tx defaults to the open tx covering cwd.
    const emit = await import("./log-emit.js");
    const fields = {};
    for (const kv of flags("--field")) {
      const i = kv.indexOf("=");
      if (i <= 0) return { error: `logs emit --field wants k=v, got ${kv}` };
      fields[kv.slice(0, i)] = kv.slice(i + 1);
    }
    let tx = flag("--tx");
    if (!tx) {
      try {
        const t = await import("./transactions.js");
        const cwd = process.cwd();
        tx = t.list().filter((x) => x.state === "open" && x.path &&
          (cwd === x.path || cwd.startsWith(x.path + "/")))
          .sort((a, b) => b.path.length - a.path.length)[0]?.id || null;
      } catch { tx = null; }
    }
    const event = { property: flag("--property"), kind: flag("--kind"),
      msg: flag("--msg"), ...(flag("--level") ? { level: flag("--level") } : {}),
      fields, ...(tx ? { tx } : {}),
      ...(flag("--progress") ? { progress: flag("--progress") } : {}),
      ...((flag("--chat") || process.env.CASU_CHAT_ID)
        ? { chat: flag("--chat") || process.env.CASU_CHAT_ID } : {}),
      ...(flag("--trace") ? { trace: flag("--trace") } : {}) };
    const out = await emit.emitEvent(event, emit.emitConfig());
    if (!out.sent) return { error: `logs emit dropped: ${out.error}`,
      sent: false, dropped: true, event: { property: event.property,
        kind: event.kind, tx: event.tx || null } };
    return { ...out, text: `● emitted ${out.kind} id ${out.ids?.[0]} ` +
      `property ${out.property} agent ${out.agent}` +
      (out.spoofed_identity_fields_ignored
        ? ` (spoofed identity fields ignored: ${out.spoofed_identity_fields_ignored.join(",")})` : "") };
  }
  if (arg === "event") {
    const id = Number(args[1] && !args[1].startsWith("--") ? args[1] : flag("--id"));
    if (!id) return { error: "usage: casu logs event <id>" };
    let env;
    if (remote) {
      const res = await fetch(`${cfg.url}/logs/event.json`, {
        method: "POST",
        headers: { "content-type": "application/json",
          authorization: `Bearer ${cfg.readToken}` },
        body: JSON.stringify({ id }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.ok === false)
        throw new Error(`logs event ${res.status}: ${body.error || "failed"}`);
      env = body.result;
    } else if (!logs.storeExists()) {
      return { state: "unavailable", found: false, event: null,
        unavailable, text: `▲ ${unavailable}` };
    } else env = logs.getLogEventComponent({ id, source: "local" });
    return { ...env, text: env.found
      ? logs.formatLogs([env.event]) : `○ no event ${id} in scope (state ${env.state})` };
  }
  if (arg === "problems") {
    const filter = parseFilter(null);
    if (!filter.since) filter.since = logs.parseSince("30d");
    const env = await queryComponent(filter, "aggregate");
    const out = { since: filter.since, problems: env.problems || [],
      source: env.source, state: env.state, total: env.total,
      returned: env.returned, fetched_at: env.fetched_at,
      facets: env.facets, scope: env.scope,
      ...(env.state === "unavailable" ? { unavailable: env.reason } : {}) };
    out.text = envelopeText(env) + "\n" + logs.formatProblems(out);
    return out;
  }
  if (arg === "rotate") {
    // rotation acts on the store that holds the lines: central
    // when configured (casu producer bearer, read token stays
    // read-only), local only when forced or unconfigured — never
    // a silent rotate of an absent local store dressed as central.
    const apply = args.includes("--apply");
    if (!remote) return { source: "local", ...logs.rotate({ apply }) };
    const token = logs.selfToken();
    if (!token)
      return { source: "unavailable",
        unavailable: "central rotate unavailable: no casu producer " +
          "token in the logs token file (enroll casu first)" };
    const res = await fetch(`${cfg.url}/logs/rotate`, {
      method: "POST",
      headers: { "content-type": "application/json",
        authorization: `Bearer ${token}` },
      body: JSON.stringify({ apply }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false)
      return { source: "unavailable",
        unavailable: `central rotate failed: ${body.error || res.status}` };
    return { source: "central", ...body.result };
  }
  if (arg === "kinds") {
    if (remote) {
      try { return await fetchRemote("/logs/kinds.json"); }
      catch (e) {
        return { unavailable: `central kinds unavailable (${e.message}); ` +
          "server deploy may be owed", kinds: [] };
      }
    }
    if (!logs.storeExists()) return { unavailable, kinds: [] };
    return logs.kinds({});
  }
  if (arg === "acknowledge") return logs.acknowledgeKind({ kind: flag("--kind") || args[2] });
  if (arg === "enroll") {
    const slugs = flag("--property") ? [flag("--property")]
      : logs.topProperties(loadRegistry());
    const out = logs.enrollProperties({ slugs,
      tokensFile: flag("--tokens-file") || process.env.CASU_LOGS_TOKENS_FILE || undefined,
      apply: args.includes("--apply") });
    appendAudit({ verb: "logs", cmd: "enroll", applied: out.applied,
      enrolled_count: out.enrolled_count, added: out.added });
    return out;
  }
  if (arg === "ingest") return logs.ingest({ property: flag("--property"),
    level: flag("--level") || "info", kind: flag("--kind"),
    msg: flag("--msg"), trace: flag("--trace") || undefined });
  // stream: `logs stream [flags]`, `logs <property> [flags]`
  // (property = filter, back-compat), or bare `logs [flags]`.
  const positional = arg && arg !== "stream" && !arg.startsWith("--")
    ? arg : null;
  let filter;
  try { filter = parseFilter(positional); }
  catch (e) { return { error: e.message }; }
  const env = await queryComponent(filter, "stream");
  return { ...env, count: env.returned,
    text: envelopeText(env) + "\n" +
      (env.events?.length ? logs.formatLogs([...env.events].reverse())
        : env.state === "empty"
          ? "○ no log lines match this filter (counts above prove the scope)"
          : `▲ ${env.reason || env.state}`) };
};

const frictionRun = async ({ arg, args }) => {
  const f = await import("./friction.js");
  return f.frictionCmd(arg || "list", args.slice(1));
};

const progressRun = async ({ arg, args }) => {
  const progress = await import("./progress.js");
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const KNOWN = ["--id", "--owner", "--label", "--class", "--phase",
    "--note", "--done", "--total", "--terminal", "--heartbeat", "--heartbeat-interval-ms",
    "--source", "--endpoint", "--query-address", "--timeout-ms", "--kind",
    "--active", "--stale", "--include-test", "--history", "--tx-id",
    "--retention-days", "--apply", "--no-push", "--view", "--search",
    "--limit", "--offset", "--test"];
  for (const a of args.slice(1))
    if (a.startsWith("--") && !KNOWN.includes(a))
      return { error: `progress unknown flag: ${a} (known: ${KNOWN.join(" ")})` };
  if (arg === "report") {
    const rec = progress.report({ id: flag("--id"), owner: flag("--owner"),
      label: flag("--label"), class: flag("--class") || undefined,
      phase: flag("--phase"), note: flag("--note"),
      done: flag("--done") ?? undefined, total: flag("--total") ?? undefined,
      terminal: flag("--terminal"), heartbeat: args.includes("--heartbeat"), heartbeat_interval_ms: flag("--heartbeat-interval-ms") ? Number(flag("--heartbeat-interval-ms")) : undefined,
      source: flag("--source") || undefined, endpoint: flag("--endpoint"),
      query_address: flag("--query-address"),
      tx_id: flag("--tx-id"),
      update_kind: flag("--kind") || undefined,
      test: args.includes("--test") });
    // push records needing central visibility (direct-source
    // records are read at their endpoint; the declaration
    // itself still pushes so infra knows where to look).
    const central = args.includes("--no-push")
      ? { pushed: false, reason: "--no-push" }
      : await progress.pushCentral(rec);
    const { history, ...leanRec } = rec;
    return { ...(args.includes("--history") ? rec : leanRec), central };
  }
  if (arg === "list") {
    const opts = { class: flag("--class"),
      active: args.includes("--active"), stale: args.includes("--stale"),
      includeHistory: args.includes("--history"),
      includeTest: args.includes("--include-test") };
    if (flag("--view") || flag("--search") || flag("--limit") || flag("--offset"))
      return progress.query({ ...opts, view: flag("--view") || "all",
        search: flag("--search"), limit: Number(flag("--limit")) || 20,
        offset: Number(flag("--offset")) || 0 });
    return progress.list(opts);
  }
  if (arg === "show") return progress.show(flag("--id") || args[2],
    { includeHistory: args.includes("--history") });
  if (arg === "query") return progress.queryProducer(
    flag("--id") || args[2],
    { timeoutMs: Number(flag("--timeout-ms")) || undefined });
  if (arg === "sweep") return progress.sweepStaleQueries();
  if (arg === "prune") return progress.prune({
    retentionDays: Number(flag("--retention-days")) || undefined,
    apply: args.includes("--apply") });
  if (arg === "backfill-history") return progress.backfillHistory({
    apply: args.includes("--apply") });
  return { error: "usage: casu progress report --id --owner --label [--class machine|agent] [--phase --note --done --total --terminal --heartbeat --source push|direct --endpoint --query-address --tx-id] | list [--class --active --stale --include-test --history --view live|history|all --search q --limit n --offset n] | show <id> [--history] | query <id> [--timeout-ms n] | prune [--retention-days n] [--apply]" };
};

const queueRun = async ({ arg, args }) => {
  const q = await import("./queue.js");
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const pos = args.filter((a, i) => i > 1 && !a.startsWith("--") && !args[i-1].startsWith("--"));
  if (arg === "add") return q.add({ title: flag("--title") || pos.join(" "), owner: flag("--owner"), state: flag("--state") || "open" });
  if (arg === "list") return { counts: q.counts(), items: q.list({ state: flag("--state") }) };
  if (arg === "event") return q.event(pos[0], { note: flag("--note") || pos.slice(1).join(" ") });
  if (arg === "state") return q.setState(pos[0], pos[1], { note: flag("--note") || "" });
  if (arg === "aging") return q.aging({ staleDays: Number(flag("--stale-days")) || undefined });
  if (arg === "sync-logs") {
    const aggregate = await fetchLogAggregate(flag("--since") || "30d");
    if (aggregate.unavailable)
      return { error: `logs aggregate unavailable: ${aggregate.unavailable}` };
    const out = q.syncLogProblems(aggregate,
      { minWarning: Number(flag("--min-warning")) || 3 });
    appendAudit({ verb: "queue", cmd: "sync-logs",
      created: out.created, updated: out.updated });
    return out;
  }
  if (arg === "mcp-tools") return { tools: q.queueMcpTools() };
  return { error: "usage: casu queue add|list|event|state|aging|sync-logs [--since Nd] [--min-warning n]|mcp-tools" };
};

const archiveRun = async ({ arg, args }) => {
  const archive = await import("./archive.js");
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  if (arg === "scan") return archive.scan({ root: flag("--root") || undefined, limit: Number(flag("--limit")) || 20, all: args.includes("--all") });
  if (arg === "ship") return archive.ship({ path: args[2], name: flag("--name"), apply: args.includes("--apply") });
  if (arg === "restore") return archive.restore({ slug: args[2], out: flag("--out") || undefined });
  return { error: "usage: casu archive scan|ship <path> --name <slug> [--apply]|restore <slug> [--out path]" };
};

const historyRun = async ({ arg, args }) => {
  const { historyGrep, formatHistory } = await import("./history.js");
  if (arg !== "grep") return { error: "usage: casu history grep <term> [--limit n]" };
  const li = args.indexOf("--limit");
  const limit = li >= 0 ? Number(args[li + 1]) || 50 : 50;
  const term = args.slice(2).filter((a, i, arr) => a !== "--limit" && arr[i - 1] !== "--limit").join(" ");
  if (!term) return { error: "usage: casu history grep <term> [--limit n]" };
  const out = historyGrep(term, { limit });
  appendAudit({ verb: "history", cmd: "grep", term, deduped: out.deduped, total: out.total });
  out.text = formatHistory(out);
  return out;
};

const transitRun = async ({ arg, args }) => {
  const transit = await import("./transit.js");
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  let out;
  if (arg === "departures") out = await transit.departures({ stop: flag("--stop"), route: flag("--route"), direction: flag("--direction"), limit: Number(flag("--limit")) || 10 });
  else if (arg === "stops") out = await transit.stops({ search: flag("--search") || args.slice(2).join(" "), limit: Number(flag("--limit")) || 20 });
  else return { error: "usage: casu transit departures --stop <id|name> [--route R] [--direction 0|1] [--limit n] | stops --search <text>" };
  appendAudit({ verb: "transit", cmd: arg, stop: out.stop_id || null, feed_timestamp: out.feed_timestamp || null });
  out.text = transit.formatTransit(out);
  return out;
};

const apiVerbRun = (verb) => async ({ arg, args }) => {
  const m = await import("./api-verbs.js");
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  let out;
  if (verb === "today") { out = await m.today({ date: flag("--date") }); out.text = m.formatToday(out); }
  else if (verb === "travel") { out = await m.travel(args[1] && !args[1].startsWith("--") ? args[1] : null); out.text = m.formatTravel(out); }
  else if (verb === "blog") {
    out = await m.blogCmd(arg || "list", args[2], { kind: flag("--kind"), limit: Number(flag("--limit")) || 20 });
    out.text = m.formatBlog(out);
  } else if (verb === "switch") {
    out = await m.switchCmd(arg || "list", args[2], { mode: args[3], reason: flag("--reason"), apply: args.includes("--apply"), limit: Number(flag("--limit")) || 20 });
    out.text = m.formatSwitch(out);
  } else if (verb === "discourse") {
    out = await m.discourseCmd(arg || "list", args[2], { property: flag("--property"), limit: Number(flag("--limit")) || 20 });
    out.text = m.formatDiscourse(out);
  } else if (verb === "bidipoqo") {
    out = await m.bidipoqoCmd(arg || "status", args[2], { limit: Number(flag("--limit")) || 20 });
    out.text = m.formatBidipoqo(out);
  } else if (verb === "irc") { out = await m.ircCmd(arg || "status"); out.text = m.formatIrc(out); }
  else if (verb === "playa") { out = await m.playaCmd(arg || "now", args.slice(2).join(" ") || null, { limit: Number(flag("--limit")) || 10 }); out.text = m.formatPlaya(out); }
  else if (verb === "hub") { out = await m.hubCmd(arg, { limit: Number(flag("--limit")) || 10, full: args.includes("--full") }); out.text = m.formatHub(out); }
  else if (verb === "health") { out = await m.healthCmd(arg && !arg.startsWith("--") ? arg : null); out.text = m.formatHealth(out); }
  else if (verb === "search") { out = await m.searchCmd(arg, args.slice(2).filter((a) => a !== "--limit" && a !== flag("--limit")).join(" "), { limit: Number(flag("--limit")) || 10 }); out.text = m.formatSearch(out); }
  else if (verb === "games") { out = await m.gamesCmd(arg || "list"); out.text = m.formatGames(out); }
  else if (verb === "cads") { out = await m.cadsCmd(arg, args.slice(2)); out.text = m.formatCads(out); }
  else if (verb === "registry") {
    let record = null;
    if (arg === "put" && args[3]) record = JSON.parse(readFileSync(args[3], "utf8"));
    out = await m.registryCmd(arg || "list", args[2], { record, apply: args.includes("--apply") });
  }
  appendAudit({ verb, cmd: arg || verb, ok: out.ok !== false, dry_run: out.dry_run ?? null });
  return out;
};

const tasksRun = async ({ arg, args }) => {
  const tr = await import("/home/hatch/workspace/wake-trigger/task-runner/task-runner.mjs");
  const sub = arg || "status";
  if (sub === "status") return tr.status();
  if (sub === "list") return { tasks: [...tr.loadTasks().tasks.keys()] };
  if (sub === "history") return { history: JSON.parse(JSON.stringify(tr.status().tasks)) };
  if (sub === "run") return await tr.runOne(args[1], { manual: true });
  return { error: "usage: casu tasks status|list|run <name>|history" };
};
const essayRun = async ({ arg, args }) => {
  const eb = await import("/home/hatch/workspace/essay-builder/src/driver.js");
  const sub = arg || "lint";
  const dir = args[2];
  if (!dir) return { error: "usage: casu essay lint|render|review <piece-dir> [--venue V]" };
  const vi = args.indexOf("--venue");
  const venue = vi === -1 ? undefined : args[vi + 1];
  if (sub === "lint") return eb.lint(dir);
  if (sub === "render") return eb.renderPiece(dir, { venue });
  if (sub === "review") return eb.review(dir);
  if (sub === "publish") return eb.publish(dir, { venue, go: args.includes("--go") });
  return { error: "usage: casu essay lint|render|review|publish <piece-dir> [--venue V] [--go]" };
};
export const VERBS = [
  { name: "essay", usage: "casu essay lint|render|review|publish <piece-dir> [--venue V] [--go] (essay builder, ~/workspace/essay-builder)", run: essayRun },
  { name: "tasks", usage: "casu tasks status|list|run <name> (task-directory runner, ~/tasks.d)", run: tasksRun },
  { name: "flows", usage: "casu flows list|status|show <unit>|define --file <unit.json>|define --name <slug> [--needs a,b] [--depends-on unit:cap@1] [--schedule-interval secs|--schedule-daily HH:MM] [--outputs cap@1] (task-flows management surface; spec task-flows, kb flows)", run: async ({ arg, args }) => { const m = await import("./flows.js"); return m.flowsRun({ arg, args }); } },
  { name: "today", usage: "casu today [--date YYYY-MM-DD] (calendar read)", run: apiVerbRun("today") },
  { name: "travel", usage: "casu travel [destination] (dashboard chains + calendar)", run: apiVerbRun("travel") },
  { name: "registry", usage: "casu registry get|list|put <id> <file.json>|delete <id> [--apply] (dry-run default)", run: apiVerbRun("registry") },
  { name: "switch", usage: "casu switch list|show <slug>|history [slug]|flip <slug> prod|preview --reason <why> [--apply]", run: apiVerbRun("switch") },
  { name: "discourse", usage: "casu discourse list [--property P]|show <slug>", run: apiVerbRun("discourse") },
  { name: "bidipoqo", usage: "casu bidipoqo status|jobs|result <bp-id> (submit via connector)", run: apiVerbRun("bidipoqo") },
  { name: "blog", usage: "casu blog list [--kind K] [--limit n]|read <slug>", run: apiVerbRun("blog") },
  { name: "irc", usage: "casu irc status (bownser health + hardchats host)", run: apiVerbRun("irc") },
  { name: "playa", usage: "casu playa now|search <q>|stats (la.playa read; control via connector)", run: apiVerbRun("playa") },
  { name: "hub", usage: "casu hub iop|daily [--limit n] [--full]|retention", run: apiVerbRun("hub") },
  { name: "health", usage: "casu health [property] (registry host + healthz.json)", run: apiVerbRun("health") },
  { name: "search", usage: "casu search suno|lyrics|wordspace <query> [--limit n]", run: apiVerbRun("search") },
  { name: "games", usage: "casu games list|status (host reachability)", run: apiVerbRun("games") },
  { name: "cads", usage: "casu cads log c=<0-10> [n=🚬 a= d= s=] [note=...]|latest (local cli only; values stdout only, never audit)", run: apiVerbRun("cads") },
  { name: "transit", usage: "casu transit departures --stop <id|name> [--route R] [--direction 0|1] [--limit n] | stops --search <text>", run: transitRun },
  { name: "transcribe", usage: "casu transcribe <youtube-url|id> [--lang l] [--out dir] [--adapter youtube-transcript|yt-dlp-whisper] (transcript + sidecar manifest; spec casu-transcribe)", run: async ({ arg, args }) => { const m = await import("./transcribe.js"); const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; }; const out = await m.transcribe(arg, { lang: flag("--lang") || "en", out: flag("--out"), adapter: flag("--adapter") }); appendAudit({ verb: "transcribe", video_id: out.video_id, adapter: out.adapter, segments: out.segment_count }); return out; } },
  { name: "upload", usage: "casu upload <file> --to youtube --title <title> [--description D] [--tags a,b] [--privacy public|unlisted|private] [--dry-run] | casu upload adapters|status <adapter> (publish content to places, adapter registry, youtube first)", run: async ({ arg, args }) => { const m = await import("./upload.js"); const out = await m.uploadRun({ arg, args }); if (out.url) appendAudit({ verb: "upload", adapter: out.adapter, id: out.id, url: out.url, title: out.title, privacy: out.privacy }); return out; } },
  { name: "output", usage: "casu output [totals|projects|timeline] (december 2026 deduplicated output; explorer https://output.casuconsulto.click/)", run: async ({ arg }) => { const fs = await import("node:fs"); const d = JSON.parse(fs.readFileSync(process.env.HOME + "/workspace/output-explorer/public/data.json", "utf8")); if (arg === "projects") return d.projects; if (arg === "timeline") return d.timeline; return { totals: d.totals, raw: d.raw, projects: d.projects.length, explorer: "https://output.casuconsulto.click/", report: "~/workspace/your_files/output-report/report.md" }; } },
  { name: "egress", usage: "casu egress status|pending|check <url>|request <url>|tailnet-check <url>|bridge [--port N] [--actor A] [--task T] [--reason R] [--fetch] [--out file] (deny-default egress proxy; grants are oz web tap only, verb never grants; spec egress-proxy)", run: async ({ arg, args }) => { const m = await import("./egress-proxy.js"); return m.egressRun({ arg, args }); } },
  { name: "mail", usage: "casu mail list|read <id>|search <q>|status|ingest|draft --to A --subject S --body B|send --to A --subject S --body B [--confirm] (ses-s3 ingest, scoped api, draft+verified gate; spec casu-mail)", run: async ({ arg, args }) => { const m = await import("./mail.js"); return m.mailRun({ arg, args }); } },
  { name: "scriptable", usage: "casu scriptable status|devices|approve <pairing-code>|revoke <device-id>|pin <component> <version> (scriptable widget adapter; approve is oz pairing-code relay)", run: async ({ arg, args }) => { const m = await import("./scriptable.js"); return m.scriptableRun({ arg, args }); } },
  { name: "notify", usage: "casu notify <doctor-red|deploy|blocked-on-oz|queue-done> <message> [--title T] [--priority 1-5] [--click URL] | status (self-hosted ntfy push, ntfy.casuconsulto.click; publisher token server-side only)", run: async ({ arg, args }) => { const m = await import("./notify.js"); return m.notifyRun({ arg, args }); } },
  { name: "auth", usage: "casu auth status|sessions|grants | mint token|client|grant|list|revoke --instruction '<oz ref>' [--principal N --scopes 'a:b c:d' --to-file ~/.config/casu/<file>|--to-vault <recipient>] (tacitus minter oz 2027-01-02; secret never printed)", run: async ({ arg, args }) => { const m = await import("./auth.js"); const out = await m.authRun({ arg, args }); appendAudit({ verb: "auth", cmd: out.cmd, ok: out.ok, flags: out.flags?.map((f) => f.kind) || null, count: out.count ?? null, principal: out.principal || null, client_id: out.client_id || null, scopes: out.scopes || null, delivered: out.delivered || null }); return out; } },
  { name: "history", usage: "casu history grep <term> [--limit n] (seed 7 history adapter)", run: historyRun },
  { name: "archive", usage: "casu archive scan [--root dir] [--limit n] [--all] | ship <path> --name <slug> [--apply] | restore <slug> [--out path]", run: archiveRun },
  { name: "queue", usage: "casu queue add|list|event|state|aging [--stale-days n]|sync-logs [--since Nd] [--min-warning n]|mcp-tools", run: queueRun },
  { name: "shell-state", usage: "casu shell-state [--receipt] (casu-shell doctor/tx state, fast)", run: async ({args}) => { const m = await import("./shell-state.js"); const st = m.shellState(); return args.includes("--receipt") ? m.writeReceipt(st) : st; } },
  { name: "errors", usage: "casu errors report --surface S --kind K --message M [--severity]|list [--no-logs]|acknowledge --kind K|prune [--days n] [--apply]", run: errorsRun },
  { name: "logs", usage: "casu logs [stream] [<property>] [--property P]... [--level L] [--kind K] [--since iso|Nd] [--until iso] [--field k=v]... [--text T] [--fingerprint F] [--trace T] [--skew] [--limit n] [--cursor C] [--json] | logs problems [filter flags] | logs event <id> | logs emit --property P --kind agent.note|agent.decision|agent.blocked|agent.failed|agent.proof --msg M [--level L] [--tx id] [--progress id] [--chat id] [--field k=v]... | logs rotate [--apply] | logs ingest --property P --kind K --msg M [--level L] | logs enroll [--property P] [--apply] | logs kinds | logs acknowledge --kind K (polybius central structured logging; identity stamped from unified-auth logs:emit credential)", run: logsRun },
  { name: "friction", usage: "casu friction list [--limit n]|count|review (casu-shell dogfood log)", run: frictionRun },
  { name: "orient", usage: "casu orient [--task ...] [--path dir] (doctor/tx/conventions/kb/friction/next actions; casu-shell first-step prompt target)", run: async ({ args }) => { const m = await import("./orient.js"); const ti = args.indexOf("--task"); const pi = args.indexOf("--path"); const task = ti >= 0 ? args.slice(ti + 1).filter((a) => a !== "--path" && a !== args[pi + 1]).join(" ") : args.slice(1).filter((a) => !a.startsWith("--")).join(" "); return m.orient({ task, path: pi >= 0 ? args[pi + 1] : process.cwd(), writeReceipt: true }); } },
  { name: "lifecycle", usage: "casu lifecycle list|stale [--apply-abort-empty]|jobs [run]|tick [--days N]|latency|exec-pre --class K --command C [--doctor D] [--state-changing] [--orient-receipt] [--session ID]|exec-post --cwd D --command C --exit N --class K", run: async ({arg,args}) => { const m = await import("./tx-lifecycle.js"); const t = await import("./transactions.js"); if ((arg||"list")==="list") return m.registries(); if (arg==="stale") return t.staleCheck({applyAbortEmpty:args.includes("--apply-abort-empty")}); if (arg==="jobs") return args.includes("run") ? m.runJobs({txs:t.list()}) : m.listJobs(); if (arg==="tick") { const gi=(f)=>{const i=args.indexOf(f);return i>=0?args[i+1]:undefined;}; const r=m.fire("time.tick",{txs:t.list(),expiryDays:Number(gi("--days")||30),now:gi("--now")?Date.parse(gi("--now")):Date.now()}); await m.pendingDrain(); return r; } if (arg==="latency") return m.latencyStats(t.list()); const g=(f)=>{const i=args.indexOf(f);return i>=0?args[i+1]:undefined;}; if (arg==="exec-pre") { const cls=g("--class")||"read"; const out=m.execPre({cwd:g("--cwd")||process.cwd(),command:g("--command")||"",class:cls,doctor:g("--doctor")||"ok",txState:g("--tx")||null,stateChanging:args.includes("--state-changing")||cls!=="read",trivial:args.includes("--trivial"),orientReceipt:args.includes("--orient-receipt")?true:undefined,sessionId:g("--session")||undefined},{type:g("--type")||null}); console.log(JSON.stringify(out,null,2)); return out.exit; } if (arg==="exec-post") { return t.execPost({cwd:g("--cwd")||process.cwd(),command:g("--command")||"",exit:Number(g("--exit")||0),class:g("--class")||null,events:JSON.parse(g("--events")||"[]"),duration_ms:g("--duration-ms")?Number(g("--duration-ms")):null,suppress_auto_log:args.includes("--suppress-auto-log"),chat:g("--chat")||null,txId:g("--tx")||null,capture:g("--capture")?JSON.parse(g("--capture")):null,session:g("--session")||null,job:g("--job")||null,overrideReason:g("--override-reason")||null}); } if (arg==="reconcile") { const dead=args.flatMap((a,i)=>a==="--dead"&&args[i+1]?[args[i+1]]:[]); const opts={deadOwners:dead,apply:args.includes("--apply"),legacy:args.includes("--legacy")}; return args.includes("--legacy") ? t.legacyClassification(opts) : t.ownerReconcile(opts); }
if (arg==="session-end") { const session=g("--session"); if (session) return t.sessionEndBound(session,{clean:!args.includes("--orphan"),reason:g("--reason")||""}); const txId=g("--tx")||args[2]; if (!txId) throw new Error("usage: casu lifecycle session-end --tx <tx-id>|--session <session-id> [--orphan] [--reason R]"); return t.sessionEnd(txId,{clean:!args.includes("--orphan"),reason:g("--reason")||""}); } throw new Error("usage: casu lifecycle list|stale|reconcile [--apply] [--legacy] [--dead type:id ...]|jobs|tick|latency|exec-pre|exec-post|session-end --tx <id>|--session <id> [--orphan]"); } },
  { name: "progress", usage: "casu progress report --id --owner --label [--class machine|agent] [--phase --note --done --total --terminal --heartbeat --source push|direct --endpoint] | list [--class --active --stale --include-test] | show <id> | prune [--retention-days n] [--apply] (progress producers system; machine realtime/direct-query, agent last-known/push to central ec2 apparatus; spec infra-progress-viewer)", run: progressRun },
  { name: "tx", usage: "casu tx open [--parent id|--shared-scope path]|do|turn|progress <tx-id> --phase P [--done n --total n] [--note N] [--state S] [--next N]|status [<tx-id>|--open]|witness add <tx-id> --surface <kind>:<target> [--phase P] [--total N]|witness list|poll|run|remove|scope|close --tx <tx-id> [--message M]|abort --tx <tx-id> [--reason R]|list|show|children|reconcile|summary", run: txRun },
  { name: "shell", usage: "casu shell <tx-id>", run: txRun },
  { name: "explain", usage: "casu explain [topic]",
    run: async ({ verb, arg, args, json }) => { let out;
  out = explain(arg);
      return out; } },
  { name: "workpath", usage: "casu workpath [name]",
    run: async ({ verb, arg, args, json }) => { let out;
  out = workpath(arg);
      return out; } },
  { name: "index", usage: "casu index [dir]",
    run: async ({ verb, arg, args, json }) => { let out;
  out = indexCheck(arg ? resolve(arg) : ROOT);
      return out; } },
  { name: "status", usage: "casu status",
    run: async ({ verb, arg, args, json }) => { let out;
  out = status(loadRegistry());
      return out; } },
  { name: "doctor", usage: "casu doctor [status|kickoff|run [check...]|wait <check>|gate --class C [--force --approved \"...\"]|--full [project]] (background service; terminal runs no tests, spec doctor-service)",
    run: async ({ verb, arg, args, json }) => { let out;
  const m = await import("./doctor-service.js");
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  if (args.includes("--full")) { const r = await doctorWithDns(loadRegistry(), { audit: true, dns: !args.includes("--no-dns") }); const proj = arg && !arg.startsWith("--") && arg !== "status" ? arg : null; out = proj ? { ...r, items: r.items.filter((i) => i.name === proj) } : r; }
  else if (!arg || arg === "status") out = { ...m.statusReport(), kickoff: m.kickoff() };
  else if (arg === "kickoff") out = m.kickoff();
  else if (arg === "run") { const names = args.slice(2).filter((a) => !a.startsWith("--")); const runners = await m.defaultRunners(names.length ? names : undefined); await m.runBattery(runners).done; out = m.statusReport(); }
  else if (arg === "wait") out = await m.waitCheck(args[2], { timeoutMs: Number(flag("--timeout-ms") || 120000) });
  else if (arg === "gate") { out = m.gate({ cls: flag("--class") || "read", force: args.includes("--force"), approved: flag("--approved") }); if (!out.allow) { console.log(JSON.stringify(out, null, 2)); return out.exit; } }
  else throw new Error("usage: casu doctor [status|kickoff|run [check...]|wait <check>|gate --class C|--full [project]]");
      return out; } },
  { name: "where", usage: "casu where <project|topic>",
    run: async ({ verb, arg, args, json }) => { let out;
  out = where(loadRegistry(), arg);
      return out; } },
  { name: "panel", usage: "casu panel [port]",
    run: async ({ verb, arg, args, json }) => { let out;
  { const { startPanel } = await import("./panel.js"); startPanel(arg ? { port: Number(arg) } : {}); return 0; }
      return out; } },
  { name: "examples", usage: "casu examples [verify] [--no-tests]",
    run: async ({ verb, arg, args, json }) => { let out;
        const { listExamples, verifyExamples } = await import("./scaffold.js");
        out = arg === "verify"
          ? await verifyExamples({ runTests: !args.includes("--no-tests") })
          : { examples: listExamples().map(({ dir, ...e }) => e), verify: "casu examples verify" };
      return out; } },
  { name: "intake", usage: "casu intake <type> <name>",
    run: async ({ verb, arg, args, json }) => { let out;
        const { intakeCli, formatIntake } = await import("./intake.js");
        out = await intakeCli(args.slice(1));
        appendAudit({ verb: "intake", cmd: out.cmd, ok: !!out.ok,
          placement: out.placement || null,
          unknowns: out.unknowns?.length ?? null });
        if (!json) { console.log(formatIntake(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "new", aliases: ["scaffold"], usage: "casu new <type> <name> [--dir <path>] [--tier <tier>] [--dry-run]",
    run: async ({ verb, arg, args, json }) => { let out;
        const { scaffold } = await import("./scaffold.js");
        const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
        // intake first (oz 2026-12-23): placement decides scaffold
        // shape. real scaffold without intake answers is refused;
        // dry-run warns. feature/tenant placement refuses the
        // new-property scaffold and names where it belongs.
        const intakeFile = flag("--intake");
        let intake = null;
        if (intakeFile) {
          const { intakeCli } = await import("./intake.js");
          intake = await intakeCli(["recommend", "--file", intakeFile,
            ...(args.includes("--elicit") ? ["--elicit"] : [])]);
          if (!intake.ok && !intake.placement) out = intake;
          else if (intake.placement === "feature" || intake.placement === "tenant-module")
            out = { ok: false, intake,
              error: `intake placement ${intake.placement} of ${intake.parent || "parent"}: no new-property scaffold; build inside ${intake.parent || "the parent property"} (kb intake)` };
          else if (intake.provisional && !args.includes("--dry-run"))
            out = { ok: false, intake,
              error: `intake provisional (${intake.flipping_unknowns.join(", ")} unknown): answer via elicit (--elicit) or dry-run first` };
        } else if (!args.includes("--dry-run")) {
          out = { ok: false,
            error: "casu new runs intake first: casu intake questions, answer best-of-knowledge, then casu new <type> <name> --intake <answers.json> [--elicit] (kb intake)" };
        }
        if (!out) {
          out = scaffold({ type: arg, name: args[2], dir: flag("--dir") || undefined,
            dryRun: args.includes("--dry-run"),
            tier: flag("--tier") || (intake?.placement === "toy" ? "toys" : undefined) });
          if (intake) out.intake = intake;
          else out.intake_warning = "dry-run without intake; real scaffold requires --intake";
          if (out.ok && !out.dry_run) appendAudit({ verb: "scaffold", type: out.type, name: out.name, dir: out.dir, files: out.written, placement: intake?.placement || null });
        }
      return out; } },
  { name: "deploy", usage: "casu deploy undeployed [--shape full|weekly-stale|daily-collapsed] | casu deploy <project> <dev|preview|prod> [--approved \"...\"] [--source <dir>] [--dry-run] | casu deploy rollback <project> [dev|preview]",
    run: async ({ verb, arg, args, json }) => { let out;
        const { deployProject, rollbackProject } = await import("./deploy.js");
        const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
        const opts = { approved: flag("--approved"), what: flag("--what"),
          source: flag("--source") || undefined,
          dryRun: args.includes("--dry-run"), allowStale: args.includes("--allow-stale"),
          skipTests: args.includes("--skip-tests"),
          skipDns: args.includes("--skip-dns"),
          forceTarget: args.includes("--force-target") };
        if (arg === "undeployed") {
          const { scanUndeployed, renderUndeployed } = await import("./undeployed.js");
          const rows = scanUndeployed(loadRegistry());
          const shape = flag("--shape");
          out = shape ? { shape, text: renderUndeployed(rows, shape), rows }
            : { rows, aged: rows.filter((r) => r.verdict === "built-undeployed").length };
        }
        else if (arg === "rollback") out = await rollbackProject(loadRegistry(), args[2], args[3] || "preview", opts);
        else out = await deployProject(loadRegistry(), arg, args[2] || "preview", opts);
      return out; } },
  { name: "problems", aliases: ["advisory"], usage: "casu problems|advisory [--no-live] [--no-logs] [--logs-since Nd] [--limit N] [--project X]",
    run: async ({ verb, arg, args, json }) => { let out;
        const { collectProblems, advisoryAssignments } = await import("./problems.js");
        const { fetchHostBundle } = await import("./migration.js");
        const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
        const live = !args.includes("--no-live");
        const serverBundles = live ? await Promise.all([fetchHostBundle("ec2"), fetchHostBundle("cloudzy")]) : [];
        const registry = loadRegistry();
        const logAggregate = args.includes("--no-logs") ? null
          : await fetchLogAggregate(flag("--logs-since") || "30d");
        let result = collectProblems({ doctorResult: await doctorWithDns(registry, { dns: !args.includes("--no-dns") }), registry, serverBundles, live, logAggregate });
        if (logAggregate?.unavailable)
          result.sources.logs = `central logs aggregate unavailable: ${logAggregate.unavailable}`;
        if (flag("--project")) result = { ...result, problems: result.problems.filter((p) => p.project === flag("--project")) };
        const limit = Number(flag("--limit") || (verb === "advisory" ? 25 : 50));
        if (verb === "advisory") {
          out = advisoryAssignments(result, { limit });
          appendAudit({ verb: "advisory", assigned: out.counts.assigned, total_problems: out.counts.total_problems, assignment_ids: out.assignments.map((a) => a.assignment_id), rules_version: out.rules_version, live_checked: live });
        } else {
          out = { ...result, problems: result.problems.slice(0, limit), shown: Math.min(limit, result.problems.length) };
          appendAudit({ verb: "problems", counts: result.counts, top: result.problems.slice(0, 5).map((p) => p.id), rules_version: result.rules_version, live_checked: live });
        }
      return out; } },
  { name: "readme", usage: "casu readme|overrides|override <project> --reason <text> (kb readme-lint)",
    run: async ({ verb, arg, args, json }) => { let out;
        const registry = loadRegistry();
        const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
        if (arg === "override") {
          const project = args[2];
          const entry = registry.projects[project];
          if (!entry) out = { error: `unknown project ${project}; casu readme lists registry projects` };
          else {
            out = { ok: true, override: recordReadmeOverride({ project,
              sourceDir: entry.source_dir || null, reason: flag("--reason"),
              recordedAt: flag("--date") || undefined,
              recordedBy: flag("--by") || "tacitus",
              path: flag("--overrides") || undefined }) };
            appendAudit({ verb: "readme-override", project,
              reason: out.override.reason, recorded_at: out.override.recorded_at,
              reflag_at: out.override.reflag_at, recorded_by: out.override.recorded_by });
          }
        } else if (arg === "overrides") {
          out = loadReadmeOverrides(flag("--overrides") || undefined);
        } else {
          const doc = doctor(registry, { audit: false });
          const evals = doc.items.map((i) => ({ project: i.name,
            flag: i.flags.find((f) => f.kind === "readme-stale") || null }));
          const lintFlagged = doc.items
            .map((i) => ({ project: i.name,
              flags: i.flags.filter((f) => README_LINT_KINDS.includes(f.kind))
                .map((f) => ({ kind: f.kind, detail: f.detail })) }))
            .filter((e) => e.flags.length);
          out = { interval_days: doc.readme_freshness.interval_days,
            summary: doc.readme_freshness,
            stale: evals.filter((e) => e.flag).map((e) => ({ project: e.project, detail: e.flag.detail, readme: e.flag.readme })),
            lint: { summary: doc.readme_lint, flagged: lintFlagged },
            usage: 'casu readme | casu readme overrides | casu readme override <project> --reason "..." [--date ISO] [--by name]' };
          if (arg) { out.stale = out.stale.filter((e) => e.project === arg);
            out.lint.flagged = out.lint.flagged.filter((e) => e.project === arg); }
        }
        if (!json && !out.error) {
          if (out.override) console.log(`casu readme override: ${out.override.project} recorded ${out.override.recorded_at.slice(0, 10)} reflags ${out.override.reflag_at.slice(0, 10)} reason: ${out.override.reason}`);
          else if (out.summary) { const s = out.summary; console.log(`casu readme: ${s.checked} checked, ${s.fresh} fresh (${s.fresh_percent}%), ${s.stale} stale (${s.stale_percent}%), ${s.overridden} overridden (${s.overridden_percent}%), ${s.missing} missing, interval ${s.interval_days}d`); for (const e of out.stale) console.log(`  ▲ ${e.project}: ${e.detail}`); if (out.lint) { const l = out.lint.summary; console.log(`casu readme lint: ${l.checked} checked, ${l.clean} clean (${l.clean_percent}%), ${l.flagged} flagged (${l.flagged_percent}%) ${JSON.stringify(l.by_rule)}`); for (const e of out.lint.flagged) for (const f of e.flags) console.log(`  ▲ ${e.project} ${f.kind}: ${f.detail}`); } }
          else console.log(JSON.stringify(out, null, 2));
          return 0;
        }
      return out; } },
  { name: "audit", usage: "casu audit [host] [collectors]",
    run: async ({ verb, arg, args, json }) => { let out;
        const { auditReport, formatAudit, COLLECTOR_IDS } = await import("./audit.js");
        const hostArg = ["ec2", "cloudzy", "both"].includes(arg) ? arg : "both";
        const collArg = ["ec2", "cloudzy", "both"].includes(arg) ? args[2] : arg;
        const collectors = !collArg ? null : collArg === "full" ? "full"
          : collArg.split(",").map((c) => c.trim()).filter(Boolean);
        if (collectors && collectors !== "full" && collectors.some((c) => !COLLECTOR_IDS.includes(c)))
          out = { error: `unknown collector; ids: ${COLLECTOR_IDS.join(",")} or full (advised against)` };
        else {
          if (collectors === "full") console.error("▲ full battery advised against: heavy storage-audit + full sample set, incident/migration use; partial preferred ad hoc");
          out = await auditReport({ hosts: hostArg === "both" ? ["ec2", "cloudzy"] : [hostArg], collectors });
          appendAudit({ verb: "host-audit", mode: out.mode, hosts: Object.fromEntries(
            Object.entries(out.hosts).map(([k, v]) => [k, v.live])) });
          if (!json) { console.log(formatAudit(out)); return 0; }
        }
      return out; } },
  { name: "automation", usage: "casu automation",
    run: async ({ verb, arg, args, json }) => { let out;
        const { automationReport, formatAutomation } = await import("./automation.js");
        out = automationReport();
        if (!json) { console.log(formatAutomation(out)); return out.schema_errors.length ? 1 : 0; }
      return out; } },
  { name: "publish-doctor", usage: "casu publish-doctor",
    run: async ({ verb, arg, args, json }) => { let out;
        const { publishDoctor } = await import("./live.js");
        out = await publishDoctor();
        appendAudit({ verb: "publish-doctor", ok: out.ok, generated_at: out.generated_at,
          projects: out.projects, debt: out.debt });
      return out; } },
  { name: "cloudzy", aliases: ["migration", "hosts"], usage: "casu cloudzy|migration|hosts [watch] [--no-live]",
    run: async ({ verb, arg, args, json }) => { let out;
        if (arg === "watch") {
        const { cloudzyWatch } = await import("./migration.js");
        out = await cloudzyWatch();
        appendAudit({ verb: "cloudzy-watch", overall: out.overall, tripwire: out.tripwire,
          signals: out.signals.map((x) => `${x.id}:${x.level}`) });
        if (!json) {
          console.log(`casu cloudzy watch: overall=${out.overall} tripwire=${out.tripwire}`);
          for (const x of out.signals) console.log(`  ${x.level === "ok" ? "●" : x.level === "watch" ? "◆" : "▲"} ${x.id} [${x.level}] value=${JSON.stringify(x.value)} threshold=${x.threshold} distance=${x.distance ?? "-"} — ${x.detail}`);
          console.log(`  ${out.verdict}`);
          return out.overall === "fired" ? 1 : 0;
        }
        } else {
        const { fetchHostBundle, migrationPlan } = await import("./migration.js");
        const live = !args.includes("--no-live");
        const bundles = live
          ? Object.fromEntries(await Promise.all(["ec2", "cloudzy"].map(async (l) => [l, await fetchHostBundle(l)])))
          : {};
        out = migrationPlan(loadRegistry(), bundles);
        appendAudit({ verb: "cloudzy-plan", counts: out.inventory.counts, waves: Object.fromEntries(Object.entries(out.inventory.waves).map(([k, v]) => [k, v.length])),
          immediate_risk: out.trigger_evaluation.immediate_risk, fired: out.trigger_evaluation.fired.map((f) => f.id),
          watch: out.trigger_evaluation.watch.map((f) => f.id), live_checked: live, inputs_hash: out.inputs_hash });
        }
      return out; } },
  { name: "canonical", usage: "casu canonical",
    run: async ({ verb, arg, args, json }) => { let out;
        const { canonicalCheck } = await import("./canonical.js");
        const { runTests } = await import("./deploy.js");
        const tests = args.includes("--skip-tests") ? { ran: false, pass: 0, fail: 0 }
          : runTests(loadRegistry().projects.infra?.source_dir);
        out = await canonicalCheck({ tests });
        appendAudit({ verb: "canonical-check", flip_ready: out.flip_ready,
          blockers: out.blockers, warnings: out.warnings,
          items: out.items.map((i) => `${i.id}:${i.status}`) });
      return out; } },
  { name: "decide", usage: "casu decide <json>|--kind K --env dev|preview|prod [--tier T] [--live-failing] [--flipped] [--promotion dev->preview|preview->prod] [--approved] [--blockers N] [--resource heavy] [--rollback-declared]",
    run: async ({ verb, arg, args, json }) => { let out;
        const { decide } = await import("./problems.js");
        const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
        let input = {};
        if (arg && arg.startsWith("{")) input = JSON.parse(arg);
        else input = { project: flag("--project") || undefined, kind: flag("--kind") || arg || undefined,
          type: flag("--type") || undefined, tier: flag("--tier") || undefined, env: flag("--env") || undefined,
          live: { failing: args.includes("--live-failing"), flipped: args.includes("--flipped") },
          debt: { blockers: Number(flag("--blockers") || 0), deadline_days: flag("--deadline-days") ? Number(flag("--deadline-days")) : null },
          delegate: { available: args.includes("--no-delegate") ? false : null },
          resource: { class: flag("--resource") || "light" },
          authority: { oz_approved: args.includes("--approved"), promotion: flag("--promotion"), boundary: flag("--boundary") },
          rollback: { declared: args.includes("--rollback-declared"), autonomous: args.includes("--rollback-declared") },
          history: { attempts: Number(flag("--attempts") || 0), last_outcome: flag("--last-outcome"), recurring: args.includes("--recurring") } };
        out = decide(input, { sources: ["cli-decide-input"] });
        appendAudit(out.audit);
      return out; } },
  { name: "ssh", usage: "casu ssh <host> [-- cmd]|ensure|doctor|git-env",
    run: async ({ verb, arg, args, json }) => { let out;
        const { listHosts, ensureSsh, sshDoctor, runSsh, gitSshCommand } = await import("./ssh.js");
        const dashdash = args.indexOf("--");
        const remote = dashdash >= 0 ? args.slice(dashdash + 1) : [];
        if (!arg || arg === "list") out = { hosts: listHosts(), usage: "casu ssh <host> [-- cmd] | casu ssh ensure | casu ssh doctor [--no-live] | casu ssh git-env" };
        else if (arg === "ensure") { out = ensureSsh(); appendAudit({ verb: "ssh-ensure", file: out.file, changed: out.changed, known_hosts_seeded: out.knownHosts.seeded }); }
        else if (arg === "doctor") out = sshDoctor({ live: !args.includes("--no-live") });
        else if (arg === "git-env") out = { GIT_SSH_COMMAND: gitSshCommand(), note: "prefix git push/fetch; never core.sshCommand (hatch-git strips it)" };
        else { const r = runSsh(arg, remote); if (r.error) out = r; else return r.exit; }
      return out; } },
  { name: "dns", usage: "casu dns list|ensure|ensure-host|create|edit|delete|doctor [--zone Z] [--name N --type T --value V] [--id ID] [--force] [--apply] (dry-run default, kb dns)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { dnsCli, formatDns } = await import("./dns.js");
        const { dohObserve } = await import("./snapshots.js");
        out = await dnsCli(args.slice(1), { projects: loadRegistry().projects,
          observe: (name) => dohObserve(name) });
        appendAudit({ verb: "dns", cmd: arg || "doctor", ok: !!out.ok,
          action: out.action || null, applied: !!out.applied,
          dry_run: !!out.dry_run, provider: out.provider || null,
          zone: out.zone || null, count: out.count ?? null });
        if (!json) { console.log(formatDns(out)); return out.ok ? 0 : 1; }
      return out; } },
  { name: "snapshot", aliases: ["snapshots"], usage: "casu snapshot [dns|caddy|switches|all] [--out <dir>] [--no-resolve]",
    run: async ({ verb, arg, args, json }) => { let out;
        const { snapshotAll, formatSnapshot } = await import("./snapshots.js");
        const which = ["dns", "caddy", "switches", "all"].includes(arg) ? arg : "all";
        if (arg && which === "all" && arg !== "all") out = { error: `usage: casu snapshot [dns|caddy|switches|all] [--out <dir>] [--no-resolve]` };
        else {
          const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
          out = await snapshotAll({ which, registry: loadRegistry(),
            outDir: flag("--out") ? resolve(flag("--out")) : undefined,
            resolve: !args.includes("--no-resolve") });
          appendAudit({ verb: "snapshot", which, ok: out.ok,
            parts: Object.fromEntries(Object.entries(out.parts).map(([k, v]) =>
              [k, v.ok ? { changed: v.changed ?? v.hosts?.map((h) => h.changed), counts: v.counts || null, live: v.live ?? null } : { error: v.error }])) });
          if (!json) { console.log(formatSnapshot(out)); return out.ok ? 0 : 1; }
        }
      return out; } },
  { name: "export", aliases: ["import"], usage: "casu export [--scope private|public] [--out <path>] [--retain N]; casu import <manifest> [--apply] [--force-diverged] [--no-embed]",
    run: async ({ verb, arg, args, json }) => { let out;
        const { exportCli, formatExport } = await import("./export.js");
        out = await exportCli(args, { workpaths: WORKPATHS });
        appendAudit({ verb, ok: !!out.ok, classification: out.classification || null,
          counts: out.counts || null, mode: out.mode || null, clean: out.clean ?? null });
        if (!json) { console.log(formatExport(verb, out)); return out.ok ? 0 : 1; }
      return out; } },
  { name: "rag", usage: "casu rag index [--no-embed]|search <query> [--corpus casu|wiki|both] [--scope public|internal|private] [--limit N]|related <id>|node <id>|bootstrap [--topic X] [task...]|scan <body> [--since|--until|--full|--dry-run]|propose --cadence daily|weekly|monthly|propose --scan <file>|doctor",
    run: async ({ verb, arg, args, json }) => { let out;
        const { ragCli, formatRag } = await import("./rag.js");
        out = await ragCli(args.slice(1), { workpaths: WORKPATHS, json });
        if (!json) { console.log(formatRag(arg, out)); return out.error ? 1 : 0; }
      return out; } },
  { name: "delegate", aliases: ["delegates"], usage: "casu delegate list [--no-probe] (enumerate delegates + capabilities, kb delegates) | [status|doctor|ingest] [cloudzy|ec2|both] [--spot] [--no-refresh]",
    run: async ({ verb, arg, args, json }) => { let out;
        if (arg === "list") {
          // enumeration verb (oz 2026-12-28): knowledge surface,
          // declared as delegate.list in src/fetch-operations.js.
          const { delegateList, formatDelegateList } = await import("./delegate-list.js");
          const { operationByCli, parseCliParams } = await import("./fetch-operations.js");
          const { params, errors } = parseCliParams(
            operationByCli(["delegate", "list"]), args.slice(2));
          out = errors.length
            ? { ok: false, verb: "delegate", cmd: "list", error: errors.join("; ") }
            : await delegateList({ registry: loadRegistry(),
                probe: params.probe !== false,
                timeoutMs: params.timeout_ms || 1500 });
          appendAudit({ verb: "delegate", cmd: "list", ok: !!out.ok,
            delegates: out.delegates?.length ?? null,
            reachable: out.reachable_count ?? null });
          if (!json) { console.log(out.error ? `casu delegate list: ${out.error}` : formatDelegateList(out)); return out.ok ? 0 : 1; }
          return out;
        }
        const { delegateCli, formatDelegate } = await import("./delegate.js");
        out = await delegateCli(args.slice(1), { registry: loadRegistry() });
        appendAudit({ verb: "delegate", cmd: out.cmd || arg || "status", ok: !!out.ok,
          hosts: Object.fromEntries((out.hosts || []).map((h) => [h.host,
            { ok: h.ok, divergence: h.divergence_count ?? null,
              divergence_percent: h.divergence_percent ?? null,
              disk_free_percent: h.disk_free_percent ?? null,
              age_seconds: h.age_seconds ?? null, counts: h.counts || {} }])) });
        if (!json) { console.log(formatDelegate(out)); return out.ok ? 0 : 1; }
      return out; } },
  { name: "lane", aliases: ["lanes"], usage: "casu lane list|show <lane_id>|set <lane_id> --work <one line> [--blocked who:what] [--pending <decision>] [--properties a,b] (kb lanes)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { laneCli, formatLane } = await import("./lanes.js");
        out = laneCli(args.slice(1));
        appendAudit({ verb: "lane", cmd: out.cmd, ok: !!out.ok,
          count: out.count ?? null, stale_count: out.stale_count ?? null,
          lane_id: out.brief?.lane_id || null });
        if (!json) { console.log(formatLane(out)); return out.ok ? 0 : 1; }
      return out; } },
  { name: "affect", usage: "casu affect [show|log|event|adjust|replay|import|baseline|doctor|shadow|config|set-mode|produce|publish|capture] (kb affect-state)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { affectCli, formatAffect } = await import("./affect.js");
        out = await affectCli(args.slice(1)); // produce|publish are async (producers module)
        appendAudit({ verb: "affect", cmd: out.cmd || arg || "show", ok: !!out.ok,
          mode: out.mode || out.config?.affect || null, shadow: out.shadow ?? null,
          percentages: out.percentages || null, events: out.events_considered ?? out.count ?? null });
        if (!json) { console.log(formatAffect(out)); return out.ok ? 0 : 1; }
      return out; } },
  { name: "spec", usage: "casu spec new <slug> [--title T] [--status proposed|ratified] [--dry-run] [--commit]|show <slug> [--provenance|--path]|list [--status S]|search <query>|doctor (kb spec)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { specCli, formatSpec } = await import("./spec.js");
        out = specCli(args.slice(1));
        if (out.cmd === "new" && out.ok && !out.dry_run)
          appendAudit({ verb: "spec-new", slug: out.slug,
            committed: out.committed, pushed: out.pushed });
        if (out.cmd === "doctor")
          appendAudit({ verb: "spec-doctor", ok: out.ok,
            specs: out.specs, twins: out.twins, by_kind: out.by_kind });
        if (!json) { console.log(formatSpec(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "elicit", usage: "casu elicit list|doctor|create [--file F|-]|results <id>|close <id>|reopen <id> (kb elicit)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { elicitCli, formatElicit } = await import("./elicit.js");
        out = await elicitCli(args.slice(1));
        appendAudit({ verb: "elicit", cmd: out.cmd, ok: !!out.ok,
          session_id: out.id || out.session?.id || null,
          sessions_open: out.sessions_open ?? null,
          sessions_total: out.sessions_total ?? out.sessions?.length ?? null });
        if (!json) { console.log(formatElicit(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "vault", usage: "casu vault request|list|status <id>|wait <id>|doctor|pull-to-env <id>|widget <id> (kb vault)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { vaultCli, formatVault } = await import("./vault.js");
        out = await vaultCli(args.slice(1));
        appendAudit({ verb: "vault", cmd: out.cmd, ok: !!out.ok,
          request_id: out.id || out.request?.id || null,
          requests_total: out.requests_total ?? out.requests?.length ?? null,
          flags: out.flags?.length ?? null });
        if (!json) { console.log(formatVault(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "mcp", usage: "casu mcp list|doctor|scan|dismiss <project> --reason <text> (kb mcp)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { mcpCli, formatMcp } = await import("./mcp.js");
        out = await mcpCli(args.slice(1),
          { registry: ["scan", "dismiss"].includes(arg)
              ? loadRegistry() : null });
        appendAudit({ verb: "mcp", cmd: out.cmd, ok: !!out.ok,
          sources: out.sources?.length ?? null,
          flags: out.flags?.length ?? null,
          candidates: out.counts?.candidates ?? null,
          dismissed_project: out.cmd === "dismiss" ? out.project : null });
        if (!json) { console.log(formatMcp(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "trackist", usage: "casu trackist",
    run: async ({ verb, arg, args, json }) => { let out;
        const { trackistCli, formatTrackist } = await import("./trackist.js");
        out = await trackistCli(args.slice(1));
        appendAudit({ verb: "trackist", cmd: out.cmd, ok: !!out.ok,
          projects: out.projects?.length ?? null,
          flags: out.flags?.length ?? null });
        if (!json) { console.log(formatTrackist(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "go", usage: "casu go create <url> [--slug S] [--expires-at UNIX] | list [q] | doctor [--json] (kb go; list redacted, disable oz-session)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { goCli, formatGo } = await import("./go.js");
        out = await goCli(args.slice(1));
        appendAudit({ verb: "go", cmd: out.cmd, ok: !!out.ok,
          token_present: out.token_present ?? null,
          enrolled_total: out.enrolled_total ?? null,
          flags: out.flags?.length ?? null });
        if (!json) { console.log(formatGo(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "paste", usage: "casu paste create [file|-] [--title T] [--lexer L] [--slug S] [--expires E] [--burn] | list | disable <id> | delete <id> | doctor [--json] (content never echoed; list/manage need manage scope)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { pasteCli, formatPaste } = await import("./paste.js");
        out = await pasteCli(args.slice(1));
        appendAudit({ verb: "paste", cmd: out.cmd, ok: !!out.ok,
          paste_id: out.paste?.id || out.id || null,
          count: out.count ?? out.counts?.total ?? null,
          token_present: out.token_present ?? null,
          flags: out.flags?.length ?? null });
        if (!json) { console.log(formatPaste(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "dashboard-grammar", usage: "casu dashboard-grammar health|doctor|list-components|diagnostics [--json] (canonical read surface; list/diagnostics need wiring token)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { dashboardGrammarCli, formatDashboardGrammar } = await import("./dashboard-grammar.js");
        out = await dashboardGrammarCli(args.slice(1));
        appendAudit({ verb: "dashboard-grammar", cmd: out.cmd, ok: !!out.ok,
          count: out.count ?? null, flags: out.flags?.length ?? null });
        if (!json) { console.log(formatDashboardGrammar(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "relay", usage: RELAY_USAGE,
    run: async ({ verb, arg, args, json }) => { let out;
        const { relayCli, formatRelay } = await import("./relay.js");
        out = await relayCli(args.slice(1));
        appendAudit({ verb: "relay", cmd: out.cmd, ok: !!out.ok,
          state: out.state, quarantine: out.quarantine_count,
          flags: out.checks?.filter(c => !c.ok).length ?? null });
        if (!json) { console.log(formatRelay(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "fetch", usage: FETCH_USAGE,
    run: async ({ verb, arg, args, json }) => { let out;
        const { fetchCli, formatFetch } = await import("./fetch.js");
        out = await fetchCli(args.slice(1), { registry: loadRegistry() });
        appendAudit({ verb: "fetch", cmd: out.cmd, ok: !!out.ok,
          registered: out.registered ?? null,
          instances: out.instances?.length ?? null,
          job_id: out.job_id ?? null, kind: out.kind ?? null,
          status: out.status ?? null,
          flags: out.flags?.length ?? null });
        if (!json) { console.log(formatFetch(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "tri-surface", usage: TRI_SURFACE_USAGE,
    run: async ({ verb, arg, args, json }) => { let out;
        const { triSurfaceCli, formatTriSurface } = await import("./tri-surface.js");
        out = triSurfaceCli(args.slice(1), { registry: loadRegistry() });
        appendAudit({ verb: "tri-surface", cmd: out.cmd, ok: !!out.ok,
          registered: out.registered ?? null,
          extensions: out.extensions?.length ?? null,
          flags: out.flags?.length ?? null });
        if (!json) { console.log(formatTriSurface(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "estate", usage: ESTATE_USAGE,
    run: async ({ verb, arg, args, json }) => { let out;
        const { estateCli, formatEstate } = await import("./estate.js");
        out = estateCli(args.slice(1), { registry: loadRegistry() });
        appendAudit({ verb: "estate", cmd: out.cmd, ok: !!out.ok,
          modules: out.modules?.length ?? out.modules ?? null,
          flags: out.flags?.length ?? null });
        if (!json) { console.log(formatEstate(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "triage", usage: "casu triage box|services|logs <unit>|doctor [--host ec2|cloudzy|both] (kb triage)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { triageCli, formatTriage } = await import("./triage.js");
        out = await triageCli(args.slice(1));
        appendAudit({ verb: "triage", cmd: out.cmd, ok: !!out.ok,
          flags: out.flags?.length ?? null });
        if (!json) { console.log(formatTriage(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "conventions", usage: "casu conventions <task-type>...|list|list-entries|doctor|miss <entry-id> --surfaced yes|no [--task-type T] [--note ...]|misses (kb convention-surfacing)",
    run: async ({ verb, arg, args, json }) => { let out;
        const { conventionsCli, formatConventions } = await import("./conventions.js");
        out = conventionsCli(args.slice(1));
        appendAudit({ verb: "conventions", cmd: out.cmd, ok: !!out.ok,
          task_types: out.task_types || null,
          surfaced: out.surfaced ?? null, omitted: out.omitted ?? null,
          entry_id: out.record?.entry_id || null,
          flags: out.flags?.length ?? null });
        if (!json) { console.log(formatConventions(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "decisions", usage: "casu decisions check|write|supersede|query|provenance|candidates|promote|reject|defer|review|miss|misses|taxonomy|backfill|mine|render|doctor (kb decisions)",
    run: async ({ args, json }) => { let out;
        const { decisionsCli, formatDecisions } = await import("./decisions.js");
        out = decisionsCli(args.slice(1));
        appendAudit({ verb: "decisions", cmd: out.cmd, ok: !!out.ok,
          outcome: out.outcome || null,
          found: out.found ?? null,
          current_total: out.current_total ?? out.current ?? null,
          candidates: out.candidates_total ?? out.count ?? null });
        if (!json) { console.log(formatDecisions(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "harness", usage: "casu harness health|models|usage [--period p] [--provider x]|quota|archive windows|window|search|reconcile|forget <arg> [--kind k]|probe status|report|tags|run|doctor (kb harness)",
    run: async ({ args, json }) => { let out;
        const { harnessCli, formatHarness } = await import("./harness.js");
        out = await harnessCli(args.slice(1));
        appendAudit({ verb: "harness", cmd: out.cmd, ok: !!out.ok,
          state: out.state || null, flags: out.flags?.length ?? null });
        if (!json) { console.log(formatHarness(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "dialect", usage: "casu dialect classify <ipa...>|phrases|coverage (spec dialect-detector)",
    run: async ({ args, json }) => { let out;
        const { dialectCli, formatDialect } = await import("./dialect.js");
        out = await dialectCli(args.slice(1));
        appendAudit({ verb: "dialect", cmd: out.cmd, ok: !!out.ok, state: out.state || null });
        if (!json) { console.log(formatDialect(out)); return out.ok === false ? 1 : 0; }
      return out; } },
  { name: "limits", usage: "casu limits list [--owner X] (browse only, spec infra-limits-interface)",
    run: async ({ args, json }) => {
        const ownerIdx = args.indexOf("--owner");
        const owner = ownerIdx >= 0 ? args[ownerIdx + 1] : null;
        if (args[1] && args[1] !== "list") return { error: "usage: casu limits list [--owner X]" };
        const rows = listLimits({ owner });
        if (owner && !rows.length) return { error: `unknown limits owner: ${owner}` };
        const out = { ok: true, cmd: "list", entries: rows.length, limits: rows };
        appendAudit({ verb: "limits", cmd: "list", entries: rows.length });
        if (!json) { console.log(formatLimits(rows)); return 0; }
      return out; } },
  { name: "stores", usage: "casu stores [--no-live] [--write] [--project X]",
    run: async ({ verb, arg, args, json }) => { let out;
        const { buildInventory, fetchLiveStores, formatStores, writeSnapshot, SNAPSHOT_REL } = await import("./stores.js");
        const live = args.includes("--no-live") ? { liveByHost: {}, liveErrors: {}, liveChecked: false }
          : await fetchLiveStores();
        out = buildInventory(loadRegistry(), live);
        if (args.includes("--write")) out.snapshot = writeSnapshot(out, join(ROOT, SNAPSHOT_REL));
        const proj = (args.indexOf("--project") >= 0) ? args[args.indexOf("--project") + 1] : null;
        if (proj) out = { ...out, entries: out.entries.filter((e) => e.property === proj) };
        if (!json) { console.log(formatStores(out)); if (out.snapshot) console.log(`  snapshot: ${out.snapshot}`); return 0; }
      return out; } },
];

/** verb lookup by name or alias; duplicate registration fails loud. */
export const VERB_TABLE = (() => {
  const t = new Map();
  for (const v of VERBS) for (const n of [v.name, ...(v.aliases || [])]) {
    if (t.has(n)) throw new Error(`duplicate verb registration: ${n}`);
    t.set(n, v);
  }
  return t;
})();

/** generated top-level usage, never hand-maintained. */
export function verbUsage() {
  const names = VERBS.map((v) => [v.name, ...(v.aliases || [])].join("|")).join("|");
  return `usage: casu ${names} [arg] [--json]; ` + VERBS.map((v) => v.usage).join("; ");
}

/** human-format printers by verb; default json dump. */
const FORMATTERS = {
  "doctor": (out) => { if (out.checks) { console.log(`casu doctor service: pending=${out.pending?.join(",") || "none"} stale=${out.stale?.join(",") || "none"}`); for (const c of out.checks) console.log(`  ${c.state === "ok" && !c.stale ? "●" : "▲"} ${c.name}: ${c.state} last_good=${c.last_good_at || "never"}${c.stale ? " stale" : ""}`); if (out.nag) console.log(`  ${out.nag}`); return; } if (out.name && out.state) { console.log(`casu doctor ${out.name}: ${out.state} last_good=${out.last_good_at || "never"} ${JSON.stringify(out.result || {})}`); return; } if (out.allow !== undefined) { console.log(`casu doctor gate ${out.cls}: allow=${out.allow}${out.nag ? " — " + out.nag : ""}`); return; } console.log(`casu doctor: ${out.projects} projects, gh authed=${out.gh?.authed}`); for (const l of out.ledger || []) console.log(`  ${l.kind}: ${l.count} (${l.percent}%) (${l.deadline})`); for (const f of out.dns?.flags || []) console.log(`  ▲ ${f.kind}: ${f.detail}`); for (const f of out.spec?.flags || []) console.log(`  ▲ ${f.kind}: ${f.detail}`); for (const f of out.elicit?.flags || []) console.log(`  ▲ ${f.kind}: ${f.detail}`); for (const f of out.vault?.flags || []) console.log(`  ▲ ${f.kind}: ${f.detail}`); for (const f of out.go?.flags || []) console.log(`  ▲ ${f.kind}: ${f.detail}`); for (const f of out.auth?.flags || []) console.log(`  ▲ ${f.kind}: ${f.detail}`); for (const f of out.fetch?.flags || []) console.log(`  ▲ ${f.kind}: ${f.detail}`); for (const f of out.tri_surface?.flags || []) console.log(`  ▲ ${f.kind}: ${f.detail}`); for (const f of out.mcp_scan?.flags || []) console.log(`  ◆ ${f.kind}: ${f.detail}`); for (const f of out.conventions?.flags || []) console.log(`  ▲ ${f.kind}: ${f.detail}`); for (const f of out.doctor_ast?.flags || []) console.log(`  ${f.flagClass === "error" ? "▲" : f.flagClass === "informational" ? "▸" : "◆"} [${f.flagClass}] ${f.kind}: ${f.detail}`); if (out.conventions?.agents) console.log(`  AGENTS.md ${out.conventions.agents.bytes}b (${out.conventions.agents.state})`); if (out.dns && !out.dns.flags?.length) console.log(`  ● dns: provisioned, ${out.dns.checked} hosts resolve`); for (const f of out.tx_bypass?.flags || []) console.log(`  \u25b8 [informational] ${f.kind}: ${f.detail} — open a tx before work (casu tx open --path <repo> --title "<task>")`); for (const f of out.logs?.flags || []) console.log(`  \u25b8 [informational] ${f.kind}: ${f.detail}`); if (out.logs?.unavailable) console.log(`  \u25b2 logs: ${out.logs.unavailable}`); if (out.logs?.silent?.unavailable) console.log(`  \u25b2 logs: ${out.logs.silent.unavailable}`); if (out.logs?.silent?.silent_count) console.log(`  \u25b8 logs: ${out.logs.silent.silent_count} of ${out.logs.silent.enrolled_count} enrolled properties silent ${out.logs.silent.days}d (named above)`); if (out.readme_freshness) { const s = out.readme_freshness; console.log(`  readme freshness: ${s.checked} checked, ${s.fresh} fresh (${s.fresh_percent}%), ${s.stale} stale (${s.stale_percent}%), ${s.overridden} overridden (${s.overridden_percent}%), interval ${s.interval_days}d`); } if (out.readme_lint) { const l = out.readme_lint; console.log(`  readme lint: ${l.checked} checked, ${l.clean} clean (${l.clean_percent}%), ${l.flagged} flagged (${l.flagged_percent}%) ${JSON.stringify(l.by_rule)}`); } },
  "problems": (out) => { console.log(`casu problems: ${out.counts.total} total (doctor debt ${out.counts.doctor_debt}, live ${out.counts.live}) bands=${JSON.stringify(out.counts.by_band)} ranking=${out.ranking.join(" > ")}`); for (const p of out.problems) console.log(`  [${p.band_name} ${p.score}] ${p.project} ${p.kind} -> ${p.action}/${p.route} (${p.authority.mode}) fix: ${p.fix_workpath}`); },
  "advisory": (out) => { console.log(`casu advisory: ${out.counts.assigned} assignment record(s) of ${out.counts.total_problems} problems; records only, no execution`); for (const a of out.assignments) console.log(`  #${a.rank} [${a.band_name} ${a.score}] ${a.project} ${a.kind} -> ${a.action}/${a.route} (${a.authority.mode}, notice ${a.authority.notice_oz}${a.authority.confirm_required ? ", confirm" : ""}) ${a.assignment_id}`); },
  "decide": (out) => { console.log(`casu decide: ${out.project} ${out.kind} [${out.band_name} ${out.score}] -> ${out.action}/${out.route} env=${out.environment} authority=${out.authority.mode} blocked=${out.blocked.join(",") || "none"} proof: ${out.proof.join("; ")}`); },
  "cloudzy": (out) => { console.log(`casu cloudzy plan: hosting=${JSON.stringify(out.inventory.counts)} waves=${JSON.stringify(Object.fromEntries(Object.entries(out.inventory.waves).map(([k, v]) => [k, v.length])))}`); console.log(`  triggers fired=${JSON.stringify(out.trigger_evaluation.fired)} watch=${JSON.stringify(out.trigger_evaluation.watch)}`); console.log(`  verdict: ${out.trigger_evaluation.verdict}`); for (const [k, v] of Object.entries(out.live)) console.log(`  ${k}: live=${v?.live} structure=${v?.structure_count} processes=${v?.processes_total} units=${v?.units_running} failed=${JSON.stringify(v?.units_failed)} unregistered=${JSON.stringify(v?.unregistered_structure)}`); },
  "migration": (out) => { console.log(`casu cloudzy plan: hosting=${JSON.stringify(out.inventory.counts)} waves=${JSON.stringify(Object.fromEntries(Object.entries(out.inventory.waves).map(([k, v]) => [k, v.length])))}`); console.log(`  triggers fired=${JSON.stringify(out.trigger_evaluation.fired)} watch=${JSON.stringify(out.trigger_evaluation.watch)}`); console.log(`  verdict: ${out.trigger_evaluation.verdict}`); for (const [k, v] of Object.entries(out.live)) console.log(`  ${k}: live=${v?.live} structure=${v?.structure_count} processes=${v?.processes_total} units=${v?.units_running} failed=${JSON.stringify(v?.units_failed)} unregistered=${JSON.stringify(v?.unregistered_structure)}`); },
  "hosts": (out) => { console.log(`casu cloudzy plan: hosting=${JSON.stringify(out.inventory.counts)} waves=${JSON.stringify(Object.fromEntries(Object.entries(out.inventory.waves).map(([k, v]) => [k, v.length])))}`); console.log(`  triggers fired=${JSON.stringify(out.trigger_evaluation.fired)} watch=${JSON.stringify(out.trigger_evaluation.watch)}`); console.log(`  verdict: ${out.trigger_evaluation.verdict}`); for (const [k, v] of Object.entries(out.live)) console.log(`  ${k}: live=${v?.live} structure=${v?.structure_count} processes=${v?.processes_total} units=${v?.units_running} failed=${JSON.stringify(v?.units_failed)} unregistered=${JSON.stringify(v?.unregistered_structure)}`); },
  "canonical": (out) => { console.log(`casu canonical ${out.host}: flip_ready=${out.flip_ready} blockers=${out.blockers.join(",") || "none"} warnings=${out.warnings.join(",") || "none"}`); for (const i of out.items) console.log(`  ${i.status === "pass" ? "●" : i.status === "warn" ? "◆" : "▲"} ${i.id}: ${i.detail}`); console.log(`  verdict: ${out.verdict}`); },
  "auth": (out) => { console.log(out.text); const rows = Array.isArray(out.sessions) ? out.sessions : Array.isArray(out.grants) ? out.grants : []; for (const row of rows) console.log(`  ${JSON.stringify(row)}`); },
  "orient": (out) => { console.log(out.text); },
  "history": (out) => { console.log(out.text); },
  "transit": (out) => { console.log(out.text); },
  "transcribe": (out) => { console.log(out.text); },
  "today": (out) => { console.log(out.text); },
  "travel": (out) => { console.log(out.text); },
  "blog": (out) => { console.log(out.text); },
  "switch": (out) => { console.log(out.text); },
  "discourse": (out) => { console.log(out.text); },
  "bidipoqo": (out) => { console.log(out.text); },
  "archive": (out) => { if (out.slug && out.restored_to) return console.log(`casu archive restore: ${out.slug} -> ${out.restored_to} ${out.size_bytes}b sha256 verified`); if (out.slug) return console.log(`casu archive ship${out.dry_run ? " (dry-run)" : ""}: ${out.slug} ${out.size_bytes}b sha256=${out.sha256} key=${out.key}${out.local_removed ? " local removed" : ""}`); console.log(`casu archive scan: ${out.scanned} scanned, ${out.eligible} eligible (windows ${JSON.stringify(out.windows)}); proposals only, nothing shipped`); for (const p of out.proposals) console.log(`  [${p.score}] ${p.name} (${p.kind}) ${p.untouched_days}d untouched / ${p.window_days}d window, ${p.size_mb}mb${p.dirty ? ", dirty" : ""}`); },
  "status": (out) => { console.log(`casu status: ${out.projects} projects, registry v${out.registry_version}, types=${JSON.stringify(out.byType)}, tiers=${JSON.stringify(out.byTier)}, gh authed=${out.gh?.authed}`); },
};

export async function main(argv = process.argv.slice(2)) {
  const json = argv.includes("--json");
  const args = argv.filter((a) => a !== "--json");
  const [verb, arg] = args;
  let out;
  try {
    const entry = VERB_TABLE.get(verb);
    if (!entry) out = { error: `unknown verb: ${verb ?? "(none)"}\n${verbUsage()}`, verbs: [...VERB_TABLE.keys()] };
    else {
      const r = await entry.run({ verb, arg, args, json });
      if (typeof r === "number") return r;
      out = r;
    }
  } catch (e) { out = { error: String(e.message || e) }; }
  if (json) console.log(JSON.stringify(out, null, 2));
  else if (verb === "explain" && out.text) console.log(out.text);
  else if (FORMATTERS[verb] && !out.error) FORMATTERS[verb](out);
  else console.log(JSON.stringify(out, null, 2));
  return out.error || out.flip_ready === false || (Array.isArray(out.blocked) ? out.blocked.length > 0 : out.blocked) || out.ok === false ? 1 : 0;
}

// drain before exit (slice 0, oz 2027-01-02): process.exit right
// after console.log truncates async pipe stdout at 64k — tx list
// --json emitted exactly 65536 bytes mid-json when redirected.
// empty-write callbacks fire only once queued output has flushed.
const flushStream = (s) => new Promise((resolve) => {
  try { s.write("", () => resolve()); } catch { resolve(); }
});
if (import.meta.main) main().then(async (code) => {
  if (process.argv.includes("panel")) return;
  process.exitCode = code;
  await Promise.all([flushStream(process.stdout), flushStream(process.stderr)]);
  process.exit(code);
});
