# tabula rasa — restore procedure, blank slate to current state

provenance: oz, 2026-12-20 16:36 cst: "everything else should be
restorable because it's all on github already. the systems are at
least. we probably should maintain a living document that maintains
the entire procedure one should undergo to go from tabula rasa to
the state of things as they are, then an appendix at the end of that
for instructions on how to acquire the data to make the structure
complete."

this is that living document. it is a procedure, not a history:
follow it top to bottom on a blank machine with blank accounts and
you arrive at the current system shape. the appendix is the data
half: where every store lives, how its contents are reacquired or
regenerated, and what is simply lost if it is gone.

conventions:

- **verify:** after each stage is the checklist that proves the
  stage landed. a stage is not done on command exit codes; it is
  done when its verify lines pass (deploy tokens observed live,
  doctor counts read, curl checks green). same proof rule as
  everywhere else (kb deploy, kb vercel-exit).
- **unverified** marks a step reconstructed from docs/code but never
  actually exercised as a restore. treat it as a hypothesis to test
  during the restore, and update this doc with what actually
  happened. an unmarked step is backed by a doc, manifest, or proof
  record cited inline.
- secrets are named, never valued. no secret value belongs in this
  doc, git, kb, audit, or chat (kb secrets).
- lowercase except proper nouns, per house rule.

## what "tabula rasa" covers

three loss scenarios, in increasing severity. the procedure is
written for the worst and notes where a lesser loss skips stages:

1. **vm replacement** — the Muse vm is gone/reimaged; boxes, dns,
   github, discord survive. stages 1–3, 9, 11 mostly; `/root` does
   not survive (kb ssh), `~/workspace` checkouts are re-cloned,
   `~/.config` secret files and `~/.ssh` keys must be reacquired
   (appendix).
2. **box loss** — ec2 and/or cloudzy gone; vm and accounts survive.
   stages 4–8, 10, 12 for the lost box. preview surfaces are
   rebuildable by design; ec2 state restores from object-storage
   backup (deploy-budget docs/backup.md).
3. **total** — blank machine, blank accounts. every stage, and the
   appendix decides what data comes back at all. if the github org
   itself is gone, source is gone with it unless a clone survives
   somewhere; no procedure in this doc resurrects source from
   nothing (see gaps).

## current state, the target shape

as of 2026-12-21. counts drift; the registry and doctor are truth,
this table is the map.

| piece | where | truth source |
|---|---|---|
| source | github org `casuconsulto` (~87 repos transferred 2026-12-19; new repos are born there), plus `ozmos343/ozmos343` profile repo | github; kb git-enrollment |
| casu cli/kb/panel/server/rag/audit | repo `casuconsulto/casu`, run from `~/workspace/casu` on the vm (bun) | this repo; README, kb/index.md |
| deploy driver + registry | repo `casuconsulto/deploy-budget`; `registry.json` holds 64 property manifests (2026-12-21 count; preview/api faces merged into their properties dec 21, 69 -> 64), driver `driver/deploy.py` is the only deploy path | deploy-budget docs/driver.md |
| ec2 box | api host: `api.casuconsulto.click`, ubuntu user, caddy in front; budget/ingest/ssr service, server casu `/casu` + `/casu-preview`, casu-gitlog, service-channel properties | registry `service.ssh_host` entries; kb server, kb cloudzy-migration |
| cloudzy box | preview/toys/infra host: `cloud.casuconsulto.click`, tacitus user (passwordless sudo), caddy; `*.preview`, `*.dev`, canonical statics/shim tenants, infra panel canonical + preview, casu-host counterpart | registry; kb cloudzy-migration |
| vm | Muse vm, agent runs as root, checkouts under `~/workspace/<repo>`, secrets under `~/.config/<project>/`, keys in `/home/hatch/.ssh` | kb ssh |
| dns | porkbun, zone `casuconsulto.click` | stage 4; derived zone snapshot `snapshots/dns.json` (g3, residual in gaps) |
| panel | canonical `infra.casuconsulto.click` (cloudzy, switch prod), preview `infra.preview.casuconsulto.click`, dev `infra.dev.casuconsulto.click` | kb admin-panel, kb auth |
| rag | two corpora one engine: casu corpus (public, mechanical from committed files) + living wiki (private repo `casuconsulto/living-wiki`); index disposable at `~/.cache/casu/rag-index.json`; embeddings gemini `gemini-embedding-001`, 256 dims | kb rag |
| host audit | collectors in server casu on both hosts, per-host `audit-history.jsonl`, 90d retention | kb host-audit, docs/audit-spec.md |
| discord git feed | `casuconsulto/casu-gitlog` service on ec2, github webhooks → #git-log / #git-misc / #git-projects | casu-gitlog README; kb git-enrollment |
| backups | deploy-budget ledger/bundles/switches hourly to s3 + cloudflare r2, either sufficient | deploy-budget docs/backup.md |

environments everywhere: `<property>.dev.casuconsulto.click`,
`<property>.preview.casuconsulto.click`, `<property>.casuconsulto.click`
prod (kb environments). vercel is out (kb vercel-exit); any doc
recipe naming vercel deploys is historical.

## stage 0 — accounts and prerequisites (oz acts)

nothing below stage 0 works without these. most are oz's hands on
his own accounts; tacitus does dns/repo/deploy plumbing once access
exists, oz is never the deploy step.

- **github**: org `casuconsulto` with ozmos343 + tacitus343 as
  owners; tacitus343 is the ssh identity, ozmos343 goes through
  https/gh (kb ssh). private repos in the org (living-wiki among
  them) need membership access for whichever identity clones them.
- **boxes**: one ec2-class ubuntu box (current: 2 core, ~909MiB,
  30GB disk) and one cloudzy-class box (1 core, ~1GB, 25GB) —
  capacities verified 2026-12-19, kb cloudzy-migration. exact
  provider/account recovery is **unverified**: no doc in casu or
  deploy-budget records how the boxes were provisioned, instance
  ids, or billing recovery (gap g1). any ubuntu box with caddy +
  python3 + systemd satisfies the manifests; the registry only
  cares about `ssh_host`/`ssh_key` per service spec.
