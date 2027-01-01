import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dnsProvisioning, dnsDebt, dnsDoctor, dnsReport, dnsSummarySync,
  canonicalDnsGate, requiredRecord } from "../src/dns.js";
import { doctor, doctorWithDns, deadlineFor } from "../src/casu.js";
import { collectProblems } from "../src/problems.js";
import { deployProject } from "../src/deploy.js";
import { collectPanelData, renderDns, renderPanelHtml } from "../src/panel.js";
import { env, proj } from "./registry-fixture.js";

/** dns standing debt (oz 2026-12-22): built-unprovisioned module and
 * registry-host NXDOMAIN surface in main doctor/problems/panel,
 * prod deploy blocks on missing canonical record by name. */
const projects = {
  elicit: proj("elicit", {
    prod: env("elicit.casuconsulto.click"),
    preview: env("elicit.preview.casuconsulto.click", { tenancy: "on-demand" }),
    dev: env("elicit.dev.casuconsulto.click", { tenancy: "on-demand" }) }),
  infra: proj("infra", { prod: env("infra.casuconsulto.click") }),
};
const noCreds = { env: {}, envFile: "/nonexistent/casu/dns.env" };
// elicit canonical NXDOMAIN, everything else resolves
const observe = async (host) => host === "elicit.casuconsulto.click"
  ? { a: [], cname: [] } : { a: ["172.86.85.253"], cname: [] };

describe("dns provisioning state", () => {
  test("absent env file + no env vars = unprovisioned, names only", () => {
    const p = dnsProvisioning(noCreds);
    expect(p.provisioned).toBe(false);
    expect(p.env_file_present).toBe(false);
    expect(p.missing).toEqual(["PORKBUN_API_KEY", "PORKBUN_SECRET_API_KEY"]);
  });
  test("env file with api key alone = unprovisioned, secret named", () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-dns-"));
    const file = join(dir, "dns.env");
    writeFileSync(file, "PORKBUN_API_KEY=x\n");
    expect(dnsProvisioning({ env: {}, envFile: file }).provisioned).toBe(false);
    expect(dnsProvisioning({ env: {}, envFile: file }).missing).toEqual(["PORKBUN_SECRET_API_KEY"]);
    writeFileSync(file, "PORKBUN_API_KEY=x\nPORKBUN_SECRET_API_KEY=y\n");
    const p = dnsProvisioning({ env: {}, envFile: file });
    expect(p.provisioned).toBe(true);
    expect(JSON.stringify(p)).not.toContain("x\n");
  });
});

