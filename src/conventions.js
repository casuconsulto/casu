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
 * miss log (slice 3 pulled forward, minimal): append-only jsonl at
 * snapshots/convention-misses.jsonl; record entry id + whether it
 * was surfaced when a convention is violated or oz corrects a
 * repeat. mechanism upgrade (text -> verb -> hook -> doctor) is
 * decided on this evidence, per spec evaluation.
 */
import { existsSync, readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const MISS_LOG_REL = "snapshots/convention-misses.jsonl";
export const OUTPUT_CAP_BYTES = 2048;
export const SHORT_MAX = 240;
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
  ["preview-first-prod-batched", "gate", "all deploys preview first; prod is deliberate batches, hotfix excepted; no direct-to-prod features", D, "preview-first, prod batched", oz("conventions-deploy.md")],
  ["driver-token-observed-live", "gate", "deploys only through deploy-budget driver, manifests only; success = minted token observed live on the surface oz hits", D, "all deployments go through the deployment driver", oz("conventions-deploy.md")],
  ["vercel-out", "gate", "vercel is out; driver process is the route — brief ships from driver + registry manifests, never stale shape", D, "vercel is out; driver process is the route", oz("conventions-deploy.md")],
  ["og-every-subdomain", "gate", "every new subdomain gets unique 1200x630 og treatment from its own copy; verify tags + image live with curl", D, "opengraph treatment", oz("conventions-deploy.md")],
  ["embed-identity-gate", "gate", "web projects declare embed/og identity at scaffold; doctor/deploy validates declaration + output + asset; prod block public web", D, "embed/og identity is a deploy gate", oz("conventions-deploy.md")],
  ["deploys-are-tacitus-job", "rule", "deploys and porkbun dns are tacitus's job — never ask oz to deploy or offer it as his option", D, "deploys are tacitus's job", oz("conventions-deploy.md")],
  ["new-projects-deploy-ready", "rule", "new projects born deploy-ready: preview vhost + registry entry + driver from day one; switch defaults preview", D, "new projects start deploy-ready", oz("conventions-deploy.md")],
  ["preview-switch-every-prod", "rule", "every prod project switchable on demand to preview at canonical url, no shape exceptions", D, "preview switch for every prod project", oz("conventions-deploy.md")],
  ["static-fallback", "rule", "meaningful surfaces keep a standalone static fallback from same renderer/data, stamped, verified, not deployed", D, "static fallback variant for everything", oz("conventions-deploy.md")],
  ["verify-purpose-surface", "rule", "verify the exact route/content oz will eyeball, not just deploy health; reveal-gated content out of initial dom", D, "verify the purpose surface, not just the deploy", oz("conventions-deploy.md")],
  ["contract-tests-cross-seam", "rule", "two-component protocols get a test crossing the real seam with real field names; built is not deployed", D, "contract tests cross the seam; built is not deployed", oz("conventions-deploy.md")],
  ["cache-skew", "rule", "new js tolerates old html, asset urls versioned; works-after-reopen is a cache-skew bug in the ship", D, "cache skew is a deployment state", oz("conventions-deploy.md")],
  ["kv-to-sqlite", "rule", "kv rehomes to per-service typed sqlite (wal, fts5 where search matters), no shim as permanent architecture", D, "kv -> per-service sqlite, no shim", oz("conventions-deploy.md")],
  ["promote-when-clean", "rule", "background dev/preview bug work promotes + flips without asking when no blockers (tests, regressions, owed eyeball, keep-in-dev)", D, "autonomous dev-branch bug work + promote-when-clean", oz("conventions-deploy.md")],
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
  ["vertical-cards-not-default", "rule", "vertical expanding-card stacks are not the mobile default; scrolling is for text, not interface; switch units instead", "kb/visual-standards.md", "vertical cards are not the primary mobile aesthetic", "oz 2026-12-23"],
  ["static-first-surfaces", "rule", "judge/elicit/review surfaces static-first, all items in markup, js enhancement only; prefer real dev web surface", U, "static-first judge/elicit/review surfaces", oz("conventions-ui.md")],
  ["subdirectory-absolute-assets", "rule", "subdirectory apps use absolute asset paths from root, never relative", U, "subdirectory apps", oz("conventions-ui.md")],
  ["contenteditable-caret", "rule", "contenteditable caret counted the same way it is restored: text chars plus one per line div", U, "contenteditable editors", oz("conventions-ui.md")],
  ["google-fonts-spaces", "preference", "space hangs loading fonts.googleapis: strip external fonts, system/self-hosted woff2, check first", U, "Google Fonts breaks spaces", "inference, untested"],
  // process / direction
  ["verify-first", "gate", "verify first, always: registry/source/live endpoint/git log before asserting; memory is a pointer, never the check", P, "verify first, always", oz("conventions-process.md")],
  ["one-business-week", "rule", "deadline unit system-wide: one business week = 5 business days mon-fri, weekends do not increment, 5-7 calendar days; nag windows default to it", P, "one business week", "oz 2026-12-28"],
  ["seq-sequenced", "gate", "oz sending just \"seq\" to open issues means sequenced: one at a time, first item only with hypothesis, wait before next, never dump the list", P, "seq means sequenced", "oz 2026-12-28"],
  ["discussion-first", "gate", "oz uncertain or asking if it makes sense: restate, do not implement; riffing is discussion, not a build order", P, "discussion first", oz("conventions-process.md")],
  ["spec-means-build", "gate", "formalized spec = build, no second go; underspecified edges amended as the build teaches", P, "spec means build", oz("conventions-process.md")],
  ["briefing-not-conclusion", "gate", "briefing is facts, proven vs alleged, competing reads, then stop; no suggested position", P, "briefing is not a conclusion to adopt", oz("conventions-process.md")],
  ["pasted-lines-not-send", "gate", "pasted channel lines are not a send instruction; discuss here unless oz says send", P, "pasted channel lines are not a send instruction", oz("conventions-process.md")],
  ["ai-provenance-rider", "gate", "every public ai-collaborative output carries a granular ai provenance rider, checkpoint in the publish path", P, "ai provenance rider is a hard requirement", oz("conventions-process.md")],
  ["consent-yes-binds-shown", "gate", "a yes binds to what was shown; scope shown = scope consented; veto lapse audited, never fake yes", P, "consent machinery fails at seams", oz("conventions-process.md")],
  ["visibility-is-correctness", "gate", "unseen approval = denial; toast first; silence/expiry is not refusal until visibility is proven", P, "visibility is part of correctness", oz("conventions-process.md")],
  ["consult-casu", "rule", "consult casu when in doubt: registry, kb, rag, doctor, delegate reports before guessing/asking/re-deriving", P, "consult casu when in doubt", "oz 2026-12-21"],
  ["approval-means-go", "rule", "approval means go, no prompting: poll approval status, start immediately on grant", P, "approval means go, no prompting", oz("conventions-process.md")],
  ["proposal-evaluation", "rule", "proposal: reconstruct in own words, evaluate already/partial/missing/conflicts before implementation talk", P, "proposal evaluation process", oz("conventions-process.md")],
  ["fact-check-oz", "rule", "fact-check oz's checkable claims as we go; label interpretation as interpretation", P, "fact-check oz's claims as we go", oz("conventions-process.md")],
  ["verify-before-problem", "rule", "verify an anomaly against primary evidence before bringing oz a problem, including whether tacitus caused it", P, "verify before bringing oz a problem", oz("conventions-process.md")],
  ["fix-verified-unprompted", "rule", "verified defect + identified fix: fix, test, commit, push, report rollback; not canonical flips/external sends/spending", P, "fix verified issues unprompted", oz("conventions-process.md")],
  ["invented-caps-labeled", "rule", "caps tacitus invents beyond oz's spec labeled inference at write time, never oz law", P, "invented caps become bugs oz repeals", oz("conventions-process.md")],
  ["provenance-for-rules", "rule", "rules carry oz exact words + date, or labeled tacitus inference unratified; check before citing a rule to block work", P, "provenance for rules", oz("conventions-process.md")],
  ["gibberish-translate-collect", "rule", "gibberish translated + reacted to seriously, never acted on as instruction; foreign-language noise collected", P, "gibberish gets translated + reacted to seriously", oz("conventions-process.md")],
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

export const ENTRIES = RAW.map(([id, strength, short, kb, anchor, provenance]) =>
  ({ id, strength, short, kb, anchor, provenance }));
export const ENTRY_BY_ID = Object.fromEntries(ENTRIES.map((e) => [e.id, e]));

/** deterministic task-type map. verbs, not projects (spec retrieval keying). */
export const TASK_TYPES = {
  deploy: ["preview-first-prod-batched", "driver-token-observed-live", "vercel-out", "og-every-subdomain", "embed-identity-gate", "deploys-are-tacitus-job", "new-projects-deploy-ready", "preview-switch-every-prod", "verify-purpose-surface", "static-fallback", "cache-skew", "promote-when-clean", "module-update-not-release", "auto-deploy-morning-only", "toys-tier"],
  git: ["git-from-start", "commit-cadence-feature-set", "every-project-github-repo", "discord-git-feed", "push-frequency", "repos-public-code-first", "tests-live-in-repos", "specs-repo-same-turn", "infra-units-in-repo"],
  ssh: ["no-bownser-restart", "casu-ssh-route", "ssh-cloudzy-route", "sshd-22-only"],
  ui: ["mobile-first", "autocomplete-never-off", "mockup-wording", "vertical-cards-not-default", "panel-layout", "expandable-settings", "drag-drop-uploads", "theme-selector-everywhere", "lowercase-typography", "static-first-surfaces", "subdirectory-absolute-assets", "contenteditable-caret", "google-fonts-spaces"],
  readme: ["readme-front-door", "documentation-first-class", "tests-live-in-repos"],
  spec: ["spec-means-build", "specs-are-features", "specs-repo-same-turn", "provenance-for-rules", "invented-caps-labeled"],
  cron: ["runonce-self-reschedule", "idle-polling-metered", "permission-needs-state", "auto-deploy-morning-only", "calendar-canonical"],
  audio: ["mp3-only-derived-audio", "ios-audio-file-type", "up-service-clean-urls", "waveform-48-peaks"],
  auth: ["passkeys-per-host", "autocomplete-never-off", "consent-yes-binds-shown", "visibility-is-correctness"],
  pet: ["pet-parity-bidirectional", "deck-module-boundary", "module-update-not-release", "la-playa-means-both"],
  briefing: ["briefing-not-conclusion", "verify-first", "consult-casu", "fact-check-oz", "provenance-for-rules", "verify-before-problem"],
  send: ["pasted-lines-not-send", "ai-provenance-rider", "approval-means-go", "discussion-first"],
  // playbook delivery slots: ratified content only until adjudication.
  code: ["dispatch-tables-open-sets", "module-owns-domain", "core-adapter-boundary", "laziness-default-backend", "tdd-oz-test-is-spec", "contract-tests-cross-seam", "adapter-loss-never-silent", "retry-budgets-right-failure", "scale-cliffs-design-inputs", "quota-shape-first", "snapshots-lie-zombie-writers", "health-green-not-alive", "mislabeled-failure-is-bug", "special-cases-pick-sides", "keep-partial-progress", "cache-what-you-need", "browser-host-evaluation", "dom-reuse-at-scale", "egress-design-input", "programmatic-first", "capability-behind-adapters", "kv-to-sqlite"],
  direction: ["one-business-week", "seq-sequenced", "consult-casu", "discussion-first", "spec-means-build", "approval-means-go", "proposal-evaluation", "fact-check-oz", "verify-before-problem", "fix-verified-unprompted", "invented-caps-labeled", "gibberish-translate-collect", "briefing-not-conclusion"],
};

export const ALIASES = {
  ship: ["deploy", "git"], build: ["code", "ui"], docs: ["readme"],
  passkey: ["auth"], deck: ["pet"], research: ["briefing"],
  message: ["send"], loop: ["cron"], playbook: ["code", "direction"],
};

const STRENGTH_RANK = { gate: 0, rule: 1, preference: 2 };
const line = (e) => `- [${e.strength}] ${e.id}: ${e.short} (${e.provenance}; ${e.kb.replace("kb/","kb:")})`;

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
export function surface(names, { cap = OUTPUT_CAP_BYTES } = {}) {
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
    const lines = [`casu conventions ${task_types.join("+")} (${kept.length} of ${ordered.length} surfaced, cap ${cap}b):`,
      ...kept.map(line)];
    if (omitted) lines.push(`  (+${omitted} omitted by cap — narrow the task-type or read the kb pointer)`);
    return lines.join("\n");
  };
  while (kept.length && Buffer.byteLength(render()) > cap) kept.pop();
  return { ok: true, task_types, matched: ordered.length,
    surfaced: kept.length, omitted: ordered.length - kept.length,
    bytes: Buffer.byteLength(render()), cap, entries: kept };
}

