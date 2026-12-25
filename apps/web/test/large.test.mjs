// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createGraphClient} from "../src/graph.mjs";
import {MAX_TRANSFER,createBreather,createChecksum,createCollector,formatSize,parseChecksum,waitForNetwork} from "../src/transfer.mjs";
const MiB=1024*1024,origin="https://drive.example.test",space="storage$space",id=space+"!big",cap="/data/fixture.header.signature";
const bytes=new Uint8Array(33*MiB+5);for(let i=0;i<bytes.length;i++)bytes[i]=(i*31+(i>>8))&255;
const sumOf=b=>{const s=createChecksum();s.update(b);return s.hex();};
const sum=sumOf(bytes),file=new File([bytes],"Holiday.mp4");
const json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}});
const sums=(value,item=id)=>`<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:response><d:prop><oc:fileid>${item}</oc:fileid><oc:checksums><oc:checksum>SHA1:00 MD5:11 ADLER32:${value}</oc:checksum></oc:checksums></d:prop></d:response></d:multistatus>`;
// A small server with one file. "faults" are used up in order by the matching request.
function server({faults=[],stored=false,reported=sum}={}){
  const s={received:0,stored,log:[],got:new Uint8Array(bytes.length),session:false};
  s.fetch=async(url,o)=>{
    const {pathname}=new URL(url),{method}=o,kind=pathname===cap?method:method==="PROPFIND"?"PROPFIND":pathname.endsWith("/createUploadSession")?"POST":pathname.startsWith("/dav/")?"GET":"list";
    s.log.push(kind+(o.headers?.Range?" "+o.headers.Range:kind==="PATCH"?" "+o.headers["Upload-Offset"]+"+"+o.body.size:""));
    const fault=faults[0]?.at===kind&&(faults[0].skip??0)===0?faults.shift():(faults[0]?.at===kind&&faults[0].skip--,null);
    if(fault?.before)throw Error("network changed");
    if(fault?.status)return new Response(null,{status:fault.status});
    if(kind==="list")return json(pathname.endsWith("/me/drives")?{value:[{id:space,name:"Mine",root:{id:space}}]}:{value:s.stored?[{id,name:file.name,file:{},size:bytes.length}]:[]});
    if(kind==="POST"){s.session=true;return json({uploadUrl:cap,protocol:"tus",uploadLength:bytes.length});}
    const tus=(status,h={})=>new Response(null,{status,headers:{"Tus-Resumable":"1.0.0",...h}});
    if(kind==="HEAD")return s.session?tus(200,{"Upload-Offset":String(s.received),"Upload-Length":String(bytes.length)}):tus(404);
    if(kind==="PATCH"){
      assert.equal(Number(o.headers["Upload-Offset"]),s.received);
      const part=new Uint8Array(await o.body.arrayBuffer()).subarray(0,fault?.partial??o.body.size);
      s.got.set(part,s.received);s.received+=part.byteLength;
      if(s.received===bytes.length){s.stored=true;s.session=false;}
      if(fault)throw Error("connection lost");
      return tus(204,{"Upload-Offset":String(s.received),"OC-FileId":id});
    }
    if(kind==="PROPFIND")return new Response(sums(reported),{status:207});
    const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(o.headers.Range).map(Number),whole=bytes.subarray(a,b+1);
    const body=fault?.partial===undefined?whole:new ReadableStream({start(c){c.enqueue(whole.slice(0,fault.partial));},pull(c){c.error(Error("connection lost"));}});
    return new Response(body,{status:206,headers:{"OC-FileId":id,"Content-Length":String(whole.length),"Content-Range":`bytes ${a}-${b}/${bytes.length}`,ETag:fault?.etag??'"v1"'}});
  };
  return s;
}
async function open(s,options={}){
  const client=createGraphClient({...options,origin,token:"fixture.test-token",accountWrites:true,processingDelay:1,fetcher:s.fetch});
  await client.listSpaces();await client.listChildren(space,space);s.log.length=0;return client;
}
const count=(s,kind)=>s.log.filter(l=>l.startsWith(kind)).length;

