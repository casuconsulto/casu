// capture record (spec casu-progress capture-record, oz
// 2027-01-02): gloss tiers, fail-closed scrubbing, streaming
// output policy, blob store, bypass recording, auto-status
// authority. javascript. bypass warning presentation is an
// explicitly open piece of the spec — not implemented here;
// bypass entries are recorded and counted only.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync,
  readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { spawn } from "node:child_process";

export const RETENTION = {
  inlineBytes: 4096, inlineLines: 50, tailBytes: 2048,
  explicitBlobCap: 10 * 1024 * 1024, explicitBlobTtlMs: 30 * 86400e3,
  failureBlobCap: 1024 * 1024, failureBlobTtlMs: 7 * 86400e3,
  readCollapseWindowMs: 10 * 60e3, argCap: 256,
};

// gloss taxonomy as inspectable data. promotion path: tools
// frequent in history / friction get entries here; unknown
// stays generic and is never assumed read-only.
export const GLOSS_TAXONOMY = [
  { tier: "casu", class: "casu", match: ["casu"], enforcement: "free",
    extract: "verb+args+outcome" },
  { tier: "known", class: "git-read", match: ["git:status", "git:log",
    "git:diff", "git:show", "git:branch", "git:rev-parse"],
    enforcement: "free", extract: "subcommand" },
  { tier: "known", class: "git-write", match: ["git:add", "git:commit",
    "git:checkout", "git:switch", "git:merge", "git:rebase",
    "git:stash", "git:reset", "git:rm", "git:mv", "git:init",
    "git:clone", "git:fetch", "git:pull", "git:tag"],
    enforcement: "warn-record", extract: "subcommand+pathspec" },
  { tier: "known", class: "git-publish", match: ["git:push"],
    enforcement: "refuse", extract: "subcommand+remote" },
  { tier: "known", class: "test", match: ["node:test", "go:test",
    "npm:test", "bun:test", "pytest", "cargo:test"],
    enforcement: "free", extract: "runner+pass/fail counts" },
  { tier: "known", class: "build", match: ["go:build", "npm:build",
    "bun:build", "cargo:build", "make"],
    enforcement: "warn-record", extract: "target" },
  { tier: "known", class: "deploy", match: ["deploy"],
    enforcement: "refuse", extract: "target+channel" },
  { tier: "known", class: "destructive", match: ["rm"],
    enforcement: "refuse", extract: "paths" },
  { tier: "known", class: "file-mutation",
    match: ["cp", "mv", "mkdir", "touch", "chmod", "chown", "tee",
      "dd", "ln", "sed", "install"],
    enforcement: "warn-record", extract: "paths" },
  { tier: "known", class: "network",
    match: ["curl", "wget", "ssh", "scp", "rsync"],
    enforcement: "warn-record", extract: "host+method class" },
  { tier: "read", class: "read",
    match: ["ls", "cat", "grep", "rg", "head", "tail", "wc", "pwd",
      "echo", "printf", "which", "stat", "file", "find", "du", "df",
      "ps", "env", "date", "true", "false", "test", "["],
    enforcement: "free", extract: "counted, repeats collapsed" },
];
const TAXONOMY_BY_KEY = new Map();
for (const e of GLOSS_TAXONOMY) for (const m of e.match) TAXONOMY_BY_KEY.set(m, e);

