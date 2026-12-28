// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {versionEntries,versionName,sameKind,versionDays,trashDays} from "../src/versions.mjs";
import {createGraphClient} from "../src/graph.mjs";
const origin="https://drive.example.test",S="storage$space",O="storage$other",F=S+"!file",NAME="Résumé 写真.txt",jwt="fixture.header.signature";
const sha1=b=>createHash("sha1").update(b).digest("hex");
const json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}}),empty=(status,headers={})=>new Response(null,{status,headers});
const code=want=>error=>error.code===want;
// A small server which keeps what is replaced, with the answers of the real one.
async function setup({type="personal",writes=true,content="now"}={}){
  let clock=Date.parse("2026-12-23T10:00:00Z");
  const file={name:NAME,data:Buffer.from(content),at:clock,parent:S},versions=[],calls=[],state={fault:null,damage:false,location:null},upload={};
  const tag=at=>'"tag'+at+'"',stamp=at=>new Date(at).toISOString().replace(/\.000Z$/,"Z"),key=v=>"file.REV."+stamp(v.at);
  const write=data=>{versions.unshift({data:file.data,at:file.at});file.data=Buffer.from(data);file.at=clock+=60000;};
  const item=()=>({id:F,name:file.name,file:{},size:file.data.length,eTag:tag(file.at),lastModifiedDateTime:new Date(file.at).toISOString()});
  const bytes=(data,o,etag,extra)=>{
    const range=/^bytes=(\d+)-(\d+)$/.exec(o.headers.Range??"");
    const part=range?data.subarray(Number(range[1]),Number(range[2])+1):data;
    return new Response(o.method==="HEAD"?null:part,{status:range?206:200,headers:{"OC-FileId":F,ETag:etag,"Content-Length":String(part.length),...(range?{"Content-Range":`bytes ${range[1]}-${range[2]}/${data.length}`}:{}),...extra}});
  };
  const fetcher=async(url,o)=>{
    const u=new URL(url),path=decodeURIComponent(u.pathname);calls.push({method:o.method,path,headers:o.headers});
    assert.equal(u.origin,origin);assert.equal(o.headers.Authorization,path.startsWith("/data/")?undefined:"Bearer secret");
    const fault=state.fault?.(o.method,path);if(fault instanceof Response)return fault;
    if(path==="/graph/v1.0/me/drives")return json({value:[{id:S,name:"Mine",driveType:type,root:{id:S}},{id:O,name:"Other",root:{id:O}}]});
    if(path.endsWith("/children"))return json({value:[item(),{id:S+"!dir",name:"Folder",folder:{}}]});
    if(path==="/dav/meta/"+F+"/v")return new Response(JSON.stringify([{href:"/dav/meta/"+encodeURIComponent(F)+"/",etag:null,size:null},...versions.map(v=>({href:"/dav/meta/"+encodeURIComponent(F)+"/v/"+key(v),etag:tag(v.at),size:String(v.data.length)}))]),{status:207});
    if(path.startsWith("/dav/meta/"+F+"/v/")){
      const v=versions.find(x=>key(x)===path.slice(("/dav/meta/"+F+"/v/").length));if(!v)return empty(404);
      if(o.method==="COPY"){versions.splice(versions.indexOf(v),1);write(v.data);if(fault==="after")throw TypeError("lost");return empty(204);}
      return bytes(state.damage?Buffer.from(v.data).fill(0):v.data,o,tag(v.at),{"OC-Checksum":"SHA1:"+sha1(v.data)});
    }
    if(o.method==="POST"&&path==="/dav/spaces/"+S){
      if(o.headers["If-Match"]!==tag(file.at))return empty(412);
      Object.assign(upload,{size:Number(o.headers["Upload-Length"]),data:Buffer.alloc(0),name:Buffer.from(o.headers["Upload-Metadata"].split(" ")[1],"base64").toString()});
      state.started?.();
      return empty(201,{"Tus-Resumable":"1.0.0",Location:state.location??origin+"/data/tus/a09330bb-be27-4c82-ba2e-a85f1689e3a6/"+jwt});
    }
    if(path.startsWith("/data/tus/")){
      if(o.method==="HEAD")return upload.data?empty(200,{"Tus-Resumable":"1.0.0","Upload-Length":String(upload.size),"Upload-Offset":String(upload.data.length)}):empty(404,{"Tus-Resumable":"1.0.0"});
      upload.data=Buffer.concat([upload.data,Buffer.from(await o.body.arrayBuffer())]);const n=upload.data.length;
      if(n===upload.size){write(upload.data);upload.data=null;}
      if(fault==="after")throw TypeError("lost");
      return empty(204,{"Tus-Resumable":"1.0.0","Upload-Offset":String(n),"OC-FileId":state.identity??F});
    }
    if(path==="/dav/spaces/"+F)return bytes(file.data,o,tag(file.at),{});
    throw Error("unexpected "+o.method+" "+path);
  };
  const client=createGraphClient({origin,token:"secret",accountWrites:writes,processingDelay:1,parseVersions:t=>JSON.parse(t),fetcher});
  await client.listSpaces();
  const look=async()=>(await client.listChildren(S,S)).find(r=>r.id===F);
  return {client,file,versions,calls,state,write,look,record:await look()};
}
const text=async blob=>Buffer.from(await blob.arrayBuffer()).toString();

