import { describe, expect, test } from "bun:test";
import { buildReport, canonical, classifyDivergences, compareSpot, DELEGATE_HOSTS, delegateCli, delegateDoctor, formatDelegate,
  desiredForHost, evidenceHash, keygen, loadBaseline, parseUnits, redact, spotSampleUrls, spotUrlsForEntry,
  unitForSpec, validateBaseline, validateReport, verifyReport } from "../src/delegate.js";

const registry = { projects: {
  alpha: { channels: ["service"], preview_host: "alpha.preview.example",
    preview_mode: "manual", verify_urls: ["https://alpha.example/"],
    service: { ssh_host: "tacitus@cloud.casuconsulto.click",
      unit: { name: "alpha" }, remote_dir: "/srv/projects/alpha" } },
  beta: { channels: ["preview"], preview_mode: "generic",
    preview_label: "beta", preview_host: "beta.preview.example" },
  gamma: { channels: ["service"],
    service: { ssh_host: "ubuntu@54.204.96.124", unit: "gamma",
      remote_dir: "/home/ubuntu/gamma" } },
  delta: { channels: ["service", "preview"], preview_mode: "service-instance",
    preview_host: "delta.preview.example",
    service: { ssh_host: "ubuntu@54.204.96.124",
      remote_dir: "/home/ubuntu/delta", unit_file: "api/delta-api.service",
      sync_sets: [{ src: ["api/app.py", "api/delta-api.service"] }] },
    preview_service: { ssh_host: "ubuntu@54.204.96.124",
      unit: { name: "delta-preview" }, remote_dir: "/home/ubuntu/delta-preview" } },
} };
const desired = desiredForHost(registry, "cloudzy");
const keys = keygen();
const mkReport = (over = {}) => buildReport({
  delegateId: "cloudzy", host: "cloudzy", desired,
  privatePem: keys.private_pem,
  disk: { mount: "/", total_bytes: 100, free_bytes: 40, used_bytes: 60, free_percent: 40 },
  services: { running: ["alpha", "cron"], failed: [], running_count: 2, failed_count: 0 },
  applied: { entries: [
    { name: "alpha", remote_dir: "/srv/projects/alpha", dir_exists: true,
      deploy_token_hash: "abc123", unit: "alpha", unit_active: true,
      preview_host: "alpha.preview.example", canonical_host: null },
    { name: "beta", remote_dir: "/srv/preview/beta", dir_exists: true,
      deploy_token_hash: null, unit: null, unit_active: null,
      preview_host: "beta.preview.example", canonical_host: null }],
    extra_units: ["cron"], extra_units_count: 1 },
  now: new Date("2026-12-21T10:00:00Z"), ...over });

