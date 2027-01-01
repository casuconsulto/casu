// tx lifecycle slice1 (spec tx-lifecycle): three registries, dispatch
// adapters, namespaces. hooks/conditions silent; actions may surface.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { orientReceiptDone } from "./orient-receipt.js";
import { newSpec, parseSpec, scaffoldSpec, scanSecrets, specsDir } from "./spec.js";
import { evaluateReadme, readmeFile } from "./readme-freshness.js";
import { logWrite, shouldAutoLog } from "./shell-log.js";
import { evaluateReadmeLint } from "./readme-lint.js";
import { envOf } from "./registry.js";

const hook = (id, sync) => ({ id, namespace: "core", kind: "hook", sync, budgetMs: 50 });
export const HOOKS = Object.fromEntries([
  "tx.open","tx.turn","tx.action","tx.close-requested","tx.sealed",
  "tx.abort","tx.stale","tx.suspend","tx.resume","exec.pre","exec.post","time.tick",
].map((id) => [id, hook(id, id === "exec.pre")]));

// command classes: declaration data for transition bindings. the
// transition table is a generated view of exec.pre bindings over
// these classes (transitionTableView), never hand-maintained.
export const COMMAND_CLASSES = {
  "read":     { state_changing:false, doc:"kb/conventions-process.md" },
  "write":    { state_changing:true,  doc:"kb/conventions-process.md" },
  "git-push": { state_changing:true,  doc:"kb/conventions-git-ssh.md", requiresTx:true },
  "ssh":      { state_changing:true,  doc:"kb/conventions-git-ssh.md", requiresTx:true },
  "deploy":   { state_changing:true,  doc:"kb/conventions-deploy.md", requiresTx:true },
  "dns":      { state_changing:true,  doc:"kb/dns.md", requiresTx:true },
  "rm":       { state_changing:true,  doc:"kb/conventions-process.md", requiresTx:true, destructive:true },
};


// ---- context handles + condition helpers (spec: handles, params) ----
export function fileHandle(path, cwd) {
  const abs = isAbsolute(path) ? path : resolve(cwd || process.cwd(), path);
  let st = null; try { st = statSync(abs); } catch {}
  const read = () => { try { return readFileSync(abs, "utf8"); } catch { return null; } };
  return { kind: "file", path: abs, exists: !!st, size: st?.size ?? null,
    mtime: st ? st.mtime.toISOString() : null,
    get sha256() { const t = read(); return t === null ? null :
      createHash("sha256").update(t).digest("hex"); }, read };
}
export const eventHandle = ({ kind, file = null, actor = "agent", command = null, exit = null, cwd } = {}) =>
  ({ kind, file: file ? (typeof file === "string" ? fileHandle(file, cwd) : file) : null,
     actor, at: new Date().toISOString(), command, exit });
const globMatch = (glob, path) => new RegExp("^" + glob.split("**").map((part) =>
  part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]"))
  .join(".*") + "$").test(path);
