# casu admin panel v1

form: bun/js http server in src/panel.js, rendering casu core data. expandable sections, text/shape flag labels not color alone, project filter client-side only.

function: read/audit status, doctor debt, projects, workpaths, kb, audit, git/discord flags, environments/gates. endpoints `/`, `/api/panel.json`, `/healthz`; GET/HEAD only, 405 otherwise.

rationale: oz needs web representation without separate authority. panel is view over casu state/gates/audit, cli/core remains truth. actions v2 after v1 proven.

use: `bun run panel`, default http://127.0.0.1:4317/. preview: https://casu.preview.casuconsulto.click/ via deploy-budget registry manifest preview_service, bun-built static snapshot (`scripts/build-panel-preview.js`) served by `scripts/preview-server.py` cloudzy:8095, under-development pill, token-verified driver deploy. snapshot generated_at in page/api; redeploy refreshes. auth passkey/passcode owed before canonical/external beyond public preview; no secrets/actions. canonical casu.casuconsulto.click reserved, switch preview, flip oz call.

server casu: panel preview build fetches https://api.casuconsulto.click/casu/status.json when available, embeds summary, fallback snapshot note. live panel wiring v2.