describe("delegate schema v1", () => {
  test("desired picks cloudzy + generic, excludes ec2", () => {
    expect(desired.entries.map((e) => e.name)).toEqual(["alpha", "beta"]);
    expect(desired.entries[1].remote_dir).toBe("/srv/preview/beta");
    expect(desired.desired_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("desired ec2 picks ec2 entries only, unit from unit_file", () => {
    const ec2 = desiredForHost(registry, "ec2");
    expect(ec2.host).toBe("ec2");
    expect(ec2.entries.map((e) => e.name)).toEqual(["delta", "gamma"]);
    // service unit_file wins over preview unit; name never guessed
    expect(ec2.entries[0].unit).toBe("delta-api");
    expect(ec2.entries[1].unit).toBe("gamma");
    expect(ec2.desired_hash).not.toBe(desired.desired_hash);
  });

  test("desired: generic preview with service on other host expects no unit here", () => {
    // elicit shape (wave3 2026-12-31): service migrated ec2, generic
    // preview stays cloudzy — cloudzy entry is static, unit null.
    const reg = { projects: { moved: { channels: ["dev", "service"],
      preview_mode: "generic", preview_label: "moved",
      preview_host: "moved.preview.example",
      service: { ssh_host: "ubuntu@54.204.96.124", unit: "moved",
        remote_dir: "/srv/projects/moved" } } } };
    const cz = desiredForHost(reg, "cloudzy").entries[0];
    expect(cz.unit).toBe(null);
    expect(cz.remote_dir).toBe(null);
    const ec2 = desiredForHost(reg, "ec2").entries[0];
    expect(ec2.unit).toBe("moved");
    expect(ec2.remote_dir).toBe("/srv/projects/moved");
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
      tenant: { lazy: { mode: "lazy-module", host_unit: "host-router" },
        service: { ssh_host: "ubuntu@54.204.96.124", unit: "lazy-python-host",
          remote_dir: "/home/ubuntu/tenant" } },
      sock: { lazy: { mode: "socket-activated" },
        preview_service: { ssh_host: "ubuntu@54.204.96.124",
          unit: { name: "sock-preview" }, socket: { name: "sock-preview" },
          remote_dir: "/home/ubuntu/sock" } },
      old: { retired: true,
        service: { ssh_host: "ubuntu@54.204.96.124", unit: "old",
          remote_dir: "/home/ubuntu/old" } },
    } };
    const ec2 = desiredForHost(reg, "ec2");
    expect(ec2.entries.map((e) => [e.name, e.unit])).toEqual([
      ["sock", "sock-preview.socket"], ["tenant", "host-router"]]);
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
    expect(DELEGATE_HOSTS.ec2.target).toBe("ubuntu@54.204.96.124");
  });

  test("spot urls come from declared verify urls, not nominal preview_host", () => {
    // manual entry: preview_host may be phantom (no vhost); only the
    // manifest-declared verify url is spot-checkable truth.
    expect(spotUrlsForEntry(registry.projects.alpha))
      .toEqual(["https://alpha.example/"]);
    const alpha = desired.entries.find((e) => e.name === "alpha");
    expect(alpha.preview_mode).toBe("manual");
    expect(alpha.spot_urls).toEqual(["https://alpha.example/"]);
    expect(spotUrlsForEntry({ preview_host: "x.preview.example" })).toEqual([]);
    expect(spotSampleUrls([
      { spot_urls: ["https://a.example/", "https://a.example/2"] },
      { preview_host: "phantom.preview.example", preview_mode: "manual" },
      { preview_host: "real.preview.example", preview_mode: "generic" },
    ])).toEqual(["https://a.example/", "https://real.preview.example/"]);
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
  const entry = (over = {}) => ({ host: "cloudzy", entry: "alpha",
    kind: "dir-missing", reason: "one-box migration fixture",
    owner: "infrastructure", recorded: "2026-12-26", expiry: "2027-01-09", ...over });
  const baseline = [entry(), entry({ kind: "unit-inactive" })];
  const observed = [{ name: "alpha", issue: "dir-missing" },
    { name: "alpha", issue: "unit-inactive" }];

  test("observed == baseline unexpired: ok, acknowledged counted not listed", () => {
    const d = classifyDivergences({ host: "cloudzy", observed, baseline, now });
    expect(d.ok).toBe(true);
    expect(d.acknowledged_count).toBe(2);
    expect(d.new).toEqual([]);
    expect(d.expired).toEqual([]);
    expect(d.resolved).toEqual([]);
    expect(JSON.stringify(d)).not.toContain("alpha/dir-missing\""); // no acknowledged list
  });

  test("one extra observed: ok=false, named new, acknowledged still count-only", () => {
    const d = classifyDivergences({ host: "cloudzy", baseline, now,
      observed: [...observed, { name: "beta", issue: "dir-missing" }] });
    expect(d.ok).toBe(false);
    expect(d.new).toEqual([{ id: "cloudzy/beta/dir-missing", host: "cloudzy",
      entry: "beta", kind: "dir-missing" }]);
    expect(d.acknowledged_count).toBe(2);
  });

  test("baseline past expiry still observed: ok=false, named expired", () => {
    const d = classifyDivergences({ host: "cloudzy", observed, baseline,
      now: new Date("2027-01-10T00:00:01Z") });
    expect(d.ok).toBe(false);
    expect(d.expired.map((e) => e.id).sort()).toEqual(
      ["cloudzy/alpha/dir-missing", "cloudzy/alpha/unit-inactive"]);
    expect(d.acknowledged_count).toBe(0);
    // expiry day itself still acknowledged
    expect(classifyDivergences({ host: "cloudzy", observed, baseline,
      now: new Date("2027-01-09T23:00:00Z") }).ok).toBe(true);
  });

  test("no longer observed: resolved once, silent after baseline edit", () => {
    const d = classifyDivergences({ host: "cloudzy", baseline, now,
      observed: [observed[0]] });
    expect(d.ok).toBe(true);
    expect(d.resolved.map((e) => e.id)).toEqual(["cloudzy/alpha/unit-inactive"]);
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

  test("seeded record: cloudzy 14 exp 2027-01-09, ec2 resolved 2026-12-28, valid", () => {
    const seed = loadBaseline();
    expect(validateBaseline(seed)).toEqual({ ok: true, errors: [] });
    const cz = seed.filter((e) => e.host === "cloudzy");
    const ec = seed.filter((e) => e.host === "ec2");
    expect(cz.length).toBe(14);
    expect(ec.length).toBe(0); // host_unit/socket desired model fixed the cause
    expect(new Set(cz.map((e) => e.entry))).toEqual(new Set(
      ["daily", "dashboard", "music", "projects-hub", "rng", "themes", "vault"]));
    expect(cz.every((e) => e.expiry === "2027-01-09")).toBe(true);
    expect(seed.every((e) => e.reason && e.owner && e.recorded === "2026-12-26")).toBe(true);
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
  const reg = (ei) => ({ projects: { gamma: { channels: ["service"],
    delegate_expected_inactive: ei,
    service: { ssh_host: "ubuntu@54.204.96.124", unit: "gamma",
      remote_dir: "/home/ubuntu/gamma" } } } });
  const absentReport = (desired, now) => buildReport({
    delegateId: "ec2", host: "ec2", desired, privatePem: keys.private_pem,
    disk: { mount: "/", total_bytes: 100, free_bytes: 40, used_bytes: 60, free_percent: 40 },
    services: { running: [], failed: [], running_count: 0, failed_count: 0 },
    applied: { entries: [{ name: "gamma", remote_dir: "/home/ubuntu/gamma",
      dir_exists: false, deploy_token_hash: null, unit: "gamma",
      unit_active: false, preview_host: null, canonical_host: null }],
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
      .toEqual(["ec2/gamma/dir-missing", "ec2/gamma/unit-inactive"]);
  });

  test("other-host declaration ignored; malformed fails loud", () => {
    const d = desiredForHost(reg({ host: "cloudzy", reason: "x",
      until: "2027-01-14" }), "ec2");
    expect(d.entries[0].expected_inactive).toBeUndefined();
    expect(() => desiredForHost(reg({ host: "ec2", until: "2027-01-14" }), "ec2"))
      .toThrow(/reason/);
  });
});
