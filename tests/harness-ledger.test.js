import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { harnessLedgerWiring } from "../src/casu.js";
import { env, proj } from "./registry-fixture.js";

const registryWith = (envFiles) => ({ projects: { infra: proj("infra", {
  prod: env("infra.example", { service: { env_files: envFiles } }),
  preview: env("infra.preview.example", { tenancy: "on-demand",
    service: { env_files: envFiles } }),
}) } });
const WIRED = [
  { local: "~/.config/casu/CASU_HARNESS_URL", env_var: "CASU_HARNESS_URL", required: true },
  { local: "~/.config/casu/HARNESS_OPERATOR_TOKEN", env_var: "CASU_HARNESS_TOKEN", required: true },
];

test("harness ledger wiring: missing env_files named as debt", () => {
  const r = harnessLedgerWiring(registryWith([]), { harnessEnvDir: "/nonexistent" });
  expect(r.configured).toBe(false);
  expect(r.flags[0].kind).toBe("harness-ledger-unconfigured");
  expect(r.missing).toContain("prod env_files CASU_HARNESS_URL");
  expect(r.missing).toContain("preview env_files CASU_HARNESS_TOKEN");
});

test("harness ledger wiring: wired registry + local files = configured", () => {
  const dir = mkdtempSync(join(tmpdir(), "hl-env-"));
  writeFileSync(join(dir, "CASU_HARNESS_URL"), "http://127.0.0.1:8085\n");
  writeFileSync(join(dir, "HARNESS_OPERATOR_TOKEN"), "not-a-real-token\n");
  const r = harnessLedgerWiring(registryWith(WIRED), { harnessEnvDir: dir });
  expect(r.configured).toBe(true);
  expect(r.flags).toEqual([]);
});

test("harness ledger wiring: wired registry, absent local file = debt, no values", () => {
  const dir = mkdtempSync(join(tmpdir(), "hl-env-"));
  const r = harnessLedgerWiring(registryWith(WIRED), { harnessEnvDir: dir });
  expect(r.configured).toBe(false);
  expect(r.missing).toContain("local file for CASU_HARNESS_TOKEN");
  expect(JSON.stringify(r)).not.toContain("127.0.0.1");
});
