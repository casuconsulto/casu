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
