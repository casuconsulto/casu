import { test, expect } from "bun:test";
import { authDebt, evaluateAuthSurface, authProbe } from "../src/auth.js";

const registry = { projects: {
  infra: { canonical_host: "infra.casuconsulto.click",
    auth: { mode: "passkey+passcode", surfaces: [
      { host: "infra.casuconsulto.click", store: "/srv/passkeys.json",
        status_url: "https://infra.casuconsulto.click/api/auth",
        passkey_url: "https://infra.casuconsulto.click/api/auth/passkey" }] } },
  ransom: { canonical_host: "ransom.casuconsulto.click",
    notes: "RANSOM_PASSCODE_HASH" },
} };

test("sync debt: undeclared passcode surface flagged", () => {
  const d = authDebt(registry);
  expect(d.flags.map(f => f.kind)).toContain("auth-undeclared");
  expect(d.checked).toBe(0);
});

test("evaluate: apex rpId is mismatch, legacy + unenrolled named", () => {
  const s = registry.projects.infra.auth.surfaces[0];
  const res = evaluateAuthSurface(s,
    { auth: { configured: true,
      enrolled_by_rp: { "casuconsulto.click (legacy apex)": 2 } } },
    { options: { rpId: "casuconsulto.click" } });
  const kinds = res.flags.map(f => f.kind);
  expect(kinds).toContain("auth-rp-mismatch");
  expect(kinds).toContain("auth-legacy-apex-credentials");
  expect(kinds).toContain("auth-unenrolled");
});

test("probe: shared store deduped in enrolled_by_rp", async () => {
  const surfaces = [
    { project: "infra", declared: true, host: "infra.casuconsulto.click",
      store: "/srv/passkeys.json", status_url: "https://x/api/auth" },
    { project: "harness-gate", declared: true,
      host: "harness.casuconsulto.click", store: "/srv/passkeys.json",
      status_url: "https://y/api/auth" }];
  const fetchImpl = async () => ({ json: async () => ({ auth: {
    configured: true,
    enrolled_by_rp: { "infra.casuconsulto.click": 1,
      "harness.casuconsulto.click": 1 } } }) });
  const probe = await authProbe(surfaces, { fetchImpl });
  expect(probe.checked).toBe(2);
  expect(probe.enrolled_by_rp["infra.casuconsulto.click"]).toBe(1);
});
