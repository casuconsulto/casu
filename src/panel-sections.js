/**
 * panel section registry (infra seed 1 slice 2, spec
 * infra-dispatch-registry): sections are declared entries, menu /
 * routing ids / search index derive from the registry. unknown
 * section fails loud listing known ids; duplicate registration
 * fails loud. a new section is one entry in the manifest in
 * panel.js — no menu/routing/search edits.
 *
 * entry: {id, label, title?, order, group, auth, render(ctx),
 * actions: [ids], search: "keywords"}. auth vocabulary
 * public < authed < admin; visible(role) honors it for menu,
 * panes, and search index alike.
 */
import { esc } from "./components.js";

export const PANEL_AUTH_LEVELS = { public: 0, authed: 1, admin: 2 };

function validateEntry(e) {
  const bad = (why) => { throw new Error(`panel section ${e?.id ?? "?"}: ${why}`); };
  if (!e || typeof e !== "object") bad("entry must be an object");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(e.id || "")) bad("id must be hash-safe slug");
  if (!e.label) bad("label required");
  if (typeof e.order !== "number") bad("order required (number)");
  if (!e.group) bad("group required");
  if (!(e.auth in PANEL_AUTH_LEVELS)) bad(`auth must be one of ${Object.keys(PANEL_AUTH_LEVELS).join("/")}`);
  if (typeof e.render !== "function") bad("render(ctx) required");
  if (!Array.isArray(e.actions) || e.actions.some((a) => typeof a !== "string"))
    bad("actions must be an array of action ids");
  if (typeof e.search !== "string") bad("search keywords required (string)");
  return e;
}

export function createPanelSectionRegistry(entries) {
  const byId = new Map();
  for (const e of entries) {
    validateEntry(e);
    if (byId.has(e.id)) throw new Error(`panel section duplicate registration: ${e.id}`);
    byId.set(e.id, e);
  }
  const sections = [...byId.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const ids = sections.map((s) => s.id);
  const visible = (role = "admin") => {
    if (!(role in PANEL_AUTH_LEVELS))
      throw new Error(`unknown panel role: ${role} (known: ${Object.keys(PANEL_AUTH_LEVELS).join(", ")})`);
    return sections.filter((s) => PANEL_AUTH_LEVELS[s.auth] <= PANEL_AUTH_LEVELS[role]);
  };
  return {
    sections,
    ids,
    get(id) {
      const s = byId.get(id);
      if (!s) throw new Error(`unknown panel section: ${id} (known: ${ids.join(", ")})`);
      return s;
    },
    visible,
    /** side menu markup, derived; first visible section selected. */
    menu(role = "admin") {
      const vis = visible(role);
      return vis.map((t, i) => `<button type="button" role="tab" id="tab-btn-${t.id}" data-tab="${t.id}" aria-selected="${i === 0}" aria-controls="tab-panel-${t.id}"><span>${t.label}</span><span class="tab-badge" data-tab-badge="${t.id}" hidden></span></button>`).join("");
    },
    /** search index derived from declarations: id + keywords. */
    searchIndex(role = "admin") {
      return visible(role).map((s) => ({ id: s.id, label: s.label, group: s.group, search: `${s.id} ${s.label} ${s.group} ${s.search}`.toLowerCase() }));
    },
    /** all visible panes in registry order. */
    renderAll(ctx, role = "admin") {
      return visible(role).map((s) => s.render(ctx)).join("\n");
    },
  };
}
