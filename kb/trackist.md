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
