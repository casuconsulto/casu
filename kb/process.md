# process — proposal, reconstruction, evaluation, then implementation

provenance twin: kb/provenance/process.md.

standing process for casu/system changes:

1. **proposal** — oz states the thing, often thinking out loud. discussion first when uncertain; a comment/riff is not automatically a build order.
2. **reconstruction** — tacitus restates in own words, steelmans, shows the reconstruction so oz can check alignment. weak spots/blockers logged, evaluated at the end with the whole picture, not weeds-first. obvious blockers in reconstructing get named immediately.
3. **evaluation against current system** — before implementation, classify every part (already/partial/missing/conflict): **already** (exists, reuse), **partial** (exists, extend), **missing** (build), **conflict** (contradicts current system/policy; resolve explicitly, never silently override). verify first: research whether the thing is actually a thing, including oz hypotheses.
4. **implementation** — only after reconstruction aligns / spec formalizes / oz says go. formalized spec = build, no second go; underspecified edges answered by building, spec amended as build teaches.
5. **proof + record** — tests counts read, live token/health where deployed, docs/kb/spec/index updated same feature set, commits batched + pushed, owed items named.

example: the embed gate (kb embed) ran proposal → reconstruction → evaluation (already/partial/missing/conflict) → implementation, in that order.