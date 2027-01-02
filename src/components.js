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


/** generalization (spec component-registry-generalization,
 * oz 2027-01-01): one component, multiple renderings with
 * their own logic — ssr html, client dom, enhance behavior,
 * widget descriptor, deck descriptor, text/plain mandatory.
 * negotiation = surface capability x component preference,
 * text is the floor. role metadata says what job a component
 * fills so surfaces/agents find it instead of rebuilding it.
 * actions are declared + permission-checked at render; the
 * host owns execution and its own authorization check. */
export const RENDERINGS = ["ssr", "client", "enhance", "widget", "deck", "scriptable", "text"];

/** scriptable adapter contract (oz go 2027-01-01): ios widget
 * rendering via Scriptable. adapter owns styling/layout per
 * widget family; component declares semantic intent only.
 * losses are declared, never silent. */
export const SCRIPTABLE_ADAPTER = {
  rendering: "scriptable",
  capabilities: ["rich-face", "families:small,medium,large,accessory",
    "tap-target", "refresh-hint"],
  losses: ["no expand/collapse", "no in-widget actions beyond tap-to-open",
    "refresh cadence ios-controlled (hint only)", "no live data push"],
};

const stripHtml = (html) => String(html ?? "")
  .replace(/<[^>]*>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

/** declared error kinds: structured facts + known gloss.
 * unknown kinds carry an agent gloss, labeled as gloss. */
export const ERROR_KINDS = {
  "task-failure": { label: "task failure", gloss: "a scheduled/background task run failed" },
  "deploy-failed": { label: "deploy failed", gloss: "a deploy did not verify live" },
  "endpoint-down": { label: "endpoint down", gloss: "a surface endpoint is not answering" },
  "auth-refused": { label: "auth refused", gloss: "a credential or grant was refused" },
  "divergence": { label: "divergence", gloss: "desired state and observed state disagree" },
};

/** structured expand fields (oz 2027-01-02): the expand
 * carries the alert's structured facts in sections, verbatim
 * frozen below — verbatim-only expand drops information the
 * payload already had. all optional; unknown top-level fields
 * preserved in `extra`, never dropped. */
const ERROR_KNOWN_PROPS = new Set(["id", "kind", "what", "title", "surface",
  "streak", "owner", "needsOz", "verbatim", "gloss", "firstSeen", "lastSeen",
  "fingerprint", "facts", "timing", "startedAt", "finishedAt", "durationSecs",
  "duration", "steps", "divergences", "snapshotDiffs", "snapshot_diffs",
  "receiptPath", "receipt", "outputTail", "output_tail", "threshold",
  "thresholdInstruction", "reportWhenTripped"]);
const asList = (v) => Array.isArray(v) ? v : v == null ? [] : [v];
const normStep = (s) => typeof s === "string"
  ? (() => { const i = s.lastIndexOf("=");
      return i > 0 ? { name: s.slice(0, i), status: s.slice(i + 1) }
        : { name: s, status: "unknown" }; })()
  : { name: String(s.name || s.step || s.id || "step"),
      status: String(s.status || (s.ok === true ? "ok" : s.ok === false ? "hard" : "unknown")),
      ...(s.detail ? { detail: String(s.detail) } : {}),
      ...(Number.isFinite(s.exit) ? { exit: s.exit } : {}) };
const normEntry = (e) => typeof e === "string" ? { id: e }
  : { id: String(e.id || e.entry || e.path || e.name || "entry"),
      ...(e.host ? { host: String(e.host) } : {}),
      ...(e.kind ? { kind: String(e.kind) } : {}),
      ...(e.detail ? { detail: String(e.detail) } : {}) };
export function errorFacts(props = {}) {
  const kind = String(props.kind || "unknown");
  const declared = ERROR_KINDS[kind] || null;
  const t = props.timing && typeof props.timing === "object" ? props.timing : {};
  const timing = {
    startedAt: t.startedAt || props.startedAt || null,
    finishedAt: t.finishedAt || props.finishedAt || null,
    durationSecs: Number.isFinite(t.durationSecs) ? t.durationSecs
      : Number.isFinite(props.durationSecs) ? props.durationSecs
      : Number.isFinite(props.duration) ? props.duration : null,
  };
  const extra = {};
  for (const [k, v] of Object.entries(props))
    if (!ERROR_KNOWN_PROPS.has(k) && v !== undefined) extra[k] = v;
  return {
    id: props.id || null, kind, declared: !!declared,
    kindLabel: declared ? declared.label : kind,
    what: String(props.what || props.title || "something broke"),
    surface: props.surface || null,
    streak: Number.isFinite(props.streak) ? props.streak : null,
    owner: props.owner || "unassigned",
    needsOz: !!props.needsOz,
    verbatim: String(props.verbatim || ""),
    gloss: declared ? declared.gloss : (props.gloss || "no gloss supplied for this unknown kind"),
    glossIsAgent: !declared,
    firstSeen: props.firstSeen || null, lastSeen: props.lastSeen || null,
    fingerprint: props.fingerprint || null,
    facts: props.facts && typeof props.facts === "object" ? props.facts : {},
    timing: (timing.startedAt || timing.finishedAt || timing.durationSecs != null)
      ? timing : null,
    steps: asList(props.steps).map(normStep),
    divergences: asList(props.divergences).map(normEntry),
    snapshotDiffs: asList(props.snapshotDiffs ?? props.snapshot_diffs).map(normEntry),
    receiptPath: props.receiptPath || props.receipt || null,
    outputTail: String(props.outputTail || props.output_tail || ""),
    threshold: asList(props.thresholdInstruction || props.threshold ||
      props.reportWhenTripped).map(String).join("; ") || null,
    extra,
  };
}
const stepGlyph = (status) =>
  status === "ok" ? "✓" : status === "hard" || status === "failed" ? "✗" : "▸";
const fmtVal = (v) => typeof v === "string" ? v : JSON.stringify(v);
const entryLine = (e) => [e.host, e.id].filter(Boolean).join("/") +
  `${e.kind ? ` (${e.kind})` : ""}${e.detail ? ` — ${e.detail}` : ""}`;
/** output tail render cap: tail end kept, truncation labeled,
 * full text stays in the receipt. verbatim is never capped. */
const OUTPUT_TAIL_CAP = 4000;
const capTail = (t) => t.length <= OUTPUT_TAIL_CAP ? t
  : `▸ truncated, last ${OUTPUT_TAIL_CAP} of ${t.length} chars (full in receipt)\n` +
    t.slice(-OUTPUT_TAIL_CAP);
const hasStructured = (f) => !!(f.timing || f.steps.length ||
  f.divergences.length || f.snapshotDiffs.length || f.receiptPath ||
  f.outputTail || f.threshold || Object.keys(f.extra).length);
const errorFace = (f) =>
  `▲ ${f.what} · ${f.kindLabel}${f.surface ? ` · ${f.surface}` : ""}` +
  `${f.streak != null ? ` · streak ${f.streak}` : ""} · on it: ${f.owner}` +
  ` · needs oz: ${f.needsOz ? "yes" : "no"}`;
export function errorReportHtml(props = {}) {
  const f = errorFacts(props);
  const factRows = Object.entries(f.facts)
    .map(([k, v]) => `<div><b>${esc(k)}</b> ${esc(fmtVal(v))}</div>`).join("");
  const section = (title, inner) =>
    `<div class="error-section"><b>${esc(title)}</b>${inner}</div>`;
  const list = (items) => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
  const structured =
    (f.timing ? section("timing",
      (f.timing.startedAt ? `<div>started ${esc(f.timing.startedAt)}</div>` : "") +
      (f.timing.finishedAt ? `<div>finished ${esc(f.timing.finishedAt)}</div>` : "") +
      (f.timing.durationSecs != null
        ? `<div>duration ${f.timing.durationSecs}s</div>` : "")) : "") +
    (f.steps.length ? section("steps", list(f.steps.map((s) =>
      `${stepGlyph(s.status)} ${s.name} — ${s.status}` +
      `${s.exit != null ? ` (exit ${s.exit})` : ""}${s.detail ? ` — ${s.detail}` : ""}`))) : "") +
    (f.divergences.length ? section("divergences",
      list(f.divergences.map(entryLine))) : "") +
    (f.snapshotDiffs.length ? section("snapshot diffs",
      list(f.snapshotDiffs.map(entryLine))) : "") +
    (f.receiptPath ? `<div><b>receipt</b> ${esc(f.receiptPath)}</div>` : "") +
    (f.threshold ? `<div><b>threshold</b> ${esc(f.threshold)}</div>` : "") +
    (Object.keys(f.extra).length ? section("other fields",
      list(Object.entries(f.extra).map(([k, v]) => `${k}: ${fmtVal(v)}`))) : "") +
    (f.outputTail ? section("output tail",
      `<pre class="error-output-tail">${esc(capTail(f.outputTail))}</pre>`) : "") +
    (hasStructured(f) ? ""
      : `<p class="muted">▸ structured details: none supplied</p>`);
  return `<details class="error-report" data-error-report${f.id ? ` data-error-id="${esc(f.id)}"` : ""} ${searchAttrs(`error ${f.kind} ${f.what} ${f.surface || ""} ${f.owner}`)}>` +
    `<summary>${esc(errorFace(f))}</summary>` +
    `<div class="error-report-body">` +
    `<p>${f.glossIsAgent ? "◆ agent gloss (unknown kind): " : ""}${esc(f.gloss)}</p>` +
    (f.firstSeen ? `<div><b>first seen</b> ${esc(f.firstSeen)}</div>` : "") +
    (f.lastSeen ? `<div><b>last seen</b> ${esc(f.lastSeen)}</div>` : "") +
    (f.fingerprint ? `<div><b>fingerprint</b> ${esc(f.fingerprint)}</div>` : "") +
    factRows + structured +
    (f.verbatim ? `<pre class="error-verbatim">${esc(f.verbatim)}</pre>` : `<p class="muted">▸ no verbatim error captured</p>`) +
    `</div></details>`;
}
export function errorReportText(props = {}) {
  const f = errorFacts(props);
  const lines = [errorFace(f),
    `${f.glossIsAgent ? "agent gloss (unknown kind): " : ""}${f.gloss}`];
  if (f.firstSeen) lines.push(`first seen: ${f.firstSeen}`);
  if (f.lastSeen) lines.push(`last seen: ${f.lastSeen}`);
  if (f.fingerprint) lines.push(`fingerprint: ${f.fingerprint}`);
  for (const [k, v] of Object.entries(f.facts)) lines.push(`${k}: ${fmtVal(v)}`);
  if (f.timing) {
    lines.push("timing:");
    if (f.timing.startedAt) lines.push(`  started ${f.timing.startedAt}`);
    if (f.timing.finishedAt) lines.push(`  finished ${f.timing.finishedAt}`);
    if (f.timing.durationSecs != null)
      lines.push(`  duration ${f.timing.durationSecs}s`);
  }
  if (f.steps.length) {
    lines.push("steps:");
    for (const s of f.steps) lines.push(`  ${stepGlyph(s.status)} ${s.name} — ${s.status}` +
      `${s.exit != null ? ` (exit ${s.exit})` : ""}${s.detail ? ` — ${s.detail}` : ""}`);
  }
  if (f.divergences.length) {
    lines.push("divergences:");
    for (const e of f.divergences) lines.push(`  - ${entryLine(e)}`);
  }
  if (f.snapshotDiffs.length) {
    lines.push("snapshot diffs:");
    for (const e of f.snapshotDiffs) lines.push(`  - ${entryLine(e)}`);
  }
  if (f.receiptPath) lines.push(`receipt: ${f.receiptPath}`);
  if (f.threshold) lines.push(`threshold: ${f.threshold}`);
  if (Object.keys(f.extra).length) {
    lines.push("other fields:");
    for (const [k, v] of Object.entries(f.extra))
      lines.push(`  ${k}: ${fmtVal(v)}`);
  }
  if (f.outputTail) lines.push("output tail:",
    ...capTail(f.outputTail).split("\n").map((l) => `  ${l}`));
  if (!hasStructured(f)) lines.push("structured details: none supplied");
  if (f.verbatim) lines.push("verbatim:", ...f.verbatim.split("\n").map((l) => `  ${l}`));
  else lines.push("verbatim: none captured");
  return lines.join("\n");
}

// error-report is the first tenant of the generalized registry.
COMPONENTS["error-report"] = {
  render: errorReportHtml,
  purpose: "one error, collapsed face (what broke, streak, who is on it, needs oz) expandable to structured sections (timing, steps, divergences, snapshot diffs, receipt, threshold, output tail, gloss) with verbatim frozen below; declared kinds, agent gloss only for unknown kinds (structured expand oz 2027-01-02)",
  when: "any failure surfaced to oz or an agent: chat, dashboard, deck, logs, cli — one component everywhere instead of per-surface error prose",
  how: "props {kind, what, surface, streak, owner, needsOz, verbatim, gloss?, firstSeen, lastSeen, fingerprint, facts, timing?/startedAt/finishedAt/durationSecs, steps? [{name,status,detail?,exit?}], divergences?, snapshotDiffs?, receiptPath?, outputTail?, threshold?, ...unknown preserved in other-fields}; actions ack/assign/silence permission-checked per rendering",
  shadow: "verbatim-only expand dropping structured payload facts; unknown fields silently dropped; gloss dressed as declared fact; color-alone severity or step status; actions presented without permission check",
  nojs: "native details/summary, verbatim in markup, fully readable without js",
  data: "error facts object (see how)",
  anti_patterns: ["affordance-invisibility", "delivered-below-promised"],
};

/** countable facts type (oz 2027-01-01): the underlying
 * notion of a thing that is countable. hosts produce it,
 * derived components (day-count) produce it, count renders
 * it. any surface that renders countable renders every count
 * anyone invents — no custom component per count. fields:
 * value (number|null, null = unknown, never a fake 0), label,
 * unit, glyph (shape carries meaning, never color alone),
 * direction (up = accumulating, down = counting down). */
export const FACTS_TYPES = {
  countable: {
    fields: ["value", "label", "unit", "glyph", "direction"],
    directions: ["up", "down"],
    gloss: "a countable thing: value + label + unit + glyph + direction",
  },
};
export function countableFacts(props = {}) {
  const direction = props.direction || "up";
  if (!FACTS_TYPES.countable.directions.includes(direction))
    throw new Error(`countable: unknown direction ${direction} ` +
      `(directions: ${FACTS_TYPES.countable.directions.join(", ")})`);
  return {
    type: "countable",
    value: Number.isFinite(props.value) ? props.value : null,
    label: String(props.label || ""),
    unit: String(props.unit || ""),
    glyph: String(props.glyph || "■"),
    direction,
  };
}
const countableFace = (f) =>
  `${f.glyph} ${f.value ?? "?"}${f.unit ? ` ${f.unit}` : ""}` +
  `${f.label ? ` ${f.label}` : ""}`;
export function countText(props = {}) {
  return countableFace(countableFacts(props));
}
export function countHtml(props = {}) {
  const f = countableFacts(props);
  return `<div class="count" data-count data-direction="${esc(f.direction)}">` +
    `<strong>${esc(f.glyph)} ${f.value ?? "?"}</strong>` +
    `${f.unit || f.label ? ` ${esc([f.unit, f.label].filter(Boolean).join(" "))}` : ""}</div>`;
}
COMPONENTS["count"] = {
  render: countHtml,
  factsType: "countable",
  purpose: "render one countable facts object (value, label, unit, glyph, direction) at a glance; the generic count face every countable producer shares (oz 2027-01-01)",
  when: "any single number worth glancing at, on any surface; pair/aggregate counts by composing count or day-count children",
  how: "props is a countable {value, label, unit, glyph, direction}; value null renders ? (unknown, never 0)",
  shadow: "a custom component per count; baked values that go stale; unknown dressed as 0; color-alone meaning",
  nojs: "server-rendered count in markup, readable without js",
  data: "countable facts object (see FACTS_TYPES.countable)",
  anti_patterns: ["delivered-below-promised", "affordance-invisibility"],
};

/** day number from a date alone, computed at render (oz
 * ruling 2026-12-18: never baked, never server-recomputed).
 * since: inclusive, start date is day 1, matching the
 * dashboard streak card (2026-12-18 rendered 96/46). until:
 * calendar days from today to the date, the date itself is 0.
 * local calendar date of `now` (device timezone, midnight
 * boundary); invalid date, future since, or past until ->
 * null. unknown mode fails loud. */
export function dayCountValue(date, mode = "since", now = new Date()) {
  if (mode !== "since" && mode !== "until")
    throw new Error(`day-count: unknown mode ${mode} (modes: since, until)`);
  const p = String(date || "").split("-").map(Number);
  if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return null;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today - Date.UTC(p[0], p[1] - 1, p[2])) / 86400000);
  if (mode === "since") return diff >= 0 ? diff + 1 : null;
  return diff < 0 ? -diff : diff === 0 ? 0 : null;
}
/** legacy name: streak day = day-count since. */
export const streakDay = (start, now = new Date()) =>
  dayCountValue(start, "since", now);

