# markus mirror

provenance twin: kb/provenance/markus-mirror.md.

live: https://markus.casuconsulto.click/ (page = ssr ingest bundle;
`/api/respond` caddy-handled to `markus-mirror-api` service on cloudzy,
port 8130; dev 8128 `markus.dev`, preview 8129). source
`taskitus/markus-mirror`, registry entry `markus-mirror` in
deploy-budget. deploys via driver dev/preview/service channels.

provider preference: harness child-lane entry
`nvidia-ultra` first (25s timeout), negotiated gemini fallback,
`GEMINI_MODEL` pin wins over both. served provider/model in
`X-Markus-Served` header. ultra latency observed live 2.3-12.5s vs
gemini 3-5s; reply arrives whole (non-streaming harness call).

canonical `/api/respond` is caddy-handled to the api service; the canonical fallback stays wrapped in `handle {}` because bare `rewrite *` runs before handle matching, and driver `apply_caddy` handle search is scoped to the site block (preview/canonical same-path handles must not rewire each other).

rollback: `GEMINI_MODEL` pin in service env (skips harness), or driver
redeploy of previous commit.
