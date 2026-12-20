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
import { join } from "node:path";
import { doctor, loadRegistry, status } from "./casu.js";
import { HOSTS } from "./migration.js";

export const REGISTRY_DOCTOR_STALE_S = 2 * 3600;
export const PUBLISH_TARGETS = [
  { label: "cloudzy", host: "tacitus@cloud.casuconsulto.click",
    key: join(homedir(), ".ssh/id_ed25519"), opts: ["-o", "ProxyCommand=none", "-P", "22"],  // scp port flag is -P, not -p,
    dir: "/srv/projects/casu-host" },
  { label: "ec2", host: "ubuntu@54.204.96.124",
    key: join(homedir(), ".ssh/bouncer-aws.pem"), opts: [],
    dir: "/home/ubuntu/casu" },
  { label: "ec2-preview", host: "ubuntu@54.204.96.124",
    key: join(homedir(), ".ssh/bouncer-aws.pem"), opts: [],
    dir: "/home/ubuntu/casu-preview" },
];

/** vm-computed registry/doctor payload. pure over registry object. */
export function registryDoctorPayload(registry) {
  const doc = doctor(registry);
  const gitDiscordKinds = ["not-in-git", "git-no-remote", "git-unpushed",
    "git-remote-mismatch", "discord-git-logging-unverified", "discord-git-logging-missing"];
  return {
    generated_at: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    source: "vm casu publish-doctor (hourly maintenance cron); server casu serves, panel fetches at request time",
    stale_after_seconds: REGISTRY_DOCTOR_STALE_S,
    registry: { path: registry.path, manifest_version: registry.meta.manifest_version || null },
    status: status(registry),
    doctor: doc,
    gitDiscord: doc.ledger.filter((l) => gitDiscordKinds.includes(l.kind)),
  };
}

/** publish payload to both hosts over ssh/scp, then verify fetch-back
 * generated_at matches on cloudzy + ec2. no public write surface. */
export async function publishDoctor({ registry = loadRegistry(), targets = PUBLISH_TARGETS,
    runner = execFileSync, fetchFn = fetch } = {}) {
  const payload = registryDoctorPayload(registry);
  const cacheDir = join(homedir(), ".cache/casu");
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, "registry-doctor.json");
  writeFileSync(file, JSON.stringify(payload, null, 2) + "\n");
  const results = [];
  for (const t of targets) {
    try {
      runner("scp", ["-i", t.key, ...t.opts, "-o", "BatchMode=yes",
        "-o", "ConnectTimeout=10", file, `${t.host}:${t.dir}/registry-doctor.json`],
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
