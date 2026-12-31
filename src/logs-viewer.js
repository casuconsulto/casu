// polybius log viewer client component (spec
// polybius-log-viewer slice B mounts). one viewer
// implementation, many mounts: polybius property shell,
// infra panel embed (server-side render of this same
// component + same-origin proxy; iframe auth risk named in
// spec), tx/progress preset joins. no data path of its
// own: the mount config names one api endpoint, which is
// the server component (slice A, src/logs.js) behind a
// session/scope gate; the read token never reaches here.
//
// server contract (slice A, src/logs.js queryLogsComponent):
// POST api {mode: stream|aggregate, filter, scope} where
// filter is the spec predicate object and scope is declared
// by the mount server from its auth, never by the client.
// result is the state envelope flattened: {state, source,
// fetched_at, scope:{label,requested,applied,clamped,
// clamp_reasons}, filter, total, returned, has_more,
// next_cursor, reason, missing, retention_days, notes,
// facets:{filtered,unfiltered_in_scope}, events|problems}.
// state is ok|empty|unavailable|partial and renders
// verbatim in meaning: unavailable never renders as empty.
//
// label+shape, never color alone (protanomaly): level,
// state, and clock-skew all carry glyph + text label.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;" }[c]));

export const LEVEL_BADGE = {
  error: "▲ error", warning: "◆ warning", info: "▸ info",
};
export const STATE_BADGE = {
  ok: "● ok", empty: "○ empty",
  unavailable: "▲ unavailable", partial: "◆ partial",
};
export const SKEW_THRESHOLD_MS = 5 * 60 * 1000;

export function levelBadge(level) {
  return LEVEL_BADGE[level] || `▸ ${level || "unknown"}`;
}
export function stateBadge(state) {
  return STATE_BADGE[state] || `◆ ${state || "unknown"}`;
}
/** producer-ts vs received_at skew beyond threshold. */
export function skewMs(ev) {
  const a = Date.parse(ev?.ts), b = Date.parse(ev?.received_at);
  return Number.isFinite(a) && Number.isFinite(b) ? b - a : null;
}
export function isSkewed(ev, threshold = SKEW_THRESHOLD_MS) {
  const s = skewMs(ev);
  return s != null && Math.abs(s) > threshold;
}
/** fields.* keys + scalar values discovered from results. */
export function discoverFields(events) {
  const out = {};
  for (const ev of events || []) {
    for (const [k, v] of Object.entries(ev?.fields || {})) {
      if (v == null || typeof v === "object") continue;
      (out[k] ||= new Set()).add(String(v));
    }
  }
  return Object.fromEntries(Object.entries(out)
    .map(([k, vs]) => [k, [...vs].sort()]));
}
/** envelope one-liner: source, state, freshness, scope,
 * clamp, total vs returned. unknown stays labeled. */
export function envelopeSummary(env) {
  if (!env) return "▲ unavailable — no envelope from server component";
  const parts = [
    `${stateBadge(env.state)}`,
    `source ${env.source || "unknown"}`,
    env.fetched_at ? `fetched ${env.fetched_at}` : "fetched unknown",
  ];
  const scope = env.scope;
  if (scope?.label) parts.push(`scope ${scope.label}`);
  else if (env.scope_applied != null)
    parts.push(`scope ${typeof env.scope_applied === "string"
      ? env.scope_applied : JSON.stringify(env.scope_applied)}`);
  if (scope?.clamped || env.clamped)
    parts.push("◆ scope clamped by server"
      + (scope?.clamp_reasons?.length
        ? `: ${scope.clamp_reasons.join("; ")}` : ""));
  if (env.total != null)
    parts.push(`${env.returned ?? "?"} of ${env.total} matched`);
  const missing = env.missing || env.partial_missing;
  if (env.state === "partial" && missing?.length)
    parts.push(`missing: ${missing.join(", ")}`);
  if (env.reason) parts.push(String(env.reason));
  return parts.join(" · ");
}

export const FACET_PAGE = 24;
const STANDARD_FIELDS = ["tx", "progress", "chat", "agent"];
const STANDARD_EVENT_KEYS = ["id", "ts", "received_at", "property",
  "level", "kind", "msg", "fields", "trace", "fingerprint",
  "skew_ms", "skew", "fields_truncated", "fields_original_size"];

/** human summary of active filters, so an empty result
 * attributes itself to the filter that caused it. */
