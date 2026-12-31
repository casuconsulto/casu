import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BACKUP_STATUSES, STORE_KINDS, buildInventory, classifyProperty,
  envNames, fetchLiveStores, formatStores, kindFromFile, manifestHints,
  matchLiveFiles, writeSnapshot,
} from "../src/stores.js";
import { comp, env, proj } from "./registry-fixture.js";

const svc = (ssh_host, remote_dir, extra = {}) =>
  ({ service: { ssh_host, remote_dir, ...extra } });
const registry = { path: "fixture-registry.json", meta: {}, projects: {
  "static-site": proj("static-site", { preview: env("static-site.preview.example",
    { mode: "generic", label: "static-site", tenancy: "on-demand",
      deploy_set: ["index.html"] }) }),
  "api-with-db": proj("api-with-db", { prod: env(null,
    svc("ubuntu@54.204.96.124", "/home/ubuntu/api",
      { mkdirs: ["data"],
        env_files: [{ local: "~/.config/api/write-token", env_var: "API_WRITE_TOKEN" }] })) },
    { notes: "stdlib + sqlite; box db data/api.db never in a sync set" }),
  "blog": { notes: "both web instances read prod api /blog (code preview, not data fork)",
    components: [
      comp("blog", { prod: env("blog.example",
          svc("tacitus@cloud.casuconsulto.click", "/srv/projects/blog")),
        preview: env("blog.preview.example", { mode: "service", tenancy: "on-demand" }) }),
      comp("shell", { prod: env("blog.example",
        svc("tacitus@cloud.casuconsulto.click", "/srv/canonical-shell/blog")) },
        { kind: "shell", former_entry: "blog-shell" }),
    ] },
  "blog-api": proj("blog-api", { prod: env(null,
    svc("ubuntu@54.204.96.124", "/home/ubuntu/blog", { mkdirs: ["data"] })) },
    { notes: "box db data/blog.db never in a sync set" }),
  "deploy-budget": proj("deploy-budget", { prod: env(null,
    svc("ubuntu@54.204.96.124", "/home/ubuntu/deploy-budget",
      { env_files: [{ env_var: "BACKUP_S3_BUCKET" }] })) },
    { notes: "box db/ledger under data/ is never in a sync set. backup: hourly timer" }),
  "kv-tenant": proj("kv-tenant", {
    prod: env(null, svc("tacitus@cloud.casuconsulto.click", "/srv/vercel-shim/kv",
      { env_files: [{ env_var: "KV_REST_API_URL" }, { env_var: "KV_REST_API_TOKEN" }] })),
    preview: env("kv.preview.example", { mode: "generic", tenancy: "on-demand" }) }),
  "shim-tenant": proj("shim-tenant", {
    prod: env(null, svc("tacitus@cloud.casuconsulto.click", "/srv/vercel-shim/shim")),
    preview: env("shim.preview.example", { mode: "generic", tenancy: "on-demand" }) }),
  "generic-api": proj("generic-api", { preview: env("ga.preview.example",
    { mode: "generic", tenancy: "on-demand", deploy_set: ["index.html", "api"] }) }),
} };

const live = { ec2: { count: 3, bytes_total: 111, generated_at: "2026-12-20T00:00:00Z", items: [
  { project: "blog", root: "/home/ubuntu", file: "data/blog.db", bytes: 10, mtime: "t" },
  { project: "casu-gitlog", root: "/home/ubuntu", file: "gitlog-events.jsonl", bytes: 20, mtime: "t" },
  { project: "mystery", root: "/home/ubuntu", file: "data/mystery.db", bytes: 30, mtime: "t" },
] } };