- **dns**: porkbun account holding `casuconsulto.click`, with a
  saved login tacitus can drive in the browser, or oz at the
  keyboard for record entry.
- **discord**: the casuconsulto.click discord server, a bot account
  for casu-gitlog (`DISCORD_BOT_TOKEN`, appendix), channels
  #git-log (forum), #git-misc, #git-projects (forum), #blog,
  #welcome, #devlog. recreating the server/channels from nothing is
  **unverified** — no channel-id inventory exists in git beyond env
  var names in casu-gitlog (gap g4).
- **embedding provider**: gemini api access, either through the
  muse dynamic-credentials surrogate (`custom.gemini`, used by
  `scripts/embed-gemini.py`) or a direct `GEMINI_API_KEY` /
  `CASU_EMBED_API_KEY`. rag works bm25-only without it, labeled
  `embeddings:unavailable`, never faked (kb rag).
- **object storage**: s3 bucket + cloudflare r2 bucket for
  deploy-budget backup, credentials as env files (appendix).
  bucket names/layout: deploy-budget docs/backup.md.
- **passcode**: oz's panel/dashboard passcode. only its sha256 hash
  is stored (`CASU_UI_PASSCODE_HASH`); if the hash file is lost, oz
  picks the passcode again and the hash is regenerated — the
  passcode itself is never written down anywhere in this system.

verify: github org page lists the repos; both boxes answer ssh
(stage 2 proves it); porkbun zone opens; discord server exists with
the channels above.

## stage 1 — blank workhorse: toolchain + clones

the vm is the workhorse: casu cli, driver, doctor facts, and rag all
run there. on a blank linux machine:

1. install git, python3 (stdlib only everywhere server-side), bun
   (casu cli/panel/tests; current vm bun 1.4.4 — version pin is
   **unverified**, no doc pins it, gap g7), gh cli (git enrollment,
   kb git-enrollment), rsync + ssh client (driver transport).
2. recreate the workspace layout the registry assumes:
   `~/workspace/<repo>` per project, because registry `source_dir`
   values point there (64 entries, all `~/workspace/...` since
   g7 normalization 2026-12-20).
3. clone the load-bearing repos first, in this order:
   `casuconsulto/casu`, `casuconsulto/deploy-budget`,
   `casuconsulto/living-wiki` (private), `casuconsulto/preview-host`,
   `casuconsulto/casu-gitlog`. then clone every registry property's
   source repo into its `source_dir` — derive the list from
   `registry.json`, not from memory. doctor (stage 3) flags every
   `source-missing` until this is complete, which is the checklist.
4. `CASU_REGISTRY` defaults to
   `~/workspace/deploy-budget/registry.json`; set the env override
   only if the layout differs (src/casu.js).

verify: `ls ~/workspace/casu/src/casu.js
~/workspace/deploy-budget/registry.json` both present; registry
parses (`python3 -c` json load, 64 projects at last count — count
may have grown, growth is fine, shrinkage is a finding).

## stage 2 — identity: ssh keys, github auth, casu ssh

`casu ssh` is the only ssh negotiation surface (kb ssh); the host
registry lives in `src/ssh.js` and survives vm replacement, key
material and `/root/.ssh` do not.

1. reacquire or regenerate the three key files (names/paths only;
   acquisition routes in the appendix):
   - `/home/hatch/.ssh/id_ed25519` — ozmos343 github identity +
     cloudzy tacitus login.
   - `/home/hatch/.ssh/tacitus343_ed25519` — tacitus343 github
     identity; ssh signs as tacitus343.
   - `/home/hatch/.ssh/bouncer-aws.pem` — ec2 ubuntu login (registry
     service specs reference it; ssh.js flags it verify-before-
     relying).
   regenerated keys must be registered on the matching github
   account and installed in the boxes' `authorized_keys` before
   anything downstream works. key material is never read, printed,
   or copied by casu tooling — paths only.
2. gh auth for ozmos343 over https (`gh auth status` green). ssh is
   tacitus343, https is ozmos343; do not merge the routes.
3. `bun run src/casu.js ssh ensure` — writes the idempotent managed
   block into `/root/.ssh/config` (agent runs as root; openssh
   resolves `~` from passwd, `/home/hatch/.ssh/config` is never
   read — a host block there is not a fix).
4. traps, encoded in kb ssh, do not rediscover them: cloudzy is
   `tacitus@cloud.casuconsulto.click:22` direct with
   `ProxyCommand none`; port 443 is an egress-proxy trap; bare
   `cloudbox` dns resolves to the proxy, not the box; hatch-git
   strips `core.sshCommand`, so git pushes use
   `GIT_SSH_COMMAND` from `casu ssh git-env` per invocation.

verify: `casu ssh doctor` all checks ok, including live github
identity ("Hi tacitus343!"); `casu ssh cloudzy -- uptime` and
`casu ssh ec2 -- uptime` answer; a test push to a scratch branch
lands as tacitus343.

## stage 3 — casu cli bootstrap + doctor baseline

1. `cd ~/workspace/casu && bun test` — read the pass count, not
   just the exit code. python side: `python3 -m unittest discover
   -s tests` shape per repo conventions (counts read).
2. `bun run src/casu.js status` — registry readable, project count,
   gh state.
3. `bun run src/casu.js doctor --json` — the debt ledger. on a
   fresh restore the target is **not** zero debt (the live system
   carries known debt: embed metadata, vercel residue, missing
   plug-ins, etc.). the restore-clean target is narrower:
   - zero `source-missing`, `not-in-git`, `git-no-remote`,
     `git-unpushed` (every property cloned, enrolled, pushed);
   - zero `discord-git-logging-missing` once stage 12 lands
     (`discord-git-logging-unverified` until casu-gitlog is cloned
     beside casu — doctor reads its feed files locally);
   - everything else is the pre-existing debt ledger, compared
     against the last published registry-doctor snapshot if one
     survives (appendix), not invented fresh.
