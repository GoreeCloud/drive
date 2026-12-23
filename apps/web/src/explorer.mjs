// SPDX-License-Identifier: Apache-2.0
import {applyTheme} from "./gc-ui/foundation.js";
import {createGraphClient} from "./graph.mjs";
import {organize,favoriteKey,toggleFavorite,summarizeListing,FOLDER_COLORS,setFolderColor,folderColor} from "./organize.mjs";
import {plainTextPreview,MAX_PREVIEW_BYTES} from "./preview.mjs";
import {isLocalWriteOrigin} from "./workspace.mjs";
import {MAX_BYTES} from "./integrity.mjs";
import {formatSize,waitForNetwork} from "./transfer.mjs";
import {fromEntries,fromPicker} from "./folders.mjs";
import {MAX_FILES,createBatch,remaining,stopBatch,describe,summarize,runBatch} from "./batch.mjs";
import {discoverSignIn,beginSignIn,completeSignIn,renewSession,signOutUrl,isSignInResponse} from "./signin.mjs";
applyTheme(document.documentElement,{mode:"auto",accent:"lagoon"});
const $=id=>document.getElementById(id);
$("test-writes-label").hidden=!isLocalWriteOrigin(location.origin);
let signIn=null, account=null, renewal=null;
let client=null, generation=0, stack=[], space=null, busy=false;
let selectedFile=null, downloadUrl=null, transferController=null, verifiedBlob=null;
function clearPreview(){verifiedBlob=null;$("preview-open").hidden=true;$("preview-panel").hidden=true;$("preview-text").textContent="";}
let inventory=[], renderEntry=null;
let searchController=null, uploadController=null;
// Files waiting in the queue lock the folder like an open transfer does.
let batch=null;
let trashed=[],doomed=null;
// A phone suspends the page, and the transfer with it, when the screen turns off.
let transferring=false,awake=null;
async function keepAwake(on=transferring){
  transferring=on;
  try{
    if(on&&(!awake||awake.released)&&document.visibilityState==="visible")awake=await navigator.wakeLock?.request("screen")??null;
    if(!transferring){const lock=awake;awake=null;await lock?.release();}
  }catch{}
}
document.addEventListener("visibilitychange",()=>{if(transferring)keepAwake();});
const pendingUpload=()=>client?.uploadState()??(batch?{phase:"paused",total:1,received:0}:null);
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

