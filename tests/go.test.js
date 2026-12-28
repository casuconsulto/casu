import { describe, expect, test } from "bun:test";
import { goProbe, goDoctorFrom, goDebt, goCli, goCreate, goList, formatGo, GO_USAGE }
  from "../src/go.js";
import { goWiring, deadlineFor } from "../src/casu.js";
import { renderAuditSection } from "../src/audit-viewers.js";

/** casu go: create + list-redacted over the api surface,
 * doctor = live healthz + /api/auth probe. fetch faked.
 * agent token scope is create + list-redacted; targets never
 * print here; disable is oz-session, not a verb. */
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
    // agent token never rides the doctor probe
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
  test("list reads redacted rows over the api; disable oz-session", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return { status: 200, json: async () => ({ redacted: true, links: [
        { code: "AbC12345", slug: "demo", state: "active", hits: 3,
          id_url: "https://go.casuconsulto.click/AbC12345",
          slug_url: "https://go.casuconsulto.click/demo",
          url: "https://example.com/should-be-dropped" },
        { code: "XyZ98765", slug: "gone", state: "deleted", hits: 0,
          id_url: "https://go.casuconsulto.click/XyZ98765",
          slug_url: "https://go.casuconsulto.click/gone" }] }) };
    };
    const list = await goCli(["list"], { token: "t", fetch: fetchImpl });
    expect(list.ok).toBe(true);
    expect(list.token_present).toBe(true);
    expect(list.base).toBe("https://api.casuconsulto.click/go");
    expect(list.canonical).toBe("https://go.casuconsulto.click");
    expect(list.count).toBe(2);
    expect(list.redacted).toBe(true);
    expect(calls[0].url).toBe("https://api.casuconsulto.click/go/links");
    expect(calls[0].init.headers.authorization).toBe("Bearer t");
    // target dropped client-side even if the service regressed
    expect(JSON.stringify(list)).not.toContain("example.com");
    expect(JSON.stringify(list)).not.toContain('"t"');
    expect(formatGo(list)).toContain("targets redacted");
    expect(formatGo(list)).toContain("deleted");
    const q = await goList({ token: "t", q: "demo", fetch: fetchImpl });
    expect(q.ok).toBe(true);
    expect(calls[1].url).toContain("/links?q=demo");
    const noTok = await goCli(["list"], { token: null });
    expect(noTok.ok).toBe(false);
    expect(noTok.flags[0].kind).toBe("go-token-missing");
    const dis = await goCli(["disable"], { token: "t" });
    expect(dis.ok).toBe(false);
    expect(dis.error).toContain("oz-session");
    const bogus = await goCli(["bogus"], { token: "t" });
    expect(bogus.error).toContain(GO_USAGE);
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

import { readFileSync } from "node:fs";
import { generateManifest, mcpTools, goOperations }
  from "../src/go-operations.js";

describe("go operations declaration (tri-surface)", () => {
  test("manifest pins declaration; no manage operation exists", () => {
    const manifest = JSON.parse(readFileSync(
      new URL("../manifests/go-operations.json", import.meta.url),
      "utf8"));
    expect(manifest).toEqual(generateManifest());
    expect(goOperations().map((op) => op.name))
      .toEqual(["go.create", "go.list", "go.doctor"]);
    expect(mcpTools().map((t) => t.name))
      .toEqual(["go_create", "go_list", "go_doctor"]);
    for (const op of goOperations())
      expect(op.surfaces).toEqual(["cli", "api", "mcp"]);
  });
});
