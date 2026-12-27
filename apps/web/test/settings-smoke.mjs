// SPDX-License-Identifier: Apache-2.0
// The settings in a real browser, against a small server with made-up files.
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import {loadStaticHandler} from "../static-host.mjs";
import {startChromium} from "./chromium.mjs";
const S="storage$mine",serveStatic=await loadStaticHandler(),when=days=>new Date(Date.now()-days*864e5).toISOString();
const files=[{id:S+"!f",name:"House",folder:{},lastModifiedDateTime:when(3)},...[["b","Budget.xlsx",48e3,1],["p","Floor plan.pdf",42e5,0],["o","Oak and sage.jpg",31e5,6],["n","Notes.unknownend",300,2],["z","Archive",900,9]].map(([id,name,size,days])=>({id:S+"!"+id,name,file:{},size,lastModifiedDateTime:when(days),eTag:'"'+id+'"'}))];
let revision=null,down=false,deleted=[],offered=[],lost=false;const inside=new Map([["me","312c0871-5ef7-4b3a-85b6-0e4074c64049"]]),called={me:"Alex",drive:"Drive Programs",server:"Home <b>Server</b>"};
let slow=0,reading=false;const cut=["/graph.mjs","/drive.css"],broken=[];
const server=createServer((req,res)=>{
  const url=new URL(req.url,"http://localhost"),path=decodeURIComponent(url.pathname),send=(code,value)=>{res.writeHead(code,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(value===undefined?"":JSON.stringify(value));};
  if(path==="/settings.json"){send(200,{versionDays:90,trashDays:90});return;}
  if(path==="/build.json"&&revision!==null){revision?send(200,{revision,built:null}):send(502,{});return;}
  // The connection breaks twice while the page is loading: once for a part, once for the look
  if(cut[0]===path){broken.push(cut.shift());res.writeHead(200,{"Content-Type":path.endsWith(".css")?"text/css":"text/javascript","Content-Length":"9999"});res.write("/*");setTimeout(()=>res.destroy(),30);return;}
  if(!/^\/(graph|dav)\//.test(path)){serveStatic(req,res);return;}
  if(down){send(503,{});return;}
  if(path==="/graph/v1.0/me/drives"){send(200,{value:[{id:S,name:"Alex",driveType:"personal",root:{id:S},quota:{used:38e9,total:1e11}}]});return;}
  if(req.method==="GET"&&/\/items\/[^/]+$/.test(path)){send(200,{id:path.split("/").at(-1),name:"Folder",folder:{},eTag:"mark-"+files.length+"-"+deleted.length});return;}
  if(path.endsWith("/search/query")){send(200,{value:[{hitsContainers:[{hits:[]}]}]});return;}
  if(path.endsWith("/children")){const answer=()=>send(200,{value:path.includes("!f/")?[]:files.filter(f=>!deleted.includes(f.id))});if(slow){reading=true;setTimeout(()=>{reading=false;answer();},slow);}else answer();return;}
  if(req.method==="DELETE"&&path.includes("/root/permissions/")){inside.delete(path.split("u:").at(-1));res.writeHead(204);res.end();return;}
  if(req.method==="DELETE"){deleted.push(path.split("/").at(-1));res.writeHead(204);res.end();return;}
  if(path==="/graph/v1beta1/me/drive/programs"){send(200,{value:offered.map(id=>({id,displayName:called[id]}))});return;}
  if(path.endsWith("/root/permissions")){send(200,{value:[...inside].map(([id,role])=>({id:"u:"+id,roles:[role],grantedToV2:{user:{id,displayName:called[id]}}}))});return;}
  if(path.endsWith("/root/invite")){let body="";req.on("data",d=>body+=d).on("end",()=>{const b=JSON.parse(body);if(lost){send(403,{});return;}inside.set(b.recipients[0].objectId,b.roles[0]);send(200,{value:[]});});return;}
  if(path.endsWith("/sharedWithMe")||path.endsWith("/permissions")){send(200,{value:[]});return;}
  if(req.method==="PROPFIND"){res.writeHead(207,{"Content-Type":"application/xml"});res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>');return;}
  send(404,{});
});
let c;
try{
  await new Promise((ok,no)=>{server.once("error",no);server.listen(0,"127.0.0.1",ok);});c=await startChromium("settings");
  const {evaluate,click,screen,shot,press,key,errors}=c,text=id=>`document.getElementById("${id}").textContent`,shown=id=>`document.getElementById("${id}").checkVisibility()`,at='document.getElementById("settings").dataset.page',quiet='document.getElementById("file-panel").getAttribute("aria-busy")==="false"';
  const until=(what,expression)=>c.until(what,expression,`[${text("settings-part")},${text("graph-status")},document.activeElement.id,${text("settings-body")}.slice(0,300)].join(" | ")`),row=name=>`document.querySelector('#settings-body [data-row="${name}"]')`,names='[...document.querySelectorAll("#entries .drive-name")].map(e=>e.firstChild.textContent)',kept='localStorage.getItem("drive-settings")';
  const choose=(name,value)=>evaluate(`(()=>{const e=${row(name)}.querySelector("select");e.value="${value}";e.dispatchEvent(new Event("change",{bubbles:true}));})()`),type=(id,value)=>evaluate(`(()=>{const e=document.getElementById("${id}");e.value=${JSON.stringify(value)};e.dispatchEvent(new Event("input",{bubbles:true}));})()`),pick=(name,value)=>press(`${row(name)}.querySelector('input[value="${value}"]')`),flip=name=>press(`${row(name)}.querySelector('input[role="switch"]')`);
  // Nothing is cut off, nothing leaves the page, and everything can be hit with a finger
  const fits=`(()=>{const p=document.getElementById("settings");return [document.documentElement.scrollWidth<=innerWidth,[...p.querySelectorAll("button,a.drive-set,select,label.gc-switch,label:has(> input[type=radio]),input.gc-input,textarea")].filter(b=>b.checkVisibility()&&(()=>{const q=b.getBoundingClientRect();return q.height<43.5||q.width<43.5||q.right>innerWidth||q.left<0;})()).map(b=>b.outerHTML.slice(0,90))];})()`;
  await screen(1440,942);await c.cdp("Page.navigate",{url:"http://127.0.0.1:"+server.address().port+"/explorer.html"});await c.until("the page",'document.readyState==="complete"&&document.getElementById("connect-form")?.checkVisibility()');
  for(let i=0;i<100&&(broken.length<2||await evaluate("sessionStorage.getItem('drive-start')").catch(()=>1)!==null);i++)await delay(50);assert.equal(broken.length,2,"the page loaded itself again");await c.until("the page once more",'document.readyState==="complete"&&document.getElementById("connect-form")?.checkVisibility()&&getComputedStyle(document.documentElement).getPropertyValue("--drive-ready")==="1"');
  await evaluate('document.getElementById("test-writes").checked=true;document.getElementById("access-token").value="fixture.test-token";document.getElementById("connect-form").requestSubmit()');await until("the dashboard first",'document.getElementById("dash").checkVisibility()&&!document.getElementById("go-home").disabled');
  await click("go-home");await until("my files",`${text("files-title")}==="My files"&&${quiet}`);await delay(200);
  assert.deepEqual(await evaluate(names),["House","Archive","Budget.xlsx","Floor plan.pdf","Notes.unknownend","Oak and sage.jpg"]);

  // A folder keeps itself up to date, and nothing jumps. There is no button for it.
  assert.equal(await evaluate('document.querySelector(\'[aria-label="Refresh"],#refresh-folder\')'),null);await delay(300);
  await evaluate('document.querySelector("#filter-kinds input[value=documents]").click();[...document.querySelectorAll("#entries .drive-manage")].at(-1).focus()');const before=await evaluate(names),held=await evaluate('document.activeElement.getAttribute("aria-label")');
  files.push({id:S+"!w",name:"Written elsewhere.txt",file:{},size:12,lastModifiedDateTime:when(0),eTag:'"w"'});await evaluate('dispatchEvent(new Event("focus"))');
  await until("what somebody else added",`(${names}).includes("Written elsewhere.txt")&&${quiet}`);assert.deepEqual(await evaluate(names),[...before,"Written elsewhere.txt"].sort((a,b)=>a.localeCompare(b)));assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'),held);assert.equal(await evaluate('document.querySelector("#filter-kinds input:checked").value+document.getElementById("filter-open").hasAttribute("data-on")'),"documentstrue");
  files.pop();await evaluate('document.getElementById("clear-filters").click()');await evaluate('dispatchEvent(new Event("online"))');await until("gone again",`!(${names}).includes("Written elsewhere.txt")&&${quiet}`);await delay(200);
  // A click at that very moment is not lost, even if its row is a new one afterwards
  slow=700;files.push({id:S+"!w",name:"Written elsewhere.txt",file:{},size:12,lastModifiedDateTime:when(0),eTag:'"w"'});await evaluate('dispatchEvent(new Event("focus"))');for(let i=0;i<100&&!reading;i++)await delay(20);assert.ok(reading);
  const more='[...document.querySelectorAll("#entries .drive-manage")]',which=await evaluate(`${more}[1].getAttribute("aria-label").replace("Actions for ","")`);assert.equal(await evaluate(`${more}.some(b=>b.disabled)`),false);await evaluate(`${more}[1].click();document.querySelector('#item-menu [data-act="details"]').click()`);assert.ok(reading);assert.equal(await evaluate('document.getElementById("item-menu").matches(":popover-open")'),false);
  await until("both clicks count afterwards",`(${names}).includes("Written elsewhere.txt")&&document.getElementById("lens").checkVisibility()&&document.getElementById("lens").textContent.includes(${JSON.stringify(which)})`);slow=0;await click("lens-close");await until("the details are closed",'!document.getElementById("lens").checkVisibility()');files.pop();await evaluate('dispatchEvent(new Event("online"))');await until("gone once more",`!(${names}).includes("Written elsewhere.txt")&&${quiet}`);await delay(200);

  await evaluate('document.getElementById("settings-open").focus()');await click("settings-open");await until("files and folders",`${at}==="files"&&document.activeElement.id==="settings-part"&&${row("days")}.textContent.includes("Kept for 90 days. Set by")`);
  assert.deepEqual(await evaluate(`[${shown("entries")},${shown("files-title")},document.getElementById("settings-open").getAttribute("aria-current"),document.querySelector('.drive-side [aria-current]')?.id,document.getElementById("folder-search").placeholder,${kept}]`),[false,false,"page","settings-open","Search in Drive",null]);
  assert.deepEqual(await evaluate(fits),[true,[]]);await shot("set-files");await c.scheme("dark");await shot("set-files-dark");await c.scheme("");
  // Every choice works at once
  await pick("tiles","grid");assert.equal(await evaluate('document.getElementById("entries").dataset.view'),"grid");await pick("tiles","list");
  await choose("sort","size");await flip("folders");await flip("ends");await pick("space","compact");await choose("same","both");await flip("ask");
  assert.deepEqual(JSON.parse(await evaluate(kept)),{sort:"size",folders:false,ends:false,space:"compact",same:"both",ask:true});
  await click("settings-open");await until("back at the files",`${shown("entries")}&&document.activeElement.id==="settings-open"`);await delay(200);
  assert.deepEqual(await evaluate(names),["Floor plan","Oak and sage","Budget","Archive","Notes.unknownend","House"]);assert.equal(await evaluate('[...document.querySelectorAll("#entries .drive-name")][0].textContent'),"Floor plan.pdf");assert.equal(await evaluate('document.getElementById("sort-now").textContent'),"Size");assert.equal(await evaluate('document.querySelector("#entries .drive-open").offsetHeight'),44);await shot("set-compact");
  // It asks before the trash
  await evaluate(`[...document.querySelectorAll("#entries .drive-manage")].find(b=>b.getAttribute("aria-label")==="Actions for Budget.xlsx").click()`);await press('document.querySelector(\'#item-menu [data-act="delete"]\')');await until("the question",`document.getElementById("trash-ask").open&&${text("ask-title")}==="Move “Budget.xlsx” to the trash?"`);await shot("set-ask");
  await key("Escape");await until("no",'!document.getElementById("trash-ask").open');await delay(200);assert.deepEqual(deleted,[]);
  await evaluate(`[...document.querySelectorAll("#entries .drive-manage")].find(b=>b.getAttribute("aria-label")==="Actions for Budget.xlsx").click()`);await press('document.querySelector(\'#item-menu [data-act="delete"]\')');await click("ask-run");await until("yes",`${quiet}&&!(${names}).includes("Budget")`);assert.equal(deleted.length,1);await delay(300);

  // Finding a setting, with the keyboard
  await click("settings-open");await type("settings-find","trash");const items='[...document.querySelectorAll("#settings-menu .drive-set__name")].map(e=>e.textContent)';assert.deepEqual(await evaluate(items),["Trash","Ask before moving to the trash"]);await type("settings-find","ask trash");await evaluate('document.getElementById("settings-find").focus()');await c.cdp("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});await until("the switch has the focus",`${row("ask")}.contains(document.activeElement)&&document.activeElement.checked`);
  assert.deepEqual(await evaluate(items),["Profile","Files and folders","Analytics","Trash","AI","Support","About"]);await type("settings-find","qwertz");assert.equal(await evaluate(text("settings-menu")),"No setting has this name");await type("settings-find","");

  // Programs: only for whoever has one, each let in and ended here
  assert.equal(await evaluate('document.getElementById("settings-go-programs")'),null);offered=["drive","server"];inside.set("drive","58c63c02-1d89-4572-916a-870abc5a1b7d");
  await click("settings-open");await click("settings-open");await until("programs in the list",'document.getElementById("settings-go-programs")!==null');await type("settings-find","robot");assert.deepEqual(await evaluate(items),["Programs"]);await type("settings-find","");
  await click("settings-go-programs");await until("both programs",`${at}==="programs"&&document.querySelectorAll(".drive-program").length===2&&document.querySelectorAll(".drive-ways__lines path").length===2`);
  const told='[...document.querySelectorAll(".drive-program")].map(r=>[r.querySelector("strong").textContent,r.querySelector(".drive-quiet").textContent,r.querySelector("button").textContent])',of=id=>`document.querySelector('[data-program="${id}"]')`,both=[["Drive Programs","Reads and changes everything in your Drive","End access"],["Home <b>Server</b>","Sees nothing yet","Let in"]];
  assert.deepEqual(await evaluate(`(()=>{const lines=[...document.querySelectorAll(".drive-ways__lines path")],box=document.querySelector(".drive-ways__lines svg").getBoundingClientRect();return [...document.querySelectorAll(".drive-program__tile")].map((t,i)=>{const e=lines[i].getPointAtLength(lines[i].getTotalLength()),q=t.getBoundingClientRect();return Math.abs(box.y+e.y-q.y-q.height/2)<2&&q.x-box.x-e.x>4&&q.x-box.x-e.x<20;});})()`),[true,true],"each line ends at its tile");
  assert.deepEqual(await evaluate(told),both);assert.equal(await evaluate('document.querySelectorAll(".drive-program b").length'),0);await until("how long",`${text("settings-body")}.includes("kept for 90 days.")`);
  assert.deepEqual(await evaluate(fits),[true,[]]);await shot("set-programs");await c.scheme("dark");await shot("set-programs-dark");
  await press(of("server"));await until("the question",`document.getElementById("program-ask").open&&${text("program-title")}==="Let Home <b>Server</b> into your Drive?"`);await delay(350);await shot("set-program-ask-dark");await c.scheme("");
  await key("Escape");await until("not now",'!document.getElementById("program-ask").open');assert.equal(inside.has("server"),false);await delay(200);
  lost=true;await press(of("server"));await click("program-run");await until("refused",`${text("program-problem")}==="You are not allowed to do this."&&document.getElementById("program-ask").open`);lost=false;
  await press('document.querySelector(\'#program-form input[value="view"]\')');await click("program-run");await until("let in to read",`!document.getElementById("program-ask").open&&${of("server")}?.textContent==="End access"&&document.activeElement===${of("server")}`);
  assert.equal(inside.get("server"),"a8d5fe5e-96e3-418d-825b-534dbdf22b99");assert.equal(await evaluate(`(${told})[1][1]`),"Reads everything in your Drive and changes nothing");await delay(200);
  await press(of("drive"));await until("the end",`document.getElementById("program-end").open&&${text("program-end-title")}==="End the access of Drive Programs?"&&document.activeElement.id==="program-keep"`);await click("program-keep");await until("kept",'!document.getElementById("program-end").open');assert.equal(inside.has("drive"),true);await delay(200);
  await press(of("drive"));await click("program-end-run");await until("out",`!document.getElementById("program-end").open&&${of("drive")}?.textContent==="Let in"`);assert.equal(inside.has("drive"),false);await delay(200);
  inside.set("drive","58c63c02-1d89-4572-916a-870abc5a1b7d");inside.delete("server");

  await click("settings-go-ai");await until("AI",`${at}==="ai"&&${text("settings-part")}==="AI is off"`);assert.equal(await evaluate('document.querySelectorAll("#settings-body :is(input,button,a)").length'),0);assert.deepEqual(await evaluate(fits),[true,[]]);await shot("set-ai");
  // A report: only what is written, and seen before it is saved
  await click("settings-go-support");await until("support",`${at}==="support"`);assert.deepEqual(await evaluate(fits),[true,[]]);await click("report-see");await until("something is missing",`${text("report-missing")}==="Say in a few words what went wrong."&&document.activeElement.id==="report-what"`);
  await type("report-what","A photo stays gray");await type("report-before","Opened <b>Tile samples</b>");await shot("set-support");await click("report-see");await until("the report",'document.getElementById("report-dialog").open');
  const report=await evaluate(text("report-text"));assert.match(report,/^GoreeCloud Drive: report of a problem\nWritten .* UTC\n\nWhat went wrong\nA photo stays gray\n\nWhat I did before that\nOpened <b>Tile samples<\/b>\n\nVersions\nDrive on the web, revision \w+\nBrowser: .*Chrom/);assert.doesNotMatch(report,/127\.0\.0\.1|Floor plan|storage\$/);await shot("set-report");await key("Escape");await until("closed",'!document.getElementById("report-dialog").open');await delay(200);
  await flip("add");await click("settings-go-about");await until("about",`${at}==="about"`);await click("settings-go-support");await until("the draft is still there",'document.getElementById("report-what")?.value==="A photo stays gray"');await click("report-see");assert.doesNotMatch(await evaluate(text("report-text")),/Versions|Browser/);await key("Escape");await delay(300);
  for(const name of ["questions","stopped","problems"]){await click("settings-"+name);await until(name,`${at}==="${name}"&&document.querySelectorAll("#settings-body dt").length>2`);if(name==="questions")await shot("set-questions");await click("settings-back");await until("back at support",`${at}==="support"&&document.activeElement.id==="settings-${name}"`);}
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#settings-body a")].map(a=>[a.href,a.rel,a.target])'),[["https://github.com/GoreeCloud/drive/security/advisories/new","noopener noreferrer","_blank"],["https://github.com/GoreeCloud/drive/issues/new","noopener noreferrer","_blank"]]);

  await click("settings-go-about");await until("up to date, and the server works",`${row("newest")}.textContent.startsWith("Up to date")&&${row("server")}.textContent.includes("Working")`);assert.deepEqual(await evaluate(fits),[true,[]]);assert.equal(await evaluate('document.getElementById("settings-art").complete&&document.getElementById("settings-art").naturalWidth>0'),true);await c.scheme("dark");await shot("set-about-dark");await c.scheme("");
  revision="b".repeat(40);await press(`${row("newest")}.querySelector("button")`);await until("a newer one",`${row("newest")}.textContent.includes("A newer version is ready")&&${row("newest")}.querySelector("button").textContent==="Load it"`);
  revision="";down=true;await click("settings-go-support");await click("settings-go-about");await until("the server is down",`${row("server")}.textContent.includes("It did not answer")`);down=false;revision=null;
  await click("settings-news");await until("news",`${at}==="news"`);await evaluate("history.back()");await until("Back leads to About",`${at}==="about"`);await delay(300);await click("settings-licenses");await until("licenses",`${at}==="licenses"&&document.querySelectorAll('#settings-body a[href]').length===3`);await delay(200);
  // Whatever leads to files closes the settings, and Back does not open them again
  await click("go-home");await until("the files",`${quiet}&&${shown("entries")}&&!${shown("settings")}`);await delay(300);
  await click("settings-open");await delay(200);await press('document.getElementById("folder-search")');await until("the search window",'document.getElementById("finder").open');await key("Escape");await delay(300);await evaluate("history.back()");await until("Back closes the settings",`!${shown("settings")}&&${text("files-title")}==="My files"`);await delay(300);

  // Without room for both, the list is a page of its own
  for(const [width,height,phone] of [[900,1100,false],[390,844,true]]){
    await screen(width,height,phone,phone?2:1);await delay(200);if(phone){await evaluate('document.getElementById("account").click()');await click("account-settings");}else await click("settings-open");
    await until("the list",`document.getElementById("settings").dataset.page===""&&${shown("settings-menu")}&&!${shown("settings-page")}`);assert.deepEqual(await evaluate(fits),[true,[]]);await shot("set-list-"+width);await delay(200);
    for(const name of ["profile","files","analytics","trash","programs","ai","support","about"]){await click("settings-go-"+name);await until(name,`${at}==="${name}"&&!${shown("settings-nav")}&&${shown("settings-back")}`);await delay(150);if(name==="programs")await until("the programs",'document.querySelectorAll(".drive-program").length===2');assert.deepEqual(await evaluate(fits),[true,[]],name+" at "+width);await shot("set-"+name+"-"+width);
      if(name==="programs"){for(const [id,dialog] of [["drive","program-end"],["server","program-ask"]]){await press(of(id));await until(dialog,`document.getElementById("${dialog}").open`);await delay(350);assert.equal(await evaluate(`(()=>{const q=document.getElementById("${dialog}").getBoundingClientRect();return q.left>=0&&q.right<=innerWidth&&q.bottom<=innerHeight+.5&&q.top>=0;})()`),true);await shot("set-"+dialog+"-"+width);await evaluate("history.back()");await until("Back closes the question",`!document.getElementById("${dialog}").open&&${at}==="programs"`);await delay(300);}}
      await evaluate("history.back()");await until("Back leads to the list",`document.getElementById("settings").dataset.page===""&&document.activeElement.id==="settings-go-${name}"`);await delay(200);}
    await evaluate("history.back()");await until("and out",`!${shown("settings")}&&${shown("entries")}`);await delay(300);
  }
  // Turned to a wide screen, the list alone becomes both
  await screen(900,1100);await click("settings-open");await screen(1440,900);await until("both",`${at}==="files"&&${shown("settings-nav")}&&${shown("settings-page")}`);
  await click("settings-go-support");await click("settings-first");await until("the guide",`document.getElementById("guide").open&&!${shown("settings")}`);await click("guide-skip");await until("and the tips",'document.getElementById("tip").matches(":popover-open")');await click("tip-off");
  await click("settings-open");await evaluate('document.getElementById("disconnect").click()');await c.until("signed out",`!${shown("file-panel")}&&${text("report-text")}===""&&document.getElementById("settings").hidden`);
  assert.deepEqual(broken,["/graph.mjs","/drive.css"]);
  assert.deepEqual(errors,[]);
  console.log("Chromium settings: every choice, asking before the trash, finding, programs, AI, a report, help, versions, a server that is down, Back, tablet, phone, dark and sign-out PASS");
}finally{await c?.stop();server.closeAllConnections();await new Promise(ok=>server.close(ok));}
