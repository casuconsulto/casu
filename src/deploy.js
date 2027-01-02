/**
 * casu deploy module — environment gates in front of the existing
 * deployment driver (deploy-budget/driver/deploy.py). casu routes,
 * driver transports, token observed live is success. stage1
 * (oz approved 2026-12-19 17:29 cst): dev unlimited + nag flags,
 * preview oz-approved promotion + generous-deadline flags, prod
 * strict block evaluation only (incl. embed/og metadata,
 * oz 2026-12-19 18:37 cst) — canonical flip withheld until
 * casu canonical criterion flip_ready (stage5, oz fully-functional
 * criterion; flip = dns + driver service channel + switch prod),
 * rollback = redeploy previous
 * known-good through the driver. no vercel, no bypass.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { appendAudit, expandHome, flagProject, inferTier, inferType } from "./casu.js";
import { evaluateEmbed, parseEmbedMetadata } from "./embed.js";
import { KNOWN_HOSTS_FILE } from "./ssh.js";
import { canonicalDnsGate } from "./dns.js";
import { addressOf, channelsOf, envOf, hostOf, resolveAddress } from "./registry.js";

export const ENVS = ["dev", "preview", "prod"];
export const DRIVER = process.env.CASU_DRIVER ||
  join(homedir(), "workspace/deploy-budget/driver/deploy.py");
export const PREVIEW_FLAG_DEADLINE_DAYS = 14;

/** public host for a property in an environment: the component
 * environment's declared host wins, else <label>.<env> naming. */
export function hostFor(entry, label, env, comp = null) {
  const declared = entry && envOf(label, entry, env, comp)?.host;
  if (declared) return declared;
  return env === "prod" ? `${label}.casuconsulto.click`
    : `${label}.${env}.casuconsulto.click`;
}

/** docs/index presence + staleness. stale = generated docs/code.md
 * older than newest src/*.js (docgen not rerun). */
export function docsState(sourceDir) {
  const dir = expandHome(sourceDir || "");
  const has = (rel) => !!dir && existsSync(join(dir, rel));
  let stale = false, staleDetail = null;
  if (has("docs/code.md") && has("src")) {
    const codeMtime = statSync(join(dir, "docs/code.md")).mtimeMs;
    const newest = readdirSync(join(dir, "src"))
      .filter((f) => f.endsWith(".js"))
      .map((f) => statSync(join(dir, "src", f)).mtimeMs);
    if (newest.length && Math.max(...newest) > codeMtime) {
      stale = true;
      staleDetail = "docs/code.md older than src/*.js; run docgen";
    }
  }
  return {
    index: has("index.md"),
    readme: has("README.md") || has("readme.md"),
    docs: has("docs"),
    stale, staleDetail,
  };
}

/** run project test batteries, counts read not conclusion alone.
 * bun test when tests/*.test.js, python unittest when
 * tests/test_*.py. returns {ran, pass, fail, suites[]}. */
export function runTests(sourceDir, opts = {}) {
  let dir = expandHome(sourceDir || "");
  // source_dir is often a build-output subdir (site/) with the test
  // battery at the repo root one level up (tacitus, dec 29 2026:
  // missing-tests blocker while 37 tests sat in ../tests, and an
  // empty site/tests/ shadowed them). first candidate whose tests/
  // actually holds test files wins.
  const hasBattery = (d) => {
    try {
      return readdirSync(join(d, "tests"))
        .some((f) => f.endsWith(".test.js") || /^test_.*\.py$/.test(f));
    } catch { return false; }
  };
  if (dir && !hasBattery(dir) && hasBattery(join(dir, ".."))) {
    dir = join(dir, "..");
  }
  const suites = [];
  const run = opts.spawn || ((cmd, args) =>
    spawnSync(cmd, args, { cwd: dir, encoding: "utf8", timeout: 180000 }));
  if (dir && existsSync(join(dir, "tests"))) {
    const files = readdirSync(join(dir, "tests"));
    if (files.some((f) => f.endsWith(".test.js"))) {
      const r = run("bun", ["test", "--timeout", "20000"]);
      const out = `${r.stdout || ""}\n${r.stderr || ""}`;
      suites.push({
        suite: "bun",
        pass: Number(/(\d+) pass/.exec(out)?.[1] ?? 0),
        fail: Number(/(\d+) fail/.exec(out)?.[1] ?? (r.status ? 1 : 0)),
        exit: r.status,
      });
    }
    if (files.some((f) => /^test_.*\.py$/.test(f))) {
      const r = run("python3", ["-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"]);
      const out = `${r.stdout || ""}\n${r.stderr || ""}`;
      const ran = Number(/Ran (\d+) test/.exec(out)?.[1] ?? 0);
      const fail = Number(/failures=(\d+)/.exec(out)?.[1] ?? 0) +
        Number(/errors=(\d+)/.exec(out)?.[1] ?? 0);
      suites.push({ suite: "python", pass: Math.max(ran - fail, 0), fail, exit: r.status });
    }
  }
  return {
    ran: suites.length > 0,
    pass: suites.reduce((a, s) => a + s.pass, 0),
    fail: suites.reduce((a, s) => a + s.fail, 0),
    suites,
  };
}

