import { describe, expect, test } from "bun:test";
import { classifyEntry, evaluateGuardrails, evaluateTriggers, hostingFor,
  migrationPlan, registryInventory, unregisteredStructure } from "../src/migration.js";
import { collectProblems } from "../src/problems.js";
import { env, proj } from "./registry-fixture.js";

const placed = (host) => ({ placement: { pool: "shared-services", host } });
const registry = { projects: {
  staticky: proj("staticky", { preview: env("staticky.preview.casuconsulto.click",
    { mode: "generic", label: "staticky", tenancy: "on-demand" }) }),
  shimmy: proj("shimmy", { prod: env("shimmy.casuconsulto.click",
    { ...placed("cloudzy"),
      service: { ssh_host: "tacitus@cloud.casuconsulto.click", remote_dir: "/srv/vercel-shim/shimmy" } }) }),
  prevsvc: proj("prevsvc", { preview: env("prevsvc.preview.casuconsulto.click",
    { mode: "service", tenancy: "on-demand", ...placed("cloudzy"),
      service: { ssh_host: "tacitus@cloud.casuconsulto.click" } }) }),
  apisvc: proj("apisvc", { prod: env(null,
    { service: { ssh_host: "ubuntu@54.204.96.124", remote_dir: "/home/ubuntu/apisvc" } }) }),
  kinesys: proj("kinesys", { preview: env("kinesys.preview.casuconsulto.click",
    { mode: "generic", label: "kinesys", tenancy: "on-demand" }) }),
  mystery: proj("mystery", { preview: env(null,
    { mode: "manual", tenancy: "on-demand", ...placed(null) }) }),
} };
const bundle = (label, host, extra = {}) => ({ label, live: true, fetched_at: "2026-12-19T23:49:00Z",
  endpoint: `https://example/${label}/status.json`,
  status: { ok: true, host_label: label, generated_at: "2026-12-19T23:49:00Z", host,
    structure_count: 2, processes_total: 10, units_running: 5, units_failed: [], ...extra },
  structure: { exists: true, count: 2, items: [{ name: "projects/bownser" }, { name: "preview/staticky" }] },
  processes: { total: 10, by_name: { python3: 3 } }, stores: { items: [] }, logs: { items: [] },
  units: { running: [], failed: [] } });
const ec2Host = { loadavg: [0, 0, 0], cpu_count: 2, load_per_core: 0, disk_total: 100, disk_free: 20,
  disk_free_ratio: 0.2, mem_total_kb: 931292, mem_available_kb: 279000, mem_available_ratio: 0.3 };
const czHost = { loadavg: [2.6, 2.5, 2.8], cpu_count: 1, load_per_core: 2.6, disk_total: 100, disk_free: 21,
  disk_free_ratio: 0.21, mem_total_kb: 984532, mem_available_kb: 305000, mem_available_ratio: 0.31 };

describe("stage4 hosting classification", () => {
  test("host labels from manifest ssh/preview mode", () => {
    expect(hostingFor("shimmy", registry.projects.shimmy)).toBe("cloudzy");
    expect(hostingFor("apisvc", registry.projects.apisvc)).toBe("ec2");
    expect(hostingFor("staticky", registry.projects.staticky)).toBe("ec2");
    expect(hostingFor("mystery", registry.projects.mystery)).toBe("manual-unplaced");
  });
  test("waves: static first, shim set, preview service, heavy delegate, ec2 stay", () => {
    expect(classifyEntry("staticky", registry.projects.staticky).wave).toBe(0);
    expect(classifyEntry("shimmy", registry.projects.shimmy).route).toBe("ec2-shim-set");
    expect(classifyEntry("prevsvc", registry.projects.prevsvc).wave).toBe(2);
    expect(classifyEntry("kinesys", registry.projects.kinesys).route).toBe("delegate-vm");
    expect(classifyEntry("apisvc", registry.projects.apisvc).wave).toBe(0);
    expect(classifyEntry("mystery", registry.projects.mystery).wave).toBeNull();
    const inv = registryInventory(registry);
    expect(inv.counts).toEqual({ cloudzy: 2, ec2: 3, "manual-unplaced": 1 });
  });
});

describe("stage4 guardrails + triggers", () => {
  test("ec2 guardrails green at verified capacity, red when breached", () => {
    expect(evaluateGuardrails(bundle("ec2", ec2Host).status).ok).toBe(true);
    const bad = evaluateGuardrails(bundle("ec2", { ...ec2Host, mem_available_kb: 50000, load_per_core: 1.2, disk_free_ratio: 0.05 }).status);
    expect(bad.ok).toBe(false);
    expect(bad.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(["mem-available", "load-per-core", "disk-free"]);
  });
  test("cloudzy cpu saturation is watch, not immediate execution", () => {
    const t = evaluateTriggers({ ec2: bundle("ec2", ec2Host), cloudzy: bundle("cloudzy", czHost) });
    expect(t.immediate_risk).toBe(false);
    expect(t.watch.map((w) => w.id)).toContain("cloudzy-cpu-saturated");
    expect(t.verdict).toContain("no immediate risk proven");
  });
  test("failed units / unreachable cloudzy fire triggers", () => {
    const t1 = evaluateTriggers({ ec2: bundle("ec2", ec2Host),
      cloudzy: bundle("cloudzy", czHost, { units_failed: ["x.service"] }) });
    expect(t1.immediate_risk).toBe(true);
    const t2 = evaluateTriggers({ ec2: bundle("ec2", ec2Host),
      cloudzy: { label: "cloudzy", live: false, error: "timeout" } });
    expect(t2.fired.map((f) => f.id)).toContain("cloudzy-unreachable");
  });
  test("plan record: waves, unregistered structure, no execution mode", () => {
    const plan = migrationPlan(registry, { ec2: bundle("ec2", ec2Host), cloudzy: bundle("cloudzy", czHost) });
    expect(plan.mode).toContain("no migration execution");
    expect(plan.waves).toHaveLength(6);
    expect(plan.live.cloudzy.unregistered_structure).toEqual(["projects/bownser"]);
    expect(unregisteredStructure(registry, bundle("cloudzy", czHost))).toEqual(["projects/bownser"]);
    expect(plan.inputs_hash).toHaveLength(16);
  });
});

describe("stage4 problems source labels", () => {
  test("both hosts labeled; cloudzy overload band 0 with cloudzy source", () => {
    const r = collectProblems({ doctorResult: { items: [] }, registry,
      serverBundles: [bundle("ec2", ec2Host), bundle("cloudzy", czHost)] });
    const over = r.problems.find((p) => p.kind === "host-overloaded");
    expect(over).toBeTruthy();
    expect(over.band).toBe(0);
    expect(over.project).toBe("server-casu-cloudzy");
    expect(over.source).toBe("live-server-adapter:cloudzy");
    expect(r.sources.live).toContain("cloudzy server casu");
    expect(r.sources.live).toContain("ec2 server casu");
  });
});
