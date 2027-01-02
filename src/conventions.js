/**
 * conventions: convention-surfacing slice 2 (spec
 * casu-convention-surfacing, oz approved 2026-12-22; build relayed
 * oz-authorized 2026-12-28). deterministic task-type -> short-form
 * map over the ratified kb conventions; output capped ~2kb, ordered
 * hard gate > rule > preference, union/dedupe across task-types.
 * every entry carries a provenance label + kb pointer, and doctor
 * verifies the pointer anchor still exists in the kb file, so the
 * short-form layer cannot silently drift from the full form.
 *
 * `code` and `direction` task-types are the code-standards
 * playbook's delivery slots: they surface only already-ratified
 * conventions. candidate playbook entries do not surface until oz
 * adjudicates them; adjudication adds entries here + kb full form.
 *
 * minimal forms (oz 2026-12-28): every entry also carries a minimal
 * form, rule + mechanism + exception, 200-450 chars, no provenance or
 * incident, for context-scarce surfacing where the one-liner is too
 * thin. briefs surface short, tx/session start surfaces minimal
 * (--minimal, 8192b cap, oz ruling 2026-12-28), deep reads go to the kb full form, which
 * stays source of truth. doctor pins presence + length bounds.
 *
 * miss log (slice 3 pulled forward, minimal): append-only jsonl at
 * snapshots/convention-misses.jsonl; record entry id + whether it
 * was surfaced when a convention is violated or oz corrects a
 * repeat. mechanism upgrade (text -> verb -> hook -> doctor) is
 * decided on this evidence, per spec evaluation.
 */
