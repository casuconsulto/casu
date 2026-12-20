# admin panel

casu admin panel is read/audit web representation interfacing casu core. oz interaction surface, muse-dashboard-for-casu shape. public read/audit; private/actions gated by passcode/passkey (stage5, kb auth); no executable actions yet.

shows status, doctor debt ledger/flags, projects type/tier, workpaths, kb topics, audit log, git/discord enrollment flags, environments/gates summary. data from casu library functions, not duplicated stale logic.

run: `bun run panel` or `bun run src/casu.js panel` (local read/audit only). hosted instances (scripts/preview-server.py): `/`, `/api/panel.json`, `/healthz`, `/api/auth`, `/api/auth/passkey`, `/api/private.json` + `/api/actions` session-gated. no deploy/dns/secrets actions.

preview infra.preview + canonical infra.casuconsulto.click (live, switch prod). registry/doctor live at request time from server casu /registry-doctor.json (vm-computed publish-doctor hourly, age/stale labeled, snapshot fallback only labeled stale); host audit section per-collector run/last-run/trends (partial public, full+storage-audit login-gated advised against, kb host-audit); live server data both hosts fetched at request time.

mobile: viewport-width page, no body horizontal scroll; tables stack as labeled cards <=760px, cards shrink/stack, long identifiers wrap; contained table/pre scroll only fallback. auth state-aware controls unchanged. typography (kb visual-standards, oz 2026-12-20): headings wrap at word boundaries only, count badges nowrap/unshrinkable and stack below the title on narrow instead of splitting mid-word; overflow-wrap:anywhere only for code/table-cell identifiers.

sections collapsed by default (status/auth/search open); env/gates split environments + deploy gates + promotion/authority. global search + per-section filters, counts/no-results, clear recollapses.