4. `casu explain <topic>` smoke: deploy, ssh, rag, auth topics
   render from kb. `casu rag bootstrap` after stage 9.

verify: test counts read and passing; doctor ledger grouped, with
the restore-clean kinds at zero or each remainder named with its
fix workpath (`casu workpath <name>`).

## stage 4 — dns (porkbun)

dns is tacitus's job via the saved-login browser; oz only if a
verification code is demanded (canonical-flip workpath precedent).
records the current shape needs, derived from the registry +
kb/docs — there is no zone export in git (gap g3), so this list is
reconstructed and must be checked against the live zone whenever
this doc is maintained:

- `api.casuconsulto.click` → ec2 box (a/cname).
- `cloud.casuconsulto.click`, `preview.casuconsulto.click`,
  `*.preview.casuconsulto.click` → cloudzy box. the wildcard is the
  trick: every preview label resolves with no per-project dns step
  (preview-host README).
- `*.dev.casuconsulto.click` → cloudzy box (added 2026-12-19 with
  the infra canonical flip, docs/spec.md stage5 finish).
- `infra.casuconsulto.click` → cloudzy box.
- canonical host per registry property (`canonical_host` fields):
  most point at cloudzy (33 hosts cname/a to cloud at the
  2026-12-18 disarm, deploy-budget docs/driver.md), api-host
  properties resolve through `api`. derive the full list from
  `registry.json` at restore time; do not trust a copied list.
- known owed/reserved at last record: `euthymia`/`sigsegv`
  canonicals reserved with no dns record (driver.md disarm note);
  `ssr-host.preview` a-record to ec2 owed (registry notes).
  re-verify both before acting on them.

verify: `dig @1.1.1.1` from a box (not the vm egress proxy, which
has lied about dev hosts before) for api, cloud, a preview label, a
dev label, infra, and a sample of canonicals; each resolves to the
intended box. caddy obtains certs per site block once dns lands —
cert issuance procedure itself is **unverified** as a restore step
(no doc covers acme account/email state; gap g5).

## stage 5 — boxes: caddy, users, /srv layout, preview-host

both boxes: ubuntu, caddy, python3, systemd. beyond that the
manifests carry the shape; hand-building box state is how drift
starts.

cloudzy:

1. users: `tacitus` (passwordless sudo, deploy login), `oz` (owns
   some checkouts; `sudo -u oz git` for oz-owned trees, kb ssh).
2. `/srv` layout the manifests and server-casu scan roots assume:
   `/srv/preview/<label>/dist/`, `/srv/projects/`,
   `/srv/vercel-shim/`, `/srv/canonical-statics/`,
   `/srv/canonical-shell/`, `/srv/dev/`, `/srv/hardchats-prod/`,
   `/srv/player-prod/`, `/srv/preview-host/` (casu-host-cloudzy
   manifest scan roots). create the roots; contents arrive by
   driver deploy, never hand-copy.
3. preview-host: clone `casuconsulto/preview-host`; its
   `Caddyfile.cloudzy` is a live-caddy snapshot (checked 2026-12-12,
   no secrets) — install to `/etc/caddy/Caddyfile`, validate,
   reload. **stale-snapshot warning:** the snapshot predates the
   infra canonical, casu-host counterpart, and dev surfaces;
   redeploying the service manifests (stage 7) re-applies their
   caddy snippets/handles idempotently and is what actually
   completes the caddyfile. snapshot alone is not current state
   (gap g5).
4. preview-host service itself: registry entry `preview-host`
   (service channel) — deploy through the driver once stage 6
   exists. its README still describes `deploy.sh` as the bootstrap;
   the registry entry now exists, driver route wins.

ec2:

1. user `ubuntu`, home `/home/ubuntu/<service>` remote dirs per
   manifest.
2. caddy site `api.casuconsulto.click` with handles inserted by
   service manifests (`/budget*`, `/ingest*`, `/casu*`,
   `/casu-preview*`, `/gitlog*`, ssr/toggle routes, per-property
   handles). there is no ec2 caddyfile snapshot in git that this
   doc could verify (gap g5); the restore path is: minimal site
   block for `api.casuconsulto.click`, then every service deploy
   re-inserts its handles backup-first with validate+reload
   (driver caddy spec).

verify: `caddy validate` green on both boxes; `systemctl
--failed` empty; preview placeholder serves at
`https://preview.casuconsulto.click/`; unknown preview label
resolves (wildcard) and placeholders instead of 502ing.

## stage 6 — deploy driver + budget/ingest service

the driver is the only sanctioned deploy path; casu routes, driver
transports, manifests declare (kb deploy, kb manifest). no
per-project deploy scripts, ever.

1. recreate `~/.config/deploy-budget/` credential files (names in
   appendix). the budget token is `generate_if_absent` in its
   manifest; backup s3/r2 keys are not — without them stage 6
   restores an empty ledger (appendix).
2. restore data before first deploy if backup exists:
   `driver/backup.py drill --dest s3 --target ~/deploy-budget`
   (drill = restore + verify; r2 equally valid). move
   `config/ssr-projects.json` → `service/`, `config/registry.json`
   → repo root only if the clone is stale. full sequence:
   deploy-budget docs/backup.md "restore for real".
3. deploy the budget service through itself:
   `driver/deploy.py deploy-budget --channel service --what ...
   --why-prod ... --verified ...` (three reason fields mandatory).
   first deploy bootstraps honestly: old/absent api, driver logs
   pending, deploys, retries ledger creation once, labels it
   bootstrap. success = minted token observed live at
   `https://api.casuconsulto.click/budget/.deploy-token`.
