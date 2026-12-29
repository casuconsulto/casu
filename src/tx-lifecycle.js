// tx lifecycle slice1 (spec tx-lifecycle): three registries, dispatch
// adapters, namespaces. hooks/conditions silent; actions may surface.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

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
  "tests.green": { id:"tests.green", namespace:"core", cost:"shell-cheap", reads:["testsGreen","tx"],
    test:(c)=> c.testsGreen===true || (c.tx?.actions||[]).some(a=>/test/.test(a.command)&&a.exit===0) },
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

const B=(id,hookId,conditions,action,extra={})=>({id,hook:hookId,conditions,action,...extra});
export const GLOBAL_BINDINGS=[
  B("global.orient-receipt","exec.pre",[{id:"orient.receipt",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.stateChanging,reason:"orient receipt required: run casu orient"}),
  B("global.doctor-ok","exec.pre",[{id:"doctor.ok",negate:true}],"refuse",
    {nonLoosenable:true,when:(c)=>c.stateChanging,reason:"doctor red: state-changing refused"}),
  B("global.open-conventions","tx.open",[],"surface-conventions"),
  B("global.exec-record","exec.post",[],"record"),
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
    const verdicts=(b.conditions||[]).map(c=>{
      const id=typeof c==="string"?c:c.id, negate=typeof c==="object"&&c.negate;
      const raw=!!CONDITIONS[id].test(ctx); return {id,verdict:negate?!raw:raw}; });
    const met=verdicts.every(v=>v.verdict);
    const start=Date.now();
    const outcome=met?ACTIONS[b.action].run({...ctx,hook:hookId,condition:verdicts,reason:b.reason}):null;
    const firing={binding:b.id,hook:hookId,conditions:verdicts,action:b.action,
      outcome:met?(outcome?.refused?"refused":"ran"):"inapplicable",
      result:outcome,ms:Date.now()-start,at:new Date().toISOString()};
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
