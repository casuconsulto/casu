import { describe, expect, test } from "bun:test";
import { elicitProbe, elicitDoctorFrom, elicitDebt,
  elicitCli, formatElicit } from "../src/elicit.js";
import { renderAuditSection } from "../src/audit-viewers.js";

/** casu elicit (oz 2026-12-23): probe/list/doctor + create/
 * results/close/reopen via api, infra tenant shell. fetch faked.
 * no respond/done verb ever. */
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

describe("casu elicit", () => {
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

describe("casu elicit write verbs", () => {
  function apiFetch(calls) {
    return async (url, init = {}) => {
      calls.push({ url, method: init.method || "GET",
        auth: init.headers?.authorization,
        body: init.body ? JSON.parse(init.body) : null });
      const body = url.endsWith("/api/sessions")
        ? { session: { id: "scratch-1", status: "open",
            url: "https://elicit.casuconsulto.click/s/scratch-1" } }
        : url.endsWith("/results")
          ? { counts: { answered: 0, total: 1 } }
          : { ok: true };
      return { status: 200, json: async () => body };
    };
  }
  test("create passthrough + results/close/reopen hit api", async () => {
    const calls = [];
    const opts = { token: "t", fetch: apiFetch(calls) };
    const payload = { title: "scratch", created_by: "test",
      items: [{ kind: "verdict",
        payload: { prompt: "ok?", options: ["yes", "no"] } }] };
    const c = await elicitCli(["create"], { ...opts, payload });
    expect(c.ok).toBe(true);
    expect(c.session.id).toBe("scratch-1");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual(payload);
    expect(calls[0].auth).toBe("Bearer t");
    const r = await elicitCli(["results", "scratch-1"], opts);
    expect(r.ok).toBe(true);
    expect(calls[1].url).toContain("/api/sessions/scratch-1/results");
    expect((await elicitCli(["close", "scratch-1"], opts)).ok).toBe(true);
    expect(calls[2].url).toContain("/close");
    expect((await elicitCli(["reopen", "scratch-1"], opts)).ok).toBe(true);
    expect(calls[3].url).toContain("/reopen");
    expect(formatElicit(c)).toContain("created scratch-1");
  });
  test("no token / bad payload / bad id refused by name", async () => {
    const payload = { title: "x", items: [{ kind: "note",
      payload: { prompt: "?" } }] };
    const noTok = await elicitCli(["create"],
      { token: null, payload, fetch: apiFetch([]) });
    expect(noTok.ok).toBe(false);
    expect(noTok.error).toContain("elicit_token_missing");
    const bad = await elicitCli(["create"],
      { token: "t", payload: { title: "x" }, fetch: apiFetch([]) });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("items");
    const badId = await elicitCli(["results", "../etc"],
      { token: "t", fetch: apiFetch([]) });
    expect(badId.ok).toBe(false);
    const respond = await elicitCli(["respond", "scratch-1"],
      { token: "t", fetch: apiFetch([]) });
    expect(respond.ok).toBe(false);
    expect(respond.error).toContain("usage");
  });
});
