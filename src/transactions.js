// work transactions + casu-shell (spec: casu-work-transactions.md).
// nested transactions, actions with declared provenance, close modules
// dispatched by scope+conditions over a lazy footprint.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { surface } from "./conventions.js";

export const STORE = process.env.CASU_TX_STORE || join(import.meta.dirname, "..", "snapshots", "transactions");
const id = () => "tx-" + createHash("sha256").update(String(Date.now()) + Math.random()).digest("hex").slice(0, 12);
const now = () => new Date().toISOString();
const hash = (s) => createHash("sha256").update(s).digest("hex");

function ensure() { mkdirSync(join(STORE, "outputs"), { recursive: true }); }
function save(tx) { ensure(); writeFileSync(join(STORE, tx.id + ".json"), JSON.stringify(tx, null, 2)); return tx; }
export function load(txId) {
  const p = join(STORE, txId + ".json");
  if (!existsSync(p)) throw new Error(`unknown transaction ${txId}`);
  return JSON.parse(readFileSync(p, "utf8"));
}
export function list() {
  ensure();
  return readdirSync(STORE).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(STORE, f), "utf8")))
    .sort((a, b) => a.opened.localeCompare(b.opened));
}

// path/title signals -> task types, dispatch table (oz 2026-12-28: tx captures
// path, work types inferred, conventions auto-surface at session/task start)
export const TYPE_SIGNALS = [
  [/panel|themes|hub|ui|frontend|\.css|\.html/i, ["ui"]],
  [/deploy|driver|manifest|caddy/i, ["deploy"]],
  [/specs?\//i, ["spec"]],
  [/readme|docs?\//i, ["readme"]],
  [/cron|schedule/i, ["cron"]],
  [/audio|music|playa|suno/i, ["audio"]],
  [/auth|passkey|vault|login/i, ["auth"]],
  [/pet/i, ["pet"]],
  [/ssh/i, ["ssh"]],
];
export function inferTypes(path = "", title = "") {
  const hay = `${path} ${title}`;
  const out = new Set();
  for (const [re, types] of TYPE_SIGNALS) if (re.test(hay)) types.forEach((t) => out.add(t));
  return [...out];
}

export function open({ kind = "task", title, parent = null, chat = null, taskTypes = [], autonomous = false, origin = null, path = null } = {}) {
  if (!title) throw new Error("transaction requires title");
  if (!["session", "task", "feature", "prototype"].includes(kind)) throw new Error(`unknown transaction kind ${kind} (session|task|feature|prototype)`);
  if (parent) load(parent);
  const inferredTypes = inferTypes(path || "", title || "");
  taskTypes = [...new Set([...taskTypes, ...inferredTypes])];
  let conventions = null;
  if (taskTypes.length) {
    const r = surface(taskTypes);
    if (!r.ok) throw new Error(r.error);
    conventions = { task_types: r.task_types, matched: r.matched, surfaced: r.surfaced,
      omitted: r.omitted, entry_ids: r.entries.map((e) => e.id) };
  }
  return save({ id: id(), kind, title, parent, chat, path, taskTypes, inferredTypes, conventions, autonomous, origin, state: "open",
    opened: now(), closed: null, turns: [], actions: [], footprint: {}, closeResults: [], flags: [] });
}

export function turn(txId, { ask = "", decision = "", action = "" } = {}) {
  const tx = load(txId);
  if (tx.state !== "open") throw new Error(`transaction ${txId} is ${tx.state}`);
  tx.turns.push({ at: now(), ask, decision, action });
  return save(tx);
}

function snapshotRepo(tx, cwd) {
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  if (top.status !== 0) return null;
  const root = top.stdout.trim();
  if (!tx.footprint[root]) {
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
    const status = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout;
    tx.footprint[root] = { kind: "repo", head, dirtyAtOpen: status.split("\n").filter(Boolean) };
  }
  return root;
}

// scope adapters: dispatch table by scope kind. repo = git footprint;
// directory = recursive file snapshot (hash+size), diff at close.
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist"]);
export function snapshotDirectory(dir) {
  const files = {};
  const walk = (d) => {
    let entries = [];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(join(d, e.name)); continue; }
      if (!e.isFile()) continue;
      const full = join(d, e.name);
      try {
        const st = statSync(full);
        files[relative(dir, full)] = { size: st.size,
          hash: st.size <= 5 * 1024 * 1024 ? hash(readFileSync(full)) : null };
      } catch {}
    }
  };
  walk(dir);
  return files;
}
export function diffDirectory(before, after) {
  const added = [], removed = [], changed = [];
  for (const f of Object.keys(after)) {
    if (!(f in before)) added.push(f);
    else if (before[f].hash !== after[f].hash || before[f].size !== after[f].size) changed.push(f);
  }
  for (const f of Object.keys(before)) if (!(f in after)) removed.push(f);
  return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
}
export const SCOPE_ADAPTERS = {
  repo: { snapshot: (tx, cwd) => snapshotRepo(tx, cwd) },
  directory: { snapshot: (tx, cwd) => {
    const dir = resolve(cwd);
    if (!tx.footprint[dir]) tx.footprint[dir] = { kind: "directory", files: snapshotDirectory(dir) };
    return dir;
  } },
};

