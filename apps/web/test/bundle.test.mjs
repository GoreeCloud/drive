// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {crc32} from "node:zlib";
import {spawnSync} from "node:child_process";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createCrc,cleanName,namePaths,createZip,buildBundle} from "../src/bundle.mjs";
import {createGraphClient} from "../src/graph.mjs";
const bytes=(n,seed=1)=>Uint8Array.from({length:n},(_,i)=>(i*31+(i>>8)*7+seed)&255);
test("the checksum equals the one of zlib, in pieces of any size",()=>{
  for(const n of [0,1,3,4,5,255,4099,70001]){
    const data=bytes(n,n),crc=createCrc();
    for(let i=0,step=1;i<n;i+=step,step=step*3%97+1)crc.update(data.subarray(i,Math.min(n,i+step)));
    assert.equal(crc.value(),crc32(data),String(n));
  }
});
test("names can be unpacked everywhere and never leave their folder",()=>{
  for(const [name,want] of [["a.txt","a.txt"],["..","file"],[".","file"],["../../x",".._.._x"],["a/b\\c:d","a_b_c_d"],["CON.txt","_CON.txt"],["nul","_nul"],["dot. ","dot"],[".env",".env"],["\u0000\u001f","__"],["e\u0301.txt","é.txt"]])assert.equal(cleanName(name),want,JSON.stringify(name));
  const long=cleanName("x".repeat(400)+".jpeg");assert.equal(long.length,180);assert.ok(long.endsWith(".jpeg"));
});
test("names that meet get a number, each folder on its own",()=>{
  const f=(name,parent=null)=>({name,parent}),d=(name,parent=null)=>({name,parent,folder:true});
  assert.deepEqual(namePaths([d("Trip"),d("trip"),f("a.txt"),f("A.TXT"),f("a?.txt"),f("a*.txt"),f("a.txt",0),f("a.txt",1),d("In",0),f("b",8),f("a (2).txt")]),
    ["Trip","trip (2)","a.txt","A (2).TXT","a_.txt","a_ (2).txt","Trip/a.txt","trip (2)/a.txt","Trip/In","Trip/In/b","a (2) (2).txt"]);
});
// Another implementation has to be able to read it.
const PY=`import sys,json,zipfile
z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None
print(json.dumps([[i.filename,i.is_dir(),i.file_size,sum(z.read(i))%65521,list(i.date_time)] for i in z.infolist()]))`;
async function unpack(blob){
  const dir=await mkdtemp(join(tmpdir(),"drive-zip-")),path=join(dir,"x.zip");
  try{await writeFile(path,Buffer.from(await blob.arrayBuffer()));const r=spawnSync("python3",["-I","-c",PY,path],{encoding:"utf8"});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);}
  finally{await rm(dir,{recursive:true});}
}
const sum=data=>data.reduce((a,b)=>a+b,0)%65521;
test("Python reads names, folders, dates and content",async()=>{
  const when=new Date(2026,11,23,9,41,10).getTime(),zip=createZip(),data=bytes(70001);
  const crc=createCrc();crc.update(data);
  zip.folder("Reise nach Köln",when);zip.file("Reise nach Köln/写真 🏖.jpg",new Blob([data]),crc.value(),when);zip.file("leer.txt",new Blob([]),0,0);
  assert.deepEqual(await unpack(zip.finish()),[["Reise nach Köln/",true,0,0,[2026,12,23,9,41,10]],["Reise nach Köln/写真 🏖.jpg",false,70001,sum(data),[2026,12,23,9,41,10]],["leer.txt",false,0,0,[1980,1,1,0,0,0]]]);
  assert.deepEqual(await unpack(createZip().finish()),[]);
});
test("what does not fit into a ZIP file is refused",()=>{
  const zip=createZip();
  assert.throws(()=>zip.file("a",{size:0xffffffff},0,0),RangeError);assert.throws(()=>zip.file("a".repeat(65536),new Blob([]),0,0),RangeError);
});
const plan=[{name:"In",folder:true,parent:null,modified:0},{id:"a",name:"a.bin",size:5000,parent:0},{id:"b",name:"b.bin",size:0,parent:null},{id:"c",name:"a.bin",size:300,parent:null}];
const content={a:bytes(5000),b:bytes(0),c:bytes(300,9)},wait=async()=>{};
const fault=(code,message="Broken.")=>Object.assign(Error(message),{code});
test("files are fetched one after another and end up in one archive",async()=>{
  const told=[],asked=[],blob=await buildBundle(plan,{wait,onProgress:p=>told.push([p.file,p.files,p.received,p.total]),download:async(e,tell)=>{asked.push(e.id);if(e.id==="a")tell({received:2500});return new Blob([content[e.id]]);}});
  assert.deepEqual(asked,["a","b","c"]);
  assert.deepEqual((await unpack(blob)).map(x=>x.slice(0,4)),[["In/",true,0,0],["In/a.bin",false,5000,sum(content.a)],["b.bin",false,0,0],["a.bin",false,300,sum(content.c)]]);
  assert.deepEqual(told,[[1,3,0,5300],[1,3,2500,5300],[2,3,5000,5300],[3,3,5000,5300]]);
});
test("a lost connection is tried again, everything else ends it without a file",async()=>{
  let left=3;const waits=[],ok=await buildBundle(plan,{wait:async ms=>waits.push(ms),download:async e=>{if(e.id==="c"&&left-->0)throw fault("network");return new Blob([content[e.id]]);}});
  assert.equal((await unpack(ok)).length,4);assert.deepEqual(waits,[1000,3000,8000]);
  await assert.rejects(buildBundle(plan,{wait,download:async()=>{throw fault("network");}}),e=>e.code==="network"&&/“a\.bin” could not be downloaded, so nothing was saved\. Broken\./.test(e.message));
  let tries=0;await assert.rejects(buildBundle(plan,{wait,download:async()=>{tries++;throw fault("denied");}}),e=>e.code==="denied");assert.equal(tries,1);
  await assert.rejects(buildBundle(plan,{wait,download:async()=>{throw fault("session","Over.");}}),e=>e.code==="session"&&e.message==="Over.");
});
test("cancelling stops between and during files",async()=>{
  for(const at of ["a","c"]){
    const stop=new AbortController(),asked=[];
    await assert.rejects(buildBundle(plan,{wait,signal:stop.signal,download:async e=>{asked.push(e.id);if(e.id===at){stop.abort();throw fault("network");}return new Blob([content[e.id]]);}}),e=>e.code==="cancelled");
    assert.equal(asked.at(-1),at);
  }
});

