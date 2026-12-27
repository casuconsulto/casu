# wanderlust

provenance twin: kb/provenance/wanderlust.md.

self-hostable walking-telemetry log; template instance 1 of the
open-source-life pattern (repo + docs + managed later). spec:
specs repo wanderlust.md. repo casuconsulto/wanderlust, preview
wanderlust.preview.casuconsulto.click, canonical host reserved
wanderlust.casuconsulto.click (switch mode preview; flip is a
separate decision).

shape: python3 stdlib service + per-service sqlite. file import
(apple health export.xml, google takeout zip / semantic json /
device Timeline.json, wanderlust json) via drag-and-drop or cli;
legs/journeys derived from raw samples+segments; timeline mode
primary, health evidence preserved, conflicts visible; raw speed
always, moving speed labeled estimate. granular reporting: hourly
health buckets, day page drills to hours + every leg, patterns by
hour. export: json (re-importable), fhir Observation bundle,
healthkit-shaped. coordinates and place ids are never stored.

private instance: wanderlust-private.casuconsulto.click on ec2,
registry entry wanderlust-private (service channel, socket-activated
:8150, idle exit 10m — do not poll healthz, it resets the idle
clock). WANDERLUST_PRIVATE=1 passcode+passkey per kb/auth.md
(per-host rp = private host, enrollment session-only, fails closed
unconfigured); db + passkey store in
/home/ubuntu/wanderlust-private/data (700 dir, 600 files), outside
the staged app dir. demo off; panes/api/export/import gated;
healthz minimal, no counts. cadence: cron wanderlust-private-sync
daily ~12:30 america/chicago — hourly apple health buckets
(--days 14 --settle-hours 12, push-ssh import) + drive takeout
watch. timeline segments not yet landed: takeout for the migrated
account holds only settings + encrypted backup; fallback is phone
Timeline.json export. journey thresholds untuned until real
segments exist.

privacy boundary: public surfaces synthetic demo only
(WANDERLUST_DEMO=1, import refused server-side). real health/location
data lives in the private instance only; counts/date ranges in
reports, never values/places/coordinates. no public signup or
billing. coarse live location transitions (home/not-home/known-place,
no trail) approved as a later slice, spec-only so far.

casu surface: registry entries wanderlust (preview) +
wanderlust-private (service, auth declared passkey+passcode),
casu.json embed identity + rendered_entry, doctor item present.
debt by name: `casu wanderlust` verb + infra viewer tenant + mcp
module are not built; private data/ backup route owed; doctor
mcp-scan lists wanderlust as a candidate (advisory). build the stub
when an agent needs to query it, through the api.
