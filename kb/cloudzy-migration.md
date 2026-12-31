# cloudzy counterpart + cloudzy-to-ec2 migration

provenance: oz 2026-12-19 17:16-17:22 cst plan-now/execute-on-trigger, payment unreliable; stage4 oz approved order 17:29 cst.

counterpart: same `server/app.py` read-only inventory both hosts, source-labeled. ec2 `api.casuconsulto.click/casu/{status,structure,processes,stores,logs,units}.json` (+ `/casu-preview`), cloudzy `casu-host.preview.casuconsulto.click/{...}.json` preview property only, no canonical. GET/HEAD only; names/sizes/mtimes/rss/unit names only — env values, process args, log content, secret values never read. panel/doctor/problems carry ec2/cloudzy source labels; doctor hosting per project, problems live adapter per host (host-overloaded/memory-low/unit-failed kinds).

capacity verified live 2026-12-19 ~17:49 cst: ec2 2 core, MemTotal 931292 kB (~909MiB), MemAvailable ~279MB, disk 30.1GB/~5.8GB free, load ~0, 59 units running 0 failed. cloudzy 1 core, MemTotal 984532 kB, MemAvailable ~305MB, disk 24.9GB/~5.3GB free, load ~2.6/core, 39 units running 0 failed, /srv/preview ~1.19GB, /srv/projects ~9.66GB (ransom db 318MB x2, tcpbot art sqlite 69MB). cloudzy cpu-saturated, not dying: no immediate migration execution proven.

guardrails (ec2): mem_available >=200MB, load/core <0.7, disk free >=15%, wave added rss <=100MB, wave added disk <=1GB, one wave at a time + 24h observation, heavy/render/stems vm/delegate never ec2 by accident.

waves: 0 counterpart+inventory+reconcile unregistered structure; 1 static/generic previews (+preview-host counterpart) ec2 caddy file serving; 2 preview services within rss budget; 3 canonical services + vercel-shim tenant set (one node process, moves as set), preview counterpart + store backup/restore proof first, per-property dns/switch oz authority; 4 heavy/delegate vm/delegate, ec2 thin front. rollback per property dns/switch back to cloudzy while retained; decommission only after all waves verified + oz call.

triggers (any fires execution planning with oz; none = parked): cloudzy payment failure/suspension notice; cloudzy unreachable >1h with ec2 healthy; cloudzy degrading (failed units, disk free <10%, mem available <10%, load/core >2 sustained 24h with failures); ec2 guardrails green 7d + preview counterparts token-verified (oz go/no-go wave2+); oz says execute named wave.

decision rules `casu-migration-v1` in `src/migration.js`: static first, preview counterpart before canonical, stateful store restore proof before switch, shim set together, heavy delegate, unregistered reconcile first, dns/canonical/secrets oz-authority never advisory-autonomous. casu delegate routing/registry decides route; piece delegation implements execution.

watch (oz 2026-12-20): `casu cloudzy watch` tripwire report, levels ok/watch/near/fired, distance-to-threshold per signal: payment-failure (no billing api; signal = suspension symptoms/unreachable + oz notice, named honestly), unreachable, load sustained (audit load series fraction >2 over 24h + failed units = fired; spike alone = watch), storage (free <20% watch/<15% near/<10% fired + days-to-fired projection from audit storage series), memory (<25/15/10%), failed units. hourly maintenance cron runs watch + publish-doctor + rag reindex fallback, surfaces near/fired only. watch reports only; migration execution oz go named wave, never automatic.

use: `casu cloudzy [--no-live] [--json]`, `casu cloudzy watch [--json]`, `casu workpath cloudzy-to-ec2`, `casu explain delegates`.
## readiness inventory 2026-12-20 (oz: likely disappears at month end)

provenance: oz 2026-12-20 18:08 cst, likely not decided, date
unknown to oz. readiness only; no migration executed.

renewal evidence: gmail search all five linked accounts found one
cloudzy record, Cash App receipt 2026-12-02 11:56 cst, $5.15
($5 merchant + $0.15 international fee), pending at receipt time.
no cloudzy invoice, renewal, suspension, or account email found;
one linked account needs reauthorization and could not be searched.
**renewal date remains unknown.** if the dec 2 charge bought one
month, the next boundary would fall around 2027-01-02, but that is
inference from a single charge, not a recorded renewal date; treat
late december as the preparation deadline and confirm in the
cloudzy panel (oz account act) before relying on any date.