export function splitArgv(command) {
  if (Array.isArray(command)) return command.map(String);
  const out = []; let cur = "", q = null;
  for (const ch of String(command || "")) {
    if (q) { if (ch === q) q = null; else cur += ch; }
    else if (ch === '"' || ch === "'") q = ch;
    else if (/\s/.test(ch)) { if (cur) { out.push(cur); cur = ""; } }
    else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function gitSub(argv) {
  for (let i = 1; i < argv.length; i++) {
    if (["-C", "-c", "--git-dir", "--work-tree", "--namespace"]
      .includes(argv[i])) { i++; continue; }
    if (argv[i].startsWith("-")) continue;
    return argv[i];
  }
  return "";
}

/** classify argv into gloss tier/class/enforcement. redirect
 * write (>, >>) upgrades read/unknown to write. */
export function classifyCommand(argvIn, { redirect = {} } = {}) {
  const argv = splitArgv(argvIn);
  // env-prefix assignments do not change the command identity
  let i = 0;
  while (i < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[i])) i++;
  const args = argv.slice(i);
  if (!args.length)
    return { tier: "read", class: "read", enforcement: "free",
      gloss: "assignment", argv };
  const base = basename(args[0]);
  let key = base;
  if (base === "casu" || /casu\.js$/.test(args[0]) ||
    /casu\.js$/.test(args[1] || "")) key = "casu";
  else if (base === "git") key = `git:${gitSub(args)}`;
  else if (["node", "go", "npm", "bun", "cargo"].includes(base) &&
    args[1] && !args[1].startsWith("-")) key = `${base}:${args[1]}`;
  else if (base.includes("deploy") || args[0] === "deploy") key = "deploy";
  let entry = TAXONOMY_BY_KEY.get(key) || TAXONOMY_BY_KEY.get(base);
  if (!entry)
    entry = { tier: "unknown", class: "unknown",
      enforcement: "warn-record", extract: "scrubbed argv" };
  let { tier, class: cls, enforcement } = entry;
  if ((redirect[">"] || redirect[">>"]) && enforcement === "free") {
    cls = "write"; tier = tier === "read" ? "known" : tier;
    enforcement = "warn-record";
  }
  const gloss = cls === "casu" ? `casu ${args.slice(1, 3).join(" ")}`.trim()
    : cls.startsWith("git-") ? `git ${gitSub(args)}`
    : `${base}${args[1] && !args[1].startsWith("-") ? " " + args[1] : ""}`;
  return { tier, class: cls, enforcement, gloss, argv,
    stateChanging: enforcement !== "free" };
}

/** enforcement decision. override requires a reason and is
 * recorded by the caller; never invisible. */
export function enforcementDecision({ argv, redirect, hasTx,
  overrideReason = null } = {}) {
  const c = classifyCommand(argv, { redirect });
  if (c.enforcement === "free")
    return { ...c, decision: "allow", bypass: false };
  if (hasTx) return { ...c, decision: "allow", bypass: false };
  if (overrideReason)
    return { ...c, decision: "allow-override", bypass: true,
      overrideReason };
  if (c.enforcement === "refuse")
    return { ...c, decision: "refuse", bypass: false,
      remedy: "open a transaction first (casu tx open --path <dir> --title ...), then retry" };
  return { ...c, decision: "allow", bypass: true };
}

// ---- scrubbing, fail closed, typed placeholders ----
const SECRET_FLAG = /^--?(token|password|passwd|secret|api[-_]?key|auth|credential|private[-_]?key|access[-_]?key)$/i;
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL|PRIVATE|BEARER|SESSION|COOKIE)/;
const placeholder = (kind, v) => `<${kind}:len=${String(v).length}>`;

export function scrubArg(arg) {
  let s = String(arg);
  if (/^<(secret|userinfo):len=\d+>$/.test(s)) return s;
  s = s.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi,
    (m, p) => p + placeholder("userinfo", m.slice(p.length, -1)) + "@");
  s = s.replace(/([?&][^=&#\s]*(?:token|key|secret|auth|password|session)[^=&#\s]*=)([^&#\s]+)/gi,
    (m, p, v) => p + placeholder("secret", v));
  s = s.replace(/(authorization\s*[:=]\s*)(bearer\s+)?(\S+)/gi,
    (m, p, b, v) => p + (b || "") + placeholder("secret", v));
  s = s.replace(/\bbearer\s+([A-Za-z0-9._~+/=-]{8,})/gi,
    (m, v) => "bearer " + placeholder("secret", v));
  const assign = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/.exec(s);
  if (assign && SECRET_NAME.test(assign[1]))
    return `${assign[1]}=${placeholder("secret", assign[2])}`;
  // credential-shaped unmatched: long high-entropy-ish token
  if (/^[A-Za-z0-9._~+/=-]{32,}$/.test(s) && /[0-9]/.test(s) &&
    /[A-Za-z]/.test(s))
    return placeholder("secret", s);
  if (s.length > RETENTION.argCap)
    s = s.slice(0, RETENTION.argCap) + `<truncated:len=${s.length}>`;
  return s;
}

export function scrubArgv(argvIn) {
  const argv = splitArgv(argvIn);
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = /^([^=\s]+)=([\s\S]*)$/.exec(a);
    if (eq && SECRET_FLAG.test(eq[1])) {
      out.push(`${eq[1]}=${placeholder("secret", eq[2])}`); continue;
    }
    if (SECRET_FLAG.test(a) && i + 1 < argv.length) {
      out.push(a, /^<(secret|userinfo):len=\d+>$/.test(argv[i + 1])
        ? argv[i + 1] : placeholder("secret", argv[i + 1]));
      i++; continue;
    }
    out.push(scrubArg(a));
  }
  return out;
}
export const scrubCommand = (command) =>
  scrubArgv(command).join(" ");
