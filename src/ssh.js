/**
 * casu ssh module — one place that knows our hosts, keys, and traps.
 * oz 2026-12-20 00:46 cst: "have an ssh module in casu that knows our
 * properties and hosts and use that for all ssh negotiation if possible".
 *
 * encoded knowledge (kb/ssh.md has provenance):
 * - agent runs as root; openssh resolves ~ from passwd to /root, HOME
 *   ignored. /home/hatch/.ssh/config is NEVER read. /root/.ssh does not
 *   survive vm replacement — `casu ssh ensure` rewrites it idempotently.
 * - keys live in /home/hatch/.ssh: id_ed25519 = ozmos343 (also cloudzy
 *   tacitus login), tacitus343_ed25519 = tacitus343. both registered on
 *   github, fingerprints verified 2026-12-19. key material never read,
 *   printed, or copied by this module — paths only.
 * - identity routing: ssh signs as tacitus343; ozmos343 goes via https
 *   (gh account switch), oz 2026-12-20.
 * - cloudzy: tacitus@cloud.casuconsulto.click:22 direct, ProxyCommand
 *   none. port 443 is a trap (egress proxy resets non-tls); bare
 *   `cloudbox` dns-resolves to the proxy, not the box.
 * - github ssh pushes: GIT_SSH_COMMAND explicit key per invocation;
 *   hatch-git strips core.sshCommand from repo configs, never set it.
 * - proxy_connect.py:443 tunnel resets ssh handshake; plain ssh works.
 * - known_hosts is state too (2026-12-20 lane D): vm replacement ate
 *   /root/.ssh/config AND /root/.ssh/known_hosts, hourly publish-doctor
 *   scp (BatchMode, no explicit known-hosts) failed host-key verify.
 *   durable file is /home/hatch/.ssh/known_hosts (survives replacement,
 *   root reads/writes it); every casu ssh/scp argv pins
 *   UserKnownHostsFile to it + accept-new (first-seen host TOFU-seeds
 *   the durable file, known host still verified, mismatch hard-fails).
 *   `casu ssh ensure` also merges it into /root/.ssh/known_hosts for
 *   non-casu ssh that still resolves ~ to /root.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";

export const HATCH_SSH_DIR = "/home/hatch/.ssh";
export const ROOT_SSH_DIR = "/root/.ssh";
export const KEYS = {
  ozmos343: join(HATCH_SSH_DIR, "id_ed25519"),
  tacitus343: join(HATCH_SSH_DIR, "tacitus343_ed25519"),
};
/** durable known_hosts: /home/hatch survives vm replacement, /root does not. */
export const KNOWN_HOSTS_FILE = join(HATCH_SSH_DIR, "known_hosts");

/** host registry: name -> connection facts. survives vm replacement (repo). */
export const HOSTS = {
  github: {
    aliases: ["github.com"],
    hostname: "github.com", user: "git", port: 22,
    identity: "tacitus343", identityFile: KEYS.tacitus343,
    purpose: "github ssh as tacitus343 (org casuconsulto owner). ozmos343 identity goes https via gh, not ssh.",
    verify: { command: ["-T"], expect: "Hi tacitus343!" },
  },
  cloudzy: {
    aliases: ["cloudbox", "cloud", "box"],
    hostname: "cloud.casuconsulto.click", user: "tacitus", port: 22,
    identity: "ozmos343", identityFile: KEYS.ozmos343,
    proxyCommand: "none",
    purpose: "cloudzy box, direct tcp port 22. 443 = egress-proxy trap; bare cloudbox dns = proxy ip. tacitus has passwordless sudo; live checkouts /srv/projects, sudo -u oz git for oz-owned trees.",
  },
  ec2: {
    aliases: [],
    hostname: "54.204.96.124", user: "ubuntu", port: 22,
    identity: null, identityFile: join(HATCH_SSH_DIR, "bouncer-aws.pem"),
    purpose: "ec2 host (registry service ssh_host ubuntu@54.204.96.124). key path from hatch ssh dir listing; verify before relying.",
  },
};

export function resolveHost(name) {
  if (!name) return null;
  if (HOSTS[name]) return { name, ...HOSTS[name] };
  for (const [n, h] of Object.entries(HOSTS)) if (h.aliases.includes(name)) return { name: n, ...h };
  return null;
}

