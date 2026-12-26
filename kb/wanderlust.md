# wanderlust

provenance twin: kb/provenance/wanderlust.md.

self-hostable walking-telemetry log; template instance 1 of the
open-source-life pattern (repo + docs + managed later). spec:
specs repo wanderlust.md. repo casuconsulto/wanderlust, preview
wanderlust.preview.casuconsulto.click, canonical host reserved
wanderlust.casuconsulto.click (switch mode preview; flip is a
separate decision).

shape: python3 stdlib service + per-service sqlite. file import
(apple health export.xml, google takeout semantic json, wanderlust
json) via drag-and-drop or cli; legs/journeys derived from raw
samples+segments; timeline mode primary, health evidence preserved,
conflicts visible; raw speed always, moving speed labeled estimate.
export: json (re-importable), fhir Observation bundle, healthkit-shaped.

privacy boundary: public surfaces synthetic demo only
(WANDERLUST_DEMO=1, import refused server-side). real health/location
data lives in a private self-hosted store only. no public signup,
billing, or recurring ingest in slice 1.

casu surface: registry entry (preview service, port 8148, lazy
always-on declared), casu.json embed identity + rendered_entry,
doctor item present. debt by name: `casu wanderlust` verb + infra
viewer tenant + mcp module are not built; doctor mcp-scan lists
wanderlust as a candidate (advisory). build the stub when an agent
needs to query it, through the api.