/**
 * environment gate evaluation. pure given inputs.
 * dev: unlimited, everything is a nag. preview: oz approval
 * required (dev->preview promotion), flags carry a generous
 * deadline. prod: failing/missing tests and missing/stale
 * docs/index block immediately; no blockers still does not flip
 * canonical in stage1.
 */
export function gateEvaluation({ env, entry, flags = [], tests, docs, embed = null, approved = null, now = new Date() }) {
  const blockers = [], nags = [], deadlineFlags = [];
  const deadline = new Date(now.getTime() +
    PREVIEW_FLAG_DEADLINE_DAYS * 86400000).toISOString().slice(0, 10);
  const problems = [];
  if (tests && !tests.ran) problems.push({ kind: "missing-tests", detail: "no test battery found/run" });
  if (tests?.fail > 0) problems.push({ kind: "failing-tests", detail: `${tests.fail} failing, ${tests.pass} passing (counts read)` });
  if (docs && !docs.index) problems.push({ kind: "missing-index", detail: "no index.md at project root" });
  if (docs && !docs.readme && !docs.docs) problems.push({ kind: "missing-docs", detail: "no README.md or docs/" });
  if (docs?.stale) problems.push({ kind: "stale-docs", detail: docs.staleDetail });
  for (const f of embed?.flags || []) {
    if (!problems.some((x) => x.kind === f.kind)) problems.push(f);
  }
  for (const f of flags) {
    if (!problems.some((p) => p.kind === f.kind)) problems.push(f);
  }
  if (env === "dev") {
    if (entry && entry.components && !channelsOf(entry).includes("dev")) {
      blockers.push({ kind: "no-dev-channel", detail: `registry environments ${channelsOf(entry)} lack dev; add a dev environment first` });
    }
    nags.push(...problems.map((p) => ({ ...p, severity: "nag" })));
  } else if (env === "preview") {
    // standing approval in the manifest (oz dec 29 2026, tacitus
    // corner: "casu deploy tacitus should not require my approval"):
    // entry.deploy_standing_approval {envs, by, date, words} is the
    // recorded grant; per-deploy --approved still wins when passed.
    const standing = entry?.deploy_standing_approval;
    if (!approved && standing && (standing.envs || []).includes(env)) {
      approved = `standing approval (${standing.by} ${standing.date}: ${standing.words})`;
    }
    if (!approved) {
      blockers.push({ kind: "oz-approval-required", detail: "dev->preview promotion is oz-approved; pass --approved \"<oz words/date>\" or record deploy_standing_approval in the manifest" });
    }
    deadlineFlags.push(...problems.map((p) => ({ ...p, severity: "flag", deadline })));
  } else if (env === "prod") {
    for (const p of problems) {
      if (["failing-tests", "missing-tests", "missing-docs", "stale-docs", "missing-index", "backend-name-leak", "dns-canonical-nxdomain"].includes(p.kind) || p.kind.startsWith("embed-")) {
        blockers.push({ ...p, severity: "block", fix: `fix ${p.kind}, then casu deploy <project> prod again` });
      } else deadlineFlags.push({ ...p, severity: "flag", deadline });
    }
  } else {
    blockers.push({ kind: "unknown-env", detail: `env must be one of ${ENVS.join("|")}` });
  }
  return { env, blockers, nags, flags: deadlineFlags, approved: approved || null };
}

