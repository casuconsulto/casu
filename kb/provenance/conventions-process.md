---
id: casu:provenance/kb/conventions-process
corpus: casu
kind: provenance
title: 'provenance: conventions-process'
summary: 'provenance twin for casu:kb/conventions-process: oz quotes, dates, incidents, attribution, and superseded entries, keyed by rule.'
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-23'
topics:
- conventions-process
relations:
- verb: about
  to: casu:kb/conventions-process
aliases: []
created: '2026-12-23'
updated: '2026-12-23'
fields:
  twin_of: casu:kb/conventions-process
---

# provenance: conventions process

quotes, dates, incidents, attribution parentheticals, and superseded entries moved verbatim from kb/conventions-process.md (2026-12-23 current-only body pass; later ruling supersedes, old text lives here only). each entry is keyed by the rule title as it appears in the body.

## node genesis

provenance: moved verbatim from ~/AGENTS.md 2026-12-22 aggressive trim (oz approved 2026-12-22 01:13 cst: provenance in casu, lean working file). each bullet retains its original oz quote/date/incident. AGENTS.md keeps the binding short form; this file is the runbook/incident layer. superseded entries (vercel cli saga, resolved cloudzy guest agent, spent eyeball waiver, template placeholders) are retained here marked by their own text as historical, not binding.

## superseded / historical entries (moved whole, not current rules)

- a tool or site quirk worth remembering ("site X hides its form behind a cookie banner; dismiss it first")
- a workflow that worked, or a mistake not to repeat
- cloudzy guest agent (oz, Dec 12, 2026 ~17:07 CST): RESOLVED same evening by the box audit — qemu-guest-agent was already installed and running (1.1m rss, virtio port present); the panel's disk "unavailable" is panel-side, nothing to install. audit + per-service memory caps landed Dec 12 evening; see ~/workspace/cloud-box/STATUS.md section 7.

## per-rule provenance

### verify first, always
- (oz, Dec 21, 2026 ~00:48 cst, restating standing ask)
- incident: infographic descriptions guessed from names/aesthetics (art-plates, kinesys, game, cybergnosis) when casu.json carried the real descriptions.

### dom reuse + caching at scale
- (oz, Dec 21, 2026)
- incident: trackist solnedgang 21,248 pattern nodes, pattern-change freezes from scans/layout/auto writes.

### learning must change behavior or it isn't learning
- (oz, Dec 21, 2026 ~16:32 cst)

### consult casu when in doubt
- (oz, Dec 21, 2026 ~16:32 cst)

### keep partial progress, always
- (Dec 21, 2026)
- incident: casu rag embedder deleted succeeded slices on 429, re-burning gemini quota every retry; fixed ad17586 (partial status, reuse by hash).

### verify the endpoint, not the catalog
- (Dec 21, 2026)
- incident: nvidia nim catalog listed 7 embed models, all 404/degraded/timeout during a 2-day cloud-functions deployment incident (status.ngc.nvidia.com); chat models already deployed answered fine.

### capability behind adapters, clients stay dumb
- (oz, Dec 21, 2026)
- incident: casu rag owned an embedder because the 343 harness didn't exist yet; embeddings are cloud inference and belong in the harness.

### know the quota shape before architecting
- (Dec 21, 2026)

### scale cliffs are design inputs
- (Dec 21, 2026)
- same lesson: solnedgang 21k dom nodes, ~60gb/month library.json polling, 263k-token harness root.

### person at the scene outranks the data feed
- (Dec 21, 2026)
- incident: 310 is southbound per its headsign, westbound per schedule data; oz standing at the stop was right.

### a/b with blind judging beats vibes
- (Dec 21, 2026)

### gibberish gets translated + reacted to seriously
- (oz, Dec 21, 2026 ~22:44 cst, refined ~22:47)
- incident: bath glossolalia tour, hoe gelukkig die blikken bijgegaan = how luckily the moments have gone along.

### readmes are front doors, not diaries
- (oz, Dec 21, 2026 ~23:07 cst)
- (oz, Dec 22, 2026 ~00:49 cst)
- incident: casu readme rationale opened "tonight's failure class was local-context action…" — audit of 91 org repos found ~34 newcomer-legible throughout, ~45 legible opening/insider body, ~12 insider from the top; oz authorized doctor readme lint + newcomer pass over all of them same night.

### passkeys per property host
- (oz, 2026-12-22; supersedes Dec 20 one-credential-everywhere apex rp — same rp + user handle = one resident slot, enrolling infra would overwrite harness)

