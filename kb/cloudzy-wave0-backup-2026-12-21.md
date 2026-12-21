# cloudzy wave0 backup + restore proof 2026-12-21

provenance: oz 2026-12-21 wave0 (kb cloudzy-migration readiness
inventory 2026-12-20 data-loss list). backup + restore proof only;
no migration, no dns change, no cutover.

destination (vm, durable, mode 700, not in git):
`~/workspace/backups/cloudzy-wave0-2026-12-21/` — `data/` payload,
`manifest-sha256.txt` per-file sha256+size, `verify-result.json`,
`logs/`, `run-backup*.sh`, `verify-restore.py`. this kb file is the
manifest of record; payload/secrets/data never enter git.

method: sqlite stores snapshotted on cloudzy via python sqlite3
backup api (wal-safe, read-only source) into `/tmp/wave0-stage`,
integrity_check + per-table row counts recorded in
`sqlite-snapshot-counts.json` (in backup), then rsync -aH over
`casu ssh` route (tacitus@cloud.casuconsulto.click, explicit key)
to vm. file stores rsynced direct. excluded by design: `.env`,
`.deploy-token`, `indexer.credential`, venvs, code trees,
preview dists (git-rebuildable). env/token values were never read;
env var names only, to locate stores.

findings while locating stores:
- dashboard kv is not external: no KV_REST_API_*/UPSTASH_* env
  names in dashboard .env; DASHBOARD_STORE_FILE set, store is
  `/srv/vercel-shim/dashboard/data/store.json` (6 keys incl.
  `dashboard:passkeys`). upstash creds were vercel secret-type,
  unrecoverable (code comment, _lib.js) — box file is the store.
- music passkey kv is `/tmp/music-explorer-kv.json` (no
  MUSIC_KV_FILE, no kv env): tmpfs, reboot-volatile, and at backup
  time held only 3 expiring challenge keys, no
  `music:passkey:credentials` key. backed up as-is; registry is
  effectively empty today — re-enrollment, not restore, is the
  music passkey recovery story unless that changes.
- passkey registries on box: infra (1 cred), casu-auth (2),
  harness-gate (1), dashboard (inside store.json), music (above).
  hardchats passkeys.json beside bownser users.json does not exist
  on cloudzy; users.json itself backed up.
- aohell dbs are wal-heavy: 4KB main + 152KB/1.83MB wal. raw file
  copy would have lost nearly everything; backup-api snapshot is
  load-bearing. prod 6 rows, preview 89 rows.
- deck-edge shrank since inventory: 149MB/57 files at backup
  (build 426 zips + module jsons), not 513MB.
- ransom-preview db is a 30-byte stub, blobs empty — nothing to
  back up there; prod ransom.db 318MB + blobs corpus is the store.
- casu-host audit-history.jsonl is live-appending; hash changed
  between copy and source check, refreshed at end of run.

## stores

run 2026-12-21 16:48-17:37 utc (10:48-11:37 cst), transfer
~2.5MB/s aggregate path cap. total 1,035 files, 6,793,691,248
bytes counted (6.3GiB on disk; deck-edge hardlink counted twice
in byte total). percentages of counted total.

| store (source) | backup path | files | bytes | % |
|---|---|---:|---:|---:|
| ransom blobs corpus `/srv/projects/ransom/blobs` | `data/ransom/blobs` | 603 | 6,065,491,288 | 89.28 |
| ransom renders | `data/ransom/renders` | 112 | 47,030,606 | 0.69 |
| sqlite snapshots (8 dbs, below) | `data/sqlite-snapshots` | 9 | 410,638,624 | 6.04 |
| deck-edge `/srv/deck-edge` | `data/deck-edge` | 56 | 233,830,000 counted / 155,989,570 disk | 3.44 |
| bownser logs + users.json | `data/bownser` | 27 | 27,342,180 | 0.40 |
| up files (screenshots uploads) | `data/up/files` | 38 | 6,882,178 | 0.10 |
| vercel-shim whole tree excl secrets (dashboard kv, hub/daily/themes/rng/music handler state) | `data/shim` | 184 | 2,069,685 | 0.03 |
| casu-host audit-history.jsonl | `data/casu-host` | 1 | 265,333 | 0.00 |
| tcpbot extendobot box-seed | `data/tcpbot` | 1 | 139,264 | 0.00 |
| passkey registries infra/casu-auth/harness-gate + music tmp kv | `data/passkeys` | 4 | 2,090 | 0.00 |

