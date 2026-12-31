# log consult practice

provenance twin: kb/provenance/log-consult-practice.md — dates, attribution, and source material live there; this file keeps the current rules only.

spec: central-logging (specs repo). apparatus: `casu logs <property>`, `casu logs problems`, ingest `POST /casu/logs/ingest` per-property bearer.

consult wiring: readers default to central — env `CASU_LOGS_URL`+`CASU_LOGS_READ_TOKEN` wins, else the read token in `~/.config/casu/logs-tokens.json` pairs with `https://api.casuconsulto.click/casu` (`logs.consultConfig()`); `--local` forces the local store. no token + no local store = labeled unavailable, never silent-empty (2026-12-30: vm consults read a nonexistent local `snapshots/logs.db` and reported a healthy estate; central had the lines all along). `casu logs kinds` reads central `/logs/kinds.json` once the server side is deployed, labeled unavailable until then.

## logging regularly

- log at the point of decision/failure, structured: property, level, kind, msg, fields, trace. kind is stable and namespaced; msg is for humans; fields carry the numbers.
- error = something failed that someone may need to fix; warning = degraded/retrying/near a bound; info = state changes worth consulting later. debug stays local (la.logia / property-local), never central.
- la.logia forwards error + warning up; info/debug stay local.
- producer redacts secrets before sending; ingest redaction is a backstop, not the boundary.
- retention: error/warning 180d, info 30d, rotation deletes as events age out (`casu logs rotate`).

## consulting

- start from the aggregate (`casu logs problems`), then open the lines (`casu logs <property> --fingerprint F`). aggregates rank; lines prove.
- open every cited line before citing it. a citation is id + fingerprint + ts, not a paraphrase.
- mark every claimed cause PROVED or GUESS. PROVED = a log line, test, or live check shows it. GUESS = inference, however confident. a debugging brief that cannot point at lines is a guess brief and says so at the top.
- state fix economics: what the fix saves (time, failures, noise) vs what it stops (behavior, coverage, a lane). a fix that stops more than it saves needs oz's call.
- before blaming a change, run the unchanged-version control where feasible: same day, same inputs, version without the change. if the failure reproduces there, the change is not the cause.
- same-day evidence beats memory: consult today's lines before reconstructing from priors. memory is a pointer, never the check.
- after a fix, consult again: the fingerprint count stops rising, or the fix did not land. verify the endpoint, not the catalog.

## brief shape

debugging brief: symptom (cited lines), cause marks (PROVED/GUESS per claim), control result if run, fix + economics, verification consult after. no verdict language on guesses.

## producers + enrollment (slice 2)

- helper: `src/log-producer.js`, dependency-free single file to vendor into a property. `createLogger({property, token})` / `loggerFromEnv(property)` (`CASU_LOGS_TOKEN`, `CASU_LOGS_URL` override). error/warning/info batched central; debug local sink only; send failures buffer bounded with dropped counted, never throw at the log site; producer redacts msg/fields before sending.
- enrollment: `casu logs enroll [--property P] [--apply]` mints per-property bearers for top properties (service channel + canonical host, not retired) into the token file outside git (`~/.config/casu/logs-tokens.json` local, `logs-tokens.json` beside the store on the api host), mode 600, names/count only printed, existing tokens untouched. ship the file to the api host over ssh; verify with an ingest probe per property class, never print values.
- consumers of the aggregate: `casu problems|advisory` ranks log fingerprints (error on canonical = prod debt, warning lower; `--no-logs` labels unchecked); `casu errors list` joins log fingerprints (max count, never summed); `casu queue sync-logs` opens one queue item per fingerprint over threshold (error ≥1, warning ≥3), deduped, growth events.
- doctor: new central kinds informational (`log-kind-new-*`), acknowledge with `casu logs acknowledge --kind K`; panel logs section shows aggregate + kinds via shared `logs.consultLogs()` — build-time central snapshot labeled fetched-at, hosted infra re-consults server-side at request time (preview-server.py, read token from env/box token file only, never in html); unavailable is labeled unavailable, enrollment advice only for verified-empty central (2026-12-31: panel rendered no-lines from absent local store).

