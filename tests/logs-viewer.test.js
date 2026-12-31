// polybius log viewer client component (slice B mounts):
// states distinct, label+shape never color alone, fields.*
// discovered from results, preset joins, no token in markup.
import { expect, test } from "bun:test";
import { renderLogsViewerMount, renderTxLogsMount,
  renderProgressLogsMount, logsViewerAssets, envelopeSummary,
  discoverFields, isSkewed, levelBadge, stateBadge }
  from "../src/logs-viewer.js";

test("mount renders config + loading state, assets once", () => {
  const html = renderLogsViewerMount({ id: "lv1",
    api: "/api/logs/query", scopeLabel: "all properties" });
  expect(html).toContain('data-logs-viewer');
  expect(html).toContain("loading log viewer");
  expect(html).toContain("all properties");
  expect(html).not.toContain("read_token");
  const bare = renderLogsViewerMount({ id: "lv2",
    api: "/api/logs/query", assets: false });
  expect(bare).not.toContain("<script>");
  expect(logsViewerAssets()).toContain("data-logs-viewer");
});

test("envelope states distinct: empty vs unavailable vs partial", () => {
  const empty = envelopeSummary({ state: "empty", source: "central",
    fetched_at: "t", total: 0, returned: 0,
    scope: { label: "all" } });
  const un = envelopeSummary({ state: "unavailable",
    source: "central", fetched_at: "t", total: null,
    reason: "central down" });
  const partial = envelopeSummary({ state: "partial",
    source: "central", fetched_at: "t", missing: ["casu"] });
  expect(empty).toContain("○ empty");
  expect(un).toContain("▲ unavailable");
  expect(un).toContain("central down");
  expect(partial).toContain("◆ partial");
  expect(partial).toContain("missing: casu");
  expect(stateBadge("ok")).toContain("●");
});

test("clamp reported in envelope summary", () => {
  const s = envelopeSummary({ state: "ok", source: "central",
    fetched_at: "t", total: 1, returned: 1,
    scope: { label: "paste only", clamped: true,
      clamp_reasons: ["property casu outside mount scope, clamped"] } });
  expect(s).toContain("scope clamped");
  expect(s).toContain("casu outside mount scope");
});

test("level badge is glyph + label, never color alone", () => {
  expect(levelBadge("error")).toBe("▲ error");
  expect(levelBadge("warning")).toBe("◆ warning");
  expect(levelBadge("info")).toBe("▸ info");
});

test("fields discovered from results, scalars only", () => {
  const f = discoverFields([
    { fields: { tx: "tx-1", agent: "a", nested: { x: 1 } } },
    { fields: { tx: "tx-2", n: 3 } }, { fields: null }]);
  expect(f.tx).toEqual(["tx-1", "tx-2"]);
  expect(f.agent).toEqual(["a"]);
  expect(f.nested).toBeUndefined();
});

test("skew flagged beyond threshold", () => {
  expect(isSkewed({ ts: "2026-01-01T00:00:00Z",
    received_at: "2026-01-01T01:00:00Z" })).toBe(true);
  expect(isSkewed({ ts: "2026-01-01T00:00:00Z",
    received_at: "2026-01-01T00:01:00Z" })).toBe(false);
});

test("tx/progress preset joins are lazy read-side mounts", () => {
  const tx = renderTxLogsMount("tx-abc");
  expect(tx).toContain("fields.tx=tx-abc");
  expect(tx).toContain("&quot;tx&quot;:&quot;tx-abc&quot;");
  const prog = renderProgressLogsMount("p-1");
  expect(prog).toContain("fields.progress=p-1");
});
