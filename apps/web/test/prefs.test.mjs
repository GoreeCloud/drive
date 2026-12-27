// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createPrefs,freeName,reportText,readBuild,shortRevision,matches} from "../src/prefs.mjs";
import {createBatch,runBatch,summarize,describe} from "../src/batch.mjs";
import {organize} from "../src/organize.mjs";
import {createGraphClient} from "../src/graph.mjs";

test("settings keep only what differs from the usual, and take no other value",()=>{
  const box=new Map(),store=()=>({getItem:k=>box.get(k)??null,setItem:(k,v)=>box.set(k,v),removeItem:k=>box.delete(k)}),p=createPrefs(store);
  assert.deepEqual(["space","sort","folders","ends","ask","same"].map(p.get),["roomy","name",true,true,false,"version"]);assert.equal(box.size,0);
  p.set("sort","changed");p.set("ask",true);assert.deepEqual(JSON.parse(box.get("drive-settings")),{sort:"changed",ask:true});assert.equal(createPrefs(store).get("sort"),"changed");
  p.set("sort","name");p.set("ask",false);assert.equal(box.size,0);
  for(const [name,value] of [["sort","random"],["ask","yes"],["__proto__","x"],["other",1]])assert.throws(()=>p.set(name,value));assert.throws(()=>p.get("constructor"));
  for(const broken of ["{","null","[]",'{"sort":"random","ask":1,"space":"compact"}']){box.set("drive-settings",broken);const q=createPrefs(store);assert.equal(q.get("sort"),"name");assert.equal(q.get("ask"),false);assert.equal(q.get("space"),broken.includes("compact")?"compact":"roomy");}
  const none=createPrefs(()=>{throw Error("no store");});none.set("ends",false);assert.equal(none.get("ends"),false);
});
test("a second file gets the next free number before its end",()=>{
  const taken=names=>name=>names.includes(name.toLowerCase());
  assert.equal(freeName("Plan.pdf",taken(["plan.pdf"])),"Plan (2).pdf");assert.equal(freeName("Plan.pdf",taken(["plan.pdf","plan (2).pdf"])),"Plan (3).pdf");
  assert.equal(freeName("Notes",taken([])),"Notes (2)");assert.equal(freeName(".hidden",taken([])),".hidden (2)");assert.equal(freeName("a",()=>true),null);
});
test("a report holds what was written, and versions only if wanted",()=>{
  const build={revision:"a".repeat(40),built:"2026-12-25T20:00:00Z"},now=new Date("2026-12-26T03:04:05Z"),all=reportText({what:"Gray photo ",before:"",build,agent:"Browser/1",now});
  assert.equal(all,"GoreeCloud Drive: report of a problem\nWritten 2026-12-26 03:04 UTC\n\nWhat went wrong\nGray photo\n\nWhat I did before that\n(nothing written)\n\nVersions\nDrive on the web, revision "+"a".repeat(40)+", built 2026-12-25T20:00:00Z\nBrowser: Browser/1\n");
  assert.doesNotMatch(reportText({what:"x",before:"y",build,agent:null,now}),/revision|Browser/);
  assert.equal(shortRevision("a".repeat(40)),"aaaaaaaa");assert.equal(shortRevision("unknown"),null);
  assert.deepEqual(readBuild({revision:"unknown"}),{revision:"unknown",built:null});assert.deepEqual(readBuild({revision:"b".repeat(40),built:"yesterday"}),{revision:"b".repeat(40),built:null});for(const bad of [null,"x",{},{revision:"<b>"}])assert.equal(readBuild(bad),null);
});
test("a setting is found by any of its words",()=>{
  const e={title:"Ask before moving to the trash",text:"",more:"delete confirm"};assert.ok(matches(e,"TRASH ask"));assert.ok(matches(e,"delete"));assert.ok(!matches(e,"trash color"));
});
test("folders can be sorted among the files",()=>{
  const r=(name,kind)=>({name,kind,id:name,size:1}),list=[r("b","folder"),r("a.txt","file"),r("c.txt","file")];
  assert.deepEqual(organize(list,{}).map(e=>e.name),["b","a.txt","c.txt"]);assert.deepEqual(organize(list,{foldersFirst:false}).map(e=>e.name),["a.txt","b","c.txt"]);
});
test("what is in the way of an upload, and the same content is not sent twice",async()=>{
  const S="storage$mine",json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}}),sum=text=>createHash("sha1").update(text).digest("hex");let hashed=0,sums={plan:sum("hello")};
  const item=(id,name,size,more={file:{}})=>({id:S+"!"+id,name,size,eTag:'"'+id+'"',...more});
  const client=createGraphClient({origin:"https://drive.example.test",token:"fixture.test-token",accountWrites:true,processingDelay:1,fetcher:async(url,o)=>{
    if(url.endsWith("/me/drives"))return json({value:[{id:S,name:"Mine",driveType:"personal",root:{id:S}}]});
    if(url.includes("/children"))return json({value:[item("plan","Plan.txt",5),item("d","Folder",0,{folder:{}}),{...item("old","Old.txt",5),eTag:undefined}]});
    if(o.method==="PROPFIND"){hashed++;return new Response('<d:multistatus><d:response><oc:fileid>'+S+'!plan</oc:fileid><oc:checksum>SHA1:'+sums.plan+' ADLER32:00000000</oc:checksum></d:response></d:multistatus>',{status:207});}
    throw Error(o.method+url);}});
  await client.listSpaces();const file=(text,name)=>new File([text],name),at=async(text,name)=>{const {way,one}=await client.uploadPlace(S,S,file(text,name));return way+(one?":"+one.name:"");};
  await assert.rejects(client.uploadPlace(S,S,file("a","a")),e=>e.code==="denied");await client.listChildren(S,S);
  assert.equal(await at("hello","New.txt"),"new");assert.equal(await at("hello!","Plan.txt"),"version:Plan.txt");assert.equal(hashed,0);
  assert.equal(await at("hello","Plan.txt"),"same:Plan.txt");assert.equal(await at("jello","Plan.txt"),"version:Plan.txt");sums={plan:"nothing"};assert.equal(await at("hello","Plan.txt"),"version:Plan.txt");
  assert.equal(await at("hello","PLAN.txt"),"blocked:Plan.txt");assert.equal(await at("hello","Folder"),"blocked:Folder");assert.equal(await at("hello","Old.txt"),"blocked:Old.txt");
});
test("the queue says what became of each file",async()=>{
  const ends={same:{how:"same"},version:{how:"version"},both:{how:"both",as:"both (2)"}},run=async names=>{const b=createBatch(names.map(n=>new File(["x"],n)));await runBatch(b,{signal:new AbortController().signal,pending:()=>null,open:async()=>"f",start:async f=>ends[f.name]??null,resume:async()=>null,retryWait:async()=>{},onChange(){}});return b;};
  const all=await run(["a","same","version","both"]);assert.deepEqual(all.items.map(i=>describe(i)),["Uploaded","Already there, with the same content","Added as a new version","Uploaded as “both (2)”"]);
  assert.equal(summarize(all).text,"3 files uploaded and verified. 1 is a new version of what was there. 1 was already there, with the same content.");
  assert.equal(summarize(await run(["same"])).text,"Already there, with the same content: same");assert.equal(summarize(await run(["both"])).text,"Uploaded and verified as “both (2)”.");assert.equal(summarize(await run(["a"])).text,"Uploaded and verified: a");
  const some=await run(["a","same","b"]);some.items[2].state="failed";assert.match(summarize(some).text,/^2 of 3 files are in the folder now\. The upload list/);
  const twice=await run(["same","a"]);twice.items[1].how="same";assert.equal(summarize(twice).text,"All 2 files were already there, with the same content.");
});
test("an order from before keeps its meaning",()=>{
  for(const [before,sort,turn] of [["newest","changed",false],["oldest","changed",true],["reverse","name",true],["smallest","size",true],["size","size",false]]){
    const p=createPrefs(()=>({getItem:()=>JSON.stringify({sort:before,ends:false}),setItem(){},removeItem(){}}));assert.deepEqual([p.get("sort"),p.get("turn"),p.get("ends")],[sort,turn,false],before);
  }
});