describe("dnsDebt", () => {
  test("unprovisioned + canonical NXDOMAIN named, covered hosts not flagged", async () => {
    const r = await dnsDebt({ projects, ...noCreds, observe });
    expect(r.provisioned).toBe(false);
    expect(r.canonical_nxdomain).toEqual(["elicit.casuconsulto.click"]);
    const kinds = r.flags.map((f) => f.kind);
    expect(kinds).toContain("dns-unprovisioned");
    expect(kinds).toContain("dns-canonical-nxdomain");
    expect(kinds).not.toContain("dns-covered-nxdomain");
    const unp = r.flags.find((f) => f.kind === "dns-unprovisioned");
    expect(unp.detail).toContain("dns module unprovisioned: no porkbun credentials");
    expect(unp.detail).toContain("zone truth unchecked");
    const nx = r.flags.find((f) => f.kind === "dns-canonical-nxdomain");
    expect(nx.detail).toContain("elicit A 54.204.96.124 ttl 600");
    expect(nx.detail).toContain("prod-blocking");
  });
  test("wildcard gone = one wildcard flag, not per-covered-host copies", async () => {
    const r = await dnsDebt({ projects, ...noCreds,
      observe: async (host) => host.includes(".preview.") || host.includes(".dev.")
        ? { a: [], cname: [] } : { a: ["172.86.85.253"], cname: [] } });
    expect(r.wildcard_missing.sort()).toEqual(
      ["*.dev.casuconsulto.click", "*.preview.casuconsulto.click"]);
    expect(r.flags.filter((f) => f.kind === "dns-wildcard-missing")).toHaveLength(2);
    expect(r.flags.some((f) => f.kind === "dns-covered-nxdomain")).toBe(false);
  });
  test("dns_intentional_no_record: excluded from expected, listed with reason, never flagged", async () => {
    const marked = { ...projects,
      flipGated: proj("flipGated", { prod: env("flip.casuconsulto.click",
        { dns_intentional_no_record: "canonical flip oz-gated; preview only" }) }) };
    const nxAll = async (host) => host === "flip.casuconsulto.click"
      || host === "elicit.casuconsulto.click"
      ? { a: [], cname: [] } : { a: ["172.86.85.253"], cname: [] };
    const r = await dnsDebt({ projects: marked, ...noCreds, observe: nxAll });
    expect(r.canonical_nxdomain).toEqual(["elicit.casuconsulto.click"]);
    expect(r.flags.some((f) => f.host === "flip.casuconsulto.click")).toBe(false);
    expect(r.intentional_no_record).toEqual([
      { name: "flip.casuconsulto.click", project: "flipGated",
        reason: "canonical flip oz-gated; preview only",
        provenance: "registry prod dns_intentional_no_record of flipGated" }]);
    const report = await dnsReport({ projects: marked, ...noCreds, observe: nxAll });
    expect(report.rows.some((x) => x.name === "flip.casuconsulto.click")).toBe(false);
    expect(report.counts.intentional_no_record).toBe(1);
    const gate = await canonicalDnsGate("flip.casuconsulto.click",
      { projects: marked, observe: nxAll });
    expect(gate.status).toBe("intentional-no-record");
    expect(gate.blocker).toBeUndefined();
    expect(gate.detail).toContain("canonical flip oz-gated");
  });
  test("resolver failure = unchecked named, never NXDOMAIN", async () => {
    const r = await dnsDebt({ projects, ...noCreds, observe: async () => null });
    expect(r.canonical_nxdomain).toEqual([]);
    expect(r.unchecked).toBeGreaterThan(0);
    expect(r.flags.map((f) => f.kind)).toContain("dns-unchecked");
  });
});

describe("doctor surfacing", () => {
  const registry = { path: "fixture", meta: {}, projects: {
    elicit: { ...projects.elicit, source_dir: "/nonexistent/elicit" } } };
  const opts = { git: false, discordFeeds: null, tabula: false,
    dnsEnv: {}, dnsEnvFile: "/nonexistent/casu/dns.env" };
  test("sync doctor names unprovisioned in debt ledger", () => {
    const r = doctor(registry, opts);
    expect(r.debt["dns-unprovisioned"]).toBe(1);
    expect(r.dns.provisioned).toBe(false);
    expect(r.ledger.some((l) => l.kind === "dns-unprovisioned")).toBe(true);
    expect(deadlineFor("dns-canonical-nxdomain")).toContain("immediate block");
  });
  test("doctorWithDns merges NXDOMAIN into ledger; problems rank it prod debt", async () => {
    const r = await doctorWithDns(registry, { ...opts, dnsObserve: observe });
    expect(r.debt["dns-unprovisioned"]).toBe(1);
    expect(r.debt["dns-canonical-nxdomain"]).toBe(1);
    const probs = collectProblems({ doctorResult: r, registry, live: false });
    const dns = probs.problems.filter((p) => p.project === "casu-dns");
    expect(dns.map((p) => p.kind).sort())
      .toEqual(["dns-canonical-nxdomain", "dns-unprovisioned"]);
    expect(dns.every((p) => p.band_name === "prod/external-debt")).toBe(true);
    expect(dns.every((p) => p.action === "escalate")).toBe(true);
  });
  test("dns:false opts out (fixtures)", () => {
    const r = doctor(registry, { ...opts, dns: false });
    expect(r.dns).toBeNull();
    expect(r.debt["dns-unprovisioned"]).toBeUndefined();
  });
});

