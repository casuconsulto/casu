# scripts

- docgen.js: extract docstring comments from src/ to docs/code.md.
- build-panel-preview.js: bun-build panel shell/snapshot preview-dist index/api/healthz, live server + host audit bundle fallback (hosted panel fetches live registry/doctor/audit).
- embed-gemini.py: rag embeddings helper, stdin {texts} stdout {vectors,model}, gemini-embedding-001 via dynamic_credentials custom.gemini surrogate, batch then sequential, secret-free errors.
- preview-server.py: hosted panel server (dev/preview/canonical instances), fetches ec2+cloudzy server casu live per request (5s cache), injects html/api/healthz, token route, passcode/passkey auth gate for private/actions (stdlib webauthn verify), prod pill strip, live registry/doctor + host audit injection, /api/audit/run heavy login gate.
- panel-action-runner.py: vm runner for signed panel actions (kb panel-actions), ssh fetch outbox+pubkey per infra instance, ed25519 verify/expiry/allowlist, fixed argv only (rag-reindex/delegate-ingest/publish-doctor/report-generate), results append, processed-id idempotency + flock + audit, --once/--dry-run/--interval.
- seed-lane-briefs.js: seed snapshots/lane-briefs.json from pending census + routing table; replaces seed briefs only, lane-touched survive.
- publish-typed-reads.js: sync typed-reads stores (snapshots/transactions + modular specs trees) to casu-api prod/preview on ec2 between deploys; host/key/remote_dir from deploy-budget registry manifest, --channel/--dry-run (kb server).
