import { test, expect } from "bun:test";
import {
  AUDIT_VIEWER_JS, AUDIT_VIEWERS, COLLECTOR_VIEWERS, buildDirTree,
  collectorViewers, fmtBytes, fmtDuration, fmtKey, renderAuditSection,
  renderCollectorCard, setUnknownCollectorSink, treemapCells,
} from "../src/audit-viewers.js";

const storageAudit = {
  collector: "storage-audit", cost: "heavy", ok: true,
  description: "where usage sits", last_run: "2026-12-20T00:00:00Z",
  age_seconds: 3600, trigger: "scheduled", duration_ms: 11036,
  values: { scanned_bytes: 15470994742, files: 58128, dirs: 6200, entries: 64328, partial: 0 },
  detail: {
    partial: false,
    top_dirs: [
      { path: "/home/ubuntu/music-audio", bytes: 12503375684 },
      { path: "/home/ubuntu/kinesys", bytes: 1186811027 },
      { path: "/srv/projects/ransom", bytes: 645154676 },
    ],
    largest_files: [{ root: "/home/ubuntu", file: "big.tgz", bytes: 405360638 }],
  },
  trend: { key: "scanned_bytes", last: 15470994742, spark: [15470994742] },
};

test("human units, never raw bytes/kb/seconds", () => {
  expect(fmtBytes(15470994742)).toBe("14.4 GB");
  expect(fmtBytes(5544222720)).toBe("5.2 GB");
  expect(fmtKey("mem_total_kb", 931292)).toBe("909 MB");
  expect(fmtKey("mem_available_ratio", 0.2808)).toBe("28%");
  expect(fmtKey("usage_pct", 4.95)).toBe("5%");
  expect(fmtKey("load_per_core", 0.5)).toBe("50%");
  expect(fmtDuration(1403830)).toBe("16d 5h");
  expect(fmtDuration(237)).toBe("3m 57s");
});

test("viewer registry: unified patterns, per-collector defaults", () => {
  expect(Object.keys(AUDIT_VIEWERS).sort()).toEqual(
    ["bar", "facts", "gauge", "raw", "series", "tree", "treemap", "trend"]);
  expect(COLLECTOR_VIEWERS["storage-audit"][0]).toBe("treemap");
  expect(COLLECTOR_VIEWERS["storage-audit"]).toContain("tree");
  expect(COLLECTOR_VIEWERS.memory[0]).toBe("gauge");
  expect(COLLECTOR_VIEWERS.specs[0]).toBe("facts");
  expect(COLLECTOR_VIEWERS.storage[0]).toBe("bar");
  expect(COLLECTOR_VIEWERS.historical[0]).toBe("series");
  for (const viewers of Object.values(COLLECTOR_VIEWERS)) {
    expect(viewers).toContain("raw");
    for (const v of viewers) expect(AUDIT_VIEWERS[v]).toBeDefined();
  }
});

test("treemap cells tile the box, area proportional", () => {
  const cells = treemapCells([
    { label: "a", bytes: 75 }, { label: "b", bytes: 15 }, { label: "c", bytes: 10 },
  ], 100);
  expect(cells.length).toBe(3);
  const area = cells.reduce((t, c) => t + c.w * c.h, 0);
  expect(area).toBeCloseTo(10000, 0);
  expect(cells[0].w * cells[0].h).toBeCloseTo(7500, 0);
  for (const c of cells) {
    expect(c.x).toBeGreaterThanOrEqual(0); expect(c.y).toBeGreaterThanOrEqual(0);
    expect(c.x + c.w).toBeLessThanOrEqual(100.01);
    expect(c.y + c.h).toBeLessThanOrEqual(100.01);
  }
});

test("storage-audit viewers: treemap labels, tree nesting, bars", () => {
  const treemap = AUDIT_VIEWERS.treemap.render(storageAudit);
  expect(treemap).toContain("audit-treemap");
  expect(treemap).toContain("music-audio");
  expect(treemap).toContain("11.6 GB");
  expect(treemap).toContain("pat-0"); // pattern, never color alone
  const tree = AUDIT_VIEWERS.tree.render(storageAudit);
  expect(tree).toContain("audit-tree-node");
  expect(tree).toContain("ubuntu");
  expect(tree).toContain("largest files");
  expect(tree).toContain("big.tgz");
  const bars = AUDIT_VIEWERS.bar.render(storageAudit);
  expect(bars).toContain("/home/ubuntu/music-audio");
  const root = buildDirTree(storageAudit.detail.top_dirs);
  expect(root.children.get("home").bytes).toBeGreaterThan(12503375684);
});

test("collector card: switcher, meta human, run button, choice honored", () => {
  const card = renderCollectorCard("ec2", storageAudit);
  expect(card).toContain('data-audit-viewer="treemap"');
  expect(card).toContain('aria-pressed="true"');
  expect(card).toContain("last run dec 19, 2026, 6:00 pm cst");
  expect(card).toContain("1h 0m ago");
  expect(card).toContain('data-audit-run="storage-audit"');
  expect(card).toContain("▲ heavy"); expect(card).not.toContain("advised against");
  const treeCard = renderCollectorCard("ec2", storageAudit, "tree");
  expect(treeCard).toContain("audit-tree");
  expect(treeCard).not.toContain("audit-treemap\"");
});

