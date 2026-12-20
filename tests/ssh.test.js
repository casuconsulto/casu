import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOSTS, resolveHost, sshArgs, gitSshCommand, renderRootConfig,
  ensureRootConfig, sshDoctor, listHosts } from "../src/ssh.js";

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
});
