import { describe, expect, test } from "bun:test";
import { buildReport, canonical, classifyDivergences, compareSpot, DELEGATE_HOSTS, delegateCli, delegateDoctor, formatDelegate,
  desiredForHost, evidenceHash, INFORMATIONAL_FLAG_KINDS, isResidentSpotEntry, keygen, loadBaseline, parseUnits, redact, spotSampleUrls, spotUrlsForEnv,
  unitForSpec, validateBaseline, validateReport, verifyReport } from "../src/delegate.js";

const env = (host, placement, extra = {}) => ({ host, placement,
  tenancy: "resident", ...extra });
const registry = { _meta: { schema: "casu.registry", version: 2 }, projects: {
  alpha: { components: [{ name: "alpha", kind: "service", environments: {
    prod: env("alpha.example", { pool: "dedicated", host: "cloudzy", unit: "alpha", dir: "/srv/projects/alpha" },
      { verify_urls: ["https://alpha.example/"],
        service: { ssh_host: "tacitus@cloud.casuconsulto.click", unit: { name: "alpha" }, remote_dir: "/srv/projects/alpha" } }) } }] },
  beta: { components: [{ name: "beta", kind: "frontend", environments: {
    preview: env("beta.preview.example", { pool: "shared-services", host: "cloudzy", dir: "/srv/preview/beta" },
      { mode: "generic", label: "beta", tenancy: "on-demand",
        verify_urls: ["https://beta.preview.example/"] }) } }] },
  gamma: { components: [{ name: "gamma", kind: "service", environments: {
    prod: env(null, { pool: "dedicated", host: "ec2", unit: "gamma", dir: "/home/ubuntu/gamma" },
      { service: { ssh_host: "ubuntu@54.204.96.124", unit: "gamma", remote_dir: "/home/ubuntu/gamma" } }) } }] },
  delta: { components: [{ name: "delta", kind: "service", environments: {
    prod: env("delta.example", { pool: "dedicated", host: "ec2", unit: "delta-api", dir: "/home/ubuntu/delta" },
      { service: { ssh_host: "ubuntu@54.204.96.124", remote_dir: "/home/ubuntu/delta", unit_file: "api/delta-api.service" } }),
    preview: env("delta.preview.example", { pool: "shared-services", host: "ec2", unit: "delta-preview", dir: "/home/ubuntu/delta-preview" },
      { mode: "service-instance", tenancy: "on-demand",
        service: { ssh_host: "ubuntu@54.204.96.124", unit: { name: "delta-preview" }, remote_dir: "/home/ubuntu/delta-preview" } }) } }] },
} };
const desired = desiredForHost(registry, "cloudzy");
const keys = keygen();
const mkReport = (over = {}) => buildReport({
  delegateId: "cloudzy", host: "cloudzy", desired,
  privatePem: keys.private_pem,
  disk: { mount: "/", total_bytes: 100, free_bytes: 40, used_bytes: 60, free_percent: 40 },
  services: { running: ["alpha", "cron"], failed: [], running_count: 2, failed_count: 0 },
  applied: { entries: [
    { id: "alpha/alpha@prod", remote_dir: "/srv/projects/alpha", dir_exists: true,
      deploy_token_hash: "abc123", unit: "alpha", unit_active: true, host: "alpha.example" },
    { id: "beta/beta@preview", remote_dir: "/srv/preview/beta", dir_exists: true,
      deploy_token_hash: null, unit: null, unit_active: null, host: "beta.preview.example" }],
    extra_units: ["cron"], extra_units_count: 1 },
  now: new Date("2026-12-21T10:00:00Z"), ...over });

