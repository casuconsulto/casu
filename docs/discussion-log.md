# casu discussion log

started 2026-12-19 ~01:04 cst, discussion only, no implementation/spec until oz formalizes.
format per oz 2026-12-19 02:42 cst: log oz claims, tacitus reconstruction, steelman, weak spots. in conversation focus reconstruction + obvious blockers only; weak spots evaluated at end with whole picture.

## 2026-12-19 01:04-01:12 cst — unification notion
- oz claim: unify all infrastructure, same current practices, frictionless onboarding/updating/deploying, no failed deploys from antiquated practices/stale instructions, documentation + knowledgebase script to check infra facts, one script entry point into anything infra pointing where/what/how/what's needed.
- oz note: unification exists mostly on tacitus/agent side, central point of failure concern. thinking out loud, not switching whole conversation, wants pushback not reflexive agreement.
- oz confirmed: discussion first, not implementation yet, good notion before diving in.
- reconstruction: one entry point router+verifier+explainer, registry source of truth, doctor gates, explain knowledgebase, onboarding defaults.
- weak spots logged: god-script, central failure, up-to-date definition, migration scope, secrets.

## ssr-host.preview naming
- oz claim: ssr-host is backend; suno/explorer already exists.
- verified: suno.casuconsulto.click prod 200, suno.preview 200, explorer hosts don't answer, ssr-host.preview serves suno explorer 200.
- reconstruction: backend name stays backend, property name public (suno.preview), backend hides behind it.
- oz confirmed yes.

## name casu
- oz claim 02:16 cst: casu is name wanted, latin "by chance", silly play — eliminate by-chance happenings, deterministic as much as possible.
- reconstruction: design test — luck/memory/stale doc/usually-works dependency is casu bug.

## casu shape / deploy verb / modules
- tacitus proposal: router+verifier+explainer, verbs new/deploy/status/doctor/explain/where, teeth question.
- oz challenge: if it doesn't deploy why deploy verb?
- reconstruction: casu orchestrates sequence/gates, driver implements transport.
- oz claim: deployments already handled by a thing; deploy verb delegates to deployment service as module within casu; casu modular system, swap modules/functionalities as available.
- reconstruction: casu modular host, modules provide verbs, verb stable when module swapped; mirrors ssr-host/casu-mcp.
- process correction oz: tacitus ran ahead without answer to first question. wait for answer.

## teeth / front gate
- oz claim: casu can block anything potentially; front gate to any infra action; guardian + librarian/scholar/researcher; provide information to bootstrap accurate/coherent/proper decision from blank slate; ties into agent-onboarding.
- reconstruction: mandatory front door, current facts/rules/provenance/prereqs/consequences before action, permit/route/block; blank-slate agent bootstrap without memory/stale docs.
- steelman: solves failure class — render wrong box, perms canonicals, backend name leak — local-context action.
- weak spots logged: bottleneck, stale librarian, permission theater/bypass, any-action scope/risk classes, ceremony causing route-around.
- oz instruction: don't just say got it; restate own words, steelman, questions if weak, don't derail; reconstruction alignment check.

## no bypass / overrides
- oz claim: no modules can bypass; modules slot into casu, casu routes to modules. oz can override but should never need override in casu; deploy override handled in deployment module, not casu.
- reconstruction: bypass architectural impossibility; casu legibility/routing/prereqs, module domain exceptions; casu exception flags = stale rule pile.
- weak spots logged: emergency break-glass vs bypass.

## break-glass / local / git
- oz claim: casu unavailable -> shell do whatever casu would do; manifests maybe, documentation what they mean/how operate, emergency walkthrough; casu mostly on vm, if down just do whatever, vm actions available.
- reconstruction: local agent-side process layer, not remote permission server; shell fallback same sequence via docs/manifests.
- weak spots logged: manual fallback stale habits, docs generated same source, post-incident record/drift.
- oz claim: manifests throwaway, may not be necessary; never need manual fallback if local; only if deleted casu, git-tracked restorable.
- reconstruction: local+git deterministic/recoverable, inspect/fix/rerun casu instead route around.
- weak spots logged: git restores code not state; registry/audit/config/secrets refs/box state definition.

## registry / don't reinvent
- oz claim: already have registry etc, why reinvent wheel.
- reconstruction: casu reads/routes existing systems, adds gate/explanation/sequencing/verification, no competing database.
- weak spots logged: registry vercel residue/incomplete fields, deterministic flawed decisions, cleanup/extension needed.
- oz correction: weak spots often answered "then fix it and it wont be a problem anymore."
- reconstruction adjustment: classify design flaw vs implementation debt casu surfaces/fix; only design flaw slows discussion.
- oz instruction 02:42 cst: don't want weak spots in conversation now; notate/log claims/reconstruction/steelman/weak spots; focus reconstruction, obvious blockers only; weak points evaluated at end whole picture, avoid weeds.

