import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { hostFor, docsState, gateEvaluation, evaluateDeploy, deployProject, rollbackProject, runTests } from "../src/deploy.js";
import { env, proj } from "./registry-fixture.js";

const entry = proj("infra", {
  prod: env("infra.casuconsulto.click"),
  preview: env("infra.preview.casuconsulto.click", { tenancy: "on-demand" }),
  dev: env("infra.dev.casuconsulto.click", { tenancy: "on-demand",
    service: { ssh_host: "tacitus@cloud.casuconsulto.click",
      unit: { exec_start: ["x", "--port", "8096"] } } }) },
  { label: "infra", source_dir: "~/workspace/casu" });
const registry = { projects: { infra: entry } };
const green = { ran: true, pass: 20, fail: 0, suites: [{ suite: "bun", pass: 20, fail: 0 }] };
const red = { ran: true, pass: 19, fail: 1, suites: [{ suite: "bun", pass: 19, fail: 1 }] };
const docsOk = { index: true, readme: true, docs: true, stale: false };
const docsBad = { index: false, readme: false, docs: false, stale: true, staleDetail: "stale" };

test("host naming three environments", () => {
  expect(hostFor(entry, "infra", "dev")).toBe("infra.dev.casuconsulto.click");
  expect(hostFor(entry, "infra", "preview")).toBe("infra.preview.casuconsulto.click");
  expect(hostFor(entry, "infra", "prod")).toBe("infra.casuconsulto.click");
  expect(hostFor({}, "x", "dev")).toBe("x.dev.casuconsulto.click");
});
test("dev unlimited nag, never blocks on tests/docs", () => {
  const g = gateEvaluation({ env: "dev", entry, flags: [], tests: red, docs: docsBad });
  expect(g.blockers).toEqual([]);
  expect(g.nags.map((n) => n.kind)).toContain("failing-tests");
  expect(g.nags.map((n) => n.kind)).toContain("stale-docs");
  const noChannel = gateEvaluation({ env: "dev", entry: proj("x", { preview: env("x.preview.example", { tenancy: "on-demand" }) }), flags: [], tests: green, docs: docsOk });
  expect(noChannel.blockers[0].kind).toBe("no-dev-channel");
});
test("preview requires oz approval, flags generous deadline", () => {
  const unapproved = gateEvaluation({ env: "preview", entry, flags: [], tests: red, docs: docsBad });
  expect(unapproved.blockers[0].kind).toBe("oz-approval-required");
  const approved = gateEvaluation({ env: "preview", entry, flags: [], tests: red, docs: docsBad, approved: "oz 2026-12-19" });
  expect(approved.blockers).toEqual([]);
  expect(approved.flags[0].deadline).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});