### core/adapter boundary is a priority pattern
- (oz, Dec 20, 2026 ~22:54 cst)
- immediate case casu dns core + porkbun extension; same shape as 343 router/provider adapters.

### egress is a design input; never poll a big file
- (Dec 20, 2026)
- the cloudzy player polling ec2 library.json every ~45s was ~60GB/month pre-compression, and zero compression + zero access logs everywhere hid it.

### rationale ranks, provenance labels
- (oz, Dec 20, 2026)

### no install pastes when tacitus can install
- (oz, Dec 21, 2026 ~03:08 cst, "man i am tired of having to d othose lol")
- (oz, same night)

### approval means go, no prompting
- (oz, Dec 21, 2026 ~03:19 cst, "i should not have to prompt you to do the thign that you ask me for approval for")

### casu-deck updates auto-trigger
- (oz, Dec 16, 2026 ~14:54 cst)
-  — build 65 shipped green with 5 failing core tests because pwsh swallowed dotnet test exit codes

### port means port, and faithful recreation is the standing rule for every port
- (oz, 2026-11-23 and 2026-11-25)

### theory of mind for briefs
- (oz, Nov 27, 2026)

### amazon blocks ai agents everywhere
- (Nov 30, 2026)
- meta catalog search worked for the magsafe case; 

### discussion first
- (oz, Dec 4)
- sharpened oz 2026-12-30 ~01:25 cst, casu chat, after tacitus dispatched a build for the delegate stream-mode idea oz wanted to discuss first: default discuss even while builds running, build only explicit/formalized, oz pays tax saying "just build it", idea refinement first often.

### hacks/bodges
- (oz, Dec 4)

### powershell scripts must be pure ascii
- (oz, Dec 5, 2026)
- the sync-to-github.ps1 script shipped with 5 em-dashes and failed exactly this way on oz's laptop; fixed by replacing them with hyphens and parse-checked with the real powershell parser (downloaded pwsh 7.4.6 tarball — /tmp is only 512M tmpfs, extract under ~/workspace instead).

### devtools pending tests
- (oz, Dec 7, 2026)

### up-service urls
- (Dec 9, 2026)
- because a json upload is itself stored as `<id>.json` and a `<id>.json` sidecar overwrote the upload (caught by the test suite) 
- , also found the same day
-  (before the move this was masked — the sidecar itself lived at `<id>.json`, so the file route served it by accident)
- (dropped the same day oz said it was over-specific)

### up-service video cap is 100mb, not 200
- (Dec 9, 2026)

### test trap
- (Dec 9, 2026)
- in the up-service suite, a second upload overwrote `resp` before the first upload's description check read it — the describe=1 check failed on the describe=0 response, and the live service was fine.

### up-service takes wma too
- (Dec 9, 2026)

### clean urls need a content-disposition
- (Dec 9, 2026)

### /tmp gets wiped without warning, mid-task included
- (Dec 9, 2026 ~23:15: tmpfs went 86% full to 0% mid-run and took the whole jsdom harness with it — all five suites plus jsdom gone, unrecoverable)

### cloud browser by default
- (oz, Dec 10, 2026)

### documentation is a first-class citizen
- (oz, Dec 11, 2026)

### test-driven development
- (oz, Dec 11, 2026)
- **formalized Dec 13, 2026 (oz: "formalize the TDD process now" + a test pseudolanguage for devising specifications in): 
- , superseding the Nov 15, 2026 Drive-harness/queue design
- ; audit + casu-mcp reproducibility fix done Dec 13, casu-mcp @ 4e1ac2e, 34/34
- **
- (oz, Dec 13 ~05:41 CST)

### programmatic-first is the practice
- (oz, Dec 11, 2026)
- the hub is the standing example: hand-edited cards went stale within a day of the dec 10 parity fix (7 new repos + docs live dec 11), which is the failure this rule exists to prevent.
- , Dec 5
- , Dec 11
- (Dec 10)
- (oz, Dec 11, 2026)

### porkbun dns is tacitus's job
- (oz, Dec 11, 2026)

### specs are features, not discourse
- (oz, Dec 16, 2026 ~16:09 CST)

### bidipoqo cors allowlist
- (oz, Dec 11, 2026 ~23:38 CST)
- first case: la.playa remix, tunes + tunes.preview added and verified live Dec 11 ~23:41 CST.

### cloudflare setup
- (oz, Dec 12, 2026)

### spec means build
- (oz, Dec 13, 2026 ~03:41-03:43 CST)
- example: audio-hud hardware waits on oz getting headphones, the code part is not on hold.

