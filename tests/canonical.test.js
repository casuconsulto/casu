import { test, expect } from "bun:test";
import { evaluateCanonical, CLOUDZY_IP } from "../src/canonical.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, WORKPATHS, kbTopics } from "../src/casu.js";

const goodFacts = () => ({
  previewHealth: { ok: true, live: true, structure_count: 31,
    live_server_fetched_at: "2026-12-19T23:58:42Z",
    cloudzy: { live: true, structure_count: 78, load_per_core: 1.1, units_failed: [] } },
  previewToken: "infra-testtoken",
  auth: { configured: true, clientId: "infra-preview",
    privateUnauthStatus: 401,
    loginRedirectHost: "auth.casuconsulto.click",
    passkeyEndpointStatus: 410 },
  rollbackProof: "2026-12-19 token-a -> token-b",
  tests: { ran: true, pass: 90, fail: 0 },
  docs: { index: true, stale: false },
  snapshotAgeSeconds: 3600,
  infraFlags: [],
  devDns: null,
  canonicalDns: CLOUDZY_IP,
  serviceManifest: true,
});

test("criterion flip-ready when blockers clear, warnings named owed", () => {
  const r = evaluateCanonical(goodFacts());
  expect(r.flip_ready).toBe(true);
  expect(r.blockers).toEqual([]);
  // snapshot registry, dev dns, oz enrollment stay named warnings
  expect(r.warnings).toContain("registry-doctor-source");
  expect(r.warnings).toContain("dev-dns");
  expect(r.warnings).not.toContain("oz-idp-login");
});

test("no dns or no auth = no fake flip", () => {
  const noDns = evaluateCanonical({ ...goodFacts(), canonicalDns: null });
  expect(noDns.flip_ready).toBe(false);
  expect(noDns.blockers).toContain("canonical-dns");
  expect(noDns.verdict).toContain("no fake flip");
  const noAuth = evaluateCanonical({ ...goodFacts(),
    auth: { configured: false, privateUnauthStatus: 200 } });
  expect(noAuth.blockers).toContain("auth-unified");
  const plugin = evaluateCanonical({ ...goodFacts(), infraFlags: ["missing-plugin"] });
  expect(plugin.blockers).toContain("missing-plugin");
  const dead = evaluateCanonical({ ...goodFacts(),
    previewHealth: { ok: false, live: false, cloudzy: { live: false } } });
  expect(dead.blockers).toContain("live-panel-data");
});

test("casu vendored plugin + canonical workpath + auth kb", () => {
  expect(existsSync(join(ROOT, "casu-plugin.js"))).toBe(true);
  expect(WORKPATHS["canonical-flip"].purpose).toContain("fully functional");
  expect(kbTopics()).toContain("auth");
});
