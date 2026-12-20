# process — proposal, reconstruction, evaluation, then implementation

provenance: oz confirmed 2026-12-19 (casu discussion format 02:35-02:55 cst; standing process restated 18:39 cst).

standing process for casu/system changes:

1. **proposal** — oz states the thing, often thinking out loud. discussion first when uncertain; a comment/riff is not automatically a build order.
2. **reconstruction** — tacitus restates in own words, steelmans, shows the reconstruction so oz can check alignment. weak spots/blockers logged, evaluated at the end with the whole picture, not weeds-first. obvious blockers in reconstructing get named immediately.
3. **evaluation against current system** — before implementation, classify every part (already/partial/missing/conflict): **already** (exists, reuse), **partial** (exists, extend), **missing** (build), **conflict** (contradicts current system/policy; resolve explicitly, never silently override). verify first: research whether the thing is actually a thing, including oz hypotheses.
4. **implementation** — only after reconstruction aligns / spec formalizes / oz says go. formalized spec = build, no second go; underspecified edges answered by building, spec amended as build teaches.
5. **proof + record** — tests counts read, live token/health where deployed, docs/kb/spec/index updated same feature set, commits batched + pushed, owed items named.

example, embed gate (oz 2026-12-19 18:37 cst): proposal og/embed info in deployment, flag/block prod. reconstruction: identity declared in scaffold/manifest, template generates metadata, doctor/deploy validates rendered. evaluation: already doctor flags + deploy env gates + example templates + panel render; partial panel had title only, examples no embed metadata, hosted server served only `/`; missing embed module/identity declaration/assets/rendered verification; conflict registry manifest schema refuses unknown keys (declaration lives in source casu.json/package casu.embed, not registry), service type is conditional (infra panel declared web explicitly), rendered preview-dist can be stale until build (doctor flags stale rendered truth). implementation followed that evaluation. kb: embed.
