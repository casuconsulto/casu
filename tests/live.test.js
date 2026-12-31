import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PUBLISH_TARGETS, publishDoctor } from "../src/live.js";
import { ROOT } from "../src/casu.js";
import { env, proj } from "./registry-fixture.js";

const registry = { path: "fixture", meta: { manifest_version: 1 }, projects: {
  casu: proj("casu", { prod: env("infra.casuconsulto.click") }, { source_dir: ROOT }) } };

function fakeRun(cacheDir) {
  const calls = [];
  const runner = (cmd, args) => { calls.push({ cmd, args }); return ""; };
  const fetchFn = async () => {
    const d = JSON.parse(readFileSync(join(cacheDir, "registry-doctor.json"), "utf8"));
    return { ok: true, json: async () => ({ generated_at: d.generated_at,
      live: true, age_seconds: 0, status: { projects: 1 } }) };
  };
  return { calls, runner, fetchFn };
}

describe("publish-doctor durable ssh (lane D)", () => {
  test("targets pin identity to /home/hatch/.ssh, never homedir/$HOME", () => {
    for (const t of PUBLISH_TARGETS)
      expect(t.identityFile.startsWith("/home/hatch/.ssh/")).toBe(true);
    expect(PUBLISH_TARGETS[0].identityFile).toBe("/home/hatch/.ssh/id_ed25519");
    expect(PUBLISH_TARGETS[1].identityFile).toBe("/home/hatch/.ssh/bouncer-aws.pem");
  });
  test("scp argv explicit known-hosts/identity for every target", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "casu-live-"));
    const knownHostsFile = join(cacheDir, "known_hosts");
    const { calls, runner, fetchFn } = fakeRun(cacheDir);
    const out = await publishDoctor({ registry, runner, fetchFn, cacheDir, knownHostsFile, dnsObserve: async () => ({ a: ["172.86.85.253"], cname: [] }), dnsProvider: null });
    expect(out.ok).toBe(true);
    expect(calls).toHaveLength(PUBLISH_TARGETS.length);
    for (const [i, c] of calls.entries()) {
      expect(c.cmd).toBe("scp");
      expect(c.args[c.args.indexOf("-i") + 1]).toBe(PUBLISH_TARGETS[i].identityFile);
      expect(c.args).toContain(`UserKnownHostsFile=${knownHostsFile}`);
      expect(c.args).toContain("StrictHostKeyChecking=accept-new");
      expect(c.args).toContain("IdentitiesOnly=yes");
      expect(c.args).toContain("BatchMode=yes");
      expect(c.args.at(-1)).toBe(
        `${PUBLISH_TARGETS[i].host}:${PUBLISH_TARGETS[i].dir}/registry-doctor.json`);
    }
    expect(calls[0].args).toContain("ProxyCommand=none");
    expect(calls[0].args[calls[0].args.indexOf("-P") + 1]).toBe("22");
  });
  test("missing known_hosts file and dir handled, run still ok", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "casu-live-"));
    const knownHostsFile = join(cacheDir, "gone", ".ssh", "known_hosts");
    const { calls, runner, fetchFn } = fakeRun(cacheDir);
    const out = await publishDoctor({ registry, runner, fetchFn, cacheDir, knownHostsFile, dnsObserve: async () => ({ a: ["172.86.85.253"], cname: [] }), dnsProvider: null });
    expect(out.ok).toBe(true);
    // dir pre-created so real scp accept-new can create the file there
    expect(existsSync(dirname(knownHostsFile))).toBe(true);
    expect(calls[0].args).toContain(`UserKnownHostsFile=${knownHostsFile}`);
  });
});
