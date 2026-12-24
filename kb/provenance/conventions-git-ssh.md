# provenance: conventions-git-ssh

twin of kb/conventions-git-ssh.md. the body states the current rules clean; this file
carries origin and evidence: oz quotes, dates, incidents, attribution,
and superseded/conflicting entries, verbatim.

## node genesis

provenance: moved verbatim from ~/AGENTS.md 2026-12-22 aggressive trim (oz approved 2026-12-22 01:13 cst: provenance in casu, lean working file). each bullet retains its original oz quote/date/incident. AGENTS.md keeps the binding short form; this file is the runbook/incident layer. superseded entries (vercel cli saga, resolved cloudzy guest agent, spent eyeball waiver, template placeholders) are retained here marked by their own text as historical, not binding.

## original bullets, verbatim (pre-cleanup)

each bullet below is copied exactly as it stood in the body before the
provenance-twin cleanup, including superseded entries the body no
longer carries. nothing was dropped in the move.

### vm egress proxy blocks ssh pushes to github

- vm egress proxy blocks ssh pushes to github (Dec 1, 2026): the proxy lets TLS through (curl works) but resets non-TLS CONNECT tunnels — an ssh tunnel to ssh.github.com:443 opens and the server banner arrives, but the handshake is reset every time (15 attempts, 0 successes, both v4/v6 proxy endpoints, stdin held open or not). git push from the VM does not work via the proxy_connect.py:443 tunnel; the bundle flow was the only route then. CORRECTED Dec 5–6, 2026: plain ssh push from the VM DOES work — the Dec 1 finding was about proxy_connect.py:443, not ssh generally. harness-accounting-finish (b9e233f), tcpbot-irc-user-prefix (d073450), and gigglebitch-vscode (4829560) all pushed from the vm; the bundle flow is no longer the only route.

### git from the start

- git from the start (oz, Dec 5, 2026): any new major project gets a git repo initialized at the beginning of the project, and commits at every substantial feature introduction or modification. no more building for days with no history and one giant commit at the end (the gigglebitch api grew that way — verified Dec 5, 2026: not a repo at all — so it started with one initial-import commit, a one-time exception because the intermediate states were gone).

### every project becomes a github repo

- every project becomes a github repo (oz, Dec 10, 2026): no exceptions — every project we do gets a repo under the casuconsulto github org (ozmos343 until the 2026-12-19 transfer of 87 repos; only ozmos343/ozmos343 profile repo remains there), not just the big ones. the rng / random-website-generator port is the one that surfaced it: it was a space + a vercel port with no repo until oz asked. when a port or build starts, the repo starts with it.

### new repo → discord git feed evaluation

- new repo → discord git feed evaluation (oz, Dec 15, 2026 ~15:26 CST): every time a new project/repo is created on github, evaluate it for inclusion in the casuconsulto.click discord — decide #git-log vs #git-projects vs #git-misc (#git-miscellaneous); it definitely lands in either #git-log or #git-misc no matter what, because all commits should be served to the discord server. mechanism (casu-gitlog, dec 14): registry property repos → #git-log forum post per repo; public non-registry repos → flat #git-misc via committed `misc-repos.json`; #git-projects forum post per public repo is the discussion side. per-repo registration is tacitus's manual step at repo creation, not automatic: `deploy/sync-misc-repos.py` (or registry entry for a property), commit, `deploy/deploy.sh`, `deploy/register-webhooks.sh`, `deploy/sync-forum-posts.py` in ~/workspace/casu-gitlog. private/archived/fork repos are never hooked and private names never reach the public server (fail-closed by design, dec 14) — a private repo is the one case that can't feed discord without oz explicitly overriding that.

### commit frequency

- commit frequency (oz, Dec 5, 2026 13:04 CST): the banned pattern is one commit per build. commit frequently, at times that are sensible — every substantial feature/modification gets its own commit as it lands. never brief an agent "don't commit, parent commits"; agents commit as they go, the parent commits only as a final sweep when the agent genuinely can't. refinement (oz, Dec 16, 2026 ~15:23 CST): batch commits/pushes into larger feature sets instead of committing every small change — per-tweak commits flood his discord git feed with a notification every 30 seconds. deploy/live verification still happens per change where needed; the commit+push waits until the feature set settles, unless oz says otherwise.

### push frequency