/** evaluate gates for a registry project (or --source fixture). */
export function evaluateDeploy(registry, project, env, opts = {}) {
  // addressing: project | project/component | project/component@env
  // | former entry name; explicit env arg wins over @env only when
  // they agree or env is unset
  const resolved = opts.entry ? null : resolveAddress(registry, project);
  const entry = opts.entry || resolved?.projectEntry;
  const comp = opts.comp || resolved?.comp || null;
  if (resolved?.environment && env && resolved.environment !== env) {
    return { project, env,
      error: `address ${project} names environment ${resolved.environment}, not ${env}` };
  }
  env = env || resolved?.environment || "preview";
  project = resolved?.project || project;
  if (!entry && !opts.source) {
    return { project, env, error: `unknown project ${project}; not in registry manifest` };
  }
  const sourceDir = opts.source || comp?.source_dir || entry.source_dir;
  const label = entry?.label || envOf(project, entry, "preview", comp)?.label || project;
  const flags = opts.flags ?? (entry
    ? flagProject(project, { ...entry, source_dir: sourceDir }, opts.flagOpts || {})
    : []);
  const tests = opts.tests ?? (opts.skipTests
    ? { ran: false, pass: 0, fail: 0, suites: [], skipped: true }
    : runTests(sourceDir, opts));
  const docs = opts.docs ?? docsState(sourceDir);
  const embed = opts.embed ?? evaluateEmbed({
    name: project, type: opts.type || (entry ? inferType(project, entry) : null),
    tier: opts.tier || (entry ? inferTier(project, entry) : null),
    sourceDir, entry: entry || {}, canonicalHost: entry && hostOf(project, entry, "prod", comp) });
  const gates = gateEvaluation({ env, entry, flags, tests, docs, embed, approved: opts.approved, now: opts.now });
  return {
    project, component: comp?.name || null,
    address: comp ? addressOf(project, comp.name, env) : project,
    env, label, host: hostFor(entry || {}, label, env, comp),
    url: `https://${hostFor(entry || {}, label, env, comp)}/`,
    source_dir: sourceDir, tests, docs, embed, ...gates,
    blocked: gates.blockers.length > 0,
  };
}

/** fetch text with timeout; null on any failure. */
async function fetchText(url, fetchImpl) {
  try {
    const r = await (fetchImpl || fetch)(url, { signal: AbortSignal.timeout(10000), headers: { "cache-control": "no-cache" } });
    return { status: r.status, text: await r.text() };
  } catch (e) { return { status: null, text: null, error: String(e.cause?.code || e.message || e) }; }
}

/**
 * rendered embed verification against the deployed surface:
 * fetch home, parse og/twitter/favicon/theme/manifest from
 * rendered html, fetch asset paths on the deployed origin
 * (canonical absolute urls map by pathname, so preview proves
 * assets before canonical carries them). labeled, never faked.
 */
export async function verifyRenderedEmbed(url, fetchImpl) {
  const home = await fetchText(url, fetchImpl);
  if (!home.text) return { ok: false, url, error: home.error || `status ${home.status}` };
  const md = parseEmbedMetadata(home.text);
  const problems = [];
  for (const k of ["og:title", "og:description", "og:image", "og:image:alt",
                   "twitter:card", "twitter:image", "theme-color", "description"]) {
    if (!md.meta[k]) problems.push(`rendered missing ${k}`);
  }
  if (!md.links.icon) problems.push("rendered missing favicon");
  const assets = {};
  const check = async (label, ref) => {
    if (!ref) return;
    let target;
    try { target = new URL(new URL(ref, url).pathname, url).href; }
    catch { problems.push(`rendered ${label} unparseable: ${ref}`); return; }
    const r = await fetchText(target, fetchImpl);
    assets[label] = { url: target, status: r.status };
    if (r.status !== 200) problems.push(`rendered ${label} asset ${target} status ${r.status}`);
  };
  await check("og:image", md.meta["og:image"]);
  await check("favicon", md.links.icon);
  await check("manifest", md.links.manifest);
  return { ok: problems.length === 0, url, status: home.status,
    title: md.title, og_image: md.meta["og:image"] || null, assets, problems };
}

