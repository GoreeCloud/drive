import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createContinuity} from "../src/continuity.mjs";
const resourceId="storage$space!file", data=Buffer.from("abcdef"), expected=createHash("sha256").update(data).digest("hex");
const create=()=>createContinuity({size:data.length,resourceId,expected,chunkBytes:3});
function range(start,end,version='"v1"',body=data.subarray(start,end+1),extra={}){
 return new Response(body,{status:206,headers:{"oc-fileid":resourceId,"etag":version,"content-range":"bytes "+start+"-"+end+"/"+data.length,"content-length":String(end-start+1),...extra}});
}
test("complete ranges advance checkpoint and verify whole content",async()=>{
 const c=create();
 assert.deepEqual(await c.step(async r=>{assert.deepEqual(r,{start:0,end:2,etag:null});return range(0,2);}),{received:3,total:6});
 assert.deepEqual(await c.step(async r=>{assert.deepEqual(r,{start:3,end:5,etag:'"v1"'});return range(3,5);}),{received:6,total:6});
 const result=await c.finish();assert.equal(await result.blob.text(),"abcdef");assert.equal(result.digest,expected);
 assert.throws(()=>c.checkpoint(),e=>e.code==="session");
});
test("interrupted range retries exact offset without retaining partial bytes",async()=>{
 const c=create();await c.step(()=>range(0,2));
 await assert.rejects(c.step(()=>range(3,5,'"v1"',Buffer.from("x"))),e=>e.code==="network");
 assert.deepEqual(c.checkpoint(),{received:3,total:6});
 await c.step(r=>{assert.equal(r.start,3);return range(3,5);});
 assert.equal(await (await c.finish()).blob.text(),"abcdef");
});
test("network failure preserves complete chunks",async()=>{
 const c=create();await c.step(()=>range(0,2));
 await assert.rejects(c.step(()=>{throw new TypeError("offline")}),e=>e.code==="network");
 assert.equal(c.checkpoint().received,3);
});
test("changed or weak ETag destroys checkpoint",async()=>{
 for(const version of ['"v2"','W/"v1"','v1']){
  const c=create();await c.step(()=>range(0,2));
  await assert.rejects(c.step(()=>range(3,5,version)),e=>e.code==="stale");
  assert.throws(()=>c.checkpoint(),e=>e.code==="session");
 }
});
test("wrong range, identity, encoding or excess body destroys checkpoint",async()=>{
 for(const response of [range(0,2,'"v1"',data.subarray(0,3),{"content-range":"bytes 0-2/7"}),range(0,2,'"v1"',data.subarray(0,3),{"oc-fileid":"other"}),range(0,2,'"v1"',data.subarray(0,3),{"content-encoding":"gzip"}),range(0,2,'"v1"',Buffer.from("abcd")),new Response("abc")]){
  const c=create();await assert.rejects(c.step(()=>response),e=>e.code==="invalid");assert.throws(()=>c.checkpoint());
 }
});
test("whole digest mismatch refuses publication even with unchanged ETag",async()=>{
 const c=create();await c.step(()=>range(0,2));await c.step(()=>range(3,5,'"v1"',Buffer.from("xxx")));
 await assert.rejects(c.finish(),e=>e.code==="integrity");assert.throws(()=>c.checkpoint());
});
test("incomplete finish rejected; concurrent request refused",async()=>{
 const c=create();await assert.rejects(c.finish(),e=>e.code==="invalid");
 let release;const pending=c.step(()=>new Promise(r=>release=r));
 await assert.rejects(c.step(()=>range(0,2)),e=>e.code==="busy");
 release(range(0,2));await pending;
});
test("discard during pending response prevents commit",async()=>{
 const c=create();let release;const pending=c.step(()=>new Promise(r=>release=r));
 c.discard();release(range(0,2));await assert.rejects(pending,e=>e.code==="session");
});
test("invalid limits and missing digest are rejected",()=>{
 for(const v of [{size:0},{size:33554433},{chunkBytes:1048577},{expected:""},{resourceId:"../x"}])
  assert.throws(()=>createContinuity({size:6,resourceId,expected,...v}));
});

test("aborted body preserves previous complete checkpoint",async()=>{
 const c=create();await c.step(()=>range(0,2));
 const stream=new ReadableStream({start(controller){controller.error(new DOMException("aborted","AbortError"));}});
 const response=new Response(stream,{status:206,headers:{"oc-fileid":resourceId,"etag":'"v1"',"content-range":"bytes 3-5/6","content-length":"3"}});
 await assert.rejects(c.step(()=>response),e=>e.code==="network");
 assert.equal(c.checkpoint().received,3);
 await c.step(()=>range(3,5));assert.equal((await c.finish()).digest,expected);
});
