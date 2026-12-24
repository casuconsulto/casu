# provenance: markus-mirror

twin of kb/markus-mirror.md. node body states the canon clean; this file carries origin and evidence.

## moved from kb/markus-mirror.md (2026-12-23 cleanup)

- `(oz dec 22 2026)` — provider preference

evidence: blind a/b dec 22, oz
judged ultra 8/12 vs gemini-3.1-flash-lite, threshold pre-set >=8;
verdicts `~/workspace/markus-ab-2026-12-22/verdicts-oz.json`. this
supersedes the november flash-lite-only rule.

incident dec 22: canonical `/api/respond` had been 401ing since the
page moved to the ssr bundle (rewrite sent api traffic to the budget
router; vercel function gone). flip stood up the api service + caddy
handles; canonical fallback wrapped in `handle {}` because bare
`rewrite *` runs before handle matching. driver `apply_caddy` handle
search scoped to site block same day (preview/canonical same-path
handles rewired each other).

