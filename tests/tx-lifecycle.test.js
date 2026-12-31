import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.CASU_TX_STORE = mkdtempSync(join(tmpdir(), "txlc-"));
process.env.CASU_LIFECYCLE_JOBS = join(process.env.CASU_TX_STORE, "jobs.jsonl");
const lc = await import("../src/tx-lifecycle.js");
const txm = await import("../src/transactions.js");
const git=(cwd,...a)=>execFileSync("git",a,{cwd,encoding:"utf8"});

test("registries + unknown fails loud",()=>{
  assert.ok(lc.HOOKS["exec.pre"] && lc.CONDITIONS["git.pushed"] && lc.ACTIONS["seal-summary"]);
  assert.throws(()=>lc.fire("nope"),/unknown hook/);
  assert.throws(()=>lc.validateBinding({hook:"tx.open",conditions:["nope"],action:"record"}),/unknown condition/);
});
test("overlay loosening visible, non-loosenable refused",()=>{
  const r=lc.resolveBindings({instance:[{remove:"global.open-conventions"}]});
  assert.deepEqual(r.loosened,[{id:"global.open-conventions",layer:"instance"}]);
  assert.throws(()=>lc.resolveBindings({instance:[{remove:"global.doctor-ok"}]}),/non-loosenable/);
});
test("exec.pre refuse doctor red state-changing, silent default verbose announces",()=>{
  const logs=[];
  const r=lc.fire("exec.pre",{doctor:"red",orientReceipt:true,stateChanging:true});
  assert.equal(r.refusal.binding,"global.doctor-ok");
  lc.fire("tx.turn",{},{verbose:true,log:(m)=>logs.push(m)});
  assert.equal(logs.length,0); // no tx.turn bindings: silent
  const v=[]; lc.fire("exec.post",{},{verbose:true,log:(m)=>v.push(m)});
  assert.match(v[0],/exec\.post/);
});
test("git push discharges feature tx",()=>{
  const dir=mkdtempSync(join(tmpdir(),"repo-")), bare=dir+"-bare.git";
  git(dir,"init","-q","-b","main"); git(dir,"config","user.email","t@t"); git(dir,"config","user.name","t");
  writeFileSync(join(dir,"a.txt"),"x"); git(dir,"add","."); git(dir,"commit","-qm","init");
  execFileSync("git",["init","-q","--bare",bare]);
  git(dir,"remote","add","origin",bare); git(dir,"push","-q","-u","origin","main");
  const tx=txm.open({kind:"feature",title:"proof feature",path:dir});
  assert.equal(tx.lifecycleType,"feature");
  assert.ok(tx.firings.some(f=>f.hook==="tx.open"));
  const r=txm.execPost({cwd:dir,command:"git push",exit:0,class:"git-push"});
  assert.deepEqual(r.discharged,[tx.id]);
  const sealed=txm.load(tx.id);
  assert.equal(sealed.state,"closed"); assert.equal(sealed.dischargedBy,"git push");
  assert.ok(sealed.firings.some(f=>f.action==="seal-summary"&&f.outcome==="ran"));
});

test("slice2 conditions real: endpoint.token, oz.eyeball, tests.green command",()=>{
  assert.equal(lc.CONDITIONS["oz.eyeball"].test({tx:{eyeball:{at:"x"}}}),true);
  assert.equal(lc.CONDITIONS["oz.eyeball"].test({tx:{turns:[{decision:"ship it"}]}}),true);
  assert.equal(lc.CONDITIONS["tests.green"].test({testCommand:"true"}),true);
  assert.equal(lc.CONDITIONS["tests.green"].test({testCommand:"false"}),false);
  assert.equal(lc.CONDITIONS["endpoint.token"].test({endpoint:{url:"file:///etc/hostname",token:"nope-token"}}),false);
});
test("slice2 stale proposals + latency + post-seal jobs",async()=>{
  process.env.CASU_LIFECYCLE_JOBS=join(process.env.CASU_TX_STORE,"jobs.jsonl");
  const old=Date.now()-10*86400e3;
  const p=lc.staleProposals([{id:"tx-x",title:"t",kind:"task",state:"open",
    opened:new Date(old).toISOString(),turns:[],actions:[]}],Date.now());
  assert.equal(p[0].proposal,"abort"); assert.equal(p[0].empty,true);
  const runners={"rag-reindex":()=>({ok:true}),"kb-gap":()=>({ok:true,gap:true}),
    "friction-review":()=>({ok:true,open:0})};
  const r=lc.fire("tx.sealed",{tx:{id:"tx-x",turns:[],actions:[]},
    txs:[{id:"tx-x",turns:[],actions:[]}],jobRunners:runners});
  // 3 post-seal jobs + stale-propose + shell-log-tx-sealed (fork 9 system binding)
  assert.equal(r.firings.filter(f=>f.outcome==="ran").length,5);
  assert.ok(r.firings.every(f=>typeof f.ms==="number"));
  const done=await lc.pendingDrain();
  assert.equal(done.length,3);
  assert.equal(lc.listJobs().filter(j=>j.state==="queued").length,0);
  const lat=lc.latencyStats([{firings:r.firings}]);
  assert.equal(lat["tx.sealed"].n,5);
  assert.match(lc.renderLifecycleSection((s)=>s,{txs:[],jobs:[]}),/open tx/);
});

