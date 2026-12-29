// tx lifecycle slice1 (spec tx-lifecycle): three registries, dispatch
// adapters, namespaces. hooks/conditions silent; actions may surface.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { orientReceiptDone } from "./orient-receipt.js";

const hook = (id, sync) => ({ id, namespace: "core", kind: "hook", sync, budgetMs: 50 });
export const HOOKS = Object.fromEntries([
  "tx.open","tx.turn","tx.action","tx.close-requested","tx.sealed",
  "tx.abort","tx.stale","exec.pre","exec.post",
].map((id) => [id, hook(id, id === "exec.pre")]));

// command classes: declaration data for transition bindings. the
// transition table is a generated view of exec.pre bindings over
// these classes (transitionTableView), never hand-maintained.
export const COMMAND_CLASSES = {
  "read":     { state_changing:false, doc:"kb/conventions-process.md" },
  "write":    { state_changing:true,  doc:"kb/conventions-process.md" },
  "git-push": { state_changing:true,  doc:"kb/conventions-git-ssh.md", requiresTx:true },
  "ssh":      { state_changing:true,  doc:"kb/conventions-git-ssh.md", requiresTx:true },
  "deploy":   { state_changing:true,  doc:"kb/conventions-deploy.md", requiresTx:true },
  "dns":      { state_changing:true,  doc:"kb/dns.md", requiresTx:true },
  "rm":       { state_changing:true,  doc:"kb/conventions-process.md", requiresTx:true, destructive:true },
};


// ---- context handles + condition helpers (spec: handles, params) ----
export function fileHandle(path, cwd) {
  const abs = isAbsolute(path) ? path : resolve(cwd || process.cwd(), path);
  let st = null; try { st = statSync(abs); } catch {}
  const read = () => { try { return readFileSync(abs, "utf8"); } catch { return null; } };
  return { kind: "file", path: abs, exists: !!st, size: st?.size ?? null,
    mtime: st ? st.mtime.toISOString() : null,
    get sha256() { const t = read(); return t === null ? null :
      createHash("sha256").update(t).digest("hex"); }, read };
}
export const eventHandle = ({ kind, file = null, actor = "agent", command = null, exit = null, cwd } = {}) =>
  ({ kind, file: file ? (typeof file === "string" ? fileHandle(file, cwd) : file) : null,
     actor, at: new Date().toISOString(), command, exit });
const globMatch = (glob, path) => new RegExp("^" + glob.split("**").map((part) =>
  part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]"))
  .join(".*") + "$").test(path);