## estate wiring (slice 3)

- bun estate: vendored helper at deploy-budget `router/log-producer.mjs` (sync from casu `src/log-producer.js`, never fork). host-router loads the token map (`CASU_LOGS_TOKENS_FILE`, box `~/host-router/logs-tokens.json` mode 600, count only logged) and ModuleHost forwards per tenant: host failure events (`estate.load_failed|worker_error|enricher_failed|dispose_failed` error, `estate.header_timeout|pin_expired` warning, `estate.load` info) + `ctx.log(msg[, level[, kind]])` (failure-shaped default error). module→property map in `modules.mjs` LOG_PROPERTY; admin/store/switch-writer enrolled 2026-12-30 as estate-admin/estate-store/switch-writer (57 properties), no estate module local-only.
- la.logia forwarder: contract stub + deck relay in kb/la-logia-forwarder-relay.md, build deck lane.

## casu self-logging + silent producers (producer sweep slice 3, 2026-12-31)

- vocabulary (closed, `SELF_LOG_KINDS` in src/logs.js, property casu): `casu.ingest_rejected` warning (auth/validation/rate/property-mismatch/bad-json, claimed property capped, no msg or credential material, throttled per kind+reason with suppressed count on the next landed line), `casu.rotate` info (applied rotation only; dry-run writes nothing), `casu.consult_unavailable` warning (read-auth/query failure on the consult routes, written direct to store — logging a consult failure never itself consults). self-log never throws into the request path. deploy/doctor failure kinds held: cli-side seam needs the remote producer path plus gate-block-vs-failure distinction, named not wired.
- rotation acts central: `POST /logs/rotate` casu producer bearer only (read token stays read-only); `casu logs rotate [--apply]` goes central when configured, `--local` forces the local store, missing casu token is labeled unavailable — never a silent rotate of an absent local store.
- doctor silent-producer: enrolled property (token-file names) with no non-enrollment line in 14d (inference) flags `log-silent-<property>` informational; enrollment line alone is a token, not coverage; recent enrollment is the baseline; zero lines flags immediately. per-property rows from `GET /logs/properties.json` (read auth) via shared consultLogs properties opt-in; consult/rows/enrolled-list failure labels the check unavailable, never silent-healthy.

## producer wiring + silent triage (2026-12-31)

- auth/secrets mapped: auth enrolled, `auth.login_failed|scope_clamped` warning, `auth.session_revoked` info, `auth.error` error, no credential material. secrets enrolled as secret-registry, kinds-only no values (oz): host-side scrub in modules.mjs, fields allowlisted outcome/actor/count/env, `secrets.read|load|event` info, `secrets.denied` warning, `secrets.error` error, canary-tested.
- tenant kinds: ctx.log carries real `<module>.<event>` kinds (admin/player/themes/tasks/ransom/audit/login); unkinded default is `<module>.log`, tenant.log retired; dispatch throw is `<module>.handler_failed` error; worker ctx.log forwards central. python/lazy upstream 5xx is `tenant.error` error fields.module, rate-bounded, status-only (no traceback central).
- tasks: canonical api tasks is uvicorn fastapi bypassing host-router; estate module wiring proved via lazy route estate.load. routing flip is oz's call.
- silent triage 2026-12-31 (33 enrolled, no non-enrollment line; doctor flags from ~jan 12): duplicate/api faces of emitting tenants (blog-api, casu-api, player-api, aohell-shell, dashboard-grammar, tunes-shell) — silent-by-design unless their own process gains a seam, coverage via emitting sibling; static/shell/toy surfaces (approve, casu-clown, casu-gitlog, casu-shell-toy, diglet, euthymia, go, markus-judge, markus-mirror, metapoiesis, rd2000-image-player, reaction-prosthesis, retention-pond, sigsegv, trackist, up, wanderlust-private) — silent-by-design, no server producer; infrastructure/services still owed wiring (deploy-budget, elicit, hardchats, hardchats-relay, harness-gate, host-router, lazy-node-host, preview-host, ssr-host, vault) — not silent-by-design, doctor flag is the reminder.