test("conditions catalog: file/git/time/tx namespaces + handles + composition",()=>{
  const dir=mkdtempSync(join(tmpdir(),"cond-"));
  writeFileSync(join(dir,"notes.md"),"hello casu\n");
  const ev=lc.eventHandle({kind:"file.created",file:"notes.md",cwd:dir,actor:"agent",command:"touch notes.md",exit:0});
  assert.equal(ev.file.exists,true); assert.ok(ev.file.sha256);
  assert.equal(lc.CONDITIONS["file.created"].test({event:ev},{glob:"**/*.md"}),true);
  assert.equal(lc.CONDITIONS["file.deleted"].test({event:ev}),false);
  assert.equal(lc.CONDITIONS["file.contains"].test({cwd:dir},{path:"notes.md",text:"casu"}),true);
  assert.equal(lc.CONDITIONS["file.matches"].test({cwd:dir},{path:"notes.md",pattern:"h.llo"}),true);
  assert.equal(lc.CONDITIONS["file.matches"].test({event:ev},{target:"path",pattern:"notes"}),true);
  const now=Date.parse("2026-12-29T12:00:00Z");
  assert.equal(lc.CONDITIONS["time.after"].test({now},{at:"2026-12-29T11:00:00Z"}),true);
  assert.equal(lc.CONDITIONS["time.before"].test({now},{at:"2026-12-29T11:00:00Z"}),false);
  const tx={opened:new Date(now-3600e3).toISOString(),actions:[1,2,3]};
  assert.equal(lc.CONDITIONS["tx.age"].test({tx,now},{op:">=",value:1800e3}),true);
  assert.equal(lc.CONDITIONS["tx.actions-count"].test({tx},{min:2,max:5}),true);
  assert.throws(()=>lc.validateBinding({hook:"exec.post",conditions:[{id:"tx.age"}],action:"record"}),/declared bound/);
  const v=lc.evalCondition({any:[{id:"file.deleted"},{all:["file.created",{not:{id:"doctor.ok"}}]}]},
    {event:ev,doctor:"red"});
  assert.equal(v.verdict,true); assert.equal(v.children[1].op,"all");
  git(dir,"init","-q","-b","main"); git(dir,"config","user.email","t@t"); git(dir,"config","user.name","t");
  assert.equal(lc.CONDITIONS["git.branch"].test({cwd:dir},{name:"main"}),true);
  assert.equal(lc.CONDITIONS["git.dirty-count"].test({cwd:dir},{op:">=",value:1}),true);
});

test("action.javascript fallback declared effects + promotion debt + catalog",()=>{
  const b={id:"x.js",hook:"exec.post",
    conditions:[{id:"condition.javascript",params:{source:"(ctx)=>ctx.exit===0",reads:["exit"]}}],
    action:{id:"action.javascript",source:"return {surface:'hi '+ctx.command,record:{ok:true}}",
      reads:["command"],effects:["surface","record"]}};
  const r=lc.fire("exec.post",{exit:0,command:"ls"},{bindings:[b]});
  assert.equal(r.firings[0].outcome,"ran");
  assert.equal(r.firings[0].result.surfaced,"hi ls");
  assert.equal(r.firings[0].promotionDebt.length,2);
  assert.equal(lc.fallbackDebt([b]).length,2);
  const bad={...b,id:"x.bad",conditions:[],
    action:{id:"action.javascript",source:"return {notify:'x'}",reads:[],effects:["surface"]}};
  const r2=lc.fire("exec.post",{},{bindings:[bad]});
  assert.equal(r2.firings[0].outcome,"failed");
  assert.match(r2.firings[0].result.error,/undeclared effect/);
  assert.throws(()=>lc.validateBinding({...bad,action:{...bad.action,effects:["delete"]}}),/effect vocabulary/);
  for(const a of ["record","surface","refuse","seal","reindex","notify","repair","inject-stdout"])
    assert.ok(lc.ACTIONS[a],a);
  assert.equal(lc.ACTIONS["repair"].run({verifiedDefect:true}).repaired,true);
  assert.equal(lc.ACTIONS["repair"].run({}).repaired,false);
  assert.equal(lc.CONDITIONS["orient.not-received"].test({orientReceipt:false}),
    !lc.CONDITIONS["orient.receipt"].test({orientReceipt:false}));
  const reg=lc.registries();
  assert.ok(reg.conditionCatalog.some(c=>c.id==="file.created"&&c.namespace==="file"));
  assert.ok(reg.globalBindings.includes("global.orient-inject"));
  assert.ok(reg.globalBindings.includes("global.conventions-surface"));
});

