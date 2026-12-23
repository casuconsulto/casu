/**
 * live registry/doctor source (oz 2026-12-20 item 2).
 * doctor facts are vm-local (source dirs, git, gh), so vm casu
 * computes status+doctor, publishes over ssh to server casu on both
 * hosts, and the panel fetches /registry-doctor.json at request time.
 * generated_at + age labeled everywhere; stale after 2h; build
 * snapshot is fallback only, labeled stale/unavailable.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { doctor, doctorWithDns, loadRegistry, status } from "./casu.js";
import { dnsReport, dnsSummarySync, loadProvider } from "./dns.js";
import { HOSTS } from "./migration.js";
import { HATCH_SSH_DIR, KEYS, KNOWN_HOSTS_FILE, scpArgs } from "./ssh.js";

export const REGISTRY_DOCTOR_STALE_S = 2 * 3600;
/** identity paths pinned to /home/hatch/.ssh (ssh module registry),
 * never homedir()/$HOME for ssh material: /root/.ssh does not survive
 * vm replacement (2026-12-20 lane D). */
export const PUBLISH_TARGETS = [
  { label: "cloudzy", host: "tacitus@cloud.casuconsulto.click",
    identityFile: KEYS.ozmos343, proxyCommand: "none", port: 22,
    dir: "/srv/projects/casu-host" },
  { label: "ec2", host: "ubuntu@54.204.96.124",
    identityFile: join(HATCH_SSH_DIR, "bouncer-aws.pem"), port: 22,
    dir: "/home/ubuntu/casu" },
  { label: "ec2-preview", host: "ubuntu@54.204.96.124",
    identityFile: join(HATCH_SSH_DIR, "bouncer-aws.pem"), port: 22,
    dir: "/home/ubuntu/casu-preview" },
];

/** vm-computed registry/doctor payload. pure over registry object
 * when doc/dns precomputed; defaults sync doctor + dns summary
 * (unprovisioned named, resolution labeled unchecked). publish
 * path passes doctorWithDns + dnsReport so panel data carries
 * NXDOMAIN/missing/conflict by name (oz 2026-12-22). */
export function registryDoctorPayload(registry, { doc = null, dns = null } = {}) {
  doc = doc || doctor(registry);
  dns = dns || dnsSummarySync({ projects: registry.projects });
  const gitDiscordKinds = ["not-in-git", "git-no-remote", "git-unpushed",
    "git-remote-mismatch", "discord-git-logging-unverified", "discord-git-logging-missing"];
  return {
    generated_at: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    source: "vm casu publish-doctor (hourly maintenance cron); server casu serves, panel fetches at request time",
    stale_after_seconds: REGISTRY_DOCTOR_STALE_S,
    registry: { path: registry.path, manifest_version: registry.meta.manifest_version || null },
    status: status(registry),
    doctor: doc,
    dns,
    gitDiscord: doc.ledger.filter((l) => gitDiscordKinds.includes(l.kind)),
  };
}

/** publish payload to both hosts over ssh/scp, then verify fetch-back
 * generated_at matches on cloudzy + ec2. no public write surface. */
export async function publishDoctor({ registry = loadRegistry(), targets = PUBLISH_TARGETS,
    runner = execFileSync, fetchFn = fetch, knownHostsFile = KNOWN_HOSTS_FILE,
    cacheDir = join(homedir(), ".cache/casu"), dnsObserve, dnsProvider } = {}) {
  const doc = await doctorWithDns(registry, { dnsObserve });
  const provider = dnsProvider !== undefined ? dnsProvider
    : await loadProvider().catch(() => null);
  const dns = await dnsReport({ projects: registry.projects, provider,
    observe: dnsObserve });
  const payload = registryDoctorPayload(registry, { doc, dns });
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, "registry-doctor.json");
  writeFileSync(file, JSON.stringify(payload, null, 2) + "\n");
  // missing known_hosts (or its dir) must not fail the hourly run:
  // ensure the dir exists so scp accept-new can create/seed the file.
  try { mkdirSync(dirname(knownHostsFile), { recursive: true }); } catch { /* scp surfaces real errors */ }
  const results = [];
  for (const t of targets) {
    try {
      runner("scp", scpArgs({ identityFile: t.identityFile, port: t.port,
          proxyCommand: t.proxyCommand, knownHostsFile },
          file, `${t.host}:${t.dir}/registry-doctor.json`),
        { encoding: "utf8", timeout: 30000 });
      results.push({ label: t.label, ok: true, dir: t.dir });
    } catch (e) {
      results.push({ label: t.label, ok: false, dir: t.dir,
        error: String(e.stderr || e.message || e).slice(0, 300) });
    }
  }
  const verified = {};
  for (const label of ["cloudzy", "ec2"]) {
    try {
      const r = await fetchFn(`${HOSTS[label].base}/registry-doctor.json`, {
        signal: AbortSignal.timeout(8000), headers: { "cache-control": "no-cache" } });
      const d = await r.json();
      verified[label] = { ok: r.ok && d.generated_at === payload.generated_at,
        generated_at: d.generated_at || null, live: d.live ?? null,
        age_seconds: d.age_seconds ?? null, projects: d.status?.projects ?? null };
    } catch (e) {
      verified[label] = { ok: false, error: String(e?.message || e) };
    }
  }
  return { ok: results.every((r) => r.ok) && Object.values(verified).every((v) => v.ok),
    generated_at: payload.generated_at, projects: payload.status.projects,
    debt: payload.doctor.debt, targets: results, verified, file };
}