describe("prod deploy dns gate", () => {
  const registry = { path: "fixture", meta: {}, projects };
  const green = { ran: true, pass: 3, fail: 0, suites: [] };
  const docsOk = { index: true, readme: true, docs: true, stale: false };
  const noEmbed = { applicable: false, flags: [], problems: [] };
  test("missing canonical record blocks prod, exact record named", async () => {
    const r = await deployProject(registry, "elicit", "prod",
      { tests: green, docs: docsOk, flags: [], embed: noEmbed, noAudit: true, dnsObserve: observe });
    expect(r.blocked).toBe(true);
    expect(r.dns.status).toBe("missing");
    const b = r.blockers.find((x) => x.kind === "dns-canonical-nxdomain");
    expect(b.detail).toContain("elicit A 54.204.96.124 ttl 600");
    expect(b.fix).toContain("elicit A 54.204.96.124");
  });
  test("resolving canonical does not block; DoH down = unchecked flag, no block", async () => {
    const ok = await deployProject(registry, "infra", "prod",
      { tests: green, docs: docsOk, flags: [], embed: noEmbed, noAudit: true, dnsObserve: observe });
    expect(ok.dns.status).toBe("resolves");
    expect(ok.blockers.some((b) => b.kind.startsWith("dns-"))).toBe(false);
    const down = await deployProject(registry, "infra", "prod",
      { tests: green, docs: docsOk, flags: [], embed: noEmbed, noAudit: true,
        dnsObserve: async () => null });
    expect(down.dns.status).toBe("unchecked");
    expect(down.blocked).toBe(false);
    expect(down.flags.some((f) => f.kind === "dns-unchecked")).toBe(true);
  });
  test("requiredRecord uses registry box convention", () => {
    expect(requiredRecord("elicit.casuconsulto.click", projects))
      .toMatchObject({ name: "elicit", type: "A", value: "54.204.96.124", ttl: 600 });
  });
  test("canonicalDnsGate statuses", async () => {
    expect((await canonicalDnsGate("infra.casuconsulto.click",
      { projects, observe })).status).toBe("resolves");
    expect((await canonicalDnsGate("elicit.casuconsulto.click",
      { projects, observe })).blocker.kind).toBe("dns-canonical-nxdomain");
  });
});