test("exec.pre veto: allow/deny+reason envelope, first deny wins",()=>{
  const deny=lc.execPre({command:"touch x",class:"write",stateChanging:true,
    doctor:"ok",orientReceipt:false});
  assert.equal(deny.decision,"deny"); assert.equal(deny.allow,false);
  assert.equal(deny.exit,126); assert.equal(deny.binding,"global.orient-receipt");
  assert.match(deny.remedy,/casu orient/);
  // first deny wins: orient+doctor both bad, conventions never fires
  const both=lc.execPre({command:"git push",class:"git-push",stateChanging:true,
    doctor:"red",orientReceipt:false});
  assert.equal(both.binding,"global.orient-receipt");
  assert.ok(!both.firings.some(f=>f.binding==="global.conventions-surface"));
  assert.equal(both.firings.at(-1).decision,"deny");
  const red=lc.execPre({command:"git push",class:"git-push",stateChanging:true,
    doctor:"red",orientReceipt:true});
  assert.equal(red.binding,"global.doctor-ok"); assert.match(red.reason,/doctor red/);
  const rm=lc.execPre({command:"rm x",class:"rm",stateChanging:true,
    doctor:"unknown",orientReceipt:true});
  assert.equal(rm.binding,"global.destructive-verify");
  const ok=lc.execPre({command:"touch x",class:"write",stateChanging:true,
    doctor:"ok",orientReceipt:true});
  assert.equal(ok.decision,"allow"); assert.equal(ok.exit,0); assert.equal(ok.reason,undefined);
  const read=lc.execPre({command:"ls",class:"read",stateChanging:false,
    doctor:"red",orientReceipt:false,trivial:false});
  assert.equal(read.decision,"allow");
  // generic action deny shapes normalize
  const custom=lc.fire("exec.pre",{},{bindings:[{id:"x.veto",hook:"exec.pre",
    conditions:[],action:{id:"action.javascript",source:"return {surface:'no'}",
      reads:[],effects:["surface"]}}]});
  assert.equal(custom.decision,"allow");
  assert.equal(lc.isDeny({allow:false}),true);
  assert.equal(lc.isDeny({decision:"deny"}),true);
  assert.equal(lc.isDeny({refused:true}),true);
  assert.equal(lc.isDeny({surfaced:"hi"}),false);
});

test("feature close auto-adds touched+pending, commits title, clean after",()=>{
  const dir=mkdtempSync(join(tmpdir(),"auto-")), bare=dir+"-bare.git";
  git(dir,"init","-q","-b","main"); git(dir,"config","user.email","t@t"); git(dir,"config","user.name","t");
  writeFileSync(join(dir,"a.txt"),"x"); git(dir,"add","."); git(dir,"commit","-qm","init");
  execFileSync("git",["init","-q","--bare",bare]);
  git(dir,"remote","add","origin",bare); git(dir,"push","-q","-u","origin","main");
  const tx=txm.open({kind:"feature",title:"auto commit feature",path:dir});
  writeFileSync(join(dir,"touched.txt"),"t");
  txm.execPost({cwd:dir,command:"touch touched.txt",exit:0,class:"write",
    events:[{kind:"file.created",file:{path:join(dir,"touched.txt")}}]});
  assert.deepEqual(txm.load(tx.id).touchedFiles,[join(dir,"touched.txt")]);
  writeFileSync(join(dir,"pending.txt"),"p");
  const closed=txm.close(tx.id,{});
  assert.equal(closed.state,"closed");
  assert.equal(git(dir,"status","--porcelain").trim(),"");
  assert.equal(git(dir,"log","-1","--format=%s").trim(),"auto commit feature");
  assert.match(git(dir,"show","--name-only","--format=","HEAD"),/touched\.txt/);
  assert.match(git(dir,"show","--name-only","--format=","HEAD"),/pending\.txt/);
  const ac=closed.firings.find(f=>f.action==="git.auto-commit");
  assert.equal(ac.outcome,"ran"); assert.equal(ac.result.clean,true);
  assert.equal(ac.result.committed[0].files.length,2);
  const clean=closed.firings.find(f=>f.binding==="feature.close-clean");
  assert.equal(clean.conditions.verdict,true);
});

