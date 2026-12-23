/**
 * casu intake (kb intake, spec project-intake). interview
 * before creating a new project, inside the casu new flow
 * (oz 2026-12-23): agent answers to best of knowledge,
 * unknowns go to oz via elicit, placement recommendation
 * decides scaffold shape. default bias feature-of-existing
 * over new property; a backend process is not a boundary,
 * data ownership and public surface are.
 */
import { readFileSync } from "node:fs";

export const INTAKE_USAGE =
  "casu intake questions|recommend [--file F|-] [--elicit] [--json] (kb intake); casu new runs intake first via --intake <answers.json>";

export const INTAKE_QUESTIONS = [
  { id: "what", prompt: "what is it, one paragraph", kind: "note" },
  { id: "who", prompt: "who uses it", kind: "choice",
    options: ["oz-only", "named-other", "public", "agents"] },
  { id: "belongs_to", prompt: "existing property whose data/domain this is, if any (name or none)",
    kind: "note" },
  { id: "data", prompt: "data it owns vs borrows; whose records are these",
    kind: "choice", options: ["owns-new", "parent-property", "borrows-readonly", "none"] },
  { id: "surface", prompt: "public surface needed", kind: "choice",
    options: ["none", "page-under-existing-host", "own-host", "api-only"] },
  { id: "backend", prompt: "backend needs", kind: "choice",
    options: ["none-static", "existing-service", "new-process", "scheduled-job"] },
  { id: "auth", prompt: "auth", kind: "choice",
    options: ["none", "oz-passcode", "agent-token", "public-accounts"] },
  { id: "mcp", prompt: "mcp surface", kind: "choice",
    options: ["none", "tools-on-existing-module", "own-module"] },
  { id: "lifecycle", prompt: "lifecycle", kind: "choice",
    options: ["toy-experiment", "durable-tool", "product"] },
];

const TENANT_SURFACES = ["infra", "casu", "elicit", "vault", "dashboard"];

/** normalize answers: {id: "value"} or {id:{value,confidence,note}}.
 * missing/empty/"unknown" value = unknown, the oz queue. */
export function normalizeAnswers(raw = {}) {
  const answers = {};
  for (const q of INTAKE_QUESTIONS) {
    const a = raw[q.id];
    const value = typeof a === "string" ? a : a?.value;
    const unknown = !value || value === "unknown";
    answers[q.id] = {
      value: unknown ? null : value,
      confidence: unknown ? "unknown" : (a?.confidence || "inferred"),
      note: a?.note || null,
    };
  }
  return answers;
}

/** placement recommendation with rationale. deterministic rules,
 * feature-of-existing bias. unknowns that could flip placement
 * mark it provisional. */
export function recommend(rawAnswers = {}) {
  const answers = normalizeAnswers(rawAnswers);
  const v = (id) => answers[id].value;
  const unknowns = INTAKE_QUESTIONS.map((q) => q.id)
    .filter((id) => answers[id].confidence === "unknown");
  const rationale = [];
  let placement, parent = null;

  const belongs = v("belongs_to");
  const hasParent = belongs && belongs !== "none";
  if (hasParent && (v("data") === "parent-property" || v("data") === "borrows-readonly")) {
    placement = TENANT_SURFACES.includes(belongs) ? "tenant-module" : "feature";
    parent = belongs;
    rationale.push(`data is ${belongs}'s (${v("data")}); placement follows data ownership, not backend shape (${v("backend") || "backend unknown"})`);
    rationale.push(`public surface under ${belongs} host; no new canonical host/repo-as-property`);
  } else if (v("lifecycle") === "toy-experiment" && v("data") !== "owns-new") {
    placement = "toy";
    rationale.push("toy/experiment lifecycle with no owned durable data; toys tier, promotion is the signal to re-intake");
  } else if (hasParent && v("surface") !== "own-host") {
    placement = TENANT_SURFACES.includes(belongs) ? "tenant-module" : "feature";
    parent = belongs;
    rationale.push(`belongs to ${belongs} and needs no own host; feature bias wins over new property`);
  } else if (v("data") === "owns-new" && v("lifecycle") !== "toy-experiment") {
    placement = "new-property";
    rationale.push("owns new durable data, durable lifecycle, no parent property claiming it");
    if (v("surface") === "own-host") rationale.push("own public surface requested");
  } else {
    placement = "feature";
    rationale.push("insufficient evidence for a new property; default bias is feature-of-existing until intake proves otherwise");
  }

  const flipping = ["belongs_to", "data", "lifecycle", "surface"]
    .filter((id) => unknowns.includes(id));
  return {
    ok: true, placement, parent,
    provisional: flipping.length > 0,
    flipping_unknowns: flipping,
    unknowns, answers, rationale,
    scaffold: placement === "new-property" ? "casu new scaffold as property"
      : placement === "toy" ? "casu new scaffold, toys tier"
      : `no new-property scaffold; build inside ${parent || "parent property"}`,
  };
}

