// SPDX-License-Identifier: Apache-2.0
import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {awayText,createAway,TRIES} from "../dist/waiting.mjs";
const dist=name=>readFile(new URL("../dist/"+name,import.meta.url),"utf8");
function stage(online=true){
  const listeners={},timers=[],node=()=>({textContent:"",hidden:true,focused:0,focus(){this.focused++;},addEventListener(name,f){this["on"+name]=f;}});
  const parts={page:node(),title:node(),text:node(),button:node()},world={online};
  const away=createAway({parts,now:()=>world.online,target:{document:{hidden:false},addEventListener(name,f){listeners[name]=f;}},later:(f,ms)=>{const t={f,ms,on:true};timers.push(t);return t;},stop:t=>{if(t)t.on=false;}});
  return {away,parts,world,listeners,waiting:()=>timers.filter(t=>t.on),fire(){const t=timers.find(t=>t.on);t.on=false;t.f();}};
}
test("the page says only what is known, and takes the focus once",()=>{
  const s=stage();s.away.show(()=>{});
  assert.equal(s.parts.page.hidden,false);assert.equal(s.parts.title.textContent,"Drive does not answer");assert.equal(s.parts.title.focused,1);
  s.world.online=false;s.listeners.offline();assert.equal(s.parts.title.textContent,"You are offline");
  s.away.show(()=>{});assert.equal(s.parts.title.focused,1);assert.notDeepEqual(awayText(true),awayText(false));
});
test("it tries by itself, less and less often, and says that it does",()=>{
  const s=stage(),seen=[];const run=()=>{seen.push(s.away.quiet());s.away.show(run);};s.away.show(run);
  for(let i=0;i<6;i++){assert.deepEqual(s.waiting().map(t=>t.ms),[TRIES[Math.min(i,TRIES.length-1)]]);s.fire();}
  assert.deepEqual(seen,Array(6).fill(true));assert.equal(s.away.quiet(),false);
  s.parts.button.onclick();assert.equal(seen.at(-1),false);assert.deepEqual(s.waiting().map(t=>t.ms),[TRIES[0]]);
});
test("without a network it waits for the browser to say that it is back",()=>{
  const s=stage(false);let runs=0;s.away.show(()=>{runs++;});assert.equal(s.waiting().length,0);
  s.world.online=true;s.listeners.online();assert.equal(s.waiting().length,1);s.fire();assert.equal(runs,1);
});
test("nothing is tried any more once the page is gone",()=>{
  const s=stage();let runs=0;s.away.show(()=>{runs++;});s.away.hide();assert.equal(s.waiting().length,0);
  s.listeners.online();s.parts.button.onclick();assert.equal(runs,0);assert.equal(s.parts.page.hidden,true);
});
test("a device keeps exactly these files, each with its fingerprint",async()=>{
  const worker=await dist("worker.js"),files=JSON.parse(/^const FILES=(\{[^}]*\});$/m.exec(worker)[1]);
  assert.deepEqual(Object.keys(files),["/offline.html","/offline.mjs","/drive.css","/gc-ui/tokens.css","/gc-ui/components.css","/brand/app-icon-small.svg"]);
  for(const [path,integrity] of Object.entries(files))assert.equal(integrity,"sha256-"+createHash("sha256").update(await readFile(new URL("../dist"+path,import.meta.url))).digest("base64"),path);
  assert.match(worker,/^const CACHE="drive-away-[0-9a-f]{12}";$/m);assert.ok(!worker.includes("$"+"VERSION"));
});
test("both pages carry the same drawing and the same words",async()=>{
  const art=(await readFile(new URL("../src/art/away.svg",import.meta.url),"utf8")).trim(),offline=await dist("offline.html");
  for(const page of [offline,await dist("explorer.html")])assert.equal(page.split(art).length,2);
  for(const text of [...awayText(true),...awayText(false)])assert.ok(offline.includes(">"+text+"<"),text);
  assert.ok(!/style="|<style|<script(?! type="module" src)/.test(offline),"allowed by the rules of the page");
});
