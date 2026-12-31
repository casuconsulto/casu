# egress proxy

provenance twin: kb/provenance/egress-proxy.md.

deny-default outbound fetch surface at api.casuconsulto.click/casu/egress/ (spec egress-proxy, javascript/bun, casu server module `src/egress-proxy.js`).

- `POST /casu/egress/fetch` client bearer (`CASU_EGRESS_TOKEN`, closed unconfigured): allowed only by grant; unmatched queues pending with context and returns 403 + pending_id + queue url; redirects re-checked per hop; private/metadata/localhost hard-denied, never queued.
- grants: pattern `[scheme://]host[:port][/path]`, exact or `*.suffix` wildcard, bare `*` refused, expiry is never an option (oz 2026-12-31): every grant forever, always allowed means always, revoke is the only end. no seed grants. grant creation only from oz's authenticated web tap (`created_by: oz-web`); cli verb `casu egress status|pending|check|request` reads/requests, never grants or revokes.
- web interface `/casu/egress/`: passcode login (`CASU_UI_PASSCODE_HASH` + `CASU_UI_SECRET`, closed 503 unconfigured), pending queue approve/deny + batch, whitelist form, grants revoke + batch, audit tail. per-host passkey owed later slice.
- store json atomic mode 600, `CASU_EGRESS_STORE` per env on box; audit capped tail in store.
- registry property `egress-proxy`; deploy driver service channel via casu-api sync set + host-router manifest paths; token verified on `/casu/egress/health`.
- port-agnostic tunnel (oz 2026-12-31): whitelist governs destinations, not ports/scheme/path — a grant matches by host for fetch and tunnel alike, suggested pattern is the bare host. `POST /casu/egress/tunnel/open|up|down|close` http session tunnel (bearer, denial queues pending) carries raw tcp to any granted destination:port through the host-router seam (no websocket upgrade there; wss variant exists for standalone hosts); `casu egress bridge [--port 47836]` is the loopback socks5 + http CONNECT client, so tools touch only the egress surface (one muse approval) and never per-destination hosts. tunnel needs a websocket-capable host passing its bun server in ctx; otherwise named 501 tunnel-unavailable.
- limits: dns rebinding residual named in spec.
- tailnet checks (2026-12-31): 100.64/10, `*.ts.net`, fd7a:115c:a1e0::/48 are grantable exact-host (wildcard tailnet refused), other private stays hard-denied. delegate-list tailnet probes + `casu egress tailnet-check <url>` route through the proxy instead of direct-from-vm approval cards; denial queues pending with suggested bare-host pattern, no direct fallback. first grant is oz's web tap, forever.