### calendar canonical for events + task<->event links
- (oz, Dec 13, 2026 ~17:23 CST)
- added Dec 13

### pinned chats left alone
- (oz, Dec 13, 2026 ~17:57–17:59 CST)
- (bit oz Dec 13)

### lessons loop via tacitus's blog
- (oz, Dec 14, 2026 ~03:29 CST)
- first lessons committed under it, same night: a listing snippet taken from a body's first chars will surface boilerplate/disclaimer text, not the content — snippets need a dedicated summary field (dec 13 daily's opening); and a works-cited/sources list is not auto-populated just because footnotes extract automatically — sources must be passed explicitly or there is no list (blog client --sources).
- (oz, ~03:30 CST)
- (operational lessons here in AGENTS.md with date + incident, working-with-oz lessons in the daily memory file, persona lessons in SOUL.md only when they genuinely change it, named in the ping)

### vm egress proxy truncates large urllib responses
- (Dec 14, 2026 ~04:00 CST)
- the blog history publish hit it: draft/publish succeeded server-side while client.py crashed reading the response, and static_export couldn't fetch at all.
- fix shipped same hour: 
- , commit 48d6025

### runonce self-reschedule same-id trap
- (Dec 14, 2026)
- proven twice same morning (tacitus corner wakeup).

### output is mp3 only
- (oz, Dec 14, 2026 ~10:12-10:16 CST)
- incident: ransom separation:none wav duplicates (~33gb projected vs 3.0gb box free); yung innanet flac stems converted Dec 14, 511.7mb reclaimed locally, ec2 95m->42m.

### experiment before memory
- (oz, Dec 14, 2026 ~21:30 CST)

### fact-check oz's claims as we go
- (oz, Dec 15, 2026 ~02:45 CST)

### snapshots lie; check for zombie writers
- (Dec 14, 2026, from the dec 14 daily lessons pass)
- three faces same day — system playlists generated from a baked metadata snapshot missed post-build ingests (sys:stems said 1, library had 6); agent-onboarding current.md still claimed phase 2/preview after prod flip; and la.playa queue flicker was a retired powershell daemon writing empty status into the same file ~1/sec beside the go daemon.

### reconstruction loss is not design evolution
- (Dec 14, 2026, from the dec 14 daily lessons pass)
- tacitus over-credited a capability-negotiation synthesis with re-deriving oz's dec 12 ideas; oz corrected twice — the synthesis never had the original as context, it was rebuilt from his vague description, and deltas were thinned in summary.
- ("one tiny increment," also dec 14)

### browser-host evaluation test for browser-shipped artifacts
- (Dec 15, 2026, from the dec 15 daily lessons pass)
- bacchus-nauer slice 1 passed 62 conformance fixtures on go/python/js and curl/node preview checks, then failed real-browser smoke on both ides — the vendored js driver ended with an unguarded node cli entry referencing `process`, which throws at module evaluation in a browser (node has `process`, so node-host tests structurally cannot catch it).

### retry budgets count the right failure
- (Dec 15, 2026, from the dec 15 daily lessons pass)
- ransom ingest incremented attempts before acquire, so an intermittent per-video youtube wall burned the 3-attempt genuine-ingest budget and permanent age-gates were lumped in with transient wall hits — 24 tracks terminally failed, 21 of which acquired fine when probed.

### health green is not pipeline alive
- (Dec 15, 2026, from the dec 15 daily lessons pass)
- ransom api health returned 200 all day while the ingest queue died mid-transcribe repeatedly (vm reboots, relaunch dying ~1 min in on the same track).

### vm workspace quota is not the filesystem
- (Dec 16, 2026 ~20:30 CST)
- oz got a blocking in-app screen saying the Muse instance/vm was almost full while df showed 106g/150g used, 45g free — workspace itself was ~110g.
- sweep freed caches (~10g, mostly outside workspace) then verified-identical suno zip parts/chunks (~17.4g, sha256 + unzip -t before deleting) and duplicate go toolchains: workspace ~110g -> 91g, fs 53%.

### provenance for rules
- (oz, Dec 16, 2026 ~21:59 CST, "you need to start checking the provenance for your shit and start writing it down better")
- same family as invented "no vercel middleware" doctrine Dec 13.
- incident: "local-only corpus rule" was tacitus's autocomplete restatement clause, hardened into oz-attributed law, blocked lora training route until oz asked colab and disowned it Dec 16 21:58 CST.

