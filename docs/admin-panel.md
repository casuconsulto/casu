# casu admin panel v1

form: bun/js http server in src/panel.js, rendering casu core data. expandable sections, text/shape flag labels not color alone, project filter client-side only.

function: read/audit status, doctor debt, projects, workpaths, kb, audit, git/discord flags, environments/gates. endpoints `/`, `/api/panel.json`, `/healthz`; GET/HEAD only, 405 otherwise.

rationale: oz needs web representation without separate authority. panel is view over casu state/gates/audit, cli/core remains truth. actions v2 after v1 proven.

use: `bun run panel`, default http://127.0.0.1:4317/. preview deploy owed registry/host decision; no canonical invented.