4. enable the backup timer once, manually (driver installs one
   unit; timer pair rides the sync set):
   `sudo cp budget-backup.{service,timer} /etc/systemd/system/ &&
   sudo systemctl daemon-reload && sudo systemctl enable --now
   budget-backup.timer` on ec2.
5. driver config defaults are sane (`BUDGET_API_URL`, token file
   `~/.config/deploy-budget/token`, pending log
   `~/.local/state/deploy-budget/pending.jsonl`); shadow mode is
   the default and stays until oz flips gate mode on evidence
   (driver.md shadow notes).

verify: `curl https://api.casuconsulto.click/budget/health` ok;
`/ingest/health` ok; token observed live matches minted;
`driver/backup.py run` succeeds and `driver/backup.py status` fresh
for both destinations; a `--dry-run` deploy of any property reports
approved/unbudgeted with manifest facts and creates nothing.

## stage 7 — properties: server casu, panel, then the registry

order matters: observability first, then the thing observed, then
everything else.

1. **server casu, both hosts.** registry entries `casu-api`
   (ec2 :8034, `/casu`), `casu-api-preview` (ec2 :8033,
   `/casu-preview`), `casu-host-cloudzy` (cloudzy :8097,
   `casu-host.preview.casuconsulto.click`). deploy each through
   `casu deploy` / driver service channel; token observed live
   each. read-only inventory: names/sizes/mtimes/rss/unit names
   only, never env/args/log content/secrets (kb server).
2. **infra panel.** registry entry `infra` (dev/preview/service
   channels, source `~/workspace/casu`). preview first:
   `casu deploy infra preview --approved "<oz words>"` — dev→preview
   promotion is oz-approved and recorded. then canonical only when
   `casu canonical` reports `flip_ready` (live data, preview proof,
   auth gate, rollback declared, dns, switch): service-channel
   deploy, token observed at
   `https://infra.casuconsulto.click/.deploy-token`, switch flip
   prod via `driver/switch.py` with reason, re-verify. workpath:
   `casu workpath canonical-flip`. on a restore where canonical
   already existed, this is a normal ship, not a flip — but the
   criterion checklist is still the verify bar.
3. **the rest of the registry**, by channel: service-channel
   properties (40 entries at last count) deploy their unit/caddy/
   env from manifest; preview-channel (39) rsync staged sets to
   `/srv/preview/<label>/dist/` or their `preview_service` spec;
   ingest-bundle canonicals ship via `driver/ingest.py` and serve
   from the restored bundle store if stage 6 restored it.
   switch state (prod vs preview per slug) comes back with the
   ledger restore; without it, every switch defaults and must be
   re-decided with oz — **unverified** which slugs were flipped
   preview at any given moment beyond what the ledger says (the
   ledger is the record; no ledger, no record, gap g6).
   per-property secret files (`~/.config/<project>/`, appendix)
   must exist before that property's deploy; `env_files` assembly
   fails the deploy rather than shipping unconfigured, and auth
   surfaces fail closed 503.
4. stateful properties: box data (dbs, stores under `remote_dir`)
   is never in sync sets, so redeploy restores code, not data.
   data reacquisition is appendix territory, per store, and is
   the honest weak point of the whole restore (gap g2).

verify per property: driver token observed live on its surface +
health/verify urls green; switch mode matches intent
(`x-served-from` header on toggle properties); `casu problems`
shows no live-failure band entries for restored properties;
panel live sections show both hosts source-labeled, no stale
snapshot presented as live.

## stage 8 — auth enrollment (oz device act)

panel auth: public read/audit open; `/api/private.json` +
`/api/actions` gated by passcode → `infra_session` cookie, passkey
preferred where enrolled (kb auth; rp id `casuconsulto.click`,
origins infra/infra.preview/infra.dev allowlisted).

1. `CASU_UI_PASSCODE_HASH` + `CASU_UI_SECRET` env files in
   `~/.config/casu/` before the infra deploy (stage 7); secret is
   `generate_if_absent`, hash is oz's passcode hashed — same
   passcode as dashboard by oz's earlier choice, hash copied, value
   never read.
2. passkey credential store `passkeys.json` is per-environment,
   beside the instance, public keys only. it does not transfer
   across rp ids or stores; a restored box starts unenrolled.
3. oz logs in with passcode on canonical, enrolls passkey on his
   device. enrollment is session-only and is oz's device act —
   tacitus cannot do this step, only verify around it. same shape
   for every other passcode/passkey property (dashboard pattern):
   re-enrollment per property, oz's hands.

verify: unauth `/api/private.json` 401; `/api/auth` configured
true; login-options rp `casuconsulto.click`; register-options 401
unauth; after oz enrolls, passkey login mints a session and the ui
shows logged-in + passkey state (log out only, kb auth ui matrix).

## stage 9 — rag index rebuild

files + git are truth; the index is disposable (kb rag).

1. living-wiki cloned (stage 1) at `~/workspace/living-wiki`, or
   `CASU_WIKI_DIR` pointed at it. private repo: clone access is the
   whole acquisition story (appendix).
2. `casu rag index` — builds `~/.cache/casu/rag-index.json`,
   incremental by chunk content hash. embeddings via
   `scripts/embed-gemini.py` (muse surrogate `custom.gemini`) or
   direct `GEMINI_API_KEY`/`CASU_EMBED_API_KEY`; chunk batches of
   25 (one 368-batch 429s quota, kb rag). no provider → bm25-only,
   meta labeled, still usable.
3. `casu rag doctor` — target: no index-stale, no orphan, no
   dangling-relation, no private-reachable-from-public; public
   scope self-test returns zero wiki private nodes/titles/counts.
4. rebuild-on-commit: on the vm, muse hook
   `casu-rag-rebuild-on-commit` polls casu + living-wiki HEAD every
   60s (stage 11); repo git hooks in `hooks/` +
   `scripts/install-rag-hooks.sh` are for non-vm machines —
   hatch-git `core.hooksPath=/dev/null` means repo hooks never run
   on this vm, named blocker, not a bug to chase.

