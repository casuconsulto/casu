# spec

provenance twin: kb/provenance/spec.md.

`casu spec` captures and pulls up specifications. storage is the
specs github repo (`~/workspace/specs`, override `CASU_SPECS_DIR`),
source of truth. a spec body is specification only — title, status
line, one-line provenance pointer, sections. discourse (verbatim
messages, dictation readings, attribution, incident narrative)
lives in the provenance twin, `provenance/<slug>.provenance.md`.
the scaffold has no field for discourse; that is the point.

## verbs

- `casu spec new <slug> [--title T] [--status proposed|ratified] [--dry-run] [--commit]`
  scaffolds spec + twin, refuses overwrite, secret-scans both
  files before writing (pattern names only, never values).
  default is write-only and prints the exact git add/commit/push
  command; `--commit` commits and pushes the two files itself.
  `--dry-run` prints both files and writes nothing.
- `casu spec show <slug> [--provenance|--path]` prints the body,
  the twin, or the paths. unknown slug suggests near matches.
- `casu spec list [--status S]` slug, title, status, date
  (status-line date, else last commit, else mtime, labeled),
  twin presence.
- `casu spec search <query>` grep over bodies + twins, labeled
  grep. specs are not in the casu rag corpus yet — named gap;
  when they are indexed, search becomes rag-scoped and says so.
- `casu spec doctor` debt by name: `spec-missing-provenance-twin`,
  `spec-orphan-provenance-twin`, `spec-verbatim-quote` (heuristic:
  long oz-attributed quoted span or oz-attributed blockquote in a
  body), `spec-missing-status`, `spec-unpushed-commits`,
  `spec-dirty-tree`, `spec-dir-missing`.

main `casu doctor` carries spec debt aggregated one flag per kind
with names in the detail, same pattern as dns and harness-ledger;
`casu spec doctor` is the per-spec list. mutations and doctor runs
append audit records; reads do not.

## conventions the verb enforces

- status line first-class: `status: proposed|ratified, <date>. …`
  ratification flips the status line in its own commit so git log
  shows the decision point.
- amendments edit the body; new discourse goes to the twin.
- heuristic flags are heuristic: a long quoted example near an oz
  mention can false-positive. the flag names slug and line so a
  human judges; it never blocks a deploy.
