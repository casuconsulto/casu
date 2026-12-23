import { describe, expect, test } from "bun:test";
import { elicitProbe, elicitDoctorFrom, elicitDebt,
  formatElicit } from "../src/elicit.js";
import { renderAuditSection } from "../src/audit-viewers.js";

/** casu elicit stub (oz 2026-12-23): read-only probe/list,
 * doctor debt by name, infra tenant shell. fetch is faked. */
const HEALTH = { ok: true, service: "elicit", channel: "prod",
  auth_configured: true };
const SESSIONS = { sessions: [
  { id: "groups-families-1", title: "families", status: "open",
    created_by: "tacitus", progress: { answered: 1, total: 96 } },
  { id: "smoke", title: "smoke", status: "closed",
    created_by: "tacitus", progress: { answered: 0, total: 1 } }] };

function fakeFetch(map) {
  return async (url) => {
    for (const [suffix, body] of Object.entries(map))
      if (url.endsWith(suffix))
        return { status: 200, json: async () => body };
    return { status: 404, json: async () => ({}) };
  };
}

describe("casu elicit stub", () => {
  test("probe + doctor clean with token", async () => {
    const probe = await elicitProbe({ token: "t",
      fetch: fakeFetch({ "/healthz": HEALTH, "/api/sessions": SESSIONS }) });
    expect(probe.errors).toEqual([]);
    const d = elicitDoctorFrom(probe);
    expect(d.ok).toBe(true);
    expect(d.sessions_open).toBe(1);
    expect(d.sessions_total).toBe(2);
  });
  test("no token: named debt, sessions unchecked not invented", async () => {
    const probe = await elicitProbe({ token: null,
      fetch: fakeFetch({ "/healthz": HEALTH }) });
    expect(probe.sessions).toBeNull();
    const d = elicitDoctorFrom(probe);
    expect(d.ok).toBe(false);
    expect(d.flags.map((f) => f.kind)).toContain("elicit-token-missing");
    expect(elicitDebt({ token: null }).flags[0].kind)
      .toBe("elicit-token-missing");
    expect(elicitDebt({ token: "t" }).flags).toEqual([]);
  });
  test("unreachable healthz named", async () => {
    const probe = await elicitProbe({ token: "t",
      fetch: async () => { throw new Error("down"); } });
    const d = elicitDoctorFrom(probe);
    expect(d.flags.map((f) => f.kind)).toContain("elicit-unreachable");
  });
  test("format lists sessions with progress", () => {
    const text = formatElicit({ cmd: "list", base: "https://x",
      health: HEALTH, sessions: SESSIONS.sessions, errors: [] });
    expect(text).toContain("groups-families-1");
    expect(text).toContain("1/96");
  });
  test("infra tenant tab + shell render", () => {
    const html = renderAuditSection(null, { __unit: "elicit" }, "ec2", null);
    expect(html).toContain('data-audit-unit="elicit"');
    expect(html).toContain('id="el-status"');
    expect(html).toContain('id="el-sessions"');
  });
});