export function activeFilterSummary(filter) {
  const f = filter || {}, parts = [];
  for (const k of ["property", "level", "kind"])
    if (f[k]?.length) parts.push(`${k}=${f[k].join(",")}`);
  if (f.since) parts.push(`since=${f.since}`);
  if (f.until) parts.push(`until=${f.until}`);
  if (f.text) parts.push(`text~"${f.text}"`);
  if (f.fingerprint) parts.push(`fingerprint=${f.fingerprint}`);
  if (f.skew) parts.push("skewed only");
  for (const [k, v] of Object.entries(f.fields || {}))
    parts.push(`fields.${k}=${v}`);
  return parts;
}

/** collapsible section, collapsed by default; selected
 * chips stay visible in the summary while collapsed. */
export function collapsibleSectionHtml(name, title, bodyHtml,
    { open = false, chips = [] } = {}) {
  const chipHtml = chips.length
    ? ` <span class="lv-chips">${chips.map((c) =>
        `<span class="lv-chip">■ ${esc(c)}</span>`).join("")}</span>`
    : "";
  return `<details class="lv-section" data-section="${esc(name)}"${open ? " open" : ""}>`
    + `<summary><strong>${esc(title)}</strong>${chipHtml}</summary>`
    + `<div class="lv-section-body">${bodyHtml}</div></details>`;
}

/** one facet dimension: collapsible, collapsed by default,
 * multi-column grid, paged with show-more. selected first
 * so an active filter is never paged out of sight; counts
 * filtered/unfiltered preserved per entry. */
export function facetSectionHtml(name, counts, filtered,
    selected = [], { open = false, expanded = false } = {}) {
  const sel = new Set(selected);
  const keys = [...new Set([...Object.keys(counts || {}), ...sel])]
    .sort((a, b) => (sel.has(b) - sel.has(a))
      || ((counts?.[b] ?? 0) - (counts?.[a] ?? 0))
      || a.localeCompare(b));
  if (!keys.length)
    return collapsibleSectionHtml(name, name,
      "<p>○ none in scope</p>", { open });
  const shown = expanded ? keys : keys.slice(0, FACET_PAGE);
  const items = shown.map((k) => {
    const n = counts?.[k], fn = filtered?.[k];
    const count = n == null ? "" :
      ` (${fn != null && fn !== n ? fn + "/" : ""}${n})`;
    return `<label class="lv-f"><input type="checkbox" data-facet="${esc(name)}" value="${esc(k)}"${sel.has(k) ? " checked" : ""}> <span>${esc(name === "level" ? levelBadge(k) : k)}${esc(count)}</span></label>`;
  }).join("");
  const more = keys.length > shown.length
    ? `<button type="button" data-facet-more="${esc(name)}">▸ show ${keys.length - shown.length} more ${esc(name)} values</button>`
    : expanded && keys.length > FACET_PAGE
      ? `<button type="button" data-facet-less="${esc(name)}">▸ show fewer</button>` : "";
  return collapsibleSectionHtml(name, name,
    `<div class="lv-facet-grid">${items}</div>${more}`,
    { open, chips: [...sel] });
}

/** schema-based event detail: standard fields labeled,
 * fields.tx/progress/chat/agent linked, anything outside
 * the schema as a json dump. no heading repetition. */
