// casu orient (oz 2026-12-29): first-step orientation. casu-shell
// prompts new sessions to run this before the first command; it
// prints doctor state, open tx, conventions for inferred types,
// kb pointers, friction open count, next actions. fast reads only.
import { shellState } from "./shell-state.js";
import { frictionSummary } from "./friction.js";
import { inferTypes } from "./transactions.js";
import { surface, formatSurface } from "./conventions.js";
import { resolveSessionId, writeOrientReceipt } from "./orient-receipt.js";

export function orient({ task = "", path = process.cwd(),
  state = null, friction = null, writeReceipt = false,
  sessionId = null, env = process.env } = {}) {
  // running orient receipts this session/agent instance only;
  // direct library calls (tests) do not write unless asked.
  const session = resolveSessionId({ sessionId }, env);
  const receipt = writeReceipt ? writeOrientReceipt({ sessionId }, env) : null;
  const st = state ?? shellState();
  const fr = friction ?? frictionSummary();
  const types = inferTypes(path || "", task || "");
  const taskTypes = types.length ? types : ["direction"];
  const conv = surface(taskTypes, { minimal: true });
  const kb = [...new Set((conv.entries || []).map((e) => e.kb))];
  const next = [];
  if (st.doctor === "red")
    next.push(`doctor red (${st.doctor_red_kinds.join(", ")}): state-changing transitions refused until fixed/acknowledged (casu errors list)`);
  if (!st.tx_open?.length)
    next.push(`open a tx before work: casu tx open --path ${path} --title "<task>" (conventions surface at open)`);
  else
    next.push(`tx open: ${st.tx_open.length} (${st.tx_open.slice(0, 3).map((t) => `${t.id} ${t.title}`).join("; ")}${st.tx_open.length > 3 ? "; …" : ""})`);
  if (fr.open) next.push(`friction: ${fr.open} open dogfood entries (casu friction review)`);
  next.push(`conventions for this task: casu conventions ${taskTypes.join(" ")} --minimal`);
  next.push("verify before asserting: registry/source/live endpoint, memory is a pointer");
  const out = { ok: true, task: task || null, path, session,
    orient_receipt: receipt,
    doctor: st.doctor, doctor_red_kinds: st.doctor_red_kinds,
    tx: st.tx, tx_open: st.tx_open, task_types: taskTypes,
    conventions: { matched: conv.matched, surfaced: conv.surfaced,
      omitted: conv.omitted, entry_ids: (conv.entries || []).map((e) => e.id) },
    kb_pointers: kb, friction: { open: fr.open, total: fr.total, reviewDue: fr.reviewDue },
    next_actions: next };
  out.text = [
    `casu orient${task ? `: ${task}` : ""}`,
    `doctor: ${st.doctor}${st.doctor_red_kinds?.length ? ` (${st.doctor_red_kinds.join(", ")})` : ""}  tx: ${st.tx}${st.tx_open?.length ? ` (${st.tx_open.length} open: ${st.tx_open.slice(0, 3).map((t) => t.title).join("; ")}${st.tx_open.length > 3 ? "; …" : ""})` : ""}  friction open: ${fr.open}`,
    `task types: ${taskTypes.join("+")}`,
    formatSurface(conv),
    `kb: ${kb.join(", ")}`,
    "next:",
    ...next.map((n) => `- ${n}`),
  ].join("\n");
  return out;
}
