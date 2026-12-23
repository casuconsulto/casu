import { test, expect } from "bun:test";
import { triageBox, triageServices, triageLogs, triageDoctor,
  triageCli, formatTriage } from "../src/triage.js";

const status = { generated_at: "2026-12-23T06:44:16Z",
  host: { loadavg: [0.1, 0.2, 0.3], load_per_core: 0.05, cpu_count: 2,
    mem_total_kb: 1048576, mem_available_kb: 524288,
    mem_available_ratio: 0.5, disk_free_ratio: 0.4, disk_free: 100 },
  processes_total: 90, rss_kb_total: 123, units_running: 60,
  units_failed: [] };
const audit = { collectors: { memory: { age_seconds: 60,
  values: { swap_total_kb: 2097148, swap_free_kb: 1048576 } } } };

function fakeFetch(map) {
  return async (url) => {
    for (const [k, v] of Object.entries(map))
      if (url.includes(k))
        return { status: 200, json: async () => v };
    return { status: 404, json: async () => ({}) };
  };
}
const fetchOk = fakeFetch({ "status.json": status, "audit.json": audit,
  "units.json": { generated_at: status.generated_at, running_count: 2,
    running: ["a.service", "b.service"], failed: ["c.service"] },
  "logs.json": { generated_at: status.generated_at, items: [
    { project: "elicit", file: "app.log", bytes: 10, mtime: "t" },
    { project: "other", file: "x.log", bytes: 1, mtime: "t" }] } });

test("box joins status + swap, labels age + gaps", async () => {
  const out = await triageBox({ host: "ec2", fetch: fetchOk,
    now: Date.parse("2026-12-23T06:45:16Z") });
  expect(out.ok).toBe(true);
  expect(out.hosts.ec2.age_seconds).toBe(60);
  expect(out.hosts.ec2.swap.swap_used_kb).toBe(2097148 - 1048576);
  expect(out.gaps.join(" ")).toContain("caddy-error-rates");
  expect(formatTriage(out)).toContain("● ec2");
});

test("unreachable host is named, never fabricated", async () => {
  const out = await triageBox({ host: "cloudzy",
    fetch: async () => { throw new Error("down"); } });
  expect(out.ok).toBe(false);
  expect(out.hosts.cloudzy.error).toBe("unreachable");
  const doc = await triageDoctor({ host: "cloudzy",
    fetch: async () => { throw new Error("down"); } });
  expect(doc.flags[0].kind).toBe("triage-host-unreachable");
});

test("services failed first-class, logs match + tail gap", async () => {
  const svc = await triageServices({ host: "ec2", fetch: fetchOk });
  expect(svc.hosts.ec2.failed).toEqual(["c.service"]);
  const logs = await triageLogs("elicit.service",
    { host: "ec2", fetch: fetchOk });
  expect(logs.hosts.ec2.matches.length).toBe(1);
  expect(logs.tail).toBeNull();
  expect(logs.gaps[0]).toContain("log-tail");
});

test("cli usage errors named", async () => {
  expect((await triageCli(["nope"])).ok).toBe(false);
  expect((await triageCli(["logs"])).ok).toBe(false);
  expect((await triageCli(["box", "--host", "mars"],
    { fetch: fetchOk })).ok).toBe(false);
});