export function eventDetailHtml(ev, cfg = {}) {
  const f = ev.fields || {};
  const row = (k, v) => v == null || v === "" ? ""
    : `<div class="lv-kv"><dt>${esc(k)}</dt><dd>${v}</dd></div>`;
  const link = (label, href) =>
    `<a href="${esc(href)}">■ ${esc(label)}</a>`;
  const skew = isSkewed(ev)
    ? `◆ clock-skew ${Math.round(Math.abs(skewMs(ev)) / 60000)}m producer ts vs received_at`
    : "○ within threshold";
  const std = [
    row("level", esc(levelBadge(ev.level))),
    row("property", esc(ev.property)),
    row("kind", esc(ev.kind)),
    row("msg", esc(ev.msg)),
    row("received_at", esc(ev.received_at || "unknown")),
    row("producer ts", esc(ev.ts || "unknown")),
    row("clock skew", esc(skew)),
    row("id", esc(ev.id)),
    row("fingerprint", esc(ev.fingerprint || "unknown")),
    row("trace", ev.trace ? esc(ev.trace) : ""),
    row("fields.tx", f.tx ? link(`tx ${f.tx}`,
      (cfg.txUrl || "https://infra.casuconsulto.click/#lifecycle")
        .replace("{id}", encodeURIComponent(f.tx))) : ""),
    row("fields.progress", f.progress ? link(`progress ${f.progress}`,
      (cfg.progressUrl || "https://infra.casuconsulto.click/#progress")
        .replace("{id}", encodeURIComponent(f.progress))) : ""),
    row("fields.chat", f.chat ? esc(f.chat) : ""),
    row("fields.agent", f.agent ? esc(f.agent) : ""),
  ].join("");
  const extraFields = Object.fromEntries(Object.entries(f)
    .filter(([k]) => !STANDARD_FIELDS.includes(k)));
  const extraKeys = Object.fromEntries(Object.entries(ev)
    .filter(([k]) => !STANDARD_EVENT_KEYS.includes(k)));
  const extra = { ...extraKeys,
    ...(Object.keys(extraFields).length ? { fields: extraFields } : {}) };
  const trunc = ev.fields_truncated
    ? `<p>◆ fields truncated in stream page (original ${esc(ev.fields_original_size)} bytes); event-by-id is untruncated.</p>` : "";
  const dump = Object.keys(extra).length
    ? `<h4>extra (outside standard schema)</h4><pre>${esc(JSON.stringify(extra, null, 2))}</pre>` : "";
  const deep = cfg.deepLink && (f.tx || f.progress)
    ? `<p><a href="${esc(cfg.deepLink)}?${f.tx ? "fields.tx=" + encodeURIComponent(f.tx) : "fields.progress=" + encodeURIComponent(f.progress)}">▸ lines for this ${f.tx ? "tx" : "progress"}</a></p>` : "";
  return `<dl class="lv-detail">${std}</dl>${trunc}${dump}${deep}`;
}

export const LOGS_VIEWER_CSS = `
.lv{font:14px/1.45 system-ui,sans-serif;max-width:100%}
.lv .lv-env{border:1px solid currentColor;border-radius:6px;padding:.45em .6em;margin:.4em 0}
.lv .lv-env[data-state="unavailable"]{border-style:double;border-width:3px}
.lv .lv-env[data-state="partial"]{border-style:dashed}
.lv .lv-env[data-state="empty"]{border-style:dotted}
.lv .lv-section{border:1px solid #8886;border-radius:6px;margin:.4em 0;padding:0 .6em}
.lv .lv-section>summary{cursor:pointer;min-height:44px;display:flex;align-items:center;gap:.4em;flex-wrap:wrap;padding:.2em 0}
.lv .lv-section-body{padding:.2em 0 .6em}
.lv .lv-facet-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:.15em .6em}
.lv label.lv-f{display:flex;align-items:center;gap:.45em;min-height:44px;overflow-wrap:anywhere;cursor:pointer}
.lv label.lv-f input{width:20px;height:20px;flex:none}
.lv .lv-row{border-bottom:1px solid #8884;padding:.35em 0;overflow-wrap:anywhere}
.lv .lv-row summary{cursor:pointer;min-height:44px;display:flex;align-items:center;gap:.4em;flex-wrap:wrap}
.lv .lv-detail{margin:.4em 0}
.lv .lv-kv{display:grid;grid-template-columns:minmax(110px,180px) 1fr;gap:.2em .8em;padding:.15em 0;border-bottom:1px dotted #8884}
.lv .lv-kv dt{font-weight:600}
.lv .lv-kv dd{margin:0;overflow-wrap:anywhere}
.lv pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#8882;padding:.5em;border-radius:6px}
.lv button,.lv select,.lv input{font:inherit;margin:.1em .3em .1em 0}
.lv button{min-height:44px;padding:.2em .8em}
.lv .lv-chip{display:inline-block;border:1px solid currentColor;border-radius:999px;padding:0 .5em;margin:.1em}
@media (max-width:640px){.lv .lv-facet-grid{grid-template-columns:repeat(auto-fill,minmax(145px,1fr))}.lv .lv-facets{font-size:13px}.lv .lv-kv{grid-template-columns:minmax(95px,130px) 1fr}}
`;