/** box-local token/health proof when public dns is not there yet
 * (dev before *.dev wildcard): ssh to the manifest spec host,
 * curl 127.0.0.1:<unit port>. labeled local, never public. */
export function localVerify(entry, env, opts = {}) {
  const spec = entry && envOf(entry.label || "", entry, env)?.service;
  const execStart = spec?.unit?.exec_start || [];
  const port = execStart[execStart.indexOf("--port") + 1];
  if (!spec?.ssh_host || !port) return { attempted: false, reason: "no service spec ssh_host/port in manifest" };
  const run = opts.spawn || ((cmd, args) =>
    spawnSync(cmd, args, { encoding: "utf8", timeout: 30000 }));
  const sshArgs = [...(spec.ssh_options || ["-o", "ProxyCommand=none"]),
    // durable known_hosts pin (ssh module): /root/.ssh evaporates on
    // vm replacement; without this, host-key verify fails there.
    "-o", `UserKnownHostsFile=${KNOWN_HOSTS_FILE}`,
    "-o", "StrictHostKeyChecking=accept-new",
    ...(spec.ssh_key ? ["-i", expandHome(spec.ssh_key)] : []),
    spec.ssh_host,
    `curl -s -m 8 http://127.0.0.1:${port}/.deploy-token; echo ---; curl -s -m 8 http://127.0.0.1:${port}/healthz`];
  const r = run("ssh", sshArgs);
  const [tokenText, healthText] = String(r.stdout || "").split("\n---\n");
  let health = null;
  try { health = JSON.parse(healthText || ""); } catch { /* labeled below */ }
  return {
    attempted: true, scope: "box-local", ssh_host: spec.ssh_host, port: Number(port),
    token_observed: /token=(\S+)/.exec(tokenText || "")?.[1] || null,
    health, health_ok: health?.ok === true,
  };
}

/**
 * deploy through the driver after casu gates. prod never deploys
 * in stage1: blocked, or ready-with-flip-withheld. dev/preview
 * route to driver --channel dev|preview, then token/health are
 * verified public, falling back to labeled box-local proof when
 * public dns/cert is owed. audit appended either way.
 */
