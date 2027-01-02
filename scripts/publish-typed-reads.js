#!/usr/bin/env bun
/**
 * publish-typed-reads (explorer v2, oz 2027-01-02): sync the
 * typed-reads stores (tx records + modular specs trees) from
 * this vm to the casu-api prod/preview dirs on ec2, between
 * deploys. deploys carry the same sets as manifest sync_sets;
 * this is the between-deploys publisher so the explorer's
 * tx/specs tabs serve actual data, freshness-labeled by the
 * server payloads (newest record mtime), never not-served
 * rows. host/key/remote_dir come from the deploy-budget
 * registry manifest (casu-api environments), never hardcoded.
 *
 * usage: bun scripts/publish-typed-reads.js
 *          [--channel prod|preview|both] [--dry-run]
 * javascript/bun, rsync over ssh. no secret values printed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const channel = args.includes("--channel")
  ? args[args.indexOf("--channel") + 1] : "both";
if (!["prod", "preview", "both"].includes(channel)) {
  console.error(`bad --channel ${channel} (prod|preview|both)`);
  process.exit(2);
}
const channels = channel === "both" ? ["preview", "prod"] : [channel];

const casuDir = path.join(import.meta.dirname, "..");
const specsDir = process.env.CASU_SPECS_DIR ||
  path.join(casuDir, "..", "specs");
const registryPath = process.env.CASU_DEPLOY_REGISTRY ||
  path.join(os.homedir(), "workspace", "deploy-budget", "registry.json");
const registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
const component = registry.projects["casu-api"].components
  .find((c) => c.name === "casu-api");

// modular spec projects = dirs carrying a lifecycle dir,
// same rule as typed-reads specProjects.
const SPEC_STATES = ["proposed", "pending", "done"];
const projects = fs.readdirSync(specsDir, { withFileTypes: true })
  .filter((e) => e.isDirectory()).map((e) => e.name)
  .filter((name) => SPEC_STATES.some((s) =>
    fs.existsSync(path.join(specsDir, name, s)))).sort();
if (!projects.length) {
  console.error(`no modular spec projects under ${specsDir}`);
  process.exit(1);
}

const sets = [
  { src: path.join(casuDir, "snapshots", "transactions") + "/",
    dst: "snapshots/transactions",
    extra: ["--include=*.json", "--exclude=*"] },
  ...projects.map((p) => ({
    src: path.join(specsDir, p) + "/",
    dst: `specs/${p}`, extra: ["--exclude=.git"] })),
];

let failed = 0;
for (const env of channels) {
  const spec = component.environments[env].service;
  const ssh = `ssh -i ${spec.ssh_key.replace(/^~/, os.homedir())}` +
    " -o BatchMode=yes -o ConnectTimeout=15";
  for (const set of sets) {
    const dst = `${spec.ssh_host}:${spec.remote_dir}/${set.dst}/`;
    const argv = ["-az", "--delete", ...set.extra,
      ...(dryRun ? ["--dry-run", "--itemize-changes"] : []),
      "-e", ssh, set.src, dst];
    const r = spawnSync("rsync", argv, { encoding: "utf8",
      timeout: 300000 });
    const ok = r.status === 0;
    if (!ok) failed++;
    console.log(`${ok ? "ok" : "FAIL"} ${env} ${set.dst}` +
      (dryRun ? " (dry-run)" : "") +
      (ok ? "" : `: ${(r.stderr || "").trim().split("\n").at(-1)}`));
    if (dryRun && r.stdout.trim())
      console.log(r.stdout.trim().split("\n")
        .map((l) => `  ${l}`).join("\n"));
  }
}
console.log(failed
  ? `publish-typed-reads: ${failed} set(s) failed`
  : `publish-typed-reads: ${channels.join("+")} synced ` +
    `(tx + specs: ${projects.join(", ")})` +
    (dryRun ? " dry-run, nothing written" : ""));
process.exit(failed ? 1 : 0);
