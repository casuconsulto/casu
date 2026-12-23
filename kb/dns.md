# dns

provenance: oz 2026-12-20 22:53 cst, after harness.casuconsulto.click had to be created through the porkbun browser ui because no api access existed and the driver deploy blocked on dns; muse connector vault declined porkbun (multi-secret pk+sk, one-secret deposit), so casu holds the pair server-side. oz correction same minute: provider-agnostic core, porkbun as extension/adapter — no porkbun shapes in core, second provider = new adapter only. same boundary as 343 router/provider adapters.

## shape

- `src/dns.js` core: record model `{id?, zone, name, type, value, ttl, priority?}` (name = label in zone, `""` apex), ensure/conflict semantics, doctor, cli logic, provider registry. core never imports adapter internals; default adapter lazy-loads.
- `src/dns-porkbun.js` adapter: porkbun api v3 (`https://api.porkbun.com/api/json/v3`, POST `dns/retrieve|create|edit|delete/{domain}[/{id}]`), pk/sk headers, `name/content/prio` field mapping, min ttl 600 clamp, per-domain api-access error hint. all porkbun shapes live here only.
- provider interface: `{name, list(zone), create(zone, record), edit(zone, id, record), delete(zone, id)}`, core records in/out. register via `registerProvider(name, factory)`; select with `CASU_DNS_PROVIDER` or `--provider`.

## cli

```
casu dns doctor [--zone Z] [--no-resolve] [--json]
casu dns list [--zone Z]
casu dns ensure --name N --type T --value V [--ttl N] [--force] [--apply]
casu dns ensure-host <host> --target <ip> [--force] [--apply]
casu dns create|edit|delete [--name N --type T --value V] [--id ID] [--apply]
```

mutations dry-run by default; `--apply` writes. ensure is idempotent (exact match = no-op, ttl drift = edit). conflict refuses: same name+type different value = named conflict, no silent overwrite; `--force` edits only when exactly one existing record, multiple = refuse even forced. delete/edit need `--id` from `casu dns list`.

doctor: expected records derived from registry (canonical hosts + known infra, snapshots deriveDns, wildcards excluded) vs provider zone truth + cloudflare DoH resolution. no credentials = provider check fails by name, resolver-only, never silently ok.

driver deploy hook: before token/health verification, run `casu dns ensure-host <host> --target <box-ip> --apply`; conflict exit nonzero stops deploy with named detail instead of blocking on NXDOMAIN later. library form: `ensureHost(provider, host, target)` from `src/dns.js`.

## credentials (env contract)

names only, values server-side, never repo/logs/chat:

- `PORKBUN_API_KEY` alone (2026-12-23: porkbun issued casu-dns as a single API key value, no secret pair; adapter sends `Authorization: Bearer`. api v3 live probe 2026-12-23: bearer dummy -> `INVALID_TOKEN`, apikey-only/pair dummy -> `INVALID_API_KEYS`, so single value is the bearer form. legacy `PORKBUN_SECRET_API_KEY` still accepted: present -> pk/sk headers.)
- read from process env or env file `CASU_DNS_ENV_FILE` (default `~/.config/casu/dns.env`), file chmod 600.
- missing `PORKBUN_API_KEY` = provider null; doctor/list name it.

provisioning (parent/oz step, not done by module): porkbun account → API Access → create key scoped to dns management (not purchases), limit to casuconsulto.click if offered; domain management → casuconsulto.click → enable API Access for the domain; install the value into the server env file above chmod 600 (via vault request casu-dns.porkbun-v2, single field); verify `casu dns list` returns zone records and `casu dns doctor` provider-list passes.

## residuals

- zone truth via api once provisioned closes snapshots g3 residual (kb snapshots); until then dns.json stays derived+observed.
- no dnssec/registrar operations; records only.
- porkbun ttl floor 600: desired ttl below that clamps in adapter, core record keeps requested value, ensure ttl-drift compares zone truth.

## standing debt surfacing (oz 2026-12-22 23:19 cst)

lesson: built-unprovisioned = standing debt, and doctor must surface it without being asked the specific question. this module shipped 2026-12-20, was never provisioned (`~/.config/casu/dns.env` absent, no porkbun key), and nothing said so until elicit canonical NXDOMAIN'd while its dev host resolved — oz: "casu should already have reported this". `casu dns doctor` knew; main doctor didn't ask.

- main `casu doctor` (cli + problems + panel/publish payload) names `dns-unprovisioned` until credentials exist, and DoH-checks registry canonical + dev/preview hosts: canonical NXDOMAIN = prod-blocking debt by name with exact record needed, dev/preview absence names the wildcard, resolver failure = `dns-unchecked` (unknown, never claimed ok, never claimed NXDOMAIN). bounded: A-only DoH queries, concurrency 8, 15s deadline, per-process cache — two queries/host at doctor scale throttled through vm egress into all-unchecked (measured 2026-12-22).
- prod deploy gate (`casu deploy <project> prod`) checks canonical dns before flip: missing record blocks with exact `name A value ttl` record; DoH down = named unchecked flag, not a blocker.
- panel read/report slice: dns tab + host-audit dns tenant, zone vs registry expected, missing/conflict by name, unprovisioned state. mutations stay cli/driver-gated (`ensure-host --apply`); no panel dns writes.
- provisioning itself (porkbun key creation + blind secret install) is parent/browser route, not module work. until then this debt stays on the ledger on purpose.
