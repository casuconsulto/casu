# server casu

provenance twin: kb/provenance/server.md.

vm casu client/workhorse, server casu interface existing api host. panel gathers live structure/status/processes/stores/logs/units from both hosts source-labeled: ec2 /casu/*.json + cloudzy counterpart casu-host.preview.casuconsulto.click/*.json (stage4), fallback snapshot. host audit collectors + /registry-doctor.json on same server (kb host-audit). read-only v1; panel private/actions passcode/passkey gated (kb auth). structure mirrors hosted layout, derived/inferred, source/freshness labeled.

typed reads (2027-01-02): `GET /casu/tx.json?state=`, `GET /casu/tx/<id>.json`, `GET /casu/specs.json?project=` serve cli-shape records (tx list lean rows / tx show story; modular specs proposed/pending/done rows + dependency graph edges, unresolved named) from server-local stores (`CASU_TX_STORE`, `CASU_SPECS_DIR`; defaults `snapshots/transactions`, `specs` beside the server tree). auth is the scriptable pairing device gate (`scriptable:read`, same facts as facts: unauth 401, unconfigured 503, revoked device loses reads). missing store is 503 unavailable named, never empty; payloads carry source + newest-record mtime so a seeded snapshot cannot pose as live vm state. module `src/typed-reads.js`; shapes replicated from the cli modules (sync-set boundary) and pinned by contract test.
