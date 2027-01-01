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
