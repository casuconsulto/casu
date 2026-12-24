# provenance: ssh

twin of kb/ssh.md. node body states the canon clean; this file carries origin and evidence.

## moved from kb/ssh.md (2026-12-23 cleanup)

provenance: oz 2026-12-20 00:46 cst "have an ssh module in casu that knows our properties and hosts and use that for all ssh negotiation if possible". facts verified dec 5–19 2026, see AGENTS.md ssh entries.

- `(oz 2026-12-20)` — identity routing ssh tacitus343 / ozmos343 https

known_hosts lesson (2026-12-20 lane D): vm replacement ate /root/.ssh/config and /root/.ssh/known_hosts; hourly casu-maintenance publish-doctor scp (BatchMode, implicit /root known_hosts, homedir() key paths) failed host-key verification until manual ensure+seed. durable shape: /home/hatch/.ssh/known_hosts is the known-hosts file (survives replacement, root reads/writes it); every casu ssh/scp argv (sshArgs, scpArgs, git-env, managed root config, publish-doctor targets, deploy localVerify) pins UserKnownHostsFile there + StrictHostKeyChecking=accept-new + explicit /home/hatch identity — first-seen host TOFU-seeds the durable file, known host verified, mismatch hard-fails, no ensure run needed before the hourly cron. ensure additionally seeds the /root copy for non-casu ssh. missing known_hosts/dir is handled (dir pre-created, accept-new creates file; ensure with missing source still creates dest).