test("section: summary strip, subset controls, data embed, no raw dump", () => {
  const html = renderAuditSection({
    ec2: { live: true, fetched_at: "2026-12-20T20:00:00Z", collectors: {
      load: { collector: "load", cost: "cheap", ok: true, description: "loadavg",
        last_run: "2026-12-20T20:00:00Z", age_seconds: 30, trigger: "scheduled",
        duration_ms: 2, values: { load_per_core: 0.5, load1: 1, load5: 1, load15: 1 },
        trend: { key: "load_per_core", last: 0.5, previous: 0.4, delta_previous: 0.1, spark: [0.4, 0.5] },
        detail: {} },
      "storage-audit": storageAudit } },
    cloudzy: { live: false, error: "Timeout" } });
  // unit tab bar first (oz 2026-12-22): audits + dns tenant,
  // host dropdown, one pane, no narration above the bar
  for (const marker of ["advised against",
    "load / core", "run selected on ec2", 'data-audit-select="ec2"',
    'data-audit-run="full"', 'id="audit-data"', 'id="dns-data"',
    'data-audit-host-select', '<option value="cloudzy">cloudzy</option>',
    'class="unit-tabbar audit-tabbar"', 'data-audit-unit="load"',
    'data-audit-unit="storage-audit"', 'data-audit-unit="dns"',
    "▲ +10% vs previous"])
    expect(html).toContain(marker);
  expect(html).not.toContain("partial audits preferred");
  expect(html.indexOf("unit-tabbar")).toBeLessThan(html.indexOf("audit-summary"));
  // one pane at a time: storage-audit card not rendered until its tab
  expect(html).not.toContain('data-audit-card="ec2:storage-audit"');
  const dnsPane = renderAuditSection({ ec2: { live: true, collectors: {} } },
    { __unit: "dns" }, "ec2",
    { zone: "casuconsulto.click", provisioned: false, counts: { expected: 2, present: 1, missing: 1, conflict: 0, unchecked: 0 },
      rows: [{ name: "elicit.casuconsulto.click", type: "A", expected: "172.86.85.253", status: "missing", actual: [] }],
      source: "zone truth unchecked" });
  expect(dnsPane).toContain("unprovisioned — no porkbun credentials"); expect(dnsPane).not.toContain("zone truth unchecked");
  expect(dnsPane).toContain("elicit.casuconsulto.click");
  // the screenshot failure mode: raw key=value dumps in cards
  expect(html).not.toContain("mem_total_kb=");
  expect(html).not.toContain("scanned_bytes=");
  // host selector: one host at a time, cloudzy on request
  expect(html).not.toContain("cloudzy host audit unavailable");
  const cz = renderAuditSection({ ec2: { live: true, collectors: {} },
    cloudzy: { live: false, error: "Timeout" } }, {}, "cloudzy");
  expect(cz).toContain("cloudzy host audit unavailable");
  expect(cz).toContain('<option value="cloudzy" selected>cloudzy</option>');
});

test("client js: same renderers serialized, no script breakout", () => {
  expect(AUDIT_VIEWER_JS).toContain("function renderAuditSection");
  expect(AUDIT_VIEWER_JS).toContain("function storageAuditTreemap");
  expect(AUDIT_VIEWER_JS).toContain("auditInit");
  expect(AUDIT_VIEWER_JS).not.toContain("</script");
  // serialized client code evaluates and renders identically
  const fn = new Function(`${AUDIT_VIEWER_JS}; return renderCollectorCard;`);
  const clientRender = fn();
  expect(clientRender("ec2", storageAudit)).toBe(renderCollectorCard("ec2", storageAudit));
});

test("unknown collector: loud notice + failover to facts/raw (oz 2026-12-28)", () => {
  const warns = [], sunk = [];
  const origWarn = console.warn;
  console.warn = (m) => warns.push(String(m));
  setUnknownCollectorSink((message, collector) => sunk.push({ message, collector }));
  try {
    const c = { collector: "nope-collector", cost: "cheap", ok: true,
      last_run: "2026-12-28T00:00:00Z", age_seconds: 60, trigger: "scheduled",
      duration_ms: 5, values: { x: 1 } };
    const html = renderCollectorCard("ec2", c);
    // panel-visible loud notice explaining issue + failover
    expect(html).toContain('role="alert"');
    expect(html).toContain("unknown collector &quot;nope-collector&quot;");
    expect(html).toContain("failing over to facts + raw");
    // fallback viewers rendered
    expect(html).toContain('data-audit-viewer="facts"');
    expect(html).toContain('data-audit-viewer="raw"');
    // console warn + errors-store sink, once per collector
    expect(warns.length).toBe(1);
    expect(sunk.length).toBe(1);
    expect(sunk[0].collector).toBe("nope-collector");
    renderCollectorCard("ec2", c);
    expect(warns.length).toBe(1);
    expect(sunk.length).toBe(1);
    // known collector: no notice
    expect(collectorViewers("memory").notice).toBeNull();
    expect(renderCollectorCard("ec2", storageAudit)).not.toContain('role="alert"');
    // client bundle carries same notice path
    expect(AUDIT_VIEWER_JS).toContain("unknownCollectorNoticed");
    const clientRender = new Function(`${AUDIT_VIEWER_JS}; return renderCollectorCard;`)();
    const clientHtml = clientRender("ec2", { ...c, collector: "client-nope" });
    expect(clientHtml).toContain("unknown collector &quot;client-nope&quot;");
    expect(clientHtml).toContain('data-audit-viewer="raw"');
  } finally {
    console.warn = origWarn;
    setUnknownCollectorSink(null);
  }
});