// browser behavior, serialized from shared pure helpers so
// server render and client render cannot diverge.
function browserMain(cfg, helpers) {
  const { esc, levelBadge, stateBadge, envelopeSummary,
    discoverFields, isSkewed, facetSectionHtml,
    collapsibleSectionHtml, eventDetailHtml,
    activeFilterSummary } = helpers;
  const root = document.getElementById(cfg.id);
  if (!root) return;
  const state = {
    mode: cfg.mode || "stream",
    filter: JSON.parse(JSON.stringify(cfg.preset || {})),
    cursor: null, events: [], problems: [], facets: null,
    envelope: null, loaded: false,
    openSections: new Set(), expandedFacets: new Set(),
  };
  const presetFields = (cfg.preset && cfg.preset.fields) || {};
  const $ = (sel) => root.querySelector(sel);
  const body = () => $(".lv-body");

  function syncUrl() {
    if (!cfg.urlState) return;
    const q = new URLSearchParams();
    const f = state.filter;
    for (const k of ["property", "level", "kind"])
      if (f[k]?.length) q.set(k, f[k].join(","));
    if (f.since) q.set("since", f.since);
    if (f.text) q.set("text", f.text);
    if (f.fingerprint) q.set("fingerprint", f.fingerprint);
    for (const [k, v] of Object.entries(f.fields || {}))
      q.set("fields." + k, v);
    if (state.mode !== "stream") q.set("mode", state.mode);
    history.replaceState(null, "",
      q.toString() ? "?" + q : location.pathname);
  }
  function fromUrl() {
    if (!cfg.urlState) return;
    const q = new URLSearchParams(location.search);
    const f = state.filter;
    for (const k of ["property", "level", "kind"])
      if (q.get(k)) f[k] = q.get(k).split(",").filter(Boolean);
    if (q.get("since")) f.since = q.get("since");
    if (q.get("text")) f.text = q.get("text");
    if (q.get("fingerprint")) f.fingerprint = q.get("fingerprint");
    for (const [k, v] of q.entries())
      if (k.startsWith("fields."))
        (f.fields ||= {})[k.slice(7)] = v;
    if (q.get("mode")) state.mode = q.get("mode") === "problems" ? "aggregate" : q.get("mode");
  }

  function facetGroup(name, counts, filtered) {
    return facetSectionHtml(name, counts, filtered,
      state.filter[name] || [],
      { open: state.openSections.has(name),
        expanded: state.expandedFacets.has(name) });
  }

  function fieldControls() {
    const discovered = discoverFields(state.events);
    const active = state.filter.fields || {};
    const chips = Object.entries(active).map(([k, v]) => {
      const locked = presetFields[k] === v;
      return `<span class="lv-chip">■ fields.${esc(k)}=${esc(v)}${locked
        ? " (mount preset)" :
        ` <button type="button" data-field-remove="${esc(k)}" aria-label="remove fields.${esc(k)} filter">×</button>`}</span>`;
    }).join("");
    const keys = Object.keys(discovered).sort();
    const picker = keys.length
      ? `<label>field <select data-field-key>${keys.map((k) =>
          `<option>${esc(k)}</option>`).join("")}</select></label>
         <label>value <select data-field-value></select></label>
         <button type="button" data-field-add>add field filter</button>`
      : `<span>○ no fields.* keys in current results</span>`;
    return collapsibleSectionHtml("fields",
      "fields.* (discovered from results)", chips + picker,
      { open: state.openSections.has("fields"),
        chips: Object.entries(active).map(([k, v]) => `fields.${k}=${v}`) });
  }

  function eventRow(ev) {
    const skew = isSkewed(ev)
      ? ` <span>◆ clock-skew</span>` : "";
    return `<div class="lv-row"><details><summary>${esc(levelBadge(ev.level))} <strong>${esc(ev.property)}/${esc(ev.kind)}</strong> ${esc(ev.msg)} <span>${esc(ev.received_at || ev.ts || "")}</span>${skew}</summary>${eventDetailHtml(ev, cfg)}</details></div>`;
  }

  function problemRow(p) {
    return `<div class="lv-row"><strong>${esc(levelBadge((p.levels || []).includes("error") ? "error" : "warning"))} ${esc(p.property)}/${esc(p.kind)}</strong> ×${esc(p.count)} · first ${esc(String(p.first || "").slice(0, 16))} · last ${esc(String(p.last || "").slice(0, 16))}<br>${esc(p.sample || "")}<br><button type="button" data-pivot="${esc(p.fingerprint)}">▸ events for fingerprint ${esc(p.fingerprint)}</button></div>`;
  }

  function render() {
    const env = state.envelope;
    const facets = state.facets || {};
    const un = facets.unfiltered_in_scope || facets.unfiltered || {}, fi = facets.filtered || {};
    let main = "";
    if (!state.loaded) main = "<p>▸ not loaded yet</p>";
    else if (env?.state === "unavailable")
      main = `<p>▲ central logs unavailable — ${esc(env.reason || "server component unreachable")}. this is not an empty stream.</p><button type="button" data-retry>retry</button>`;
    else if (state.mode === "aggregate")
      main = state.problems.length
        ? state.problems.map(problemRow).join("")
        : `<p>○ no error/warning fingerprints matched — counts above prove the scope queried.</p>`;
    else if (!state.events.length) {
      const active = activeFilterSummary(state.filter);
      main = `<p>○ no log lines matched${active.length ? ` active filters: ${active.map(esc).join(" · ")}` : " in scope (no active filters)"} — unfiltered facet counts above show what the filter excluded. retention: info 30d, warning/error 180d; older detail may have aged out (unknown vs never-happened).</p>${active.length ? `<button type="button" data-clear>clear filters</button>` : ""}`;
    }
    else main = state.events.map(eventRow).join("");
    const more = state.cursor
      ? `<button type="button" data-more>▸ load more (cursor)</button>` : "";
    body().innerHTML = `
      <div class="lv-env" data-state="${esc(env?.state || "unavailable")}" role="status">${esc(envelopeSummary(env))}${cfg.scopeLabel ? ` · mount scope: ${esc(cfg.scopeLabel)}` : ""}${env?.notes?.length ? `<br>▸ ${env.notes.map(esc).join("<br>▸ ")}` : ""}</div>
      <div class="lv-facets">
      <p><button type="button" data-mode="stream" ${state.mode === "stream" ? "disabled" : ""}>▸ stream</button>
      <button type="button" data-mode="aggregate" ${state.mode === "aggregate" ? "disabled" : ""}>▲ problems</button>
      <label>time <select data-since>
        ${[["", "all retained"], ["1d", "last 1d"], ["7d", "last 7d"], ["30d", "last 30d"]]
          .map(([v, l]) => `<option value="${v}"${(state.filter.since || "") === v ? " selected" : ""}>${l}</option>`).join("")}
      </select></label>
      <label>text <input type="search" data-text value="${esc(state.filter.text || "")}" placeholder="substring"></label>
      <button type="button" data-apply>apply</button>
      <button type="button" data-clear>clear filters</button></p>
      ${facetGroup("property", un.property, fi.property)}
      ${facetGroup("level", un.level, fi.level)}
      ${facetGroup("kind", un.kind, fi.kind)}
      ${un.agent && Object.keys(un.agent).length ? collapsibleSectionHtml("agent", "agent (fields.agent)", Object.entries(un.agent).map(([k, n]) => `<button type="button" data-agent="${esc(k)}">■ ${esc(k)} (${esc(fi.agent?.[k] ?? n)}/${esc(n)})</button>`).join(""), { open: state.openSections.has("agent"), chips: state.filter.fields?.agent ? [`fields.agent=${state.filter.fields.agent}`] : [] }) : ""}
      ${un.skew ? collapsibleSectionHtml("skew", "clock skew", `<label class="lv-f"><input type="checkbox" data-skew${state.filter.skew ? " checked" : ""}> <span>◆ skewed producer ts (${esc(fi.skew?.skewed ?? un.skew.skewed)}/${esc(un.skew.skewed)})</span></label>`, { open: state.openSections.has("skew"), chips: state.filter.skew ? ["skewed only"] : [] }) : ""}
      ${fieldControls()}
      ${state.filter.fingerprint ? `<p><span class="lv-chip">■ fingerprint=${esc(state.filter.fingerprint)} <button type="button" data-fp-remove aria-label="remove fingerprint filter">×</button></span></p>` : ""}
      </div>${main}${more}`;
    wire();
  }

  async function load(append = false) {
    body().querySelector(".lv-env")?.setAttribute("aria-busy", "true");
    try {
      const filter = { ...state.filter, limit: cfg.limit || 100,
        cursor: append ? state.cursor : null };
      const res = await fetch(cfg.api, {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: state.mode, filter }),
      });
      const data = await res.json().catch(() => null);
      const result = data?.result || data;
      if (!res.ok || !result || data?.ok === false)
        throw new Error(data?.error || `viewer api ${res.status}`);
      state.envelope = result.state ? result : (result.envelope || {
        state: "unavailable", source: "unknown",
        reason: "server component returned no envelope" });
      state.facets = result.facets || state.envelope.facets || null;
      state.cursor = result.next_cursor
        || result.envelope?.cursor || null;
      if (state.mode === "aggregate")
        state.problems = result.problems || [];
      else state.events = append
        ? [...state.events, ...(result.events || [])]
        : (result.events || []);
    } catch (e) {
      // unreachable server component = labeled unavailable,
      // never a fabricated empty stream.
      state.envelope = { state: "unavailable", source: "central",
        fetched_at: new Date().toISOString(),
        reason: `viewer api unreachable: ${e.message}` };
      if (!append) { state.events = []; state.problems = []; }
    }
    state.loaded = true;
    syncUrl(); render();
  }

  function wire() {
    root.querySelectorAll("[data-facet]").forEach((el) =>
      el.addEventListener("change", () => {
        const name = el.dataset.facet;
        const set = new Set(state.filter[name] || []);
        el.checked ? set.add(el.value) : set.delete(el.value);
        state.filter[name] = [...set];
        load();
      }));
    root.querySelectorAll("[data-mode]").forEach((el) =>
      el.addEventListener("click", () => {
        state.mode = el.dataset.mode; load();
      }));
    root.querySelectorAll("[data-agent]").forEach((el) =>
      el.addEventListener("click", () => {
        (state.filter.fields ||= {}).agent = el.dataset.agent; load();
      }));
    root.querySelector("[data-skew]")?.addEventListener("change", (e) => {
      state.filter.skew = e.target.checked ? true : null; load();
    });
    root.querySelector("[data-apply]")?.addEventListener("click", () => {
      state.filter.since = root.querySelector("[data-since]").value || null;
      state.filter.text = root.querySelector("[data-text]").value || null;
      load();
    });
    root.querySelectorAll("[data-clear]").forEach((el) =>
      el.addEventListener("click", () => {
        state.filter = JSON.parse(JSON.stringify(cfg.preset || {}));
        load();
      }));
    root.querySelectorAll("[data-section]").forEach((el) =>
      el.addEventListener("toggle", () => {
        el.open ? state.openSections.add(el.dataset.section)
          : state.openSections.delete(el.dataset.section);
      }));
    root.querySelectorAll("[data-facet-more]").forEach((el) =>
      el.addEventListener("click", () => {
        state.expandedFacets.add(el.dataset.facetMore);
        state.openSections.add(el.dataset.facetMore); render();
      }));
    root.querySelectorAll("[data-facet-less]").forEach((el) =>
      el.addEventListener("click", () => {
        state.expandedFacets.delete(el.dataset.facetLess);
        state.openSections.add(el.dataset.facetLess); render();
      }));
    root.querySelector("[data-retry]")?.addEventListener("click", () => load());
    root.querySelector("[data-more]")?.addEventListener("click", () => load(true));
    root.querySelector("[data-fp-remove]")?.addEventListener("click", () => {
      delete state.filter.fingerprint; load();
    });
    root.querySelectorAll("[data-pivot]").forEach((el) =>
      el.addEventListener("click", () => {
        state.filter.fingerprint = el.dataset.pivot;
        state.mode = "stream"; load();
      }));
    root.querySelectorAll("[data-field-remove]").forEach((el) =>
      el.addEventListener("click", () => {
        delete state.filter.fields[el.dataset.fieldRemove]; load();
      }));
    const keySel = root.querySelector("[data-field-key]");
    const valSel = root.querySelector("[data-field-value]");
    const fillVals = () => {
      if (!keySel || !valSel) return;
      const vals = discoverFields(state.events)[keySel.value] || [];
      valSel.innerHTML = vals.map((v) =>
        `<option>${esc(v)}</option>`).join("");
    };
    keySel?.addEventListener("change", fillVals); fillVals();
    root.querySelector("[data-field-add]")?.addEventListener("click", () => {
      if (!keySel?.value || !valSel?.value) return;
      (state.filter.fields ||= {})[keySel.value] = valSel.value;
      load();
    });
  }

  fromUrl();
  if (cfg.lazy) {
    body().innerHTML = `<div class="lv-env" data-state="empty" role="status">▸ log lines for this mount not loaded yet · mount scope: ${esc(cfg.scopeLabel || "preset filter")}</div><button type="button" data-lazy-load>▸ load log lines</button>`;
    body().querySelector("[data-lazy-load]")
      .addEventListener("click", () => load());
  } else load();
}

