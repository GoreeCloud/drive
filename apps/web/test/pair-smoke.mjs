// SPDX-License-Identifier: Apache-2.0
// Two folders side by side in a real browser, against a small server with made-up files.
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import {loadStaticHandler} from "../static-host.mjs";
import {startChromium} from "./chromium.mjs";
const S="storage$mine",serveStatic=await loadStaticHandler(),today=new Date();
const at=(days,h=9,m=12)=>new Date(today.getFullYear(),today.getMonth(),today.getDate()-days,h,m).toISOString();
let number=0;const tag=()=>'"e'+(++number)+'"';
const folder=(id,name,days)=>({id:S+"!"+id,name,folder:{},lastModifiedDateTime:at(days)}),file=(id,name,size,days,h,m)=>({id:S+"!"+id,name,file:{},size,lastModifiedDateTime:at(days,h,m),eTag:tag()});
const tree=new Map([
  [S,[folder("house","House",3),folder("papers","House papers",5)]],
  [S+"!house",[folder("kitchen","Kitchen renovation",0)]],
  [S+"!kitchen",[folder("before","Before photos",23),folder("quotes","Quotes",1),{...file("budget","Budget.xlsx",48e3,0,0,1),"@libre.graph.me.following":true},file("plan","Floor plan.pdf",42e5,0,0,2),file("oak","Oak and sage.jpg",31e5,6),file("paint","Paint list.docx",22e3,4),{...file("ask","Questions for Thursday, and what to bring.md",2e3,1),"@libre.graph.me.following":true}]],
  [S+"!papers",[folder("machines","Appliances",25),folder("permits","Permits",43),file("deal","Contract.pdf",18e5,21),file("plan1","Floor plan.pdf",4e6,24),file("pay","Payments.xlsx",31e3,5),file("sink","Sink corner.jpg",26e5,16)]],
  ...["before","quotes","machines","permits"].map(id=>[S+"!"+id,[]]),
]),versions=new Map(),changes=[];
const find=id=>[...tree].flatMap(([where,list])=>list.filter(r=>r.id===id).map(record=>({where,record})))[0],names=id=>tree.get(S+"!"+id).map(r=>r.name).sort();
const server=createServer((req,res)=>{
  const url=new URL(req.url,"http://localhost"),path=decodeURIComponent(url.pathname);
  const send=(code,value,type="application/json")=>{res.writeHead(code,{"Content-Type":type,"Cache-Control":"no-store"});res.end(value===undefined?"":typeof value==="string"?value:JSON.stringify(value));};
  try{
    if(path==="/settings.json"){send(200,{versionDays:90,trashDays:90});return;}
    if(!/^\/(graph|dav)\//.test(path)){serveStatic(req,res);return;}
    if(path==="/graph/v1.0/me/drives"){send(200,{value:[{id:S,name:"Alex",driveType:"personal",root:{id:S},quota:{used:38e9,total:1e11}}]});return;}
    let m=/^\/graph\/v1\.0\/drives\/[^/]+\/items\/([^/]+)$/.exec(path);if(req.method==="GET"&&m&&tree.has(m[1])){send(200,{id:m[1],name:"Folder",folder:{},parentReference:{driveId:S,id:S},eTag:JSON.stringify(tree.get(m[1])).replace(/[^A-Za-z0-9]/g,"").slice(-900)+tree.get(m[1]).length});return;}
    m=/^\/graph\/v1\.0\/drives\/[^/]+\/items\/(.+)\/children$/.exec(path);if(m){tree.has(m[1])?send(200,{value:tree.get(m[1])}):send(404,{});return;}
    if(/\/permissions$/.test(path)){send(200,{value:[]});return;}
    if(req.method==="PROPFIND"&&path.startsWith("/dav/spaces/")){send(207,`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${(tree.get(path.slice(12))??[]).filter(r=>r.sum).map(r=>`<d:response><d:href>/x</d:href><d:propstat><d:prop><oc:fileid>${r.id}</oc:fileid><oc:checksums><oc:checksum>SHA1:${r.sum}</oc:checksum></oc:checksums></d:prop></d:propstat></d:response>`).join("")}</d:multistatus>`,"application/xml");return;}
    m=/^\/dav\/meta\/(.+)\/v$/.exec(path);
    if(m){send(207,`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${(versions.get(m[1])??[]).map((etag,i)=>`<d:response><d:href>/dav/meta/${m[1]}/v/${m[1].split("!")[1]}.REV.2026-12-0${9-i}T10:00:00.000000000Z</d:href><d:propstat><d:prop><d:getetag>${etag}</d:getetag><d:getcontentlength>4</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`,"application/xml");return;}
    if(["COPY","MOVE","DELETE"].includes(req.method)){
      const {where,record}=find(path.slice(12));changes.push(req.method+" "+record.name);
      const drop=()=>tree.set(where,tree.get(where).filter(r=>r!==record));
      if(req.method==="DELETE"){drop();send(204);return;}
      const to=decodeURIComponent(new URL(req.headers.destination).pathname).slice(12),parent=to.slice(0,to.lastIndexOf("/")),name=to.slice(to.lastIndexOf("/")+1),there=tree.get(parent).find(r=>r.name===name);
      if(there&&req.headers.overwrite!=="T"){send(412);return;}
      if(req.method==="MOVE"){drop();tree.get(parent).push({...record,name});send(201);return;}
      if(there){versions.set(there.id,[there.eTag,...versions.get(there.id)??[]]);Object.assign(there,{size:record.size,eTag:tag(),lastModifiedDateTime:record.lastModifiedDateTime});send(204);return;}
      const place=(source,where)=>{const id=S+"!n"+(++number);tree.get(where).push({...source,id,...(source.file?{eTag:tag()}:{})});if(source.folder){tree.set(id,[]);for(const child of tree.get(source.id))place(child,id);}};place(record,parent);send(201);return;
    }
    if(url.searchParams.get("preview")==="1"){send(404,{});return;}
    if(req.method==="GET"&&path.startsWith("/dav/spaces/")){const {record}=find(path.slice(12));res.writeHead(200,{"OC-FileId":record.id,"Content-Length":record.size});res.end(Buffer.alloc(record.size,97));return;}
    send(404,{});
  }catch(error){console.error(error);if(!res.headersSent)res.writeHead(500);res.end();}
});
let c;
try{
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  c=await startChromium("pair");
  const {evaluate,click,screen,shot,press,key,errors}=c,text=id=>`document.getElementById("${id}").textContent`,shown=id=>`document.getElementById("${id}").checkVisibility()`;
  const pane=n=>`document.querySelectorAll(".drive-pane")[${n}]`,title=n=>`document.getElementById("pair-title-${n}").textContent`,list=n=>`[...${pane(n)}.querySelectorAll(".drive-name")].map(e=>e.textContent)`,note=n=>`${pane(n)}.querySelector(".drive-pane__count").textContent`;
  const line=(n,name)=>`[...${pane(n)}.querySelectorAll(".drive-entry")].find(e=>e.querySelector(".drive-name").textContent===${JSON.stringify(name)})`,check=(n,name)=>line(n,name)+'.querySelector(".drive-check")',open=(n,name)=>line(n,name)+'.querySelector(".drive-open")';
  const active='[...document.querySelectorAll(".drive-pane")].findIndex(p=>p.querySelector(".drive-pane__dot").checkVisibility())',quiet='document.getElementById("file-panel").getAttribute("aria-busy")==="false"',said=what=>`${text("graph-status")}===${JSON.stringify(what)}`;
  const until=(what,expression)=>c.until(what,`(${expression})&&${quiet}`,`[${text("pair")},${text("graph-status")},${text("files-title")}].join(" | ")`);
  await screen(1440,900);await c.cdp("Page.navigate",{url:"http://127.0.0.1:"+server.address().port+"/explorer.html"});
  await c.until("the page",'document.readyState==="complete"&&document.getElementById("connect-form")?.checkVisibility()');
  await evaluate('document.getElementById("test-writes").checked=true;document.getElementById("access-token").value="fixture.test-token";document.getElementById("connect-form").requestSubmit()');
  await until("the dashboard first",'document.getElementById("dash").checkVisibility()&&!document.getElementById("go-home").disabled');await click("go-home");
  await until("my files",`${text("files-title")}==="My files"`);
  for(const name of ["House","Kitchen renovation"]){await press(`[...document.querySelectorAll("#entries .drive-open")].find(e=>e.querySelector(".drive-name").textContent===${JSON.stringify(name)})`);await until(name,`${text("files-title")}===${JSON.stringify(name)}`);}

  // Opened: the folder on the left, the top of the files on the right
  assert.equal(await evaluate(shown("pair")),false);await press('document.getElementById("pair-toggle")');
  await until("two sides",`${shown("pair")}&&${title(0)}==="Kitchen renovation"&&${title(1)}==="My files"&&${list(1)}.join()==="House,House papers"`);
  assert.equal(await evaluate(active),0);assert.equal(await evaluate(shown("entries")),false);assert.equal(await evaluate(shown("pair-copy")),false);assert.equal(await evaluate(text("pair-count")),"Choose what to copy or move to My files");
  assert.equal(await evaluate('document.getElementById("pair-toggle").getAttribute("aria-pressed")+document.activeElement.id'),"truepair-toggle");
  // Chosen on the left, then looked for the place on the right: the choice stays.
  await press(check(0,"Floor plan.pdf"));await press(check(0,"Oak and sage.jpg"));
  assert.equal(await evaluate(text("pair-count")),"2 chosen");await press(open(1,"House papers"));
  await until("the place",`${title(1)}==="House papers"&&${list(1)}.length===6`);
  assert.deepEqual(await evaluate(`[${active},${text("pair-copy-text")},${note(0)},${note(1)},${text("pair-note-text")}]`),[0,"Copy to House papers","2 of 7 chosen, 7.3 MB","6 items, 8.4 MB","House papers already has an older Floor plan.pdf. Yours is added as a new version. The older one is kept for 90 days."]);
  assert.equal(await evaluate(`[...document.querySelectorAll('#pair [aria-checked="true"]')].map(e=>e.getAttribute("aria-label")).join()`),"Choose Floor plan.pdf,Choose Oak and sage.jpg");
  assert.deepEqual(await evaluate(`(()=>{const e=document.documentElement,p=document.getElementById("pair").getBoundingClientRect();return [e.scrollWidth<=innerWidth,e.scrollHeight<=innerHeight,p.bottom<=innerHeight,[...document.querySelectorAll("#pair button")].filter(b=>b.checkVisibility()&&!b.closest(".drive-pane__way")).every(b=>{const q=b.getBoundingClientRect();return q.height>=44&&q.width>=44;})];})()`),[true,true,true,true]);
  await shot("pair-wide");
  await click("pair-copy");await until("copied",said("2 items copied to House papers. What “Floor plan.pdf” had there is kept as an earlier version."));
  assert.deepEqual(names("papers"),["Appliances","Contract.pdf","Floor plan.pdf","Oak and sage.jpg","Payments.xlsx","Permits","Sink corner.jpg"]);assert.equal(names("kitchen").length,7);assert.equal(versions.size,1);
  assert.deepEqual(await evaluate(`[${list(1)}.length,${active},${text("pair-count")}]`),[7,0,"Choose what to copy or move to House papers"]);

  // A choice on the other side makes that side the active one, and turns the direction.
  await press(check(0,"Budget.xlsx"));await press(check(1,"Contract.pdf"));
  assert.deepEqual(await evaluate(`[${active},${text("pair-count")},${text("pair-copy-text")},document.querySelectorAll('#pair [aria-checked="true"]').length,document.activeElement.getAttribute("aria-label")]`),[1,"1 chosen","Copy to Kitchen renovation",1,"Choose Contract.pdf"]);
  await click("pair-move");await until("moved",said("1 item moved to Kitchen renovation."));assert.ok(names("kitchen").includes("Contract.pdf"));assert.ok(!names("papers").includes("Contract.pdf"));
  // Shift takes everything in between; Escape lets go of it.
  await press(check(1,"Appliances"));await press(check(1,"Payments.xlsx"),"left",8);assert.equal(await evaluate(text("pair-count")),"5 chosen");
  assert.match(await evaluate(text("pair-note-text")),/^Kitchen renovation already has 2 of these files\. Yours are added as new versions\./);
  await key("Escape");assert.equal(await evaluate(text("pair-count")),"Choose what to copy or move to Kitchen renovation");
  // Moving onto a file: a new version there, and the item goes to the trash.
  changes.length=0;await press(check(1,"Oak and sage.jpg"));await click("pair-move");await until("moved onto it",said("1 item moved to Kitchen renovation. What “Oak and sage.jpg” had there is kept as an earlier version."));assert.deepEqual(changes,["COPY Oak and sage.jpg","DELETE Oak and sage.jpg"]);

  // Without a choice, opening a folder makes that side the active one. New and the search belong to it.
  await press(open(0,"Quotes"));await until("quotes",`${title(0)}==="Quotes"&&${active}===0&&${note(0)}==="This folder is empty"`);
  assert.equal(await evaluate('document.getElementById("folder-search").placeholder'),"Search in Quotes");
  await press(`${pane(0)}.querySelectorAll(".drive-pane__way button")[2]`);await until("up again",`${title(0)}==="Kitchen renovation"`);
  await evaluate('(()=>{const s=document.getElementById("folder-search");s.value="plan";s.dispatchEvent(new Event("input",{bubbles:true}));})()');assert.deepEqual(await evaluate(`[${list(0)}.join(),${note(0)}]`),["Floor plan.pdf","1 of 8 items"]);
  await evaluate('(()=>{const s=document.getElementById("folder-search");s.value="";s.dispatchEvent(new Event("input",{bubbles:true}));})()');
  // Back takes the last step back, one side at a time.
  await evaluate("history.back()");await until("back in quotes",`${title(0)}==="Quotes"&&${title(1)}==="House papers"`);await evaluate("history.back()");await until("back in the kitchen",`${title(0)}==="Kitchen renovation"&&${title(1)}==="House papers"`);
  // Both sides in one folder: nothing to copy, and it says why.
  await press(check(0,"Budget.xlsx"));await press(`${pane(1)}.querySelector(".drive-pane__way button")`);await until("the top",`${title(1)}==="My files"`);
  await press(open(1,"House"));await until("house",`${title(1)}==="House"`);await press(open(1,"Kitchen renovation"));await until("the same",`${title(1)}==="Kitchen renovation"&&${text("pair-note-text")}.startsWith("Both sides show the same folder")`);
  assert.equal(await evaluate('document.getElementById("pair-copy").disabled&&document.getElementById("pair-move").disabled'),true);await key("Escape");
  // The menu of a file, and its details in the same view
  await press(open(0,"Budget.xlsx"),"right");await c.until("the menu",'document.getElementById("item-menu").matches(":popover-open")');
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#item-menu [data-act]")].filter(b=>!b.hidden).map(b=>b.dataset.act).filter(a=>["move","select","rename","details","delete"].includes(a))'),["details","rename","delete"]);
  await evaluate('document.querySelector(\'#item-menu [data-act="details"]\').click()');await until("the details",`${shown("lens")}&&${text("lens-name")}==="Budget.xlsx"`);await delay(200);
  assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);await shot("pair-details");await click("lens-close");
  // A file opens from either side
  await press(check(0,"Paint list.docx"));await press(open(1,"Paint list.docx"));await c.until("the file",`document.getElementById("download-panel").open&&${text("download-name")}==="Paint list.docx"`);await click("download-clear");await delay(200);assert.equal(await evaluate(text("pair-count")),"1 chosen");await key("Escape");
  // Rename uses the known dialog.
  await press(check(0,"Paint list.docx"));await click("pair-rename");assert.equal(await evaluate('document.getElementById("rename-dialog").open&&document.getElementById("rename-name").value'),"Paint list.docx");await key("Escape");await delay(200);
  // Several at once: the new names are shown first, and a name that is taken stops it.
  await press(check(0,"Floor plan.pdf"));await press(check(0,"Oak and sage.jpg"));await press(check(0,"Paint list.docx"));assert.equal(await evaluate(text("pair-rename")),"Rename both");
  await click("pair-rename");await c.until("the dialog",`document.getElementById("rename-many").open&&document.activeElement.id==="rename-front"`);
  const type=(id,value)=>evaluate(`(()=>{const e=document.getElementById("${id}");e.value=${JSON.stringify(value)};e.dispatchEvent(new Event("input",{bubbles:true}));})()`),newNames='[...document.querySelectorAll("#rename-list li")].map(e=>[...e.querySelectorAll(".drive-newname__text > span")].map(s=>s.textContent).join(" < ")).join("|")',runs='[document.getElementById("rename-many-run").textContent,document.getElementById("rename-many-run").disabled]';
  assert.deepEqual(await evaluate(runs),["Rename 2 files",true]);await type("rename-front","Kitchen, ");
  assert.equal(await evaluate(newNames),"Kitchen, Floor plan.pdf < was Floor plan.pdf|Kitchen, Oak and sage.jpg < was Oak and sage.jpg");assert.deepEqual(await evaluate(runs),["Rename 2 files",false]);
  assert.equal(await evaluate('[...document.querySelectorAll("#rename-list mark")].map(e=>e.textContent).join("|")'),"Kitchen, |Kitchen, ");await shot("rename-many");
  await evaluate('document.querySelector(\'input[value="replace"]\').click()');assert.equal(await evaluate("document.activeElement.id"),"rename-find");await type("rename-find","oak and sage");await type("rename-replace","Contract");assert.deepEqual(await evaluate(runs),["Rename 1 file",false]);
  await type("rename-find","Floor plan");assert.match(await evaluate(newNames),/^Contract\.pdf < This name is already taken\.\|Oak and sage\.jpg < stays as it is$/);assert.equal((await evaluate(runs))[1],true);await shot("rename-taken");
  await evaluate('document.querySelector(\'input[value="number"]\').click()');await type("rename-base","Kitchen");await type("rename-first","9");assert.equal(await evaluate(newNames),"Kitchen 09.pdf < was Floor plan.pdf|Kitchen 10.jpg < was Oak and sage.jpg");
  changes.length=0;await click("rename-many-run");await until("renamed",`${said("2 items renamed.")}&&${list(0)}.includes("Kitchen 09.pdf")&&${list(0)}.includes("Kitchen 10.jpg")`);assert.deepEqual(changes,["MOVE Floor plan.pdf","MOVE Oak and sage.jpg"]);
  for(const [now,was] of [["Kitchen 09.pdf","Floor plan.pdf"],["Kitchen 10.jpg","Oak and sage.jpg"]]){const r=tree.get(S+"!kitchen").find(e=>e.name===now);r.name=was;}

  // What is different on both sides, with a folder in both and a file that only has another date
  const put=(id,...items)=>tree.set(S+"!"+id,items),old=tree.get(S+"!kitchen"),pick=name=>old.find(r=>r.name===name),alike={sum:"a".repeat(40)};
  put("before",...Array.from({length:14},(_,i)=>file("b"+i,"b"+i+".jpg",5,9)));put("permits",file("p1","p1.pdf",5,9),file("p2","p2.pdf",5,9),file("p3","p3.pdf",5,9));put("quotes",file("q1","Tiler.pdf",9,3));put("quotes3",file("q2","Tiler.pdf",9,3),file("q3","Painter.pdf",9,3));
  put("kitchen",folder("before","Before photos",23),folder("quotes","Quotes",1),file("budget","Budget.xlsx",41e3,13),pick("Floor plan.pdf"),pick("Oak and sage.jpg"),pick("Paint list.docx"),{...file("same","Colors.txt",900,8),...alike});
  put("papers",folder("permits","Permits",43),folder("quotes3","Quotes",2),file("budget2","Budget.xlsx",48e3,0,0,1),file("plan1","Floor plan.pdf",4e6,24),file("sink","Sink corner.jpg",26e5,16),{...file("same2","Colors.txt",900,3),...alike});
  await press(`${pane(1)}.querySelectorAll(".drive-pane__way button")[0]`);await until("the top",`${title(1)}==="My files"`);await press(open(1,"House papers"));await until("the place",`${title(1)}==="House papers"`);
  if(await evaluate(active)!==0){await press(check(0,"Budget.xlsx"));await key("Escape");}await evaluate('dispatchEvent(new Event("online"))');await until("read again",`${list(0)}.includes("Colors.txt")&&${active}===0`);
  const groups='[...document.querySelectorAll("#compare-groups section")].map(s=>s.querySelector("h3").textContent+": "+[...s.querySelectorAll(".drive-diff__name")].map(e=>e.textContent).join(", ")).join(" | ")',ticks='[...document.querySelectorAll(\'#compare-groups [aria-checked="true"]\')].map(e=>e.getAttribute("aria-label")).join("|")';
  await click("pair-compare");await until("the differences",`${shown("compare")}&&document.activeElement.id==="compare-count"`);
  assert.equal(await evaluate(groups),"Only in Kitchen renovation: Before photos, Oak and sage.jpg, Paint list.docx | In both, but different: Quotes, Budget.xlsx, Floor plan.pdf | Only in House papers: Permits, Sink corner.jpg");
  assert.deepEqual(await evaluate(`[${text("compare-count")},${text("compare-copy-text")},${text("compare-back-text")},${text("compare-same-text")},${shown("pair-copy")},${shown("pair-toggle")}]`),["8 differences","Copy 4 to House papers","Copy 1 to Kitchen renovation","1 item is the same on both sides",false,true]);
  assert.match(await evaluate(text("compare-note-text")),/^2 files get a new version\. What was there is kept for 90 days, and nothing is deleted\./);assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight"),true);await shot("compare-wide");
  await click("compare-show");assert.match(await evaluate(groups),/The same on both sides: Colors\.txt$/);await click("compare-show");
  // What was left out by hand stays so after a copy, and what was copied is the same then.
  await evaluate('document.querySelector(\'#compare [aria-label="Copy Paint list.docx to House papers"]\').click()');assert.equal(await evaluate(text("compare-copy-text")),"Copy 3 to House papers");
  changes.length=0;await click("compare-copy");await until("copied and compared again",`${said("3 items copied to House papers. What “Floor plan.pdf” had there is kept as an earlier version.")}&&${text("compare-count")}==="5 differences"`);assert.deepEqual(changes.sort(),["COPY Before photos","COPY Floor plan.pdf","COPY Oak and sage.jpg"]);
  assert.equal(await evaluate(ticks),"Copy Budget.xlsx to Kitchen renovation");assert.equal(await evaluate(shown("compare-copy")),false);
  await click("compare-back");await until("and the other way",said("1 item copied to Kitchen renovation. What “Budget.xlsx” had there is kept as an earlier version."));
  // A folder that is in both is opened on both sides.
  await evaluate('document.querySelector("#compare .drive-diff__in").click()');await until("inside",`${shown("compare")}&&${groups}==="Only in Quotes: Painter.pdf"&&${title(0)}==="Quotes"&&${title(1)}==="Quotes"`);
  await delay(300);await evaluate("history.back()");await until("Back ends the comparison",`!${shown("compare")}&&${title(0)}==="Quotes"&&${shown("pair-compare")}`);await delay(200);await evaluate("history.back()");await until("and then goes up",`${title(0)}==="Kitchen renovation"&&${title(1)}==="House papers"`);
  await click("pair-compare");await until("once more",shown("compare"));await c.scheme("dark");await shot("compare-dark");await c.scheme("");await screen(1100,700);await delay(200);assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);await shot("compare-narrow");await screen(1440,900);await delay(200);
  await key("Escape");await until("Escape ends it",`!${shown("compare")}&&document.activeElement.id==="pair-compare"&&document.getElementById("pair-tools").contains(document.getElementById("pair-toggle"))`);
  tree.set(S+"!kitchen",old);await evaluate('dispatchEvent(new Event("online"))');await until("as before",`${list(0)}.length===8`);
  await c.scheme("dark");await press(check(0,"Budget.xlsx"));await press(check(0,"Paint list.docx"));await press(`${pane(1)}.querySelectorAll(".drive-pane__way button")[0]`);await until("the top",`${title(1)}==="My files"`);await press(open(1,"House papers"));await until("the place again",`${title(1)}==="House papers"`);await shot("pair-dark");await c.scheme("");
  await screen(1100,700);await delay(300);assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true);await shot("pair-narrow");
  // Too narrow: one folder again, the one that was active
  await screen(1000,800);await c.until("one folder",`!${shown("pair")}&&${shown("entries")}&&${text("files-title")}==="Kitchen renovation"&&!${shown("pair-toggle")}`);
  assert.equal(await evaluate('document.getElementById("title-bar").contains(document.getElementById("lens-toggle"))&&document.querySelectorAll("#entries .drive-entry").length'),8);
  await screen(1440,900);await until("offered again",shown("pair-toggle"));await click("pair-toggle");await until("where it was",`${shown("pair")}&&${title(1)}==="House papers"`);
  await click("go-recent").catch(()=>{});await delay(300);await click("settings-open");await click("settings-go-trash");await delay(500);assert.equal(await evaluate(shown("pair")),false);
  await click("go-home");await until("my files",`${text("files-title")}==="My files"&&${shown("entries")}`);await click("pair-toggle");await until("open for the last time",`${shown("pair")}&&${list(1)}.length>0`);
  await click("disconnect");assert.deepEqual(await evaluate(`[${shown("pair")},${list(0)}.length,${list(1)}.length,${title(0)}]`),[false,0,0,""]);
  assert.deepEqual(errors,[]);
  console.log("Chromium two folders side by side: choosing, copying with a new version, moving, direction, Back, the same folder twice, menu, details, renaming several, comparing, dark, narrow and sign-out PASS");
}finally{await c?.stop();server.closeAllConnections();await new Promise(ok=>server.close(ok));}
