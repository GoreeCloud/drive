// SPDX-License-Identifier: Apache-2.0
// The search window in a real browser, against a small server with made-up files.
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import {loadStaticHandler} from "../static-host.mjs";
import {startChromium} from "./chromium.mjs";
const S="storage$mine",O="storage$robin",serveStatic=await loadStaticHandler(),today=new Date(),at=(days,h=9,m=12)=>new Date(today.getFullYear(),today.getMonth(),today.getDate()-days,h,m).toISOString();
const folder=(id,name,days,s=S)=>({id:s+"!"+id,name,folder:{},lastModifiedDateTime:at(days)}),file=(id,name,size,days,h=9,m=12,s=S)=>({id:s+"!"+id,name,file:{},size,lastModifiedDateTime:at(days,h,m),eTag:'"'+id+'"'});
const tree=new Map([[S,[folder("house","House",3),folder("papers","House papers",5),file("top","Floors of the house.txt",7,9)]],[S+"!house",[folder("kitchen","Kitchen renovation",0),folder("bed","Bedroom",9)]],
  [S+"!kitchen",[folder("tiles","Tile samples",7),file("plan","Floor plan.pdf",42e5,0,0,2),file("oak","Oak and sage.jpg",31e5,6)]],[S+"!bed",[file("oakfloor","Oak floor.jpg",2e6,40)]],[S+"!papers",[file("plan1","Floor plan.pdf",4e6,24)]],[S+"!tiles",[]],
  [O+"!garden",[folder("inner","Beds",4,O)]],[O+"!inner",[file("g1","Floor of the shed.md",11,4,9,12,O)]]]);