export function scrubText(text) {
  return String(text || "").split(/(\s+)/)
    .map((p) => /^\s+$/.test(p) ? p : scrubArg(p)).join("");
}

// ---- streaming output capture ----
/** incremental bytes/hash; inline + tail bounded; blob buffer
 * bounded by trigger cap (explicit 10mb, else failure 1mb
 * speculative so failure evidence exists at exit). memory
 * flat past caps regardless of stream size. */
export class OutputCapture {
  constructor({ retain = false } = {}) {
    this.retain = !!retain;
    this.hash = createHash("sha256");
    this.bytes = 0; this.chunks = 0;
    this.inline = ""; this.tail = "";
    this.blobCap = retain ? RETENTION.explicitBlobCap
      : RETENTION.failureBlobCap;
    this.blobParts = []; this.blobBytes = 0;
    this.startedAt = Date.now();
  }
  write(chunk) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    this.hash.update(buf); this.bytes += buf.length; this.chunks++;
    const s = buf.toString("utf8");
    if (this.inline.length < RETENTION.inlineBytes)
      this.inline = (this.inline + s).slice(0, RETENTION.inlineBytes);
    this.tail = (this.tail + s).slice(-RETENTION.tailBytes);
    if (this.blobBytes < this.blobCap) {
      const take = buf.subarray(0, this.blobCap - this.blobBytes);
      this.blobParts.push(take); this.blobBytes += take.length;
    }
    return this;
  }
  running() {
    return { state: "running", bytesSoFar: this.bytes,
      elapsedMs: Date.now() - this.startedAt };
  }
  finish({ exit = null, signal = null, summary = null } = {}) {
    const lines = this.inline.split("\n");
    const inline = lines.length > RETENTION.inlineLines
      ? lines.slice(0, RETENTION.inlineLines).join("\n") : this.inline;
    const large = this.bytes > RETENTION.inlineBytes ||
      lines.length > RETENTION.inlineLines;
    return {
      outputHash: this.hash.digest("hex"), outputBytes: this.bytes,
      exit, signal,
      ...(large
        ? { outputTail: scrubText(this.tail),
            tailExcerptOfBytes: this.bytes,
            outputSummary: summary ||
              scrubText(this.tail.split("\n").filter(Boolean)
                .slice(-1)[0] || "").slice(0, 200) }
        : { outputInline: scrubText(inline),
            outputSummary: summary ||
              scrubText(inline.split("\n").filter(Boolean)[0] || "")
                .slice(0, 200) }),
      blobBuffer: Buffer.concat(this.blobParts),
      blobTruncated: this.bytes > this.blobBytes,
    };
  }
}

// ---- blob store: hash-addressed, capped, expiring ----
export function blobDir(store) { return join(store, "blobs"); }
export function writeBlob(store, capture, { trigger, nowMs = Date.now() } = {}) {
  const cap = trigger === "explicit" ? RETENTION.explicitBlobCap
    : RETENTION.failureBlobCap;
  const ttl = trigger === "explicit" ? RETENTION.explicitBlobTtlMs
    : RETENTION.failureBlobTtlMs;
  const data = capture.blobBuffer.subarray(0, cap);
  const hash = capture.outputHash;
  mkdirSync(blobDir(store), { recursive: true });
  writeFileSync(join(blobDir(store), hash), data);
  const meta = { hash, trigger, bytes: data.length,
    totalBytes: capture.outputBytes,
    truncated: capture.outputBytes > data.length,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttl).toISOString() };
  writeFileSync(join(blobDir(store), hash + ".json"),
    JSON.stringify(meta, null, 2));
  return meta;
}
export function renewBlob(store, hash, { nowMs = Date.now() } = {}) {
  const p = join(blobDir(store), hash + ".json");
  if (!existsSync(p)) throw new Error(`unknown blob ${hash}`);
  const meta = JSON.parse(readFileSync(p, "utf8"));
  meta.expiresAt = new Date(nowMs + RETENTION.explicitBlobTtlMs)
    .toISOString();
  writeFileSync(p, JSON.stringify(meta, null, 2));
  return meta;
}
export function pruneExpiredBlobs(store, { nowMs = Date.now() } = {}) {
  const dir = blobDir(store);
  if (!existsSync(dir)) return { pruned: [] };
  const pruned = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    try {
      const meta = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (Date.parse(meta.expiresAt) <= nowMs) {
        rmSync(join(dir, meta.hash), { force: true });
        rmSync(join(dir, f), { force: true });
        pruned.push(meta.hash);
      }
    } catch { /* corrupt meta named by doctor, not pruned blind */ }
  }
  return { pruned };
}

