/** system policy enforcement: evaluate an action against declared rules. */
import rules from "../rules.json" with { type: "json" };
/** evaluate(action) -> {decision, reason}; unknown actions deny with fix. */
export function evaluate(action) {
  const r = rules.rules.find((x) => x.action === action);
  if (!r) return { decision: "deny", reason: `unknown action ${action}; declare it in rules.json first` };
  return { decision: r.decision, reason: `policy.md rule for ${action}` };
}
