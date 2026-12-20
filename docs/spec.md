# casu — spec draft v0.1

status: discussion draft 2026-12-19, oz correction pending. no build authorized by this draft alone.
provenance: ~/workspace/casu-discussion/log.md, oz claims + tacitus reconstructions 2026-12-19 01:04-03:42 cst.

## 1. purpose

casu (latin: by chance) is the deterministic front gate for infrastructure work. name is the joke: eliminate by-chance happenings.

casu is guardian, librarian, scholar, researcher. it bootstraps accurate/coherent/proper decisions from a blank slate, routes work through modules/plug-ins, enforces policy/gates, explains current practice with provenance, verifies artifacts, and audits outcomes.

casu ties into agent-onboarding: system owns knowledge, agents are replaceable participants. casu is infra-facing form of that principle.

open source by definition. docs public by default. only secrets private.

## 2. principles

- verify first, then work on it if so.
- no module/plug-in bypass. modules slot into casu, casu routes to modules.
- project declares local facts. casu declares policy, gates, deadlines, standards. projects do not move goalposts.
- existing systems are wrapped, not reinvented: registry, deployment driver/service, ssr-host, casu-mcp, docs site, delegation library/service.
- state stores are necessary where stateful. consolidate where possible; each store must earn its place.
- block means go fix this thing, then try again. refusal includes exact fix workpath.
- property name public, backend name hidden. example suno.preview, not ssr-host.preview.
- comprehensive documentation and comprehensive testing required going forward.
- index.md in every folder an agent can traverse.

## 3. shape

- public repo from start, ozmos343/casu proposed.
- js core, bun runtime.
- cli first, agent-first, structured output + human summary.
- admin panel web representation interfacing casu, muse-dashboard-for-casu shape. v1 read/audit, v2 actions after v1 proven.
- docs.casuconsulto.click is library reading room: kb, indexes, generated code docs, prose rationale. same source as casu, published through workpath.
- local/vm primary. git-tracked, restorable. shell break-glass if casu unavailable, guided by manifests/docs/emergency walkthrough, recorded back into audit.

verbs: `new`, `deploy`, `status`, `doctor`, `explain`, `workpath`, `where`, `test`, `docs`, `index`. additional module verbs allowed if contract-declared.

## 4. core modules

- deploy: sequence/gates around existing deployment service, environment policy, verification, audit, domain overrides inside deploy module.
- registry/status: what exists, where, type/tier/hosts/data/health, stale/residue flags.
- doctor: preflight/inventory checks, flags, debt ledger, deadlines.
- explain/kb: current practice, provenance, superseded history, applicable type/tier, workpath links, pitfalls.
- onboarding/new: scaffold project correctly first time.
- delegates: delegate network knowledge, live status, routing policy, what/when delegate. actual delegation implementation is separate library/service.
- dns/hosts: property naming, environments, caddy/cert/health verification, orphan/leak flags.
- cron/processes: all scheduled/background work one view, registration, owner/purpose/audit/failure visibility.
- secrets-env: names/required/owner/presence/leak scan, never values.
- state stores: inventory, health, backup/restore verification, drop-in browse/query/work phpmyadmin-style with guardrails.
- logs/problems/advisory: enumerate problems across properties, log viewer levels, advisory fix assignments autonomous within authority.
- test harness: run project test batteries, read counts, gate by environment/tier.
- docs/index: declaration checks, docgen, prose/index freshness, scaffold offers.
- agent-onboarding bootstrap: blank-slate current picture, rules, provenance, where state lives, how to act through casu.

## 5. plug-ins

every project vendors its own plug-in with the project. project manifest contains hook information casu needs to find/load it.

plug-in declares: project, type/traits, workpaths, kb topics, doctor checks, test/docs/index/store/log locations, delegate needs, failure/rollback, explain snippets.

core validates contract, routes, gates, audits. plug-in cannot bypass core, declare policy, or move goalposts.

default plug-in language bun/js. other languages via structured data notation contract, json stdin/stdout default, any supported structured notation at edge, canonical internal model/schema validation in casu.

## 6. manifest

existing manifest format is used, not reinvented. current reference: deploy-budget registry.json manifest_version 1, oz 2026-12-11 no per-project deployment scripts, just deployment manifests; driver validates and refuses script keys/shell build/unknown keys.

manifest extensions only where current format cannot express needed fact: type, tier, plug-in hook, docs/index/test/store/log declarations, resource/delegate class, workpaths.

template choice implies type. manifest type field explicit. type signature structure allows inference if not named, doctor flags mismatch.

## 7. project taxonomy

primary type + secondary traits.

