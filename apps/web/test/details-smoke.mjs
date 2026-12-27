// SPDX-License-Identifier: Apache-2.0
// The panel with details and with who can open an item, in a real browser, against a
// small server with made-up people and files. Set DRIVE_SHOTS to a folder to keep pictures.
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {deflateSync,crc32} from "node:zlib";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import {loadStaticHandler} from "../static-host.mjs";
const S="storage$mine",VIEW="b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5",EDITFOLDER="fb6c3e19-e378-47e5-b277-9732f9de6e21";
const serveStatic=await loadStaticHandler(),profile=await mkdtemp(join(tmpdir(),"drive-details-")),shots=process.env.DRIVE_SHOTS;
const today=new Date(),at=(days,h=9,m=12)=>new Date(today.getFullYear(),today.getMonth(),today.getDate()-days,h,m).toISOString();
const folder=(id,name,days)=>({id:S+"!"+id,name,folder:{},lastModifiedDateTime:at(days)}),file=(id,name,size,days,h,m)=>({id:S+"!"+id,name,file:{},size,lastModifiedDateTime:at(days,h,m),eTag:'"'+id+'"'});
const tree={
  [S]:[folder("house","House",3)],
  [S+"!house"]:[folder("kitchen","Kitchen renovation",0),file("deed","Deed.pdf",812345,40)],
  [S+"!kitchen"]:[folder("before","Before photos",23),folder("quotes","Quotes",1),folder("tiles","Tile samples",7),{...file("budget","Budget.xlsx",48e3,0,0,1),"@libre.graph.me.following":true},file("call","Call with the carpenter.m4a",11e6,5),
    file("plan","Floor plan.pdf",42e5,0,0,2),file("oak","Oak and sage.png",31e5,6),file("paint","Paint list.docx",22e3,4),file("ask","Questions for Thursday.md",2e3,1)],
  [S+"!quotes"]:[],
};
const all=new Map(Object.values(tree).flat().map(e=>[e.id,e])),parent=new Map(Object.entries(tree).flatMap(([id,list])=>list.map(e=>[e.id,id])));
const person=(id,name,who,role,days)=>({id,roles:[role],createdDateTime:at(days),grantedToV2:{user:{id:who,displayName:name}}});
const rights=new Map([[S+"!house",[person("s:1","Robin Lane","robin",EDITFOLDER,23)]],[S+"!plan",[person("s:2","Sam Patel","sam",VIEW,4)]]]);
let refuse=false,reads=0;
const chunk=(type,data)=>{const body=Buffer.concat([Buffer.from(type),data]),out=Buffer.alloc(body.length+8);out.writeUInt32BE(data.length);body.copy(out,4);out.writeUInt32BE(crc32(body),body.length+4);return out;};
const head=Buffer.alloc(13);head.writeUInt32BE(8);head.writeUInt32BE(8,4);head[8]=8;head[9]=2;
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",head),chunk("IDAT",deflateSync(Buffer.concat(Array.from({length:8},()=>Buffer.concat([Buffer.from([0]),Buffer.alloc(24,150)]))))),chunk("IEND",Buffer.alloc(0))]);
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,"http://localhost"),path=decodeURIComponent(url.pathname);
  const send=(code,value)=>{res.writeHead(code,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(value===undefined?"":JSON.stringify(value));};
  try{
    if(!/^\/(graph|dav)\//.test(path)){serveStatic(req,res);return;}
    if(req.headers.authorization!=="Bearer fixture.test-token"){send(401,{});return;}
    if(path==="/graph/v1.0/me/drives"){send(200,{value:[{id:S,name:"Alex",driveType:"personal",root:{id:S},quota:{used:38e9,total:1e11}}]});return;}
    let m=/^\/graph\/v1\.0\/drives\/[^/]+\/items\/(.+)\/children$/.exec(path);
    if(m){tree[m[1]]?send(200,{value:tree[m[1]]}):send(404,{});return;}
    m=/^\/graph\/v1\.0\/drives\/[^/]+\/items\/([^/]+)$/.exec(path);
    if(m){
      if(m[1]===S+"!top"){send(200,{id:m[1],name:"Alex",root:{},parentReference:{driveId:S,id:m[1],path:"/"}});return;}
      const e=all.get(m[1]),up=e&&parent.get(e.id);e?send(200,{...e,parentReference:{driveId:S,id:up===S?S+"!top":up}}):send(404,{});return;
    }
    if(path==="/graph/v1beta1/search/query"||path==="/graph/v1.0/search/query"){send(200,{value:[{hitsContainers:[{hits:[{resource:{...all.get(S+"!plan"),parentReference:{driveId:S,id:S+"!kitchen",path:"/House/Kitchen renovation"}}}]}]}]});return;}
    m=/^\/graph\/v1beta1\/drives\/[^/]+\/items\/([^/]+)\/permissions(?:\/(.+))?$/.exec(path);
    if(m){
      if(refuse){send(503,{});return;}
      if(req.method==="DELETE"){rights.set(m[1],(rights.get(m[1])??[]).filter(p=>p.id!==m[2]));res.writeHead(204);res.end();return;}
      reads++;send(200,{value:rights.get(m[1])??[]});return;
    }
    if(req.method==="PROPFIND"){
      const id=/^\/dav\/meta\/(.+)\/v$/.exec(path)[1],own=id.slice(id.indexOf("!")+1);
      const one=(href,size)=>`<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>"v${size}"</d:getetag><d:getcontentlength>${size}</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
      const list=own==="plan"?[1,2,3]:[];
      res.writeHead(207,{"Content-Type":"application/xml"});res.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${one("/dav/meta/"+id+"/",4)}${list.map(n=>one(`/dav/meta/${id}/v/${own}.REV.2026-12-0${n}T10:00:00.000000000Z`,n)).join("")}</d:multistatus>`);return;
    }
    if(url.searchParams.get("preview")==="1"){res.writeHead(200,{"Content-Type":"image/png"});res.end(png);return;}
    send(404,{});
  }catch{if(!res.headersSent)res.writeHead(500);res.end();}
});
let browser,socket;
try{
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  const base="http://127.0.0.1:"+server.address().port;
  browser=spawn(process.env.GC_CHROME_BIN||"google-chrome",["--headless=new","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-proxy-server","--no-first-run","--no-default-browser-check","--disable-extensions","--remote-debugging-address=127.0.0.1","--remote-debugging-port=0","--user-data-dir="+profile,...(process.getuid?.()===0?["--no-sandbox"]:[]),"about:blank"],{stdio:"ignore"});
  let launchError,pages;browser.on("error",error=>{launchError=error;});
  for(let i=0;i<150&&!pages?.length;i++){
    if(launchError)throw launchError;
    try{const port=Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]);pages=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();}catch{}
    await delay(100);
  }
  socket=new WebSocket(pages.find(p=>p.type==="page").webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{socket.addEventListener("open",ok,{once:true});socket.addEventListener("error",fail,{once:true});});
  let number=0;const pending=new Map(),errors=[];
  socket.addEventListener("message",event=>{
    const m=JSON.parse(event.data),p=pending.get(m.id);
    if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}
    if(m.method==="Runtime.exceptionThrown")errors.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);
  });
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++number;pending.set(id,{resolve,reject});setTimeout(()=>{if(pending.delete(id))reject(Error(method+" timeout"));},30000).unref();socket.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{const r=await cdp("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
  const until=async(what,expression)=>{for(let i=0;i<200;i++){if(await evaluate(`!!(${expression})`))return;await delay(40);}throw Error("not reached: "+what+" — "+errors.join("; ")+" — "+await evaluate('document.getElementById("lens").innerText+" | "+document.getElementById("graph-status").textContent+" | "+document.getElementById("files-title").textContent'));};
  const text=id=>`document.getElementById("${id}").textContent`,click=id=>evaluate(`document.getElementById("${id}").click()`),shown=id=>`document.getElementById("${id}").checkVisibility()`;
  const screen=(width,height,mobile=false,scale=1)=>cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:scale,mobile});
  const shot=async name=>{if(!shots)return;await delay(500);await writeFile(join(shots,name+".png"),Buffer.from((await cdp("Page.captureScreenshot",{format:"png"})).data,"base64"));};
  // A real press of the mouse: a click made by a script counts as the keyboard.
  const press=async(name,times=1)=>{
    const [x,y]=await evaluate(`(()=>{const b=[...document.querySelectorAll("#entries .drive-open")].find(e=>e.querySelector(".drive-name").textContent===${JSON.stringify(name)});b.scrollIntoView({block:"nearest"});const r=b.getBoundingClientRect();return [r.x+r.width/3,r.y+r.height/2];})()`);
    for(let n=1;n<=times;n++)for(const type of ["mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x,y,button:"left",clickCount:n});
  };
  const menu=async(name,act)=>{await evaluate(`[...document.querySelectorAll("#entries .drive-manage")].find(b=>b.getAttribute("aria-label")===${JSON.stringify("Actions for "+name)}).click()`);await evaluate(`document.querySelector('#item-menu [data-act="${act}"]').click()`);};
  const people='[...document.querySelectorAll("#lens-people .drive-reach__body")].map(e=>[...e.querySelectorAll("strong,span,p,button")].map(c=>c.textContent).join(" | "))',levels='[...document.querySelectorAll("#lens-levels .drive-level__text")].map(e=>[...e.children].map(c=>c.textContent).join(": "))';
  const facts='[...document.querySelectorAll("#lens-facts > *")].map(e=>e.textContent).join("|")',quiet='!document.getElementById("spaces").disabled&&document.getElementById("file-panel").getAttribute("aria-busy")==="false"';
  const key=async name=>{for(const type of ["keyDown","keyUp"])await cdp("Input.dispatchKeyEvent",{type,key:name,code:name,windowsVirtualKeyCode:name==="Escape"?27:0});};
  await cdp("Page.enable");await cdp("Runtime.enable");await screen(1440,900);
  await cdp("Page.navigate",{url:base+"/explorer.html"});
  await until("the page",'document.readyState==="complete"&&document.getElementById("connect-form")?.checkVisibility()');
  await evaluate('document.getElementById("test-writes").checked=true;document.getElementById("access-token").value="fixture.test-token";document.getElementById("connect-form").requestSubmit()');
  const enter=async name=>{await press(name);await until(name,`${text("files-title")}===${JSON.stringify(name)}&&${quiet}`);};
  await until("the dashboard first",'document.getElementById("dash").checkVisibility()&&!document.getElementById("go-home").disabled');await click("go-home");
  await until("my files",`${text("files-title")}==="My files"&&${quiet}`);
  assert.equal(await evaluate(shown("lens")),false);assert.equal(await evaluate(shown("folder-faces")),false);
  await enter("House");await enter("Kitchen renovation");

  // Beside the files on a wide screen
  await until("who can open the folder",`document.getElementById("folder-faces").getAttribute("aria-label")==="2 people can open this folder"&&${shown("folder-faces")}`);
  await click("lens-toggle");
  await until("the open folder",`${text("lens-name")}==="Kitchen renovation"&&${text("lens-access-title")}==="2 people can open this"&&${facts}==="Holds|3 folders, 6 files"`);
  assert.equal(await evaluate('document.getElementById("lens").matches(":modal")'),false);
  await press("Floor plan.pdf");
  await until("the file",`${text("lens-name")}==="Floor plan.pdf"&&${text("lens-access-title")}==="3 people can open this"&&${text("lens-access-text")}==="You, Robin and Sam. See why"&&${facts}.includes("Versions|3 earlier ones|Size|4.2 MB")`);
  assert.match(await evaluate(facts),/^Changed\|Today, /);
  assert.equal(await evaluate('document.querySelectorAll("[data-shown]").length===1&&document.querySelector("[aria-current=true] .drive-name").textContent==="Floor plan.pdf"'),true);
  assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);
  await shot("details-wide");
  // The names of the folder are not asked for again for each of its files.
  const before=reads;await press("Budget.xlsx");await until("another file",`${text("lens-name")}==="Budget.xlsx"&&${text("lens-access-title")}==="2 people can open this"&&${facts}.includes("No earlier ones")`);
  assert.equal(reads,before+1);
  await press("Oak and sage.png");await until("a picture",'document.querySelector("#lens-art img")?.naturalWidth>0');
  await press("Floor plan.pdf");await until("the file again",`${text("lens-access-title")}==="3 people can open this"`);
  await click("lens-access");
  assert.deepEqual(await evaluate(levels),["House: You and Robin come in here","Kitchen renovation: Adds nobody","Floor plan.pdf: Sam comes in here"]);
  const named=await evaluate(people);
  assert.equal(named.length,3);assert.equal(named[0],"You | Owner | It is in your files.");
  assert.match(named[1],/^Robin Lane \| Can change \| You shared House on .+\. \| Stop sharing House$/);assert.match(named[2],/^Sam Patel \| Can view \| You shared only this file on .+\. \| Stop sharing this file$/);
  assert.equal(await evaluate('document.activeElement.id==="lens-trust-title"'),true);assert.match(await evaluate(text("lens-note-text")),/^There is no open link\. The person who runs this server can reach/);
  await shot("trust-wide");
  // Asked first; "Keep" changes nothing.
  await evaluate('document.querySelectorAll("#lens-people .drive-stop")[1].click()');
  assert.deepEqual(await evaluate(`[${text("stop-title")},${text("stop-text")},document.activeElement.id]`),["Stop sharing this file with Sam Patel?","After this, Sam Patel cannot open it any more.","stop-keep"]);
  await shot("stop-wide");
  // Asked again at once: the end of the first question must not take the second one along.
  await evaluate('document.getElementById("stop-keep").click();document.querySelectorAll("#lens-people .drive-stop")[1].click()');await delay(150);
  assert.equal(rights.get(S+"!plan").length,1);assert.equal(await evaluate('document.getElementById("stop-dialog").open'),true);await click("stop-run");
  await until("sam is out",`(${people}).length===2&&(${levels})[2]==="Floor plan.pdf: Adds nobody"&&${text("graph-status")}==="Sam Patel cannot open it any more."`);
  assert.equal(rights.get(S+"!plan").length,0);
  await evaluate('document.querySelector("#lens-people .drive-stop").click()');assert.equal(await evaluate(text("stop-text")),"After this, Robin Lane cannot open anything in House any more.");await click("stop-run");
  await until("robin is out",`(${people}).length===1&&!${shown("folder-faces")}`);
  await key("Escape");await until("back to the details",`${shown("lens-details")}&&${text("lens-access-title")}==="Only you can open this"`);
  await key("Escape");await until("closed",`!${shown("lens")}`);
  rights.set(S+"!house",[person("s:1","Robin Lane","robin",EDITFOLDER,23)]);rights.set(S+"!plan",[person("s:2","Sam Patel","sam",VIEW,4)]);
  // A failure is said, and can be tried again
  refuse=true;await click("back");await until("one up",`${text("files-title")}!=="Kitchen renovation"&&${quiet}`);await evaluate(`[...document.querySelectorAll("#entries .drive-open")].find(b=>b.textContent.startsWith("Kitchen renovation")).click()`);await until("read again",`${text("files-title")}==="Kitchen renovation"&&${quiet}`);await menu("Floor plan.pdf","details");await until("the failure",`${text("lens-access-text")}==="This could not be read. Try again."`);
  refuse=false;await click("lens-access");await until("the second try",`${text("lens-access-title")}==="3 people can open this"`);
  // The second press opens, also with the panel beside
  await press("Quotes");await until("the folder is shown",`${text("lens-name")}==="Quotes"&&${text("files-title")}==="Kitchen renovation"`);
  await press("Quotes");await until("the folder is open",`${text("files-title")}==="Quotes"&&${quiet}&&${text("lens-name")}==="Quotes"&&${facts}==="Holds|Nothing yet"`);
  await click("back");await until("back",`${text("files-title")}==="Kitchen renovation"&&${quiet}`);
  // Items from everywhere: the way to them is looked up
  await click("go-recent");await until("recent",`${text("files-title")}==="Recent"&&${quiet}&&${shown("lens-empty")}`);
  await press("Floor plan.pdf");await until("a recent file",`${text("lens-access-title")}==="3 people can open this"`);await click("lens-access");
  assert.equal((await evaluate(levels)).length,3);
  await click("settings-open");await click("settings-go-trash");await until("no details in the trash",`!${shown("lens")}&&!${shown("lens-toggle")}&&document.getElementById("settings").dataset.page==="trash"`);await delay(300);
  await click("go-home");await until("my files",`${text("files-title")}==="My files"&&${quiet}`);
  await enter2("House");await enter2("Kitchen renovation");
  async function enter2(name){await press(name);await until(name+" shown",`${text("lens-name")}===${JSON.stringify(name)}`);await enter(name);}
  await click("lens-close");await until("closed for good",`!${shown("lens")}`);

  // Over the files on a phone
  await screen(390,844,true,2);await delay(200);
  await until("the way of a phone",`!${shown("lens-toggle")}`);
  assert.equal(await evaluate('(()=>{const f=document.getElementById("folder-faces").getBoundingClientRect(),c=document.getElementById("folder-crumbs").getBoundingClientRect(),t=document.getElementById("files-title").getBoundingClientRect();return f.right<=innerWidth&&f.left>=c.right&&f.bottom<=t.bottom&&f.width>=44&&f.height>=44;})()'),true);await shot("files-phone");
  await menu("Floor plan.pdf","details");
  await until("the page of the file",`document.getElementById("lens").matches(":modal")&&${text("lens-access-title")}==="3 people can open this"&&${text("lens-access-text")}==="See who and why"&&${text("lens-where")}==="In My files / House / Kitchen renovation"&&${facts}.includes("3 earlier ones")`);
  const fit='(()=>{const l=document.getElementById("lens"),r=l.getBoundingClientRect();return [r.x,r.y,r.width,r.height,l.scrollWidth<=l.clientWidth,[...l.querySelectorAll("button")].filter(b=>b.checkVisibility()&&!b.classList.contains("drive-link")).every(b=>{const q=b.getBoundingClientRect();return q.height>=44&&q.width>=44;})];})()';
  assert.deepEqual(await evaluate(fit),[0,0,390,844,true,true]);await shot("details-phone");
  // The menu lies over the page of the details and can be used there
  await click("lens-menu");await until("the menu",'document.getElementById("item-menu").matches(":popover-open")&&document.getElementById("lens").contains(document.getElementById("item-menu"))');
  assert.equal(await evaluate(`document.querySelector('#item-menu [data-act="details"]').hidden`),true);
  await key("Escape");await until("the menu is closed",'!document.getElementById("item-menu").matches(":popover-open")');assert.equal(await evaluate(shown("lens")),true);await delay(150);
  await click("lens-access");await until("the reasons",shown("lens-trust"));assert.deepEqual(await evaluate(fit),[0,0,390,844,true,true]);await shot("trust-phone");
  await evaluate("history.back()");await until("back to the details",`${shown("lens-details")}&&${shown("lens")}`);await delay(200);
  await evaluate("history.back()");await until("back to the files",`!${shown("lens")}&&${text("files-title")}==="Kitchen renovation"`);await delay(200);
  assert.equal(await evaluate('document.body===document.getElementById("item-menu").parentNode&&document.body===document.getElementById("toast").parentNode'),true);
  await click("folder-faces");await until("the reasons of the folder",`${shown("lens-trust")}&&(${levels}).length===2`);await click("lens-back");await click("lens-leave");await until("closed",`!${shown("lens")}`);
  await screen(900,800);await delay(200);await menu("Floor plan.pdf","details");await until("over a tablet",`document.getElementById("lens").matches(":modal")&&${text("lens-access-title")}==="3 people can open this"`);
  await shot("details-tablet");
  // Turned or made wider, it moves beside the files
  await screen(1280,800);await until("beside",`${shown("lens")}&&!document.getElementById("lens").matches(":modal")&&${text("lens-access-title")}==="3 people can open this"`);
  await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:"dark"}]});await shot("details-dark");await click("lens-access");await shot("trust-dark");
  await cdp("Emulation.setEmulatedMedia",{features:[]});await click("lens-back");await click("lens-close");await until("closed",`!${shown("lens")}`);

  // The setup guide, opened again from the settings
  const again=async()=>{await click("settings-open");await click("settings-go-support");await click("settings-first");};
  const at='document.getElementById("guide").dataset.at',guideOpen='document.getElementById("guide").open',store='JSON.stringify(Object.keys(localStorage).sort())',before2=await evaluate(store);
  await screen(1440,900);await again();await until("the guide",`${guideOpen}&&${at}==="1"&&document.activeElement.id==="guide-title-1"`);
  const whole='(()=>{const g=document.getElementById("guide"),r=g.getBoundingClientRect(),n=document.getElementById("guide-next").getBoundingClientRect();return [r.x,r.y,r.width===innerWidth,r.height===innerHeight,g.scrollWidth<=g.clientWidth,n.bottom<=innerHeight,[...g.querySelectorAll("button")].filter(b=>b.checkVisibility()).every(b=>{const q=b.getBoundingClientRect();return q.height>=44&&q.width>=44;}),[...g.querySelectorAll("img")].every(i=>i.complete&&i.naturalWidth>0)];})()',fine=[0,0,true,true,true,true,true,true];
  for(const [step,next] of [[1,2],[2,3],[3,4]]){assert.deepEqual(await evaluate(whole),fine,"step "+step);await shot("guide-"+step);await click("guide-next");await until("step "+next,`${at}==="${next}"&&document.activeElement.id==="guide-title-${next}"`);}
  assert.deepEqual(await evaluate(whole),fine);assert.deepEqual(await evaluate(`[${text("guide-next")}.trim(),${text("guide-skip")},${text("guide-count")}]`),["Open Drive","Do this later","Step 4 of 4"]);await shot("guide-4");
  await click("guide-back");await click("guide-back");await until("back at the look",`${at}==="2"`);
  const tiles=await evaluate('document.getElementById("guide-tiles").getAttribute("aria-checked")')==="true",view='document.getElementById("entries").dataset.view+"|"+document.getElementById("guide-sample").dataset.view';
  assert.equal(tiles,false);await click("guide-tiles");assert.equal(await evaluate(view),"grid|grid");await shot("guide-2-tiles");
  await evaluate('document.getElementById("guide-tiles").focus()');for(const type of ["keyDown","keyUp"])await cdp("Input.dispatchKeyEvent",{type,key:"ArrowUp",code:"ArrowUp",windowsVirtualKeyCode:38});
  assert.equal(await evaluate(view+'+"|"+document.activeElement.id'),"list|list|guide-list");
  await key("Escape");await until("Escape leads back",`${at}==="1"&&${guideOpen}`);await key("Escape");await until("and out",`!${guideOpen}&&document.activeElement.id==="files-title"`);
  await screen(390,844,true,2);await again();await until("the guide on a phone",guideOpen);await delay(200);
  for(let n=1;n<=4;n++){const seen=await evaluate(whole);assert.deepEqual(seen,fine,"phone step "+n);await shot("guide-phone-"+n);if(n<4){await click("guide-next");await until("phone step "+(n+1),`${at}==="${n+1}"`);}}
  await evaluate("history.back()");await until("Back of the phone",`${at}==="3"&&${guideOpen}`);await delay(200);await click("guide-skip");await until("skipped",`!${guideOpen}`);await delay(300);
  assert.equal(await evaluate(text("files-title")),"Kitchen renovation");
  await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:"dark"}]});await screen(1440,900);await again();await until("the guide in dark",guideOpen);await delay(200);await shot("guide-dark");await click("guide-skip");await cdp("Emulation.setEmulatedMedia",{features:[]});

  // The tips: at the real control, one at a time, and gone when the control is used
  const tipOpen='document.getElementById("tip").matches(":popover-open")',tipIs=name=>`${tipOpen}&&${text("tip-title")}===${JSON.stringify(name)}`;
  const apart='(()=>{const t=document.getElementById("tip").getBoundingClientRect(),r=document.getElementById("tip-ring").getBoundingClientRect();return [t.x>=0&&t.y>=0&&t.right<=innerWidth&&t.bottom<=innerHeight,t.x>=r.right||t.right<=r.x||t.y>=r.bottom||t.bottom<=r.y];})()';
  await until("the way is clear",'!document.getElementById("toast").hasAttribute("data-show")');await again();await click("guide-skip");
  await until("a tip on New",tipIs("Everything starts here"));await delay(150);assert.deepEqual(await evaluate(apart),[true,true]);assert.equal(await evaluate('document.getElementById("new-button").getAttribute("aria-describedby")'),"tip-text");await shot("tip-new");
  await click("new-button");await until("using it is enough",`!${tipOpen}`);await key("Escape");
  await until("a tip on the dots",tipIs("More for every file"));await delay(150);assert.deepEqual(await evaluate(apart),[true,true]);await shot("tip-more");await click("tip-ok");await until("understood",`!${tipOpen}`);
  await click("lens-toggle");await press("Floor plan.pdf");await until("a tip on who can open it",tipIs("No guessing who sees it"));await delay(400);assert.deepEqual(await evaluate(apart),[true,true]);await shot("tip-access");
  await click("lens-access");await until("the reasons, and no more tips",`${shown("lens-trust")}&&!${tipOpen}`);await delay(700);assert.equal(await evaluate(tipOpen),false);await click("lens-trust-close");
  await screen(390,844,true,2);await again();await click("guide-skip");await until("a tip on a phone",tipIs("Everything starts here"));await delay(150);assert.deepEqual(await evaluate(apart),[true,true]);await click("tip-ok");
  await until("the second on a phone",tipIs("More for every file"));await delay(150);assert.deepEqual(await evaluate(apart),[true,true]);await shot("tip-phone");await click("tip-ok");
  await menu("Floor plan.pdf","details");await until("inside the page of the details",`${tipIs("No guessing who sees it")}&&document.getElementById("lens").contains(document.getElementById("tip"))`);await delay(150);assert.deepEqual(await evaluate(apart),[true,true]);await shot("tip-phone-access");
  await click("tip-off");await until("no more tips",`!${tipOpen}`);await click("lens-leave");await delay(700);assert.equal(await evaluate(tipOpen),false);
  // Without an account nothing of this is written down.
  assert.equal(await evaluate(store),JSON.stringify([...new Set([...JSON.parse(before2),"drive-details"])].sort()));
  await click("disconnect");
  assert.deepEqual(await evaluate(`[${shown("lens")},${text("lens-name")},${text("lens-people")},document.getElementById("folder-faces").children.length]`),[false,"","",0]);
  assert.deepEqual(errors,[]);
  console.log("Chromium details: beside and over the files, reasons, asking before sharing stops, failures, lists from everywhere, menu, Back, tablet, dark and sign-out PASS");
  console.log("Chromium first use: the guide with keyboard, Back, a phone and dark, and tips at their controls PASS");
}finally{
  socket?.close();
  if(browser&&browser.exitCode===null){browser.kill("SIGTERM");for(let i=0;i<20&&browser.exitCode===null;i++)await delay(100);if(browser.exitCode===null)browser.kill("SIGKILL");}
  await new Promise(ok=>server.close(ok));await rm(profile,{recursive:true,force:true,maxRetries:20,retryDelay:250});
}