const HELPERS_SRC = [esc, levelBadge, stateBadge, envelopeSummary,
  discoverFields, isSkewed, skewMs, activeFilterSummary,
  collapsibleSectionHtml, facetSectionHtml, eventDetailHtml]
  .map((f) => `const ${f.name} = ${f.toString()};`).join("\n")
  + `\nconst LEVEL_BADGE = ${JSON.stringify(LEVEL_BADGE)};`
  + `\nconst STATE_BADGE = ${JSON.stringify(STATE_BADGE)};`
  + `\nconst SKEW_THRESHOLD_MS = ${SKEW_THRESHOLD_MS};`
  + `\nconst FACET_PAGE = ${FACET_PAGE};`
  + `\nconst STANDARD_FIELDS = ${JSON.stringify(STANDARD_FIELDS)};`
  + `\nconst STANDARD_EVENT_KEYS = ${JSON.stringify(STANDARD_EVENT_KEYS)};`;

/** shared assets, included once per page: boots every
 * [data-logs-viewer] mount from its data config, including
 * mounts parsed after the script (domcontentloaded). */
export function logsViewerAssets() {
  return `<style>${LOGS_VIEWER_CSS}</style>`
    + `<script>(function(){${HELPERS_SRC}\n`
    + `const browserMain = ${browserMain.toString()};\n`
    + `function boot(){document.querySelectorAll("[data-logs-viewer]")`
    + `.forEach(function(el){if(el.dataset.lvBooted)return;`
    + `el.dataset.lvBooted="1";try{browserMain(JSON.parse(el.dataset.lvConfig),`
    + `{esc,levelBadge,stateBadge,envelopeSummary,discoverFields,isSkewed,facetSectionHtml,collapsibleSectionHtml,eventDetailHtml,activeFilterSummary})}`
    + `catch(e){el.querySelector(".lv-body").innerHTML=`
    + `"<p>▲ log viewer failed to start: "+esc(e.message)+"</p>"}})}\n`
    + `if(document.readyState==="loading")`
    + `document.addEventListener("DOMContentLoaded",boot);else boot();})();</script>`;
}