- static: pre-generated files, no server code.
- ssr-module: ssr-host module, module.js, lib/, templates/, assets/, data/.
- service: long-running daemon/api/worker, unit, health, env, logs.
- delegate-backed: queue/job artifact, resource class, delegate route.
- library/cli: import/run surface, tests/docs/package.
- agent: primary actor/user is agent, onboarding/kb/tools.
- system: operating framework, procedural policy, optional code enforcement. casu is agent + system.
- corpus: body of data for processing, public as data itself, not presented view.
- content: processed data fit public consumption as presented view.
- client/app: installed artifact, update channel.

signature strictness tiered, core+declared traits base: external/canonical strict, personal core+traits, archived/preview-only advisory.

policy tiers: archived/preview-only loose, personal canonical medium, external/public strict, shared/multi-user strictest. tier names tacitus proposal, oz idc naming. tier by intended audience/exposure, casu enforces.

## 8. environments

three environments: development/dev, preview, production/prod.

- dev: unlimited deploys, not gated docs/tests, minor nag flags.
- preview: candidate, flag generous deadline, dev->preview promotion oz approves.
- prod: strict, failing tests always block, missing/stale docs immediate block, preview->prod promotion allowed no blockers.

flipped preview rendering main project is prod-facing for notice/authority.

deployment process redesign/scope mapping required. existing preview meaning migrates gradually, development subdomain added core first.

## 9. workpath

workpath is conceptual path through a form of work. work typically interaction with property producing artifact.

workpath declares: purpose, property/artifact, prerequisites, steps order, route/delegate, verification proof, audit record, failure/rollback, index/docs/test updates.

example kinetic typography: engage casu, kb kinetic process, query workpath, casu current route vm/delegate list/status/prerequisites, follow path, verify artifact, audit.

## 10. index, kb, docs

index.md every traversable folder, period. synthesized/written by agents for agents: summaries, file listings, tips, status, decisions, what agent can do there, next index, last updated. exemplar agent-projects master index 2026-11-12.

index extends karpathy llm-wiki pattern to operational notions codified official place, checked on doubt. living wiki human-ideas integration eventual.

kb markdown truth + database/generated index/docs views now, living wiki eventual. kb entry: current practice, provenance, superseded, applicable type/tier, workpaths, verification, examples, pitfalls.

project maintains own index/docs. documentation: docstring autogenerated code docs + prose form/function/rationale. project declares docs location, docgen script required/flagged, casu offers scaffold.

docs gates: dev nag, preview flag generous deadline, prod missing/stale immediate block. tests: no tests flagged, prod failing tests always block, counts read not conclusion alone.

## 11. delegates, state, logs, problems

delegates module maintains network/capabilities/live status/routing policy. delegation library/service implements execution. heavy work never ec2 by accident. vm is a delegate candidate.

state store inventory: store, owner, type, location, data class, backup, restore/check verification, consolidation candidate. drop-in browse/query, read default, write workpath+audit+tier gate, destructive tacitus/oz authority.

all properties maintain logs at levels. casu log viewer explores across properties. problems service enumerates doctor/test/docs/process/log/delegate/index problems ranked tier/environment/deadline. advisory assigns fix workpaths.

autonomy: dev fixes autonomous inform milestones. preview fixes brought to oz at start, no confirmation generally unless flipped preview. dev->preview oz approves. preview->prod no blockers allowed. milestone inform audit/admin/chat/discord-git.

## 12. cron/process, dns, secrets, rollback

cron/process inventory sources: muse crons/hooks, systemd units/timers, box/vm processes, delegate jobs. fields owner, purpose, schedule/trigger, command/module, last run/success/failure, next run, audit/output, resource class, box/delegate, stale/dead. new work registers through casu, doctor flags unregistered. health green is not worker-alive proof.

dns/hosts through casu workpath: porkbun/caddy sequence, cert, route, health, audit. doctor flags backend leak, orphan dns, wrong property, cert expiry.

secrets v1 inventory/presence/leak scan, v2 rotation workpath, automated rotation only proven plug-ins. values never in casu log/kb/index/docs/audit. public docs name-only.

rollback declared per workpath. autonomous dev/preview, prod autonomous verification failure, oz informed immediately. deploy previous token/bundle/switch, service previous unit/config, dns previous record/route, data backup before migration.

## 13. audit

both: append-only log truth, database/docs generated queryable views. record agent/who, workpath, inputs canonical hash, gate results, module routed, artifact, verification proof, timestamp, module override if any. secret/private excluded at write time. public by default.

## 14. onboarding and migration

