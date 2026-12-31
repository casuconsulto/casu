import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveDns, deriveSwitches, fetchCaddy, scrubCaddy, snapshotAll,
  snapshotCaddy, snapshotDns, snapshotSwitches, writeIfChanged,
  BOX_IPS } from "../src/snapshots.js";

const tmp = () => mkdtempSync(join(tmpdir(), "casu-snap-"));
import { env, proj } from "./registry-fixture.js";
const registry = { path: "/fake/registry.json", meta: { version: 2 },
  projects: {
    hub: proj("hub", { prod: env("casuconsulto.click"),
      preview: env("hub.preview.casuconsulto.click", { tenancy: "on-demand" }) }),
    apiSvc: proj("apiSvc", { prod: env("svc.casuconsulto.click",
        { service: { ssh_host: "ubuntu@54.204.96.124" } }),
      preview: env("svc.preview.casuconsulto.click", { tenancy: "on-demand" }) }),
    boxSvc: proj("boxSvc", { prod: env("box.casuconsulto.click",
        { placement: { pool: "dedicated", host: "cloudzy" },
          service: { ssh_host: "tacitus@cloud.casuconsulto.click" } }),
      preview: env("box.preview.casuconsulto.click", { tenancy: "on-demand" }),
      dev: env("box.dev.casuconsulto.click", { tenancy: "on-demand" }) },
      { switch_slug: "box" }),
    infra: proj("infra", { prod: env("infra.casuconsulto.click"),
      preview: env("infra.preview.casuconsulto.click", { tenancy: "on-demand" }),
      dev: env("infra.dev.casuconsulto.click", { tenancy: "on-demand" }) }),
    previewOnly: proj("previewOnly",
      { preview: env("po.preview.casuconsulto.click", { tenancy: "on-demand" }) }),
  } };

describe("casu snapshots dns (g3)", () => {
  test("derives canonical + known infra/wildcards, preview/dev wildcard-covered", () => {
    const { records, covered } = deriveDns(registry.projects);
    const byName = Object.fromEntries(records.map((r) => [r.name, r]));
    expect(byName["api.casuconsulto.click"].target).toBe(BOX_IPS.ec2);
    expect(byName["*.preview.casuconsulto.click"].wildcard).toBe(true);
    expect(byName["*.dev.casuconsulto.click"].target).toBe(BOX_IPS.ec2); // wave4 final 2026-12-31
    expect(byName["svc.casuconsulto.click"].box).toBe("ec2");
    expect(byName["box.casuconsulto.click"].box).toBe("cloudzy");
    expect(byName["casuconsulto.click"].provenance).toContain("hub");
    // infra known record merged with registry canonical, not duplicated
    expect(records.filter((r) => r.name === "infra.casuconsulto.click")).toHaveLength(1);
    expect(byName["infra.casuconsulto.click"].provenance).toContain("registry prod host of infra");
    expect(covered.map((c) => c.name)).toContain("po.preview.casuconsulto.click");
    expect(covered.find((c) => c.name === "box.dev.casuconsulto.click").covered_by)
      .toBe("*.dev.casuconsulto.click");
    for (const r of records) expect(r.provenance.length).toBeGreaterThan(10);
  });

  test("snapshot writes residual + observed annotation, mismatch named", async () => {
    const outDir = tmp();
    const fetchFn = async (url) => {
      const name = decodeURIComponent(new URL(url).searchParams.get("name"));
      const type = new URL(url).searchParams.get("type");
      const ip = name === "api.casuconsulto.click" ? "203.0.113.9" : BOX_IPS.cloudzy;
      return { ok: true, json: async () => ({ Answer: type === "A"
        ? [{ type: 1, data: ip }] : [] }) };
    };
    const r = await snapshotDns({ registry, outDir, fetchFn });
    expect(r.ok).toBe(true);
    const payload = JSON.parse(readFileSync(r.file, "utf8"));
    expect(payload.residual).toContain("porkbun");
    expect(payload.observed_mismatches).toContain("api.casuconsulto.click");
    expect(payload.records.find((x) => x.name === "*.dev.casuconsulto.click")
      .observed_via).toBe("casu-snapshot-probe.dev.casuconsulto.click");
    expect(JSON.stringify(payload)).not.toMatch(/token|password/i);
  });

  test("doh failure = unobserved named, snapshot still derived, never faked", async () => {
    const r = await snapshotDns({ registry, outDir: tmp(),
      fetchFn: async () => { throw new Error("down"); } });
    expect(r.counts.unobserved).toBe(r.counts.records);
    expect(r.counts.observed_mismatch).toBe(0);
  });
});

