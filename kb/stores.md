# stores — per-property store inventory (gap g2)

provenance: g2 brief 2026-12-20. built: src/stores.js, verb
`casu stores [--json] [--no-live] [--write] [--project X]`,
tests/stores.test.js, generated snapshot snapshots/stores.json,
workpath store-inventory.

what it is: one entry per registry property (deploy-budget
registry.json, read live at run time — the count moves as the
registry grows; 68 at brief time, 69 when first run after
casu-gitlog enrolled), plus one entry per live store that maps to
no registry property (registered:false, never dropped, never
force-mapped). each entry: property, store_kind
(sqlite|jsonl|json|files|none-known|unknown), location_class
(ec2-box|cloudzy-box|cloudzy-preview-dist|external-kv+box|
multi-host-box|unknown), hosts, remote_dirs, env_names,
backup_status (backed-up|rebuildable|not-backed-up|unknown),
restore_route, verification_status
(live-observed|documented|manifest-derived), stateful,
preview_instance, live_files (host/project/file/bytes/mtime),
evidence[] naming exactly which source said what.

sources, and only these:
1. registry manifests: service/preview/dev remote_dir + ssh host,
   env_files env-var NAMES only (never values, never local
   credential paths), type/traits when present (registry carries
   none yet; fields pass through when they land), preview_mode/
   channels, explicit store hints in manifest notes (sqlite, box
   db paths, kv.json, state jsons, file store, blobs/clown-state/
   refresh-token box data, passkeys.json, KV_REST_API_* /
   *_STORE_FILE env names, data/exports mkdirs).
2. live server-casu stores endpoints (kb server): ec2
   api.casuconsulto.click/casu/stores.json + cloudzy
   casu-host.preview.casuconsulto.click/stores.json, names/sizes/
   mtimes only. the collector only sees .db/.sqlite/.sqlite3/
   .jsonl under <root>/<project>/ and {data,etc,archive}/, so live
   absence proves nothing about json/files stores and is never
   evidence of "no store". live files map to properties by exact
   remote_dir first (shell preview labels collide with api names:
   blog shell vs blog-api), then exact name, then unambiguous
   label/basename only. unreachable host = labeled in output,
   entries fall back to manifest-derived.
3. documented backup status, only where a document says so:
   deploy-budget ledger/bundles/switches backed-up hourly to s3 +
   r2 (deploy-budget docs/backup.md, restore = driver/backup.py
   drill); preview dists rebuildable (same doc); casu-gitlog
   gitlog-events.jsonl not-backed-up. everything else stateful is
   backup_status unknown with restore_route unknown — absence of
   a documented backup is not proof there is none, and casu does
   not invent either direction.

classification rules: stateful evidence (live db/jsonl or manifest
hint) beats surface shape; live sqlite outranks a json hint for
the primary kind, both stay in evidence. no stateful evidence +
preview dist / staged content / canonical statics / switch shell
/ proxy-to-store-owner = none-known + rebuildable, restore =
redeploy from source. no stateful evidence + an api surface the
manifest does not describe (vercel-shim tenant, generic preview
with api/ in set, passkey auth with no registry location,
preview-host caddy state) = unknown + unknown, counted in
stateful_unknowns: the gap list to close one property at a time
by documenting backup/restore or recording not-backed-up with
evidence. preview instances (-preview) keep their own entries;
an empty-start preview store is still unknown until documented
disposable.

snapshot: `casu stores --write` regenerates snapshots/stores.json
(counts, sources, stateful_unknowns, entries). it is a generated
record, not truth: regenerate before quoting counts. no audit
append (read-only verb; the snapshot is the record). no secret
values anywhere: env names and store file names/sizes only.
