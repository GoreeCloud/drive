// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createMemory,nextTip,placeTip} from "../src/first.mjs";
const shelf=()=>{const kept=new Map();return {kept,getItem:k=>kept.get(k)??null,setItem:(k,v)=>kept.set(k,v)};};
test("what was seen is kept for each account, under a name that does not tell which",async()=>{
  const store=shelf(),memory=createMemory(()=>store),alice=await memory.nameOf("alice@example"),bob=await memory.nameOf("bob@example");
  assert.match(alice,/^[0-9a-f]{12}$/);assert.notEqual(alice,bob);assert.equal(alice,await memory.nameOf("alice@example"));
  memory.set(alice,"guide","3");assert.equal(memory.get(alice,"guide"),"3");assert.equal(memory.get(bob,"guide"),"");
  assert.doesNotMatch([...store.kept].flat().join(),/alice|example/);
  assert.equal(createMemory(()=>store).get(alice,"guide"),"3");
});
test("without an account nothing is written, and a browser that keeps nothing still works",()=>{
  const store=shelf(),memory=createMemory(()=>store);
  memory.set(null,"tips","new");assert.equal(memory.get(null,"tips"),"new");assert.equal(store.kept.size,0);
  memory.forget();assert.equal(memory.get(null,"tips"),"");
  const blocked=createMemory(()=>{throw Error("blocked");});blocked.set("a","guide","done");assert.equal(blocked.get("a","guide"),"done");
});
test("odd stored values are ignored, and only known ones are written",()=>{
  const store=shelf(),memory=createMemory(()=>store);store.setItem("drive-first-guide-a","<img src=x>");assert.equal(memory.get("a","guide"),"");
  assert.throws(()=>memory.set("a","other","1"));assert.throws(()=>memory.set("a","guide","<b>"));
});
test("the next tip is the first one that is new and has its control on the screen",()=>{
  assert.equal(nextTip(["new","more","access"],[],()=>true),"new");assert.equal(nextTip(["new","more","access"],["new"],n=>n!=="more"),"access");assert.equal(nextTip(["new"],["new"],()=>true),null);assert.equal(nextTip(["new"],[],()=>false),null);
});
test("a tip stays on the page, beside its control and never over it",()=>{
  const size={width:372,height:182},phone={width:390,height:844},wide={width:1440,height:900};
  for(const [page,target] of [[wide,{x:20,y:84,width:115,height:56}],[wide,{x:1110,y:384,width:290,height:52}],[wide,{x:1010,y:840,width:44,height:44}],[phone,{x:338,y:404,width:44,height:44}],[phone,{x:260,y:690,width:112,height:56}],[phone,{x:20,y:110,width:350,height:70}],[{width:320,height:568},{x:270,y:300,width:44,height:44}]]){
    const w={...size,width:Math.min(372,page.width-24)},p=placeTip(target,w,page);
    assert.ok(p.x>=0&&p.y>=0&&p.x+w.width<=page.width&&p.y+w.height<=page.height,JSON.stringify([target,p]));
    assert.ok(p.x>=target.x+target.width||p.x+w.width<=target.x||p.y>=target.y+target.height||p.y+w.height<=target.y,"covers "+JSON.stringify([target,p]));
    assert.ok(p.tail>=30);
  }
  assert.equal(placeTip({x:20,y:84,width:115,height:56},size,wide).side,"right");assert.equal(placeTip({x:1110,y:384,width:290,height:52},size,wide).side,"left");
});
