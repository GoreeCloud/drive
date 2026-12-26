// SPDX-License-Identifier: Apache-2.0
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadStaticHandler } from "../static-host.mjs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
const serveStatic = await loadStaticHandler();
const profile = await mkdtemp(join(tmpdir(),"drive-browser-"));
const resumeData=Buffer.alloc(1048579,97), resumeHash=createHash("sha256").update(resumeData).digest("hex");
const resumeRequests=[];
const folderWrites=[];
const folderPages=[];
let newFolder=false,denyProjects=false;
const starred=new Set(["storage$space!resume"]),starCalls=[];
const uploadRequests=[],uploadData=Buffer.alloc(1048579,98),uploadId="storage$space!uploaded";
let uploadOffset=0,uploadAttempted=false,uploaded=false,uploadInitiations=0;
const uploadCapability="/data/upload.fixture.signature";
const server = createServer(async (req,res)=>{
  try {
    if(req.method==="MKCOL"){
      if(req.headers.authorization!=="Bearer fixture.test-token"){res.writeHead(401);res.end();return;}
      if(decodeURIComponent(req.url)!=="/dav/spaces/storage$space/Test folder"){res.writeHead(404);res.end();return;}
      folderWrites.push(req.url);
      if(newFolder){res.writeHead(405);res.end();return;}
      newFolder=true;res.writeHead(201);res.end();return;
    }
    if(req.url===uploadCapability){
      if(req.headers.authorization||req.headers.cookie||req.headers["tus-resumable"]!=="1.0.0"){res.writeHead(403);res.end();return;}
      uploadRequests.push([req.method,req.headers["upload-offset"]||null]);
      if(req.method==="HEAD"){res.writeHead(uploaded?404:200,{"Tus-Resumable":"1.0.0","Upload-Offset":String(uploadOffset),"Upload-Length":String(uploadData.length)});res.end();return;}
      if(req.method==="PATCH"){
        const parts=[];for await(const part of req)parts.push(part);
        const data=Buffer.concat(parts),end=uploadOffset+data.length;
        if(uploaded||req.headers["upload-offset"]!==String(uploadOffset)||req.headers["content-type"]!=="application/offset+octet-stream"||end>uploadData.length||!data.equals(uploadData.subarray(uploadOffset,end))){res.writeHead(409);res.end();return;}
        if(uploadOffset===1048576&&!uploadAttempted){uploadAttempted=true;uploadOffset++;res.writeHead(503);res.end();return;}
        uploadOffset=end;uploaded=end===uploadData.length;
        res.writeHead(204,{"Tus-Resumable":"1.0.0","Upload-Offset":String(uploadOffset),"OC-FileId":uploadId});res.end();return;
      }
      res.writeHead(405);res.end();return;
    }
    if(req.method==="POST"&&decodeURIComponent(req.url)==="/graph/v1.0/drives/storage$space/items/storage$space/createUploadSession"){
      if(req.headers.authorization!=="Bearer fixture.test-token"||req.headers["if-none-match"]!=="*"){res.writeHead(403);res.end();return;}
      const parts=[];for await(const part of req)parts.push(part);
      const item=JSON.parse(Buffer.concat(parts)).item;
      if(item.name!=="Uploaded test.txt"||item.fileSize!==uploadData.length||item["@microsoft.graph.conflictBehavior"]!=="fail"||uploadInitiations++){res.writeHead(412);res.end();return;}
      res.writeHead(200,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify({uploadUrl:uploadCapability,protocol:"tus",uploadLength:uploadData.length}));return;
    }
    const star=/^\/graph\/v1\.0\/me\/drive\/(?:items\/([^/]+)\/follow|following\/([^/]+))$/.exec(decodeURIComponent(req.url));
    if(star&&req.headers.authorization==="Bearer fixture.test-token"&&req.method===(star[1]?"POST":"DELETE")){
      starCalls.push(req.method);star[1]?starred.add(star[1]):starred.delete(star[2]);res.writeHead(star[1]?201:204);res.end();return;
    }
    if (req.method !== "GET") throw Error("method");
    if (req.url.startsWith("/dav/spaces/")) {
      if(req.headers.authorization!=="Bearer fixture.test-token"){res.writeHead(401);res.end();return;}
      if(decodeURIComponent(req.url)==="/dav/spaces/"+uploadId&&uploaded){
        res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":String(uploadData.length),"OC-FileId":uploadId,"Cache-Control":"no-store","ETag":'"fixture-uploaded"'});res.end(uploadData);return;
      }
      if(decodeURIComponent(req.url)==="/dav/spaces/storage$space!resume"){
        const range=req.headers.range,version=req.headers["if-range"];
        const match=req.headers["if-match"];
        resumeRequests.push({range,version,match});
        const bounds=/^bytes=(\d+)-(\d+)$/.exec(range||"");
        if(!bounds){res.writeHead(400);res.end();return;}
        const start=Number(bounds[1]),end=Number(bounds[2]);
        if(start===1048576&&resumeRequests.length===2){res.writeHead(503);res.end();return;}
        if(start<0||end>=resumeData.length||start>end||start>0&&(version!=='"fixture-v1"'||match!=='"fixture-v1"')){res.writeHead(412);res.end();return;}
        res.writeHead(206,{"Content-Type":"application/octet-stream","Content-Length":String(end-start+1),"Content-Range":"bytes "+start+"-"+end+"/"+resumeData.length,"OC-FileId":"storage$space!resume","ETag":'"fixture-v1"',"Cache-Control":"no-store"});
        res.end(resumeData.subarray(start,end+1));return;
      }
      if(decodeURIComponent(req.url)!=="/dav/spaces/storage$space!file"){res.writeHead(404);res.end();return;}
      res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":"3","OC-FileId":"storage$space!file","Cache-Control":"no-store"});
      res.end("abc");return;
    }
    if (req.url.startsWith("/graph/")) {
      const requestURL=new URL(req.url,"http://localhost");
      const path=requestURL.pathname;
      const send=(code,value)=>{res.writeHead(code,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(value));};
      if(req.headers.authorization!=="Bearer fixture.test-token") {send(401,{error:"test only"});return;}
      if(path==="/graph/v1.0/me/drives"){send(200,{value:[{id:"storage$space",name:"Fixture space",root:{id:"storage$space"}}]});return;}
      if(decodeURIComponent(path)==="/graph/v1.0/drives/storage$space/items/storage$space/children"){
        // Small synthetic pages exercise the real browser continuation path.
        const records=[{id:"storage$space!file",name:"<img src=x>",file:{},size:3},{id:"storage$space!folder",name:"Projects",folder:{}},...(newFolder?[{id:"storage$space!new",name:"Test folder",folder:{}}]:[]),{id:"storage$space!resume",name:"Resume fixture",file:{},size:resumeData.length},...(uploaded?[{id:uploadId,name:"Uploaded test.txt",file:{},size:uploadData.length}]:[])];
        for(const r of records)if(starred.has(r.id))r["@libre.graph.me.following"]=true;
        const digest=createHash("sha256").update(JSON.stringify(records)).digest("hex");
        const next="?gc-page-size=200&gc-page-token=2."+digest;
        folderPages.push(requestURL.search);
        if(requestURL.search==="?gc-page-size=200"){send(200,{value:records.slice(0,2),"@odata.nextLink":next});return;}
        if(requestURL.search===next){send(200,{value:records.slice(2)});return;}
        send(409,{});return;
      }
      if(decodeURIComponent(path)==="/graph/v1.0/drives/storage$space/items/storage$space!new/children"&&newFolder){
        send(200,{value:[]});return;
      }
      if(decodeURIComponent(path)==="/graph/v1.0/drives/storage$space/items/storage$space!folder/children"){
        if(denyProjects){send(403,{});return;}
        send(200,{value:[{id:"storage$space!archive",name:"Archive",folder:{}}]});return;
      }
      if(decodeURIComponent(path)==="/graph/v1.0/drives/storage$space/items/storage$space!archive/children"){
        send(200,{value:[{id:"storage$space!nestedreport",name:"Nested report.txt",file:{},size:3}]});return;
      }
      send(404,{});return;
    }
    serveStatic(req,res);
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
});
let browser, socket;
try {
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  const base="http://127.0.0.1:"+server.address().port;
  browser=spawn(process.env.GC_CHROME_BIN||"google-chrome",["--headless=new","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-proxy-server","--no-first-run","--no-default-browser-check","--disable-extensions","--remote-debugging-address=127.0.0.1","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
  let launchError; browser.on("error",err=>{launchError=err;});
  let pages;
  for(let i=0;i<150;i++){
    if(launchError)throw launchError;
    if(browser.exitCode!==null)throw Error("Chrome exited before test");
    try {
      const port=Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]);
      pages=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
      if(pages.length)break;
    } catch {}
    await delay(100);
  }
  assert.ok(pages?.length,"DevTools unavailable");
  socket=new WebSocket(pages.find(p=>p.type==="page").webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{socket.addEventListener("open",ok,{once:true});socket.addEventListener("error",fail,{once:true});});
  let id=0;
  const pending=new Map();
  socket.addEventListener("message",event=>{
    const m=JSON.parse(event.data);const p=pending.get(m.id);
    if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}
  });
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{
    const n=++id;
    const timer=setTimeout(()=>{pending.delete(n);reject(Error(method+" timeout"));},30000);
    pending.set(n,{resolve,reject,timer});socket.send(JSON.stringify({id:n,method,params}));
  });
  await cdp("Page.enable");
  await cdp("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await cdp("Page.navigate",{url:base+"/index.html"});
  const evaluate=async expression=>{
    const r=await cdp("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
    return r.result.value;
  };
  let ready=false;
  for(let i=0;i<100;i++){
    ready=await evaluate('document.readyState==="complete" && !!document.querySelector("#verify-form")');
    if(ready)break;
    await delay(100);
  }
  assert.ok(ready,"App did not load");
  const result=await evaluate(String.raw`(async()=>{
    const $=id=>document.getElementById(id);
    const input=$("file"), expected=$("expected"), abc="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    const wait=async()=>{for(let i=0;i<100;i++){if(!$("run").disabled)return;await new Promise(r=>setTimeout(r,30));}throw Error("check timeout");};
    const setFile=()=>{const data=new DataTransfer();data.items.add(new File(["abc"],"fixture.txt"));input.files=data.files;input.dispatchEvent(new Event("change"));};
    setFile();$("run").click();await wait();
    const calculated=$("digest").textContent===abc && !$("result").hidden;
    expected.value=abc;expected.dispatchEvent(new Event("input"));$("run").click();await wait();
    const verified=$("status").dataset.kind==="positive";
    expected.value="0".repeat(64);expected.dispatchEvent(new Event("input"));$("run").click();await wait();
    const mismatch=$("status").dataset.kind==="negative";
    $("clear").click();
    return {calculated,verified,mismatch,cleared:$("result").hidden&&input.files.length===0&&$("digest").textContent==="",noOverflow:document.documentElement.scrollWidth<=innerWidth,secure:isSecureContext,styled:getComputedStyle($("run")).minBlockSize!=="auto"};
  })()`);
  assert.deepEqual(result,{calculated:true,verified:true,mismatch:true,cleared:true,noOverflow:true,secure:true,styled:true});
  console.log("Chromium mobile-width smoke: digest, verified, mismatch, clear, layout, secure context and shared styling PASS");
  await cdp("Page.navigate",{url:base+"/explorer.html"});
  let explorerReady=false;
  for(let i=0;i<100;i++){
    explorerReady=await evaluate('document.readyState==="complete" && !!document.querySelector("#connect-form")');
    if(explorerReady)break;
    await delay(100);
  }
  assert.ok(explorerReady,"Explorer did not load");
  const connected=await evaluate(String.raw`(async()=>{
    const $=id=>document.getElementById(id);
    const wait=async(predicate)=>{for(let i=0;i<150;i++){if(predicate())return;await new Promise(r=>setTimeout(r,30));}throw Error("Explorer state timeout");};
    const names=()=>[...$("entries").querySelectorAll(".drive-name")].map(e=>e.textContent);
    const openItem=name=>[...$("entries").querySelectorAll("button.drive-open")].find(b=>b.querySelector(".drive-name").textContent===name).click();
    const act=(name,action)=>{[...$("entries").querySelectorAll(".drive-manage")].find(b=>b.getAttribute("aria-label")==="Actions for "+name).click();
      $("item-menu").querySelector('[data-act="'+action+'"]').click();};
    const colorOf=name=>[...$("entries").children].find(e=>e.querySelector(".drive-name").textContent===name)?.dataset.folderColor;
    const paint=(name,color)=>{act(name,"color");const all=$("color-choices").children.length;$("color-choices").querySelector('[data-folder-color="'+color+'"]').click();return all;};
    const connect=token=>{$("access-token").value=token;$("connect-form").requestSubmit();};
    connect("wrong.test-token");
    await wait(()=>$("graph-status").textContent.includes("expired"));
    const rejected=!$("connect-panel").hidden&&$("access-token").value==="";
    connect("fixture.test-token");
    await wait(()=>$("entries").textContent.includes("Fixture space"));
    const memoryOnly=$("access-token").value===""&&localStorage.length===0&&sessionStorage.length===0;
    $("entries").querySelector("button").click();
    await wait(()=>$("entries").textContent.includes("Projects"));
    const safeName=$("entries").textContent.includes("<img src=x>")&&!$("entries").querySelector("img");
    const paletteOK=paint("Projects","purple")===17&&!$("color-dialog").open;
    const colorApplied=colorOf("Projects")==="purple"&&document.activeElement.getAttribute("aria-label")==="Actions for Projects";

    $("entries").querySelector("button").click();
    await wait(()=>$("files-title").textContent==="Projects"&&$("entries").textContent.includes("Archive")&&!$("back").disabled);
    $("back").click();
    await wait(()=>$("entries").textContent.includes("Projects"));
    const colorRetained=colorOf("Projects")==="purple";
    const search=$("folder-search"), type=$("folder-type"), sort=$("folder-sort"), filter=$("folder-favorites");
    search.value="color:purple";search.dispatchEvent(new Event("input"));
    const colorSearchOK=$("folder-count").textContent==="1 of 3 items"&&$("entries").textContent.includes("Projects");
    paint("Projects","blue");
    const colorRefreshOK=$("folder-count").textContent==="0 of 3 items"&&document.activeElement===search;
    search.value="color:blue";search.dispatchEvent(new Event("input"));
    const colorUpdatedOK=$("folder-count").textContent==="1 of 3 items";

    search.value="resume";search.dispatchEvent(new Event("input"));
    const searchOK=$("folder-count").textContent==="1 of 3 items"&&$("entries").textContent.includes("Resume fixture")&&!$("entries").textContent.includes("Projects");
    search.value='"resume fixture" -projects';search.dispatchEvent(new Event("input"));
    const advancedSearchOK=$("folder-count").textContent==="1 of 3 items"&&$("entries").textContent.includes("Resume fixture");

    search.value="minbytes:1048579 maxbytes:1048579";search.dispatchEvent(new Event("input"));
    const sizeRangeOK=$("folder-count").textContent==="1 of 3 items"&&$("entries").textContent.includes("Resume fixture");
    
    search.value="no fixture matches";search.dispatchEvent(new Event("input"));
    const emptyOK=!$("folder-empty").hidden&&$("folder-empty-text").textContent==="Nothing here matches"&&!$("clear-filters").hidden&&$("entries").children.length===0;
    $("clear-filters").click();
    const summaryOK=$("folder-count").textContent==="1 folder, 2 files (1 MB)";
    const resetOK=search.value===""&&$("folder-empty").hidden&&$("clear-filters").hidden&&document.activeElement===search;
    search.value="";search.dispatchEvent(new Event("input"));
    type.value="folders";type.dispatchEvent(new Event("change"));
    const typeOK=$("folder-count").textContent==="1 of 3 items"&&$("entries").textContent.includes("Projects");
    type.value="empty";type.dispatchEvent(new Event("change"));
    const emptySizeOK=$("entries").children.length===0&&$("folder-empty-text").textContent==="Nothing here matches";
    type.value="unknown-size";type.dispatchEvent(new Event("change"));
    const unknownSizeOK=$("entries").children.length===0&&$("folder-empty-text").textContent==="Nothing here matches";
    type.value="all";type.dispatchEvent(new Event("change"));
    const starShown=$("entries").querySelectorAll(".drive-star").length===1&&!$("favorites-pill").hidden;
    filter.checked=true;filter.dispatchEvent(new Event("change"));
    const favoritesOK=starShown&&$("folder-count").textContent==="1 of 3 items"&&$("entries").textContent.includes("Resume fixture")&&$("entries").querySelector(".drive-star").getAttribute("aria-label")==="Remove star: Resume fixture";
    filter.checked=false;filter.dispatchEvent(new Event("change"));
    sort.value="size";sort.dispatchEvent(new Event("change"));
    const sorted=names();
    const sortOK=sorted.join("|")==="Projects|Resume fixture|<img src=x>";
    sort.value="smallest";sort.dispatchEvent(new Event("change"));
    const smallestOK=names().join("|")==="Projects|<img src=x>|Resume fixture";
    sort.value="name";sort.dispatchEvent(new Event("change"));
    search.value="nested report";search.dispatchEvent(new Event("input"));
    const offered=!$("subtree-run").hidden&&$("subtree-label").textContent.includes("nested report");
    $("subtree-form").requestSubmit();
    await wait(()=>$("subtree-status").textContent.includes("match in")&&!$("subtree-clear").disabled);
    const subtreeOK=offered&&$("subtree-status").textContent.startsWith("1 match in ")&&
      $("subtree-results").textContent.includes("Nested report.txt")&&
      $("subtree-results").textContent.includes("Fixture space / Projects / Archive");
    $("subtree-results").querySelector("button").click();
    await wait(()=>$("files-title").textContent==="Archive"&&!$("back").disabled);
    const jumpOK=$("entries").textContent.includes("Nested report.txt")&&$("subtree-results").children.length===0;
    const crumbs=()=>$("folder-crumbs");
    const pathOK=!$("folder-path").hidden&&[...crumbs().querySelectorAll("li")].map(li=>li.textContent).join("|")==="Fixture space|Projects|Archive"&&crumbs().querySelectorAll("[aria-current=location]").length===1&&crumbs().querySelector("[aria-current=location]").textContent==="Archive";
    const oldCrumb=crumbs().querySelector("button");
    [...crumbs().querySelectorAll("button")].find(button=>button.textContent==="Fixture space").click();
    await wait(()=>$("files-title").textContent==="Fixture space"&&!$("spaces").disabled&&$("entries").textContent.includes("Projects"));
    oldCrumb.click();
    const ancestorOK=$("back").disabled&&crumbs().querySelector("[aria-current=location]").textContent==="Fixture space"&&document.activeElement===$("files-title")&&$("entries").textContent.includes("Resume fixture");
    openItem("Projects");
    await wait(()=>$("entries").textContent.includes("Archive")&&!$("spaces").disabled);
    openItem("Archive");
    await wait(()=>$("entries").textContent.includes("Nested report.txt")&&!$("spaces").disabled);
    $("back").click();
    await wait(()=>$("files-title").textContent==="Projects"&&!$("back").disabled);
    $("back").click();
    await wait(()=>$("files-title").textContent==="Fixture space"&&$("back").disabled&&!$("spaces").disabled&&$("entries").textContent.includes("Resume fixture"));
    openItem("<img src=x>");
    const checkClosed=!$("download-check").open&&document.activeElement===$("download-plain");
    let savedName=null;
    $("download-save").addEventListener("click",event=>{savedName=event.target.download;event.preventDefault();},{once:true});
    $("download-plain").click();
    await wait(()=>$("graph-status").textContent==="Downloaded 3 bytes.");
    const plainOK=checkClosed&&savedName==="_img src=x_"&&!$("download-result").hidden&&$("download-digest").textContent==="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    const digest="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    $("download-hash").value="0".repeat(64);
    $("download-form").requestSubmit();
    await wait(()=>$("graph-status").textContent.includes("Fingerprint mismatch"));
    const mismatch=$("download-save").hidden&&!$("download-save").hasAttribute("href");
    $("download-hash").value=digest;
    $("download-form").requestSubmit();
    await wait(()=>$("graph-status").textContent.includes("Ready to save"));
    const verified=!$("download-save").hidden&&$("download-save").href.startsWith("blob:")&&$("download-save").download==="_img src=x_";
    $("preview-open").click();
    await wait(()=>!$("preview-panel").hidden);
    const previewOK=$("preview-text").textContent==="abc"&&$("preview-text").children.length===0;

    openItem("Resume fixture");
    $("download-hash").value="RESUME_DIGEST";
    $("download-resume").click();
    await wait(()=>$("download-resume").textContent==="Retry / resume"&&!$("download-resume").disabled);
    const interrupted=$("download-save").hidden&&!$("download-save").hasAttribute("href");
    $("download-resume").click();
    await wait(()=>$("graph-status").textContent.includes("Ready to save"));
    const resumed=!$("download-save").hidden&&$("download-save").href.startsWith("blob:");
    $("disconnect").click();
    const downloadCleared=$("preview-panel").hidden&&$("preview-text").textContent===""&&!$("download-panel").open&&$("download-save").hidden&&!$("download-save").hasAttribute("href")&&$("download-hash").value==="";
    const cleared=$("entries").textContent===""&&!$("connect-panel").hidden&&$("file-panel").hidden&&$("folder-count").textContent===""&&$("folder-empty").hidden&&$("clear-filters").hidden;
    const defaultOff=!$("test-writes").checked&&$("new-button").hidden&&$("upload-panel").hidden;
    $("test-writes").checked=true;connect("fixture.test-token");
    await wait(()=>$("entries").textContent.includes("Fixture space")&&!$("spaces").disabled);
    $("entries").querySelector("button").click();
    await wait(()=>!$("new-button").hidden&&!$("create-folder").disabled);
    $("new-folder-name").value="Test folder";
    $("folder-create-form").requestSubmit();
    await wait(()=>$("graph-status").textContent.includes("Folder created: Test folder")&&!$("create-folder").disabled);
    const created=$("entries").textContent.includes("Test folder");
    act("Projects","star");
    await wait(()=>$("graph-status").textContent==="Starred: Projects"&&!$("spaces").disabled);
    const starSet=$("entries").querySelectorAll(".drive-star").length===2&&document.activeElement.getAttribute("aria-label")==="Actions for Projects";
    [...$("entries").querySelectorAll(".drive-star")].find(b=>b.getAttribute("aria-label")==="Remove star: Resume fixture").click();
    await wait(()=>$("graph-status").textContent==="Star removed: Resume fixture"&&!$("spaces").disabled);
    const starsOK=starSet&&$("entries").querySelectorAll(".drive-star").length===1;
    $("new-folder-name").value="Test folder";
    $("folder-create-form").requestSubmit();
    await wait(()=>$("graph-status").textContent.includes("already listed"));
    const collision=$("entries").textContent.includes("Test folder")&&$("folder-dialog").open&&$("folder-error").textContent.includes("already listed");
    $("folder-dialog").close();
    const uploadDefaultGate=!$("new-button").disabled;
    const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(1048579).fill(98)],"Uploaded test.txt"));
    $("upload-file").files=dt.files;
    $("upload-file").dispatchEvent(new Event("change"));
    await wait(()=>$("upload-status").textContent.includes("Trying again"));
    const uploadPaused=$("spaces").disabled&&$("new-button").disabled&&$("graph-status").textContent.includes("Connection lost")&&[...$("folder-crumbs").querySelectorAll("button")].every(button=>button.disabled);
    $("spaces").click();
    const uploadNavigationLocked=$("files-title").textContent==="Fixture space"&&$("upload-resume").hidden;
    await wait(()=>$("graph-status").textContent.includes("Uploaded and verified: Uploaded test.txt")&&!$("new-button").disabled);
    const uploadVerified=$("entries").textContent.includes("Uploaded test.txt")&&$("upload-file").files.length===0&&$("upload-resume").hidden&&localStorage.length===0&&sessionStorage.length===0;
    openItem("Test folder");
    await wait(()=>$("files-title").textContent==="Test folder"&&!$("back").disabled);
    const actualEmpty=$("folder-count").textContent===""&&!$("folder-empty").hidden&&$("folder-empty-text").textContent==="This folder is empty"&&$("clear-filters").hidden;
    $("disconnect").click();
    const writeCleared=!$("test-writes").checked&&$("new-button").hidden&&$("folder-path").hidden&&$("folder-crumbs").children.length===0;
    return {rejected,plainOK,memoryOnly,safeName,paletteOK,colorApplied,colorRetained,colorSearchOK,colorRefreshOK,colorUpdatedOK,searchOK,advancedSearchOK,sizeRangeOK,summaryOK,emptyOK,resetOK,typeOK,emptySizeOK,unknownSizeOK,favoritesOK,sortOK,smallestOK,subtreeOK,jumpOK,pathOK,ancestorOK,mismatch,verified,previewOK,interrupted,resumed,downloadCleared,cleared,defaultOff,created,collision,uploadDefaultGate,uploadPaused,uploadNavigationLocked,uploadVerified,actualEmpty,writeCleared,starsOK,layout:document.documentElement.scrollWidth<=innerWidth};
  })()`.replace("RESUME_DIGEST",resumeHash));
  assert.deepEqual(connected,{rejected:true,plainOK:true,memoryOnly:true,safeName:true,paletteOK:true,colorApplied:true,colorRetained:true,colorSearchOK:true,colorRefreshOK:true,colorUpdatedOK:true,searchOK:true,advancedSearchOK:true,sizeRangeOK:true,summaryOK:true,emptyOK:true,resetOK:true,typeOK:true,emptySizeOK:true,unknownSizeOK:true,favoritesOK:true,sortOK:true,smallestOK:true,subtreeOK:true,jumpOK:true,pathOK:true,ancestorOK:true,mismatch:true,verified:true,previewOK:true,interrupted:true,resumed:true,downloadCleared:true,cleared:true,defaultOff:true,created:true,collision:true,uploadDefaultGate:true,uploadPaused:true,uploadNavigationLocked:true,uploadVerified:true,actualEmpty:true,writeCleared:true,starsOK:true,layout:true});
  denyProjects=true;
  const failedPath=await evaluate(String.raw`(async()=>{
    const $=id=>document.getElementById(id);
    const wait=async predicate=>{for(let i=0;i<150;i++){if(predicate())return;await new Promise(r=>setTimeout(r,30));}throw Error("Denied navigation state timeout");};
    $("access-token").value="fixture.test-token";$("connect-form").requestSubmit();
    await wait(()=>$("entries").textContent.includes("Fixture space")&&!$("spaces").disabled);
    $("entries").querySelector("button").click();
    await wait(()=>$("entries").textContent.includes("Projects")&&!$("spaces").disabled);
    [...$("entries").querySelectorAll("button.drive-open")].find(b=>b.querySelector(".drive-name").textContent==="Projects").click();
    await wait(()=>$("graph-status").dataset.kind==="negative"&&!$("spaces").disabled);
    const refused=$("files-title").textContent==="Projects"&&$("folder-crumbs").querySelector("[aria-current=location]").textContent==="Projects"&&$("entries").children.length===0&&$("folder-count").textContent===""&&$("folder-search").disabled&&$("upload-panel").hidden&&$("new-button").hidden;
    [...$("folder-crumbs").querySelectorAll("button")].find(b=>b.textContent==="Fixture space").click();
    await wait(()=>$("entries").textContent.includes("Projects")&&!$("spaces").disabled);
    const recovered=$("files-title").textContent==="Fixture space"&&document.activeElement===$("files-title")&&$("folder-count").textContent!=="";
    $("spaces").click();
    await wait(()=>$("entries").textContent.includes("Fixture space")&&!$("spaces").disabled);
    const rediscovered=$("folder-path").hidden&&$("folder-crumbs").children.length===0&&$("files-title").textContent==="Spaces";
    $("disconnect").click();
    return {refused,recovered,rediscovered};
  })()`);
  assert.deepEqual(failedPath,{refused:true,recovered:true,rediscovered:true});
  console.log("Chromium breadcrumb navigation: direct ancestor, stale control, upload lock, denied listing, recovery, space discovery and teardown PASS");
  assert.deepEqual(starCalls,["POST","DELETE"]);assert.deepEqual([...starred],["storage$space!folder"]);
  assert.equal(uploadInitiations,1);
  assert.deepEqual(uploadRequests,[["HEAD",null],["PATCH","0"],["PATCH","1048576"],["HEAD",null],["PATCH","1048577"]]);
  console.log("Chromium synthetic upload: exclusive POST, interrupted PATCH, offset recovery, and independent readback PASS");
  assert.deepEqual(folderWrites,["/dav/spaces/storage%24space/Test%20folder"]);
  assert.ok(folderPages.length>=12&&folderPages.length%2===0,"expected complete paginated root enumerations");
  for(let i=0;i<folderPages.length;i+=2){
    assert.equal(folderPages[i],"?gc-page-size=200");
    assert.match(folderPages[i+1],/^\?gc-page-size=200&gc-page-token=2\.[0-9a-f]{64}$/);
  }
  console.log("Chromium completed "+folderPages.length/2+" synthetic multi-page root listings, including search and creation readback.");
  assert.deepEqual(resumeRequests,[{range:"bytes=0-1048575",version:undefined,match:undefined},{range:"bytes=1048576-1048578",version:'"fixture-v1"',match:'"fixture-v1"'},{range:"bytes=1048576-1048578",version:'"fixture-v1"',match:'"fixture-v1"'}]);
  console.log("Chromium synthetic Graph explorer: rejected token, discovery, nested navigation, safe names, local organization, nested search and containing-folder jump, memory-only session, verified download, interrupted range resume, opt-in folder creation, collision refusal and disconnect PASS");

  // Exercise the actual upload progress element with a disposable visual state,
  // after the ordinary transfer and disconnect assertions have all passed.
  await cdp("Emulation.setEmulatedMedia",{features:[{name:"forced-colors",value:"active"}]});
  const progressStyle=await evaluate(String.raw`(()=>{
    const p=document.getElementById("upload-progress");
    document.getElementById("file-panel").hidden=false;
    document.getElementById("upload-panel").hidden=false;
    p.hidden=false;p.max=10;p.value=4;
    const style=getComputedStyle(p);
    return {forced:matchMedia("(forced-colors: active)").matches,
      native:p instanceof HTMLProgressElement, label:p.getAttribute("aria-label"),
      position:p.position,visible:p.getBoundingClientRect().width>0,
      adjustment:style.forcedColorAdjust,border:style.borderTopWidth,
      appearance:style.appearance};
  })()`);
  assert.deepEqual(progressStyle,{forced:true,native:true,label:"Upload progress",position:0.4,visible:true,adjustment:"none",border:"1px",appearance:"none"});
  await cdp("Emulation.setEmulatedMedia",{features:[]});
  console.log("Chromium forced-colors upload progress: native semantics and shared visible track PASS");

  // On a phone the page must stay still, so that the browser cannot push the bar at the bottom.
  const scrolling=String.raw`(()=>{
    const root=document.documentElement,frame=document.getElementById("file-panel"),bar=document.querySelector(".drive-side");
    document.getElementById("upload-panel").hidden=true;
    document.getElementById("entries").replaceChildren(...Array.from({length:60},(_,k)=>{const p=document.createElement("p");p.textContent="Row "+k;return p;}));
    const place=()=>Math.round(bar.getBoundingClientRect().bottom);
    const before=place();frame.scrollTop=1e6;scrollTo(0,1e6);
    const last=document.getElementById("entries").lastElementChild.getBoundingClientRect();
    const seen={page:root.scrollHeight>root.clientHeight,frame:frame.scrollTop>0,bar:place()-before,atBottom:place()===innerHeight,lastRowClear:last.bottom<=bar.getBoundingClientRect().top,overscroll:getComputedStyle(frame).overscrollBehaviorY,sideways:frame.scrollWidth>frame.clientWidth};
    frame.scrollTop=0;scrollTo(0,0);return seen;
  })()`;
  assert.deepEqual(await evaluate(scrolling),{page:false,frame:true,bar:0,atBottom:true,lastRowClear:true,overscroll:"none",sideways:false});
  await cdp("Emulation.setDeviceMetricsOverride",{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  const wide=await evaluate(scrolling);
  assert.deepEqual([wide.page,wide.frame],[true,false]);
  console.log("Chromium phone layout: the page stays still, the frame scrolls, the bar keeps its place, and wide screens scroll the page PASS");

} finally {
  socket?.close();
  if(browser && browser.exitCode===null) {browser.kill("SIGTERM");for(let i=0;i<20&&browser.exitCode===null;i++)await delay(100);if(browser.exitCode===null)browser.kill("SIGKILL");}
  await new Promise(ok=>server.close(ok));
  await rm(profile,{recursive:true,force:true,maxRetries:20,retryDelay:250});
}
