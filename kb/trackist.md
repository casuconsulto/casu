# trackist

provenance twin: kb/provenance/trackist.md.

`casu trackist projects|doctor` — read-only stub for the
p-<id> project backend. trackist-projects is part of
trackist, not its own canonical subdomain. public api
lives under the trackist host: `/api/projects/*` (plus
`/api/session`, `/login` for the proposals ui). preview:
trackist.preview.casuconsulto.click/api/projects/* (preview-server
proxies to the backend service on :8141); canonical caddy handle
live since the dec 23 2026 flip (service-channel deploy +
canonical frontend bundle, same-origin base).
trackist-projects.dev.casuconsulto.click stays the dev backend /
direct host (healthz there). casu verb + casu-mcp trackist tools
default to the canonical host base
(`TRACKIST_PROJECTS_API_BASE` overrides). projects lists server
projects with editor links; doctor flags missing agent token,
unreachable service, unconfigured auth by name. proposals land
via trackist mcp; accept/reject is oz-session only in the
service, never casu/mcp. spec: specs/trackist-project-backend.md.

instruments (dec 23 2026, phase 1-1d preview/dev, canonical
flip oz's call): server projects carry instruments — live
subtractive + live drum synth, baked synth-gen engines, meta
kit/layer/split, sample entries from bake-instrument renders
(content-addressed `/api/assets/<sha256>`, server-rendered
only; user uploads phase 2 not built). template songs
(`template:true`, instantiate with derived_from; seeds acid
p-51cf9c5dc5aa26212601, phonk p-477eae54a992decb962c).
proposal patch kinds + base_version stale guard.
instrument-schema.json published on preview; mcp/backend fetch
canonical-then-preview pre-flip. flip checklist: canonical
bundle + schema staging, caddy `/api/templates` +
`/api/assets/*` handles. spec:
specs/trackist-project-instruments.md.
