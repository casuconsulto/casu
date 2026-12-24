# snapshots

provenance twin: kb/provenance/snapshots.md.

`casu snapshot` is the periodic git-side export of dns/caddy/switch state closing what can be closed from the vm; residuals stay named in the snapshot files themselves.

`casu snapshot [dns|caddy|switches|all] [--out <dir>] [--no-resolve] [--json]` (default all) writes `snapshots/` in the casu repo:

- `dns.json` (g3) — derived from deploy-budget `registry.json` canonical hosts (box from manifest service ssh_host; no service = cloudzy canonical shell/static default, labeled) + known infra/wildcard records (api→ec2, cloud/preview/`*.preview`/`*.dev`/infra→cloudzy, docs/tabula-rasa.md stage 4). preview/dev hosts listed as wildcard-covered, not records. each record: name, type_derived, target, box, provenance, plus live cloudflare-DoH `observed` annotation (wildcards probed via a synthetic label; ttl excluded, countdown noise). mismatches and unobserved names listed at top level, never hidden. **residual:** porkbun holds zone truth; until the dns module is provisioned (kb dns), txt/mx/ns/caa/srv, non-registry names, exact a-vs-cname form and ttls are non-derivable from the snapshot.
- `caddy-cloudzy.Caddyfile`, `caddy-ec2.Caddyfile` (g5) — live `/etc/caddy/Caddyfile` fetched over casu ssh (explicit key + durable known_hosts, kb ssh), `import` directives followed and appended as marked sections, secret-looking values scrubbed (basic_auth hashes, bearer/basic values, secret-named assignments, bcrypt/argon2, jwt shapes; `{env.…}` refs kept), header carries fetched date/source/redaction count. both hosts fetched before either is written: fetch failure fails loud (exit 1), writes nothing, previous snapshot keeps its old header date — never re-stamped stale. **residual:** cert/acme account+email state undocumented; certs reissue once dns + site blocks exist.
- `switches.json` (g6) — prod/preview positions only (slug/mode/updated_at; flip reason/by dropped) via deploy-budget `driver/switch.py status` → `GET api.casuconsulto.click/budget/switch`; the bearer token stays inside switch.py, casu never reads it. ledger api inaccessible = derived defaults from registry `switch_slug`s, `live:false`, residual named in file and run output — never claimed live.

write-if-changed: `generated_at`/caddy header lines are excluded from the change comparison, so a run with no real change produces no git diff; `generated_at` in a file means content last changed, `checked_at` is reported by the run only. audit record per run (parts/counts/changed/live, no values).

scheduling (cron spec, parent creates/updates the muse cron — not created by this module): hourly `casu-maintenance` cron already exists (publish-doctor + rag reindex fallback + cloudzy watch, kb cloudzy-migration); add `casu snapshot all` to that same hourly run. surface only failures (exit nonzero / part error) and real diffs; on diff, commit `snapshots/` batched (write-if-changed keeps this rare — real infra change only, no hourly discord git-feed flood). silent on unchanged success.

restore use: dns.json is the record list to recreate at porkbun (diff against live zone first — derived, not zone truth); caddy snapshots install to `/etc/caddy/Caddyfile` then service manifest redeploys re-apply snippets idempotently; switches.json is the slug→mode list to re-flip after ledger restore (docs/tabula-rasa.md stages 4–6).
