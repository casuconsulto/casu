# casu — index

what it is (infra): infra panel: passkey-gated admin for the whole estate — audit, doctor, environments.
what it is (casu-api): casu server read-only api: structure, status, stores, logs under api.casuconsulto.click/casu.
what it is (casu-host-cloudzy): cloudzy counterpart of the casu host inventory, source-labeled.
what it is (harness-gate): passkey front door to the 343-harness shell.

agents: read this first. casu v1 doctor-core, bun/js front gate/librarian.

- README.md: newcomer readme — what casu is/does, how it works, structure, run/use, status/notes; history/design notes in docs/history.md.
- src/: cli core. open src/index.md.
- kb/: explain topics markdown truth. open kb/index.md.
- docs/: spec, discussion log, generated code docs. open docs/index.md.
- tests/: bun tests. open tests/index.md.
- scripts/: docgen. open scripts/index.md.
- server/: server casu read-only api slice. open server/index.md.
- audit/: append-only audit jsonl. open audit/index.md.
- assets/: infra panel embed assets og/favicon/icons/manifest. open assets/index.md.
- examples/: stage2 example templates every taxonomy type. open examples/index.md.
- affect/: track-1 affect-state chassis data, shadow only. open affect/index.md.
- snapshots/: dns/caddy/switch snapshot exports (casu snapshot). open snapshots/index.md.
- decisions/: canonical decisions store + rendered view. open decisions/index.md.
- tools/: doctor-go tooling. open tools/index.md.
- manifests/: generated operation manifests (declaration in code is source, kb fetch). fetch-operations.json from src/fetch-operations.js via bun run gen:fetch-manifest.

verbs: explain, status, doctor, workpath, where, index, panel, deploy (stage1 routes), examples/new (stage2), problems/advisory/decide (stage3), cloudzy (stage4 plan only), canonical (stage5 flip criterion checklist; workpath canonical-flip, kb auth), rag (v1 two corpora one engine: index/search/related/node/bootstrap/propose/doctor, kb rag), export/import (map+rebuild-strategy backup of knowledge store, kb export-import), snapshot (dns/caddy/switches git-side exports, snapshots/, kb snapshots), dns (provider-agnostic core + porkbun adapter, ensure/doctor, kb dns), affect (track-1 instrumentation chassis, shadow through baseline, kb affect-state), decisions (canonical rulings check/write/supersede/query/provenance/candidates/miss/backfill, kb decisions), automation (cron/hook/discord inventory + tabula drift, snapshots/automation.json, kb automation; doctor tabula-stale). --json structured. admin panel public read/audit + problems/advisory + hosts/migration + passcode/passkey-gated private/actions, preview infra.preview.casuconsulto.click live ec2+cloudzy at request time source-labeled + labeled registry/doctor snapshot; canonical infra.casuconsulto.click only when criterion flip_ready. casu-plugin.js vendored (own missing-plugin flag clear).
