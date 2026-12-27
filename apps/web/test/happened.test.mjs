// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {readHappened,tellHappened,MAX_HAPPENED} from "../src/happened.mjs";
import {createGraphClient} from "../src/graph.mjs";
const T=Date.parse("2026-12-27T12:00:00Z"),act=(message,minutes,name,more={})=>({id:"x",times:{recordedTime:new Date(T-minutes*6e4).toISOString()},template:{message,variables:{user:{id:"r",displayName:"Robin"},resource:{id:"s$a!"+name,name},folder:{id:"f",name:"Trips"},...more}}});
const ADDED="{user} added {resource} to {folder}",CHANGED="{user} updated {resource} in {folder}";

test("the same with several items within an hour is one line",()=>{
  const me={user:{id:"me",displayName:"Alex"}},list=readHappened({value:[act(ADDED,0,"a.jpg"),act(ADDED,1,"a.jpg"),act(ADDED,40,"b.jpg"),act(ADDED,95,"c.jpg"),act(ADDED,200,"d.jpg"),act(CHANGED,201,"plan.pdf",me),act("{user} renamed {oldResource} to {resource}",300,"new.txt",{oldResource:{name:"old.txt"}}),act("{user} shared {resource} with {sharee}",310,"House",{...me,sharee:{displayName:"Sam"}}),act("{user} deleted {resource} from {folder}",320,"x.txt",{folder:{name:"Alex home"}})]});
  assert.deepEqual(tellHappened(list,"me","Alex home").map(l=>[l.text,l.folder,!!l.item]),[["Robin added 3 items","Trips",false],["Robin added d.jpg","Trips",true],["You changed plan.pdf","Trips",true],["Robin renamed old.txt to new.txt","",true],["You shared House with Sam","",true],["Robin deleted x.txt","My files",false]]);
});
test("what is not known or not complete is left out, and names stay text",()=>{
  const bad=[act("{user} did {something}",0,"a"),act(ADDED,0,"a",{user:{}}),act(ADDED,0,"a",{resource:null}),{template:{}},null,{...act(ADDED,0,"a"),times:{recordedTime:"never"}}];
  assert.deepEqual([...readHappened({value:bad})],[]);assert.deepEqual([...readHappened({})],[]);for(const x of [null,[],{value:{}},{value:Array(5001).fill(null)}])assert.throws(()=>readHappened(x),{code:"invalid"});
  assert.equal(readHappened({value:[act(ADDED,0,"<b>\u202egnp.exe")]})[0].item.name,"<b>gnp.exe");
});
test("only the own space is asked about, in English",async()=>{
  const calls=[],client=createGraphClient({origin:"https://drive.example.test",token:"fixture.test-token",accountWrites:true,fetcher:async(url,o)=>{calls.push([decodeURIComponent(new URL(url).search),o.headers["Accept-Language"]]);return new Response(JSON.stringify(url.endsWith("/me/drives")?{value:[{id:"s$a",name:"Me",driveType:"personal",root:{id:"s$a"}},{id:"s$t",name:"T",driveType:"project",root:{id:"s$t"}}]}:{value:[act(ADDED,0,"a")]}),{headers:{"Content-Type":"application/json"}});}});
  await client.listSpaces();assert.equal((await client.happened("s$a")).length,1);assert.deepEqual(calls.at(-1),["?kql=itemid:s$a!a AND depth:-1 AND limit:"+MAX_HAPPENED+" AND sort:desc","en"]);await assert.rejects(client.happened("s$t"),{code:"denied"});
});