cloudzy-only surface, live 2026-12-20 ~18:09 cst:
- registry hosting: 23 cloudzy + 24 cloudzy-generic-preview of 69
  projects; 22 already ec2. waves: 1 static previews 24, 2 preview
  services 6 (trackist, wiki, docs, aohell, blog, infra),
  3 canonical/shim/services 14 (dashboard, projects-hub, rng,
  themes, music, daily, ransom, ransom-preview, hardchats, sigsegv,
  blog-shell, aohell-shell, tunes-shell, casu-host-cloudzy),
  4 heavy delegate 3 (player, kinesys, player-prod).
- dns snapshot: 42 of 44 derived records point cloudzy, including
  `*.preview`, `*.dev`, apex, infra, dashboard, hub, tunes, wiki,
  blog, ransom, hardchats, sigsegv, themes, music, daily, docs,
  trackist, aohell, kinesys. dns is the cutover lever and the
  rollback lever while cloudzy lives.
- caddy snapshot: cloudzy 821 lines vs ec2 226; preview vhosts,
  canonical statics, toys wildcard, deck-edge, approve, 343-prod,
  hardchats-prod roots live only in cloudzy caddy today. snapshot
  in git (`snapshots/caddy-cloudzy.Caddyfile`) is the rebuild map.
- running units cloudzy-only: aohell(+preview), blog-web(+preview),
  canonical-shell aohell/blog/tunes, casu-host, dev/preview/canonical
  infra, player-prod, preview-docs/host/player/trackist/wiki,
  ransom(+preview), toys-host, up, vercel-shim, harness.
- disk: `/srv` 11.0GB scanned; projects 9.1GB (ransom 6.1GB,
  343-harness 2.6GB, bownser 240MB, tcpbot 134MB, up 113MB),
  preview 1.1GB/41 labels, deck-edge 513MB + per-minute sync cron,
  343-prod 89MB, hardchats-prod 73MB, canonical-statics 58MB,
  player-prod 50MB. unregistered structure: preview baph/setproj/
  testproj, projects 343-harness/bownser/tcpbot/up.
- stores unknown-backup on cloudzy: aohell sqlite x2 (4KB),
  bownser archive.db 18.9MB, casu-host audit-history.jsonl, daily
  data.json, dashboard external-kv+box file, infra/music passkey
  registries (location unmanifested), preview-host state,
  projects-hub/rng/themes shim handler state, ransom db 318MB x2 +
  flags.db + blob corpus outside sync sets, tcpbot art 69MB +
  extendobot 4MB, up screenshots.db. these are the data-loss list
  if the box vanishes; code/preview dists are rebuildable from git.

ec2 absorb capacity, live same moment: 2 core load/core 0.14-0.18,
mem available 247-288MB of 909MiB, disk free 5.6GB/18.6%.
guardrails (mem>=200MB, disk>=15%, wave rss<=100MB, wave
disk<=1GB) leave roughly 1.1GB disk and 50-90MB rss of headroom
before guardrail breach. **ec2 cannot absorb cloudzy wholesale.**
static previews + small services fit in waves; ransom corpus,
343-harness, deck-edge, player/kinesys heavy work do not fit ec2
and route vm/delegate or replacement box. music-audio already
occupies 12.5GB on ec2; freeing/relocating it is the largest
single capacity lever, oz call, not assumed.

sequence if oz says go (each wave preview counterpart + token
proof before dns, rollback = dns/switch back while cloudzy lives;
after cloudzy death rollback is ec2/vm only, so counterparts must
exist before the boundary, not after):
0. now, no cutover: panel renewal-date confirmation (oz); backup
   cloudzy-only stores list above to vm/ec2 with restore proof;
   reconcile unregistered (343-harness, bownser, tcpbot, up,
   deck-edge, toys, approve) into registry or explicit drop list.
1. static/generic previews + preview-host counterpart on ec2
   caddy; token per label; dns `*.preview` flip last in wave.