const origin="https://drive.example.test",S="storage$space",json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}});
const file=(id,size=3,name=id)=>({id:S+"!"+id,name,file:{},size}),folder=(id,name=id)=>({id:S+"!"+id,name,folder:{}});
async function setup(tree,{denied=[]}={}){
  const calls=[],c=createGraphClient({origin,token:"fixture.test-token",fetcher:async url=>{
    const path=decodeURIComponent(url.slice(origin.length));calls.push(path);
    if(path==="/graph/v1.0/me/drives")return json({value:[{id:S,name:"Mine",driveType:"personal",root:{id:S}}]});
    const id=/items\/(.+)\/children/.exec(path)?.[1];
    if(id)return denied.includes(id)?new Response(null,{status:403}):json({value:tree[id]??[]});
    return new Response("abc",{headers:{"Content-Type":"application/octet-stream","Content-Length":"3","OC-FileId":path.split("/").at(-1)}});
  }});
  await c.listSpaces();await c.listChildren(S,S);calls.length=0;
  return {c,calls,plan:(...ids)=>c.planBundle(ids.map(id=>({space:S,id:S+"!"+id})))};
}
const code=x=>e=>e.code===x;
test("a folder is planned with everything in it, and its files can then be read",async()=>{
  const f=await setup({[S]:[file("x"),folder("d","Trip"),file("other")],[S+"!d"]:[file("y",4),folder("e","Rome"),folder("empty")],[S+"!e"]:[file("z",3)]});
  assert.equal(f.c.canDownload(S,S+"!z"),false);
  const found=await f.plan("x","d");
  assert.deepEqual(found.map(e=>[e.name,e.parent,e.folder===true,e.size]),[["x",null,false,3],["Trip",null,true,undefined],["y",1,false,4],["Rome",1,true,undefined],["empty",1,true,undefined],["z",3,false,3]]);
  assert.equal((await f.c.download(S,S+"!z")).bytes,3);
  // The open folder stays open.
  assert.equal(f.c.canBundle([{space:S,id:S+"!other"}]),true);
});
test("only listed items are planned, and nothing beyond the limits",async()=>{
  const f=await setup({[S]:[file("x"),folder("d")]});
  for(const id of ["unknown","y"])await assert.rejects(f.plan(id),code("denied"));
  await assert.rejects(f.c.planBundle([]),code("denied"));await assert.rejects(f.c.planBundle([{space:"other$x",id:S+"!x"}]),code("denied"));assert.equal(f.calls.length,0);
  const G=1024**3,big=await setup({[S]:[folder("d")],[S+"!d"]:[file("a",G),file("b",G),file("c",1)]});await assert.rejects(big.plan("d"),e=>e.code==="invalid"&&/2 GB/.test(e.message));
  const many=await setup({[S]:[folder("d")],[S+"!d"]:Array.from({length:2001},(_,i)=>file("f"+String(i).padStart(5,"0"),0))});await assert.rejects(many.plan("d"),e=>e.code==="invalid"&&/2,000/.test(e.message));
  const deep={[S]:[folder("n0")]};for(let i=0;i<70;i++)deep[S+"!n"+i]=[folder("n"+(i+1))];await assert.rejects((await setup(deep)).plan("n0"),e=>/levels/.test(e.message));
  const odd=await setup({[S]:[folder("d")],[S+"!d"]:[{id:S+"!r",name:"Link",remoteItem:{},file:{}}]});await assert.rejects(odd.plan("d"),e=>e.code==="invalid"&&/“Link”/.test(e.message));
  const unknown=await setup({[S]:[folder("d")],[S+"!d"]:[{id:S+"!q",name:"Q",file:{}}]});await assert.rejects(unknown.plan("d"),e=>/size/.test(e.message));
  const shut=await setup({[S]:[folder("d")],[S+"!d"]:[folder("e","Locked")]},{denied:[S+"!e"]});await assert.rejects(shut.plan("d"),e=>e.code==="denied"&&/“Locked”/.test(e.message));
});
