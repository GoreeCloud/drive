// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createPictures,hasPicture} from "../dist/pictures.mjs";
import {createGraphClient} from "../src/graph.mjs";
const err=code=>Object.assign(Error(code),{code}),settle=async()=>{for(let i=0;i<30;i++)await null;};
const record=(id,more)=>({id,name:id+".jpg",kind:"file",size:9,...more});
function setup(answers={},options={}){
  const f={asked:[],shown:[],dropped:[],observed:new Set(),open:[]};let report;
  f.pictures=createPictures({wait:async()=>{},makeUrl:blob=>"url:"+blob,dropUrl:u=>f.dropped.push(u),...options,
    watch:callback=>{report=callback;return {observe:n=>f.observed.add(n),unobserve:n=>f.observed.delete(n)};},
    load:async(r,size,signal)=>{f.asked.push(r.id+" "+size);const a=answers[r.id];
      if(a==="wait")await new Promise((ok,no)=>{f.open.push(ok);signal.addEventListener("abort",()=>no(err("network")));});
      else if(Array.isArray(a)&&a.length)throw err(a.shift());
      return r.id;}});
  f.add=(id,size=[1,1],more)=>f.pictures.add("node "+id,record(id,more),size,url=>f.shown.push(id+"="+url));
  f.see=(ids,isIntersecting=true)=>{report(ids.map(id=>({target:"node "+id,isIntersecting})));return settle();};
  return f;
}
test("only pictures that the server can read are asked for",()=>{
  for(const name of ["a.jpg","a.JPEG","a.png","a.webp","a.gif","a.tiff"])assert.ok(hasPicture({kind:"file",name,size:5}),name);
  for(const r of [{name:"a.heic"},{name:"a.svg"},{name:"a.mp4"},{name:"jpg"},{name:"a.jpg",size:0},{name:"a.jpg",size:null},{name:"a.jpg",size:50000001},{name:"a.jpg",kind:"folder"}])assert.ok(!hasPicture({kind:"file",size:5,...r}),JSON.stringify(r));
});
test("only what is on the screen is loaded, two at a time, and only once",async()=>{
  const f=setup({a:"wait",b:"wait",c:"wait"});for(const id of ["a","b","c","d"])f.add(id);
  assert.deepEqual(f.asked,[]);
  await f.see(["a","b","c","d"]);assert.deepEqual(f.asked,["a 1,1","b 1,1"]);
  await f.see(["c"],false);f.open[0]();await settle();
  assert.deepEqual(f.asked,["a 1,1","b 1,1","d 1,1"]);assert.deepEqual(f.shown,["a=url:a","d=url:d"]);
  f.shown.length=0;f.add("a");assert.deepEqual(f.shown,["a=url:a"]);
  f.add("a",[2,2]);await f.see(["a"]);assert.equal(f.asked.at(-1),"a 2,2");
  f.open[1]();f.open[2]();await settle();
  f.add("d",[1,1],{modified:5});await f.see(["d"]);assert.equal(f.asked.filter(x=>x==="d 1,1").length,2);
});
test("a busy server is asked again, a refusal is remembered, an outage is not",async()=>{
  const f=setup({a:["busy","busy"],b:["denied"],c:["network"],d:Array(9).fill("busy")});
  for(const id of ["a","b","c","d"])f.add(id);
  await f.see(["a","b","c","d"]);await settle();
  assert.deepEqual(f.shown,["a=url:a"]);assert.equal(f.asked.filter(x=>x[0]==="d").length,6);assert.equal(f.observed.size,0);
  f.asked.length=0;for(const id of ["b","c"])f.add(id);await f.see(["b","c"]);assert.deepEqual(f.asked,["c 1,1"]);assert.equal(f.shown.at(-1),"c=url:c");
});
test("another folder stops what is running, and sign-out forgets everything",async()=>{
  const f=setup({a:"wait",b:"wait"});f.add("a");f.add("b");await f.see(["a","b"]);
  f.pictures.restart();await settle();assert.deepEqual(f.shown,[]);assert.equal(f.observed.size,0);
  f.add("c");f.add("d");await f.see(["c","d"]);assert.deepEqual(f.shown,["c=url:c","d=url:d"]);
  f.pictures.clear();assert.deepEqual(f.dropped,["url:c","url:d"]);
  f.add("c");await f.see(["c"]);assert.equal(f.asked.filter(x=>x==="c 1,1").length,2);
});
test("old previews make room for new ones",async()=>{
  const f=setup({},{most:2});for(const id of ["a","b","c"]){f.add(id);await f.see([id]);}
  assert.deepEqual(f.dropped,["url:a"]);
});

