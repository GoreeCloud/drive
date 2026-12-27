// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {placePhoto,createPhotos,MAX_PHOTO} from "../src/photo.mjs";
import {createGraphClient} from "../src/graph.mjs";
const ID="312c0871-5ef7-4b3a-85b6-0e4074c64049";

test("what is cut never leaves the picture",()=>{
  for(const [w,h] of [[400,300],[300,900],[64,64]])for(const at of [{},{x:-5,y:9,zoom:1},{x:0,y:1,zoom:3},{x:.4,y:.6,zoom:99},{zoom:0}]){
    const p=placePhoto({width:w,height:h},at);assert.ok(p.left>=-1e-9&&p.top>=-1e-9&&p.left+p.side<=w+1e-9&&p.top+p.side<=h+1e-9,JSON.stringify([w,h,at,p]));assert.ok(p.zoom>=1&&p.zoom<=4);
  }
  assert.deepEqual(placePhoto({width:400,height:300}),{x:.5,y:.5,zoom:1,left:50,top:0,side:300});
});
test("a photo is asked for once, and forgotten with the session",async()=>{
  const asked=[],dropped=[];let blob={};const p=createPhotos({load:async id=>{asked.push(id);if(id==="bad")throw Error();return blob;},makeUrl:()=>"blob:"+asked.length,dropUrl:u=>dropped.push(u)});
  assert.equal(await p.ask("me"),"blob:1");assert.equal(await p.ask("me"),"blob:1");assert.equal(await p.ask("bad"),null);assert.deepEqual(asked,["me","bad"]);
  blob=null;p.forget("me");assert.equal(await p.ask("me"),null);assert.deepEqual(dropped,["blob:1"]);blob={};const late=p.ask("x");p.clear();assert.equal(await late,null);
});
test("photos are read for people only, and saved as small JPEG pictures",async()=>{
  const calls=[];let answer=()=>new Response(new Uint8Array([1,2,3]),{headers:{"Content-Type":"image/jpeg"}});
  const client=createGraphClient({origin:"https://drive.example.test",token:"fixture.test-token",accountWrites:true,fetcher:async(url,o)=>{calls.push([o.method,new URL(url).pathname,o.body?.size??null]);return answer();}});
  assert.equal((await client.photoOf("me")).size,3);assert.equal((await client.photoOf(ID)).type,"image/jpeg");assert.equal(await client.photoOf("../me"),null);assert.equal(await client.photoOf(ID.toUpperCase()),null);
  assert.deepEqual(calls,[["GET","/graph/v1.0/me/photo/$value",null],["GET","/graph/v1.0/users/"+ID+"/photo/$value",null]]);
  answer=()=>new Response("<svg/>",{headers:{"Content-Type":"image/svg+xml"}});assert.equal(await client.photoOf("me"),null);answer=()=>new Response("",{status:404});assert.equal(await client.photoOf("me"),null);
  answer=()=>new Response(null,{status:200});await client.setPhoto(new Blob(["abc"],{type:"image/jpeg"}));await client.setPhoto(null);assert.deepEqual(calls.slice(-2),[["PUT","/graph/v1.0/me/photo/$value",3],["DELETE","/graph/v1.0/me/photo/$value",null]]);
  for(const bad of [new Blob(["a"],{type:"image/svg+xml"}),new Blob([],{type:"image/jpeg"}),new Blob([new Uint8Array(MAX_PHOTO+1)],{type:"image/jpeg"})])await assert.rejects(client.setPhoto(bad),{code:"invalid"});
  answer=()=>new Response("",{status:500});await assert.rejects(client.setPhoto(null),{code:"network"});
});
