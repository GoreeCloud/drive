import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createGraphClient} from "../src/graph.mjs";
const origin="https://drive.example.test", token="fictional.test-token";
const space={id:"storage$space",name:"Personal",root:{id:"storage$space"}};
const folder={id:"storage$space!folder",name:"Folder",folder:{}};
const file={id:"storage$space!file",name:"<img src=x>",file:{},size:3};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
function setup(...responses) {
 const calls=[];
 const client=createGraphClient({origin,token,fetcher:async(url,options)=>{calls.push({url,options});return responses.shift();}});
 return {client,calls};
}
test("discovery and authorized traversal use exact GET paths",async()=>{
 const {client,calls}=setup(json({value:[space]}),json({value:[folder,file]}),json({}));
 assert.deepEqual(await client.listSpaces(),[{id:space.id,name:space.name,root:space.root.id}]);
 const items=await client.listChildren(space.id,space.root.id);
 assert.equal(items[0].kind,"folder");assert.equal(items[1].name,file.name);
 assert.deepEqual(await client.listChildren(space.id,folder.id),[]);
 assert.equal(calls[0].url,origin+"/graph/v1.0/me/drives");
 assert.equal(calls[1].url,origin+"/graph/v1.0/drives/storage%24space/items/storage%24space/children?gc-page-size=200");
 for(const {options} of calls) {
  assert.equal(options.method,"GET");assert.equal(options.headers.Authorization,"Bearer "+token);
  assert.equal(options.credentials,"omit");assert.equal(options.redirect,"error");assert.equal(options.cache,"no-store");
 }
 client.close();
});
test("invalid origin and credential rejected",()=>{
 for(const o of ["http://drive.example.test",origin+"/",origin+"/x","https://user:secret@drive.example.test"])
  assert.throws(()=>createGraphClient({origin:o,token}));
 for(const t of ["","abc\nInjected","a b","x".repeat(8195)])
  assert.throws(()=>createGraphClient({origin,token:t}));
});
test("unissued scope, files and path traversal rejected without request",async()=>{
 const {client,calls}=setup(json({value:[space]}),json({value:[file]}));
 await assert.rejects(client.listChildren(space.id,space.root.id));
 await client.listSpaces();await client.listChildren(space.id,space.root.id);
 for(const id of [file.id,"../x","%2F","..","other$space!root"])
  await assert.rejects(client.listChildren(space.id,id));
 assert.equal(calls.length,2);
});
test("null and omitted empty value compatibility",async()=>{
 for(const body of [null,{}, {value:[]}]){const {client}=setup(json(body));assert.deepEqual(await client.listSpaces(),[]);}
});
test("invalid and partial inventories rejected",async()=>{
 for(const body of [{value:[space,space]},{value:[{...space,root:null}]},{value:[{...space,name:"a\u202eb"}]},{value:[space],"@odata.nextLink":"https://evil.test/"},{error:"failed"},{value:null}]) {
  const {client}=setup(json(body));await assert.rejects(client.listSpaces());
 }
});
test("401 invalidates session and 403 does not disclose response body",async()=>{
 const {client,calls}=setup(json({secret:"private"},401));
 await assert.rejects(client.listSpaces(),e=>e.code==="session"&&!e.message.includes("private"));
 await assert.rejects(client.listSpaces(),e=>e.code==="session");assert.equal(calls.length,1);
 const d=setup(json({secret:"private"},403));await assert.rejects(d.client.listSpaces(),e=>e.code==="denied"&&!e.message.includes("private"));
});
test("non-JSON, excessive and malformed response rejected",async()=>{
 for(const r of [new Response("<html>"),new Response("{",{headers:{"content-type":"application/json"}}),new Response("x",{headers:{"content-type":"application/json","content-length":"4194305"}}),new Response(new Uint8Array(4194305),{headers:{"content-type":"application/json"}})]) {
  const {client}=setup(r);await assert.rejects(client.listSpaces());
 }
});
test("redirected destination rejected",async()=>{
 const response=json({value:[space]});
 Object.defineProperty(response,"url",{value:"https://evil.test/graph"});
 const {client}=setup(response);await assert.rejects(client.listSpaces(),e=>e.code==="network");
});
test("close fences delayed responses and clears traversal",async()=>{
 let release;
 const client=createGraphClient({origin,token,fetcher:()=>new Promise(r=>release=r)});
 const pending=client.listSpaces();client.close();release(json({value:[space]}));
 await assert.rejects(pending,e=>e.code==="session");
 await assert.rejects(client.listChildren(space.id,space.root.id));
});
test("remote folder facets are not traversable",async()=>{
 const {client,calls}=setup(json({value:[space]}),json({value:[{...folder,remoteItem:{id:"other"}}]}));
 await client.listSpaces();assert.equal((await client.listChildren(space.id,space.root.id))[0].kind,"other");
 await assert.rejects(client.listChildren(space.id,folder.id));assert.equal(calls.length,2);
});

