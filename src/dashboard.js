// infra dashboard (seed 9): composition over owning modules only.
// every number comes from progress/limits/errors/queue/doctor/archive;
// dashboard aggregates + renders, duplicates no logic.
import { list as progressList, splitLiveHistory } from "./progress.js";
import { limitsDebt } from "./limits.js";
import { errorsDebt } from "./errors.js";
import { counts as queueCounts } from "./queue.js";
import { frictionSummary } from "./friction.js";

export function dashboardSummary({ doctorLedger = [], archiveEligible = null,
  progress = null, limits = null, errors = null, queue = null, friction = null } = {}) {
  const prog = progress ?? progressList();
  const lim = limits ?? limitsDebt();
  const err = errors ?? errorsDebt();
  const q = queue ?? queueCounts();
  return {
    progress: { ...splitLiveHistory(prog).counts,
      active: prog.filter((r) => !r.terminal).length,
      stale: prog.filter((r) => r.stale).length },
    limits: { entries: lim.entries, drift: lim.drift, unreadable: lim.unreadable },
    errors: { newKinds: err.flags.length,
      reports: err.flags.reduce((n, f) => n + f.count, 0) },
    queue: q,
    doctor: { flagKinds: doctorLedger.length,
      flags: doctorLedger.reduce((n, l) => n + (l.count || 0), 0),
      top: [...doctorLedger].sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 5)
        .map((l) => ({ kind: l.kind, count: l.count })) },
    friction: friction ?? frictionSummary(),
    archive: { candidates: archiveEligible },
  };
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function renderDashboardSection(summary) {
  const s = summary;
  const card = (title, body) => `<div class="card"><strong>${esc(title)}</strong><br>${body}</div>`;
  return `<div class="cards">` +
    card("■ progress", `${s.progress.live ?? s.progress.active} live · ${s.progress.stale} stale · ${s.progress.history ?? 0} history`) +
    card("◆ limits", `${s.limits.entries} entries · ${s.limits.drift ? `▲ ${s.limits.drift} drift` : "● no drift"} · ${s.limits.unreadable} unreadable`) +
    card("▲ errors", `${s.errors.newKinds} new kinds · ${s.errors.reports} reports`) +
    card("◆ queue", Object.entries(s.queue).map(([k, v]) => `${esc(k)} ${v}`).join(" · ")) +
    card("▲ doctor debt", `${s.doctor.flags} flags / ${s.doctor.flagKinds} kinds` +
      (s.doctor.top.length ? `<br>${s.doctor.top.map((t) => `${esc(t.kind)} ${t.count}`).join("<br>")}` : "")) +
    card("◆ friction", s.friction ? `${s.friction.open} open · ${s.friction.total} total` +
      (s.friction.reviewDue ? `<br>▲ ${s.friction.reviewDue} review due (weekly)` : "") : "not scanned") +
    card("▸ archive", s.archive.candidates == null ? "not scanned" : `${s.archive.candidates} candidates`) +
    `</div>`;
}
