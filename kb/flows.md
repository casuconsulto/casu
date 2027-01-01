# flows

task-flows management surface (slice 4). spec: task-flows
(specs repo), management surface section.

## verb

`casu flows list|status|show <unit>|define ...`

- list/status: all units with edges, last settlement,
  watermark/consumed, blocked state + reason + escalation_due,
  lease/ack state per event, capabilities required/advertised,
  retry/deadline declarations, subscribers, counts. output names
  source (scheduler url + config source), scope, freshness
  (fetched_at, scheduler_at, age_ms). state is `empty` (no
  units), `ok`, `partial` (unit errors or queued events with no
  advertiser), or `unavailable` (unconfigured/unreachable/
  unauthorized — never reported as empty).
- show <unit>: declaration, state, settlements (receipts),
  events. unknown unit is `empty` with error naming it.
- define --file <unit.json>, or define --name <slug>
  [--needs a,b] [--depends-on unit:cap@1,...]
  [--schedule-interval secs|--schedule-daily HH:MM]
  [--outputs cap@1,...] [--expected-duration secs].
  validated before scheduling: payload trust refused client-side
  (command/shell/script/run/exec/argv never in a declaration),
  cycle and capability negotiation enforced server-side;
  rejection names why.

## config

env `TASK_FLOWS_URL` + `TASK_FLOWS_TOKEN` wins, else
`~/.config/casu/task-flows.json` {url, token}, else token file
`~/.config/casu/TASK_FLOWS_TOKEN` with canonical url
`https://api.casuconsulto.click/task-flows`. overrides:
`TASK_FLOWS_CONFIG_FILE`, `TASK_FLOWS_TOKEN_FILE`. token never
printed. local ratification: point TASK_FLOWS_URL at a local
scheduler server; live route check owed until slice 2 promotion
deploy is verified.

## execution architecture

decision: task-flows-flow-model (registered in decisions
db). units chained by declared dependencies; schedule
roots fire, downstream runs automatically. freshness is
watermark-based by default, with per-edge per-settlement
override. upstream failure blocks loudly — stale or skip
only by explicit declaration, never silently. retries are
per-unit declared, graph-executed, budget-visible.
cycles are rejected at load; recurrence is time-bound and
segregated. a diamond dependency fires once. agent units
are real graph nodes via bidipoqo; the receipt settles
the node. outputs are declared capabilities and receipt
outputs are keyed by them. scheduler runs on ec2,
block-to-deadline with watchdog, leases/heartbeat/
redelivery; payloads reference registered units with
validated args only, never raw commands.
