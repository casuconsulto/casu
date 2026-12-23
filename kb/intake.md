# intake

interview before creating a new project, inside the `casu new` flow — not a standalone tool (oz 2026-12-23). spec: `~/workspace/specs/project-intake.md`.

## flow

1. `casu intake questions` — nine questions: what, who, belongs_to, data, surface, backend, auth, mcp, lifecycle.
2. agent answers best-of-knowledge as json: `{<id>: {value, confidence: known|inferred|unknown, note?}}`. unknown/missing is never guessed — it is the oz queue.
3. `casu intake recommend --file answers.json [--elicit]` — placement + rationale + unknowns; `--elicit` creates an elicit session carrying exactly the unknowns.
4. `casu new <type> <name> --intake answers.json` — intake runs first, placement decides scaffold shape:
   - `feature` / `tenant-module` → new-property scaffold refused, parent named. build inside the parent; backend process may be separate code, public surface under the parent host.
   - `toy` → scaffold at toys tier.
   - `new-property` → scaffold as property.
   - provisional (flipping unknowns open) → real scaffold refused until answered or dry-run.
   - no `--intake` → real scaffold refused; dry-run warns.

## bias

feature-of-existing over new property. a backend needing its own process is not a boundary; data ownership and public surface are. born-visible (stub casu module + infra entry) still applies to whatever shape placement picks — it does not by itself create a property.

provenance: [provenance/intake.provenance.md](provenance/intake.provenance.md)
