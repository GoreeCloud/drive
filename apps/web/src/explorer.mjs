// SPDX-License-Identifier: Apache-2.0
import {applyTheme} from "./gc-ui/foundation.js";
import {createGraphClient} from "./graph.mjs";
import {organize,favoriteKey,toggleFavorite} from "./organize.mjs";
import {plainTextPreview,MAX_PREVIEW_BYTES} from "./preview.mjs";
import {isLocalWriteOrigin} from "./workspace.mjs";
applyTheme(document.documentElement,{mode:"auto",accent:"neutral"});
const $=id=>document.getElementById(id);
$("test-writes-label").hidden=!isLocalWriteOrigin(location.origin);
let client=null, generation=0, stack=[], space=null, busy=false;
let selectedFile=null, downloadUrl=null, transferController=null, verifiedBlob=null;
function clearPreview(){verifiedBlob=null;$("preview-open").hidden=true;$("preview-panel").hidden=true;$("preview-text").textContent="";}
let inventory=[], renderEntry=null;
let searchController=null;
function clearSubtree(){
  searchController?.abort();searchController=null;
  $("subtree-query").value="";$("subtree-status").textContent="";
  $("subtree-results").replaceChildren();
}
function subtreeControls(){
  $("subtree-panel").hidden=!space||!stack.length||!renderEntry;
  for(const id of ["subtree-query","subtree-run","subtree-clear"])$(id).disabled=busy;
  $("subtree-cancel").hidden=!searchController;
  $("subtree-cancel").disabled=!searchController;
  $("subtree-results").querySelectorAll("button").forEach(b=>b.disabled=busy);
}

function workspaceControls(){const folder=stack.at(-1);$("refresh-folder").hidden=!folder;$("refresh-folder").disabled=busy;$("workspace-panel").hidden=!folder||!client?.canCreateFolder(space?.id,folder.id);$("new-folder-name").disabled=busy;$("create-folder").disabled=busy;}
const favorites=new Set();
function resetFilters(){ $("folder-search").value="";$("folder-type").value="all";$("folder-sort").value="name";$("folder-favorites").checked=false; }
function repaint(){
  $("entries").replaceChildren();
  const visible=organize(inventory,{query:$("folder-search").value,type:$("folder-type").value,sort:$("folder-sort").value,onlyFavorites:$("folder-favorites").checked,favorites,space:space?.id||""});
  for(const record of visible)renderEntry?.(record);
  $("folder-count").textContent=visible.length+" of "+inventory.length+" items";
  controls();
}
const status=(text,kind="info")=>{ $("graph-status").textContent=text; $("graph-status").dataset.kind=kind; };
function clearDownload() {
  clearPreview();
  transferController?.abort(); transferController=null; client?.clearContinuity();
  $("download-pause").hidden=true; $("download-resume").textContent="Resume-capable transfer";
  if(downloadUrl)URL.revokeObjectURL(downloadUrl);
  downloadUrl=null; selectedFile=null;
  $("download-name").textContent=""; $("download-hash").value="";
  $("download-save").hidden=true; $("download-save").removeAttribute("href"); $("download-save").removeAttribute("download");
  $("download-panel").hidden=true;
}
function reset(message="Disconnected.") {
  clearDownload();clearSubtree();favorites.clear();inventory=[];renderEntry=null;resetFilters();$("folder-count").textContent="";
  generation++; client?.close(); client=null; stack=[];space=null;busy=false;
  $("entries").replaceChildren(); $("files-title").textContent="Spaces";
  $("file-panel").hidden=true; $("connect-panel").hidden=false;
  $("access-token").value=""; $("test-writes").checked=false;$("new-folder-name").value="";workspaceControls();subtreeControls();status(message);
}
function controls() {
  workspaceControls();subtreeControls();
  $("spaces").disabled=busy; $("back").disabled=busy||stack.length<2;
  $("file-panel").setAttribute("aria-busy",String(busy));
  $("entries").querySelectorAll("button").forEach(b=>b.disabled=busy);
  for(const id of ["download-hash","download-verify","download-clear","download-resume"])$(id).disabled=busy;
  $("download-pause").disabled=!transferController;
  for(const id of ["folder-search","folder-type","folder-sort","folder-favorites"])$(id).disabled=busy;
}
async function load(title,fn,render) {
  if(!client || busy) return;
  const current=++generation, active=client;
  clearDownload();clearSubtree();inventory=[];renderEntry=null;resetFilters();$("new-folder-name").value="";$("folder-count").textContent="";
  busy=true; $("entries").replaceChildren(); controls();status("Loading…");
  try {
    const records=await fn(active);
    if(current!==generation||client!==active)return;
    $("files-title").textContent=title;render(records);
    status(records.length?records.length+" entries":"No entries.");
    $("files-title").focus();return true;
  } catch(error) {
    if(current!==generation||client!==active)return;
    if(error.code==="session"){reset("Session expired or closed. Connect again.");return;}
    status(error.message||"Unable to load entries.","negative");
  } finally {
    if(current===generation&&client===active){busy=false;controls();}
  }
}
function row(record,detail,action) {
  const name=record.name;
  const line=document.createElement("div");line.className="drive-entry";
  const title=document.createElement(action?"button":"span");
  title.textContent=name;title.dir="auto";
  if(action){title.type="button";title.className="gc-button gc-button--quiet drive-entry-button";title.addEventListener("click",action);}
  const meta=document.createElement("span");meta.className="gc-field__hint";meta.textContent=detail;
  line.append(title,meta);
  const key=favoriteKey(space?.id||"",record);
  const star=document.createElement("button");star.type="button";star.className="gc-button gc-button--quiet drive-star";
  const starred=favorites.has(key);star.textContent=starred?"★":"☆";star.setAttribute("aria-pressed",String(starred));
  star.setAttribute("aria-label",(starred?"Remove favorite: ":"Add favorite: ")+name);
  star.addEventListener("click",()=>{
    if(busy)return;
    if(!toggleFavorite(favorites,key)){status("Session favorite limit reached.","negative");return;}
    repaint();
    const replacement=[...$("entries").querySelectorAll(".drive-star")].find(b=>b.dataset.favoriteKey===key);
    (replacement||$("folder-favorites")).focus();
  });
  star.dataset.favoriteKey=key;
  line.append(star);$("entries").append(line);
}
function showSpaces() {
  if(busy)return;
  space=null;stack=[];
  load("Spaces",c=>c.listSpaces(),records=>{
    inventory=records.map(r=>({...r,kind:"space"}));
    renderEntry=record=>row(record,"Space",()=>{space=record;stack=[{id:record.root,name:record.name}];showFolder();});repaint();
  });
}
function showFolder() {
  if(!space||!stack.length||busy)return;
  const selected=space,folder=stack.at(-1);
  return load(folder.name,c=>c.listChildren(selected.id,folder.id),records=>{
    inventory=records;
    renderEntry=record=>{
      const traversable=record.kind==="folder"&&!stack.some(s=>s.id===record.id)&&stack.length<64;
      row(record,record.kind==="file"?(record.size===null?"File":record.size.toLocaleString()+" bytes"):record.kind==="folder"?"Folder":"Unsupported item",
        traversable?()=>{stack.push({id:record.id,name:record.name});showFolder();}:
        client.canDownload(selected.id,record.id)?()=>selectDownload(record):null);
    };repaint();
  });
}
$("connect-form").addEventListener("submit",event=>{
  event.preventDefault();
  const input=$("access-token");
  try { client=createGraphClient({origin:location.origin,token:input.value,developmentWrites:$("test-writes").checked}); }
  catch(error){status(error.message,"negative");return;}
  finally{input.value="";}
  $("connect-panel").hidden=true;$("file-panel").hidden=false;showSpaces();
});
$("spaces").addEventListener("click",showSpaces);
$("back").addEventListener("click",()=>{if(!busy&&stack.length>1){stack.pop();showFolder();}});
$("disconnect").addEventListener("click",()=>reset());
addEventListener("pagehide",()=>reset());