describe("dns report / panel slice", () => {
  test("unprovisioned report: expected vs DoH, missing by name, zone unchecked", async () => {
    const r = await dnsReport({ projects, ...noCreds, observe });
    expect(r.provisioned).toBe(false);
    expect(r.counts.missing).toBe(1);
    expect(r.rows.find((x) => x.name === "elicit.casuconsulto.click").status)
      .toBe("missing");
    expect(r.extra).toBeNull();
    expect(r.source).toContain("zone truth unchecked");
  });
  test("provider report: present/missing/conflict/extra by name", async () => {
    const provider = { name: "fake", list: async () => [
      { name: "infra", type: "A", value: "54.204.96.124", ttl: 600 },
      { name: "elicit", type: "A", value: "10.0.0.9", ttl: 600 },
      { name: "stray", type: "TXT", value: "hello", ttl: 600 }] };
    const r = await dnsReport({ projects, provider,
      env: { PORKBUN_API_KEY: "x", PORKBUN_SECRET_API_KEY: "y" },
      envFile: "/nonexistent/casu/dns.env" });
    expect(r.rows.find((x) => x.name === "infra.casuconsulto.click").status).toBe("present");
    expect(r.rows.find((x) => x.name === "elicit.casuconsulto.click").status).toBe("conflict");
    expect(r.counts.missing).toBeGreaterThan(0); // known infra records absent
    expect(r.extra.map((x) => x.name)).toContain("stray.casuconsulto.click");
  });
  test("panel renders dns tab with unprovisioned state", async () => {
    const report = await dnsReport({ projects, ...noCreds, observe });
    const html = renderDns(report);
    expect(html).toContain("dns unprovisioned"); expect(html).not.toContain("read/report only"); expect(html).not.toContain("zone truth");
    expect(html).toContain("elicit.casuconsulto.click");
    expect(html).toContain("▲ missing");
    const data = collectPanelData({ registry: { path: "f", meta: {}, projects },
      auditLog: "/nonexistent/audit.jsonl", dns: report,
      doctorOpts: { git: false, discordFeeds: null, tabula: false,
        dnsEnv: {}, dnsEnvFile: "/nonexistent/casu/dns.env" } });
    const page = renderPanelHtml(data);
    expect(page).toContain('data-tab-panel="dns"');
    expect(page).toContain("casu-dns:start");
  });
  // false-missing: expected A met by a same-name CNAME whose chain
  // resolves to the same ip is present, not missing (music in zone
  // truth is CNAME cloud…, cloud A 172.86.85.253).
  describe("cname-satisfied expected A", () => {
    const musicProjects = { music: proj("music", { prod: env("music.casuconsulto.click", { placement: { pool: "dedicated", host: "cloudzy" } }) }) };
    const prov = (records) => ({ name: "fake", list: async () => records });
    const report = (records) => dnsReport({ projects: musicProjects,
      provider: prov(records),
      env: { PORKBUN_API_KEY: "x", PORKBUN_SECRET_API_KEY: "y" },
      envFile: "/nonexistent/casu/dns.env" });
    const row = (r, name) => r.rows.find((x) => x.name === name);

    test("music CNAME cloud, cloud A same ip: present, actual target+resolved, extra excludes consumed cname; doctor agrees", async () => {
      const records = [
        { name: "music", type: "CNAME", value: "cloud.casuconsulto.click.", ttl: 600 },
        { name: "cloud", type: "A", value: "172.86.85.253", ttl: 600 }];
      const r = await report(records);
      expect(row(r, "music.casuconsulto.click")).toMatchObject({ status: "present",
        actual: ["cloud.casuconsulto.click", "172.86.85.253"] });
      expect(r.extra.some((x) => x.name === "music.casuconsulto.click")).toBe(false);
      const d = await dnsDoctor({ projects: musicProjects, provider: prov(records) });
      expect(d.missing).not.toContain("music.casuconsulto.click");
      expect(d.mismatched.map((m) => m.name)).not.toContain("music.casuconsulto.click");
    });
    test("external ec2 hostname target parses its ip", async () => {
      const records = [{ name: "api", type: "CNAME",
        value: "ec2-54-204-96-124.compute-1.amazonaws.com", ttl: 600 }];
      const r = await report(records);
      expect(row(r, "api.casuconsulto.click")).toMatchObject({ status: "present",
        expected: "54.204.96.124",
        actual: ["ec2-54-204-96-124.compute-1.amazonaws.com", "54.204.96.124"] });
      expect(r.extra.some((x) => x.name === "api.casuconsulto.click")).toBe(false);
      const d = await dnsDoctor({ projects: musicProjects, provider: prov(records) });
      expect(d.missing).not.toContain("api.casuconsulto.click");
    });
    test("multi-hop zone chain present; only the same-name cname is consumed from extra", async () => {
      const r = await report([
        { name: "music", type: "CNAME", value: "alias.casuconsulto.click", ttl: 600 },
        { name: "alias", type: "CNAME", value: "cloud", ttl: 600 },
        { name: "cloud", type: "A", value: "172.86.85.253", ttl: 600 }]);
      expect(row(r, "music.casuconsulto.click")).toMatchObject({ status: "present",
        actual: ["alias.casuconsulto.click", "cloud.casuconsulto.click", "172.86.85.253"] });
      expect(r.extra.map((x) => `${x.name} ${x.type}`))
        .toContain("alias.casuconsulto.click CNAME");
      expect(r.extra.some((x) => x.name === "music.casuconsulto.click")).toBe(false);
    });
    test("cname resolving elsewhere = conflict/mismatched, cname stays extra", async () => {
      const records = [
        { name: "music", type: "CNAME", value: "cloud.casuconsulto.click", ttl: 600 },
        { name: "cloud", type: "A", value: "10.0.0.9", ttl: 600 }];
      const r = await report(records);
      expect(row(r, "music.casuconsulto.click")).toMatchObject({ status: "conflict",
        actual: ["cloud.casuconsulto.click", "10.0.0.9"] });
      expect(r.extra.map((x) => `${x.name} ${x.type}`))
        .toContain("music.casuconsulto.click CNAME");
      const d = await dnsDoctor({ projects: musicProjects, provider: prov(records) });
      expect(d.missing).not.toContain("music.casuconsulto.click");
      expect(d.mismatched.find((m) => m.name === "music.casuconsulto.click")?.actual)
        .toEqual(["cloud.casuconsulto.click", "10.0.0.9"]);
    });
    test("loop and unknown-external chains terminate as missing, target shown", async () => {
      const loop = [
        { name: "music", type: "CNAME", value: "loop.casuconsulto.click", ttl: 600 },
        { name: "loop", type: "CNAME", value: "music.casuconsulto.click", ttl: 600 }];
      const r = await report(loop);
      expect(row(r, "music.casuconsulto.click")).toMatchObject({ status: "missing",
        actual: ["loop.casuconsulto.click", "music.casuconsulto.click"] });
      const d = await dnsDoctor({ projects: musicProjects, provider: prov(loop) });
      expect(d.missing).toContain("music.casuconsulto.click");
      const ext = await report([{ name: "music", type: "CNAME",
        value: "elsewhere.example.com", ttl: 600 }]);
      expect(row(ext, "music.casuconsulto.click")).toMatchObject({ status: "missing",
        actual: ["elsewhere.example.com"] });
      expect(ext.extra.map((x) => `${x.name} ${x.type}`))
        .toContain("music.casuconsulto.click CNAME");
    });
  });
  test("sync summary labels unchecked, never present", () => {
    const r = dnsSummarySync({ projects, ...noCreds });
    expect(r.counts.unchecked).toBe(r.counts.expected);
    expect(r.rows.every((x) => x.status === "unchecked")).toBe(true);
  });
});

