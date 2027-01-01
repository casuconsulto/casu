# hosts — provisioning, recovery, key backup

provenance twin: kb/provenance/hosts.md.

account facts only oz holds are named owed, never guessed.
names/places/routes only — no secret values, ever.

## the boxes

- **ec2** — aws ec2, api host `api.casuconsulto.click`, user
  `ubuntu`, 2 core / ~909MiB / 75GB.
  login key file `/home/hatch/.ssh/bouncer-aws.pem` (registry
  service specs reference it; casu ssh flags verify-before-relying
  for the ec2 entry). role: api/mcp/bidipoqo/audio/add/bownser/
  archive/tcpbot/relay/gigglebitch/kinesys/tunes + server casu.
- **cloudzy** — cloudzy vps, `cloud.casuconsulto.click`, user
  `tacitus` (passwordless sudo) + `oz` checkout owner, 1 core /
  ~1GB / 25GB. login key `/home/hatch/.ssh/id_ed25519`. role:
  preview/dev/canonical statics, infra panel, casu-host counterpart.
  payment unreliable — migration plan + watch in
  kb cloudzy-migration; execution is oz's call, never automatic.
- **vm** — muse vm, agent runs as root, checkouts
  `~/workspace/<repo>`, keys `/home/hatch/.ssh/` (survives vm
  replacement; `/root/.ssh` does not — kb ssh).

any ubuntu box with caddy + python3 + systemd satisfies the
manifests; registry only cares about `ssh_host`/`ssh_key` per
service spec. replacement box procedure: tabula-rasa stages 0-7.

## provider account recovery (oz's hands)

- aws console account recovery is oz's: root email + mfa. instance
  identity/region are visible in the console; they are not recorded
  in git because the console is the record and a copied id rots.
  **owed oz confirmation**: which email/mfa guards the aws account
  (name the place, e.g. password manager entry title — not values).
- cloudzy panel account recovery is oz's, same shape. payment
  failure is a named migration trigger, not a surprise.
- porkbun (dns), github org, discord server: stage 0 of
  tabula-rasa. org owners ozmos343 + tacitus343.

## ssh key backup + regeneration

key files (paths only): `id_ed25519` (ozmos343 github + cloudzy
tacitus login), `tacitus343_ed25519` (tacitus343 github),
`bouncer-aws.pem` (ec2 ubuntu). fingerprints verifiable against
github api / `casu ssh doctor`; material never read or printed.

- github keys are regenerable: generate new pair on the vm,
  register public half on the github account (ozmos343 via https/gh
  account switch, tacitus343 via its own login), delete the old
  registration. identity routing: ssh signs tacitus343 (kb ssh).
- cloudzy login key is replaceable: cloudzy panel console / rescue
  access as oz, append new public key to
  `~tacitus/.ssh/authorized_keys`, verify `casu ssh cloudzy`,
  remove old line. a second authorized key held by oz is the
  break-glass — verified present via `casu ssh cloudzy`
  (fingerprints/comments only): `oz` account has 2
  ed25519 keys, `oz@FLYUSA-32`
  (`SHA256:Q7QQaw5xic1dZdt2cHL3q1Kw2YtIng4ioH8sct7z6Rc`) and
  `oz-github`
  (`SHA256:S+jAWbIo1r5WXIpNXUTZDk49xVjjaKYasJjSOCVrq/A`); both
  are also authorized for `tacitus` (4 keys total there,
  including the vm `hatch` login key
  `SHA256:BQhuE51dBVCe/n38BHzBM8SWomhNnO1Tfo5oVDqASFo` and a
  gigglebitch tunnel key), and `oz@FLYUSA-32` is the sole
  `root` key. both oz keys are distinct from the vm keys
  (`id_ed25519`/`hatch`, `tacitus343_ed25519`), so loss of the
  vm key does not lock oz out. residual **owed oz**: public
  halves present is not proof the private halves are still
  held/usable — confirm by an actual login as `oz` from the
  FLYUSA-32 machine.
- ec2 `.pem` is an aws key pair: aws cannot re-download it. loss
  route is ec2 instance connect / console access as oz to append a
  new public key to `~ubuntu/.ssh/authorized_keys`, then update
  registry `ssh_key` paths if the file name changes. **owed oz**:
  confirm console/instance-connect access works before it is needed.
- backup location: the `oz@FLYUSA-32` ssh private key is
  stored in Bitwarden (vault +
  key name only recorded here, never values; Bitwarden entry title
  not yet recorded — **owed oz**). that covers break-glass into
  cloudzy `oz`/`tacitus`/`root` even if the FLYUSA-32 machine is
  lost. still **owed oz**: encrypted copies of the three vm key
  files (`id_ed25519`, `tacitus343_ed25519`, `bouncer-aws.pem`)
  and the `oz-github` private key in the same vault, entry titles
  recorded here once they exist. until oz confirms those, the vm
  copy + regeneration routes above are the recovery story for
  them, stated honestly rather than assumed backed up.
- known_hosts durability is solved in code (kb ssh):
  `/home/hatch/.ssh/known_hosts` pinned everywhere, survives vm
  replacement, mismatch hard-fails.

## verify

`casu ssh list`, `casu ssh doctor`, `casu cloudzy watch`.
after any key rotation: doctor green, github identity
"Hi tacitus343!", both boxes answer, registry `ssh_key` paths
still resolve.

## vm egress boundary

the vm is outgoing-only: no inbound connections, no
tailnet interface inside it. ordinary tcp leaves through
the runtime proxy with per-destination approval — the
card-a-minute failure mode. the answer is one casu egress
proxy approved once: deny-default whitelist, exact or
*.suffix grants with optional port/range lists, grants
forever until revoked ("always allow" does not mean 30
days), private ranges hard-denied, tailnet hosts
grantable exact-host only, pending queue carrying
actor/task/reason context. route is configured durably in
the vm so probes use it instead of falling back to direct
timeouts that misreport hosts as unreachable. approval
budget is a real resource: spend it once at a policy
point we own. before concluding a host is down, check
which route the probe actually took.
