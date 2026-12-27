// SPDX-License-Identifier: Apache-2.0
// The dashboard, the order and the filter in the search bar, the look of folders and the
// trash in a real browser, against a small server with made-up files.
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import {loadStaticHandler} from "../static-host.mjs";
import {startChromium} from "./chromium.mjs";
const S="storage$mine",serveStatic=await loadStaticHandler(),when=h=>new Date(Date.now()-h*36e5).toISOString();
const photo=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNYsGDBggULGBYsWLBgAQAyzgbZ5l8JrwAAAABJRU5ErkJggg==","base64");
const D=(id,name,h,size)=>({id:S+"!"+id,name,folder:{},lastModifiedDateTime:when(h),size}),F=(id,name,h,size,more={})=>({id:S+"!"+id,name,file:{},size,lastModifiedDateTime:when(h),eTag:'"'+id+'"',...more});
const tree=new Map([[S,[D("car","Car",400,31e7),D("fam","Family",5,124e8),D("gar","Garden",600,11e8),D("hou","House",2,48e8),D("rec","Recipes",90,64e7),D("sch","School",26,22e8),D("tri","Trips",70,156e8),F("sho","Shopping list.gmd",3,1100),F("ins","Insurance 2027.pdf",120,86e4),F("bud","Family budget.xlsx",30,74e3,{"@libre.graph.me.following":true}),F("new","New Year card.png",31,54e5)]],
 [S+"!hou",[D("kit","Kitchen renovation",2,9e8),F("pla","Floor plan.pdf",1,42e5),F("oak","Oak and sage.jpg",200,31e5)]]]);