casu new template implies type, tier explicit/default personal-preview until external declared. scaffold repo, manifest, plug-in, index.md, readme, docs declaration, docgen, tests skeleton, registry entry, dev/preview hosts, discord git logging setup/evaluation, health check, fallback where meaningful.

migration core infrastructure first: registry, driver/deploy, ssr-host, docs, agent-onboarding, delegate knowledge, index protocol. then external/public, archived last. doctor inventory, infer type, assign tier, debt ledger deadlines, incremental casu-legibility, no big-bang rewrite.

## 15. v1 sequence

1. doctor core: inventory registry/core, type/tier/index/docs/tests/state/process flags, debt ledger, explain/kb, workpath query, audit append.
2. deploy preview: existing project through driver, gates, token/health verify, audit, rollback declared.
3. new project scaffold proof.
4. kinetic delegate plug-in proof.
admin panel v1 read/audit after cli state proven or parallel view, v2 actions.

## 16. open questions

- exact tier names/deadline values preview generous, external strict.
- manifest extension fields/schema versioning.
- plug-in contract schema, supported structured notations list.
- kb search/ranking, generated index freshness proof.
- state store drop-in write/destructive authority details.
- delegate live status source/heartbeat.
- three-environment host naming/migration scope.
- admin panel auth/passkey/passcode surface.
- living wiki merge boundary.
- weak spots from log evaluated at spec review end.

## 17. weak spots log

see log.md. evaluate whole-picture at review, not weeds during reconstruction.


## addendum 2026-12-19 03:44 cst — git enrollment through gh

oz: enrollment into git should also be a thing casu handles, through gh cli, not manual web steps.

casu new/onboarding includes git repo creation, initial commit, remote push, discord git logging setup/evaluation/registration, branch/environment policy, index/docs/tests scaffold committed. workpath: git-enrollment. kb: git-enrollment.

doctor flags: not-in-git, git-no-remote, git-unpushed, git-remote-mismatch, gh auth/repo/remote mismatch, discord-git-logging-unverified where public.

discord git logging: git enrollment includes evaluate #git-log registry vs #git-misc public vs #git-projects, register webhook/feed via casu-gitlog, verify commit appears or report owed. doctor flags public project missing/unverified discord git logging. discord administration tied to casu is possible future plug-in, open, not v1 scope.


## addendum 2026-12-19 11:42 cst — registry + panel preview

oz picked registry + panel preview. casu added deploy-budget registry manifest, preview_service infra.preview.casuconsulto.click, bun-built read/audit snapshot, under-dev pill, switch preview at birth, canonical reserved flip oz. auth passkey/passcode owed before canonical. discord routing currently #git-misc + #git-projects; #git-log move owed api registry record (receiver allowlist truth), seed prepared.

## 18. server casu (oz 2026-12-19 13:32-13:38 cst)

panel live wiring addendum oz 2026-12-19 17:13 cst: panel good but populate live information not placeholder snapshot. preview server fetches server casu endpoints at request time, freshness/source labeled, registry/doctor snapshot labeled build time.

