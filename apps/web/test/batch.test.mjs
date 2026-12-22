// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createBatch,describe,remaining,runBatch,stopBatch,summarize} from "../src/batch.mjs";
const file=(name,size=3)=>new File([new Uint8Array(size)],name);
const err=(code,message=code)=>Object.assign(Error(message),{code});
// A stand-in for the signed-in client: a write needs a listing and uses it up.
function fake(replies={},options={}){
  const f={log:[],listed:options.listed??true,open:null,controller:new AbortController(),refreshes:[...(options.refreshes??[])]};
  const act=async(name,resumed)=>{
    f.log.push((resumed?"resume ":"start ")+name);f.listed=false;
    const next=(replies[name]??[]).shift();
    f.open=null;
    if(!next)return {name};
    if(next.open)f.open={phase:next.open,name};
    if(next.abort)f.controller.abort();
    throw next.error;
  };
  f.io=()=>({signal:f.controller.signal,pending:()=>f.open,admitted:()=>f.listed,
    refresh:async()=>{f.log.push("list");const e=f.refreshes.shift();if(e)throw e;f.listed=!options.denied;},
    start:x=>act(x.name,false),resume:()=>act(f.open.name,true),wait:async()=>{},onChange(){}});
  return f;
}
const states=b=>b.items.map(i=>i.state).join();

test("every file gets its own fresh listing and one write",async()=>{
  const f=fake(),b=createBatch([file("a"),file("b"),file("c")]);
  assert.equal(await runBatch(b,f.io()),"finished");
  assert.deepEqual(f.log,["start a","list","start b","list","start c"]);
  assert.equal(states(b),"done,done,done");assert.ok(b.items.every(i=>i.file===null));
  assert.deepEqual(summarize(b),{kind:"positive",text:"3 files uploaded and verified."});
});
test("a refused file does not stop the others",async()=>{
  const f=fake({b:[{error:err("conflict","An item with this name already exists.")}]}),b=createBatch([file("a"),file("b"),file("c")],["Holiday"]);
  assert.equal(await runBatch(b,f.io()),"finished");
  assert.equal(states(b),"done,failed,done,failed");
  assert.equal(describe(b.items[1]),"An item with this name already exists.");assert.match(describe(b.items[3]),/Folders cannot/);
  const s=summarize(b);assert.equal(s.kind,"warning");assert.match(s.text,/^2 of 4 files/);
});
test("an interrupted file holds the queue and is resumed, not started again",async()=>{
  const f=fake({b:[{open:"paused",error:err("network","Upload paused.")}]}),b=createBatch([file("a"),file("b"),file("c")]);
  assert.equal(await runBatch(b,f.io()),"held");
  assert.equal(states(b),"done,held,waiting");assert.equal(remaining(b),2);
  f.log=[];assert.equal(await runBatch(b,f.io()),"finished");
  assert.deepEqual(f.log,["resume b","list","start c"]);assert.equal(states(b),"done,done,done");
});
test("an unknown result holds the queue and that file is never sent again",async()=>{
  const f=fake({a:[{open:"uncertain",error:err("uncertain")}]}),b=createBatch([file("a"),file("b")]);
  assert.equal(await runBatch(b,f.io()),"held");assert.equal(states(b),"unclear,waiting");
  f.open=null;f.log=[];
  assert.equal(await runBatch(b,f.io()),"finished");assert.deepEqual(f.log,["list","start b"]);
  assert.match(summarize(b).text,/^1 of 2/);
});
test("a pause between two files keeps the rest waiting",async()=>{
  const f=fake({b:[{abort:true,error:err("network","Upload paused.")}]}),b=createBatch([file("a"),file("b"),file("c")]);
  assert.equal(await runBatch(b,f.io()),"held");assert.equal(states(b),"done,waiting,waiting");
  const g=fake();g.controller.abort();
  assert.equal(await runBatch(b,g.io()),"held");assert.deepEqual(g.log,[]);assert.equal(remaining(b),2);
  stopBatch(b);assert.equal(states(b),"done,stopped,stopped");assert.equal(remaining(b),0);assert.ok(b.items.every(i=>i.file===null));
});
test("a dropped listing is repeated, and nothing is written without one",async()=>{
  const net=()=>err("network"),f=fake({}, {listed:false,refreshes:[net(),net()]}),b=createBatch([file("a")]);
  assert.equal(await runBatch(b,f.io()),"finished");assert.deepEqual(f.log,["list","list","list","start a"]);
  for(const options of [{listed:false,refreshes:[net(),net(),net()]},{listed:false,denied:true}]){
    const g=fake({},options),c=createBatch([file("a"),file("b")]);
    assert.equal(await runBatch(c,g.io()),"finished");assert.equal(states(c),"failed,failed");
    assert.ok(!g.log.some(l=>l.startsWith("start")));assert.equal(summarize(c).kind,"negative");
  }
});
test("the end of the session ends the queue",async()=>{
  const f=fake({a:[{error:err("session")}]});
  await assert.rejects(runBatch(createBatch([file("a"),file("b")]),f.io()),e=>e.code==="session");
  const g=fake({}, {listed:false,refreshes:[err("session")]});
  await assert.rejects(runBatch(createBatch([file("a")]),g.io()),e=>e.code==="session");
});
test("names are stored in one form and a single file keeps its own message",async()=>{
  const b=createBatch([file("e\u0301.txt")]);assert.equal(b.items[0].name,"\u00e9.txt");assert.equal(b.items[0].file.name,"\u00e9.txt");
  await runBatch(b,fake().io());assert.equal(summarize(b).text,"Uploaded and verified: \u00e9.txt");
  const c=createBatch([file("x")]);await runBatch(c,fake({x:[{error:err("invalid","Choose a nonempty file up to 32 MiB.")}]}).io());
  assert.deepEqual(summarize(c),{kind:"negative",text:"Choose a nonempty file up to 32 MiB."});
  assert.equal(describe({state:"sending"},{total:8,received:3}),"Uploading 37%");
});
