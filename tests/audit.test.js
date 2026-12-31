import { test, expect } from "bun:test";
import { COLLECTOR_IDS, HEAVY_COLLECTORS, auditReport, formatAudit } from "../src/audit.js";
import { registryDoctorPayload } from "../src/live.js";
import { evaluateWatch } from "../src/migration.js";
import { renderAuditSection, sparkText } from "../src/panel.js";
import { ROOT } from "../src/casu.js";
import { env, proj } from "./registry-fixture.js";

test("collector ids match spec, heavy labeled", () => {
  expect(COLLECTOR_IDS).toEqual(["specs", "memory", "cpu", "load", "uptime",
    "storage", "storage-audit", "historical"]);
  expect(HEAVY_COLLECTORS).toEqual(["storage-audit"]);
});

test("audit report cached latest, advice present", async () => {
  const report = await auditReport({ hosts: [] });
  expect(report.mode).toContain("cached latest");
  expect(report.advice).toContain("partial audits preferred");
  expect(formatAudit(report)).toContain("advised against");
});

test("registry doctor payload shape, stale threshold", () => {
  const registry = { path: "fixture", meta: { manifest_version: 1 }, projects: {
    casu: proj("casu", { prod: env("infra.casuconsulto.click") }, { source_dir: ROOT }) } };
  const payload = registryDoctorPayload(registry);
  expect(payload.stale_after_seconds).toBe(7200);
  expect(payload.status.projects).toBe(1);
  expect(payload.doctor.items[0].name).toBe("casu");
  expect(payload.generated_at).toMatch(/Z$/);
});

test("watch tripwire levels, distances, payment honesty", () => {
  const bundle = (host, failed = []) => ({ live: true, status: { host, units_failed: failed } });
  const ok = evaluateWatch({ ec2: bundle({}), cloudzy: bundle({
    load_per_core: 0.5, disk_free_ratio: 0.4, mem_available_ratio: 0.5 }) });
  expect(ok.overall).toBe("ok"); expect(ok.tripwire).toBe(false);
  expect(ok.signals.find((s) => s.id === "payment-failure").detail).toContain("no billing api");
  const near = evaluateWatch({ ec2: bundle({}), cloudzy: bundle({
    load_per_core: 1.8, disk_free_ratio: 0.13, mem_available_ratio: 0.4 }) });
  expect(near.overall).toBe("near"); expect(near.tripwire).toBe(true);
  expect(near.signals.find((s) => s.id === "storage").distance).toBeCloseTo(0.03);
  const fired = evaluateWatch({ ec2: bundle({}), cloudzy: { live: false, error: "timeout" } });
  expect(fired.overall).toBe("fired");
  expect(fired.verdict).toContain("no auto-migration");
  const sustained = evaluateWatch({ ec2: bundle({}),
    cloudzy: bundle({ load_per_core: 2.6, disk_free_ratio: 0.4, mem_available_ratio: 0.4 }, ["x.service"]),
    loadSeries: Array.from({ length: 10 }, () => ({ ts: new Date().toISOString(),
      values: { load_per_core: 2.6 } })) });
  expect(sustained.signals.find((s) => s.id === "load-sustained").level).toBe("fired");
});

test("panel audit section: unit tabbar, buttons, trend shape+number, spark", () => {
  const html = renderAuditSection({
    ec2: { live: true, fetched_at: "t", collectors: { load: {
      collector: "load", cost: "cheap", ok: true, description: "loadavg",
      last_run: "2026-12-20T20:00:00Z", age_seconds: 30, trigger: "scheduled",
      duration_ms: 2, values: { load_per_core: 0.5 },
      trend: { key: "load_per_core", last: 0.5, previous: 0.4, delta_previous: 0.1, spark: [0.4, 0.5] },
      detail: {} } } },
    cloudzy: { live: false, error: "Timeout" } });
  for (const marker of ["advised against",
    'data-audit-run="load"', 'data-audit-run="full"', "last run",
    "▲ +10% vs previous", 'data-audit-host-select',
    'class="unit-tabbar audit-tabbar"', 'data-audit-unit="dns"'])
    expect(html).toContain(marker);
  expect(html).not.toContain("partial audits preferred");
  expect(sparkText([1, 2, 3])).toContain("points=3");
  expect(sparkText([])).toContain("no points");
});