test("concurrent discovery is refused rather than mixing scopes",async()=>{
 let release;
 const client=createGraphClient({origin,token,fetcher:()=>new Promise(r=>release=r)});
 const pending=client.listSpaces();
 await assert.rejects(client.listSpaces(),e=>e.code==="busy");
 release(json({value:[space]}));
 assert.equal((await pending).length,1);
 client.close();
});

test("folder limit is shared across all spaces",async()=>{
 const other={id:"other",name:"Other",root:{id:"other"}};
 const responses=[json({value:[space,other]})];
 for(let batch=0;batch<10;batch++){
   responses.push(json({value:Array.from({length:5000},(_,n)=>({id:"f-"+batch+"-"+n,name:"Folder",folder:{}}))}));
 }
 const {client}=setup(...responses);await client.listSpaces();
 for(let batch=0;batch<9;batch++){
   const current=batch%2===0?space:other;
   assert.equal((await client.listChildren(current.id,current.root.id)).length,5000);
 }
 await assert.rejects(client.listChildren(other.id,other.root.id),e=>e.code==="invalid");
});

const abc="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
function binary(body="abc",headers={},status=200) {
 return new Response(body,{status,headers:{"oc-fileid":file.id,...headers}});
}
async function downloadFixture(response, record=file) {
 const f=setup(json({value:[space]}),json({value:[folder,record]}),response);
 await f.client.listSpaces();await f.client.listChildren(space.id,space.root.id);
 return f;
}
test("verified download uses exact DAV resource id and returns inert bytes",async()=>{
 const {client,calls}=await downloadFixture(binary("abc",{"content-length":"3","content-type":"text/html"}));
 assert.equal(client.canDownload(space.id,file.id),true);
 const result=await client.downloadVerified(space.id,file.id,abc.toUpperCase());
 assert.equal(result.digest,abc);assert.equal(result.bytes,3);
 assert.equal(result.blob.type,"application/octet-stream");assert.equal(await result.blob.text(),"abc");
 assert.equal(calls[2].url,origin+"/dav/spaces/storage%24space!file");
 assert.equal(calls[2].options.headers.Authorization,"Bearer "+token);
 assert.equal(calls[2].options.redirect,"error");assert.equal(calls[2].options.credentials,"omit");
});
test("download requires independently supplied digest before network",async()=>{
 const {client,calls}=await downloadFixture(binary());
 await assert.rejects(client.downloadVerified(space.id,file.id,""),e=>e.code==="invalid");
 await assert.rejects(client.downloadVerified(space.id,file.id,"wrong"),e=>e.code==="invalid");
 await assert.rejects(client.downloadVerified(space.id,folder.id,abc),e=>e.code==="denied");
 await assert.rejects(client.downloadVerified("other",file.id,abc),e=>e.code==="denied");
 assert.equal(calls.length,2);
});
test("mismatched digest refuses returned blob",async()=>{
 const {client}=await downloadFixture(binary("abd"));
 await assert.rejects(client.downloadVerified(space.id,file.id,abc),e=>e.code==="integrity");
});
test("wrong file identity, missing id, range and incorrect declared length refused",async()=>{
 for(const response of [binary("abc",{"oc-fileid":"other"}),new Response("abc"),
  binary("abc",{"content-range":"bytes 0-2/3"}),binary("abc",{"content-length":"4"}),
  binary("abc",{},206)]){
  const {client}=await downloadFixture(response);
  await assert.rejects(client.downloadVerified(space.id,file.id,abc));
 }
});
test("truncated and oversized bodies fail",async()=>{
 for(const body of ["ab","abcd"]){
  const {client}=await downloadFixture(binary(body));
  await assert.rejects(client.downloadVerified(space.id,file.id,abc),e=>e.code==="invalid");
 }
});
test("remote, oversized and cross-space file never admitted",async()=>{
 for(const record of [{...file,remoteItem:{}},{...file,size:2147483649},{...file,id:"other$space!file"},{...file,size:undefined}]){
  const {client,calls}=await downloadFixture(binary(),record);
  assert.equal(client.canDownload(space.id,record.id),false);
  await assert.rejects(client.downloadVerified(space.id,record.id,abc),e=>e.code==="denied");
  assert.equal(calls.length,2);
 }
});
test("folder navigation clears prior download admission",async()=>{
 const {client,calls}=await downloadFixture(json({}));
 await client.listChildren(space.id,folder.id);
 assert.equal(client.canDownload(space.id,file.id),false);
 await assert.rejects(client.downloadVerified(space.id,file.id,abc),e=>e.code==="denied");
 assert.equal(calls.length,3);
});
test("401 download invalidates session",async()=>{
 const {client,calls}=await downloadFixture(binary("abc",{},401));
 await assert.rejects(client.downloadVerified(space.id,file.id,abc),e=>e.code==="session");
 assert.equal(client.canDownload(space.id,file.id),false);
 await assert.rejects(client.listSpaces(),e=>e.code==="session");
 assert.equal(calls.length,3);
});
test("disconnect during download refuses delayed body",async()=>{
 let release, started;
 const gate=new Promise(r=>started=r);
 const client=createGraphClient({origin,token,fetcher:async url=>{
  if(url.endsWith("/me/drives"))return json({value:[space]});
  if(new URL(url).pathname.endsWith("/children"))return json({value:[file]});
  return new Promise(r=>{release=r;started();});
 }});
 await client.listSpaces();await client.listChildren(space.id,space.root.id);
 const pending=client.downloadVerified(space.id,file.id,abc);
 await gate;client.close();release(binary());
 await assert.rejects(pending,e=>e.code==="session");
});

