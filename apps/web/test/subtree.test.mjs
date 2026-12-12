// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createGraphClient} from "../src/graph.mjs";
const sid="storage$space", root=sid, child=sid+"!child", nested=sid+"!nested";
const folder=(id,name)=>({id,name,folder:{}});
const file=(id,name)=>({id,name,file:{},size:3});
const json=value=>new Response(JSON.stringify({value}),{headers:{"Content-Type":"application/json"}});
async function fixture(tree,options={}){
 const calls=[];
 const client=createGraphClient({origin:"http://127.0.0.1:4321",token:"fixture.test-token",developmentWrites:true,
  fetcher:async(url,opts)=>{
    calls.push({url,opts});
    if(url.endsWith("/me/drives"))return json([{id:sid,name:"Fixture",root:{id:root}}]);
    const match=/\/items\/([^/]+)\/children$/.exec(new URL(url).pathname);
    assert.ok(match);
    const id=decodeURIComponent(match[1]),value=tree[id];
    if(typeof value==="function")return value();
    if(!value)return new Response(null,{status:404});
    return json(value);
  },...options});
 await client.listSpaces();await client.listChildren(sid,root);
 return {client,calls};
}
test("nested search matches names, returns exact paths and admits parent browsing only",async()=>{
 const target=sid+"!target",direct=sid+"!direct";
 const {client,calls}=await fixture({[root]:[folder(child,"Projects"),file(direct,"Report.txt")],
  [child]:[folder(nested,"2026")],[nested]:[file(target,"Café report.md")]});
 const report=await client.searchSubtree(sid,root,"REPORT");
 assert.equal(report.limited,false);assert.equal(report.folders,3);assert.equal(report.inspected,4);
 assert.deepEqual(report.results.map(r=>[r.record.id,r.parentId,r.path.map(p=>p.id)]),
  [[direct,root,[]],[target,nested,[child,nested]]]);
 assert.equal(client.canDownload(sid,target),false);assert.equal(client.canDownload(sid,direct),true);
 assert.equal(client.canCreateFolder(sid,nested),false);
 await client.listChildren(sid,nested);
 assert.equal(client.canDownload(sid,target),true);
 assert.ok(calls.every(c=>c.opts.method==="GET"&&c.opts.credentials==="omit"&&c.opts.redirect==="error"));
});
test("scope and query validation refuse before requests",async()=>{
 const {client,calls}=await fixture({[root]:[folder(child,"Projects")]});
 for(const q of ["","   ","x".repeat(257),null])
  await assert.rejects(client.searchSubtree(sid,root,q),e=>e.code==="invalid");
 await assert.rejects(client.searchSubtree(sid,child,"x"),e=>e.code==="denied");
 await assert.rejects(client.searchSubtree("other$space",root,"x"),e=>e.code==="denied");
 assert.equal(calls.length,2);
});
test("case and canonical Unicode matching",async()=>{
 const {client}=await fixture({[root]:[file(sid+"!file","Café.txt")]});
 assert.equal((await client.searchSubtree(sid,root,"CAFE\u0301")).results.length,1);
});
test("foreign, repeated, and paginated descendants fail without admitting nested parents",async()=>{
 for(const invalid of [[file("other$space!file","Report")],[folder(root,"Cycle")],
   ()=>new Response(JSON.stringify({value:[],"@odata.nextLink":"https://elsewhere.test"}),{headers:{"Content-Type":"application/json"}})]){
  const {client}=await fixture({[root]:[folder(child,"Projects")],[child]:[folder(nested,"Nested")],[nested]:invalid});
  await assert.rejects(client.searchSubtree(sid,root,"report"));
  await assert.rejects(client.listChildren(sid,nested),e=>e.code==="denied");
 }
});
test("denied descendant reports failure rather than complete empty results",async()=>{
 const {client}=await fixture({[root]:[folder(child,"Projects")]});
 await assert.rejects(client.searchSubtree(sid,root,"report"),e=>e.code==="denied");
});
test("folder and result caps explicitly report partial",async()=>{
 const many=Array.from({length:40},(_,i)=>folder(sid+"!f"+i,"Folder "+i));
 const tree={[root]:many};
 for(const r of many)tree[r.id]=[];
 const {client}=await fixture(tree);
 const report=await client.searchSubtree(sid,root,"Folder");
 assert.equal(report.limited,true);assert.equal(report.folders,32);
 const second=await fixture({[root]:Array.from({length:150},(_,i)=>file(sid+"!x"+i,"Match "+i))});
 const capped=await second.client.searchSubtree(sid,root,"match");
 assert.equal(capped.limited,true);assert.equal(capped.results.length,100);
});
test("item cap explicitly reports partial",async()=>{
 const {client}=await fixture({[root]:[folder(child,"Projects"),...Array.from({length:4999},(_,i)=>file(sid+"!x"+i,"Item "+i))],[child]:[file(sid+"!target","Match")]});
 const report=await client.searchSubtree(sid,root,"Match");
 assert.equal(report.limited,true);assert.equal(report.inspected,5000);assert.equal(report.results.length,0);
});
test("disconnect fences delayed search results and no additional discovery",async()=>{
 let started,release;
 const gate=new Promise(r=>started=r);
 const {client}=await fixture({[root]:[folder(child,"Projects")],[child]:()=>new Promise(r=>{release=r;started();})});
 const pending=client.searchSubtree(sid,root,"report");
 await gate;client.close();release(json([file(sid+"!target","Report")]));
 await assert.rejects(pending,e=>e.code==="session");
});

test("explicit cancellation keeps the session usable and publishes no nested discovery",async()=>{
 let started,release;
 const gate=new Promise(r=>started=r);
 const {client}=await fixture({[root]:[folder(child,"Projects")],[child]:()=>new Promise(r=>{release=r;started();})});
 const controller=new AbortController();
 const pending=client.searchSubtree(sid,root,"report",controller.signal);
 await gate;controller.abort();release(json([folder(nested,"Nested")]));
 await assert.rejects(pending,e=>e.code==="network");
 await assert.rejects(client.listChildren(sid,nested),e=>e.code==="denied");
 assert.equal((await client.listChildren(sid,root)).length,1);
});

test("depth cap does not request descendants beyond the boundary",async()=>{
 const tree={};let parent=root;
 for(let i=0;i<17;i++){const id=sid+"!depth"+i;tree[parent]=[folder(id,"Folder "+i)];parent=id;}
 tree[parent]=[file(sid+"!target","Report")];
 const {client,calls}=await fixture(tree);
 const report=await client.searchSubtree(sid,root,"Report");
 assert.equal(report.limited,true);assert.equal(report.folders,16);
 assert.equal(report.results.length,0);
 assert.equal(calls.length,18);
});
