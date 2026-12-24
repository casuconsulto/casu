# triage

provenance twin: kb/provenance/triage.md.

box info for diagnosis without shell. spec: specs repo
`triage-service.md`. `casu triage box|services|logs <unit>|doctor
[--host ec2|cloudzy|both] [--json]` reads existing server-casu +
host-audit surfaces (kb server, kb host-audit) — no new box service
v1. mcp: `casu_triage_box`, `casu_triage_services` on
mcp.casuconsulto.click/casu, read-only. infra viewer entry: host-audit
tenant + server-ec2/server-cloudzy sections already render this data;
no duplicate triage tenant v1.

every payload: host, source url, generated_at, age where known;
unreachable host is a named state, never fabricated rows. gaps named
in output: log tail (inventory only), per-unit restarts/since/exit
(running/failed names only), caddy error rates (not collected),
deploy-state join (registry-doctor/driver ledger not joined to units).
actions (restart/redeploy) are not v1; separate gated surface if ever.