/** day-count produces a countable from date + mode. */
export function dayCountFacts(props = {}) {
  const now = props.now ? new Date(props.now) : new Date();
  const mode = props.mode || "since";
  return {
    ...countableFacts({
      value: dayCountValue(props.date, mode, now),
      label: props.label, unit: props.unit || "days",
      glyph: props.glyph,
      direction: mode === "until" ? "down" : "up",
    }),
    date: props.date || null, mode,
  };
}
export function dayCountText(props = {}) {
  return countableFace(dayCountFacts(props));
}
export function dayCountHtml(props = {}) {
  return countHtml(dayCountFacts(props));
}
COMPONENTS["day-count"] = {
  render: dayCountHtml,
  factsType: "countable",
  purpose: "produce a countable from a date + mode (since/until), computed at render in device timezone at the midnight boundary; streaks and countdowns without a custom component each (oz 2027-01-01)",
  when: "days-since a start date or days-until a target date, any surface; compose several for a counts aggregate",
  how: "props {date, mode since|until, label, unit?, glyph, now?}; since is inclusive (start date day 1), until reaches 0 on the date; invalid/out-of-range date renders ?",
  shadow: "baked day counts; server-recomputed counts needing a pipeline; timezone drift from utc dates; color-alone streaks",
  nojs: "server-rendered count in markup, readable without js",
  data: "date + mode params (see how); value derived at render, never stored",
  anti_patterns: ["delivered-below-promised", "affordance-invisibility"],
};

