# panel actions

provenance twin: kb/provenance/panel-actions.md.

vm-bound panel actions: rag-reindex, delegate-ingest, publish-doctor, report-generate kind infra run on the vm, never on the panel host. panel enqueues signed requests; vm runner verifies and executes fixed argv only. deploy/dns/secrets/canonical are never panel actions (kb admin-panel).

instances (deploy-budget registry infra entry): canonical infra.casuconsulto.click port 8098, instance /srv/projects/infra, auth store /srv/projects/casu-auth/passkeys.json; preview infra.preview.casuconsulto.click port 8095, instance /srv/preview/infra, auth store /srv/preview/infra/passkeys.json. both on cloudzy, ssh tacitus@cloud.casuconsulto.click:22.

queue layout: panel-actions dir beside the auth store (canonical /srv/projects/casu-auth/panel-actions/, preview /srv/preview/infra/panel-actions/) holding outbox.jsonl (signed requests), results.jsonl (runner results, reports ride inside lines), panel-actions.pub (base64url raw 32-byte ed25519 public key, copied in for the runner). private key panel-actions.key beside the auth store, outside the queue dir, mode 0600, never enters the channel.

request: {v:1, id, action, params, created_at, expires_at, nonce, origin_host, signature}. signature ed25519 over canonical json (sorted keys, compact separators, utf-8) excluding signature; signature/nonce base64url; ttl 7 days. params normalized panel-side, unknown keys refused both sides: rag-reindex {embed bool, default false}, delegate-ingest {host cloudzy|ec2|both, default both}, publish-doctor {}, report-generate {kind infra}.

runner scripts/panel-action-runner.py (stdlib only, pure-python ed25519 verify): ssh per kb ssh (explicit /home/hatch identity, durable hatch known_hosts accept-new, ProxyCommand=none) fetches outbox+pubkey per instance, verifies signature/expiry/schema/allowlist/origin_host, executes fixed argv only — rag-reindex bun run src/casu.js rag index [--no-embed when embed false], delegate-ingest bun run src/casu.js delegate ingest <host> --spot, publish-doctor bun run src/casu.js publish-doctor, report-generate composes doctor --json + delegate status + cloudzy watch if available (lines, whole percentages, unavailable labeled). result {id, action, ok, finished_at, lines, error?} appended to results.jsonl over ssh (single os.write append + fsync on host). refusals also append ok:false with the reason, once.

idempotency: processed ids /home/hatch/.cache/casu/panel-actions-processed.json (hatch-pinned, /root does not survive vm replacement); result payload cached there until delivery, so a failed results append retries delivery without re-executing. single-flight flock panel-actions.lock beside it; local audit panel-actions-audit.jsonl. --once default single pass, --dry-run fetch+verify writes nothing, --interval N loops, --instance canonical|preview. timeouts: ssh 60s, rag 1800s, others 900s.

deploy requirement: origin_host must equal the instance host — set CASU_PANEL_ORIGIN_HOST=infra.casuconsulto.click (canonical) / infra.preview.casuconsulto.click (preview) in each unit env, else the panel signs with the box hostname and the runner refuses. cron scheduling is the coordinator's, runner is cron-shaped (one pass, lock, exit 0 when already running).
