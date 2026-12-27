// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createGraphClient} from "../src/graph.mjs";
import {organize} from "../src/organize.mjs";
import {fileType,typeLabel,shortDate,previewKind,glyph} from "../dist/icons.mjs";
import {rememberSession,takeSession} from "../dist/signin.mjs";
const origin="https://drive.example.test",json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}});
const file=(name,size=5)=>({kind:"file",name,size});

test("every kind of file has a symbol of its own",()=>{
  for(const [name,type] of [["a.JPG","image"],["b.mp4","video"],["c.m4a","audio"],["d.pdf","pdf"],["e.docx","document"],["f.xlsx","sheet"],["g.pptx","slides"],["h.zip","archive"],["i.json","code"],["j.unknown","file"],["jpg","file"],[".png","file"]])assert.equal(fileType(file(name)),type,name);
  assert.equal(fileType({kind:"folder",name:"x.jpg"}),"folder");assert.equal(fileType({kind:"other",name:"x.jpg"}),"other");
  assert.equal(typeLabel("sheet"),"Spreadsheet");assert.equal(typeLabel("constructor"),"File");
  assert.match(glyph("star"),/^<svg /);assert.throws(()=>glyph("unknown"));
});
test("only safe kinds are shown on the page, within the limits",()=>{
  const limits={maxText:100,maxMedia:1000},kind=(name,size)=>previewKind(file(name,size),limits);
  assert.deepEqual(kind("a.png"),{as:"image",mime:"image/png"});assert.deepEqual(kind("a.MP4"),{as:"video",mime:"video/mp4"});
  assert.deepEqual(kind("a.html"),{as:"text"});assert.deepEqual(kind("a.txt",100),{as:"text"});
  for(const [name,size] of [["a.svg"],["a.pdf"],["a.exe"],["a.constructor"],["a.png",0],["a.png",1001],["a.txt",101],["a.png",null]])assert.equal(kind(name,size===undefined?5:size),null,name);
  assert.equal(previewKind({kind:"folder",name:"a.png",size:5},limits),null);
});
test("dates are short, and missing ones stay empty",()=>{
  const now=new Date(2026,11,22,20,0);
  assert.match(shortDate(new Date(2026,11,22,9,5).getTime(),now),/9:05/);
  assert.doesNotMatch(shortDate(new Date(2026,2,3).getTime(),now),/2026/);assert.match(shortDate(new Date(2024,2,3).getTime(),now),/2024/);
  for(const v of [undefined,null,NaN,"x"])assert.equal(shortDate(v,now),"");
});
test("files can be sorted by date; those without one come last",()=>{
  const list=[["a",1],["b",3],["c"],["d",2]].map(([id,modified])=>({id,name:id,kind:"file",size:1,...(modified?{modified}:{})}));
  assert.equal(organize(list,{sort:"changed"}).map(r=>r.id).join(""),"bdac");assert.equal(organize(list,{sort:"changed",turn:true}).map(r=>r.id).join(""),"adbc");
});
test("spaces tell whose they are and how full they are; odd values are left out",async()=>{
  const space=(id,more)=>({id,name:id,root:{id},...more});let drives=[space("p",{driveType:"personal",quota:{used:5,total:20}}),space("v",{driveType:"virtual"}),space("x",{driveType:"project",quota:{used:-1,total:3}}),space("u",{quota:{used:7,total:0}})],calls=0;
  const client=createGraphClient({origin,token:"fixture.test-token",accountWrites:true,fetcher:async url=>{calls++;return json({value:url.endsWith("/me/drives")?drives:[{id:"f",name:"f",file:{},size:1,lastModifiedDateTime:"2026-12-22T10:00:00Z"},{id:"g",name:"g",file:{},size:1,lastModifiedDateTime:"soon"}]});}});
  // Nothing is open yet, so nothing can be uploaded anywhere.
  assert.equal(client.canUpload(undefined,undefined),false);assert.equal(client.canUpload(),false);
  const [p,v,x,u]=await client.listSpaces();
  assert.equal(client.canUpload(undefined,undefined),false);
  assert.equal(p.personal,true);assert.deepEqual({...p.quota},{used:5,total:20});assert.equal(v.virtual,true);assert.equal(v.personal,undefined);assert.equal(x.quota,undefined);assert.deepEqual({...u.quota},{used:7,total:null});
  const [f,g]=await client.listChildren("p","p");assert.equal(f.modified,Date.parse("2026-12-22T10:00:00Z"));assert.ok(!("modified" in g));
  // Reading the used space neither leaves the folder nor blocks another request.
  drives[0].quota.used=9;
  const [quota,again]=await Promise.all([client.readQuota("p"),client.listChildren("p","p")]);
  assert.equal(quota.used,9);assert.equal(again.length,2);assert.equal(client.canUpload("p","p"),true);assert.equal(await client.readQuota("missing"),null);
});
test("a tab remembers only that it was signed in, and only once",()=>{
  const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  assert.equal(takeSession(storage),false);rememberSession(storage);assert.deepEqual([...data],[["drive-returning","1"]]);
  assert.equal(takeSession(storage),true);assert.equal(takeSession(storage),false);
  assert.equal(takeSession({getItem(){throw Error();}}),false);
});
test("the page refers only to parts that exist, and every button has a name",async()=>{
  const [html,script]=await Promise.all(["explorer.html","explorer.mjs"].map(n=>readFile(new URL("../src/"+n,import.meta.url),"utf8")));
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
  for(const [,id] of script.matchAll(/\$\("([a-z0-9-]+)"\)/g))assert.ok(ids.includes(id),id);
  for(const [,name] of html.matchAll(/data-icon="([^"]+)"/g))assert.match(glyph(name),/^<svg /,name);
  assert.doesNotMatch(html,/\sstyle=|\son[a-z]+=/);
});
test("the pages and the installed app show Drive's own icon, from files that exist",async()=>{
  const read=name=>readFile(new URL("../dist/"+name,import.meta.url));
  const {icons}=JSON.parse(await read("manifest.json"));
  const pages=(await Promise.all(["index.html","explorer.html"].map(read))).join("");
  const used=[...pages.matchAll(/"\.\/(brand\/[^"]+)"/g)].map(m=>m[1]);
  assert.ok(used.length>=7);assert.deepEqual([...new Set(used)].sort(),["brand/app-icon-small.svg","brand/app-icon.svg","brand/favicon.svg","brand/maskable-192.png"]);
  for(const name of used)assert.ok((await read(name)).length);
  // Up to 48 pixels the letters cannot be read; the simpler drawing has symbols instead.
  for(const [,name,width] of pages.matchAll(/<img src="\.\/brand\/([^"]+)"[^>]* width="(\d+)"/g))assert.equal(name,width<=48?"app-icon-small.svg":"app-icon.svg");
  assert.equal(pages.match(/href="\.\/favicon\.ico"/g).length,2);assert.deepEqual(await read("favicon.ico"),await read("brand/favicon.ico"));
  assert.deepEqual(icons.map(i=>i.purpose+" "+i.sizes),["any 192x192","any 512x512","any any","maskable 192x192","maskable 512x512","monochrome any"]);
  for(const {src,sizes,type} of icons){
    const bytes=await read(src);
    if(type==="image/png")assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`,sizes);
    else assert.match(String(bytes),/^<svg /);
  }
});