import { existsSync, readFileSync, appendFileSync, mkdirSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { GENERATED_ENTRIES } from "./conventions-generated.js";
import { parsePlaybook } from "./playbook-entries.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const MISS_LOG_REL = "snapshots/convention-misses.jsonl";
export const OUTPUT_CAP_BYTES = 2048;
export const SHORT_MAX = 240;
export const MINIMAL_MIN = 200;
export const MINIMAL_MAX = 450;
export const MINIMAL_CAP_BYTES = 8192;
export const AGENTS_FLAG_BYTES = 30 * 1024;
export const AGENTS_HARD_BYTES = 40 * 1024;

const P = "kb/conventions-process.md";
const D = "kb/conventions-deploy.md";
const G = "kb/conventions-git-ssh.md";
const U = "kb/conventions-ui.md";
// provenance shorthand: twin holds oz quotes/dates/incidents.
const oz = (_twin) => "oz"; // twin at kb/provenance/<same basename>

/** entry: [id, strength, short-form, kb file, kb anchor, provenance] */
const RAW = [
  // deploy
  ["prod-direct-default", "gate", "prod-direct default estate-wide: work on prod, deploys as feature sets settle, rollback=revert; preview opt-in per project", D, "prod-direct default", oz("conventions-deploy.md")],
  ["driver-token-observed-live", "gate", "deploys only through deploy-budget driver, manifests only; success = minted token observed live on the surface oz hits", D, "all deployments go through the deployment driver", oz("conventions-deploy.md")],
  ["vercel-out", "gate", "vercel is out; driver process is the route — brief ships from driver + registry manifests, never stale shape", D, "vercel is out; driver process is the route", oz("conventions-deploy.md")],
  ["og-every-subdomain", "gate", "every new subdomain gets unique 1200x630 og treatment from its own copy; verify tags + image live with curl", D, "opengraph treatment", oz("conventions-deploy.md")],
  ["embed-identity-gate", "gate", "web projects declare embed/og identity at scaffold; doctor/deploy validates declaration + output + asset; prod block public web", D, "embed/og identity is a deploy gate", oz("conventions-deploy.md")],
  ["deploys-are-tacitus-job", "rule", "deploys and porkbun dns are tacitus's job — never ask oz to deploy or offer it as his option", D, "deploys are tacitus's job", oz("conventions-deploy.md")],
  ["new-projects-dev-tier", "rule", "one property, dev/preview/prod channels inherent from birth; dev deploy anytime; promotion = channel=prod, when oz call", D, "new projects get a property at start", oz("conventions-deploy.md")],
  ["preview-switch-opted-in", "rule", "no switch flip: per-visitor ?env + cookie, default prod, pill carries exit; promotion channel=prod", D, "preview channel inherent like dev/prod", oz("conventions-deploy.md")],
  ["static-fallback", "rule", "meaningful surfaces keep a standalone static fallback from same renderer/data, stamped, verified, not deployed", D, "static fallback variant for everything", oz("conventions-deploy.md")],
  ["verify-purpose-surface", "rule", "verify the exact route/content oz will eyeball, not just deploy health; reveal-gated content out of initial dom", D, "verify the purpose surface, not just the deploy", oz("conventions-deploy.md")],
  ["contract-tests-cross-seam", "rule", "two-component protocols get a test crossing the real seam with real field names; built is not deployed", D, "contract tests cross the seam; built is not deployed", oz("conventions-deploy.md")],
  ["cache-skew", "rule", "new js tolerates old html, asset urls versioned; works-after-reopen is a cache-skew bug in the ship", D, "cache skew is a deployment state", oz("conventions-deploy.md")],
  ["kv-to-sqlite", "rule", "kv rehomes to per-service typed sqlite (wal, fts5 where search matters), no shim as permanent architecture", D, "kv -> per-service sqlite, no shim", oz("conventions-deploy.md")],
  ["autonomous-prod-direct", "rule", "background bug work lands prod-direct when no blockers (tests, regressions, owed eyeball, keep-in-dev)", D, "autonomous bug work prod-direct", oz("conventions-deploy.md")],
  ["module-update-not-release", "rule", "module update is not a whole-product release: own channel + build history, merge over snapshot, stale never downgrades", D, "a module update is not a whole-product release", oz("conventions-deploy.md")],
  ["auto-deploy-morning-only", "rule", "auto-deploy crons morning only; daytime deploys need oz approval before they run", D, "auto-deploy crons: morning only", oz("conventions-deploy.md")],
  ["toys-tier", "preference", "prototypes live at <name>.toys.casuconsulto.click, project-shaped from birth; needing a backend is the promotion signal", D, "toys tier", oz("conventions-deploy.md")],
  // git / ssh
  ["git-from-start", "gate", "git repo from project start, commits at every substantial feature; no days of history-free building", G, "git from the start", oz("conventions-git-ssh.md")],
  ["every-project-github-repo", "rule", "every project gets a casuconsulto-org github repo when the build starts, no exceptions", G, "every project becomes a github repo", oz("conventions-git-ssh.md")],
  ["discord-git-feed", "rule", "new repo evaluated for discord git feed same turn; private/archived/fork never hooked, fail-closed", G, "new repo → discord git feed evaluation", oz("conventions-git-ssh.md")],
  ["commit-cadence-feature-set", "rule", "commits batched per feature set: one coherent capability/fix, tests green, deployable alone; push at settle", G, "commit cadence: batched per feature set", "oz 2026-12-23"],
  ["push-frequency", "rule", "push frequently; local-only is not done; blocked push named to oz same turn", G, "push frequency", oz("conventions-git-ssh.md")],
  ["repos-public-code-first", "rule", "repos public code-first; private only for named sensitive content; data ingested outside git", G, "repos are public, code-first", oz("conventions-git-ssh.md")],
  ["tests-live-in-repos", "rule", "test suites published in the repo with proper coverage; verification claims cite the suite", G, "tests live in the repos", oz("conventions-git-ssh.md")],
  ["specs-repo-same-turn", "rule", "every spec lands in casuconsulto/specs same turn, secret-scanned, committed, pushed", G, "specs repo", oz("conventions-git-ssh.md")],
  ["infra-units-in-repo", "rule", "service/unit/tunnel definitions committed in a repo, never only on a box", G, "infra unit definitions live in a repo", oz("conventions-git-ssh.md")],
  ["casu-ssh-route", "rule", "ssh via `casu ssh` (list|ensure|doctor|git-env); tacitus343 ssh, ozmos343 https; explicit key env, never repo core.sshCommand", G, "git pushes from the vm", oz("conventions-git-ssh.md")],
  ["ssh-cloudzy-route", "rule", "box ssh: port 22 user tacitus explicit key, proxycommand none; /home/hatch/.ssh/config is never read (agent runs root)", G, "ssh to the cloudzy box", oz("conventions-git-ssh.md")],
  ["sshd-22-only", "rule", "cloudzy sshd is 22-only, unit ssh.service; verify new ssh on 22 before calling it done", G, "sshd on the cloudzy box is 22-only", oz("conventions-git-ssh.md")],
  ["no-bownser-restart", "gate", "no bownser daemon restart unless genuinely necessary; watcher/client fixes first, restart named + oz call", G, "no bownser daemon restart unless genuinely necessary", oz("conventions-git-ssh.md")],
  // ui
  ["mobile-first", "gate", "mobile-first + sensible desktop every project, early: core surface mobile, plumbing expandables, no overflow at 390px", U, "mobile-first + sensible desktop, every project", oz("conventions-ui.md")],
  ["autocomplete-never-off", "gate", "never autocomplete=off; password fields current/new-password, other inputs omit; bitwarden detect-save first login", U, "autocomplete: never put", oz("conventions-ui.md")],
  ["mockup-wording", "gate", "finished surfaces oz reads carry no mockup wording or implementation leaks; dead features wired or removed, not named", "kb/mockup-wording.md", "production ui does not narrate how it is built", "oz 2026-12-22, scope widened 2026-12-23 (twin kb/provenance/mockup-wording.md)"],
  ["expandable-settings", "rule", "settings over 2-3 items go in click-to-expand sections; approve interface explores past/pending approvals", U, "expandable settings pattern", oz("conventions-ui.md")],
  ["drag-drop-uploads", "rule", "every upload surface supports drag and drop, not just a picker", U, "drag and drop", oz("conventions-ui.md")],
  ["theme-selector-everywhere", "rule", "theme/palette/font selector every hub property; themes reskins, palettes sub-themes, font follows, override sticks", U, "theme + palette + font selector everywhere", oz("conventions-ui.md")],
  ["lowercase-typography", "rule", "lowercase typography site-wide in display/title copy, og included", U, "lowercase typography site-wide", oz("conventions-ui.md")],
  ["panel-layout", "rule", "page never sideways-scrolls; redesign before contained scroll; collapsed count badges, search+filter, state-aware auth buttons", U, "panel/mobile layout rules", oz("conventions-ui.md")],
  ["collapsible-pagination", "gate", "collapsible sections + pagination mandatory: growable sections collapse with count badges, card/row lists paginate bounded with prev/next + position, never an unbounded card wall", U, "collapsible sections + pagination mandatory", "oz 2026-12-29"],
  ["vertical-cards-not-default", "rule", "vertical expanding-card stacks are not the mobile default; scrolling is for text, not interface; switch units instead", "kb/visual-standards.md", "vertical cards are not the primary mobile aesthetic", "oz 2026-12-23"],
  ["static-first-surfaces", "rule", "judge/elicit/review surfaces static-first, all items in markup, js enhancement only; prefer real dev web surface", U, "static-first judge/elicit/review surfaces", oz("conventions-ui.md")],
  ["subdirectory-absolute-assets", "rule", "subdirectory apps use absolute asset paths from root, never relative", U, "subdirectory apps", oz("conventions-ui.md")],
  ["contenteditable-caret", "rule", "contenteditable caret counted the same way it is restored: text chars plus one per line div", U, "contenteditable editors", oz("conventions-ui.md")],
  ["google-fonts-spaces", "preference", "space hangs loading fonts.googleapis: strip external fonts, system/self-hosted woff2, check first", U, "Google Fonts breaks spaces", "inference, untested"],
  // process / direction
  ["verify-first", "gate", "verify first, always: registry/source/live endpoint/git log before asserting; memory is a pointer, never the check", P, "verify first, always", oz("conventions-process.md")],
  ["one-business-week", "rule", "one business week = 5 mon-fri days, weekends skip, 5-7 calendar", P, "one business week", "oz 2026-12-28"],
  ["seq-sequenced", "gate", "oz \"seq\" = sequenced: one at a time, first item + hypothesis, wait, never dump list", P, "seq means sequenced", "oz 2026-12-28"],
  ["discussion-first", "gate", "default discuss even while builds run; build only explicit/formalized, oz pays tax saying just build it", P, "discussion first", "oz 2026-12-30"],
  ["objective-acceptance-criteria", "gate", "specs define objective checkable acceptance criteria up front; done = criteria pass with evidence, not oz approval", P, "objective acceptance criteria", "oz 2027-01-01, stolen from berserker"],
  ["ui-discussion-stage", "gate", "builds needing visual representation get a ui discussion stage before presentation is built: mockups/sketches oz approves/steers, approved direction steers presentation; first-class, sketches labeled never shipped", P, "ui discussion stage", "oz 2027-01-01"],
  ["modular-project-specs", "gate", "specs discrete not monolithic: project dir with proposed/pending/done, overarching index, section specs with expectations/deps/acceptance, dependency graph", P, "modular project specs", "oz 2027-01-01"],
  ["work-in-tx-session", "gate", "all work in a casu tx session: open tx before work, delegate briefs require tx + tx/progress reporting at phase changes, close seals feature auto-commit/push", P, "work in a casu tx session", "oz 2027-01-01"],
  ["spec-means-build", "gate", "formalized spec = build, no second go; edges amended as build teaches", P, "spec means build", oz("conventions-process.md")],
  ["briefing-not-conclusion", "gate", "briefing: facts, proven vs alleged, competing reads, stop", P, "briefing is not a conclusion to adopt", oz("conventions-process.md")],
  ["pasted-lines-not-send", "gate", "pasted channel lines are not a send instruction; discuss here unless oz says send", P, "pasted channel lines are not a send instruction", oz("conventions-process.md")],
  ["ai-provenance-rider", "gate", "every public ai-collaborative output carries a granular ai provenance rider, checkpoint in the publish path", P, "ai provenance rider is a hard requirement", oz("conventions-process.md")],
  ["consent-yes-binds-shown", "gate", "a yes binds to what was shown; scope shown = scope consented; veto lapse audited, never fake yes", P, "consent machinery fails at seams", oz("conventions-process.md")],
  ["visibility-is-correctness", "gate", "unseen approval = denial; toast first; silence/expiry is not refusal until visibility is proven", P, "visibility is part of correctness", oz("conventions-process.md")],
  ["consult-casu", "rule", "consult casu in doubt: registry/kb/rag/doctor/reports before guessing/asking", P, "consult casu when in doubt", "oz 2026-12-21"],
  ["eyeballs-never-block", "rule", "eyeballs never block: owed checks named+tracked, work continues", P, "eyeballs never block progress", oz("conventions-process.md")],
  ["approval-means-go", "rule", "approval means go: poll status, start on grant", P, "approval means go, no prompting", oz("conventions-process.md")],
  ["proposal-evaluation", "rule", "proposal: reconstruct, evaluate already/partial/missing/conflicts first", P, "proposal evaluation process", oz("conventions-process.md")],
  ["fact-check-oz", "rule", "fact-check oz checkable claims; label interpretation", P, "fact-check oz's claims as we go", oz("conventions-process.md")],
  ["verify-before-problem", "rule", "verify vs primary evidence before bringing oz a problem", P, "verify before bringing oz a problem", oz("conventions-process.md")],
  ["fix-verified-unprompted", "rule", "verified defect: fix/test/commit/push/rollback; not flips/sends", P, "fix verified issues unprompted", oz("conventions-process.md")],
  ["invented-caps-labeled", "rule", "invented caps labeled inference, never oz law", P, "invented caps become bugs oz repeals", oz("conventions-process.md")],
  ["provenance-for-rules", "rule", "rules carry oz exact words + date, or labeled tacitus inference unratified; check before citing a rule to block work", P, "provenance for rules", oz("conventions-process.md")],
  ["gibberish-translate-collect", "rule", "gibberish translated+reacted seriously, never instruction; foreign noise collected", P, "gibberish gets translated + reacted to seriously", oz("conventions-process.md")],
  ["specs-are-features", "rule", "specs are features not discourse; musings captured labeled unverified elsewhere, never spec facts", P, "specs are features, not discourse", oz("conventions-process.md")],
  ["readme-front-door", "gate", "readmes are front doors: zero-context reader, what/does/operates/structure/run, jargon glossed; maintain as you go", P, "readmes are front doors, not diaries", oz("conventions-process.md")],
  ["documentation-first-class", "rule", "documentation first-class: docstrings on public surfaces, why-comments, docs technical / wiki personal", P, "documentation is a first-class citizen", oz("conventions-process.md")],
  ["calendar-canonical", "rule", "dated commitments are google calendar events, deduped, lowercase, no invented times; task-event links both ways", P, "calendar canonical for events", oz("conventions-process.md")],
  ["runonce-self-reschedule", "rule", "runonce self-reschedule: fresh suffixed id per fire; parent verifies enabled + next_run", P, "runonce self-reschedule same-id trap", oz("conventions-process.md")],
  ["idle-polling-metered", "rule", "idle polling is metered: pubsub/outbox/websocket preferred; audit poll intervals against quota", P, "idle polling is metered", oz("conventions-process.md")],
  ["permission-needs-state", "rule", "autonomous loops need readable state brief + schedule surviving own execution; next alarm before acting", P, "permission without state manufactures work", oz("conventions-process.md")],
  // code tactics (ratified only; playbook candidates await adjudication)
  ["dispatch-tables-open-sets", "gate", "open sets get dispatch tables, never hardcoded switches; unknown value fails loud, never silent fall-through", P, "open sets get dispatch tables", "oz 2026-12-26"],
  ["module-owns-domain", "gate", "module owns its domain, core is not a parking lot; shared logic gets a third broker module naming capabilities", P, "module owns its domain", "oz 2026-12-27"],
  ["core-adapter-boundary", "rule", "core domain only, adapters translate, no provider shapes leak; second provider = new adapter, shadow first", P, "core/adapter boundary is a priority pattern", oz("conventions-process.md")],
  ["capability-behind-adapters", "rule", "capability behind adapters, clients stay dumb", P, "capability behind adapters, clients stay dumb", oz("conventions-process.md")],
  ["laziness-default-backend", "rule", "laziness default backend: nothing loaded at once, on-demand/lazy/idle-eviction; frontend may load eager, backend never", "kb/laziness.md", "laziness is the default backend design pattern", "oz 2026-12-23"],
  ["tdd-oz-test-is-spec", "rule", "oz's failing test is the spec, never weaken quietly; feature-set intake list, coverage, slices", P, "test-driven development", oz("conventions-process.md")],
  ["retry-budgets-right-failure", "rule", "retry budgets count the right failure: intermittent/external own counter, permanent fails immediately with reason", P, "retry budgets count the right failure", oz("conventions-process.md")],
  ["scale-cliffs-design-inputs", "rule", "scale cliffs are design inputs: measure the big number early (dom, egress, chunks, context)", P, "scale cliffs are design inputs", oz("conventions-process.md")],
  ["quota-shape-first", "rule", "know quota shape before architecting: per-minute lanes vs daily buckets vs credits want different rotation/backoff", P, "know the quota shape before architecting", oz("conventions-process.md")],
  ["snapshots-lie-zombie-writers", "rule", "snapshots lie; check zombie writers: generate from live or stamp staleness; version counters need boot ids", P, "snapshots lie; check for zombie writers", oz("conventions-process.md")],
  ["health-green-not-alive", "rule", "health green is not pipeline alive: watchdog progress counters, not the health endpoint", P, "health green is not pipeline alive", oz("conventions-process.md")],
  ["mislabeled-failure-is-bug", "rule", "mislabeled failure is its own bug: error names the missing piece, already-here is not failed, dedupe by id", P, "mislabeled failure is its own bug", oz("conventions-process.md")],
  ["special-cases-pick-sides", "rule", "special cases pick sides: uniform type, privilege as role/config; readme claims get a test covering all code", P, "special cases pick sides", oz("conventions-process.md")],
  ["keep-partial-progress", "rule", "batched jobs persist succeeded slices, resume by hash/id; failure costs the slice, never the run", P, "keep partial progress, always", oz("conventions-process.md")],
  ["cache-what-you-need", "rule", "cache what you need, not everything you might", P, "cache what you need, not everything you might", oz("conventions-process.md")],
  ["browser-host-evaluation", "rule", "browser-shipped artifacts tested in a browser-like host without process global; node parity is not browser proof", P, "browser-host evaluation test", oz("conventions-process.md")],
  ["dom-reuse-at-scale", "rule", "dom reuse at large scale: cached refs, in-place updates, delegated events, no per-frame scans/layout reads", P, "dom reuse + caching at scale", oz("conventions-process.md")],
  ["egress-design-input", "rule", "egress is a design input; never poll a big file; snapshot-once + pubsub deltas", P, "egress is a design input; never poll a big file", oz("conventions-process.md")],
  ["programmatic-first", "rule", "programmatic-first: registry/db/api rendered on demand; static redeploy suspicion named; registry site-wide shared", P, "programmatic-first is the practice", oz("conventions-process.md")],
  ["adapter-loss-never-silent", "rule", "adapter/export loss is never silent: unrepresentable feature named at export, ui claim matches bytes", P, "adapter/export loss is never silent", "oz 2026-12-24"],
  // auth / pet / audio
  ["passkeys-per-host", "gate", "passkeys per-host rp (property host, preview/dev each own), residentKey required, passcode bootstrap/fallback", P, "passkeys per property host", "oz 2026-12-22"],
  ["pet-parity-bidirectional", "rule", "desktop-web pet parity bidirectional, exceptions named not faked, shared cat-* act ids", U, "desktop↔web pet parity is bidirectional", oz("conventions-ui.md")],
  ["deck-module-boundary", "rule", "own window/headless = hotswappable module; keybinds unregister before register; per-artifact build history", U, "casu-deck module boundary rule", oz("conventions-ui.md")],
  ["la-playa-means-both", "preference", "la.playa means deck module + web player both unless context disambiguates", U, "la.playa means both", oz("conventions-ui.md")],
  ["mp3-only-derived-audio", "rule", "derived audio output mp3 only 128kbps; sources untouched format", P, "output is mp3 only", oz("conventions-process.md")],
  ["waveform-48-peaks", "preference", "staged audio waveform from 48 peaks, 10mb decode cap, silent fallback to chip", D, "audio waveform preview", oz("conventions-deploy.md")],
  ["up-service-clean-urls", "rule", "up-service clean urls no port /img /audio /txt, caps, wma, content-disposition inline filename", P, "up-service urls", oz("conventions-process.md")],
  ["ios-audio-file-type", "rule", "ios files app reports no type for audio: accept by extension, server validates content", G, "ios files app reports no type for audio files", oz("conventions-git-ssh.md")],
];

/** minimal forms by entry id: rule + mechanism + exception. */
const MINIMAL = {
  "adapter-loss-never-silent": "adapter and export loss is never silent: when a feature cannot be represented in the target format, it is named at export time, and any ui claim about the export matches the bytes actually produced. absence findings are pinned as todo tests, never dropped quietly. a muted track exporting audible while the dialog claims mute was folded in is the shape of the defect.",
  "ai-provenance-rider": "every public ai-collaborative output carries a granular ai provenance rider at the end: what oz brought, what the ai brought, specific rather than boilerplate. the rider is a checkpoint in the publish path, not an afterthought added when remembered. private drafts and internal notes are exempt; anything published under his name with ai collaboration is not.",
  "approval-means-go": "approval means go, with no further prompting: poll approval status and start immediately on grant. asking again after approval, or narrating intent instead of starting, is friction oz has already removed. the approval covers what was shown; work inside that scope proceeds without a confirmation round, and only a genuine scope change comes back for a new yes.",
  "auto-deploy-morning-only": "auto-deploy crons run in the morning only. a daytime deploy needs oz's approval before it runs, because an unattended midday change lands while he is using the surfaces. manual deploys tacitus runs and verifies live are unaffected; the restriction is on scheduled unattended deploys firing outside the morning window.",
  "autocomplete-never-off": "never set autocomplete=off on any input. password fields declare current-password or new-password so password managers can fill and save correctly; other inputs omit the attribute and let the browser do its job. bitwarden detect-save on first login is the pattern; do not hand-create vault entries to work around a form that fights the manager.",
  "autonomous-prod-direct": "background bug work lands prod-direct when there are no blockers: no failing tests, no regressions, no owed eyeball check that gates it, no unapproved incomplete work, no keep-in-dev marker, no dirty source, no migration conflicts. any blocker present means the work waits or goes to the opted-in preview where one exists; blockers are named, not silently routed around.",
  "briefing-not-conclusion": "a briefing is not a conclusion to adopt: present facts, proven versus alleged, and competing reads, then stop. no suggested position smuggled in as summary. oz decides; the briefing's job is to make the decision decidable, with sources and uncertainty labeled, not to pre-decide it and present the decision as the obvious reading of the evidence.",
  "browser-host-evaluation": "browser-shipped artifacts are tested in a browser-like host without a process global; node parity is not browser proof. code that passes in node can still die on a missing global, a different module shape, or a dom assumption. the test host must resemble the shipping host closely enough that the failures it cannot catch are named, not assumed away.",
  "cache-skew": "new js must tolerate old html and asset urls are versioned, because caches serve mixed generations during and after a deploy. if a surface only works after a reopen or hard refresh, that is a cache-skew bug in the ship, not user error. design the new bundle to detect and survive the old shell rather than requiring a clean cache to function.",
  "cache-what-you-need": "cache what you need, not everything you might: a cache justified by a measured hot path, with an invalidation story, beats speculative caching of everything reachable. every cached thing is a staleness risk and a memory cost. if the need is hypothetical, the cache is debt; measure first, then cache the specific thing the measurement indicts.",
  "calendar-canonical": "dated commitments live on google calendar, deduped, lowercase, with no invented times; oz is awake around noon, so mornings are not scheduled unless he asks. task and event link in both directions so neither record orphans. registering a commitment anywhere else without the calendar entry is a miss, because coming-up surfaces are calendar-fed.",
  "capability-behind-adapters": "capability sits behind adapters and clients stay dumb: the client asks for a capability by contract, the adapter decides how a provider fulfills it. this keeps provider churn, auth shapes, and rate limits on one side of the seam. a client that knows provider internals has already leaked the boundary and will break on the second provider.",
  "casu-ssh-route": "ssh goes through casu ssh (list, ensure, doctor, git-env) rather than hand-rolled invocations. tacitus343 pushes via ssh, ozmos343 via https. when an explicit key is needed, set GIT_SSH_COMMAND with the key path in the environment; never set repo core.sshCommand, which hatch-git strips. box work runs as sudo -u oz git so files stay oz-owned.",
  "commit-cadence-feature-set": "commits batch per feature set: one coherent user-visible capability or fix, tests green, deployable alone. not per-file and not per-tweak; wip checkpoints stay local and squash or roll up before push where sensible. push at feature-set settle, local-only is not done, and a blocked push is named the same turn. spec and discussion churn batches at milestones.",
  "consent-yes-binds-shown": "a yes binds to what was shown: scope shown is scope consented, and consent does not stretch to adjacent actions, larger scope, or later additions. proposals re-post idempotently so a repeated card is the same ask, not a new one. a veto lapse is audited as auto-approved, never recorded as a yes oz gave. approval cards push to laptop and phone.",
  "consult-casu": "consult casu when in doubt: registry, kb, rag, doctor, and delegate reports before guessing, asking, or re-deriving. casu is the knowledge store that survives any single agent; when casu does not know, that is a gap to fill there, not a reason to improvise. project state, process, provenance, and prior decisions all check casu first.",
  "contenteditable-caret": "in contenteditable editors, count the caret position the same way it is restored: text characters plus one per line div. counting one way and restoring another drifts the caret by a line boundary every edit. save and restore must share one counting convention, tested across multi-line content, not just single-line typing.",
  "contract-tests-cross-seam": "any protocol between two components gets a test that crosses the real seam using the real field names each side actually sends and reads. built is not deployed: passing local tests says nothing about the deployed surface until the deployed version is checked. mocked counterparts that encode the same wrong assumption on both sides do not satisfy the seam test.",
  "core-adapter-boundary": "core holds domain only; adapters translate provider shapes at the boundary and no provider shape leaks into core. a second provider means a new adapter, shadow first, no flag day. adapter or export loss is never silent: an unrepresentable feature is named at export and the ui claim matches the bytes actually produced.",
  "deck-module-boundary": "in casu-deck, anything with its own window or headless surface is a hotswappable module; keybinds unregister before they register so reloads do not stack handlers. each artifact carries its own build history. new modules are developed as modules from day one, never standalone shells, and modules declare dependencies with lifecycle that the host supervises.",
  "deploys-are-tacitus-job": "deploys and porkbun dns changes are tacitus's job, never a step or an option handed to oz. do the deploy, verify it live, and report proof level and rollback. the only oz-facing parts are genuine choices like promotion or a canonical flip; the mechanics of shipping, dns records, and verification never wait on him doing them himself.",
  "discord-git-feed": "a new repo is evaluated for the discord git feed the same turn it is created: registry property repos go to the #git-log forum, public non-registry repos to flat #git-misc, and #git-projects carries the discussion post. private, archived, and fork repos are never hooked and private names never reach the public server, fail-closed, absent an explicit oz override.",
  "discussion-first": "default to discussing, even while builds are running; a running build does not convert new ideas into build orders. when oz floats an idea or is uncertain, restate and refine it with him; do not implement. build only on explicit instruction or a formalized spec. oz pays the tax of saying just build it when that is the case; often the idea needs refining first.",
  "dispatch-tables-open-sets": "open sets get dispatch tables, never hardcoded switches: anything growing by declaration, module actions, commands, tenants, routes through a registry populated by declaration, and an unknown value fails loud, never silent fall-through. the trigger is growth itself; the second or third case added to a switch is the point to convert. closed sets like gesture states may switch, with compiler exhaustiveness.",
  "documentation-first-class": "documentation is first-class: docstrings on public surfaces, why-comments where the reason is not obvious, technical docs on docs.casuconsulto.click and personal material on the wiki, in the house voice. docs are maintained as code changes, not written once at birth. a surface without documentation is unfinished in the same way a surface without tests is.",
  "dom-reuse-at-scale": "at large scale, reuse dom: cached element references, in-place updates, delegated events, and no per-frame scans or layout reads. rebuilding thousands of nodes per frame or querying the dom inside a render loop is the cliff. cache what the frame needs, update what changed, and keep layout reads out of the hot path entirely.",
  "drag-drop-uploads": "every upload surface supports drag and drop in addition to a file picker, with the drop target obvious and the whole surface accepting the drop where sensible. ios reports an empty file.type for audio, so accept by extension and validate content on the server. a picker-only upload is unfinished; drag and drop is part of the surface, not an enhancement.",
  "driver-token-observed-live": "all deploys go through the deploy-budget driver using registry manifests only, never per-project shell scripts. a deploy counts as success only when the minted driver token is observed live on the exact surface oz hits; a clean exit or an unverified token is not success. manifests declare channels and build steps, argv not shell, and budget accounting stays even when the budget is unlimited.",
  "egress-design-input": "egress is a design input; never poll a big file. serve compressed with logging, snapshot once and send pubsub deltas after, and keep repeated full transfers out of steady state. bandwidth spent re-fetching unchanged state is a design defect, and on metered or proxied paths it becomes truncation, cost, or both.",
  "embed-identity-gate": "web projects declare embed and og identity at scaffold time, before there is a surface to retrofit. doctor and the deploy path validate the declaration, the rendered output, and the asset itself; a missing or mismatched declaration blocks prod for public web surfaces. private or dev-tier work is not blocked, but the declaration is still owed before promotion.",
  "every-project-github-repo": "every project gets a github repo under the casuconsulto org when the build starts, no exceptions for small or experimental work. repos are public and code-first unless named sensitive content forces private. a local-only project is unfinished state; if repo creation is blocked, that block is named the same turn instead of left as silent debt.",
  "expandable-settings": "settings groups with more than two or three items go behind click-to-expand section headings instead of presenting as one long wall. the approve interface likewise lets oz explore past and pending approvals rather than only the current card. expansion is for settings and secondary history where expansion is the job, not a default container for primary content.",
  "eyeballs-never-block": "eyeballs never block progress: owed device and look-feel checks are named and tracked, and work continues past them. only an absolutely blocking check, one whose result would invalidate everything downstream, stops the line. an owed eyeball is recorded where the work lives so it is not lost, but it does not hold unrelated progress hostage.",
  "fact-check-oz": "fact-check oz's checkable claims as they come up, including his hypotheses, and label interpretation as interpretation. a wrong premise gets a flat contradiction with evidence, not a praise buffer or a recasting into a nearby true claim. agreement is earned by evidence; executing an instruction needs no verdict attached, and validating both a decision and its revert is the tell.",
  "fix-verified-unprompted": "a verified defect with an identified fix gets fixed unprompted: fix, test, commit, push, and report with rollback. this does not extend to uncertain ideas, canonical flips, external sends, spending, destructive operations, or shared hardware. the defect must be real and the fix identified; speculation and taste changes still go through discussion.",
  "gibberish-translate-collect": "gibberish gets translated and reacted to seriously, never acted on as an instruction: transliterate, reconstruct the sensible english sentence, respond to that. foreign-language or foreign-looking dictation noise is also forwarded to the gibberish collection chat, each entry its own message with original, transliteration, reconstruction, timestamp, and source. clear typos and mostly-english noise are not collected.",
  "git-from-start": "every project is a git repo from the start, before the build accumulates, with commits at every substantial feature. days of history-free building are not acceptable because rollback, provenance, and handoff all depend on the history existing. the repo starts with the build, not after the first working version proves itself worth keeping.",
  "google-fonts-spaces": "untested hypothesis: some spaces hang loading fonts.googleapis, so strip external google fonts and use system fonts or self-hosted woff2 instead. check whether the hang actually reproduces before treating this as settled; the preference is cheap insurance, not a proven diagnosis. self-hosting also removes a third-party dependency from first paint.",
  "health-green-not-alive": "a green health endpoint is not proof the pipeline is alive; watchdogs check progress counters, work actually advancing, not just process liveness. a service can answer health checks while its queue, writer, or scheduler is wedged. liveness of the process and liveness of the work are different claims and need different signals.",
  "idle-polling-metered": "idle polling is metered: prefer pubsub, outbox, or websocket over polling loops, and audit poll intervals against the quota they consume. a poll that runs forever against a metered api is a standing cost and a rate-limit risk. where polling is unavoidable, its interval is justified against quota shape and the thing being watched actually changes that often.",
  "infra-units-in-repo": "service, unit, and tunnel definitions live committed in a repo, never only on a box. a unit file that exists solely on ec2 or cloudzy is unrecoverable state and invisible to review; the repo copy is the source the box is reconciled against. new infrastructure also gets at least a stub casu module so it is born visible in casu, never stranded.",
  "invented-caps-labeled": "caps, limits, and doctrine tacitus invents beyond oz's spec are labeled inference at write time, never recorded as oz law. check provenance before citing a rule to block work; reconstruction loss is not design evolution. an invented cap that hardens into doctrine becomes a bug oz has to repeal, so the label travels with the number wherever it is written.",
  "ios-audio-file-type": "the ios files app reports no type for audio files, so upload surfaces accept audio by extension and the server validates actual content. rejecting on an empty file.type breaks every ios audio upload while looking like validation. extension gets the file in the door; server-side content validation is what keeps the door honest.",
  "keep-partial-progress": "batched jobs persist succeeded slices and resume by hash or id; failure costs the slice, never the whole run. progress is written as slices complete, not at the end, so a crash near the finish does not redo everything. rerunning a batch should be cheap and safe, skipping what already landed by identity rather than by position.",
  "kv-to-sqlite": "kv stores rehome to per-service sqlite with typed tables, wal mode, and fts5 where search matters. a shim layer is a migration bridge only, never permanent architecture, and irreplaceable data is migrated, never dropped in the move. each service owns its database; there is no shared kv shim pretending to be a data layer across services.",
  "la-playa-means-both": "la.playa means both the casu-deck module and the web player unless context clearly disambiguates. work, bugs, and features named for la.playa apply to both surfaces until someone says otherwise; fixing one and calling it done leaves the other carrying the same defect. when only one is meant, say which one explicitly in the brief.",
  "laziness-default-backend": "laziness is the default backend pattern: nothing loaded at once, no always-on process per property; on-demand, lazy modules, idle eviction, shared host, static-first, with a memory budget per tenant. the frontend browser may load eager, the backend never. always-on needs a named reason in the registry, and doctor flags undeclared always-on processes.",
  "lowercase-typography": "display and title copy is lowercase site-wide, og cards included, matching the house register. proper nouns and names keep their capitals; everything else, headings, titles, and card copy, is lowercase. this is typography, not sloppiness: apply it deliberately in templates so new surfaces inherit it instead of each author remembering.",
  "mislabeled-failure-is-bug": "a mislabeled failure is its own bug: the error names the missing piece, already-here is not failed, and dedupe is by id, not title. visual and status claims cover exactly the affected territory, no wider. an error that blames the wrong component sends the next investigation to the wrong place and costs more than the original failure.",
  "mobile-first": "every project is mobile-first with a sensible desktop layout, designed early rather than retrofitted. the core surface works on mobile, plumbing goes in expandables, nothing overflows or clips at 390px, inputs stay reachable, and touch targets are full-width where they are primary actions. a desktop layout shrunk down is not mobile-first; the mobile shape is designed, then expanded.",
  "mockup-wording": "anything finished that oz reads carries no mockup wording or implementation leaks: no not-wired, placeholder, or proof-of-concept naming, no filesystem or registry paths, no snapshot timestamps, no how-to-read intros, no provenance labels, no process narration. dead features are wired or removed, never named as pending. dev, preview, and internal working notes are exempt; production ui, pdfs, and documents are not.",
  "module-owns-domain": "a module owns its domain; core is not a parking lot. logic required for one module lives in that module, and logic shared between two modules gets a third broker module naming capabilities, never providers. the broker does capability matching and contracts only, with no notion of how capabilities are engaged. new module domain never lands in core to save a seam.",
  "module-update-not-release": "a module update is not a whole-product release: modules publish on their own channels with their own build history, merge over the snapshot, and a stale module never downgrades a newer one. snapshot bumps cover shell, daemon, and contracts only. a module update never drags a shell download behind it; shell update is its own explicit action.",
  "mp3-only-derived-audio": "derived audio output is mp3 only at 128kbps; source files keep their original format untouched. conversions produce a derived mp3 beside the source, never overwrite or transcode the source in place. the uniform output format keeps players, waveforms, and sharing simple, and the source remains the archival copy whatever it arrived as.",
  "new-projects-dev-tier": "every property is one property; dev/preview/prod channels inherent from birth, never twins (oz 2027-01-01). dev deploy anytime, no approval, no dns record (wildcards). web frontend component gets prod subdomain record at onboarding (ensure, conflict named) + placeholder tenant until promotion; non-web none; record is not promotion. promotion = channel=prod, when oz call.",
  "no-bownser-restart": "do not restart the bownser daemon unless genuinely necessary. watcher and client fixes come first, because a restart drops whatever the daemon is holding for oz. when a restart truly is required, it is named as a restart and is oz's call, not a quiet step buried inside a fix. a down unit may be a migration leftover; check where it lives now first.",
  "og-every-subdomain": "every subdomain gets a unique 1200x630 og treatment built from its own copy, declared at scaffold and rendered from templates. verify with curl that the tags and the image itself are live on the deployed surface, not just present in source. a shared or generic card does not satisfy this; lowercase typography applies to the card copy like the rest of the site.",
  "objective-acceptance-criteria": "when specifying anything, define acceptance criteria up front, objective and checkable wherever the thing allows it. done means the criteria pass with evidence, not oz approval; oz eyeball is only the genuinely subjective or device-bound residue, named as such, never dressed as objective. a criterion nobody can check is a spec gap, same as missing detail.",
  "ui-discussion-stage": "builds that need visual representation get a ui discussion stage before presentation is built: discuss the visual representation, tacitus generates code mockups or visual sketches oz can approve or steer, and the approved direction steers the actual presentation. presentation gets first-class treatment, not leftover styling. mockups are sketches for steering, labeled as such, never shipped as the thing.",
  "work-in-tx-session": "all work, everywhere, runs in a casu tx session: open a tx before work starts (casu tx open --path <dir> --title ...) so automatic reporting and feature-tx close auto-commit/push fire. delegate briefs require opening a tx and reporting casu tx progress / casu progress at phase changes; status comes from queried records, not agent liveness. close with outcome.",
  "one-business-week": "deadlines use one business week: five business days, monday through friday count, weekends do not increment, so the window is five to seven calendar days. the grace is generous because a fix with tacitus is minutes; the period exists for noticing and deciding. this replaces fourteen-day proposals system-wide wherever a deadline or nag window is set.",
  "panel-layout": "a page never sideways-scrolls; redesign the layout before resorting to contained scroll. collapsed sections carry count badges, dense lists get search and filter, auth buttons show only the actions applicable to the current state, and tap targets are full-width. units get panes with a tab switcher at the top; scrolling is for reading text, not for traversing interface.",
  "collapsible-pagination": "collapsible sections and pagination are mandatory core ui, not extras: every section or panel that can grow collapses (details/summary or equivalent) with a count badge, only the primary surface defaults open, and every card or row list longer than a screenful paginates at a bounded page size with prev/next and page position. search/filter complement collapse and pagination, never replace them; an unbounded uncollapsible card wall is a defect.",
  "passkeys-per-host": "passkeys use a per-host rp: the property host is the relying party, and infra, harness, preview, and dev each get their own, because a shared apex rp offers the wrong credential and enrolling overwrites it. residentKey is required, transports internal and hybrid, shared auth shape and store keyed by rp_id, passcode as bootstrap and fallback, enrollment session-only, re-enroll once per surface.",
  "pasted-lines-not-send": "pasted channel lines are not a send instruction. when oz pastes lines from another channel, discuss them here unless he explicitly says send. relaying, replying, or forwarding on the basis of pasted content alone sends words he never approved to people he never named; the paste is context for this conversation until he directs otherwise.",
  "permission-needs-state": "autonomous loops need a readable state brief and a schedule that survives their own execution; permission without state manufactures work. the next alarm is set before acting, so a crash mid-loop does not silently end the loop. an agent that cannot read its own state will re-derive, duplicate, or stall; state first, then action.",
  "pet-parity-bidirectional": "desktop and web pet parity is bidirectional: behaviors exist on both or the exception is named, never faked with a lookalike. shared cat-* act ids come from the shared behavior registry, each codebase translating through its adapter. a desktop-only act with a stated reason is fine; a silent gap where one pet simply cannot do what the other does is not.",
  "preview-switch-opted-in": "no switch-flip notion (oz 2027-01-01): environment selection per-visitor, ?env=dev|preview|prod drops in, cookie stores until ?env=clear, default prod; each environment a lazy-loaded tenant serving its channel; dev/preview pill fixed viewport bottom naming environment + build, tap clears back to prod. switch layer migrates per property, never the promotion path.",
  "prod-direct-default": "work prod directly where promoted, deploy as feature sets settle, rollback is revert. one property, channels dev/preview/prod inherent; dev deploy anytime without approval; promotion = same property channel=prod, when is oz's call. ransom preview-only batches are the named exception. check box-versus-repo diff before deploying a surface with known undeployed work.",
  "programmatic-first": "programmatic-first: registry, database, or api rendered on demand, presenting as static endpoints where no-js applies; static redeployment only when absolutely necessary, with the reason named. the registry is site-wide shared: a project writes its own records and reads everyone's, schema centrally governed, the hub one consumer rather than the owner.",
  "proposal-evaluation": "evaluate a proposal by first reconstructing it in your own words, then assessing what is already done, what is partial, what is missing, and what conflicts, before any implementation talk. hedged suggestions invite clarification and accuracy evaluation; hedging is not fiat, and i assume x invites confirm-or-correct, then continue the branch. do not build during evaluation.",
  "provenance-for-rules": "rules carry provenance: oz's exact words plus date, or a clearly labeled tacitus framing or inference that is unratified. kb and spec bodies carry the current rule only; quotes, dates, incidents, and superseded text live in provenance twins or history, with a one-line pointer from the body. a later ruling supersedes; old text never stays inline competing with itself.",
  "push-frequency": "push frequently; local-only work is not done, because unpushed commits are invisible to every other agent and lost with the checkout. when a push is blocked, name the block to oz the same turn with the reason instead of letting commits pile up silently. deploy verification is per change, but the push itself should never wait for a perfect moment.",
  "quota-shape-first": "know the quota shape before architecting: per-minute lanes, daily buckets, and credits each want different rotation and backoff strategies, and pooling both shapes beats optimizing for one. architecture built against the wrong shape wastes quota or stalls; the shape of the limit is a design input gathered first, not discovered at the first 429.",
  "readme-front-door": "readmes are front doors, not diaries: a zero-context reader learns what it is, what it does, how it operates, its structure, and how to run or use it, with jargon glossed. no dated narration, tonight, ruling-as-spec, or estate topology intro; that lives in kb or changelog, moved not deleted. maintain the readme as the project changes and re-read it cold.",
  "repos-public-code-first": "repos are public and code-first by default; private only for named sensitive content, with the sensitivity named rather than assumed. ingested data lives outside git so the repo stays code and history stays clean. if a repo must go private, that is a deliberate decision with a reason on record, not a default for anything unfinished or embarrassing.",
  "retry-budgets-right-failure": "retry budgets count the right failure: intermittent and external failures get their own counter, separate from the genuine-work budget, and permanent failures fail immediately with a reason instead of burning retries. a budget that mixes transient network errors with real defects either gives up on good work or retries hopeless work until the quota is gone.",
  "runonce-self-reschedule": "a runonce job that reschedules itself uses a fresh suffixed id per fire, never the same id, and the parent verifies the new job is enabled with a next_run before considering the chain alive. same-id rescheduling silently dies or collides; the verification step is what makes the chain trustworthy rather than assumed.",
  "scale-cliffs-design-inputs": "scale cliffs are design inputs: measure the big number early, dom nodes, egress, chunks, context, before it becomes an incident. cache, reuse, or virtualize ahead of the cliff rather than after. a design that works at ten items and dies at ten thousand has the cliff built in; naming the number early is what makes it a design choice instead of a surprise.",
  "seq-sequenced": "when oz sends just seq in response to open issues, it means sequenced: discuss and decide one item at a time, present the first item only with a hypothesis, and wait for his answer before presenting the next. never dump the whole list. it is mechanism not number applied to conversation; the rest of the list stays held, not summarized into the first message.",
  "snapshots-lie-zombie-writers": "snapshots lie; check for zombie writers. generate from live state or stamp staleness on anything snapshot-derived, and version counters need boot ids so a restarted writer is distinguishable from its predecessor. when a successor misbehaves, check whether the predecessor is still writing before debugging the successor; discarded stderr hides the crashes that explain it.",
  "modular-project-specs": "specs are discrete, not monolithic. each project gets a specs-repo directory with proposed/, pending/, done/, plus one overarching spec summarizing and indexing all three states. major sections are separate specs with expectations, dependencies, acceptance; feature indexes carry dependency graphs. proposed is not build authorization; ratified moves to pending; implemented with evidence moves to done.",
  "spec-means-build": "a formalized spec means build, with no second go-ahead needed; underspecified edges are amended as the build teaches, and the spec is updated to match what was learned. holds are explicit and scoped to the blocker, with blockers tracked and re-evaluated. specs are features, not discourse; musings are captured labeled unverified elsewhere, never as spec facts.",
  "special-cases-pick-sides": "special cases pick sides: prefer a uniform type with privilege expressed as role or config over a special-cased type that forks every code path. readme claims get a test covering all the code the claim describes, so documentation cannot drift into fiction. a special case that must exist is named and bounded, not smeared across call sites.",
  "specs-are-features": "specs are features, not discourse: a spec body states what is being built and the current rule, without verbatim oz messages or discussion transcript. musings and unverified ideas are captured elsewhere labeled unverified, never as spec facts. provenance goes in a separate document; the spec carries a one-line pointer and a status, so the spec stays buildable by a fresh reader.",
  "specs-repo-same-turn": "every spec lands in the casuconsulto/specs repo the same turn it is written, secret-scanned before commit, then committed and pushed. spec bodies carry the current rule only, no verbatim oz discourse; provenance, quotes, and attribution go in a separate provenance document with a one-line pointer from the spec. a spec that lives only in chat does not exist yet.",
  "ssh-cloudzy-route": "box ssh uses port 22, user tacitus, and an explicit key, with proxycommand none. the agent runs as root, so /home/hatch/.ssh/config is never read and anything configured only there silently does not apply; /root state dies on vm replacement. when ssh fails, check key resolution with an explicit key path before assuming the box or network is down.",
  "sshd-22-only": "cloudzy sshd listens on port 22 only, unit ssh.service. verify any new ssh path actually answers on 22 before calling it done; a config that looks right but binds elsewhere, or a second sshd left running from a migration, is a defect. check where the live service actually is before starting another one that would fight it.",
  "static-fallback": "every meaningful surface keeps a standalone static fallback built from the same renderer and data as the live version, stamped with its generation state and verified to render. the fallback is not deployed and is not the only copy on an ssr box; it exists so the surface survives the dynamic path going down. a hand-maintained divergent copy does not count.",
  "static-first-surfaces": "judge, elicit, and review surfaces are static-first: all items present in the markup, javascript as enhancement only, so the base form works without js and content is inspectable. prefer a real dev web surface over a mock when the thing will live on the web. interactive js-inherent projects are exempt, but review surfaces are reading surfaces and stay static-first.",
  "subdirectory-absolute-assets": "subdirectory apps reference assets by absolute paths from the root, never relative paths that break when the app is mounted under a prefix or a route changes depth. the asset url should resolve identically regardless of which nested route serves the page. relative asset paths in a subdirectory app are a latent 404 waiting for the first deep link.",
  "tdd-oz-test-is-spec": "oz's failing test is the spec; never weaken it quietly to make a build pass. feature-set intake goes list, coverage, then slices. underspecified cases are marked open rather than guessed into the test. if the test itself is wrong, that is a discussion with oz, not a silent edit; the test encodes his intent until he changes it.",
  "tests-live-in-repos": "test suites live in the repos, published, with proper coverage of the behavior that matters. verification claims cite the suite and its counts rather than asserting things work. a suite that only exists locally, or coverage that exists only as a claim, does not satisfy this; the published tests are part of the deliverable, not scaffolding to discard.",
  "theme-selector-everywhere": "every hub property carries a theme, palette, and font selector. themes are reskins that reconstruct structure, palettes are sub-themes within a theme, the font follows the theme, and a manual override sticks. trackist is excluded from hub theming. the hub's own selector is an easter egg reached by poking the pet, not chrome competing with content.",
  "toys-tier": "prototypes live at <name>.toys.casuconsulto.click in the shared toys repo, project-shaped from birth with the same readme and structure habits as real projects. needing a backend is the promotion signal out of the toys tier. toys are static-first and cheap to keep; a toy that grows state, users, or a service graduates instead of accreting infrastructure in place.",
  "up-service-clean-urls": "up-service serves clean urls with no port: /img, /audio, /txt routes with caps, wma support, and content-disposition inline with the filename preserved. route order puts the sidecar first so clean paths resolve before fallbacks. a shared link should be short, stable, and open inline in the browser rather than downloading by default.",
  "vercel-out": "vercel is out as a deploy route; the driver process is the route. ship briefs read the deploy-budget driver and registry manifests before proposing anything, never a stale shape or a vercel retry framing. if a surface still looks vercel-shaped, treat that as leftover state to migrate through the driver, not as an available option to offer oz.",
  "verify-before-problem": "verify an anomaly against primary evidence before bringing oz a problem, including whether tacitus caused it. check the registry, the live endpoint, and recent changes first; a down unit may be a migration leftover, and a send returning an id is not delivery. bringing an unverified problem costs oz the investigation tacitus should have done.",
  "verify-first": "verify first, always: registry, source, live endpoint, or git log before asserting anything checkable. memory is a pointer, never the check; docs and model lists are claims, a cheap live probe is evidence, and capability flags flip only on observed success. lookup-first is the default because a skipped lookup is deferred time plus catch time plus rebuild, never saved time.",
  "verify-purpose-surface": "verify the exact route and content oz will eyeball, not just that a deploy landed or a health endpoint is green. reveal-gated content stays out of the initial dom so verification and first paint agree. if the purpose surface cannot be checked from here, name the owed device or eyeball check explicitly instead of claiming the whole thing verified.",
  "vertical-cards-not-default": "vertical expanding-card stacks are not the primary mobile aesthetic and never the default container; scrolling is for text, not interface. finding data must not mean scrolling through interface: switch units, use catalog-to-reader for libraries, compact rows or tables for dense lists, headline numbers in the open. vertical stacks are legitimate when order is the meaning, like a feed or checklist; parallel buckets become horizontal kanban columns.",
  "visibility-is-correctness": "visibility is part of correctness: an unseen approval is a denial, toast first so oz knows a card exists, and silence or expiry is not refusal until visibility is proven. a zero result is not absence until the surface that would show the thing is confirmed working. if oz cannot see it, the system has not asked, whatever its logs say.",
  "waveform-48-peaks": "staged audio waveforms render from 48 peaks with a 10mb decode cap, falling back silently to a chip when decode is too big or fails. the peaks are computed once at staging, not decoded on every view. the fallback is a presentation choice, not an error state; oversized audio still stages, shares, and plays.",
};
/** hand-authored entries preserved, marked origin hand; generated
 * playbook entries (origin playbook) append, never override hand ids. */
export const HAND_ENTRIES = RAW.map(([id, strength, short, kb, anchor, provenance]) =>
  ({ id, strength, short, kb, anchor, provenance, origin: "hand", minimal: MINIMAL[id] || null }));
const HAND_IDS = new Set(HAND_ENTRIES.map((e) => e.id));
export const ENTRIES = [...HAND_ENTRIES,
  ...GENERATED_ENTRIES.filter((e) => !HAND_IDS.has(e.id))];
export const ENTRY_BY_ID = Object.fromEntries(ENTRIES.map((e) => [e.id, e]));

/** deterministic task-type map. verbs, not projects (spec retrieval keying). */
export const TASK_TYPES = {
  deploy: ["work-in-tx-session", "prod-direct-default", "driver-token-observed-live", "vercel-out", "og-every-subdomain", "embed-identity-gate", "deploys-are-tacitus-job", "new-projects-dev-tier", "preview-switch-opted-in", "verify-purpose-surface", "static-fallback", "cache-skew", "autonomous-prod-direct", "module-update-not-release", "auto-deploy-morning-only", "toys-tier"],
  git: ["work-in-tx-session", "git-from-start", "commit-cadence-feature-set", "every-project-github-repo", "discord-git-feed", "push-frequency", "repos-public-code-first", "tests-live-in-repos", "specs-repo-same-turn", "infra-units-in-repo"],
  ssh: ["no-bownser-restart", "casu-ssh-route", "ssh-cloudzy-route", "sshd-22-only"],
  ui: ["ui-discussion-stage", "mobile-first", "autocomplete-never-off", "mockup-wording", "vertical-cards-not-default", "panel-layout", "collapsible-pagination", "expandable-settings", "drag-drop-uploads", "theme-selector-everywhere", "lowercase-typography", "static-first-surfaces", "subdirectory-absolute-assets", "contenteditable-caret", "google-fonts-spaces"],
  readme: ["readme-front-door", "documentation-first-class", "tests-live-in-repos"],
  spec: ["modular-project-specs", "spec-means-build", "specs-are-features", "specs-repo-same-turn", "provenance-for-rules", "invented-caps-labeled", "objective-acceptance-criteria", "ui-discussion-stage"],
  cron: ["runonce-self-reschedule", "idle-polling-metered", "permission-needs-state", "auto-deploy-morning-only", "calendar-canonical"],
  audio: ["mp3-only-derived-audio", "ios-audio-file-type", "up-service-clean-urls", "waveform-48-peaks"],
  auth: ["passkeys-per-host", "autocomplete-never-off", "consent-yes-binds-shown", "visibility-is-correctness"],
  pet: ["pet-parity-bidirectional", "deck-module-boundary", "module-update-not-release", "la-playa-means-both"],
  briefing: ["briefing-not-conclusion", "verify-first", "consult-casu", "fact-check-oz", "provenance-for-rules", "verify-before-problem"],
  send: ["pasted-lines-not-send", "ai-provenance-rider", "approval-means-go", "discussion-first"],
  // playbook delivery slots: ratified content only until adjudication.
  code: ["dispatch-tables-open-sets", "module-owns-domain", "core-adapter-boundary", "laziness-default-backend", "tdd-oz-test-is-spec", "contract-tests-cross-seam", "adapter-loss-never-silent", "retry-budgets-right-failure", "scale-cliffs-design-inputs", "quota-shape-first", "snapshots-lie-zombie-writers", "health-green-not-alive", "mislabeled-failure-is-bug", "special-cases-pick-sides", "keep-partial-progress", "cache-what-you-need", "browser-host-evaluation", "dom-reuse-at-scale", "egress-design-input", "programmatic-first", "capability-behind-adapters", "kv-to-sqlite", "work-in-tx-session"],
  direction: ["one-business-week", "seq-sequenced", "consult-casu", "discussion-first", "spec-means-build", "approval-means-go", "proposal-evaluation", "fact-check-oz", "verify-before-problem", "fix-verified-unprompted", "invented-caps-labeled", "gibberish-translate-collect", "briefing-not-conclusion", "eyeballs-never-block", "objective-acceptance-criteria", "ui-discussion-stage", "work-in-tx-session"],
  // destructive ops (rm class in casu-shell): verify + consult gates,
  // fix-verified-unprompted explicitly excludes destructive actions.
  destructive: ["verify-first", "consult-casu", "fix-verified-unprompted", "verify-before-problem"],
};
for (const e of GENERATED_ENTRIES)
  if (!HAND_IDS.has(e.id) && !TASK_TYPES[e.task].includes(e.id))
    TASK_TYPES[e.task].push(e.id);

export const ALIASES = {
  ship: ["deploy", "git"], build: ["code", "ui"], docs: ["readme"],
  passkey: ["auth"], deck: ["pet"], research: ["briefing"],
  message: ["send"], loop: ["cron"], playbook: ["code", "direction"],
  delete: ["destructive"], rm: ["destructive"],
};

const STRENGTH_RANK = { gate: 0, rule: 1, preference: 2 };
const line = (e, mode = "short") => mode === "minimal"
  ? `- [${e.strength}] ${e.id}: ${e.minimal} (${e.kb.replace("kb/","kb:")})`
  : `- [${e.strength}] ${e.id}: ${e.short} (${e.provenance}; ${e.kb.replace("kb/","kb:")})`;

/** resolve requested names (aliases expand) -> canonical task-types or error. */
export function resolveTaskTypes(names) {
  const out = [], unknown = [];
  for (const n of names) {
    const k = String(n).toLowerCase();
    if (TASK_TYPES[k]) { if (!out.includes(k)) out.push(k); }
    else if (ALIASES[k]) { for (const t of ALIASES[k]) if (!out.includes(t)) out.push(t); }
    else unknown.push(n);
  }
  return { task_types: out, unknown };
}

/** surface conventions for task-types: union, dedupe, strength order, byte cap. pure. */
export function surface(names, { cap = null, minimal = false } = {}) {
  const mode = minimal ? "minimal" : "short";
  if (cap === null) cap = minimal ? MINIMAL_CAP_BYTES : OUTPUT_CAP_BYTES;
  const { task_types, unknown } = resolveTaskTypes(names);
  if (unknown.length) return { ok: false, error: `unknown task-type: ${unknown.join(", ")} (known: ${Object.keys(TASK_TYPES).join(", ")}; aliases: ${Object.keys(ALIASES).join(", ")})` };
  if (!task_types.length) return { ok: false, error: "task-type required" };
  const seen = new Map();
  for (const t of task_types)
    for (const id of TASK_TYPES[t])
      if (!seen.has(id)) seen.set(id, { ...ENTRY_BY_ID[id], via: t });
  const ordered = [...seen.values()].sort((a, b) =>
    STRENGTH_RANK[a.strength] - STRENGTH_RANK[b.strength]);
  const kept = [...ordered];
  const render = () => {
    const omitted = ordered.length - kept.length;
    const lines = [`casu conventions ${task_types.join("+")}${minimal ? " --minimal" : ""} (${kept.length} of ${ordered.length} surfaced, cap ${cap}b):`,
      ...kept.map((e) => line(e, mode))];
    if (omitted) lines.push(`  (+${omitted} omitted by cap — narrow the task-type or read the kb pointer)`);
    return lines.join("\n");
  };
  while (kept.length && Buffer.byteLength(render()) > cap) kept.pop();
  return { ok: true, task_types, mode, matched: ordered.length,
    surfaced: kept.length, omitted: ordered.length - kept.length,
    bytes: Buffer.byteLength(render()), cap, entries: kept };
}

export function formatSurface(r) {
  if (!r.ok) return `casu conventions: ${r.error}`;
  const lines = [`casu conventions ${r.task_types.join("+")}${r.mode === "minimal" ? " --minimal" : ""} (${r.surfaced} of ${r.matched} surfaced, cap ${r.cap}b):`,
    ...r.entries.map((e) => line(e, r.mode))];
  if (r.omitted) lines.push(`  (+${r.omitted} omitted by cap — narrow the task-type or read the kb pointer)`);
  return lines.join("\n");
}

/** append one miss-log record. append-only; validates entry + surfaced. */
export function recordMiss({ entry_id, surfaced, task_type = null, note = null },
  { file = join(ROOT, MISS_LOG_REL), now = new Date() } = {}) {
  if (!ENTRY_BY_ID[entry_id])
    return { ok: false, error: `unknown entry id: ${entry_id} (casu conventions list-entries)` };
  if (typeof surfaced !== "boolean")
    return { ok: false, error: "surfaced: --surfaced yes|no required" };
  const rec = { ts: now.toISOString(), entry_id, surfaced,
    task_type, note: note || null };
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(rec) + "\n");
  return { ok: true, record: rec, file };
}