describe("store derivation", () => {
  test("env names only: env_var names, never local credential paths", () => {
    expect(envNames(registry.projects["api-with-db"])).toEqual(["API_WRITE_TOKEN"]);
    expect(JSON.stringify(buildInventory(registry))).not.toContain(".config/api");
  });
  test("kind from live file extension", () => {
    expect(kindFromFile("data/x.db")).toBe("sqlite");
    expect(kindFromFile("etc/art.sqlite3")).toBe("sqlite");
    expect(kindFromFile("audit-history.jsonl")).toBe("jsonl");
    expect(kindFromFile("kv.json")).toBe("json");
    expect(kindFromFile("blobs/abc")).toBe("files");
  });
  test("manifest hints: sqlite, kv env, state jsons, file store", () => {
    expect(manifestHints("x", registry.projects["api-with-db"])[0].kind).toBe("sqlite");
    expect(manifestHints("x", registry.projects["kv-tenant"])[0].kind).toBe("json");
    expect(manifestHints("x", { notes: "state jsons are box data, never in sync sets" })[0].kind).toBe("json");
    expect(manifestHints("x", { notes: "node adapter, file store" })[0].kind).toBe("files");
    expect(manifestHints("x", { notes: "static site, no state mentioned" })).toEqual([]);
  });
  test("generic preview dist is none-known + rebuildable", () => {
    const e = classifyProperty("static-site", registry.projects["static-site"]);
    expect(e.store_kind).toBe("none-known");
    expect(e.backup_status).toBe("rebuildable");
    expect(e.stateful).toBe(false);
    expect(e.location_class).toBe("ec2-preview-dist");
  });
  test("stateful manifest store: backup unknown, never invented", () => {
    const e = classifyProperty("api-with-db", registry.projects["api-with-db"]);
    expect(e.store_kind).toBe("sqlite");
    expect(e.backup_status).toBe("unknown");
    expect(e.restore_route).toContain("unknown");
    expect(e.verification_status).toBe("manifest-derived");
    expect(e.location_class).toBe("ec2-box");
  });
  test("documented backup only where a document says so", () => {
    const e = classifyProperty("deploy-budget", registry.projects["deploy-budget"]);
    expect(e.backup_status).toBe("backed-up");
    expect(e.restore_route).toContain("backup.py drill");
  });
  test("undescribed api surfaces are unknown, not none-known", () => {
    for (const name of ["shim-tenant", "generic-api"]) {
      const e = classifyProperty(name, registry.projects[name]);
      expect(e.store_kind).toBe("unknown");
      expect(e.backup_status).toBe("unknown");
      expect(e.stateful).toBe(true);
    }
  });
  test("kv tenant is json at external-kv+box", () => {
    const e = classifyProperty("kv-tenant", registry.projects["kv-tenant"]);
    expect(e.store_kind).toBe("json");
    expect(e.location_class).toBe("external-kv+box");
    expect(e.env_names).toContain("KV_REST_API_TOKEN");
  });
});

describe("live matching + inventory", () => {
  test("live file maps by exact remote_dir, not colliding shell label", () => {
    const { matched, unmatched } = matchLiveFiles(registry, live);
    expect(matched.get("blog-api")).toHaveLength(1);
    expect(matched.has("blog")).toBe(false);
    expect(matched.has("blog-shell")).toBe(false);
    expect(unmatched.map((f) => f.project).sort()).toEqual(["casu-gitlog", "mystery"]);
  });
  test("unregistered live stores kept, documented not-backed-up honored", () => {
    const inv = buildInventory(registry, { liveByHost: live, liveChecked: true });
    const gitlog = inv.entries.find((e) => e.property === "casu-gitlog");
    expect(gitlog.registered).toBe(false);
    expect(gitlog.store_kind).toBe("jsonl");
    expect(gitlog.backup_status).toBe("not-backed-up");
    const mystery = inv.entries.find((e) => e.property === "mystery");
    expect(mystery.backup_status).toBe("unknown");
    expect(inv.stateful_unknowns).toContain("mystery");
    expect(inv.stateful_unknowns).not.toContain("casu-gitlog");
    expect(inv.stateful_unknowns).not.toContain("deploy-budget");
    expect(inv.stateful_unknowns).not.toContain("static-site");
  });
  test("counts sum to entries; enums closed; every entry complete", () => {
    const inv = buildInventory(registry, { liveByHost: live, liveChecked: true });
    expect(inv.counts.entries).toBe(inv.entries.length);
    expect(Object.values(inv.counts.by_backup_status).reduce((a, b) => a + b, 0))
      .toBe(inv.counts.entries);
    for (const e of inv.entries) {
      expect(STORE_KINDS).toContain(e.store_kind);
      expect(BACKUP_STATUSES).toContain(e.backup_status);
      expect(e.property).toBeTruthy();
      expect(e.location_class).toBeTruthy();
      expect(e.restore_route).toBeTruthy();
      expect(e.verification_status).toBeTruthy();
      expect(e.evidence.length).toBeGreaterThan(0);
    }
    const blogApi = inv.entries.find((e) => e.property === "blog-api");
    expect(blogApi.verification_status).toBe("live-observed");
    expect(blogApi.live_files[0].bytes).toBe(10);
  });
  test("live unreachable is labeled, inventory still builds", async () => {
    const out = await fetchLiveStores(async () => { throw new Error("boom"); });
    expect(out.liveChecked).toBe(true);
    expect(Object.keys(out.liveErrors).sort()).toEqual(["cloudzy", "ec2"]);
    const inv = buildInventory(registry, out);
    expect(formatStores(inv)).toContain("UNREACHABLE");
  });
  test("snapshot writes parseable json with counts + unknowns", () => {
    const inv = buildInventory(registry, { liveByHost: live, liveChecked: true });
    const path = join(mkdtempSync(join(tmpdir(), "casu-stores-")), "snapshots", "stores.json");
    expect(writeSnapshot(inv, path)).toBe(path);
    const back = JSON.parse(readFileSync(path, "utf8"));
    expect(back.counts).toEqual(inv.counts);
    expect(back.stateful_unknowns).toEqual(inv.stateful_unknowns);
  });
});
