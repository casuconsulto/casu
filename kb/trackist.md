# trackist

provenance twin: kb/provenance/trackist.md.

`casu trackist projects|doctor` — read-only stub for the
p-<id> project backend. trackist-projects is part of
trackist, not its own canonical subdomain. public api
lives under the trackist host: `/api/projects/*` (plus
`/api/session`, `/login` for the proposals ui). preview:
trackist.preview.casuconsulto.click/api/projects/* (preview-server
proxies to the backend service on :8141); canonical caddy handle
live since the dec 23 2026 flip (service-channel deploy +
canonical frontend bundle, same-origin base).
trackist-projects.dev.casuconsulto.click stays the dev backend /
direct host (healthz there). casu verb + casu-mcp trackist tools
default to the canonical host base
(`TRACKIST_PROJECTS_API_BASE` overrides). projects lists server
projects with editor links; doctor flags missing agent token,
unreachable service, unconfigured auth by name. proposals land
via trackist mcp; accept/reject is oz-session only in the
service, never casu/mcp. spec: specs/trackist-project-backend.md.

instruments (dec 23 2026, phase 1-1d, canonical flip landed
dec 23 night on oz authorization): server projects carry instruments — live
subtractive + live drum synth, baked synth-gen engines, meta
kit/layer/split, sample entries from bake-instrument renders
(content-addressed `/api/assets/<sha256>`, server-rendered
only; user uploads phase 2 not built). template songs
(`template:true`, instantiate with derived_from; seeds acid
p-51cf9c5dc5aa26212601, phonk p-477eae54a992decb962c).
proposal patch kinds + base_version stale guard.
instrument-schema.json canonical (canonical-statics sync +
bundle); caddy `/api/templates` + `/api/assets/*` +
`/instrument-schema.json` handles live on trackist + tracker
hosts; mcp template_list/schema succeed canonical-side.
frontend bundle 17b1048da9954173 @ d4b8b7be, rollback is
previous bundle e74933fe via ingest rollback. spec:
specs/trackist-project-instruments.md.

modality+pool (dec 23 2026 late, canonical flip landed
~23:41 cst on oz authorization): bottom-sheet input
follows selected instrument (meta kit/layer/split = pads
button + labelled pad sheet, else piano); project load +
track switch select track defaultInstrument; nano wheel
scrubs edit parameter. sub-instruments live in shared
instrumentPool (stable ids, membership not ownership, no
number, hidden from main list, pool view promote/demote,
export flatten deduplicated, xrns split-map import folds).
backend d14ee14 + casu-mcp b0d6018 deployed; frontend
bundle 1e2c4cfbd552237a @ 93e8ef37 inst-3 token_verified
canonical, switch prod; rollback bundle
17b1048da9954173 @ d4b8b7be. template pool-form
re-authors pending oz accept: acid proposal #3, phonk
proposal #4. pool bake verified throwaway
p-9e5fee4c83a0ae77f998 proposal #5.

columns/groups/selection/inspector (dec 23-24 2026, canonical
flip landed dec 24 ~00:19 cst on oz authorization): hats
noise-only (toneMix 0, hp noise; authored toneMix keeps
voicing), kit typing pad-per-key + nearest-pad unmapped
audition, pad note remap steppers. note columns 1..12 per
track (per-column voice ownership, song-json `column` +
`noteColumns`), track groups (flat list, `group:true` +
`parent`, children sum into group mixer channel = post-fx
insertion point, collapse), rectangular selection
tracks×columns×lines with batch ops + one-step undo,
instrument inspector (right dock / bottom sheet,
schema-generated, meta mapping editor), editor save-back
`POST /api/projects/<id>/save` oz-session only + stale-base
409 (agent path stays proposals, no mcp save tool).
frontend bundle 75f247b6569d612f @ 7386195a sid-inst-2
token_verified canonical (sid engine retained), switch prod;
rollback bundle 1e2c4cfbd552237a @ 93e8ef37 inst-3. backend
e50ae60 + casu-mcp e9c6f81 deployed; schema tool carries
trackStructure; columns/groups create verified warning-free
(throwaway p-8d844191571e3a9289ae). owed oz: eyeball/ear,
save-back live round-trip, template proposals #3/#4, bake #2.
spec: specs/trackist-note-columns-track-groups.md.

lag fix + duplicate validator (dec 24 2026, canonical flip
landed ~00:55 cst on oz authorization): adaptive audio
schedule-ahead (0.2s growing to 0.4s after stall, decays),
player meter/viz layout reads out (transform meters, cached
parts), selection render early-out; cache lag-1. duplicate
track+column+line notes reject named at mcp validator +
backend structure check (create/proposal/save-back);
converter load warning remains for legacy songs. frontend
947ff575: service sync token verified canonical + ingest
bundle f5a08476356d @ 947ff575 token_verified, switch prod;
rollback bundle 75f247b6569d612f @ 7386195a sid-inst-2.
backend 16d88cc driver-deployed (healthz ok). casu-mcp
validator f894c64 already live (deployed 06:47 utc with
relay/passkey commits on top, verified by file hash +
duplicate create rejected named via helper + schema
trackStructure documents the reject; no redeploy). duplicate
fix proposals #6 orchestra / #7 loop pending oz accept,
with template #3/#4 and bake #2.
