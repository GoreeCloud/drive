// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createGraphClient} from "../src/graph.mjs";
import {createHash} from "node:crypto";
const origin="http://127.0.0.1:4321",space="storage$space",id=space+"!new",cap="/data/fixture.header.signature",token="fixture.test-token";
const chunk=1024*1024,bytes=Buffer.alloc(chunk+3,97),file=new File([bytes],"Upload.txt");
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json"}});
const result=(b=bytes,identity=id)=>new Response(b,{headers:{"OC-FileId":identity,"Content-Length":String(b.length)}});
const listed={id,name:file.name,size:bytes.length,file:{}};
const receipt=(over={})=>json({uploadUrl:cap,protocol:"tus",uploadLength:bytes.length,...over});
const tus=(status,h={})=>new Response(null,{status,headers:{"Tus-Resumable":"1.0.0",...h}});
const head=n=>tus(200,{"Upload-Offset":String(n),"Upload-Length":String(bytes.length)});
const patch=(n,identity=id)=>tus(204,{"Upload-Offset":String(n),"OC-FileId":identity});
async function setup(replies,options={}){
  const calls=[];
  const client=createGraphClient({origin,token,developmentWrites:true,...options,fetcher:async(url,o)=>{
    calls.push({url,o});
    assert.equal(o.redirect,"error");assert.equal(o.credentials,"omit");assert.equal(o.cache,"no-store");assert.equal(o.referrerPolicy,"no-referrer");
    if(url.endsWith("/me/drives"))return json({value:[{id:space,name:"Fixture",root:{id:space}}]});
    const next=replies.shift();assert.ok(next,"unexpected request");
    return typeof next==="function"?next(url,o):next;
  }});
  await client.listSpaces();await client.listChildren(space,space);
  return {client,calls,replies};
}
const list=(records=[])=>json({value:records});
test("exclusive upload sends scoped chunks, then independent inventory and SHA-256 readback",async()=>{
  const f=await setup([list(),receipt(),head(0),patch(chunk),patch(bytes.length),list([listed]),result()]);
  const progress=[];
  const completed=await f.client.startUpload(space,space,file,undefined,p=>progress.push(p));
  assert.deepEqual(completed,{id,name:file.name,bytes:bytes.length,digest:createHash("sha256").update(bytes).digest("hex")});
  assert.equal(f.client.uploadState(),null);
  const post=f.calls[2];assert.equal(post.url,origin+"/graph/v1.0/drives/storage%24space/items/storage%24space/createUploadSession");
  assert.equal(post.o.headers.Authorization,"Bearer "+token);assert.equal(post.o.headers["If-None-Match"],"*");
  assert.deepEqual(JSON.parse(post.o.body),{item:{name:file.name,fileSize:bytes.length,"@microsoft.graph.conflictBehavior":"fail"}});
  for(const c of f.calls.slice(3,6)){assert.equal(c.url,origin+cap);assert.equal(c.o.headers.Authorization,undefined);assert.equal(c.o.headers["Tus-Resumable"],"1.0.0");}
  assert.deepEqual(f.calls.filter(c=>c.o.method==="PATCH").map(c=>[c.o.headers["Upload-Offset"],c.o.body.size]),[["0",chunk],[String(chunk),3]]);
  assert.equal(f.calls[6].url,f.calls[1].url);assert.equal(f.calls[7].url,origin+"/dav/spaces/storage%24space!new");assert.equal(f.calls[7].o.headers.Authorization,"Bearer "+token);
  assert.equal(progress.at(-1).phase,"verify");assert.equal(f.replies.length,0);
});
test("network ambiguity resumes only after HEAD and resends remaining bytes",async()=>{
  const f=await setup([list(),receipt(),head(0),patch(chunk),()=>{throw Error("network");},head(chunk+1),patch(bytes.length),list([listed]),result()]);
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="network");
  assert.equal(f.client.uploadState().phase,"paused");
  assert.equal(f.client.canUpload(space,space),false);
  await f.client.resumeUpload();
  assert.deepEqual(f.calls.filter(c=>c.o.method==="PATCH").map(c=>[c.o.headers["Upload-Offset"],c.o.body.size]),[["0",chunk],[String(chunk),3],[String(chunk+1),2]]);
  assert.equal(f.calls.filter(c=>c.o.method==="POST").length,1);
});
test("a lost final receipt is resolved from the folder and the content",async()=>{
  const f=await setup([list(),receipt(),head(0),patch(chunk),()=>{throw Error("network");},tus(404),list([listed]),result()]);
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="network");
  await f.client.resumeUpload();
  assert.equal(f.calls.filter(c=>c.o.method==="PATCH").length,2);
  const small=new File(["abc"],"small.txt");
  // The only request of a small file: its identity is not known yet.
  const lost=()=>[list(),receipt({uploadLength:3}),tus(200,{"Upload-Offset":"0","Upload-Length":"3"}),()=>{throw Error("lost");},tus(404)];
  const found={id,name:"small.txt",size:3,file:{}};
  const g=await setup([...lost(),list(),list([found]),result(Buffer.from("abc"))]);
  await assert.rejects(g.client.startUpload(space,space,small),e=>e.code==="network");
  await assert.rejects(g.client.resumeUpload(),e=>e.code==="network");
  assert.equal((await g.client.resumeUpload()).id,id);
  assert.equal(g.calls.filter(c=>c.o.method==="PATCH").length,1);
  // Other content under the name, another size, or nothing at all is not an upload.
  for(const [replies,code] of [[[list([found]),result(Buffer.from("xyz"))],"integrity"],[[list([{...found,size:4}])],"uncertain"]]){
    const h=await setup([...lost(),...replies]);
    await assert.rejects(h.client.startUpload(space,space,small),e=>e.code==="network");
    await assert.rejects(h.client.resumeUpload(),e=>e.code===code||e.code==="uncertain");
    assert.equal(h.client.uploadState().phase,"uncertain");
  }
  const n=await setup([...lost(),...Array.from({length:5},()=>list())]);
  await assert.rejects(n.client.startUpload(space,space,small),e=>e.code==="network");
  for(let i=0;i<4;i++)await assert.rejects(n.client.resumeUpload(),e=>e.code==="network");
  await assert.rejects(n.client.resumeUpload(),e=>e.code==="uncertain");
});
test("cancel is explicit, reconciles HEAD first, requires confirmed DELETE",async()=>{
  const f=await setup([list(),receipt(),head(0),patch(chunk),tus(503),head(chunk),tus(204)]);
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="network");
  await f.client.cancelUpload();
  assert.equal(f.client.uploadState(),null);
  assert.deepEqual(f.calls.slice(-2).map(c=>c.o.method),["HEAD","DELETE"]);
  assert.equal(f.calls.at(-1).o.headers.Authorization,undefined);
});
test("invalid origins, names, sizes, prior names and unknown destination refuse before initiation",async()=>{
  for(const opts of [{developmentWrites:false},{origin:"https://drive.example.test"}]){
    const f=await setup([list()],opts);
    await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="denied");
    assert.equal(f.calls.length,2);
  }
  const f=await setup([list([{...listed,name:"UPLOAD.TXT"}])]);
  for(const name of ["../escape","a%2fb","file-chunking-id-2-1","a\u200db","CON.txt"]){
    await assert.rejects(f.client.startUpload(space,space,new File(["a"],name)),e=>e.code==="invalid");
  }
  await assert.rejects(f.client.startUpload(space,space,new File([],"empty")),e=>e.code==="invalid");
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="conflict");
  await assert.rejects(f.client.startUpload(space,space+"!other",file),e=>e.code==="denied");
  assert.equal(f.calls.length,2);
});
test("untrusted initiation receipts never cause transfer or repeated POST",async()=>{
  for(const r of [receipt({uploadUrl:"https://other.invalid/data/a.b.c"}),receipt({uploadUrl:"/data/a.b.c?x"}),receipt({uploadUrl:"/data/a.b.c\n"}),receipt({protocol:"simple"}),receipt({uploadLength:1}),new Response('{"uploadUrl":"/data/a.b.c","uploadUrl":"/data/d.e.f","protocol":"tus","uploadLength":'+bytes.length+'}',{headers:{"Content-Type":"application/json"}})]){
    const f=await setup([list(),r]);
    await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="uncertain");
    assert.equal(f.client.uploadState().phase,"uncertain");
    await assert.rejects(f.client.resumeUpload(),e=>e.code==="uncertain");
    await assert.rejects(f.client.startUpload(space,space,file));
    assert.equal(f.calls.length,3);
  }
});
test("a lost answer to the initiation leaves nothing behind and needs a new listing",async()=>{
  const f=await setup([list(),()=>{throw Error("lost");},list(),receipt(),head(0),patch(chunk),patch(bytes.length),list([listed]),result()]);
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="network"&&e.unsent===true);
  assert.equal(f.client.uploadState(),null);assert.equal(f.calls.filter(c=>c.o.method==="PATCH").length,0);
  assert.equal(f.client.canUpload(space,space),false);await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="denied");
  await f.client.listChildren(space,space);assert.equal((await f.client.startUpload(space,space,file)).id,id);
  // Once content is on its way, a lost answer is never a reason to start again.
  const g=await setup([list(),receipt(),head(0),()=>{throw Error("lost");}]);
  await assert.rejects(g.client.startUpload(space,space,file),e=>e.code==="network"&&!e.unsent);assert.equal(g.client.uploadState().phase,"paused");
});
test("conflicting initiation does not retain a capability",async()=>{
  const f=await setup([list(),tus(412)]);
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="conflict");
  assert.equal(f.client.uploadState(),null);assert.equal(f.client.canUpload(space,space),false);
});
test("wrong HEAD offset, expired session and identity mismatch fail closed",async()=>{
  for(const replies of [[head(1)],[head(0),patch(chunk,"other$space!new")],[head(0),patch(chunk),patch(bytes.length,space+"!wrong")],[tus(410)]]){
    const f=await setup([list(),receipt(),...replies]);
    await assert.rejects(f.client.startUpload(space,space,file),e=>["uncertain","expired"].includes(e.code));
    assert.equal(f.client.uploadState().phase,"uncertain");
    assert.equal(f.calls.length,3+replies.length);
  }
});
test("wrong readback identity, size, content or inventory never confirms success",async()=>{
  for(const r of [[list([{...listed,id:space+"!other"}])],[list([listed]),result(bytes,space+"!other")],[list([listed]),result(Buffer.alloc(bytes.length,98))],[list([listed]),result(Buffer.from("abc"))]]){
    const f=await setup([list(),receipt(),head(0),patch(chunk),patch(bytes.length),...r]);
    await assert.rejects(f.client.startUpload(space,space,file),e=>["uncertain","integrity"].includes(e.code));
    assert.equal(f.client.uploadState().phase,"uncertain");
  }
});
test("readback retry is read-only and does not send another PATCH",async()=>{
  const f=await setup([list(),receipt(),head(0),patch(chunk),patch(bytes.length),list([listed]),tus(503),list([listed]),result()]);
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="network");
  assert.equal(f.client.uploadState().phase,"verify");
  await f.client.resumeUpload();assert.equal(f.calls.filter(c=>c.o.method==="PATCH").length,2);
});
test("readback waits while the server still processes the upload",async()=>{
  const early=()=>new Response(null,{status:425});
  const uploaded=()=>[list(),receipt(),head(0),patch(chunk),patch(bytes.length),list([listed])];
  const f=await setup([...uploaded(),early(),early(),result()],{processingDelay:1});
  assert.equal((await f.client.startUpload(space,space,file)).id,id);
  assert.equal(f.calls.filter(c=>c.o.method==="PATCH").length,2);
  // A server that never finishes leaves a resumable, not an uncertain, upload.
  const g=await setup([...uploaded(),...Array.from({length:21},early),list([listed]),result()],{processingDelay:1});
  await assert.rejects(g.client.startUpload(space,space,file),e=>e.code==="network");
  assert.equal(g.client.uploadState().phase,"verify");
  await g.client.resumeUpload();
  assert.equal(g.calls.filter(c=>c.o.method==="PATCH").length,2);assert.equal(g.replies.length,0);
  // Disconnecting ends the wait at once.
  const h=await setup([...uploaded(),early()],{processingDelay:60000});
  const pending=h.client.startUpload(space,space,file);
  while(h.replies.length)await new Promise(r=>setTimeout(r,1));
  setTimeout(()=>h.client.close(),5);
  await assert.rejects(pending,e=>e.code==="session");
});
test("disconnect fences a delayed initiation receipt",async()=>{
  let release,started;const gate=new Promise(r=>started=r);
  const f=await setup([list(),()=>new Promise(r=>{release=r;started();})]);
  const pending=f.client.startUpload(space,space,file);
  await gate;f.client.close();release(receipt());
  await assert.rejects(pending,e=>e.code==="session");
  assert.equal(f.client.uploadState(),null);assert.equal(f.calls.length,3);
});

