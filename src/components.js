/**
 * components: structural component registry, harvest slice 1
 * (spec component-registry-harvest, oz go 2026-12-28; census
 * first, then harvest from infra). extends the themes registry
 * (COMPONENTS.md, identity/chrome) rather than a parallel one:
 * structural components harvested from the infra panel register
 * here with caps-like documentation — purpose, when, how, shadow,
 * no-js form, data shape. dispatch-registered: render by id
 * through COMPONENTS, unknown id fails loud. builders per
 * presentation layer (slice 2, oz 2026-12-28): ssr props->markup,
 * client props->dom/attrs in a client property, enhance wires
 * behavior onto markup already in the page (no-js base +
 * progressive enrichment as a component property, not per-surface
 * hand-wiring). same props contract across layers.
 * progress/limits/rules are build-not-harvest, later slices.
 */

/** escape text for html rendering. data is never markup. */
export function esc(value) {
  return String(value ?? "").replace(/[&<>\"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** searchable item attrs: global search matches on data-search text. */
export const searchAttrs = (text) => `data-search-item data-search="${esc(String(text).toLowerCase())}"`;

/** unit section (oz 2026-12-22): plain title, tab bar first inside,
 * no count pill, no filter, no narration above the bar. switching
 * is for units; scrolling is for reading. */
export const unitSection = (id, title, body) => `<div class="tab-panel" id="tab-panel-${id}" role="tabpanel" aria-labelledby="tab-btn-${id}" data-tab-panel="${id}" hidden><section class="panel-section unit-section" data-panel-section="${id}"><h2 class="unit-title">${title}</h2>${body}<p class="no-results" data-no-results hidden>▲ no results for current search</p></section></div>`;

/** unit tab bar + panes (oz 2026-12-23): expanding cards are not
 * the default container — units switch, dense lists scroll to
 * read, counts sit in the open. details only where expansion is
 * the job (settings, secondary history, raw viewer). searching
 * shows every pane so matched rows surface. */
export function unitTabs(id, units) {
  const bar = units.map((u, n) => `<button type="button" role="tab" data-unit-tab="${esc(u.id)}" aria-selected="${n === 0}">${esc(u.label)}</button>`).join("");
  const panes = units.map((u, n) => `<div data-unit-pane="${esc(u.id)}"${n === 0 ? "" : " hidden"}>${u.body}</div>`).join("");
  return `<div data-unit-tabs="${esc(id)}"><div class="unit-tabbar" role="tablist" aria-label="${esc(id)}">${bar}</div>${panes}</div>`;
}

/** catalog -> reader (oz 2026-12-23 kb library): compact rows,
 * one entry open at a time, back to catalog, #<kind>/<id> hash.
 * rows carry body search attrs so global search finds entries. */
export function catalogReader(kind, entries) {
  const rows = entries.map((e) => `<button type="button" class="catalog-row" data-catalog-open="${esc(kind)}:${esc(e.id)}" ${e.attrs || ""} ${searchAttrs(`${kind} ${e.id} ${e.title} ${e.summary} ${e.search || ""}`)}><span class="catalog-title">${esc(e.title)}</span>${e.summary ? `<span class="catalog-summary muted">${esc(e.summary)}</span>` : ""}</button>`).join("");
  const readers = entries.map((e) => `<article class="reader" data-reader="${esc(kind)}:${esc(e.id)}" hidden>
<button type="button" class="reader-back" data-catalog-back="${esc(kind)}">← ${esc(kind)}</button>
<h3>${esc(e.title)}</h3>
${e.body}</article>`).join("");
  return `<div data-catalog="${esc(kind)}"><div class="catalog" data-catalog-list="${esc(kind)}">${rows}</div>${readers}</div>`;
}

/** status language: glyph + text, never color alone (protanomaly);
 * whole percentages; counts in the open. */
export const STATUS_GLYPHS = { ok: "●", warn: "◆", bad: "▲", info: "■", reference: "▸" };
export function statusLabel(state, text) {
  const glyph = STATUS_GLYPHS[state];
  if (!glyph) throw new Error(`unknown status state: ${state} (known: ${Object.keys(STATUS_GLYPHS).join(", ")})`);
  return `${glyph} ${text}`;
}
export const wholePercent = (n, d) => d > 0 ? Math.round((n / d) * 100) : 0;
export const countLabel = (label, count) => `${label} (${count})`;


/** enhance: catalog open/back delegation on a root. opts.onOpen
 * (kind, id) lets a host add routing; generic behavior is here. */
export function enhanceCatalog(root, opts = {}) {
  const apply = (wrap, kind, id) => {
    const key = kind + ":" + id;
    let found = !id;
    for (const r of wrap.querySelectorAll("[data-reader]")) {
      const on = r.dataset.reader === key;
      r.hidden = !on;
      if (on) found = true;
    }
    const list = wrap.querySelector("[data-catalog-list]");
    if (list) list.hidden = found && !!id;
    opts.onOpen?.(kind, id, wrap, found);
    return found;
  };
  const onClick = (e) => {
    const open = e.target.closest?.("[data-catalog-open]");
    const back = open ? null : e.target.closest?.("[data-catalog-back]");
    if (!open && !back) return;
    const key = open ? open.dataset.catalogOpen : back.dataset.catalogBack + ":";
    const kind = key.slice(0, key.indexOf(":"));
    const id = key.slice(key.indexOf(":") + 1);
    const wrap = (open || back).closest("[data-catalog]");
    if (wrap) apply(wrap, kind, id);
  };
  root.addEventListener("click", onClick);
  const destroy = () => root.removeEventListener?.("click", onClick);
  // programmatic open for host routing (hash init): same apply path
  destroy.open = (kind, id) => {
    const wrap = root.querySelector?.(`[data-catalog="${kind}"]`);
    return wrap ? apply(wrap, kind, id) : false;
  };
  return destroy;
}

/** enhance: unit tab switching delegation on a root. */
export function enhanceUnitTabs(root) {
  const onClick = (e) => {
    const t = e.target.closest?.("[data-unit-tab]");
    if (!t) return;
    const wrap = t.closest("[data-unit-tabs]");
    if (!wrap) return;
    for (const b of wrap.querySelectorAll("[data-unit-tab]"))
      b.setAttribute("aria-selected", String(b === t));
    for (const pane of wrap.querySelectorAll("[data-unit-pane]"))
      pane.hidden = pane.dataset.unitPane !== t.dataset.unitTab;
  };
  root.addEventListener("click", onClick);
  return () => root.removeEventListener?.("click", onClick);
}

/** enhance for components with no behavior: declared, not absent. */
export const enhanceNone = () => () => {};

/** client builder factory for element components: parse the ssr
 * markup into a live element (same contract, equivalent markup),
 * enhance it, return it for insertion. */
const clientElement = (ssr, enhance) => (props, doc = globalThis.document) => {
  if (!doc?.createElement) throw new Error("client builder needs a document");
  const tpl = doc.createElement("template");
  tpl.innerHTML = ssr(props).trim();
  const el = tpl.content.firstElementChild;
  enhance(el);
  return el;
};

/** registry: dispatch table of harvested structural components.
 * docs fields are the caps-like documentation contract. */
export const COMPONENTS = {
  "catalog-reader": {
    render: ({ kind, entries }) => catalogReader(kind, entries),
    purpose: "browse a set of entries as compact rows, open one at a time in a reader, back to catalog",
    when: "library-shaped sets: kb topics, projects, records, logs — finding data must not mean scrolling interface",
    how: "entries carry id/title/summary/body; rows are full-width tap targets; hash #<kind>/<id> addresses an entry",
    shadow: "vertical expanding-card stack (interface-scrolling); reader content absent until fetch (delivered-below-promised)",
    nojs: "rows and reader bodies all in markup; hidden reader is enhancement state, content present without js",
    data: "entries[{id,title,summary,body,search?,attrs?}], kind string",
    anti_patterns: ["interface-scrolling", "affordance-invisibility"],
  },
  "unit-tabs": {
    render: ({ id, units }) => unitTabs(id, units),
    purpose: "switch between units (panes) with a tab bar; counts sit in the open on labels",
    when: "parallel buckets inside a section: hosts, collectors, categories — switching, not scrolling",
    how: "units[{id,label,body}]; first pane visible; search shows every pane so matches surface",
    shadow: "scroll-through-chunks of units; pills buried under chrome instead of attached tabs",
    nojs: "first pane visible, remaining panes in markup",
    data: "id string, units[{id,label,body}]",
    anti_patterns: ["interface-scrolling", "chrome-crowding"],
  },
  "unit-section": {
    render: ({ id, title, body }) => unitSection(id, title, body),
    purpose: "section shell: plain title, content, no narration chrome above the work",
    when: "every top-level panel section",
    how: "title is the plain name; status/freshness lives on status surfaces, not a global header",
    shadow: "how-to-read intros, count pills, filter chrome above the bar (chrome crowding, over-explanation)",
    nojs: "section markup complete; tab switching is enhancement",
    data: "id, title, body html",
    anti_patterns: ["chrome-crowding"],
  },
  "status-language": {
    render: ({ state, text }) => esc(statusLabel(state, text)),
    purpose: "status as glyph + text, whole percentages, counts in the open",
    when: "any state, health, freshness, or proportion shown to oz",
    how: "statusLabel(state,text); wholePercent(n,d); countLabel(label,count); glyphs ok ● warn ◆ bad ▲ info ■ reference ▸",
    shadow: "color-alone status (invisible to protanomaly); decimal percentages; bare counts without names",
    nojs: "plain text, no js involved",
    data: "state enum, text; n/d numbers",
    anti_patterns: ["affordance-invisibility", "delivered-below-promised"],
  },
  "progress-viewer": {
    render: ({ report: r }) => {
      const pct = r.total > 0 ? Math.round((r.done / r.total) * 100) : 0;
      const state = r.terminal ? "ok" : r.stale ? "warn" : "info";
      const cls = r.class === "machine" ? "◆ machine" : "■ agent";
      const tail = r.terminal ? `terminal: ${esc(r.terminal)}` : r.stale ? "◆ stale" : "active";
      const age = r.age_seconds == null ? "" :
        ` · ${r.class === "machine" ? "live" : "last-known"} ${r.age_seconds < 90 ? `${r.age_seconds}s` : `${Math.round(r.age_seconds / 60)}m`} ago`;
      const hb = r.heartbeat_age_seconds == null ? "" :
        ` · heartbeat ${r.heartbeat_age_seconds}s ago`;
      const phase = r.phase ? ` · phase ${esc(r.phase)}` : "";
      const note = r.note ? ` · ${esc(r.note)}` : "";
      // history timeline (oz 2026-12-31): previous steps
      // browsable, newest first, paginated in folds of 20.
      // ▶ advancing / ◐ info, glyph + text, never color alone.
      const hist = Array.isArray(r.history) ? r.history : [];
      const dropped = Number(r.history_dropped) || 0;
      const stepRow = (e) => {
        const agoS = Math.max(0, Math.round(
          (Date.now() - Date.parse(e.at)) / 1000));
        const ago = !Number.isFinite(agoS) ? ""
          : agoS < 90 ? `${agoS}s ago`
          : agoS < 5400 ? `${Math.round(agoS / 60)}m ago`
          : agoS < 172800 ? `${Math.round(agoS / 3600)}h ago`
          : `${Math.round(agoS / 86400)}d ago`;
        const kind = e.kind === "state" ? "◐ info" : "▶ advancing";
        return `<li>${kind} <span class="muted">${esc(String(e.at || "").slice(0, 16).replace("T", " "))} · ${ago}</span> ${e.done}/${e.total}${e.phase ? ` · phase ${esc(e.phase)}` : ""}${e.note ? ` · ${esc(e.note)}` : ""}${e.terminal ? ` · ● terminal: ${esc(e.terminal)}` : ""}</li>`;
      };
      let timeline = "";
      if (hist.length > 1 || dropped) {
        const rev = [...hist].reverse();
        const folds = [];
        for (let i = 20; i < rev.length; i += 20)
          folds.push(`<details><summary>▸ steps ${i + 1}–${Math.min(i + 20, rev.length)} of ${rev.length}</summary><ol>${rev.slice(i, i + 20).map(stepRow).join("")}</ol></details>`);
        timeline = `<details data-progress-history><summary>▸ history (${hist.length + dropped} steps)</summary><ol>${rev.slice(0, 20).map(stepRow).join("")}</ol>${folds.join("")}${dropped ? `<p class="muted">▸ ${dropped} earlier steps folded</p>` : ""}</details>`;
      }
      return `<div class="progress-report" data-progress="${esc(r.id)}" ${searchAttrs(`progress ${r.owner} ${r.label} ${r.class || ""} ${r.phase || ""}`)}><strong>${esc(statusLabel(state, r.label))}</strong> <span class="muted">${esc(r.owner)}</span> ${cls} ${r.done}/${r.total} (${pct}%) <progress value="${r.done}" max="${r.total || 1}" aria-label="${esc(r.label)} ${pct}%"></progress> ${tail}${phase}${note} <span class="muted">updated ${esc(String(r.updated||"").slice(0,16).replace("T"," "))}${age}${hb}</span>${timeline}</div>`;
    },
    purpose: "one progress report: glyph+text state, done/total, whole percent, stale/terminal labeled",
    when: "queue/loop/schedule progress in infra sections or any surface enumerating reports",
    how: "renderComponent('progress-viewer',{report}); builders ssr/client/enhance same props",
    shadow: "color-alone bars; silent stale state; percent without counts",
    nojs: "server-rendered text + native progress element, fully readable",
    data: "report {id,owner,label,done,total,updated,terminal,stale?}",
    anti_patterns: ["affordance-invisibility", "delivered-below-promised"],
  },
  "search-filter": {
    render: ({ text }) => searchAttrs(text),
    purpose: "searchable attrs contract: global search matches data-search text on items",
    when: "any row/entry a surface search should find, including body text",
    how: "searchAttrs(text) on the item element; lowercase match text includes kind/id/title/summary/body terms",
    shadow: "per-section filter mechanisms diverging (3+ in census); search that only matches titles",
    nojs: "attrs inert without js; content fully present and readable",
    data: "text string",
    anti_patterns: ["affordance-invisibility", "interface-scrolling"],
  },
};


/** builders per presentation layer, attached dispatch-style:
 * ssr = render; client = live element/attrs from same props;
 * enhance = behavior wiring for markup already in the page. */
const BUILDERS = {
  "catalog-reader": { enhance: enhanceCatalog },
  "unit-tabs": { enhance: enhanceUnitTabs },
  "unit-section": { enhance: enhanceNone },
  "status-language": {
    enhance: enhanceNone,
    client: ({ state, text }, doc = globalThis.document) => {
      if (!doc?.createElement) throw new Error("client builder needs a document");
      const el = doc.createElement("span");
      el.textContent = statusLabel(state, text);
      return el;
    },
  },
  "progress-viewer": { enhance: enhanceNone },
  "search-filter": {
    enhance: enhanceNone,
    client: ({ text }) => ({ "data-search-item": "", "data-search": String(text).toLowerCase() }),
  },
};
for (const [id, c] of Object.entries(COMPONENTS)) {
  const b = BUILDERS[id];
  c.builders = {
    ssr: c.render,
    client: b.client || clientElement(c.render, b.enhance),
    enhance: b.enhance,
  };
}

/** build a component in a presentation layer. unknown component
 * or layer fails loud. layer ssr: props; client: props + document;
 * enhance: root element (+ opts). */
export function buildComponent(id, layer, arg, extra) {
  const c = COMPONENTS[id];
  if (!c) throw new Error(`unknown component: ${id} (registered: ${Object.keys(COMPONENTS).join(", ")})`);
  const builder = c.builders[layer];
  if (!builder) throw new Error(`unknown layer: ${layer} (layers: ${Object.keys(c.builders).join(", ")})`);
  return builder(arg, extra);
}

/** includable client runtime source: properties without a module
 * system inline this; it wires enhance behavior for catalog-reader
 * and unit-tabs under a root (default document). */
export function clientRuntimeSource() {
  return `window.CasuComponentsEnhance=function(root){root=root||document;` +
    `(${enhanceCatalog.toString()})(root);(${enhanceUnitTabs.toString()})(root);};`;
}

/** render a registered component by id. unknown id fails loud. */
export function renderComponent(id, props = {}) {
  const c = COMPONENTS[id];
  if (!c) throw new Error(`unknown component: ${id} (registered: ${Object.keys(COMPONENTS).join(", ")})`);
  return c.render(props);
}

/** caps-like documentation query: by id, or need keywords matched
 * against purpose/when. returns docs entries, never render fns. */
export function componentDocs(query = "") {
  const q = String(query).toLowerCase().trim();
  const docs = Object.entries(COMPONENTS).map(([id, c]) => ({
    id, purpose: c.purpose, when: c.when, how: c.how, shadow: c.shadow,
    nojs: c.nojs, data: c.data, anti_patterns: c.anti_patterns, layers: Object.keys(c.builders) }));
  if (!q) return docs;
  if (COMPONENTS[q]) return docs.filter((d) => d.id === q);
  const words = q.split(/\s+/);
  return docs.filter((d) => words.every((w) =>
    `${d.id} ${d.purpose} ${d.when}`.toLowerCase().includes(w)));
}