function selectDownload(record) {
  if(busy || !space || !client?.canDownload(space.id,record.id))return;
  clearDownload();
  selectedFile={spaceId:space.id,record};
  $("download-name").textContent=record.name;
  $("download-panel").hidden=false;
  $("download-resume").hidden=record.size===0;
  $("download-hash").focus();
  status("Enter an independently trusted fingerprint.");
}
function safeDownloadName(name) {
  // Local filename only; never trust server Content-Disposition.
  const clean=name.replace(/[<>:"/\\|?*]/g,"_").replace(/[. ]+$/g,"").slice(0,180);
  return "drive-"+(clean||"file");
}
$("download-clear").addEventListener("click",()=>{if(!busy)clearDownload();});
$("download-hash").addEventListener("input",()=>{
  clearPreview();
  client?.clearContinuity(); $("download-resume").textContent="Resume-capable transfer";
  if(downloadUrl)URL.revokeObjectURL(downloadUrl);
  downloadUrl=null;$("download-save").hidden=true;$("download-save").removeAttribute("href");
});
async function performDownload(resumable=false){
  if(busy||!client||!selectedFile)return;
  const active=client, selection=selectedFile, current=++generation, expected=$("download-hash").value;
  clearPreview();
  if(downloadUrl)URL.revokeObjectURL(downloadUrl);
  downloadUrl=null;$("download-save").hidden=true;$("download-save").removeAttribute("href");
  transferController=resumable?new AbortController():null;
  $("download-pause").hidden=!resumable;
  busy=true;controls();status("Downloading and verifying…");
  try {
    const result=resumable
      ?await active.resumeVerified(selection.spaceId,selection.record.id,expected,transferController.signal,progress=>{
        if(current===generation&&client===active)status("Drive Continuity: "+progress.received.toLocaleString()+" / "+progress.total.toLocaleString()+" bytes");
      })
      :await active.downloadVerified(selection.spaceId,selection.record.id,expected);
    if(current!==generation||client!==active||selectedFile!==selection)return;
    downloadUrl=URL.createObjectURL(result.blob);
    verifiedBlob=result.blob;$("preview-open").hidden=result.blob.size>MAX_PREVIEW_BYTES;
    const save=$("download-save");
    save.href=downloadUrl;save.download=safeDownloadName(selection.record.name);save.hidden=false;
    $("download-resume").textContent="Resume-capable transfer";
    status("Verified "+result.bytes.toLocaleString()+" bytes. Ready to save.","positive");
  } catch(error) {
    if(current!==generation||client!==active)return;
    if(error.code==="session"){reset("Session expired or closed. Connect again.");return;}
    if(resumable&&error.code==="network")$("download-resume").textContent="Retry / resume";
    else $("download-resume").textContent="Resume-capable transfer";
    status(error.message||"Download failed.","negative");
  } finally {
    if(current===generation&&client===active){transferController=null;$("download-pause").hidden=true;busy=false;controls();}
  }
}
$("download-form").addEventListener("submit",event=>{event.preventDefault();performDownload();});
$("download-resume").addEventListener("click",()=>{if($("download-form").reportValidity())performDownload(true);});
$("download-pause").addEventListener("click",()=>transferController?.abort());

for(const id of ["folder-search","folder-type","folder-sort","folder-favorites"])$(id).addEventListener(id==="folder-search"?"input":"change",()=>{if(!busy)repaint();});

$("preview-open").addEventListener("click",async()=>{
  const blob=verifiedBlob, current=generation;
  if(!blob||busy)return;
  try{
    const text=await plainTextPreview(blob);
    if(verifiedBlob!==blob||generation!==current)return;
    $("preview-text").textContent=text;$("preview-panel").hidden=false;$("preview-text").focus();
  }catch{
    if(verifiedBlob===blob&&generation===current)status("Verified file cannot be previewed as plain UTF-8 text.","negative");
  }
});

$("refresh-folder").addEventListener("click",showFolder);
$("folder-create-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const folder=stack.at(-1);
  if(busy||!folder||!client?.canCreateFolder(space?.id,folder.id))return;
  const active=client,current=++generation,name=$("new-folder-name").value;
  clearDownload();clearSubtree();busy=true;controls();status("Creating test folder…");
  let outcome=null;
  try{
    const created=await active.createFolder(space.id,folder.id,name);
    if(current!==generation||client!==active)return;
    outcome="Folder created and verified in refreshed listing: "+created.name;
  }catch(error){
    if(current!==generation||client!==active)return;
    if(error.code==="session"){reset("Session expired or closed. Connect again.");return;}
    status(error.message||"Folder creation not confirmed.","negative");
  }finally{
    if(current===generation&&client===active){busy=false;controls();}
  }
  if(current===generation&&client===active&&outcome!==null){
    const refreshed=await showFolder();
    if(refreshed&&client===active&&space&&stack.at(-1)?.id===folder.id)status(outcome,"positive");
  }
});


$("subtree-clear").addEventListener("click",()=>{if(!busy)clearSubtree();});
$("subtree-cancel").addEventListener("click",()=>searchController?.abort());
$("subtree-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const folder=stack.at(-1),active=client,selected=space;
  if(busy||!active||!selected||!folder||!renderEntry)return;
  const query=$("subtree-query").value,current=++generation;
  clearDownload();$("subtree-results").replaceChildren();
  const controller=new AbortController();searchController=controller;
  $("subtree-status").textContent="Searching…";busy=true;controls();
  try{
    const report=await active.searchSubtree(selected.id,folder.id,query,controller.signal);
    if(current!==generation||client!==active)return;
    for(const result of report.results){
      const row=document.createElement("div");row.className="drive-entry";
      const title=document.createElement("span");title.textContent=result.record.name;title.dir="auto";
      const path=document.createElement("span");path.className="gc-field__hint";
      path.textContent=[folder.name,...result.path.map(step=>step.name)].join(" / ");path.dir="auto";
      const open=document.createElement("button");open.type="button";
      open.className="gc-button gc-button--quiet";open.textContent="Open containing folder";
      open.setAttribute("aria-label","Open containing folder for "+result.record.name);
      open.addEventListener("click",()=>{
        if(busy||client!==active||space!==selected||stack.at(-1)?.id!==folder.id)return;
        if(stack.length+result.path.length>64){
          $("subtree-status").textContent="Folder depth limit reached.";return;
        }
        stack.push(...result.path);showFolder();
      });
      row.append(title,path,open);$("subtree-results").append(row);
    }
    $("subtree-status").textContent=report.results.length+(report.results.length===1?" match · ":" matches · ")+report.folders+
      " folders · "+report.inspected+" items"+(report.limited?" · Limit reached; results are partial.":" · Search complete.");
  }catch(error){
    if(current!==generation||client!==active)return;
    if(error.code==="session"){reset("Session expired or closed. Connect again.");return;}
    $("subtree-results").replaceChildren();
    $("subtree-status").textContent=controller.signal.aborted?"Search cancelled.":error.message||"Search failed.";
  }finally{
    if(current===generation&&client===active){searchController=null;busy=false;controls();}
  }
});