## modules breakdown (tacitus proposal, awaiting oz feedback 02:43 cst)
- oz asked: breakdown of what each proposed module would accomplish.
- tacitus list: deploy (sequence/gates around existing deployment service, domain overrides inside module); registry/status (what exists/where/box/hosts/type/data/health, surface residue); doctor (preflight: perms, naming, resource class, env names, test counts, vercel residue, canonical/preview state); explain/knowledgebase (current practice dated/superseded/provenance, blank-slate bootstrap); onboarding/new (repo, registry entry, preview host, discord git logging setup/evaluation, health check, fallback, defaults); delegates/heavy jobs (route heavy work vm/lenovo/delegate, never ec2 by accident); dns/hosts (property public, backend hidden, preview/prod, certs, caddy checks); cron/processes (inventory scheduled/background, owner/purpose/last run/failure); secrets-env check (required env names present, warn if unset, never reveal values); agent-onboarding bootstrap (blank-slate agent current picture/rules/provenance/state/how to act through casu).
- status: proposal only, not oz-ratified. open question to oz: which modules are core casu vs later plug-ins? no obvious blocker in list itself.

## modules breakdown / delegates / workpath / core vs plug-in
- tacitus modules: deploy, registry/status, doctor, explain/kb, onboarding/new, delegates/heavy, dns/hosts, cron/processes, secrets-env, agent-onboarding bootstrap. breakdown delivered 02:43-02:50 cst.
- oz claim delegates: delegation library/service handles actual implementation; casu delegate module maintains delegate network, where things can route, what should be delegated/when; tells agent if service can be delegated. example kinetic video: engage casu, kb kinetic process, query workpath, casu says vm or delegate server, lists possible delegates incl vm.
- reconstruction: policy/knowledge separate mechanism; casu current route at action time.
- oz claim: live delegate status maintained by casu too; databases of databases, databases all way down lol.
- oz claim workpath: conceptual path to engage in form of work; work typically interaction with property producing artifact.
- reconstruction: artifact-producing work explicit sequence before action.
- oz claim modules: all proposed core; plug-ins project-specific information/instructions/processes per project, like ssr-kit idea.
- reconstruction: core general workpaths, plug-in property specifics, knowledge inside gate not scattered.
- process correction oz 02:55 cst: tacitus keeps autocompleting blocker every time; not everything has blocker; blockers handled at end; skip blocker thing, focus detailed reconstruction + analysis own words; flag uncertainty and ask, otherwise next question; oz will correct wrong reconstruction and answer unless further discussion warranted; continue logging.
- weak spots logged only: live delegate status freshness, workpath read-only boundary, plug-in contract/bypass/contradiction, plug-in location/discovery.

## plug-in / manifest / index / docs-tests policy
- oz claim: every project vendors own plug-in, plug-in with project, project manifest contains hook info.
- reconstruction: registry -> manifest -> plug-in deterministic discovery; manifest contract surface; onboarding scaffolds manifest+plug-in.
- oz claim: manifest format already exists/in use, no uncertainty. checked: deploy-budget/registry.json manifest_version 1, oz dec 11 2026 no per-project deployment scripts just manifests, driver validate refuses *_script/shell build/unknown keys exit 6; dashboard example label/channels/source_dir/deploy_set/verify_urls/canonical/preview/service sync_sets/env_files.
- markus/agent-projects reference: agent-onboarding manifest/map, WELCOME, fetch recipes, packs, proposal inbox, authority/audit, static-first.
- oz claim: reimplement markus protocol index+readme.md everything, agents navigate/know without reading all files.
- oz claim: index.md every folder agent can traverse, period; guides agent, what's in there, what can do there, efficient navigation/use, indexing. exemplar agent-projects index.md 2026-11-12 uploaded ~/workspace/user/files/index.md: front door read first, project index next, no bulk-read, how folder works, table status/location/what, adding project protocol, deliberate move no drift.
- oz claim: index synthesized/written by agents for agents; summaries, file listings, tips, anything help operate effectively.
- oz claim: index extension karpathy llm-wiki; operational notions codified official place checked on doubt; living wiki human ideas integration eventual.
- reconstruction: manifest machine facts, index agent synthesis/tips, kb practice/provenance, registry live truth; doubt check casu/index before memory.
- oz claim docs/tests: each project maintains own index/docs; comprehensive documentation+testing required everything; casu test harness battery; project provides docstring autogenerated + prose form/function/rationale.
- oz claim gates: project tracks tests, no tests flag, block deployment if not all green; docs missing hard determine, project declares docs location, docstrings assumed, project docgen script, lack flagged, casu offer setup; oz unsure, suggestions wanted.
- tacitus suggestions: tests hard gate, docs declaration manifest, docgen freshness, prose existence/staleness, index required, debt ledger.
- oz claim: flag+deadline docs, preview/dev allowed flag, deadline canonical stale.
- oz claim: deadline casu enforces, per-project goalposts bad.
- reconstruction: project local facts, casu policy/gates/deadlines.
- oz claim: policy tiers, archived/preview-only loose, external usage/access especially beyond oz strict.
- oz: tier names idc. tacitus proposed archived/preview-only/personal canonical/external-public/shared-multi-user, unratified naming.
- weak spots logged only: index freshness/quality, living wiki merge boundary, docs quality automation, tier classification authority.