// ---- gloss extract table (core classes) ----
export function extractGloss(argvIn, { outputText = "" } = {}) {
  const argv = splitArgv(argvIn);
  let i = 0;
  while (i < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[i])) i++;
  const a = argv.slice(i);
  const c = classifyCommand(a);
  const nonFlag = a.slice(1).filter((x) => !x.startsWith("-"));
  const out = {};
  if (c.class.startsWith("git-")) {
    out.subcommand = gitSub(a);
    out.pathspec = nonFlag.slice(1).map(scrubArg);
    const m = /\[[^\]]*\b([0-9a-f]{7,40})\]/.exec(outputText);
    if (m) out.commitHash = m[1];
  } else if (c.class === "test" || c.class === "build") {
    out.runner = basename(a[0] || "");
    out.target = nonFlag.map(scrubArg);
    const pass = /(\d+)\s+(?:pass|passed|passing)/i.exec(outputText);
    const fail = /(\d+)\s+(?:fail|failed|failing)/i.exec(outputText);
    if (pass) out.passCount = Number(pass[1]);
    if (fail) out.failCount = Number(fail[1]);
  } else if (c.class === "deploy") {
    out.property = nonFlag[0] || null;
    const ch = a.find((x) => /^(dev|preview|prod)$/.test(x)) ||
      (a.join(" ").match(/--channel[= ](\S+)/) || [])[1];
    out.channel = ch || null;
    out.outcome = /fail|error/i.test(outputText) ? "failed" : "reported";
    const url = /https?:\/\/[^\s"']+/.exec(outputText);
    if (url) out.url = scrubArg(url[0]);
  } else if (c.class === "file-mutation" || c.class === "destructive") {
    out.paths = nonFlag.map(scrubArg);
  } else if (c.class === "network") {
    const url = a.find((x) => /^[a-z]+:\/\//i.test(x));
    if (url) { try { out.host = new URL(url).host; } catch {} }
    else if (nonFlag.length) out.host = scrubArg(nonFlag.at(-1).split("@").at(-1));
    const method = a.join(" ").match(/-X\s+(\w+)|--request[= ](\w+)/);
    out.methodClass = method ? (method[1] || method[2]).toUpperCase()
      : basename(a[0] || "") === "curl" ? "GET" : "transfer";
  } else if (c.class === "casu") {
    out.verb = a.slice(1, 3).join(" ");
  }
  return out;
}

// ---- action record assembly + read-only collapse ----
export function buildAction({ argv, command, cwd, exit = null,
  signal = null, durationMs = null, capture = null, provenance = null,
  redirect = {}, summary = null, at = new Date().toISOString(),
  source = "cash" } = {}) {
  const rawArgv = argv || splitArgv(command);
  const c = classifyCommand(rawArgv, { redirect });
  const scrubbed = scrubArgv(rawArgv);
  const out = capture ? capture.finish({ exit, signal, summary }) : null;
  const extract = extractGloss(rawArgv,
    { outputText: out?.outputInline || out?.outputTail || "" });
  const { blobBuffer, ...outFields } = out || {};
  return {
    at, source, tier: c.tier, class: c.class, gloss: c.gloss,
    command: scrubbed.join(" "), argv: scrubbed, cwd, exit, signal,
    durationMs, provenance, extract,
    ...(out ? outFields : {}),
    ...(blobBuffer ? { _blobBuffer: blobBuffer } : {}),
  };
}

/** append to tx.actions with read-only repeat collapse (10m,
 * same cmd+argv+cwd): count increments, latest retained. */
export function appendAction(tx, action, { store = null } = {}) {
  tx.actions ||= [];
  const { _blobBuffer, ...rec } = action;
  if (rec.class === "read") {
    const prev = [...tx.actions].reverse().find((a) =>
      a.class === "read" && a.command === rec.command &&
      a.cwd === rec.cwd &&
      Date.parse(rec.at) - Date.parse(a.at) <=
        RETENTION.readCollapseWindowMs);
    if (prev) {
      prev.count = (prev.count || 1) + 1;
      prev.at = rec.at; prev.exit = rec.exit;
      prev.durationMs = rec.durationMs;
      return prev;
    }
  }
  if (_blobBuffer && store &&
    (rec._retain || (rec.exit !== 0 && rec.exit !== null) || rec.signal)) {
    const trigger = rec._retain ? "explicit" : "failure";
    rec.blob = writeBlob(store,
      { blobBuffer: _blobBuffer, outputHash: rec.outputHash,
        outputBytes: rec.outputBytes }, { trigger });
  }
  delete rec._retain;
  tx.actions.push(rec);
  return rec;
}

// ---- bypass recording (entry + count; presentation open) ----
export function recordBypass(store, entry) {
  mkdirSync(store, { recursive: true });
  const rec = { at: new Date().toISOString(), ...entry,
    command: entry.command ? scrubCommand(entry.command) : entry.command,
    argv: entry.argv ? scrubArgv(entry.argv) : entry.argv };
  appendFileSync(join(store, "bypass.jsonl"),
    JSON.stringify(rec) + "\n");
  return rec;
}
export function listBypasses(store, { limit = 50 } = {}) {
  const p = join(store, "bypass.jsonl");
  if (!existsSync(p)) return { count: 0, recent: [] };
  const rows = readFileSync(p, "utf8").split("\n").filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
  return { count: rows.length, recent: rows.slice(-limit) };
}

// ---- auto status: intent from notes, facts from actions ----
export function autoStatus(tx, { nowMs = Date.now() } = {}) {
  const progress = tx.progress || [];
  const intent = progress.length ? progress[progress.length - 1] : null;
  const actions = tx.actions || [];
  const last = actions.length ? actions[actions.length - 1] : null;
  const anomalies = [];
  if (intent && last && Date.parse(last.at) >= Date.parse(intent.at) &&
    last.exit !== 0 && last.exit !== null &&
    ["done", "complete", "completed"].includes(
      String(intent.state || "").toLowerCase()))
    anomalies.push({ kind: "intent-fact-conflict",
      detail: `progress state=${intent.state} but later action failed: ${last.gloss || last.command} exit ${last.exit}` });
  if (intent?.phase && tx.state !== "open" &&
    intent.phase !== tx.state)
    anomalies.push({ kind: "intent-fact-conflict",
      detail: `progress phase=${intent.phase} but tx state=${tx.state}` });
  if (!actions.length && tx.state === "open" && intent &&
      ["delegate", "terminal", "machine"].includes(tx.owner?.type))
    anomalies.push({ kind: "capture-gap",
      detail: `owner ${tx.owner.type}:${tx.owner.id} reported progress but 0 captured actions; capture unknown, not no-work` });
  const filesTouched = [...new Set([...(tx.touchedFiles || []),
    ...actions.flatMap((a) => [...(a.extract?.paths || []),
      ...(a.dirtyDelta || [])])])];
  const lastAt = Math.max(
    intent ? Date.parse(intent.at) || 0 : 0,
    last ? Date.parse(last.at) || 0 : 0);
  return {
    intent: intent ? { phase: intent.phase || null,
      next: intent.next || null, blocker: intent.blocker || null,
      note: intent.note || null, at: intent.at } : null,
    fact: last ? { lastConcrete: last.gloss || last.command,
      command: last.command, exit: last.exit, at: last.at,
      filesTouched } : null,
    freshnessMs: lastAt ? nowMs - lastAt : null,
    anomalies,
  };
}

/** streaming exec for casu tx do: never buffers whole output. */
export function captureExec(command, { cwd = process.cwd(),
  retain = false, onRunning = null } = {}) {
  return new Promise((resolvePromise) => {
    const capture = new OutputCapture({ retain });
    const started = Date.now();
    const child = spawn("bash", ["-c", command], { cwd });
    const timer = onRunning
      ? setInterval(() => onRunning(capture.running()), 1000) : null;
    child.stdout.on("data", (d) => capture.write(d));
    child.stderr.on("data", (d) => capture.write(d));
    child.on("error", (e) => {
      if (timer) clearInterval(timer);
      resolvePromise({ capture, exit: 127, signal: null,
        durationMs: Date.now() - started, error: String(e.message || e) });
    });
    child.on("close", (code, signal) => {
      if (timer) clearInterval(timer);
      resolvePromise({ capture, exit: code, signal,
        durationMs: Date.now() - started });
    });
  });
}
