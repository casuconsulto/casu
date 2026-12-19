# decision model

provenance: oz 2026-12-19 17:16-17:22 cst — q system not in use (antigravity gone, revive maybe, not planned); workflow restructured here; portable workflow operating anywhere regardless of environment is the whole point. stage3 oz approved order 17:29 cst.

form: pure rules + scores in `src/problems.js` (`decide()`, `DECISION_RULES` exported data, rules version casu-decision-v1). rules/scores/state/kb travel; adapters per environment feed inputs; no dependency on muse, antigravity, or q. same input, same output, anywhere bun/js or a port of the rules data runs.

inputs: project/kind, type, tier, env (dev/preview/prod, flipped flag), live (failing/health), debt (kind/age/deadline/blockers), delegate (available/class), resource class, authority (actor/oz approval/promotion/boundary), rollback (declared/autonomous), history (attempts/last outcome/recurring).

outputs: action fix/defer/escalate, route vm-local/delegate/server/oz, environment, authority (mode/notice/confirm/milestones), score + breakdown + ranking band, fix workpath, proof list, hard gates each named blocked or clear with reason, provenance (rules version, inputs hash, sources), audit record shape.

hard gates, always evaluated: boundary (secrets values/canonical flip/dns/destructive never advisory-autonomous, escalate oz); dev->preview requires recorded oz approval; preview->prod requires clean zero blockers; heavy/delegate-backed never routes ec2 by accident (delegate/vm or defer); prod-facing live action requires declared rollback; flipped preview is prod-facing for notice/confirmation.

scores: ranking bands live failure > prod/external debt > preview deadline > dev nag (400/300/200/100), in-band kind/tier/deadline/history capped below 100. recurring failure (3+ attempts, last failed) escalates; archived dev nag defers; heavy with no delegate defers.

use: `casu decide --kind missing-docs --env preview`, `casu decide '<json input>'`, flags for live/flipped/promotion/approved/blockers/resource/rollback/history. audit append per decision.
