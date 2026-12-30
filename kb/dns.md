# dns

provenance twin: kb/provenance/dns.md.

provider-agnostic core, porkbun as extension/adapter — no porkbun shapes in core, second provider = new adapter only. same boundary as 343 router/provider adapters. casu holds the credential pair server-side.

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

doctor: expected records derived from registry (canonical hosts + known infra, snapshots deriveDns, wildcards excluded) vs provider zone truth + cloudflare DoH resolution. no credentials = provider check fails by name, resolver-only, never silently ok. expected A is also satisfied by a same-name CNAME whose chain resolves to the same ip (zone-record chain, loop-safe; external `ec2-<ip-dashes>.compute…amazonaws.com` target parses its ip) — report row present with actual = cname target(s) + resolved ip, consumed CNAME excluded from extra; chain resolving elsewhere = conflict, loop/unknown-external = missing with target shown. doctor and panel report share this (`cnameChain` in `src/dns.js`).

driver deploy hook: before token/health verification, run `casu dns ensure-host <host> --target <box-ip> --apply`; conflict exit nonzero stops deploy with named detail instead of blocking on NXDOMAIN later. library form: `ensureHost(provider, host, target)` from `src/dns.js`.

## credentials (env contract)

names only, values server-side, never repo/logs/chat:

- `PORKBUN_API_KEY` (pk1_) + `PORKBUN_SECRET_API_KEY` (sk1_) pair, pk/sk headers. secret shown once at creation, both fields needed — a pk-only fill does not authenticate. new key + both fields still needed.
- read from process env or env file `CASU_DNS_ENV_FILE` (default `~/.config/casu/dns.env`), file chmod 600.
- either missing = provider null; doctor/list name the missing half.

provisioning (parent/oz step, not done by module): porkbun account → API Access → create key scoped to dns management (not purchases), limit to casuconsulto.click if offered; domain management → casuconsulto.click → enable API Access for the domain; install both values into the server env file above chmod 600 (via vault pair request; copy pk1_ and sk1_ at creation, secret shows once); verify `casu dns list` returns zone records and `casu dns doctor` provider-list passes.

## residuals

- zone truth via api once provisioned closes snapshots g3 residual (kb snapshots); until then dns.json stays derived+observed.
- no dnssec/registrar operations; records only.
- porkbun ttl floor 600: desired ttl below that clamps in adapter, core record keeps requested value, ensure ttl-drift compares zone truth.

## standing debt surfacing

lesson: built-unprovisioned = standing debt, and doctor must surface it without being asked the specific question.

- main `casu doctor` (cli + problems + panel/publish payload) names `dns-unprovisioned` until credentials exist, and DoH-checks registry canonical + dev/preview hosts: canonical NXDOMAIN = prod-blocking debt by name with exact record needed, dev/preview absence names the wildcard, resolver failure = `dns-unchecked` (unknown, never claimed ok, never claimed NXDOMAIN). bounded: A-only DoH queries, concurrency 8, 15s deadline, per-process cache — two queries/host at doctor scale throttles through vm egress into all-unchecked.
- prod deploy gate (`casu deploy <project> prod`) checks canonical dns before flip: missing record blocks with exact `name A value ttl` record; DoH down = named unchecked flag, not a blocker.
- panel read/report slice: dns tab + host-audit dns tenant, zone vs registry expected, missing/conflict by name, unprovisioned state. mutations stay cli/driver-gated (`ensure-host --apply`); no panel dns writes.
- provisioning itself (porkbun key creation + blind secret install) is parent/browser route, not module work. until then this debt stays on the ledger on purpose.

## intentional no record

a registry project may declare `dns_intentional_no_record: "<reason>"` beside `canonical_host`: the canonical host is deliberately recordless (flip-gated, private). deriveDns excludes it from expected records and lists it under `intentional_no_record` with project + reason; doctor/debt/report/snapshot never flag it NXDOMAIN or missing, and the prod gate returns `intentional-no-record` (named flag, no blocker). removing the declaration restores the expectation and the flag immediately. first declarations: noctis-remix + wanderlust.