const parent=new Map([...tree].flatMap(([id,list])=>list.map(r=>[r.id,id]))),all=new Map([...tree.values()].flat().map(r=>[r.id,r]));let asked=[],fail=false,shares=true;
const way=id=>{const names=[];for(let up=parent.get(id);up&&up!==S&&up!==O+"!garden";up=parent.get(up))names.unshift(all.get(up).name);return "/"+names.join("/");};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,"http://localhost"),path=decodeURIComponent(url.pathname),send=(code,value)=>{res.writeHead(code,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(value===undefined?"":JSON.stringify(value));};
  try{
    if(!/^\/(graph|dav)\//.test(path)){serveStatic(req,res);return;}
    if(path==="/graph/v1.0/me/drives"){send(200,{value:[{id:S,name:"Alex",driveType:"personal",root:{id:S},quota:{used:38e9,total:1e11}}]});return;}
    let m=/\/items\/([^/]+)\/children$/.exec(path);if(m){tree.has(m[1])?send(200,{value:tree.get(m[1])}):send(404,{});return;}
    if(path.endsWith("/sharedWithMe")){send(200,{value:shares?[{id:"jail!1",name:"Garden",remoteItem:{...folder("garden","Garden",4,O),parentReference:{driveId:O},createdBy:{user:{id:"robin",displayName:"Robin Lane"}},permissions:[{roles:["b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5"]}]}}]:[]});return;}
    if(path.endsWith("/permissions")){send(200,{value:[]});return;}
    if(path.endsWith("/search/query")){
      let body="";for await(const part of req)body+=part;const q=JSON.parse(body).requests[0].query.queryString;asked.push(q);if(fail){send(500,{});return;}
      const terms=[...q.matchAll(/(NOT )?name:"(\*?)([^"*]*)\*?"/g)],since=/mtime>=(\S+)/.exec(q)?.[1],scope=/scope:"([^"]+)"/.exec(q)?.[1],under=id=>{for(let up=parent.get(id);up;up=parent.get(up))if(up===scope)return true;return false;};
      const hits=[...all.values()].filter(r=>terms.every(([,not,,t])=>r.name.toLowerCase().includes(t.toLowerCase())!==!!not)&&(!since||r.lastModifiedDateTime>=since)&&(!q.includes("mediatype:image")||/\.jpg$/.test(r.name))&&(!scope||under(r.id))).sort((a,b)=>a.lastModifiedDateTime<b.lastModifiedDateTime?1:-1);
      send(200,{value:[{hitsContainers:[{moreResultsAvailable:false,hits:hits.map(r=>({resource:{...r,parentReference:{driveId:r.id.startsWith(O)?"jail$jail!1":S,id:parent.get(r.id),path:way(r.id)},...(r.id.startsWith(O)?{remoteItem:{id:O+"!garden",name:"Garden"}}:{})}}))}]}]});return;
    }
    if(req.method==="PROPFIND"){res.writeHead(207,{"Content-Type":"application/xml"});res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>');return;}
    if(url.searchParams.get("preview")==="1"){send(404,{});return;}
    if(req.method==="GET"&&path.startsWith("/dav/spaces/")){const r=all.get(path.slice(12));res.writeHead(200,{"OC-FileId":r.id,"Content-Length":r.size});res.end(Buffer.alloc(r.size,97));return;}
    send(404,{});
  }catch(error){console.error(error);if(!res.headersSent)res.writeHead(500);res.end();}
});
let c;
try{
  await new Promise((ok,no)=>{server.once("error",no);server.listen(0,"127.0.0.1",ok);});c=await startChromium("find");
  const {evaluate,click,screen,shot,press,key,errors}=c,text=id=>`document.getElementById("${id}").textContent`,shown=id=>`document.getElementById("${id}").checkVisibility()`,open='document.getElementById("finder").open',quiet='document.getElementById("file-panel").getAttribute("aria-busy")==="false"';
  const until=(what,expression)=>c.until(what,`(${expression})&&${quiet}`,`[${text("find-status")},${text("find-list")},${text("graph-status")},${text("files-title")}].join(" | ")`);
  const hits='[...document.querySelectorAll("#find-list .drive-hit")].map(e=>[...e.querySelectorAll(".drive-hit__text > span")].map(s=>s.textContent).join(" < "))',now='document.querySelector("#find-list [data-now] .drive-hit__name")?.textContent',type=value=>evaluate(`(()=>{const e=document.getElementById("find-text");e.value=${JSON.stringify(value)};e.dispatchEvent(new Event("input",{bubbles:true}));})()`),choose=(id,value)=>evaluate(`(()=>{const e=document.getElementById("${id}");e.value="${value}";e.dispatchEvent(new Event("change",{bubbles:true}));})()`);
  const ctrlK=()=>c.cdp("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"k",code:"KeyK",windowsVirtualKeyCode:75,modifiers:2}).then(()=>c.cdp("Input.dispatchKeyEvent",{type:"keyUp",key:"k",code:"KeyK",windowsVirtualKeyCode:75,modifiers:2})),arrow=name=>key(name,name==="ArrowDown"?40:38),enter=()=>c.cdp("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r"}).then(()=>c.cdp("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13}));
  await screen(1440,900);await c.cdp("Page.navigate",{url:"http://127.0.0.1:"+server.address().port+"/explorer.html"});await c.until("the page",'document.readyState==="complete"&&document.getElementById("connect-form")?.checkVisibility()');
  await evaluate('document.getElementById("test-writes").checked=true;document.getElementById("access-token").value="fixture.test-token";document.getElementById("connect-form").requestSubmit()');await until("the dashboard first",'document.getElementById("dash").checkVisibility()&&!document.getElementById("go-home").disabled');
  await click("go-home");await until("my files",`${text("files-title")}==="My files"`);
  for(const name of ["House","Kitchen renovation"]){await press(`[...document.querySelectorAll("#entries .drive-open")].find(e=>e.querySelector(".drive-name").textContent===${JSON.stringify(name)})`);await until(name,`${text("files-title")}===${JSON.stringify(name)}`);}

  await ctrlK();await until("the window",`${open}&&document.activeElement.id==="find-text"&&${text("find-status")}==="Type a part of a name, or choose a type or a date"`);assert.equal(await evaluate(shown("find-keep")),false);
  asked.length=0;await type("f");await delay(300);assert.equal(asked.length,0);assert.equal(await evaluate(text("find-status")),"Type at least two letters");
  await type("floor");await until("the answer",`(${hits}).length===7`);
  assert.deepEqual((await evaluate(hits)).map(h=>h.replace(/, [^,<]*(, [^,<]*)?$/,"")),["Floor plan.pdf < House / Kitchen renovation","Floor of the shed.md < Shared with me / Garden / Beds","Floors of the house.txt < My files","Floor plan.pdf < House papers","Oak floor.jpg < House / Bedroom","Share Floor plan.pdf","Show who can open Floor plan.pdf"]);
  assert.match((await evaluate(hits))[0],/, Today, /);assert.equal(await evaluate(now),"Floor plan.pdf");assert.equal(await evaluate('[...document.querySelectorAll("#find-list mark")].every(e=>e.textContent.toLowerCase()==="floor")&&document.querySelectorAll("#find-list mark").length'),7);
  assert.equal(await evaluate('(()=>{const d=document.getElementById("finder").getBoundingClientRect();return d.top>=0&&d.bottom<=innerHeight&&document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll("#finder button,#finder select,.drive-hit")].filter(b=>b.checkVisibility()).every(b=>{const q=b.getBoundingClientRect();return q.height>=44&&q.width>=44;});})()'),true);
  await shot("find-wide");await c.scheme("dark");await shot("find-dark");await c.scheme("");
  // Words to leave out, a folder, a type and a date
  await type("floor -oak -plan");await until("fewer",`(${hits})[0]?.startsWith("Floor of the shed.md")&&(${hits})[1]?.startsWith("Floors of the house.txt")&&!(${hits}).some(h=>/plan|oak/i.test(h))`);await type('"floor plan"');await until("exact",`(${hits}).length===4&&(${hits}).slice(0,2).every(h=>h.startsWith("Floor plan.pdf < "))`);assert.equal(asked.at(-1),'name:"floor plan"');
  await click("find-here");await until("only here",`(${hits}).filter(h=>h.includes(" < ")).length===1`);assert.match(asked.at(-1),/scope:"storage\$mine!kitchen"$/);assert.equal(await evaluate("document.activeElement.id"),"find-text");await click("find-all");
  await type("");await choose("find-type","images");await until("pictures without a word",`(${hits}).filter(h=>h.includes(" < ")).length===2`);await choose("find-date","week");await until("of this week",`(${hits}).filter(h=>h.includes(" < ")).length===1`);assert.equal(await evaluate(now),"Oak and sage.jpg");
  await click("find-keep");assert.deepEqual(await evaluate(`[${text("find-keep-text")},document.getElementById("find-keep").getAttribute("aria-pressed")]`),["Kept","true"]);await shot("find-kept");
  await type("nothing has this name");await choose("find-type","any");await choose("find-date","any");await until("nothing",`${text("find-status")}==="Nothing found"&&(${hits}).length===0`);
  // A failure is said. The next letter tries again.
  fail=true;await type("oak");await until("a failure",`${text("find-status")}==="The search did not work. Try again."`);fail=false;await type("oak f");await until("and again",`(${hits})[0]?.startsWith("Oak floor.jpg")`);
  await key("Escape");await until("closed",`!${open}`);await delay(200);assert.equal(await evaluate(text("files-title")),"Kitchen renovation");
  await click("find-open");await until("kept searches at first",`${open}&&(${hits}).join()==="Images · Last 7 days"`);await arrow("ArrowDown");await enter();await until("asked again",`${now}==="Oak and sage.jpg"&&document.getElementById("find-type").value==="images"`);
  // Arrow keys and Enter: a file opens in its folder
  await choose("find-type","any");await choose("find-date","any");await type("oak floor");await until("one",`${now}==="Oak floor.jpg"`);await arrow("ArrowUp");assert.equal(await evaluate(now),"Show who can open Oak floor.jpg");await arrow("ArrowDown");assert.equal(await evaluate(now),"Oak floor.jpg");
  assert.equal(await evaluate('document.getElementById(document.getElementById("find-text").getAttribute("aria-activedescendant")).getAttribute("aria-selected")'),"true");await enter();
  await c.until("the file in its folder",`!${open}&&document.getElementById("download-panel").open&&${text("download-name")}==="Oak floor.jpg"&&${text("files-title")}==="Bedroom"`);await click("download-clear");await until("done",quiet);await delay(200);
  // Enter right after typing waits for the answer to these words, not the one before
  await ctrlK();await type("floor");await until("the first answer",`(${hits}).length===7`);await type("oak and");await enter();assert.equal(await evaluate(open),true);
  await c.until("the right file",`!${open}&&document.getElementById("download-panel").open&&${text("download-name")}==="Oak and sage.jpg"&&${text("files-title")}==="Kitchen renovation"`);await click("download-clear");await until("done",quiet);await delay(200);
  // A folder, sharing, who can open, and something that is shared
  await ctrlK();await type("tile");await until("a folder",`${now}==="Tile samples"`);await enter();await until("the folder itself",`${text("files-title")}==="Tile samples"`);await delay(200);
  await ctrlK();await type("floor plan");await until("two",`(${hits}).length===4`);await press('[...document.querySelectorAll(".drive-hit")][2]');await c.until("sharing",`document.getElementById("share-dialog").open&&${text("share-title")}==="Share “Floor plan.pdf”"&&${text("files-title")}==="Kitchen renovation"`);await key("Escape");await until("closed",'!document.getElementById("share-dialog").open');await delay(200);
  await ctrlK();await type("floor plan");await until("two",`(${hits}).length===4`);await press('[...document.querySelectorAll(".drive-hit")][3]');await until("who can open it",`${shown("lens-trust")}&&${text("lens-trust-of")}==="Floor plan.pdf"`);await click("lens-trust-close");
  await ctrlK();await type("shed");await until("shared",`${now}==="Floor of the shed.md"&&(${hits}).length===1`);await enter();await c.until("in the shared folder",`document.getElementById("writer").checkVisibility()&&${text("writer-state")}==="You are only looking at it"&&${text("files-title")}==="Beds"`);await click("writer-leave");await delay(300);
  await evaluate("history.back()");await until("Back leads to the folder before",`${text("files-title")}==="Kitchen renovation"`);
  shares=false;await ctrlK();await type("shed");await until("still found",`${now}==="Floor of the shed.md"`);await enter();await until("not shared any more",`${text("graph-status")}==="This is not shared with you any more."&&${text("files-title")}==="Kitchen renovation"`);
  tree.set(S+"!bed",[]);await ctrlK();await type("oak floor");await until("a file that is gone",`${now}==="Oak floor.jpg"`);await enter();await until("it says so",`${text("graph-status")}.includes("is not in this folder any more")&&${text("files-title")}==="Bedroom"`);
  // On a phone the field leads to the window, which fills the screen. Back closes it.
  await screen(390,844,true,2);await delay(200);await press('document.getElementById("folder-search")');await until("on a phone",`${open}&&document.activeElement.id==="find-text"`);await type("floor");await until("the answer",`(${hits}).length>=5`);
  assert.deepEqual(await evaluate('(()=>{const d=document.getElementById("finder"),r=d.getBoundingClientRect();return [r.x,r.y,r.width,r.height,d.scrollWidth<=d.clientWidth,[...d.querySelectorAll("button,select,.drive-hit")].filter(b=>b.checkVisibility()).every(b=>{const q=b.getBoundingClientRect();return q.height>=44&&q.width>=44&&q.right<=innerWidth;})];})()'),[0,0,390,844,true,true]);await shot("find-phone");
  await evaluate("history.back()");await until("Back closes it",`!${open}&&${text("files-title")}==="Bedroom"`);assert.equal(await evaluate("Object.keys(localStorage).some(k=>k.startsWith('drive-searches'))"),false);
  await screen(1440,900);await ctrlK();await until("open",open);await evaluate('document.getElementById("disconnect").click()');await c.until("signed out",`!${open}&&document.getElementById("find-list").children.length===0&&!${shown("file-panel")}`);await ctrlK();await delay(100);assert.equal(await evaluate(open),false);
  assert.deepEqual(errors,[]);
  console.log("Chromium search window: words, folder, type, date, kept searches, arrow keys, files, folders, sharing, shared items, failures, phone, Back, dark and sign-out PASS");
}finally{await c?.stop();server.closeAllConnections();await new Promise(ok=>server.close(ok));}
