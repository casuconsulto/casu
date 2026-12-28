import { describe, expect, test } from "bun:test";
import { fetchDebt, fetchCli, formatFetch } from "../src/fetch.js";

/** casu fetch stub: registry entry + always-on reason +
 * installed instances, debt by name until slice 1/3 land.
 * no network, no invented instances. */
const ENTRY = { label: "delegate-fetch",
  lazy: { mode: "always-on", reason: "reachable for delegated jobs" } };
const reg = (entry) => ({ projects: entry ? { "delegate-fetch": entry } : {} });

describe("casu fetch", () => {
  test("unregistered named", () => {
    const d = fetchDebt(reg(null));
    expect(d.flags.map((f) => f.kind))
      .toEqual(["delegate-fetch-unregistered"]);
  });
  test("registered, no instances: debt names the owed installs", () => {
    const d = fetchDebt(reg(ENTRY));
    expect(d.flags.map((f) => f.kind))
      .toEqual(["delegate-fetch-no-instances"]);
    expect(d.flags[0].detail).toContain("flyusa-32");
  });
  test("always-on without reason flagged", () => {
    const d = fetchDebt(reg({ label: "delegate-fetch",
      lazy: { mode: "always-on" }, instances: ["vm"] }));
    expect(d.flags.map((f) => f.kind))
      .toEqual(["delegate-fetch-lazy-unjustified"]);
  });
  test("instances installed clears debt", () => {
    const d = fetchDebt(reg({ ...ENTRY, instances: ["vm"] }));
    expect(d.flags).toEqual([]);
  });
  test("cli list|doctor, unknown verb refuses with usage", async () => {
    const list = await fetchCli(["list"], { registry: reg(ENTRY) });
    expect(list.registered).toBe(true);
    expect(list.kinds).toContain("youtube-transcript");
    const doc = await fetchCli(["doctor"], { registry: reg(ENTRY) });
    expect(doc.ok).toBe(false);
    expect(formatFetch(doc)).toContain("delegate-fetch-no-instances");
    const bad = await fetchCli(["submit"], { registry: reg(ENTRY) });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("casu fetch");
  });
});