vm casu is client/main workhorse. server casu interface mirrors hosted structure, work derived/inferred from structure, state via existing api host, admin panel gathers from it. server down = everything down, point failure acceptable. v1 read-only structure/status/process/store/log inventory under api.casuconsulto.click/casu/*, preview /casu-preview, GET/HEAD only, public summary sensitive excluded, auth owed actions/private v2.

addendum oz 2026-12-19 17:16 cst: panel property name infra, canonical infra.casuconsulto.click reserved, preview infra.preview.casuconsulto.click, casu.preview alias/redirect transition. cloudzy counterpart eventually, likely move cloudzy to ec2 payment unreliable; casu delegate routing/registry vs piece delegation logic, plan in doctor/problems/spec/workpath cloudzy-to-ec2, no migration execution now.

## addendum 2026-12-19 17:16-17:22 cst — owed list talked through (oz decisions, build order pending oz go)

- planning: oz bad at planning ahead, wants tacitus/casu to plan for him so his attention goes to things he actually wants to think about. plans/deadlines/migration paths/problem ledger are system-held, not oz-memory-held.
- canonical/auth: panel canonical infra.casuconsulto.click, preview infra.preview.casuconsulto.click. flip whenever fully functional and working as supposed (oz criterion) — live data, preview proof, auth before actions/private, rollback known. until then preview.
- cloudzy: counterpart eventually; likely move cloudzy workloads to ec2, payment unreliable. plan now, execute on trigger (already agreed, not re-decided).
- deploy routes: proof of each route, not only preview. sequence tacitus proposed, oz agreed sounds good: dev deploy (unlimited, nag flags), preview deploy (gates, oz approval dev→preview recorded), prod dry-run/block proof (failing test/missing docs blocks, no canonical flip until fully functional), rollback proof.
- environments naming: `<property>.dev.casuconsulto.click`, `<property>.preview.casuconsulto.click`, `<property>.casuconsulto.click` prod. oz: dot dev.
- scaffold/templates: real example project of every type, each tested deploying properly. examples become the templates: bare-minimum working proof per type, future projects scaffolded from base project structure, casu can generate a new template from a base project instead of abstract manifesting a template.
- problems/advisory: hybrid — doctor debt ledger first (data exists), log/process adapter next; ranking live failure > prod/external debt > preview deadline > dev nag. over time formalize a decision model that knows the system and decides routing/priority/action.
- decision model portability: q system not in use (antigravity gone, revive maybe future, not planned). workflow restructured here; goal is a portable workflow operating anywhere regardless of environment — whole point. decision rules/scores/state/kb travel, adapters per environment, no hard dependency on muse/antigravity/q.
- discord routing: leave casu in #git-misc for now, casu definitely integrated as a core project.
- proposed build order (tacitus, pending oz go/reorder): deploy routes proof dev/preview/prod-block, example templates every type, problems/advisory + decision rules, cloudzy counterpart/plan execution trigger, canonical/auth flip when fully functional.

## addendum 2026-12-19 17:29 cst — stage1 deploy routes (oz approved order)

build order stage 1 executed: casu deploy verb/module (`src/deploy.js`) gates in front of existing driver; driver gained dev channel + ledger dev channel/environment (deploy-budget, unbudgeted, explicit only, switch check skipped dev never canonical-facing); infra manifest dev fields (`infra.dev.casuconsulto.click`, /srv/dev/infra, dev-infra:8096). dev unlimited nag, preview oz-approved promotion + 14d flag deadline, prod strict block (failing/missing tests, missing/stale docs/index) with canonical flip withheld until fully functional, rollback redeploy previous known-good token-changed proof. dns: `*.preview` wildcard exists, `*.dev` + canonical infra records absent (box dig @1.1.1.1 verified) — porkbun `*.dev` owed, dev proof box-local labeled until then, canonical reserved switch preview no flip. proof tokens/health/tests/commits in audit.jsonl deploy records + stage1 report.
proof 2026-12-19 ~17:37-17:40 cst (audit.jsonl): dev token infra-33xdq7tsesxc7uvtq3lxxjwi5u box-local health ok, public dns owed, nags missing-plugin/git-unpushed (tracking stale, since fetched); preview token infra-f4evf6p4wcgursxac3yztr7ade public verified health 200, flag missing-plugin deadline 2027-01-02; prod infra gates clear flip withheld, fixture (failing bun test, no index/docs) blocked failing-tests+missing-index+missing-docs, canonical infra.casuconsulto.click untouched no dns; rollback preview infra-f4evf6p4wcgursxac3yztr7ade -> infra-fgssxtbkpgnkuhtvhvzx7s3phy public verified. tests casu bun 27 + python 8 = 35 pass counts read each route; deploy-budget python 205 pass, budget service token budget-jtrjindgbipregczze2c6l35t4 verified live.

## addendum 2026-12-19 stage2 — example templates every type (oz approved order 17:29 cst)

`examples/` maintained fixtures in casu repo (not separate repos, inherit casu discord git logging, no separate enrollment): static, ssr-module, service, delegate-backed, library/cli, agent, system, corpus, content, client/app. each bare-minimum real: index.md every folder, README form/function/rationale/use, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js signature, type signature files. doctor infers type from signature (manifest ignored), mismatch flags.

proof per type: static/ssr-module/service/content dev+preview deploy-gate dry-run (clean, no nags/flags) + local render/handler/file proof; delegate-backed/library-cli/agent/system/corpus/client-app package/test proof. fixtures are not registry properties, no canonical hosts/flips; live dev/preview host deploy at scaffolded-project registry enrollment. `*.dev` dns wildcard owed porkbun, dev public verify honest-fail/box-local until then.

`casu examples`, `casu examples verify`, `casu new <type> <name> [--dry-run]` scaffold copy+rename from base structure (refuses non-empty target; git enrollment/registry/hosts/discord evaluation named as next steps). kb: examples. workpaths: example-templates, new-project.

## addendum 2026-12-19 stage3 — problems/advisory + decision rules (oz approved order 17:29 cst)

problems service hybrid as decided 17:16-17:22: doctor debt ledger first, log/process live adapter over existing server casu endpoints (`api.casuconsulto.click/casu/*.json`, inventory only, no log content/process args/secrets) next. ranking hard order live failure > prod/external debt > preview deadline > dev nag; band bases 100 apart, in-band score capped below 100 so accumulation never crosses bands. verbs `casu problems [--no-live] [--limit] [--project]`, `casu advisory`, `casu decide`; module `src/problems.js`; workpaths problems-advisory + decision-model; kb problems + decision-model. panel gains ranked problems/advisory section (snapshot doctor + build live bundle, preview server banners request-time live failure as band 0 over snapshot).

advisory fix assignments are records only (assignment id/rank/workpath/route/authority/milestones/proof/hard gates, audit appended); execution is a separate workpath under its own gates. authority: dev autonomous inform milestones; preview notice oz at start, no confirmation generally unless flipped (prod-facing, confirmation); dev->preview oz approves; preview->prod clean only; prod live failure autonomous rollback if declared + oz informed immediately, else escalate. boundary (secrets/canonical/dns/destructive) never advisory-autonomous.

decision model portable: pure rules+scores, `DECISION_RULES` data + rules version casu-decision-v1 travel with kb/state, adapters per environment, no muse/antigravity/q dependency (q not in use). inputs type/tier/env/live/debt/delegate/resource/authority/rollback/history; outputs route, fix/defer/escalate, environment, proof, hard gates named blocked/clear, score breakdown, provenance inputs hash + sources, audit record. no canonical/secrets/actions beyond advisory assignment records in this stage.

## addendum 2026-12-19 stage4 — cloudzy counterpart + migration plan/trigger (oz approved order 17:29 cst)

counterpart implemented read-only, existing pattern: same `server/app.py` both hosts source-labeled (`CASU_HOST_LABEL`, `CASU_SCAN_ROOTS`). ec2 `api.casuconsulto.click/casu/*.json` (+`/casu-preview`, scan /home/ubuntu), cloudzy `casu-host.preview.casuconsulto.click/*.json` preview property only (wildcard *.preview dns, port 8097, scan /srv/preview|projects|vercel-shim|canonical-statics|canonical-shell|dev|hardchats-prod|player-prod|preview-host), endpoints status/structure/processes/stores/logs/units/manifest/health, GET/HEAD only, names/sizes/mtimes/rss/unit-names only, no env/args/log content/secrets/actions/canonical. registry manifest casu-host-cloudzy (deploy-budget), driver service deploy token-observed. panel/doctor/problems dual-host source labels: doctor hosting per project + counts, problems live adapter per host (host-overloaded/memory-low/unit-failed), panel ec2 + cloudzy live sections + hosts/migration plan section, preview server fetches both bundles request-time.

inventory verified live 2026-12-19 ~17:49 cst: registry 66 entries pre-counterpart (cloudzy 21, cloudzy-generic-preview 25, ec2 20); ec2 2 core MemTotal 931292 kB (~909MiB) MemAvailable ~279MB disk 30.1GB/~5.8GB free load ~0, 59 units 0 failed, structure 31; cloudzy 1 core MemTotal 984532 kB MemAvailable ~305MB disk 24.9GB/~5.3GB free load ~2.6/core, 39 units 0 failed, /srv/preview 39 labels ~1.19GB, /srv/projects ~9.66GB, stores 9/~728MB (ransom db 318MB x2, tcpbot art 69MB), logs 6/~8.9MB. unregistered hosted structure reconciled in plan output (bownser/tcpbot/up/harness/toys etc). verdict: cloudzy cpu-saturated watch, no immediate risk proven, no migration execution this stage.

plan (`src/migration.js`, verb `casu cloudzy`, kb cloudzy-migration, workpath cloudzy-to-ec2): guardrails ec2 mem_available>=200MB, load/core<0.7, disk free>=15%, wave rss<=100MB, wave disk<=1GB, one wave + 24h observation, heavy vm/delegate never ec2. waves 0 counterpart/inventory/reconcile, 1 static/generic previews + preview-host counterpart, 2 preview services, 3 canonical services + vercel-shim set (preview counterpart + store restore proof first, dns/switch oz authority), 4 heavy/delegate. rollback per-property dns/switch back to cloudzy while retained, decommission oz call after verification. triggers: payment failure/suspension, cloudzy unreachable >1h ec2 healthy, degrading (failed units/disk<10%/mem<10%/load>2 sustained 24h with failures), ec2 guardrails green 7d + counterparts verified (oz go/no-go), oz execute named wave. decision rules casu-migration-v1 portable; casu routing/registry decides, piece delegation executes. dev *.dev dns wildcard still owed, canonical infra untouched.
proof 2026-12-19 ~17:53-17:57 cst: counterpart casu-host token casu-host-zqqatanj7ejfwiqgh2q7ukppem verified live (first casu-host-jodnygx4rz4rpat2mwz4nxu4hu), all 8 endpoints 200 host_label cloudzy structure 78 processes ~138 units 40 failed [] POST 405; ec2 casu-api token casu-api-v7s7ydvkjuwdj55pgdd2fczwua + casu-api-preview casu-api-preview-cq2pi6tgu5xbl3phfdfxuokrie (--force-target named, preview base) verified, host_label ec2 units endpoint live; panel infra preview token infra-3cnm37cxfbtg5nyn5z5qbsdljq verified, healthz cloudzy live structure 78 load/core 2.745, html ec2+cloudzy source labels + migration section, problems top server-casu-cloudzy host-overloaded band0 source live-server-adapter:cloudzy. tests bun 67 + python 15 = 82 pass counts read in deploy gate. commits casu a08ad14/10d3eab/127457d/b213948, deploy-budget fd50577, pushed. trigger verdict watch (cloudzy load/core ~2.7-3.7, 0 failed units, mem avail ~30%, disk free ~21%): no immediate risk, no migration execution, canonical untouched.

## addendum 2026-12-19 stage5 — canonical/auth flip criterion (oz approved order 17:29 cst)

auth implemented existing pattern (dashboard dec 17: passkey everywhere a passcode is required, passcode fallback stays): hosted panel server (`scripts/preview-server.py`, dev/preview/canonical instances) public read/audit, `/api/private.json` + `/api/actions` gated by passcode (`CASU_UI_PASSCODE_HASH` sha256, hash copied from dashboard hash file = same oz passcode, value never read/printed) or passkey (rp `casuconsulto.click` dashboard apex choice, origins infra/infra.preview/infra.dev allowlisted, attestation none, ES256/EdDSA/RS256 stdlib verify, enrollment session-only, identical `infra_session` hmac cookie 24h, rate-limit brake). secrets via manifest `env_files` (`~/.config/casu/`, driver preview/dev env assembly added deploy-budget, .env mode 600 on box); auth fails closed unconfigured. credential store per-environment `passkeys.json` public keys only. no executable actions yet: gated surface only, actions v2 after oz device auth proof. kb: auth. workpath: canonical-flip. casu vendored `casu-plugin.js` clears own missing-plugin flag.

criterion (`casu canonical`, `src/canonical.js`): flip only fully functional — live panel data, preview token/health proof, auth gate live, rollback declared+proven, tests/docs current, registry/doctor snapshot labeled+age (live registry source owed warning), missing-plugin clear, dev dns assessed, cloudzy load assessed, canonical dns present, service manifest ready, switch state, oz enrollment. blockers stop flip, warnings named owed, no fake flip.

proof 2026-12-19 ~18:07-18:17 cst: preview token infra-hwxfpndbtkht27oz3szi3fzu64 verified_live true (driver verify home/healthz/private-401/auth-configured), healthz auth_configured true environment preview snapshot age labeled, ec2+cloudzy live structure 31/78 units_failed []; auth live: /api/auth configured enrolled 0, private 401, actions POST 401, wrong passcode 401, login-options rp casuconsulto.click, register-options 401 unauth. dev token infra-z2u4t3whg4yabf34gr4kbhrrke box-local auth_configured true, public dns owed. tests casu bun 70 + python 22 = 92 pass counts read in deploy gate (synthetic ES256 register->login + refusals + http gate flow); deploy-budget python 207 pass at env_files commit (+ scp -P + verify chunk fixes after). canonical service manifest ready (unit infra:8098 /srv/projects/infra, caddy snippet, auth env, token verify canonical), dry-run validated, switch infra mode preview.

verdict: NOT flip-ready, sole blocker canonical-dns — `infra.casuconsulto.click` + `*.dev` porkbun records absent (box dig @1.1.1.1 + dns-over-https verified), saved-login browser task is tacitus's job (parent/browser agent; subagent cannot browser), oz only if verification code demanded. warnings: registry/doctor snapshot-not-live, dev dns, cloudzy load watch (load/core spiked 3-6.6 during deploys, units_failed [], mem available ~485MB; trigger watch per stage4, no migration execution), switch preview (flip sequence dns -> service deploy --force-target -> verify -> switch flip prod -> re-verify), oz passkey enrollment device act after flip (passcode fallback first). canonical untouched, no fake flip. flip sequence + rollback in workpath canonical-flip.

## addendum 2026-12-19 stage5 finish — canonical flip executed

dns porkbun: `infra.casuconsulto.click` A 172.86.85.253 ttl600 + `*.dev` A same (records 59->61, no others changed). 172.86.85.253 is cloudzy, intended panel host (infra.preview/infra.dev same ip, manifest service ssh cloud.casuconsulto.click unit infra:8098 /srv/projects/infra); ec2 api.casuconsulto.click remains server-casu data source, not panel host. `casu canonical` flip_ready true, blockers [], warnings registry/doctor snapshot-not-live, switch-state, oz-passkey-enrollment. driver service deploy --force-target token infra-sc6ow63btuxegeoaxm2a5tunuq verified live canonical, home/healthz 200 environment prod auth_configured true live ec2 structure 31 cloudzy 79, private 401, actions POST 401, /api/auth configured enrolled 0 rp casuconsulto.click. switch flip infra preview->prod ledger 9ddaf993-61eb-4793-92ec-c6d38831cbf0. re-verified canonical + preview public 200/private 401, dev public box-side home/healthz 200 environment dev auth live (vm egress proxy empty-reply on infra.dev noted, cert obtained caddy log, unit active). rollback declared: switch back preview + service redeploy previous bundle, or remove canonical caddy snippet (backup Caddyfile.bak-20261220002428) + dns revert; preview unaffected, oz informed immediately on failure. owed: oz passcode login + passkey enrollment on canonical (device act), live registry/doctor source, cloudzy load watch (spiked ~6.8/core during deploy, units_failed []).

## addendum 2026-12-19 18:37-18:39 cst — embed identity gate + standing process

oz: og image/embed information included in deployment, missing at least flag, maybe block prod. reconstruction confirmed: embed identity declared in scaffold/manifest, template generates metadata, doctor/deploy validates rendered. standing process recorded kb/process.md: proposal -> reconstruction (restate/steelman, weak spots logged) -> evaluation against current system (already/partial/missing/conflict) -> implementation -> proof/record. memory-facing: this spec + kb/process + kb/embed are the durable record; parent agent records memory line.

evaluation: already doctor debt flags, deploy env gates (dev nag/preview deadline/prod block), example templates, panel render/build, driver deploy set. partial: panel title only, examples no embed metadata/assets, hosted panel server served only `/` (no asset route), scaffold copy was text-only (binary assets would corrupt). missing: embed module, identity declaration, og/favicon/icon/manifest assets, rendered verification, canonical criterion item. conflict: registry manifest schema refuses unknown keys, so declaration lives in source casu.json/package.json casu.embed, never registry; service/system/agent/delegate/client types conditional (web only when declared, infra panel declared web), library/cli + corpus exempt by type, explicit embed.exempt reason any type, archived exempt; rendered preview-dist stale until build flags as rendered truth.

rules: applicable web requires title/description/canonical, og title/description/type/url/image/alt/width/height, twitter card/title/description/image, favicon, theme-color, manifest when pwa/declared-web client-app (validated whenever linked), embed.identity matching rendered, og image local asset proof with real dimensions >=600x315 target 1200x630. dev nag, preview flag 14d deadline, prod immediate block. deploy verification parses rendered home + fetches og/favicon/manifest paths on deployed origin.

proof 2026-12-19 ~18:43 cst: tests bun 77 + python 23 = 100 pass counts read in deploy gate; examples verify 10/10 (web embed clean, non-web exempt declared, example tests 20 pass); index missing []. doctor embed debt 40 of 67 projects (embed-invalid 32, embed-missing 8; static/content personal-canonical mostly, infra clear) — remediation owed per project via workpath embed-metadata, prod deploys of flagged web properties block until fixed. preview deploy token infra-chry534mpeqhymztagbxdxee2m verified live infra.preview, rendered embed verification ok (og:image/favicon/manifest asset paths 200 on preview origin), health live ec2+cloudzy. canonical service deploy only after casu canonical flip_ready with embed-metadata item pass.
canonical proof: casu canonical flip_ready true embed-metadata pass (warnings registry snapshot/cloudzy load/oz passkey enrollment), prod gate clear, driver service deploy token infra-ojs6dizq2wgj7g6tg4lrr3n7za verified live infra.casuconsulto.click switch prod match, rendered embed verification ok canonical (og/favicon/manifest 200). deploy-budget registry infra verify checks include og:image/twitter:card/manifest + asset urls, commit 84dfc5a pushed. casu commit fa9b39c pushed.

## addendum 2026-12-20 15:33 cst — core lane: host audit build, live registry/doctor, rag rebuild-on-commit, cloudzy watch (oz approved)

host audit (docs/audit-spec.md, kb host-audit, workpath host-audit): collectors specs/memory/cpu/load/uptime/storage/storage-audit/historical on server casu both hosts, independent subset/full, partial preferred ad hoc, full advised against in cli+panel, storage-audit daily in-process scheduled cached (first scheduled records cloudzy 2026-12-20T21:44:36Z, ec2 21:45:03Z), cooldown/single-flight/walk budget, per-host jsonl history 90d retention, trends delta+sparkline shape+number. panel host-audit section per-collector run buttons/last-run/age/trigger, heavy (full/storage-audit) login-gated, collapsed/search/mobile stacked. cli `casu audit [host] [collectors|full]`.

live registry/doctor: doctor facts vm-local, so `casu publish-doctor` computes on vm, publishes ssh to both hosts, server casu serves /registry-doctor.json, panel fetches request-time, age labeled, stale >2h, snapshot fallback only labeled stale/unavailable. proof 2026-12-20: publish generated 21:59:43Z verified both hosts, canonical panel counts == `casu doctor` same moment (68 projects, debt identical), healthz registry_doctor live age labeled. hourly casu-maintenance cron publishes (also rag fallback + cloudzy watch). canonical criterion registry-doctor-source passes when live.

rag rebuild-on-commit: muse hook casu-rag-rebuild-on-commit polls casu+living-wiki HEAD 60s, wakes worker incremental reindex (embeddings changed chunks only); repo git hooks tracked for non-vm (hatch-git blocks repo hooks on vm, named). proof: commits d066058..9954f8e triggered reindex indexed_at 21:53:28Z source_commits casu=9954f8e wiki=b0c41b5, embeddings ok reused 402, rag doctor stale=false flags=[], public-scope search casu corpus only (zero wiki). scheduled fallback hourly cron.

cloudzy watch: `casu cloudzy watch` tripwire ok/watch/near/fired, distance-to-threshold, audit series sustained load + storage projection, payment-failure signal honesty (no billing api; suspension symptoms + oz notice). live 2026-12-20 overall ok (load/core 0.368, disk free 20.12% just above watch, mem avail 27.17%, failed []), plan kb cloudzy-migration current, no migration execution.

proof: tests bun 108 + python 33 pass counts read in preview gate. deploys driver: casu-host-cloudzy + casu-api service (tokens minted 21:44:19Z/21:44:39Z commit d066058, audit live curl), casu-api-preview token casu-api-preview-2c6okwx24d576dmq65wf62bfj4 verified, infra preview token infra-74iwldaondxvxme7e2oe4osy54 verified, infra canonical normal ship token infra-2hqbckkga3xhtorbnyt2rymt3y verified (already canonical, no flip), private/heavy-run unauth 401, partial audit run ok. commits d066058/aefb9b9/9954f8e pushed casuconsulto/casu. owed: oz device/mobile eyeball panel audit section + passkey enrollment (prior), vm audit host later.

## addendum 2026-12-20 16:36 cst — export/import: map + rebuild strategy (oz approved, lane B)

oz: backup = "the map and the strategy to replicate the data (if possible)", not all the data; mostly casu wiki + living wiki agentic knowledge store; weekly pull a backup down to the vm. built src/export.js, verbs `casu export` / `casu import <manifest>`, kb export-import, workpath export-import, tests/export.test.js.

export manifest (json + md summary, default ~/.cache/casu/exports/<date>/): stores casu kb/docs/index/workpaths + registry projects + living wiki nodes/raw; sources (https clone remote, ~/ local path, branch, HEAD, dirty count); node schema v1, chunking, embeddings gemini-embedding-001 dim 256 (env names only); provenance rules; exact rebuild steps (clone, checkout HEAD, casu rag index, rag doctor, import verify, doctor); per-file sha256 + node content_hash; counts; manifest_digest. contains_content false: no bodies/titles/summaries, ids+hashes+pointers only. classification private by default (private node ids+hashes): 0600/0700 local under ~/.cache, refused inside public casu repo, never committed. --scope public strips private/internal, withholds wiki store entirely (no ids/titles/counts/HEAD), leak-checked before write.

import dry-run default: digest + hash verify vs present sources, missing/diverged/extra, HEAD match, rebuild plan; private content never printed. --apply clones missing, checks out manifest HEADs, reindexes rag, rag doctor, re-verifies; diverged private material refused without --force-diverged (checkout -f discards tracked changes, untracked extras left+reported); tampered manifest refused. weekly cron casu-export-weekly runs `casu export --retain 8`, silent on success, failure surfaces; dated exports retained 8 on vm.