function uploadControls(){
  const pending=pendingUpload(),folder=stack.at(-1);
  $("upload-panel").hidden=!pending&&!client?.canUpload(space?.id,folder?.id);
  $("upload-file").disabled=busy||!!pending;
  $("upload-folder").disabled=busy||!!pending;$("upload-start").disabled=busy||!!pending;
  $("upload-resume").hidden=busy||!pending||!["paused","verify"].includes(pending.phase);
  $("upload-resume").disabled=busy;
  $("upload-cancel").hidden=busy||pending?.phase!=="paused";
  $("upload-cancel").disabled=busy;
  $("upload-check").hidden=pending?.phase!=="uncertain";
  $("upload-check").disabled=busy;
  $("upload-pause").hidden=!uploadController;
  $("upload-pause").disabled=!uploadController||uploadController.signal.aborted;
  $("upload-progress").hidden=!pending;
  if(pending){$("upload-progress").max=pending.total;$("upload-progress").value=pending.received;}
  return !!pending;
}
let managed=null,trashOpen=false;
function clearManage(){managed=null;$("manage-panel").hidden=true;$("manage-name").textContent="";$("rename-name").value="";}
function clearTrash(){trashOpen=false;trashed=[];dropPurge();$("trash-all").hidden=true;$("trash-panel").hidden=true;$("trash-entries").replaceChildren();$("trash-empty").hidden=true;}
function manageControls(locked){
  const picked=client?.pickedItem()??null,folder=stack.at(-1);
  $("move-panel").hidden=!picked;$("move-name").textContent=picked?.name??"";
  $("move-here").disabled=locked||trashOpen||!picked||!folder||picked.space!==space?.id||picked.parent===folder.id||stack.some(s=>s.id===picked.id)||!renderEntry;
  $("move-cancel").disabled=locked;
  $("open-trash").hidden=!space||!client?.canUseTrash(space.id)||trashOpen;$("open-trash").disabled=locked;
  for(const id of ["rename-name","rename-run","move-start","delete-run","manage-close","trash-close","trash-all","trash-keep","trash-purge"])$(id).disabled=locked;
  $("trash-entries").querySelectorAll("button").forEach(b=>b.disabled=locked);
  for(const id of ["organize-panel","entries"])$(id).hidden=trashOpen;
  if(trashOpen)for(const id of ["refresh-folder","workspace-panel","upload-panel","subtree-panel"])$(id).hidden=true;
}
function workspaceControls(){const folder=stack.at(-1);$("refresh-folder").hidden=!folder;$("refresh-folder").disabled=busy;$("workspace-panel").hidden=!folder||!client?.canCreateFolder(space?.id,folder.id);$("new-folder-name").disabled=busy;$("create-folder").disabled=busy;}
const favorites=new Set(),folderColors=new Map();
function resetFilters(){ $("folder-search").value="";$("folder-type").value="all";$("folder-sort").value="name";$("folder-favorites").checked=false; }
function clearListingSummary(){
  for(const id of ["folder-summary","folder-empty"]){$(id).textContent="";$(id).hidden=true;}
  $("clear-filters").hidden=true;
}
function repaint(){
  if(!renderEntry)return;
  $("entries").replaceChildren();
  const visible=organize(inventory,{query:$("folder-search").value,type:$("folder-type").value,sort:$("folder-sort").value,onlyFavorites:$("folder-favorites").checked,favorites,space:space?.id||"",colors:folderColors});
  for(const record of visible)renderEntry?.(record);
  $("folder-count").textContent=visible.length+" of "+inventory.length+" items";
  const summary=summarizeListing(visible);
  const count=(n,one,many=one+"s")=>n+" "+(n===1?one:many);
  const counts=space
    ?[count(summary.folders,"folder"),count(summary.files,"file"),count(summary.other,"unsupported item"),
      summary.knownBytes.toLocaleString()+" known file bytes",count(summary.emptyFiles,"empty file"),count(summary.unknownSizes,"unknown file size")]
    :[count(summary.spaces,"space")];
  $("folder-summary").textContent=counts.join(" · ");
  $("folder-summary").hidden=false;
  $("folder-empty").hidden=visible.length!==0;
  $("folder-empty").textContent=visible.length?"":inventory.length?"No items match these filters.":space?"This folder is empty.":"No spaces available.";
  $("clear-filters").hidden=!($("folder-search").value||$("folder-type").value!=="all"||$("folder-sort").value!=="name"||$("folder-favorites").checked);
  controls();
}
const status=(text,kind="info")=>{ $("graph-status").textContent=text; $("graph-status").dataset.kind=kind; };
function clearDigest(){$("download-result").hidden=true;$("download-digest").textContent="";}
function clearDownload() {
  clearManage();
  clearPreview();
  transferController?.abort(); transferController=null; client?.clearContinuity();
  $("download-pause").hidden=true; $("download-resume").textContent="Resume-capable transfer";
  if(downloadUrl)URL.revokeObjectURL(downloadUrl);
  downloadUrl=null; selectedFile=null;
  $("download-name").textContent=""; $("download-hash").value="";clearDigest();$("download-check").open=false;
  $("download-save").hidden=true; $("download-save").removeAttribute("href"); $("download-save").removeAttribute("download");
  $("download-panel").hidden=true;
}
function reset(message="Disconnected.") {
  const hadUpload=!!pendingUpload();batch=null;
  uploadController?.abort();uploadController=null;$("upload-file").value="";$("upload-status").textContent="";renderBatch();
  if(hadUpload)message+=" An unfinished upload was stopped; check the folder before trying again.";

  clearDownload();clearSubtree();favorites.clear();folderColors.clear();inventory=[];renderEntry=null;resetFilters();$("folder-count").textContent="";clearListingSummary();
  clearTimeout(renewal);renewal=null;account=null;clearTrash();
  generation++; client?.close(); client=null; stack=[];space=null;busy=false;
  $("entries").replaceChildren(); $("files-title").textContent="Spaces";renderPath();
  $("file-panel").hidden=true; showEntrance();
  $("access-token").value=""; $("test-writes").checked=false;$("new-folder-name").value="";workspaceControls();subtreeControls();uploadControls();manageControls(false);status(message);
}
// Offer provider sign-in where the host has it, otherwise the test session form.
function showEntrance(){
  $("signin-panel").hidden=!signIn;$("signin").disabled=false;
  $("connect-panel").hidden=!!signIn;
  $("disconnect").textContent=signIn?"Sign out":"Disconnect";
}
function openSession(token,writes={}){
  client=createGraphClient({origin:location.origin,token,authorize:currentToken,...writes});
  $("signin-panel").hidden=true;$("connect-panel").hidden=true;$("file-panel").hidden=false;showSpaces();
}
function scheduleRenewal(delay=account.renewAt-Date.now()){
  clearTimeout(renewal);
  if(account.refreshToken)renewal=setTimeout(renew,Math.max(0,delay));
}
let renewing=null;
const renew=()=>renewing??=renewOnce().finally(()=>{renewing=null;});
// A request made after an outage first waits for a token that is still valid.
async function currentToken(){
  if(account?.refreshToken&&Date.now()+2000>=account.expiresAt)await renew();
  return !account?.refreshToken||Date.now()<account.expiresAt;
}
async function renewOnce(){
  const active=client,current=account;
  try{
    const next=await renewSession(signIn,current);
    if(client!==active||account!==current)return;
    active.replaceToken(next.accessToken);account=next;scheduleRenewal();
  }catch(error){
    if(client!==active||account!==current)return;
    // Only the provider ends a session, a lost connection does not.
    if(error.code==="network")scheduleRenewal(5000);
    else reset("Your session ended. Sign in again.");
  }
}
async function start(){
  const response=isSignInResponse(location.href)?location.href:null;
  // Remove the single-use code from the address and history before anything else.
  if(response)history.replaceState(null,"",location.pathname);
  try{signIn=await discoverSignIn({origin:location.origin});}
  catch(error){status(error.message,"negative");return;}
  showEntrance();
  if(!response){status(signIn?"Not signed in.":"Not connected.");return;}
  if(!signIn){status("Sign-in is not available here.","negative");return;}
  $("signin").disabled=true;status("Signing in…");
  try{account=await completeSignIn(signIn,response);openSession(account.accessToken,{accountWrites:true});scheduleRenewal();}
  catch(error){$("signin").disabled=false;status(error.message,"negative");}
}
$("signin").addEventListener("click",async()=>{
  $("signin").disabled=true;status("Continuing to your identity provider…");
  try{location.assign(await beginSignIn(signIn));}
  catch{$("signin").disabled=false;status("Sign-in could not be started.","negative");}
});
function navigateAncestor(index){
  if(!client||busy||pendingUpload()||!space||!Number.isInteger(index)||index<0||index>=stack.length-1)return;
  stack=stack.slice(0,index+1);
  return showFolder();
}
function renderPath(){
  const list=$("folder-crumbs");
  list.replaceChildren();
  $("folder-path").hidden=!client||!space||!stack.length;
  if($("folder-path").hidden)return;
  function crumb(name,action){
    const item=document.createElement("li");
    const label=document.createElement(action?"button":"span");
    label.dir="auto";label.textContent=name;
    if(action){
      label.type="button";label.className="gc-button gc-button--quiet";
      label.addEventListener("click",()=>{if(list.contains(label)&&!busy&&!pendingUpload())action();});
    }else label.setAttribute("aria-current","location");
    item.append(label);list.append(item);
  }
  crumb("Spaces",showSpaces);
  stack.forEach((folder,index)=>crumb(folder.name,index===stack.length-1?null:()=>navigateAncestor(index)));
}
function controls() {
  workspaceControls();subtreeControls();
  const pending=uploadControls(),locked=busy||pending;
  $("spaces").disabled=locked; $("back").disabled=locked||stack.length<2;
  $("folder-crumbs").querySelectorAll("button").forEach(button=>button.disabled=locked);
  if(pending){$("refresh-folder").disabled=true;for(const id of ["subtree-query","subtree-run","subtree-clear"])$(id).disabled=true;}

  manageControls(locked);
  $("file-panel").setAttribute("aria-busy",String(busy));
  $("entries").querySelectorAll("button,select").forEach(b=>b.disabled=locked);
  for(const id of ["download-plain","download-hash","download-verify","download-clear","download-resume"])$(id).disabled=busy;
  $("download-pause").disabled=!transferController;
  for(const id of ["folder-search","folder-type","folder-sort","folder-favorites","clear-filters"])$(id).disabled=busy||!renderEntry;
}
async function load(title,fn,render) {
  if(!client || busy || pendingUpload()) return;
  const current=++generation, active=client;
  clearDownload();clearSubtree();clearTrash();inventory=[];renderEntry=null;resetFilters();$("upload-file").value="";$("upload-status").textContent="";renderBatch();$("new-folder-name").value="";$("folder-count").textContent="";clearListingSummary();
  busy=true; $("entries").replaceChildren(); $("files-title").textContent=title;renderPath();controls();status("Loading…");
  try {
    const records=await fn(active);
    if(current!==generation||client!==active)return;
    $("files-title").textContent=title;render(records);
    status(records.length?records.length+" entries":"No entries.");
    $("files-title").focus();return true;
  } catch(error) {
    if(current!==generation||client!==active)return;
    if(error.code==="session"){reset(signIn?"Your session ended. Sign in again.":"Session expired or closed. Connect again.");return;}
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
  if(space&&record.kind==="folder"){
    const selectedSpace=space.id, active=client, current=generation;
    const color=document.createElement("select");
    color.className="drive-folder-color";
    color.dataset.folderKey=key;
    color.setAttribute("aria-label","Session folder color: "+name);
    for(const value of ["",...FOLDER_COLORS]){
      const option=document.createElement("option");
      option.value=value;option.textContent=value?value[0].toUpperCase()+value.slice(1):"Default color";
      color.append(option);
    }
    color.value=folderColor(folderColors,selectedSpace,record);
    line.dataset.folderColor=color.value;
    color.addEventListener("change",()=>{
      if(busy||client!==active||generation!==current||space?.id!==selectedSpace||!color.isConnected||pendingUpload())return;
      if(!setFolderColor(folderColors,selectedSpace,record,color.value)){
        color.value=folderColor(folderColors,selectedSpace,record);
        status("Session folder color limit reached.","negative");return;
      }
      line.dataset.folderColor=color.value;
      if($("folder-search").value){
        repaint();
        const replacement=[...$("entries").querySelectorAll(".drive-folder-color")]
          .find(node=>node.dataset.folderKey===key);
        (replacement||$("folder-search")).focus();
      }
    });
    line.append(color);
  }
  line.append(star);
  if(space&&client?.canChange(space.id,stack.at(-1)?.id,record.id)){
    const manage=document.createElement("button");manage.type="button";manage.className="gc-button gc-button--quiet drive-star drive-manage";
    manage.textContent="⋯";manage.setAttribute("aria-label","Rename, move or delete: "+name);
    manage.addEventListener("click",()=>openManage(record));line.append(manage);
  }
  $("entries").append(line);
}
function showSpaces() {
  if(busy||pendingUpload())return;
  space=null;stack=[];
  load("Spaces",c=>c.listSpaces(),records=>{
    inventory=records.map(r=>({...r,kind:"space"}));
    renderEntry=record=>row(record,"Space",()=>{space=record;stack=[{id:record.root,name:record.name}];showFolder();});repaint();
  });
}
function showFolder() {
  if(!space||!stack.length||busy||pendingUpload())return;
  const selected=space,folder=stack.at(-1);
  return load(folder.name,c=>c.listChildren(selected.id,folder.id),records=>{
    inventory=records;
    renderEntry=record=>{
      const traversable=record.kind==="folder"&&!stack.some(s=>s.id===record.id)&&stack.length<64;
      row(record,record.kind==="file"?(record.size===null?"File":formatSize(record.size)):record.kind==="folder"?"Folder":"Unsupported item",
        traversable?()=>{stack.push({id:record.id,name:record.name});showFolder();}:
        client.canDownload(selected.id,record.id)?()=>selectDownload(record):null);
    };repaint();
  });
}
$("connect-form").addEventListener("submit",event=>{
  event.preventDefault();
  const input=$("access-token");
  try { openSession(input.value,{developmentWrites:$("test-writes").checked}); }
  catch(error){status(error.message,"negative");return;}
  finally{input.value="";}
});
$("spaces").addEventListener("click",showSpaces);
$("back").addEventListener("click",()=>navigateAncestor(stack.length-2));
$("disconnect").addEventListener("click",()=>{
  const target=account&&signOutUrl(signIn);
  reset(account?"Signed out of this Drive.":undefined);
  if(target)location.assign(target);
});
addEventListener("pagehide",()=>reset());

function selectDownload(record) {
  if(busy || pendingUpload() || !space || !client?.canDownload(space.id,record.id))return;
  clearDownload();
  selectedFile={spaceId:space.id,record};
  $("download-name").textContent=record.name;
  $("download-panel").hidden=false;
  $("download-resume").hidden=record.size===0;$("download-check").hidden=record.size>MAX_BYTES;
  $("download-plain").focus();
  status("Ready to download.");
}
function safeDownloadName(name) {
  // Local filename only; never trust server Content-Disposition.
  const clean=name.replace(/[<>:"/\\|?*]/g,"_").slice(0,180).replace(/^[. ]+|[. ]+$/g,"");
  return clean||"file";
}
$("download-clear").addEventListener("click",()=>{if(!busy)clearDownload();});
$("download-hash").addEventListener("input",()=>{
  clearPreview();
  client?.clearContinuity(); $("download-resume").textContent="Resume-capable transfer";
  if(downloadUrl)URL.revokeObjectURL(downloadUrl);
  downloadUrl=null;$("download-save").hidden=true;$("download-save").removeAttribute("href");
});
async function performDownload(mode){
  const resumable=mode==="resume",plain=mode==="plain";
  if(busy||!client||!selectedFile)return;
  const active=client, selection=selectedFile, current=++generation, expected=$("download-hash").value;
  clearPreview();clearDigest();
  if(downloadUrl)URL.revokeObjectURL(downloadUrl);
  downloadUrl=null;$("download-save").hidden=true;$("download-save").removeAttribute("href");
  const large=plain&&selection.record.size>MAX_BYTES;
  transferController=resumable||large?new AbortController():null;$("download-cancel").hidden=!large;if(large)keepAwake(true);
  $("download-pause").hidden=!resumable;
  let shown=-1;
  busy=true;controls();status(plain?"Downloading…":"Downloading and verifying…");
  try {
    const result=plain?await active.download(selection.spaceId,selection.record.id,transferController?.signal,progress=>{
        if(current!==generation||client!==active)return;
        if(progress.waiting){shown=-1;status("Connection lost at "+formatSize(progress.received)+". Trying again…","warning");return;}
        const percent=Math.floor(100*progress.received/progress.total);
        if(percent!==shown){shown=percent;status("Downloading… "+percent+"% of "+formatSize(progress.total));}
      }):resumable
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
    if(plain){
      if(result.digest){$("download-digest").textContent=result.digest;$("download-result").hidden=false;}
      save.click();status("Downloaded "+formatSize(result.bytes)+".","positive");
    }else status("Verified "+formatSize(result.bytes)+". Ready to save.","positive");
  } catch(error) {
    if(current!==generation||client!==active)return;
    if(error.code==="session"){reset(signIn?"Your session ended. Sign in again.":"Session expired or closed. Connect again.");return;}
    if(resumable&&error.code==="network")$("download-resume").textContent="Retry / resume";
    else $("download-resume").textContent="Resume-capable transfer";
    status(error.message||"Download failed.","negative");
  } finally {
    if(current===generation&&client===active){transferController=null;$("download-pause").hidden=true;$("download-cancel").hidden=true;busy=false;controls();}
    if(large)keepAwake(false);
  }
}
$("download-form").addEventListener("submit",event=>{event.preventDefault();performDownload("verify");});
$("download-plain").addEventListener("click",()=>performDownload("plain"));
$("download-resume").addEventListener("click",()=>{if($("download-form").reportValidity())performDownload("resume");});
$("download-pause").addEventListener("click",()=>transferController?.abort());
$("download-cancel").addEventListener("click",()=>transferController?.abort());

for(const id of ["folder-search","folder-type","folder-sort","folder-favorites"])$(id).addEventListener(id==="folder-search"?"input":"change",()=>{if(!busy)repaint();});
$("clear-filters").addEventListener("click",()=>{if(!busy&&renderEntry){resetFilters();repaint();$("folder-search").focus();}});

$("preview-open").addEventListener("click",async()=>{
  const blob=verifiedBlob, current=generation;
  if(!blob||busy)return;
  try{
    const text=await plainTextPreview(blob);
    if(verifiedBlob!==blob||generation!==current)return;
    $("preview-text").textContent=text;$("preview-panel").hidden=false;$("preview-text").focus();
  }catch{
    if(verifiedBlob===blob&&generation===current)status("This file cannot be previewed as plain UTF-8 text.","negative");
  }
});

function openManage(record){
  if(busy||pendingUpload()||!space||!client?.canChange(space.id,stack.at(-1)?.id,record.id))return;
  clearDownload();
  managed=record;$("manage-name").textContent=record.name;$("rename-name").value=record.name;
  $("manage-panel").hidden=false;$("manage-title").focus();
}
// Run one change, then show the folder again whatever happened: a refused or
// unknown change is best judged by the actual content.
async function runChange(progress,action){
  if(busy||!client||!space||pendingUpload())return;
  const active=client,selected=space,folder=stack.at(-1),current=++generation;
  busy=true;controls();status(progress);
  let outcome,kind="positive";
  try{outcome=await action(active,selected.id,folder.id);}
  catch(error){
    if(current!==generation||client!==active)return;
    if(error.code==="session"){reset(signIn?"Your session ended. Sign in again.":"Session expired or closed. Connect again.");return;}
    outcome=error.message||"The change could not be confirmed.";kind="negative";
    if(error.code==="invalid"){status(outcome,kind);return;}
  }finally{if(current===generation&&client===active){busy=false;controls();}}
  if(current!==generation||client!==active)return;
  if(await showFolder()&&client===active&&stack.at(-1)?.id===folder.id)status(outcome,kind);
}
$("rename-form").addEventListener("submit",event=>{
  event.preventDefault();
  const record=managed,name=$("rename-name").value.normalize("NFC");if(!record)return;
  runChange("Renaming…",async(c,s,f)=>"Renamed to: "+(await c.renameItem(s,f,record.id,name)).name);
});
$("delete-run").addEventListener("click",()=>{
  const record=managed;if(!record)return;
  runChange("Moving to trash…",async(c,s,f)=>{await c.deleteItem(s,f,record.id);return "Moved to trash: "+record.name;});
});
$("move-start").addEventListener("click",()=>{
  const record=managed;if(!record||busy)return;
  try{client.pickItem(space.id,stack.at(-1).id,record.id);}catch(error){status(error.message,"negative");return;}
  clearManage();controls();$("move-panel").scrollIntoView({block:"nearest"});$("move-cancel").focus();
  status("Open the destination folder, then choose Move here.");
});
$("move-here").addEventListener("click",()=>runChange("Moving…",async(c,s,f)=>"Moved here: "+(await c.placePicked(s,f,stack.map(x=>x.id))).name));
$("move-cancel").addEventListener("click",()=>{if(busy)return;client?.dropPicked();controls();$("files-title").focus();status("Nothing was moved.");});
$("manage-close").addEventListener("click",()=>{if(!busy){clearManage();$("files-title").focus();}});

function renderTrash(entries){
  $("trash-entries").replaceChildren(...entries.map(entry=>{
    const line=document.createElement("div");line.className="drive-entry";
    const title=document.createElement("span");title.textContent=entry.name;title.dir="auto";
    const meta=document.createElement("span");meta.className="gc-field__hint";meta.dir="auto";
    meta.textContent=[entry.folder?"Folder":entry.size===null?"File":formatSize(entry.size),"from "+[stack[0]?.name,...entry.parents].join(" / "),"deleted "+new Date(entry.deleted).toLocaleString()].join(" · ");
    const button=(text,label,style,action)=>{
      const b=document.createElement("button");b.type="button";b.className="gc-button gc-button--"+style;b.textContent=text;
      b.setAttribute("aria-label",label);b.addEventListener("click",action);return b;
    };
    const actions=document.createElement("div");actions.className="drive-actions";
    actions.append(
      button("Restore","Restore "+entry.name,"outline",()=>useTrash("Restoring…",async(c,s)=>{
        const {entries}=await c.restoreItem(s,entry.key);return {entries,text:"Restored: "+entry.name,kind:"positive"};})),
      button("Delete forever","Delete forever: "+entry.name,"quiet",()=>askPurge([entry])));
    line.append(title,meta,actions);return line;
  }));
  trashed=entries;$("trash-empty").hidden=entries.length!==0;$("trash-all").hidden=entries.length<2;
}
// Deleting for good needs a second, separate step which names what is lost.
function askPurge(entries){
  if(busy||!entries.length)return;
  doomed=entries;
  const [only]=entries;
  $("trash-question").textContent=(entries.length===1?"Delete “"+only.name+"”"+(only.folder?" and everything in it":""):"Delete all "+entries.length.toLocaleString()+" items listed here")+" forever? This cannot be undone.";
  $("trash-confirm").hidden=false;$("trash-confirm").scrollIntoView({block:"nearest"});$("trash-keep").focus();
}
function dropPurge(){doomed=null;$("trash-confirm").hidden=true;$("trash-question").textContent="";}
$("trash-all").addEventListener("click",()=>askPurge(trashed));
$("trash-keep").addEventListener("click",()=>{if(busy)return;dropPurge();$("trash-title").focus();status("Nothing was deleted.");});
$("trash-purge").addEventListener("click",()=>{
  if(busy||!doomed)return;
  const chosen=doomed,many=chosen.length>1;dropPurge();
  useTrash("Deleting…",async(c,s,still)=>{
    const {entries,deleted,left,problem}=await c.purgeItems(s,chosen.map(e=>e.key),undefined,p=>{if(many&&still())status("Deleting "+p.done.toLocaleString()+" of "+p.total.toLocaleString()+"…");});
    return {entries,text:left?deleted+" of "+chosen.length+" deleted forever. "+problem:many?deleted.toLocaleString()+" items deleted forever.":"Deleted forever: "+chosen[0].name,kind:left?"negative":"positive"};
  });
});
async function useTrash(progress,action=null){
  if(busy||!client||!space||pendingUpload())return;
  const active=client,selected=space,current=++generation;
  clearDownload();clearSubtree();dropPurge();trashOpen=true;$("trash-panel").hidden=false;busy=true;controls();status(progress);
  const still=()=>current===generation&&client===active;
  try{
    let result;
    if(action)result=await action(active,selected.id,still);
    else{const entries=await active.listTrash(selected.id);result={entries,text:entries.length===1?"1 item in the trash.":entries.length+" items in the trash.",kind:"info"};}
    if(!still())return;
    renderTrash(result.entries);status(result.text,result.kind);$("trash-title").focus();
  }catch(error){
    if(!still())return;
    if(error.code==="session"){reset(signIn?"Your session ended. Sign in again.":"Session expired or closed. Connect again.");return;}
    status(error.message||"The trash could not be read.","negative");
    if(error.code==="uncertain"){$("trash-entries").replaceChildren();trashed=[];$("trash-all").hidden=true;}
  }finally{if(still()){busy=false;controls();}}
}
$("open-trash").addEventListener("click",()=>useTrash("Reading the trash…"));
$("trash-close").addEventListener("click",()=>{if(!busy)showFolder();});
$("refresh-folder").addEventListener("click",showFolder);
$("folder-create-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const folder=stack.at(-1);
  if(busy||!folder||!client?.canCreateFolder(space?.id,folder.id))return;
  const active=client,current=++generation,name=$("new-folder-name").value;
  clearDownload();clearSubtree();busy=true;controls();status("Creating folder…");
  let outcome=null;
  try{
    const created=await active.createFolder(space.id,folder.id,name);
    if(current!==generation||client!==active)return;
    outcome="Folder created: "+created.name;
  }catch(error){
    if(current!==generation||client!==active)return;
    if(error.code==="session"){reset(signIn?"Your session ended. Sign in again.":"Session expired or closed. Connect again.");return;}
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
  if(busy||pendingUpload()||!active||!selected||!folder||!renderEntry)return;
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
        if(busy||client!==active||pendingUpload()||space!==selected||stack.at(-1)?.id!==folder.id)return;
        if(result.path.some(step=>stack.some(ancestor=>ancestor.id===step.id))){
          $("subtree-status").textContent="Folder path repeats an ancestor; navigation refused.";return;
        }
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
    if(error.code==="session"){reset(signIn?"Your session ended. Sign in again.":"Session expired or closed. Connect again.");return;}
    $("subtree-results").replaceChildren();
    $("subtree-status").textContent=controller.signal.aborted?"Search cancelled.":error.message||"Search failed.";
  }finally{
    if(current===generation&&client===active){searchController=null;busy=false;controls();}
  }
});

function renderBatch(){
  const items=batch?.items??[];
  $("upload-list").hidden=items.length<2&&!items[0]?.folders.length;
  $("upload-list").replaceChildren(...items.map(item=>{
    const line=document.createElement("li"),name=document.createElement("span"),state=document.createElement("span");
    name.textContent=item.name;name.dir="auto";state.className="gc-field__hint";line.append(name,state);
    line.dataset.state=item.state;state.textContent=describe(item);return line;
  }));
}
function updateBatch(item,progress=null){
  const line=$("upload-list").children[batch.items.indexOf(item)];if(!line)return;
  line.dataset.state=item.state;line.lastChild.textContent=describe(item,progress);
}
// mode: "start" with a new batch, "resume", "cancel", or "next" after an unknown result.
async function performUpload(mode){
  const active=client,folder=stack.at(-1),selected=space,queue=batch;
  if(busy||!active||!folder||!selected||!queue)return;
  const current=++generation,still=()=>current===generation&&client===active;
  clearDownload();clearSubtree();busy=true;
  const controller=new AbortController(),{signal}=controller,total=queue.items.length;
  if(mode!=="cancel")uploadController=controller;
  keepAwake(true);controls();$("upload-status").textContent=mode==="cancel"?"Cancelling upload…":"Preparing upload…";
  let sending=null,result="finished",problem="";
  const progress=p=>{
    if(!still())return;
    uploadControls();if(sending)updateBatch(sending,p);
    $("upload-status").textContent=(total>1?queue.items.indexOf(sending)+1+" of "+total+" · "+(sending?.name??p.name)+": ":"")+
      (p.phase==="verify"?"Verifying stored content…":formatSize(p.received)+" of "+formatSize(p.total));
  };
  try{
    if(mode==="cancel"){
      if(active.uploadState())await active.cancelUpload(signal);
      stopBatch(queue);
    }else result=await runBatch(queue,{signal,pending:active.uploadState,
      open:folders=>active.openPath(selected.id,folder.id,folders,queue.known,signal),
      start:(file,target)=>active.startUpload(selected.id,target,file,signal,progress),resume:()=>active.resumeUpload(signal,progress),
      retryWait:ms=>waitForNetwork(ms,signal),
      onChange(item){
        if(!still())return;
        sending=item.state==="sending"?item:null;updateBatch(item);uploadControls();
        if(item.state==="retrying"){$("upload-status").textContent=describe(item);status(describe(item)+" You can also pause the upload.","warning");}
        else if(item.state==="sending"&&$("graph-status").dataset.kind==="warning")status("Uploading…");
      }});
  }catch(e){
    if(!still())return;
    if(e.code==="session"){reset(signIn?"Your session ended. Sign in again.":"Session expired or closed. Connect again.");return;}
    // Only a cancellation ends here; the queue handles its own errors.
    result="held";problem=e.message||"Upload not confirmed.";
    const item=queue.items.find(i=>i.state==="held");
    if(item&&active.uploadState()?.phase==="uncertain")item.state="unclear";
  }finally{
    if(still()){uploadController=null;busy=false;controls();}
    keepAwake(false);
  }
  if(!still())return;
  if(result==="held"){
    const item=active.uploadState()?queue.items.findLast(i=>["held","unclear"].includes(i.state)):null;
    const text=problem||item?.note||"Upload paused. Resume to continue where it stopped.";
    renderBatch();$("upload-status").textContent=text;status(text,signal.aborted?"info":"negative");return;
  }
  const outcome=mode==="cancel"?{kind:"positive",text:"Upload cancelled."+(total>1?" "+summarize(queue).text:"")}:summarize(queue);
  batch=null;
  const refreshed=await showFolder();
  if(client===active&&space===selected&&stack.at(-1)?.id===folder.id){
    batch=queue;renderBatch();batch=null;
    $("upload-status").textContent=outcome.text+(refreshed?"":" Folder refresh unavailable.");
    if(refreshed)status(outcome.text,outcome.kind);
  }
}
function startBatch(found){
  if(!mayDrop())return;
  $("upload-file").value="";$("upload-folder").value="";
  if(!found.length){status("There is nothing to upload in this folder.","negative");return;}
  if(found.length>MAX_FILES){status("Choose up to "+MAX_FILES.toLocaleString()+" files at a time.","negative");return;}
  batch=createBatch(found);renderBatch();performUpload("start");
}
$("upload-form").addEventListener("submit",e=>{e.preventDefault();const files=[...$("upload-file").files];if(files.length)startBatch(files);});
$("upload-folder").addEventListener("change",()=>{
  try{if($("upload-folder").files.length)startBatch(fromPicker($("upload-folder").files));}
  catch(error){$("upload-folder").value="";status(error.message,"negative");}
});
// A file dropped beside the page would otherwise replace it and end the session.
const holdsFiles=event=>[...event.dataTransfer?.types??[]].includes("Files");
const mayDrop=()=>!busy&&!pendingUpload()&&!!client?.canUpload(space?.id,stack.at(-1)?.id);
const markDrop=on=>{$("file-panel").toggleAttribute("data-drop",on);};
addEventListener("dragover",event=>{
  if(!holdsFiles(event))return;
  event.preventDefault();const ok=mayDrop();event.dataTransfer.dropEffect=ok?"copy":"none";markDrop(ok);
});
addEventListener("dragleave",event=>{if(!event.relatedTarget)markDrop(false);});
addEventListener("drop",event=>{
  if(!holdsFiles(event))return;
  event.preventDefault();markDrop(false);if(!mayDrop())return;
  // The entries are only available during the event, their content later.
  const dropped=[...event.dataTransfer.items].filter(item=>item.kind==="file").map(item=>item.webkitGetAsEntry?.()??item.getAsFile()).filter(Boolean);
  takeDropped(dropped);
});
async function takeDropped(dropped){
  const current=++generation,active=client,still=()=>current===generation&&client===active;
  busy=true;controls();status("Reading what you dropped…");
  let found=null;
  try{
    const entries=dropped.filter(d=>!(d instanceof Blob));
    found=[...dropped.filter(d=>d instanceof Blob),...await fromEntries(entries,MAX_FILES)];
  }catch(error){if(still())status(error.message,"negative");}
  finally{if(still()){busy=false;controls();}}
  if(still()&&found)startBatch(found);
}
$("upload-resume").addEventListener("click",()=>performUpload("resume"));
$("upload-pause").addEventListener("click",()=>{uploadController?.abort();uploadControls();});
$("upload-cancel").addEventListener("click",()=>performUpload("cancel"));
$("upload-check").addEventListener("click",async()=>{
  if(busy||!client?.dismissUpload())return;
  const active=client;
  if(batch&&remaining(batch)){performUpload("next");return;}
  const several=batch?.items.length>1?batch:null;batch=null;controls();
  if(await showFolder()&&client===active){
    if(several){batch=several;renderBatch();batch=null;}
    status("Folder refreshed. If the file is listed, it arrived; otherwise upload it again.");
  }
});
// Ask before leaving while an upload can still be finished.
addEventListener("beforeunload",event=>{
  const pending=client?.uploadState();
  if((pending&&pending.phase!=="uncertain")||(batch&&remaining(batch)))event.preventDefault();
});
start();