test("the checksum is the standard one, in any division",()=>{
  assert.equal(sumOf(new TextEncoder().encode("Wikipedia")),"11e60398");assert.equal(createChecksum().hex(),"00000001");
  const s=createChecksum();for(let i=0;i<bytes.length;){const n=Math.min(bytes.length,i+1+(i%700001));s.update(bytes.subarray(i,n));i=n;}
  assert.equal(s.hex(),sum);
  const high=new Uint8Array(9000).fill(255);let a=1,b=0;for(const x of high){a=(a+x)%65521;b=(b+a)%65521;}
  assert.equal(parseInt(sumOf(high),16),b*65536+a);
});
test("only the checksum of the requested item is accepted",()=>{
  assert.equal(parseChecksum(sums("0a1b2c3d"),id),"0a1b2c3d");
  for(const text of [sums("0a1b2c3d",id+"x"),sums("0a1b2c3"),sums("zz1b2c3d"),sums("0a1b2c3d")+sums("0a1b2c3d"),"",sums("0a1b2c3d").replace("ADLER32","CRC32")])assert.equal(parseChecksum(text,id),null);
});
test("a large file is sent in growing pieces and compared by checksum, not downloaded",async()=>{
  const s=server(),client=await open(s);
  const done=await client.startUpload(space,space,file);
  assert.equal(done.bytes,bytes.length);assert.equal(done.digest,null);
  assert.ok(Buffer.from(s.got).equals(Buffer.from(bytes)));
  assert.deepEqual(s.log.filter(l=>l.startsWith("PATCH")).slice(0,4),[`PATCH 0+${MiB}`,`PATCH ${MiB}+${2*MiB}`,`PATCH ${3*MiB}+${4*MiB}`,`PATCH ${7*MiB}+${4*MiB}`]);
  assert.equal(count(s,"PROPFIND"),1);assert.equal(count(s,"GET"),0);
});
test("the checksum stays right when a piece arrived only in part",async()=>{
  const s=server({faults:[{at:"PATCH",skip:2,partial:12345}]}),client=await open(s);
  await assert.rejects(client.startUpload(space,space,file),e=>e.code==="network");
  assert.equal(client.uploadState().phase,"paused");
  await client.resumeUpload();
  assert.ok(Buffer.from(s.got).equals(Buffer.from(bytes)));assert.equal(count(s,"POST"),1);
});
test("damage, a file that changed and a missing checksum are never reported as uploaded",async()=>{
  const damaged=await open(server({reported:"00000001"}));
  await assert.rejects(damaged.startUpload(space,space,file),e=>e.code==="integrity");assert.equal(damaged.uploadState().phase,"uncertain");
  const changing=new File([bytes],"Changing.mp4");changing.slice=()=>({arrayBuffer:async()=>{throw Error("changed");}});
  const s=server(),client=await open(s);
  await assert.rejects(client.startUpload(space,space,changing),e=>e.code==="integrity"&&/changed/.test(e.message));assert.equal(count(s,"PATCH"),0);
  const none=server({reported:"none"}),waiting=await open(none);
  await assert.rejects(waiting.startUpload(space,space,file),e=>e.code==="network");assert.equal(waiting.uploadState().phase,"verify");assert.ok(count(none,"PROPFIND")>20);
});
test("a file over the limit is refused before anything is sent",async()=>{
  const s=server(),client=await open(s),huge=new File([],"Huge.mp4");Object.defineProperty(huge,"size",{value:MAX_TRANSFER+1});
  await assert.rejects(client.startUpload(space,space,huge),e=>e.code==="invalid"&&/2 GB/.test(e.message));assert.deepEqual(s.log,[]);
});
test("the largest file is admitted by the server's own numbers",async()=>{
  const s=server({faults:[{at:"PATCH",before:true}]}),largest=new File([],"Largest.mp4");
  Object.defineProperty(largest,"size",{value:MAX_TRANSFER});largest.slice=(from,to)=>({size:to-from,arrayBuffer:async()=>new ArrayBuffer(to-from)});
  const client=await open({log:s.log,fetch:async(url,o)=>{
    const r=await s.fetch(url,o);
    if(url.endsWith("/createUploadSession"))return json({uploadUrl:cap,protocol:"tus",uploadLength:MAX_TRANSFER});
    if(o.method==="HEAD")r.headers.set("Upload-Length",String(MAX_TRANSFER));
    return r;
  }});
  await assert.rejects(client.startUpload(space,space,largest),e=>e.code==="network");
  assert.deepEqual({...client.uploadState()},{name:"Largest.mp4",total:MAX_TRANSFER,received:0,phase:"paused"});
});
test("a large download goes on where it stopped",async()=>{
  const s=server({stored:true,faults:[{at:"GET",before:true},{at:"GET",partial:5*MiB},{at:"GET",status:503},{at:"GET",partial:0}]}),client=await open(s),seen=[];
  const result=await client.download(space,id,undefined,p=>seen.push(p));
  assert.equal(result.bytes,bytes.length);assert.equal(result.digest,null);
  assert.ok(Buffer.from(await result.blob.arrayBuffer()).equals(Buffer.from(bytes)));
  assert.deepEqual(s.log.filter(l=>l.startsWith("GET")),["GET bytes=0-34603012","GET bytes=0-34603012","GET bytes=5242880-34603012","GET bytes=5242880-34603012","GET bytes=5242880-34603012"]);
  assert.equal(seen.filter(p=>p.waiting).length,4);assert.equal(seen.at(-1).received,bytes.length);
});
test("a fast download leaves room for everything else",async()=>{
  const s=server({stored:true}),fetch=s.fetch;
  // All content is ready at once, in small parts.
  s.fetch=async(url,o)=>{
    const r=await fetch(url,o);if(!o.headers.Range)return r;
    const whole=new Uint8Array(await r.arrayBuffer());
    return new Response(new ReadableStream({start(c){for(let i=0;i<whole.length;i+=8192)c.enqueue(whole.subarray(i,i+8192));c.close();}}),{status:206,headers:r.headers});
  };
  const client=await open(s);let turns=0,busy=true;
  const other=(async()=>{while(busy){await new Promise(r=>setImmediate(r));turns++;}})();
  const stop=new AbortController();let first=true,at;
  try{
    await assert.rejects(client.download(space,id,stop.signal,()=>{if(first){first=false;at=turns;setTimeout(()=>stop.abort(),40);}}),e=>e.code==="cancelled");
    assert.ok(turns>at,"nothing else ran");
  }finally{busy=false;await other;}
  const breathe=createBreather(0);let ran=false;setImmediate(()=>{ran=true;});for(let i=0;i<20;i++){while(performance.now()%1<0.01);await breathe();}assert.equal(ran,true);
});
test("a changed, damaged or cancelled large download is not saved",async()=>{
  const changed=await open(server({stored:true,faults:[{at:"GET",partial:MiB},{at:"GET",etag:'"v2"'}]}));
  await assert.rejects(changed.download(space,id),e=>e.code==="invalid"&&/changed/.test(e.message));
  const weak=server({stored:true,faults:[{at:"GET",partial:MiB,etag:'W/"v1"'}]}),w=await open(weak);
  await assert.rejects(w.download(space,id),e=>e.code==="network");assert.equal(count(weak,"GET"),1);
  await assert.rejects((await open(server({stored:true,reported:"00000001"}))).download(space,id),e=>e.code==="integrity");
  const stop=new AbortController(),c=await open(server({stored:true}));
  await assert.rejects(c.download(space,id,stop.signal,()=>stop.abort()),e=>e.code==="cancelled");
  assert.equal(c.canDownload(space,id),true);
  const dead=server({stored:true,faults:Array.from({length:40},()=>({at:"GET",before:true}))}),d=await open(dead);
  await assert.rejects(d.download(space,id),e=>e.code==="network");assert.equal(count(dead,"GET"),11);
  await assert.rejects(c.downloadVerified(space,id,"0".repeat(64)),e=>e.code==="invalid");
});
test("sizes are short and streams are collected completely",async()=>{
  assert.deepEqual([0,1,999,1000,8388611,999500,1e9,2147483648].map(formatSize),["0 bytes","1 byte","999 bytes","1 KB","8.4 MB","1 MB","1 GB","2.1 GB"]);
  const c=createCollector(4);for(const p of ["ab","cde","","f"])c.add(new TextEncoder().encode(p));assert.equal(await c.finish("text/plain").text(),"abcdef");
});
test("waiting ends early when the device is online, and leaves nothing behind",async()=>{
  const target=new EventTarget();target.document=new EventTarget();
  for(const [t,name] of [[target,"online"],[target.document,"visibilitychange"]]){const w=waitForNetwork(60000,undefined,target);t.dispatchEvent(new Event(name));await w;}
  const stop=new AbortController(),w=waitForNetwork(60000,stop.signal,target);stop.abort();await w;await waitForNetwork(60000,stop.signal,target);await waitForNetwork(1,undefined,target);
});
test("requests wait for a renewed sign-in, and an outage is not the end of the session",async()=>{
  let ready=true,asked=0;
  const s=server(),client=await open(s,{authorize:async()=>{asked++;return ready;}});
  ready=false;
  await assert.rejects(client.listChildren(space,space),e=>e.code==="network");assert.deepEqual(s.log,[]);
  ready=true;await client.listChildren(space,space);
  const before=asked;await client.startUpload(space,space,file);
  // The signed transfer link needs no token; the four requests around it do.
  assert.equal(asked-before,s.log.filter(l=>/^(POST|list|PROPFIND)/.test(l)).length-1);
  const closing=await open(server(),{authorize:async()=>true});closing.close();
  await assert.rejects(closing.listChildren(space,space),e=>e.code==="session");
});
