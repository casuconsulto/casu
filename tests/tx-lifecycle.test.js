import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.CASU_TX_STORE = mkdtempSync(join(tmpdir(), "txlc-"));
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
  const r=lc.fire("tx.sealed",{tx:{id:"tx-x",turns:[],actions:[]}});
  assert.equal(r.firings.filter(f=>f.outcome==="ran").length,3);
  assert.ok(r.firings.every(f=>typeof f.ms==="number"));
  const jobs=lc.listJobs().filter(j=>j.state==="queued");
  assert.equal(jobs.length,3);
  const done=await lc.runJobs({txs:[{id:"tx-x",turns:[],actions:[]}],
    runners:{"rag-reindex":()=>({ok:true}),"kb-gap":()=>({ok:true,gap:true}),
      "friction-review":()=>({ok:true,open:0})}});
  assert.equal(done.length,3);
  const lat=lc.latencyStats([{firings:r.firings}]);
  assert.equal(lat["tx.sealed"].n,3);
  assert.match(lc.renderLifecycleSection((s)=>s,{txs:[],jobs:[]}),/open tx/);
});