test("only versions of this file are admitted, newest first",()=>{
  const row=(key,more={})=>({href:"/dav/meta/storage$space%21file/v/"+key,etag:'"e"',size:"3",...more}),base={href:"/dav/meta/storage$space%21file/",etag:null,size:null};
  const list=versionEntries(F,[base,row("file.REV.2026-12-23T18:30:56.890660922Z"),row("file.REV.2026-12-23T18:31:01Z",{size:"0"}),row("file.REV.2026-12-23T18:30:56.890660923Z"),row("file.REV.2026-12-23T18:30:56.890660922Z.1")]);
  assert.deepEqual(list.map(e=>[e.key.slice(9),e.saved,e.size]),[["2026-12-23T18:31:01Z",Date.UTC(2026,11,23,18,31,1),0],["2026-12-23T18:30:56.890660923Z",Date.UTC(2026,11,23,18,30,56,890),3],["2026-12-23T18:30:56.890660922Z.1",Date.UTC(2026,11,23,18,30,56,890),3],["2026-12-23T18:30:56.890660922Z",Date.UTC(2026,11,23,18,30,56,890),3]]);
  for(const bad of [row("other.REV.2026-12-23T18:31:01Z"),row("file.REV.yesterday"),row("file.REV.2026-13-45T18:31:01Z"),row("file.REV.2026-12-23T18:31:01Z/../x"),row("file.REV.2026-12-23T18:31:01Z",{size:"-1"}),row("file.REV.2026-12-23T18:31:01Z",{etag:null}),{...base,href:"/dav/meta/storage$space%21else/"},{...base,href:"%E0%A4%A"}])
    assert.throws(()=>versionEntries(F,[base,bad]),code("invalid"),JSON.stringify(bad));
  assert.throws(()=>versionEntries(F,[row("file.REV.2026-12-23T18:31:01Z"),row("file.REV.2026-12-23T18:31:01Z")]),code("invalid"));
  assert.throws(()=>versionEntries(F,Array(5002).fill(base)),code("incomplete"));
});
test("a downloaded version has its date in the name",()=>{
  const at=new Date(2026,0,5,9,7).getTime();
  assert.equal(versionName("Budget.final.xlsx",at),"Budget.final (2026-01-05 09.07).xlsx");assert.equal(versionName(".env",at),".env (2026-01-05 09.07)");assert.equal(versionName("README",at),"README (2026-01-05 09.07)");
});
test("a new version has to be the same kind of file",()=>{
  for(const [a,b,want] of [["a.txt","b.TXT",true],["a.jpg","b.jpeg",true],["a.docx","a.pdf",false],["README","notes",true],["README","a.txt",false],[".env","x",true]])assert.equal(sameKind(a,b),want,a+" "+b);
});
test("versions are listed, read with their checksum and never without the list",async()=>{
  const f=await setup({content:"first"});f.write("second");f.write("");await f.look();
  await assert.rejects(f.client.downloadVersion(F,"file.REV.2026-12-23T10:00:00Z"),code("denied"));
  const list=await f.client.listVersions(S,F);assert.deepEqual(list.map(e=>e.size),[6,5]);
  assert.equal(await text((await f.client.downloadVersion(F,list[1].key)).blob),"first");
  await assert.rejects(f.client.downloadVersion(F,"file.REV.2020-01-01T00:00:00Z"),code("denied"));
  f.state.damage=true;await assert.rejects(f.client.downloadVersion(F,list[0].key),code("integrity"));
});
test("only the files of own spaces have a list",async()=>{
  const f=await setup();
  assert.equal(f.client.canListVersions(S,F),true);
  for(const [space,id] of [[S,S+"!dir"],[S,S+"!no"],[O,O+"!x"],["no$no","no$no!x"]]){assert.equal(f.client.canListVersions(space,id),false);await assert.rejects(f.client.listVersions(space,id),code("denied"));}
  for(const [status,want] of [[403,"denied"],[404,"denied"],[500,"network"]]){f.state.fault=(m)=>m==="PROPFIND"&&empty(status);await assert.rejects(f.client.listVersions(S,F),code(want));}
  assert.equal((await setup({writes:false})).client.canRestoreVersions(),false);
});
test("restoring keeps what the file had, once",async()=>{
  const f=await setup({content:"first"});f.write("second");await f.look();
  const [entry]=await f.client.listVersions(S,F),after=await f.client.restoreVersion(F,entry.key);
  assert.equal(f.file.data.toString(),"first");assert.deepEqual(after.map(e=>e.size),[6]);
  assert.equal(f.calls.filter(c=>c.method==="COPY").length,1);
  // The old listing admits no change any more, the new list of versions does.
  assert.equal(f.client.canChange(S,S,F),false);
  await f.client.restoreVersion(F,after[0].key);assert.equal(f.file.data.toString(),"second");
});
test("the result of a restore is read, not guessed",async()=>{
  const f=await setup({content:"first"});f.write("second");await f.look();let [entry]=await f.client.listVersions(S,F);
  f.state.fault=m=>m==="COPY"?"after":null;await f.client.restoreVersion(F,entry.key);assert.equal(f.file.data.toString(),"first");
  f.state.fault=null;[entry]=await f.client.listVersions(S,F);
  f.state.fault=m=>{if(m==="COPY")throw TypeError("lost");};await assert.rejects(f.client.restoreVersion(F,entry.key),code("refused"));
  for(const [status,want] of [[403,"denied"],[404,"denied"],[423,"locked"],[425,"locked"],[507,"denied"]]){f.state.fault=m=>m==="COPY"&&empty(status);await assert.rejects(f.client.restoreVersion(F,entry.key),code(want),String(status));}
  f.state.fault=m=>m==="COPY"&&empty(500);await assert.rejects(f.client.restoreVersion(F,entry.key),code("refused"));
  f.state.fault=m=>m==="HEAD"&&empty(500);await assert.rejects(f.client.restoreVersion(F,entry.key),code("uncertain"));
  assert.equal(f.file.data.toString(),"second");
});
const next=new File(["new content"],"whatever.txt");
test("a new version goes to the file that was on the screen and keeps the content before",async()=>{
  const f=await setup({content:"first"});assert.equal(f.client.canReplace(S,S,F),true);assert.equal(f.client.canReplace(S,S,S+"!dir"),false);
  const done=await f.client.startReplace(S,S,f.record,next);
  assert.equal(done.kept,"yes");assert.equal(done.name,NAME);assert.equal(f.file.data.toString(),"new content");assert.deepEqual(f.versions.map(v=>v.data.toString()),["first"]);
  const post=f.calls.find(c=>c.method==="POST");assert.equal(post.headers["If-Match"],f.record.version);assert.equal(Buffer.from(post.headers["Upload-Metadata"].split(" ")[1],"base64").toString(),NAME);
  assert.equal(f.client.uploadState(),null);assert.equal(f.client.canReplace(S,S,F),false);
});
test("a file that changed before is not replaced, one that changes meanwhile is kept and told",async()=>{
  const f=await setup({content:"first"});f.write("by somebody else");
  await assert.rejects(f.client.startReplace(S,S,f.record,next),code("conflict"));assert.equal(f.file.data.toString(),"by somebody else");assert.equal(f.client.uploadState(),null);
  const record=await f.look();f.state.started=()=>f.write("at the same time");
  const done=await f.client.startReplace(S,S,record,next);assert.equal(done.kept,"changed");
  assert.deepEqual(f.versions.map(v=>v.data.toString()),["at the same time","by somebody else","first"]);
});
test("a lost answer is resolved by the content, also under a new name",async()=>{
  const f=await setup({content:"first"});f.state.fault=m=>m==="PATCH"?"after":null;
  await assert.rejects(f.client.startReplace(S,S,f.record,next),code("network"));assert.equal(f.client.uploadState().phase,"paused");
  f.file.name="Renamed.txt";
  const done=await f.client.resumeUpload();assert.equal(done.kept,"yes");assert.equal(f.versions.length,1);assert.equal(f.calls.filter(c=>c.method==="PATCH").length,1);
});
test("an interruption before the server got it sends it again",async()=>{
  const f=await setup({content:"first"});f.state.fault=m=>{if(m==="PATCH")throw TypeError("lost");};
  await assert.rejects(f.client.startReplace(S,S,f.record,next),code("network"));f.state.fault=null;
  assert.equal((await f.client.resumeUpload()).kept,"yes");assert.equal(f.file.data.toString(),"new content");
});
test("foreign addresses, other identities and refusals end it",async()=>{
  for(const location of ["https://evil.example/data/tus/a09330bb-be27-4c82-ba2e-a85f1689e3a6/"+jwt,origin+"/data/tus/x/"+jwt,origin+"/data/tus/a09330bb-be27-4c82-ba2e-a85f1689e3a6/"+jwt+"?a=1",origin+"/elsewhere","nonsense"]){
    const f=await setup();f.state.location=location;await assert.rejects(f.client.startReplace(S,S,f.record,next),code("uncertain"),location);assert.ok(!f.calls.some(c=>c.method==="PATCH"));
  }
  const g=await setup();g.state.identity=S+"!else";await assert.rejects(g.client.startReplace(S,S,g.record,next),code("uncertain"));
  for(const status of [403,404,423,507]){const h=await setup();h.state.fault=m=>m==="POST"&&empty(status);await assert.rejects(h.client.startReplace(S,S,h.record,next),code("denied"));assert.equal(h.client.uploadState(),null);assert.equal(h.file.data.toString(),"now");}
});
test("the time for which versions are kept is only told if it is known",async()=>{
  const say=body=>versionDays(async(url,o)=>{assert.equal(url,"/settings.json");assert.equal(o.credentials,"omit");assert.equal(o.headers,undefined);if(body instanceof Error)throw body;return body instanceof Response?body:new Response(body);});
  assert.equal(await say('{"versionDays":90}'),90);assert.equal(await trashDays(async()=>new Response('{"versionDays":90,"trashDays":30}')),30);assert.equal(await trashDays(async()=>new Response('{"versionDays":90}')),null);
  for(const body of ['{"versionDays":0}','{"versionDays":"90"}','{"versionDays":-1}','{"versionDays":10000}','{"versionDays":1.5}',"{}","null","<html>",'{"versionDays":90}'+" ".repeat(2000),new Response("{}",{status:404}),new Error("offline")])assert.equal(await say(body),null,String(body));
});