const large=Buffer.alloc(1048579,97), largeHash=createHash("sha256").update(large).digest("hex");
function rangeResponse(start,end,etag='"v1"',body=large.subarray(start,end+1)){
 return binary(body,{"etag":etag,"content-range":"bytes "+start+"-"+end+"/"+large.length,"content-length":String(end-start+1)},206);
}
async function resumeFixture(...replies){
 const f=setup(json({value:[space]}),json({value:[{...file,size:large.length}]}),...replies);
 await f.client.listSpaces();await f.client.listChildren(space.id,space.root.id);return f;
}
test("Graph continuation resumes exactly after last complete chunk",async()=>{
 const {client,calls}=await resumeFixture(rangeResponse(0,1048575),binary("",{},503),rangeResponse(1048576,1048578));
 await assert.rejects(client.resumeVerified(space.id,file.id,largeHash),e=>e.code==="network");
 const result=await client.resumeVerified(space.id,file.id,largeHash);
 assert.equal(result.bytes,large.length);
 assert.equal(result.digest,largeHash);
 assert.deepEqual(calls.slice(2).map(c=>c.options.headers.Range),["bytes=0-1048575","bytes=1048576-1048578","bytes=1048576-1048578"]);
 assert.equal(calls[4].options.headers["If-Range"],'"v1"');
 assert.equal(calls[4].options.headers["If-Match"],'"v1"');
 assert.equal(calls[2].options.headers["If-Match"],undefined);
});
test("changed version discards checkpoint and requires restart",async()=>{
 const {client,calls}=await resumeFixture(rangeResponse(0,1048575),rangeResponse(1048576,1048578,'"v2"'),rangeResponse(0,1048575),rangeResponse(1048576,1048578));
 await assert.rejects(client.resumeVerified(space.id,file.id,largeHash),e=>e.code==="stale");
 assert.equal((await client.resumeVerified(space.id,file.id,largeHash)).digest,largeHash);
 assert.equal(calls[4].options.headers.Range,"bytes=0-1048575");
});
test("pause at completed checkpoint and retry",async()=>{
 const {client,calls}=await resumeFixture(rangeResponse(0,1048575),rangeResponse(1048576,1048578));
 const controller=new AbortController();
 await assert.rejects(client.resumeVerified(space.id,file.id,largeHash,controller.signal,p=>{if(p.received===1048576)controller.abort();}),e=>e.code==="network");
 assert.equal((await client.resumeVerified(space.id,file.id,largeHash)).digest,largeHash);
 assert.equal(calls[3].options.headers.Range,"bytes=1048576-1048578");
});
test("pause after last chunk can retry verification without another GET",async()=>{
 const {client,calls}=await resumeFixture(rangeResponse(0,1048575),rangeResponse(1048576,1048578));
 const controller=new AbortController();
 await assert.rejects(client.resumeVerified(space.id,file.id,largeHash,controller.signal,p=>{if(p.received===large.length)controller.abort();}),e=>e.code==="network");
 assert.equal((await client.resumeVerified(space.id,file.id,largeHash)).digest,largeHash);
 assert.equal(calls.length,4);
});
test("full response to range request is not accepted",async()=>{
 const {client}=await resumeFixture(binary("abc"));
 await assert.rejects(client.resumeVerified(space.id,file.id,largeHash),e=>e.code==="stale");
});
test("clear discards incomplete transfer",async()=>{
 const {client,calls}=await resumeFixture(rangeResponse(0,1048575),binary("",{},503),rangeResponse(0,1048575),rangeResponse(1048576,1048578));
 await assert.rejects(client.resumeVerified(space.id,file.id,largeHash),e=>e.code==="network");
 client.clearContinuity();
 assert.equal((await client.resumeVerified(space.id,file.id,largeHash)).digest,largeHash);
 assert.equal(calls[4].options.headers.Range,"bytes=0-1048575");
});
