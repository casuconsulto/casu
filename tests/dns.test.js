import { describe, expect, test } from "bun:test";
import { normalizeRecord, planEnsure, ensureRecord, ensureHost,
  expectedFromRegistry, dnsDoctor, dnsCli, fqdn } from "../src/dns.js";
import { porkbunProvider, fromPorkbun, toPorkbun } from "../src/dns-porkbun.js";
import { env, proj } from "./registry-fixture.js";

/** fake provider: core semantics proven with zero porkbun shapes. */
function fakeProvider(seed = []) {
  const records = seed.map((r, i) => ({ id: String(i + 1), ...normalizeRecord(r) }));
  const calls = [];
  return { name: "fake", records, calls,
    async list() { calls.push(["list"]); return records.map((r) => ({ ...r })); },
    async create(zone, rec) { calls.push(["create", rec]);
      const r = { id: String(records.length + 1), ...rec }; records.push(r); return r; },
    async edit(zone, id, rec) { calls.push(["edit", id, rec]);
      const i = records.findIndex((r) => r.id === id);
      records[i] = { id, ...rec }; return records[i]; },
    async delete(zone, id) { calls.push(["delete", id]);
      records.splice(records.findIndex((r) => r.id === id), 1);
      return { id, deleted: true }; } };
}

describe("casu dns core (fake provider)", () => {
  test("normalize: fqdn/apex/@ labels, type case, validation named", () => {
    expect(normalizeRecord({ name: "harness.casuconsulto.click", type: "a", value: "172.86.85.253" }).name).toBe("harness");
    expect(normalizeRecord({ name: "@", type: "A", value: "1.2.3.4" }).name).toBe("");
    expect(fqdn(normalizeRecord({ name: "", type: "A", value: "1.2.3.4" }))).toBe("casuconsulto.click");
    expect(() => normalizeRecord({ name: "x", type: "BOGUS", value: "y" })).toThrow("unsupported type");
    expect(() => normalizeRecord({ name: "x", type: "A", value: "" })).toThrow("value required");
    expect(() => normalizeRecord({ name: "bad name!", type: "A", value: "1.2.3.4" })).toThrow("invalid name");
  });
  test("ensure creates when absent, idempotent second run", async () => {
    const p = fakeProvider();
    const first = await ensureHost(p, "harness.casuconsulto.click", "172.86.85.253");
    expect(first).toMatchObject({ ok: true, action: "create", applied: true });
    const second = await ensureHost(p, "harness", "172.86.85.253");
    expect(second).toMatchObject({ ok: true, action: "none", applied: false });
    expect(p.records).toHaveLength(1);
  });
  test("ensure conflict refuses silent overwrite; force edits single", async () => {
    const p = fakeProvider([{ name: "harness", type: "A", value: "10.0.0.1" }]);
    const conflict = await ensureHost(p, "harness", "172.86.85.253");
    expect(conflict.ok).toBe(false);
    expect(conflict.action).toBe("conflict");
    expect(conflict.detail).toContain("refusing silent overwrite");
    expect(p.records[0].value).toBe("10.0.0.1");
    const forced = await ensureHost(p, "harness", "172.86.85.253", { force: true });
    expect(forced).toMatchObject({ ok: true, action: "edit", applied: true });
    expect(p.records[0].value).toBe("172.86.85.253");
  });
  test("force with multiple existing still refuses (ambiguous)", async () => {
    const p = fakeProvider([
      { name: "x", type: "A", value: "10.0.0.1" },
      { name: "x", type: "A", value: "10.0.0.2" }]);
    const out = await ensureHost(p, "x", "172.86.85.253", { force: true });
    expect(out.ok).toBe(false);
    expect(out.reason).toBe("multiple-existing");
  });
  test("dry-run plans, never writes; ttl drift edits", async () => {
    const p = fakeProvider([{ name: "harness", type: "A", value: "172.86.85.253", ttl: 600 }]);
    const dry = await ensureRecord(p, { name: "new", type: "A", value: "1.2.3.4" }, { dryRun: true });
    expect(dry).toMatchObject({ action: "create", applied: false, dry_run: true });
    expect(p.calls.filter((c) => c[0] === "create")).toHaveLength(0);
    const drift = planEnsure(p.records,
      { name: "harness", type: "A", value: "172.86.85.253", ttl: 3600 });
    expect(drift).toMatchObject({ action: "edit", reason: "ttl-drift" });
  });
  test("doctor: expected vs provider, missing/mismatched named; no provider named not ok", async () => {
    const projects = { harness: proj("harness", { prod: env(
      "harness.casuconsulto.click",
      { placement: { pool: "dedicated", host: "cloudzy" },
        service: { ssh_host: "tacitus@cloud.casuconsulto.click" } }) }) };
    const expected = expectedFromRegistry(projects);
    expect(expected.some((r) => r.name === "harness" && r.value === "172.86.85.253")).toBe(true);
    expect(expected.some((r) => r.name.includes("*"))).toBe(false);
    const empty = await dnsDoctor({ projects, provider: fakeProvider() });
    expect(empty.ok).toBe(false);
    expect(empty.missing).toContain("harness.casuconsulto.click");
    const full = fakeProvider(expected.map((r) => ({ ...r })));
    const good = await dnsDoctor({ projects, provider: full,
      observe: async (name) => ({ a: [expected.find((r) => fqdn(r) === name).value], cname: [] }) });
    expect(good.ok).toBe(true);
    const none = await dnsDoctor({ projects, provider: null });
    expect(none.ok).toBe(false);
    expect(none.checks[0].detail).toContain("no dns provider configured");
  });
  test("cli: ensure dry-run default, --apply writes, delete needs id+apply", async () => {
    const p = fakeProvider();
    const dry = await dnsCli(["ensure-host", "harness", "--target", "172.86.85.253"], { provider: p });
    expect(dry).toMatchObject({ action: "create", applied: false });
    const applied = await dnsCli(["ensure-host", "harness", "--target", "172.86.85.253", "--apply"], { provider: p });
    expect(applied.applied).toBe(true);
    const list = await dnsCli(["list"], { provider: p });
    expect(list.count).toBe(1);
    const delDry = await dnsCli(["delete", "--id", "1"], { provider: p });
    expect(delDry.applied).toBe(false);
    expect(p.records).toHaveLength(1);
    const del = await dnsCli(["delete", "--id", "1", "--apply"], { provider: p });
    expect(del.applied).toBe(true);
    expect(p.records).toHaveLength(0);
  });
});