describe("prod record at onboarding (oz 2027-01-01)", () => {
  test("web component missing prod host = debt flag; non-web ignored", async () => {
    const projects2 = {
      webby: { components: [{ name: "webby", kind: "frontend",
        environments: { dev: env("webby.dev.casuconsulto.click") } }] },
      toolie: { components: [{ name: "toolie", kind: "cli",
        environments: { prod: { host: null } } }] },
      libby: { components: [{ name: "libby", kind: "library",
        environments: {} }] },
    };
    const r = await dnsDebt({ projects: projects2, ...noCreds,
      observe: async () => ({ a: ["54.204.96.124"], cname: [] }) });
    expect(r.missing_prod_host.map((m) => m.project)).toEqual(["webby"]);
    const flag = r.flags.find((f) => f.kind === "dns-missing-prod-host");
    expect(flag.detail).toContain("onboarding debt");
    const d = await dnsDoctor({ projects: projects2, provider: null });
    expect(d.missing_prod_host.map((m) => m.project)).toEqual(["webby"]);
    expect(d.checks.find((c) => c.id === "web-prod-host").ok).toBe(false);
  });
  test("web prod host expected record; non-web prod host not expected", async () => {
    const projects2 = {
      webby: proj("webby", { prod: env("webby.casuconsulto.click") }),
      toolie: { components: [{ name: "toolie", kind: "cli",
        environments: { prod: env("toolie.casuconsulto.click") } }] },
    };
    const d = await dnsDoctor({ projects: projects2,
      provider: { name: "fake", list: async () => [] } });
    expect(d.missing).toContain("webby.casuconsulto.click");
    expect(d.missing).not.toContain("toolie.casuconsulto.click");
    expect(d.missing_prod_host).toEqual([]);
  });
});
