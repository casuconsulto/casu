# ssh

provenance: oz 2026-12-20 00:46 cst "have an ssh module in casu that knows our properties and hosts and use that for all ssh negotiation if possible". facts verified dec 5–19 2026, see AGENTS.md ssh entries.

`casu ssh` is the only ssh negotiation surface. registry in src/ssh.js survives vm replacement; /root/.ssh does not.

- `casu ssh list` — registered hosts + purpose.
- `casu ssh <host> [-- cmd]` — explicit-key ssh, works with no config file.
- `casu ssh ensure` — idempotent managed block in /root/.ssh/config (preserves unmanaged content). run after vm replacement.
- `casu ssh doctor [--no-live]` — config/key-path checks + live github identity verify ("Hi tacitus343!").
- `casu ssh git-env` — GIT_SSH_COMMAND for git push/fetch as tacitus343.

traps encoded: agent runs as root, openssh resolves ~ from passwd to /root, HOME ignored, /home/hatch/.ssh/config never read (a host block there is not a fix; proof ssh -G). keys in /home/hatch/.ssh: id_ed25519 = ozmos343 + cloudzy tacitus login, tacitus343_ed25519 = tacitus343, both github-registered. identity routing: ssh signs tacitus343, ozmos343 via https gh (oz 2026-12-20). cloudzy tacitus@cloud.casuconsulto.click:22 direct ProxyCommand none; port 443 egress-proxy reset trap; bare cloudbox dns = proxy ip. hatch-git strips core.sshCommand from repo configs — env var per invocation only. proxy_connect.py:443 tunnel resets ssh handshake; plain ssh works. key material never read/printed/copied, paths only.
