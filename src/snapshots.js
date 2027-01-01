/**
 * snapshots: periodic git-side exports closing tabula-rasa gaps
 * g3 (dns zone), g5 (caddy snapshots), g6 (switch positions).
 * `casu snapshot [dns|caddy|switches|all]` writes snapshots/ in
 * this repo: dns.json, caddy-cloudzy.Caddyfile, caddy-ec2.Caddyfile,
 * switches.json. kb snapshots.
 *
 * honesty rules:
 * - dns is DERIVED from the deploy-budget registry + known
 *   infra/wildcard records, annotated with live DoH observation.
 *   porkbun holds zone truth; no porkbun api credential route
 *   exists in docs/env names (checked 2026-12-20), so
 *   non-derivable records (txt/mx/ns/caa/srv, non-registry names,
 *   exact a-vs-cname form, ttls) are a named residual in the
 *   snapshot itself, never silently absent.
 * - caddy is fetched live over casu ssh (explicit key +
 *   durable known_hosts, src/ssh.js), secret-looking values
 *   scrubbed, imports followed. fetch failure = fail loud,
 *   write NOTHING (previous snapshot keeps its old header date,
 *   never re-stamped as fresh).
 * - switches are read through deploy-budget driver/switch.py
 *   status (token stays inside that script; casu never reads
 *   it), positions only. api unreachable = derived defaults
 *   labeled derived + named residual, never claimed live.
 * - write-if-changed: generated_at/fetched header lines are
 *   excluded from the change comparison, so an hourly cron run
 *   with no real change produces no git diff. generated_at in a
 *   file means "content last changed", checked_at is reported
 *   by the run, not stored.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { resolveHost, sshArgs } from "./ssh.js";
import { envOf, hostOf, projectEnvironments, specsOf } from "./registry.js";

export const SNAPSHOT_DIR = join(resolve(dirname(new URL(import.meta.url).pathname), ".."), "snapshots");
export const ZONE = "casuconsulto.click";
/** box ips, provenance: cloudzy docs/spec.md stage5 finish
 * (infra/*.dev a 172.86.85.253 ttl600, porkbun 2026-12-19);
 * ec2 registry service ssh_host ubuntu@54.204.96.124. */
export const BOX_IPS = { cloudzy: "172.86.85.253", ec2: "54.204.96.124" };

const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");

/** write only when content changed ignoring volatile stamp lines.
 * returns {file, changed}. */