test("preview standing approval in manifest needs no per-deploy approval", () => {
  const standing = { ...entry, deploy_standing_approval: {
    envs: ["preview", "prod"], by: "oz", date: "2026-12-29",
    words: "casu deploy tacitus should not require my approval" } };
  const g = gateEvaluation({ env: "preview", entry: standing, flags: [], tests: green, docs: docsOk });
  expect(g.blockers).toEqual([]);
  expect(g.approved).toContain("standing approval (oz 2026-12-29");
  const wrongEnv = gateEvaluation({ env: "preview",
    entry: { ...entry, deploy_standing_approval: { envs: ["prod"], by: "oz", date: "2026-12-29", words: "x" } },
    flags: [], tests: green, docs: docsOk });
  expect(wrongEnv.blockers[0].kind).toBe("oz-approval-required");
});
test("runTests finds battery one level up from source subdir", () => {
  const root = mkdtempSync(join(tmpdir(), "casu-tests-"));
  mkdirSync(join(root, "site")); mkdirSync(join(root, "site", "tests")); mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "tests/test_x.py"), "import unittest\nclass T(unittest.TestCase):\n    def test_ok(self): self.assertTrue(True)\n");
  const r = runTests(join(root, "site"));
  expect(r.ran).toBe(true);
  expect(r.pass).toBe(1);
  expect(r.fail).toBe(0);
});
test("prod strict block failing tests + missing/stale docs", () => {
  const g = gateEvaluation({ env: "prod", entry, flags: [], tests: red, docs: docsBad });
  expect(g.blockers.map((b) => b.kind)).toEqual(
    expect.arrayContaining(["failing-tests", "missing-index", "missing-docs", "stale-docs"]));
  const clear = gateEvaluation({ env: "prod", entry, flags: [], tests: green, docs: docsOk });
  expect(clear.blockers).toEqual([]);
});
test("docsState stale detection", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-docs-"));
  mkdirSync(join(dir, "docs")); mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "index.md"), "x"); writeFileSync(join(dir, "README.md"), "x");
  writeFileSync(join(dir, "docs/code.md"), "x");
  writeFileSync(join(dir, "src/a.js"), "x");
  expect(docsState(dir).index).toBe(true);
  expect(typeof docsState(dir).stale).toBe("boolean");
});
const fakeDriver = (token) => (cmd, args) => {
  expect(args).toContain("--channel");
  return { status: 0, stdout: JSON.stringify({ ok: true, deployed: true, channel: args[args.indexOf("--channel") + 1],
    environment: "preview", deploy_token: token, token_verified: true, verified_live: true,
    deployment_url: "https://infra.preview.casuconsulto.click/", request_id: "r1", decision: "approved", charge: "unbudgeted", warnings: [] }), stderr: "" };
};
const fakeFetch = (token) => async (url) => ({
  status: 200,
  text: async () => url.endsWith(".deploy-token") ? `token=${token}\n` : JSON.stringify({ ok: true }),
});
test("preview deploy routes driver, token+health verified, audit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-audit-"));
  const log = join(dir, "audit.jsonl");
  const r = await deployProject(registry, "infra", "preview", {
    approved: "oz approved stage1 2026-12-19 17:29 cst", tests: green, docs: docsOk, flags: [],
    spawn: fakeDriver("infra-abc"), fetchImpl: fakeFetch("infra-abc"), auditLog: log });
  expect(r.ok).toBe(true);
  expect(r.verification.public.token_matches_driver).toBe(true);
  expect(readFileSync(log, "utf8")).toContain('"verb":"deploy"');
});
test("dev deploy public dns owed falls back box-local labeled", async () => {
  const r = await deployProject(registry, "infra", "dev", {
    tests: red, docs: docsBad, flags: [], spawn: fakeDriver("infra-dev1"),
    fetchImpl: async () => { throw new Error("ENOTFOUND"); },
    localVerify: () => ({ attempted: true, scope: "box-local", token_observed: "infra-dev1", health_ok: true }),
    noAudit: true });
  expect(r.ok).toBe(true);
  expect(r.nags.length).toBeGreaterThan(0);
  expect(r.verification.owed[0]).toContain("dns/cert owed");
  expect(r.verdict).toContain("box-local");
});
test("prod deploy never flips canonical stage1, blocked or clear", async () => {
  const blocked = await deployProject(registry, "infra", "prod", { tests: red, docs: docsBad, flags: [], noAudit: true, dnsObserve: async () => ({ a: ["172.86.85.253"], cname: [] }) });
  expect(blocked.deployed).toBe(false);
  expect(blocked.verdict).toBe("prod blocked");
  const clear = await deployProject(registry, "infra", "prod", { tests: green, docs: docsOk, flags: [], noAudit: true, dnsObserve: async () => ({ a: ["172.86.85.253"], cname: [] }) });
  expect(clear.deployed).toBe(false);
  expect(clear.canonical_flip).toContain("withheld");
});
test("rollback redeploys, token changes, audit linked", async () => {
  let calls = 0;
  const fetchImpl = async (url) => ({ status: 200, text: async () =>
    url.endsWith(".deploy-token") ? `token=${calls++ === 0 ? "infra-old" : "infra-new"}\n` : JSON.stringify({ ok: true }) });
  const r = await rollbackProject(registry, "infra", "preview", {
    tests: green, docs: docsOk, flags: [], spawn: fakeDriver("infra-new"), fetchImpl, noAudit: true });
  expect(r.ok).toBe(true);
  expect(r.rollback_of_token).toBe("infra-old");
  expect(r.token_changed).toBe(true);
});
test("--source forwards to driver, not just gates", async () => {
  let seen = null;
  const spawn = (cmd, args) => { seen = args;
    return fakeDriver("infra-src")(cmd, args); };
  const r = await deployProject(registry, "infra", "dev", {
    source: "/tmp/clean-worktree", tests: green, docs: docsOk,
    flags: [], spawn, fetchImpl: fakeFetch("infra-src"),
    noAudit: true });
  expect(r.ok).toBe(true);
  expect(seen[seen.indexOf("--source") + 1]).toBe("/tmp/clean-worktree");
});
test("evaluate unknown project errors plainly", () => {
  expect(evaluateDeploy(registry, "nope", "dev").error).toContain("unknown project");
});