export async function deployProject(registry, project, env, opts = {}) {
  const evaluation = evaluateDeploy(registry, project, env, opts);
  if (evaluation.error) return { ok: false, ...evaluation };
  const audit = (rec) => opts.noAudit || opts.dryRun ? null
    : appendAudit({ verb: "deploy", project, env, host: evaluation.host, ...rec }, opts.auditLog);
  if (env === "prod") {
    // dns before flip (oz 2026-12-22): a canonical host with no
    // record blocks here, exact record named, instead of failing
    // later at token verify. DoH unreachable = named unchecked
    // flag, not a blocker and not claimed ok.
    const dns = opts.skipDns ? { host: evaluation.host, status: "skipped",
        detail: "dns check skipped by caller (--skip-dns); record existence not claimed" }
      : await canonicalDnsGate(evaluation.host,
          { projects: registry.projects, observe: opts.dnsObserve });
    if (dns.blocker && !evaluation.blockers.some((b) => b.kind === dns.blocker.kind))
      evaluation.blockers.push({ ...dns.blocker, severity: "block",
        fix: `create record ${dns.required.name} A ${dns.required.value} ttl ${dns.required.ttl} in ${dns.required.zone}, verify resolution, then casu deploy ${project} prod again` });
    if (dns.status === "unchecked" || dns.status === "skipped")
      evaluation.flags.push({ kind: "dns-unchecked", detail: dns.detail, severity: "flag" });
    if (dns.status === "intentional-no-record")
      evaluation.flags.push({ kind: "dns-intentional-no-record", detail: dns.detail, severity: "flag" });
    evaluation.blocked = evaluation.blockers.length > 0;
    const result = {
      ok: false, deployed: false, ...evaluation, dns,
      canonical_flip: "withheld here: prod verb is gate evaluation; flip via casu canonical criterion (flip_ready) + porkbun dns + driver service channel + switch flip prod, auth gating private/actions",
      verdict: evaluation.blocked ? "prod blocked" : "prod gates clear, flip via casu canonical criterion",
    };
    audit({ blocked: evaluation.blocked, blockers: evaluation.blockers.map((b) => b.kind),
      tests: evaluation.tests, verdict: result.verdict });
    return result;
  }
  if (evaluation.blocked) {
    audit({ blocked: true, blockers: evaluation.blockers.map((b) => b.kind), tests: evaluation.tests });
    return { ok: false, deployed: false, ...evaluation, verdict: `${env} blocked by casu gates` };
  }
  if (opts.dryRun) {
    return { ok: true, deployed: false, dry_run: true, ...evaluation,
      driver: `driver/deploy.py ${evaluation.address} --channel ${env}` };
  }
  const what = opts.what || `casu deploy ${project} ${env} (stage1 route proof)`;
  const verified = opts.verified ||
    `casu gates: tests ${evaluation.tests.pass} pass/${evaluation.tests.fail} fail counts read, ` +
    `docs index=${evaluation.docs.index} stale=${evaluation.docs.stale}, ` +
    `embed applicable=${evaluation.embed.applicable} problems=${evaluation.embed.problems.length}, ` +
    `nags=${evaluation.nags.length} flags=${evaluation.flags.length}` +
    (evaluation.approved ? `, oz approval: ${evaluation.approved}` : "");
  const driverArgs = [evaluation.address, "--channel", env,
    "--what", what,
    "--why-prod", opts.why || `${env} route through casu deploy module; canonical not touched`,
    "--verified", verified,
    "--requester", opts.requester || "casu-deploy",
    // --source must reach the driver: gates evaluated the
    // override while the driver shipped the registry tree,
    // rolling live channels back (corebump 2027-01-01)
    ...(opts.source ? ["--source", opts.source] : []),
    ...(opts.allowStale ? ["--allow-stale"] : []),
    ...(opts.forceTarget ? ["--force-target"] : [])];
  const run = opts.spawn || ((cmd, args) =>
    spawnSync(cmd, args, { encoding: "utf8", timeout: 300000 }));
  const proc = run("python3", [opts.driver || DRIVER, ...driverArgs]);
  let driver = null;
  try { driver = JSON.parse(proc.stdout || ""); } catch { /* surfaced below */ }
  const entry = opts.entry || registry.projects[evaluation.project];
  const publicToken = await fetchText(`${evaluation.url}.deploy-token`, opts.fetchImpl);
  const publicHealth = await fetchText(`${evaluation.url}healthz`, opts.fetchImpl);
  const publicTokenObserved = /token=(\S+)/.exec(publicToken.text || "")?.[1] || null;
  let health = null;
  try { health = JSON.parse(publicHealth.text || ""); } catch { /* null */ }
  const verification = {
    public: {
      token_observed: publicTokenObserved,
      token_matches_driver: !!driver?.deploy_token && publicTokenObserved === driver.deploy_token,
      health_status: publicHealth.status, health_ok: health?.ok === true, health,
      error: publicToken.error || null,
    },
  };
  if (!verification.public.token_matches_driver) {
    verification.local = opts.localVerify
      ? opts.localVerify(entry, env)
      : localVerify(entry, env, opts);
    verification.owed = verification.local?.token_observed === driver?.deploy_token
      ? [`public ${evaluation.host} dns/cert owed (porkbun *.dev wildcard); token+health proven box-local only`]
      : [`token not observed public or box-local at ${evaluation.host}`];
  }
  if (evaluation.embed.applicable) {
    verification.embed_rendered = await verifyRenderedEmbed(evaluation.url, opts.fetchImpl);
    if (!verification.embed_rendered.ok) {
      verification.owed = [...(verification.owed || []),
        `rendered embed verification failed: ${(verification.embed_rendered.problems || [verification.embed_rendered.error]).join("; ")}`];
    }
  }
  const tokenProven = verification.public.token_matches_driver ||
    verification.local?.token_observed === driver?.deploy_token;
  const healthProven = verification.public.health_ok || verification.local?.health_ok === true;
  const result = {
    ok: !!driver?.deployed && tokenProven && healthProven,
    deployed: !!driver?.deployed, ...evaluation,
    driver_exit: proc.status,
    driver: driver && {
      ok: driver.ok, channel: driver.channel, environment: driver.environment,
      deploy_token: driver.deploy_token, token_verified: driver.token_verified,
      verified_live: driver.verified_live, deployment_url: driver.deployment_url,
      request_id: driver.request_id, decision: driver.decision,
      charge: driver.charge, warnings: driver.warnings, error: driver.error || null,
    },
    driver_stderr_tail: driver ? undefined : String(proc.stderr || "").slice(-500),
    verification,
    rollback: `casu deploy rollback ${evaluation.address} ${env} (redeploy previous known-good through driver, autonomous ${env})`,
    verdict: driver?.deployed
      ? (verification.public.token_matches_driver
        ? `${env} deployed, token observed live public`
        : `${env} deployed, token proven box-local, public dns owed`)
      : `${env} driver deploy failed`,
  };
  audit({ blocked: false, deployed: result.deployed, ok: result.ok,
    deploy_token: driver?.deploy_token || null,
    public_token_verified: verification.public.token_matches_driver,
    local_token_verified: verification.local?.token_observed === driver?.deploy_token || false,
    health_ok: healthProven, tests: evaluation.tests,
    nags: evaluation.nags.map((n) => n.kind),
    flags: evaluation.flags.map((f) => f.kind),
    approved: evaluation.approved || opts.approved || null, verdict: result.verdict });
  // ntfy producer (oz 2027-01-01): landed/failed, quiet prio.
  if (!opts.dryRun && opts.notify !== false)
    import("./notify.js").then(({ publishQuiet }) =>
      publishQuiet("deploy",
        `${project} ${env} ${result.deployed ? "deployed" : "deploy failed"}`,
        { priority: result.deployed ? 2 : 4 })).catch(() => {});
  return result;
}