export function writeIfChanged(file, content, volatile = []) {
  mkdirSync(dirname(file), { recursive: true });
  const norm = (s) => volatile.reduce((acc, re) => acc.replace(re, ""), s);
  if (existsSync(file) && norm(readFileSync(file, "utf8")) === norm(content))
    return { file, changed: false };
  writeFileSync(file, content);
  return { file, changed: true };
}
const JSON_VOLATILE = [/^\s*"generated_at":.*\n/m];
const CADDY_VOLATILE = [/^# casu snapshot .*$/m];

/* ---------------- dns (g3) ---------------- */

/** known infra/wildcard records: name -> box, with provenance.
 * source: docs/tabula-rasa.md stage 4 + docs/spec.md stage5. */
export const KNOWN_DNS = [
  { name: "api.casuconsulto.click", box: "ec2", provenance: "tabula stage4: api -> ec2 box" },
  { name: "cloud.casuconsulto.click", box: "cloudzy", provenance: "tabula stage4: cloud -> cloudzy box" },
  { name: "preview.casuconsulto.click", box: "ec2", provenance: "wave1 2026-12-31: preview -> ec2" },
  { name: "*.preview.casuconsulto.click", box: "ec2", wildcard: true, provenance: "wave4 final 2026-12-31: preview wildcard -> ec2, explicit labels carry certs" },
  { name: "*.dev.casuconsulto.click", box: "ec2", wildcard: true, provenance: "wave4 final 2026-12-31: *.dev -> ec2" },
  { name: "infra.casuconsulto.click", box: "ec2", provenance: "wave1 2026-12-31: infra -> ec2" },
  { name: "*.toys.casuconsulto.click", box: "ec2", wildcard: true, provenance: "wave4 final 2026-12-31: *.toys -> ec2 toys-host on_demand" },
  { name: "toys.casuconsulto.click", box: "ec2", provenance: "wave4 final 2026-12-31: toys -> ec2" },
];

export const DNS_RESIDUAL = "non-derivable from registry: txt (spf/dkim/dmarc/verification), mx, ns/soa, caa, srv records; records for names with no registry property; exact a-vs-cname form and ttls of derived records. porkbun holds zone truth; no porkbun api credential route in docs/env names (checked 2026-12-20) — closing this needs a porkbun api key route or a saved-login browser zone export, then diff against this derived snapshot.";

/** web component kinds: prod subdomain record expected from
 * onboarding (oz 2027-01-01 per-property prod record,
 * placeholder until promotion). non-web (cli/library/backend/
 * worker/bot) get no record. kind absent = legacy web. */
export const WEB_KINDS = new Set(["frontend", "service", "shell"]);
export const isWebComponent = (comp) =>
  !comp?.kind || WEB_KINDS.has(comp.kind);

/** box a canonical host is expected to resolve to, from the
 * manifest service ssh_host; no service = cloudzy canonical
 * shell/static default (tabula stage4), labeled as such. */
function canonicalBox(name, p, prodEnv = null) {
  const placementHost = (prodEnv || envOf(name, p, "prod"))?.placement?.host;
  if (placementHost && BOX_IPS[placementHost])
    return { box: placementHost, how: `registry v2 prod placement host ${placementHost}` };
  const ssh = specsOf(name, p).map(({ spec }) => spec.ssh_host || "").join(" ");
  if (ssh.includes("54.204.96.124")) return { box: "ec2", how: "manifest service ssh_host is ec2" };
  if (ssh.includes("cloud.casuconsulto.click")) return { box: "cloudzy", how: "manifest service ssh_host is cloudzy" };
  return { box: "ec2", how: "no service ssh_host; ec2 canonical default post cloudzy migration final 2026-12-31, per-record form unverified" };
}

/** derive the dns snapshot from registry projects. pure.
 * preview/dev hosts are listed as wildcard-covered, not records.
 * a project may declare dns_intentional_no_record: "<reason>"
 * (oz 2026-12-30: noctis-remix flip-gated, wanderlust private) —
 * its canonical_host is then deliberately recordless: excluded
 * from expected records, listed in intentional_no_record with
 * the reason, never flagged NXDOMAIN/missing. removing the
 * declaration restores the expectation (and the flag) at once. */
export function deriveDns(projects) {
  const records = new Map();
  const add = (r) => { if (!records.has(r.name)) records.set(r.name, r); };
  for (const k of KNOWN_DNS)
    add({ name: k.name, type_derived: "A", target: BOX_IPS[k.box], box: k.box,
      ...(k.wildcard ? { wildcard: true } : {}), provenance: k.provenance });
  const covered = [];
  const intentional_no_record = [];
  const missing_prod_host = [];
  for (const [name, p] of Object.entries(projects)) {
    for (const comp of p.components || []) {
      if (!isWebComponent(comp)) continue;
      const prod = comp.environments?.prod;
      const canonical = prod?.host;
      if (!canonical) {
        // web property without prod host = onboarding debt
        // (oz 2027-01-01): record + placeholder from birth.
        if (!prod?.dns_intentional_no_record)
          missing_prod_host.push({ project: name,
            component: comp.name, kind: comp.kind || null,
            provenance: `registry ${name}/${comp.name} kind ` +
              `${comp.kind || "legacy"} has no prod host` });
        continue;
      }
      if (prod.dns_intentional_no_record) {
        intentional_no_record.push({ name: canonical, project: name,
          reason: String(prod.dns_intentional_no_record),
          provenance: `registry prod dns_intentional_no_record of ${name}` });
      } else {
        const { box, how } = canonicalBox(name, p, prod);
        const prev = records.get(canonical);
        if (prev) prev.provenance += `; also registry prod host of ${name}/${comp.name}`;
        else add({ name: canonical, type_derived: "A", target: BOX_IPS[box], box,
          provenance: `registry prod host of ${name}/${comp.name}; ${how}` });
      }
    }
    for (const { id, environment, env } of projectEnvironments(name, p)) {
      if (!env.host || environment === "prod") continue;
      covered.push({ name: env.host,
        covered_by: `*.${environment}.casuconsulto.click`,
        provenance: `registry ${id} host` });
    }
  }
  return { records: [...records.values()].sort((a, b) => a.name.localeCompare(b.name)),
    covered: covered.sort((a, b) => a.name.localeCompare(b.name)),
    intentional_no_record: intentional_no_record
      .sort((a, b) => a.name.localeCompare(b.name)),
    missing_prod_host: missing_prod_host
      .sort((a, b) => a.project.localeCompare(b.project)) };
}

/** live observation via cloudflare DoH (canonical.js precedent;
 * vm egress resolver has lied about dev hosts). returns
 * {a:[ips], cname:[names]} or null on any failure. ttl excluded
 * on purpose: countdown noise would churn the snapshot. */
export async function dohObserve(name, fetchFn = fetch,
    { timeoutMs = 6000, attempts = 2 } = {}) {
  const query = async (type) => {
    const r = await fetchFn(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
      { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`doh ${r.status}`);
    return (await r.json()).Answer || [];
  };
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      // one A query: the answer carries any CNAME chain (type 5)
      // plus A records. two parallel queries per host throttled
      // hard through vm egress at doctor scale (2026-12-22:
      // 112 hosts x2 = all unchecked; A-only conc8 = ~4s/48).
      const answer = await query("A");
      return { a: answer.filter((x) => x.type === 1).map((x) => x.data).sort(),
        cname: answer.filter((x) => x.type === 5).map((x) => x.data.replace(/\.$/, "")).sort() };
    } catch { if (attempt === attempts - 1) return null; }
  }
}

