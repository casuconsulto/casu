# markus mirror

live: https://markus.casuconsulto.click/ (page = ssr ingest bundle;
`/api/respond` caddy-handled to `markus-mirror-api` service on cloudzy,
port 8130; dev 8128 `markus.dev`, preview 8129). source
`taskitus/markus-mirror`, registry entry `markus-mirror` in
deploy-budget. deploys via driver dev/preview/service channels.

provider preference (oz dec 22 2026): harness child-lane entry
`nvidia-ultra` first (25s timeout), negotiated gemini fallback,
`GEMINI_MODEL` pin wins over both. evidence: blind a/b dec 22, oz
judged ultra 8/12 vs gemini-3.1-flash-lite, threshold pre-set >=8;
verdicts `~/workspace/markus-ab-2026-12-22/verdicts-oz.json`. this
supersedes the november flash-lite-only rule. served provider/model in
`X-Markus-Served` header. ultra latency observed live 2.3-12.5s vs
gemini 3-5s; reply arrives whole (non-streaming harness call).

incident dec 22: canonical `/api/respond` had been 401ing since the
page moved to the ssr bundle (rewrite sent api traffic to the budget
router; vercel function gone). flip stood up the api service + caddy
handles; canonical fallback wrapped in `handle {}` because bare
`rewrite *` runs before handle matching. driver `apply_caddy` handle
search scoped to site block same day (preview/canonical same-path
handles rewired each other).

rollback: `GEMINI_MODEL` pin in service env (skips harness), or driver
redeploy of previous commit.