export function doAction(txId, { command, provenance, cwd = process.cwd() } = {}) {
  if (!provenance) throw new Error("refused: action requires provenance");
  const tx = load(txId);
  if (tx.state !== "open") throw new Error(`transaction ${txId} is ${tx.state}`);
  if (!command) throw new Error("refused: action requires command");
  const flags = [];
  const pointer = provenance.match(/[\w./-]+\.md/);
  if (pointer && !existsSync(join(cwd, pointer[0])) && !existsSync(pointer[0]))
    flags.push({ class: "warning", kind: "dangling-provenance", detail: pointer[0] });
  const repo = snapshotRepo(tx, cwd);
  const scope = repo ? { kind: "repo", root: repo }
    : { kind: "directory", root: SCOPE_ADAPTERS.directory.snapshot(tx, cwd) };
  const r = spawnSync("bash", ["-c", command], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || "") + (r.stderr || "");
  const h = hash(out);
  ensure(); writeFileSync(join(STORE, "outputs", h), out);
  const rec = { at: now(), command, provenance, cwd, repo, scope, exit: r.status,
    outputHash: h, outputSummary: out.split("\n").filter(Boolean)[0]?.slice(0, 200) || "",
    outputTail: out.slice(-500), flags };
  tx.actions.push(rec); tx.flags.push(...flags);
  save(tx);
  return rec;
}

export const repoRoots = (tx) => Object.entries(tx.footprint).filter(([, v]) => v.kind === "repo").map(([k]) => k);

// close modules: dispatch table, scope+conditions+prerequisites declared.
export const CLOSE_MODULES = {
  "git-commit": {
    scope: "repo", flagClass: "error",
    prerequisites: (tx) => repoRoots(tx).length > 0,
    condition: (tx) => tx.kind === "task" || tx.kind === "prototype",
    run(tx, { message }) {
      const results = [];
      for (const root of repoRoots(tx)) {
        const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout.trim();
        if (!dirty) { results.push({ repo: root, result: "clean" }); continue; }
        if (!message) throw new Error(`close requires --message to commit ${root}`);
        spawnSync("git", ["add", "-A"], { cwd: root, encoding: "utf8" });
        const c = spawnSync("git", ["commit", "-m", message], { cwd: root, encoding: "utf8" });
        if (c.status !== 0) throw new Error(`commit failed in ${root}: ${(c.stderr || c.stdout).slice(0, 300)}`);
        results.push({ repo: root, result: "committed",
          head: spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim() });
      }
      return results;
    },
  },
  "git-push": {
    scope: "repo", flagClass: "error",
    prerequisites: (tx) => repoRoots(tx).length > 0,
    condition: (tx) => tx.kind === "feature",
    run(tx) {
      const results = [];
      for (const root of repoRoots(tx)) {
        const p = spawnSync("git", ["push", "origin", "HEAD"], { cwd: root, encoding: "utf8" });
        if (p.status !== 0) throw new Error(`push failed in ${root}: ${(p.stderr || "").slice(0, 300)}`);
        results.push({ repo: root, result: "pushed" });
      }
      return results;
    },
  },
  "session-summary": {
    scope: "chat", flagClass: "warning",
    prerequisites: () => true,
    condition: (tx) => tx.kind === "session",
    run(tx, opts = {}) {
      const decisions = tx.turns.map((t) => t.decision).filter(Boolean);
      const summaryPath = opts.summaryPath || process.env.CASU_SESSION_SUMMARIES
        || join(import.meta.dirname, "..", "kb", "session-summaries.md");
      mkdirSync(join(summaryPath, ".."), { recursive: true });
      if (!existsSync(summaryPath))
        writeFileSync(summaryPath, "# session summaries\n\nappended by casu tx session close.\n");
      const lines = [`\n## ${now().slice(0, 10)} ${tx.title} (${tx.id})`, "",
        `- turns: ${tx.turns.length}, actions: ${tx.actions.length}, flags: ${tx.flags.length}`,
        ...decisions.map((d) => `- decision: ${d}`),
        ...tx.actions.map((a) => `- action: ${a.command} (exit ${a.exit})`), ""];
      appendFileSync(summaryPath, lines.join("\n"));
      return { turns: tx.turns.length, decisions, actions: tx.actions.length, summaryPath };
    },
  },
};