/** annotate records with observed resolution (bounded concurrency).
 * wildcards observed via a probe label. mismatches named, not hidden. */
export async function observeDns(records, { fetchFn = fetch, concurrency = 4 } = {}) {
  const queue = [...records];
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      const probe = r.wildcard ? r.name.replace("*", "casu-snapshot-probe") : r.name;
      r.observed = await dohObserve(probe, fetchFn);
      if (r.wildcard && r.observed) r.observed_via = probe;
      r.observed_matches_derived = r.observed
        ? r.observed.a.includes(r.target) : null;
    }
  });
  await Promise.all(workers);
  return records;
}

export async function snapshotDns({ registry, outDir = SNAPSHOT_DIR,
    resolve = true, fetchFn = fetch } = {}) {
  const { records, covered, intentional_no_record } = deriveDns(registry.projects);
  if (resolve) await observeDns(records, { fetchFn });
  const mismatches = records.filter((r) => r.observed_matches_derived === false)
    .map((r) => r.name);
  const unobserved = records.filter((r) => resolve && !r.observed).map((r) => r.name);
  const payload = {
    kind: "casu-snapshot-dns", gap: "g3", zone: ZONE,
    generated_at: nowIso(),
    source: "derived from deploy-budget registry.json canonical/preview/dev hosts + known infra/wildcard records (docs/tabula-rasa.md stage4); observed = cloudflare DoH at snapshot time, annotation only",
    registry: registry.path, manifest_version: registry.meta?.manifest_version ?? null,
    residual: DNS_RESIDUAL,
    counts: { records: records.length, wildcard_covered: covered.length,
      intentional_no_record: intentional_no_record.length,
      observed_mismatch: mismatches.length, unobserved: unobserved.length },
    observed_mismatches: mismatches, unobserved,
    records, wildcard_covered: covered, intentional_no_record,
  };
  const { file, changed } = writeIfChanged(join(outDir, "dns.json"),
    JSON.stringify(payload, null, 2) + "\n", JSON_VOLATILE);
  return { ok: true, file, changed, counts: payload.counts,
    observed_mismatches: mismatches, residual: "non-derivable records need porkbun api/browser (see dns.json residual)" };
}