/** mount html: config + component. server-side render of
 * the same component (infra fallback) is this markup; the
 * script fills it from the mount's one api endpoint.
 * assets:false when the page already includes
 * logsViewerAssets() once (panel with many preset mounts). */
export function renderLogsViewerMount(cfg) {
  if (!cfg?.id || !cfg?.api)
    throw new Error("logs viewer mount requires id + api");
  const { assets, ...config } = cfg;
  return `<div class="lv" id="${esc(cfg.id)}" data-logs-viewer data-lv-config="${esc(JSON.stringify(config))}">`
    + `<div class="lv-body"><div class="lv-env" data-state="unavailable" role="status">▸ loading log viewer · mount scope: ${esc(cfg.scopeLabel || "all properties in scope")}</div></div></div>`
    + (assets === false ? "" : logsViewerAssets());
}

/** preset join mounts (tx/progress viewers): read-side
 * query only, fields.tx / fields.progress preset, lazy so
 * a list of rows does not fan out queries. */
export function renderTxLogsMount(txId, opts = {}) {
  return renderLogsViewerMount({
    id: opts.id || `lv-tx-${String(txId).replace(/[^a-z0-9-]/gi, "-")}`,
    api: opts.api || "/api/logs/query", lazy: true, limit: 50,
    preset: { fields: { tx: String(txId) } },
    scopeLabel: `fields.tx=${txId} (read-side join)`,
    deepLink: "https://polybius.casuconsulto.click/",
    assets: opts.assets ?? false,
    ...opts.extra,
  });
}
export function renderProgressLogsMount(progressId, opts = {}) {
  return renderLogsViewerMount({
    id: opts.id || `lv-progress-${String(progressId).replace(/[^a-z0-9-]/gi, "-")}`,
    api: opts.api || "/api/logs/query", lazy: true, limit: 50,
    preset: { fields: { progress: String(progressId) } },
    scopeLabel: `fields.progress=${progressId} (read-side join)`,
    deepLink: "https://polybius.casuconsulto.click/",
    assets: opts.assets ?? false,
    ...opts.extra,
  });
}
