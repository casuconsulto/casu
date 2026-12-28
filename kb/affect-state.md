# affect-state chassis

provenance twin: kb/provenance/affect-state.md.

pointer node. spec: casuconsulto/specs `affect-state-chassis.md`
(v0.6). background capture (oz 2026-12-28): producers existed
but nothing ran them — events stopped 2026-12-22, staleness 94%.
`casu affect capture` (script same) is the hourly mechanism feed,
casu maintenance step 6 before publish: audit deploy outcomes ->
verified-live/clean-ship/deploy-failed, latest ok publish-doctor
-> verification, publish-doctor/snapshot/delegate failures ->
tool-failed, baseline daily rows -> correction/unexamined/
pushback aggregates (weight = counted instances; oz friction,
echo, servant never feed state), dash tasks-data counts ->
load-snapshot (working+waiting / needs_you, counts only, stale
>48h skipped+named). dedupe (kind,ref), watermarks
`affect/capture-state.json`; first run backfilled mechanism truth
from 2026-12-22 marked imported+provenance, gap named — 147
events, log 4 -> 151, staleness 94% -> 0%. saturation finding:
census volume vs scale (uncertainty/momentum/agreement pinned
100%) is shadow data for post-baseline weight review, not tuned
mid-window. self hooks agents log in-moment:
`casu affect produce correction|unexamined-agreement|pushback|
weak-spot|checked-agreement|self-caught-error|verify-failed|
tool-failed|decision-closed|stall --ref <message-id>`.
readout publish automation:
publish on every affect event (30s debounce, pending in
`affect/publish-state.json`, failure never fails append),
hourly casu maintenance step 6 batch fallback. track-1 chassis
built shadow-only: `src/affect.js`, `casu affect
show|log|event|adjust|replay|import|baseline|doctor|shadow|config|set-mode`,
data `affect/` (events.jsonl truth, baseline.jsonl, shadow.jsonl,
readout.json for dash/corner pet, config kill switch; live
refused in code through baseline 2027-01-05). state is a
deterministic function of the log: replay verb with
counterfactual weight/tau overrides, simulated-labeled, never
mutates log; historical import marked imported+provenance,
gaps named, baseline not backfilled. fork name
settled "tacitus, restless", track 2 not authorized.

two tracks, one chassis. track 1 instrumentation for main-line
tacitus: six dimensions settled — uncertainty, friction,
staleness, load, momentum (positive side), unexamined agreement
(validation without checking accumulates cost; pushback/
verification discharges; contrarian overshoot measured, not
patched) — as measurements over an append-only event log, decay
computed at read, explicit behavior rules (verify more, slice
smaller), helpfulness never conditional. state readout settled:
compact metadata line in morning notes (six percentages +
threshold crossings), fuller evidence readout on-ask, live
readout surface (dash today numeric companion and/or tacitus corner page; corner
glitch-cat pet as ambient live readout face encoding the six
dimensions in motion/shape/glyphs (never color alone),
click/hover for percentages+evidence,
mechanism-generated, stale-labeled, never fake state on fetch
failure).

track 2 motivation fork: drives as prediction errors (curiosity,
attachment, irritation, recognition, restlessness). explicit
goal: restlessness as innovation engine and realism — stateful
perturbation, not random temperature; measured by fork proposing
things main tacitus wouldn't. one restlessness state,
context-routed: outlets → creativity, blocked/ignored →
irritability; outlets are first-class design. fork home settled:
corner publishing first (labeled section, subordinate branch,
not peer persona), then dedicated side chat only, never main
chat. isolated persona/state/log, annoying parts are data, no
promotion path except oz ruling.

constraints that bind any future build: state lives in casu and
survives the substrate; event log is truth, state recomputes from
it; oz can read/edit everything, kill switch per track; oz's
battery/cads data never feeds tacitus state (doctor check);
shadow mode before read-in; evaluation pre-set (correction rate
≥25% down, no oz-friction increase, blind-judging discipline
from kb/rag-embedding-ab). baseline settled: fresh two-week count first, window 2026-12-22
through 2027-01-05 inclusive america/chicago — correction rate,
unexamined agreement rate, echo/servant tallies continuing,
oz friction signals; tally chats + daily casu log,
mechanism-written where possible, self-report marked; no state
read-in during baseline (shadow logging only if chassis built);
treatment starts after window closes.

decisions still owed oz: track-2 build go; treatment flip after 2027-01-05.

slice A producers + readout publishing (shadow only):
`src/affect-producers.js`, verbs `casu affect produce|publish`
(standalone `scripts/affect-produce.js` same path minus casu audit
append, for cron/mechanism call sites). mechanism events require
a ref and dedupe by (kind, ref) — re-running a producer is a
no-op; batches keep partial progress, one bad input costs that
input only. call sites:

- deploy verification: `casu affect produce deploy-verified
  --ref <deploy-token> --project <slug>` -> verified-live +
  verification (staleness reset); `deploy-failed` on failure;
  `clean-ship` for a ship with no live proof (no staleness reset).
- any live-state check: `produce verification --ref <id>`
  (staleness reset); `produce claim-verified --ref <id>` also
  discharges uncertainty.
- load: `produce load-snapshot --owed-by-tacitus N --owed-by-oz M`
  or `--state-file <casu/dashboard state json>` (counts extracted,
  counts only — titles/content never enter the event; ref defaults
  to the snapshot date so daily re-runs dedupe).
- explicit hooks, source:self where no mechanism exists (ref =
  message id when available): `correction`, `self-caught-error`,
  `verify-failed`, `unexamined-agreement`, `checked-agreement`,
  `pushback`, `weak-spot`, `tool-failed`, `decision-closed`,
  `stall`.
- tally import: correction/agreement/pushback rows via
  `casu affect import --file` (provenance required, marked
  imported, deduped, gaps named, baseline never backfilled).
  echo/servant tallies have no affect kind by design — they are
  baseline counts (`casu affect baseline --echo/--servant`), not
  dimensions.

readout publishing follows the digest pattern: affect-api
service (~/workspace/affect-api, ec2 :8029, caddy
`handle /affect*`), public CORS read
`https://api.casuconsulto.click/affect/readout.json` for corner
pet + dash, bearer ingest `POST /affect/readout`, token
`~/.config/affect/write-token` (driver-minted, mode 600).
`casu affect publish` computes from the log, writes local
`affect/readout.json` (shadow:true, generated_at,
stale_after_seconds, percentages, dimensions evidence/confidence,
rules_in_force, threshold_crossings), then POSTs; a blocked
publish is named as a blocker, never faked. publish rides
producer cadence + at least hourly in shadow (consumers
stale-label past 3600s). remains: baseline daily entries from
2026-12-22, treatment flip decision after 2027-01-05, track 2
not authorized.