describe("porkbun adapter (fake transport)", () => {
  const env = { PORKBUN_API_KEY: "pk1_test", PORKBUN_SECRET_API_KEY: "sk1_test" };
  function transport(handler) {
    const seen = [];
    return { seen, fn: async (url, opts) => {
      seen.push({ url, opts });
      const data = handler(url, JSON.parse(opts.body));
      return { ok: true, status: 200, json: async () => data };
    } };
  }
  test("missing credentials -> null provider, no throw", () => {
    expect(porkbunProvider({ env: {}, envFile: null })).toBeNull();
    expect(porkbunProvider({ env: { PORKBUN_SECRET_API_KEY: "x" }, envFile: null })).toBeNull();
  });
  test("api key alone -> null provider (pair required)", () => {
    expect(porkbunProvider({ env: { PORKBUN_API_KEY: "pk1_test" },
      envFile: null })).toBeNull();
  });
  test("list maps porkbun shapes to core, keys in headers only", async () => {
    const t = transport(() => ({ status: "SUCCESS", records: [
      { id: "42", name: "harness.casuconsulto.click", type: "A",
        content: "172.86.85.253", ttl: "600", prio: null },
      { id: "43", name: "casuconsulto.click", type: "MX",
        content: "mail.example", ttl: "3600", prio: "10" }] }));
    const p = porkbunProvider({ env, envFile: null, transport: t.fn });
    const records = await p.list("casuconsulto.click");
    expect(records[0]).toEqual({ id: "42", zone: "casuconsulto.click",
      name: "harness", type: "A", value: "172.86.85.253", ttl: 600 });
    expect(records[1]).toMatchObject({ name: "", type: "MX", priority: 10 });
    expect(t.seen[0].url).toBe("https://api.porkbun.com/api/json/v3/dns/retrieve/casuconsulto.click");
    expect(t.seen[0].opts.headers["x-api-key"]).toBe("pk1_test");
    expect(t.seen[0].opts.body).not.toContain("sk1_test");
    expect(t.seen[0].url).not.toContain("pk1_test");
  });
  test("create/edit/delete endpoints + body, ttl clamped to porkbun min", async () => {
    const t = transport((url) => url.includes("create")
      ? { status: "SUCCESS", id: 99 } : { status: "SUCCESS" });
    const p = porkbunProvider({ env, envFile: null, transport: t.fn });
    const created = await p.create("casuconsulto.click",
      normalizeRecord({ name: "harness", type: "A", value: "172.86.85.253", ttl: 60 }));
    expect(created).toMatchObject({ id: "99", ttl: 600 });
    expect(JSON.parse(t.seen[0].opts.body)).toEqual(
      { name: "harness", type: "A", content: "172.86.85.253", ttl: "600" });
    await p.edit("casuconsulto.click", "99",
      normalizeRecord({ name: "harness", type: "A", value: "172.86.85.254" }));
    expect(t.seen[1].url).toEndWith("/dns/edit/casuconsulto.click/99");
    await p.delete("casuconsulto.click", "99");
    expect(t.seen[2].url).toEndWith("/dns/delete/casuconsulto.click/99");
    expect(toPorkbun(normalizeRecord({ name: "", type: "TXT", value: "v=spf1" })).name).toBe("");
    expect(fromPorkbun({ id: 1, name: "*.preview.casuconsulto.click", type: "A",
      content: "172.86.85.253", ttl: "600" }, "casuconsulto.click").name).toBe("*.preview");
  });
  test("api error named, secret never in error", async () => {
    const p = porkbunProvider({ env, envFile: null,
      transport: async () => ({ ok: false, status: 400,
        json: async () => ({ status: "ERROR", message: "API access not enabled for domain" }) }) });
    await expect(p.list("casuconsulto.click")).rejects.toThrow("api access enabled for domain");
    await p.list("casuconsulto.click").catch((e) => {
      expect(e.message).not.toContain("sk1_test");
      expect(e.message).not.toContain("pk1_test");
    });
  });
  test("core ensure over porkbun adapter end-to-end (fake transport)", async () => {
    const zone = [];
    const t = transport((url, body) => {
      if (url.includes("retrieve")) return { status: "SUCCESS", records: zone };
      if (url.includes("create")) {
        zone.push({ id: "7", name: `${body.name}.casuconsulto.click`,
          type: body.type, content: body.content, ttl: body.ttl, prio: null });
        return { status: "SUCCESS", id: 7 };
      }
      return { status: "SUCCESS" };
    });
    const p = porkbunProvider({ env, envFile: null, transport: t.fn });
    const first = await ensureHost(p, "harness.casuconsulto.click", "172.86.85.253");
    expect(first).toMatchObject({ ok: true, action: "create", applied: true });
    const second = await ensureHost(p, "harness", "172.86.85.253");
    expect(second.action).toBe("none");
    const conflict = await ensureHost(p, "harness", "10.0.0.9");
    expect(conflict.ok).toBe(false);
  });
});

test("ensure identical record with porkbun prio 0 is no-op", () => {
  const plan = planEnsure(
    [{ name: "elicit", type: "A", value: "172.86.85.253",
       ttl: 600, priority: 0, id: "1" }],
    { name: "elicit", type: "A", value: "172.86.85.253", ttl: 600 },
    { zone: "casuconsulto.click" });
  expect(plan.action).toBe("none");
});
