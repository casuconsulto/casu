# admin panel

casu admin panel v1 is read/audit web representation interfacing casu core. oz interaction surface, muse-dashboard-for-casu shape. v2 actions only after v1 proven.

shows status, doctor debt ledger/flags, projects type/tier, workpaths, kb topics, audit log, git/discord enrollment flags, environments/gates summary. data from casu library functions, not duplicated stale logic.

run: `bun run panel` or `bun run src/casu.js panel`. local/vm primary, CASU_PANEL_HOST/CASU_PANEL_PORT override. endpoints `/`, `/api/panel.json`, `/healthz`. GET/HEAD only, no forms/actions/deploy/canonical/dns/secrets.

preview host infra.preview.casuconsulto.click, registry manifest preview_service, live server casu data fetched at request time + labeled registry/doctor build snapshot, under-dev pill. canonical infra.casuconsulto.click reserved switch preview flip oz. auth/passkey/passcode owed before canonical/external beyond public preview.