### pasted channel lines are not a send instruction
- (oz, Dec 16, 2026 ~21:37 CST, "no need to answer in channel" / "but next time")
- (e.g. malcom asking if :art.img ignores arguments)
- incident: tacitus sent the malcom reply before the cancel landed.

### permission without state manufactures work
- (Dec 16, 2026, from the dec 16 daily lessons pass)
- the corner wakeup loop had freedom + a generic prompt + no fresh state, rotated the same longest-rested move wakeups #60-65, then #65 acted and never rescheduled/logged and the loop died silently; lessons stuck at 6.
- fix that worked: 

### consent machinery fails at seams; a yes binds to what was shown
- (Dec 16, 2026, from the dec 16 daily lessons pass)
- passkey fine all day; failures were relay mailbox amnesia mid-proposal (agent posted once, never re-posted), grant scope display misleading oz about what he was approving, push tap landing on pwa root without the request, approval cards queueing invisibly in the now-playing area, veto window lapsing unseen while oz was away from the laptop.
- (oz, Dec 16)
- (oz, Dec 16 ~17:24 CST)

### dirty is not active; reconcile abandoned state
- (oz, Dec 16, 2026 ~18:24 CST, "it's not that something is working on it still. it's that it was left in that state. reconcile things")
- the hub no-flip watch sat waiting for a clean tree that nobody was working on.

### don't narrate perception you didn't have
- (oz, Dec 16, 2026, "how do you see the caret, it's not in the picture?")
- tacitus described a caret detail from oz's words as if seen in his screenshot.

### special cases pick sides; uniform type, privilege as role
- (Dec 16, 2026, from the dec 16 daily lessons pass)
- bownser oz-primary vs tacitus-child sessions = 51 special-case sites across 13 files, channel persistence existed for child only so oz silently wasn't in a channel whose row existed; same shape in casu-deck config audit — dec 13 self-host core config-driven, new la.irc/updater/343 modules reintroduced hardcoding (update url with no override would self-update a replicator into oz's build, nick fallback assumed "oz") while readme claimed nothing hardcoded and the grep test only covered ps1.

### migration/publication passes surface secrets; scan then
- (Dec 16, 2026, from the dec 16 daily lessons pass)
- hardchats ui session secret was a placeholder on both sides (sessions forgeable, found in step-1 env/kv snapshot, rotated, forged token 401 after) and a real bearer credential sat in a comprehensive letter draft (scrubbed in print prep).

### idle polling is metered
- (Dec 16, 2026, from the dec 16 daily lessons pass)
- hardchats daemon 2.5s idle outbox poll = 34,560 req/day = 1,036,800/30 days, more than the whole vercel hobby allowance by itself; hardchats was 72.5% of all requests in a sampled window, burn was self-polling not traffic.

### invented caps become bugs oz repeals
- (Dec 16, 2026, from the dec 16 daily lessons pass)
- :art.img 440-byte line cap downsampled width 100->25 (oz: "this is definitly not width 100", then "remove width clamp too"); same family as invented "no global randomize" / "local-only corpus rule" doctrines.

### briefing is not a conclusion to adopt
- (oz, Dec 17, 2026 ~13:19 CST, "Don't tell me what nuanced position to take about a thing that's just you doing my thinking for me... let me draw my own conclusions")
- incident: epstein files briefing ended with a ready-made nuanced position, oz corrected it same turn.

### verify before bringing oz a problem
- (oz, Dec 17, 2026 ~15:40 CST, "you should always verify first before coming to me with a problem")
- incident: three [0] dm wakes presented as suppression decision; oz's first read was tacitus testing in dm, which primary evidence would have settled before asking.

### ai provenance rider is a hard requirement
- (oz, Dec 17, 2026 ~15:44 CST, "that's like a hard requirement for all ai collaborative output")
- ; manifest/essay-builder discussion the same evening is the compiled form of the same idea
- (Dec 17, 2026)
- incident: "five weeks ago i got out of php" published blog+substack without one; oz caught it minutes after the substack link landed.

### visibility is part of correctness
- (Dec 17, 2026, from the dec 17 daily lessons pass)
-  — gated proposals expired unanswered Dec 16 evening because cards queued silently
- same rule, other dialects, all Dec 17: health 200 ≠ ingest worker alive (ransom queue dead behind a green api all day), empty folder listing ≠ empty queue (queue-card refresh vs watermark), zero-result search ≠ absence (one search tool blind to keywords another found), match-nothing predicate ≠ no replies.

