import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBattery, statusReport, gate, waitCheck, loadStore } from "../src/doctor-service.js";

const store = () => join(mkdtempSync(join(tmpdir(), "casu-doctor-")), "store.json");
const delay = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));

describe("doctor service", () => {
  test("each check independent promise; fast lands while slow pending", async () => {
    const p = store();
    const { promises, done } = runBattery({
      core: () => delay(5, { projects: 1 }),
      dns: () => delay(80, { checked: 3, unchecked: 0 }),
    }, { storePath: p });
    await promises.core;
    const mid = statusReport({ storePath: p });
    expect(mid.checks.find((c) => c.name === "core").state).toBe("ok");
    expect(mid.pending).toContain("dns");
    await done;
    const end = statusReport({ storePath: p });
    expect(end.pending).toEqual([]);
    expect(end.checks.find((c) => c.name === "dns").last_good_at).toBeTruthy();
  });
  test("failed rerun preserves last_good_at and result", async () => {
    const p = store();
    await runBattery({ core: async () => ({ projects: 2 }) }, { storePath: p }).done;
    const good = loadStore(p).checks.core.last_good_at;
    await runBattery({ core: async () => { throw new Error("boom"); } },
      { storePath: p }).done;
    const c = loadStore(p).checks.core;
    expect(c.state).toBe("error");
    expect(c.last_good_at).toBe(good);
    expect(c.result.projects).toBe(2);
    expect(c.last_error).toBe("boom");
  });
  test("unknown check fails loud", () => {
    expect(() => runBattery({ nope: async () => ({}) }, { storePath: store() }))
      .toThrow("doctor check unknown");
  });
  test("gate: reads never nag; state-changing pending nags; force recorded", async () => {
    const p = store();
    expect(gate({ cls: "read", storePath: p }).allow).toBe(true);
    const g = gate({ cls: "git-push", storePath: p });
    expect(g.allow).toBe(false);
    expect(g.exit).toBe(126);
    expect(g.nag).toContain("pending");
    expect(gate({ cls: "git-push", force: true, storePath: p }).allow).toBe(false);
    const f = gate({ cls: "git-push", force: true, approved: "oz said go", storePath: p });
    expect(f.allow).toBe(true);
    expect(loadStore(p).forces[0].approved).toBe("oz said go");
  });
  test("gate allows when blocking checks fresh ok", async () => {
    const p = store();
    await runBattery({ core: async () => ({}), dns: async () => ({}) },
      { storePath: p }).done;
    expect(gate({ cls: "deploy", storePath: p }).allow).toBe(true);
  });
  test("waitCheck subscribes until promise lands", async () => {
    const p = store();
    const { done } = runBattery({ dns: () => delay(40, { checked: 1 }) },
      { storePath: p });
    const st = await waitCheck("dns", { storePath: p, pollMs: 5 });
    expect(st.state).toBe("ok");
    await done;
  });
});
