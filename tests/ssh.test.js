import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOSTS, KNOWN_HOSTS_FILE, resolveHost, sshArgs, scpArgs, gitSshCommand,
  renderRootConfig, ensureRootConfig, ensureKnownHosts, ensureSsh,
  sshDoctor, listHosts } from "../src/ssh.js";

describe("casu ssh module", () => {
  test("registry: github tacitus key, cloudzy direct 22 proxy none", () => {
    expect(HOSTS.github.identityFile).toEndWith("tacitus343_ed25519");
    expect(HOSTS.cloudzy.hostname).toBe("cloud.casuconsulto.click");
    expect(HOSTS.cloudzy.port).toBe(22);
    expect(HOSTS.cloudzy.proxyCommand).toBe("none");
    expect(resolveHost("cloudbox").name).toBe("cloudzy");
    expect(resolveHost("nope")).toBeNull();
  });
  test("ssh args explicit key, identities only, remote cmd", () => {
    const a = sshArgs(resolveHost("cloudzy"), ["uptime"]);
    expect(a).toContain("ProxyCommand=none");
    expect(a).toContain("tacitus@cloud.casuconsulto.click");
    expect(a.at(-1)).toBe("uptime");
    expect(gitSshCommand()).toContain("tacitus343_ed25519");
  });
  test("root config render: all hosts, no key material shapes", () => {
    const cfg = renderRootConfig();
    expect(cfg).toContain("Host github github.com");
    expect(cfg).toContain("Host cloudzy cloudbox cloud box");
    expect(cfg).not.toContain("PRIVATE KEY");
  });
  test("ensure idempotent, preserves unmanaged content", () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-ssh-"));
    writeFileSync(join(dir, "config"), "Host custom\n  HostName example\n");
    const first = ensureRootConfig({ dir });
    expect(first.changed).toBe(true);
    const text = readFileSync(join(dir, "config"), "utf8");
    expect(text).toContain("Host custom");
    expect(text).toContain("casu ssh module (managed)");
    expect(ensureRootConfig({ dir }).changed).toBe(false);
  });
  test("doctor: missing config named with fix, live identity parsed", () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-ssh-"));
    const run = () => ({ stdout: "", stderr: "Hi tacitus343! You've successfully authenticated" });
    const d = sshDoctor({ dir, run });
    expect(d.checks.find((c) => c.id === "root-config").ok).toBe(false);
    expect(d.checks.find((c) => c.id === "root-config").detail).toContain("casu ssh ensure");
    expect(d.checks.find((c) => c.id === "github-identity").ok).toBe(true);
    ensureRootConfig({ dir });
    expect(sshDoctor({ dir, run }).checks.find((c) => c.id === "root-config").ok).toBe(true);
  });
  test("list hosts carries purpose, no identity file contents", () => {
    for (const h of listHosts()) expect(h.purpose.length).toBeGreaterThan(10);
  });
  test("known_hosts pinned durable everywhere (vm replacement eats /root)", () => {
    expect(KNOWN_HOSTS_FILE).toBe("/home/hatch/.ssh/known_hosts");
    const pin = `UserKnownHostsFile=${KNOWN_HOSTS_FILE}`;
    expect(sshArgs(resolveHost("cloudzy"))).toContain(pin);
    expect(sshArgs(resolveHost("github"))).toContain(pin);
    expect(gitSshCommand()).toContain(pin);
    expect(renderRootConfig()).toContain(`UserKnownHostsFile ${KNOWN_HOSTS_FILE}`);
  });
  test("scp args explicit identity + known-hosts, batch, -P port", () => {
    const a = scpArgs({ identityFile: "/home/hatch/.ssh/id_ed25519",
      proxyCommand: "none" }, "/tmp/f.json", "tacitus@cloud.casuconsulto.click:/srv/x.json");
    expect(a).toContain("/home/hatch/.ssh/id_ed25519");
    expect(a).toContain(`UserKnownHostsFile=${KNOWN_HOSTS_FILE}`);
    expect(a).toContain("StrictHostKeyChecking=accept-new");
    expect(a).toContain("IdentitiesOnly=yes");
    expect(a).toContain("BatchMode=yes");
    expect(a).toContain("ProxyCommand=none");
    expect(a[a.indexOf("-P") + 1]).toBe("22");
    expect(a.at(-1)).toBe("tacitus@cloud.casuconsulto.click:/srv/x.json");
    const custom = scpArgs({ identityFile: "k", knownHostsFile: "/tmp/kh" }, "s", "d");
    expect(custom).toContain("UserKnownHostsFile=/tmp/kh");
    expect(custom).not.toContain("ProxyCommand=none");
  });
  test("ensure known_hosts seeds, idempotent, no dup lines, preserves existing", () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-ssh-"));
    const source = join(dir, "hatch-known_hosts");
    writeFileSync(source, "cloud.casuconsulto.click ssh-ed25519 AAAA\n54.204.96.124 ssh-ed25519 BBBB\n");
    writeFileSync(join(dir, "known_hosts"),
      "54.204.96.124 ssh-ed25519 BBBB\nrootonly.example ssh-ed25519 CCCC\n");
    const first = ensureKnownHosts({ dir, source });
    expect(first.changed).toBe(true);
    expect(first.seeded).toBe(1);
    expect(first.source_missing).toBe(false);
    const text = readFileSync(join(dir, "known_hosts"), "utf8");
    expect(text).toContain("rootonly.example");
    expect(text.match(/54\.204\.96\.124/g)).toHaveLength(1);
    const second = ensureKnownHosts({ dir, source });
    expect(second.changed).toBe(false);
    expect(second.seeded).toBe(0);
    expect(readFileSync(join(dir, "known_hosts"), "utf8")).toBe(text);
  });
  test("ensure known_hosts missing source + missing dest handled", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "casu-ssh-")), "nested", ".ssh");
    const r = ensureKnownHosts({ dir, source: join(dir, "nope") });
    expect(r.source_missing).toBe(true);
    expect(r.seeded).toBe(0);
    expect(existsSync(join(dir, "known_hosts"))).toBe(true);
    expect(ensureKnownHosts({ dir, source: join(dir, "nope") }).changed).toBe(false);
  });
  test("ensureSsh: config + known_hosts together, second run no change", () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-ssh-"));
    const source = join(dir, "hatch-known_hosts");
    writeFileSync(source, "github.com ssh-ed25519 AAAA\n");
    const first = ensureSsh({ dir, knownHostsSource: source });
    expect(first.changed).toBe(true);
    expect(first.knownHosts.seeded).toBe(1);
    expect(readFileSync(join(dir, "config"), "utf8")).toContain("UserKnownHostsFile");
    expect(ensureSsh({ dir, knownHostsSource: source }).changed).toBe(false);
  });
  test("doctor known-hosts check names durable file, missing flagged", () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-ssh-"));
    const run = () => ({ stdout: "", stderr: "Hi tacitus343!" });
    const missing = sshDoctor({ dir, run, knownHostsFile: join(dir, "nope") });
    expect(missing.checks.find((c) => c.id === "known-hosts").ok).toBe(false);
    const kh = join(dir, "known_hosts");
    writeFileSync(kh, "github.com ssh-ed25519 AAAA\n");
    const present = sshDoctor({ dir, run, knownHostsFile: kh });
    expect(present.checks.find((c) => c.id === "known-hosts").ok).toBe(true);
  });
});