- push frequency (oz, Dec 13, 2026 ~17:18 CST): push commits fairly frequently so local-only history never piles up — the standing example is bownser, where the box checkout accumulated 20+ unpushed commits (/ai, art shadow model, archive service) while github sat stale, and the go port nearly started from the wrong source. mechanism (corrected by oz Dec 13 ~17:19 CST — "gh cli plus your ssh key is in github"): the vm pushes fine (gh 2.102.0 + tacitus ssh key registered on github, proven across many projects); the cloudzy box itself has no gh binary (verified Dec 13), so box-committed work gets synced to github from the vm in the same session it lands — fetch from the box checkout (`git fetch --upload-pack="sudo -u oz git-upload-pack" ssh://tacitus@cloud.casuconsulto.click/srv/projects/<repo> main`, the sudo because the checkout is oz-owned and plain fetch hits dubious-ownership), merge preserving history, push — never left as "unpushed" across sessions. the old "box has no github auth" record was the disease: it read as "pushing is impossible" when the route was one fetch away. same for vm checkouts: a build isn't done while its commits exist only locally. if a push is blocked, that blocker gets named to oz the same turn, not discovered weeks later. refinement (oz, Dec 15, 2026 ~21:08 CST, after tacitus pushed every poop-structures spec micro-edit in a discussion): incremental spec/discussion edits do not get pushed per edit — that floods the commit log; batch them and push at major milestones (a topic/section settled, a design phase complete). code/build work still pushes frequently per the rule above; the refinement is about discussion-grade spec churn, not a return to local-only piles.

### git pushes from the vm

- git pushes from the vm (Dec 6, 2026): the `hatch-git` wrapper strips `core.sshCommand` out of repo configs — it moves `.git/config` to `.git/config.untrusted.<ts>` and keeps only git's own keys, so never set the ssh command in repo config (user.name/user.email/remote survive). pushes need the env var per invocation: `GIT_SSH_COMMAND="ssh -i /home/hatch/.ssh/id_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" git push ...`. default ssh fails both host-key verification and publickey auth (it resolves ~ to /root, not /home/hatch). proven: gigglebitch-vscode pushed this way, master @ 4829560, author tacitus <tacitus@muse.ai> verified on github. update Dec 19, 2026 ~23:20 CST: repos now under joint org casuconsulto, tacitus343 is org owner (oz confirmed joint ownership fine), and the tacitus343 key is /home/hatch/.ssh/tacitus343_ed25519 (registered to tacitus343, fingerprint verified) — ssh pushes as tacitus use the same explicit form with that key: `GIT_SSH_COMMAND="ssh -i /home/hatch/.ssh/tacitus343_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" git push ...` (key variant not yet push-proven; https via gh as tacitus343 is proven). trap recurred Dec 19 23:20 CST: a Host github.com block was added to /home/hatch/.ssh/config and reported as the fix — that file is never read (see cloudzy ssh entry below), so the block does nothing; ssh -G vs ssh -F /home/hatch/.ssh/config -G is the 10-second proof. never report a hatch-config ssh change as effective without that check. update Dec 20, 2026 ~00:44–00:47 CST (oz): routing locked tacitus343 via ssh / ozmos343 via https; /root/.ssh/config github.com block live and plain ssh authenticates as tacitus343, but /root dies on vm replacement — durable entry is `casu ssh` (list|ensure|doctor|git-env, explicit-key host connects, ensure rewrites managed /root block; casu 4cafb8c, kb/ssh.md). use casu ssh for all ssh negotiation instead of hand-rolling recipes.

### ssh to the cloudzy box

- ssh to the cloudzy box (Dec 8, 2026, corrected by oz — outbound ssh is NOT off): the agent runs as root, so openssh resolves `~` to /root and reads /root/.ssh/config, /root/.ssh/known_hosts, /root/.ssh/id_* — the /home/hatch/.ssh/config is never read (HOME env is ignored; openssh uses the passwd entry). the box route that works: `ssh -i /home/hatch/.ssh/id_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ProxyCommand=none -p 22 tacitus@cloud.casuconsulto.click` — port 22, user tacitus (user oz + this key gets permission denied), direct tcp. port 443 is a trap: the egress proxy (198.19.0.1:3128) resets non-tls traffic on 443, so the old config's port 443 fails at banner exchange, and `cloudbox` as a bare hostname dns-resolves to 198.18.22.155 (the proxy), not the box. a /root/.ssh/config with the cloudbox entry (port 22, user tacitus, identityfile /home/hatch/.ssh/id_ed25519, proxycommand none) makes plain `ssh cloudbox` work — but /root is outside home and does not survive vm replacement, so the explicit command line is the durable recipe. **proven Dec 9 ~01:00 CST: the vm was replaced between turns and /root/.ssh came back empty (total 0, Dec 31 1969) — the config i wrote the night before was gone.** on the box: tacitus has passwordless sudo (`sudo -n` works), live repo at /srv/projects/bownser (the service's WorkingDirectory — /home/oz/bownser is a separate checkout; use `sudo -u oz git ...` so files stay oz-owned), restart with `sudo systemctl restart bouncer`. proven Dec 8: pulled bownser to b549e83 and restarted, daemon rejoined #tcpdirect, names parsed, journal clean. **Dec 9 01:00 CST: nick changed oz[bouncer] -> oz in /srv/projects/bownser/.env (IRC_NICK=oz), restarted, joined as oz, nickserv accepted the password — oz is his registered nick.**