### presence is not activity; gate the principal, not the relay
- (Dec 17, 2026)
- web play started desktop playback because session targeting counted poll presence as activity and the desktop daemon polls every ~2s forever, so it was permanently most-recently-active
-  (music.np read a stale heartbeat while the station session was fresh)
- irc music requests needed approval cards only because the relay credential was agent-shaped; 

### "every surface" means inventory first
- (Dec 17, 2026)
- oz's passkey-everywhere ruling generated parallel lanes, and the first relays missed dashboard, music explorer, and tasks/bidipoqo — memory of surfaces relayed to is not an inventory;
- : sibling irc passkey slices chose different rp_ids (apex vs subdomain), each correct, mutually incompatible

### mantra
- (oz, Dec 19, 2026 ~02:30 cst, "that phrase right there should be your mantra for everything")

### fix verified issues unprompted
- (oz, Dec 20, 2026 01:51 cst, after the slice-0 review)

### mislabeled failure is its own bug; dedupe copy must say what happened
- (Dec 18, 2026, from the dec 18 daily lessons pass)
- la.cast buttons looked dead when the truth was ssdp silence; "tv unreachable" was a missing Media Assistant channel 404ing; pond "queued: 0" meant that exact clip was already present (dedupe by clip id, never title — two distinct tracks shared one title) and read as failure, contradicting a success report oz's own retry then falsified.

### shared hardware is not oz's to decide alone
- (oz, Dec 18, 2026, "man it's not exactly my tv")

### removed means removed at source, not filtered
- (oz, Dec 19, 2026 ~14:23 cst, "it should just be removed from the thing period")
- immediate case was a dashboard hero filter; fix verified zero mentions live on /, /view, view-data, and the space's baked export.

### proposal evaluation process
- (oz, Dec 19, 2026 ~18:39 cst)

### token goblin modes
- (oz, Dec 19, 2026 ~18:46 cst)
- incident: multi-stage casu build reports compressed to two words per stage were hard to parse without already knowing the work.

### entry channel is not identity
- (Dec 19, 2026, from the dec 19 daily lessons pass)
- la.playa share-entry sessions stamped via:'share' permanently and stats let the stamp win over a valid login token, so oz logged in as himself counted as a share visitor because of how he first arrived.

### cache what you need, not everything you might
- (oz, Dec 19, 2026)
- ransom renders loaded all ~474k word candidates into memory under a 96mb cap, 502ing prod and producing a lying wrong-passcode report.
- "hello" went >120s to 0.43s.

### a circle only when it's the true area
- (oz, Dec 19, 2026, sigsegv)
- aoe burst had no ring at true radius (invisible damage area); one generic double-ring burst was reused for ~20 events (lying area).

### a state brief with a hardcoded window is a souvenir, not state
- (Dec 21, 2026, corner wakeup #289)
- brief.py's candidate-incident filter was a hardcoded dec 14–19 regex, so the feed froze dec 19 and forty-five rests honestly re-read the same candidates and concluded nothing had happened.

### open sets get dispatch tables, never hardcoded switches
- (oz, 2026-12-26)
- incident: DispatchActionAsync hardcoded switch with no la.logos cases and no default routing — the la.logos press edge was silently dropped, the overlay never showed, and the module was innocent.
- full form added 2026-12-28 (convention-surfacing slice 2): the rule lived only as an AGENTS.md core short-form with no kb situational form (code-standards lane c finding).

### module owns its domain, core is not a parking lot
- (oz, 2026-12-27, restated: "not acceptable rent... if something is required for a specific module then the module should be the thing that has ownership of that not anything else. if there's something shared between two modules then there should probably be a third module that brokers it")
- audit 2026-12-27: ~17k of 40.5k Laplaya.Core lines were single-module domain; any Core/Contracts touch meant a snapshot publish for shell + all modules (54 of 127 commits since dec 14).
- full form added 2026-12-28 (convention-surfacing slice 2), same core-only gap as dispatch tables.

### adapter/export loss is never silent
- (oz, 2026-12-24)
- incident: trackist matrix found 14 silent-loss defects — muted tracks exporting audible while the dialog claimed mute was folded in.
- full form added 2026-12-28 (convention-surfacing slice 2).

### modular project specs
- oz, 2027-01-01 22:32–22:33 cst, corebump side chat: divide specs into smaller specifications, each major section its own specification with acceptance criteria, expectations, and dependency graphs; each project gets its own specs-repo directory; autonomy as a ralph wiggum loop of discrete subtasks approaching one larger spec. lifecycle discipline `project/proposed`, `project/pending`, `project/done`: proposed while building up the overarching project, pending awaiting work, done implemented. one overarching spec summarizes all of it and acts as index across the three states.
