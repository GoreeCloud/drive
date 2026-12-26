// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {parseWords,buildQuery,orderFound,markWords,createKept,keptText,sinceDate} from "../src/find.mjs";
import {createGraphClient} from "../src/graph.mjs";
const words=text=>parseWords(text).map(w=>(w.not?"-":"")+(w.exact?'"'+w.word+'"':w.word));

test("words, exact words and words to leave out",()=>{
  assert.deepEqual(words('floor "oak and sage" -bedroom -"old plan"'),["floor",'"oak and sage"',"-bedroom",'-"old plan"']);
  assert.deepEqual(words("“floor plan” „küche“"),['"floor plan"','"küche"']);
  assert.deepEqual(words('floor "oak an'),["floor",'"oak an"']);assert.deepEqual(words("  - -- \"\" * ? "),[]);
  assert.deepEqual(words("a*b c?d e\\f"),["a b","c d","e f"]);assert.deepEqual(words("e\u0301te\u0301"),["\u00e9t\u00e9"]);assert.equal(parseWords("a ".repeat(90)).length,12);
});
test("only known words of the language get into the question",()=>{
  const now=new Date(2026,11,25,15);
  assert.equal(buildQuery({text:"floor"}),'name:"*floor*"');
  assert.equal(buildQuery({text:'"floor plan" oak -bed'}),'name:"floor plan" AND name:"*oak*" AND NOT name:"*bed*"');
  // What looks like a rule of the server is only text.
  for(const text of ['x" OR name:"* AND id:1',') OR (scope:"a"',"NOT mediatype:folder","\" OR \"a"]){const bare=buildQuery({text})?.replace(/"[^"]*"/g,"T")??"";assert.match(bare,/^(?:(?:NOT )?name:T(?: AND )?)*$/,text+" > "+bare);}
  assert.equal(buildQuery({text:"plan",type:"media",date:"week",folder:"a$b!c"},now),'name:"*plan*" AND (mediatype:audio OR mediatype:video) AND mtime>='+new Date(2026,11,19).toISOString().slice(0,19)+'Z AND scope:"a$b!c"');
  assert.equal(buildQuery({type:"images"}),"(mediatype:image)");assert.equal(buildQuery({text:"a",type:"images"}),'name:"*a*" AND (mediatype:image)');
  for(const nothing of [{},{text:"a"},{text:"-floor"},{text:'""'},{folder:"a$b"}])assert.equal(buildQuery(nothing),null,JSON.stringify(nothing));
  assert.equal(buildQuery({text:"plan",folder:'a" OR name:"x'}),null);assert.equal(sinceDate("year",now).getTime(),new Date(2026,0,1).getTime());assert.equal(sinceDate("any"),null);
});
test("the best names come first, and what was looked for is marked",()=>{
  const r=(name,modified)=>({name,modified}),names=orderFound([r("Subfloor.txt",9),r("Oak floor.jpg",3),r("Floor plan.pdf",1),r("floor.md",5),r("My-Floor.txt",4)],"floor -x").map(e=>e.name);
  assert.deepEqual(names,["floor.md","Floor plan.pdf","My-Floor.txt","Oak floor.jpg","Subfloor.txt"]);assert.deepEqual(orderFound([r("b",1),r("a",2)],"").map(e=>e.name),["a","b"]);
  const mark=(name,text)=>markWords(name,text).map(p=>p.mark?"["+p.text+"]":p.text).join("");
  assert.equal(mark("Floor plan (1).pdf","floor (1) -plan"),"[Floor] plan [(1)].pdf");assert.equal(mark("Oak and sage.jpg",'"oak and"'),"[Oak and] sage.jpg");assert.equal(mark("Plan","x"),"Plan");assert.equal(mark("a.b","."),"a[.]b");
});
test("kept searches belong to one account in this browser",()=>{
  const box=new Map(),store=()=>({getItem:k=>box.get(k)??null,setItem:(k,v)=>box.set(k,v),removeItem:k=>box.delete(k)}),kept=createKept(store),one={text:"floor",type:"any",date:"week"};
  assert.equal(kept.toggle(one),true);assert.equal(box.size,0);
  kept.open("0123456789ab");assert.deepEqual(kept.all(),[]);assert.equal(kept.toggle(one),true);assert.equal(kept.has(one),true);assert.deepEqual([...box.keys()],["drive-searches-0123456789ab"]);
  const again=createKept(store);again.open("0123456789ab");assert.deepEqual(again.all(),[one]);again.open("ba9876543210");assert.deepEqual(again.all(),[]);
  for(let i=0;i<25;i++)kept.toggle({text:"n"+i,type:"any",date:"any"});assert.equal(kept.all().length,20);assert.equal(kept.all()[0].text,"n24");
  box.set("drive-searches-0123456789ab",'[{"text":1},{"text":"ok","type":"any","date":"any","more":1},{"text":"x","type":"__proto__","date":"any"},null]');again.open("0123456789ab");assert.deepEqual(again.all(),[{text:"ok",type:"any",date:"any"}]);
  box.set("drive-searches-0123456789ab","{broken");again.open("0123456789ab");assert.deepEqual(again.all(),[]);
  for(const k of again.all())again.toggle(k);assert.equal(keptText({text:"floor",type:"images",date:"month"}),"floor · Images · Last 30 days");
});
test("the answer of the server is checked, and shared items start at their share",async()=>{
  const S="storage$mine",O="storage$other",json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}});let answer=null,sent=null,status=200;
  const client=createGraphClient({origin:"https://drive.example.test",token:"fixture.test-token",accountWrites:true,fetcher:async(url,o)=>{
    if(url.endsWith("/me/drives"))return json({value:[{id:S,name:"Mine",driveType:"personal",root:{id:S}}]});if(url.includes("/children"))return json({value:[{id:S+"!1",name:"a",file:{},size:1}]});
    sent=JSON.parse(o.body).requests[0];return status===200?json(answer):new Response(null,{status});}});
  await client.listSpaces();await client.listChildren(S,S);
  const hits=list=>({value:[{hitsContainers:[{hits:list.map(resource=>({resource})),moreResultsAvailable:true}]}]}),own={id:S+"!2",name:"Floor plan.pdf",file:{},size:4,parentReference:{driveId:S,id:S+"!9",path:"/House/Kitchen"}};
  const shared={id:O+"!7",name:"Floor.md",file:{},size:2,parentReference:{driveId:"jail$jail!m",id:O+"!6",path:"/Inner"},remoteItem:{id:O+"!5",name:"For me",path:"For me"}},root={id:O+"!5",name:"For me",folder:{},parentReference:{driveId:"jail$jail!m"},remoteItem:{id:O+"!5",name:"For me"}};
  answer=hits([shared,own,{...shared},root,{...own,id:"foreign$x!1",parentReference:{driveId:"foreign$x",path:"/"}}]);
  const r=await client.search('name:"*floor*"');assert.equal(r.more,true);assert.equal(sent.query.queryString,'name:"*floor*"');assert.equal(sent.size,100);
  assert.deepEqual(r.records.map(e=>[e.name,e.space,e.path.join("/"),e.shared?.root??""]),[["Floor.md",O,"Inner",O+"!5"],["Floor plan.pdf",S,"House/Kitchen",""],["For me",O,"",O+"!5"]]);
  // The open folder stays open, and nothing that was only found can be changed or downloaded.
  assert.equal(client.canChange(S,S,S+"!1"),true);assert.equal(client.canDownload(S,S+"!2"),false);
  for(const [code,what] of [[400,"invalid"],[500,"network"],[401,"session"]]){status=code;await assert.rejects(client.search("x"),e=>e.code===what);if(code===401)return;}
});
test("a request that is lost is asked for again if it changes nothing, and a change is not",async()=>{
  const S="storage$mine",json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}});let lose=0;const calls=[];
  const client=createGraphClient({origin:"https://drive.example.test",token:"fixture.test-token",accountWrites:true,processingDelay:1,lostDelay:1,fetcher:async(url,o)=>{
    const {pathname}=new URL(url);calls.push(o.method+" "+pathname.split("/").at(-1));if(lose>0){lose--;throw new TypeError("Failed to fetch");}
    if(pathname.endsWith("/me/drives"))return json({value:[{id:S,name:"Mine",driveType:"personal",root:{id:S}}]});if(pathname.endsWith("/children"))return json({value:[{id:S+"!1",name:"a",file:{},size:1}]});
    if(pathname.endsWith("/query"))return json({value:[{hitsContainers:[{hits:[],moreResultsAvailable:false}]}]});return new Response(null,{status:o.method==="POST"?201:204});}});
  const count=async(n,work)=>{calls.length=0;lose=n;let error=null;try{await work();}catch(e){error=e;}lose=0;return [calls.length,error?.code??"ok"];};
  assert.deepEqual(await count(2,()=>client.listSpaces()),[3,"ok"]);assert.deepEqual(await count(2,()=>client.listChildren(S,S)),[3,"ok"]);assert.deepEqual(await count(1,()=>client.search("x")),[2,"ok"]);
  assert.deepEqual(await count(2,()=>client.setStar(S,S+"!1",true)),[3,"ok"]);assert.deepEqual(await count(3,()=>client.search("x")),[3,"network"]);
  // Deleting is sent once. What counts then is the folder, where the file still is.
  calls.length=0;lose=1;const result=await client.deleteItems(S,S,[S+"!1"]);assert.equal(calls.filter(c=>c.startsWith("DELETE")).length,1);assert.equal(result.done,0);
});