## docs site / audit / taxonomy
- oz claim: casu ties into docs.casuconsulto.click; verb list new/deploy/status/doctor/explain/workpath/where/test/docs/index makes sense.
- oz claim: docs tiers yes, then correction most docs public by default open source by definition, only secrets private.
- reconstruction: docs site library reading room, casu cli gate/action, same source generated/published workpath.
- audit options explained; oz chose 3 both: append-only log truth, database/docs generated views, public secret/private excluded at write.
- taxonomy tacitus proposal: static, ssr-module, service, delegate-backed, library/cli, agent/system, content/corpus, client/app; primary+traits.
- oz claim: taxonomy fine, content/corpus separate. corpus body data for processing, public as data itself not view; content data processed/fit public consumption presented view.
- oz question agent/system separate meaning; tacitus reconstruction agent primary actor agent tool/kb/onboarding, system operating framework procedural policy optional code enforcement; casu both.
- oz claim: split agent/system, i think.

## onboarding/type signature/migration/kb/state/admin
- oz claim: template implies type, manifest type field, type signature structure inferable if not named; ssr-module lib/ too.
- signature strictness options; oz chose 4 tiered with 2 core+declared traits base.
- migration oz: core infrastructure first.
- kb options; oz: 3 markdown truth+generated views now, 4 living wiki eventual, also 2 database; state stores not undesirable, consolidate, each must do needed work, stateful needs store.
- state inventory tacitus proposal; oz great idea, casu drop into specific state store work with it phpmyadmin style.
- oz claim: you-only = tacitus only practice, oz authority, casu streamlines tacitus workflow; oz audit/interact eventually, most oz interaction custom admin panel web representation interfacing casu, muse dashboard for casu.
- oz claim: admin v1 read/audit, v2 actions once v1 proven.

## cron/dns/environments/problems/autonomy
- cron/process inventory all sources one view, registration through casu, doctor flags unregistered; oz yes/yes.
- oz claim preview officially development/dev, maybe .development subdomain, three environments production/development/preview, cost/benefit requested.
- tacitus analysis dev iterate, preview candidate, prod canonical; costs hosts/certs/routes/confusion/drift.
- oz claim likes three-environment, deployment redesign/scope map; dev unlimited not gated docs/tests minor nag, preview flag generous deadline, prod strict.
- oz claim prod failing tests always block; docs missing/stale short deadline 24-48h, flag prompt fix, maybe block = go fix try again.
- oz claim immediate block prod docs.
- oz claim casu service enumerate all problems across properties, log viewer, properties logs levels, explore at will, advisory prompt autonomous fix.
- oz claim dev fixes autonomous inform milestones; preview fixes brought oz start no confirmation generally unless flipped preview renders main; prod promotion no blockers yes no deploy budget; dev->preview oz approves.
- milestone inform all above: audit/admin/chat/discord-git.


## addendum 2026-12-19 03:44 cst — git enrollment through gh

oz: enrollment into git should also be a thing casu handles, through gh cli, not manual web steps.

casu new/onboarding includes git repo creation, initial commit, remote push, discord git logging setup/evaluation/registration, branch/environment policy, index/docs/tests scaffold committed. workpath: git-enrollment. kb: git-enrollment.

doctor flags: not-in-git, git-no-remote, git-unpushed, git-remote-mismatch, gh auth/repo/remote mismatch, discord-git-logging-unverified where public.

discord git logging: git enrollment includes evaluate #git-log registry vs #git-misc public vs #git-projects, register webhook/feed via casu-gitlog, verify commit appears or report owed. doctor flags public project missing/unverified discord git logging. discord administration tied to casu is possible future plug-in, open, not v1 scope.