describe("delegate schema v1", () => {
  test("desired picks cloudzy + generic, excludes ec2", () => {
    expect(desired.entries.map((e) => e.id)).toEqual(["alpha/alpha@prod", "beta/beta@preview"]);
    expect(desired.entries[1].remote_dir).toBe("/srv/preview/beta");
    expect(desired.desired_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("desired ec2 picks ec2 entries only, unit from unit_file", () => {
    const ec2 = desiredForHost(registry, "ec2");
    expect(ec2.host).toBe("ec2");
    expect(ec2.entries.map((e) => e.id)).toEqual(
      ["delta/delta@preview", "delta/delta@prod", "gamma/gamma@prod"]);
    expect(ec2.entries[1].unit).toBe("delta-api");
    expect(ec2.entries[2].unit).toBe("gamma");
    expect(ec2.desired_hash).not.toBe(desired.desired_hash);
  });

  test("desired: placement host decides, environment does not", () => {
    const reg = { projects: { moved: { components: [{ name: "moved",
      environments: {
        prod: env("moved.example", { pool: "dedicated", host: "ec2", unit: "moved", dir: "/srv/projects/moved" }),
        preview: env("moved.preview.example", { pool: "shared-services", host: "ec2", dir: "/srv/preview/moved" },
          { mode: "generic", tenancy: "on-demand" }) } }] } } };
    expect(desiredForHost(reg, "cloudzy").entries).toEqual([]);
    expect(desiredForHost(reg, "ec2").entries.map((e) => e.id))
      .toEqual(["moved/moved@preview", "moved/moved@prod"]);
  });

  test("unitForSpec: unit field > unit_file > sync_sets, else null", () => {
    expect(unitForSpec({ unit: "a", unit_file: "b.service" })).toBe("a");
    expect(unitForSpec({ unit: { name: "a" } })).toBe("a");
    expect(unitForSpec({ unit_file: "x/b.service",
      sync_sets: [{ src: ["c.service"] }] })).toBe("b");
    expect(unitForSpec({ sync_sets: [{ src: ["app.py", "x/c.service"] }] })).toBe("c");
    expect(unitForSpec({ remote_dir: "/srv/x" })).toBe(null);
    expect(unitForSpec(null)).toBe(null);
  });

  test("desired: host_unit tenant, socket-activated socket, retired skipped", () => {
    const reg = { projects: {
      tenant: { components: [{ name: "tenant", lazy: { mode: "lazy-module", host_unit: "host-router" },
        environments: { prod: env(null, { pool: "shared-services", host: "ec2", host_unit: "host-router", unit: "lazy-python-host", dir: "/home/ubuntu/tenant" }) } }] },
      sock: { components: [{ name: "sock", lazy: { mode: "socket-activated" },
        environments: { preview: env(null, { pool: "shared-services", host: "ec2", unit: "sock-preview", socket: "sock-preview", dir: "/home/ubuntu/sock" }, { tenancy: "on-demand" }) } }] },
      old: { retired: true, components: [{ name: "old",
        environments: { prod: env(null, { pool: "dedicated", host: "ec2", unit: "old", dir: "/home/ubuntu/old" }) } }] },
    } };
    const ec2 = desiredForHost(reg, "ec2");
    expect(ec2.entries.map((e) => [e.id, e.unit])).toEqual([
      ["sock/sock@preview", "sock-preview.socket"],
      ["tenant/tenant@prod", "host-router"]]);
    expect(parseUnits(
      "sock-preview.socket loaded active listening x\n" +
      "sock-preview.service loaded inactive dead x\n" +
      "host-router.service loaded active running x\n").running)
      .toEqual(["host-router", "sock-preview.socket"]);
  });

  test("delegate hosts: cloudzy + ec2 same shape", () => {
    expect(Object.keys(DELEGATE_HOSTS).sort()).toEqual(["cloudzy", "ec2"]);
    for (const h of Object.values(DELEGATE_HOSTS)) {
      expect(h.target).toContain("@");
      expect(h.identity).toStartWith("/home/hatch/.ssh/");
      expect(h.remoteDir).toEndWith("casu-delegate");
    }
    expect(DELEGATE_HOSTS.ec2.target).toBe("ubuntu@44.217.154.1");
  });

  test("spot urls come from declared verify urls, not nominal host", () => {
    expect(spotUrlsForEnv(registry.projects.alpha.components[0].environments.prod))
      .toEqual(["https://alpha.example/"]);
    const alpha = desired.entries.find((e) => e.id === "alpha/alpha@prod");
    expect(alpha.spot_urls).toEqual(["https://alpha.example/"]);
    expect(spotUrlsForEnv({ host: "x.preview.example" })).toEqual([]);
    expect(spotSampleUrls([
      { spot_urls: ["https://a.example/", "https://a.example/2"] },
      { host: "phantom.preview.example", mode: "manual" },
      { host: "real.preview.example", mode: "generic" },
    ])).toEqual(["https://a.example/", "https://real.preview.example/"]);
  });
  test("spot https is resident prod only: dev/preview/on-demand rest, never sampled", () => {
    // desired manifest carries no spot urls for on-demand preview,
    // even with declared verify urls
    const beta = desired.entries.find((e) => e.id === "beta/beta@preview");
    expect(beta.spot_urls).toEqual([]);
    expect(isResidentSpotEntry({ environment: "prod", tenancy: "resident" })).toBe(true);
    expect(isResidentSpotEntry({ environment: "dev", tenancy: "resident" })).toBe(false);
    expect(isResidentSpotEntry({ environment: "preview", tenancy: "on-demand" })).toBe(false);
    expect(isResidentSpotEntry({ environment: "prod", tenancy: "on-demand" })).toBe(false);
    // standing reports with old desired: sample still filters
    expect(spotSampleUrls([
      { environment: "dev", tenancy: "on-demand", spot_urls: ["https://x.dev.example/"] },
      { environment: "preview", tenancy: "on-demand", host: "x.preview.example", mode: "generic" },
      { environment: "prod", tenancy: "on-demand", spot_urls: ["https://lazy.example/"] },
      { environment: "prod", tenancy: "resident", spot_urls: ["https://alpha.example/"] },
    ])).toEqual(["https://alpha.example/"]);
  });
  test("signed report validates + verifies; tamper fails", () => {
    const r = mkReport();
    expect(validateReport(r).ok).toBe(true);
    expect(verifyReport(r, keys.public_pem).ok).toBe(true);
    const bad = structuredClone(r);
    bad.sections[0].data.free_percent = 99;
    expect(validateReport(bad).ok).toBe(false);
    expect(verifyReport(bad, keys.public_pem).ok).toBe(false);
    expect(verifyReport(r, keygen().public_pem).ok).toBe(false);
  });
  test("redaction strips secrets, keeps hashes", () => {
    const c = { removed: 0 };
    const out = redact({ deploy_token: "x", deploy_token_hash: "abc",
      nested: { api_key: "y", note: "Bearer abc" }, unit: "alpha" }, c);
    expect(out).toEqual({ deploy_token_hash: "abc",
      nested: { note: "[redacted]" }, unit: "alpha" });
    expect(c.removed).toBe(3);
  });
  test("canonical + evidence hash stable under key order", () => {
    expect(canonical({ b: 1, a: [2] })).toBe(canonical({ a: [2], b: 1 }));
    expect(evidenceHash({ a: 1 })).toBe(evidenceHash({ a: 1 }));
  });
  test("parseUnits running/failed", () => {
    const u = parseUnits(
      "alpha.service loaded active running Alpha\n" +
      "bad.service loaded failed failed Bad\n");
    expect(u.running).toEqual(["alpha"]);
    expect(u.failed).toEqual(["bad"]);
  });
});

describe("delegate doctor", () => {
  const now = new Date("2026-12-21T10:30:00Z");
  test("clean report: only informational extra", () => {
    const d = delegateDoctor({ desired, report: mkReport(),
      publicPem: keys.public_pem, now });
    expect(d.ok).toBe(true);
    expect(d.counts).toEqual({ "delegate-extra": 1 });
    expect(d.disk_free_percent).toBe(40);
  });
  test("no-report and stale flags", () => {
    expect(delegateDoctor({ desired, report: null, now }).counts)
      .toEqual({ "delegate-no-report": 1 });
    const d = delegateDoctor({ desired, report: mkReport(),
      now: new Date("2026-12-21T13:00:01Z") });
    expect(d.counts["delegate-stale"]).toBe(1);
    expect(d.ok).toBe(false);
  });
  test("divergence: dir missing + unit inactive + desired stale", () => {
    const r = mkReport({ now });
    r.sections[2].data.entries[0].dir_exists = false;
    r.sections[2].data.entries[0].unit_active = false;
    r.sections[2].evidence_hash = evidenceHash(r.sections[2].data);
    const d = delegateDoctor({ desired: { ...desired, desired_hash: "0".repeat(64) },
      report: r, now });
    expect(d.divergence_count).toBe(2);
    expect(d.counts["delegate-desired-stale"]).toBe(1);
  });
  test("informational running units + on-demand resting are not divergence", () => {
    const r = mkReport({ now });
    // beta preview dir not materialized (resting) + extra running
    // units outside desired: both informational, ok stays true
    r.sections[2].data.entries[1].dir_exists = false;
    r.sections[2].evidence_hash = evidenceHash(r.sections[2].data);
    const d = delegateDoctor({ desired, report: r, now, baseline: [] });
    expect(d.ok).toBe(true);
    expect(d.divergence_count).toBe(0);
    expect(d.counts["delegate-extra"]).toBe(1);
    expect(d.counts["delegate-on-demand-resting"]).toBe(1);
    for (const f of d.flags)
      expect(INFORMATIONAL_FLAG_KINDS).toContain(f.kind);
    const human = formatDelegate({ cmd: "doctor", ok: true,
      hosts: [{ host: "cloudzy", ok: true, counts: d.counts, flags: d.flags }] });
    expect(human).toContain("◆ delegate-on-demand-resting");
    expect(human).not.toContain("▲");
  });
  test("spot compare: unit mismatch + https down", () => {
    const s = compareSpot(mkReport(), { disk_free_bytes: 41,
      units: { alpha: false }, https: { "alpha.preview.example": 0 } });
    expect(s.ok).toBe(false);
    expect(s.mismatches.length).toBe(2);
    expect(compareSpot(mkReport(), { disk_free_bytes: 40,
      units: { alpha: true }, https: { "a.example": 200 } }).ok).toBe(true);
  });
});

describe("delegate verb cli", () => {
  const now = new Date("2026-12-21T10:30:00Z");
  const opts = { registry, now, pinFile: "/nonexistent/delegate-keys.json",
    reportFor: (h) => h === "cloudzy" ? mkReport() : null };
  test("status both hosts: divergence/disk whole percentages, no-report flagged", async () => {
    const out = await delegateCli(["status"], opts);
    expect(out.cmd).toBe("status");
    expect(out.ok).toBe(false); // ec2 no report
    const [cloudzy, ec2] = out.hosts;
    expect(cloudzy.host).toBe("cloudzy");
    expect(cloudzy.ok).toBe(true);
    expect(cloudzy.divergence_count).toBe(0);
    expect(cloudzy.divergence_percent).toBe(0);
    expect(cloudzy.disk_free_percent).toBe(40);
    expect(cloudzy.applied_entries).toBe(2);
    expect(cloudzy.desired_entries).toBe(2);
    expect(ec2.counts).toEqual({ "delegate-no-report": 1 });
    const human = formatDelegate(out);
    expect(human).toContain("cloudzy: ok=true divergence=0 (0%) disk_free=40%");
    expect(human).toContain("ec2: ok=false");
  });
  test("doctor single host + fractional disk percent rounded whole", async () => {
    const frac = mkReport({ disk: { mount: "/", total_bytes: 1000,
      free_bytes: 406, used_bytes: 594, free_percent: 40.6 } });
    const out = await delegateCli(["doctor", "cloudzy"],
      { ...opts, reportFor: () => frac });
    expect(out.hosts.length).toBe(1);
    expect(out.hosts[0].disk_free_percent).toBe(41);
    expect(formatDelegate(out)).toContain("delegate-extra");
  });
  test("ingest uses injected ingest, unknown subcommand usage error", async () => {
    const seen = [];
    const out = await delegateCli(["ingest", "cloudzy"], { ...opts,
      ingest: async (host, desired) => { seen.push([host, desired.entries.length]);
        return { report: mkReport(), fetch_error: null, refresh_error: null }; } });
    expect(seen).toEqual([["cloudzy", 2]]);
    expect(out.ok).toBe(true);
    const bad = await delegateCli(["frobnicate"], opts);
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("casu delegate list");
  });
});

describe("divergence baseline (spec slice 1, offline fixtures)", () => {
  const now = new Date("2026-12-26T18:00:00Z");
  const entry = (over = {}) => ({ host: "cloudzy", entry: "alpha/alpha@prod",
    kind: "dir-missing", reason: "one-box migration fixture",
    owner: "infrastructure", recorded: "2026-12-26", expiry: "2027-01-09", ...over });
  const baseline = [entry(), entry({ kind: "unit-inactive" })];
  const observed = [{ id: "alpha/alpha@prod", issue: "dir-missing" },
    { id: "alpha/alpha@prod", issue: "unit-inactive" }];

  test("observed == baseline unexpired: ok, acknowledged counted not listed", () => {
    const d = classifyDivergences({ host: "cloudzy", observed, baseline, now });
    expect(d.ok).toBe(true);
    expect(d.acknowledged_count).toBe(2);
    expect(d.new).toEqual([]);
    expect(d.expired).toEqual([]);
    expect(d.resolved).toEqual([]);
    expect(d.new).toEqual([]); // acknowledged counted, not listed
  });

  test("one extra observed: ok=false, named new, acknowledged still count-only", () => {
    const d = classifyDivergences({ host: "cloudzy", baseline, now,
      observed: [...observed, { id: "beta/beta@preview", issue: "dir-missing" }] });
    expect(d.ok).toBe(false);
    expect(d.new).toEqual([{ id: "cloudzy/beta/beta@preview/dir-missing", host: "cloudzy",
      entry: "beta/beta@preview", kind: "dir-missing" }]);
    expect(d.acknowledged_count).toBe(2);
  });

  test("baseline past expiry still observed: ok=false, named expired", () => {
    const d = classifyDivergences({ host: "cloudzy", observed, baseline,
      now: new Date("2027-01-10T00:00:01Z") });
    expect(d.ok).toBe(false);
    expect(d.expired.map((e) => e.id).sort()).toEqual(
      ["cloudzy/alpha/alpha@prod/dir-missing", "cloudzy/alpha/alpha@prod/unit-inactive"]);
    expect(d.acknowledged_count).toBe(0);
    // expiry day itself still acknowledged
    expect(classifyDivergences({ host: "cloudzy", observed, baseline,
      now: new Date("2027-01-09T23:00:00Z") }).ok).toBe(true);
  });

  test("no longer observed: resolved once, silent after baseline edit", () => {
    const d = classifyDivergences({ host: "cloudzy", baseline, now,
      observed: [observed[0]] });
    expect(d.ok).toBe(true);
    expect(d.resolved.map((e) => e.id)).toEqual(["cloudzy/alpha/alpha@prod/unit-inactive"]);
    const pruned = baseline.filter((e) => e.kind !== "unit-inactive");
    const next = classifyDivergences({ host: "cloudzy", baseline: pruned, now,
      observed: [observed[0]] });
    expect(next.resolved).toEqual([]);
    expect(next.ok).toBe(true);
  });

  test("validation rejects missing reason and missing expiry (and >45d)", () => {
    expect(validateBaseline([entry({ reason: "" })]).ok).toBe(false);
    expect(validateBaseline([entry({ reason: undefined })]).errors.join())
      .toContain("reason required");
    expect(validateBaseline([entry({ expiry: undefined })]).errors.join())
      .toContain("expiry required");
    expect(validateBaseline([entry({ expiry: "2027-03-01" })]).ok).toBe(false);
    expect(validateBaseline(baseline).ok).toBe(true);
    // invalid baseline acknowledges nothing
    const d = classifyDivergences({ host: "cloudzy", observed, now,
      baseline: [entry({ reason: "" })] });
    expect(d.ok).toBe(false);
    expect(d.acknowledged_count).toBe(0);
    expect(d.new.length).toBe(2);
  });

  test("other host's entries never acknowledge this host", () => {
    const d = classifyDivergences({ host: "ec2", observed, baseline, now });
    expect(d.ok).toBe(false);
    expect(d.new.length).toBe(2);
    expect(d.resolved).toEqual([]);
  });

  test("seeded record: valid; v2 placement leaves nothing on cloudzy", () => {
    const seed = loadBaseline();
    expect(validateBaseline(seed)).toEqual({ ok: true, errors: [] });
    expect(seed).toEqual([]); // registry v2: no component-environment placed on cloudzy
  });

  test("doctor/ingest slice 2: ok=no new/expired, acknowledged counted, --full-divergence old form", async () => {
    const r = mkReport({ now });
    r.sections[2].data.entries[0].dir_exists = false;
    r.sections[2].data.entries[0].unit_active = false;
    r.sections[2].evidence_hash = evidenceHash(r.sections[2].data);
    const d = delegateDoctor({ desired, report: r, now, baseline });
    expect(d.divergence_diff.ok).toBe(true);
    expect(d.divergence_diff.acknowledged_count).toBe(2);
    expect(d.ok).toBe(true); // slice 2: acknowledged debt is not red
    expect(d.flags.find((f) => f.kind === "delegate-divergence")).toBeUndefined();
    const full = delegateDoctor({ desired, report: r, now, baseline: null });
    expect(full.ok).toBe(false);
    expect(full.flags.find((f) => f.kind === "delegate-divergence").divergence.length).toBe(2);
    const out = await delegateCli(["ingest", "cloudzy"],
      { registry, now, pinFile: "/nonexistent/delegate-keys.json", baseline,
        ingest: async () => ({ report: r, fetch_error: null, refresh_error: null }) });
    expect(out.hosts[0].divergence_diff.counts)
      .toEqual({ new: 0, resolved: 0, expired: 0, acknowledged: 2 });
    expect(out.hosts[0].divergence_count).toBe(2);
    expect(out.ok).toBe(true);
    const fullOut = await delegateCli(["ingest", "cloudzy", "--full-divergence"],
      { registry, now, pinFile: "/nonexistent/delegate-keys.json", baseline,
        ingest: async () => ({ report: r, fetch_error: null, refresh_error: null }) });
    expect(fullOut.ok).toBe(false);
    expect(fullOut.hosts[0].divergence_diff).toBeUndefined();
  });
});

describe("expected-inactive desired state (migration reconcile)", () => {
  const reg = (ei) => ({ projects: { gamma: { components: [{ name: "gamma",
    environments: { prod: env(null, { pool: "dedicated", host: "ec2", unit: "gamma", dir: "/home/ubuntu/gamma" },
      { expected_inactive: ei }) } }] } } });
  const absentReport = (desired, now) => buildReport({
    delegateId: "ec2", host: "ec2", desired, privatePem: keys.private_pem,
    disk: { mount: "/", total_bytes: 100, free_bytes: 40, used_bytes: 60, free_percent: 40 },
    services: { running: [], failed: [], running_count: 0, failed_count: 0 },
    applied: { entries: [{ id: "gamma/gamma@prod", remote_dir: "/home/ubuntu/gamma",
      dir_exists: false, deploy_token_hash: null, unit: "gamma",
      unit_active: false, host: null }],
      extra_units: [], extra_units_count: 0 }, now });

  test("declared + unexpired: informational, no divergence, ok", () => {
    const now = new Date("2026-12-31T10:00:00Z");
    const d = desiredForHost(reg({ host: "ec2", reason: "migration pending",
      until: "2027-01-14" }), "ec2");
    expect(d.entries[0].expected_inactive.until).toBe("2027-01-14");
    const doc = delegateDoctor({ desired: d, report: absentReport(d, now), now, baseline: [] });
    expect(doc.ok).toBe(true);
    expect(doc.divergence_count).toBe(0);
    expect(doc.flags.map((f) => f.kind)).toContain("delegate-expected-inactive");
  });

  test("expired declaration: divergence returns, expiry named", () => {
    const now = new Date("2027-01-15T10:00:00Z");
    const d = desiredForHost(reg({ host: "ec2", reason: "migration pending",
      until: "2027-01-14" }), "ec2");
    const doc = delegateDoctor({ desired: d, report: absentReport(d, now), now, baseline: [] });
    expect(doc.ok).toBe(false);
    const div = doc.flags.find((f) => f.kind === "delegate-divergence-new");
    expect(div.divergence.map((x) => x.id).sort())
      .toEqual(["ec2/gamma/gamma@prod/dir-missing", "ec2/gamma/gamma@prod/unit-inactive"]);
  });

  test("other-host declaration ignored; malformed fails loud", () => {
    const d = desiredForHost(reg({ host: "cloudzy", reason: "x",
      until: "2027-01-14" }), "ec2");
    expect(d.entries[0].expected_inactive).toBeUndefined();
    expect(() => desiredForHost(reg({ host: "ec2", until: "2027-01-14" }), "ec2"))
      .toThrow(/reason/);
  });
});