/** elicit session payload for the unknowns. answers/done are oz's. */
export function intakeElicitPayload(rec, name = "project") {
  const items = rec.unknowns.map((id) => {
    const q = INTAKE_QUESTIONS.find((x) => x.id === id);
    return {
      kind: q.kind === "choice" ? "choice" : "note",
      payload: {
        prompt: `${name}: ${q.prompt}`,
        ...(q.options ? { options: q.options } : {}),
        source_id: `intake:${name}:${id}`,
        question_id: id,
        provisional_placement: rec.placement,
      },
    };
  });
  return {
    title: `intake unknowns — ${name}`,
    purpose: `placement provisional: ${rec.placement}; these answers could flip it`,
    decision_rule: "answers feed casu intake recommend; scaffold shape follows final placement",
    items,
  };
}

export async function intakeCli(args, opts = {}) {
  const cmd = args[0] || "questions";
  if (cmd === "questions")
    return { cmd, ok: true, questions: INTAKE_QUESTIONS,
      answer_shape: "{<id>: {value, confidence: known|inferred|unknown, note?}} — unknown/missing goes to oz via elicit" };
  if (cmd === "recommend") {
    let raw = opts.answers;
    if (raw === undefined) {
      const fi = args.indexOf("--file");
      const src = fi >= 0 ? args[fi + 1] : "-";
      try {
        raw = JSON.parse(src === "-" ? readFileSync(0, "utf8")
          : readFileSync(src, "utf8"));
      } catch (e) {
        return { cmd, ok: false, error: `answers unreadable (${src}): ${e.message}` };
      }
    }
    const rec = recommend(raw.answers || raw);
    const out = { cmd, ...rec };
    if (args.includes("--elicit") && rec.unknowns.length) {
      const { elicitCli } = await import("./elicit.js");
      const name = raw.name || "project";
      const r = await elicitCli(["create"],
        { payload: intakeElicitPayload(rec, name), ...opts.elicitOpts });
      out.elicit = { ok: r.ok, session: r.session || null,
        error: r.error || null };
      if (!r.ok) out.ok = false;
    }
    return out;
  }
  return { cmd, ok: false, error: `usage: ${INTAKE_USAGE}` };
}

export function formatIntake(out) {
  if (out.error) return out.error;
  if (out.cmd === "questions") {
    const lines = ["casu intake questions (answer best-of-knowledge; unknown goes to oz):"];
    for (const q of out.questions)
      lines.push(`  ${q.id}: ${q.prompt}${q.options ? ` [${q.options.join("|")}]` : ""}`);
    lines.push(`  shape: ${out.answer_shape}`);
    return lines.join("\n");
  }
  const lines = [
    `casu intake: placement ${out.placement}${out.parent ? ` of ${out.parent}` : ""}${out.provisional ? " (provisional)" : ""}`,
  ];
  for (const r of out.rationale) lines.push(`  - ${r}`);
  lines.push(`  scaffold: ${out.scaffold}`);
  if (out.unknowns.length)
    lines.push(`  ▲ unknowns for oz: ${out.unknowns.join(", ")}${out.flipping_unknowns.length ? ` (could flip: ${out.flipping_unknowns.join(", ")})` : ""}`);
  if (out.elicit)
    lines.push(out.elicit.ok
      ? `  ● elicit session ${out.elicit.session?.id || "?"} ${out.elicit.session?.url || ""}`
      : `  ▲ elicit create failed: ${out.elicit.error}`);
  return lines.join("\n");
}
