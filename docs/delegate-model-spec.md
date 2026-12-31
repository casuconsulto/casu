# delegate model spec v1 (first slice)

status: cloudzy first slice live 2026-12-21, oz go 04:14 cst ("ok let's try");
ec2 second delegate + hourly ingest both live same day (oz go).
provenance: delegate direction is oz's (casu delegates kb, 2026-12-19);
schema/slice shape below is tacitus framing under that go. mcp exposure is
discussion only in this slice, not built.

## model

- a delegate is a small agent on a host casu does not fully control from
  the vm (cloudzy first, ec2 second, same shape/config-only). it observes its own host and reports; it does
  not take orders in v1. read-only observation, no execution surface.
- casu core (vm) owns desired state (deploy-budget registry), ingest,
  verification, and doctor judgment. core/adapter boundary: delegate is
  an adapter translating host facts into the report schema; no host
  shapes leak into core, a second host is a new delegate config only.
- trust is earned per report, not per delegate: every report is signed,
  timestamped, evidence-hashed, and spot-checked independently from the
  vm. a delegate claim never becomes doctor truth unverified.

## report schema v1

envelope: `{schema:"casu.delegate.report", version:1, delegate_id, host,
generated_at, desired_hash, sections:[...], redaction:{...},
signature:{alg:"ed25519", key_id, value}}`

- typed sections, each `{type, collected_at, data, evidence_hash}` where
  evidence_hash = sha256 of canonical json of data. v1 types:
  - `disk.v1`: mount, total/used/free bytes, free percent (whole %).
  - `services.v1`: running/failed unit names + counts.
  - `applied_registry.v1`: per desired entry: id
    (`project/component@environment`, registry v2 2026-12-31),
    project/component/environment, dir exists, deploy-token hash
    (hash only, never the token), unit + active state, host, mode.
    plus extra running units not in desired.
- signature: ed25519 over canonical json of the unsigned envelope.
  private key generated on the delegate host, never leaves it (0600);
  public key pinned in casu repo (`snapshots/delegate-keys.json`) with
  fingerprint key_id. key rotation = new pin commit + old key named
  retired; reports signed by unpinned keys are rejected, not flagged.
- desired_hash: sha256 of the desired manifest the delegate checked
  against, so core can tell "applied diverges" from "delegate checked
  against stale desired".
- redaction: recursive strip of secret-shaped keys (token/secret/
  password/key/env/credential, except *_hash and public_key) and
  bearer-shaped values, applied before signing; redaction block records
  policy version + fields removed count. names/hosts/units are not
  secret; values of env files are never read by the delegate.

## desired state

core derives desired manifest (`casu.delegate.desired` v2) from
registry v2 for the delegate's host: one entry per
component-environment whose placement.host is that host
(placement independent of environment; generic previews are
ec2 shared-services tenants, no component-environment is placed
on cloudzy). each entry: id `project/component@environment`,
project, component, environment, unit (socket unit for
socket-activated tenants), remote_dir, host, mode, tenancy,
pool, spot_urls. on-demand tenants resting idle-evicted
(absent dir / inactive non-socket unit) are informational
(`delegate-on-demand-resting`), not divergence; an inactive
socket unit is divergence. manifest is pushed to the delegate
over ssh by core; delegate never reads the registry itself.

## ingest + doctor (vm)

- ingest fetches the latest report over ssh (no public write/read
  surface in v1), verifies signature against pinned key, stores under
  `~/.cache/casu/delegate/<id>/` (latest + history), then doctors it.
- doctor flags, desired-vs-applied:
  - `delegate-no-report`: no report ever ingested / fetch failed.
  - `delegate-stale`: generated_at older than 2x report interval (1h).
  - `delegate-bad-signature`: verify failure (report rejected).
  - `delegate-desired-stale`: desired_hash != current desired hash.
  - `delegate-divergence`: desired entry dir missing, unit inactive,
    or token hash absent where a deploy token is expected.
  - `delegate-extra`: running units / preview dirs not in desired
    (informational count, named).
  - `delegate-disk-low`: free percent under floor (15%).
  - `delegate-spot-mismatch`: independent spot check disagrees.
- percentages whole, never decimals (oz 2026-12-20).

## independent spot checks

core re-measures a sample without trusting the report: ssh df +
systemctl is-active for sampled units, https status for sampled preview
hosts. disk free within tolerance (drift over time), unit states exact,
https reachable. mismatch is a flag on the delegate, not silent
correction of the report.

## operation

- delegate runs hourly via systemd timer on each host (cloudzy
  /srv/projects/casu-delegate, ec2 /home/ubuntu/casu-delegate), writes
  report.json atomically beside itself. core ingest pushes current
  desired + delegate re-observes before fetch (--no-refresh fetches the
  standing report), wired hourly for both hosts into
  casu-maintenance-hourly step 5 (2026-12-21).
- preview gates: no canonical flip, no dns, no public endpoint in v1.
  a public/panel surface for delegate status is a later slice behind
  preview + auth gates like the rest of infra.
- mcp: discussion only. candidate shape: read-only delegate status tool
  on casu-mcp once doctor flags are proven; no build in this slice.

## open questions

- vm self-delegate for symmetry? (ec2 second done 2026-12-21)
- report retention/history depth in cache vs git snapshots.
- desired push cadence: hourly with ingest (done); registry-change hook later if lag bites.
- whether divergence flags join main doctor ledger or stay delegate verb
  until noise level is known. v1: delegate verb, ledger join later.