export function close(txId, opts = {}) {
  const tx = load(txId);
  tx.scopeDiffs = {};
  for (const [root, fp] of Object.entries(tx.footprint))
    if (fp.kind === "directory") tx.scopeDiffs[root] = diffDirectory(fp.files, snapshotDirectory(root));
  if (tx.state !== "open") throw new Error(`transaction ${txId} is ${tx.state}`);
  for (const [name, mod] of Object.entries(CLOSE_MODULES)) {
    if (!mod.condition(tx)) continue;
    if (!mod.prerequisites(tx)) { tx.closeResults.push({ module: name, result: "inapplicable" }); continue; }
    try {
      tx.closeResults.push({ module: name, result: mod.run(tx, opts) });
    } catch (e) {
      tx.closeResults.push({ module: name, result: "failed", detail: String(e.message || e) });
      if (mod.flagClass === "error") { save(tx); throw new Error(`close refused: ${name}: ${e.message}`); }
      tx.flags.push({ class: mod.flagClass, kind: "close-module", detail: `${name}: ${e.message}` });
    }
  }
  // property-declared close modules: tx-modules.json in touched repo root
  // [{name, kinds:[task|feature|session|prototype], command, flagClass}]
  for (const root of repoRoots(tx)) {
    const declPath = join(root, "tx-modules.json");
    if (!existsSync(declPath)) continue;
    let decls;
    try { decls = JSON.parse(readFileSync(declPath, "utf8")); }
    catch (e) { tx.flags.push({ class: "warning", kind: "tx-modules-parse", detail: `${root}: ${e.message}` }); continue; }
    for (const d of decls) {
      if (!d.name || !d.command) { tx.flags.push({ class: "warning", kind: "tx-modules-invalid", detail: `${root}: ${JSON.stringify(d).slice(0,120)}` }); continue; }
      if (d.kinds && !d.kinds.includes(tx.kind)) continue;
      const r = spawnSync("bash", ["-c", d.command], { cwd: root, encoding: "utf8" });
      const ok = r.status === 0;
      tx.closeResults.push({ module: `property:${d.name}`, repo: root, result: ok ? "ok" : "failed", exit: r.status, tail: ((r.stdout||"")+(r.stderr||"")).slice(-300) });
      if (!ok && (d.flagClass || "warning") === "error") { save(tx); throw new Error(`close refused: property:${d.name} exit ${r.status}`); }
      if (!ok) tx.flags.push({ class: d.flagClass || "warning", kind: "property-close-module", detail: d.name });
    }
  }
  tx.state = "closed"; tx.closed = now();
  return save(tx);
}

export function abort(txId, reason = "") {
  const tx = load(txId);
  tx.state = "aborted"; tx.closed = now(); tx.abortReason = reason;
  return save(tx);
}

// casu-shell: agent-native repl. stdin lines are JSON action records
// {command, provenance, cwd?} or {turn:{ask,decision,action}}; each line
// returns one JSON record. capture is physical: inside = recorded.
export async function shell(txId, input = process.stdin, output = process.stdout) {
  load(txId);
  let buf = "";
  for await (const chunk of input) {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const rec = JSON.parse(line);
        const result = rec.turn ? { turn: turn(txId, rec.turn).turns.length } : doAction(txId, rec);
        output.write(JSON.stringify({ ok: true, result }) + "\n");
      } catch (e) {
        output.write(JSON.stringify({ ok: false, error: String(e.message || e) }) + "\n");
      }
    }
  }
}

// bypass doctor: estate changes without a tx record, informational only.
// dirty git repos (given roots) whose root appears in no tx footprint.
export function bypassDebt({ roots = [], store = STORE } = {}) {
  const covered = new Set();
  try {
    for (const f of readdirSync(store).filter((x) => x.endsWith(".json"))) {
      try {
        const tx = JSON.parse(readFileSync(join(store, f), "utf8"));
        for (const root of Object.keys(tx.footprint || {})) covered.add(resolve(root));
        for (const a of tx.actions || []) if (a.repo) covered.add(resolve(a.repo));
      } catch {}
    }
  } catch {}
  const bypassed = [];
  for (const root of [...new Set(roots.filter(Boolean).map((r) => resolve(r)))]) {
    if (covered.has(root) || !existsSync(join(root, ".git"))) continue;
    const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout.trim();
    if (dirty) bypassed.push({ root, dirty: dirty.split("\n").length });
  }
  return { bypassed, flags: bypassed.length ? [{ kind: "tx-bypass-dirty-repo",
    flagClass: "informational", count: bypassed.length,
    detail: `dirty repos with no tx record: ${bypassed.map((b) => b.root).join(", ")}` }] : [] };
}
