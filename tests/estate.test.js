// estate enumeration surface (slice 6): verb, doctor debt, panel.
import { test, expect } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { estateCli, estateDebt, estateModules, formatEstate,
  renderEstateSection } from "../src/estate.js";

function fixture(modules) {
  const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "casu-estate-")),
    "modules-enumeration.json");
  fs.writeFileSync(p, JSON.stringify({ hot_cap_mb: 122,
    totals: { modules: modules.length, operations: 1,
      serveable_cap_mb: 12 }, modules }));
  return p;
}
const paste = { name: "paste", isolation: "in-process",
  handler_style: "native", cap_mb: 12, hosts: ["paste.example"],
  host_dispatch: true, paths: ["/"], envs: { prod: {} },
  env_needs: [{ name: "PASTE_PASSCODE", secret: true }],
  operations: [{ name: "paste.create" }], notes: "fixture" };

test("estate modules reads the enumeration, names only", () => {
  const out = estateModules({ path: fixture([paste]) });
  expect(out.ok).toBe(true);
  expect(out.modules[0].operations).toEqual(["paste.create"]);
  expect(formatEstate(out)).toContain("[host-dispatch]");
  expect(JSON.stringify(out)).not.toContain("PASTE_PASSCODE=");
});

test("estate doctor: unregistered host_dispatch + incomplete rows", () => {
  const p = fixture([paste, { name: "bare", hosts: [], paths: [],
    operations: [], envs: {} }]);
  const debt = estateDebt({ projects: {} }, { path: p });
  expect(debt.flags.map((f) => f.kind))
    .toEqual(["estate-unregistered", "estate-manifest"]);
  const ok = estateDebt({ projects: { paste: {} } },
    { path: fixture([paste]) });
  expect(ok.flags).toEqual([]);
});

test("estate missing enumeration is named debt, never silent ok", () => {
  const out = estateCli(["doctor"], { registry: { projects: {} },
    path: "/nonexistent/modules-enumeration.json" });
  expect(out.ok).toBe(false);
  expect(out.flags[0].kind).toBe("estate-enumeration-missing");
  expect(estateCli(["bogus"]).ok).toBe(false);
});

test("panel section renders enumeration rows", () => {
  const html = renderEstateSection((s) => String(s),
    { path: fixture([paste]) });
  expect(html).toContain("paste");
  expect(html).toContain("host-dispatch");
});

// admin/datastore infra mounts (enricher-modules, oz 2026-12-28)
import { mountProperties, renderAdminMountSection } from "../src/estate.js";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const declared = { ...paste,
  admin: { extension: true, sections: ["links", { id: "keys" }] },
  store: { tables: [{ name: "pastes", writable: true },
    { name: "api_tokens", writable: false }] } };
const plain = { ...paste, name: "plain", hosts: ["plain.example"] };

test("mount selector lists only declaring properties, labeled detail", () => {
  const path = fixture([declared, plain]);
  const admin = mountProperties("admin", { path });
  expect(admin.fallback).toBe(false);
  expect(admin.properties).toEqual([
    { name: "paste", detail: "sections: links, keys" }]);
  const store = mountProperties("datastore", { path });
  expect(store.properties).toEqual([{ name: "paste",
    detail: "tables: pastes (writable), api_tokens (read-only)" }]);
  const html = renderAdminMountSection(esc, "datastore", { path });
  expect(html).toContain('data-admin-mount="datastore" data-mount-path="https://api.casuconsulto.click/host-router/admin/store"');
  expect(html).toContain('<option value="paste">paste — tables: pastes (writable), api_tokens (read-only)</option>');
  expect(html).not.toContain("plain");
  expect(html).toContain('data-mount-frame="datastore"');
});

test("mount selector falls back to modules with hosts, and says so", () => {
  const path = fixture([plain, { ...plain, name: "hostless", hosts: [] }]);
  const out = mountProperties("admin", { path });
  expect(out.fallback).toBe(true);
  expect(out.properties.map((p) => p.name)).toEqual(["plain"]);
  const html = renderAdminMountSection(esc, "admin", { path });
  expect(html).toContain("no admin declarations in the enumeration yet");
  expect(html).toContain('data-mount-path="https://api.casuconsulto.click/host-router/admin"');
  expect(() => renderAdminMountSection(esc, "bogus", { path }))
    .toThrow(/unknown admin mount/);
});

test("empty admin/store declarations do not count as declared", () => {
  const path = fixture([{ ...plain,
    admin: { extension: false, sections: [] }, store: { tables: [] } }]);
  expect(mountProperties("admin", { path }).fallback).toBe(true);
  expect(mountProperties("datastore", { path }).fallback).toBe(true);
  const out = estateModules({ path: fixture([declared]) });
  expect(out.modules[0].admin).toEqual({ extension: true, sections: ["links", "keys"] });
  expect(out.modules[0].store.tables[0]).toEqual({ name: "pastes", writable: true });
});