test("dynamic applicability: git init mid-session activates git conditions/bindings",()=>{
  const dir=mkdtempSync(join(tmpdir(),"dyn-"));
  const before=lc.evalCondition(["git.clean"],{cwd:dir});
  assert.equal(before.children[0].applicable,false);
  assert.equal(before.verdict,false);
  const tx=txm.open({kind:"feature",title:"dyn feature",path:dir});
  writeFileSync(join(dir,"a.txt"),"x");
  git(dir,"init","-q","-b","main"); git(dir,"config","user.email","t@t"); git(dir,"config","user.name","t");
  const after=lc.evalCondition(["git.clean"],{cwd:dir});
  assert.equal(after.children[0].applicable,true);
  assert.equal(after.verdict,false); // dirty, but now applicable
  txm.execPost({cwd:dir,command:"touch a.txt",exit:0,class:"write",
    events:[{kind:"file.created",file:{path:join(dir,"a.txt")}}]});
  const closed=txm.close(tx.id,{});
  assert.equal(git(dir,"status","--porcelain").trim(),"");
  assert.equal(git(dir,"log","-1","--format=%s").trim(),"dyn feature");
  assert.ok(closed.firings.some(f=>f.action==="git.auto-commit"&&f.outcome==="ran"));
});

test("applicableHooks metadata + nonsensical hook×condition validation",()=>{
  for(const c of Object.values(lc.CONDITIONS)){
    assert.ok(Array.isArray(c.applicableHooks)&&c.applicableHooks.length,c.id);
    for(const h of c.applicableHooks) assert.ok(lc.HOOKS[h],`${c.id} ${h}`);
  }
  assert.deepEqual(lc.CONDITIONS["file.created"].applicableHooks,["exec.post","tx.action"]);
  // error by default: file event condition at exec.pre has no event context
  assert.throws(()=>lc.validateBinding({id:"x",hook:"exec.pre",
    conditions:["file.created"],action:"record"}),/nonsensical hook×condition/);
  // composition trees validated too
  assert.throws(()=>lc.validateBinding({id:"x",hook:"tx.open",
    conditions:[{any:["git.pushed"]}],action:"record"}),/nonsensical/);
  // allowUnrealisticHooks downgrades to warning, visible in resolve + fire
  const b={id:"x.unreal",hook:"exec.pre",conditions:["file.created"],
    action:"record",allowUnrealisticHooks:true};
  lc.validateBinding(b);
  assert.equal(b.warnings[0].kind,"unrealistic-hook");
  assert.equal(b.warnings[0].condition,"file.created");
  const r=lc.resolveBindings({instance:[b]});
  assert.ok(r.warnings.some(w=>w.binding==="x.unreal"&&w.hook==="exec.pre"));
  const f=lc.fire("exec.pre",{orientReceipt:true},{instance:[b]});
  assert.ok(f.warnings.some(w=>w.binding==="x.unreal"));
  // realistic bindings validate clean; global/type bindings all realistic
  assert.equal(lc.resolveBindings({type:"feature"}).warnings.length,0);
  assert.equal(lc.resolveBindings({type:"deploy"}).warnings.length,0);
  // catalog carries metadata for explorer/toy
  const cat=lc.registries().conditionCatalog;
  assert.ok(cat.every(c=>c.applicableHooks.length));
  assert.deepEqual(cat.find(c=>c.id==="orient.not-received").applicableHooks,
    ["tx.open","exec.pre"]);
});

test("transition bindings equivalence with old hand table, all combos",()=>{
  // old transitions.json v1 semantics, enumerated independently
  const oldValid=(cls,doctor,tx)=> cls==="read" ? true
    : cls==="write" ? doctor!=="red"
    : doctor==="ok" && tx==="open";
  let n=0;
  for(const cls of Object.keys(lc.COMMAND_CLASSES))
    for(const doctor of ["ok","unknown","red"])
      for(const tx of ["open","closed"]){
        const r=lc.execPre({class:cls,doctor,txState:tx,orientReceipt:true,
          stateChanging:lc.COMMAND_CLASSES[cls].state_changing,trivial:true});
        assert.equal(r.allow,oldValid(cls,doctor,tx),`${cls}/${doctor}/${tx}`);
        n++;
      }
  assert.equal(n,42);
  const view=lc.transitionTableView();
  assert.equal(view.generated,true); assert.equal(view.transitions.length,42);
  for(const t of view.transitions)
    assert.equal(t.valid,oldValid(t.class,t.doctor,t.tx));
  // new conditions
  assert.equal(lc.CONDITIONS["tx.open"].test({txState:"open"}),true);
  assert.equal(lc.CONDITIONS["doctor.red"].test({doctor:"red"}),true);
  assert.equal(lc.CONDITIONS["command.class"].test({class:"rm"},{name:"rm"}),true);
  assert.equal(lc.CONDITIONS["command.state-changing"].test({class:"rm"}),true);
  assert.equal(lc.CONDITIONS["command.destructive"].test({class:"rm"}),true);
  assert.equal(lc.CONDITIONS["command.destructive"].test({class:"write"}),false);
  // orient + destructive still gate ahead of transition bindings
  assert.equal(lc.execPre({class:"write",doctor:"ok",txState:"open",
    orientReceipt:false,stateChanging:true}).binding,"global.orient-receipt");
  assert.equal(lc.execPre({class:"rm",doctor:"unknown",txState:"open",
    orientReceipt:true,stateChanging:true}).binding,"global.destructive-verify");
});

