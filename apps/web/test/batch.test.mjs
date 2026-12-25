// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {RETRY_WAITS,createBatch,describe,remaining,runBatch,stopBatch,summarize} from "../src/batch.mjs";
const file=(name,size=3)=>new File([new Uint8Array(size)],name);
const err=(code,message=code)=>Object.assign(Error(message),{code});
// A stand-in for the signed-in client: a write needs a listing and uses it up.
function fake(replies={},options={}){
  const f={log:[],targets:[],listed:options.listed??true,open:null,controller:new AbortController(),refreshes:[...(options.refreshes??[])]};
  const act=async(name,resumed)=>{
    f.log.push((resumed?"resume ":"start ")+name);f.listed=false;
    const next=(replies[name]??[]).shift();
    f.open=null;
    if(!next)return {name};
    if(next.open)f.open={phase:next.open,name,received:next.received??0};
    if(next.abort)f.controller.abort();
    throw next.error;
  };
  f.io=()=>({signal:f.controller.signal,pending:()=>f.open,
    open:async folders=>{
      if(folders.length)f.log.push("open "+folders.join("/"));
      if(!f.listed){f.log.push("list");const e=f.refreshes.shift();if(e)throw e;if(options.denied)throw err("denied","This folder does not accept files.");f.listed=true;}
      return "folder:"+folders.join("/");
    },
    start:(x,target)=>{f.targets.push(target);return act(x.name,false);},resume:()=>act(f.open.name,true),retryWait:async ms=>{f.log.push("wait "+ms/1000);options.waited?.(f);},onChange(){}});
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
  const f=fake({b:[{error:err("conflict","An item with this name already exists.")}]}),b=createBatch([file("a"),file("b"),file("c"),{file:null,folders:["Holiday"]}]);
  assert.equal(await runBatch(b,f.io()),"finished");
  assert.equal(states(b),"done,failed,done,done");
  assert.equal(describe(b.items[1]),"An item with this name already exists.");assert.equal(describe(b.items[3]),"Folder ready");
  const s=summarize(b);assert.equal(s.kind,"warning");assert.match(s.text,/^3 of 4 items/);
});
test("a paused file holds the queue and is resumed, not started again",async()=>{
  const f=fake({b:[{open:"paused",abort:true,error:err("network","Upload paused.")}]}),b=createBatch([file("a"),file("b"),file("c")]);
  assert.equal(await runBatch(b,f.io()),"held");
  assert.equal(states(b),"done,held,waiting");assert.equal(remaining(b),2);
  f.log=[];f.controller=new AbortController();assert.equal(await runBatch(b,f.io()),"finished");
  assert.deepEqual(f.log,["resume b","list","start c"]);assert.equal(states(b),"done,done,done");
});
test("a start that never reached the server is repeated after a new listing",async()=>{
  const unsent=()=>({error:Object.assign(err("network","The upload could not be started."),{unsent:true})});
  const f=fake({a:[unsent(),unsent()]}),b=createBatch([{file:file("a"),folders:["Trip"]},file("b")]);
  assert.equal(await runBatch(b,f.io()),"finished");assert.equal(states(b),"done,done");
  assert.deepEqual(f.log,["open Trip","start a","wait 1","open Trip","list","start a","wait 2","open Trip","list","start a","list","start b"]);
  const g=fake({a:Array.from({length:99},unsent)}),c=createBatch([file("a"),file("b")]);
  assert.equal(await runBatch(c,g.io()),"held");assert.equal(states(c),"held,waiting");assert.equal(g.log.filter(l=>l.startsWith("start")).length,RETRY_WAITS.length+1);
  // Continued by the person later on, it starts anew.
  const h=fake();h.listed=false;assert.equal(await runBatch(c,h.io()),"finished");assert.equal(states(c),"done,done");
  const p=fake({a:[unsent()]},{waited:x=>x.controller.abort()}),d=createBatch([file("a")]);
  assert.equal(await runBatch(d,p.io()),"held");assert.equal(states(d),"waiting");
  // What the new listing says counts: the name may be taken, or the folder closed.
  const t=fake({a:[unsent(),{error:err("conflict","An item with this name already exists.")}]}),e=createBatch([file("a")]);
  assert.equal(await runBatch(e,t.io()),"finished");assert.equal(states(e),"failed");
  const n=fake({a:[unsent()]},{denied:true}),k=createBatch([file("a")]);assert.equal(await runBatch(k,n.io()),"finished");assert.equal(states(k),"failed");
});
test("a lost connection is continued by itself, for a limited time",async()=>{
  const lost=received=>({open:"paused",received,error:err("network","Upload paused.")});
  const f=fake({a:[lost(0),lost(0),lost(5),lost(5)]}),b=createBatch([file("a"),file("b")]);
  assert.equal(await runBatch(b,f.io()),"finished");
  // Progress starts the pauses again.
  assert.deepEqual(f.log,["start a","wait 1","resume a","wait 2","resume a","wait 1","resume a","wait 2","resume a","list","start b"]);
  const g=fake({a:Array.from({length:99},()=>lost(0))}),c=createBatch([file("a"),file("b")]);
  assert.equal(await runBatch(c,g.io()),"held");assert.equal(states(c),"held,waiting");
  assert.equal(g.log.filter(l=>l.startsWith("wait")).length,RETRY_WAITS.length);assert.equal(g.log.filter(l=>l.startsWith("start")).length,1);
  // A pause while waiting is obeyed, and other errors are not repeated.
  const h=fake({a:[lost(0)]},{waited:x=>x.controller.abort()}),d=createBatch([file("a")]);
  assert.equal(await runBatch(d,h.io()),"held");assert.deepEqual(h.log,["start a","wait 1"]);
  const k=fake({a:[{open:"verify",error:err("denied")}]}),e=createBatch([file("a")]);
  assert.equal(await runBatch(e,k.io()),"held");assert.deepEqual(k.log,["start a"]);
  assert.match(describe({state:"retrying"}),/Trying again/);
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
  assert.equal(await runBatch(b,f.io()),"finished");assert.deepEqual(f.log,["list","wait 1","list","wait 2","list","start a"]);
  const g=fake({}, {listed:false,denied:true}),c=createBatch([file("a"),file("b")]);
  assert.equal(await runBatch(c,g.io()),"finished");assert.equal(states(c),"failed,failed");
  assert.ok(!g.log.some(l=>l.startsWith("start")));assert.equal(summarize(c).kind,"negative");assert.match(describe(c.items[0]),/does not accept/);
  // Offline between two files: nothing is given up, the queue waits for the user.
  const h=fake({}, {listed:false,refreshes:Array.from({length:99},net)}),d=createBatch([file("a"),file("b")]);
  assert.equal(await runBatch(d,h.io()),"held");assert.equal(states(d),"waiting,waiting");
  assert.equal(h.log.filter(l=>l.startsWith("wait")).length,RETRY_WAITS.length);
  h.refreshes=[];assert.equal(await runBatch(d,h.io()),"finished");assert.equal(states(d),"done,done");
  const k=fake({}, {listed:false,refreshes:[net()],waited:x=>x.controller.abort()}),e=createBatch([file("a")]);
  assert.equal(await runBatch(e,k.io()),"held");assert.equal(states(e),"waiting");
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
test("files go to their own folders, and their paths are shown",async()=>{
  const f=fake(),b=createBatch([{file:file("a.jpg"),folders:["Photos"]},{file:file("e\u0301.jpg"),folders:["Photos","Cafe\u0301"]},file("c")]);
  assert.deepEqual(b.items.map(i=>i.name),["Photos / a.jpg","Photos / Caf\u00e9 / \u00e9.jpg","c"]);
  assert.equal(await runBatch(b,f.io()),"finished");
  assert.deepEqual(f.targets,["folder:Photos","folder:Photos/Caf\u00e9","folder:"]);
  assert.equal(summarize(b).text,"3 files uploaded and verified.");
  const only=createBatch([{file:null,folders:["Empty"]}]);await runBatch(only,fake().io());
  assert.deepEqual(summarize(only),{kind:"positive",text:"Folder ready: Empty"});
});