describe("casu snapshots caddy (g5)", () => {
  test("scrub: basic_auth hash, secret assignments, bearer, jwt; env refs kept", () => {
    const fake = [
      "example.casuconsulto.click {",
      "\tbasic_auth oz $2a$14$abcdefghijklmnopqrstuvwxzyABCDEFGHIJKLMNOPQRSTUVWXYZ012",
      "\theader Authorization \"Bearer abcdefghijklmnop\"",
      "\tenv API_TOKEN supersecretvalue123",
      "\theader X-Api-Key {env.API_KEY}",
      "\treverse_proxy localhost:8098",
      "\thandle /.deploy-token {",
      "\t# bearer-token auth lives in the service itself",
      "}",
    ].join("\n");
    const { text, redactions } = scrubCaddy(fake);
    expect(text).not.toContain("supersecretvalue123");
    expect(text).not.toContain("abcdefghijklmnop");
    expect(text).not.toContain("$2a$");
    expect(text).toContain("{env.API_KEY}");
    expect(text).toContain("reverse_proxy localhost:8098");
    expect(text).toContain("handle /.deploy-token {");
    expect(text).toContain("# bearer-token auth lives in the service itself");
    expect(redactions).toBeGreaterThanOrEqual(3);
  });

  const fakeSsh = (files) => (cmd, args) => {
    const remote = args.at(-1);
    for (const [path, text] of Object.entries(files))
      if (remote.includes(`cat ${path}`)) return { status: 0, stdout: text, stderr: "" };
    return { status: 1, stdout: "", stderr: "no such file" };
  };

  test("fetch follows imports, header carries date/source/redactions", () => {
    const run = fakeSsh({ "/etc/caddy/Caddyfile": "import snippets/auth.caddy\nx.casuconsulto.click {\n\treverse_proxy localhost:1\n}\n",
      "/etc/caddy/snippets/auth.caddy": "basic_auth oz $2a$14$abcdefghijklmnopqrstuvwxzyABCDEFGHIJKLMNOPQRSTUVWXYZ012\n" });
    const f = fetchCaddy("cloudzy", { run });
    expect(f.imports).toEqual(["/etc/caddy/snippets/auth.caddy"]);
    expect(f.content).toContain("# casu snapshot caddy-cloudzy fetched ");
    expect(f.content).toContain("tacitus@cloud.casuconsulto.click:/etc/caddy/Caddyfile");
    expect(f.content).not.toContain("$2a$");
    // explicit key + durable known_hosts pinning rides sshArgs
    let seen;
    fetchCaddy("ec2", { run: (c, a) => { seen = a; return { status: 0, stdout: "api.casuconsulto.click {}\n", stderr: "" }; } });
    expect(seen).toContain("BatchMode=yes");
    expect(seen.some((a) => a.startsWith("UserKnownHostsFile=/home/hatch/.ssh/known_hosts"))).toBe(true);
    expect(seen.some((a) => a.endsWith("bouncer-aws.pem"))).toBe(true);
  });

  test("fetch failure fails loud and writes nothing (no stale re-stamp)", () => {
    const outDir = tmp();
    writeFileSync(join(outDir, "caddy-cloudzy.Caddyfile"), "# old snapshot\n");
    const run = (cmd, args) => args.join(" ").includes("cloud.casuconsulto.click")
      ? { status: 255, stdout: "", stderr: "connection refused" }
      : { status: 0, stdout: "api.casuconsulto.click {}\n", stderr: "" };
    expect(() => snapshotCaddy({ outDir, run })).toThrow(/cloudzy/);
    expect(readFileSync(join(outDir, "caddy-cloudzy.Caddyfile"), "utf8")).toBe("# old snapshot\n");
    expect(existsSync(join(outDir, "caddy-ec2.Caddyfile"))).toBe(false);
  });
});

describe("casu snapshots switches (g6)", () => {
  test("live positions only: slug/mode/updated_at, reason dropped", () => {
    const run = () => ({ status: 0, stderr: "", stdout: JSON.stringify({
      switches: [{ slug: "box", mode: "preview", updated_at: "2026-12-20T00:00:00Z",
        updated_by: "tacitus", reason: "eyeball", source: "cli" }],
      ssr_projects: ["box"] }) });
    const r = snapshotSwitches({ registry, outDir: tmp(), run });
    expect(r.live).toBe(true);
    const payload = JSON.parse(readFileSync(r.file, "utf8"));
    expect(payload.switches).toEqual([{ slug: "box", mode: "preview",
      updated_at: "2026-12-20T00:00:00Z" }]);
    expect(JSON.stringify(payload)).not.toContain("eyeball");
  });

  test("api inaccessible = derived defaults labeled derived + residual", () => {
    const run = () => ({ status: 4, stdout: JSON.stringify({ ok: false, error: "unreachable" }), stderr: "" });
    const r = snapshotSwitches({ registry, outDir: tmp(), run });
    expect(r.live).toBe(false);
    expect(r.residual).toContain("DERIVED");
    const payload = JSON.parse(readFileSync(r.file, "utf8"));
    expect(payload.source).toContain("NOT live");
    expect(payload.switches[0].mode).toBe("prod");
    expect(deriveSwitches(registry.projects).ssr_projects).toEqual(["box"]);
  });
});

describe("casu snapshots orchestration", () => {
  test("write-if-changed ignores volatile stamp lines", () => {
    const file = join(tmp(), "x.json");
    const a = '{\n  "generated_at": "2026-12-20T00:00:00Z",\n  "v": 1\n}\n';
    const b = a.replace("00:00:00", "01:00:00");
    expect(writeIfChanged(file, a, [/^\s*"generated_at":.*\n/m]).changed).toBe(true);
    expect(writeIfChanged(file, b, [/^\s*"generated_at":.*\n/m]).changed).toBe(false);
    expect(readFileSync(file, "utf8")).toContain("00:00:00");
  });

  test("all: caddy failure named, dns+switches still land, ok=false", async () => {
    const outDir = tmp();
    const run = (cmd, args) => cmd === "python3"
      ? { status: 0, stderr: "", stdout: JSON.stringify({ switches: [], ssr_projects: [] }) }
      : { status: 255, stdout: "", stderr: "refused" };
    const r = await snapshotAll({ which: "all", registry, outDir, resolve: false, run });
    expect(r.ok).toBe(false);
    expect(r.parts.caddy.ok).toBe(false);
    expect(r.parts.dns.ok).toBe(true);
    expect(r.parts.switches.ok).toBe(true);
    expect(existsSync(join(outDir, "dns.json"))).toBe(true);
    expect(existsSync(join(outDir, "caddy-ec2.Caddyfile"))).toBe(false);
  });
});
