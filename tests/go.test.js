import { describe, expect, test } from "bun:test";
import { goProbe, goDoctorFrom, goDebt, goCli, goCreate, formatGo }
  from "../src/go.js";
import { goWiring, deadlineFor } from "../src/casu.js";
import { renderAuditSection } from "../src/audit-viewers.js";

/** casu go stub: list = config presence only, doctor = live
 * healthz + /api/auth probe. fetch faked. agent token is
 * create-only: never sent on a read, links never invented,
 * create/disable refuse as declared debt. */
const HEALTH = { ok: true, service: "go", auth_configured: true };
const AUTH = { configured: true,
  enrolled_by_rp: { "go.preview.casuconsulto.click": 1 },
  rp_id: "per-host", logged_in: false };

function fakeFetch(map, calls) {
  return async (url, init = {}) => {
    calls?.push({ url, headers: init.headers || {} });
    for (const [suffix, body] of Object.entries(map))
      if (url.endsWith(suffix))
        return { status: 200, json: async () => body };
    return { status: 404, json: async () => ({}) };
  };
}

describe("casu go", () => {
  test("probe + doctor clean with token and enrollment", async () => {
    const calls = [];
    const probe = await goProbe({ token: "t",
      fetch: fakeFetch({ "/healthz": HEALTH, "/api/auth": AUTH }, calls) });
    expect(probe.errors).toEqual([]);
    // create-only token never rides a read
    for (const c of calls)
      expect(c.headers.authorization).toBeUndefined();
    const d = goDoctorFrom(probe);
    expect(d.ok).toBe(true);
    expect(d.enrolled_total).toBe(1);
    expect(d.health.service).toBe("go");
  });
  test("unenrolled + token missing named, not invented", async () => {
    const probe = await goProbe({ token: null,
      fetch: fakeFetch({ "/healthz": HEALTH,
        "/api/auth": { ...AUTH, enrolled_by_rp: {} } }) });
    const kinds = goDoctorFrom(probe).flags.map((f) => f.kind);
    expect(kinds).toContain("go-auth-unenrolled");
    expect(kinds).toContain("go-token-missing");
    expect(goDebt({ token: null }).flags[0].kind)
      .toBe("go-token-missing");
    expect(goDebt({ token: "t" }).flags).toEqual([]);
  });
  test("auth unconfigured and unreachable named", async () => {
    const unconf = await goProbe({ token: "t",
      fetch: fakeFetch({
        "/healthz": { ...HEALTH, auth_configured: false },
        "/api/auth": { configured: false, enrolled_by_rp: {} } }) });
    const kinds = goDoctorFrom(unconf).flags.map((f) => f.kind);
    expect(kinds).toContain("go-auth-unconfigured");
    expect(kinds).not.toContain("go-auth-unenrolled");
    const down = await goProbe({ token: "t",
      fetch: async () => { throw new Error("down"); } });
    expect(goDoctorFrom(down).flags.map((f) => f.kind))
      .toContain("go-unreachable");
  });
  test("list is config presence only; disable declared debt", async () => {
    const list = await goCli(["list"], { token: "t" });
    expect(list.ok).toBe(true);
    expect(list.token_present).toBe(true);
    expect(list.base).toBe("https://api.casuconsulto.click/go");
    expect(list.canonical).toBe("https://go.casuconsulto.click");
    expect(list.url_source).toBe("default (api surface)");
    expect(list.links).toBeNull();
    expect(list.debt).not.toContain("go-create-unwired");
    expect(JSON.stringify(list)).not.toContain('"t"');
    const noTok = await goCli(["list"], { token: null });
    expect(noTok.ok).toBe(false);
    expect(noTok.flags[0].kind).toBe("go-token-missing");
    const dis = await goCli(["disable"], { token: "t" });
    expect(dis.ok).toBe(false);
    expect(dis.error).toContain("declared debt");
    const bogus = await goCli(["bogus"], { token: "t" });
    expect(bogus.error).toContain("usage");
    expect(formatGo(list)).toContain("not listable");
  });
  test("wiring debt: CASU_GO_URL only, named go-unconfigured", () => {
    const bare = goWiring({ projects: { infra: {
      service: { env_files: [] } } } });
    expect(bare.configured).toBe(false);
    expect(bare.flags[0].kind).toBe("go-unconfigured");
    expect(bare.missing.join(" ")).toContain("CASU_GO_URL");
    expect(bare.missing.join(" ")).not.toContain("TOKEN");
    expect(goWiring({ projects: {} }).flags[0].kind)
      .toBe("go-unconfigured");
    expect(deadlineFor("go-unconfigured")).toContain("casu go doctor");
  });
  test("infra tenant tab + shell render", () => {
    const html = renderAuditSection(null, { __unit: "go" }, "ec2", null);
    expect(html).toContain('data-audit-unit="go"');
    expect(html).toContain('id="go-status"');
    expect(html).toContain('id="go-detail"');
  });
});

describe("casu go create via api surface", () => {
  test("posts to /links with bearer, returns both urls", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return { status: 201, json: async () => ({
        code: "AbC12345", slug: "demo",
        id_url: "https://go.casuconsulto.click/AbC12345",
        slug_url: "https://go.casuconsulto.click/demo" }) };
    };
    const out = await goCreate("https://example.com/x#frag",
      { token: "t", slug: "demo", fetch: fetchImpl });
    expect(out.ok).toBe(true);
    expect(calls[0].url).toBe("https://api.casuconsulto.click/go/links");
    expect(calls[0].init.headers.authorization).toBe("Bearer t");
    expect(JSON.parse(calls[0].init.body))
      .toEqual({ url: "https://example.com/x#frag", slug: "demo" });
    expect(formatGo(out)).toContain("https://go.casuconsulto.click/demo");
  });
  test("no token / service refusal named", async () => {
    expect((await goCreate("https://example.com/", { token: null })).ok)
      .toBe(false);
    const refused = await goCreate("https://example.com/", { token: "t",
      fetch: async () => ({ status: 409,
        json: async () => ({ error: "that slug is taken" }) }) });
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("taken");
  });
});
