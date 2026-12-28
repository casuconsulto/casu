/**
 * components: structural component registry, harvest slice 1
 * (spec component-registry-harvest, oz go 2026-12-28; census
 * first, then harvest from infra). extends the themes registry
 * (COMPONENTS.md, identity/chrome) rather than a parallel one:
 * structural components harvested from the infra panel register
 * here with caps-like documentation — purpose, when, how, shadow,
 * no-js form, data shape. dispatch-registered: render by id
 * through COMPONENTS, unknown id fails loud. SSR render functions;
 * client properties include the same markup contract with
 * progressive enhancement. progress/limits/rules are
 * build-not-harvest, later slices.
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
    nojs: c.nojs, data: c.data, anti_patterns: c.anti_patterns }));
  if (!q) return docs;
  if (COMPONENTS[q]) return docs.filter((d) => d.id === q);
  const words = q.split(/\s+/);
  return docs.filter((d) => words.every((w) =>
    `${d.id} ${d.purpose} ${d.when}`.toLowerCase().includes(w)));
}
