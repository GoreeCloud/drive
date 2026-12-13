// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createGraphClient} from "../src/graph.mjs";

const origin="http://127.0.0.1:4321",token="fixture.test-token",sid="storage$space";
const space={id:sid,name:"Fixture",root:{id:sid}};
const rootPath="/graph/v1.0/drives/storage%24space/items/storage%24space/children";
const firstQuery="?gc-page-size=200",digest="a".repeat(64);
const cursor=(offset,hash=digest)=>firstQuery+"&gc-page-token="+offset+"."+hash;
const folder=(suffix,name="Folder")=>({id:sid+"!"+suffix,name,folder:{}});
const file=(suffix,name="File")=>({id:sid+"!"+suffix,name,file:{},size:3});
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
const page=(value,next)=>json(next===undefined?{value}:{value,"@odata.nextLink":next});
const spaces=()=>page([space]);
const code=expected=>error=>error.code===expected;
function fixture(...replies){
  const calls=[];
  const client=createGraphClient({origin,token,developmentWrites:true,fetcher:async(url,opts)=>{
    calls.push({url,opts});
    assert.equal(opts.headers.Authorization,"Bearer "+token);
    const reply=replies.shift();
    if(typeof reply==="function")return reply(url,opts);
    assert.ok(reply,"unexpected request");
    return reply;
  }});
  return {client,calls};
}
async function open(...replies){
  const f=fixture(spaces(),...replies);
  await f.client.listSpaces();
  return f;
}
test("pagination commits complete inventory only after the terminal page",async()=>{
  let client;
  const f=await open(page([folder("a"),file("b")],cursor(2)),()=>{
    assert.equal(client.canDownload(sid,sid+"!b"),false);
    assert.equal(client.canCreateFolder(sid,sid),false);
    return page([file("c")]);
  });
  client=f.client;
  assert.deepEqual((await client.listChildren(sid,sid)).map(r=>r.id),["a","b","c"].map(x=>sid+"!"+x));
  assert.equal(client.canDownload(sid,sid+"!b"),true);
  assert.equal(client.canDownload(sid,sid+"!c"),true);
  assert.equal(client.canCreateFolder(sid,sid),true);
  assert.deepEqual(f.calls.map(c=>c.url),[origin+"/graph/v1.0/me/drives",origin+rootPath+firstQuery,origin+rootPath+cursor(2)]);
  for(const {opts} of f.calls){
    assert.equal(opts.method,"GET");
    assert.equal(opts.credentials,"omit");
    assert.equal(opts.redirect,"error");
    assert.equal(opts.cache,"no-store");
  }
});
test("legacy unordered and empty single-page inventories remain compatible",async()=>{
  const {client}=await open(page([file("z"),file("a")]),page([]));
  assert.deepEqual((await client.listChildren(sid,sid)).map(r=>r.id),[sid+"!z",sid+"!a"]);
  assert.deepEqual(await client.listChildren(sid,sid),[]);
});
test("external or noncanonical continuation refused without another request",async()=>{
  for(const next of [null,{},42,"https://elsewhere.test/"+cursor(1),origin+rootPath+cursor(1),
    "/graph/v1.0/me/drives"+cursor(1),"//elsewhere.test"+cursor(1),cursor(1)+"&extra=1",
    cursor(1)+"#fragment",cursor(1)+"\n",cursor(1)+"%0a",cursor(1).replace("200","100"),
    cursor(1).replace("=1.","=01."),cursor(1,digest.toUpperCase()),cursor(2)]){
    const {client,calls}=await open(page([folder("a")],next));
    await assert.rejects(client.listChildren(sid,sid),code("incomplete"));
    assert.equal(calls.length,2);
    await assert.rejects(client.listChildren(sid,sid+"!a"),code("denied"));
  }
});
test("unsupported continuation fields and space pagination refused",async()=>{
  for(const body of [{value:[folder("a")],nextLink:cursor(1)},
    {value:[folder("a")],"@odata.nextLink":cursor(1),"@odata.deltaLink":"ignored"},
    {value:[folder("a")],skipToken:"ignored"}]){
    const {client,calls}=await open(json(body));
    await assert.rejects(client.listChildren(sid,sid),code("incomplete"));
    assert.equal(calls.length,2);
  }
  const {client,calls}=fixture(page([space],cursor(1)));
  await assert.rejects(client.listSpaces(),code("incomplete"));
  assert.equal(calls.length,1);
});
test("cross-page duplicate, reverse order, changed digest and empty continuation rejected",async()=>{
  for(const [second,expected] of [[page([file("a")]),"invalid"],[page([file("0")]),"invalid"],
    [page([file("b")],cursor(2,"b".repeat(64))),"incomplete"],[page([]),"incomplete"],
    [page([file("b")],cursor(1)),"incomplete"]]){
    const {client,calls}=await open(page([file("a")],cursor(1)),second);
    await assert.rejects(client.listChildren(sid,sid),code(expected));
    assert.equal(client.canDownload(sid,sid+"!a"),false);
    assert.equal(client.canCreateFolder(sid,sid),false);
    assert.equal(calls.length,3);
  }
});
test("stale cursor or revoked access publishes no partial admission",async()=>{
  for(const [status,expected] of [[409,"stale"],[403,"denied"],[401,"session"]]){
    const {client,calls}=await open(page([file("z")]),page([folder("a"),file("b")],cursor(2)),json({},status));
    await client.listChildren(sid,sid);
    assert.equal(client.canDownload(sid,sid+"!z"),true);
    await assert.rejects(client.listChildren(sid,sid),code(expected));
    for(const suffix of ["b","z"])assert.equal(client.canDownload(sid,sid+"!"+suffix),false);
    assert.equal(client.canCreateFolder(sid,sid),false);
    await assert.rejects(client.listChildren(sid,sid+"!a"),code(status===401?"session":"denied"));
    assert.equal(calls.length,4);
  }
});
test("cancel and disconnect fence delayed continuation without new admissions",async()=>{
  for(const disconnect of [false,true]){
    const controller=new AbortController();
    let release,started;
    const gate=new Promise(r=>started=r);
    const {client,calls}=await open(page([folder("a")],cursor(1)),()=>new Promise(r=>{release=r;started();}),page([]));
    const pending=client.listChildren(sid,sid,controller.signal);
    await gate;
    if(disconnect)client.close();else controller.abort();
    release(page([file("b")]));
    await assert.rejects(pending,code(disconnect?"session":"network"));
    assert.equal(client.canDownload(sid,sid+"!b"),false);
    await assert.rejects(client.listChildren(sid,sid+"!a"),code(disconnect?"session":"denied"));
    assert.equal(calls.length,3);
    if(!disconnect)assert.deepEqual(await client.listChildren(sid,sid),[]);
  }
});
test("page count, page size and aggregate item limits enforced",async()=>{
  const pages=Array.from({length:32},(_,i)=>page([file(String(i+1).padStart(4,"0"))],cursor(i+1)));
  const f=await open(...pages);
  await assert.rejects(f.client.listChildren(sid,sid),code("incomplete"));
  assert.equal(f.calls.length,33);
  const big=await open(page(Array.from({length:201},(_,i)=>file(String(i+1).padStart(4,"0"))),cursor(201)));
  await assert.rejects(big.client.listChildren(sid,sid),code("incomplete"));
  assert.equal(big.calls.length,2);
  const batches=Array.from({length:25},(_,i)=>page(Array.from({length:200},(_,j)=>file(String(i*200+j+1).padStart(4,"0"))),cursor((i+1)*200)));
  const full=await open(...batches);
  await assert.rejects(full.client.listChildren(sid,sid),code("incomplete"));
  assert.equal(full.calls.length,26);
  assert.equal(full.client.canDownload(sid,sid+"!0001"),false);
});
test("aggregate byte limit enforced despite bounded individual pages",async()=>{
  const padding="x".repeat(4*1024*1024-2048);
  const replies=Array.from({length:9},(_,i)=>()=>page([{...file(String(i+1).padStart(2,"0")),ignored:padding}],cursor(i+1)));
  const {client,calls}=await open(...replies);
  await assert.rejects(client.listChildren(sid,sid),code("incomplete"));
  assert.equal(calls.length,10);
  assert.equal(client.canDownload(sid,sid+"!01"),false);
});
test("nested search consumes pages without granting nested file transfers",async()=>{
  const {client}=await open(page([folder("a","Projects")]),page([folder("a","Projects")]),
    page([folder("b","Archive")],cursor(1)),page([file("c","Report")]),page([file("d","Nested report")]),page([file("d","Nested report")]));
  await client.listChildren(sid,sid);
  const report=await client.searchSubtree(sid,sid,"report");
  assert.deepEqual(report.results.map(r=>r.record.id),[sid+"!c",sid+"!d"]);
  assert.equal(report.folders,3);
  assert.equal(client.canDownload(sid,sid+"!d"),false);
  await client.listChildren(sid,sid+"!b");
  assert.equal(client.canDownload(sid,sid+"!d"),true);
});
test("folder creation checks collisions and completes paginated readback without granting new writes",async()=>{
  const {client,calls}=await open(page([folder("a","Existing")],cursor(1)),page([folder("b","Another")]),
    new Response(null,{status:201}),page([folder("a","Existing")],cursor(1)),page([folder("b","Another"),folder("c","New folder")]));
  await client.listChildren(sid,sid);
  await assert.rejects(client.createFolder(sid,sid,"Another"),code("conflict"));
  assert.equal(calls.length,3);
  assert.equal((await client.createFolder(sid,sid,"New folder")).id,sid+"!c");
  assert.equal(client.canCreateFolder(sid,sid),false);
  assert.equal(calls.filter(c=>c.opts.method==="MKCOL").length,1);
});
test("failed continuation during creation readback is uncertain and never retried",async()=>{
  const {client,calls}=await open(page([folder("a","Existing")]),new Response(null,{status:201}),
    page([folder("a","Existing")],cursor(1)),json({},409));
  await client.listChildren(sid,sid);
  await assert.rejects(client.createFolder(sid,sid,"New folder"),code("uncertain"));
  await assert.rejects(client.createFolder(sid,sid,"New folder"),code("denied"));
  assert.equal(client.canCreateFolder(sid,sid),false);
  assert.equal(calls.filter(c=>c.opts.method==="MKCOL").length,1);
});