const pathOk = (params, path) => !params?.path && !params?.glob ? true :
  path != null && (params.glob ? globMatch(params.glob, path) :
    path === params.path || path.endsWith("/" + params.path.replace(/^\.\//, "")));
const eventsOf = (c) => [...(c.event ? [c.event] : []), ...(c.events || [])];
const fileEvent = (kind) => (c, params = {}) => eventsOf(c).some((e) =>
  e.kind === kind && pathOk(params, e.file?.path ?? e.path));
const contentOf = (c, params = {}) => {
  const h = params.path ? fileHandle(params.path, c.cwd) :
    eventsOf(c).find((e) => e.file)?.file;
  return h?.read ? h.read() : null;
};
export function compare(value, params = {}) {
  if (params.min !== undefined || params.max !== undefined)
    return (params.min === undefined || value >= params.min) &&
           (params.max === undefined || value <= params.max);
  const v = params.value ?? params.ms ?? params.count;
  if (v === undefined) return null;
  const ops = { ">": value > v, ">=": value >= v, "<": value < v, "<=": value <= v,
    "==": value === v, "=": value === v, "!=": value !== v };
  return ops[params.op || ">="] ?? null;
}
const instant = (v) => typeof v === "number" ? v : Date.parse(v);
const declaredCtx = (c, reads = []) => Object.freeze(Object.fromEntries(
  reads.map((k) => [k, c[k]])));
export function evalJavascript(source, ctx) {
  const fn = /^(async\s*)?(function|\()/.test(source.trim())
    ? new Function("ctx", "process", "require", "globalThis",
        `"use strict"; return (${source})(ctx);`)
    : new Function("ctx", "process", "require", "globalThis",
        `"use strict"; ${source}`);
  return fn(ctx, undefined, undefined, undefined);
}
export const hashSource = (source) =>
  createHash("sha256").update(source || "").digest("hex");

const git = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8" });

// ---- top inventory proposals (kb/lifecycle-conditions-actions-inventory) ----
export function queueDepth(c = {}) {
  if (typeof c.queueDepth === "number") return c.queueDepth;
  const jobs = c.jobs || listJobs();
  return jobs.filter((j) => j.state === "queued").length;
}
const asArray = (v) => v == null ? [] : Array.isArray(v) ? v : [v];
export function endpointChecks(c = {}, params = {}) {
  const src = params.checks || params.urls || c.endpointVerify || c.verify ||
    c.tx?.verify || envOf("", c.property, "prod")?.verify_checks ||
    envOf("", c.property, "prod")?.verify_urls ||
    envOf("", c.tx?.property, "prod")?.verify_checks ||
    envOf("", c.tx?.property, "prod")?.verify_urls;
  const checks = asArray(src).map((x) => typeof x === "string" ? { url: x } : x)
    .filter((x) => x?.url);
  if (!checks.length && (params.url || c.endpoint?.url))
    checks.push({ url: params.url || c.endpoint.url,
      contains: params.contains || params.token || c.endpoint?.token,
      status: params.status });
  return checks;
}
export function fetchEndpoint(url, timeoutSec = 5) {
  const marker = "\n__CASU_HTTP_STATUS__:";
  const r = spawnSync("curl", ["-sS", "--max-time", String(timeoutSec),
    "-w", marker + "%{http_code}", url],
    { encoding: "utf8", timeout: (timeoutSec + 3) * 1000, maxBuffer: 4 * 1024 * 1024 });
  const out = r.stdout || "", at = out.lastIndexOf(marker);
  const body = at >= 0 ? out.slice(0, at) : out;
  const status = at >= 0 ? Number(out.slice(at + marker.length)) || 0 : 0;
  return { url, status, body, ok: r.status === 0,
    error: r.status === 0 ? null : (r.stderr || `curl exit ${r.status}`).trim().slice(0, 200) };
}
export function verifyEndpoint(c = {}, params = {}) {
  const checks = endpointChecks(c, params);
  const results = checks.map((check) => {
    const got = c.fetchEndpoint ? c.fetchEndpoint(check.url) : fetchEndpoint(check.url, params.timeoutSec);
    const want = check.status ?? params.status;
    const statusOk = want !== undefined ? got.status === want
      : got.ok && (got.status === 0 || (got.status >= 200 && got.status < 400));
    const needle = check.contains ?? check.token ?? params.contains ?? params.token;
    const containsOk = needle === undefined || (got.body || "").includes(needle);
    return { url: check.url, status: got.status, ok: statusOk && containsOk,
      ...(got.error ? { error: got.error } : {}),
      ...(containsOk ? {} : { missing: "declared token/contains" }) };
  });
  return { ok: results.length > 0 && results.every((r) => r.ok), results };
}
export function deployHeadDrift(c = {}, params = {}) {
  const d = { ...(c.deploy || c.tx?.deploy || {}), ...params };
  const url = d.url || c.endpoint?.url;
  let expected = d.expectedHead || d.head || c.expectedHead || c.head;
  if (!expected && c.cwd) {
    const r = git(c.cwd, ["rev-parse", "HEAD"]);
    if (r.status === 0) expected = r.stdout.trim();
  }
  if (!url || !expected) return { applicable: false, drift: false, expected: expected || null, live: null };
  const got = c.fetchEndpoint ? c.fetchEndpoint(url) : fetchEndpoint(url, d.timeoutSec);
  let live = null;
  try { const j = JSON.parse(got.body);
    live = j.head || j.commit || j.sha || j.gitHead || j.deployHead || null; } catch {}
  if (!live) live = (got.body || "").match(/\b[0-9a-f]{7,40}\b/i)?.[0] || null;
  const same = !!live && (expected.startsWith(live) || live.startsWith(expected));
  return { applicable: true, drift: !same, expected, live, url, status: got.status,
    ...(got.error ? { error: got.error } : {}) };
}
export function generatedPairs(c = {}, params = {}) {
  const declared = params.pairs || c.generated || c.tx?.generated;
  if (declared) return asArray(declared).map((p) => ({
    sources: asArray(p.sources || p.source), output: p.output, command: p.command,
    cwd: p.cwd || c.cwd || c.tx?.path }));
  const root = c.cwd || c.tx?.path;
  if (root && existsSync(join(root, "scripts", "generate-conventions.mjs")) &&
      existsSync(join(root, "src", "conventions-generated.js")))
    return [{ sources: ["src/playbook-entries.js", "src/conventions.js",
        "scripts/generate-conventions.mjs"],
      output: "src/conventions-generated.js",
      command: "bun scripts/generate-conventions.mjs", cwd: root }];
  return [];
}
export function generatedStale(c = {}, params = {}) {
  const pairs = generatedPairs(c, params).map((p) => {
    const root = p.cwd || process.cwd();
    const out = resolve(root, p.output);
    let outMtime = null; try { outMtime = statSync(out).mtimeMs; } catch {}
    const sources = p.sources.map((s) => { const path = resolve(root, s);
      let mtime = null; try { mtime = statSync(path).mtimeMs; } catch {}
      return { path, mtime }; });
    const stale = outMtime === null || sources.some((s) => s.mtime !== null && s.mtime > outMtime);
    return { ...p, output: out, sources, stale };
  });
  return { applicable: pairs.length > 0, stale: pairs.some((p) => p.stale), pairs };
}
export function secretScan(c = {}, params = {}) {
  const cap = params.maxBytes || 2 * 1024 * 1024;
  let text = params.text ?? c.secretText ?? "";
  let source = text ? "declared-text" : null;
  if (!text && c.cwd && git(c.cwd, ["rev-parse", "--show-toplevel"]).status === 0) {
    const up = git(c.cwd, ["rev-parse", "--verify", "-q", "@{u}"]);
    const range = up.status === 0 ? "@{u}..HEAD"
      : "4b825dc642cb6eb9a060e54bf8d69288fbee4904..HEAD";
    const committed = git(c.cwd, ["diff", "--no-ext-diff", range]);
    const staged = git(c.cwd, ["diff", "--cached", "--no-ext-diff"]);
    text = [committed.stdout || "", staged.stdout || ""].join("\n");
    source = up.status === 0 ? "unpushed+staged-diff" : "head+staged-diff";
    if (committed.status !== 0 && staged.status !== 0)
      return { applicable: true, clean: false, patterns: [], source,
        error: "git diff failed; scan incomplete" };
  }
  if (!source) return { applicable: false, clean: false, patterns: [], source: null };
  if (Buffer.byteLength(text) > cap)
    return { applicable: true, clean: false, patterns: [], source,
      error: `diff exceeds secret-scan cap ${cap} bytes; scan incomplete` };
  const patterns = scanSecrets(text);
  return { applicable: true, clean: patterns.length === 0, patterns, source,
    bytes: Buffer.byteLength(text) };
}
export function expiryEntries(c = {}, params = {}) {
  const declared = params.entries || params.expiries || c.expiries || c.tx?.expiries;
  if (declared) return asArray(declared).map((e) => typeof e === "string"
    ? { id: e, expiry: e } : { id: e.id || e.name || e.entry || e.kind || "expiry",
        expiry: e.expiry || e.expiresAt || e.at });
  if (params.at || params.expiry)
    return [{ id: params.id || "expiry", expiry: params.at || params.expiry }];
  try {
    const path = c.expiryBaselinePath || join(import.meta.dirname, "..",
      "snapshots", "delegate-divergence-baseline.json");
    const d = JSON.parse(readFileSync(path, "utf8"));
    return (d.entries || []).map((e) => ({
      id: [e.host, e.entry, e.kind].filter(Boolean).join("/") || "delegate-baseline",
      expiry: e.expiry }));
  } catch { return []; }
}
const expiryInstant = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "")
  ? Date.parse(`${v}T23:59:59.999Z`) : instant(v);
export function expiryWithin(c = {}, params = {}) {
  const days = params.days ?? c.expiryDays ?? 30;
  const now = c.now ?? Date.now(), horizon = now + days * 86400e3;
  const entries = expiryEntries(c, params).map((e) => {
    const at = expiryInstant(e.expiry);
    return { ...e, at: Number.isNaN(at) ? null : new Date(at).toISOString(),
      daysLeft: Number.isNaN(at) ? null : Math.ceil((at - now) / 86400e3),
      within: !Number.isNaN(at) && at <= horizon &&
        (params.includeExpired || at >= now) };
  });
  return { applicable: entries.length > 0, days,
    within: entries.filter((e) => e.within), entries };
}
// ---- inventory batch2 (kb/lifecycle-conditions-actions-inventory) ----
const CASU_ROOT = join(import.meta.dirname, "..");
export function snapshotStale(c = {}, params = {}) {
  const dir = params.dir || c.snapshotDir || join(CASU_ROOT, "snapshots");
  const registryPath = params.registry || c.registryPath ||
    join(homedir(), "workspace/deploy-budget/registry.json");
  let registryMtime = null;
  try { registryMtime = statSync(registryPath).mtimeMs; } catch {}
  const names = params.files || c.snapshotFiles ||
    ["dns.json", "switches.json", "stores.json"];
  const now = c.now ?? Date.now();
  const maxAgeMs = (params.maxAgeDays ?? c.snapshotMaxAgeDays ?? 7) * 86400e3;
  const files = names.map((name) => {
    const path = join(dir, name);
    let mtime = null; try { mtime = statSync(path).mtimeMs; } catch {}
    const reason = mtime === null ? "missing"
      : registryMtime !== null && mtime < registryMtime ? "older than registry.json"
      : now - mtime > maxAgeMs ? "older than max age" : null;
    return { file: name, path, mtime: mtime ? new Date(mtime).toISOString() : null,
      ageDays: mtime ? Math.round((now - mtime) / 86400e3 * 10) / 10 : null,
      stale: !!reason, reason };
  });
  return { applicable: registryMtime !== null || files.some((f) => f.mtime),
    stale: files.some((f) => f.stale), dir, registryPath,
    registryMtime: registryMtime ? new Date(registryMtime).toISOString() : null,
    files };
}
export function specSlugOf(c = {}, params = {}) {
  const declared = params.slug || c.specSlug || c.tx?.specSlug || c.spec?.slug;
  if (declared) return declared;
  for (const e of eventsOf(c)) {
    const p = e.file?.path || e.path || "";
    const m = p.match(/\/provenance\/([a-z0-9-]+)\.provenance\.md$/) ||
      p.match(/\/specs\/([a-z0-9-]+)\.md$/);
    if (m) return m[1];
  }
  return null;
}
export function specState(c = {}, params = {}) {
  const slug = specSlugOf(c, params);
  const dir = specsDir({ specsDir: params.specsDir || c.specsDir });
  if (!slug) return { applicable: false, slug: null, dir,
    registered: false, provenanceTwin: false };
  const path = join(dir, `${slug}.md`);
  const twinPath = join(dir, "provenance", `${slug}.provenance.md`);
  let status = null;
  if (existsSync(path)) { try { status = parseSpec(readFileSync(path, "utf8")).status; } catch {} }
  return { applicable: true, slug, dir, path, twinPath, status,
    registered: existsSync(path) && !!status,
    provenanceTwin: existsSync(twinPath) };
}
export function repoSlugOf(c = {}, params = {}) {
  const declared = params.slug || c.repoSlug || c.tx?.repoSlug || c.repo?.slug;
  if (declared) return declared;
  const cwd = c.cwd || c.tx?.path;
  if (!cwd) return null;
  const remote = git(cwd, ["remote", "get-url", "origin"]);
  if (remote.status !== 0) return null;
  return remote.stdout.trim()
    .match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1] || null;
}
export function repoGithubExists(c = {}, params = {}) {
  const slug = repoSlugOf(c, params);
  if (!slug) return { applicable: false, slug: null, exists: false };
  if (typeof c.githubExists === "boolean")
    return { applicable: true, slug, exists: c.githubExists, source: "declared" };
  if (c.repoExists) return { applicable: true, slug,
    exists: !!c.repoExists(slug), source: "injected" };
  const r = spawnSync("gh", ["api", `repos/${slug}`, "--jq", ".full_name"],
    { encoding: "utf8", timeout: 10000 });
  return { applicable: true, slug, exists: r.status === 0, source: "gh api" };
}
export function discordFeedEvaluate(c = {}, params = {}) {
  const slug = repoSlugOf(c, params);
  const dir = params.gitlogDir || c.gitlogDir ||
    join(homedir(), "workspace/casu-gitlog");
  const read = (f) => { try { const v = JSON.parse(readFileSync(join(dir, f), "utf8"));
    return Array.isArray(v) ? new Set(v) : null; } catch { return null; } };
  const registry = read("allowlist-seed.json"), misc = read("misc-repos.json");
  if (!slug) return { evaluated: false, slug: null,
    surfaced: "discord feed: no github slug in context; evaluation owed" };
  if (c.visibility === "private" || c.repo?.visibility === "private")
    return { evaluated: true, slug, feed: null, owed: false,
      surfaced: `${slug} private: never hooked/named in public discord (fail-closed)` };
  if (!registry && !misc) return { evaluated: false, slug, owed: true,
    surfaced: `discord feed unverified for ${slug}: casu-gitlog sources unreadable in ${dir}` };
  if (registry?.has(slug)) return { evaluated: true, slug, feed: "#git-log", owed: false,
    surfaced: `${slug} enrolled #git-log` };
  if (misc?.has(slug)) return { evaluated: true, slug, feed: "#git-misc", owed: false,
    surfaced: `${slug} enrolled #git-misc` };
  return { evaluated: true, slug, feed: null, owed: true,
    surfaced: `discord feed owed for ${slug}: registry property -> #git-log allowlist, ` +
      `public non-registry -> misc-repos.json #git-misc + #git-projects post; ` +
      `register webhook via casu-gitlog deploy/register-webhooks.sh, verify commit appears` };
}
// mirrors blog/client.py check_rider: collaborative = author names
// both oz and tacitus; rider at end, granular both sides.
export function publishRider(c = {}, params = {}) {
  const text = params.text ?? c.publishText ?? c.tx?.publishText ??
    (params.path || c.publishPath ? contentOf(c, { path: params.path || c.publishPath }) : null);
  const author = (params.author || c.author || c.tx?.author || "").toLowerCase();
  if (text == null || !author.includes("oz") || !author.includes("tacitus"))
    return { applicable: false, present: false, missing: [] };
  const m = /ai (transparency|provenance) rider/i.exec(text);
  if (!m) return { applicable: true, present: false,
    missing: ["ai transparency rider heading", "what oz brought", "what tacitus brought"] };
  const tail = text.slice(m.index).toLowerCase();
  const missing = ["what oz brought", "what tacitus brought"]
    .filter((s) => !tail.includes(s));
  if (m.index < text.length * 0.5) missing.push("rider at end (not first half)");
  return { applicable: true, present: missing.length === 0, missing };
}
let _verbNames = null;
export function casuVerbNames(c = {}) {
  if (c.verbs) return new Set(c.verbs);
  if (_verbNames) return _verbNames;
  try {
    const src = readFileSync(join(CASU_ROOT, "src", "casu.js"), "utf8");
    const table = src.slice(src.indexOf("export const VERBS"));
    _verbNames = new Set([...table.matchAll(/\{\s*name:\s*"([\w-]+)"/g)]
      .map((m) => m[1]));
  } catch { _verbNames = new Set(); }
  return _verbNames;
}
export function apiVerbOrException(c = {}, params = {}) {
  const api = { ...(c.api || c.tx?.api || {}), ...params };
  const verb = api.verb || null, property = api.property || c.property?.name || null;
  if (!verb && !property && !api.exception)
    return { applicable: false, verb, property, ok: false };
  const hasVerb = !!verb && casuVerbNames(c).has(verb);
  let exception = api.exception || null;
  if (!exception && (property || verb)) {
    try {
      const audit = readFileSync(params.auditPath || c.auditPath ||
        join(CASU_ROOT, "kb", "api-surface-audit.md"), "utf8");
      const needle = (property || verb).toLowerCase();
      const line = audit.split("\n").find((l) =>
        l.toLowerCase().includes(needle) && /exception/i.test(l));
      if (line) exception = line.trim().slice(0, 200);
    } catch {}
  }
  return { applicable: true, verb, property, hasVerb,
    exception: exception || null, ok: hasVerb || !!exception };
}
export function registryManifestValid(c = {}, params = {}) {
  let manifest = params.manifest || c.manifest || null;
  let name = params.name || c.propertyName || c.tx?.property || null;
  if (!manifest && c.property && typeof c.property === "object" &&
      (c.property.source_dir || c.property.components)) manifest = c.property;
  if (!manifest && name) {
    try {
      const reg = JSON.parse(readFileSync(params.registry || c.registryPath ||
        join(homedir(), "workspace/deploy-budget/registry.json"), "utf8"));
      manifest = reg.projects?.[name] || null;
    } catch {}
  }
  if (!manifest || typeof manifest !== "object")
    return { applicable: !!name, name, valid: false,
      errors: name ? [`no registry manifest for ${name}`] : [] };
  const errors = [];
  if (!manifest.source_dir || typeof manifest.source_dir !== "string")
    errors.push("source_dir missing/not a string");
  const previewMode = envOf(name || "", manifest, "preview")?.mode;
  if (previewMode && !["generic", "service", "manual", "service-instance"].includes(previewMode))
    errors.push(`preview mode ${previewMode} not generic|service|manual|service-instance`);
  if (!Array.isArray(manifest.components) || !manifest.components.length)
    errors.push("components[] missing/empty (registry v2)");
  for (const k of Object.keys(manifest))
    if (k.endsWith("_script")) errors.push(`${k}: *_script keys refused by driver`);
  for (const comp of manifest.components || []) {
    if (typeof comp.build === "string")
      errors.push(`${comp.name} build is a shell string; driver refuses shell-string build commands`);
    for (const [envName, env] of Object.entries(comp.environments || {})) {
      for (const u of asArray(env.verify_urls))
        if (!/^https?:\/\//.test(u)) errors.push(`${comp.name}@${envName} verify_urls entry not a url: ${u}`);
      if (env.host && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(env.host))
        errors.push(`${comp.name}@${envName} host not a hostname: ${env.host}`);
    }
  }
  return { applicable: true, name, valid: errors.length === 0, errors };
}
export function readmeEvaluated(c = {}, params = {}) {
  const dir = params.dir || c.readmeDir || c.cwd || c.tx?.path;
  if (c.readmeEvaluation) return { applicable: true, dir,
    evaluation: c.readmeEvaluation,
    evaluated: ["fresh", "overridden"].includes(c.readmeEvaluation.status) };
  if (!dir || !readmeFile(dir))
    return { applicable: false, dir: dir || null, evaluated: false };
  const evaluation = evaluateReadme({ name: params.name || c.propertyName ||
    c.tx?.property || "project", sourceDir: dir, now: c.now,
    intervalDays: params.intervalDays || c.readmeIntervalDays,
    overrides: c.readmeOverrides || null });
  return { applicable: true, dir, evaluation,
    evaluated: ["fresh", "overridden"].includes(evaluation.status) };
}
export function newPythonFiles(c = {}, params = {}) {
  const declared = params.files || c.newPythonFiles || c.tx?.newPythonFiles;
  if (declared) return asArray(declared).filter((f) => f.endsWith(".py"));
  return eventsOf(c).filter((e) => e.kind === "file.created")
    .map((e) => e.file?.path || e.path).filter((p) => p?.endsWith(".py"));
}
export function langNewPythonJustified(c = {}, params = {}) {
  const files = newPythonFiles(c, params);
  if (!files.length) return { applicable: false, files, justified: false };
  const declared = params.justification || c.pythonJustification ||
    c.tx?.pythonJustification;
  if (declared && String(declared).trim())
    return { applicable: true, files, justified: true, source: "declared" };
  const cwd = c.cwd || c.tx?.path;
  if (c.existingPython || (cwd && ["pyproject.toml", "setup.py", "requirements.txt"]
      .some((f) => existsSync(join(cwd, f)))))
    return { applicable: true, files, justified: true, source: "existing-python-ecosystem" };
  const header = files.some((f) => {
    const t = fileHandle(f, cwd).read() || "";
    return /python justified:|ecosystem-forced|oz-directed/i.test(t.slice(0, 2000));
  });
  return { applicable: true, files, justified: header,
    source: header ? "file-header" : null };
}
export const gitApplicable = (c) => !!c.cwd &&
  git(c.cwd, ["rev-parse", "--show-toplevel"]).status === 0;
export const CONDITIONS = {
  "git.clean": { id:"git.clean", applicable:gitApplicable, namespace:"core", cost:"shell-cheap", reads:["cwd"],
    test:(c)=> c.cwd && git(c.cwd,["status","--porcelain"]).stdout.trim()==="" },
  "git.pushed": { id:"git.pushed", applicable:gitApplicable, namespace:"core", cost:"shell-cheap", reads:["cwd","exit"],
    test:(c)=>{ if(c.exit!==undefined && c.exit!==0) return false; if(!c.cwd) return false;
      const up=git(c.cwd,["rev-parse","--abbrev-ref","--symbolic-full-name","@{u}"]);
      if(up.status!==0) return false;
      const ahead=git(c.cwd,["rev-list","--count","@{u}..HEAD"]);
      return ahead.status===0 && ahead.stdout.trim()==="0"; } },
  "tests.green": { id:"tests.green", namespace:"core", cost:"daemon-async", reads:["testsGreen","tx","testCommand","cwd"],
    test:(c)=>{ if(c.testsGreen===true) return true;
      const cmd=c.testCommand||c.tx?.testCommand;
      if(cmd){ const r=spawnSync("bash",["-c",cmd],{cwd:c.cwd||c.tx?.path||process.cwd(),
        encoding:"utf8",timeout:120000}); return r.status===0; }
      return (c.tx?.actions||[]).some(a=>/test/.test(a.command)&&a.exit===0); } },
  "endpoint.token": { id:"endpoint.token", namespace:"core", cost:"daemon-async",
    reads:["endpoint","tx"],
    test:(c)=>{ const e=c.endpoint||c.tx?.endpoint; if(!e?.url||!e?.token) return false;
      const r=spawnSync("curl",["-fsS","--max-time","5",e.url],{encoding:"utf8",timeout:8000});
      return r.status===0 && (r.stdout||"").includes(e.token); } },
  "oz.eyeball": { id:"oz.eyeball", namespace:"core", cost:"shell-cheap", reads:["eyeball","tx"],
    test:(c)=> c.eyeball===true || !!c.tx?.eyeball?.at ||
      (c.tx?.flags||[]).some((f)=>f.kind==="oz-eyeball") ||
      (c.tx?.turns||[]).some((t)=>/eyeball|looks good|ship it/i.test(t.decision||"")) },
  // receipt scoped to session/agent instance (orient-receipt.js),
  // never the day: fresh subagent/shell starts unoriented.
  "orient.receipt": { id:"orient.receipt", namespace:"core", cost:"shell-cheap", reads:["orientReceipt","sessionId","session"],
    test:(c)=> typeof c.orientReceipt==="boolean" ? c.orientReceipt :
      orientReceiptDone(c) },
  "doctor.ok": { id:"doctor.ok", namespace:"core", cost:"shell-cheap", reads:["doctor"],
    test:(c)=> (c.doctor||"ok")==="ok" },
  "doctor.red": { id:"doctor.red", namespace:"doctor", cost:"shell-cheap", reads:["doctor"],
    test:(c)=> c.doctor==="red" },
  "tx.open": { id:"tx.open", namespace:"tx", cost:"shell-cheap", reads:["txState","tx"],
    test:(c)=> c.txState==="open" || c.tx?.state==="open" },
  // depth-aware tx conditions (oz 2027-01-01): named kinds
  // primary, depth derived; bindings fire only at intended level.
  "tx.kind": { id:"tx.kind", namespace:"tx", cost:"shell-cheap", reads:["tx"],
    params:["kind","kinds"],
    test:(c,p={})=> p.kinds ? p.kinds.includes(c.tx?.kind) : c.tx?.kind===(p.kind??p.value) },
  "tx.depth": { id:"tx.depth", namespace:"tx", cost:"shell-cheap", reads:["tx"],
    params:["op","value","min","max"], comparison:true,
    test:(c,p={})=> compare(c.tx?.depth ?? (c.tx?.ancestors?.length||0),p) ?? false },
  "tx.parent.kind": { id:"tx.parent.kind", namespace:"tx", cost:"shell-cheap", reads:["tx"],
    params:["kind","kinds"],
    test:(c,p={})=> p.kinds ? p.kinds.includes(c.tx?.parentKind) : c.tx?.parentKind===(p.kind??p.value) },
  "tx.children.open": { id:"tx.children.open", namespace:"tx", cost:"shell-cheap",
    reads:["tx","txChildrenOpen"], params:["op","value","min","max"], comparison:true,
    test:(c,p={})=> compare(c.txChildrenOpen ?? c.tx?.childrenOpen ?? 0,p) ?? false },
  "tx.ancestors": { id:"tx.ancestors", namespace:"tx", cost:"shell-cheap", reads:["tx"],
    params:["kind","kinds","op","value","min","max"], comparison:true,
    test:(c,p={})=>{ const a=c.tx?.ancestors||[];
      if(p.kind||p.kinds) return (p.kinds||[p.kind]).some(k=>(c.tx?.ancestorKinds||[]).includes(k));
      return compare(a.length,p) ?? a.length>0; } },
  "command.class": { id:"command.class", namespace:"command", cost:"shell-cheap",
    reads:["class"], params:["name","names"],
    test:(c,p={})=> p.names ? p.names.includes(c.class) : c.class===(p.name??p.class) },
  "command.state-changing": { id:"command.state-changing", namespace:"command",
    cost:"shell-cheap", reads:["class","stateChanging"],
    test:(c)=> typeof c.stateChanging==="boolean" ? c.stateChanging :
      !!COMMAND_CLASSES[c.class]?.state_changing },
  "command.destructive": { id:"command.destructive", namespace:"command",
    cost:"shell-cheap", reads:["class"],
    test:(c)=> !!COMMAND_CLASSES[c.class]?.destructive },
};

Object.assign(CONDITIONS, {
  "file.created": { id:"file.created", namespace:"file", cost:"shell-cheap",
    reads:["event","events"], params:["path","glob"], test:fileEvent("file.created") },
  "file.modified": { id:"file.modified", namespace:"file", cost:"shell-cheap",
    reads:["event","events"], params:["path","glob"], test:fileEvent("file.modified") },
  "file.deleted": { id:"file.deleted", namespace:"file", cost:"shell-cheap",
    reads:["event","events"], params:["path","glob"], test:fileEvent("file.deleted") },
  "file.exists": { id:"file.exists", namespace:"file", cost:"shell-cheap",
    reads:["cwd","event"], params:["path"],
    test:(c,p={})=> p.path ? fileHandle(p.path,c.cwd).exists :
      eventsOf(c).some((e)=>e.file?.exists) },
  "file.contains": { id:"file.contains", namespace:"file", cost:"shell-cheap",
    reads:["cwd","event"], params:["path","text"],
    test:(c,p={})=>{ const t=contentOf(c,p); return t!==null && t.includes(p.text??p.contains??""); } },
  "file.matches": { id:"file.matches", namespace:"file", cost:"shell-cheap",
    reads:["cwd","event"], params:["path","pattern","target"],
    test:(c,p={})=>{ const re=new RegExp(p.pattern??p.regex??"");
      if(p.target==="path") return eventsOf(c).some((e)=>re.test(e.file?.path||"")) ||
        (p.path ? re.test(p.path) : false);
      const t=contentOf(c,p); return t!==null && re.test(t); } },
  "git.branch": { id:"git.branch", applicable:gitApplicable, namespace:"git", cost:"shell-cheap",
    reads:["cwd"], params:["name","pattern"],
    test:(c,p={})=>{ if(!c.cwd) return false;
      const b=git(c.cwd,["branch","--show-current"]).stdout.trim();
      return p.pattern ? new RegExp(p.pattern).test(b) : b===(p.name??p.branch); } },
  "git.dirty-count": { id:"git.dirty-count", applicable:gitApplicable, namespace:"git", cost:"shell-cheap",
    reads:["cwd"], params:["op","value","min","max"], comparison:true,
    test:(c,p={})=>{ if(!c.cwd) return false;
      const n=git(c.cwd,["status","--porcelain"]).stdout.split("\n").filter(Boolean).length;
      return compare(n,p) ?? n>0; } },
  "time.after": { id:"time.after", namespace:"time", cost:"shell-cheap",
    reads:["now"], params:["at"],
    test:(c,p={})=> (c.now??Date.now()) > instant(p.at??p.time) },
  "time.before": { id:"time.before", namespace:"time", cost:"shell-cheap",
    reads:["now"], params:["at"],
    test:(c,p={})=> (c.now??Date.now()) < instant(p.at??p.time) },
  "tx.age": { id:"tx.age", namespace:"tx", cost:"shell-cheap",
    reads:["tx","now"], params:["op","value","min","max"], comparison:true,
    test:(c,p={})=>{ if(!c.tx?.opened) return false;
      return compare((c.now??Date.now())-Date.parse(c.tx.opened),p) ?? false; } },
  "tx.actions-count": { id:"tx.actions-count", namespace:"tx", cost:"shell-cheap",
    reads:["tx"], params:["op","value","min","max"], comparison:true,
    test:(c,p={})=> compare(c.tx?.actions?.length||0,p) ?? false },
  "condition.javascript": { id:"condition.javascript", namespace:"core",
    cost:"shell-cheap", reads:[], params:["source","reads"], fallback:true,
    test:(c,p={})=> !!evalJavascript(p.source||"return false",
      declaredCtx(c,p.reads||[])) },
});
CONDITIONS["orient.not-received"] = { id:"orient.not-received", namespace:"orient",
  cost:"shell-cheap", reads:["orientReceipt"],
  test:(c)=> !CONDITIONS["orient.receipt"].test(c) };
CONDITIONS["test.green"] = { ...CONDITIONS["tests.green"], id:"test.green", namespace:"test" };
Object.assign(CONDITIONS, {
  "lifecycle.queue-depth": { id:"lifecycle.queue-depth", namespace:"lifecycle",
    cost:"shell-cheap", reads:["queueDepth","jobs"], params:["op","value","min","max"],
    comparison:true,
    test:(c,p={})=> compare(queueDepth(c),p) ?? queueDepth(c)>0 },
  "endpoint.verify": { id:"endpoint.verify", namespace:"endpoint", cost:"daemon-async",
    reads:["endpointVerify","verify","tx","property","endpoint","fetchEndpoint"],
    params:["url","urls","checks","contains","token","status","timeoutSec"],
    applicable:(c,p={})=> endpointChecks(c,p).length>0,
    test:(c,p={})=> verifyEndpoint(c,p).ok },
  "deploy.head-drift": { id:"deploy.head-drift", namespace:"deploy", cost:"daemon-async",
    reads:["deploy","tx","endpoint","cwd","head","expectedHead","fetchEndpoint"],
    params:["url","head","expectedHead","timeoutSec"],
    applicable:(c,p={})=> !!(p.url||c.deploy?.url||c.tx?.deploy?.url||c.endpoint?.url) &&
      !!(p.head||p.expectedHead||c.head||c.expectedHead||c.deploy?.head||
        c.tx?.deploy?.head||c.cwd),
    test:(c,p={})=> deployHeadDrift(c,p).drift },
  "generated.stale": { id:"generated.stale", namespace:"generated", cost:"shell-cheap",
    reads:["generated","tx","cwd"], params:["pairs"],
    applicable:(c,p={})=> generatedPairs(c,p).length>0,
    test:(c,p={})=> generatedStale(c,p).stale },
  "secret.scan-clean": { id:"secret.scan-clean", namespace:"secret", cost:"shell-cheap",
    reads:["cwd","secretText"], params:["text","maxBytes"],
    applicable:(c,p={})=> !!(p.text||c.secretText||c.cwd),
    test:(c,p={})=> secretScan(c,p).clean },
  "expiry.within": { id:"expiry.within", namespace:"expiry", cost:"shell-cheap",
    reads:["expiries","tx","now","expiryDays","expiryBaselinePath"],
    params:["days","at","expiry","id","entries","expiries","includeExpired"],
    applicable:(c,p={})=> expiryEntries(c,p).length>0,
    test:(c,p={})=> expiryWithin(c,p).within.length>0 },
});
Object.assign(CONDITIONS, {
  "snapshot.stale": { id:"snapshot.stale", namespace:"snapshot", cost:"shell-cheap",
    reads:["snapshotDir","registryPath","snapshotFiles","snapshotMaxAgeDays","now"],
    params:["dir","registry","files","maxAgeDays"],
    applicable:(c,p={})=> snapshotStale(c,p).applicable,
    test:(c,p={})=> snapshotStale(c,p).stale },
  "spec.registered": { id:"spec.registered", namespace:"spec", cost:"shell-cheap",
    reads:["specSlug","spec","tx","specsDir","event","events"],
    params:["slug","specsDir"],
    applicable:(c,p={})=> specState(c,p).applicable,
    test:(c,p={})=> specState(c,p).registered },
  "spec.provenance-twin": { id:"spec.provenance-twin", namespace:"spec",
    cost:"shell-cheap", reads:["specSlug","spec","tx","specsDir","event","events"],
    params:["slug","specsDir"],
    applicable:(c,p={})=> specState(c,p).applicable,
    test:(c,p={})=> specState(c,p).provenanceTwin },
  "repo.github-exists": { id:"repo.github-exists", namespace:"repo",
    cost:"daemon-async", reads:["repoSlug","repo","tx","cwd","githubExists","repoExists"],
    params:["slug"],
    applicable:(c,p={})=> repoGithubExists(c,p).applicable,
    test:(c,p={})=> repoGithubExists(c,p).exists },
  "publish.rider-present": { id:"publish.rider-present", namespace:"publish",
    cost:"shell-cheap", reads:["publishText","publishPath","author","tx","cwd"],
    params:["text","path","author"],
    applicable:(c,p={})=> publishRider(c,p).applicable,
    test:(c,p={})=> publishRider(c,p).present },
  "api.casu-verb-or-exception": { id:"api.casu-verb-or-exception",
    namespace:"api", cost:"shell-cheap",
    reads:["api","tx","property","verbs","auditPath"],
    params:["verb","property","exception","auditPath"],
    applicable:(c,p={})=> apiVerbOrException(c,p).applicable,
    test:(c,p={})=> apiVerbOrException(c,p).ok },
  "registry.manifest-valid": { id:"registry.manifest-valid",
    namespace:"registry", cost:"shell-cheap",
    reads:["manifest","property","propertyName","tx","registryPath"],
    params:["manifest","name","registry"],
    applicable:(c,p={})=> registryManifestValid(c,p).applicable,
    test:(c,p={})=> registryManifestValid(c,p).valid },
  "readme.evaluated": { id:"readme.evaluated", namespace:"readme",
    cost:"shell-cheap",
    reads:["readmeDir","readmeEvaluation","readmeOverrides","readmeIntervalDays","cwd","tx","now","propertyName"],
    params:["dir","name","intervalDays"],
    applicable:(c,p={})=> readmeEvaluated(c,p).applicable,
    test:(c,p={})=> readmeEvaluated(c,p).evaluated },
  "lang.new-python-justified": { id:"lang.new-python-justified",
    namespace:"lang", cost:"shell-cheap",
    reads:["newPythonFiles","pythonJustification","existingPython","event","events","cwd","tx"],
    params:["files","justification"],
    applicable:(c,p={})=> langNewPythonJustified(c,p).applicable,
    test:(c,p={})=> langNewPythonJustified(c,p).justified },
});

// realistic hook points per condition: a predicate can be declared at
// any hook, but only makes sense where its context exists (file events
// only exist post-exec; orient receipt only gates pre-exec/open).
// binding validation errors on nonsensical hook×condition unless the
// binding declares allowUnrealisticHooks, which downgrades to a warning
// carried on the binding and in resolveBindings/fire output.
const ALL_HOOKS = Object.keys(HOOKS);
export const APPLICABLE_HOOKS = {
  "git.clean": ["tx.open","tx.turn","exec.pre","exec.post","tx.close-requested"],
  "git.pushed": ["exec.post","tx.close-requested"],
  "tests.green": ["tx.turn","exec.post","tx.close-requested"],
  "test.green": ["tx.turn","exec.post","tx.close-requested"],
  "endpoint.token": ["tx.turn","exec.post","tx.close-requested","tx.sealed"],
  "oz.eyeball": ["tx.turn","tx.close-requested","tx.sealed"],
  "orient.receipt": ["tx.open","exec.pre","tx.close-requested"],
  "orient.not-received": ["tx.open","exec.pre"],
  "doctor.ok": ["tx.open","exec.pre","tx.close-requested"],
  "doctor.red": ["tx.open","exec.pre","tx.close-requested"],
  "tx.open": ["exec.pre","tx.turn","tx.close-requested"],
  "tx.kind": ALL_HOOKS, "tx.depth": ALL_HOOKS, "tx.parent.kind": ALL_HOOKS,
  "tx.children.open": ALL_HOOKS, "tx.ancestors": ALL_HOOKS,
  "command.class": ["exec.pre","exec.post"],
  "command.state-changing": ["exec.pre","exec.post"],
  "command.destructive": ["exec.pre","exec.post"],
  "file.created": ["exec.post","tx.action"],
  "file.modified": ["exec.post","tx.action"],
  "file.deleted": ["exec.post","tx.action"],
  "file.exists": ["tx.open","tx.turn","exec.pre","exec.post","tx.close-requested"],
  "file.contains": ["tx.turn","exec.pre","exec.post","tx.close-requested"],
  "file.matches": ["tx.turn","exec.pre","exec.post","tx.close-requested"],
  "git.branch": ["tx.open","tx.turn","exec.pre","exec.post","tx.close-requested"],
  "git.dirty-count": ["tx.open","tx.turn","exec.pre","exec.post","tx.close-requested"],
  "time.after": ALL_HOOKS,
  "time.before": ALL_HOOKS,
  "tx.age": ["tx.turn","tx.stale","tx.close-requested"],
  "tx.actions-count": ["tx.turn","exec.post","tx.stale","tx.close-requested"],
  "condition.javascript": ALL_HOOKS,
  "lifecycle.queue-depth": ["tx.open","tx.turn","tx.sealed","time.tick"],
  "endpoint.verify": ["tx.turn","exec.post","tx.close-requested","tx.sealed","time.tick"],
  "deploy.head-drift": ["tx.turn","exec.post","tx.close-requested","tx.sealed","time.tick"],
  "generated.stale": ["tx.turn","exec.post","tx.close-requested"],
  "secret.scan-clean": ["exec.pre","tx.close-requested"],
  "expiry.within": ["tx.open","tx.turn","time.tick"],
  "snapshot.stale": ["tx.open","tx.turn","exec.post","tx.close-requested","time.tick"],
  "spec.registered": ["tx.open","tx.turn","exec.post","tx.close-requested","tx.sealed"],
  "spec.provenance-twin": ["tx.open","tx.turn","exec.post","tx.close-requested","tx.sealed"],
  "repo.github-exists": ["tx.open","tx.turn","exec.post","tx.close-requested","tx.sealed"],
  "publish.rider-present": ["exec.pre","tx.turn","tx.close-requested"],
  "api.casu-verb-or-exception": ["tx.open","tx.turn","exec.post","tx.close-requested","tx.sealed"],
  "registry.manifest-valid": ["tx.open","tx.turn","exec.pre","tx.close-requested"],
  "readme.evaluated": ["tx.turn","exec.post","tx.close-requested","tx.sealed"],
  "lang.new-python-justified": ["exec.post","tx.action","tx.close-requested"],
};
for (const [id, hooks] of Object.entries(APPLICABLE_HOOKS)) {
  if (!CONDITIONS[id]) throw new Error(`applicableHooks for unknown condition ${id}`);
  for (const h of hooks) if (!HOOKS[h])
    throw new Error(`applicableHooks ${id}: unknown hook ${h}`);
  CONDITIONS[id].applicableHooks = hooks;
}
for (const c of Object.values(CONDITIONS))
  if (!c.applicableHooks) throw new Error(`condition ${c.id} missing applicableHooks`);

export const ACTIONS = {
  "surface-conventions": { id:"surface-conventions", namespace:"core", cost:"shell-cheap", surfaces:true,
    run:(c)=>({ surfaced:`conventions:${(c.tx?.taskTypes||[]).join(",")||"direction"}` }) },
  "record": { id:"record", namespace:"core", cost:"shell-cheap", surfaces:false,
    run:(c)=>({ recorded:true, hook:c.hook||null }) },
  "refuse": { id:"refuse", namespace:"core", cost:"shell-cheap", surfaces:true,
    run:(c)=>({ refused:true, decision:"deny", allow:false,
      reason:c.reason||"invalid transition", remedy:c.remedy||null,
      doc:c.doc||"kb/conventions-process.md" }) },
  "seal-summary": { id:"seal-summary", namespace:"core", cost:"daemon-async", surfaces:true,
    run:(c)=>({ summary:{ tx:c.tx?.id||null, actions:c.tx?.actions?.length||0,
      turns:c.tx?.turns?.length||0, dischargedBy:c.command||null } }) },
};
// daemon-async job queue: post-seal actions enqueue, `casu lifecycle
// jobs run` drains. never blocks seal, never refuses.
export const JOBS_PATH = () => process.env.CASU_LIFECYCLE_JOBS ||
  join(import.meta.dirname, "..", "snapshots", "lifecycle-jobs.jsonl");
export function enqueueJob(kind, ctx = {}) {
  const job = { id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind, tx: ctx.tx?.id || null, hook: ctx.hook || null, state: "queued",
    at: new Date().toISOString() };
  mkdirSync(dirname(JOBS_PATH()), { recursive: true });
  appendFileSync(JOBS_PATH(), JSON.stringify(job) + "\n");
  return job;
}
export function listJobs() {
  if (!existsSync(JOBS_PATH())) return [];
  const byId = new Map();
  for (const line of readFileSync(JOBS_PATH(), "utf8").split("\n").filter(Boolean)) {
    try { const j = JSON.parse(line); byId.set(j.id, j); } catch {}
  }
  return [...byId.values()];
}
const JOB_RUNNERS = {
  "rag-reindex": () => { const r = spawnSync(process.execPath,
      [join(import.meta.dirname, "casu.js"), "rag", "index", "--no-embed", "--json"],
      { encoding: "utf8", timeout: 300000 });
    return { ok: r.status === 0, tail: (r.stdout || r.stderr || "").slice(-300) }; },
  "kb-gap": (job, txs) => { const tx = txs.find((t) => t.id === job.tx);
    const text = JSON.stringify(tx?.turns || []) + JSON.stringify(tx?.actions?.map((a) => a.command) || []);
    return { ok: true, gap: !/kb\/|\.md\b/.test(text),
      detail: /kb\/|\.md\b/.test(text) ? "kb/spec touched" : "no kb/spec touch in tx record" }; },
  "friction-review": async () => { const m = await import("./friction.js");
    return { ok: true, ...m.frictionSummary() }; },
  "snapshot-refresh": async () => { const m = await import("./snapshots.js");
    let registry = { projects: {} };
    try { const d = JSON.parse(readFileSync(join(homedir(),
      "workspace/deploy-budget/registry.json"), "utf8"));
      registry = { projects: d.projects || {} }; } catch {}
    const r = await m.snapshotAll({ which: "all", registry });
    return { ok: r.ok, parts: Object.fromEntries(Object.entries(r.parts)
      .map(([k, v]) => [k, v.ok === false ? { ok: false, error: v.error }
        : { ok: true, changed: v.changed ?? null }])) }; },
};
export async function runJobs({ txs = [], runners = JOB_RUNNERS } = {}) {
  const done = [], seenKinds = new Set();
  for (const job of listJobs().filter((j) => j.state === "queued")) {
    // one rag-reindex/snapshot-refresh per drain covers every queued request
    if (["rag-reindex", "snapshot-refresh"].includes(job.kind) &&
        seenKinds.has(job.kind)) {
      const rec = { ...job, state: "done",
        result: { ok: true, skipped: `duplicate ${job.kind} in same drain` },
        finishedAt: new Date().toISOString() };
      appendFileSync(JOBS_PATH(), JSON.stringify(rec) + "\n"); done.push(rec);
      continue;
    }
    seenKinds.add(job.kind);
    let result;
    try { result = await runners[job.kind](job, txs); }
    catch (e) { result = { ok: false, error: String(e.message || e) }; }
    const rec = { ...job, state: result.ok ? "done" : "failed", result,
      finishedAt: new Date().toISOString() };
    appendFileSync(JOBS_PATH(), JSON.stringify(rec) + "\n"); done.push(rec);
  }
  return done;
}
let drainPromise = null;
export function drainJobs(opts = {}) {
  if (!drainPromise)
    drainPromise = runJobs(opts).finally(() => { drainPromise = null; });
  return drainPromise;
}
export const pendingDrain = () => drainPromise;
for (const kind of ["rag-reindex", "kb-gap", "friction-review"])
  ACTIONS[kind] = { id: kind, namespace: "core", cost: "daemon-async", surfaces: false,
    run: (c) => ({ queued: enqueueJob(kind, c).id }) };
ACTIONS["propose-abort"] = { id: "propose-abort", namespace: "core",
  cost: "daemon-async", surfaces: true,
  run: (c) => ({ proposal: staleProposal(c.tx, c.now) }) };

export const EFFECTS = ["record","surface","notify","enqueue","repair"];
Object.assign(ACTIONS, {
  "surface": { id:"surface", namespace:"core", cost:"shell-cheap", surfaces:true,
    run:(c)=>({ surfaced:c.message||c.surface||"" }) },
  "seal": { id:"seal", namespace:"core", cost:"daemon-async", surfaces:true,
    run:(c)=>ACTIONS["seal-summary"].run(c) },
  "reindex": { id:"reindex", namespace:"core", cost:"daemon-async", surfaces:false,
    run:(c)=>({ queued: enqueueJob("rag-reindex", c).id }) },
  "notify": { id:"notify", namespace:"core", cost:"daemon-async", surfaces:true,
    run:(c)=>{ const exp=expiryWithin(c,c.actionParams||{}).within;
      return { notified:true,
        message:c.message||c.notify||(exp.length
          ? `expiry within ${c.actionParams?.days??c.expiryDays??30}d: `+
            exp.map((e)=>`${e.id} ${e.expiry} (${e.daysLeft}d)`).join(", ")
          : ""),
        expiries:exp, hook:c.hook||null, event:c.event?.kind||null }; } },
  "repair": { id:"repair", namespace:"core", cost:"daemon-async", surfaces:true,
    repair:true,
    run:(c)=> c.verifiedDefect && !c.destructive && !c.external
      ? { repaired:true, detail:c.detail||c.repair?.detail||null }
      : { repaired:false, reason:"repair requires verified defect, never destructive/external" } },
  "inject-stdout": { id:"inject-stdout", namespace:"core", cost:"shell-cheap",
    surfaces:true,
    run:(c)=>({ injectStdout: c.message ||
      "casu-shell: to orient yourself to what you need to do, run: casu orient",
      mode:"stdout-inject" }) },
  "action.javascript": { id:"action.javascript", namespace:"core",
    cost:"shell-cheap", surfaces:true, fallback:true,
    run:(c)=>{ const spec=c.actionSpec||{};
      const result=evalJavascript(spec.source||"return {}",
        declaredCtx(c,spec.reads||[])) || {};
      const undeclared=Object.keys(result).filter((k)=>!EFFECTS.includes(k) ||
        !(spec.effects||[]).includes(k));
      if(undeclared.length) return { failed:true,
        error:`undeclared effect: ${undeclared.join(",")}`, effects:spec.effects||[] };
      if(result.repair && !result.repair.verifiedDefect)
        return { failed:true, error:"repair effect requires verifiedDefect" };
      return { effects:result, surfaced:result.surface||undefined,
        sourceHash:hashSource(spec.source) }; } },
});

// git.auto-commit: close-requested action. adds tracked (exec.post
// touched) + pending files in repo scope, commits title/summary.
// scope: tx.path subtree when inside repo; files dirty at open are
// excluded unless touched (shared-tree lanes are not swept).
export function gitAutoCommit(c = {}) {
  const tx = c.tx || {};
  const roots = [...new Set([...Object.keys(tx.footprint || {}),
    tx.path, c.cwd,
    ...(tx.touchedFiles || []).map((f) => dirname(resolve(f)))]
    .filter(Boolean).map((r) => resolve(r)))];
  const repos = [];
  for (const start of roots) {
    const top = git(start, ["rev-parse", "--show-toplevel"]);
    if (top.status !== 0) continue;
    const root = top.stdout.trim();
    if (repos.some((r) => r.repo === root)) continue;
    const scopePath = tx.path && resolve(tx.path).startsWith(root + "/")
      ? relative(root, resolve(tx.path)) : "";
    const dirtyAtOpen = new Set((tx.footprint?.[root]?.dirtyAtOpen || [])
      .map((l) => l.slice(3).split(" -> ").at(-1)));
    const touched = new Set((tx.touchedFiles || [])
      .map((f) => isAbsolute(f) ? relative(root, f) : f)
      .filter((f) => !f.startsWith("..")));
    const pending = git(root, ["status", "--porcelain"]).stdout
      .split("\n").filter(Boolean)
      .map((l) => l.slice(3).split(" -> ").at(-1).replace(/^"|"$/g, ""));
    const files = pending.filter((f) =>
      (!scopePath || f === scopePath || f.startsWith(scopePath + "/")) &&
      (touched.has(f) || !dirtyAtOpen.has(f)));
    if (!files.length) { repos.push({ repo: root, result: "clean",
      clean: pending.length === 0, pending }); continue; }
    const add = git(root, ["add", "--", ...files]);
    if (add.status !== 0) { repos.push({ repo: root, result: "failed",
      detail: (add.stderr || "").slice(0, 300), files }); continue; }
    const staged = git(root, ["diff", "--cached", "--name-only"]).stdout
      .split("\n").filter(Boolean);
    if (!staged.length) { repos.push({ repo: root, result: "clean",
      clean: git(root, ["status", "--porcelain"]).stdout.trim() === "" }); continue; }
    const subject = c.message || tx.title || "tx auto-commit";
    const body = [tx.id ? `tx: ${tx.id}` : null,
      ...(tx.turns || []).map((t) => t.decision).filter(Boolean).slice(-3),
      `files: ${staged.join(", ")}`].filter(Boolean).join("\n");
    const commit = git(root, ["commit", "-m", subject, "-m", body]);
    if (commit.status !== 0) { repos.push({ repo: root, result: "failed",
      detail: (commit.stderr || commit.stdout || "").slice(0, 300), files: staged }); continue; }
    repos.push({ repo: root, result: "committed", files: staged,
      head: git(root, ["rev-parse", "--short", "HEAD"]).stdout.trim(),
      clean: git(root, ["status", "--porcelain"]).stdout.trim() === "" });
  }
  return { autoCommit: repos,
    committed: repos.filter((r) => r.result === "committed"),
    clean: repos.every((r) => r.clean !== false) };
}
ACTIONS["git.auto-commit"] = { id: "git.auto-commit", namespace: "git",
  cost: "daemon-async", surfaces: true, run: (c) => gitAutoCommit(c) };

Object.assign(ACTIONS, {
  "lifecycle.jobs-drain": { id:"lifecycle.jobs-drain", namespace:"lifecycle",
    cost:"daemon-async", surfaces:false,
    run:(c)=>{ const depth=queueDepth(c);
      if (!depth) return { draining:false, queueDepth:0 };
      // daemon-async: schedule, never block the firing hook
      const p=drainJobs({ txs:c.txs||[], runners:c.jobRunners });
      p.catch(()=>{});
      return { draining:true, queueDepth:depth }; } },
  "generated.regen": { id:"generated.regen", namespace:"generated",
    cost:"daemon-async", surfaces:true,
    run:(c)=>{ const stale=generatedStale(c,c.actionParams||{});
      const results=stale.pairs.filter((p)=>p.stale).map((p)=>{
        if (!p.command) return { output:p.output, ok:false,
          error:"no declared regen command" };
        const r=spawnSync("bash",["-c",p.command],
          { cwd:p.cwd||c.cwd||process.cwd(), encoding:"utf8", timeout:120000 });
        return { output:p.output, command:p.command, ok:r.status===0,
          tail:(r.stdout||r.stderr||"").slice(-300) }; });
      return { regenerated:results, ok:results.every((r)=>r.ok),
        stillStale:generatedStale(c,c.actionParams||{}).stale }; } },
  "secret.scan": { id:"secret.scan", namespace:"secret", cost:"shell-cheap",
    surfaces:true,
    run:(c)=>{ const scan=secretScan(c,c.actionParams||{});
      return scan.clean ? { clean:true, patterns:[], source:scan.source }
        : { refused:true, decision:"deny", allow:false, clean:false,
            patterns:scan.patterns, source:scan.source,
            reason:scan.error || `secret scan hit (${scan.patterns.join(", ")}); push refused`,
            remedy:"remove/rotate the secret, rewrite the unpushed commit, then retry",
            doc:"kb/conventions-git-ssh.md" }; } },
  "deploy.verify-live": { id:"deploy.verify-live", namespace:"deploy",
    cost:"daemon-async", surfaces:true,
    run:(c)=>{ const verify=verifyEndpoint(c,c.actionParams||{});
      const drift=deployHeadDrift(c,c.actionParams||{});
      return { verified:verify.ok && !drift.drift, verify, drift,
        surfaced:verify.ok && !drift.drift ? "deploy verified live"
          : "deploy live verification failed" }; } },
});
Object.assign(ACTIONS, {
  "snapshot.refresh": { id:"snapshot.refresh", namespace:"snapshot",
    cost:"daemon-async", surfaces:true,
    run:(c)=>{ const stale=snapshotStale(c,c.actionParams||{});
      if (!stale.stale) return { refreshed:false, stale:false, files:stale.files };
      if (c.snapshotRefresh) return { refreshed:true, stale:true,
        result:c.snapshotRefresh(stale), files:stale.files };
      return { refreshed:false, queued:enqueueJob("snapshot-refresh",c).id,
        stale:true, files:stale.files,
        surfaced:"snapshot stale: " + stale.files.filter((f)=>f.stale)
          .map((f)=>`${f.file} (${f.reason})`).join(", ") +
          "; refresh queued (dns/caddy/switches)" }; } },
  "spec.register": { id:"spec.register", namespace:"spec",
    cost:"daemon-async", surfaces:true,
    run:(c)=>{ const st=specState(c,c.actionParams||{});
      if (!st.slug) return { registered:false,
        surfaced:"spec.register: no spec slug in context; owed casu spec new <slug>" };
      if (st.registered && st.provenanceTwin)
        return { registered:true, slug:st.slug, already:true };
      if (!existsSync(st.path)) {
        const r=newSpec(st.slug,{ specsDir:st.dir,
          title:c.actionParams?.title||c.specTitle||c.tx?.title });
        return { registered:!!r.ok, slug:st.slug, created:!!r.ok,
          path:r.path||null, provenance_path:r.provenance_path||null,
          next:r.next||null, error:r.error||null,
          surfaced:r.ok?`spec registered ${st.slug} + provenance twin; ${r.next}`
            :`spec.register failed: ${r.error}` }; }
      // spec exists, twin missing (or status missing): twin scaffold only,
      // never overwrite the body
      let twinCreated=false;
      if (!st.provenanceTwin) {
        mkdirSync(dirname(st.twinPath),{recursive:true});
        writeFileSync(st.twinPath,scaffoldSpec({slug:st.slug}).twin);
        twinCreated=true;
      }
      return { registered:st.registered, slug:st.slug, twinCreated,
        status:st.status,
        surfaced:twinCreated?`provenance twin created for ${st.slug}; commit specs repo`
          :`spec ${st.slug} missing status: line; registration incomplete` }; } },
  "discord.feed-evaluate": { id:"discord.feed-evaluate", namespace:"discord",
    cost:"daemon-async", surfaces:true,
    run:(c)=>discordFeedEvaluate(c,c.actionParams||{}) },
  "publish.rider-check": { id:"publish.rider-check", namespace:"publish",
    cost:"shell-cheap", surfaces:true,
    run:(c)=>{ const r=publishRider(c,c.actionParams||{});
      return r.present ? { present:true, missing:[] }
        : { refused:true, decision:"deny", allow:false, present:false,
            missing:r.missing,
            reason:`ai provenance rider incomplete: missing ${r.missing.join(", ")}`,
            remedy:"add '## ai transparency rider' at the end: what oz brought / what tacitus brought, granular",
            doc:"kb/conventions-process.md" }; } },
  "api.verb-scaffold": { id:"api.verb-scaffold", namespace:"api",
    cost:"daemon-async", surfaces:true,
    run:(c)=>{ const r=apiVerbOrException(c,c.actionParams||{});
      if (r.ok) return { scaffolded:false, ok:true, verb:r.verb,
        exception:r.exception };
      const verb=r.verb||r.property||"property";
      return { scaffolded:false, ok:false, verb, property:r.property,
        queued:enqueueJob("kb-gap",c).id,
        stub:`{ name: "${verb}", usage: "casu ${verb} ...", run: apiVerbRun("${verb}") }`,
        surfaced:`api without casu verb or named exception: ${r.property||verb}; ` +
          `scaffold casu ${verb} verb (api-verbs.js + VERBS table) or record ` +
          `named exception in kb/api-surface-audit.md; kb-gap queued` }; } },
  "registry.enroll-check": { id:"registry.enroll-check", namespace:"registry",
    cost:"shell-cheap", surfaces:true,
    run:(c)=>{ const r=registryManifestValid(c,c.actionParams||{});
      return { valid:r.valid, name:r.name, errors:r.errors,
        surfaced:r.valid?`registry manifest valid${r.name?` for ${r.name}`:""}`
          :`registry manifest invalid${r.name?` for ${r.name}`:""}: ${r.errors.join("; ")}; ` +
            `fix deploy-budget registry entry before promotion/enrollment` }; } },
  "readme.lint": { id:"readme.lint", namespace:"readme",
    cost:"daemon-async", surfaces:true,
    run:(c)=>{ const dir=c.actionParams?.dir||c.readmeDir||c.cwd||c.tx?.path;
      const lint=evaluateReadmeLint({ name:c.propertyName||c.tx?.property||"project",
        sourceDir:dir, text:c.readmeText });
      const fresh=readmeEvaluated(c,c.actionParams||{});
      return { status:lint.status, flags:lint.flags.map((f)=>f.kind),
        freshness:fresh.evaluation?.status||null, evaluated:fresh.evaluated,
        surfaced:lint.flags.length||!fresh.evaluated
          ? `readme owed: lint ${lint.flags.map((f)=>f.kind).join(",")||"clean"}, ` +
            `freshness ${fresh.evaluation?.status||"missing"}; update readme or ` +
            `record override (casu readme override)`
          : "readme evaluated: fresh + lint clean" }; } },
  "lang.python-justify": { id:"lang.python-justify", namespace:"lang",
    cost:"shell-cheap", surfaces:true,
    run:(c)=>{ const r=langNewPythonJustified(c,c.actionParams||{});
      return { justified:r.justified, files:r.files, source:r.source,
        surfaced:r.justified?`new python justified (${r.source}): ${r.files.join(", ")}`
          :`new python unjustified: ${r.files.join(", ")}; javascript/bun default, ` +
            `go where compiled binary is the point; state oz-directed or ` +
            `ecosystem-forced justification in brief/tx turn or file header ` +
            `('python justified: ...')` }; } },
});
ACTIONS["allow"] = { id:"allow", namespace:"core", cost:"shell-cheap", surfaces:false,
  run:()=>({ allowed:true, decision:"allow", allow:true }) };
// log.write (spec polybius-log-viewer 2b): core action, any
// hook x condition binding can log without new code. never a
// refusal reason, never blocks: fire-and-forget counted-drop
// emit, identity stamped server-side from logs:emit principal.
ACTIONS["log.write"] = { id:"log.write", namespace:"core", cost:"daemon-async",
  surfaces:false, run:(c)=>logWrite(c) };
// action.noop: deliberate cancellation. does nothing itself; when its
// condition matches it cancels whatever is happening in hook context:
// remaining bindings at this hook do not fire, and at exec.pre the
// pending command is cancelled (exit 126, decision "cancel", distinct
// from refuse/deny: no invalid transition, no remedy owed).
ACTIONS["action.noop"] = { id:"action.noop", namespace:"action",
  cost:"shell-cheap", surfaces:false, cancels:true,
  run:(c)=>({ noop:true, cancel:true, cancelled:true, decision:"cancel",
    allow:false, hook:c.hook||null,
    reason:c.reason||"cancelled by action.noop binding" }) };
ACTIONS["noop"] = { ...ACTIONS["action.noop"], id:"noop" };
const B=(id,hookId,conditions,action,extra={})=>({id,hook:hookId,conditions,action,...extra});
// transition bindings: the enumerated state machine as lifecycle
// bindings. exec.pre × conditions × refuse/allow per command class.
// read always allows; write refuses only on doctor.red (unknown is
// valid); tx-requiring classes refuse unless doctor.ok ∧ tx.open.
// orient.receipt + destructive verify are the global bindings above
// in GLOBAL_BINDINGS order. transitionTableView() generates the
// table by evaluating these; equivalence with the old hand table is
// tested over every class × doctor × tx combination.
export const TRANSITION_BINDINGS = Object.entries(COMMAND_CLASSES).map(([cls, meta]) => {
  if (!meta.state_changing)
    return B(`transition.${cls}`,"exec.pre",
      [{id:"command.class",params:{name:cls}}],"allow",
      {whenClass:cls,doc:meta.doc});
  if (!meta.requiresTx)
    return B(`transition.${cls}`,"exec.pre",
      [{all:[{id:"command.class",params:{name:cls}},"doctor.red"]}],"refuse",
      {whenClass:cls,doc:meta.doc,nonLoosenable:true,
       reason:`invalid transition: class=${cls} doctor=red`,
       remedy:"fix or acknowledge doctor red kinds (casu errors list), then retry"});
  return B(`transition.${cls}`,"exec.pre",
    [{all:[{id:"command.class",params:{name:cls}},
      {not:{all:["doctor.ok","tx.open"]}}]}],"refuse",
    {whenClass:cls,doc:meta.doc,nonLoosenable:true,
     reason:`invalid transition: class=${cls} requires doctor=ok and tx=open`,
     remedy:"open a transaction (casu tx open) or fix doctor state, then retry"});
});
export const GLOBAL_BINDINGS=[
  B("global.orient-receipt","exec.pre",[{id:"orient.receipt",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.stateChanging,
     reason:"orient receipt required before state-changing command (this session has not run casu orient)",
     remedy:"run casu orient in this session, then retry the command",doc:"kb/conventions-process.md"}),
  B("global.doctor-ok","exec.pre",[{id:"doctor.ok",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.stateChanging&&c.doctor==="red",
     reason:"doctor red: state-changing command refused",
     remedy:"run casu errors list; fix or acknowledge the red kinds, then retry",
     doc:"kb/conventions-process.md"}),
  B("global.destructive-verify","exec.pre",[{id:"doctor.ok",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.class==="rm",
     reason:"destructive verify-first: doctor not ok, rm refused",
     remedy:"verify the target and doctor state (casu doctor), then retry",
     doc:"kb/conventions-process.md"}),
  ...TRANSITION_BINDINGS,
  B("global.secret-scan-push","exec.pre",
    [{all:[{id:"command.class",params:{name:"git-push"}},
      {id:"secret.scan-clean",negate:true}]}],"secret.scan",
    {nonLoosenable:true,when:(c)=>c.class==="git-push",
     doc:"kb/conventions-git-ssh.md"}),
  B("global.open-conventions","tx.open",[],"surface-conventions"),
  // canonical example (spec tx-lifecycle): orient injection is a binding,
  // not shell special-casing — exec.pre + orient.not-received + inject-stdout.
  B("global.orient-inject","exec.pre",["orient.not-received"],"inject-stdout",
    {when:(c)=>!c.trivial}),
  // conventions surfacing, same pattern: state-changing exec.pre surfaces gates.
  B("global.conventions-surface","exec.pre",[],"surface-conventions",
    {when:(c)=>c.stateChanging}),
  B("global.exec-record","exec.post",[],"record"),
  B("global.sealed-rag","tx.sealed",[],"rag-reindex"),
  B("global.sealed-kb-gap","tx.sealed",[],"kb-gap"),
  B("global.sealed-friction","tx.sealed",[],"friction-review"),
  B("global.stale-propose","tx.stale",[],"propose-abort"),
  B("global.sealed-jobs-drain","tx.sealed",
    [{id:"lifecycle.queue-depth",params:{op:">",value:0}}],"lifecycle.jobs-drain"),
  B("global.open-jobs-drain","tx.open",
    [{id:"lifecycle.queue-depth",params:{op:">",value:0}}],"lifecycle.jobs-drain"),
  B("global.tick-jobs-drain","time.tick",
    [{id:"lifecycle.queue-depth",params:{op:">",value:0}}],"lifecycle.jobs-drain"),
  B("global.tick-expiry","time.tick",["expiry.within"],"notify"),
  // inventory batch2 bindings: declared-context gated, never fire on
  // unrelated txs (inapplicable conditions do not satisfy negation).
  B("global.tick-snapshot-refresh","time.tick",["snapshot.stale"],"snapshot.refresh"),
  B("global.registry-snapshot-refresh","exec.post",
    [{all:[{id:"file.modified",params:{glob:"**/registry.json"}},"snapshot.stale"]}],
    "snapshot.refresh"),
  B("global.close-spec-register","tx.close-requested",
    [{any:[{id:"spec.registered",negate:true},
      {id:"spec.provenance-twin",negate:true}]}],"spec.register",
    {when:(c)=>!!specSlugOf(c)}),
  B("global.sealed-discord-feed","tx.sealed",["repo.github-exists"],
    "discord.feed-evaluate",{when:(c)=>!!(c.repoSlug||c.tx?.repoSlug)}),
  B("global.close-publish-rider","tx.close-requested",
    [{id:"publish.rider-present",negate:true}],"publish.rider-check",
    {when:(c)=>!!(c.publishText||c.tx?.publishText||c.publishPath)}),
  B("global.close-api-verb","tx.close-requested",
    [{id:"api.casu-verb-or-exception",negate:true}],"api.verb-scaffold",
    {when:(c)=>!!(c.api||c.tx?.api)}),
  B("global.close-registry-manifest","tx.close-requested",
    [{id:"registry.manifest-valid",negate:true}],"registry.enroll-check",
    {when:(c)=>!!(c.manifest||c.propertyName||c.tx?.property)}),
  B("global.new-python-justify","exec.post",
    [{all:[{id:"file.created",params:{glob:"**/*.py"}},
      {id:"lang.new-python-justified",negate:true}]}],"lang.python-justify"),
  // casu-shell automatic logging (fork 9): system bindings
  // inherited by default in every instance, non-loosenable —
  // no opt-out of the facility; redaction/class-omission is
  // the protection. read-class success never logs.
  B("global.shell-log-exec","exec.post",[],"log.write",
    {nonLoosenable:true,actionParams:{template:"shell.exec"},
     when:(c)=>shouldAutoLog(c).log}),
  B("global.shell-log-tx-open","tx.open",[],"log.write",
    {nonLoosenable:true,actionParams:{template:"shell.tx",transition:"tx.open"}}),
  B("global.shell-log-tx-sealed","tx.sealed",[],"log.write",
    {nonLoosenable:true,actionParams:{template:"shell.tx",transition:"tx.sealed"}}),
  B("global.shell-log-tx-abort","tx.abort",[],"log.write",
    {nonLoosenable:true,actionParams:{template:"shell.tx",transition:"tx.abort"}}),
];
export const TX_TYPES={
  feature:{ id:"feature", defaults:{conditions:["tests.green"]}, bindings:[
    B("feature.push-discharges","exec.post",["git.pushed"],"seal-summary",
      {when:(c)=>c.class==="git-push"||/\bgit\b.*\bpush\b/.test(c.command||"")}),
    B("feature.close-generated-regen","tx.close-requested",["generated.stale"],"generated.regen"),
    B("feature.close-auto-commit","tx.close-requested",[{id:"tx.kind",params:{kind:"feature"}}],"git.auto-commit"),
    B("feature.close-clean","tx.close-requested",["git.clean"],"record"),
    B("feature.close-tests","tx.close-requested",["tests.green"],"record"),
    B("feature.close-readme","tx.close-requested",
      [{id:"readme.evaluated",negate:true}],"readme.lint")]},
  "feature-set":{ id:"feature-set", defaults:{conditions:["tests.green"]}, bindings:[
    B("feature-set.close-auto-commit","tx.close-requested",[{id:"tx.kind",params:{kind:"feature-set"}}],"git.auto-commit"),
    B("feature-set.close-tests","tx.close-requested",[{id:"tx.kind",params:{kind:"feature-set"}},"tests.green"],"record")]},
  slice:{ id:"slice", defaults:{conditions:[]}, bindings:[
    B("slice.close-digest","tx.close-requested",[{id:"tx.kind",params:{kind:"slice"}}],"record")]},
  deploy:{ id:"deploy", defaults:{conditions:["doctor.ok","orient.receipt"]}, bindings:[
    B("deploy.preflight","exec.pre",["doctor.ok","orient.receipt"],"record",
      {when:(c)=>c.class==="deploy"}),
    B("deploy.post-verify","exec.post",["endpoint.verify"],"deploy.verify-live",
      {when:(c)=>c.class==="deploy"}),
    B("deploy.post-head-drift","exec.post",["deploy.head-drift"],"deploy.verify-live",
      {when:(c)=>c.class==="deploy"}),
    B("deploy.close-verify","tx.close-requested",
      [{id:"endpoint.verify",negate:true}],"refuse",
      {reason:"endpoint.verify failed; deploy tx close blocked",
       remedy:"fix the live endpoint or declared verify checks, then retry close",
       doc:"kb/conventions-deploy.md"}),
    B("deploy.close-head-drift","tx.close-requested",["deploy.head-drift"],"refuse",
      {reason:"deploy.head-drift: live head differs from expected head",
       remedy:"redeploy or update the expected head, then retry close",
       doc:"kb/conventions-deploy.md"})]},
  destructive:{ id:"destructive", defaults:{conditions:["doctor.ok"]}, bindings:[
    B("destructive.verify","exec.pre",[{id:"doctor.ok",negate:true}],"refuse",
      {nonLoosenable:true,when:(c)=>c.class==="rm",
       reason:"destructive verify-first: doctor not ok, rm refused",
       remedy:"verify the target and doctor state (casu doctor), then retry",
       doc:"kb/conventions-process.md"})]},
};

// overlay instance > property > global. loosening {remove:id} visible;
// non-loosenable removal refused loud.
export function resolveBindings({type=null,property=[],instance=[]}={}){
  const layers=[["global",GLOBAL_BINDINGS],
    ...(type?[["type:"+type,TX_TYPES[type]?.bindings||(()=>{throw new Error(`unknown tx type ${type}`)})()]]:[]),
    ["property",property],["instance",instance]];
  const byId=new Map(), loosened=[], warnings=[];
  for(const [layer,bindings] of layers) for(const b of bindings){
    if(b.remove){
      const target=byId.get(b.remove);
      if(target?.nonLoosenable) throw new Error(`loosening refused: ${b.remove} non-loosenable`);
      if(target){ byId.delete(b.remove); loosened.push({id:b.remove,layer}); }
      continue;
    }
    validateBinding(b);
    for(const w of b.warnings||[]) warnings.push({binding:b.id,layer,...w});
    byId.set(b.id,{...b,layer});
  }
  return {bindings:[...byId.values()],loosened,warnings};
}
export function validateCondition(node,hook=null,warnings=null,allowUnrealistic=false){
  if(Array.isArray(node)) { node.forEach((n)=>validateCondition(n,hook,warnings,allowUnrealistic)); return node; }
  if(node.all) { node.all.forEach((n)=>validateCondition(n,hook,warnings,allowUnrealistic)); return node; }
  if(node.any) { node.any.forEach((n)=>validateCondition(n,hook,warnings,allowUnrealistic)); return node; }
  if(node.not) { validateCondition(node.not,hook,warnings,allowUnrealistic); return node; }
  const id=typeof node==="string"?node:node.id;
  if(!CONDITIONS[id]) throw new Error(`unknown condition ${id}`);
  const params=(typeof node==="object"&&node.params)||{};
  if(CONDITIONS[id].comparison && compare(0,params)===null)
    throw new Error(`condition ${id} requires declared bound {op,value}|{min,max}`);
  if(id==="condition.javascript" && !params.source)
    throw new Error("condition.javascript requires params.source + params.reads");
  const realistic=CONDITIONS[id].applicableHooks||ALL_HOOKS;
  if(hook && !realistic.includes(hook)){
    const msg=`nonsensical hook×condition: ${id} at ${hook} `+
      `(realistic hooks: ${realistic.join(", ")})`;
    if(!allowUnrealistic) throw new Error(msg+
      "; declare allowUnrealisticHooks:true to downgrade to warning");
    warnings?.push({kind:"unrealistic-hook",condition:id,hook,
      applicableHooks:realistic,message:msg});
  }
  return node;
}
export function evalCondition(node,ctx){
  if(Array.isArray(node)){ const kids=node.map((n)=>evalCondition(n,ctx));
    return {op:"all",verdict:kids.every((k)=>k.verdict),children:kids}; }
  if(node.all){ const kids=node.all.map((n)=>evalCondition(n,ctx));
    return {op:"all",verdict:kids.every((k)=>k.verdict),children:kids}; }
  if(node.any){ const kids=node.any.map((n)=>evalCondition(n,ctx));
    return {op:"any",verdict:kids.some((k)=>k.verdict),children:kids}; }
  if(node.not){ const kid=evalCondition(node.not,ctx);
    return {op:"not",verdict:!kid.verdict,children:[kid]}; }
  const id=typeof node==="string"?node:node.id;
  const params=(typeof node==="object"&&node.params)||{};
  // dynamic applicability: evaluated fresh at every firing, never
  // bound at tx open. git.* inapplicable until a repo exists in
  // context; `git init` mid-session activates them with no rebinding.
  const applicable = CONDITIONS[id].applicable
    ? !!CONDITIONS[id].applicable(ctx,params) : true;
  const raw=applicable && !!CONDITIONS[id].test(ctx,params);
  // inapplicable never satisfies a negation: no verify data declared
  // must not read as verify-failed
  const verdict=!applicable ? false
    : (typeof node==="object"&&node.negate) ? !raw : raw;
  return {id,params,applicable,verdict,...(CONDITIONS[id].fallback
    ?{promotionDebt:true,sourceHash:hashSource(params.source)}:{})};
}
const actionId=(a)=>typeof a==="string"?a:a.id;
export function validateBinding(b){
  if(!HOOKS[b.hook]) throw new Error(`unknown hook ${b.hook}`);
  if(!ACTIONS[actionId(b.action)]) throw new Error(`unknown action ${actionId(b.action)}`);
  if(typeof b.action==="object"){
    if(b.action.id!=="action.javascript")
      throw new Error("inline action object only for action.javascript");
    if(!b.action.source) throw new Error("action.javascript requires source");
    if(!Array.isArray(b.action.reads)) throw new Error("action.javascript requires declared reads[]");
    const bad=(b.action.effects||[]).filter((e)=>!EFFECTS.includes(e));
    if(bad.length) throw new Error(`undeclared effect vocabulary: ${bad.join(",")} (destructive/external require named adapter)`);
    if(!(b.action.effects||[]).length) throw new Error("action.javascript requires declared effects[]");
  }
  const warnings=[];
  validateCondition(b.conditions||[],b.hook,warnings,!!b.allowUnrealisticHooks);
  if(warnings.length) b.warnings=warnings; else delete b.warnings;
  return b;
}
export const fallbackDebt=(bindings=[])=>bindings.flatMap((b)=>{
  const debt=[];
  const walk=(n)=>{ if(Array.isArray(n)) return n.forEach(walk);
    if(n.all) return n.all.forEach(walk); if(n.any) return n.any.forEach(walk);
    if(n.not) return walk(n.not);
    if((typeof n==="object"&&n.id)==="condition.javascript")
      debt.push({binding:b.id,kind:"condition.javascript",
        sourceHash:hashSource(n.params?.source)}); };
  walk(b.conditions||[]);
  if(typeof b.action==="object"&&b.action.id==="action.javascript")
    debt.push({binding:b.id,kind:"action.javascript",
      sourceHash:hashSource(b.action.source),effects:b.action.effects});
  return debt;
});
// exec.pre veto protocol: a shell-cheap action may return
// {decision:"deny"|allow:false|refused:true, reason, remedy, doc}.
// first deny wins, later bindings do not fire, command never runs;
// caller surfaces the structured envelope on stdout, exit 126.
export const isDeny=(outcome)=>!!outcome&&(outcome.refused===true||
  outcome.decision==="deny"||outcome.allow===false||outcome.deny===true);
// silent hooks/conditions; verbose announces. returns firings+decision.
export function fire(hookId,ctx={},opts={}){
  if(!HOOKS[hookId]) throw new Error(`unknown hook ${hookId}`);
  const {bindings,loosened,warnings}=opts.bindings?{bindings:opts.bindings,loosened:[],warnings:[]}:
    resolveBindings({type:opts.type||ctx.tx?.lifecycleType||null,
      property:opts.property||[],instance:opts.instance||[]});
  const firings=[]; let refusal=null, cancellation=null;
  for(const b of bindings.filter(x=>x.hook===hookId)){
    if(b.when && !b.when(ctx)) continue;
    const start=performance.now();
    const verdicts=evalCondition(b.conditions||[],ctx);
    const met=verdicts.verdict;
    const outcome=met?ACTIONS[actionId(b.action)].run({...ctx,hook:hookId,
      condition:verdicts,reason:b.reason,remedy:b.remedy,doc:b.doc,
      actionParams:b.actionParams||null,
      actionSpec:typeof b.action==="object"?b.action:null}):null;
    const cancelled=!!outcome?.cancel;
    const denied=!cancelled&&isDeny(outcome);
    const ms=Math.round((performance.now()-start)*100)/100;
    const debt=fallbackDebt([b]);
    const firing={binding:b.id,hook:hookId,conditions:verdicts,action:actionId(b.action),
      ...(debt.length?{promotionDebt:debt}:{}),
      decision:cancelled?"cancel":denied?"deny":"allow",
      outcome:met?(cancelled?"cancelled":denied?"refused":outcome?.failed?"failed":"ran"):"inapplicable",
      result:outcome,ms,budgetMs:HOOKS[hookId].budgetMs,
      overBudget:HOOKS[hookId].sync&&ms>HOOKS[hookId].budgetMs,
      at:new Date().toISOString()};
    firings.push(firing);
    if(opts.verbose) (opts.log||console.error)(
      `casu lifecycle: ${hookId} ${b.id} ${firing.outcome}`);
    if(cancelled){ cancellation={binding:b.id,decision:"cancel",allow:false,
        cancelled:true,reason:outcome.reason||b.reason||"cancelled by action.noop binding"};
      break; }
    if(denied){ refusal={binding:b.id,decision:"deny",allow:false,
        reason:outcome.reason||b.reason||"invalid transition",
        remedy:outcome.remedy||b.remedy||null,
        doc:outcome.doc||b.doc||"kb/conventions-process.md"};
      break; }
  }
  return {hook:hookId,decision:cancellation?"cancel":refusal?"deny":"allow",
    allow:!refusal&&!cancellation,cancelled:!!cancellation,cancellation,
    firings,refusal,veto:refusal,loosened,warnings};
}
// structured envelope a shell surfaces on stdout when exec.pre denies.
export function execPre(ctx={},opts={}){
  const r=fire("exec.pre",ctx,opts);
  // shell.refused: a refusal that leaves no trace is the
  // silent-empty failure in another costume. async counted-
  // drop, never delays or changes the veto decision.
  if(r.refusal && !ctx.suppress_auto_log)
    logWrite({...ctx,binding:r.refusal.binding,reason:r.refusal.reason,
      actionParams:{template:"shell.refused"}});
  return {hook:"exec.pre",decision:r.decision,allow:r.allow,
    exit:r.allow?0:126,command:ctx.command||null,class:ctx.class||null,
    cancelled:r.cancelled,
    ...(r.cancellation?{binding:r.cancellation.binding,
      reason:r.cancellation.reason}:{}),
    ...(r.refusal?{binding:r.refusal.binding,reason:r.refusal.reason,
      remedy:r.refusal.remedy,doc:r.refusal.doc}:{}),
    firings:r.firings,loosened:r.loosened};
}
// generated transition table: evaluate exec.pre bindings (orient
// receipt held true; it is its own binding) over every
// class × doctor × tx combination. this is the only table source;
// transitions.json is generated from it, do not hand-edit.
export function transitionTableView() {
  const transitions = [];
  for (const [cls, meta] of Object.entries(COMMAND_CLASSES))
    for (const doctor of ["ok","unknown","red"])
      for (const tx of ["open","closed"]) {
        const r = fire("exec.pre", { class:cls, doctor, txState:tx,
          stateChanging:meta.state_changing, orientReceipt:true, trivial:true });
        transitions.push({ class:cls, doctor, tx, valid:r.allow,
          binding:r.refusal?.binding || `transition.${cls}` });
      }
  return { version:2, generated:true,
    comment:"generated from exec.pre lifecycle bindings (tx-lifecycle.js TRANSITION_BINDINGS + global orient/doctor/destructive); do not hand-edit. unknown class fails loud.",
    classes:COMMAND_CLASSES, default_valid:false,
    bindings:TRANSITION_BINDINGS.map((b)=>({ id:b.id, hook:b.hook,
      class:b.whenClass, conditions:b.conditions, action:actionId(b.action),
      doc:b.doc,
      requires_doctor: !COMMAND_CLASSES[b.whenClass].state_changing ? "*"
        : COMMAND_CLASSES[b.whenClass].requiresTx ? "ok" : "not-red",
      requires_tx: COMMAND_CLASSES[b.whenClass].requiresTx ? "open" : "*" })),
    transitions };
}
export const registries=()=>({hooks:Object.keys(HOOKS),conditions:Object.keys(CONDITIONS),
  actions:Object.keys(ACTIONS),
  conditionCatalog:Object.values(CONDITIONS).map(({id,namespace,cost,reads,params,comparison,fallback,applicableHooks})=>
    ({id,namespace,cost,reads,params:params||[],comparison:!!comparison,fallback:!!fallback,
      applicableHooks:applicableHooks||[]})),
  actionCatalog:Object.values(ACTIONS).map(({id,namespace,cost,surfaces,repair,fallback,cancels})=>
    ({id,namespace,cost,surfaces:!!surfaces,repair:!!repair,fallback:!!fallback,
      cancels:!!cancels})),
  effects:EFFECTS,types:Object.fromEntries(Object.entries(TX_TYPES)
    .map(([k,v])=>[k,{defaults:v.defaults,bindings:v.bindings.map(b=>b.id)}])),
  globalBindings:GLOBAL_BINDINGS.map(b=>b.id),
  transitionBindings:TRANSITION_BINDINGS.map(b=>b.id),
  transitions:transitionTableView()});

// stale detection: expected lifetime by kind/type, idle from last
// turn/action. proposals only; abort applied explicitly by verb.
export const EXPECTED_LIFETIME_MS = { session: 86400e3, task: 3 * 86400e3,
  feature: 7 * 86400e3, prototype: 7 * 86400e3 };
export function staleProposal(tx, now = Date.now()) {
  if (!tx || tx.state !== "open") return null;
  const expected = EXPECTED_LIFETIME_MS[tx.lifecycleType] ||
    EXPECTED_LIFETIME_MS[tx.kind] || EXPECTED_LIFETIME_MS.task;
  const last = Math.max(Date.parse(tx.opened),
    ...(tx.turns || []).map((t) => Date.parse(t.at) || 0),
    ...(tx.actions || []).map((a) => Date.parse(a.at) || 0));
  const ageMs = now - Date.parse(tx.opened), idleMs = now - last;
  if (idleMs <= expected) return null;
  const empty = !(tx.turns?.length || tx.actions?.length);
  return { tx: tx.id, title: tx.title, kind: tx.kind, type: tx.lifecycleType || null,
    ageDays: Math.round(ageMs / 86400e3 * 10) / 10,
    idleDays: Math.round(idleMs / 86400e3 * 10) / 10,
    expectedDays: expected / 86400e3, empty,
    proposal: empty ? "abort" : "close-or-abort",
    reason: empty ? "no turns/actions past expected lifetime"
      : "idle past expected lifetime with recorded work" };
}
export const staleProposals = (txs, now = Date.now()) =>
  txs.map((tx) => staleProposal(tx, now)).filter(Boolean);

// dogfood latency: aggregate recorded firing ms per hook.
export function latencyStats(txs = []) {
  const byHook = {};
  for (const tx of txs) for (const f of tx.firings || []) {
    if (typeof f.ms !== "number") continue;
    (byHook[f.hook] ||= []).push(f);
  }
  const pct = (xs, p) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))];
  return Object.fromEntries(Object.entries(byHook).map(([hook, fs]) => {
    const xs = fs.map((f) => f.ms).sort((a, b) => a - b);
    return [hook, { n: xs.length, p50Ms: pct(xs, .5), p95Ms: pct(xs, .95),
      maxMs: xs[xs.length - 1], budgetMs: HOOKS[hook]?.budgetMs ?? 50,
      overBudget: fs.filter((f) => f.overBudget).length }];
  }));
}
export function renderLifecycleSection(esc, { txs = [], jobs = listJobs(), includeTest = false } = {}) {
  // test-fixture guard: fixtures excluded by default, named count.
  const isFixture = (t) => t.test === true || t.origin === "test"
    || t.chat === "test" || String(t.id || "").startsWith("test:")
    || /^(?:\/tmp|\/private\/tmp|\/var\/folders)\//.test(String(t.path || ""));
  const excluded = includeTest ? 0 : txs.filter(isFixture).length;
  if (!includeTest) txs = txs.filter((t) => !isFixture(t));
  // live/history split (oz 2026-12-31), same shape as progress.
  const open = txs.filter((t) => t.state === "open");
  const sealed = txs.filter((t) => t.state !== "open")
    .sort((a, b) => String(b.closed || b.opened || "").localeCompare(String(a.closed || a.opened || "")));
  const stale = staleProposals(txs);
  const lat = latencyStats(txs);
  const queued = jobs.filter((j) => j.state === "queued").length;
  // expandable rows (oz 2026-12-31): a tx row expands in
  // place to the progress elements inside it — nested
  // drill-down, no leaving the view. folds of 20.
  const progRow = (e) => `<li>${e.state === "done" ? "● done"
    : e.state === "failed" ? "▲ failed"
    : e.state === "blocked" ? "◆ blocked" : "▶ running"} ` +
    `<span class="muted">${esc(String(e.at || "").slice(0, 16).replace("T", " "))}</span> ` +
    `${esc(e.phase || "")}${e.done != null ? ` ${e.done}/${e.total ?? "?"}` : ""}` +
    `${e.note ? ` · ${esc(e.note)}` : ""}${e.next ? ` · next: ${esc(e.next)}` : ""}</li>`;
  // expanded story (oz 2026-12-31): every field on the record,
  // generic so future fields render without a renderer edit.
  const outcomeOf = (t) => t.outcome?.state ? t.outcome
    : t.state === "open" ? null
    : { state: t.state === "aborted" ? "aborted" : "sealed",
        reason: t.abortReason || t.sealSummary
          || (t.dischargedBy ? `sealed by ${t.dischargedBy}` : "")
          || String(t.progressFeed?.terminal || "")
            .replace(/^(done|aborted)(?::\s*|\s*\((?:tx closed|tx aborted|tx sealed by exec\.post)\))/, "").trim(),
        at: t.closed || null, via: "evidence" };
  const fieldVal = (v) => v === null || v === undefined || v === ""
    ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);
  const story = (t) => {
    const out = outcomeOf(t);
    const fields = { ...t, outcome: out };
    const rows = Object.entries(fields).map(([k, v]) => {
      if (Array.isArray(v)) return `<div><dt>${esc(k)} (${v.length})</dt><dd>${v.length
        ? `<ol>${v.slice(0, 20).map((e) => `<li>${esc(fieldVal(e))}</li>`).join("")}</ol>`
          + (v.length > 20 ? `<details><summary>▸ ${k} 21–${v.length} of ${v.length}</summary><ol>${v.slice(20).map((e) => `<li>${esc(fieldVal(e))}</li>`).join("")}</ol></details>` : "")
        : "—"}</dd></div>`;
      return `<div><dt>${esc(k)}</dt><dd>${esc(fieldVal(v))}</dd></div>`;
    }).join("");
    return `<div data-tx-story="${esc(t.id)}">` +
      (out ? `<p>${out.state === "aborted" ? "◆ aborted" : "● sealed"} outcome: ${esc(out.reason || "(no reason recorded — empty receipt)")}${out.via ? ` · via ${esc(out.via)}` : ""}${out.at ? ` · ${esc(String(out.at).slice(0, 16).replace("T", " "))}` : ""}</p>` : "") +
      `<dl>${rows}</dl></div>`;
  };
  const txRow = (t) => {
    const prog = [...(t.progress || [])].reverse();
    const last = prog[0];
    const folds = [];
    for (let i = 20; i < prog.length; i += 20)
      folds.push(`<details><summary>▸ progress ${i + 1}–${Math.min(i + 20, prog.length)} of ${prog.length}</summary><ol>${prog.slice(i, i + 20).map(progRow).join("")}</ol></details>`);
    const out = outcomeOf(t);
    return `<details data-tx-row="${esc(t.id)}" data-search="${esc([t.id,t.title,t.kind,t.state,t.path,out?.reason].filter(Boolean).join(" ").toLowerCase())}"><summary>` +
      `${t.state === "open" ? "■ open" : t.state === "closed" ? "● closed" : "◆ aborted"} ` +
      `<strong>${esc(t.title || t.id)}</strong> <span class="muted">${esc(t.id)} · ${esc(t.kind || "task")}` +
      `${last ? ` · phase ${esc(last.phase || "")}${last.done != null ? ` ${last.done}/${last.total ?? "?"}` : ""}` : ""}` +
      `${out?.reason ? ` · outcome: ${esc(out.reason)}` : ""}` +
      ` · ${prog.length} progress · ${(t.turns || []).length} turns · ${(t.actions || []).length} actions</span></summary>` +
      (prog.length
        ? `<ol>${prog.slice(0, 20).map(progRow).join("")}</ol>${folds.join("")}`
        : `<p>■ no progress elements yet</p>`) +
      story(t) +
      `</details>`;
  };
  const page = (list) => {
    let out = list.slice(0, 20).map(txRow).join("");
    for (let i = 20; i < list.length; i += 20)
      out += `<details><summary>▸ tx ${i + 1}–${Math.min(i + 20, list.length)} of ${list.length}</summary>${list.slice(i, i + 20).map(txRow).join("")}</details>`;
    return out;
  };
  return `<div data-tx-aggregate><p>${open.length} live tx · ${sealed.length} history tx · ${stale.length} stale proposals · ` +
    `${queued} queued lifecycle jobs${excluded ? ` · ${excluded} test fixture(s) excluded` : ""}</p>` +
    `<p><label>search <input type="search" data-tx-search placeholder="id, title, kind, state"></label></p>` +
    `<div data-tx-pane="live"><details open><summary>■ live — open tx (${open.length})</summary>${open.length ? page(open) : "<p>■ none</p>"}</details></div>` +
    `<div data-tx-pane="history"><details><summary>● history — sealed tx (${sealed.length})</summary>${sealed.length ? page(sealed) : "<p>■ none</p>"}</details></div>` +
    `<script>(function(){var root=document.querySelector("[data-tx-aggregate]");if(!root)return;var input=root.querySelector("[data-tx-search]");if(!input)return;input.addEventListener("input",function(){var q=input.value.toLowerCase();root.querySelectorAll("[data-tx-row]").forEach(function(el){var hay=((el.getAttribute("data-search")||"")+" "+el.textContent).toLowerCase();el.style.display=!q||hay.indexOf(q)>=0?"":"none";if(q&&el.style.display===""){var d=el.parentElement&&el.parentElement.closest("details");while(d){d.open=true;d=d.parentElement&&d.parentElement.closest("details")}}})})})()</script></div>` +
    stale.slice(0, 20).map((s) => `<div><strong>${esc(s.tx)}</strong> ` +
      `${esc(s.proposal)} · idle ${s.idleDays}d (expected ${s.expectedDays}d) · ${esc(s.title)}</div>`).join("") +
    Object.entries(lat).map(([h, s]) => `<div>${esc(h)} n=${s.n} p50=${s.p50Ms}ms ` +
      `p95=${s.p95Ms}ms max=${s.maxMs}ms budget=${s.budgetMs}ms over=${s.overBudget}</div>`).join("");
}