/** sober-counts is a named composition, not a custom
 * component (oz 2027-01-01): an aggregate of two day-counts
 * with params. oz explicitly: the sober date is not private
 * or secret, params live in the composition definition, no
 * private-config seam for counts (the scriptable stack auth
 * gate stays for other widgets). no definition note on any
 * face (oz 2027-01-01); a nicotineNote prop is ignored. */
export const SOBER_COUNTS_COMPOSITION = {
  id: "sober-counts",
  kind: "aggregate",
  children: [
    { component: "day-count", props: { date: "2026-09-14",
      mode: "since", label: "sober", unit: "days", glyph: "●" } },
    { component: "day-count", props: { date: "2026-11-03",
      mode: "since", label: "nicotine-free", unit: "days", glyph: "◆" } },
  ],
};
/** composition facts: children evaluated through day-count.
 * props may rebind child dates (soberSince/nicotineSince/now)
 * for hosts/tests; defaults are the composition params. */
export function countsFacts(props = {}) {
  const now = props.now ? new Date(props.now) : new Date();
  const dates = [props.soberSince, props.nicotineSince];
  const counts = SOBER_COUNTS_COMPOSITION.children.map((child, i) =>
    dayCountFacts({ ...child.props,
      date: dates[i] || child.props.date, now }));
  return {
    counts,
    sober: counts[0].value, soberSince: counts[0].date,
    nicotine: counts[1].value, nicotineSince: counts[1].date,
  };
}
export function countsText(props = {}) {
  return countsFacts(props).counts.map(countableFace).join("\n");
}
export function countsHtml(props = {}) {
  const f = countsFacts(props);
  return `<div class="sober-counts" data-sober-counts>` +
    f.counts.map((c) => countHtml(c)).join("") +
    `</div>`;
}

COMPONENTS["sober-counts"] = {
  render: countsHtml,
  kind: "aggregate",
  composition: SOBER_COUNTS_COMPOSITION,
  purpose: "named composition of two day-counts (sober + nicotine-free) at a glance, computed at render from composition params; no definition note on any face (oz 2027-01-01)",
  when: "oz's phone widget and any surface showing both streaks together",
  how: "composition params carry the start dates (not private, oz 2027-01-01); props {soberSince?, nicotineSince?, now?} rebind child dates; scriptable rendering is the ios widget face, text is the floor",
  shadow: "a custom sober-counts component instead of composing day-counts; baked counts; re-adding a definition/strict note oz dropped 2027-01-01; color-alone streaks",
  nojs: "server-rendered counts in markup, readable without js",
  data: "composition of day-count children (SOBER_COUNTS_COMPOSITION); counts derived, never stored",
  anti_patterns: ["delivered-below-promised", "affordance-invisibility"],
};

