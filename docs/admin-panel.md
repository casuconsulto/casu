# casu admin panel v1

form: bun/js panel render in src/panel.js (local read/audit server + snapshot build), hosted by scripts/preview-server.py per environment. expandable sections, text/shape flag labels not color alone, project filter client-side, auth section passcode/passkey controls.

function: public read/audit status, doctor debt, projects, workpaths, kb, audit, git/discord flags, environments/gates, problems/advisory, live hosts. hosted endpoints `/`, `/api/panel.json`, `/healthz` public; `/api/auth` + `/api/auth/passkey` session mint; `/api/private.json` + `/api/actions` session-gated 401 unauth.

rationale: oz needs web representation without separate authority. panel is view over casu state/gates/audit, cli/core remains truth. auth gates private/actions before canonical; executable actions only after auth proven on oz device.

use: `bun run panel`, default http://127.0.0.1:4317/. preview: https://infra.preview.casuconsulto.click/ via deploy-budget registry manifest preview_service, bun-built shell/snapshot (`scripts/build-panel-preview.js`) served by dynamic `scripts/preview-server.py` cloudzy:8095, under-development pill, token-verified driver deploy. registry/doctor/kb/audit are build snapshot labeled snapshot_generated_at; server structure/process/store/log/host/unit data is fetched live at request time (5s cache) from both hosts source-labeled — ec2 api.casuconsulto.click/casu/{status,structure,processes,stores,logs,units}.json + cloudzy counterpart casu-host.preview.casuconsulto.click/{...}.json (stage4) — injected into html, merged into /api/panel.json with live_server_fetched_at/data_sources/server_cloudzy, summarized in /healthz (cloudzy block). hosts/migration section renders registry hosting counts, waves, guardrails, trigger verdict from build snapshot migration plan. fallback build bundle is labeled unavailable/stale, never placeholder-as-live. auth stage5: passcode hash + session secret via manifest env_files, passkey rp casuconsulto.click dashboard pattern, synthetic-authenticator tested + preview live gate proof; oz login/enrollment device proof owed. canonical infra.casuconsulto.click service spec ready (8098), switch preview; flip only `casu canonical` flip_ready.

server casu: panel preview fetches all server casu endpoints live per request; build bundle fallback only. oz 2026-12-19 panel good but live information not placeholder snapshot.

property name infra (oz 2026-12-19): preview infra.preview.casuconsulto.click, canonical infra.casuconsulto.click reserved, casu.preview alias/redirect during transition.
