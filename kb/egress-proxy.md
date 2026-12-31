# egress proxy

provenance twin: kb/provenance/egress-proxy.md.

deny-default outbound fetch surface at api.casuconsulto.click/casu/egress/ (spec egress-proxy, javascript/bun, casu server module `src/egress-proxy.js`).

- `POST /casu/egress/fetch` client bearer (`CASU_EGRESS_TOKEN`, closed unconfigured): allowed only by unexpired grant; unmatched queues pending with context and returns 403 + pending_id + queue url; redirects re-checked per hop; private/metadata/localhost hard-denied, never queued.
- grants: pattern `[scheme://]host[:port][/path]`, exact or `*.suffix` wildcard, bare `*` refused, expiry defaults forever (`expires_at: null`, always allowed means forever), finite windows opt-in. no seed grants. grant creation only from oz's authenticated web tap (`created_by: oz-web`); cli verb `casu egress status|pending|check|request` reads/requests, never grants or revokes.
- web interface `/casu/egress/`: passcode login (`CASU_UI_PASSCODE_HASH` + `CASU_UI_SECRET`, closed 503 unconfigured), pending queue approve/deny + batch, whitelist form, grants revoke + batch, audit tail. per-host passkey owed later slice.
- store json atomic mode 600, `CASU_EGRESS_STORE` per env on box; audit capped tail in store.
- registry property `egress-proxy`; deploy driver service channel via casu-api sync set + host-router manifest paths; token verified on `/casu/egress/health`.
- limits: application fetch api, not raw CONNECT; dns rebinding residual named in spec.
- tailnet checks (2026-12-31): 100.64/10, `*.ts.net`, fd7a:115c:a1e0::/48 are grantable exact-host (wildcard tailnet refused), other private stays hard-denied. delegate-list tailnet probes + `casu egress tailnet-check <url>` route through the proxy instead of direct-from-vm approval cards; denial queues pending with suggested scheme+host+port pattern, no direct fallback. first grant is oz's web tap, forever default.
