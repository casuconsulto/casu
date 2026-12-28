/**
 * panel actions dispatch (infra seed 1 slice 3, spec
 * infra-dispatch-registry): actions are declared entries
 * {id, label, auth, run(ctx)}; the actions section derives its
 * tab bar, cards, and schedule options from the table. unknown
 * action fails loud listing known ids; duplicate registration
 * fails loud. run(ctx) renders the action's extra form markup
 * (ctx carries panel helpers); execution stays server-side
 * (preview-server ACTION_CATALOG mirrors ids, tests pin both).
 */
import { PANEL_AUTH_LEVELS } from "./panel-sections.js";

function validateEntry(e) {
  const bad = (why) => { throw new Error(`panel action ${e?.id ?? "?"}: ${why}`); };
  if (!e || typeof e !== "object") bad("entry must be an object");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(e.id || "")) bad("id must be slug");
  if (!e.label) bad("label required");
  if (!(e.auth in PANEL_AUTH_LEVELS)) bad(`auth must be one of ${Object.keys(PANEL_AUTH_LEVELS).join("/")}`);
  if (typeof e.run !== "function") bad("run(ctx) required");
  return e;
}

export function createPanelActionRegistry(entries) {
  const byId = new Map();
  for (const e of entries) {
    validateEntry(e);
    if (byId.has(e.id)) throw new Error(`panel action duplicate registration: ${e.id}`);
    byId.set(e.id, e);
  }
  const actions = [...byId.values()];
  const ids = actions.map((a) => a.id);
  const get = (id) => {
    const a = byId.get(id);
    if (!a) throw new Error(`unknown panel action: ${id} (known: ${ids.join(", ")})`);
    return a;
  };
  return {
    actions, ids, get,
    /** dispatch: auth-checked run. unknown action/role fail loud. */
    dispatch(id, ctx = {}, role = "admin") {
      if (!(role in PANEL_AUTH_LEVELS))
        throw new Error(`unknown panel role: ${role} (known: ${Object.keys(PANEL_AUTH_LEVELS).join(", ")})`);
      const a = get(id);
      if (PANEL_AUTH_LEVELS[a.auth] > PANEL_AUTH_LEVELS[role])
        throw new Error(`panel action ${id} requires ${a.auth} (role ${role})`);
      return a.run(ctx);
    },
    visible(role = "admin") {
      if (!(role in PANEL_AUTH_LEVELS))
        throw new Error(`unknown panel role: ${role} (known: ${Object.keys(PANEL_AUTH_LEVELS).join(", ")})`);
      return actions.filter((a) => PANEL_AUTH_LEVELS[a.auth] <= PANEL_AUTH_LEVELS[role]);
    },
  };
}

const hostField = (labelFor, selectId, both) => (ctx) =>
  `<label class="auth-label" for="${labelFor}">host</label>\n${ctx.hostSelect(selectId, both)}`;

/** manifest: order here is tab/card order. scheduleOrder preserves
 * the schedule-select option order; absent = not schedulable. */
export const PANEL_ACTION_ENTRIES = [
  { id: "audit-run", kind: "panel", auth: "admin", tabLabel: "audit", scheduleOrder: 5,
    label: "◆ run host audit collectors",
    detail: "collector subset on ec2/cloudzy; storage-audit ▲ heavy",
    run: (ctx) => `<label class="auth-label" for="action-audit-host">host</label>\n${ctx.hostSelect("action-audit-host", false)}\n<fieldset class="action-collectors"><legend>collectors (subset preferred; full battery advised against)</legend>${ctx.collectorBoxes}\n<label class="action-check"><input type="checkbox" id="action-audit-full"> full battery ▲ heavy, advised against</label></fieldset>` },
  { id: "registry-doctor-refresh", kind: "panel", auth: "admin", tabLabel: "refresh", scheduleOrder: 7,
    label: "◆ refresh registry/doctor", detail: "re-fetch registry/doctor from both hosts",
    run: () => "" },
  { id: "cloudzy-watch", kind: "panel", auth: "admin", tabLabel: "cloudzy", scheduleOrder: 6,
    label: "◆ cloudzy watch check",
    detail: "migration tripwires: load, storage, memory, units, reachability",
    run: () => "" },
  { id: "rag-reindex", kind: "vm", auth: "admin", tabLabel: "rag", scheduleOrder: 1,
    label: "◆ rag reindex", detail: "rebuild rag index on vm",
    run: () => `<label class="action-check"><input type="checkbox" id="action-rag-embed"> embed — also refresh embeddings</label>` },
  { id: "delegate-ingest", kind: "vm", auth: "admin", tabLabel: "delegate", scheduleOrder: 2,
    label: "◆ delegate ingest", detail: "ingest delegate reports",
    run: hostField("action-delegate-host", "action-delegate-host", true) },
  { id: "publish-doctor", kind: "vm", auth: "admin", tabLabel: "publish", scheduleOrder: 3,
    label: "◆ publish doctor", detail: "recompute + republish registry/doctor",
    run: () => "" },
  { id: "report-generate", kind: "vm", auth: "admin", tabLabel: "report", scheduleOrder: 4,
    label: "◆ generate report", detail: "generate infra report",
    run: () => `<label class="auth-label" for="action-report-kind">kind</label>\n<select id="action-report-kind"><option value="infra">infra</option></select>` },
  { id: "schedule-create", kind: "schedule", auth: "admin", tabLabel: "schedule",
    label: "◆ schedule an action", detail: "once, daily, weekly, or interval",
    run: (ctx) => `<label class="auth-label" for="action-schedule-action">action</label>\n<select id="action-schedule-action">${ctx.schedulable.map((id) => `<option value="${id}">${id}</option>`).join("")}</select>\n<label class="auth-label" for="action-schedule-cadence">cadence</label>\n<select id="action-schedule-cadence"><option value="once">once</option><option value="daily">daily</option><option value="weekly">weekly</option><option value="interval">interval</option></select>\n<label class="auth-label" for="action-schedule-at">first run at</label>\n<input id="action-schedule-at" type="datetime-local">\n<div data-schedule-field="interval" hidden><label class="auth-label" for="action-schedule-interval">interval hours</label>\n<input id="action-schedule-interval" type="number" min="1" max="8784" step="1" placeholder="e.g. 6"></div>\n<div data-schedule-field="embed" hidden><label class="action-check"><input type="checkbox" id="action-schedule-embed"> embed — also refresh embeddings</label></div>\n<div data-schedule-field="host" hidden><label class="auth-label" for="action-schedule-host">host</label>\n${ctx.hostSelect("action-schedule-host", true)}</div>\n<p class="muted">your local time</p>` },
  { id: "schedule-cancel", kind: "schedule", auth: "admin", tabLabel: "cancel",
    label: "◆ cancel a schedule", detail: "disable by id; stays listed, never fires",
    run: () => `<label class="auth-label" for="action-schedule-cancel-id">schedule id</label>\n<input id="action-schedule-cancel-id" type="text" placeholder="schedule id from the schedules list">` },
];

export const PANEL_ACTION_REGISTRY = createPanelActionRegistry(PANEL_ACTION_ENTRIES);