test("action.noop cancels hook chain and exec.pre command",()=>{
  const bindings=[
    {id:"x.noop",hook:"exec.pre",conditions:[{id:"command.class",params:{name:"write"}}],
     action:"action.noop",reason:"nothing to do here"},
    {id:"x.after",hook:"exec.pre",conditions:[],action:"record"}];
  const r=lc.execPre({class:"write",doctor:"ok",txState:"open",orientReceipt:true,
    stateChanging:true,command:"touch a"},{bindings});
  assert.equal(r.decision,"cancel"); assert.equal(r.allow,false);
  assert.equal(r.cancelled,true); assert.equal(r.exit,126);
  assert.equal(r.binding,"x.noop"); assert.equal(r.reason,"nothing to do here");
  assert.equal(r.firings.length,1);
  assert.equal(r.firings[0].outcome,"cancelled");
  const r2=lc.execPre({class:"read",doctor:"ok",txState:"open",orientReceipt:true,
    stateChanging:false},{bindings});
  assert.equal(r2.allow,true); assert.equal(r2.cancelled,false);
  assert.equal(r2.firings.length,2);
  const f=lc.fire("tx.sealed",{},{bindings:[
    {id:"y.noop",hook:"tx.sealed",conditions:[],action:"noop"},
    {id:"y.after",hook:"tx.sealed",conditions:[],action:"record"}]});
  assert.equal(f.decision,"cancel"); assert.equal(f.refusal,null);
  assert.equal(f.firings.length,1);
  assert.ok(lc.registries().actionCatalog.find(a=>a.id==="action.noop").cancels);
});

