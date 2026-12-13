// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createGraphClient} from "../src/graph.mjs";
import {validateFolderName,folderPath,isLocalWriteOrigin} from "../src/workspace.mjs";
const origin="http://127.0.0.1:4321",token="fixture.test-token",sid="storage$space",root=sid,child=sid+"!folder";
const space={id:sid,name:"Fixture",root:{id:root}};
const existing={id:child,name:"Existing",folder:{}};
const created={id:sid+"!new",name:"New folder",folder:{}};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});
const list=records=>json({value:records});
const response=status=>new Response(null,{status});
async function fixture(replies=[],options={}){
 const calls=[];
 const client=createGraphClient({origin,token,developmentWrites:true,...options,fetcher:async(url,opts)=>{
  calls.push({url,opts});
  if(url.endsWith("/me/drives"))return list([space]);
  const next=replies.shift();
  if(typeof next==="function")return next(url,opts);
  if(!next)throw Error("Unexpected request");
  return next;
 }});
 await client.listSpaces();
 return {client,calls};
}
test("portable single segment and exact resource path",()=>{
 assert.equal(validateFolderName("Café 2026"),"Café 2026");
 assert.equal(folderPath(sid,child,"Café 2026"),"/dav/spaces/storage%24space!folder/Caf%C3%A9%202026");
 assert.equal(folderPath(sid,root,"folder"),"/dav/spaces/storage%24space/folder");
 for(const name of ["",".","..","../name","name/part","name\\part","%2f","bad?","CON","con.txt"," x","x.","x ","a\u0000b","a\u202eb","Cafe\u0301","x".repeat(256),"é".repeat(128),"\ud800"])
  assert.throws(()=>validateFolderName(name));
 for(const parent of ["other$space!folder",sid+"!","../x",sid+"!a!b",sid+"!a$b"])
  assert.throws(()=>folderPath(sid,parent,"New"));
});
test("write admission is loopback and explicit only",async()=>{
 for(const [url,enabled] of [[origin,false],["https://drive.example.test",true]]){
  const {client,calls}=await fixture([list([existing])],{origin:url,developmentWrites:enabled});
  await client.listChildren(sid,root);
  assert.equal(client.canCreateFolder(sid,root),false);
  await assert.rejects(client.createFolder(sid,root,"New folder"),e=>e.code==="denied");
  assert.equal(calls.length,2);
 }
 for(const url of ["https://localhost","http://[::1]:1234",origin])assert.equal(isLocalWriteOrigin(url),true);
 for(const url of ["https://localhost.evil.test","https://user@localhost","http://127.0.0.1/path"])assert.equal(isLocalWriteOrigin(url),false);
});
test("exact bodyless MKCOL and independent listing readback",async()=>{
 const {client,calls}=await fixture([list([existing]),response(201),list([existing,created])]);
 await client.listChildren(sid,root);assert.equal(client.canCreateFolder(sid,root),true);
 assert.equal((await client.createFolder(sid,root,"New folder")).id,created.id);
 assert.equal(calls[2].url,origin+"/dav/spaces/storage%24space/New%20folder");
 assert.equal(calls[2].opts.method,"MKCOL");
 assert.equal(calls[2].opts.body,undefined);
 assert.equal(calls[2].opts.headers.Authorization,"Bearer "+token);
 assert.equal(calls[2].opts.credentials,"omit");assert.equal(calls[2].opts.redirect,"error");
 assert.equal(calls[3].opts.method,"GET");assert.equal(calls[3].url,calls[1].url);
 assert.equal(client.canCreateFolder(sid,root),false);
});
test("nested destination is current listing only",async()=>{
 const {client,calls}=await fixture([list([existing]),list([]),response(201),list([created])]);
 await client.listChildren(sid,root);
 await assert.rejects(client.createFolder(sid,child,"New folder"),e=>e.code==="denied");
 await client.listChildren(sid,child);
 await assert.rejects(client.createFolder(sid,root,"New folder"),e=>e.code==="denied");
 await client.createFolder(sid,child,"New folder");
 assert.equal(calls[3].url,origin+"/dav/spaces/storage%24space!folder/New%20folder");
});
test("invalid names and existing name collisions refuse before write",async()=>{
 const {client,calls}=await fixture([list([existing,{id:sid+"!file",name:"Café",file:{},size:2}])]);
 const records=await client.listChildren(sid,root);records.length=0;
 for(const name of ["existing","CAFÉ"])await assert.rejects(client.createFolder(sid,root,name),e=>e.code==="conflict");
 await assert.rejects(client.createFolder(sid,root,"../escape"),e=>e.code==="invalid");
 assert.equal(calls.length,2);
});
test("collision, access denial and unexpected status invalidate write admission",async()=>{
 for(const [status,code] of [[405,"conflict"],[409,"conflict"],[412,"conflict"],[403,"denied"],[404,"denied"],[500,"uncertain"],[200,"uncertain"],[302,"uncertain"]]){
  const {client,calls}=await fixture([list([existing]),response(status)]);
  await client.listChildren(sid,root);
  await assert.rejects(client.createFolder(sid,root,"New folder"),e=>e.code===code);
  await assert.rejects(client.createFolder(sid,root,"New folder"),e=>e.code==="denied");
  assert.equal(calls.length,3);
 }
});
test("401 closes session",async()=>{
 const {client}=await fixture([list([]),response(401)]);
 await client.listChildren(sid,root);
 await assert.rejects(client.createFolder(sid,root,"New folder"),e=>e.code==="session");
 await assert.rejects(client.listSpaces(),e=>e.code==="session");
});
test("uncertain transport never retries and requires refresh",async()=>{
 const {client,calls}=await fixture([list([]),()=>{throw new TypeError("network");},list([created])]);
 await client.listChildren(sid,root);
 await assert.rejects(client.createFolder(sid,root,"New folder"),e=>e.code==="uncertain");
 await assert.rejects(client.createFolder(sid,root,"New folder"),e=>e.code==="denied");
 await client.listChildren(sid,root);
 await assert.rejects(client.createFolder(sid,root,"New folder"),e=>e.code==="conflict");
 assert.equal(calls.filter(c=>c.opts.method==="MKCOL").length,1);
});
test("acknowledgement without exact new folder readback is uncertain",async()=>{
 for(const readback of [list([]),list([{...created,folder:undefined,file:{}}]),list([{...created,id:"other$space!new"}]),list([{...created,id:child}]),list([created,{...created,id:sid+"!duplicate"}]),json({error:"failure"},503)]){
  const {client}=await fixture([list([existing]),response(201),readback]);
  await client.listChildren(sid,root);
  await assert.rejects(client.createFolder(sid,root,"New folder"),e=>e.code==="uncertain");
  assert.equal(client.canCreateFolder(sid,root),false);
 }
});
test("disconnect fences delayed mutation acknowledgement",async()=>{
 let release,started;
 const gate=new Promise(r=>started=r);
 const {client,calls}=await fixture([list([]),()=>new Promise(r=>{release=r;started();})]);
 await client.listChildren(sid,root);
 const pending=client.createFolder(sid,root,"New folder");
 await gate;client.close();release(response(201));
 await assert.rejects(pending,e=>e.code==="session");
 assert.equal(calls.length,3);
});
