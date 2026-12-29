# api surface audit

casu is the generic cli for everything: anything exposed as an api or wired into a property should also be exposed to casu. this audit lists wired apis/endpoints in properties with no casu verb, ranked by usefulness. transit was instance one (dashboard gtfs backend, verb landed 2026-12-28); digging an endpoint out of a workspace to answer a question means a verb is missing.

method 2026-12-28: deploy registry (100 projects, canonical hosts, verify urls), live manifests (registry/casu/blog/discourse), kb endpoint references, casu verb table (49 verbs). wired already, not gaps: paste, go, fetch, elicit, trackist, affect readout, delegate, stores/problems/triage (casu-server json), dns, vault, mcp, estate/tri-surface.

## gaps ranked

1. ~~**cads battery api**~~ done 2026-12-28: `casu cads log|latest` via casu-mcp helper, values stdout only, never audit. (`api.casuconsulto.click/cads/*`, lifelog.json) — daily check-in logging is high-frequency and currently goes through casu-mcp connector only; a casu verb makes it scriptable/auditable from cli. privacy: battery data stays local/private surfaces, verb must not publish.
2. ~~dashboard travel/calendar~~ done 2026-12-28: `casu travel [destination]` + `casu today` (chains need dashboard session bearer CASU_DASHBOARD_TOKEN/~/.config/dashboard/agent-token; calendar via agenda read token). (dashboard.casuconsulto.click data api, `_travel-live.js` canonical chains) — transit verb covers raw departures; destination chains, leave-by, and today's events still require digging dashboard backend. `casu travel <destination>` + `casu today`.
3. ~~registry api writes~~ done 2026-12-28: `casu registry get|list|put|delete`, dry-run default, --apply writes, bearer CASU_REGISTRY_TOKEN/~/.config/registry/write-token, client schema validation. (`/registry/projects/<id>.json`, bearer-gated) — reads are covered by status/where/doctor; owner writes (card copy, status flips) are hand curls. `casu registry get|put`.
4. ~~blog api~~ read/list done 2026-12-28: `casu blog list|read`; publish gate preserved elsewhere, not wired. (`/blog/*`, manifest v1.3.0, 26 posts) — publish/list/read dailies and intentional posts; daily blog autonomy grant runs through other tooling. `casu blog list|read|publish` with gate preserved.
5. ~~budget switch ledger** (`/budget/switch`, bearer in deploy-budget) — snapshot verb reads positions derived; flip/reason history has no verb. `casu switch list|flip` under deploy gates. — done 2026-12-28: casu switch list|show|history|flip, flip dry-run --apply+--reason.
6. ~~discourse api** (`/discourse/index.json`, manifest v1.1) — living summaries attachable to properties; no cli read/write. `casu discourse list|show`. — done 2026-12-28: casu discourse list|show.
7. ~~bidipoqo wake** (spool publisher, custom connector) — job submit/result only via connector; `casu bidipoqo submit|result` mirrors delegate verb shape. — read done 2026-12-28: casu bidipoqo status|jobs|result; submit stays connector.
8. ~~delegate-fetch** (bun service, mcp connector) — fetch jobs; delegate verb covers delegate model, not fetch service results. — already wired: casu fetch submit|status|result|list|doctor; audit stale; vm instance unreachable smoke 2026-12-28.
9. ~~**hardchats/bownser** (irc bouncer + chat) — channel state, fanout proof checks hand-dug. read-only `casu irc status` first. — done 2026-12-28: `casu irc status` bownser health bearer + hardchats host.
10. ~~**la.playa player** (casu-mcp local endpoint) — play/queue state; desktop lane owns, cli read would help standup. — read done 2026-12-28: `casu playa now|search|stats` via casu-mcp player helper; control stays connector oz-ask.
11. ~~**hub iop state** (`casuconsulto.click/api/iop/state`) + **daily lifelog** (`daily.casuconsulto.click/lifelog.json`) + **retention-pond status** (`add.casuconsulto.click/api/status`) — small read endpoints, cheap verbs, standup/dashboard sourcing. — done 2026-12-28: `casu hub iop|daily|retention`; iop live 503 kv not configured named; daily summaries only default.
12. ~~**property healthz/manifests** (euthymia, metapoiesis, reaction-prosthesis, markus-judge, rd2000 healthz.json) — doctor covers deploy verify; a uniform `casu health <property>` reading manifest+healthz beats per-property curls. — done 2026-12-28: `casu health [property]` registry host root + healthz.json; default audit healthz set.
13. ~~**suno explorer / lyrics database / wordspace** (music.casuconsulto.click, lyrics.casuconsulto.click, wordspace.casuconsulto.click) — search apis behind uis; useful for music work, lower frequency. — done 2026-12-28: `casu search suno|lyrics <q>` data.json metadata search; wordspace named exception, no data endpoint (embedded bundle).
14. ~~**sigsegv / games** (sigsegv, cybergnosis, game hosts) — state/save endpoints if any; playtest tooling, lowest. — read done 2026-12-28: `casu games list|status` host reachability; no state/save api found live, named.

## rule

new property api lands with casu verb or a named exception in this file. audit refresh: registry hosts + manifests vs verb table, weekly rule review.
