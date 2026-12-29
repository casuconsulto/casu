# casu-shell dogfood

oz, 2026-12-29: casu-shell is the login shell; dogfood it, keep
notes as friction is noticed, build it up over time.

## discipline

- log in the moment: `friction <note>` builtin in casu-shell
  appends a timestamped entry to `~/workspace/casu-shell/DOGFOOD.md`
  with last-command context (command, class, exit, cwd, doctor, tx).
  one line; context carries the rest. wins too (`friction win: ...`).
- friction = anything worse than bash/zsh for that command: wrong
  output, missing posix behavior, slow, noisy, surprising refusal,
  enrichment wrong/absent, workaround needed.
- weekly review: open entries older than 7 days are review-due;
  casu doctor reports `friction-review-due` (informational, never
  debt) and the infra dashboard friction card shows open/total +
  review-due counts. review = triage, fix or file, flip status
  `[open]` -> `[fixed date]` / `[wontfix date]`, outcome line under
  the entry. entries never deleted.
- reads: `friction list|count|review` in-shell (structured objects),
  `casu friction list [--limit n]|count|review` from casu.
  log path overrides: `CASU_SHELL_DOGFOOD` (shell), `CASU_DOGFOOD_PATH`
  (casu).

## surfaces

- writer: casu-shell `friction.go` builtin, last-command tracked in
  executor (friction itself never becomes last command).
- reader: casu `src/friction.js` (`parseFriction`, `frictionSummary`,
  `frictionDebt`, `frictionCmd`), doctor `friction` field, dashboard
  friction card.
