/**
 * casu host-audit viewer layer (oz 2026-12-20 23:25 cst).
 *
 * data/viewer split: collectors capture data once (server casu,
 * docs/audit-spec.md); this module is only viewers over that data.
 * unified patterns, not one card per suggestion: gauge, trend,
 * facts, bar, tree, treemap, series, raw. each collector declares
 * a default viewer + selectable alternatives; the panel lets oz
 * switch viewer over the same captured data.
 *
 * one implementation, two runtimes: panel.js renders server-side
 * for the snapshot/no-js first paint, and inlines AUDIT_VIEWER_JS
 * (these same functions, serialized) so the hosted panel renders
 * live audit json client-side and viewer switching / run refresh
 * re-render without a second python mirror of the markup.
 *
 * visual standards (kb/visual-standards.md): human units, labels
 * never color alone (shape + text + hatch pattern), headings wrap
 * at word boundaries, contained sparklines/treemap, mobile stack.
 */

/** escape text for html. audit data is data, never markup. */
export function escA(value) {
  return String(value ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** bytes -> human unit, e.g. 15470994742 -> "14.4 GB". */
export function fmtBytes(n) {
  if (typeof n !== "number" || !isFinite(n)) return "?";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = Math.abs(n), i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  const s = i === 0 ? String(Math.round(v)) : v.toFixed(v >= 100 ? 0 : 1);
  return `${n < 0 ? "-" : ""}${s} ${units[i]}`;
}

/** kibibytes (meminfo shape) -> human unit. */
export function fmtKb(kb) {
  return typeof kb === "number" ? fmtBytes(kb * 1024) : "?";
}

/** ratio 0..1 -> whole percent text (oz: percentages, not decimals). */
export function fmtRatio(r) {
  return typeof r === "number" ? `${Math.round(r * 100)}%` : "?";
}

/** number trimmed to at most 3 decimals, no trailing zeros. */
export function fmtNum(n) {
  if (typeof n !== "number" || !isFinite(n)) return String(n ?? "?");
  return String(Math.round(n * 1000) / 1000);
}

/** seconds -> compact duration, e.g. 1403830 -> "16d 5h". */
export function fmtDuration(s) {
  if (typeof s !== "number" || !isFinite(s)) return "?";
  s = Math.max(0, Math.round(s));
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600),
    m = Math.floor(s % 3600 / 60), sec = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${sec}s`;
  return `${sec}s`;
}

/** iso timestamp -> oz local time label, never raw iso. */
export function fmtWhen(iso) {
  if (!iso) return "never";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "unknown";
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago",
    month: "short", day: "numeric", year: "numeric", hour: "numeric",
    minute: "2-digit", timeZoneName: "short" }).format(d).toLowerCase();
}

/** format a collector value by its key's unit convention. */
export function fmtKey(key, v) {
  if (typeof v !== "number") return String(v ?? "?");
  if (key.endsWith("_bytes")) return fmtBytes(v);
  if (key.endsWith("_kb")) return fmtKb(v);
  if (key.endsWith("_ratio")) return fmtRatio(v);
  if (key === "load_per_core") return fmtRatio(v);
  if (key.endsWith("_pct")) return `${Math.round(v)}%`;
  if (key === "uptime_s") return fmtDuration(v);
  return fmtNum(v);
}

/** trend delta as shape + signed human number, never color alone. */
export function deltaText(trend) {
  const t = trend || {};
  if (t.delta_previous == null) return "● no previous point";
  const d = t.delta_previous;
  const shape = d > 0 ? "▲" : d < 0 ? "▼" : "●";
  const mag = fmtKey(t.key || "", Math.abs(d));
  return `${shape} ${d >= 0 ? "+" : "-"}${mag} vs previous`;
}

/** sparkline text bars + numeric range; kept for cli/tests. */
export function sparkText(points) {
  const pts = (points || []).filter((v) => typeof v === "number");
  if (!pts.length) return "no points yet";
  const bars = "▁▂▃▄▅▆▇█", min = Math.min(...pts), max = Math.max(...pts);
  const spark = pts.map((v) => bars[max === min ? 3 : Math.round((v - min) / (max - min) * 7)]).join("");
  return `${spark} min=${min} max=${max} points=${pts.length}`;
}

/** contained svg sparkline: fixed viewBox, never overflows card.
 * min/max/last are text beside it, shape is not the only signal. */
export function sparkSvg(points, label) {
  const pts = (points || []).filter((v) => typeof v === "number");
  if (!pts.length) return `<span class="muted">no points yet</span>`;
  const min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
  const xy = pts.map((v, i) => [
    pts.length === 1 ? 50 : 2 + i / (pts.length - 1) * 96,
    24 - (v - min) / span * 20,
  ]);
  const line = xy.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" ");
  const last = xy[xy.length - 1];
  return `<svg class="audit-spark" viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label="${escA(label || "trend")} sparkline, ${pts.length} points"><polyline points="${line}" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.2" fill="currentColor"/></svg>`;
}

/** labeled gauge: hatched fill + percent text + shape status.
 * ratio is fill fraction; warnAt flips shape ● -> ▲ (text too). */
export function gaugeHtml(label, ratio, valueText, sub, warnAt) {
  const r = typeof ratio === "number" ? Math.max(0, Math.min(1, ratio)) : 0;
  const warn = typeof warnAt === "number" && ratio >= warnAt;
  return `<div class="audit-gauge">
<div class="audit-gauge-head"><span>${warn ? "▲" : "●"} ${escA(label)}</span><strong>${escA(valueText)}</strong></div>
<div class="audit-gauge-track" role="img" aria-label="${escA(label)} ${escA(valueText)}"><div class="audit-gauge-fill${warn ? " warn" : ""}" style="width:${(r * 100).toFixed(1)}%"></div></div>
${sub ? `<div class="audit-sub muted">${escA(sub)}</div>` : ""}</div>`;
}

/** fact sheet rows: label / human value, stacked, no raw keys. */
export function factsHtml(rows) {
  const body = rows.filter((r) => r && r[1] !== undefined && r[1] !== null && r[1] !== "")
    .map((r) => `<div class="audit-fact"><span class="audit-fact-label">${escA(r[0])}</span><span class="audit-fact-value">${escA(r[1])}</span></div>`).join("");
  return body ? `<div class="audit-facts">${body}</div>` : `<p class="muted">no values yet</p>`;
}

/** proportional labeled bars (storage dirs/files, filesystems).
 * items: {label, sub, bytes, shareOf}. size + share are text. */
export function barRowsHtml(items, shareOf) {
  const list = (items || []).filter((i) => i && typeof i.bytes === "number");
  if (!list.length) return `<p class="muted">nothing captured yet</p>`;
  const max = Math.max(...list.map((i) => i.bytes), 1);
  const total = shareOf || list.reduce((a, i) => a + i.bytes, 0) || 1;
  return `<div class="audit-bars">${list.map((i, idx) => `<div class="audit-bar-row">
<div class="audit-bar-head"><span class="audit-bar-label" title="${escA(i.title || i.label)}">${escA(i.label)}</span><span class="audit-bar-size">${escA(fmtBytes(i.bytes))} · ${escA(fmtRatio(i.bytes / total))}</span></div>
<div class="audit-bar-track"><div class="audit-bar-fill pat-${idx % 6}" style="width:${Math.max(0.6, i.bytes / max * 100).toFixed(1)}%"></div></div>
${i.sub ? `<div class="audit-sub muted">${escA(i.sub)}</div>` : ""}</div>`).join("")}</div>`;
}

/** trend viewer: headline last + delta, contained spark, range. */
export function trendHtml(collector) {
  const t = collector.trend || {};
  const pts = (t.spark || []).filter((v) => typeof v === "number");
  const range = pts.length
    ? `min ${fmtKey(t.key || "", Math.min(...pts))} · max ${fmtKey(t.key || "", Math.max(...pts))} · ${t.points ?? pts.length} points`
    : "no points yet";
  return `<div class="audit-trend">
<div class="audit-headline"><strong>${escA(fmtKey(t.key || "", t.last))}</strong><span>${escA(deltaText(t))}</span></div>
${sparkSvg(t.spark, collector.collector)}
<div class="audit-sub muted">${escA(range)}</div></div>`;
}

/** generic facts from values + scalar detail, humanized by key. */
export function genericFacts(collector) {
  const rows = [];
  for (const [k, v] of Object.entries(collector.values || {}))
    rows.push([k.replace(/_/g, " "), fmtKey(k, v)]);
  for (const [k, v] of Object.entries(collector.detail || {}))
    if (v === null || ["string", "number", "boolean"].includes(typeof v))
      rows.push([k.replace(/_/g, " "), fmtKey(k, v)]);
  return factsHtml(rows);
}

/** specs fact sheet: identity of the box, human units. */
export function specsFacts(c) {
  const v = c.values || {}, d = c.detail || {};
  return factsHtml([
    ["cpu", d.cpu_model], ["cores", v.cpu_count], ["arch", d.arch],
    ["memory", fmtKb(v.mem_total_kb)], ["disk", fmtBytes(v.disk_total_bytes)],
    ["os", d.os], ["kernel", d.kernel],
    ["runtime", d.runtime || d.python],
    ["booted", fmtWhen(d.boot_time)],
  ]);
}

/** memory gauge: used fill, available headline, swap second gauge. */
export function memoryGauge(c) {
  const v = c.values || {}, d = c.detail || {};
  const usedRatio = typeof v.mem_available_ratio === "number" ? 1 - v.mem_available_ratio : null;
  const swapUsed = v.swap_total_kb ? 1 - (v.swap_free_kb || 0) / v.swap_total_kb : null;
  return gaugeHtml("memory used", usedRatio,
      `${fmtRatio(usedRatio)} used`,
      `${fmtKb(v.mem_available_kb)} available of ${fmtKb(v.mem_total_kb)} · cache ${fmtKb(d.cached_kb)} · buffers ${fmtKb(d.buffers_kb)}`, 0.9)
    + (v.swap_total_kb ? gaugeHtml("swap used", swapUsed, `${fmtRatio(swapUsed)} used`,
      `${fmtKb((v.swap_total_kb || 0) - (v.swap_free_kb || 0))} of ${fmtKb(v.swap_total_kb)}`, 0.85) : "");
}

/** cpu gauge: usage fill, iowait/steal as labeled sub-facts. */
export function cpuGauge(c) {
  const v = c.values || {};
  return gaugeHtml("cpu usage", typeof v.usage_pct === "number" ? v.usage_pct / 100 : null,
      `${fmtNum(v.usage_pct)}%`, `${v.cpu_count ?? "?"} cores · iowait ${fmtNum(v.iowait_pct)}% · steal ${fmtNum(v.steal_pct)}%`, 0.85)
    + trendHtml(c);
}

/** load gauge: per-core fill (1.0 = saturated), 1/5/15 facts. */
export function loadGauge(c) {
  const v = c.values || {};
  return gaugeHtml("load per core", typeof v.load_per_core === "number" ? Math.min(1, v.load_per_core) : null,
      fmtRatio(v.load_per_core),
      `100% = saturated · load 1m ${fmtNum(v.load1)} · 5m ${fmtNum(v.load5)} · 15m ${fmtNum(v.load15)} · tasks ${v.tasks_running ?? "?"}/${v.tasks_total ?? "?"} running/total`, 0.85)
    + trendHtml(c);
}

/** uptime facts: duration headline, units shape+count. */
export function uptimeFacts(c) {
  const v = c.values || {}, d = c.detail || {};
  const failed = d.failed_units || [];
  return `<div class="audit-headline"><strong>${escA(fmtDuration(v.uptime_s))}</strong><span>up since ${escA(fmtWhen(d.boot_time))}</span></div>`
    + factsHtml([
      ["units running", v.units_running],
      ["units failed", `${v.units_failed ? "▲" : "●"} ${v.units_failed ?? 0}${failed.length ? ` (${failed.join(", ")})` : ""}`],
    ]);
}

/** storage bar: per-filesystem used/free stacked bar + labels. */
export function storageBar(c) {
  const fss = (c.detail || {}).filesystems || [];
  if (!fss.length) return genericFacts(c);
  return fss.map((fs) => {
    const usedRatio = fs.total_bytes ? fs.used_bytes / fs.total_bytes : 0;
    return `<div class="audit-fs">
<div class="audit-gauge-head"><span>${usedRatio >= 0.9 ? "▲" : "●"} ${escA(fs.path)}</span><strong>${escA(fmtBytes(fs.free_bytes))} free</strong></div>
<div class="audit-gauge-track" role="img" aria-label="${escA(fs.path)} ${escA(fmtRatio(usedRatio))} used"><div class="audit-gauge-fill${usedRatio >= 0.9 ? " warn" : ""}" style="width:${(usedRatio * 100).toFixed(1)}%"></div></div>
<div class="audit-sub muted">${escA(fmtBytes(fs.used_bytes))} used of ${escA(fmtBytes(fs.total_bytes))} · ${escA(fmtRatio(fs.free_ratio))} free</div></div>`;
  }).join("") + trendHtml(c);
}

/** storage-audit bar viewer: top dirs as proportional bars. */
export function storageAuditBars(c) {
  const dirs = ((c.detail || {}).top_dirs || []).slice(0, 12)
    .map((d) => ({ label: d.path, title: d.path, bytes: d.bytes }));
  return barRowsHtml(dirs, (c.values || {}).scanned_bytes);
}

/** build a path tree from flat top_dirs entries (cumulative bytes
 * per entry; internal nodes take max(entry, children sum)). */
export function buildDirTree(topDirs) {
  const root = { name: "/", path: "/", bytes: null, children: new Map() };
  for (const d of topDirs || []) {
    const parts = String(d.path || "").split("/").filter((p) => p && p !== ".");
    let node = root, path = "";
    for (const part of parts) {
      path += `/${part}`;
      if (!node.children.has(part))
        node.children.set(part, { name: part, path, bytes: null, children: new Map() });
      node = node.children.get(part);
    }
    if (typeof d.bytes === "number") node.bytes = Math.max(node.bytes || 0, d.bytes);
  }
  const fill = (node) => {
    let sum = 0;
    for (const child of node.children.values()) sum += fill(child);
    node.bytes = Math.max(node.bytes || 0, sum);
    return node.bytes;
  };
  fill(root);
  return root;
}

/** tree explorer viewer: nested expandable dirs, size+share+bar
 * per node, largest files as a labeled leaf list. */
export function storageAuditTree(c) {
  const detail = c.detail || {}, scanned = (c.values || {}).scanned_bytes || 0;
  const renderNode = (node, depth) => {
    const kids = [...node.children.values()].sort((a, b) => b.bytes - a.bytes);
    const share = scanned ? fmtRatio(node.bytes / scanned) : "?";
    const head = `<span class="audit-tree-name">${escA(node.name)}</span><span class="audit-tree-size">${escA(fmtBytes(node.bytes))} · ${escA(share)}</span>`;
    const bar = `<span class="audit-tree-bar"><span class="audit-bar-fill pat-${depth % 6}" style="width:${scanned ? Math.max(0.6, node.bytes / scanned * 100).toFixed(1) : 0}%"></span></span>`;
    if (!kids.length) return `<div class="audit-tree-leaf">${head}${bar}</div>`;
    return `<details class="audit-tree-node" ${depth < 2 ? "open" : ""}><summary>${head}${bar}</summary><div class="audit-tree-kids">${kids.map((k) => renderNode(k, depth + 1)).join("")}</div></details>`;
  };
  const root = buildDirTree(detail.top_dirs);
  const files = (detail.largest_files || []).slice(0, 10).map((f) => ({
    label: f.file, title: `${f.root || ""}/${f.file}`, bytes: f.bytes,
    sub: f.root || "",
  }));
  return `<div class="audit-tree">${[...root.children.values()].sort((a, b) => b.bytes - a.bytes).map((n) => renderNode(n, 0)).join("")}</div>`
    + (files.length ? `<h4>largest files</h4>${barRowsHtml(files, scanned)}` : "")
    + (detail.partial ? `<p>▲ partial — sizes are a floor</p>` : "");
}

/** squarified treemap layout: items {label,title,bytes} -> cells
 * with % coords. pure math, contained by the aspect-ratio box. */
export function treemapCells(items, total) {
  const list = (items || []).filter((i) => i.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
  const sum = total || list.reduce((a, i) => a + i.bytes, 0);
  if (!list.length || !sum) return [];
  const cells = [];
  // recursive split longest side by area share.
  const split = (list2, x, y, w, h) => {
    if (!list2.length) return;
    if (list2.length === 1) { cells.push({ ...list2[0], x, y, w, h }); return; }
    const s = list2.reduce((a, i) => a + i.bytes, 0);
    let acc = 0, cut = 1;
    while (cut < list2.length - 1 && acc + list2[cut - 1].bytes < s / 2) { acc += list2[cut - 1].bytes; cut++; }
    const a = list2.slice(0, cut), b = list2.slice(cut);
    const aShare = a.reduce((t, i) => t + i.bytes, 0) / s;
    if (w >= h) { split(a, x, y, w * aShare, h); split(b, x + w * aShare, y, w * (1 - aShare), h); }
    else { split(a, x, y, w, h * aShare); split(b, x, y + h * aShare, w, h * (1 - aShare)); }
  };
  split(list, 0, 0, 100, 100);
  return cells;
}

/** windirstat-style treemap viewer: area = bytes, every cell
 * labeled name + size + share, hatch pattern per rank (never
 * color alone), tiny cells keep title + list below carries text. */
export function storageAuditTreemap(c) {
  const detail = c.detail || {}, scanned = (c.values || {}).scanned_bytes || 0;
  const dirs = (detail.top_dirs || []).slice(0, 16)
    .map((d) => ({ label: d.path.split("/").filter(Boolean).pop() || d.path, title: d.path, bytes: d.bytes }));
  const shown = dirs.reduce((a, d) => a + d.bytes, 0);
  const other = scanned - shown;
  if (other > scanned * 0.005) dirs.push({ label: "other", title: "everything else scanned", bytes: other });
  const cells = treemapCells(dirs, scanned);
  if (!cells.length) return `<p class="muted">nothing captured yet</p>`;
  const box = cells.map((cell, idx) => {
    const share = scanned ? cell.bytes / scanned : 0;
    const tiny = cell.w < 14 || cell.h < 12;
    return `<div class="audit-treemap-cell pat-${idx % 6}" style="left:${cell.x.toFixed(2)}%;top:${cell.y.toFixed(2)}%;width:${cell.w.toFixed(2)}%;height:${cell.h.toFixed(2)}%" title="${escA(cell.title)} — ${escA(fmtBytes(cell.bytes))} (${escA(fmtRatio(share))})">
<span class="audit-treemap-label">${escA(cell.label)}</span>${tiny ? "" : `<span class="audit-treemap-size">${escA(fmtBytes(cell.bytes))} · ${escA(fmtRatio(share))}</span>`}</div>`;
  }).join("");
  return `<div class="audit-treemap" role="img" aria-label="treemap of scanned storage, largest ${escA(cells[0].title)} ${escA(fmtBytes(cells[0].bytes))}">${box}</div>
<div class="audit-sub muted">scanned ${escA(fmtBytes(scanned))} across ${escA(fmtNum((c.values || {}).files))} files${detail.partial ? " · ▲ partial" : ""}</div>`;
}

/** historical series viewer: one row per series, spark contained. */
export function historicalSeries(c) {
  const series = (c.detail || {}).series || {};
  const rows = Object.entries(series).map(([name, s]) => `<div class="audit-series-row">
<div class="audit-series-head"><span><strong>${escA(name)}</strong> <span class="muted">${escA(String(s.key || "").replace(/_/g, " "))}</span></span><span>${escA(fmtKey(s.key || "", s.last))} · ${escA(deltaText(s))}</span></div>
${sparkSvg(s.spark, `${name} trend`)}
<div class="audit-sub muted">${escA(s.points ?? 0)} points · last ${escA(fmtWhen(s.last_ts))}</div></div>`).join("");
  return rows || genericFacts(c);
}

/** raw viewer: the captured data itself, contained scroll. */
export function rawHtml(c) {
  return `<pre class="audit-raw">${escA(JSON.stringify(c, null, 2))}</pre>`;
}

/** viewer registry: id -> label + render(collector). unified
 * patterns; collectors pick from these, never bespoke cards. */
export const AUDIT_VIEWERS = {
  gauge: { label: "gauge", render: (c) => c.collector === "memory" ? memoryGauge(c)
    : c.collector === "cpu" ? cpuGauge(c) : c.collector === "load" ? loadGauge(c) : trendHtml(c) },
  trend: { label: "trend", render: trendHtml },
  facts: { label: "facts", render: (c) => c.collector === "specs" ? specsFacts(c)
    : c.collector === "uptime" ? uptimeFacts(c) : genericFacts(c) },
  bar: { label: "bars", render: (c) => c.collector === "storage" ? storageBar(c) : storageAuditBars(c) },
  tree: { label: "tree", render: storageAuditTree },
  treemap: { label: "treemap", render: storageAuditTreemap },
  series: { label: "series", render: historicalSeries },
  raw: { label: "raw data", render: rawHtml },
};

/** per-collector viewer choices, first = default. */
export const COLLECTOR_VIEWERS = {
  specs: ["facts", "raw"],
  memory: ["gauge", "trend", "facts", "raw"],
  cpu: ["gauge", "trend", "facts", "raw"],
  load: ["gauge", "trend", "facts", "raw"],
  uptime: ["facts", "trend", "raw"],
  storage: ["bar", "trend", "facts", "raw"],
  "storage-audit": ["treemap", "tree", "bar", "facts", "raw"],
  historical: ["series", "facts", "raw"],
};

/** unknown collector (oz 2026-12-28): fail loud, degrade
 * gracefully — loud notice explaining issue + failover, then
 * fallback ["facts","raw"]. notice once per collector per
 * process/page; panel-visible in card, console.warn always,
 * server sink (panel.js) reports to central errors store. */
let unknownCollectorSink = null;
const unknownCollectorNoticed = new Set();
export function setUnknownCollectorSink(fn) { unknownCollectorSink = fn; }
export function collectorViewers(collector) {
  const known = COLLECTOR_VIEWERS[collector];
  if (known) return { viewers: known, notice: null };
  const notice = `▲ unknown collector "${collector}": no COLLECTOR_VIEWERS mapping (typo or new collector?) — failing over to facts + raw viewers. add a mapping in src/audit-viewers.js.`;
  if (!unknownCollectorNoticed.has(collector)) {
    unknownCollectorNoticed.add(collector);
    console.warn(notice);
    try { if (unknownCollectorSink) unknownCollectorSink(notice, collector); }
    catch (e) { console.warn(`▲ unknown-collector notice sink failed: ${e && e.message}`); }
  }
  return { viewers: ["facts", "raw"], notice };
}

export const COLLECTOR_TAB_LABELS = {
  specs: "specs", memory: "memory", cpu: "cpu", load: "load",
  uptime: "uptime", storage: "storage", "storage-audit": "storage audit",
  historical: "history", dns: "dns", "harness-ledger": "harness ledger", elicit: "elicit", vault: "vault", go: "go",
};

/** dns audit tenant (oz 2026-12-22): zone vs registry expected,
 * missing/conflict by name, unprovisioned state. read-only. */
export function renderDnsAudit(dns) {
  if (!dns) return `<div class="card audit-card wide"><strong>▲ dns</strong><p class="muted">dns report unavailable</p></div>`;
  const c = dns.counts || {};
  const bad = (dns.rows || []).filter((r) => r.status === "missing" || r.status === "conflict");
  const rows = bad.map((r) =>
    `<div class="audit-fact"><span class="audit-fact-label">▲ ${escA(r.status)}</span><span class="audit-fact-value">${escA(r.name)} ${escA(r.type)} expected ${escA(r.expected)}${(r.actual || []).length ? ` actual ${escA(r.actual.join(", "))}` : ""}</span></div>`).join("");
  return `<div class="card audit-card wide" data-audit-card="dns" data-search-item data-search="audit dns zone records missing conflict unprovisioned">
<div class="audit-card-head"><strong>${dns.provisioned ? "●" : "▲"} dns · ${escA(dns.zone || "")}</strong></div>
<div class="audit-meta muted">${dns.provisioned ? `● provisioned via ${escA(dns.provider || "porkbun")}` : "▲ unprovisioned — no porkbun credentials; zone unchecked"} · ${escA(c.expected ?? "?")} expected · ● ${escA(c.present ?? "?")} present · ▲ ${escA(c.missing ?? "?")} missing · ▲ ${escA(c.conflict ?? "?")} conflict · ◆ ${escA(c.unchecked ?? "?")} unchecked</div>
${rows || `<p>● no missing/conflict records</p>`}</div>`;
}

/** harness ledger tenant (oz 2026-12-22, finished as audit tenant):
 * explorer shell only — rows/summary/providers load client-side from
 * session-gated /api/harness-ledger.json; panel client (hlMount)
 * binds + loads when this pane mounts. no token browser-side. */
export function renderLedgerAudit() {
  return `<p class="action-result" id="hl-status" role="status" aria-live="polite">◆ loading…</p>
<div class="hl-filters" role="group" aria-label="ledger filters">
<label class="hl-field hl-search">search <input id="hl-q" type="search" placeholder="model, client, user, entry"></label>
<label class="hl-field">family <select id="hl-family"><option value="">all families</option></select></label>
<label class="hl-field">status <select id="hl-status-filter"><option value="">all statuses</option></select></label>
<label class="hl-field">turn type <select id="hl-turn-type"><option value="">all turn types</option></select></label>
<label class="hl-field">window <select id="hl-window">
<option value="">all time</option><option value="24">last 24 hours</option>
<option value="168">last 7 days</option><option value="720">last 30 days</option>
</select></label>
</div>
<div class="action-actions">
<button type="button" id="hl-refresh">◆ refresh</button>
<button type="button" class="action-cancel" id="hl-clear">▲ clear filters</button>
</div>
<div id="hl-summary"></div>
<div id="hl-providers"></div>
<div id="hl-rows"></div>
<div class="action-actions">
<button type="button" id="hl-more" hidden>◆ load more rows</button>
</div>`;
}

/** elicit tenant (oz 2026-12-23): sessions shell only — rows load
 * client-side from session-gated /api/elicit.json; panel client
 * (elMount) binds + loads on mount. read-only, no token browser-side. */
export function renderElicitAudit() {
  return `<p class="action-result" id="el-status" role="status" aria-live="polite">◆ loading…</p>
<div class="action-actions">
<button type="button" id="el-refresh">◆ refresh</button>
<a href="https://elicit.casuconsulto.click/" target="_blank" rel="noopener">◆ open elicit</a>
</div>
<div id="el-sessions"></div>`;
}

/** vault tenant (oz 2026-12-23): requests shell only — rows load
 * client-side from session-gated /api/vault.json; panel client
 * (vaMount) binds + loads on mount. read-only, metadata only,
 * no token/ciphertext browser-side. */
export function renderVaultAudit() {
  return `<p class="action-result" id="va-status" role="status" aria-live="polite">◆ loading…</p>
<div class="action-actions">
<button type="button" id="va-refresh">◆ refresh</button>
</div>
<div id="va-requests"></div>`;
}

/** go tenant: health/auth shell only — status loads client-side
 * from session-gated /api/go.json; panel client (goMount) binds
 * + loads on mount. read-only, no token held panel-side, no
 * link rows (listing is oz-session only in the service). */
export function renderGoAudit() {
  return `<p class="action-result" id="go-status" role="status" aria-live="polite">◆ loading…</p>
<div class="action-actions">
<button type="button" id="go-refresh">◆ refresh</button>
<a href="https://go.preview.casuconsulto.click/" target="_blank" rel="noopener">◆ open go (preview)</a>
</div>
<div id="go-detail"></div>`;
}

export const COLLECTOR_TITLES = {
  specs: "specs", memory: "memory", cpu: "cpu", load: "load",
  uptime: "uptime", storage: "storage",
  "storage-audit": "storage audit — where usage sits",
  historical: "historical series",
};

/** render one collector card: header, meta, viewer switcher,
 * viewer body, run button. choice = selected viewer id. */
export function renderCollectorCard(host, c, choice) {
  const { viewers, notice } = collectorViewers(c.collector);
  const active = viewers.includes(choice) ? choice : viewers[0];
  const heavy = c.cost === "heavy";
  const wide = c.collector === "storage-audit" || c.collector === "historical";
  const switcher = viewers.map((v) =>
    `<button type="button" data-audit-viewer="${escA(v)}" data-audit-host="${escA(host)}" data-audit-collector="${escA(c.collector)}" aria-pressed="${v === active}">${escA(AUDIT_VIEWERS[v].label)}</button>`).join("");
  return `<div class="card audit-card${wide ? " wide" : ""}" id="audit-${escA(host)}-${escA(c.collector)}" data-audit-card="${escA(host)}:${escA(c.collector)}" data-search-item data-search="${escA(`audit ${host} ${c.collector} ${c.cost} ${c.description || ""}`.toLowerCase())}">
<div class="audit-card-head"><strong>${c.ok === false ? "▲" : "●"} ${escA(COLLECTOR_TITLES[c.collector] || c.collector)}</strong>${heavy ? `<span class="section-count">▲ heavy</span>` : ""}</div>
<div class="audit-meta muted">last run ${escA(fmtWhen(c.last_run))} · ${escA(fmtDuration(c.age_seconds))} ago · trigger ${escA(c.trigger || "-")} · took ${escA(fmtDuration((c.duration_ms || 0) / 1000))}</div>
${notice ? `<p class="action-result" role="alert">${escA(notice)}</p>` : ""}
<div class="audit-viewer-switch" role="group" aria-label="viewer for ${escA(c.collector)} on ${escA(host)}">${switcher}</div>
<div class="audit-viewer-body" data-audit-viewer-body>${AUDIT_VIEWERS[active].render(c)}</div>
<div class="search-actions"><button type="button" data-audit-run="${escA(c.collector)}" data-audit-host="${escA(host)}">◆ run ${escA(c.collector)} on ${escA(host)}${heavy ? " ▲ heavy" : ""}</button></div></div>`;
}

/** host summary strip: the four numbers oz glances at, labeled. */
export function hostSummaryHtml(a) {
  const col = a.collectors || {};
  const v = (id) => (col[id] || {}).values || {};
  const items = [
    ["load / core", fmtRatio(v("load").load_per_core)],
    ["memory available", fmtRatio(v("memory").mem_available_ratio)],
    ["disk free", `${fmtBytes(v("storage").disk_free_bytes)} (${fmtRatio(v("storage").disk_free_ratio)})`],
    ["uptime", fmtDuration(v("uptime").uptime_s)],
  ];
  return `<div class="audit-summary">${items.map(([k, val]) =>
    `<div class="audit-summary-item"><span class="audit-fact-label">${escA(k)}</span><strong>${escA(val)}</strong></div>`).join("")}</div>`;
}

/** run controls per host: subset checkboxes + selected run,
 * partial preset (preferred), full battery (advised against). */
export function runControlsHtml(host, a) {
  const ids = Object.keys(a.collectors || {});
  const boxes = ids.map((id) =>
    `<label class="audit-check"><input type="checkbox" data-audit-select="${escA(host)}" value="${escA(id)}"> ${escA(id)}${id === "storage-audit" ? " ▲" : ""}</label>`).join("");
  return `<fieldset class="audit-run-controls"><legend>run a new audit on ${escA(host)}</legend>
<div class="audit-checks">${boxes}</div>
<div class="search-actions">
<button type="button" data-audit-run-selected="${escA(host)}">◆ run selected on ${escA(host)}</button>
<button type="button" data-audit-run="load,memory,storage" data-audit-host="${escA(host)}">◆ run partial (load, memory, storage) — preferred</button>
<button type="button" data-audit-run="full" data-audit-host="${escA(host)}">▲ run full battery (heavy — advised against)</button>
</div></fieldset>`;
}

/** whole host-audit section over captured data {ec2, cloudzy}.
 * unit tab bar first (oz 2026-12-22): audits + dns tenant in a
 * horizontally scrolling tab bar, one pane at a time, host
 * dropdown retained, viewer switching preserved per audit.
 * choices: {"host:collector": viewerId, __unit: activeUnitId}. */
export function renderAuditSection(audit, choices, selectedHost, dns) {
  const status = `<p class="muted unit-auth-state" id="audit-status" role="status" aria-live="polite"></p>`;
  const host = selectedHost === "cloudzy" ? "cloudzy" : "ec2";
  const a = audit ? audit[host] : null;
  const collectors = a && a.live !== false ? Object.values(a.collectors || {}) : [];
  const units = [...collectors.map((c) => c.collector), "dns", "harness-ledger", "elicit", "vault", "go"];
  const active = units.includes((choices || {}).__unit) ? choices.__unit
    : collectors.length ? collectors[0].collector : "__host";
  const selector = `<div class="audit-host-row"><label class="audit-fact-label" for="audit-host-select">host</label><select id="audit-host-select" data-audit-host-select>${["ec2", "cloudzy"].map((h) =>
    `<option value="${h}"${h === host ? " selected" : ""}>${h}</option>`).join("")}</select></div>`;
  const tabbar = `<div class="unit-tabbar audit-tabbar" role="tablist" aria-label="audits">${units.map((u) => {
    const c = collectors.find((x) => x.collector === u);
    const mark = u === "harness-ledger" || u === "elicit" || u === "vault" || u === "go" ? "◆ "
      : u === "dns" ? (dns && dns.provisioned && !dns.counts?.missing && !dns.counts?.conflict ? "● " : "▲ ")
      : c && c.ok === false ? "▲ " : "";
    return `<button type="button" role="tab" data-audit-unit="${escA(u)}" aria-selected="${u === active}">${mark}${escA(COLLECTOR_TAB_LABELS[u] || u)}</button>`;
  }).join("")}</div>`;
  let pane;
  if (active === "dns") pane = renderDnsAudit(dns);
  else if (active === "harness-ledger") pane = renderLedgerAudit();
  else if (active === "elicit") pane = renderElicitAudit();
  else if (active === "vault") pane = renderVaultAudit();
  else if (active === "go") pane = renderGoAudit();
  else if (!audit || !a || a.live === false)
    pane = `<div class="card audit-card wide"><strong>▲ ${escA(host)} host audit unavailable (${escA(a?.error || "no data")})</strong>
<div class="search-actions"><button type="button" data-audit-run="load,memory,storage" data-audit-host="${escA(host)}">◆ run partial (load, memory, storage) on ${escA(host)}</button></div></div>`;
  else {
    const c = collectors.find((x) => x.collector === active) || collectors[0];
    pane = hostSummaryHtml(a)
      + renderCollectorCard(host, c, (choices || {})[`${host}:${c.collector}`])
      + runControlsHtml(host, a);
  }
  const json = JSON.stringify(audit || null).replace(/</g, "\\u003c");
  const dnsJson = JSON.stringify(dns ? { ...dns, source: undefined } : null).replace(/</g, "\\u003c");
  return selector + tabbar + status + pane
    + `<script type="application/json" id="audit-data">${json}</script>`
    + `<script type="application/json" id="dns-data">${dnsJson}</script>`;
}

/** audit viewer css, interpolated into panel style. patterns are
 * hatch angles/dots so series identity is never color alone. */
export const AUDIT_CSS = `
.audit-cards{grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));align-items:start}
.audit-card{min-width:0;overflow:hidden}
.audit-card-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}
.audit-meta{font-size:13px;margin:4px 0 8px;overflow-wrap:break-word}
.audit-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:10px;margin:10px 0}
.audit-summary-item{border:1px solid #555;border-radius:10px;padding:10px 12px;background:#1a1a1a;display:grid;gap:2px}
.audit-summary-item strong{font-size:19px;overflow-wrap:break-word}
.audit-viewer-switch{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.audit-viewer-switch button{min-height:40px;padding:6px 12px;font:inherit;font-size:14px;font-weight:700;cursor:pointer;background:#222;color:#eee;border:2px solid #777;border-radius:999px;touch-action:manipulation}
.audit-viewer-switch button[aria-pressed="true"]{background:#0f8;color:#06130c;border-color:#0f8}
.audit-viewer-switch button:focus-visible{outline:3px solid #ff0;outline-offset:2px}
.audit-viewer-body{min-width:0}
.audit-headline{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:baseline;margin:6px 0}
.audit-headline strong{font-size:26px}
.audit-sub{font-size:13px;margin-top:4px;overflow-wrap:break-word}
.audit-gauge,.audit-fs{margin:10px 0}
.audit-gauge-head,.audit-bar-head,.audit-series-head{display:flex;flex-wrap:wrap;gap:4px 12px;justify-content:space-between;align-items:baseline}
.audit-gauge-track,.audit-bar-track{height:18px;border:2px solid #777;border-radius:6px;overflow:hidden;background:#000;margin-top:5px}
.audit-bar-track{height:14px}
.audit-gauge-fill,.audit-bar-fill{height:100%;background:repeating-linear-gradient(45deg,#0f8 0 6px,#0a6 6px 12px)}
.audit-gauge-fill.warn{background:repeating-linear-gradient(-45deg,#fc3 0 6px,#a80 6px 12px)}
.audit-facts{display:grid;gap:0;margin:6px 0}
.audit-fact{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:4px 14px;padding:6px 0;border-bottom:1px solid #333}
.audit-fact-label{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;opacity:.75;overflow-wrap:break-word}
.audit-fact-value{overflow-wrap:break-word;text-align:right}
.audit-bars{display:grid;gap:10px;margin:6px 0}
.audit-bar-label{overflow-wrap:anywhere;min-width:0}
.audit-bar-size{white-space:nowrap;font-weight:700}
.audit-spark{display:block;width:100%;height:44px;margin:6px 0;color:#0f8}
.audit-series-row{padding:8px 0;border-bottom:1px solid #333}
.audit-treemap{position:relative;width:100%;aspect-ratio:4/3;border:2px solid #777;border-radius:8px;overflow:hidden;background:#000}
.audit-treemap-cell{position:absolute;border:1px solid #111;padding:4px 6px;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-start;min-width:0}
.audit-treemap-label{font-weight:700;font-size:13px;line-height:1.2;overflow-wrap:anywhere}
.audit-treemap-size{font-size:12px;white-space:nowrap}
.pat-0{background:repeating-linear-gradient(45deg,#14532d 0 7px,#166534 7px 14px)}
.pat-1{background:repeating-linear-gradient(-45deg,#164e63 0 7px,#155e75 7px 14px)}
.pat-2{background:repeating-linear-gradient(0deg,#4a044e 0 7px,#701a75 7px 14px)}
.pat-3{background:repeating-linear-gradient(90deg,#500724 0 7px,#831843 7px 14px)}
.pat-4{background:radial-gradient(circle,#365314 2px,#1a2e05 2.5px);background-size:9px 9px}
.pat-5{background:repeating-linear-gradient(135deg,#713f12 0 7px,#854d0e 7px 14px)}
.audit-tree{margin:6px 0}
.audit-tree-node{border:0;background:none;padding:2px 0;margin:0}
.audit-tree-node>summary{min-height:40px;font-size:15px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;align-items:center}
.audit-tree-kids{margin-left:16px;border-left:2px solid #444;padding-left:10px}
.audit-tree-leaf{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;padding:5px 0;align-items:center}
.audit-tree-name{overflow-wrap:anywhere;min-width:0}
.audit-tree-size{white-space:nowrap;font-weight:700}
.audit-tree-bar{grid-column:1/-1;display:block;height:8px;border:1px solid #555;border-radius:4px;overflow:hidden;background:#000}
.audit-tree-bar .audit-bar-fill{display:block}
.audit-raw{max-height:420px;overflow:auto;font-size:12px;border:1px solid #444;border-radius:8px;padding:10px}
.audit-host-row{display:flex;gap:10px;align-items:center;margin:4px 0 8px}.audit-host-row select{width:auto;min-width:150px;min-height:48px}
.audit-host-select button,.audit-list-items button{min-height:48px;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer;background:#222;color:#eee;border:2px solid #777;border-radius:10px;touch-action:manipulation;text-align:left}
.audit-host-select button[aria-pressed="true"]{background:#0f8;color:#06130c;border-color:#0f8}
.audit-host-select button:focus-visible,.audit-list-items button:focus-visible{outline:3px solid #ff0;outline-offset:2px}
.audit-list{margin:10px 0}
.audit-list-items{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:8px;margin-top:8px}
.audit-run-controls{border:1px solid #555;border-radius:10px;margin:14px 0;padding:10px 14px;min-width:0}
.audit-run-controls legend{font-weight:700;padding:0 6px}
.audit-checks{display:flex;flex-wrap:wrap;gap:8px 18px;margin:8px 0}
.audit-check{display:flex;align-items:center;gap:8px;min-height:44px;cursor:pointer}
.audit-check input{width:22px;height:22px;min-height:22px;accent-color:#0f8}
@media(max-width:760px){
  .audit-cards{grid-template-columns:minmax(0,1fr)}
  .audit-treemap{aspect-ratio:1/1}
  .audit-fact{grid-template-columns:minmax(0,1fr)}
  .audit-fact-value{text-align:left}
}
@media(prefers-color-scheme:light){
  .audit-summary-item{background:#fff}
  .audit-viewer-switch button{background:#eee;color:#111}
  .audit-gauge-track,.audit-bar-track,.audit-treemap{background:#fff}
  .audit-treemap-cell{color:#fff}
}
`;

/** functions serialized into the panel page: same code renders
 * live data client-side. keep this list complete — a missing
 * helper is a runtime ReferenceError in the browser only. */
const CLIENT_FNS = [
  escA, fmtBytes, fmtKb, fmtRatio, fmtNum, fmtDuration, fmtWhen, fmtKey,
  deltaText, sparkText, sparkSvg, gaugeHtml, factsHtml, barRowsHtml,
  trendHtml, genericFacts, specsFacts, memoryGauge, cpuGauge, loadGauge,
  uptimeFacts, storageBar, storageAuditBars, buildDirTree,
  storageAuditTree, treemapCells, storageAuditTreemap, historicalSeries,
  rawHtml, collectorViewers, renderCollectorCard, hostSummaryHtml, runControlsHtml,
  renderDnsAudit, renderLedgerAudit, renderElicitAudit, renderAuditSection,
];

/** client runtime: viewer registry + switching + live re-render.
 * panel.js inlines this verbatim; auditInit(callback) wires the
 * embedded #audit-data json (snapshot or hosted live injection). */
export const AUDIT_VIEWER_JS = `
${CLIENT_FNS.map((f) => f.toString()).join("\n")}
const AUDIT_VIEWERS = {
  gauge: { label: "gauge", render: (c) => c.collector === "memory" ? memoryGauge(c)
    : c.collector === "cpu" ? cpuGauge(c) : c.collector === "load" ? loadGauge(c) : trendHtml(c) },
  trend: { label: "trend", render: trendHtml },
  facts: { label: "facts", render: (c) => c.collector === "specs" ? specsFacts(c)
    : c.collector === "uptime" ? uptimeFacts(c) : genericFacts(c) },
  bar: { label: "bars", render: (c) => c.collector === "storage" ? storageBar(c) : storageAuditBars(c) },
  tree: { label: "tree", render: storageAuditTree },
  treemap: { label: "treemap", render: storageAuditTreemap },
  series: { label: "series", render: historicalSeries },
  raw: { label: "raw data", render: rawHtml },
};
const COLLECTOR_VIEWERS = ${JSON.stringify(COLLECTOR_VIEWERS)};
let unknownCollectorSink = null;
const unknownCollectorNoticed = new Set();
const COLLECTOR_TITLES = ${JSON.stringify(COLLECTOR_TITLES)};
const COLLECTOR_TAB_LABELS = ${JSON.stringify(COLLECTOR_TAB_LABELS)};
let auditData = null;
let dnsData = null;
let auditHost = "ec2";
const auditViewerChoice = {};
let auditAfterRender = null;
function auditRender() {
  const el = document.querySelector('#audit-live');
  if (!el || (!auditData && !dnsData)) return;
  el.innerHTML = renderAuditSection(auditData, auditViewerChoice, auditHost, dnsData);
  if (auditAfterRender) auditAfterRender();
}
function auditInit(afterRender) {
  auditAfterRender = afterRender || null;
  const tag = document.querySelector('#audit-data');
  if (tag) {
    try { auditData = JSON.parse(tag.textContent); } catch (e) { auditData = null; }
  }
  const dtag = document.querySelector('#dns-data');
  if (dtag) {
    try { dnsData = JSON.parse(dtag.textContent); } catch (e) { dnsData = null; }
  }
  const slug = (location.hash || '').replace(/^#/, '');
  if (slug.startsWith('host-audit/')) auditViewerChoice.__unit = slug.slice(11);
  if (auditData || dnsData) auditRender();
}
if (typeof document !== 'undefined') document.addEventListener('change', (e) => {
  const hs = e.target.closest('[data-audit-host-select]');
  if (hs) { auditHost = hs.value; auditRender(); }
});
if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  const unit = e.target.closest('[data-audit-unit]');
  if (unit) { auditViewerChoice.__unit = unit.dataset.auditUnit;
    history.replaceState(null, '', location.pathname + '#host-audit/' + unit.dataset.auditUnit);
    auditRender(); return; }
  const b = e.target.closest('[data-audit-viewer]');
  if (!b || !auditData) return;
  const host = b.dataset.auditHost, cid = b.dataset.auditCollector, viewer = b.dataset.auditViewer;
  auditViewerChoice[host + ':' + cid] = viewer;
  const card = b.closest('[data-audit-card]');
  const collector = auditData[host] && auditData[host].collectors && auditData[host].collectors[cid];
  if (card && collector) {
    const body = card.querySelector('[data-audit-viewer-body]');
    if (body) body.innerHTML = AUDIT_VIEWERS[viewer].render(collector);
    for (const btn of card.querySelectorAll('[data-audit-viewer]'))
      btn.setAttribute('aria-pressed', String(btn.dataset.auditViewer === viewer));
  }
});
`.replaceAll("</script", "<\\/script");