/* ---------------- caddy (g5) ---------------- */

export const CADDY_HOSTS = ["cloudzy", "ec2"];
export const CADDY_PATH = "/etc/caddy/Caddyfile";

/** scrub secret-looking values from caddyfile text. returns
 * {text, redactions}. directive names/usernames stay (restore
 * needs shape), values go. */
export function scrubCaddy(text) {
  let redactions = 0;
  // comment lines are prose, not config: never scrub them
  // (first live run mangled "# bearer-token auth in the service").
  const lines = text.split("\n");
  const scrubbedLines = lines.map((line) => {
    if (/^\s*#/.test(line)) return line;
    return scrubLine(line, (n) => { redactions += n; });
  });
  return { text: scrubbedLines.join("\n"), redactions };
}

function scrubLine(text, addRedactions) {
  let redactions = 0, out = text;
  const redact = (s, re, fn) => s.replace(re, (...m) => {
    const r = fn(...m); if (r !== m[0]) redactions++; return r; });
  // basic_auth <user> <hash>
  out = redact(out, /^(\s*basic_auth\s+\S+)\s+\S+/gm, (m, head) => `${head} <redacted:casu-snapshot>`);
  // bcrypt / argon2 hashes anywhere
  out = redact(out, /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/g, () => "<redacted:casu-snapshot>");
  out = redact(out, /\$argon2\w*\$[^\s"']+/g, () => "<redacted:casu-snapshot>");
  // authorization bearer/basic values
  out = redact(out, /(\bauthorization\b["']?\s*[:=]?\s*["']?(?:bearer|basic)\s+)\S+/gi,
    (m, head) => `${head}<redacted:casu-snapshot>`);
  // secret-named assignments: key = value | key value | "key": "value"
  out = redact(out,
    /(\b[\w-]*(?:token|password|passwd|secret|api[_-]?key|passcode|private[_-]?key|credential)[\w-]*\b["']?\s*(?:[:=]\s*|\s+)["']?)([^\s"']+)/gi,
    (m, head, val) => /^(<redacted|env\.|\{)/.test(val) ? m : `${head}<redacted:casu-snapshot>`);
  // jwt-shaped strings
  out = redact(out, /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    () => "<redacted:casu-snapshot>");
  addRedactions(redactions);
  return out;
}

/** import directives in a caddyfile: paths as written. */
export function caddyImports(text) {
  return [...text.matchAll(/^\s*import\s+(\S+)/gm)].map((m) => m[1]);
}

/** fetch one remote file over casu ssh. throws on any failure —
 * caller must fail loud, never fall back to stale. */
export function fetchRemoteFile(hostName, path, { run = spawnSync } = {}) {
  const host = resolveHost(hostName);
  if (!host) throw new Error(`unknown host ${hostName}`);
  const cmd = `cat ${path} 2>/dev/null || sudo -n cat ${path}`;
  const r = run("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15",
    ...sshArgs(host, [cmd])], { encoding: "utf8", timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
  if (r.error) throw new Error(`ssh ${hostName} ${path}: ${r.error.message}`);
  if (r.status !== 0 || !r.stdout)
    throw new Error(`ssh ${hostName} cat ${path} failed (exit ${r.status}): ${(r.stderr || "").trim().slice(0, 300)}`);
  return r.stdout;
}

/** fetch + scrub one host's caddyfile (imports followed, appended
 * as marked sections). throws on failure. */
export function fetchCaddy(hostName, { run = spawnSync } = {}) {
  const host = resolveHost(hostName);
  const main = fetchRemoteFile(hostName, CADDY_PATH, { run });
  const sections = [{ path: CADDY_PATH, text: main }];
  for (const imp of caddyImports(main)) {
    const path = imp.startsWith("/") ? imp : join(dirname(CADDY_PATH), imp);
    sections.push({ path, text: fetchRemoteFile(hostName, path, { run }) });
  }
  let redactions = 0;
  const body = sections.map((s) => {
    const scrubbed = scrubCaddy(s.text);
    redactions += scrubbed.redactions;
    return sections.length > 1
      ? `# ----- ${s.path} -----\n${scrubbed.text.replace(/\n?$/, "\n")}`
      : scrubbed.text.replace(/\n?$/, "\n");
  }).join("\n");
  const header = `# casu snapshot caddy-${hostName} fetched ${nowIso()} source ${host.user}@${host.hostname}:${CADDY_PATH} via casu ssh explicit key (src/ssh.js); redactions=${redactions}; do not edit — refresh: casu snapshot caddy; cert/acme state not in this file (g5 residual: acme account/email undocumented, certs reissue once dns + site blocks exist)\n`;
  return { host: hostName, content: header + body, redactions,
    imports: sections.slice(1).map((s) => s.path),
    lines: body.split("\n").length };
}

/** fetch BOTH hosts first; write only if both succeeded. */
export function snapshotCaddy({ outDir = SNAPSHOT_DIR, run = spawnSync } = {}) {
  const fetched = CADDY_HOSTS.map((h) => fetchCaddy(h, { run }));
  return { ok: true, hosts: fetched.map((f) => {
    const { file, changed } = writeIfChanged(
      join(outDir, `caddy-${f.host}.Caddyfile`), f.content, CADDY_VOLATILE);
    return { host: f.host, file, changed, redactions: f.redactions,
      imports: f.imports, lines: f.lines };
  }) };
}

/* ---------------- switches (g6) ---------------- */

export const SWITCH_CLI = join(homedir(), "workspace/deploy-budget/driver/switch.py");

/** live positions via switch.py status (token never leaves that
 * script). positions only: slug/mode/updated_at; reason/by dropped.
 * throws on unreachable/auth/parse failure. */
export function fetchSwitches({ run = spawnSync, cli = SWITCH_CLI } = {}) {
  const r = run("python3", [cli, "status"],
    { encoding: "utf8", timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
  if (r.error) throw new Error(`switch.py: ${r.error.message}`);
  let body;
  try { body = JSON.parse(r.stdout); } catch {
    throw new Error(`switch.py status unparseable (exit ${r.status}): ${(r.stderr || r.stdout || "").trim().slice(0, 300)}`);
  }
  if (r.status !== 0 || !Array.isArray(body.switches))
    throw new Error(`switch.py status failed (exit ${r.status}): ${JSON.stringify(body).slice(0, 300)}`);
  return { switches: body.switches.map((s) => ({ slug: s.slug, mode: s.mode,
      updated_at: s.updated_at ?? null }))
      .sort((a, b) => a.slug.localeCompare(b.slug)),
    ssr_projects: [...(body.ssr_projects || [])].sort() };
}

/** derived defaults when the ledger api is inaccessible: every
 * registry switch_slug with a canonical host assumed prod
 * (fail-open prod, docs/toggle.md), labeled derived. */
export function deriveSwitches(projects) {
  const switches = [], ssr = [];
  for (const [name, p] of Object.entries(projects)) {
    if (!p.switch_slug) continue;
    ssr.push(p.switch_slug);
    const canonical = hostOf(name, p, "prod");
    switches.push({ slug: p.switch_slug,
      mode: canonical ? "prod" : "preview", updated_at: null,
      derived_from: `registry ${name} switch_slug${canonical ? " + prod host" : ", no prod host"}` });
  }
  return { switches: switches.sort((a, b) => a.slug.localeCompare(b.slug)),
    ssr_projects: ssr.sort() };
}

export function snapshotSwitches({ registry, outDir = SNAPSHOT_DIR,
    run = spawnSync, cli = SWITCH_CLI } = {}) {
  let live = true, residual = null, data;
  try { data = fetchSwitches({ run, cli }); }
  catch (e) {
    live = false;
    data = deriveSwitches(registry.projects);
    residual = `switch ledger api inaccessible (${String(e.message || e).slice(0, 200)}); positions below are DERIVED defaults from registry switch_slugs, not live ledger state — re-run casu snapshot switches when api.casuconsulto.click/budget is reachable`;
  }
  const payload = {
    kind: "casu-snapshot-switches", gap: "g6",
    generated_at: nowIso(), live,
    source: live
      ? "deploy-budget driver/switch.py status -> GET api.casuconsulto.click/budget/switch (bearer inside switch.py, never read by casu); positions only, flip reasons/by omitted"
      : "derived from deploy-budget registry.json switch_slug fields; NOT live ledger state",
    ...(residual ? { residual } : {}),
    counts: { switches: data.switches.length,
      prod: data.switches.filter((s) => s.mode === "prod").length,
      preview: data.switches.filter((s) => s.mode === "preview").length },
    switches: data.switches, ssr_projects: data.ssr_projects,
  };
  const { file, changed } = writeIfChanged(join(outDir, "switches.json"),
    JSON.stringify(payload, null, 2) + "\n", JSON_VOLATILE);
  return { ok: true, file, changed, live, counts: payload.counts,
    ...(residual ? { residual } : {}) };
}

/* ---------------- cli-facing orchestration ---------------- */

export async function snapshotAll({ which = "all", registry, outDir = SNAPSHOT_DIR,
    resolve = true, fetchFn = fetch, run = spawnSync } = {}) {
  const parts = which === "all" ? ["dns", "caddy", "switches"] : [which];
  const result = { ok: true, checked_at: nowIso(), out_dir: outDir, parts: {} };
  for (const part of parts) {
    try {
      result.parts[part] = part === "dns"
        ? await snapshotDns({ registry, outDir, resolve, fetchFn })
        : part === "caddy" ? snapshotCaddy({ outDir, run })
        : snapshotSwitches({ registry, outDir, run });
    } catch (e) {
      // fail loud per part: error named, nothing stale written for
      // that part (caddy writes only after both hosts fetched),
      // other parts still land, overall ok=false -> exit 1.
      result.ok = false;
      result.parts[part] = { ok: false, error: String(e.message || e) };
    }
  }
  return result;
}

export function formatSnapshot(result) {
  const lines = [`casu snapshot: ok=${result.ok} checked_at=${result.checked_at} out=${result.out_dir}`];
  for (const [part, r] of Object.entries(result.parts)) {
    if (!r.ok) { lines.push(`  ▲ ${part}: FAILED — ${r.error} (nothing written for this part; previous snapshot, if any, keeps its old date)`); continue; }
    if (part === "dns") lines.push(`  ● dns: ${r.counts.records} records, ${r.counts.wildcard_covered} wildcard-covered, mismatch=${r.counts.observed_mismatch} unobserved=${r.counts.unobserved} changed=${r.changed} -> ${r.file}`);
    else if (part === "caddy") for (const h of r.hosts)
      lines.push(`  ● caddy-${h.host}: ${h.lines} lines, redactions=${h.redactions}, imports=${h.imports.length} changed=${h.changed} -> ${h.file}`);
    else lines.push(`  ● switches: ${r.counts.switches} positions (prod=${r.counts.prod} preview=${r.counts.preview}) live=${r.live} changed=${r.changed} -> ${r.file}`);
    if (r.residual) lines.push(`    residual: ${r.residual}`);
  }
  return lines.join("\n");
}