const origin="https://drive.example.test",space="storage$space",json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json"}});
async function client(answers,{writes=true}={}){
  const calls=[],c=createGraphClient({origin,token:"fixture.test-token",accountWrites:writes,fetcher:async(url,o)=>{
    const path=decodeURIComponent(url.slice(origin.length));calls.push([o.method,path,o.body]);
    if(path==="/graph/v1.0/me/drives")return json({value:[{id:space,name:"Mine",driveType:"personal",root:{id:space}}]});
    if(path.includes("/children")){const id=/items\/(.+)\/children/.exec(path)[1];return json({value:id===space?[{id:space+"!p",name:"p.jpg",file:{},size:5,"@libre.graph.me.following":true},{id:space+"!d",name:"Trips",folder:{},"@libre.graph.me.following":false}]:id===space+"!d"?[{id:space+"!e",name:"Rome",folder:{}}]:[]});}
    const a=answers.shift();if(a instanceof Error)throw a;return a;
  }});
  await c.listSpaces();const records=await c.listChildren(space,space);calls.length=0;return {c,calls,records};
}
const code=x=>e=>e.code===x,image=(type="image/jpeg",bytes=4)=>new Response(new Uint8Array(bytes),{headers:{"Content-Type":type}});
test("a preview is asked for by identity, and only for files of the open folder",async()=>{
  const {c,calls}=await client([image(),image("image/svg+xml"),image("text/html"),image("image/png",2*1024*1024+1),new Response(null,{status:403}),new Response(null,{status:429}),new Response(null,{status:500})]);
  const get=(id=space+"!p")=>c.picture(space,id,[128,96]);
  const blob=await get();assert.equal(blob.type,"image/jpeg");assert.equal(blob.size,4);
  assert.deepEqual(calls[0].slice(0,2),["GET","/dav/spaces/storage$space!p?preview=1&x=128&y=96&processor=thumbnail"]);
  for(const want of ["denied","denied","denied","denied","busy","network"])await assert.rejects(get(),code(want));
  for(const id of [space+"!d",space+"!x"])await assert.rejects(get(id),code("stale"));
  assert.equal(calls.length,7);
});
test("a preview does not get in the way of a listing",async()=>{
  const {c}=await client([image()]);
  const [blob,list]=await Promise.all([c.picture(space,space+"!p",[1,1]),c.readQuota(space).then(()=>c.listChildren(space,space))]);
  assert.equal(blob.size,4);assert.equal(list.length,2);
});
test("stars are read with the listing, and set and removed by identity",async()=>{
  const s=status=>new Response(null,{status}),{c,calls,records}=await client([s(201),s(204),s(400),s(500),s(403)]);
  assert.deepEqual(records.map(r=>r.starred),[true,undefined]);
  await c.setStar(space,space+"!d",true);await c.setStar(space,space+"!p",false);
  // A star that is not there any more counts as removed.
  await c.setStar(space,space+"!p",false);
  await assert.rejects(c.setStar(space,space+"!d",true),code("network"));await assert.rejects(c.setStar(space,space+"!d",true),code("denied"));
  assert.deepEqual(calls.slice(0,2).map(x=>x.slice(0,2)),[["POST","/graph/v1.0/me/drive/items/storage$space!d/follow"],["DELETE","/graph/v1.0/me/drive/following/storage$space!p"]]);
  assert.equal(c.canStar(space,space+"!unknown"),false);assert.equal(c.canStar("other",space+"!d"),false);
  await assert.rejects(c.setStar(space,space+"!unknown",true),code("denied"));assert.equal(calls.length,5);
  assert.equal((await client([],{writes:false})).c.canStar(space,space+"!d"),false);
});
const hit=(id,path,more)=>({resource:{id:space+"!"+id,name:id,size:3,file:{},"@libre.graph.me.following":true,parentReference:{driveId:space,path},...more}});
const found=(hits,more=false)=>json({value:[{hitsContainers:[{hits,moreResultsAvailable:more}]}]});
test("starred items are listed with their place and can be opened",async()=>{
  const {c,calls}=await client([found([hit("a.jpg","/Trips/Rome"),hit("Rome","/Trips",{file:undefined,folder:{}}),hit("top.txt","/"),
    // Not a star of this person, a share, another space, a made-up identity.
    hit("n","/",{"@libre.graph.me.following":false}),hit("r","/",{remoteItem:{id:"x"}}),hit("o","/",{parentReference:{driveId:"other",path:"/"}}),hit("m","/",{id:"else$where!m"})],true)]);
  const list=await c.listStarred();
  assert.deepEqual(list.map(r=>[r.name,r.kind,r.path.join("/"),r.space]),[["a.jpg","file","Trips/Rome",space],["Rome","folder","Trips",space],["top.txt","file","",space]]);
  assert.equal(list.more,true);assert.deepEqual(calls[0].slice(0,2),["POST","/graph/v1beta1/search/query"]);assert.equal(JSON.parse(calls[0][2]).requests[0].query.queryString,"is:favorite");
  assert.equal(c.canDownload(space,space+"!a.jpg"),true);assert.equal(c.canStar(space,space+"!Rome"),true);assert.equal(c.canUpload(space,space),false);assert.equal(c.canChange(space,space,space+"!a.jpg"),false);
  assert.deepEqual(await c.findPath(space,["Trips","Rome"]),[{id:space+"!d",name:"Trips"},{id:space+"!e",name:"Rome"}]);
  await assert.rejects(c.findPath(space,["Trips","Gone"]),code("conflict"));
  assert.equal(c.canDownload(space,space+"!a.jpg"),false);
});
test("a strange list of starred items is refused",async()=>{
  for(const body of [null,{},{value:[]},{value:[{hitsContainers:[]}]},{value:[{hitsContainers:[{hits:{}}]}]},{value:[{hitsContainers:[{hits:[hit("a",undefined)]}]}]},{value:[{hitsContainers:[{hits:[hit("a","/"),hit("a","/")]}]}]},{value:[{hitsContainers:[{hits:Array.from({length:501},(_,i)=>hit("i"+i,"/"))}]}]}]){
    const {c}=await client([json(body)]);await assert.rejects(c.listStarred(),code("invalid"),JSON.stringify(body)?.slice(0,60));
  }
  const {c}=await client([json({value:[{hitsContainers:[{total:0}]}]})]);assert.deepEqual([...await c.listStarred()],[]);
});
test("recent files are asked for newest first, without folders",async()=>{
  const no={"@libre.graph.me.following":false},{c,calls}=await client([found([hit("new.jpg","/Trips",no),hit("Trips","/",{...no,file:undefined,folder:{}}),hit("old.txt","/")],true)]);
  const list=await c.listRecent(),[{requests:[request]}]=[JSON.parse(calls[0][2])];
  assert.deepEqual(list.map(r=>[r.name,r.path.join("/"),r.starred===true]),[["new.jpg","Trips",false],["old.txt","",true]]);
  assert.deepEqual(request,{entityTypes:["driveItem"],from:0,query:{queryString:"type:file"},size:100,sortProperties:[{name:"lastModifiedDateTime",isDescending:true}]});
  assert.equal(c.canDownload(space,space+"!new.jpg"),true);assert.equal(c.canStar(space,space+"!new.jpg"),true);assert.equal(c.canChange(space,space,space+"!new.jpg"),false);
});