const pathOk = (params, path) => !params?.path && !params?.glob ? true :
  path != null && (params.glob ? globMatch(params.glob, path) :
    path === params.path || path.endsWith("/" + params.path.replace(/^\.\//, "")));
const eventsOf = (c) => [...(c.event ? [c.event] : []), ...(c.events || [])];
const fileEvent = (kind) => (c, params = {}) => eventsOf(c).some((e) =>
  e.kind === kind && pathOk(params, e.file?.path ?? e.path));
const contentOf = (c, params = {}) => {
  const h = params.path ? fileHandle(params.path, c.cwd) :
    eventsOf(c).find((e) => e.file)?.file;
  return h?.read ? h.read() : null;
};
export function compare(value, params = {}) {
  if (params.min !== undefined || params.max !== undefined)
    return (params.min === undefined || value >= params.min) &&
           (params.max === undefined || value <= params.max);
  const v = params.value ?? params.ms ?? params.count;
  if (v === undefined) return null;
  const ops = { ">": value > v, ">=": value >= v, "<": value < v, "<=": value <= v,
    "==": value === v, "=": value === v, "!=": value !== v };
  return ops[params.op || ">="] ?? null;
}
const instant = (v) => typeof v === "number" ? v : Date.parse(v);
const declaredCtx = (c, reads = []) => Object.freeze(Object.fromEntries(
  reads.map((k) => [k, c[k]])));
export function evalJavascript(source, ctx) {
  const fn = /^(async\s*)?(function|\()/.test(source.trim())
    ? new Function("ctx", "process", "require", "globalThis",
        `"use strict"; return (${source})(ctx);`)
    : new Function("ctx", "process", "require", "globalThis",
        `"use strict"; ${source}`);
  return fn(ctx, undefined, undefined, undefined);
}
export const hashSource = (source) =>
  createHash("sha256").update(source || "").digest("hex");

const git = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8" });
export const gitApplicable = (c) => !!c.cwd &&
  git(c.cwd, ["rev-parse", "--show-toplevel"]).status === 0;
export const CONDITIONS = {
  "git.clean": { id:"git.clean", applicable:gitApplicable, namespace:"core", cost:"shell-cheap", reads:["cwd"],
    test:(c)=> c.cwd && git(c.cwd,["status","--porcelain"]).stdout.trim()==="" },
  "git.pushed": { id:"git.pushed", applicable:gitApplicable, namespace:"core", cost:"shell-cheap", reads:["cwd","exit"],
    test:(c)=>{ if(c.exit!==undefined && c.exit!==0) return false; if(!c.cwd) return false;
      const up=git(c.cwd,["rev-parse","--abbrev-ref","--symbolic-full-name","@{u}"]);
      if(up.status!==0) return false;
      const ahead=git(c.cwd,["rev-list","--count","@{u}..HEAD"]);
      return ahead.status===0 && ahead.stdout.trim()==="0"; } },
  "tests.green": { id:"tests.green", namespace:"core", cost:"daemon-async", reads:["testsGreen","tx","testCommand","cwd"],
    test:(c)=>{ if(c.testsGreen===true) return true;
      const cmd=c.testCommand||c.tx?.testCommand;
      if(cmd){ const r=spawnSync("bash",["-c",cmd],{cwd:c.cwd||c.tx?.path||process.cwd(),
        encoding:"utf8",timeout:120000}); return r.status===0; }
      return (c.tx?.actions||[]).some(a=>/test/.test(a.command)&&a.exit===0); } },
  "endpoint.token": { id:"endpoint.token", namespace:"core", cost:"daemon-async",
    reads:["endpoint","tx"],
    test:(c)=>{ const e=c.endpoint||c.tx?.endpoint; if(!e?.url||!e?.token) return false;
      const r=spawnSync("curl",["-fsS","--max-time","5",e.url],{encoding:"utf8",timeout:8000});
      return r.status===0 && (r.stdout||"").includes(e.token); } },
  "oz.eyeball": { id:"oz.eyeball", namespace:"core", cost:"shell-cheap", reads:["eyeball","tx"],
    test:(c)=> c.eyeball===true || !!c.tx?.eyeball?.at ||
      (c.tx?.flags||[]).some((f)=>f.kind==="oz-eyeball") ||
      (c.tx?.turns||[]).some((t)=>/eyeball|looks good|ship it/i.test(t.decision||"")) },
  // receipt scoped to session/agent instance (orient-receipt.js),
  // never the day: fresh subagent/shell starts unoriented.
  "orient.receipt": { id:"orient.receipt", namespace:"core", cost:"shell-cheap", reads:["orientReceipt","sessionId","session"],
    test:(c)=> typeof c.orientReceipt==="boolean" ? c.orientReceipt :
      orientReceiptDone(c) },
  "doctor.ok": { id:"doctor.ok", namespace:"core", cost:"shell-cheap", reads:["doctor"],
    test:(c)=> (c.doctor||"ok")==="ok" },
  "doctor.red": { id:"doctor.red", namespace:"doctor", cost:"shell-cheap", reads:["doctor"],
    test:(c)=> c.doctor==="red" },
  "tx.open": { id:"tx.open", namespace:"tx", cost:"shell-cheap", reads:["txState","tx"],
    test:(c)=> c.txState==="open" || c.tx?.state==="open" },
  "command.class": { id:"command.class", namespace:"command", cost:"shell-cheap",
    reads:["class"], params:["name","names"],
    test:(c,p={})=> p.names ? p.names.includes(c.class) : c.class===(p.name??p.class) },
  "command.state-changing": { id:"command.state-changing", namespace:"command",
    cost:"shell-cheap", reads:["class","stateChanging"],
    test:(c)=> typeof c.stateChanging==="boolean" ? c.stateChanging :
      !!COMMAND_CLASSES[c.class]?.state_changing },
  "command.destructive": { id:"command.destructive", namespace:"command",
    cost:"shell-cheap", reads:["class"],
    test:(c)=> !!COMMAND_CLASSES[c.class]?.destructive },
};

Object.assign(CONDITIONS, {
  "file.created": { id:"file.created", namespace:"file", cost:"shell-cheap",
    reads:["event","events"], params:["path","glob"], test:fileEvent("file.created") },
  "file.modified": { id:"file.modified", namespace:"file", cost:"shell-cheap",
    reads:["event","events"], params:["path","glob"], test:fileEvent("file.modified") },
  "file.deleted": { id:"file.deleted", namespace:"file", cost:"shell-cheap",
    reads:["event","events"], params:["path","glob"], test:fileEvent("file.deleted") },
  "file.exists": { id:"file.exists", namespace:"file", cost:"shell-cheap",
    reads:["cwd","event"], params:["path"],
    test:(c,p={})=> p.path ? fileHandle(p.path,c.cwd).exists :
      eventsOf(c).some((e)=>e.file?.exists) },
  "file.contains": { id:"file.contains", namespace:"file", cost:"shell-cheap",
    reads:["cwd","event"], params:["path","text"],
    test:(c,p={})=>{ const t=contentOf(c,p); return t!==null && t.includes(p.text??p.contains??""); } },
  "file.matches": { id:"file.matches", namespace:"file", cost:"shell-cheap",
    reads:["cwd","event"], params:["path","pattern","target"],
    test:(c,p={})=>{ const re=new RegExp(p.pattern??p.regex??"");
      if(p.target==="path") return eventsOf(c).some((e)=>re.test(e.file?.path||"")) ||
        (p.path ? re.test(p.path) : false);
      const t=contentOf(c,p); return t!==null && re.test(t); } },
  "git.branch": { id:"git.branch", applicable:gitApplicable, namespace:"git", cost:"shell-cheap",
    reads:["cwd"], params:["name","pattern"],
    test:(c,p={})=>{ if(!c.cwd) return false;
      const b=git(c.cwd,["branch","--show-current"]).stdout.trim();
      return p.pattern ? new RegExp(p.pattern).test(b) : b===(p.name??p.branch); } },
  "git.dirty-count": { id:"git.dirty-count", applicable:gitApplicable, namespace:"git", cost:"shell-cheap",
    reads:["cwd"], params:["op","value","min","max"], comparison:true,
    test:(c,p={})=>{ if(!c.cwd) return false;
      const n=git(c.cwd,["status","--porcelain"]).stdout.split("\n").filter(Boolean).length;
      return compare(n,p) ?? n>0; } },
  "time.after": { id:"time.after", namespace:"time", cost:"shell-cheap",
    reads:["now"], params:["at"],
    test:(c,p={})=> (c.now??Date.now()) > instant(p.at??p.time) },
  "time.before": { id:"time.before", namespace:"time", cost:"shell-cheap",
    reads:["now"], params:["at"],
    test:(c,p={})=> (c.now??Date.now()) < instant(p.at??p.time) },
  "tx.age": { id:"tx.age", namespace:"tx", cost:"shell-cheap",
    reads:["tx","now"], params:["op","value","min","max"], comparison:true,
    test:(c,p={})=>{ if(!c.tx?.opened) return false;
      return compare((c.now??Date.now())-Date.parse(c.tx.opened),p) ?? false; } },
  "tx.actions-count": { id:"tx.actions-count", namespace:"tx", cost:"shell-cheap",
    reads:["tx"], params:["op","value","min","max"], comparison:true,
    test:(c,p={})=> compare(c.tx?.actions?.length||0,p) ?? false },
  "condition.javascript": { id:"condition.javascript", namespace:"core",
    cost:"shell-cheap", reads:[], params:["source","reads"], fallback:true,
    test:(c,p={})=> !!evalJavascript(p.source||"return false",
      declaredCtx(c,p.reads||[])) },
});
CONDITIONS["orient.not-received"] = { id:"orient.not-received", namespace:"orient",
  cost:"shell-cheap", reads:["orientReceipt"],
  test:(c)=> !CONDITIONS["orient.receipt"].test(c) };
CONDITIONS["test.green"] = { ...CONDITIONS["tests.green"], id:"test.green", namespace:"test" };

// realistic hook points per condition: a predicate can be declared at
// any hook, but only makes sense where its context exists (file events
// only exist post-exec; orient receipt only gates pre-exec/open).
// binding validation errors on nonsensical hook×condition unless the
// binding declares allowUnrealisticHooks, which downgrades to a warning
// carried on the binding and in resolveBindings/fire output.
const ALL_HOOKS = Object.keys(HOOKS);
export const APPLICABLE_HOOKS = {
  "git.clean": ["tx.open","tx.turn","exec.pre","exec.post","tx.close-requested"],
  "git.pushed": ["exec.post","tx.close-requested"],
  "tests.green": ["tx.turn","exec.post","tx.close-requested"],
  "test.green": ["tx.turn","exec.post","tx.close-requested"],
  "endpoint.token": ["tx.turn","exec.post","tx.close-requested","tx.sealed"],
  "oz.eyeball": ["tx.turn","tx.close-requested","tx.sealed"],
  "orient.receipt": ["tx.open","exec.pre","tx.close-requested"],
  "orient.not-received": ["tx.open","exec.pre"],
  "doctor.ok": ["tx.open","exec.pre","tx.close-requested"],
  "doctor.red": ["tx.open","exec.pre","tx.close-requested"],
  "tx.open": ["exec.pre","tx.turn","tx.close-requested"],
  "command.class": ["exec.pre","exec.post"],
  "command.state-changing": ["exec.pre","exec.post"],
  "command.destructive": ["exec.pre","exec.post"],
  "file.created": ["exec.post","tx.action"],
  "file.modified": ["exec.post","tx.action"],
  "file.deleted": ["exec.post","tx.action"],
  "file.exists": ["tx.open","tx.turn","exec.pre","exec.post","tx.close-requested"],
  "file.contains": ["tx.turn","exec.pre","exec.post","tx.close-requested"],
  "file.matches": ["tx.turn","exec.pre","exec.post","tx.close-requested"],
  "git.branch": ["tx.open","tx.turn","exec.pre","exec.post","tx.close-requested"],
  "git.dirty-count": ["tx.open","tx.turn","exec.pre","exec.post","tx.close-requested"],
  "time.after": ALL_HOOKS,
  "time.before": ALL_HOOKS,
  "tx.age": ["tx.turn","tx.stale","tx.close-requested"],
  "tx.actions-count": ["tx.turn","exec.post","tx.stale","tx.close-requested"],
  "condition.javascript": ALL_HOOKS,
};
for (const [id, hooks] of Object.entries(APPLICABLE_HOOKS)) {
  if (!CONDITIONS[id]) throw new Error(`applicableHooks for unknown condition ${id}`);
  for (const h of hooks) if (!HOOKS[h])
    throw new Error(`applicableHooks ${id}: unknown hook ${h}`);
  CONDITIONS[id].applicableHooks = hooks;
}
for (const c of Object.values(CONDITIONS))
  if (!c.applicableHooks) throw new Error(`condition ${c.id} missing applicableHooks`);

export const ACTIONS = {
  "surface-conventions": { id:"surface-conventions", namespace:"core", cost:"shell-cheap", surfaces:true,
    run:(c)=>({ surfaced:`conventions:${(c.tx?.taskTypes||[]).join(",")||"direction"}` }) },
  "record": { id:"record", namespace:"core", cost:"shell-cheap", surfaces:false,
    run:(c)=>({ recorded:true, hook:c.hook||null }) },
  "refuse": { id:"refuse", namespace:"core", cost:"shell-cheap", surfaces:true,
    run:(c)=>({ refused:true, decision:"deny", allow:false,
      reason:c.reason||"invalid transition", remedy:c.remedy||null,
      doc:c.doc||"kb/conventions-process.md" }) },
  "seal-summary": { id:"seal-summary", namespace:"core", cost:"daemon-async", surfaces:true,
    run:(c)=>({ summary:{ tx:c.tx?.id||null, actions:c.tx?.actions?.length||0,
      turns:c.tx?.turns?.length||0, dischargedBy:c.command||null } }) },
};
// daemon-async job queue: post-seal actions enqueue, `casu lifecycle
// jobs run` drains. never blocks seal, never refuses.
export const JOBS_PATH = () => process.env.CASU_LIFECYCLE_JOBS ||
  join(import.meta.dirname, "..", "snapshots", "lifecycle-jobs.jsonl");
export function enqueueJob(kind, ctx = {}) {
  const job = { id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind, tx: ctx.tx?.id || null, hook: ctx.hook || null, state: "queued",
    at: new Date().toISOString() };
  mkdirSync(dirname(JOBS_PATH()), { recursive: true });
  appendFileSync(JOBS_PATH(), JSON.stringify(job) + "\n");
  return job;
}
export function listJobs() {
  if (!existsSync(JOBS_PATH())) return [];
  const byId = new Map();
  for (const line of readFileSync(JOBS_PATH(), "utf8").split("\n").filter(Boolean)) {
    try { const j = JSON.parse(line); byId.set(j.id, j); } catch {}
  }
  return [...byId.values()];
}
const JOB_RUNNERS = {
  "rag-reindex": () => { const r = spawnSync(process.execPath,
      [join(import.meta.dirname, "casu.js"), "rag", "index", "--no-embed", "--json"],
      { encoding: "utf8", timeout: 300000 });
    return { ok: r.status === 0, tail: (r.stdout || r.stderr || "").slice(-300) }; },
  "kb-gap": (job, txs) => { const tx = txs.find((t) => t.id === job.tx);
    const text = JSON.stringify(tx?.turns || []) + JSON.stringify(tx?.actions?.map((a) => a.command) || []);
    return { ok: true, gap: !/kb\/|\.md\b/.test(text),
      detail: /kb\/|\.md\b/.test(text) ? "kb/spec touched" : "no kb/spec touch in tx record" }; },
  "friction-review": async () => { const m = await import("./friction.js");
    return { ok: true, ...m.frictionSummary() }; },
};
export async function runJobs({ txs = [], runners = JOB_RUNNERS } = {}) {
  const done = [];
  for (const job of listJobs().filter((j) => j.state === "queued")) {
    let result;
    try { result = await runners[job.kind](job, txs); }
    catch (e) { result = { ok: false, error: String(e.message || e) }; }
    const rec = { ...job, state: result.ok ? "done" : "failed", result,
      finishedAt: new Date().toISOString() };
    appendFileSync(JOBS_PATH(), JSON.stringify(rec) + "\n"); done.push(rec);
  }
  return done;
}
for (const kind of ["rag-reindex", "kb-gap", "friction-review"])
  ACTIONS[kind] = { id: kind, namespace: "core", cost: "daemon-async", surfaces: false,
    run: (c) => ({ queued: enqueueJob(kind, c).id }) };
ACTIONS["propose-abort"] = { id: "propose-abort", namespace: "core",
  cost: "daemon-async", surfaces: true,
  run: (c) => ({ proposal: staleProposal(c.tx, c.now) }) };

export const EFFECTS = ["record","surface","notify","enqueue","repair"];
Object.assign(ACTIONS, {
  "surface": { id:"surface", namespace:"core", cost:"shell-cheap", surfaces:true,
    run:(c)=>({ surfaced:c.message||c.surface||"" }) },
  "seal": { id:"seal", namespace:"core", cost:"daemon-async", surfaces:true,
    run:(c)=>ACTIONS["seal-summary"].run(c) },
  "reindex": { id:"reindex", namespace:"core", cost:"daemon-async", surfaces:false,
    run:(c)=>({ queued: enqueueJob("rag-reindex", c).id }) },
  "notify": { id:"notify", namespace:"core", cost:"daemon-async", surfaces:true,
    run:(c)=>({ notified:true, message:c.message||c.notify||"",
      hook:c.hook||null, event:c.event?.kind||null }) },
  "repair": { id:"repair", namespace:"core", cost:"daemon-async", surfaces:true,
    repair:true,
    run:(c)=> c.verifiedDefect && !c.destructive && !c.external
      ? { repaired:true, detail:c.detail||c.repair?.detail||null }
      : { repaired:false, reason:"repair requires verified defect, never destructive/external" } },
  "inject-stdout": { id:"inject-stdout", namespace:"core", cost:"shell-cheap",
    surfaces:true,
    run:(c)=>({ injectStdout: c.message ||
      "casu-shell: to orient yourself to what you need to do, run: casu orient",
      mode:"stdout-inject" }) },
  "action.javascript": { id:"action.javascript", namespace:"core",
    cost:"shell-cheap", surfaces:true, fallback:true,
    run:(c)=>{ const spec=c.actionSpec||{};
      const result=evalJavascript(spec.source||"return {}",
        declaredCtx(c,spec.reads||[])) || {};
      const undeclared=Object.keys(result).filter((k)=>!EFFECTS.includes(k) ||
        !(spec.effects||[]).includes(k));
      if(undeclared.length) return { failed:true,
        error:`undeclared effect: ${undeclared.join(",")}`, effects:spec.effects||[] };
      if(result.repair && !result.repair.verifiedDefect)
        return { failed:true, error:"repair effect requires verifiedDefect" };
      return { effects:result, surfaced:result.surface||undefined,
        sourceHash:hashSource(spec.source) }; } },
});

// git.auto-commit: close-requested action. adds tracked (exec.post
// touched) + pending files in repo scope, commits title/summary.
// scope: tx.path subtree when inside repo; files dirty at open are
// excluded unless touched (shared-tree lanes are not swept).
export function gitAutoCommit(c = {}) {
  const tx = c.tx || {};
  const roots = [...new Set([...Object.keys(tx.footprint || {}),
    tx.path, c.cwd,
    ...(tx.touchedFiles || []).map((f) => dirname(resolve(f)))]
    .filter(Boolean).map((r) => resolve(r)))];
  const repos = [];
  for (const start of roots) {
    const top = git(start, ["rev-parse", "--show-toplevel"]);
    if (top.status !== 0) continue;
    const root = top.stdout.trim();
    if (repos.some((r) => r.repo === root)) continue;
    const scopePath = tx.path && resolve(tx.path).startsWith(root + "/")
      ? relative(root, resolve(tx.path)) : "";
    const dirtyAtOpen = new Set((tx.footprint?.[root]?.dirtyAtOpen || [])
      .map((l) => l.slice(3).split(" -> ").at(-1)));
    const touched = new Set((tx.touchedFiles || [])
      .map((f) => isAbsolute(f) ? relative(root, f) : f)
      .filter((f) => !f.startsWith("..")));
    const pending = git(root, ["status", "--porcelain"]).stdout
      .split("\n").filter(Boolean)
      .map((l) => l.slice(3).split(" -> ").at(-1).replace(/^"|"$/g, ""));
    const files = pending.filter((f) =>
      (!scopePath || f === scopePath || f.startsWith(scopePath + "/")) &&
      (touched.has(f) || !dirtyAtOpen.has(f)));
    if (!files.length) { repos.push({ repo: root, result: "clean",
      clean: pending.length === 0, pending }); continue; }
    const add = git(root, ["add", "--", ...files]);
    if (add.status !== 0) { repos.push({ repo: root, result: "failed",
      detail: (add.stderr || "").slice(0, 300), files }); continue; }
    const staged = git(root, ["diff", "--cached", "--name-only"]).stdout
      .split("\n").filter(Boolean);
    if (!staged.length) { repos.push({ repo: root, result: "clean",
      clean: git(root, ["status", "--porcelain"]).stdout.trim() === "" }); continue; }
    const subject = c.message || tx.title || "tx auto-commit";
    const body = [tx.id ? `tx: ${tx.id}` : null,
      ...(tx.turns || []).map((t) => t.decision).filter(Boolean).slice(-3),
      `files: ${staged.join(", ")}`].filter(Boolean).join("\n");
    const commit = git(root, ["commit", "-m", subject, "-m", body]);
    if (commit.status !== 0) { repos.push({ repo: root, result: "failed",
      detail: (commit.stderr || commit.stdout || "").slice(0, 300), files: staged }); continue; }
    repos.push({ repo: root, result: "committed", files: staged,
      head: git(root, ["rev-parse", "--short", "HEAD"]).stdout.trim(),
      clean: git(root, ["status", "--porcelain"]).stdout.trim() === "" });
  }
  return { autoCommit: repos,
    committed: repos.filter((r) => r.result === "committed"),
    clean: repos.every((r) => r.clean !== false) };
}
ACTIONS["git.auto-commit"] = { id: "git.auto-commit", namespace: "git",
  cost: "daemon-async", surfaces: true, run: (c) => gitAutoCommit(c) };

ACTIONS["allow"] = { id:"allow", namespace:"core", cost:"shell-cheap", surfaces:false,
  run:()=>({ allowed:true, decision:"allow", allow:true }) };
// action.noop: deliberate cancellation. does nothing itself; when its
// condition matches it cancels whatever is happening in hook context:
// remaining bindings at this hook do not fire, and at exec.pre the
// pending command is cancelled (exit 126, decision "cancel", distinct
// from refuse/deny: no invalid transition, no remedy owed).
ACTIONS["action.noop"] = { id:"action.noop", namespace:"action",
  cost:"shell-cheap", surfaces:false, cancels:true,
  run:(c)=>({ noop:true, cancel:true, cancelled:true, decision:"cancel",
    allow:false, hook:c.hook||null,
    reason:c.reason||"cancelled by action.noop binding" }) };
ACTIONS["noop"] = { ...ACTIONS["action.noop"], id:"noop" };
const B=(id,hookId,conditions,action,extra={})=>({id,hook:hookId,conditions,action,...extra});
// transition bindings: the enumerated state machine as lifecycle
// bindings. exec.pre × conditions × refuse/allow per command class.
// read always allows; write refuses only on doctor.red (unknown is
// valid); tx-requiring classes refuse unless doctor.ok ∧ tx.open.
// orient.receipt + destructive verify are the global bindings above
// in GLOBAL_BINDINGS order. transitionTableView() generates the
// table by evaluating these; equivalence with the old hand table is
// tested over every class × doctor × tx combination.
export const TRANSITION_BINDINGS = Object.entries(COMMAND_CLASSES).map(([cls, meta]) => {
  if (!meta.state_changing)
    return B(`transition.${cls}`,"exec.pre",
      [{id:"command.class",params:{name:cls}}],"allow",
      {whenClass:cls,doc:meta.doc});
  if (!meta.requiresTx)
    return B(`transition.${cls}`,"exec.pre",
      [{all:[{id:"command.class",params:{name:cls}},"doctor.red"]}],"refuse",
      {whenClass:cls,doc:meta.doc,nonLoosenable:true,
       reason:`invalid transition: class=${cls} doctor=red`,
       remedy:"fix or acknowledge doctor red kinds (casu errors list), then retry"});
  return B(`transition.${cls}`,"exec.pre",
    [{all:[{id:"command.class",params:{name:cls}},
      {not:{all:["doctor.ok","tx.open"]}}]}],"refuse",
    {whenClass:cls,doc:meta.doc,nonLoosenable:true,
     reason:`invalid transition: class=${cls} requires doctor=ok and tx=open`,
     remedy:"open a transaction (casu tx open) or fix doctor state, then retry"});
});
export const GLOBAL_BINDINGS=[
  B("global.orient-receipt","exec.pre",[{id:"orient.receipt",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.stateChanging,
     reason:"orient receipt required before state-changing command (this session has not run casu orient)",
     remedy:"run casu orient in this session, then retry the command",doc:"kb/conventions-process.md"}),
  B("global.doctor-ok","exec.pre",[{id:"doctor.ok",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.stateChanging&&c.doctor==="red",
     reason:"doctor red: state-changing command refused",
     remedy:"run casu errors list; fix or acknowledge the red kinds, then retry",
     doc:"kb/conventions-process.md"}),
  B("global.destructive-verify","exec.pre",[{id:"doctor.ok",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.class==="rm",
     reason:"destructive verify-first: doctor not ok, rm refused",
     remedy:"verify the target and doctor state (casu doctor), then retry",
     doc:"kb/conventions-process.md"}),
  ...TRANSITION_BINDINGS,
  B("global.open-conventions","tx.open",[],"surface-conventions"),
  // canonical example (spec tx-lifecycle): orient injection is a binding,
  // not shell special-casing — exec.pre + orient.not-received + inject-stdout.
  B("global.orient-inject","exec.pre",["orient.not-received"],"inject-stdout",
    {when:(c)=>!c.trivial}),
  // conventions surfacing, same pattern: state-changing exec.pre surfaces gates.
  B("global.conventions-surface","exec.pre",[],"surface-conventions",
    {when:(c)=>c.stateChanging}),
  B("global.exec-record","exec.post",[],"record"),
  B("global.sealed-rag","tx.sealed",[],"rag-reindex"),
  B("global.sealed-kb-gap","tx.sealed",[],"kb-gap"),
  B("global.sealed-friction","tx.sealed",[],"friction-review"),
  B("global.stale-propose","tx.stale",[],"propose-abort"),
];
export const TX_TYPES={
  feature:{ id:"feature", defaults:{conditions:["tests.green"]}, bindings:[
    B("feature.push-discharges","exec.post",["git.pushed"],"seal-summary",
      {when:(c)=>c.class==="git-push"||/\bgit\b.*\bpush\b/.test(c.command||"")}),
    B("feature.close-auto-commit","tx.close-requested",[],"git.auto-commit"),
    B("feature.close-clean","tx.close-requested",["git.clean"],"record"),
    B("feature.close-tests","tx.close-requested",["tests.green"],"record")]},
  deploy:{ id:"deploy", defaults:{conditions:["doctor.ok","orient.receipt"]}, bindings:[
    B("deploy.preflight","exec.pre",["doctor.ok","orient.receipt"],"record",
      {when:(c)=>c.class==="deploy"})]},
  destructive:{ id:"destructive", defaults:{conditions:["doctor.ok"]}, bindings:[
    B("destructive.verify","exec.pre",[{id:"doctor.ok",negate:true}],"refuse",
      {nonLoosenable:true,when:(c)=>c.class==="rm",
       reason:"destructive verify-first: doctor not ok, rm refused",
       remedy:"verify the target and doctor state (casu doctor), then retry",
       doc:"kb/conventions-process.md"})]},
};

// overlay instance > property > global. loosening {remove:id} visible;
// non-loosenable removal refused loud.
export function resolveBindings({type=null,property=[],instance=[]}={}){
  const layers=[["global",GLOBAL_BINDINGS],
    ...(type?[["type:"+type,TX_TYPES[type]?.bindings||(()=>{throw new Error(`unknown tx type ${type}`)})()]]:[]),
    ["property",property],["instance",instance]];
  const byId=new Map(), loosened=[], warnings=[];
  for(const [layer,bindings] of layers) for(const b of bindings){
    if(b.remove){
      const target=byId.get(b.remove);
      if(target?.nonLoosenable) throw new Error(`loosening refused: ${b.remove} non-loosenable`);
      if(target){ byId.delete(b.remove); loosened.push({id:b.remove,layer}); }
      continue;
    }
    validateBinding(b);
    for(const w of b.warnings||[]) warnings.push({binding:b.id,layer,...w});
    byId.set(b.id,{...b,layer});
  }
  return {bindings:[...byId.values()],loosened,warnings};
}
export function validateCondition(node,hook=null,warnings=null,allowUnrealistic=false){
  if(Array.isArray(node)) { node.forEach((n)=>validateCondition(n,hook,warnings,allowUnrealistic)); return node; }
  if(node.all) { node.all.forEach((n)=>validateCondition(n,hook,warnings,allowUnrealistic)); return node; }
  if(node.any) { node.any.forEach((n)=>validateCondition(n,hook,warnings,allowUnrealistic)); return node; }
  if(node.not) { validateCondition(node.not,hook,warnings,allowUnrealistic); return node; }
  const id=typeof node==="string"?node:node.id;
  if(!CONDITIONS[id]) throw new Error(`unknown condition ${id}`);
  const params=(typeof node==="object"&&node.params)||{};
  if(CONDITIONS[id].comparison && compare(0,params)===null)
    throw new Error(`condition ${id} requires declared bound {op,value}|{min,max}`);
  if(id==="condition.javascript" && !params.source)
    throw new Error("condition.javascript requires params.source + params.reads");
  const realistic=CONDITIONS[id].applicableHooks||ALL_HOOKS;
  if(hook && !realistic.includes(hook)){
    const msg=`nonsensical hook×condition: ${id} at ${hook} `+
      `(realistic hooks: ${realistic.join(", ")})`;
    if(!allowUnrealistic) throw new Error(msg+
      "; declare allowUnrealisticHooks:true to downgrade to warning");
    warnings?.push({kind:"unrealistic-hook",condition:id,hook,
      applicableHooks:realistic,message:msg});
  }
  return node;
}
export function evalCondition(node,ctx){
  if(Array.isArray(node)){ const kids=node.map((n)=>evalCondition(n,ctx));
    return {op:"all",verdict:kids.every((k)=>k.verdict),children:kids}; }
  if(node.all){ const kids=node.all.map((n)=>evalCondition(n,ctx));
    return {op:"all",verdict:kids.every((k)=>k.verdict),children:kids}; }
  if(node.any){ const kids=node.any.map((n)=>evalCondition(n,ctx));
    return {op:"any",verdict:kids.some((k)=>k.verdict),children:kids}; }
  if(node.not){ const kid=evalCondition(node.not,ctx);
    return {op:"not",verdict:!kid.verdict,children:[kid]}; }
  const id=typeof node==="string"?node:node.id;
  const params=(typeof node==="object"&&node.params)||{};
  // dynamic applicability: evaluated fresh at every firing, never
  // bound at tx open. git.* inapplicable until a repo exists in
  // context; `git init` mid-session activates them with no rebinding.
  const applicable = CONDITIONS[id].applicable
    ? !!CONDITIONS[id].applicable(ctx,params) : true;
  const raw=applicable && !!CONDITIONS[id].test(ctx,params);
  const verdict=(typeof node==="object"&&node.negate)?!raw:raw;
  return {id,params,applicable,verdict,...(CONDITIONS[id].fallback
    ?{promotionDebt:true,sourceHash:hashSource(params.source)}:{})};
}
const actionId=(a)=>typeof a==="string"?a:a.id;
export function validateBinding(b){
  if(!HOOKS[b.hook]) throw new Error(`unknown hook ${b.hook}`);
  if(!ACTIONS[actionId(b.action)]) throw new Error(`unknown action ${actionId(b.action)}`);
  if(typeof b.action==="object"){
    if(b.action.id!=="action.javascript")
      throw new Error("inline action object only for action.javascript");
    if(!b.action.source) throw new Error("action.javascript requires source");
    if(!Array.isArray(b.action.reads)) throw new Error("action.javascript requires declared reads[]");
    const bad=(b.action.effects||[]).filter((e)=>!EFFECTS.includes(e));
    if(bad.length) throw new Error(`undeclared effect vocabulary: ${bad.join(",")} (destructive/external require named adapter)`);
    if(!(b.action.effects||[]).length) throw new Error("action.javascript requires declared effects[]");
  }
  const warnings=[];
  validateCondition(b.conditions||[],b.hook,warnings,!!b.allowUnrealisticHooks);
  if(warnings.length) b.warnings=warnings; else delete b.warnings;
  return b;
}
export const fallbackDebt=(bindings=[])=>bindings.flatMap((b)=>{
  const debt=[];
  const walk=(n)=>{ if(Array.isArray(n)) return n.forEach(walk);
    if(n.all) return n.all.forEach(walk); if(n.any) return n.any.forEach(walk);
    if(n.not) return walk(n.not);
    if((typeof n==="object"&&n.id)==="condition.javascript")
      debt.push({binding:b.id,kind:"condition.javascript",
        sourceHash:hashSource(n.params?.source)}); };
  walk(b.conditions||[]);
  if(typeof b.action==="object"&&b.action.id==="action.javascript")
    debt.push({binding:b.id,kind:"action.javascript",
      sourceHash:hashSource(b.action.source),effects:b.action.effects});
  return debt;
});
// exec.pre veto protocol: a shell-cheap action may return
// {decision:"deny"|allow:false|refused:true, reason, remedy, doc}.
// first deny wins, later bindings do not fire, command never runs;
// caller surfaces the structured envelope on stdout, exit 126.
export const isDeny=(outcome)=>!!outcome&&(outcome.refused===true||
  outcome.decision==="deny"||outcome.allow===false||outcome.deny===true);
// silent hooks/conditions; verbose announces. returns firings+decision.
export function fire(hookId,ctx={},opts={}){
  if(!HOOKS[hookId]) throw new Error(`unknown hook ${hookId}`);
  const {bindings,loosened,warnings}=opts.bindings?{bindings:opts.bindings,loosened:[],warnings:[]}:
    resolveBindings({type:opts.type||ctx.tx?.lifecycleType||null,
      property:opts.property||[],instance:opts.instance||[]});
  const firings=[]; let refusal=null, cancellation=null;
  for(const b of bindings.filter(x=>x.hook===hookId)){
    if(b.when && !b.when(ctx)) continue;
    const start=performance.now();
    const verdicts=evalCondition(b.conditions||[],ctx);
    const met=verdicts.verdict;
    const outcome=met?ACTIONS[actionId(b.action)].run({...ctx,hook:hookId,
      condition:verdicts,reason:b.reason,remedy:b.remedy,doc:b.doc,
      actionSpec:typeof b.action==="object"?b.action:null}):null;
    const cancelled=!!outcome?.cancel;
    const denied=!cancelled&&isDeny(outcome);
    const ms=Math.round((performance.now()-start)*100)/100;
    const debt=fallbackDebt([b]);
    const firing={binding:b.id,hook:hookId,conditions:verdicts,action:actionId(b.action),
      ...(debt.length?{promotionDebt:debt}:{}),
      decision:cancelled?"cancel":denied?"deny":"allow",
      outcome:met?(cancelled?"cancelled":denied?"refused":outcome?.failed?"failed":"ran"):"inapplicable",
      result:outcome,ms,budgetMs:HOOKS[hookId].budgetMs,
      overBudget:HOOKS[hookId].sync&&ms>HOOKS[hookId].budgetMs,
      at:new Date().toISOString()};
    firings.push(firing);
    if(opts.verbose) (opts.log||console.error)(
      `casu lifecycle: ${hookId} ${b.id} ${firing.outcome}`);
    if(cancelled){ cancellation={binding:b.id,decision:"cancel",allow:false,
        cancelled:true,reason:outcome.reason||b.reason||"cancelled by action.noop binding"};
      break; }
    if(denied){ refusal={binding:b.id,decision:"deny",allow:false,
        reason:outcome.reason||b.reason||"invalid transition",
        remedy:outcome.remedy||b.remedy||null,
        doc:outcome.doc||b.doc||"kb/conventions-process.md"};
      break; }
  }
  return {hook:hookId,decision:cancellation?"cancel":refusal?"deny":"allow",
    allow:!refusal&&!cancellation,cancelled:!!cancellation,cancellation,
    firings,refusal,veto:refusal,loosened,warnings};
}
// structured envelope a shell surfaces on stdout when exec.pre denies.
export function execPre(ctx={},opts={}){
  const r=fire("exec.pre",ctx,opts);
  return {hook:"exec.pre",decision:r.decision,allow:r.allow,
    exit:r.allow?0:126,command:ctx.command||null,class:ctx.class||null,
    cancelled:r.cancelled,
    ...(r.cancellation?{binding:r.cancellation.binding,
      reason:r.cancellation.reason}:{}),
    ...(r.refusal?{binding:r.refusal.binding,reason:r.refusal.reason,
      remedy:r.refusal.remedy,doc:r.refusal.doc}:{}),
    firings:r.firings,loosened:r.loosened};
}
// generated transition table: evaluate exec.pre bindings (orient
// receipt held true; it is its own binding) over every
// class × doctor × tx combination. this is the only table source;
// transitions.json is generated from it, do not hand-edit.
export function transitionTableView() {
  const transitions = [];
  for (const [cls, meta] of Object.entries(COMMAND_CLASSES))
    for (const doctor of ["ok","unknown","red"])
      for (const tx of ["open","closed"]) {
        const r = fire("exec.pre", { class:cls, doctor, txState:tx,
          stateChanging:meta.state_changing, orientReceipt:true, trivial:true });
        transitions.push({ class:cls, doctor, tx, valid:r.allow,
          binding:r.refusal?.binding || `transition.${cls}` });
      }
  return { version:2, generated:true,
    comment:"generated from exec.pre lifecycle bindings (tx-lifecycle.js TRANSITION_BINDINGS + global orient/doctor/destructive); do not hand-edit. unknown class fails loud.",
    classes:COMMAND_CLASSES, default_valid:false,
    bindings:TRANSITION_BINDINGS.map((b)=>({ id:b.id, hook:b.hook,
      class:b.whenClass, conditions:b.conditions, action:actionId(b.action),
      doc:b.doc,
      requires_doctor: !COMMAND_CLASSES[b.whenClass].state_changing ? "*"
        : COMMAND_CLASSES[b.whenClass].requiresTx ? "ok" : "not-red",
      requires_tx: COMMAND_CLASSES[b.whenClass].requiresTx ? "open" : "*" })),
    transitions };
}
export const registries=()=>({hooks:Object.keys(HOOKS),conditions:Object.keys(CONDITIONS),
  actions:Object.keys(ACTIONS),
  conditionCatalog:Object.values(CONDITIONS).map(({id,namespace,cost,reads,params,comparison,fallback,applicableHooks})=>
    ({id,namespace,cost,reads,params:params||[],comparison:!!comparison,fallback:!!fallback,
      applicableHooks:applicableHooks||[]})),
  actionCatalog:Object.values(ACTIONS).map(({id,namespace,cost,surfaces,repair,fallback,cancels})=>
    ({id,namespace,cost,surfaces:!!surfaces,repair:!!repair,fallback:!!fallback,
      cancels:!!cancels})),
  effects:EFFECTS,types:Object.fromEntries(Object.entries(TX_TYPES)
    .map(([k,v])=>[k,{defaults:v.defaults,bindings:v.bindings.map(b=>b.id)}])),
  globalBindings:GLOBAL_BINDINGS.map(b=>b.id),
  transitionBindings:TRANSITION_BINDINGS.map(b=>b.id),
  transitions:transitionTableView()});

// stale detection: expected lifetime by kind/type, idle from last
// turn/action. proposals only; abort applied explicitly by verb.
export const EXPECTED_LIFETIME_MS = { session: 86400e3, task: 3 * 86400e3,
  feature: 7 * 86400e3, prototype: 7 * 86400e3 };
export function staleProposal(tx, now = Date.now()) {
  if (!tx || tx.state !== "open") return null;
  const expected = EXPECTED_LIFETIME_MS[tx.lifecycleType] ||
    EXPECTED_LIFETIME_MS[tx.kind] || EXPECTED_LIFETIME_MS.task;
  const last = Math.max(Date.parse(tx.opened),
    ...(tx.turns || []).map((t) => Date.parse(t.at) || 0),
    ...(tx.actions || []).map((a) => Date.parse(a.at) || 0));
  const ageMs = now - Date.parse(tx.opened), idleMs = now - last;
  if (idleMs <= expected) return null;
  const empty = !(tx.turns?.length || tx.actions?.length);
  return { tx: tx.id, title: tx.title, kind: tx.kind, type: tx.lifecycleType || null,
    ageDays: Math.round(ageMs / 86400e3 * 10) / 10,
    idleDays: Math.round(idleMs / 86400e3 * 10) / 10,
    expectedDays: expected / 86400e3, empty,
    proposal: empty ? "abort" : "close-or-abort",
    reason: empty ? "no turns/actions past expected lifetime"
      : "idle past expected lifetime with recorded work" };
}
export const staleProposals = (txs, now = Date.now()) =>
  txs.map((tx) => staleProposal(tx, now)).filter(Boolean);

// dogfood latency: aggregate recorded firing ms per hook.
export function latencyStats(txs = []) {
  const byHook = {};
  for (const tx of txs) for (const f of tx.firings || []) {
    if (typeof f.ms !== "number") continue;
    (byHook[f.hook] ||= []).push(f);
  }
  const pct = (xs, p) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))];
  return Object.fromEntries(Object.entries(byHook).map(([hook, fs]) => {
    const xs = fs.map((f) => f.ms).sort((a, b) => a - b);
    return [hook, { n: xs.length, p50Ms: pct(xs, .5), p95Ms: pct(xs, .95),
      maxMs: xs[xs.length - 1], budgetMs: HOOKS[hook]?.budgetMs ?? 50,
      overBudget: fs.filter((f) => f.overBudget).length }];
  }));
}
export function renderLifecycleSection(esc, { txs = [], jobs = listJobs() } = {}) {
  const open = txs.filter((t) => t.state === "open");
  const stale = staleProposals(txs);
  const lat = latencyStats(txs);
  const queued = jobs.filter((j) => j.state === "queued").length;
  return `<p>${open.length} open tx · ${stale.length} stale proposals · ` +
    `${queued} queued lifecycle jobs</p>` +
    stale.slice(0, 20).map((s) => `<div><strong>${esc(s.tx)}</strong> ` +
      `${esc(s.proposal)} · idle ${s.idleDays}d (expected ${s.expectedDays}d) · ${esc(s.title)}</div>`).join("") +
    Object.entries(lat).map(([h, s]) => `<div>${esc(h)} n=${s.n} p50=${s.p50Ms}ms ` +
      `p95=${s.p95Ms}ms max=${s.maxMs}ms budget=${s.budgetMs}ms over=${s.overBudget}</div>`).join("");
}