/**
 * rollback proof: record current live token, redeploy previous
 * known-good source through the driver (new token minted),
 * verify token changed + health. autonomous dev/preview per
 * spec; prod rollback is verification-failure only, not stage1.
 */
export async function rollbackProject(registry, project, env = "preview", opts = {}) {
  const resolved = opts.entry ? null : resolveAddress(registry, project);
  if (resolved?.environment) env = resolved.environment;
  if (env === "prod") {
    return { ok: false, project, env, error: "prod rollback: verification-failure only; canonical rollback = service redeploy previous bundle or caddy/dns revert + switch preview (workpath canonical-flip)" };
  }
  const entry = opts.entry || resolved?.projectEntry;
  const comp = opts.comp || resolved?.comp || null;
  const label = entry?.label || envOf(resolved?.project || project, entry, "preview", comp)?.label || project;
  const host = hostFor(entry || {}, label, env, comp);
  const before = await fetchText(`https://${host}/.deploy-token`, opts.fetchImpl);
  const previousToken = /token=(\S+)/.exec(before.text || "")?.[1] || null;
  const result = await deployProject(registry, project, env, {
    ...opts, approved: opts.approved || `rollback autonomous ${env} (spec rollback declared)`,
    what: opts.what || `casu rollback ${project} ${env}: redeploy previous known-good`,
    why: `rollback proof ${env}; previous token ${previousToken || "unobserved"}`,
  });
  const out = {
    ...result, rollback_of_token: previousToken,
    token_changed: !!previousToken && !!result.driver?.deploy_token &&
      previousToken !== result.driver.deploy_token,
    verdict: result.ok ? `rollback ${env} redeployed, token ${previousToken} -> ${result.driver.deploy_token}` : result.verdict,
  };
  if (!opts.noAudit) {
    appendAudit({ verb: "deploy-rollback", project, env, host,
      previous_token: previousToken, deploy_token: result.driver?.deploy_token || null,
      token_changed: out.token_changed, ok: result.ok }, opts.auditLog);
  }
  return out;
}