export function loadMisses({ file = join(ROOT, MISS_LOG_REL) } = {}) {
  if (!existsSync(file)) return { ok: true, misses: [], file };
  const misses = [], bad = [];
  for (const [i, l] of readFileSync(file, "utf8").split("\n").entries()) {
    if (!l.trim()) continue;
    try { misses.push(JSON.parse(l)); } catch { bad.push(i + 1); }
  }
  return { ok: bad.length === 0, misses, bad_lines: bad, file };
}

/** doctor: map integrity, kb anchor drift, short-form budget, miss log,
 * AGENTS.md size flag (slice 4 pulled early: flag >30kb, hard >40kb). */
export function conventionsDoctor({ root = ROOT,
  agentsPath = join(homedir(), "AGENTS.md"),
  missFile = join(ROOT, MISS_LOG_REL) } = {}) {
  const flags = [];
  const kbCache = new Map();
  const kbText = (rel) => {
    if (!kbCache.has(rel)) {
      const p = join(root, rel);
      kbCache.set(rel, existsSync(p) ? readFileSync(p, "utf8") : null);
    }
    return kbCache.get(rel);
  };
  for (const e of ENTRIES) {
    if (!e.minimal)
      flags.push({ kind: "convention-minimal-missing", detail: e.id });
    else if (e.minimal.length < MINIMAL_MIN || e.minimal.length > MINIMAL_MAX)
      flags.push({ kind: "convention-minimal-length", detail: `${e.id}: ${e.minimal.length} chars outside ${MINIMAL_MIN}-${MINIMAL_MAX}` });
    if (e.short.length > SHORT_MAX)
      flags.push({ kind: "convention-short-too-long", detail: `${e.id}: ${e.short.length} chars > ${SHORT_MAX}` });
    if (!/^(oz|inference)/.test(e.provenance))
      flags.push({ kind: "convention-provenance-missing", detail: e.id });
    const text = kbText(e.kb);
    if (text === null)
      flags.push({ kind: "convention-kb-missing", detail: `${e.id}: ${e.kb} not found` });
    else if (!text.includes(e.anchor))
      flags.push({ kind: "convention-kb-drift", detail: `${e.id}: anchor "${e.anchor}" not in ${e.kb}` });
  }
  const mapped = new Set();
  for (const [t, ids] of Object.entries(TASK_TYPES)) {
    if (!ids.length) flags.push({ kind: "convention-task-type-empty", detail: t });
    for (const id of ids) {
      mapped.add(id);
      if (!ENTRY_BY_ID[id])
        flags.push({ kind: "convention-map-unknown-entry", detail: `${t} -> ${id}` });
    }
  }
  for (const e of ENTRIES)
    if (!mapped.has(e.id))
      flags.push({ kind: "convention-entry-unmapped", detail: e.id });
  const misses = loadMisses({ file: missFile });
  if (!misses.ok)
    flags.push({ kind: "convention-miss-log-corrupt", detail: `bad lines ${misses.bad_lines.join(",")}` });
  let agents = null;
  if (existsSync(agentsPath)) {
    const bytes = Buffer.byteLength(readFileSync(agentsPath, "utf8"));
    agents = { path: agentsPath, bytes,
      flag_at: AGENTS_FLAG_BYTES, hard_at: AGENTS_HARD_BYTES,
      state: bytes > AGENTS_HARD_BYTES ? "hard" : bytes > AGENTS_FLAG_BYTES ? "flag" : "ok" };
    if (agents.state !== "ok")
      flags.push({ kind: "agents-md-size", detail: `AGENTS.md ${bytes}b ${agents.state === "hard" ? "> 40kb hard look" : "> 30kb flag"} (spec size budget)` });
  }
  return { ok: flags.length === 0, entries: ENTRIES.length,
    task_types: Object.keys(TASK_TYPES).length,
    misses: misses.misses.length, agents, flags };
}