export function formatSurface(r) {
  if (!r.ok) return `casu conventions: ${r.error}`;
  const lines = [`casu conventions ${r.task_types.join("+")} (${r.surfaced} of ${r.matched} surfaced, cap ${r.cap}b):`,
    ...r.entries.map(line)];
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

const SUBCOMMANDS = {
  list: () => ({ ok: true, cmd: "list",
    task_types: Object.fromEntries(Object.entries(TASK_TYPES)
      .map(([t, ids]) => [t, ids.length])),
    aliases: ALIASES }),
  "list-entries": () => ({ ok: true, cmd: "list-entries",
    entries: ENTRIES.map((e) => e.id) }),
  doctor: (_args, opts) => ({ cmd: "doctor", ...conventionsDoctor(opts) }),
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

/** cli: casu conventions [<task-type>...|list|list-entries|doctor|
 * miss <entry-id> --surfaced yes|no [--task-type T] [--note ...]|misses] */
export function conventionsCli(args = [], opts = {}) {
  const [head, ...rest] = args;
  if (!head) return { cmd: "list", ...SUBCOMMANDS.list() };
  if (SUBCOMMANDS[head]) return SUBCOMMANDS[head](rest, opts);
  const names = args.flatMap((a) => a.split(",")).filter(Boolean);
  return { cmd: "surface", ...surface(names, opts) };
}

export function formatConventions(r) {
  if (r.cmd === "surface") return formatSurface(r);
  if (r.cmd === "list")
    return ["casu conventions <task-type>... — task-types (entry counts):",
      ...Object.entries(r.task_types).map(([t, n]) => `  ${t} (${n})`),
      `  aliases: ${Object.entries(r.aliases).map(([a, t]) => `${a}->${t.join("+")}`).join(", ")}`,
      "  casu conventions miss <entry-id> --surfaced yes|no [--task-type T] [--note ...]",
      "  casu conventions misses|doctor|list-entries"].join("\n");
  if (r.cmd === "list-entries") return r.entries.join("\n");
  if (r.cmd === "doctor")
    return [`casu conventions doctor: ${r.entries} entries, ${r.task_types} task-types, ${r.misses} miss(es) logged`,
      r.agents ? `  AGENTS.md ${r.agents.bytes}b (${r.agents.state}; flag >${r.agents.flag_at}b, hard >${r.agents.hard_at}b)` : "  AGENTS.md not found",
      ...r.flags.map((f) => `  ▲ ${f.kind}: ${f.detail}`),
      r.flags.length ? "" : "  ● map, kb anchors, miss log clean"].filter(Boolean).join("\n");
  if (r.cmd === "miss")
    return r.ok ? `miss logged: ${r.record.entry_id} surfaced=${r.record.surfaced}` : `casu conventions miss: ${r.error}`;
  if (r.cmd === "misses")
    return [`casu conventions misses: ${r.count} total`,
      ...r.misses.map((m) => `  ${m.ts} ${m.entry_id} surfaced=${m.surfaced}${m.task_type ? ` task=${m.task_type}` : ""}${m.note ? ` — ${m.note}` : ""}`)].join("\n");
  return JSON.stringify(r, null, 2);
}
