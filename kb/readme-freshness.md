# readme freshness

provenance: oz, main chat 2026-12-21 01:12 cst — flag readme not updated within an interval (30d proposed), override recorded with date/reason, reflag after the interval. interval and reflag shape are oz's; nag-not-prod-block is tacitus's call, oz can override.

- doctor flag `readme-stale` when README.md/readme.md at the project root was last updated more than 30 days ago. age shown as whole percent of interval (150% = 45d). no readme at all stays `missing-docs`, not double-flagged.
- "updated" = last git commit touching the readme. uncommitted readme edit counts by mtime, labeled. non-git source dir falls back to mtime, labeled. checkout mtime never counts in a git repo.
- override: `casu readme override <project> --reason "..."` records date + reason + who in `snapshots/readme-overrides.json` (history preserved) and appends an audit record. suppresses the flag for 30 days from the recorded date, then reflags naming the expired override and its reason. commit the overrides file with the feature set that records it.
- `casu readme` sweep: checked/fresh/stale/overridden/missing with whole percentages + stale list. `casu readme overrides` lists records.
- doctor result carries `readme_freshness` summary (deduped by source_dir, whole percentages) and ledger entries carry `percent` share. panel doctor + problems sections show the summary; problems rank `readme-stale` as doctor debt with fix workpath update-or-override.
- gate: nag only, no prod block. docs missing/stale prod rules in kb docs-tests are unchanged.
