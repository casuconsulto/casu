// tx lifecycle slice1 (spec tx-lifecycle): three registries, dispatch
// adapters, namespaces. hooks/conditions silent; actions may surface.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const hook = (id, sync) => ({ id, namespace: "core", kind: "hook", sync, budgetMs: 50 });
export const HOOKS = Object.fromEntries([
  "tx.open","tx.turn","tx.action","tx.close-requested","tx.sealed",
  "tx.abort","tx.stale","exec.pre","exec.post",
].map((id) => [id, hook(id, id === "exec.pre")]));

const git = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8" });
export const CONDITIONS = {
  "git.clean": { id:"git.clean", namespace:"core", cost:"shell-cheap", reads:["cwd"],
    test:(c)=> c.cwd && git(c.cwd,["status","--porcelain"]).stdout.trim()==="" },
  "git.pushed": { id:"git.pushed", namespace:"core", cost:"shell-cheap", reads:["cwd","exit"],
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
  "orient.receipt": { id:"orient.receipt", namespace:"core", cost:"shell-cheap", reads:["orientReceipt"],
    test:(c)=> c.orientReceipt===true || existsSync(join(process.env.HOME||"",
      ".cache/casu-shell/orient-"+new Date().toISOString().slice(0,10))) },
  "doctor.ok": { id:"doctor.ok", namespace:"core", cost:"shell-cheap", reads:["doctor"],
    test:(c)=> (c.doctor||"ok")==="ok" },
};

export const ACTIONS = {
  "surface-conventions": { id:"surface-conventions", namespace:"core", cost:"shell-cheap", surfaces:true,
    run:(c)=>({ surfaced:`conventions:${(c.tx?.taskTypes||[]).join(",")||"direction"}` }) },
  "record": { id:"record", namespace:"core", cost:"shell-cheap", surfaces:false,
    run:(c)=>({ recorded:true, hook:c.hook||null }) },
  "refuse": { id:"refuse", namespace:"core", cost:"shell-cheap", surfaces:true,
    run:(c)=>({ refused:true, reason:c.reason||"invalid transition", doc:c.doc||"kb/conventions-process.md" }) },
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

const B=(id,hookId,conditions,action,extra={})=>({id,hook:hookId,conditions,action,...extra});
export const GLOBAL_BINDINGS=[
  B("global.orient-receipt","exec.pre",[{id:"orient.receipt",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.stateChanging,reason:"orient receipt required: run casu orient"}),
  B("global.doctor-ok","exec.pre",[{id:"doctor.ok",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.stateChanging,reason:"doctor red: state-changing refused"}),
  B("global.open-conventions","tx.open",[],"surface-conventions"),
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
    B("feature.close-tests","tx.close-requested",["tests.green"],"record")]},
  deploy:{ id:"deploy", defaults:{conditions:["doctor.ok","orient.receipt"]}, bindings:[
    B("deploy.preflight","exec.pre",["doctor.ok","orient.receipt"],"record",
      {when:(c)=>c.class==="deploy"})]},
  destructive:{ id:"destructive", defaults:{conditions:["doctor.ok"]}, bindings:[
    B("destructive.verify","exec.pre",[{id:"doctor.ok",negate:true}],"refuse",
      {nonLoosenable:true,when:(c)=>c.class==="rm",reason:"destructive verify-first: doctor not ok"})]},
};

// overlay instance > property > global. loosening {remove:id} visible;
// non-loosenable removal refused loud.
export function resolveBindings({type=null,property=[],instance=[]}={}){
  const layers=[["global",GLOBAL_BINDINGS],
    ...(type?[["type:"+type,TX_TYPES[type]?.bindings||(()=>{throw new Error(`unknown tx type ${type}`)})()]]:[]),
    ["property",property],["instance",instance]];
  const byId=new Map(), loosened=[];
  for(const [layer,bindings] of layers) for(const b of bindings){
    if(b.remove){
      const target=byId.get(b.remove);
      if(target?.nonLoosenable) throw new Error(`loosening refused: ${b.remove} non-loosenable`);
      if(target){ byId.delete(b.remove); loosened.push({id:b.remove,layer}); }
      continue;
    }
    validateBinding(b); byId.set(b.id,{...b,layer});
  }
  return {bindings:[...byId.values()],loosened};
}
export function validateBinding(b){
  if(!HOOKS[b.hook]) throw new Error(`unknown hook ${b.hook}`);
  if(!ACTIONS[b.action]) throw new Error(`unknown action ${b.action}`);
  for(const c of b.conditions||[]){ const id=typeof c==="string"?c:c.id;
    if(!CONDITIONS[id]) throw new Error(`unknown condition ${id}`); }
  return b;
}
// silent hooks/conditions; verbose announces. returns firings+refusal.
export function fire(hookId,ctx={},opts={}){
  if(!HOOKS[hookId]) throw new Error(`unknown hook ${hookId}`);
  const {bindings,loosened}=opts.bindings?{bindings:opts.bindings,loosened:[]}:
    resolveBindings({type:opts.type||ctx.tx?.lifecycleType||null,
      property:opts.property||[],instance:opts.instance||[]});
  const firings=[]; let refusal=null;
  for(const b of bindings.filter(x=>x.hook===hookId)){
    if(b.when && !b.when(ctx)) continue;
    const start=performance.now();
    const verdicts=(b.conditions||[]).map(c=>{
      const id=typeof c==="string"?c:c.id, negate=typeof c==="object"&&c.negate;
      const raw=!!CONDITIONS[id].test(ctx); return {id,verdict:negate?!raw:raw}; });
    const met=verdicts.every(v=>v.verdict);
    const outcome=met?ACTIONS[b.action].run({...ctx,hook:hookId,condition:verdicts,reason:b.reason}):null;
    const ms=Math.round((performance.now()-start)*100)/100;
    const firing={binding:b.id,hook:hookId,conditions:verdicts,action:b.action,
      outcome:met?(outcome?.refused?"refused":"ran"):"inapplicable",
      result:outcome,ms,budgetMs:HOOKS[hookId].budgetMs,
      overBudget:HOOKS[hookId].sync&&ms>HOOKS[hookId].budgetMs,
      at:new Date().toISOString()};
    firings.push(firing);
    if(opts.verbose) (opts.log||console.error)(
      `casu lifecycle: ${hookId} ${b.id} ${firing.outcome}`);
    if(outcome?.refused) refusal={binding:b.id,...outcome};
  }
  return {hook:hookId,firings,refusal,loosened};
}
export const registries=()=>({hooks:Object.keys(HOOKS),conditions:Object.keys(CONDITIONS),
  actions:Object.keys(ACTIONS),types:Object.fromEntries(Object.entries(TX_TYPES)
    .map(([k,v])=>[k,{defaults:v.defaults,bindings:v.bindings.map(b=>b.id)}])),
  globalBindings:GLOBAL_BINDINGS.map(b=>b.id)});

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
