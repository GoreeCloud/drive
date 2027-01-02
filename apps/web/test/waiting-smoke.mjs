// SPDX-License-Identifier: Apache-2.0
// What Drive shows while it waits and when the connection is gone, in a real browser. The
// small server here really goes away and comes back.
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import {loadStaticHandler} from "../static-host.mjs";
import {startChromium} from "./chromium.mjs";
const S="storage$mine",serveStatic=await loadStaticHandler(),when="2026-12-22T10:00:00Z";
const D=(id,name)=>({id:S+"!"+id,name,folder:{},lastModifiedDateTime:when,size:1e9}),F=(id,name)=>({id:S+"!"+id,name,file:{},size:42e5,lastModifiedDateTime:when,eTag:'"'+id+'"'});
const list=[D("gar","Garden"),D("hou","House"),F("pla","Floor plan.pdf"),F("oak","Oak and sage.jpg")];
let hold=false,answer=0;const held=[];
const handle=(req,res)=>{
  const path=decodeURIComponent(new URL(req.url,"http://localhost").pathname),send=(code,value)=>{res.writeHead(code,{"Content-Type":"application/json"});res.end(JSON.stringify(value));};
  if(path==="/settings.json"){send(200,{versionDays:90,trashDays:90});return;}
  if(!/^\/(graph|dav)\//.test(path)){serveStatic(req,res);return;}
  if(answer){res.writeHead(answer);res.end();return;}
  const go=()=>{
    if(path==="/graph/v1.0/me/drives")send(200,{value:[{id:S,name:"Alex",driveType:"personal",root:{id:S},quota:{used:38e9,total:1e11}}]});
    else if(path.endsWith("/children"))send(200,{value:list});
    else if(path==="/graph/v1.0/me")send(200,{id:"11111111-1111-4111-8111-111111111111",displayName:"Alex"});
    else if(path==="/graph/v1beta1/search/query")send(200,{value:[{hitsContainers:[{hits:[],total:0,moreResultsAvailable:false}]}]});
    else if(/shared(ByMe|WithMe)$/.test(path))send(200,{value:[]});
    else send(404,{});
  };
  hold?held.push(go):go();
};
let server=null,port=0;
const open=()=>new Promise((ok,no)=>{server=createServer(handle);server.once("error",no);server.listen(port,"127.0.0.1",()=>{port=server.address().port;ok();});});
const close=()=>new Promise(ok=>{server.close(ok);server.closeAllConnections();});
const release=()=>{hold=false;for(const go of held.splice(0))go();};
let c;
try{
  await open();c=await startChromium("waiting");
  const {evaluate,click,screen,shot}=c,shown=id=>`document.getElementById("${id}").checkVisibility()`,text=id=>`document.getElementById("${id}").textContent`,quiet='document.getElementById("file-panel").getAttribute("aria-busy")==="false"';
  const until=(what,expression)=>c.until(what,`(${expression})`,`[${text("graph-status")},${text("files-title")},document.activeElement.id].join(" | ")`),sees=(what,expression,wanted)=>evaluate(expression).then(v=>assert.deepEqual(v,wanted,what));
  const ghosts='document.querySelectorAll("#entries .drive-ghost").length',lines='[...document.querySelectorAll("#entries .drive-entry:not(.drive-ghost) .drive-name")].map(e=>e.textContent)',address=()=>"http://127.0.0.1:"+port+"/explorer.html";
  const connect=async()=>{await c.cdp("Page.navigate",{url:address()});await until("the page",'document.readyState==="complete"&&document.getElementById("connect-form")?.checkVisibility()');await evaluate('document.getElementById("access-token").value="fixture.test-token";document.getElementById("connect-form").requestSubmit()');};
  const fits='[document.documentElement.scrollWidth<=innerWidth,document.getElementById("away-again").getBoundingClientRect().height>=44]';

  // The outlines have the shape of the real lines, and nobody hears them
  for(const [width,height] of [[1280,860],[390,844],[320,640]]){
    await screen(width,height,width<500);await connect();await until("the dashboard",`${shown("dash")}&&${quiet}`);
    hold=true;await click("go-home");await until("the outlines",`${ghosts}===7`);await delay(450);
    await sees("hidden from a screen reader",'[...document.querySelectorAll("#entries .drive-ghost")].every(e=>e.getAttribute("aria-hidden")==="true"&&!e.innerText.trim())',true);
    await sees("each line has its parts",'[...document.querySelectorAll("#entries .drive-ghost .drive-outline")].filter(e=>e.checkVisibility()).every(e=>e.offsetWidth>40)',true);const waiting=await evaluate('document.querySelector("#entries .drive-ghost").offsetHeight');await shot("waiting-"+width);release();
    await until("the files",`(${lines}).length===4&&${ghosts}===0&&${quiet}`);const real=await evaluate('document.querySelector("#entries .drive-entry").offsetHeight');
    assert.ok(Math.abs(waiting-real)<=2,"a line keeps its height: "+waiting+" and "+real);
  }
  // As tiles, and the dashboard in its own shape
  await screen(1280,860);await click("view-toggle");hold=true;await click("go-recent");await until("tiles",`${ghosts}===7`);await shot("waiting-tiles");release();await until("no files",`${ghosts}===0&&${shown("folder-empty")}&&${quiet}`);await click("view-toggle");
  hold=true;await click("go-dash");await until("the dashboard waits",'document.querySelectorAll("#dash .drive-ghost").length===7');await shot("waiting-dash");release();await until("the dashboard",`document.querySelectorAll("#dash .drive-ghost").length===0&&${quiet}`);

  // Less movement: the same outlines, and all of them still
  await c.cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});hold=true;await click("go-home");await until("still outlines",`${ghosts}===7`);
  await sees("nothing moves",'document.getElementById("entries").getAnimations({subtree:true}).length',0);release();await until("the files",`${ghosts}===0&&${quiet}`);await c.scheme("");

  // Drive's web server answers, but Drive itself does not. Then it does, and nobody has to press anything
  answer=502;await click("go-starred");await until("the page for that",`${shown("away")}&&${quiet}`);
  await sees("what it says",`[${text("away-title")},document.activeElement.id,${ghosts},document.getElementById("toast").hasAttribute("data-show")]`,["Drive does not answer","away-title",0,false]);await sees("fits",fits,[true,true]);await shot("away-wide");
  answer=0;await until("by itself",`!${shown("away")}&&${quiet}&&${shown("folder-empty")}`);
  await screen(390,844,true);answer=503;await click("go-home");await until("again",`${shown("away")}&&${quiet}`);await sees("fits a phone",fits,[true,true]);await shot("away-phone");await c.scheme("dark");await shot("away-phone-dark");await c.scheme("");
  answer=0;await click("away-again");await until("after a press",`!${shown("away")}&&(${lines}).length===4&&${quiet}`);

  // An answer that says no is not a broken connection
  answer=403;await click("go-shared");await until("refused",`document.getElementById("toast").hasAttribute("data-show")&&${quiet}`);await sees("no offline page",`[${shown("away")},${ghosts}]`,[false,0]);answer=0;

  // The first answer after the sign-in is missing: later the dashboard opens, as always
  answer=504;await connect();await until("right at the start",`${shown("away")}&&${quiet}`);answer=0;await click("away-again");await until("the dashboard after all",`${shown("dash")}&&!${shown("away")}&&${quiet}`);

  // The browser knows that there is no network
  await c.cdp("Network.enable");const net=offline=>c.cdp("Network.emulateNetworkConditions",{offline,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await net(true);await click("go-home");await until("offline",`${shown("away")}&&${text("away-title")}==="You are offline"`);await shot("offline-in-app");await net(false);await until("back",`!${shown("away")}&&(${lines}).length===4&&${quiet}`);

  // The page itself cannot be opened: the device has one of its own, and only that
  await evaluate("navigator.serviceWorker.ready.then(()=>true)");await until("kept","caches.keys().then(k=>k.length===1)");
  await sees("only these files",'caches.keys().then(async k=>(await (await caches.open(k[0])).keys()).map(r=>new URL(r.url).pathname).sort())',["/brand/app-icon-small.svg","/drive.css","/gc-ui/components.css","/gc-ui/tokens.css","/offline.html","/offline.mjs"]);
  await close();await c.cdp("Page.navigate",{url:address()});
  // The fallback HTML can be parsed before the service worker's cached styles arrive.
  // Wait for the completed document, then check the styles rather than waiting for a color.
  await until("Drive's own page",'document.readyState==="complete"&&document.querySelector(".drive-cut h1.away-silent")?.checkVisibility()');
  await sees("all fallback styles loaded",'[...document.styleSheets].map(sheet=>new URL(sheet.href).pathname).sort()',["/drive.css","/gc-ui/components.css","/gc-ui/tokens.css"]);
  await sees("in the colors of Drive",'getComputedStyle(document.getElementById("again")).backgroundColor',"rgb(0, 105, 122)");await sees("with its look",'[getComputedStyle(document.querySelector(".away-hop")).animationName,document.querySelector("header img").naturalWidth>0,document.querySelector("h1.away-offline").checkVisibility(),document.documentElement.scrollWidth<=innerWidth,location.pathname]',["drive-hops",true,false,true,"/explorer.html"]);await shot("offline-page");await c.scheme("dark");await shot("offline-page-dark");await c.scheme("");
  await open();await until("it opens by itself",'document.getElementById("connect-form")?.checkVisibility()');
  assert.deepEqual(c.errors,[]);console.log("Waiting and offline: passed.");
}finally{await c?.stop();server?.closeAllConnections();server?.close();}