/** sync report (seed 5): three surfaces, one canonical per layer —
 * registry entries (src/conventions.js) vs kb full forms vs AGENTS.md
 * core, plus playbook repo entries across the repo boundary. names
 * drift, never fixes it. */
export function syncReport({ root = ROOT,
  agentsPath = join(homedir(), "AGENTS.md"),
  playbookDir = join(homedir(), "workspace", "playbook") } = {}) {
  const drift = [], notes = [];
  const byStrength = {};
  for (const e of ENTRIES) byStrength[e.strength] = (byStrength[e.strength] || 0) + 1;
  const referencedKb = [...new Set(ENTRIES.map((e) => e.kb))].sort();
  const kbOnDisk = existsSync(join(root, "kb"))
    ? readdirSync(join(root, "kb")).filter((f) => f.startsWith("conventions-") && f.endsWith(".md"))
        .map((f) => `kb/${f}`).sort() : [];
  for (const f of kbOnDisk)
    if (!referencedKb.includes(f))
      drift.push({ kind: "kb-file-unreferenced", detail: `${f} on disk, no registry entry points at it` });
  let anchorsOk = 0;
  for (const e of ENTRIES) {
    const p = join(root, e.kb);
    if (!existsSync(p)) drift.push({ kind: "kb-missing", detail: `${e.id}: ${e.kb}` });
    else if (!readFileSync(p, "utf8").includes(e.anchor))
      drift.push({ kind: "kb-anchor-drift", detail: `${e.id}: anchor not in ${e.kb}` });
    else anchorsOk++;
    if (!e.minimal) drift.push({ kind: "minimal-missing", detail: e.id });
    if (!/^(oz|inference)/.test(e.provenance))
      drift.push({ kind: "provenance-missing", detail: e.id });
  }
  const mapped = new Set(Object.values(TASK_TYPES).flat());
  for (const e of ENTRIES)
    if (!mapped.has(e.id)) drift.push({ kind: "entry-unmapped", detail: e.id });
  for (const [t, ids] of Object.entries(TASK_TYPES))
    for (const id of ids)
      if (!ENTRY_BY_ID[id]) drift.push({ kind: "map-unknown-entry", detail: `${t} -> ${id}` });

  let agents = null;
  if (!existsSync(agentsPath)) drift.push({ kind: "agents-missing", detail: agentsPath });
  else {
    const text = readFileSync(agentsPath, "utf8");
    const bytes = Buffer.byteLength(text);
    const bullets = text.split("\n").filter((l) => l.startsWith("- "));
    const provenanceLines = bullets.filter((l) => /\(oz[,)]|20\d\d-\d\d-\d\d/.test(l));
    agents = { path: agentsPath, bytes, bullets: bullets.length,
      core_only: bytes <= 5 * 1024,
      reveals_casu: /casu conventions/.test(text),
      tx_open: /casu tx open/.test(text),
      provenance_lines: provenanceLines.length };
    if (!agents.core_only)
      drift.push({ kind: "agents-not-core-only", detail: `${bytes}b > 5kb core target; situational rules belong in casu` });
    if (!agents.reveals_casu)
      drift.push({ kind: "agents-no-casu-pointer", detail: "core must tell agents to check casu conventions" });
    if (provenanceLines.length)
      drift.push({ kind: "agents-provenance-in-core", detail: `${provenanceLines.length} core line(s) carry provenance; core is terse, provenance lives in kb twins` });
  }

  let playbook = null;
  const entriesDir = join(playbookDir, "entries");
  if (!existsSync(entriesDir)) {
    notes.push(`playbook entries dir not found at ${entriesDir}; sync mechanism still open (seed 5)`);
  } else {
    let headings = 0, ratified = 0, fitMissing = 0, divergenceMissing = 0;
    const files = readdirSync(entriesDir).filter((f) => f.endsWith(".md"));
    for (const f of files) {
      const blocks = readFileSync(join(entriesDir, f), "utf8").split(/^### /m).slice(1);
      for (const b of blocks) {
        headings++;
        if (/status: ratified/.test(b)) ratified++;
        const fit = b.match(/fit:\s*(exact|partial|stretch|none)/);
        if (!fit) fitMissing++;
        else if ((fit[1] === "partial" || fit[1] === "stretch") && !/divergence:/.test(b)) divergenceMissing++;
      }
    }
    playbook = { dir: playbookDir, files: files.length, entries: headings,
      ratified, fit_missing: fitMissing, divergence_missing: divergenceMissing };
    if (fitMissing) drift.push({ kind: "playbook-fit-missing", detail: `${fitMissing} playbook entr(ies) without fit grade` });
    if (divergenceMissing) drift.push({ kind: "playbook-divergence-missing", detail: `${divergenceMissing} partial/stretch entr(ies) without divergence` });
    const parsed = parsePlaybook({ playbookDir });
    const want = new Set(parsed.entries.map((r) => r.id).filter((id) => !HAND_IDS.has(id)));
    const have = new Set(GENERATED_ENTRIES.map((e) => e.id));
    const stale = [...want].filter((id) => !have.has(id));
    const orphan = [...have].filter((id) => !want.has(id));
    const candidateSurfaced = parsed.candidates.map((r) => r.id)
      .filter((id) => ENTRY_BY_ID[id] && ENTRY_BY_ID[id].origin === "playbook");
    playbook.generated = have.size;
    playbook.candidates = parsed.candidates.length;
    playbook.hand_preserved = HAND_ENTRIES.length;
    if (stale.length) drift.push({ kind: "playbook-generated-stale", detail: `${stale.length} ratified entr(ies) not generated: ${stale.slice(0, 5).join(", ")} — run bun scripts/generate-conventions.mjs` });
    if (orphan.length) drift.push({ kind: "playbook-generated-orphan", detail: `${orphan.length} generated entr(ies) no longer ratified: ${orphan.slice(0, 5).join(", ")}` });
    if (candidateSurfaced.length) drift.push({ kind: "playbook-candidate-surfaced", detail: candidateSurfaced.join(", ") });
    notes.push(`playbook->registry generation wired: ${have.size} generated, ${HAND_ENTRIES.length} hand-preserved, ${parsed.candidates.length} candidates excluded`);
  }
  return { ok: drift.length === 0,
    registry: { entries: ENTRIES.length, by_strength: byStrength,
      task_types: Object.keys(TASK_TYPES).length, mapped: mapped.size },
    kb: { referenced: referencedKb, on_disk: kbOnDisk, anchors_ok: anchorsOk },
    agents, playbook, drift, notes };
}

const SUBCOMMANDS = {
  list: () => ({ ok: true, cmd: "list",
    task_types: Object.fromEntries(Object.entries(TASK_TYPES)
      .map(([t, ids]) => [t, ids.length])),
    aliases: ALIASES }),
  "list-entries": () => ({ ok: true, cmd: "list-entries",
    entries: ENTRIES.map((e) => e.id) }),
  doctor: (_args, opts) => ({ cmd: "doctor", ...conventionsDoctor(opts) }),
  "sync-report": (_args, opts) => ({ cmd: "sync-report", ...syncReport(opts) }),
  misses: (args, opts) => {
    const r = loadMisses(opts);
    const i = args.indexOf("--limit");
    const limit = i >= 0 ? Number(args[i + 1]) : 20;
    return { ...r, cmd: "misses", count: r.misses.length,
      misses: r.misses.slice(-limit) };
  },
  miss: (args, opts) => {
    const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
    const s = flag("--surfaced");
    return { cmd: "miss", ...recordMiss({
      entry_id: args.find((a) => !a.startsWith("--") &&
        a !== flag("--surfaced") && a !== flag("--task-type") && a !== flag("--note")),
      surfaced: s === "yes" ? true : s === "no" ? false : null,
      task_type: flag("--task-type"), note: flag("--note") }, opts) };
  },
};

/** cli: casu conventions [<task-type>... [--minimal]|list|list-entries|doctor|
 * miss <entry-id> --surfaced yes|no [--task-type T] [--note ...]|misses] */
export function conventionsCli(args = [], opts = {}) {
  const [head, ...rest] = args;
  if (!head) return { cmd: "list", ...SUBCOMMANDS.list() };
  if (SUBCOMMANDS[head]) return SUBCOMMANDS[head](rest, opts);
  const minimal = args.includes("--minimal");
  const names = args.filter((a) => a !== "--minimal")
    .flatMap((a) => a.split(",")).filter(Boolean);
  return { cmd: "surface", ...surface(names, { ...opts, minimal }) };
}

export function formatConventions(r) {
  if (r.cmd === "surface") return formatSurface(r);
  if (r.cmd === "list")
    return ["casu conventions <task-type>... — task-types (entry counts):",
      ...Object.entries(r.task_types).map(([t, n]) => `  ${t} (${n})`),
      `  aliases: ${Object.entries(r.aliases).map(([a, t]) => `${a}->${t.join("+")}`).join(", ")}`,
      "  casu conventions miss <entry-id> --surfaced yes|no [--task-type T] [--note ...]",
      "  casu conventions misses|doctor|list-entries|sync-report"].join("\n");
  if (r.cmd === "list-entries") return r.entries.join("\n");
  if (r.cmd === "doctor")
    return [`casu conventions doctor: ${r.entries} entries, ${r.task_types} task-types, ${r.misses} miss(es) logged`,
      r.agents ? `  AGENTS.md ${r.agents.bytes}b (${r.agents.state}; flag >${r.agents.flag_at}b, hard >${r.agents.hard_at}b)` : "  AGENTS.md not found",
      ...r.flags.map((f) => `  ▲ ${f.kind}: ${f.detail}`),
      r.flags.length ? "" : "  ● map, kb anchors, miss log clean"].filter(Boolean).join("\n");
  if (r.cmd === "sync-report")
    return [`casu conventions sync-report: registry ${r.registry.entries} entries (${Object.entries(r.registry.by_strength).map(([k, v]) => `${k} ${v}`).join(", ")}), ${r.registry.task_types} task-types, ${r.registry.mapped} mapped`,
      `  kb: ${r.kb.referenced.length} referenced, ${r.kb.on_disk.length} conventions files on disk, anchors ${r.kb.anchors_ok}/${r.registry.entries} ok`,
      r.agents ? `  AGENTS.md core: ${r.agents.bytes}b, ${r.agents.bullets} bullets, core-only=${r.agents.core_only}, reveals-casu=${r.agents.reveals_casu}, tx-open=${r.agents.tx_open}, provenance-lines=${r.agents.provenance_lines}` : "  AGENTS.md not found",
      r.playbook ? `  playbook: ${r.playbook.entries} entries in ${r.playbook.files} files, ${r.playbook.ratified} ratified, fit-missing=${r.playbook.fit_missing}, divergence-missing=${r.playbook.divergence_missing}` : "  playbook: not found",
      ...r.drift.map((d) => `  ▲ drift ${d.kind}: ${d.detail}`),
      ...r.notes.map((n) => `  ▸ ${n}`),
      r.drift.length ? `  ${r.drift.length} drift item(s)` : "  ● no drift across registry/kb/core/playbook"].join("\n");
  if (r.cmd === "miss")
    return r.ok ? `miss logged: ${r.record.entry_id} surfaced=${r.record.surfaced}` : `casu conventions miss: ${r.error}`;
  if (r.cmd === "misses")
    return [`casu conventions misses: ${r.count} total`,
      ...r.misses.map((m) => `  ${m.ts} ${m.entry_id} surfaced=${m.surfaced}${m.task_type ? ` task=${m.task_type}` : ""}${m.note ? ` — ${m.note}` : ""}`)].join("\n");
  return JSON.stringify(r, null, 2);
}