/** status facts age, labeled, never "live" by implication. */
export function ageLabel(ageS) {
  if (ageS == null || !Number.isFinite(ageS)) return "age unknown";
  const s = Math.max(0, Math.round(ageS));
  if (s < 90) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 360) / 10}h ago`;
  return `${Math.round(s / 8640) / 10}d ago`;
}

/** status text floor from the facts shape served at
 * /scriptable/facts/status.json (src/scriptable.js). empty,
 * unavailable, and partial (probe pending, unknown hosts,
 * failed-units unknown) are distinct states; unknown is never
 * folded into down. props is the facts object (or {facts}). */
export function statusText(props = {}) {
  const f = props?.facts ?? props;
  if (!f || f.ok !== true)
    return `▲ status unavailable${f?.error ? ` · ${f.error}` : " · no facts"}`;
  const t = f.totals || {};
  const lines = [];
  if (f.probe?.state === "pending")
    lines.push(`◆ probe pending · ■ ${t.prod} prod hosts · ${t.projects} projects`);
  else if (t.down > 0)
    lines.push(`▲ ${t.down} down · ● ${t.up}/${t.prod} up`);
  else if (t.unknown > 0)
    lines.push(`◆ ${t.unknown} unknown · ● ${t.up}/${t.prod} up`);
  else if (t.prod > 0)
    lines.push(`● all up · ${t.up}/${t.prod} prod`);
  else
    lines.push("■ no prod hosts in registry");
  lines.push(`■ ${t.projects} projects · preview-only ${t.preview_only} · retired ${t.retired}`);
  for (const d of f.down || [])
    lines.push(`▲ ${d.name} · ${d.host} · ${d.signal}` +
      (d.last_deploy ? ` · last deploy ${String(d.last_deploy).slice(0, 10)}` : ""));
  for (const u of f.unknown || [])
    lines.push(`◆ ${u.name} · ${u.signal} (unknown, not down)`);
  if (f.failed_units == null) lines.push("◆ failed units unknown");
  else if (!f.failed_units.length) lines.push("● no failed units");
  else lines.push(`▲ failed units: ${f.failed_units.join(", ")}`);
  if (f.recent_deploys?.length)
    for (const r of f.recent_deploys)
      lines.push(`▸ deploy ${r.name} · ${String(r.at).slice(0, 10)}` +
        (r.evidence ? ` · ${r.evidence}` : ""));
  else lines.push("■ no deploy evidence");
  lines.push(`${f.registry?.stale ? "◆ registry stale" : "■ registry"} · ` +
    `generated ${f.registry?.generated_at || "unknown"} · ${ageLabel(f.registry?.age_s)}` +
    (f.probe?.state === "done" ? ` · probe ${ageLabel(f.probe.age_s)}` : ""));
  lines.push(`■ env ${f.env || "unknown"} · as of ${f.as_of || "unknown"}`);
  return lines.join("\n");
}
export function statusHtml(props = {}) {
  const lines = statusText(props).split("\n");
  return `<div class="status" data-status>` +
    lines.map((l, i) => i === 0
      ? `<div><strong>${esc(l)}</strong></div>`
      : `<div>${esc(l)}</div>`).join("") + `</div>`;
}

// status: second scriptable payload (slice 1 of 4 widgets,
// 2027-01-01). dynamic facts are served auth-gated per run,
// never baked into the widget script; registry/doctor data is
// picked fields only (no source dirs, flags, or tokens).
COMPONENTS["status"] = {
  render: statusHtml,
  purpose: "estate status at a glance: prod hosts up/down/unknown, failed units, recent deploys, registry age labeled stale when old",
  when: "oz's phone widget and any glance surface answering is casu up, what is down, how fresh is that claim",
  how: "props is the status facts object (totals, down, unknown, failed_units, recent_deploys, registry/probe ages); scriptable rendering is the ios widget face, text is the floor",
  shadow: "stale registry dressed as live; unknown hosts counted as down; zeros when facts are unavailable; color-alone up/down",
  nojs: "server-rendered status lines in markup, readable without js",
  data: "status facts object from /scriptable/facts/status.json (see how); ages always labeled",
  anti_patterns: ["delivered-below-promised", "affordance-invisibility"],
};

/** today text floor from the facts shape served at
 * /scriptable/facts/today.json (src/scriptable.js). private:
 * appointments + bus plan, auth-served to oz's phone only;
 * this floor is for private surfaces, never public. empty vs
 * unavailable vs no-bus-plan are distinct; as-of always shown.
 * props is the facts object (or {facts}). */
export function todayText(props = {}) {
  const f = props?.facts ?? props;
  if (!f || f.ok !== true)
    return `▲ today unavailable${f?.error ? ` · ${f.error}` : " · no facts"}`;
  const lines = [];
  const fetched = [f.agenda?.fetched_at, f.travel?.fetched_at]
    .filter(Boolean).sort();
  const stale = f.agenda?.state === "stale" || f.travel?.state === "stale";
  lines.push(`${stale ? "◆ stale" : "■ today"} · ${f.date || "date unknown"}` +
    ` · as of ${fetched[0] || "unknown"}`);
  if (f.agenda?.state === "unavailable")
    lines.push("▲ agenda unavailable");
  else if (!f.agenda?.today?.length)
    lines.push("● no events today");
  else for (const e of f.agenda.today)
    lines.push(`▸ ${e.time || ""} ${e.title || ""}`.trim() +
      (e.detail ? ` · ${e.detail}` : ""));
  for (const e of f.agenda?.upcoming || [])
    lines.push(`▸ ${e.date || ""} ${e.title || ""}`.trim());
  if (f.travel?.state === "unavailable")
    lines.push("▲ bus plan unavailable");
  else if (!f.travel?.items?.length)
    lines.push("■ no bus plan for this");
  else for (const item of f.travel.items) {
    const c = item.chosen;
    lines.push(c
      ? `▸ bus ${item.name || ""} · leave ${c.leave} · arrive ${c.arrive_at}` +
        (c.slack_min != null ? ` · slack ${c.slack_min}m` : "")
      : `◆ no bus chain for ${item.name || "this"}`);
    for (const n of item.next || [])
      lines.push(`▸ next bus · leave ${n.leave} · arrive ${n.arrive_at}`);
    if (item.return_chain)
      lines.push(`▸ return · leave ${item.return_chain.leave}` +
        ` · arrive ${item.return_chain.arrive_at}`);
    if (item.fallback)
      lines.push(`◆ fallback · ${typeof item.fallback === "string"
        ? item.fallback : item.fallback.leave || "see plan"}`);
  }
  return lines.join("\n");
}
export function todayHtml(props = {}) {
  const lines = todayText(props).split("\n");
  return `<div class="today" data-today>` +
    lines.map((l, i) => i === 0
      ? `<div><strong>${esc(l)}</strong></div>`
      : `<div>${esc(l)}</div>`).join("") + `</div>`;
}

// today: third scriptable payload (slice 2 of 4 widgets,
// 2027-01-01). appointments + last-known-good bus plan from
// the dashboard producer feed, trimmed server-side, served
// auth-gated to oz's phone only; never public, never logged.
COMPONENTS["today"] = {
  render: todayHtml,
  purpose: "today at a glance: appointments plus last-known-good bus plan with leave-by, as-of and stale always labeled",
  when: "oz's phone widget and private glance surfaces answering what is next today and when to leave",
  how: "props is the today facts object (date, agenda today/upcoming, travel items with chosen/next/return chains, freshness states); scriptable rendering is the ios widget face, text is the floor",
  shadow: "stale or yesterday's plan dressed as today's; unavailable folded into no events; live-fetch on render; appointments on any public surface; color-alone freshness",
  nojs: "server-rendered today lines in markup, readable without js (private surfaces only)",
  data: "today facts object from /scriptable/facts/today.json (see how); private, auth-served only",
  anti_patterns: ["delivered-below-promised", "affordance-invisibility"],
};

/** queue text floor from the facts shape served at
 * /scriptable/facts/queue.json (src/scriptable.js). truncated
 * label+phase only — note/owner/id/endpoint/history never
 * ship. empty vs unavailable vs partial (stale-only, old
 * zombies count-only, capped items) are distinct; done/total
 * beside every pct, pct null is no meter, never fake 0%.
 * props is the facts object (or {facts}). */
export function queueText(props = {}) {
  const f = props?.facts ?? props;
  if (!f || f.ok !== true)
    return `▲ queue unavailable${f?.error ? ` · ${f.error}` : " · no facts"}`;
  const c = f.counts || {};
  const fresh = c.fresh || 0, stale = c.stale || 0;
  const old = c.old || 0, done2h = c.done_2h || 0;
  const live = fresh + stale + old;
  const refMs = Number.isFinite(f.generated_at)
    ? f.generated_at : Date.now();
  const age = (upd) => upd == null ? "age unknown"
    : ageLabel(Math.max(0, (refMs - upd) / 1000));
  const lines = [`▶ ${fresh} fresh · ◆ ${stale + old} stale` +
    (old ? ` (${old} stale >24h, count only)` : "") +
    (done2h ? ` · ■ ${done2h} finished last 2h` : "")];
  if (!live) lines.push("● queue empty · nothing live");
  else if (!fresh) lines.push("◆ nothing fresh · stale live only");
  for (const item of f.items || [])
    lines.push(`${item.stale ? "◆ stale" : "▶ fresh"} ${item.label}` +
      (item.phase ? ` · ${item.phase}` : "") +
      ` · ${item.kind || "agent"}` +
      (item.pct == null ? " · ■ no meter"
        : ` · ${item.done}/${item.total} · ${item.pct}%`) +
      ` · ${age(item.upd)}`);
  const hidden = live - (f.items || []).length;
  if (hidden > 0)
    lines.push(`▸ +${hidden} more live not shown` +
      (old ? ` (incl. ${old} stale >24h, count only)` : ""));
  for (const r of f.recent || [])
    lines.push(`■ ${r.label} · ${r.kind || "other"} · ${age(r.upd)}`);
  return lines.join("\n");
}
export function queueHtml(props = {}) {
  const lines = queueText(props).split("\n");
  return `<div class="queue" data-queue>` +
    lines.map((l, i) => i === 0
      ? `<div><strong>${esc(l)}</strong></div>`
      : `<div>${esc(l)}</div>`).join("") + `</div>`;
}

// queue: fourth scriptable payload (slice 3 of 4 widgets,
// 2027-01-01). tx/agent progress from the progress store,
// truncated label+phase only, auth-served to oz's phone only;
// note/owner/id/endpoint/history never ship, never logged.
COMPONENTS["queue"] = {
  render: queueHtml,
  purpose: "tx/agent progress queue at a glance: fresh vs stale live work with meters and ages, stale >24h zombies count-only, recently finished kinds",
  when: "oz's phone widget and private glance surfaces answering what is running, what went stale, what just finished",
  how: "props is the queue facts object (counts fresh/stale/old/done_2h, items label/phase/done/total/pct/kind/stale/upd, recent label/kind/upd); scriptable rendering is the ios widget face, text is the floor",
  shadow: "notes/owners/ids/endpoints/history shipped to the phone; stale dressed as fresh; zombies listed as live work; fake 0% when total is 0; 100% live read as finished; zeros when the store is unreadable; color-alone freshness",
  nojs: "server-rendered queue lines in markup, readable without js (private surfaces only)",
  data: "queue facts object from /scriptable/facts/queue.json (see how); truncated label+phase only, private, auth-served only",
  anti_patterns: ["delivered-below-promised", "affordance-invisibility"],
};


/** battery text floor from the facts shape served at
 * /scriptable/facts/battery.json (src/scriptable.js). private:
 * last cads values, auth-served to oz's phone only; this floor
 * is for private surfaces, never public. axes can differ in
 * time, so as-of is the newest axis and each axis carries its
 * own age; null renders —, never 0. empty vs unavailable vs
 * partial distinct; ◆ stale past 36h (inference from the
 * noon+daily cadence). props is the facts object (or {facts}). */
export function batteryText(props = {}) {
  const f = props?.facts ?? props;
  if (!f || f.ok !== true)
    return `▲ battery unavailable${f?.error ? ` · ${f.error}` : " · no facts"}`;
  const axes = f.axes || [];
  const present = axes.filter((a) => a.value != null).length;
  const refMs = Date.parse(f.fetched_at || "") || Date.now();
  const latestMs = f.latest_timestamp
    ? Date.parse(f.latest_timestamp) : NaN;
  const stale = Number.isFinite(latestMs) &&
    refMs - latestMs > 36 * 3600 * 1000;
  if (!present) return "● battery · no check-in yet";
  const lines = [`${stale ? "◆ stale · battery" : "■ battery"}` +
    ` · as of ${ageLabel((refMs - latestMs) / 1000)}` +
    (present < axes.length
      ? ` · ◆ partial · ${present}/${axes.length} axes` : "")];
  for (const a of axes)
    lines.push(`${a.emoji} ${a.label} ${a.value ?? "—"}` +
      (a.value != null && a.timestamp
        ? ` · ${ageLabel((refMs - Date.parse(a.timestamp)) / 1000)}`
        : " · no value yet") +
      (a.pair ? "" : " · unpaired"));
  return lines.join("\n");
}
export function batteryHtml(props = {}) {
  const lines = batteryText(props).split("\n");
  return `<div class="battery" data-battery>` +
    lines.map((l, i) => i === 0
      ? `<div><strong>${esc(l)}</strong></div>`
      : `<div>${esc(l)}</div>`).join("") + `</div>`;
}

// battery: fifth scriptable payload (slice 4 of 4 widgets,
// 2027-01-01). last cads values per axis from cads latest.json
// read server-side (public by oz call, no credential), served
// auth-gated to oz's phone only; never public, never logged.
COMPONENTS["battery"] = {
  render: batteryHtml,
  purpose: "last cads check-in values per axis at a glance: 5 negatives, 4 paired positives, nicotine unpaired, per-axis ages, null as — never 0",
  when: "oz's phone widget and private glance surfaces answering where the battery last stood, axis by axis",
  how: "props is the battery facts object (fetched_at, latest_timestamp, state empty/partial/full, axes id/emoji/label/polarity/pair/value/timestamp); scriptable rendering is the ios widget face, text is the floor",
  shadow: "values on any public surface or in logs; axes dressed as one moment when they differ in time; null folded into 0; empty folded into unavailable; color-alone polarity or freshness",
  nojs: "server-rendered battery lines in markup, readable without js (private surfaces only)",
  data: "battery facts object from /scriptable/facts/battery.json (see how); private, auth-served only",
  anti_patterns: ["delivered-below-promised", "affordance-invisibility"],
};

/** battery graph text floors (oz 2027-01-01 18:41-18:43
 * cst): two widgets, battery-rolling + battery-now, medium
 * graphs both, negatives below axis. private like battery. */
export function batteryNowText(props = {}) {
  const base = batteryText(props);
  if (base.startsWith("▲") || base.startsWith("●")) return base;
  return base + "\nnegatives graphed below axis (-y), positives above (+y)";
}
export function batteryRollingText(props = {}) {
  const f = props?.facts ?? props;
  if (!f || f.ok !== true)
    return `▲ battery-rolling unavailable${f?.error ? ` · ${f.error}` : " · no facts"}`;
  if (!f.history?.series)
    return `▲ battery-rolling history unavailable${f.history_error ? ` · ${f.history_error}` : ""}`;
  const lines = [`■ battery rolling ${f.history.window_days}d · negatives below axis, positives above`];
  for (const a of f.axes || []) {
    const pts = f.history.series[a.id] || [];
    lines.push(`${a.emoji} ${a.label}: ${pts.length} points` +
      (pts.length ? `, latest ${pts[pts.length - 1][1]}` : ", no points"));
  }
  return lines.join("\n");
}
for (const [id, text, purpose] of [
  ["battery-rolling", batteryRollingText,
    "rolling 30d battery graph, negatives flipped below axis, line breaks on gaps/unscored, emoji+dash per axis"],
  ["battery-now", batteryNowText,
    "current battery values as signed bars per dimension incl nicotine, negatives below axis, null as — no bar"],
]) {
  COMPONENTS[id] = {
    render: (props) => `<div class="${id}" data-${id}>` +
      text(props).split("\n").map((l) => `<div>${esc(l)}</div>`).join("") +
      `</div>`,
    purpose,
    when: "oz's phone widget stack, private glance surfaces",
    how: "props is the battery facts object incl history series (see battery); scriptable rendering draws graphs, text is the floor",
    shadow: "values on public surfaces or in logs; color-alone axis identity; zero-filled gaps; null folded into 0",
    nojs: "server-rendered text lines (private surfaces only)",
    data: "battery facts object from /scriptable/facts/battery.json; private, auth-served only",
    anti_patterns: ["delivered-below-promised", "affordance-invisibility"],
  };
}

/** role + preference + text + actions per component. text is
 * mandatory; preference names declared renderings only. */
const GENERAL = {
  "catalog-reader": {
    role: { job: "browse a set, open one entry at a time", useWhen: "library-shaped sets in any surface", avoidWhen: "single record or flat status", surfaces: ["ssr", "client", "widget", "deck", "text"] },
    preference: ["ssr", "client", "widget", "deck", "text"],
    text: ({ kind, entries }) => [`${kind} (${entries.length})`,
      ...entries.map((e) => `- ${e.title}${e.summary ? ` — ${e.summary}` : ""}`)].join("\n"),
    actions: [],
  },
  "unit-tabs": {
    role: { job: "switch between parallel units/panes", useWhen: "parallel buckets, switching not scrolling", avoidWhen: "one unit, or reading flow", surfaces: ["ssr", "client", "widget", "text"] },
    preference: ["ssr", "client", "widget", "text"],
    text: ({ id, units }) => [`${id}: ${units.map((u) => u.label).join(" | ")}`,
      ...units.map((u) => `[${u.label}]\n${stripHtml(u.body)}`)].join("\n"),
    actions: [],
  },
  "unit-section": {
    role: { job: "section shell with plain title, no chrome", useWhen: "top-level section in a panel/page", avoidWhen: "nested card or status line", surfaces: ["ssr", "client", "text"] },
    preference: ["ssr", "client", "text"],
    text: ({ title, body }) => `${stripHtml(title)}\n${stripHtml(body)}`,
    actions: [],
  },
  "status-language": {
    role: { job: "state as glyph + text, never color alone", useWhen: "any health/freshness/proportion shown", avoidWhen: "prose explanation of a failure (error-report)", surfaces: ["ssr", "client", "widget", "deck", "text"] },
    preference: ["text", "ssr", "client", "widget", "deck"],
    text: ({ state, text }) => statusLabel(state, text),
    actions: [],
  },
  "progress-viewer": {
    role: { job: "one progress report with history timeline", useWhen: "queue/loop/build progress anywhere", avoidWhen: "terminal failure needing action (error-report)", surfaces: ["ssr", "client", "widget", "deck", "text"] },
    preference: ["widget", "ssr", "client", "deck", "text"],
    text: ({ report: r }) => {
      const pct = r.total > 0 ? Math.round((r.done / r.total) * 100) : 0;
      const state = r.terminal ? "ok" : r.stale ? "warn" : "info";
      return `${statusLabel(state, r.label)} · ${r.owner} · ${r.done}/${r.total} (${pct}%)` +
        `${r.phase ? ` · phase ${r.phase}` : ""}${r.note ? ` · ${r.note}` : ""}` +
        `${r.terminal ? ` · terminal: ${r.terminal}` : r.stale ? " · stale" : " · active"}`;
    },
    actions: [],
  },
  "search-filter": {
    role: { job: "searchable attrs contract for surface search", useWhen: "rows a surface search should find", avoidWhen: "visible content (it renders attrs, not content)", surfaces: ["ssr", "client", "text"] },
    preference: ["ssr", "client", "text"],
    text: ({ text }) => String(text),
    actions: [],
  },
  "error-report": {
    role: { job: "present a failure: semantic face, verbatim behind it, declared actions", useWhen: "task/deploy/endpoint/auth failures on any surface, chat included", avoidWhen: "healthy status (status-language) or progress (progress-viewer)", surfaces: ["widget", "ssr", "client", "deck", "text"] },
    preference: ["widget", "ssr", "client", "deck", "text"],
    text: errorReportText,
    actions: [
      { id: "ack", label: "acknowledge", permission: "error:ack", renderings: ["widget", "ssr", "client", "deck"] },
      { id: "assign", label: "assign", permission: "error:assign", renderings: ["widget", "ssr", "client"] },
      { id: "silence", label: "silence", permission: "error:silence", renderings: ["widget", "ssr", "client", "deck"] },
    ],
  },
  "count": {
    role: { job: "render one countable (value/label/unit/glyph/direction) at a glance", useWhen: "any single glanceable number, any surface", avoidWhen: "a number needing explanation or history (progress-viewer) or date-derived counts (day-count produces, count renders)", surfaces: ["scriptable", "widget", "ssr", "deck", "text"] },
    preference: ["scriptable", "widget", "ssr", "deck", "text"],
    text: countText,
    actions: [],
  },
  "day-count": {
    role: { job: "days since/until a date as a countable, computed at render", useWhen: "streaks, countdowns, anniversaries on any surface", avoidWhen: "static totals (count) or check-in capture (cads)", surfaces: ["scriptable", "widget", "ssr", "deck", "text"] },
    preference: ["scriptable", "widget", "ssr", "deck", "text"],
    text: dayCountText,
    actions: [],
  },
  "sober-counts": {
    role: { job: "both streak counts at a glance, composition of two day-counts, no definition note (oz 2027-01-01)", useWhen: "oz phone home/lock screen and glance surfaces; start dates are not private (oz 2027-01-01)", avoidWhen: "check-in capture (cads)", surfaces: ["scriptable", "widget", "ssr", "text"] },
    preference: ["scriptable", "widget", "ssr", "text"],
    text: countsText,
    actions: [],
  },
  "status": {
    role: { job: "estate up/down/unknown at a glance with freshness labeled", useWhen: "oz phone home/lock screen, glance status surfaces", avoidWhen: "failure detail needing action (error-report) or public surfaces (host inventory is private)", surfaces: ["scriptable", "widget", "ssr", "text"] },
    preference: ["scriptable", "widget", "ssr", "text"],
    text: statusText,
    actions: [],
  },
  "today": {
    role: { job: "appointments + bus leave-by at a glance with as-of/stale labeled", useWhen: "oz phone home/lock screen, private glance surfaces", avoidWhen: "public surfaces (appointments are private, auth-served to oz's phone only) or calendar editing", surfaces: ["scriptable", "widget", "ssr", "text"] },
    preference: ["scriptable", "widget", "ssr", "text"],
    text: todayText,
    actions: [],
  },
  "queue": {
    role: { job: "fresh vs stale tx/agent progress at a glance with meters, ages, zombie count, recent finishes", useWhen: "oz phone home/lock screen, private glance surfaces", avoidWhen: "public surfaces (progress labels are private-ish, auth-served to oz's phone only) or one report with history (progress-viewer)", surfaces: ["scriptable", "widget", "ssr", "text"] },
    preference: ["scriptable", "widget", "ssr", "text"],
    text: queueText,
    actions: [],
  },
  "battery": {
    role: { job: "last cads values per axis at a glance with as-of/per-axis ages and partial labeled", useWhen: "oz phone home/lock screen, private glance surfaces", avoidWhen: "public surfaces (recovery values are private, auth-served to oz's phone only) or check-in capture (cads)", surfaces: ["scriptable", "widget", "ssr", "text"] },
    preference: ["scriptable", "widget", "ssr", "text"],
    text: batteryText,
    actions: [],
  },
  "battery-rolling": {
    role: { job: "rolling 30d battery graph, negatives below axis, gaps break lines", useWhen: "oz phone home/lock screen, private glance surfaces", avoidWhen: "public surfaces (recovery values private, auth-served to oz's phone only)", surfaces: ["scriptable", "widget", "ssr", "text"] },
    preference: ["scriptable", "widget", "ssr", "text"],
    text: batteryRollingText,
    actions: [],
  },
  "battery-now": {
    role: { job: "current battery values signed bars per dimension, negatives below axis", useWhen: "oz phone home/lock screen, private glance surfaces", avoidWhen: "public surfaces (recovery values private, auth-served to oz's phone only)", surfaces: ["scriptable", "widget", "ssr", "text"] },
    preference: ["scriptable", "widget", "ssr", "text"],
    text: batteryNowText,
    actions: [],
  },
};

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
  "error-report": { enhance: enhanceNone },
  "count": { enhance: enhanceNone },
  "day-count": { enhance: enhanceNone },
  "sober-counts": { enhance: enhanceNone },
  "status": { enhance: enhanceNone },
  "today": { enhance: enhanceNone },
  "queue": { enhance: enhanceNone },
  "battery": { enhance: enhanceNone },
  "battery-rolling": { enhance: enhanceNone },
  "battery-now": { enhance: enhanceNone },
};

/** actions for a rendering, permission-checked: runnable only
 * with the grant; denied named with the missing permission. */
export function actionsFor(id, rendering, permissions = []) {
  const c = COMPONENTS[id];
  if (!c) throw new Error(`unknown component: ${id} (registered: ${Object.keys(COMPONENTS).join(", ")})`);
  if (!RENDERINGS.includes(rendering))
    throw new Error(`unknown rendering: ${rendering} (renderings: ${RENDERINGS.join(", ")})`);
  const granted = new Set(permissions);
  const runnable = [], denied = [];
  for (const a of c.actions || []) {
    if (!a.renderings.includes(rendering)) continue;
    if (granted.has(a.permission)) runnable.push({ ...a });
    else denied.push({ ...a, missing: a.permission });
  }
  return { runnable, denied };
}

const widgetAdapter = (id) => (props = {}, ctx = {}) => {
  const c = COMPONENTS[id];
  const { runnable, denied } = actionsFor(id, "widget", ctx.permissions || []);
  const face = id === "search-filter" || id === "status-language"
    ? `<span>${c.render(props)}</span>` : c.render(props);
  const buttons = runnable.map((a) =>
    `<button type="button" data-component-action="${esc(a.id)}" data-component="${esc(id)}">${esc(a.label)}</button>`).join("");
  return { kind: "widget", component: id, role: c.role.job,
    html: `<div class="casu-widget" data-widget-component="${esc(id)}">${face}${buttons ? `<div class="casu-widget-actions">${buttons}</div>` : ""}</div>`,
    text: c.text(props), actions: runnable, deniedActions: denied };
};
/** scriptable descriptor: semantic intent + text lines; the
 * scriptable adapter (src/scriptable.js) owns ListWidget
 * styling/layout. losses declared from the adapter contract. */
const scriptableAdapter = (id) => (props = {}, ctx = {}) => {
  const c = COMPONENTS[id];
  const { runnable, denied } = actionsFor(id, "scriptable", ctx.permissions || []);
  const text = c.text(props);
  return { kind: "scriptable", component: id, role: c.role.job,
    family: ctx.family || "medium",
    semantic: { emphasis: "headline-counts", density: "compact",
      state: "ok" },
    lines: text.split("\n"), text,
    capabilities: [...SCRIPTABLE_ADAPTER.capabilities],
    losses: [...SCRIPTABLE_ADAPTER.losses],
    actions: runnable, deniedActions: denied };
};
const deckAdapter = (id) => (props = {}, ctx = {}) => {
  const c = COMPONENTS[id];
  const { runnable, denied } = actionsFor(id, "deck", ctx.permissions || []);
  const text = c.text(props);
  return { kind: "deck", component: id, role: c.role.job,
    title: text.split("\n")[0], lines: text.split("\n").slice(1),
    text, actions: runnable, deniedActions: denied };
};

for (const [id, c] of Object.entries(COMPONENTS)) {
  const g = GENERAL[id];
  if (!g) throw new Error(`component ${id} has no generalization entry (role/text/preference required)`);
  const b = BUILDERS[id];
  c.role = g.role; c.preference = g.preference; c.text = g.text; c.actions = g.actions;
  c.builders = {
    ssr: c.render,
    client: b.client || clientElement(c.render, b.enhance),
    enhance: b.enhance,
  };
  c.renderings = {
    ssr: (props) => c.render(props),
    client: (props, ctx = {}) => c.builders.client(props, ctx.document),
    enhance: (root, ctx = {}) => c.builders.enhance(root, ctx),
    widget: widgetAdapter(id),
    deck: deckAdapter(id),
    scriptable: scriptableAdapter(id),
    text: (props) => c.text(props),
  };
}

/** registry integrity: docs, role, mandatory text, preference
 * naming declared renderings, action shape. fails loud. */
export function validateComponentRegistry(registry = COMPONENTS) {
  for (const [id, c] of Object.entries(registry)) {
    for (const field of ["purpose", "when", "how", "shadow", "nojs", "data"])
      if (!c[field] || c[field].length <= 10) throw new Error(`component ${id}: missing docs field ${field}`);
    if (!c.role?.job || !c.role?.useWhen || !c.role?.avoidWhen || !c.role?.surfaces?.length)
      throw new Error(`component ${id}: role metadata incomplete (job/useWhen/avoidWhen/surfaces)`);
    if (typeof c.text !== "function") throw new Error(`component ${id}: text rendering is mandatory`);
    if (!Array.isArray(c.preference) || !c.preference.length)
      throw new Error(`component ${id}: preference order required`);
    for (const r of c.preference)
      if (!RENDERINGS.includes(r) || typeof c.renderings?.[r] !== "function")
        throw new Error(`component ${id}: preference names undeclared rendering ${r}`);
    if (!c.preference.includes("text")) throw new Error(`component ${id}: preference must include text floor`);
    for (const a of c.actions || []) {
      if (!a.id || !a.label || !a.permission || !a.renderings?.length)
        throw new Error(`component ${id}: action shape incomplete (${a.id || "?"})`);
      for (const r of a.renderings)
        if (!RENDERINGS.includes(r)) throw new Error(`component ${id}: action ${a.id} names unknown rendering ${r}`);
    }
    if (c.factsType && !FACTS_TYPES[c.factsType])
      throw new Error(`component ${id}: unknown facts type ${c.factsType}`);
    if (c.kind === "aggregate") {
      if (!c.composition?.children?.length)
        throw new Error(`component ${id}: aggregate needs composition children`);
      for (const child of c.composition.children)
        if (!registry[child.component])
          throw new Error(`component ${id}: composition child ${child.component} not registered`);
    }
  }
  return true;
}
validateComponentRegistry();

/** negotiate a rendering: surface capability x component
 * preference. explicit surface preference it can host wins and
 * is named; empty intersection falls to the text floor. */
export function negotiateComponent(id, surface = {}) {
  const c = COMPONENTS[id];
  if (!c) throw new Error(`unknown component: ${id} (registered: ${Object.keys(COMPONENTS).join(", ")})`);
  const capabilities = surface.capabilities || ["text"];
  for (const cap of capabilities)
    if (!RENDERINGS.includes(cap))
      throw new Error(`unknown surface capability: ${cap} (renderings: ${RENDERINGS.join(", ")})`);
  if (surface.prefer && !RENDERINGS.includes(surface.prefer))
    throw new Error(`unknown surface preference: ${surface.prefer} (renderings: ${RENDERINGS.join(", ")})`);
  const available = c.preference.filter((r) => capabilities.includes(r));
  let rendering, reason;
  if (surface.prefer && available.includes(surface.prefer)) {
    rendering = surface.prefer; reason = "surface preference";
  } else if (available.length) {
    rendering = available[0]; reason = "component preference";
  } else {
    rendering = "text"; reason = "text floor (no capability intersection)";
  }
  return { component: id, rendering, reason, available,
    capabilities: [...capabilities], preference: [...c.preference] };
}

/** render through negotiation. returns the negotiation record
 * plus body/descriptor and permission-checked actions, so the
 * chosen rendering and its losses are never silent. */
export function renderComponentAs(id, props = {}, surface = {}) {
  const negotiation = negotiateComponent(id, surface);
  const c = COMPONENTS[id];
  const { runnable, denied } = actionsFor(id, negotiation.rendering, surface.permissions || []);
  const body = c.renderings[negotiation.rendering](props, surface);
  return { ...negotiation, role: c.role, body,
    contentType: negotiation.rendering === "text" ? "text/plain"
      : negotiation.rendering === "ssr" ? "text/html" : "application/json",
    actions: runnable, deniedActions: denied };
}

export function buildComponent(id, layer, arg, extra) {
  const c = COMPONENTS[id];
  if (!c) throw new Error(`unknown component: ${id} (registered: ${Object.keys(COMPONENTS).join(", ")})`);
  const builder = c.renderings[layer];
  if (!builder) throw new Error(`unknown layer: ${layer} (layers: ${Object.keys(c.renderings).join(", ")})`);
  return builder(arg, extra && typeof extra === "object" && !extra.createElement ? extra : { document: extra });
}

export function clientRuntimeSource() {
  return `window.CasuComponentsEnhance=function(root){root=root||document;` +
    `(${enhanceCatalog.toString()})(root);(${enhanceUnitTabs.toString()})(root);};`;
}

export function renderComponent(id, props = {}) {
  const c = COMPONENTS[id];
  if (!c) throw new Error(`unknown component: ${id} (registered: ${Object.keys(COMPONENTS).join(", ")})`);
  return c.render(props);
}

/** caps-like documentation query: by id, or need keywords matched
 * against purpose/when/role. returns docs entries, never fns. */
export function componentDocs(query = "") {
  const q = String(query).toLowerCase().trim();
  const docs = Object.entries(COMPONENTS).map(([id, c]) => ({
    id, purpose: c.purpose, when: c.when, how: c.how, shadow: c.shadow,
    nojs: c.nojs, data: c.data, anti_patterns: c.anti_patterns,
    layers: Object.keys(c.builders), renderings: Object.keys(c.renderings),
    preference: [...c.preference], role: c.role,
    actions: (c.actions || []).map((a) => ({ ...a })) }));
  if (!q) return docs;
  if (COMPONENTS[q]) return docs.filter((d) => d.id === q);
  const words = q.split(/\s+/);
  return docs.filter((d) => words.every((w) =>
    `${d.id} ${d.purpose} ${d.when} ${d.role.job} ${d.role.useWhen}`.toLowerCase().includes(w)));
}

/** live trial set: different components through the widget
 * adapter, text twin + negotiation beside each, for oz to
 * evaluate the rendering shape. actions inert, labeled. */
export function componentTrialSet(permissions = ["error:ack"]) {
  const samples = [
    ["error-report", { id: "trial-1", kind: "task-failure", what: "casu-maintenance rejected",
      surface: "task-runner", streak: 3, owner: "tacitus", needsOz: false,
      verbatim: "exit=1 publish-doctor: cloudzy verify EPROTO TLS handshake failed",
      firstSeen: "2027-01-01 01:53", lastSeen: "2027-01-01 03:52",
      facts: { receipt: "20261231T095043-99f3d1" } }],
    ["error-report", { id: "trial-2", kind: "frobnicate-warp", what: "widget flux inverted",
      surface: "trial", streak: 1, owner: "unassigned", needsOz: true,
      gloss: "unknown kind; looks like a rendering adapter returning the wrong shape",
      verbatim: "TypeError: flux.invert is not a function" }],
    ["progress-viewer", { report: { id: "trial-build", owner: "tacitus",
      label: "component registry generalization", class: "agent",
      done: 3, total: 4, phase: "trial", note: "widget set rendering",
      updated: "2027-01-01T19:40:00Z", terminal: null, stale: false, history: [] } }],
    ["status-language", { state: "warn", text: "doctor auth check stale" }],
    ["catalog-reader", { kind: "components", entries: [
      { id: "error-report", title: "error-report", summary: "failure face + verbatim", body: "<p>declared kinds, structured facts, ack/assign/silence.</p>" },
      { id: "progress-viewer", title: "progress-viewer", summary: "done/total + history", body: "<p>glyph + text state, whole percent, stale labeled.</p>" },
      { id: "unit-tabs", title: "unit-tabs", summary: "switch, not scroll", body: "<p>parallel units in panes.</p>" } ] }],
    ["unit-tabs", { id: "trial-hosts", units: [
      { id: "ec2", label: "ec2 (3)", body: "<p>● api, infra, dashboard answering</p>" },
      { id: "cloudzy", label: "cloudzy (1)", body: "<p>◆ draining, migration wave 4 owed</p>" } ] }],
  ];
  return samples.map(([id, props]) => {
    const negotiated = renderComponentAs(id, props,
      { capabilities: ["widget", "text"], prefer: "widget", permissions });
    const deckOnly = renderComponentAs(id, props, { capabilities: ["deck"] });
    return { component: id, role: COMPONENTS[id].role,
      negotiation: { rendering: negotiated.rendering, reason: negotiated.reason,
        available: negotiated.available, preference: negotiated.preference },
      widget: negotiated.body, text: COMPONENTS[id].text(props),
      deckOnly: { rendering: deckOnly.rendering, reason: deckOnly.reason },
      actions: negotiated.actions, deniedActions: negotiated.deniedActions };
  });
}

/** standalone trial page html: widget face, text twin, and
 * negotiation record per component. trial actions inert. */
export function renderComponentTrialHtml(permissions = ["error:ack"]) {
  const trials = componentTrialSet(permissions);
  const sections = trials.map((t, i) => `<section class="trial" data-trial="${esc(t.component)}">
