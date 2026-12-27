// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {readAnalytics,byKind,readUsage,writeUsage,noteUsage,lastYear,scaleTop,monthOf} from "../src/analytics.mjs";
import {createGraphClient} from "../src/graph.mjs";
const answer={state:"done",at:"2026-12-27T12:00:00Z",files:3,folders:1,bytes:30,incomplete:false,ends:[{end:"mov",files:1,bytes:20}],largest:[{id:"s$a!1",name:"x\u202e.mov",path:"Trips/Lake",size:20,modified:"2026-06-01T00:00:00Z"}],repeated:1,spare:5,groups:[{size:5,copies:2,items:[{id:"s$a!2",name:"a",path:"",size:5},{id:"s$a!3",name:"b",path:"T",size:5}]}]};

test("the answer of the server is read completely or not at all",()=>{
  const a=readAnalytics(answer);assert.equal(a.largest[0].name,"x\ufffd.mov");assert.deepEqual(a.largest[0].path,["Trips","Lake"]);assert.deepEqual(a.groups[0].items[0].path,[]);assert.equal("modified" in a.groups[0].items[0],false);assert.equal(readAnalytics({state:"counting"}),null);
  for(const bad of [null,{},{...answer,files:-1},{...answer,at:"x"},{...answer,ends:null},{...answer,largest:[{...answer.largest[0],id:"../x"}]},{...answer,groups:[{size:1,copies:1,items:{}}]},{...answer,largest:Array(201).fill(answer.largest[0])}])assert.throws(()=>readAnalytics(bad),{code:"invalid"});
});
test("kinds are summed, and what takes least is told together",()=>{
  const e=(end,bytes,files=1)=>({end,bytes,files});
  assert.deepEqual(byKind([e("mov",5),e("mp4",6),e("gmd",1),e("txt",2),e("",3),e("xyz",1),e("zip",0)]).map(k=>[k.name,k.type,k.bytes,k.files]),[["Videos","video",11,2],["Other files","file",4,2],["Documents","document",3,2]]);
  const few=byKind([e("mov",90),e("jpg",80),e("mp3",70),e("pdf",60),e("zip",5),e("js",4),e("bin",1)],4);assert.deepEqual(few.map(k=>k.name+k.bytes),["Videos90","Pictures80","Sound70","Other files70"]);assert.equal(few.reduce((n,k)=>n+k.files,0),7);
});
test("a month is noted when it tells something new, at most three years",()=>{
  const u=readUsage("2026-11:100000000000 bad 2026-13:1 2026-12:9999999999999999 2026-10:50 <x>");assert.deepEqual([...u],[["2026-10",50],["2026-11",1e11]]);assert.equal(writeUsage(u),"2026-10:50 2026-11:100000000000");
  assert.equal(noteUsage(u,1.005e11,"2026-11"),null);assert.equal(noteUsage(u,1.02e11,"2026-11").get("2026-11"),1.02e11);assert.equal(noteUsage(u,0,"2026-12").get("2026-12"),0);assert.equal(u.has("2026-12"),false);for(const odd of [-1,NaN,undefined,1e15])assert.equal(noteUsage(u,odd,"2027-01"),null);
  const many=new Map(Array.from({length:50},(_,i)=>[(2020+Math.floor(i/12))+"-"+String(i%12+1).padStart(2,"0"),i]));assert.equal(writeUsage(many).split(" ").length,36);assert.equal([...readUsage(writeUsage(many)).values()].at(-1),49);
  const year=lastYear(u,new Date(2026,11,31));assert.equal(year.length,12);assert.deepEqual(year.slice(-3).map(m=>m.bytes),[50,1e11,null]);assert.equal(monthOf(year[0].month),"2026-01");
});
test("the scale ends at a round number",()=>{for(const [b,top] of [[0,1],[1,1],[38e9,40e9],[41e9,60e9],[999e6,1e9],[1e9,1e9],[1.2e12,2e12]])assert.equal(scaleTop(b),top,String(b));});
test("counting is asked for the own space, and notes are written only when needed",async()=>{
  const S="s$a",calls=[];let status=202,body={state:"counting"},kept="";
  const client=createGraphClient({origin:"https://drive.example.test",token:"fixture.test-token",accountWrites:true,fetcher:async(url,o)=>{const path=decodeURIComponent(new URL(url).pathname);calls.push(o.method+" "+path);if(path.endsWith("/me/drives"))body={value:[{id:S,name:"Me",driveType:"personal",root:{id:S}},{id:"s$t",name:"T",driveType:"project",root:{id:"s$t"}}]};
    if(o.method==="PROPPATCH"){kept=/<g:usage>([^<]*)</.exec(o.body)[1];return new Response("<x/>",{status:207});}if(o.method==="PROPFIND"){assert.match(o.body,/<g:usage\/>/);return new Response("<d:response><g:usage>"+kept+"</g:usage></d:response>",{status:207});}
    return new Response(JSON.stringify(body),{status:path.endsWith("/analytics")?status:200,headers:{"Content-Type":"application/json"}});}});
  await client.listSpaces();body={state:"counting"};assert.equal(await client.analytics(S),null);status=200;body=answer;assert.equal((await client.analytics(S)).files,3);assert.equal(calls.at(-1),"GET /graph/v1beta1/me/drive/analytics");
  status=404;await assert.rejects(client.analytics(S),{code:"denied"});await assert.rejects(client.analytics("s$t"),{code:"denied"});await assert.rejects(client.noteUsage("s$t",5),{code:"denied"});
  assert.equal(await client.noteUsage(S,5e9),true);assert.equal(kept,monthOf()+":5000000000");const n=calls.length;assert.equal(await client.noteUsage(S,5e9),false);assert.equal(calls.length,n+1);
});