2. preview services within rss budget: infra, wiki, docs, blog,
   aohell, trackist; passkey registry locations found first.
3. canonical shim set as one process + ransom/hardchats/sigsegv
   services; per-property dns, oz authority each.
4. heavy/delegate: player, kinesys, ransom corpus, 343-harness,
   deck-edge to vm/delegate or replacement box; ec2 thin front.
decommission only after all waves verified + oz call; if box dies
first, waves execute from this inventory + snapshots + registry.


egress absorb math 2026-12-20: cloudzy TX ~65GB/mo + ec2
~149GB/mo naive = ~214GB/mo, ~114GB over aws free 100GB.
compression implemented both boxes same evening; library.json
poller was ~60GB/mo raw. waves must carry encode+access-log
caddy shape to ec2 counterparts; audio delegate decision after
7d access-log attribution. detail kb/egress.

## wave 1 + infra executed 2026-12-31 (oz go 02:47 cst)

scope call: `*.preview` wildcard flip would drag wave2/3 service
previews (trackist/wiki/docs/diglet/pentest/wanderlust/casu-host)
beyond the named wave, so wave1 moved via explicit per-label A
records to ec2 (54.204.96.124, ttl600); wildcard stays cloudzy.
28 records: 23 wave1 labels + preview + infra + infra.preview +
casu.preview + infra.dev. rollback: delete explicit label records
(wildcard cloudzy resumes) / edit infra+preview back to
172.86.85.253; cloudzy units untouched and still running.
ec2: preview trees token-hash matched cloudzy per label (7 synced,
16 already same), host-router labels 37 (redline/gmp-spike added),
preview-host unit :8013, infra :8098 + preview-infra :8095
(oidc, passkey store retired, auth_configured true), caddy https
blocks + certs obtained, mem available ~266mb, 0 failed units.
registry: wave1 preview_service + preview-host/infra specs ec2;
counts ec2 68 / cloudzy 22 / generic-preview 1 (kinesys wave4) /
manual 14; wave1 empty, infra out of wave2. remaining waves 2-4 +
reconcile unchanged; cloudzy boundary inference ~2027-01-02 stands.

## wave 2 executed 2026-12-31 (oz go 03:21 cst, full migration)

scope: preview services only — trackist, markus-mirror, wiki, docs,
pentest, diglet, wanderlust (infra already wave1). exact cloudzy
trees copied to ec2 (env/data/db included, values never printed),
units recreated as ubuntu with memory caps, caddy blocks appended
(backup /etc/caddy/Caddyfile.bak-pre-wave2-20261231), token hash
matched cloudzy 7/7 + health/root 200 per label before dns.
ports: trackist 8010, docs 8011, markus 8129, wanderlust 8148 kept;
wiki 8014->8164 (archive-proxy), pentest 8146->8165
(lazy-python-host), diglet 8147->8166 (lazy-node-host). markus
static via ec2 preview-host + /api/respond+/healthz handles to 8129.
dns: 8 explicit A records to ec2 ttl600 (7 preview labels +
juice.preview lab proxy); `*.preview` wildcard stays cloudzy.
canonical dns untouched (wave3): wiki+diglet ec2 caddy blocks ready,
diglet preview+service specs both ec2 (same unit), trackist
canonical statics + markus dev/canonical api still cloudzy — those
two stay wave-2 in the classifier until wave3 canonical moves.
registry counts ec2 68->73 / cloudzy 22->17 / generic-preview 1 /
manual 14; wave-2 remaining 2 (trackist, markus-mirror canonical
halves). mem available ec2 ~248-286mb before, ~186-212mb after
(hovering the 200mb floor under parallel waves; added pss ~101mb,
MemoryHigh 16m python / 32m node so idle pages swap). rollback:
delete the 8 explicit preview records (wildcard cloudzy resumes);
cloudzy units untouched and still running.

## wave 3 executed 2026-12-31 (oz go 03:21 cst, full migration)

