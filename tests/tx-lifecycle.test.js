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