test("lost DELETE acknowledgement is terminal and cannot resume writes",async()=>{
  const f=await setup([list(),receipt(),head(0),patch(chunk),tus(503),head(chunk),()=>{throw Error("lost cancellation");}]);
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="network");
  await assert.rejects(f.client.cancelUpload(),e=>e.code==="uncertain");
  assert.equal(f.client.uploadState().phase,"uncertain");
  await assert.rejects(f.client.resumeUpload(),e=>e.code==="uncertain");
  assert.equal(f.calls.filter(c=>c.o.method==="DELETE").length,1);
});
test("a signed-in session writes to its own deployment",async()=>{
  const deployed="https://drive.example.test";
  const f=await setup([list(),receipt(),head(0),patch(chunk),patch(bytes.length),list([listed]),result()],{origin:deployed,developmentWrites:false,accountWrites:true});
  assert.equal(f.client.canUpload(space,space),true);assert.equal(f.client.canCreateFolder(space,space),true);
  await f.client.startUpload(space,space,file);
  assert.ok(f.calls.every(c=>c.url.startsWith(deployed+"/")));
  for(const value of [1,"true",{},undefined]){
    const g=await setup([list()],{origin:deployed,developmentWrites:true,accountWrites:value});
    assert.equal(g.client.canUpload(space,space),false);assert.equal(g.client.canCreateFolder(space,space),false);
    await assert.rejects(g.client.startUpload(space,space,file),e=>e.code==="denied");
    await assert.rejects(g.client.createFolder(space,space,"New"),e=>e.code==="denied");
    assert.equal(g.calls.length,2);
  }
});
test("a virtual space takes no uploads or folders",async()=>{
  const calls=[];
  const client=createGraphClient({origin:"https://drive.example.test",token,accountWrites:true,fetcher:async url=>{
    calls.push(url);
    return url.endsWith("/me/drives")?json({value:[{id:space,name:"Shares",driveType:"virtual",root:{id:space}}]}):list();
  }});
  await client.listSpaces();await client.listChildren(space,space);
  assert.equal(client.canUpload(space,space),false);assert.equal(client.canCreateFolder(space,space),false);
  await assert.rejects(client.startUpload(space,space,file),e=>e.code==="denied");
  await assert.rejects(client.createFolder(space,space,"New"),e=>e.code==="denied");
  assert.equal(calls.length,2);
});
test("an unknown outcome is dismissed only explicitly, and writing needs a new listing",async()=>{
  const f=await setup([list(),receipt({protocol:"simple"}),list([listed])]);
  assert.equal(f.client.dismissUpload(),false);
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="uncertain");
  assert.equal(f.client.dismissUpload(),true);assert.equal(f.client.uploadState(),null);
  assert.equal(f.client.canUpload(space,space),false);
  await f.client.listChildren(space,space);
  // The file did arrive: the same upload is now a conflict, not a second copy.
  await assert.rejects(f.client.startUpload(space,space,file),e=>e.code==="conflict");
  assert.equal(f.calls.filter(c=>c.o.method==="POST").length,1);
  const g=await setup([list(),receipt(),head(0),()=>{throw Error("network");}]);
  await assert.rejects(g.client.startUpload(space,space,file),e=>e.code==="network");
  assert.equal(g.client.dismissUpload(),false);assert.equal(g.client.uploadState().phase,"paused");
});
test("a refused upload says why and leaves nothing pending",async()=>{
  for(const [status,code,text] of [[403,"denied","not be allowed"],[507,"denied","not enough space"],[412,"conflict","already exists"]]){
    const f=await setup([list(),new Response(null,{status})]);
    await assert.rejects(f.client.startUpload(space,space,file),e=>e.code===code&&e.message.includes(text));
    assert.equal(f.client.uploadState(),null);
  }
});
