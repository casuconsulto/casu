# doctor service

spec: casuconsulto/specs `doctor-service.md`. background battery,
each check (core/dns/auth) its own subprocess promise, store
`~/.cache/casu/doctor-store.json` with last_good_at per check,
written as each resolves. terminal `casu doctor` = status +
kickoff, runs no tests; `run` foreground (task `casu-doctor`
every 30m), `wait <check>` subscribes, `gate --class C` nags
state-changing while blocking check pending/stale/degraded,
force needs `--approved` recorded in store; reads never wait.
dns parallel concurrency 8 (16 throttles DoH egress to
all-unchecked, proven 2026-12-30; 8 = 134/134 in ~12s).
`--full` legacy inline report.