test("top proposals: queue drain, endpoint/head, generated, secret, expiry tick",async()=>{
  // queue-depth + jobs-drain dedupes rag-reindex per drain
  await lc.pendingDrain();
  process.env.CASU_LIFECYCLE_JOBS=join(process.env.CASU_TX_STORE,"jobs2.jsonl");
  lc.enqueueJob("rag-reindex",{}); lc.enqueueJob("rag-reindex",{});
  lc.enqueueJob("kb-gap",{});
  assert.equal(lc.queueDepth(),3);
  assert.equal(lc.CONDITIONS["lifecycle.queue-depth"].test({},{op:">",value:0}),true);
  let ragRuns=0;
  const drained=await lc.drainJobs({txs:[],runners:{
    "rag-reindex":()=>{ragRuns++;return {ok:true};},
    "kb-gap":()=>({ok:true})}});
  assert.equal(ragRuns,1); assert.equal(drained.length,3);
  assert.equal(lc.queueDepth(),0);

  // endpoint.verify + deploy.head-drift via injected fetch
  const fetchEndpoint=(url)=>({url,status:200,ok:true,
    body:url.includes("head")?JSON.stringify({head:"abc1234"}):"live token-xyz"});
  assert.equal(lc.CONDITIONS["endpoint.verify"].test({fetchEndpoint,
    endpointVerify:[{url:"https://x.test/",contains:"token-xyz"},
      {url:"https://x.test/head",status:200}]}),true);
  assert.equal(lc.CONDITIONS["endpoint.verify"].test({fetchEndpoint,
    endpointVerify:[{url:"https://x.test/",contains:"missing"}]}),false);
  assert.equal(lc.evalCondition([{id:"endpoint.verify",negate:true}],{})
    .children[0].applicable,false);
  assert.equal(lc.evalCondition([{id:"endpoint.verify",negate:true}],{}).verdict,false);
  assert.equal(lc.CONDITIONS["deploy.head-drift"].test({fetchEndpoint,
    deploy:{url:"https://x.test/head",head:"abc1234deadbeef"}}),false);
  assert.equal(lc.CONDITIONS["deploy.head-drift"].test({fetchEndpoint,
    deploy:{url:"https://x.test/head",head:"fffffff"}}),true);
  const verify=lc.ACTIONS["deploy.verify-live"].run({fetchEndpoint,
    endpointVerify:[{url:"https://x.test/",contains:"token-xyz"}],
    deploy:{url:"https://x.test/head",head:"abc1234deadbeef"}});
  assert.equal(verify.verified,true);

  // generated.stale -> generated.regen declared command only
  const dir=mkdtempSync(join(tmpdir(),"gen-"));
  writeFileSync(join(dir,"src.txt"),"new");
  writeFileSync(join(dir,"out.txt"),"old");
  const past=new Date(Date.now()-10000), nowD=new Date();
  utimesSync(join(dir,"out.txt"),past,past); utimesSync(join(dir,"src.txt"),nowD,nowD);
  const generated=[{source:"src.txt",output:"out.txt",
    command:"cp src.txt out.txt",cwd:dir}];
  assert.equal(lc.CONDITIONS["generated.stale"].test({generated,cwd:dir}),true);
  const regen=lc.ACTIONS["generated.regen"].run({generated,cwd:dir});
  assert.equal(regen.ok,true); assert.equal(regen.stillStale,false);
  assert.equal(readFileSync(join(dir,"out.txt"),"utf8"),"new");

  // secret.scan-clean refuses git-push exec.pre, pattern names only
  const repo=mkdtempSync(join(tmpdir(),"secret-"));
  git(repo,"init","-q","-b","main"); git(repo,"config","user.email","t@t");
  git(repo,"config","user.name","t");
  writeFileSync(join(repo,"a.txt"),"clean\n"); git(repo,"add",".");
  git(repo,"commit","-qm","init");
  assert.equal(lc.CONDITIONS["secret.scan-clean"].test({cwd:repo}),true);
  writeFileSync(join(repo,"b.txt"),"key = \""+"sk-"+"1234567890abcdefghij\"\n");
  git(repo,"add","."); git(repo,"commit","-qm","oops");
  assert.equal(lc.CONDITIONS["secret.scan-clean"].test({cwd:repo}),false);
  const denied=lc.execPre({cwd:repo,command:"git push",class:"git-push",
    stateChanging:true,doctor:"ok",txState:"open",orientReceipt:true});
  assert.equal(denied.decision,"deny");
  assert.equal(denied.binding,"global.secret-scan-push");
  assert.match(denied.reason,/openai-style-key/);
  assert.doesNotMatch(JSON.stringify(denied),new RegExp("sk-"+"1234567890"));

  // expiry.within + time.tick hook notify + queue drain binding
  assert.ok(lc.HOOKS["time.tick"]);
  const now=Date.parse("2026-12-29T12:00:00Z");
  assert.equal(lc.CONDITIONS["expiry.within"].test({now,
    expiries:[{id:"baseline",expiry:"2027-01-09"}]},{days:30}),true);
  assert.equal(lc.CONDITIONS["expiry.within"].test({now,
    expiries:[{id:"baseline",expiry:"2027-01-09"}]},{days:5}),false);
  const tick=lc.fire("time.tick",{now,expiryDays:30,
    expiries:[{id:"baseline",expiry:"2027-01-09"}],queueDepth:0});
  const exp=tick.firings.find(f=>f.binding==="global.tick-expiry");
  assert.equal(exp.outcome,"ran");
  assert.match(exp.result.message,/baseline 2027-01-09/);
  const reg=lc.registries();
  for(const id of ["lifecycle.queue-depth","endpoint.verify","deploy.head-drift",
    "generated.stale","secret.scan-clean","expiry.within"])
    assert.ok(reg.conditionCatalog.some(c=>c.id===id&&c.applicableHooks.length),id);
  for(const id of ["lifecycle.jobs-drain","generated.regen","secret.scan",
    "deploy.verify-live"])
    assert.ok(reg.actionCatalog.some(a=>a.id===id),id);
});

