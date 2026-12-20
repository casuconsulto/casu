# ssh

provenance: oz 2026-12-20 00:46 cst "have an ssh module in casu that knows our properties and hosts and use that for all ssh negotiation if possible". facts verified dec 5–19 2026, see AGENTS.md ssh entries.

`casu ssh` is the only ssh negotiation surface. registry in src/ssh.js survives vm replacement; /root/.ssh does not.

- `casu ssh list` — registered hosts + purpose.
- `casu ssh <host> [-- cmd]` — explicit-key ssh, works with no config file.
- `casu ssh ensure` — idempotent managed block in /root/.ssh/config (preserves unmanaged content) + merges durable /home/hatch/.ssh/known_hosts into /root/.ssh/known_hosts (exact-line dedupe). run after vm replacement.
- `casu ssh doctor [--no-live]` — config/key-path/known-hosts checks + live github identity verify ("Hi tacitus343!").
- `casu ssh git-env` — GIT_SSH_COMMAND for git push/fetch as tacitus343.

traps encoded: agent runs as root, openssh resolves ~ from passwd to /root, HOME ignored, /home/hatch/.ssh/config never read (a host block there is not a fix; proof ssh -G). keys in /home/hatch/.ssh: id_ed25519 = ozmos343 + cloudzy tacitus login, tacitus343_ed25519 = tacitus343, both github-registered. identity routing: ssh signs tacitus343, ozmos343 via https gh (oz 2026-12-20). cloudzy tacitus@cloud.casuconsulto.click:22 direct ProxyCommand none; port 443 egress-proxy reset trap; bare cloudbox dns = proxy ip. hatch-git strips core.sshCommand from repo configs — env var per invocation only. proxy_connect.py:443 tunnel resets ssh handshake; plain ssh works. key material never read/printed/copied, paths only.

known_hosts lesson (2026-12-20 lane D): vm replacement ate /root/.ssh/config and /root/.ssh/known_hosts; hourly casu-maintenance publish-doctor scp (BatchMode, implicit /root known_hosts, homedir() key paths) failed host-key verification until manual ensure+seed. durable shape: /home/hatch/.ssh/known_hosts is the known-hosts file (survives replacement, root reads/writes it); every casu ssh/scp argv (sshArgs, scpArgs, git-env, managed root config, publish-doctor targets, deploy localVerify) pins UserKnownHostsFile there + StrictHostKeyChecking=accept-new + explicit /home/hatch identity — first-seen host TOFU-seeds the durable file, known host verified, mismatch hard-fails, no ensure run needed before the hourly cron. ensure additionally seeds the /root copy for non-casu ssh. missing known_hosts/dir is handled (dir pre-created, accept-new creates file; ensure with missing source still creates dest).