/** explicit ssh argv for a host — works with no config file at all,
 * and no /root/.ssh at all (identity + known_hosts pinned to hatch). */
export function sshArgs(host, remoteCmd = []) {
  const args = ["-i", host.identityFile, "-o", "IdentitiesOnly=yes",
    "-o", `UserKnownHostsFile=${KNOWN_HOSTS_FILE}`,
    "-o", "StrictHostKeyChecking=accept-new", "-p", String(host.port)];
  if (host.proxyCommand) args.push("-o", `ProxyCommand=${host.proxyCommand}`);
  args.push(`${host.user}@${host.hostname}`, ...remoteCmd);
  return args;
}

/** explicit scp argv — same zero-config pinning as sshArgs, scp port
 * flag is -P. BatchMode: cron must fail, never prompt. */
export function scpArgs({ identityFile, port = 22, proxyCommand,
    knownHostsFile = KNOWN_HOSTS_FILE }, src, dest) {
  return ["-i", identityFile, "-o", "IdentitiesOnly=yes",
    "-o", `UserKnownHostsFile=${knownHostsFile}`,
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", "BatchMode=yes", "-o", "ConnectTimeout=10",
    ...(proxyCommand ? ["-o", `ProxyCommand=${proxyCommand}`] : []),
    "-P", String(port), src, dest];
}

/** GIT_SSH_COMMAND for github pushes as tacitus343. never core.sshCommand (hatch-git strips it). */
export function gitSshCommand() {
  return `ssh -i ${KEYS.tacitus343} -o IdentitiesOnly=yes -o UserKnownHostsFile=${KNOWN_HOSTS_FILE} -o StrictHostKeyChecking=accept-new`;
}

const BEGIN = "# casu ssh module (managed) — regenerate: casu ssh ensure";
const END = "# casu ssh module end";

/** render the managed /root/.ssh/config block from the registry. */
export function renderRootConfig() {
  const blocks = Object.entries(HOSTS).map(([name, h]) => [
    `Host ${[name, ...h.aliases].join(" ")}`,
    `  HostName ${h.hostname}`,
    `  User ${h.user}`,
    `  Port ${h.port}`,
    `  IdentityFile ${h.identityFile}`,
    "  IdentitiesOnly yes",
    `  UserKnownHostsFile ${KNOWN_HOSTS_FILE}`,
    "  StrictHostKeyChecking accept-new",
    ...(h.proxyCommand ? [`  ProxyCommand ${h.proxyCommand}`] : []),
  ].join("\n"));
  return `${BEGIN}\n${blocks.join("\n\n")}\n${END}\n`;
}

/** idempotent ensure: replace managed block, preserve anything outside it. */
export function ensureRootConfig({ dir = ROOT_SSH_DIR } = {}) {
  const file = join(dir, "config");
  const managed = renderRootConfig();
  let existing = "";
  try { existing = readFileSync(file, "utf8"); } catch { /* absent */ }
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = existing.replace(new RegExp(`${esc(BEGIN)}[\\s\\S]*?${esc(END)}\\n?`), "").trim();
  const next = (stripped ? stripped + "\n\n" : "") + managed;
  if (next === existing) return { file, changed: false };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, next, { mode: 0o600 });
  try { chmodSync(dir, 0o700); chmodSync(file, 0o600); } catch { /* best effort */ }
  return { file, changed: true };
}

/** idempotent known_hosts seeding: merge durable hatch lines into
 * <dir>/known_hosts (the /root copy vm replacement eats), exact-line
 * dedupe, existing lines preserved verbatim. missing source is not an
 * error — dest is still created so accept-new has somewhere to write;
 * seeded counts lines actually added. */
