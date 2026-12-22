# readme lint

provenance: oz, 2026-12-21 23:09 cst — newcomer readme pass over every casuconsulto org repo, plus a doctor lint so the shape holds after the pass. rules below are the brief's; nag-not-prod-block and heuristic-warn grading are tacitus's call, oz can override.

goal: every README is a normal github readme for a reader with zero context — what it is, what it does, how it works, structure, how to run it, status only if genuinely useful and timelessly phrased.

doctor flags (src/readme-lint.js, heuristic warn, nag only, no prod block):

- `readme-dated-narration`: dated incident/ruling narration in prose — ISO dates, month-day dates, "tonight/last night/yesterday", ruling attribution ("oz approved...", "(oz, ...)"). valuable history/rationale moves to `docs/history.md` in the same repo, linked from the README as history/design notes; knowledge is relocated, never deleted. trivial dated status lines can just go.
- `readme-local-path`: `~/workspace/...` or `/home/<user>/...` paths given as instructions, in prose or code blocks. repo-relative paths only — a fresh clone must have what the README names.
- `readme-undefined-jargon`: estate terms used without a plain-words gloss anywhere in the README: casu, casuconsulto, registry, canonical, preview, prod, cloudzy, ec2, workpath, deploy-budget, kb, estate, oz, tacitus, la.* modules. a gloss is a parenthetical/dash/colon definition, an appositive, a glossary-section entry, or a same-sentence plain-words hint at first use ("cloudzy, one of the servers"). heuristic: it can miss a real gloss and accept a weak one, so the flag names each term with line and a suggested gloss for a human/agent to judge. the project's own name is exempt (it is the subject).
- `readme-status-before-subject`: the README opens with current status — a status heading, or an intro paragraph leading with live/deployed/stage/build/preview/prod/... — before saying what the project is. subject first; status later, timeless.

mechanics:

- prose rules skip fenced code and inline code (commands are not narration); local-path checks code too, because path instructions live there. no README at all stays `missing-docs`, not double-flagged.
- doctor result carries `readme_lint` summary (deduped by source_dir, whole percentages, by-rule counts); panel doctor + problems sections show it; problems rank lint kinds as doctor debt with fix workpaths. `casu readme` sweep shows freshness and lint together. opt out per call with `readmeLint: false` (tests/fixtures).
- fix loop is `casu workpath readme-lint`: rewrite, relocate history, fresh-eyes re-read with zero context until clean, doctor re-run.
- freshness is the sibling check (kb readme-freshness): stale is about age, lint is about shape. both nag; neither blocks prod.
