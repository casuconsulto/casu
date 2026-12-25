# casu server read-only slice

form: python stdlib http service, structure-derived inventory.
function: panel/vm casu gather live server state from both hosts source-labeled: ec2 existing api host + cloudzy counterpart preview property (stage4).
rationale: vm casu client/workhorse, server casu interface mirrors hosted structure; server down means everything down.

endpoints GET/HEAD only: ec2 `/casu/health`, `status.json`, `structure.json`, `processes.json`, `stores.json`, `logs.json`, `units.json`, `manifest.json`, preview base `/casu-preview`; cloudzy counterpart same paths at root of `casu-host.preview.casuconsulto.click` (base "", port 8097, scan roots /srv/*, host_label cloudzy).
auth: public read-only summary, sensitive fields excluded (no env, process args, log content, secret values). auth owed before actions/private fields, v2.
deploy: driver service manifests casu-api-preview then casu-api (ec2), casu-host-cloudzy (cloudzy preview property), token observed live each. rollback: previous unit/config via driver redeploy prior commit, caddy handle removal backup-first by driver.
wave3 cap30: config read at request time from environ (env as data, one module for prod/preview/cloudzy + lazy python tenant `casu` in deploy-budget tenant-hosts, module from the preview tree, per-env data/token/audit paths); compact json, byte-capped ttl payload cache (CASU_CACHE_MAX_BYTES default 1MiB), audit history tail-read byte budget, registry-doctor byte cap, storage-audit bounded top-15 heap, malloc_trim after heavy work; preview unit MALLOC_ARENA_MAX=2 + MemoryMax=30M. audit scheduler own-unit only (__main__); lazy tenant never starts a second one. canonical units untouched rollback, no flip.