verify: `casu rag search <known topic>` returns the kb node with
source commit = HEAD; `casu rag bootstrap` renders rules + fronts;
`--scope public` search leaks nothing private; doctor flags empty
or each named.

## stage 10 — host audit collectors

collectors ride server casu (stage 7 step 1); nothing extra to
install. in-process scheduler per host: cheap sample set every
15m, specs + storage-audit daily, last-run checked on start so a
missed day catches up once (kb host-audit, docs/audit-spec.md).
store: per-host `audit-history.jsonl` beside app.py
(`CASU_AUDIT_STORE`), 90d retention. history does not restore —
collectors re-measure current state, trends rebuild from zero
(appendix).

verify: `casu audit` cached latest both hosts with last-run
timestamps; `casu audit cloudzy load,memory,storage` partial run
returns fresh-or-labeled-cached; panel host-audit section shows
per-collector cards both hosts; storage-audit daily record present
within a day. full battery is requestable and advised against —
not a verify step.

## stage 11 — crons and hooks inventory

scheduled/background work lives in four places. only the first two
are in git; muse-side definitions are platform state and must be
recreated by hand from this inventory + `snapshots/automation.json`
(kb automation, g4; includes `casu-export-weekly` sundays
14:59 cst retain 8) — exact muse cron
schedules beyond "hourly" are **unverified** from casu docs).

in git / on boxes:

- `budget-backup.timer` (ec2 systemd): hourly `POST /budget/backup`
  (stage 6 step 4, manual enable).
- host-audit in-process scheduler, both hosts (stage 10). disable
  env `CASU_AUDIT_SCHEDULER=0`.
- casu-gitlog pollers, in-process on ec2: blog feed poll 2m,
  join hailer poll 2m (casu-gitlog README).
- tasks export cron on ec2, declared in the `tasks` registry
  manifest `cron` spec, installed idempotently by the driver.
- repo git hooks `hooks/post-commit` + `post-merge` (rag reindex,
  non-vm only, stage 9 step 4).

muse platform (recreate; names from kb/spec):

- hourly casu maintenance cron: `casu publish-doctor` (vm-computed
  registry/doctor published over ssh to both hosts, panel reads
  `/registry-doctor.json`, stale after 2h) + rag reindex fallback +
  `casu cloudzy watch` (surfaces near/fired only, kb
  cloudzy-migration).
- muse hook `casu-rag-rebuild-on-commit`: polls casu + living-wiki
  HEAD every 60s, wakes worker to reindex + rag doctor on change.
- rag candidate proposal crons (daily/weekly/monthly
  `casu rag propose --cadence ...`): proposed in kb rag, creation
  is parent/oz's call — existence at restore time is **unverified**
  from casu docs; check muse cron list, recreate only if oz wants
  them live.
- everything else muse-side (blog daily, digests, check-ins,
  goal crons) is outside casu's registry and outside this doc's
  verified inventory — gap g4. spec §12 wants one cron/process
  view registered through casu; that inventory does not exist yet,
  so this section is the partial substitute, honestly labeled.

verify: maintenance cron run observed (publish-doctor
`generated_at` fresh on both hosts, panel age label < 2h);
rag hook fires on a test commit (index `indexed_at` advances);
`casu cloudzy watch` reports a level with per-signal distances;
backup timer `systemctl list-timers` shows next run.

## stage 12 — discord git feed

casu-gitlog on ec2 (loopback :8024 behind caddy
`api.casuconsulto.click/gitlog*`), go stdlib only.

1. env on box, mode 600, names only: `GITHUB_WEBHOOK_SECRET`,
   `DISCORD_BOT_TOKEN`, `GITLOG_READ_TOKEN`, optional
   `GITLOG_ADDR`/`GITLOG_FORUM_ID`/`GITLOG_GUILD_ID`/
   `GITLOG_THREADS_PATH`/`GITLOG_EVENTS_PATH`/
   `GITLOG_ALLOWLIST_URL`/`GITLOG_ALLOWLIST_SEED`/
   `BLOG_CHANNEL_ID`/`BLOG_POSTS_URL`/`BLOG_STATE_PATH`/
   `BLOG_POLL_SECS`/`JOIN_CHANNEL_ID`/`JOIN_STATE_PATH`
   (casu-gitlog README). channel/guild ids are data oz's server
   provides; they are not in git (gap g4).
2. deploy: `deploy/deploy.sh` in the casu-gitlog repo (build, scp,
   systemd, caddy handle, health). owed, named in its README:
   deploy-budget registry entry — until it exists this deploy.sh
   is the documented exception to driver-only, not a precedent.
