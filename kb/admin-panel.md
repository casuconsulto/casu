# admin panel

casu admin panel is read/audit web representation interfacing casu core. oz interaction surface, muse-dashboard-for-casu shape. public read/audit; private/actions gated by passcode/passkey (stage5, kb auth); no executable actions yet.

shows status, doctor debt ledger/flags, projects type/tier, workpaths, kb topics, audit log, git/discord enrollment flags, environments/gates summary. data from casu library functions, not duplicated stale logic.

run: `bun run panel` or `bun run src/casu.js panel` (local read/audit only). hosted instances (scripts/preview-server.py): `/`, `/api/panel.json`, `/healthz`, `/api/auth`, `/api/auth/passkey`, `/api/private.json` + `/api/actions` session-gated. no deploy/dns/secrets actions.

preview host infra.preview.casuconsulto.click, registry manifest preview_service, live server casu data fetched at request time + labeled registry/doctor build snapshot (age in healthz), under-dev pill. canonical infra.casuconsulto.click service spec ready, switch preview at birth; flip only when `casu canonical` flip_ready (dns + service deploy + switch prod), oz passkey enrollment device act after.

mobile: viewport-width page, no body horizontal scroll; tables stack as labeled cards <=760px, cards shrink/stack, long identifiers wrap; contained table/pre scroll only fallback. auth state-aware controls unchanged.

sections collapsed by default (status/auth/search open); env/gates split environments + deploy gates + promotion/authority. global search + per-section filters, counts/no-results, clear recollapses.