sqlite snapshots (backup-api, integrity ok all, row counts =
source at snapshot): ransom.db 318,078,976B 614,042 rows/16
tables; ransom flags.db 16,384B 2/1; bownser archive.db
18,944,000B 47,137/7; tcpbot art.sqlite3 68,968,448B 87,687/2;
tcpbot extendobot.sqlite3 4,050,944B 37,292/16; aohell.db
61,440B 6/5; aohell-preview.db 479,232B 89/5; up
screenshots.db 36,864B 11/7. dashboard store.json 503,209B
6 keys; daily data.json 38,048B, lifelog.json 15,221B; hub
snapshot/seed/repos/layout jsons in shim tree.

aggregate sha256 (sha256 of sorted per-file `hash relpath`
lines; per-file manifest in backup dir): ransom
18a44dbb4855959b704dc0edebfee2dfad26b00224dd58659405ec259304c805,
sqlite-snapshots
b31ba2e0e49c906606b4bca1adf752f9e635abe3733c624fdf2ff56b88cfe5b0,
deck-edge
5a6cf259873fbf73fb72b2956eadac5b516985def73191917127703e79a68be3,
bownser
555e4e5381efe494cb075b5267de6810460b2bb2b15efeeb2b337b8ed512d9dd,
shim
36c12e21fd0b2c5bffc7415866bdb6988c2d0f82d66201e1b85e3cacc5d3661b,
up fb4d75a8f894144cd57fec9f378d51fab4489398f079862eccbc8a2fce5d20e1,
passkeys
6135d7881ec371fc4c7b6b836d3209bce23a64135cfe1f279b4021b94630c863,
casu-host
aeed1e3d41441e32855e2e688edaedfa13a529312d2e2eab57a56c924a8f21f6,
tcpbot
166af0816ee865a175f545579b70d96f062fc23cb23535d1cc22d2ba578dd682.
blobs-only source-vs-backup aggregate (sha256sum sorted, both
sides): bbbc993b82f21f230c1d6721a14124ee0c0788d6fa53ae0f4d3e651362d2ed2c
== source, 603/603 files.

## restore proof

`verify-restore.py` (in backup dir, log `logs/verify-restore.log`):
copied `data/` to scratch `restore-scratch/` inside backup dir,
re-inventoried: 1,035 files / 6,793,691,248 bytes, per-file
sha256 manifest match exact. sqlite in scratch: integrity_check
ok x8, per-table row counts equal source snapshot counts x8.
json stores parse in scratch with expected shapes (dashboard
6 keys, passkey lists 1/2/1, music kv 3 challenge keys, daily
entries/measures, deck version.json 12 keys, audit 483 lines).
deck-edge 34 zips `testzip` clean, 0 bad. blobs 603 files /
6,065,491,288 bytes. source-hash spot equality pre-restore:
all 8 db snapshots, dashboard store.json, 3 passkeys.json,
music kv, bownser users.json, deck version.json matched cloudzy
sha256 exactly; audit-history differed only by live appends and
was refreshed. scratch removed after proof; cloudzy staging
`/tmp/wave0-stage` removed after transfer. no service restart,
no dns, no migration performed.

## not covered / owed

- secrets/env/token files excluded above: restoring services on a
  new box still needs env re-provisioning (oz/operator act).
- 343-harness (2.6GB), toys, approve, preview dists, canonical
  statics, hardchats-prod www: outside this wave0 data-loss list,
  not backed up here.
- single vm copy: no off-vm second copy yet (s3/r2 or ec2) — owed
  decision, vm loss = backup loss.
- refresh cadence: one-shot 2026-12-21; stores keep changing on
  cloudzy until cutover/death. re-run scripts before any wave.