const where=id=>[...tree].find(([,l])=>l.some(r=>r.id===id))?.[0],item=id=>[...tree.values()].flat().find(r=>r.id===id);
const looks=new Map([["car","slate car"],["fam","pink heart"],["gar","green leaf"],["hou","green home"],["rec","red food"],["sch","blue school"],["tri","violet plane"]].map(([k,v])=>[S+"!"+k,v]));
let refuse=false,own=null;let pins=["hou","fam","sch","tri","rec","gar"].map(k=>S+"!"+k).join(" ");
const trash=[["k1","Tile samples",true,3,"House/Kitchen renovation"],["k2","Blurry.jpg",false,80,"Trips"],["k3","Letter draft.docx",false,170,""],["k4","Budget old.xlsx",false,600,"House"]];
const parent=r=>{const p=where(r.id);return {driveId:S,id:p,path:p===S?"/":"/"+item(p).name};};
const calls=[];
const server=createServer((req,res)=>{
  const url=new URL(req.url,"http://localhost"),path=decodeURIComponent(url.pathname),send=(c,v)=>{res.writeHead(c,{"Content-Type":"application/json"});res.end(JSON.stringify(v));},xml=t=>{res.writeHead(207,{"Content-Type":"application/xml"});res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:s="http://sabredav.org/ns">'+t+"</d:multistatus>");};
  if(path==="/settings.json"){send(200,{versionDays:90});return;}
  if(!/^\/(graph|dav)\//.test(path)){serveStatic(req,res);return;}
  if(path.endsWith("/photo/$value")){
    if(req.method==="GET"){own?res.writeHead(200,{"Content-Type":"image/jpeg"}):res.writeHead(404);res.end(own??"");return;}
    const parts=[];req.on("data",d=>parts.push(d)).on("end",()=>{if(refuse){res.writeHead(500);res.end();return;}own=req.method==="PUT"?Buffer.concat(parts):null;res.writeHead(200);res.end();});return;
  }
  let body="";req.on("data",d=>body+=d).on("end",()=>{
    calls.push([req.method,path,body]);
    if(path==="/graph/v1.0/me/drives"){send(200,{value:[{id:S,name:"Alex",driveType:"personal",root:{id:S},quota:{used:38e9,total:1e11}}]});return;}
    if(path.endsWith("/children")){const id=path.split("/").at(-2);send(200,{value:tree.get(id)??[]});return;}
    if(req.method==="GET"&&/\/items\/[^/]+$/.test(path)){const id=path.split("/").at(-1),r=item(id);if(id===S){send(200,{id:S,name:"Alex",root:{},folder:{},eTag:"r",parentReference:{id:S}});return;}r?send(200,{...r,eTag:r.eTag??'"f"',parentReference:parent(r)}):send(404,{});return;}
    if(path==="/graph/v1beta1/search/query"){const q=JSON.parse(body).requests[0].query.queryString,all=[...tree.values()].flat(),hit=(q==="is:favorite"?all.filter(r=>r["@libre.graph.me.following"]):q==="type:file"?all.filter(r=>r.file):all.filter(r=>r.name.toLowerCase().includes("a"))).sort((a,b)=>b.lastModifiedDateTime.localeCompare(a.lastModifiedDateTime));send(200,{value:[{hitsContainers:[{hits:hit.map(r=>({resource:{...r,parentReference:parent(r)}}))}]}]});return;}
    if(path.endsWith("/sharedByMe")){send(200,{value:[]});return;}
    if(path.endsWith("/sharedWithMe")||path.endsWith("/permissions")||path.endsWith("programs")){send(200,{value:[]});return;}
    if(req.method==="GET"&&url.searchParams.has("preview")){res.writeHead(200,{"Content-Type":"image/png"});res.end(photo);return;}
    if(req.method==="GET"&&path.startsWith("/dav/spaces/")){const r=item(path.split("/").at(-1));res.writeHead(200,{"Content-Type":"application/octet-stream","OC-FileId":r.id});res.end(Buffer.alloc(r.size,97));return;}
    if(path.includes("/trash-bin/")){
      if(req.method==="PROPFIND"){xml('<d:response><d:href>/dav/spaces/trash-bin/'+S+'/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'+trash.map(([k,n,dir,h,p])=>'<d:response><d:href>/dav/spaces/trash-bin/'+S+"/"+k+(dir?"/":"")+'</d:href><d:propstat><d:prop><oc:trashbin-original-filename>'+n+'</oc:trashbin-original-filename><oc:trashbin-original-location>'+(p?p+"/":"")+n+'</oc:trashbin-original-location><oc:trashbin-delete-timestamp>'+Math.round(Date.now()/1000-h*3600)+'</oc:trashbin-delete-timestamp><d:getcontentlength>'+(dir?0:41000)+'</d:getcontentlength><d:resourcetype>'+(dir?"<d:collection/>":"")+'</d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>').join(""));return;}
      const at=trash.findIndex(t=>path.split("/")[5]===t[0]);if(at>=0)trash.splice(at,1);res.writeHead(req.method==="DELETE"?204:201);res.end();return;
    }
    if(req.method==="PROPPATCH"&&refuse){res.writeHead(403);res.end();return;}
    if(req.method==="PROPPATCH"){const id=path.split("/").at(-1),v=/<g:(look|pins)>([^<]*)</.exec(body);if(body.includes("g:pins"))pins=v?.[2]??"";else if(v)looks.set(id,v[2]);else looks.delete(id);xml("<d:response><d:href>/x</d:href></d:response>");return;}
    if(req.method==="PROPFIND"&&body.includes("g:look")){const id=path.split("/").at(-1);xml((req.headers.depth==="1"?[{id},...(tree.get(id)??[])]:[{id}]).map(r=>'<d:response><d:href>/x</d:href><d:propstat><d:prop><oc:fileid>'+r.id+"</oc:fileid>"+(looks.has(r.id)?'<look xmlns="http://goreecloud.com/ns/drive">'+looks.get(r.id)+"</look>":"")+"</d:prop></d:propstat></d:response>").join(""));return;}
    if(req.method==="PROPFIND"&&body.includes("g:pins")){xml('<d:response><d:href>/x</d:href><d:propstat><d:prop>'+(pins?'<pins xmlns="http://goreecloud.com/ns/drive">'+pins+"</pins>":"")+"</d:prop></d:propstat></d:response>");return;}
    if(req.method==="PROPFIND"){xml("");return;}
    send(404,{});
  });
});
let c;
try{
  await new Promise((ok,no)=>{server.once("error",no);server.listen(0,"127.0.0.1",ok);});c=await startChromium("dash");
  const {evaluate,click,screen,shot,press,key,errors}=c,text=id=>`document.getElementById("${id}").textContent`,shown=id=>`document.getElementById("${id}").checkVisibility()`,quiet='document.getElementById("file-panel").getAttribute("aria-busy")==="false"';
  const until=(what,expression)=>c.until(what,`(${expression})&&${quiet}`,`[${text("graph-status")},${text("files-title")},document.activeElement.outerHTML.slice(0,120)].join(" | ")`),names='[...document.querySelectorAll("#entries .drive-name")].map(e=>e.textContent)',all=(q,part="strong")=>`[...document.querySelectorAll("${q}")].map(e=>e.querySelector("${part}").textContent)`;
  const sees=(what,expression,wanted)=>evaluate(expression).then(v=>assert.deepEqual(v,wanted,what)),menu=async(name,act)=>{await evaluate(`[...document.querySelectorAll("#entries .drive-manage")].find(b=>b.getAttribute("aria-label")===${JSON.stringify("Actions for "+name)}).click()`);await press(`document.querySelector('#item-menu [data-act="${act}"]')`);await delay(200);};
  // Everything can be hit with a finger, and nothing leaves the page
  const fits=root=>`(()=>{const p=document.querySelector("${root}");return [document.documentElement.scrollWidth<=innerWidth,[...p.querySelectorAll("button,select,label")].filter(b=>b.checkVisibility()&&!b.classList.contains("drive-hidden")&&(()=>{const q=b.getBoundingClientRect();return q.height<43.5||q.width<43.5||q.left<-1||q.right>innerWidth+1&&!b.closest(".drive-cards");})()).map(b=>b.outerHTML.slice(0,100))];})()`;
  await screen(1440,900);await c.cdp("Page.navigate",{url:"http://127.0.0.1:"+server.address().port+"/explorer.html"});await c.until("the page",'document.readyState==="complete"&&document.getElementById("connect-form")?.checkVisibility()');
  await evaluate('document.getElementById("test-writes").checked=true;document.getElementById("access-token").value="fixture.test-token";document.getElementById("connect-form").requestSubmit()');

  // The dashboard comes first, in the bar and on the page
  await until("the dashboard",`${shown("dash")}&&document.querySelectorAll(".drive-card").length===3`);
  await sees("the bar",'[...document.querySelectorAll(".drive-side > button")].filter(b=>b.checkVisibility()).map(b=>b.textContent.trim()+(b.getAttribute("aria-current")??""))',["Dashboardpage","My files","Recent","Starred","Shared","Settings"]);
  await sees("cards",all(".drive-card"),["Floor plan.pdf","Shopping list.gmd","Family budget.xlsx"]);await sees("pins",all(".drive-pin"),["House","Family","School","Trips","Recipes","Garden"]);await sees("lately",all(".drive-lately"),["New Year card.png","Insurance 2027.pdf","Oak and sage.jpg"]);
  await sees("looks of pins",'[...document.querySelectorAll(".drive-pin .drive-icon")].map(e=>[e.dataset.look,!!e.querySelector(".drive-symbol-sign")].join()).slice(0,2)',["green,true","pink,true"]);await sees("fits",fits("#file-panel"),[true,[]]);
  await sees("search",'[document.getElementById("folder-search").placeholder,document.getElementById("files-title").textContent]',["Search in Drive","Dashboard"]);await shot("dash");await c.scheme("dark");await shot("dash-dark");await c.scheme("");
  // A folder from here has its way, and Back leads here
  await press('document.querySelector(".drive-pin")');await until("the pinned folder",`${text("files-title")}==="House"&&(${names}).join()==="Kitchen renovation,Floor plan.pdf,Oak and sage.jpg"`);await sees("its way",'[...document.querySelectorAll("#folder-crumbs li")].map(e=>e.textContent)',["My files","House"]);
  await evaluate("history.back()");await until("Back",shown("dash"));await delay(200);
  // What was opened comes first next time
  await press('[...document.querySelectorAll(".drive-lately")].at(-1)');await until("a file",'document.getElementById("download-panel").open');await click("download-clear");await delay(300);await click("go-dash");await until("again",`(${all(".drive-card")})[0]==="Oak and sage.jpg"`);await sees("why",'document.querySelector(".drive-card .drive-quiet").textContent.startsWith("Opened today, ")',true);
  // Choosing the pinned folders
  await press('document.querySelector("[data-part=pins] .drive-dash__more")');await until("the choice",'document.querySelectorAll("#pins-list label").length===7&&!document.getElementById("pins-save").disabled');await sees("pinned first",'[...document.querySelectorAll("#pins-list label")].map(l=>l.textContent+(l.querySelector("input").checked?"+":"")).join()',"House+,Family+,School+,Trips+,Recipes+,Garden+,Car");await sees("fits",fits("#pins-dialog"),[true,[]]);await shot("pins");
  refuse=true;await click("pins-save");await until("refused",`${text("pins-problem")}==="This could not be saved."&&document.getElementById("pins-dialog").open`);refuse=false;
  await evaluate('for(const l of document.querySelectorAll("#pins-list label"))if(["School","Car"].includes(l.textContent))l.click()');await click("pins-save");await until("saved",`!document.getElementById("pins-dialog").open&&(${all(".drive-pin")}).join()==="House,Family,Trips,Recipes,Garden,Car"`);assert.equal(pins.split(" ").length,6);await delay(300);

  // My files: no title, the order and the filter in the search bar
  await click("go-home");await until("my files",`(${names}).length===11`);await sees("no title",'document.getElementById("files-title").getBoundingClientRect().width<=1',true);await sees("the count",text("folder-count"),"7 folders, 4 files (6.3 MB)");
  const way=value=>`document.querySelector('#sort-ways input[value="${value}"]')`,first=n=>`(${names}).slice(0,${n}).join()`;
  await press('document.getElementById("sort-open")');await until("the order",'document.getElementById("sort-menu").matches(":popover-open")');await delay(150);await sees("the ways",'[...document.querySelectorAll("#sort-ways label")].filter(l=>l.checkVisibility()).map(l=>l.children[2].textContent)',["Name","Last changed","Last opened","Size","Kind","Folder color","Shared with most people"]);await sees("inside the page",'(()=>{const q=document.getElementById("sort-menu").getBoundingClientRect();return q.left>=0&&q.right<=innerWidth&&q.bottom<=innerHeight;})()',true);await shot("order");
  await press(way("changed"));await sees("newest first",first(3),"House,Family,School");await sees("its name",text("sort-now"),"Last changed");await evaluate('document.getElementById("sort-turn").click()');await sees("the other way",first(2),"Garden,Car");
  await press(way("color"));await sees("by color",first(7),"School,Trips,Family,Recipes,Garden,House,Car");await evaluate('document.getElementById("sort-folders").click()');await press(way("size"));await sees("without folders first",first(1),"New Year card.png");await evaluate('document.getElementById("sort-folders").click()');
  await evaluate('document.querySelector("#sort-groups input[value=kind]").click()');await sees("groups",'[...document.querySelectorAll(".drive-group")].map(e=>e.textContent)',["Folders","Documents","Pictures"]);await evaluate('document.querySelector("#sort-groups input[value=off]").click()');
  await evaluate('document.getElementById("sort-only").click()');await key("Escape");await until("closed",'!document.getElementById("sort-menu").matches(":popover-open")&&document.activeElement.id==="sort-open"');await delay(200);
  await menu("House","open");await until("House",`${text("files-title")}==="House"`);await sees("shared order",text("sort-now"),"Size");await press('document.getElementById("sort-open")');await delay(150);await press(way("name"));await key("Escape");await delay(200);
  await click("go-home");await until("its own order",`${text("sort-now")}==="Size"&&(${names}).length===11`);await evaluate('document.getElementById("sort-only").click()');await sees("again as everywhere",text("sort-now"),"Name");
  await press('document.getElementById("filter-open")');await until("the filter",'document.getElementById("filter-menu").matches(":popover-open")');await delay(150);await press('document.querySelector("#filter-kinds input[value=images]")');await sees("pictures",names,["New Year card.png"]);await shot("filter");await key("Escape");await delay(200);await sees("it shows",`[document.getElementById("filter-open").hasAttribute("data-on"),${text("folder-count")},${shown("clear-filters")}]`,[true,"1 of 11 items",true]);await click("clear-filters");await sees("everything",names+".length",11);
  await evaluate('document.getElementById("folder-search").value="color:pink";document.getElementById("folder-search").dispatchEvent(new Event("input"))');await sees("by color",names,["Family"]);await click("clear-filters");

  // The look of a folder is kept on the server
  await menu("Car","color");await until("the look",'document.getElementById("look-dialog").open');await sees("as it is",'[document.querySelector("#look-colors input:checked").value,document.querySelector("#look-signs input:checked").value,document.querySelectorAll("#look-colors input").length,document.querySelectorAll("#look-signs input").length]',["slate","car",9,24]);await sees("fits",fits("#look-dialog"),[true,[]]);await shot("look");
  await press('document.querySelector("#look-colors input[value=gold]")');await press('document.querySelector("#look-signs input[value=star]")');await sees("shown at once",'document.querySelector("#look-art .drive-icon").dataset.look',"gold");refuse=true;await click("look-save");await until("refused",`${text("graph-status")}==="This could not be saved."`);refuse=false;assert.equal(looks.get(S+"!car"),"slate car");await delay(200);
  await menu("Car","color");await press('document.querySelector("#look-colors input[value=gold]")');await click("look-save");await until("saved",`${text("graph-status")}==="Saved: the look of Car"`);assert.equal(looks.get(S+"!car"),"gold car");await sees("in the list",'document.querySelector("#entries .drive-icon").dataset.look',"gold");await delay(200);
  await menu("Car","color");await click("look-plain");await until("plain",`!document.querySelector("#entries .drive-icon").dataset.look`);assert.equal(looks.has(S+"!car"),false);await delay(200);
  await menu("Car","pin");await until("off the dashboard",`${text("graph-status")}==="Off your dashboard: Car"`);assert.equal(pins.includes("!car"),false);await delay(200);

  // The trash is a page of the settings
  const at='document.getElementById("settings").dataset.page',bin='[...document.querySelectorAll("#trash-entries .drive-name")].map(e=>e.textContent)',inBin=label=>`document.querySelector('#trash-entries [aria-label="${label}"]')`;
  await click("settings-open");await click("settings-go-trash");await until("the trash",`${at}==="trash"&&(${bin}).join()==="Tile samples,Blurry.jpg,Letter draft.docx,Budget old.xlsx"`);await sees("fits",fits("#settings"),[true,[]]);await sees("how much",text("trash-count"),"4 items, 123 KB");await shot("trash");
  await press(inBin("Bring back Letter draft.docx"));await until("back",`${text("graph-status")}==="Restored: Letter draft.docx"&&(${bin}).length===3`);
  await press(inBin("Delete forever: Blurry.jpg"));await until("the question",`document.getElementById("trash-confirm").open&&${text("trash-question")}==="Delete “Blurry.jpg” forever?"`);await click("trash-keep");await delay(300);assert.equal(trash.length,3);await press(inBin("Delete forever: Blurry.jpg"));await click("trash-purge");await until("gone",`${text("graph-status")}==="Deleted forever: Blurry.jpg"&&(${bin}).length===2`);
  await press('document.querySelector("#settings-tools button")');await until("choosing",'document.querySelectorAll("#trash-entries [role=checkbox]").length===2');await press('document.querySelector("#trash-entries [role=checkbox]")');await sees("one",'[document.querySelector(".drive-bin__bar p").textContent,document.querySelector("#trash-entries [aria-checked=true] .drive-name").textContent]',["1 selected","Tile samples"]);await shot("trash-several");await key("Escape");await until("not any more",'!document.querySelector(".drive-bin__bar")');
  await click("trash-all");await sees("all",text("trash-question"),"Delete all 2 items listed here forever?");await click("trash-purge");await until("empty",`document.querySelector(".drive-bin .drive-empty")!==null&&${text("graph-status")}==="2 items deleted forever."`);assert.equal(trash.length,0);await delay(200);
  // The folder behind can be used again right away
  await click("settings-open");await until("the files",`!${shown("settings")}&&(${names}).length===11`);await until("ready",'!document.getElementById("new-button").hidden');await menu("Family","rename");await until("a change is possible",'document.getElementById("rename-dialog").open');await key("Escape");await delay(300);

  // A photo of one's own, cut to fit in the browser
  const pickPhoto='(async()=>{const c=document.createElement("canvas");c.width=300;c.height=200;const x=c.getContext("2d");x.fillStyle="#c00";x.fillRect(0,0,150,200);x.fillStyle="#00c";x.fillRect(150,0,150,200);const b=await new Promise(r=>c.toBlob(r,"image/png")),d=new DataTransfer(),i=document.querySelector("#settings-body input[type=file]");d.items.add(new File([b],"me.png",{type:"image/png"}));i.files=d.files;i.dispatchEvent(new Event("change"));})()',chosen='document.querySelector(".drive-faces2__card[aria-checked=true]")?.dataset.value',cutting='document.getElementById("photo-dialog").open';
  await click("settings-open");await click("settings-go-profile");await until("the profile",`${at}==="profile"&&${chosen}==="letters"`);await sees("fits",fits("#settings"),[true,[]]);
  await evaluate(pickPhoto);await until("cutting",cutting);await delay(300);const middle='(()=>{const d=document.getElementById("photo-canvas").getContext("2d").getImageData(250,256,1,1).data;return d[0]>150?"left":"right";})()';await sees("the middle",middle,"left");await press('document.getElementById("photo-title")');await evaluate('document.getElementById("photo-canvas").focus()');for(let i=0;i<4;i++)await key("ArrowRight");await sees("moved",middle,"right");await sees("fits",fits("#photo-dialog"),[true,[]]);await shot("photo-cut");
  await press('document.querySelector("#photo-form [type=submit]")');await until("it is there",`!${cutting}&&${chosen}==="own"&&document.querySelector("#account img")!==null`);assert.ok(own.length>1000&&own[0]===0xff&&own[1]===0xd8);await shot("profile");await delay(300);
  await evaluate(pickPhoto);await until("again",cutting);await key("Escape");await until("nothing changed",`!${cutting}&&${chosen}==="own"`);await delay(300);refuse=true;await press('document.querySelector("[data-value=letters]")');await until("refused",`${text("graph-status")}==="The photo could not be removed."&&${chosen}==="own"`);refuse=false;
  await press('document.querySelector("[data-value=letters]")');await until("letters again",`${chosen}==="letters"&&document.querySelector("#account img")===null`);assert.equal(own,null);await click("settings-open");await until("the files",`!${shown("settings")}&&(${names}).length===11`);await delay(200);

  // On a phone
  await screen(390,844,true,2);await click("go-dash");await until("the dashboard",shown("dash"));await delay(200);await sees("fits",fits("#file-panel"),[true,[]]);await shot("dash-phone");await click("go-home");await until("my files",`(${names}).length===11`);await sees("the list starts under the search bar",'document.querySelector(".drive-entry").getBoundingClientRect().top<110',true);await shot("files-phone");
  await press('document.getElementById("sort-open")');await delay(300);await sees("from below",'(()=>{const q=document.getElementById("sort-menu").getBoundingClientRect();return [q.left,q.width,q.bottom,q.top>0];})()',[0,390,844,true]);await sees("fits",fits("#sort-menu"),[true,[]]);await shot("order-phone");await click("sort-view");await sees("tiles",'document.getElementById("entries").dataset.view',"grid");await delay(200);
  await press('document.getElementById("sort-open")');await delay(200);await evaluate("history.back()");await until("Back closes it",`!document.getElementById("sort-menu").matches(":popover-open")&&${text("files-title")}==="My files"`);await delay(300);
  trash.push(["k9","Old.txt",false,2,""],["k8","Older.txt",false,3,"Trips"]);await click("account");await click("account-settings");await click("settings-go-trash");await until("the trash on a phone",`(${bin}).length===2`);await sees("fits",fits("#settings"),[true,[]]);await shot("trash-phone");
  await evaluate('document.getElementById("disconnect").click()');await c.until("signed out",`!${shown("file-panel")}&&document.querySelectorAll(".drive-card,.drive-pin,#trash-entries").length===0&&localStorage.getItem("drive-opened")===null`);
  assert.deepEqual(errors,[]);
  console.log("Chromium dashboard: first in the bar, last files, pinned folders, order, groups, filter, looks kept on the server, trash in the settings, a photo cut to fit, refusals, Back, phone, dark and sign-out PASS");
}finally{await c?.stop();server.closeAllConnections();await new Promise(ok=>server.close(ok));}
