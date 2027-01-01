# cloudzy wave0 backup + restore proof 2026-12-23

provenance twin: kb/provenance/cloudzy-wave0-backup-2026-12-23.md.

refresh of kb cloudzy-wave0-backup-2026-12-21, scoped to the
one-box wave0 list: passkey registries, ransom db, bownser
archive, tcpbot art, shim tenant state, preview-host state.
backup + restore proof only; no migration, no dns change, no
cutover, no service restart.

destinations (mode 700, not in git):
- vm (primary, complete): `~/workspace/backups/cloudzy-wave0-2026-12-23/`
  — `data/` payload, `manifest-sha256.txt` per-file sha256+size,
  `verify-result.json`, `logs/`, `run-backup.sh`,
  `verify-restore.py`. hardlink-seeded from the 2026-12-21 backup
  (workspace quota), rsync `--delete` deltas over it; the dec 21
  copy is untouched.
- ec2 (second copy, complete): `ubuntu@api.casuconsulto.click:~/backups/cloudzy-wave0-2026-12-23/`
  same layout, 944/944 manifest lines sha256 OK on ec2,
  6,573,679,225 bytes, disk 45% used after. long rsyncs to ec2
  drop every ~5-7min; `--partial` retry loop carried it.

method: sqlite stores snapshotted on cloudzy via python sqlite3
backup api (wal-safe, read-only source) into
`/tmp/wave0-stage-20261223` (removed after transfer),
integrity_check + per-table row counts in
`sqlite-snapshot-counts.json` (in backup), then rsync -aH over
explicit-key ssh (tacitus@cloud.casuconsulto.click). file stores
rsynced direct. excluded by design: `.env`, `.deploy-token`,
`*token*` files (incl. shim `hub/api/bouncer/_*-token.js`, which
the dec 21 copy had carried — removed from this copy), venvs,
code trees beyond preview-host, preview dists (git-rebuildable +
wave1 counterpart already on ec2). no secret values read or
recorded; names/sizes/counts/hashes only.

findings / deltas since 2026-12-21:
- ransom.db grew 318,078,976 → 339,234,816 bytes, 614,042 rows /
  16 tables → 615,084 / 17. renders 112 → 114 files. blobs
  unchanged: 603 files / 6,065,491,288 bytes, source-vs-backup
  aggregate sha256 equal (24a8c5af…).
- casu-auth passkeys 2 → 4 credentials (file changed
  2026-12-23); infra 1, harness-gate 1, unchanged. only three
  `passkeys*.json` exist under cloudzy `/srv`.
- dashboard store.json 503,209 → 612,519 bytes, 6 → 8 keys
  (incl. `dashboard:passkeys`, 4 travel-index keys). shim tree
  183 files (dec 21: 184, minus 2 token code files, plus churn).
- music kv `/tmp/music-explorer-kv.json` still tmpfs and still
  challenge-only: 4 challenge keys, no
  `music:passkey:credentials` key. music passkey recovery is
  re-enrollment, not restore, unless that changes.
- bownser archive/logs/users and tcpbot art/extendobot/seed
  byte-identical to dec 21 (aggregate hashes unchanged; source
  mtimes predate dec 21). no bownser/tcpbot unit runs on
  cloudzy; the box copies are the archive of record.
- preview-host state (new in this refresh): `/srv/preview-host`
  code/unit/readme (6 files excl. `.deploy-token`, `__pycache__`)
  + `preview-labels.json` inventory of `/srv/preview`: 43 labels,
  7,951 files, 1,179,768,939 bytes, deploy-token presence per
  label (values never read). dist trees themselves are the
  wave1 ec2 counterpart's job, not duplicated here.

## stores

run 2026-12-24 01:11–01:14 utc (2026-12-23 19:11–19:14 cst).
total 944 files, 6,573,679,225 bytes counted.

| store (source) | backup path | files | bytes |
|---|---|---:|---:|
| ransom blobs `/srv/projects/ransom/blobs` | `data/ransom/blobs` | 603 | 6,065,491,288 |
| ransom renders | `data/ransom/renders` | 114 | 47,255,765 |
| sqlite snapshots (5 dbs, below) | `data/sqlite-snapshots` | 6 | 431,216,183 |
| bownser logs + users.json | `data/bownser` | 27 | 27,342,180 |
| shim `/srv/vercel-shim` excl secrets | `data/shim` | 183 | 2,192,726 |
| preview-host + label inventory | `data/preview-host` | 6 | 38,635 |
| passkey registries infra/casu-auth/harness-gate + music tmp kv | `data/passkeys` | 4 | 3,184 |
| tcpbot extendobot box-seed | `data/tcpbot` | 1 | 139,264 |

sqlite snapshots (backup-api, integrity ok all, row counts =
source at snapshot): ransom.db 339,234,816B 615,084 rows/17
tables; ransom flags.db 16,384B 2/1; bownser archive.db
18,944,000B 47,137/7; tcpbot art.sqlite3 68,968,448B 87,687/2;
tcpbot extendobot.sqlite3 4,050,944B 37,292/16. dashboard
store.json 612,519B 8 keys.

aggregate sha256 (sha256 of sorted per-file `hash relpath`
lines; per-file manifest in backup dir): ransom
8a139d19473229bc7e42d00b4de1c2bc639c4d921401888bd034e8081963577a,
sqlite-snapshots
92e5dc5f5871b90e488833c7735ed11c494e27b39eff488bf5316c9c79434667,
shim b333734a4eb851b5c3cd6396e1c0619ab3f3ceac95339bde74624ff54b520e06,
bownser
555e4e5381efe494cb075b5267de6810460b2bb2b15efeeb2b337b8ed512d9dd,
preview-host
0fc77f0c0b7f38f3db67d983d8c5683d9b92e8591542ef4a9f2f69e61df6f949,
passkeys
320e8360a7258bf14c4433a35c6fc03d99c817b04c5d803d39730d2a68d6332c,
tcpbot
166af0816ee865a175f545579b70d96f062fc23cb23535d1cc22d2ba578dd682.

## restore proof

`verify-restore.py` (in backup dir, log `logs/verify-restore.log`,
exit 0): full tree restored to scratch (hardlink copy, workspace
quota) and re-inventoried — 944 files / 6,573,679,225 bytes,
per-file sha256 manifest match exact. every non-blob store
(341 files / 508,187,937 bytes) additionally byte-copied to a
second scratch and hash-matched. sqlite in byte-copy scratch:
integrity_check ok x5, per-table row counts equal source
snapshot counts x5. json stores parse with expected shapes
(dashboard 8 keys, passkey lists 1/4/1, music kv 4 challenge
keys, preview-labels 43). blobs 603 files / 6,065,491,288 bytes.
source-hash equality: 3 passkeys.json, music kv, dashboard
store.json, bownser users.json, preview_host.py all matched
cloudzy sha256 exactly; blobs aggregate equal both sides.
scratch removed after proof; cloudzy staging removed. ec2
second copy verified on ec2 against the same manifest:
944/944 sha256 OK.

## not covered / owed

- secrets/env/token files excluded above: restoring services on
  a new box still needs env re-provisioning (oz/operator act).
- outside this scope, still only in the dec 21 backup: deck-edge,
  up files/screenshots.db, aohell dbs, casu-host audit history.
  refresh those before any wave that moves them.
- preview dist trees: wave1 ec2 counterpart (2026-12-21 sync);
  rerun counterpart-sync before any dns flip.
- refresh cadence: one-shot 2026-12-23; stores keep changing on
  cloudzy until cutover/death. re-run `run-backup.sh` +
  `verify-restore.py` before any wave.
