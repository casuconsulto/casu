# decisions

canonical current rulings, one current record per subject.
superseded versions rotate verbatim to a provenance archive;
ordinary query reads current only (resolved-state), superseded
collapsed to count + drill-down pointer. spec:
window-rotation-embedding-archive (specs repo), decisions
database section.

## verb

`casu decisions check|write|supersede|query|provenance|candidates|promote|reject|miss|misses|taxonomy|backfill|mine|render|doctor [--json]`

- check first, always: `casu decisions check <subject> --taxonomy <path>`
  reports exact subject, near matches, taxonomy validity.
- write: `--taxonomy --statement --by --source --ratified`.
  only ratified rulings enter current; unratified, ambiguous
  subject, foreign-instance, and out-of-scope writes queue as
  candidates. write over an existing subject refuses; use
  supersede.
- supersede rotates the old version verbatim to the archive
  with validity span; current updates in place, links both ways.
- query: `--taxonomy|--scope|--task-type|--subject|--text`,
  `--history` for the chain, `--as-of <iso>` for past state.
  no-decision answers name unmined surfaces: unknown, not empty.
- provenance `<subject>`: full chain with validity spans.
- candidates / promote `<id> --by` / reject `<id>`: adjudication
  queue; promote of an existing subject supersedes.
- miss `<subject> --class not-stored|not-surfaced|not-followed`:
  every oz reminder is a miss datum, logged same turn by the
  agent being reminded. misses shows counts.
- taxonomy list|add `<path> --class principle|procedural`:
  controlled versioned vocabulary with aliases; additions logged.
- backfill: conventions registry + AGENTS.md/SOUL.md core
  (slice one). idempotent; drift queues candidates.
- mine (oz, 2026-12-31): deterministic extractor over kb/*.md
  + MEMORY.md + memory/topics/*.md, explicit ruling markers
  only, proposals/open calls excluded by marker. candidate
  queue only, nothing promoted without adjudication.
  recovery/health/other-people material excluded entirely
  (public repo): private sections/files skipped whole,
  keyword classifier on the rest, counted by class without
  content. dedupe vs current/queued; ambiguous overlap queues
  labeled. surfaces kb/memory marked mined, so no-decision
  answers stop naming them unmined. daily memory files not
  mined (same extractor, later if wanted).
- render: decisions/rendered.md, generated-from marker + hash;
  hand-edit is drift.
- doctor: duplicates, taxonomy, provenance thinness, surfaces.
- review `--cadence daily|weekly|monthly` (oz, 2026-12-31,
  like wiki candidates): read-only batch, never
  promotes/supersedes/retires. daily: candidate queue, drift
  vs backfill sources, contradictions, low-confidence links,
  miss counts. weekly adds staleness (90d default,
  `--stale-days`) + dead scope. monthly adds taxonomy audit,
  backfill coverage, miss trend (30d vs prior 30d),
  supersession chain sanity. zero items prints explicit zero
  line with counts checked, never silence.
- reject/defer record exclusions in store keyed by review item
  key; excluded items do not resurface in later batches or
  backfill re-runs. defer defaults 7d (`--days n`), reject is
  permanent; expired defers resurface.

## store + authority

store `decisions/store.json` in repo, atomic write;
`CASU_DECISIONS_STORE` overrides (tests). record: id, subject
key, taxonomy path, class (principle/procedural), scope,
current-only statement, decided-by, decided-at, source pointer,
rationale pointer, status, instance, version, supersedes links.

write authority scoped + instance-sovereign: oz/tacitus
sovereign in this instance; delegates/other muses write within
their scope (`--principal-scope`) and supersede within it;
cross-instance decisions arrive as candidates, never silently
current. consumption: AGENTS.md/SOUL.md carry pointer +
irreducible core; rulings pulled situationally by
scope/taxonomy/task-type, deterministic first.

provenance: kb/provenance/decisions.md

## canonical store, summary

this entry summarizes the store; it never restates
rulings as a second source of truth — query the store
(`casu decisions query|check`) for what is canonical.
AGENTS.md/SOUL.md keep a small bootstrap core plus
pointer; workflow rulings are queried, not rendered in.
check before ruling; insert ratified rulings with
taxonomy/scope/provenance; supersede by rotating the old
record to the queryable archive. candidate-vs-ruling
gate: unratified or ambiguous material queues as
candidates, nothing auto-promotes, adjudication is oz's.
review cadence daily/weekly/monthly, read-only, explicit
zero lines. entries in kb/wiki link the canonical
decision id where one exists.
