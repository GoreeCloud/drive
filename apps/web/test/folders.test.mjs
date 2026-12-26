// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createGraphClient} from "../src/graph.mjs";
import {MAX_DEPTH,fromEntries,fromPicker} from "../src/folders.mjs";
const file=(name,path)=>{const f=new File(["x"],name);if(path)Object.defineProperty(f,"webkitRelativePath",{value:path});return f;};
const F=(name,broken)=>({name,isFile:true,isDirectory:false,file:(ok,no)=>broken?no(new DOMException("gone","NotFoundError")):ok(file(name))});
// Hands over two entries at a time, as browsers do with a hundred.
const D=(name,...children)=>({name,isFile:false,isDirectory:true,createReader(){const left=[...children];return {readEntries:ok=>ok(left.splice(0,2))};}});
const shape=found=>found.map(f=>[...f.folders,f.file?.name??"(empty)"].join("/"));

test("a picked folder keeps its structure, without leftovers of the system",()=>{
  const found=fromPicker([file("a.jpg","Trip/a.jpg"),file("b.jpg","Trip/Day 1/b.jpg"),file(".DS_Store","Trip/.DS_Store"),file("Thumbs.db","Trip/Day 1/Thumbs.db")]);
  assert.deepEqual(shape(found),["Trip/a.jpg","Trip/Day 1/b.jpg"]);
  assert.deepEqual(shape(fromPicker([file(".DS_Store")])),[".DS_Store"]);
  assert.throws(()=>fromPicker([file("x","a/".repeat(MAX_DEPTH+1)+"x")]),e=>e.code==="invalid");
});
test("dropped folders are read completely, files before folders, empty ones too",async()=>{
  const found=await fromEntries([D("Trip",D("Day 1",F("1"),F("2"),F("3"),F("4"),F("5")),F("a"),D("Nothing"),F("desktop.ini"),F("b")),F("single")],100);
  assert.deepEqual(shape(found),["Trip/a","Trip/b","Trip/Day 1/1","Trip/Day 1/2","Trip/Day 1/3","Trip/Day 1/4","Trip/Day 1/5","Trip/Nothing/(empty)","single"]);
  let deep=F("x");for(let i=0;i<=MAX_DEPTH;i++)deep=D("d",deep);
  await assert.rejects(fromEntries([deep],100),e=>e.code==="invalid"&&/levels/.test(e.message));
  // A folder that cannot be read is not uploaded in part.
  await assert.rejects(fromEntries([D("Trip",F("a"),F("b",true))],100),e=>e.code==="invalid"&&/Nothing was uploaded/.test(e.message));
  assert.ok((await fromEntries([D("Many",...Array.from({length:50},(_,i)=>F("f"+i)))],10)).length<=11);
});

const origin="https://drive.example.test",space="storage$space";
const json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}});
// A small server which knows folders by their full path.
async function setup({refuse=()=>0}={}){
  const faults=[],tree=new Map([["",{id:space}]]),log=[];let n=0;
  const add=(path,kind="folder")=>{tree.set(path,{id:space+"!n"+(++n),kind});return tree.get(path).id;};
  const byId=id=>[...tree].find(([,v])=>v.id===id)?.[0];
  const client=createGraphClient({origin,token:"fixture.test-token",accountWrites:true,processingDelay:1,fetcher:async(url,o)=>{
    const p=decodeURIComponent(new URL(url).pathname);
    if(p.endsWith("/me/drives"))return json({value:[{id:space,name:"Mine",root:{id:space}}]});
    const kind=o.method==="MKCOL"?"MKCOL":"list",where=kind==="MKCOL"?/^\/dav\/spaces\/([^/]+)\/(.+)$/.exec(p):/items\/(.+)\/children$/.exec(p);
    const parent=byId(where[1]);log.push(kind+" "+(kind==="MKCOL"?parent+"/"+where[2]:parent||"/"));
    const fault=faults[0]?.at===kind?faults.shift():null;
    if(fault&&!fault.after)throw Error("network changed");
    const status=refuse(kind,parent);if(status)return new Response(null,{status});
    if(kind==="MKCOL"){
      const path=parent+"/"+where[2],there=tree.has(path);if(!there)add(path);
      if(fault)throw Error("answer lost");
      return new Response(null,{status:there?405:201});
    }
    return json({value:[...tree].filter(([k])=>k&&k.slice(0,k.lastIndexOf("/"))===parent).map(([k,v])=>({id:v.id,name:k.slice(k.lastIndexOf("/")+1),...(v.kind==="folder"?{folder:{}}:{file:{},size:1})}))});
  }});
  await client.listSpaces();await client.listChildren(space,space);log.length=0;
  return {client,tree,add,log,faults,open:(names,known=new Map())=>client.openPath(space,space,names,known)};
}
test("missing folders are created once, existing ones are used",async()=>{
  const f=await setup(),old=f.add("/trip");await f.client.listChildren(space,space);f.log.length=0;
  const known=new Map();
  assert.equal(await f.open(["Trip","Day 1"],known),f.tree.get("/trip/Day 1").id);assert.equal(f.tree.get("/trip").id,old);
  assert.equal(f.log.filter(l=>l.startsWith("MKCOL")).length,1);assert.equal(f.client.canUpload(space,f.tree.get("/trip/Day 1").id),true);
  f.log.length=0;assert.equal(await f.open(["Trip","Day 1"],known),f.tree.get("/trip/Day 1").id);assert.deepEqual(f.log,[]);
  await f.open(["Trip","Day 2"],known);assert.equal(f.log.filter(l=>l.startsWith("MKCOL")).length,1);
  assert.equal(await f.open([],known),space);
});
test("a lost answer is looked up, and never makes a second folder",async()=>{
  // A list that is lost once is asked for again; only when that is no use the work stops.
  const once=await setup();once.faults.push({at:"list"});await once.client.listSpaces();assert.equal(await once.open(["New"],new Map()),once.tree.get("/New").id);assert.equal(once.log.filter(l=>l.startsWith("MKCOL")).length,1);
  for(const faults of [[{at:"MKCOL",after:true}],[{at:"MKCOL"}],[{at:"list"},{at:"list"},{at:"list"}]]){
    const f=await setup(),known=new Map();f.faults.push(...faults);await f.client.listSpaces();
    await assert.rejects(f.open(["New"],known),e=>e.code==="network");
    assert.equal(await f.open(["New"],known),f.tree.get("/New").id);assert.equal([...f.tree.keys()].length,2);
  }
});
test("a folder that cannot be used is asked for only once",async()=>{
  const f=await setup(),known=new Map();f.add("/Notes","file");
  await assert.rejects(f.open(["Notes","x"],known),e=>e.code==="conflict"&&/a file has this name/.test(e.message));
  await assert.rejects(f.open(["bad:name"],known),e=>e.code==="invalid"&&/bad:name/.test(e.message));
  f.log.length=0;for(const names of [["Notes"],["Notes","y"],["bad:name","z"]])await assert.rejects(f.open(names,known));
  assert.deepEqual(f.log,[]);
  const g=await setup({refuse:kind=>kind==="MKCOL"?403:0}),other=new Map();
  await assert.rejects(g.open(["New"],other),e=>e.code==="denied");g.log.length=0;await assert.rejects(g.open(["New"],other));assert.deepEqual(g.log,[]);
});