export function ensureKnownHosts({ dir = ROOT_SSH_DIR, source = KNOWN_HOSTS_FILE } = {}) {
  const file = join(dir, "known_hosts");
  let sourceText = null;
  try { sourceText = readFileSync(source, "utf8"); } catch { /* absent */ }
  let existing = null;
  try { existing = readFileSync(file, "utf8"); } catch { /* absent */ }
  const have = new Set((existing || "").split("\n").map((l) => l.trimEnd()).filter(Boolean));
  const add = [];
  for (const line of (sourceText || "").split("\n").map((l) => l.trimEnd()).filter(Boolean))
    if (!have.has(line)) { have.add(line); add.push(line); }
  if (existing !== null && add.length === 0)
    return { file, source, changed: false, seeded: 0, source_missing: sourceText === null };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const base = existing && !existing.endsWith("\n") ? existing + "\n" : (existing || "");
  writeFileSync(file, base + add.map((l) => l + "\n").join(""), { mode: 0o600 });
  try { chmodSync(dir, 0o700); chmodSync(file, 0o600); } catch { /* best effort */ }
  return { file, source, changed: true, seeded: add.length, source_missing: sourceText === null };
}

/** full ensure: managed /root config + known_hosts seeding. the
 * post-vm-replacement repair, idempotent; casu ssh/scp argv pinning
 * means hourly publish-doctor does not depend on this having run. */
export function ensureSsh({ dir = ROOT_SSH_DIR, knownHostsSource = KNOWN_HOSTS_FILE } = {}) {
  const config = ensureRootConfig({ dir });
  const knownHosts = ensureKnownHosts({ dir, source: knownHostsSource });
  return { file: config.file, changed: config.changed || knownHosts.changed, config, knownHosts };
}

/** doctor: config presence, key paths exist (never read), identity verify. */
export function sshDoctor({ dir = ROOT_SSH_DIR, live = true, run = spawnSync,
    knownHostsFile = KNOWN_HOSTS_FILE } = {}) {
  const checks = [];
  const cfg = join(dir, "config");
  const cfgText = existsSync(cfg) ? readFileSync(cfg, "utf8") : "";
  checks.push({ id: "root-config", ok: cfgText.includes(BEGIN),
    detail: cfgText.includes(BEGIN) ? `${cfg} managed block present`
      : `${cfg} missing managed block (vm replacement eats /root) — fix: casu ssh ensure` });
  for (const [who, path] of Object.entries(KEYS))
    checks.push({ id: `key-${who}`, ok: existsSync(path), detail: `${path} ${existsSync(path) ? "present" : "MISSING"}` });
  checks.push({ id: "known-hosts", ok: existsSync(knownHostsFile),
    detail: existsSync(knownHostsFile)
      ? `${knownHostsFile} present (durable; casu ssh/scp pin UserKnownHostsFile here, /root copy seeded by casu ssh ensure)`
      : `${knownHostsFile} MISSING — first casu ssh/scp accept-new reseeds it (TOFU); casu ssh ensure seeds the /root copy` });
  checks.push({ id: "hatch-config-unread", ok: true,
    detail: "/home/hatch/.ssh/config is never read (agent root, passwd home /root); changes there are not fixes" });
  if (live) {
    const gh = HOSTS.github;
    const r = run("ssh", [...sshArgs(gh).slice(0, -1), "-T", `${gh.user}@${gh.hostname}`],
      { encoding: "utf8", timeout: 20000 });
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    checks.push({ id: "github-identity", ok: text.includes(gh.verify.expect),
      detail: text.includes(gh.verify.expect) ? "ssh authenticates as tacitus343"
        : `expected "${gh.verify.expect}", got: ${text.trim().slice(0, 160) || "no output"}` });
  }
  return { ok: checks.every((c) => c.ok), checks,
    routing: "ssh = tacitus343; ozmos343 via https (gh). git pushes: GIT_SSH_COMMAND from casu ssh git-env, never core.sshCommand." };
}

/** run ssh to a registered host, inheriting stdio. returns exit code. */
export function runSsh(name, remoteCmd = [], { run = spawnSync } = {}) {
  const host = resolveHost(name);
  if (!host) return { error: `unknown host ${name}`, hosts: Object.keys(HOSTS) };
  const r = run("ssh", sshArgs(host, remoteCmd), { stdio: "inherit" });
  return { host: host.name, exit: r.status ?? 1 };
}

export function listHosts() {
  return Object.entries(HOSTS).map(([name, h]) => ({
    name, aliases: h.aliases, target: `${h.user}@${h.hostname}:${h.port}`,
    identity: h.identity, purpose: h.purpose }));
}
