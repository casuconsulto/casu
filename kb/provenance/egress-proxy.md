# egress proxy — provenance

- 2026-12-30 build brief: deny-default policy store, wildcard patterns, expiry, pending queue context, web queue/whitelist/revoke/batch, casu verb, registry, prod-direct token verify; seed grant oz tap only surface, read as no seed grants + web-tap-only grant creation (inference flagged at report).
- 2026-12-31 oz: tailscale approval prompts in muse have no allow-all, route tailnet queries through egress proxy (same tailnet); egress port-agnostic, facilitate any egress, approve once for the egress surface; expiry never an option, always allow means always not 30 days.
- 2026-12-31 oz: grants should capture ports too; whitelist host with wildcards and ports/port ranges per host, proxy decides by host+port match. implemented: grant ports list (absent=all), pending port capture prefilled clearable, ui ports fields, health grant_ports.
