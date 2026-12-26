// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {planNames,nounFor} from "../src/rename.mjs";
import {createGraphClient} from "../src/graph.mjs";
const file=(name,id=name)=>({id,name,kind:"file"}),folder=(name,id=name)=>({id,name,kind:"folder"});
const names=plan=>plan.lines.map(l=>l.name),problems=plan=>plan.lines.map(l=>l.problem),marks=line=>line.parts.map(p=>p.mark?"["+p.text+"]":p.text).join("");
const A=file("Floor plan.pdf"),B=file("Oak and sage.jpg"),F=folder("Old.stuff");

test("text in front, replaced words and numbers leave the end of a file name alone",()=>{
  const front=planNames([A,B],[A,B],{mode:"front",front:"Kitchen, "});
  assert.deepEqual(front.lines.map(marks),["[Kitchen, ]Floor plan.pdf","[Kitchen, ]Oak and sage.jpg"]);assert.equal(front.ready,true);
  assert.deepEqual(front.order,[{id:A.id,name:"Kitchen, Floor plan.pdf"},{id:B.id,name:"Kitchen, Oak and sage.jpg"}]);
  assert.deepEqual(planNames([A,file("PDF plan, Plan.pdf")],[],{mode:"replace",find:"plan",replace:"map"}).lines.map(marks),["Floor [map].pdf","PDF [map], [map].pdf"]);
  assert.deepEqual(names(planNames([A],[],{mode:"replace",find:"pdf",replace:"x"})),["Floor plan.pdf"]);
  // Signs with a meaning in patterns are only signs, and a folder has no end that stays.
  assert.deepEqual(names(planNames([file("a (1).txt"),file("b.c-d.txt")],[],{mode:"replace",find:" (1)",replace:""})),["a.txt","b.c-d.txt"]);
  assert.deepEqual(names(planNames([F],[],{mode:"replace",find:".stuff",replace:""})),["Old"]);
  const many=Array.from({length:11},(_,i)=>file("p"+i+".jpg"));assert.deepEqual(names(planNames(many,many,{mode:"number",base:"Trip",first:1})).filter((_,i)=>[0,10].includes(i)),["Trip 01.jpg","Trip 11.jpg"]);
  assert.deepEqual(names(planNames([A,F],[],{mode:"number",base:" Trip ",first:7})),["Trip 7.pdf","Trip 8"]);
  assert.equal(planNames([A],[],{mode:"front",front:"e\u0301 "}).lines[0].name,"\u00e9 Floor plan.pdf");
});
test("nothing starts while a name does not work, is taken, or is wanted twice",()=>{
  for(const rule of [{mode:"front",front:""},{mode:"replace",find:"",replace:"x"},{mode:"replace",find:"nothing like this",replace:"x"},{mode:"number",base:""}])assert.equal(planNames([A,B],[A,B],rule).ready,false,JSON.stringify(rule));
  const taken=planNames([A,B],[A,B,file("kitchen, oak and sage.jpg")],{mode:"front",front:"Kitchen, "});assert.deepEqual(problems(taken),["","This name is already taken."]);assert.equal(taken.ready,false);
  assert.deepEqual(problems(planNames([A],[A],{mode:"front",front:"a/b "})),["This name does not work on every device."]);
  assert.deepEqual(problems(planNames([folder("Old")],[],{mode:"replace",find:"old",replace:""})),["Nothing would be left of the name."]);
  const pair=[file("a1.txt"),file("a2.txt")];assert.deepEqual(problems(planNames(pair,pair,{mode:"replace",find:"1",replace:"2"})),["This name is already taken.",""]);
  const alike=[file("x a.txt"),file("y a.txt")];assert.deepEqual(problems(planNames(alike,alike,{mode:"replace",find:"y",replace:"z"})),["",""]);
  const twice=[file("Tag one.txt"),file("tag  one.txt")];assert.deepEqual(problems(planNames([twice[0],file("Tab one.txt")],[],{mode:"replace",find:"ta",replace:"Ta"})),["",""]);
  assert.deepEqual(problems(planNames([file("a b.txt"),file("a-b.txt")],[],{mode:"replace",find:"a",replace:""})),["This name does not work on every device.",""]);
  // Only some of them have the word: the others stay, and that is fine.
  const part=planNames([A,B],[A,B],{mode:"replace",find:"oak",replace:"Elm"});assert.equal(part.ready,true);assert.equal(part.order.length,1);
});
test("names that become free are used in the right order, and a swap is refused",()=>{
  const list=["1.txt","2.txt","3.txt"].map(n=>file("Trip "+n)),plan=planNames(list,list,{mode:"number",base:"Trip",first:2});
  assert.equal(plan.ready,true);assert.deepEqual(plan.order.map(o=>o.id+">"+o.name),["Trip 3.txt>Trip 4.txt","Trip 2.txt>Trip 3.txt","Trip 1.txt>Trip 2.txt"]);
  const turned=[list[1],list[0]],swap=planNames(turned,list,{mode:"number",base:"Trip",first:1});assert.equal(swap.ready,false);assert.match(problems(swap)[0],/swap/);
  // Only the case changes: that is the own name.
  assert.equal(planNames([file("plan.pdf")],[file("plan.pdf")],{mode:"replace",find:"plan",replace:"Plan"}).ready,true);
  assert.equal(nounFor([A,B]),"files");assert.equal(nounFor([F]),"folder");assert.equal(nounFor([A,F]),"items");
});
test("the changes are sent one after another, never replace, and are read back",async()=>{
  const S="storage$mine",origin="https://drive.example.test",json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}});
  let files=[["1","Trip 1.txt"],["2","Trip 2.txt"],["3","Other.txt"]].map(([id,name])=>({id:S+"!"+id,name,file:{},size:3}));const sent=[];let refuse=null;
  const client=createGraphClient({origin,token:"fixture.test-token",accountWrites:true,processingDelay:1,fetcher:async(url,o)=>{
    if(url.endsWith("/me/drives"))return json({value:[{id:S,name:"Mine",driveType:"personal",root:{id:S}}]});
    if(url.includes("/children"))return json({value:files});
    const id=decodeURIComponent(url.split("/dav/spaces/")[1]),name=decodeURIComponent(o.headers.Destination.split("/").at(-1));sent.push(name);assert.equal(o.headers.Overwrite,"F");
    if(refuse===name)return new Response(null,{status:423});if(files.some(f=>f.name===name))return new Response(null,{status:412});
    files=files.map(f=>f.id===id?{...f,name}:f);return new Response(null,{status:201});
  }});
  await client.listSpaces();await client.listChildren(S,S);
  const seen=[],r=await client.renameItems(S,S,[{id:S+"!2",name:"Trip 3.txt"},{id:S+"!1",name:"Trip 2.txt"}],undefined,p=>seen.push(p.done));
  assert.deepEqual([r.done,r.left,sent,seen],[2,[],["Trip 3.txt","Trip 2.txt"],[1,2]]);
  await assert.rejects(client.renameItems(S,S,[{id:S+"!1",name:"x"}]),e=>e.code==="denied");await client.listChildren(S,S);
  refuse="Trip 4.txt";const part=await client.renameItems(S,S,[{id:S+"!2",name:"Trip 4.txt"},{id:S+"!1",name:"Trip 3.txt"}]);
  assert.equal(part.done,0);assert.match(part.left[0].problem,/locked/);assert.match(part.left[1].problem,/taken/);
});