3. feed registration, in order: `deploy/sync-misc-repos.py`
   (refresh `misc-repos.json` = public non-archived non-fork repos
   minus registry; private never listed), commit, deploy,
   `deploy/register-webhooks.sh` (idempotent push webhook on every
   registry + misc repo, secret read from service env),
   `deploy/sync-forum-posts.py` (seed/keep #git-projects +
   #git-log forum posts idempotently).
4. routing rule (kb git-enrollment): registry property → #git-log
   forum post; public non-registry → #git-misc + #git-projects;
   private/archived/fork never hooked, private names never reach
   the public server.

verify: `GET /gitlog/health` ok; a test commit to a registry repo
appears in its #git-log post and a misc repo commit in #git-misc;
`casu doctor` discord-git-logging kinds at zero.

cloudzy month-end readiness (oz 2026-12-20 18:08 cst, likely
disappears, date unknown): kb cloudzy-migration readiness
inventory is the operative record — renewal evidence (single
2026-12-02 $5.15 Cash App charge, no invoice found, date unknown),
cloudzy-only projects/dns/caddy/units/stores, ec2 absorb limits
(~1.1GB disk / 50-90MB rss guardrail headroom, wholesale absorb
impossible), wave sequence with dns rollback while cloudzy lives.
restore-from-cloudzy-loss executes those waves from snapshots +
registry; counterparts must exist before the boundary.

## final verification checklist

the restore is done when all of these hold at the same moment, not
each at some point during the day:

- [ ] `casu ssh doctor` green; pushes land as tacitus343.
- [ ] casu + deploy-budget test counts read, passing.
- [ ] `casu doctor --json`: restore-clean kinds zero (stage 3),
      remaining debt = known ledger, each flag has a workpath.
- [ ] `casu canonical` flip_ready / canonical token + healthz +
      auth endpoints live; preview + dev also live; private 401
      unauth everywhere.
- [ ] budget/ingest health ok, deploy token observed live, backup
      run fresh both destinations, drill exit 0.
- [ ] server casu both hosts: status/structure/processes/stores/
      logs/units json 200, source-labeled in panel, registry-doctor
      age < 2h.
- [ ] `casu audit` both hosts current; `casu cloudzy watch` level
      reported; `casu problems` no live-failure band.
- [ ] rag index at HEAD both corpora, doctor clean, public scope
      leak test zero.
- [ ] discord feed: test commits land in #git-log + #git-misc.
- [ ] oz passkey enrolled on canonical (his device act, stage 8).
- [ ] this doc updated with every place reality differed from the
      procedure (maintenance, below). a restore that doesn't edit
      this doc was either perfect or unrecorded; assume unrecorded.

## appendix — acquiring the data to complete the structure

the procedure above rebuilds the structure: accounts, boxes,
services, routes. this appendix is the contents. per store: where
it lives, whether github has it, how it is reacquired or
regenerated, and what is lost if it is simply gone.

general mechanism: `casu export` / `casu import` is the intended
portable bundle route for casu-owned state (being built as its own
lane; this doc references it generically and does not invent its
cli beyond those verbs). where a store below says "export/import",
that is the route once it exists; until then the manual route named
beside it is the truth. export bundles are data, not secrets:
secret values never ride an export (kb secrets).

### source code and registry

- **project source**: github org `casuconsulto`, one repo per
  project (every project becomes a repo, no exceptions — standing
  rule). reacquire: clone into registry `source_dir` (stage 1).
  unpushed commits on a dead vm/box are lost; that is why push
  frequency is a standing rule, not hygiene.
- **registry manifests**: `deploy-budget/registry.json`, in git.
  also snapshotted into backup `config/registry.json` hourly.
- **casu kb/docs/workpaths**: this repo, in git. rag casu corpus
  derives mechanically from committed files — nothing to acquire.
- **living wiki**: private repo `casuconsulto/living-wiki`
  (`wiki/nodes/*.md` + `raw/`). reacquire: clone with an identity
  that has org private access; `CASU_WIKI_DIR` if not at
  `~/workspace/living-wiki`. no public mirror exists by design
  (private-by-default, nodes published deliberately). if the repo
  and every clone are gone, the wiki content is lost — memory files
  (below) are a partial, non-authoritative shadow, not a restore.

### deploy ledger, bundles, switches

- lives: ec2, deploy-budget `data/` (ledger sqlite, ingest bundle
  store, activation pointers, env switches). never in sync sets,
  so redeploys cannot overwrite it — and cannot restore it either.
- reacquire: hourly backup to s3 + r2 (either sufficient):
  `driver/backup.py drill --dest s3|r2 --target ...`, verify
  hashes, boot against restored data (deploy-budget
  docs/backup.md). retention: ledger snapshots/manifests expire
  35d, bundle objects never deleted.
- lost if gone: deployment history, deploy tokens of record,
  switch positions, ingest activation state. worst case with
  backup alive is <1h of ledger/switch changes; a bundle shipped
  and activated inside that hour reships from its repo (provenance
  says from what). with backup also gone, switches must be
  re-decided with oz slug by slug (gap g6) and canonical surfaces
  re-shipped from source.

### secrets (names only)

secret values live in exactly two shapes: `~/.config/<project>/`
files on the vm (driver assembles box `.env` mode 600 from them at
deploy; pending files scp'd, read, overwritten, removed, values
never printed), and box-side env files mode 600 for services
deployed outside the driver (casu-gitlog). none are in git, none
are in backup — backup deliberately excludes credentials
(docs/backup.md restore step 3). reacquisition is per name:

- **regenerable by the driver** (`generate_if_absent` in manifest):
  `BUDGET_TOKEN`, `DIGEST_WRITE_TOKEN`, `AGENDA_READ_TOKEN`,
  `DISCOURSE_WRITE_TOKEN`, `REGISTRY_WRITE_TOKEN`,
  `BLOG_WRITE_TOKEN`, `CASU_UI_SECRET`. caveat: regenerating a
  token that another property also holds (dashboard holds copies
  of tasks/agenda tokens) breaks the pair until both sides are
  redeployed with the same new value. regenerate once, redeploy
  every holder.
- **oz-supplied / account-minted**: backup s3 + r2 keys
  (`~/.config/deploy-budget/backup-*`, eight files: bucket,
  endpoint where applicable, access key id, secret access key per
  destination), `VERCEL_TOKEN`/`VERCEL_TEAM_ID` (legacy
  reconciliation reads only; vercel is out, these may simply not
  be reacquired), `INGEST_CI_SECRET`, agenda `GOOGLE_CLIENT_ID` /
  `GOOGLE_CLIENT_SECRET`, dashboard `KV_REST_API_URL` /
  `KV_REST_API_TOKEN` / `DASHBOARD_REFRESH_TOKEN` /
  `DASHBOARD_TRAVEL_CONFIG` / `DASHBOARD_STORE_FILE`, gemini key
  if not using the muse surrogate.
- **passcode hashes** (`CASU_UI_PASSCODE_HASH`,
  `DASHBOARD_UI_PASSCODE_HASH`, `RANSOM_PASSCODE_HASH` +
  guest variants): reacquired by oz restating the passcode and
  rehashing, never by recovering the old hash from anywhere.
  paired session secrets (`DASHBOARD_UI_SECRET`, `CASU_UI_SECRET`)
  regenerate; existing sessions die, correctly.
- **paired service tokens not marked generate** (`TASKS_READ_TOKEN`,
  `TASKS_BRIDGE_TOKEN`, `CADS_WRITE_TOKEN`, `RANSOM_SERVICE_TOKEN`,
  harness-gate `HARNESS_OPERATOR_TOKEN` (paired with the 343-harness
  operator credential it presents upstream),
  dashboard's copies of tasks/agenda tokens): mint fresh values,
  write the same value into every holder's `~/.config` file,
  redeploy holders together. **unverified** as an exercised
  procedure; the manifest env_files lists are the map of who holds
  what — derive the holder list from `registry.json` at restore
  time.
- **ssh keys** (stage 2): reacquire from wherever oz keeps key
  backups, or regenerate + register on github + install on boxes.
  there is no documented key-backup location (gap g1); a lost
  `bouncer-aws.pem` with no other ec2 login path means provider
  console recovery, **unverified**.
- **discord**: `DISCORD_BOT_TOKEN` reminted in the discord dev
  portal by oz; `GITHUB_WEBHOOK_SECRET` regenerated and webhooks
  re-registered (stage 12); `GITLOG_READ_TOKEN` regenerated,
  holders redeployed.
- **porkbun / github / box provider logins**: oz's accounts, oz's
  password manager. not casu's to store, named here so the
  dependency is explicit.

the full per-property env name list is derivable at any time from
`registry.json` `env_files` entries — that derivation, not this
appendix, is the inventory of record. this appendix names the
classes; the manifest names the instances.

### auth credential stores

- `passkeys.json` per panel environment (public keys only, mode
  600, beside the instance), same shape on other passkey
  properties. not backed up, not portable across rp ids/stores.
  reacquire: oz re-enrolls per property (stage 8). lost if gone:
  nothing but convenience — passcode fallback is the floor, by
  design (kb auth).

### audit stores

- **casu audit log**: `audit/audit.jsonl` in this repo, append-only,
  in git. reacquire: clone. uncommitted tail on a dead vm is lost;
  corrections are new records, never hand-edits (audit/index.md).
- **host audit history**: per-host `audit-history.jsonl` beside
  server casu, 90d retention, host-local only, no cross-host store
  v1 (docs/audit-spec.md §4). not backed up. lost if gone: trends
  and history series; current state re-measures immediately.
  `casu export`/`casu import` is the intended route if history ever
  needs to survive a box.
- **registry-doctor payload**: vm-computed, published hourly to
  both hosts. regenerates on the next publish; a stale copy is
  labeled stale, never trusted.

### rag index and embeddings

- index `~/.cache/casu/rag-index.json`: disposable, rebuilt by
  `casu rag index` from committed files + wiki clone.
- embeddings: regenerated through the provider pipeline (gemini
  `gemini-embedding-001`, 256 dims, batch 25). cost is api quota,
  not data loss. no provider → bm25-only index, labeled. chunk
  vectors are cached by content hash inside the index, so a
  surviving index makes rebuild incremental; a lost index is a
  full re-embed, nothing more.
- candidate files `~/.cache/casu/candidates-*`: proposals only,
  regenerable by `casu rag propose`; unreviewed candidates on a
  dead vm are lost and re-proposed next cadence.

### property data stores on the boxes

the honest weak point. stateful properties keep stores under their
box `remote_dir` (sqlite/jsonl/json files; server casu
`stores.json` inventories names/sizes under scan roots). code
restores from git; these contents restore only if that property
has its own backup/export, and casu has no verified per-property
store inventory with backup status (spec §state stores wants one;
gap g2). known shapes:

- deploy-budget ledger/bundles: backed up (above). the model.
- casu-gitlog event store + `blog-announced.json` +
  `join-hailer.json` state beside the binary on ec2: not backed
  up. lost: event history for the semantic devlog layer; poller
  cursors reseed (blog first run backfills, join hailer seeds at
  latest — no repost storm, by design).
- preview dists `/srv/preview/<label>/dist/`: not backed up,
  rebuildable by driver redeploy. that is the durability strategy,
  stated in docs/backup.md.
- canonical statics / shim tenant trees on cloudzy: rebuildable
  via their service manifests (sync sets are the only path).
- everything else stateful (tasks, cads, ransom, player, discourse,
  registry, blog, dashboard store, …): **unverified** per property.
  restore procedure until gap g2 closes: inventory via
  `stores.json` on both hosts, ask each property's repo docs for
  its store/backup story, use `casu export`/`casu import` where
  the property supports it, and name whatever has no route as
  lost-or-box-bound in the restore report. do not claim a property
  restored because its code deployed.

### muse-side state

- memory files (`~/MEMORY.md`, `~/memory/**`, people/groups
  pages): muse platform state, not in casu git. reacquisition is
  whatever the platform provides; from casu's side this is
  **unverified** and out of scope — named because rag propose
  reads `~/memory` daily files and bootstrap quality depends on
  them. `casu export`/`casu import` may cover casu-owned slices;
  memory itself is the platform's appendix to write, not this one.
- crons/hooks/chat state: recreate from stage 11 inventory;
  definitions are not in git (gap g4).
- `~/.config` secret files and `~/.ssh` keys on the vm: secrets
  section above. `~/.cache/casu/*`: disposable, regenerates.

### dns zone and caddy config

- dns zone: porkbun holds truth; no export in git (gap g3).
  reacquire: rebuild records from stage 4 derivation (registry
  hosts + wildcards), verify with dig from a box. records not
  derivable from the registry (mail, verification txt, one-offs)
  are lost if the zone is lost — named honestly.
- caddy: cloudzy snapshot `Caddyfile.cloudzy` in preview-host repo
  (stale, stage 5) + manifest snippets/handles re-applied on every
  service deploy. ec2: handles only, no verified snapshot (gap
  g5). certs reissue once dns + site blocks exist; acme account
  state is **unverified** (gap g5).
- discord server structure (channels, forum posts, roles):
  forum posts reseed via `sync-forum-posts.py`; channel ids are
  env data; the server itself is oz's account state (gap g4).
  message history is discord's, not ours to restore.

### simply lost, named

if the thing is gone and no copy above applies, these do not come
back, and a restore report must say so instead of papering over:

- unpushed commits, uncommitted audit tail, unreviewed rag
  candidates on a dead vm.
- host-audit history/trends on a dead box.
- per-property box stores with no backup/export route (gap g2
  until inventoried).
- dns records not derivable from the registry.
- passkey enrollments (re-enroll; not data loss, oz's minutes).
- ledger/switch/bundle state newer than the last hourly backup,
  and all of it if both object stores are also gone.
- living-wiki content if repo + clones are gone.
- muse memory/cron/hook state beyond what the platform restores.

## gaps — closed 2026-12-20, residuals named

oz 2026-12-20 17:42 cst "fix the gaps". each: fix landed +
residual that honestly remains. doctor `tabula-stale` now flags
drift between registry facts and this doc (count, env classes,
host classes) in debt/ledger.

- **g1 box provisioning + key backup — closed, oz residuals.**
  kb hosts: boxes, roles, provider recovery routes, key
  regeneration per key (github re-register, cloudzy console
  append, ec2 instance-connect append; aws cannot re-download
  .pem). residuals owed oz: confirm aws/cloudzy account guard
  place, second cloudzy authorized key, ec2 console access,
  encrypted key copies in oz vault + entry titles recorded.
- **g2 store inventory — closed as inventory, backup debt
  named.** `casu stores` + `snapshots/stores.json` + kb stores:
  74 entries (69 registry + 5 unregistered-live), backed-up=1
  (deploy-budget), rebuildable=31, not-backed-up=1
  (casu-gitlog), unknown=41 stateful. residual: 41 unknowns
  need per-property backup routes; inventory is the checklist,
  absence of documented backup stays `unknown`, never invented.
- **g3 dns zone export — closed derived, porkbun residual.**
  `casu snapshot dns` → `snapshots/dns.json`: 44 derived records
  + live DoH observation, hourly via casu-maintenance. residual:
  txt/mx/ns/caa/srv + non-registry names + exact form/ttl need
  porkbun api key route or saved-login zone export (none exists
  in docs/env names). euthymia canonical has no live record
  (reserved, matches stage 4).
- **g4 muse/discord definitions — closed inventory, id
  residual.** `snapshots/automation.json` + kb automation +
  `casu automation` drift check: 14 verified entries exact
  schedules (casu-maintenance-hourly, casu-export-weekly,
  wiki-candidates daily/weekly/monthly, timers/pollers/hooks),
  discord channels incl #devlog. residual: guild/channel ids
  are box env data, recorded null; muse cron definitions remain
  platform state, recreate by hand from inventory.
- **g5 caddy snapshots — closed, acme residual.** `casu
  snapshot caddy` → live scrubbed `snapshots/caddy-cloudzy.
  Caddyfile` (821 lines) + `caddy-ec2.Caddyfile` (226), hourly,
  fail-loud no stale write. residual: acme account/email
  undocumented; certs reissue from dns + site blocks.
- **g6 switch ledger — closed.** `casu snapshot switches` →
  `snapshots/switches.json` live positions (35: prod 30,
  preview 5), hourly, derived-labeled fallback if api down.
  ledger backup remains hourly s3/r2.
- **g7 toolchain/layout pins — closed.** bun 1.4.4 pinned
  `engines` + `.bun-version`; all 69 registry `source_dir`s
  normalized `~/workspace/...` (driver + casu expandHome
  verified, driver tests 54 pass).
- **g8 stale docs — closed.** deploy-budget backup.md
  (casuconsulto/preview-host, box-direct canonicals, vercel
  token dropped), preview-host README (registry entry exists),
  casu-gitlog README + actual registry entry `casu-gitlog`
  service channel encoded + driver dry-run validated.
  commits deploy-budget 1f0e87e, preview-host b316940,
  casu-gitlog 2b8d9df.

## maintenance — keeping this doc alive

this doc rots the moment the system changes without it. rules:

- **update triggers** — same feature set, same commit batch as the
  change, whenever any of these land: new property or registry
  entry shape; new host/box or host role change; new state store
  or backup route; new cron/hook/timer/poller; new account or
  provider dependency; new secret class (names only); dns shape
  change (new wildcard, new record class); auth shape change;
  a gap above closing. if the change would alter a restore, it
  alters this doc. no exceptions for "small" — small is how
  `*.dev` stayed "owed" in three kb files after it landed (g8).
- **who**: whoever ships the change updates the stage/appendix/gap
  it touches; oz's device acts and account facts only oz can
  supply get named as owed in the gap list, not guessed.
- **restore rehearsal**: any real restore, box replacement, or
  backup drill that touches a stage updates that stage with what
  actually happened and removes its **unverified** marks that the
  rehearsal proved. `driver/backup.py drill` after backup-format
  changes is already the rule (docs/backup.md); extend the same
  honesty here.
- **lightweight check (doc-only, until code exists)**: before
  calling a feature set done, run the checklist — (1) registry
  project count in stage "current state" still plausible vs
  `registry.json`; (2) every `env_files` name class in the
  registry appears in the appendix secrets classes; (3) every
  cron/hook/timer created or deleted appears in stage 11;
  (4) `casu doctor` discord/source kinds still match stage 3
  targets. four greps and a doctor run; cheap enough to actually
  happen.
- **doctor check (built 2026-12-20)**: `casu doctor` flag
  `tabula-stale` compares registry project count, env name
  classes, and host classes against this doc, flagging drift
  with the section to update; `casu automation` checks
  cron/channel mentions. manual checklist above remains for
  what code cannot see.
