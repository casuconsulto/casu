# progress

provenance twin: kb/provenance/progress.md.

progress producers are their own system (oz 2026-12-30): casu verb + mcp surface over one store, infra is a consumer wired in after. spec infra-progress-viewer.

record: `{id, owner, label, class, source, endpoint, phase, note, done, total, started, updated, heartbeat_at, terminal}`. class machine = realtime-ish producer; class agent = last-known update + age, no fake liveness. source push = producer reports through casu progress to the central ec2 apparatus; source direct = infra/ec2 reads the thing's own queryable endpoint/socket/local state (endpoint named on the record) — the realtime path for machine producers. heartbeat moves heartbeat_at only, never progress. stale: machine >2m, agent >15m, labeled with age. test records excluded from aggregates by default.

surfaces: `casu progress report|list|show|prune` (report pushes central when configured, failure labeled in output, local record still lands); mcp `progress_report` (operator tier) + `progress_list` on the casu endpoint; central intake `POST /casu/progress/report` + read `GET /casu/progress.json` on api.casuconsulto.click, bearer per owner, fail closed unconfigured, authed only never public. infra progress section aggregates central records grouped machine/agent/terminal, polls same-origin `/api/progress.json` only while visible.

feeds: tx progress emits a casu progress record (class agent, source push, id `tx:<tx-id>`) one-way; infra never reads tx state directly. doctor battery checks emit machine records (source direct, endpoint = doctor store file). delegate/agent briefs default to reporting progress through this system (verb or mcp) with phase + meter, so "update?" answers from state; a status file beside the work is a supplement, not the record.

config: central push from vm needs `CASU_PROGRESS_URL`+`CASU_PROGRESS_TOKEN` env or `~/.config/casu/progress-tokens.json` {url, token}; server intake needs `CASU_PROGRESS_TOKEN`/`CASU_PROGRESS_TOKENS` vars or progress-tokens.json beside the store; panel proxy needs `CASU_PROGRESS_TOKEN` on the panel host; casu-mcp needs `CASU_PROGRESS_TOKEN` on its host. unconfigured is named everywhere, never silent-empty.

open mechanism questions (oz flagged discussion): direct-query protocol shape beyond declare-endpoint + poll-while-open (auth per endpoint, response schema, socket vs http), push cadence bounds for machine producers, retention beyond 7d terminal prune.

settled 2026-12-30 seq walkthrough: unit = one named job; central ec2 apparatus is truth, local store cache/outbox (failed pushes queue progress-outbox.jsonl, flush on later report/sweep, never blocks the job); stale agent 30m before apparatus pull (sweep on central read + `casu progress sweep`, backoff 30m->4h); terminal kept 7d, terminal final, late updates anomalies, silence never terminal; update kinds advancing vs state (ambient casu-shell exec-post state updates, command identity only, 60s throttle + dedupe); query_address on record, `casu progress query <id>` attempt+timeout, failure serves last-known + age. unified-auth scopes progress:report/read/admin are grantable scope strings today; intake enforcement is bearer owner-binding until unified-auth cutover slice wires introspection — named gap, not silent.

history (oz 2026-12-31): every accepted report appends `{at, phase, done, total, note, kind, terminal}` to record history; current = last step. identical consecutive deduped, heartbeat never appends, cap 200 + history_dropped fold. rides central push (merge union), lean reads carry history_count only — `casu progress show <id> --history`, central `?history=1`, mcp `progress_list include_history=true`. infra rows expand to timeline (▶ advancing / ◐ info); panel lifecycle tx rows expand to progress elements inside the tx.

lifecycle terminal wiring (oz 2026-12-31): tx close/abort/seal terminalizes `tx:<id>` + `tx_id`-bound records automatically (close fills meter, abort keeps it); casu-shell EOF clean-closes open tx; `casu lifecycle session-end --tx <id> [--orphan]` explicit hook, orphan aborts with reason never silently done. report `--tx-id` binds a record to a tx.