<h2>${i + 1}. ${esc(t.component)}</h2>
<p class="role">role: ${esc(t.role.job)} · use when: ${esc(t.role.useWhen)} · avoid: ${esc(t.role.avoidWhen)}</p>
<p class="negotiation">negotiated: <b>${esc(t.negotiation.rendering)}</b> (${esc(t.negotiation.reason)}) · available: ${esc(t.negotiation.available.join(", "))} · preference: ${esc(t.negotiation.preference.join(" > "))} · deck-only surface: ${esc(t.deckOnly.rendering)} (${esc(t.deckOnly.reason)})</p>
<div class="widget-face">${t.widget.html}</div>
<details><summary>▸ text twin</summary><pre>${esc(t.text)}</pre></details>
<p class="actions">runnable actions: ${t.actions.length ? esc(t.actions.map((a) => a.id).join(", ")) : "none"} · denied: ${t.deniedActions.length ? esc(t.deniedActions.map((a) => `${a.id} (missing ${a.missing})`).join(", ")) : "none"}</p>
</section>`).join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>component registry trial</title>
<style>body{font-family:ui-monospace,monospace;margin:1rem auto;max-width:44rem;padding:0 1rem;line-height:1.45}
.trial{border:1px solid #888;border-radius:.5rem;padding:1rem;margin:1rem 0}
pre{white-space:pre-wrap;overflow-wrap:anywhere}button{margin:.25rem .25rem 0 0;padding:.4rem .8rem}
summary{cursor:pointer}.role,.negotiation,.actions{opacity:.85}</style></head>
<body><h1>component registry trial</h1>
<p>widget rendering, text twin, and negotiation per component. trial actions are inert demonstrations of the permission shape; they execute nothing. granted in this trial: ${esc(permissions.join(", ") || "none")}.</p>
<p id="trial-status" aria-live="polite"></p>
${sections}
<script>document.addEventListener("click",function(e){var b=e.target.closest("[data-component-action]");if(!b)return;document.getElementById("trial-status").textContent="trial action (inert): "+b.dataset.component+" / "+b.dataset.componentAction;});</script>
</body></html>`;
}
