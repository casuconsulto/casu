# arm migration (t4g)

provenance twin: kb/provenance/arm-migration.md.

scaffold repo: `~/workspace/arm-migration`
(github casuconsulto/arm-migration). everything ready to switch
ec2 x86_64 → t4g.small arm64; no instance, dns, flip, or spend
executed. switch itself is oz go + window.

verified 2026-12-28:
- go: bownser, casu-discord-admin (+token-decrypt), casu-gitlog,
  noctis-remix cross-compile static arm64 clean.
- rust: 343-harness release binary arm64 (zig cc + static openssl
  cross-build; long-term reqwest rustls or native build cleaner).
  gigglebitch core .so arm64; renderer bin blocked arch-independent
  (pyo3 feature-gate fix needed in gigglebitch-core).
- python: zero aarch64 wheel gaps cp312 across kinesys (av,
  onnxruntime included), gigglebitch-api, tunes-add, casu-mcp, up,
  tasks/bidipoqo/casu-dl. ubuntu 24.04 glibc floor; do not pin
  manylinux_2_17.
- ruby tcpbot: nokogiri/sqlite3 precompiled aarch64 gems in lock;
  rmagick builds with libmagickwand-dev.
- node bgutil-pot: box-only, locate before migration, npm install
  on arm, never copy x86 node_modules.

scaffold contents: manifest.json inventory, build scripts,
provision.sh + sync-data.sh (dry-run default, confirm-gated),
data-manifest.tsv (22 rows, 11 TODO-path stores to locate live),
cutover-checklist.md (ttl pre-step, flip order wildcards last,
rollback dns-back + old box retained), units-inventory.md.

blockers before a window: elastic ip unknown, units/caddy live
harvest into staging, TODO-path stores located, giggle pyo3 gate,
bgutil-pot located. related: kb ec2-upsize, kb egress,
kb cloudzy-migration.