### sshd on the cloudzy box, moved to 22-only

- sshd on the cloudzy box, moved to 22-only (Dec 9, 2026, ~17:40 CST): sshd used to listen on 22 AND 443; 443 blocked caddy, so up-service urls carried :8443. oz's call was "the service can run on whatever port, i just need a link without a port number". fix: removed the `Port 443` line from /etc/ssh/sshd_config, `systemctl daemon-reload`, restarted `ssh.socket` + `ssh.service` — note the unit is `ssh.service`, NOT `sshd.service` (that one doesn't exist). the 443 listener came from the socket unit, not the daemon: `/run/systemd/generator/ssh.socket.d/addresses.conf` is generated by sshd-socket-generator FROM sshd_config's Port lines, so removing the Port line + daemon-reload regenerates it (the file vanished on reload and the socket came back 22-only after restart). caddy then took 443 (`up.casuconsulto.click` bare in the Caddyfile, cert reused, no new challenge). verify new ssh on 22 works before calling it done — established sessions survive the restart, new ones prove it. the egress proxy was flaking hard that evening (three consecutive 255s, one "connection to 198.19.0.1:3128 timed out") — retry, don't conclude sshd is down from a proxy failure. a fallback `sshd -p 2222` was started before the restart as insurance and was gone by the time it was checked (no 2222 listener after).

### ios files app reports no type for audio files

- ios files app reports no type for audio files (Dec 9, 2026): a client-side `file.type` check rejects them before they ever reach the server (no server log trace — that was the dec 9 audio failure). accept by extension when type is empty; the server re-validates by content anyway. applies to every upload surface, not just hardchats.

### tests live in the repos

- tests live in the repos (oz, Dec 11, 2026): if tests are run on code, the test suite is published in that project's repository - no more ad-hoc checks that vanish. every project gets a test suite with proper coverage of code paths; new work ships with tests; verification claims cite the suite.

### specs repo

- specs repo (oz, Dec 11, 2026): every spec tacitus writes gets added to the specs history repo (casuconsulto/specs, ozmos343/specs before 2026-12-19 transfer, public since Dec 11 2026 — oz's call after the secret scan came back clean; keep scanning new specs before adding, local clone ~/workspace/specs) as written — copy in with provenance (source path + date), commit, push. new specs land there the same turn they're written, not in a later sweep.

### repos are public, code-first

- repos are public, code-first (oz, Dec 11, 2026 ~23:48 CST): never make a repo private unless it actually contains sensitive information. repos are structured code-first; information/data (including sensitive data) is ingested into the system afterwards and lives outside git (gitignored, local/db/blob stores), never baked into the repo. default every new ozmos343 repo to public; private needs a named sensitive-content reason. audio-ransom-note was created private Dec 11 and flipped public same night on this rule.

### infra unit definitions live in a repo, not only on a box

- infra unit definitions live in a repo, not only on a box (Dec 15, 2026, from the dec 15 daily lessons pass): the ec2 harness-tunnel.service existed only on that box, so when cloudzy sshd moved 443→22 on dec 9 nothing updated it — it spent six days ssh-ing into a web server, restart counter 86,910, while the harness it served was fine. recording the trap in a readme is not the definition being versioned. rule: service/unit/tunnel definitions get committed somewhere a rebuild or port move will find them.

### no bownser daemon restart unless genuinely necessary

- no bownser daemon restart unless genuinely necessary (oz, Dec 16, 2026 ~21:20 CST, "no daemon restart evar ideally unless necessary", said mid art-dm debugging): prefer fixes that land in the vm-side watcher / clients / api layer and restart only those; if a fix truly needs a daemon restart, name that plainly and get oz's call instead of restarting quietly. same night's proof it works: mention-payload bugs ([0] literal nick misread as placeholder, art_lines glyphs dropped by watcher wake_text) fixed watcher-side in bownser fc2be27, watcher restarted alone, daemon untouched.

### commit cadence ruling, 2026-12-23

oz, 2026-12-23 18:04 cst, resolving the granular-vs-batched tension flagged in the kb provenance sweep: "Batch her feature set but we're going to have to define an ocean of what counts as a feature set because it is kind of annoying to constantly hear Discord going over and over." dictation reading (tacitus): "batch per feature set"; "define an ocean" = define a notion. definition in body is tacitus framing under that ruling: one coherent user-visible capability or fix, tests green, deployable alone; not per-file/per-tweak; spec/discussion churn milestone batches; wip checkpoints local, squash/rollup before push where sensible. superseded: dec 5 "commit frequently… every substantial feature/modification gets its own commit as it lands" as a cadence (kept above verbatim, historical); dec 16 batching refinement is the direct ancestor of the current rule. discord feed rollup implemented in casu-gitlog same day (per repo+branch window, GITLOG_ROLLUP_SECS default 180).