scope: hardchats, euthymia, sigsegv, tunes-shell, casu-host-cloudzy,
approve, rd2000-image-player, metapoiesis, reaction-prosthesis,
markus-judge, elicit, trackist-projects, casu-shell-toy + canonical
halves trackist(+tracker)/markus/wiki/docs/diglet, plus their
preview/dev hosts. exact cloudzy trees streamed to ec2 same paths
(env/db included, values never printed; stale ec2 counterparts kept
*.bak-pre-wave3). store proof before switch: sqlite online backup ->
ec2 restore, integrity ok + row counts (elicit sessions 10/items
399/responses 97, dev-elicit 6/27/14, trackist-projects projects
8/versions 8/proposals 7/assets 2), re-run final before dns; deploy
token sha256 matched cloudzy 10/10.
shape: statics caddy file_server (hardchats+api/auth->api.casu,
euthymia, rd2000, metapoiesis, reaction-prosthesis, markus-judge,
approve, sigsegv ssr proxy, trackist statics+ssr); dev statics
metapoiesis/reaction/markus-judge caddy file_server replacing python
dev-servers (zero rss); resident capped units elicit :8131
MemoryHigh 24M, dev-elicit :8127 16M, dev-trackist-projects :8141
24M (serves trackist canonical api), markus-mirror-api :8130 16M,
dev-markus :8128 16M, canonical-shell-tunes :8093 32M (shell gained
https-upstream support; origins tunes-prod.preview/tunes.preview
cloudzy until wave4 player), casu-shell-toy :8029 32M + helper 16M
(user/jail/rootfs/binary installed ec2). casu-host counterpart
retired into ec2 casu unit: casu-host.preview rewrites /casu{uri} ->
:8034, label ec2. new preview labels metapoiesis/reaction-prosthesis/
markus-judge via host-router (labels 40); elicit.preview -> elicit
unit. caddy backup /etc/caddy/Caddyfile.bak-pre-wave3-20261231,
validate+reload, certs obtained post-dns.
dns: 16 canonical A edits to ec2 (54.204.96.124 ttl600: hardchats,
euthymia, sigsegv, tunes, approve, rd2000, metapoiesis,
reaction-prosthesis, markus-judge, elicit, trackist, tracker,
markus, wiki, docs, diglet) + 17 explicit creates (8 preview, 7 dev
incl ratify.dev redirect, casu-host.preview, casu-shell.toys);
wildcards *.preview/*.dev/*.toys stay cloudzy. rollback per property:
canonical edit back to cloudzy (CNAME cloud.casuconsulto.click or A
172.86.85.253 as before), delete explicit preview/dev/toys records
(wildcard resumes), restart stopped cloudzy db units; post-flip db
writes are ec2-side, rollback needs db re-sync back. cloudzy units
otherwise untouched/running; elicit/dev-elicit/dev-trackist-projects
cloudzy units stopped post-flip against split-brain.
registry counts ec2 73->88 / cloudzy 17->2 (player, player-prod
wave4) / generic-preview 1 (kinesys) / manual 14; wave-2 and wave-3
empty. verified public https 200 (elicit 303 login) canonical+
preview+dev+toys, healthz/token/api checks; elicit.dev +
trackist-projects.dev public 502 at verify time was resolver cache
hitting stopped cloudzy units, on-box ec2 resolve 200, dns ttl600.
guardrails: ec2 mem available ~298mb before units, ~179-229mb after
(hovering/under 200mb floor under parallel load, caps holding,
added resident current ~73mb), load/core ~0.85 over 0.7 ceiling
(pre-existing parallel-wave load), disk 32gb free, 0 failed units.
flagged, not worsened by statics; watch mem before wave4 resident
adds. remaining: wave4 player/kinesys/player-prod/gigglebitch-
renderer + reconcile 13 + wildcards/cloudzy decommission oz call.

## wave 4 + reconcile executed 2026-12-31 (oz go full migration, final)

shape named: heavy work stays off ec2 resident — player api/add +
lazy-node player tenant (ec2 lazy hosts), kinesys render unit ec2
job-shaped :8002, gigglebitch-renderer ec2 socket-activated spike-pool
cap64, delegate-fetch vm. ec2 thin fronts only, capped: player-prod
:8094 MemoryHigh40M/Max80M old-space48, preview-player :8012
MemoryHigh40M/Max80M (python + ssr node worker), toys-host :8017
MemoryHigh16M/Max40M. trees exact-copied cloudzy->ec2 (env/db/token
included, values never printed), deploy-token sha256 matched cloudzy
player-prod + preview-player; stale ec2 preview/player kept
*.bak-pre-wave4. tunes shell origins flipped cloudzy https ->
ec2-local http://127.0.0.1:8094 prod / :8012 preview (unit env +
registry spec), tunes + ?env=prod 200.
kinesys: canonical caddy ssr rewrite -> 127.0.0.1:8008, preview
host-router label; kinesys + kinesys.preview dns ec2.
canonical ssr set off cloudzy (vercel-shim tenants' last cloudzy hop):
wordspace/glitch/barback/suno/plates/lyrics/recomp/ipa/orchestration/
cybergnosis/roland-rack/agent(agent-onboarding)/tacitus/ai-or-nah
ec2 caddy rewrite /ssr/<slug> -> :8008; queue retired 404 mirrored;
343/essays/game/journal ec2 blocks http://->https (certs obtained);
gmp/gmp-spike blocks -> :8151 (canonicals were dead 000 pre-wave,
root 404 now, promotion not taken); pentest canonical -> :8165.
dns: 22 canonical edits to ec2 A ttl600 (343, agent, ai-or-nah,
barback, cybergnosis, essays, game, glitch, ipa, journal, kinesys,
lyrics, orchestration, plates, queue, recomp, roland-rack, suno,
tacitus, wordspace, gmp-spike, pentest) + toys edit + 4 explicit
creates (tunes.preview, tunes-prod.preview, kinesys.preview,
suno-explorer.preview) + wildcards *.preview/*.dev/*.toys edited
ec2. only cloud.casuconsulto.click itself still points cloudzy (ssh).
zone 147 records, casu dns doctor ok=true (deriveDns defaults ec2).
caddy ec2: global on_demand_tls ask 127.0.0.1:8017 + *.toys
on_demand; *.preview/*.dev caddy wildcard blocks tried and removed
(wildcard cert needs dns-01, acme retry noise, shadowed explicit
cert obtain) — dns wildcards ec2, explicit labels carry certs,
unknown labels tls-fail (cloudzy parity). vault.dev explicit
"vault dev retired" 404 (was 502 cloudzy, dev vault dead).
backup /etc/caddy/Caddyfile.bak-pre-wave4-20261231.
reconcile 13 + renderer: hosting named in registry (explicit
hosting field, classifier override in src/migration.js) — ec2:
bidipoqo, tcpbot, bownser, bownser-archive, casu-mcp,
casu-discord-admin, gigglebitch-api, gigglebitch-renderer,
bgutil-pot, 343-harness, toys-host (moved wave4); vercel-shim
retired (cloudzy unit dead since 2026-12-21); delegate-fetch vm;
tri-surface library. final registry counts ec2 102 / retired 1 /
vm 1 / library 1 of 105; wave-4 and reconcile empty.
cloudzy player-prod/preview-player/toys-host stopped post-flip
(split-brain guard), units retained. rollback per property: dns
edit back to cloud.casuconsulto.click CNAME / 172.86.85.253 A (or
delete explicit preview creates, wildcard then ec2 — explicit
rollback record needed), restart cloudzy units, shell origins back
to https cloudzy names; post-flip player data.json writes ec2-side,
rollback needs tree re-sync back. cloudzy decommission still oz
call; nothing public routes there.
guardrails BREACH flagged: ec2 mem available 173-221mb across the
wave (floor 200mb, hovering/under), load/core ~0.85-0.95 (ceiling
0.7, pre-existing parallel-wave load), caps holding (player-prod
~26mb, preview-player ~27mb, toys ~5mb current at verify), disk
32gb free, 0 failed units. verified public https 200 from cloudzy
vantage (vm resolver cache stale): tunes, tunes.preview,
tunes-prod.preview, kinesys(+preview), wordspace, glitch, barback,
suno, plates, lyrics, recomp, ipa, orchestration, cybergnosis,
roland-rack, agent, tacitus, ai-or-nah, toys, hello.toys, pentest,
suno-explorer.preview, 343, essays, game, journal; queue/vault.dev/
gmp/gmp-spike 404 named. casu-host.preview counterpart now reads
ec2 (dns wave3), cloudzy live inventory via ssh only.