test("inventory batch2: snapshot/spec/repo/rider/api/registry/readme/lang",()=>{
  const dir=mkdtempSync(join(tmpdir(),"batch2-"));
  // snapshot.stale -> snapshot.refresh (injected runner, no real refresh)
  const snapDir=join(dir,"snapshots"), regPath=join(dir,"registry.json");
  mkdirSync(snapDir,{recursive:true});
  writeFileSync(regPath,"{}");
  writeFileSync(join(snapDir,"dns.json"),"{}");
  const past=new Date(Date.now()-86400e3);
  utimesSync(join(snapDir,"dns.json"),past,past);
  const snapCtx={snapshotDir:snapDir,registryPath:regPath,
    snapshotFiles:["dns.json","stores.json"]};
  assert.equal(lc.CONDITIONS["snapshot.stale"].test(snapCtx),true);
  assert.equal(lc.snapshotStale(snapCtx).files[1].reason,"missing");
  const refreshed=lc.ACTIONS["snapshot.refresh"].run({...snapCtx,
    snapshotRefresh:(s)=>({ok:true,stale:s.files.filter(f=>f.stale).length})});
  assert.equal(refreshed.refreshed,true); assert.equal(refreshed.result.stale,2);
  writeFileSync(join(snapDir,"stores.json"),"{}");
  const future=new Date(Date.now()+1000);
  utimesSync(join(snapDir,"dns.json"),future,future);
  utimesSync(join(snapDir,"stores.json"),future,future);
  assert.equal(lc.CONDITIONS["snapshot.stale"].test(snapCtx),false);

  // spec.registered/provenance-twin -> spec.register creates both, then twin-only
  const specs=join(dir,"specs"); mkdirSync(specs,{recursive:true});
  assert.equal(lc.CONDITIONS["spec.registered"].test({specSlug:"demo",specsDir:specs}),false);
  const reg1=lc.ACTIONS["spec.register"].run({specSlug:"demo",specsDir:specs});
  assert.equal(reg1.registered,true); assert.equal(reg1.created,true);
  assert.equal(lc.CONDITIONS["spec.registered"].test({specSlug:"demo",specsDir:specs}),true);
  assert.equal(lc.CONDITIONS["spec.provenance-twin"].test({specSlug:"demo",specsDir:specs}),true);
  writeFileSync(join(specs,"solo.md"),"# solo\n\nstatus: proposed, 2026-12-29.\n");
  const reg2=lc.ACTIONS["spec.register"].run({specSlug:"solo",specsDir:specs});
  assert.equal(reg2.twinCreated,true);
  assert.ok(existsSync(join(specs,"provenance","solo.provenance.md")));

  // repo.github-exists -> discord.feed-evaluate
  const gitlog=join(dir,"gitlog"); mkdirSync(gitlog,{recursive:true});
  writeFileSync(join(gitlog,"allowlist-seed.json"),JSON.stringify(["casuconsulto/casu"]));
  writeFileSync(join(gitlog,"misc-repos.json"),JSON.stringify(["casuconsulto/toy"]));
  assert.equal(lc.CONDITIONS["repo.github-exists"].test(
    {repoSlug:"casuconsulto/casu",githubExists:true}),true);
  assert.equal(lc.ACTIONS["discord.feed-evaluate"].run(
    {repoSlug:"casuconsulto/casu",gitlogDir:gitlog}).feed,"#git-log");
  assert.equal(lc.ACTIONS["discord.feed-evaluate"].run(
    {repoSlug:"casuconsulto/toy",gitlogDir:gitlog}).feed,"#git-misc");
  const owed=lc.ACTIONS["discord.feed-evaluate"].run(
    {repoSlug:"casuconsulto/new",gitlogDir:gitlog});
  assert.equal(owed.owed,true); assert.match(owed.surfaced,/discord feed owed/);
  assert.equal(lc.ACTIONS["discord.feed-evaluate"].run(
    {repoSlug:"casuconsulto/secret",gitlogDir:gitlog,visibility:"private"}).owed,false);

  // publish.rider-present mirrors blog check_rider granularity
  const body="x".repeat(200)+"\n## ai transparency rider\nwhat oz brought: a\nwhat tacitus brought: b\n";
  assert.equal(lc.CONDITIONS["publish.rider-present"].test(
    {publishText:body,author:"oz + tacitus"}),true);
  assert.equal(lc.CONDITIONS["publish.rider-present"].test(
    {publishText:"no rider",author:"oz + tacitus"}),false);
  assert.equal(lc.evalCondition({id:"publish.rider-present",negate:true},
    {publishText:"solo",author:"oz"}).verdict,false); // inapplicable, not failed
  const riderDeny=lc.ACTIONS["publish.rider-check"].run(
    {publishText:"no rider",author:"oz + tacitus"});
  assert.equal(riderDeny.decision,"deny"); assert.match(riderDeny.reason,/rider/);

  // api.casu-verb-or-exception -> api.verb-scaffold
  assert.equal(lc.CONDITIONS["api.casu-verb-or-exception"].test(
    {api:{property:"transit",verb:"transit"}}),true);
  assert.equal(lc.CONDITIONS["api.casu-verb-or-exception"].test(
    {api:{property:"newthing",verb:"newthing"},verbs:["transit"],
     auditPath:join(dir,"no-audit.md")}),false);
  assert.equal(lc.CONDITIONS["api.casu-verb-or-exception"].test(
    {api:{property:"wordspace",exception:"named exception: no data endpoint"}}),true);
  const scaffold=lc.ACTIONS["api.verb-scaffold"].run(
    {api:{property:"newthing",verb:"newthing"},verbs:["transit"],
     auditPath:join(dir,"no-audit.md")});
  assert.equal(scaffold.ok,false); assert.match(scaffold.stub,/newthing/);
  assert.ok(scaffold.queued);

  // registry.manifest-valid -> registry.enroll-check
  assert.equal(lc.CONDITIONS["registry.manifest-valid"].test({manifest:{
    source_dir:"~/workspace/x",components:[{name:"x",kind:"frontend",
      environments:{prod:{host:"x.casuconsulto.click",tenancy:"resident",
        placement:{pool:"shared-services",host:"ec2"},
        verify_urls:["https://x.casuconsulto.click/"]},
        preview:{host:"x.preview.casuconsulto.click",tenancy:"on-demand",
          mode:"generic",placement:{pool:"shared-services",host:"ec2"}}}}]}}),true);
  const badManifest={deploy_script:"x.sh",preview_script:"y.sh",
    components:[{name:"x",build:"make all",environments:{
      prod:{host:"x",verify_urls:["not-a-url"]},
      preview:{host:"x.preview",mode:"weird",
        verify_urls:["also-not-a-url"]}}}]};
  assert.equal(lc.CONDITIONS["registry.manifest-valid"].test({manifest:badManifest}),false);
  const enroll=lc.ACTIONS["registry.enroll-check"].run({manifest:badManifest});
  assert.equal(enroll.valid,false); assert.ok(enroll.errors.length>=5);

  // readme.evaluated -> readme.lint
  const proj=join(dir,"proj"); mkdirSync(proj,{recursive:true});
  writeFileSync(join(proj,"README.md"),
    "# proj\n\nproj does a useful thing for people who need it done.\n");
  assert.equal(lc.CONDITIONS["readme.evaluated"].test({cwd:proj}),true);
  const lint=lc.ACTIONS["readme.lint"].run({cwd:proj});
  assert.equal(lint.evaluated,true);
  const staleProj=join(dir,"stale-proj"); mkdirSync(staleProj,{recursive:true});
  writeFileSync(join(staleProj,"README.md"),"# stale\n\nstale does things.\n");
  const old=new Date(Date.now()-60*86400e3);
  utimesSync(join(staleProj,"README.md"),old,old);
  assert.equal(lc.CONDITIONS["readme.evaluated"].test({cwd:staleProj}),false);
  assert.match(lc.ACTIONS["readme.lint"].run({cwd:staleProj}).surfaced,/readme owed/);

  // lang.new-python-justified: declared, header, unjustified surface binding
  const ev=lc.eventHandle({kind:"file.created",file:"tool.py",cwd:dir});
  assert.equal(lc.CONDITIONS["lang.new-python-justified"].test({event:ev,cwd:dir}),false);
  assert.equal(lc.CONDITIONS["lang.new-python-justified"].test(
    {event:ev,cwd:dir,pythonJustification:"ecosystem-forced: discord.py gateway"}),true);
  writeFileSync(join(dir,"tool.py"),"# python justified: oz-directed\nprint(1)\n");
  assert.equal(lc.CONDITIONS["lang.new-python-justified"].test({event:ev,cwd:dir}),true);
  const ev2=lc.eventHandle({kind:"file.created",file:"other.py",cwd:dir});
  const post=lc.fire("exec.post",{event:ev2,cwd:dir,command:"touch other.py",exit:0});
  const py=post.firings.find(f=>f.binding==="global.new-python-justify");
  assert.equal(py.outcome,"ran"); assert.match(py.result.surfaced,/unjustified/);

  // catalog + bindings registered
  const reg=lc.registries();
  for(const id of ["snapshot.stale","spec.registered","spec.provenance-twin",
    "repo.github-exists","publish.rider-present","api.casu-verb-or-exception",
    "registry.manifest-valid","readme.evaluated","lang.new-python-justified"])
    assert.ok(reg.conditionCatalog.some(c=>c.id===id&&c.applicableHooks.length),id);
  for(const id of ["snapshot.refresh","spec.register","discord.feed-evaluate",
    "publish.rider-check","api.verb-scaffold","registry.enroll-check",
    "readme.lint","lang.python-justify"])
    assert.ok(reg.actionCatalog.some(a=>a.id===id),id);
  for(const id of ["global.tick-snapshot-refresh","global.close-spec-register",
    "global.sealed-discord-feed","global.close-publish-rider",
    "global.close-api-verb","global.close-registry-manifest",
    "global.new-python-justify"])
    assert.ok(reg.globalBindings.includes(id),id);
  assert.ok(reg.types.feature.bindings.includes("feature.close-readme"));
});
