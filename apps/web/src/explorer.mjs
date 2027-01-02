// SPDX-License-Identifier: Apache-2.0
import {applyTheme} from "./gc-ui/foundation.js";
import {initActionMenu} from "./gc-ui/menu.js";
import {createGraphClient} from "./graph.mjs";
import {organize,favoriteKey,summarizeListing,groupOf,ORDERS,WAYS,GROUPS} from "./organize.mjs";
import {createOrders,createOpened,isList} from "./order.mjs";
import {MAX_PINS,COLORS,PLAIN,NO_LOOK,findSigns,lookOf,sameLook,shownLook,signName,signPath,usualSign} from "./looks.mjs";
import {createDash,pickUp} from "./dash.mjs";
import {outlines,createAway,awayText} from "./waiting.mjs";
import {createPhotos,createCutter} from "./photo.mjs";
import {createWriter} from "./writer.mjs";
import {mayWrite,documentName,firstText} from "./documents.mjs";
import {createEngine,isPage,MAX_PAGE} from "./mark.mjs";
import {plainTextPreview,MAX_PREVIEW_BYTES} from "./preview.mjs";
import {isLocalWriteOrigin,validateFolderName,nameKey} from "./workspace.mjs";
import {MAX_BYTES} from "./integrity.mjs";
import {formatSize,waitForNetwork} from "./transfer.mjs";
import {fromEntries,fromPicker} from "./folders.mjs";
import {MAX_FILES,createBatch,remaining,stopBatch,describe,summarize,runBatch} from "./batch.mjs";
import {discoverSignIn,beginSignIn,completeSignIn,renewSession,signOutUrl,isSignInResponse,rememberSession,takeSession} from "./signin.mjs";
import {fileType,knownEnd,typeLabel,typeIcon,fillIcons,glyph,shortDate,previewKind} from "./icons.mjs";
import {createPictures,hasPicture} from "./pictures.mjs";
import {createDetails,initials,tone} from "./details.mjs";
import {tellHappened} from "./happened.mjs";
import {createPair} from "./pair.mjs";
import {createCompareView} from "./compare-view.mjs";
import {createRenamer} from "./rename.mjs";
import {createFinder} from "./finder.mjs";
import {keepLink,linkedItem,takeLink} from "./links.mjs";
import {createGuide} from "./guide.mjs";
import {createSettings} from "./settings.mjs";
import {createPrefs,freeName,readBuild} from "./prefs.mjs";
import {buildBundle,cleanName} from "./bundle.mjs";
import {versionName,sameKind,versionDays,trashDays} from "./versions.mjs";
applyTheme(document.documentElement,{mode:"auto",accent:"lagoon"});
const $=id=>document.getElementById(id);
fillIcons(document);
$("test-writes-label").hidden=!isLocalWriteOrigin(location.origin);
let signIn=null, account=null, renewal=null;
let client=null, generation=0, stack=[], space=null, home=null, busy=false;
let selectedFile=null, downloadUrl=null, transferController=null, verifiedBlob=null, previewUrl=null;
function clearPreview(){verifiedBlob=null;$("preview-open").hidden=true;$("preview-panel").hidden=true;$("preview-text").textContent="";}
let inventory=[], renderEntry=null;
let searchController=null, uploadController=null;
// Files waiting in the queue lock the folder like an open transfer does. The
// list of the last upload stays visible in "tray" until it is closed.
let batch=null, tray=null, trayTimer=null;
let bundling=null,bundleUrl=null;
// A key of COLLECTIONS while the list is not a folder but comes from everywhere.
let collection=null;
// The search of the server learns about a new star a moment later than the item
// does, so changes made here are added to its list.
let starChanges=new Map(),gone=new Map();
// Items chosen for one action, by identity. Only what is listed can be chosen.
let selecting=false,anchor=null,shown=[];
const marked=new Set(),lines=new Map(),openings=new Map();
const listNode=()=>pair.on()?pair.list():$("entries"),titleNode=()=>pair.on()?pair.title():$("files-title");
const actionOf=record=>openings.get(record.id)??null;
const spaceOf=record=>record.space??space?.id??"";
const pictures=createPictures({watch:callback=>new IntersectionObserver(callback,{rootMargin:"160px"}),load:(record,size,signal)=>client.picture(spaceOf(record),record.id,size,signal)});
// Photos of people, and the window that cuts one to fit.
const photos=createPhotos({load:id=>client?.photoOf(id)??null});
// What the browser's Back button returns to. The history itself holds only numbers.
let views=new Map(),at=null,viewNumber=0,returning=false,dropping=null;
history.scrollRestoration="manual";
// On a phone the frame scrolls, and on a wide screen the page.
const toTop=()=>{scrollTo(0,0);$("file-panel").scrollTop=0;};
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
const spaceLabel=s=>s.personal?"My files":s.virtual?"Shared with me":s.received?"Shared by "+s.name:s.name;
const pendingUpload=()=>client?.uploadState()??(batch?{phase:"paused",total:1,received:0}:null);

// Messages. Routine ones ("quiet") are only announced to screen readers.
let toastTimer=null;
const hideToast=()=>{clearTimeout(toastTimer);$("toast").removeAttribute("data-show");};
const status=(text,kind="info",quiet=false)=>{
  hideToast();
  $("graph-status").textContent=text;$("graph-status").dataset.kind=kind;$("toast").dataset.kind=kind;
  const outside=$("file-panel").hidden,viewing=$("download-panel").open;
  $("welcome-status").textContent=outside&&!quiet?text:"";$("welcome-status").dataset.kind=kind;
  $("download-status").textContent=viewing?text:"";
  if(!text||quiet||outside||viewing)return;
  $("toast").toggleAttribute("data-show",true);
  if(kind!=="negative")toastTimer=setTimeout(hideToast,6000);
};
$("toast-close").addEventListener("click",hideToast);

// Dialogs
const openDialog=id=>{const d=$(id);if(!d.open){d.showModal();overlayChanged();}};
const closeDialog=id=>{const d=$(id);if(d.open)d.close();};
const DIALOGS=["finder","text-dialog","mark-dialog","writer-ask","trash-ask","report-dialog","program-ask","program-end","folder-dialog","rename-dialog","rename-many","look-dialog","pins-dialog","happened-dialog","photo-dialog","trash-confirm","share-dialog","versions-dialog","stop-dialog","download-panel"];
const MENUS=["item-menu","new-menu","sort-menu","filter-menu","account-menu"];
const overlay=()=>DIALOGS.find(id=>$(id).open)??MENUS.find(id=>$(id).matches(":popover-open"))??(guide.isOpen()?"guide":details.over()?"lens":settings.on()?"settings":writer.on()?"writer":difference.on()?"compare":selecting?"select-bar":undefined);
// While something lies over the files, the history has one more entry, so that the
// Back button of a phone closes it instead of leaving the folder or the page.
function overlayChanged(){
  if(!at)return;
  const open=overlay();
  if(open&&!at.over){
    const next={view:at.view,at:at.at+1,over:true};
    try{history.pushState(next,"");at=next;}catch{}
  }else if(!open&&at.over&&!dropping){
    dropping=new Promise(done=>{
      const end=()=>{clearTimeout(timer);removeEventListener("popstate",end);dropping=null;done();overlayChanged();},timer=setTimeout(end,1000);
      addEventListener("popstate",end);
    });
    history.back();
  }
}
for(const id of DIALOGS)$(id).addEventListener("close",overlayChanged);
for(const id of MENUS)$(id).addEventListener("toggle",()=>setTimeout(overlayChanged));
for(const id of DIALOGS)$(id).addEventListener("click",event=>{
  const d=$(id),box=d.getBoundingClientRect();
  if(event.target.closest?.("[data-close]")){d.close();return;}
  if(event.target===d&&(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom))d.close();
});

function clearSubtree(){
  searchController?.abort();searchController=null;
  $("subtree-status").textContent="";$("subtree-results").replaceChildren();$("subtree-panel").hidden=true;
}
function subtreeControls(){
  const query=$("folder-search").value.trim();
  $("subtree-run").hidden=!space||!stack.length||!renderEntry||!query||!$("subtree-panel").hidden;
  $("subtree-label").textContent="Look for “"+query+"” in all folders inside this one";
  $("subtree-run").disabled=busy;$("subtree-clear").disabled=busy;
  $("subtree-cancel").hidden=!searchController;$("subtree-clear").hidden=!!searchController;
  $("subtree-results").querySelectorAll("button").forEach(b=>b.disabled=busy);
}
function uploadControls(){
  const pending=pendingUpload(),working=!!uploadController;
  $("upload-panel").hidden=!pending&&!tray;
  $("upload-title").textContent=working?"Uploading":pending?"Upload paused":"Upload finished";
  $("upload-close").hidden=!!pending;$("upload-note").hidden=!pending;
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
let managed=null;
function clearManage(){managed=null;$("rename-name").value="";$("rename-error").textContent="";closeDialog("rename-dialog");closeDialog("look-dialog");}
function manageControls(locked){
  const picked=client?.pickedItem()??null,folder=stack.at(-1);
  $("move-panel").hidden=!picked;$("move-name").textContent=picked?.items?count(picked.items.length,"item"):picked?.name??"";$("move-it").textContent=picked?.items?"they":"it";
  $("move-here").disabled=locked||!picked||!folder||picked.space!==space?.id||picked.parent===folder.id||stack.some(s=>s.id===picked.id||picked.items?.some(i=>i.id===s.id))||!renderEntry;
  $("move-cancel").disabled=locked;
  for(const id of ["rename-name","rename-run","trash-keep","trash-purge"])$(id).disabled=locked;
  $("entries").hidden=collection==="dashboard";$("dash").hidden=collection!=="dashboard";$("title-bar").dataset.top=String(onTop());
  dash.lock(locked);
}
function workspaceControls(){
  const folder=stack.at(-1);
  $("new-title").textContent="New in "+(collection==="dashboard"||!folder?"My files":folder.name);
  $("new-button").hidden=collection==="dashboard"?!client?.canUseTrash(home?.id):!folder||!client?.canCreateFolder(space?.id,folder.id);
  $("view-toggle").hidden=selecting||collection==="dashboard";
  for(const id of ["new-button","new-folder-name","create-folder"])$(id).disabled=busy;
  if(selecting)$("new-button").disabled=true;
}
function navigationControls(locked){
    const place=settings.on()?"settings-open":collection?COLLECTIONS[collection].nav:!space?"spaces":space===home?"go-home":space.received?"go-shared":"spaces";
  $("go-dash").hidden=!home;$("go-home").hidden=!home;$("go-recent").hidden=!home;$("go-starred").hidden=!home;$("go-shared").hidden=!home;
  // Only useful when there is more than the own files and those of others.
  $("spaces").hidden=!!home&&!others;
  for(const id of ["go-dash","go-home","go-recent","go-starred","go-shared","spaces","settings-open"]){
    $(id).disabled=locked&&id!=="settings-open";
    if(id===place)$(id).setAttribute("aria-current","page");else $(id).removeAttribute("aria-current");
  }
  const top=stack.length<2&&!space?.received;
  $("back").disabled=locked||top;$("back").hidden=top;
}
let others=0;
// The top of what is listed in the bar needs no title: the bar says where this is.
const onTop=()=>!!collection||!space||stack.length<2&&!space.received;
function showQuota(){
  const quota=home?.quota;
  for(const box of document.querySelectorAll(".drive-quota")){
    box.hidden=!quota;if(!quota)continue;
    const [slot,text]=box.children,meter=slot.firstElementChild;
    slot.hidden=!quota.total;if(quota.total)meter.value=Math.min(1,quota.used/quota.total);
    text.textContent=quota.total?formatSize(quota.used)+" of "+formatSize(quota.total)+" used":formatSize(quota.used)+" used";
  }
}
// After a change. Nothing depends on the answer, so a failure is ignored.
async function refreshQuota(){
  const active=client,own=home;if(!own||busy)return;
  try{const quota=await active.readQuota(own.id);if(client===active&&home===own&&quota){home={...own,quota};if(space===own)space=home;showQuota();navigationControls(busy||!!pendingUpload());}}catch{}
}
// The looks of the folders this page has seen, and the people an item is shared with.
const looks=new Map();let people=null;
const prefs=createPrefs(()=>localStorage),orders=createOrders(prefs,()=>localStorage),opened=createOpened(()=>localStorage);
async function readPeople(){
  const active=client;people=new Map();
  try{const found=await active.sharedWith();if(client!==active)return;people=found;if(renderEntry&&!busy&&collection!=="dashboard")repaint();}catch{}
}
// The order belongs to a list from everywhere or to the open folder.
const orderPlace=()=>collection==="dashboard"||settings.on()?"":collection??(space?stack.at(-1)?.id:null)??"";
let kind="all";
function resetFilters(){$("folder-search").value="";kind="all";$("folder-favorites").checked=false;}
const filtering=()=>!!$("folder-search").value||kind!=="all"||$("folder-favorites").checked;
function clearListingSummary(){
  $("folder-count").textContent="";$("folder-empty").hidden=true;$("folder-empty-text").textContent="";$("folder-empty-hint").textContent="";
  $("clear-filters").hidden=true;$("entries-head").hidden=true;
}
// On a phone the field leads to the search window; elsewhere it filters the open folder.
const phone=matchMedia("(max-width:760px)"),searchHint=name=>phone.matches||settings.on()||collection==="dashboard"?"Search in Drive":name?"Search in "+name:"Search";
let gridView=false;
try{gridView=localStorage.getItem("drive-view")==="grid";}catch{}
function showView(){
  $("file-panel").dataset.space=prefs.get("space");$("entries").dataset.view=gridView?"grid":"list";$("entries").dataset.place=collection==="dashboard"?"":collection??"";$("shared-tabs").hidden=!["shared","sharing"].includes(collection);
  $("shared-with").setAttribute("aria-pressed",String(collection==="shared"));$("shared-by").setAttribute("aria-pressed",String(collection==="sharing"));$("entries").toggleAttribute("data-selecting",selecting);
  $("view-toggle").innerHTML=glyph(gridView?"list":"grid");
  const label=gridView?"Show as list":"Show as tiles";
  $("view-toggle").setAttribute("aria-label",label);$("view-toggle").title=label;
  $("entries-head").hidden=gridView||!space||!$("entries").children.length;showOrder();
}
const setTiles=on=>{if(gridView!==on)$("view-toggle").click();};
$("view-toggle").addEventListener("click",()=>{
  gridView=!gridView;if(renderEntry&&!busy)repaint();else showView();
  try{gridView?localStorage.setItem("drive-view","grid"):localStorage.removeItem("drive-view");}catch{}
});
const count=(n,one,many=one+"s")=>n.toLocaleString()+" "+(n===1?one:many);
function repaint(){
  if(!renderEntry)return;
  if(collection==="dashboard"){pictures.restart();dash.show(dashData());controls();return;}
  pictures.restart();listNode().replaceChildren();lines.clear();openings.clear();
  const order=orders.get(orderPlace());if(order.sort==="shared"&&!people)readPeople();
  const favorites=new Set(inventory.filter(r=>r.starred).map(r=>favoriteKey(space?.id||"",r))),place=space||collection;
  const visible=organize(inventory,{query:$("folder-search").value,type:kind,sort:order.sort,turn:order.turn,group:place?order.group:"off",onlyFavorites:$("folder-favorites").checked,favorites,space:space?.id||"",looks,opened:opened.all(),people:people??new Map(),foldersFirst:prefs.get("folders")});
  shown=visible;
  // What a filter hides is not chosen any more.
  for(const id of marked)if(!visible.some(r=>r.id===id))marked.delete(id);
  let group="";
  for(const record of visible){
    const name=place&&order.group!=="off"&&!pair.on()?groupOf(record,order.group)[1]:"";
    if(name!==group){group=name;const h=document.createElement("h2");h.className="drive-group";h.textContent=name;$("entries").append(h);}
    renderEntry?.(record);
  }
  const summary=summarizeListing(visible),filtered=visible.length!==inventory.length;
  const parts=place?[...(summary.folders?[count(summary.folders,"folder")]:[]),...(summary.files?[count(summary.files,"file")+(summary.knownBytes?" ("+formatSize(Number(summary.knownBytes))+")":"")]:[]),...(summary.other?[count(summary.other,"unsupported item")]:[])]:[count(summary.spaces,"space")];
  $("folder-count").textContent=filtered?visible.length+" of "+inventory.length+" items":inventory.length?parts.join(", "):"";
  $("folder-empty").hidden=visible.length!==0;
  $("folder-empty-text").textContent=visible.length?"":filtered?"Nothing here matches":collection?COLLECTIONS[collection].empty:space?"This folder is empty":"No spaces available";
  $("folder-empty-hint").textContent=collection&&!inventory.length?COLLECTIONS[collection].hint:visible.length||filtered||!client?.canUpload(space?.id,stack.at(-1)?.id)?"":"Use New to add files, or drop them here.";
  $("clear-filters").hidden=!filtering();
  $("favorites-pill").hidden=collection==="starred"||!favorites.size&&!$("folder-favorites").checked;
  showView();controls();details.listed(inventory);
}
function clearDigest(){$("download-result").hidden=true;$("download-digest").textContent="";}
function clearDownload() {
  clearManage();
  clearPreview();
  transferController?.abort(); transferController=null; client?.clearContinuity();
  $("download-pause").hidden=true; $("download-resume").textContent="Resume-capable transfer";
  if(downloadUrl)URL.revokeObjectURL(downloadUrl);
  if(previewUrl)URL.revokeObjectURL(previewUrl);
  downloadUrl=previewUrl=null; selectedFile=null;$("viewer").replaceChildren();$("download-icon").replaceChildren();
  $("download-name").textContent="";$("download-facts").textContent="";$("download-status").textContent=""; $("download-hash").value="";clearDigest();$("download-check").open=false;
  $("download-save").hidden=true; $("download-save").removeAttribute("href"); $("download-save").removeAttribute("download");
  closeDialog("download-panel");
}
function reset(message="Disconnected.",kind="info",quiet=false) {
  const hadUpload=!!pendingUpload();batch=null;closeTray();
  if(writer.drop()){message+=" What you wrote last is in your downloads.";quiet=false;}
  bundling?.abort();bundling=null;$("bundle-panel").hidden=true;dropBundleUrl();
  uploadController?.abort();uploadController=null;$("upload-file").value="";$("upload-folder").value="";
  if(hadUpload){message+=" An unfinished upload was stopped; check the folder before trying again.";quiet=false;}

  clearDownload();clearSubtree();looks.clear();people=null;pins=null;recents=[];told=[];dash.clear();photos.clear();pictures.clear();starChanges=new Map();gone=new Map();collection=null;dropSelection();inventory=[];renderEntry=null;resetFilters();clearListingSummary();
  clearTimeout(renewal);renewal=null;account=null;stale=false;closeForever();closeDialog("folder-dialog");closeDialog("pins-dialog");
  for(const id of MENUS)if($(id).matches(":popover-open"))$(id).hidePopover();
  difference.hide();pair.stop();lastPair=null;details.reset();guide.reset();finder.reset();settings.reset();closeDialog("trash-ask");closeDialog("report-dialog");
  away.hide();generation++; client?.close(); client=null; stack=[];space=home=null;others=0;busy=false;views=new Map();at=null;
  $("entries").replaceChildren(); $("files-title").textContent="My files";renderPath();showQuota();showAccount();
  $("file-panel").hidden=true; showEntrance();
  $("access-token").value=""; $("test-writes").checked=false;$("new-folder-name").value="";controls();status(message,kind,quiet);
}
const ENDED="Your session ended. Sign in again.";
const endSession=()=>reset(signIn?ENDED:"Session expired or closed. Connect again.","negative");
// Offer provider sign-in where the host has it, otherwise the test session form.
function showEntrance(){
  $("welcome").hidden=false;
  $("signin-panel").hidden=!signIn;$("signin").disabled=false;
  $("connect-panel").hidden=!!signIn;
  $("disconnect-text").textContent=signIn?"Sign out":"Disconnect";
}
function showAccount(){
  const name=account?.name||"Signed in";
  $("account-name").textContent=name;$("account").textContent=account?.name?[...account.name][0].toUpperCase():"";
  if(!account?.name)$("account").innerHTML=glyph("user");
  $("account").setAttribute("aria-label","Account: "+name);delete $("account").dataset.photo;if(client)photos.wear($("account"),"me");
}
function openSession(token,writes={}){
  client=createGraphClient({origin:location.origin,token,authorize:currentToken,...writes});
  $("welcome").hidden=true;$("signin-panel").hidden=true;$("connect-panel").hidden=true;$("file-panel").hidden=false;showAccount();const opened=showSpaces(true);
  if(waitingLink){const id=waitingLink;waitingLink=null;opened.then(()=>openLink(id));}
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
    else reset(ENDED,"negative");
  }
}
let waitingLink=null;
async function start(){
  waitingLink=linkedItem(location.hash);
  const response=isSignInResponse(location.href)?location.href:null,returned=takeSession();
  // Remove the single-use code from the address and history before anything else.
  if(response||location.hash)history.replaceState(null,"",location.pathname);
  if(response)waitingLink=takeLink();
  try{signIn=await discoverSignIn({origin:location.origin});}
  catch(error){status(error.message,"negative");return;}
  showEntrance();
  if(!response){
    status(signIn?"Not signed in.":"Not connected.","info",true);
    // A reload loses the tokens but not the provider's session.
    if(signIn&&(returned||waitingLink))goToSignIn();
    return;
  }
  if(!signIn){status("Sign-in is not available here.","negative");return;}
  $("signin").disabled=true;status("Signing in…");
  try{account=await completeSignIn(signIn,response);rememberSession();openSession(account.accessToken,{accountWrites:true});scheduleRenewal();guide.welcome(account.subject);}
  catch(error){$("signin").disabled=false;status(error.message,"negative");}
}
async function goToSignIn(){
  $("signin").disabled=true;status("Opening the sign-in page…");
  if(waitingLink)keepLink(waitingLink);
  try{location.assign(await beginSignIn(signIn));}
  catch{$("signin").disabled=false;status("Sign-in could not be started.","negative");}
}
$("signin").addEventListener("click",goToSignIn);
function navigateAncestor(index){
  if(!client||busy||pendingUpload()||!space||!Number.isInteger(index)||index<0||index>=stack.length-1)return;
  stack=stack.slice(0,index+1);
  return showFolder();
}
function renderPath(){
  pair.head(stack);
  const list=$("folder-crumbs");
  list.replaceChildren();
  $("folder-path").hidden=!client||!space||stack.length<2;
  if(!client||!space||!stack.length)return;
  function crumb(name,action){
    const item=document.createElement("li");
    const label=document.createElement(action?"button":"span");
    label.dir="auto";label.textContent=name;
    if(action){
      label.type="button";
      label.addEventListener("click",()=>{if(list.contains(label)&&!busy&&!pendingUpload())action();});
    }else label.setAttribute("aria-current","location");
    item.append(label);list.append(item);
  }
  stack.forEach((folder,index)=>crumb(folder.name,index===stack.length-1?null:()=>navigateAncestor(index)));
  list.scrollLeft=list.scrollWidth;
}
function controls() {
  const pending=uploadControls(),locked=busy||pending;
  workspaceControls();subtreeControls();navigationControls(locked);
  $("folder-crumbs").querySelectorAll("button").forEach(button=>button.disabled=locked);
  if(pending)for(const id of ["new-button","subtree-run"])$(id).disabled=true;
  manageControls(locked);selectionControls(locked);
  difference.controls(locked);details.controls(!!client&&collection!=="dashboard"&&!settings.on()&&!writer.on()&&!difference.on()&&!!(space||collection)&&!!stackOrList(),locked);
  guide.look();
  $("file-panel").setAttribute("aria-busy",String(busy));
  $("entries").querySelectorAll("button").forEach(b=>b.disabled=locked);
  pairControls(locked);
  for(const id of ["download-plain","download-hash","download-verify","download-resume"])$(id).disabled=busy;
  $("download-pause").disabled=!transferController;
  for(const id of ["folder-search","folder-favorites","clear-filters"])$(id).disabled=collection!=="dashboard"&&!settings.on()&&!writer.on()&&(busy||!renderEntry);
  for(const id of ["sort-open","filter-open"])$(id).disabled=busy||!client;
}

// Browser history: Back returns to the folder that was open before.
function remember(){
  if(returning)return;
  const view={space,stack:[...stack],collection,pair:pair.snapshot()},active=client;
  const add=()=>{
    if(client!==active)return;
    const next={view:++viewNumber,at:(at?.at??-1)+1};views.set(next.view,view);
    try{at?history.pushState(next,""):history.replaceState(next,"");at=next;}catch{}
  };
  // Not before the entry of a closed menu is gone, which would take this one along.
  if(dropping)dropping.then(add);else add();
}
addEventListener("popstate",async event=>{
  const target=event.state,open=overlay();
  if(!client||!at||!target)return;
  if(target.view===at.view){
    at=target;
    if(open&&!target.over&&!dropping){if(DIALOGS.includes(open))closeDialog(open);else if(open==="guide"){if(guide.back())overlayChanged();}else if(open==="lens"){if(details.back())overlayChanged();else details.close();}else if(open==="settings"){if(settings.back())overlayChanged();else settings.close(true);}else if(open==="writer")writer.leave().then(()=>overlayChanged());else if(open==="compare")endCompare();else if(open==="select-bar")endSelection();else $(open).hidePopover();}
    if(!open)overlayChanged();
    return;
  }
  const view=views.get(target.view);
  if(open||busy||pendingUpload()||!view){
    // Not now. An upload or a running change is not left behind.
    const distance=at.at-target.at;if(distance)history.go(distance);
    return;
  }
  at=target;returning=true;
  try{
    if(view.collection)await showCollection(view.collection);
    // The list of spaces forgets what others share; it is read again.
    else if(view.space?.received&&!client.knowsFolder(view.space.id,view.stack.at(-1).id))await showCollection("shared");
    else if(view.space){applyPair(view.pair);space=ownSpace(view.space);stack=[...view.stack];await showFolder();}
    else await showSpaces();
  }finally{returning=false;}
  // The entry of something that is closed by now takes no extra step.
  overlayChanged();
});
// A page of its own for a broken connection, in place of a list that could not be read.
const away=createAway({parts:{page:$("away"),title:$("away-title"),text:$("away-text"),button:$("away-again")}});
// Says so early when the browser knows that there is no network.
const CUT=2500;
async function load(title,fn,render,collectionNext=null,again=null) {
  if(!client || busy || pendingUpload()) return;
  const current=++generation, active=client;
  pictures.restart();collection=collectionNext;dropSelection();
  details.forget();clearDownload();clearSubtree();stale=false;dash.clear();inventory=[];renderEntry=null;resetFilters();$("upload-file").value="";$("upload-folder").value="";$("new-folder-name").value="";clearListingSummary();
  busy=true; listNode().replaceChildren(); $("files-title").textContent=title;renderPath();controls();status("Loading…","info",true);
  const byItself=away.quiet(),unread=()=>{listNode().replaceChildren();dash.clear();away.show(again);};
  if(!byItself){away.hide();showView();collectionNext==="dashboard"?dash.wait():listNode().append(...outlines());}
  const cut=setTimeout(()=>{if(again&&current===generation&&client===active&&busy&&navigator.onLine===false&&!away.shown())unread();},CUT);
  $("folder-search").placeholder=searchHint(space||collection&&collection!=="dashboard"?title:"");
  try {
    const records=await fn(active);
    if(current!==generation||client!==active)return;
    const waited=away.shown();away.hide();listNode().replaceChildren();
    $("files-title").textContent=title;render(records);
    status(count(records.length,"item")+" in "+title,"info",true);
    if(!settings.on()&&(!waited||!byItself||document.activeElement===document.body)){titleNode().focus({preventScroll:true});toTop();}return true;
  } catch(error) {
    if(current!==generation||client!==active)return;
    if(error.code==="session"){endSession();return;}
    // What was not reached gets its own page; an answer that says no is told as before.
    if(error.away&&again){unread();status(awayText(navigator.onLine!==false).join(". "),"negative",true);}
    else{away.hide();listNode().replaceChildren();dash.clear();status(error.message||"This could not be loaded.","negative");}
  } finally {
    clearTimeout(cut);
    if(current===generation&&client===active){busy=false;controls();}
  }
}
// Without the end of a known kind of file, if the person wants that. The symbol tells the
// kind, a screen reader still says all of it, and an unknown end always stays.
function showName(node,record){
  const end=prefs.get("ends")?"":knownEnd(record);if(!end)return;
  const rest=document.createElement("span");rest.className="drive-hidden";rest.textContent=end;node.replaceChildren(record.name.slice(0,-end.length),rest);node.title=record.name;
}
function openPart(record,action,when,size=""){
  const open=document.createElement(action?"button":"div");open.className="drive-open";
  if(action){open.type="button";open.addEventListener("click",action);}
  const parts=[["drive-name",record.name],["drive-when",when],["drive-size",size]].map(([name,text])=>{
    const part=document.createElement("span");part.className=name;part.textContent=text;return part;
  });
  parts[0].dir="auto";if(record.kind==="file")showName(parts[0],record);open.append(typeIcon(fileType(record),shownLook(looks,record)),...parts);return open;
}
function entryLine(...parts){const line=document.createElement("div");line.className="drive-entry";line.setAttribute("role","listitem");line.append(...parts);return line;}
function row(record,action) {
  if(pair.on()){
    const line=pair.row(record,{pick:event=>pickLine(record,event),act:action&&(event=>{
      if(event.ctrlKey||event.metaKey||event.shiftKey)pickLine(record,event);else if(details.beside()&&event.detail&&!details.shows(record.id))details.open(record);else action();}),
      menu:(button,event)=>{if(!hold)openMenu(button,record,action,event);}});
    lines.set(record.id,line);if(action)openings.set(record.id,action);markLine(record.id);markShown(record.id,details.shows(record.id));listNode().append(line);return;
  }
  const picking=selecting&&record.kind!=="space",where=collection?[spaceLabel(spaceNamed(record.space)),...record.path].join(" / "):"";
  const open=openPart(record,picking?event=>pickLine(record,event):action&&(event=>{if(record.kind!=="space"&&(event.ctrlKey||event.metaKey||event.shiftKey)&&maySelect())startSelection(record);else if(details.beside()&&event.detail&&!details.shows(record.id))details.open(record);else action();}),
    record.kind==="space"?"":COLLECTIONS[collection]?.about?COLLECTIONS[collection].about(record):collection==="starred"?"in "+where:collection?[shortDate(record.modified),where].filter(Boolean).join(" · "):shortDate(record.modified),record.kind==="file"&&record.size!==null?formatSize(record.size):"");
  if(record.modified)open.querySelector(".drive-when").title=new Date(record.modified).toLocaleString();
  const line=entryLine(open);
  if(collection)open.querySelector(".drive-when").dir="auto";
  if(picking)pickable(open);
  if(record.kind!=="space"){lines.set(record.id,line);markLine(record.id);markShown(record.id,details.shows(record.id));if(action)openings.set(record.id,action);}
  if(hasPicture(record)&&action){
    const node=open.querySelector(".drive-icon");
    pictures.add(node,record,gridView?[448,320]:[128,128],url=>{
      const image=document.createElement("img");image.alt="";image.draggable=false;
      image.addEventListener("load",()=>node.replaceChildren(image),{once:true});image.src=url;
    });
  }
  if(record.kind==="space"){$("entries").append(line);return;}
  const tools=document.createElement("div");tools.className="drive-entry-tools";
  if(record.starred&&!selecting){
    const star=document.createElement("button");star.type="button";star.className="gc-button gc-button--quiet drive-star";
    star.innerHTML=glyph("star",20);star.setAttribute("aria-label","Remove star: "+record.name);
    star.disabled=!client.canStar(spaceOf(record),record.id);star.addEventListener("click",()=>switchStar(record));tools.append(star);
  }
  const more=document.createElement("button");more.type="button";more.className="gc-button gc-button--quiet drive-manage";
  more.innerHTML=glyph("more");more.setAttribute("aria-label","Actions for "+record.name);
  more.addEventListener("click",event=>openMenu(more,record,action,event));
  holdable(line,record,event=>openMenu(more,record,action,event));
  if(!selecting)tools.append(more);
  line.append(tools);
  $("entries").append(line);
}
const switchStar=record=>changeStars([record],!record.starred);
async function changeStars(records,on){
  if(busy||!client||pendingUpload()||!records.length)return;
  const active=client,current=++generation,many=records.length>1,changed=new Map();
  let text="",kind="positive";
  busy=true;controls();
  try{
    for(const record of records){
      if(many)status((on?"Starring ":"Removing stars: ")+(changed.size+1).toLocaleString()+" of "+records.length.toLocaleString()+"…");
      const place=spaceOf(record);
      await active.setStar(place,record.id,on);
      if(current!==generation||client!==active)return;
      changed.set(record.id,Object.freeze({...record,starred:on,space:place,path:record.path??stack.slice(1).map(s=>s.name)}));
    }
  }catch(error){
    if(current!==generation||client!==active)return;
    if(error.code==="session"){endSession();return;}
    text=(many?changed.size.toLocaleString()+" of "+records.length.toLocaleString()+" changed. ":"")+(error.message||"The star could not be changed.");kind="negative";
  }finally{if(current===generation&&client===active)busy=false;}
  for(const [id,record] of changed)starChanges.set(id,{at:Date.now(),record});
  inventory=inventory.flatMap(r=>!changed.has(r.id)?[r]:collection==="starred"?on?[changed.get(r.id)]:[]:[Object.freeze({...r,starred:on})]);
  if(kind==="positive"){
    text=many?(on?"Starred: ":"Stars removed: ")+count(records.length,"item"):(on?"Starred: ":"Star removed: ")+records[0].name;
    dropSelection();
  }
  if(changed.size)repaint();else controls();
  status(text,kind);((!selecting&&!many&&manageButton(records[0].name))||titleNode()).focus({preventScroll:true});
}

// Choosing several items
const selectable=()=>!!client&&!client.pickedItem()&&collection!=="dashboard"&&!!renderEntry&&shown.some(r=>client.canStar(spaceOf(r),r.id)||client.canBundle([{space:spaceOf(r),id:r.id}]));
const maySelect=()=>!busy&&!pendingUpload()&&selectable();
const chosen=()=>shown.filter(r=>marked.has(r.id));
function markLine(id){
  const line=lines.get(id);if(!line)return;
  line.toggleAttribute("data-selected",marked.has(id));
  if(selecting||pair.on())line.querySelector(pair.on()?".drive-check":".drive-open").setAttribute("aria-checked",String(marked.has(id)));
}
function dropSelection(){
  if(pair.on()){marked.clear();anchor=null;}
  if(!selecting)return;
  selecting=false;marked.clear();anchor=null;overlayChanged();
}
function startSelection(record=null){
  if(selecting||pair.on()||!maySelect())return;
  selecting=true;marked.clear();anchor=record?.id??null;if(record)marked.add(record.id);
  repaint();overlayChanged();hideToast();
  (lines.get(record?.id)?.querySelector(".drive-open")??$("select-end")).focus({preventScroll:true});
}
function endSelection(){
  if(!selecting)return;
  const last=anchor;dropSelection();$("title-bar").hidden=false;repaint();
  (lines.get(last)?.querySelector(".drive-manage,.drive-actions > button")??titleNode()).focus({preventScroll:true});
}
// With Shift, everything between the last chosen item and this one.
function pickLine(record,event=null){
  if(busy||!(selecting||pair.on()))return;
  const from=shown.findIndex(r=>r.id===anchor),to=shown.findIndex(r=>r.id===record.id);
  if(event?.shiftKey&&from>=0)for(const r of shown.slice(Math.min(from,to),Math.max(from,to)+1))marked.add(r.id);
  else if(!marked.delete(record.id))marked.add(record.id);
  anchor=record.id;for(const id of lines.keys())markLine(id);
  selectionControls(false);pairControls(false);
}
function selectionControls(locked){
  $("select-start").hidden=selecting||!selectable();$("pair-toggle").hidden=!pair.on()&&(selecting||!space||!stack.length||!pair.fits());
  $("select-start").disabled=locked;$("select-bar").hidden=!selecting;
  if(!selecting){$("title-bar").hidden=false;return;}
  const records=chosen(),none=!records.length,folder=stack.at(-1)?.id;
  // The folder decides what may be changed; a list from everywhere only has stars.
  const changeable=!!space&&!!client?.canCreateFolder(space.id,folder),all=records.length===shown.length;
  $("select-number").textContent=records.length.toLocaleString();
  $("select-all-text").textContent=all&&!none?"none":"all";$("title-bar").hidden=true;$("select-all").setAttribute("aria-label",all&&!none?"Select none":"Select all");
  const remove=!none&&records.every(r=>r.starred);
  $("select-star-text").textContent=remove?"Remove stars":"Star";$("select-star").setAttribute("aria-label",remove?"Remove stars":"Star");$("select-star").title=remove?"Remove stars":"Star";
  $("select-star").toggleAttribute("data-on",remove);
  $("select-move").hidden=$("select-delete").hidden=!changeable&&!(locked&&!!space);
  for(const id of ["select-end","select-all"])$(id).disabled=locked;
  $("select-star").hidden=!!space?.received||collection==="shared";
  $("select-download").disabled=locked||none||!client?.canBundle(records.map(r=>({space:spaceOf(r),id:r.id})));
  $("select-star").disabled=locked||none||!records.every(r=>client?.canStar(spaceOf(r),r.id));
  for(const id of ["select-move","select-delete"])$(id).disabled=locked||none||!records.every(r=>client?.canChange(space?.id,folder,r.id));
}
function pickable(open){
  open.setAttribute("role","checkbox");
  const mark=document.createElement("span");mark.className="drive-mark";mark.innerHTML=glyph("check",16);mark.setAttribute("aria-hidden","true");open.append(mark);
}
// A long press on a touch screen begins to choose items; a right click opens the
// menu, where there is one. Not every browser reports a long press by itself.
function holdable(line,record,menu=null,act=chooseByHold){
  line.addEventListener("contextmenu",event=>{
    const touch=event.pointerType?event.pointerType==="touch":!matchMedia("(hover:hover)").matches;
    if(touch){event.preventDefault();act(record);}
    else if(menu&&!selecting){event.preventDefault();menu(event);}
  });
  line.addEventListener("pointerdown",event=>{
    dropHold();if(event.pointerType!=="touch"||!event.isPrimary)return;
    hold={x:event.clientX,y:event.clientY,timer:setTimeout(()=>act(record),500)};
  });
}
let hold=null,held=0;
function dropHold(){clearTimeout(hold?.timer);hold=null;}
function chooseByHold(record){
  dropHold();if(pair.on()){held=performance.now()+1500;pickLine(record);return;}
  if(!selecting&&!maySelect())return;
  // Lifting the finger is not another tap.
  held=performance.now()+1500;
  if(!selecting)startSelection(record);else if(!marked.has(record.id))pickLine(record);
}
addEventListener("pointermove",event=>{if(hold&&Math.hypot(event.clientX-hold.x,event.clientY-hold.y)>10)dropHold();});
for(const type of ["pointerup","pointercancel"])addEventListener(type,()=>{dropHold();if(held)held=performance.now()+400;});
for(const id of ["entries","settings-body"])$(id).addEventListener("click",event=>{if(held>performance.now()){event.stopPropagation();event.preventDefault();}held=0;},true);
$("select-start").addEventListener("click",()=>startSelection());
$("select-end").addEventListener("click",()=>endSelection());
$("select-all").addEventListener("click",()=>{
  if(busy||!selecting)return;
  const all=chosen().length===shown.length;marked.clear();if(!all)for(const r of shown)marked.add(r.id);
  for(const id of lines.keys())markLine(id);selectionControls(false);
});
$("select-star").addEventListener("click",()=>{const records=chosen(),on=!records.every(r=>r.starred);changeStars(records.filter(r=>!!r.starred!==on),on);});
$("select-move").addEventListener("click",()=>{
  if(busy||!space)return;
  try{
    const records=chosen(),folder=stack.at(-1).id;
    if(records.length===1)client.pickItem(space.id,folder,records[0].id);else client.pickItems(space.id,folder,records.map(r=>r.id));
  }catch(error){status(error.message,"negative");return;}
  dropSelection();repaint();$("move-panel").scrollIntoView({block:"nearest"});$("move-cancel").focus();
});
$("select-delete").addEventListener("click",()=>{
  const records=chosen(),ids=records.map(r=>r.id);if(!ids.length)return;
  askTrash(records,()=>changeMany("Moving to trash",space?.received?"moved to the trash of "+space.name:"moved to trash",async(c,s,f,tell)=>{
    const result=await c.deleteItems(s,f,ids,undefined,tell);leave(ids.filter(id=>!result.left.some(i=>i.id===id)));return result;
  }));
});
$("select-download").addEventListener("click",()=>downloadTogether(chosen()));
function dropBundleUrl(){if(bundleUrl)URL.revokeObjectURL(bundleUrl);bundleUrl=null;}
function saveBlob(blob,name){
  dropBundleUrl();bundleUrl=URL.createObjectURL(blob);
  const link=document.createElement("a");link.href=bundleUrl;link.download=name;link.click();
  const given=bundleUrl;setTimeout(()=>{if(bundleUrl===given)dropBundleUrl();},60000);
}
// Several items or a folder become one ZIP file; a single file stays as it is.
async function downloadTogether(records){
  if(busy||!client||pendingUpload()||!records.length)return;
  const active=client,current=++generation,still=()=>current===generation&&client===active;
  const [first]=records,single=records.length===1,plain=single&&first.kind==="file";
  const name=plain?safeDownloadName(first.name):cleanName(single?first.name:$("files-title").textContent+" - "+count(records.length,"item"))+".zip";
  const controller=bundling=new AbortController(),{signal}=controller,panel=$("bundle-status"),bar=$("bundle-progress");
  clearDownload();closeTray();dropBundleUrl();busy=true;
  $("bundle-panel").hidden=false;$("bundle-name").textContent=name;panel.textContent="Looking what is inside…";bar.removeAttribute("value");
  keepAwake(true);controls();status("Preparing the download…","info",true);
  let text="",kind="positive";
  try{
    const plan=await active.planBundle(records.map(r=>({space:spaceOf(r),id:r.id})),signal);
    const files=plan.filter(e=>!e.folder).length;
    const download=(entry,tell)=>active.download(entry.space,entry.id,signal,tell).then(r=>r.blob);
    const tell=p=>{
      if(!still())return;
      bar.max=Math.max(1,p.total);bar.value=p.total?p.received:0;
      panel.textContent=p.waiting?"Connection lost. Trying again…":(files>1?p.file.toLocaleString()+" of "+p.files.toLocaleString()+" files · ":"")+formatSize(p.received)+" of "+formatSize(p.total);
    };
    const blob=plain?await download(plan[0],p=>tell({file:1,files:1,received:p.received,total:first.size,waiting:p.waiting})):await buildBundle(plan,{download,signal,wait:ms=>waitForNetwork(ms,signal),onProgress:tell});
    if(!still())return;
    saveBlob(blob,name);
    // The browser has taken it by then; the memory is needed again.
    text="Downloaded: "+name+" ("+(plain?"":count(files,"file")+", ")+formatSize(blob.size)+").";
  }catch(error){
    if(!still())return;
    if(error.code==="session"){endSession();return;}
    if(signal.aborted){text="Download cancelled.";kind="info";}else{text=error.message||"The download failed.";kind="negative";}
  }finally{
    if(still()){bundling=null;busy=false;$("bundle-panel").hidden=true;if(kind==="positive"&&selecting){dropSelection();repaint();}else controls();}
    keepAwake(false);
  }
  if(still())status(text,kind);
}
$("bundle-cancel").addEventListener("click",()=>bundling?.abort());
addEventListener("keydown",event=>{
  if(event.key==="Escape"&&selecting&&!busy&&overlay()==="select-bar"){event.preventDefault();endSelection();}
});
const someNames=items=>items.slice(0,3).map(i=>"“"+i.name+"”").join(", ")+(items.length>3?" and "+(items.length-3).toLocaleString()+" more":"");
function tellResult({done,left},what){
  const total=done+left.length;
  return left.length?{text:done.toLocaleString()+" of "+count(total,"item")+" "+what+". Left: "+someNames(left)+". "+left[0].problem,kind:"negative"}:{text:count(total,"item")+" "+what+".",kind:"positive"};
}
// Changes several items and tells which ones were left, and why.
function changeMany(doing,done,action){
  keepAwake(true);
  return runChange(doing+"…",async(c,s,f,still)=>{
    return tellResult(await action(c,s,f,p=>{if(still())status(doing+" "+p.done.toLocaleString()+" of "+p.total.toLocaleString()+"…");}),done);
  }).finally(()=>keepAwake(false));
}
const manageButton=name=>[...$("entries").querySelectorAll(".drive-manage")].find(b=>b.getAttribute("aria-label")==="Actions for "+name);
// One menu serves all rows; it is bound to a row while it is open.
let rowMenu=null;
function openMenu(button,record,action,event){
  if(busy||pendingUpload()||rowMenu?.button===button)return;
  rowMenu?.menu.dispose();rowMenu=null;
  const changeable=!!space&&!!client?.canChange(space.id,stack.at(-1)?.id,record.id),actions={
    open:action,write:mayEdit(record)&&(()=>{if(details.over())details.close();openWriter(record);}),download:client?.canBundle([{space:spaceOf(record),id:record.id}])&&(()=>downloadTogether([record])),rename:changeable&&(()=>openRename(record)),move:changeable&&!pair.on()&&(()=>startMove(record)),
    star:client?.canStar(spaceOf(record),record.id)&&(()=>switchStar(record)),color:!!space&&!!client?.canLook(space.id,stack.at(-1)?.id,record.id)&&(()=>openLook(record)),
    pin:record.kind==="folder"&&spaceOf(record)===home?.id&&client?.canUseTrash(home.id)&&(()=>switchPin(record)),
    replace:changeable&&client.canReplace(space.id,stack.at(-1).id,record.id)&&(()=>pickReplacement(record)),
    versions:client?.canListVersions(spaceOf(record),record.id)&&(()=>openVersions(record)),
    share:client?.canShare(spaceOf(record),record.id)&&(()=>openShare(record)),details:button.closest("#lens")?null:()=>details.open(record),
    show:collection&&collection!=="shared"&&(()=>openCollected(record,false)),select:!pair.on()&&maySelect()&&(()=>startSelection(record)),
    delete:changeable&&(()=>askTrash([record],()=>runChange("Moving to trash…",async(c,s,f)=>{await c.deleteItem(s,f,record.id);leave([record.id]);return trashText(record.name);}))),
  };
  $("item-menu-name").textContent=record.name;
  $("item-star").textContent=record.starred?"Remove star":"Star";$("item-pin").textContent=pins?.includes(record.id)?"Take off the dashboard":"Pin to the dashboard";
  for(const item of $("item-menu").querySelectorAll("[data-act]"))item.hidden=!actions[item.dataset.act];
  $("item-menu").querySelector("hr").hidden=!changeable;
  const menu=initActionMenu(button,$("item-menu"),{onSelect:item=>{
    const run=actions[item.dataset.act];menu.close(true);
    // What leads back to the files closes the details which lie over them.
    if(details.over()&&["move","select","show","delete","replace"].includes(item.dataset.act))details.close();
    run?.();
  }});
  rowMenu={button,menu};
  if(event?.type==="contextmenu")menu.openAt(event.clientX,event.clientY);else menu.open();
}
$("item-menu").addEventListener("toggle",event=>{
  // After the menu has given the focus back.
  if(event.newState==="closed")setTimeout(()=>{if(rowMenu&&!$("item-menu").matches(":popover-open")){rowMenu.menu.dispose();rowMenu=null;}});
});
for(const node of $("new-menu").querySelectorAll("[data-type]"))node.replaceWith(typeIcon(node.dataset.type));
initActionMenu($("new-button"),$("new-menu"),{onSelect(item){
  startNew(item.dataset.act);
}});
// From the dashboard, what is new goes to the top of the own files.
async function startNew(act){
  if(["folder","text","mark"].includes(act)&&collection==="dashboard"&&!await openSpace(home))return;
  if(act==="mark"){setTimeout(()=>{if(!busy){$("mark-error").textContent="";$("mark-name").value="";openDialog("mark-dialog");$("mark-name").focus();}});return;}
  if(act==="text"){setTimeout(()=>{if(!busy){$("text-error").textContent="";$("text-name").value="";textHint();openDialog("text-dialog");$("text-name").focus();}});return;}
  if(act==="folder")setTimeout(()=>{if(!busy){$("folder-error").textContent="";$("new-folder-name").value="";openDialog("folder-dialog");}});
  else $(act==="files"?"upload-file":"upload-folder").click();
}

const textKind=()=>$("text-form").elements["text-kind"].value,textHint=()=>{$("text-hint").textContent=textKind()==="markdown"?"Headings, lists and links are written as simple signs. Its end is .md.":"Its end is .txt.";};
$("text-form").addEventListener("change",textHint);
$("text-form").addEventListener("submit",event=>{event.preventDefault();begin("text",textKind());});
$("mark-form").addEventListener("submit",event=>{event.preventDefault();begin("mark","mark");});
function begin(form,kind){
  const typed=$(form+"-name").value,name=documentName(typed,kind),folder=stack.at(-1),wrong=$(form+"-error");
  if(busy||!folder||!client?.canUpload(space?.id,folder.id))return;
  try{validateFolderName(name);}catch{wrong.textContent="This name does not work on every device. Try another one.";return;}
  if(inventory.some(r=>nameKey(r.name)===nameKey(name))){wrong.textContent="There is already something with this name here.";return;}
  closeDialog(form+"-dialog");writer.create({place:{space:space.id,folder:folder.id},name,text:firstText(typed,kind)});
}
async function showSpaces(first=false) {
  if(busy||pendingUpload())return;
  dropPair();space=null;stack=[];
  const done=await load("Spaces",c=>c.listSpaces(),records=>{
    known=records;home=records.find(r=>r.personal)??null;
    others=records.filter(r=>!r.personal&&!r.virtual).length;showQuota();
    if(first&&home)return;
    inventory=records.filter(r=>!r.virtual).map(r=>({...r,name:spaceLabel(r),kind:"space"}));
    renderEntry=record=>row(record,()=>openSpace(records.find(r=>r.id===record.id)));repaint();
  },null,()=>showSpaces(first));
  if(!done)return;
  if(first&&home)return showCollection("dashboard");
  remember();return true;
}
let known=[];
const spaceNamed=id=>known.find(s=>s.id===id)??home;
const withWhom=people=>people.length?"with "+people.slice(0,2).map(p=>p.name).join(", ")+(people.length>2?" and "+(people.length-2).toLocaleString()+" more":""):"";
const COLLECTIONS={
  dashboard:{nav:"go-dash",title:"Dashboard",list:c=>readDash(c)},
  starred:{nav:"go-starred",title:"Starred",list:c=>c.listStarred(),empty:"Nothing is starred yet",hint:"Choose Star in the ⋯ menu of a file or folder to find it here."},
  recent:{nav:"go-recent",title:"Recent",list:c=>c.listRecent(),empty:"No files yet",hint:"Files you add or change show up here a moment later."},
  shared:{nav:"go-shared",title:"Shared with me",list:c=>c.listShared(),empty:"Nobody shares anything with you yet",hint:"What others share with you appears here.",about:r=>"from "+r.by+" · "+(r.edit?"can change":"can view")},
  sharing:{nav:"go-shared",title:"Shared by me",list:c=>c.listSharedByMe(),empty:"You do not share anything",hint:"Choose Share in the ⋯ menu of a file or folder.",about:r=>withWhom(r.people)},
};
// The starred, shared or last changed items of all spaces.
async function showCollection(kind){
  if(!home||busy||pendingUpload())return;
  dropPair();space=null;stack=[];const again=views.get(at?.view)?.collection===kind;
  const starredOnly=kind==="starred";
  const done=await load(COLLECTIONS[kind].title,COLLECTIONS[kind].list,records=>{
    if(kind==="dashboard"){inventory=records;renderEntry=()=>{};repaint();return;}
    for(const [id,{at:when}] of starChanges)if(Date.now()-when>60000)starChanges.delete(id);
    for(const [id,when] of gone)if(Date.now()-when>60000)gone.delete(id);
    const more=records.more;records=records.filter(r=>!gone.has(r.id));
    inventory=starredOnly?[...records.filter(r=>!starChanges.has(r.id)),...[...starChanges.values()].map(c=>c.record).filter(r=>r.starred)]:
      records.map(r=>starChanges.has(r.id)?Object.freeze({...r,starred:starChanges.get(r.id).record.starred}):r);
    renderEntry=record=>row(record,record.kind==="folder"?()=>openCollected(record,true):client.canDownload(record.space,record.id)?()=>selectDownload(record):()=>openCollected(record,false));repaint();if(records.some(r=>r.kind==="folder"))readLooks(records);
    if(starredOnly&&more)status("Only the first 500 starred items are shown.");
  },kind,()=>showCollection(kind));
  if(done&&!again)remember();
  return done;
}
// Opens a collected folder, or the folder that a collected item is in.
async function openCollected(record,inside){
  // A folder of somebody else is opened by itself: what it is in stays hidden.
  if(record.origin?.received){if(busy||pendingUpload())return;space=record.origin;stack=[{id:record.id,name:record.name}];return showFolder();}
  const target=spaceNamed(record.space);if(busy||!client||!target||pendingUpload())return;
  const active=client,current=++generation,kind=collection;busy=true;controls();status("Opening…","info",true);
  let trail;
  try{trail=await active.findPath(target.id,record.path);}
  catch(error){
    if(current!==generation||client!==active)return;
    if(error.code==="session"){endSession();return;}
    busy=false;await (kind?showCollection(kind):space?showFolder():showSpaces());status(error.message||"This could not be opened.","negative");return;
  }
  if(current!==generation||client!==active)return;
  busy=false;space=target;stack=[{id:target.root,name:spaceLabel(target)},...trail,...(inside?[{id:record.id,name:record.name}]:[])];
  // The way to it was looked up by name, so its folder has been listed.
  return showFolder();
}
function openSpace(target){
  if(!target||busy||pendingUpload())return;
  space=target;stack=[{id:target.root,name:spaceLabel(target)}];return showFolder();
}
const folderRow=selected=>record=>{
  const traversable=record.kind==="folder"&&!stack.some(s=>s.id===record.id)&&stack.length<64;
  row(record,traversable?()=>{stack.push({id:record.id,name:record.name});showFolder();}:
    client.canDownload(selected.id,record.id)?()=>selectDownload(record):null);
};
const pairKey=p=>p?p.side+" "+p.rest.stack.at(-1)?.id:"";
async function showFolder() {
  if(!space||!stack.length||busy||pendingUpload())return;
  const selected=space,folder=stack.at(-1),before=views.get(at?.view);
  const same=before&&before.space?.id===selected.id&&before.stack.length===stack.length&&before.stack.at(-1)?.id===folder.id&&pairKey(before.pair)===pairKey(pair.snapshot());
  const done=await load(folder.name,async c=>{
    const kept=keepMark(c,selected.id,folder.id),seen=folderLooks(c,selected.id,folder.id),records=await c.listChildren(selected.id,folder.id);await kept;await seen;
    // Read again: what happened here may have changed the other side as well.
    if(pair.on()&&(same||!pair.rest.inventory))await readRest(c);
    return records;
  },records=>{inventory=records;renderEntry=folderRow(selected);repaint();if(pair.on()){pair.showRest();controls();}},null,()=>showFolder());
  if(done&&!same)remember();
  if(done&&same&&difference.on())await compare(true);
  return done;
}

// What is open keeps itself up to date: when the page is looked at again, when the network
// is back, and once a minute. A mark of the folder tells if anything changed in it. Only
// then it is read again, and nothing jumps or loses what is typed, chosen or focused.
const FRESH=60000;
// The mark of each open folder from when it was read.
const marks=new Map();let freshening=false;
const keepMark=(c,spaceId,id)=>{marks.delete(id);return c.folderMark(spaceId,id).then(mark=>{if(client===c)marks.set(id,mark);},()=>{});};
const settled=()=>!!client&&!away.shown()&&!!space&&!!stack.length&&!collection&&!document.hidden&&!settings.on()&&!writer.on()&&!busy&&!pendingUpload()&&!selecting&&!client.pickedItem()&&!DIALOGS.some(id=>$(id).open)&&!MENUS.some(id=>$(id).matches(":popover-open"))&&!guide.isOpen();
async function freshen(){
  if(freshening||!settled())return;
  const active=client,view=generation,mine=space,folder=stack.at(-1),beside=pair.on()?pair.rest:null;
  const same=()=>client===active&&generation===view&&stack.at(-1)===folder&&settled();
  freshening=true;
  try{
    const now=new Map([[folder.id,await active.folderMark(mine.id,folder.id)]]);
    if(beside)now.set(beside.stack.at(-1).id,await active.folderMark(beside.space.id,beside.stack.at(-1).id));
    if(!same())return;
    for(const id of marks.keys())if(!now.has(id))marks.delete(id);
    const changed=[...now].some(([id,mark])=>marks.has(id)&&marks.get(id)!==mark);
    for(const [id,mark] of now)if(!marks.has(id))marks.set(id,mark);
    if(!changed)return;
    // The looks come first, because nothing is locked for them.
    await folderLooks(active,mine.id,folder.id);if(!same())return;
    // Nothing is locked meanwhile. What is clicked is done right after, so no click is lost.
    const at=document.activeElement,held=[...openings.keys(),...lines.keys()].find(id=>lines.get(id)?.contains(at)),part=held?[...lines.get(held).querySelectorAll("button,a,input")].indexOf(at):-1;
    busy=true;const clicks=clicked=[];
    try{
      const records=await active.listChildren(mine.id,folder.id);if(client!==active||generation!==view)return;
      if(pair.on())await readRest(active);
      if(client!==active||generation!==view)return;
      const page=scrollY,frame=$("file-panel").scrollTop;
      inventory=records;repaint();if(pair.on())pair.showRest();
      for(const [id,mark] of now)marks.set(id,mark);
      scrollTo(0,page);$("file-panel").scrollTop=frame;
    }finally{
      clicked=null;
      if(client===active&&generation===view){
        busy=false;controls();
        if(document.activeElement===document.body){if(!held)at.focus?.({preventScroll:true});else lines.get(held)?.querySelectorAll("button,a,input")[part]?.focus({preventScroll:true});}
        for(const {node,id,place} of clicks)(node.isConnected?node:lines.get(id)?.querySelectorAll("button,a,input")[place])?.click();
      }
    }
  }catch(error){
    // Whoever works on finds out by that. A folder that is gone is said when it is opened.
    if(error.code==="session"&&client===active)endSession();
  }finally{freshening=false;}
}
// The clicks while an open folder is read again, in their order. A row can be a new one afterwards.
let clicked=null;
document.addEventListener("click",event=>{
  const node=clicked&&event.target.closest?.("button,a,input");if(!node)return;
  event.preventDefault();event.stopImmediatePropagation();
  const id=[...lines.keys()].find(key=>lines.get(key)?.contains(node));clicked.push({node,id,place:id?[...lines.get(id).querySelectorAll("button,a,input")].indexOf(node):-1});
},true);
document.addEventListener("visibilitychange",()=>{freshen();});
for(const name of ["focus","online"])addEventListener(name,()=>{freshen();});
setInterval(freshen,FRESH);

// Two folders side by side. What is open here is the active side.
let lastPair=null;
const ownSpace=s=>s.id===home?.id?home:s;
async function readRest(c){
  const {rest}=pair;
  try{const kept=keepMark(c,rest.space.id,rest.stack.at(-1).id);await folderLooks(c,rest.space.id,rest.stack.at(-1).id);rest.inventory=await c.listBeside(rest.space.id,rest.stack.at(-1).id);await kept;}
  catch(error){
    if(error.code==="session")throw error;
    // It may be gone. The top of the same place takes its room.
    rest.stack=rest.stack.slice(0,1);
    try{rest.inventory=await c.listBeside(rest.space.id,rest.stack[0].id);}catch(again){if(again.code==="session")throw again;rest.inventory=[];}
  }
}
// Leaves the view without drawing the page again.
function dropPair(){
  if(!pair.on())return;
  const compared=difference.on();difference.hide();
  lastPair=pair.snapshot().rest;marked.clear();anchor=null;pair.stop();client?.dropBeside();if(compared)overlayChanged();
}
function applyPair(wanted){
  if(!wanted||!pair.fits()){dropPair();return;}
  dropPair();pair.start({space:ownSpace(wanted.rest.space),stack:[...wanted.rest.stack]},wanted.side);
}
async function togglePair(){
  if(pair.on()){dropPair();renderPath();if(renderEntry)repaint();else controls();remember();$("pair-toggle").focus();return;}
  if(busy||pendingUpload()||!client||!space||!stack.length||!renderEntry||!pair.fits())return;
  const top=home??(space.received?null:space);
  dropSelection();clearSubtree();client.dropPicked();$("entries").replaceChildren();
  pair.start(lastPair??(top?{space:top,stack:[{id:top.root,name:spaceLabel(top)}]}:{space,stack:[stack[0]]}));
  versionDays().then(days=>{keptDays=days;pair.setDays(days);pairControls(busy);});
  renderPath();repaint();await showRest(pair.rest);$("pair-toggle").focus();
}
// Opens a folder on the other side. What is chosen here stays chosen.
async function showRest(next){
  if(busy||!client||pendingUpload()||!pair.on())return;
  const active=client,current=++generation,still=()=>current===generation&&client===active,before=pair.rest;
  pair.rest={space:next.space,stack:[...next.stack],inventory:null};pair.showRest();busy=true;controls();status("Loading…","info",true);
  let text="",kind="info";
  try{
    const seen=folderLooks(active,next.space.id,next.stack.at(-1).id),inventory=await active.listBeside(next.space.id,next.stack.at(-1).id);await seen;if(!still())return;
    pair.rest={...pair.rest,inventory};text=count(inventory.length,"item")+" in "+next.stack.at(-1).name;
  }catch(error){
    if(!still())return;
    if(error.code==="session"){endSession();return;}
    text=error.message||"This could not be loaded.";kind="negative";
    if(before!==next&&before?.inventory)pair.rest=before;else pair.rest={...pair.rest,inventory:[]};
  }finally{if(still())busy=false;}
  if(!still())return;
  pair.showRest();controls();status(text,kind,kind==="info");pair.restTitle().focus({preventScroll:true});remember();
}
// The other side becomes the active one.
function changeSides(){
  if(!pair.on()||busy||pendingUpload()||!pair.rest.inventory||!renderEntry)return false;
  const other=pair.rest,quick=client.switchSides();
  clearDownload();details.forget();pair.flip({space,stack,inventory});generation++;
  space=ownSpace(other.space);stack=[...other.stack];inventory=other.inventory;marked.clear();anchor=null;resetFilters();
  const name=stack.at(-1).name;$("files-title").textContent=name;$("folder-search").placeholder=searchHint(name);renderPath();
  renderEntry=folderRow(space);
  if(!quick){showFolder();return false;}
  repaint();pair.showRest();controls();remember();return true;
}
const besideOpen=action=>{if(marked.size)return false;if(changeSides())action();return true;};
function pairControls(locked){
  if(!pair.on())return;
  const {rest}=pair,records=renderEntry?chosen():[],here=stack.at(-1)?.id,there=rest.stack.at(-1).id;
  pair.controls(locked,{all:renderEntry?inventory:null,shown,chosen:records,sameFolder:here===there,mayFill:!!client?.mayFill(rest.space.id,there),
    mayMove:space?.id===rest.space.id&&records.every(r=>client?.canChange(space.id,here,r.id)),mayRename:records.length>0&&records.every(r=>client?.canChange(space?.id,here,r.id))});
}
// What is different on both sides, until it is closed.
let keptDays=null;
async function compare(again=false){
  if(busy||!client||pendingUpload()||!pair.on()||!pair.rest.inventory||!renderEntry||pair.rest.stack.at(-1).id===stack.at(-1).id)return;
  const active=client,current=++generation,still=()=>current===generation&&client===active,{side}=pair.snapshot(),place=(s,way)=>({space:s.id,folder:way.at(-1).id,name:way.at(-1).name});
  const both=[place(space,stack),place(pair.rest.space,pair.rest.stack)];if(side)both.reverse();
  busy=true;controls();status("Comparing…","info",again);
  let found=null,problem="";
  try{found=await active.compareFolders(...both);}
  catch(error){if(!still())return;if(error.code==="session"){endSession();return;}problem=error.message||"The folders could not be compared.";}
  finally{if(still())busy=false;}
  if(!still())return;
  if(!found){endCompare();status(problem,"negative");return;}
  marked.clear();anchor=null;repaint();
  difference.show({lines:found,active:side,names:both.map(b=>b.name),may:both.map(b=>active.mayFill(b.space,b.folder)),days:keptDays});
  controls();status("Compared.","info",true);overlayChanged();$("compare-count").focus({preventScroll:true});
}
function endCompare(){
  if(!difference.on())return;
  difference.hide();controls();overlayChanged();$("pair-compare").focus({preventScroll:true});
}
const difference=createCompareView({$,host:{
  end:()=>endCompare(),
  copy(way,ids){
    const sides=[{space,stack},pair.rest];if(pair.snapshot().side)sides.reverse();if(way==="l")sides.reverse();
    const [source,target]=sides,name=target.stack.at(-1).name;
    sendItems("copy",{space:source.space.id,folder:source.stack.at(-1).id,ids},{space:target.space.id,folder:target.stack.at(-1).id,ancestors:target.stack.map(s=>s.id)},name);
  },
  // The same folder is opened on both sides, and compared there.
  async inside(line){
    if(busy||stack.length>=64||pair.rest.stack.length>=64)return;
    const [mine,other]=pair.snapshot().side?[line.right,line.left]:[line.left,line.right],{rest}=pair;
    endCompare();
    stack.push({id:mine.id,name:mine.name});pair.rest={space:rest.space,stack:[...rest.stack,{id:other.id,name:other.name}],inventory:null};
    if(await showFolder())await compare();
  },
}});
addEventListener("keydown",event=>{if(event.key==="Escape"&&!busy&&overlay()==="compare"&&!event.defaultPrevented){event.preventDefault();endCompare();}});
const renamer=createRenamer({$,host:{
  openDialog,icon:item=>typeIcon(fileType(item)),
  run(order,items){
    leave(items.map(i=>i.id),false);changeMany("Renaming","renamed",(c,s,f,tell)=>c.renameItems(s,f,order,undefined,tell));
  },
}});
function sendItems(way,from,to,name){
  const doing=way==="copy"?"Copying":"Moving";
  keepAwake(true);
  return runChange(doing+" to "+name+"…",async(c,s,f,still)=>{
    const tell=p=>{if(still()&&p.total>1)status(doing+" "+p.done.toLocaleString()+" of "+p.total.toLocaleString()+"…");};
    const result=await c[way==="copy"?"copyItems":"moveItems"](from,to,undefined,tell);
    if(way==="move")leave(from.ids.filter(id=>!result.left.some(l=>l.id===id)),false);
    const said=tellResult(result,(way==="copy"?"copied":"moved")+" to "+name),{kept}=result;
    return {...said,text:said.text+(kept.length===1?" What “"+kept[0]+"” had there is kept as an earlier version.":kept.length?" What "+kept.length.toLocaleString()+" files had there is kept as earlier versions.":"")};
  }).finally(()=>keepAwake(false));
}
const pair=createPair({$,host:{
  toggle:()=>togglePair(),fits:()=>{if(client)controls();},wake:()=>{if(!marked.size)changeSides();},
  name:showName,look:record=>shownLook(looks,record),
  sorted:records=>{const {sort,turn}=orders.get(pair.rest?.stack.at(-1).id);return organize(records,{foldersFirst:prefs.get("folders"),sort,turn,looks,opened:opened.all(),people:people??new Map()});},
  up:index=>navigateAncestor(index),
  restUp(index){
    const {rest}=pair;if(busy)return;
    if(!besideOpen(()=>navigateAncestor(index)))showRest({space:rest.space,stack:rest.stack.slice(0,index+1)});
  },
  restAct(record){
    const {rest}=pair;
    if(record.kind==="folder")return rest.stack.some(s=>s.id===record.id)||rest.stack.length>=64?null:()=>{
      if(!busy&&!besideOpen(()=>{stack.push({id:record.id,name:record.name});showFolder();}))showRest({space:rest.space,stack:[...rest.stack,{id:record.id,name:record.name}]});
    };
    return client?.canDownload(rest.space.id,record.id)?()=>selectDownload({...record,space:rest.space.id}):null;
  },
  restPick(record){if(changeSides()){pickLine(record);lines.get(record.id)?.querySelector(".drive-check").focus({preventScroll:true});}},
  restMenu(record,event){
    if(marked.size||!changeSides())return;
    const button=lines.get(record.id)?.querySelector(".drive-open");if(button)openMenu(button,record,actionOf(record),event);
  },
  rename(){const records=chosen();if(busy||!records.length)return;if(records.length===1)openRename(records[0]);else renamer.open(records,inventory);},
  compare:()=>compare(),
  send(way){
    const records=chosen(),{rest}=pair;if(busy||!records.length||!rest.inventory)return;
    sendItems(way,{space:space.id,folder:stack.at(-1).id,ids:records.map(r=>r.id)},{space:rest.space.id,folder:rest.stack.at(-1).id,ancestors:rest.stack.map(s=>s.id)},rest.stack.at(-1).name);
  },
}});
addEventListener("keydown",event=>{if(event.key==="Escape"&&pair.on()&&!busy&&!overlay()&&marked.size&&!event.defaultPrevented){event.preventDefault();marked.clear();for(const id of lines.keys())markLine(id);pairControls(false);}});
$("connect-form").addEventListener("submit",event=>{
  event.preventDefault();
  const input=$("access-token");
  try { openSession(input.value,{developmentWrites:$("test-writes").checked}); }
  catch(error){status(error.message,"negative");return;}
  finally{input.value="";}
});
$("go-dash").addEventListener("click",()=>showCollection("dashboard"));
$("go-home").addEventListener("click",()=>openSpace(home));
$("go-starred").addEventListener("click",()=>showCollection("starred"));
$("go-recent").addEventListener("click",()=>showCollection("recent"));
$("go-shared").addEventListener("click",()=>showCollection("shared"));
$("shared-with").addEventListener("click",()=>{if(collection!=="shared")showCollection("shared");});
$("shared-by").addEventListener("click",()=>{if(collection!=="sharing")showCollection("sharing");});
$("spaces").addEventListener("click",()=>showSpaces());
$("back").addEventListener("click",()=>{if(stack.length<2&&space?.received)showCollection("shared");else navigateAncestor(stack.length-2);});
$("disconnect").addEventListener("click",()=>{
  const target=account&&signOutUrl(signIn);
  takeSession();opened.forget();reset(account?"You are signed out of Drive.":undefined);
  if(target)location.assign(target);
});
addEventListener("pagehide",()=>reset("Not signed in.","info",true));
// A page restored from the browser's memory has no session any more.
addEventListener("pageshow",event=>{if(event.persisted&&signIn)location.reload();});

function selectDownload(record) {
  if(mayRead(record)&&client?.canDownload(spaceOf(record),record.id)){openWriter(record);return;}
  const place=spaceOf(record);
  if(busy || pendingUpload() || !client?.canDownload(place,record.id))return;
  clearDownload();opened.note(record.id);
  const type=fileType(record),preview=previewKind(record,{maxText:MAX_PREVIEW_BYTES,maxMedia:MAX_BYTES});
  selectedFile={spaceId:place,record,preview};
  $("download-name").textContent=record.name;$("download-icon").replaceChildren(typeIcon(type));
  $("download-facts").textContent=[typeLabel(type),formatSize(record.size),record.modified&&"changed "+new Date(record.modified).toLocaleString()].filter(Boolean).join(" · ");
  $("viewer").replaceChildren(typeIcon(type));
  $("download-write").hidden=!mayEdit(record);$("download-resume").hidden=record.size===0;$("download-check").hidden=record.size>MAX_BYTES;
  openDialog("download-panel");
  if(preview)performDownload("preview");
  else{$("download-plain").focus();status("Ready to download.","info",true);$("download-status").textContent="";}
}
// Shows content that arrived. It never becomes markup of this page.
async function showContent(selection,blob){
  const {as,mime}=selection.preview;let node;
  if(as==="text"){
    try{const text=await plainTextPreview(blob);node=document.createElement("pre");node.className="drive-text";node.tabIndex=0;node.textContent=text;}
    catch{return "This text cannot be shown here. You can download it.";}
  }else{
    node=document.createElement(as==="image"?"img":as);
    previewUrl=URL.createObjectURL(blob.slice(0,blob.size,mime));
    if(as==="image")node.alt=selection.record.name;else{node.controls=true;node.preload="metadata";}
    const failed=new Promise(done=>{node.addEventListener("error",()=>done(true),{once:true});node.addEventListener(as==="image"?"load":"loadedmetadata",()=>done(false),{once:true});});
    node.src=previewUrl;
    if(await failed)return "Your browser cannot show this file. You can download it.";
  }
  if(selectedFile===selection)$("viewer").replaceChildren(node);
  return "";
}
function safeDownloadName(name) {
  // Local filename only; never trust server Content-Disposition.
  const clean=name.replace(/[<>:"/\\|?*]/g,"_").slice(0,180).replace(/^[. ]+|[. ]+$/g,"");
  return clean||"file";
}
$("download-write").addEventListener("click",()=>{if(selectedFile)openWriter(selectedFile.record);});
$("download-clear").addEventListener("click",()=>closeDialog("download-panel"));
// Also after Escape or a tap beside it. A running download ends with it.
$("download-panel").addEventListener("close",()=>{if(selectedFile&&!$("download-panel").open)clearDownload();});
$("download-hash").addEventListener("input",()=>{
  clearPreview();
  client?.clearContinuity(); $("download-resume").textContent="Resume-capable transfer";
  if(downloadUrl)URL.revokeObjectURL(downloadUrl);
  downloadUrl=null;$("download-save").hidden=true;$("download-save").removeAttribute("href");
});
async function performDownload(mode){
  const resumable=mode==="resume",preview=mode==="preview",plain=mode==="plain"||preview;
  if(busy||!client||!selectedFile)return;
  if(mode==="plain"&&verifiedBlob&&downloadUrl){$("download-save").click();status("Downloaded "+formatSize(verifiedBlob.size)+".","positive");return;}
  const active=client, selection=selectedFile, current=++generation, expected=$("download-hash").value;
  clearPreview();clearDigest();
  if(downloadUrl)URL.revokeObjectURL(downloadUrl);
  downloadUrl=null;$("download-save").hidden=true;$("download-save").removeAttribute("href");
  const large=plain&&selection.record.size>MAX_BYTES;
  const controller=transferController=new AbortController();$("download-cancel").hidden=!large;if(large)keepAwake(true);
  $("download-pause").hidden=!resumable;
  let shown=-1;
  busy=true;controls();status(preview?"Opening…":plain?"Downloading…":"Downloading and verifying…");
  try {
    const result=plain?await active.download(selection.spaceId,selection.record.id,transferController?.signal,progress=>{
        if(current!==generation||client!==active)return;
        if(progress.waiting){shown=-1;status("Connection lost at "+formatSize(progress.received)+". Trying again…","warning");return;}
        const percent=Math.floor(100*progress.received/progress.total);
        if(percent!==shown&&!preview){shown=percent;status("Downloading… "+percent+"% of "+formatSize(progress.total));}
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
      if(preview){const problem=await showContent(selection,result.blob);if(current===generation&&selectedFile===selection)status(problem,"info",!problem);}
      else{save.click();status("Downloaded "+formatSize(result.bytes)+".","positive");}
    }else status("Verified "+formatSize(result.bytes)+". Ready to save.","positive");
  } catch(error) {
    if(current!==generation||client!==active||selectedFile!==selection)return;
    if(controller.signal.aborted&&!resumable){status("Download cancelled.");return;}
    if(error.code==="session"){endSession();return;}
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

for(const id of ["folder-search","folder-favorites"])$(id).addEventListener(id==="folder-search"?"input":"change",()=>{if(!busy){clearSubtree();repaint();}});
$("clear-filters").addEventListener("click",()=>{if(!busy&&renderEntry){resetFilters();repaint();$("folder-search").focus();}});
// The order and the filter have their menus inside the search bar.
const KINDS={all:"Everything",folders:"Folders",documents:"Documents",images:"Pictures",media:"Sound and video",archives:"Archives",other:"Other","unknown-size":"Unknown size",empty:"Empty files"};
function choices(box,name,values,pick){
  box.append(...Object.entries(values).map(([value,text])=>{
    const l=document.createElement("label"),i=document.createElement("input"),mark=document.createElement("span"),words=document.createElement("span"),note=document.createElement("span");
    l.className="drive-order__row";i.type="radio";i.name=name;i.value=value;mark.className="drive-order__mark";mark.innerHTML=glyph("check",18);words.textContent=text;note.className="drive-quiet";
    i.addEventListener("change",()=>pick(value));l.append(i,mark,words,note);return l;
  }));
}
function changeOrder(change){
  const place=orderPlace();if(change.only===false)orders.drop(place);else orders.set(place,{...orders.get(place),...change});
  if(renderEntry&&!busy&&collection!=="dashboard")repaint();else showOrder();
}
choices($("sort-ways"),"sort-way",ORDERS,sort=>changeOrder({sort,turn:false}));
$("sort-groups").append(...Object.entries(GROUPS).map(([value,text])=>{const l=document.createElement("label"),i=document.createElement("input"),t=document.createElement("span");i.type="radio";i.name="sort-group";i.value=value;t.textContent=text;i.addEventListener("change",()=>changeOrder({group:value}));l.append(i,t);return l;}));
choices($("filter-kinds"),"filter-kind",KINDS,value=>{kind=value;if(renderEntry&&!busy){clearSubtree();repaint();}});
$("sort-turn").addEventListener("change",()=>changeOrder({turn:$("sort-turn").checked}));
$("sort-only").addEventListener("change",()=>changeOrder({only:$("sort-only").checked}));
$("sort-folders").addEventListener("change",()=>{prefs.set("folders",$("sort-folders").checked);if(renderEntry&&!busy&&collection!=="dashboard")repaint();});
$("sort-view").addEventListener("click",()=>{$("sort-menu").hidePopover();$("view-toggle").click();});
function showOrder(){
  const place=orderPlace(),{sort,turn,group,only}=orders.get(place),filtered=kind!=="all"||$("folder-favorites").checked;
  for(const i of $("sort-ways").querySelectorAll("input")){i.checked=i.value===sort;i.parentElement.lastElementChild.textContent=i.checked?WAYS[sort][turn?1:0]:"";}
  for(const i of $("sort-groups").querySelectorAll("input"))i.checked=i.value===group;
  for(const i of $("filter-kinds").querySelectorAll("input"))i.checked=i.value===kind;
  $("sort-now").textContent=ORDERS[sort];$("sort-turn").checked=turn;$("sort-only").checked=only;$("sort-only-row").hidden=!place||isList(place);$("sort-folders").checked=prefs.get("folders");
  $("sort-view").innerHTML=glyph(gridView?"list":"grid");$("sort-view").append(gridView?"Show as list":"Show as tiles");$("sort-view").hidden=!renderEntry||collection==="dashboard";
  $("filter-open").toggleAttribute("data-on",filtered);$("filter-on").textContent=filtered?", in use":"";
}
// Where files are looked for everywhere, the filter is the one of the search window.
$("filter-open").addEventListener("click",event=>{if(collection==="dashboard"||settings.on()||!space&&!collection){event.preventDefault();openFinder();}});
for(const [button,menu] of [["sort-open","sort-menu"],["filter-open","filter-menu"]]){
  $(menu).addEventListener("beforetoggle",event=>{if(event.newState==="open")showOrder();});
  $(menu).addEventListener("toggle",event=>{
    $(button).setAttribute("aria-expanded",String(event.newState==="open"));if(event.newState!=="open")return;
    const at=$(button).getBoundingClientRect(),box=$(menu);box.style.left=Math.round(Math.max(8,Math.min(at.right,document.documentElement.clientWidth-8)-box.offsetWidth))+"px";box.style.top=Math.round(at.bottom+8)+"px";box.style.maxHeight=Math.round(innerHeight-at.bottom-24)+"px";
    box.querySelector("input:checked")?.focus({preventScroll:true});
  });
}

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

function openRename(record){
  if(busy||pendingUpload())return;
  clearDownload();managed=record;$("rename-name").value=record.name;openDialog("rename-dialog");
  // Selects the name without its ending, which should usually stay.
  const dot=record.kind==="file"?record.name.lastIndexOf("."):-1;
  $("rename-name").focus();$("rename-name").setSelectionRange(0,dot>0?dot:record.name.length);
}
const trashText=name=>space?.received?"Moved to the trash of "+space.name+": "+name:"Moved to trash: "+name;

// Sharing with people. Every answer shows the list which the server has now.
let sharing=null;
const say=(text,kind="info")=>{$("share-status").textContent=text;$("share-status").dataset.kind=kind;};
function openShare(record){
  if(busy||pendingUpload()||!client?.canShare(spaceOf(record),record.id))return;
  clearDownload();
  sharing={record,space:spaceOf(record),above:wayAbove(record),people:[],inherited:[],changed:false};
  $("share-title").textContent="Share “"+record.name+"”";$("share-search").value="";$("share-role").value="view";$("share-found").replaceChildren();$("share-people").replaceChildren();$("share-note").textContent="";say("");
  // On a phone the keyboard would cover the people who can open it already.
  openDialog("share-dialog");$(matchMedia("(pointer:fine)").matches?"share-search":"share-title").focus();
  shareStep("Loading…",async(c,s)=>{Object.assign(s,await c.readAccess(s.space,s.record.id,s.above??[]));return "";});
}
const shareStep=(progress,action)=>dialogStep({dialog:$("share-dialog"),say,current:()=>sharing,show:showPeople,again:async(c,s)=>{s.people=(await c.readAccess(s.space,s.record.id,[])).people;}},progress,action);
// One request of a dialog that stays open. What it shows afterwards comes from the
// server. "again" reads it once more if the result of a change is unknown.
async function dialogStep({dialog,say,current:now,show,again,left=()=>{}},progress,action){
  const current=now(),active=client,run=generation;
  if(!current||busy||!active)return;
  const focused=document.activeElement,lock=on=>dialog.querySelectorAll("button:not([data-close]),input,select").forEach(e=>e.disabled=on);
  busy=true;controls();dialog.setAttribute("aria-busy","true");lock(true);say(progress);
  let text="",kind="positive";
  try{text=await action(active,current);}
  catch(error){
    if(error.code==="session"){if(client===active)endSession();return;}
    text=error.message||"This did not work.";kind="negative";
    if(error.code==="uncertain"&&client===active&&now()===current)try{await again(active,current);}catch{}
  }finally{
    if(client===active&&generation===run){busy=false;controls();}
    if(now()===current){dialog.removeAttribute("aria-busy");show();lock(false);(focused?.isConnected&&dialog.contains(focused)?focused:$(dialog.id.replace("dialog","status"))).focus();}
  }
  if(now()===current)say(text,kind);
  // It was closed before the answer came.
  else if(client===active&&generation===run)left(current);
}
function personLine(p,...tools){
  const line=document.createElement("li"),mark=document.createElement("span"),text=document.createElement("span"),name=document.createElement("span");
  mark.className="gc-avatar drive-person__mark";mark.setAttribute("aria-hidden","true");mark.textContent=[...p.name][0].toUpperCase();photos.wear(mark,p.id);
  text.className="drive-person__text";name.textContent=p.name;name.dir="auto";text.append(name);
  if(p.note){const note=document.createElement("span");note.className="drive-quiet";note.textContent=p.note;note.dir="auto";text.append(note);}
  const end=document.createElement("div");end.className="drive-person__tools";end.append(...tools);
  line.className="drive-person";line.append(mark,text,...(tools.length?[end]:[]));return line;
}
const shareButton=(text,label,action,style="quiet")=>{const b=document.createElement("button");b.type="button";b.className="gc-button gc-button--"+style;b.textContent=text;b.setAttribute("aria-label",label);b.addEventListener("click",action);return b;};
function showPeople(){
  const {record,people,inherited,above}=sharing,name={view:"Can view",edit:"Can change",other:"Other access"};
  const lines=people.map(p=>{
    const role=document.createElement("select");role.className="gc-select drive-person__role";role.setAttribute("aria-label","Access for "+p.name);
    for(const [value,text] of Object.entries(name))if(value!=="other"||p.role==="other")role.add(new Option(text,value,false,value===p.role));
    if(p.role==="other")role.options[role.options.length-1].disabled=true;
    role.addEventListener("change",()=>shareStep("Changing…",async(c,s)=>{s.people=await c.changeAccess(s.space,s.record.id,{permission:p.permission,role:role.value});s.changed=true;return p.name+": "+name[role.value].toLowerCase()+".";}));
    return personLine({...p,note:p.until?"until "+new Date(p.until).toLocaleString():""},...(p.kind==="link"?[]:[role]),
      shareButton("Remove","Remove "+p.name,()=>shareStep("Removing…",async(c,s)=>{s.people=await c.changeAccess(s.space,s.record.id,{permission:p.permission});s.changed=true;return s.inherited.some(i=>i.id===p.id)?p.name+" was removed here, but can still open it through a folder above.":p.name+" can no longer open it.";})));
  });
  $("share-people").replaceChildren(personLine({name:"You",note:"Owner"}),...lines,...inherited.map(p=>personLine({...p,note:name[p.role]+", through the folder “"+p.via+"”"})));
  $("share-note").textContent=[people.length||inherited.length?record.kind==="folder"?"They can open everything in this folder. With “Can change” they can also add and delete.":"":"Only you can open this.",
    above===null&&record.path?.length?"People who can open a folder above can open this as well.":""].filter(Boolean).join(" ");
  showFound();
}
// The choice belongs to the people who were found.
function showFound(){$("share-access").hidden=!$("share-found").children.length;}
$("share-form").addEventListener("submit",event=>{
  event.preventDefault();const text=$("share-search").value;
  shareStep("Searching…",async(c,s)=>{
    $("share-found").replaceChildren();
    const found=(await c.findPeople(text)).filter(p=>!s.people.some(q=>q.id===p.id));
    $("share-found").replaceChildren(...found.map(p=>personLine(p,shareButton("Add","Add "+p.name,()=>{
      const role=$("share-role").value;
      shareStep("Sharing…",async(client_,s)=>{s.people=await client_.changeAccess(s.space,s.record.id,{account:p.id,role});s.changed=true;$("share-found").replaceChildren();$("share-search").value="";return p.name+" can open it now.";});
    },"outline"))));
    return found.length?"":"Nobody with this name was found. People appear here after they signed in to Drive once.";
  });
});
$("share-dialog").addEventListener("close",()=>{people=null;
  const last=sharing;sharing=null;$("share-found").replaceChildren();$("share-people").replaceChildren();$("share-search").value="";
  if(last?.changed)details.again();
  if(last?.changed&&collection==="sharing"&&!busy)showCollection("sharing");
});
// Earlier versions. A download from here has the date of the version in its name.
let versions=null;
const versionStep=(progress,action)=>dialogStep({dialog:$("versions-dialog"),current:()=>versions,show:showVersions,
  say:(text,kind="info")=>{$("versions-status").textContent=text;$("versions-status").dataset.kind=kind;},
  again:async(c,v)=>{v.entries=await c.listVersions(v.space,v.record.id,v.stop.signal);},left:reloadAfter},progress,action);
function openVersions(record){
  if(busy||pendingUpload()||!client?.canListVersions(spaceOf(record),record.id))return;
  clearDownload();
  versions={record,space:spaceOf(record),entries:null,present:{at:record.modified,size:record.size},changed:false,stop:new AbortController()};
  $("versions-title").textContent="Versions of “"+record.name+"”";$("versions-list").replaceChildren();
  openDialog("versions-dialog");$("versions-title").focus();
  versionDays().then(days=>{$("versions-days").textContent=days?" for "+count(days,"day"):"";});
  versionStep("Loading…",async(c,v)=>{v.entries=await c.listVersions(v.space,v.record.id,v.stop.signal);return v.entries.length?"":"There are no earlier versions yet.";});
}
function showVersions(){
  const {record,entries,present}=versions;if(!entries){$("versions-list").replaceChildren();return;}
  const line=(at,size,note,...tools)=>{
    const l=document.createElement("li"),text=document.createElement("span"),when=document.createElement("span"),more=document.createElement("span"),end=document.createElement("div");
    l.className="drive-person drive-version";text.className="drive-person__text";when.textContent=at===undefined?"Now":new Date(at).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
    more.className="drive-quiet";more.textContent=[note,size===null?"":formatSize(size)].filter(Boolean).join(" · ");text.append(when,more);
    end.className="drive-person__tools";end.append(...tools);l.append(text,...(tools.length?[end]:[]));return l;
  };
  $("versions-list").replaceChildren(line(present.at,present.size,"Present version"),...entries.map(e=>{
    const when=new Date(e.saved).toLocaleString();
    return line(e.saved,e.size,"",
      shareButton("Download","Download the version of "+when,()=>versionStep("Downloading…",async(c,v)=>{
        const {blob}=await c.downloadVersion(record.id,e.key,v.stop.signal,p=>{if(versions===v)$("versions-status").textContent=p.waiting?"Connection lost. Trying again…":"Downloading… "+Math.floor(100*p.received/p.total)+"%";});
        const name=cleanName(versionName(record.name,e.saved));saveBlob(blob,name);return "Downloaded: "+name;
      })),
      ...(client.canRestoreVersions()?[shareButton("Restore","Restore the version of "+when,()=>versionStep("Restoring…",async(c,v)=>{
        v.changed=true;v.entries=await c.restoreVersion(record.id,e.key);v.present={at:Date.now(),size:e.size};
        return "Restored: the version of "+when+". What the file had before is kept.";
      }),"outline")]:[]));
  }));
}
// The folders on the way to an item, without the space itself. Null if they are unknown.
const wayAbove=record=>!space?record.path?.length===0?[]:null:stack.slice(1,stack.at(-1)?.id===record.id?-1:undefined).map(({id,name})=>({id,name}));
const markShown=(id,on)=>{const line=lines.get(id);if(!line)return;line.toggleAttribute("data-shown",on);const open=line.querySelector(".drive-open");if(on)open.setAttribute("aria-current","true");else open.removeAttribute("aria-current");};
const stackOrList=()=>collection||stack.length;
// The panel with details, and what it may ask of this page.
const details=createDetails({$,host:{
  client:()=>client,space:record=>record?spaceOf(record):"",above:wayAbove,me:()=>account?.name||"You",wear:(node,id)=>photos.wear(node,id),
  folder:()=>space&&!space.received&&stack.length>1?{id:stack.at(-1).id,name:stack.at(-1).name,kind:"folder",open:true}:null,
  members:id=>{const s=spaceNamed(id);return s&&!s.personal?s.name:null;},
  received:record=>!record?null:collection==="shared"?{by:record.by,edit:record.edit}:space?.received?{by:space.name}:null,
  where:record=>{const names=record.open?stack.slice(0,-1).map(s=>s.name):collection==="shared"?[]:space?stack.map(s=>s.name):[spaceLabel(spaceNamed(record.space)),...record.path??[]];return names.length?"In "+names.join(" / "):"";},
  holds:record=>{if(!record.open)return "";const s=summarizeListing(inventory);return [s.folders?count(s.folders,"folder"):"",s.files?count(s.files,"file"):""].filter(Boolean).join(", ")||"Nothing yet";},
  look:record=>shownLook(looks,record),
  may:record=>({open:!record.open&&!!actionOf(record),share:!!client?.canShare(spaceOf(record),record.id),menu:!record.open,download:!!client?.canBundle([{space:spaceOf(record),id:record.id}]),star:!record.open&&!!client?.canStar(spaceOf(record),record.id)}),
  versionsOf:record=>record.kind==="file"&&!!client?.canListVersions(spaceOf(record),record.id),
  open:record=>{const run=record&&actionOf(record);if(!run)return;if(record.kind==="folder"&&details.over())details.close();run();},
  share:record=>{if(record)openShare(record);},versions:record=>openVersions(record),download:record=>{if(record)downloadTogether([record]);},star:record=>{if(record)switchStar(record);},
  menu:(button,record,event)=>{if(record)openMenu(button,record,actionOf(record),event);},
  openDialog:id=>openDialog(id),changed:()=>guide.look(),
  // Null: it was not tried. The list of the server decides what is true afterwards.
  async change(progress,action,done){
    if(busy||!client||pendingUpload()){status("Wait until the current work is finished.","negative");return null;}
    const active=client,run=generation;let ok=false;
    busy=true;controls();status(progress);
    try{await action(active);ok=true;if(client===active)status(done,"positive");}
    catch(error){if(client!==active)return null;if(error.code==="session"){endSession();return null;}status(error.message||"This did not work.","negative");}
    finally{if(client===active&&generation===run){busy=false;controls();}}
    if(client!==active)return null;
    if(ok&&collection==="sharing")await showCollection("sharing");
    return ok;
  },
  ended:error=>{if(error?.code!=="session")return false;if(client)endSession();return true;},
  marked:id=>{for(const known of lines.keys())markShown(known,known===id);},
  focus:record=>{if(!$("file-panel").hidden)(lines.get(record?.id)?.querySelector(".drive-open")??titleNode()).focus({preventScroll:true});},
  // Only what is inside the panel can be reached and seen while it lies over the page.
  overlay:on=>{const home=on?$("lens"):document.body;for(const id of ["item-menu","toast"])home.append($(id));overlayChanged();},
}});
// The search window. What it finds is opened in its folder.
async function openFound(record){
  if(busy||!client||pendingUpload())return null;
  settings.close();
  const inside=record.kind==="folder",listed=()=>inventory.find(r=>r.id===record.id)??null;
  if(!record.shared)return await openCollected(record,inside)?inside?record:listed():null;
  const active=client,current=++generation,still=()=>current===generation&&client===active,back={space,stack:[...stack],collection};
  let root=null,trail=[],problem="";busy=true;controls();status("Opening…","info",true);
  try{
    root=(await active.listShared()).find(r=>r.id===record.shared.root)??null;
    if(!root)problem="This is not shared with you any more.";else if(root.kind==="folder")trail=await active.findPath(root.space,record.path,undefined,root.id);
  }catch(error){if(!still())return null;if(error.code==="session"){endSession();return null;}problem=error.message||"This could not be opened.";}
  if(!still())return null;
  busy=false;
  if(problem){if(back.collection)await showCollection(back.collection);else if(back.space){space=back.space;stack=back.stack;await showFolder();}else await showSpaces();status(problem,"negative");return null;}
  // A single file has no folder that this person could see.
  if(root.kind==="file")return await showCollection("shared")?listed():null;
  space=root.origin;stack=[{id:root.id,name:root.name},...trail,...(inside&&record.id!==root.id?[{id:record.id,name:record.name}]:[])];
  return await showFolder()?inside?record:listed():null;
}
// A link names an item by its ID, so it still works after the item was moved or renamed.
async function openLink(id,progress="Opening the link…"){
  if(busy||!client||pendingUpload())return;
  const active=client,current=++generation,still=()=>current===generation&&client===active;
  let found=null,problem="";busy=true;controls();status(progress,"info",true);
  try{found=await active.locate(id);}
  catch(error){if(!still())return;if(error.code==="session"){endSession();return;}problem=error.code==="network"?error.message:"This link leads to something that is not in your Drive, or that you may not open.";}
  if(!still())return;
  busy=false;controls();
  if(problem){await (collection?showCollection(collection):space?showFolder():showSpaces());status(problem,"negative");return;}
  const {item,top}=found,target=top?top.origin:spaceNamed(found.space),inside=item?.kind==="folder"&&item.id!==top?.id?[{id:item.id,name:item.name}]:[];
  // A single file has no folder that this person could see.
  if(top?.kind==="file"){if(!await showCollection("shared"))return;}
  else{space=target;stack=[top?{id:top.id,name:top.name}:{id:target.root,name:spaceLabel(target)},...found.folders,...inside];if(!await showFolder())return;}
  if(item?.kind!=="file")return;
  const record=inventory.find(r=>r.id===item.id);
  if(record&&client.canDownload(spaceOf(record),record.id))selectDownload(record);else if(record)details.open(record);
}
const afterFound=async(record,then)=>{const found=await openFound(record);if(found)then(found);else if(record.kind==="file"&&client&&$("graph-status").dataset.kind!=="negative")status("“"+record.name+"” is not in this folder any more.","negative");};
const finder=createFinder({$,store:()=>localStorage,host:{
  openDialog,ended:error=>{if(error?.code!=="session")return false;if(client)endSession();return true;},
  folder:()=>space&&!space.received&&stack.length?{id:stack.at(-1).id,name:stack.at(-1).name}:null,
  // The search of the server learns a moment later what was moved or deleted here.
  async search(query,signal){const found=await client.search(query,signal);return {...found,records:found.records.filter(r=>!gone.has(r.id))};},
  where:r=>r.shared?["Shared with me",...(r.id===r.shared.root?[]:[r.shared.name]),...r.path].join(" / "):[...(r.space===home?.id&&r.path.length?[]:[spaceLabel(spaceNamed(r.space))]),...r.path].join(" / "),
  mayShare:r=>!r.shared&&!!client?.canUseTrash(r.space),
  open:r=>r.kind==="folder"?openFound(r):afterFound(r,found=>{if(client.canDownload(spaceOf(found),found.id))selectDownload(found);else details.open(found);}),
  // The people of a folder are asked for where it is, not inside.
  share:r=>afterFound({...r,kind:"file"},found=>openShare(found)),
  who:r=>afterFound({...r,kind:"file"},found=>details.open(found,"trust")),
}});
const openFinder=async(text="")=>{if(!await writer.leave())return;if(client&&!$("file-panel").hidden&&!busy&&!pendingUpload()&&!DIALOGS.some(id=>$(id).open)&&!guide.isOpen())finder.open(text);};
// A text is written over the files as well.
const writer=createWriter({$,host:{
  engine:createEngine(async()=>{const r=await fetch("./vendor/goreemark.wasm",{credentials:"omit",redirect:"error"});if(!r.ok)throw Error("engine");return r;}),
  open:followLink,mayEdit:r=>!!r&&!r.shared&&!!client?.canUseTrash(spaceOf(r)),edit:r=>afterFound({...r,kind:"file",space:spaceOf(r),path:r.path??stack.slice(1).map(s=>s.name)},found=>openWriter(found)),
  status,save:saveBlob,mayShare:r=>!!client?.canShare(spaceOf(r),r.id),share:r=>openShare(r),versions:r=>openVersions(r),
  shell(on){$("file-panel").toggleAttribute("data-writing",on);controls();overlayChanged();if(!on&&stale)setTimeout(reread);},
  async read({space:at,folder},id,version){
    if(busy||!client||pendingUpload())return null;const done=await runApart("",async c=>{const record=(await c.listChildren(at,folder)).find(r=>r.id===id);return record&&{record,blob:record.version===version?null:(await c.download(at,id)).blob};},true);return done?.value??null;
  },
  async store(what){
    if(busy||!client||pendingUpload())return null;// What went wrong is said on the page of the text itself.
    let wrong=null;const done=await runApart("Saving…",c=>storeText(c,what).catch(error=>{if(error.code==="session")throw error;wrong=error;return null;}),true);
    if(done)stale=true;if(wrong)throw wrong;return done?.value??null;
  },
}});
// Stores a text as a new file, or as a new version of the one that was read before.
async function storeText(c,{place:{space:at,folder},record,raw,file,free}){
  const signal=AbortSignal.timeout(120000),records=await c.listChildren(at,folder,signal);let version=null,sent=file,id=null;
  if(record){
    const now=records.find(r=>r.id===record.id);if(!now)throw Object.assign(Error("This file is not in its folder any more."),{code:"conflict"});
    // A star or a color changes the version too, but not what is written.
    if(now.version!==record.version&&await (await c.download(at,now.id,signal)).blob.text().then(t=>t!==raw.replace(/^\ufeff/,"")))throw Object.assign(Error("This file was changed meanwhile."),{code:"conflict"});
    version=now.version;
  }else if(free||records.some(r=>nameKey(r.name)===nameKey(file.name)))sent=new File([file],freeName(file.name,name=>records.some(r=>nameKey(r.name)===nameKey(name))),{type:file.type});
  const queue=createBatch([sent]);let end="held";
  try{
    end=await runBatch(queue,{signal,pending:c.uploadState,retryWait:ms=>waitForNetwork(ms,signal),onChange(){},open:names=>c.openPath(at,folder,names,queue.known,signal),
      start:async(f,target)=>{const done=await (record?c.startReplace(at,target,{id:record.id,version},f,signal):c.startUpload(at,target,f,signal));id=done?.id??id;return null;},resume:async()=>{const done=await c.resumeUpload(signal);id=done?.id??id;return null;}});
  }finally{if(c.uploadState()&&!c.dismissUpload())await c.cancelUpload().catch(error=>{if(error.code==="session")throw error;c.dismissUpload();});}
  const item=queue.items[0];if(end!=="finished"||item.state!=="done")throw Error(item.note||"It could not be saved.");
  const stored=(await c.listChildren(at,folder,signal)).find(r=>r.id===id);if(!stored)throw Error("It could not be confirmed that this is saved.");return stored;
}
const mayEdit=record=>!!space&&!!stack.length&&mayWrite(record)&&!!client?.canReplace(space.id,stack.at(-1).id,record.id);
// A document that is a page is shown right away, also where it cannot be changed.
const mayRead=record=>isPage(record.name)&&mayWrite(record)&&record.size<=4*MAX_PAGE;
async function openWriter(record){
  const readOnly=!mayEdit(record),from=spaceOf(record);if(readOnly&&!mayRead(record)||busy||pendingUpload()||!client?.canDownload(from,record.id))return;
  const place=readOnly?null:{space:space.id,folder:stack.at(-1).id};clearDownload();closeDialog("download-panel");
  const done=record.size?await runApart("Opening…",c=>c.download(from,record.id),true):{value:{blob:new Blob([])}};if(!done?.value)return;
  try{await writer.open({place,record,readOnly,blob:done.value.blob});opened.note(record.id);status("",undefined,true);}catch(error){status(error.message,"negative");}
}
// A link in a document to another file: a way that begins at the folder of the document.
async function followLink(to,place){
  const names=to.split(/[?#]/)[0].split("/").map(n=>{try{return decodeURIComponent(n);}catch{return n;}}),way=stack.slice(1).map(s=>s.name),missing=()=>status("“"+names.at(-1)+"” was not found from here.","negative");
  if(!place||space?.id!==place.space||stack.at(-1)?.id!==place.folder||to.startsWith("/")){status("Open the folder of this document first, then follow the link.");return;}
  for(const name of names.slice(0,-1)){if(name===".."){if(!way.length){missing();return;}way.pop();}else if(name&&name!==".")way.push(name);}
  const last=names.at(-1);if(!last){missing();return;}
  const done=await runApart("Looking for it…",async c=>{const trail=await c.findPath(place.space,way);return (await c.listChildren(place.space,trail.at(-1)?.id??stack[0].id)).find(r=>r.name===last)??null;},true);
  if(!done||done.error)return;if(!done.value){stale=true;missing();return;}
  if(!await writer.leave())return;const found={...done.value,space:place.space,path:way};found.kind==="folder"?openFound(found):afterFound(found,r=>openWriterOr(r));
}
const openWriterOr=record=>mayRead(record)?openWriter(record):selectDownload(record);
// The settings lie over the files, which stay as they are behind them.
let build={revision:"unknown",built:null};
const readJSON=async path=>{try{const r=await fetch(path,{credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(10000)});return r.ok?readBuild(await r.json()):null;}catch{return null;}};
// Asks about the own space. Nothing comes back where the session ended meanwhile.
async function ofMine(run){
  const active=client;if(!active||!home)return null;
  try{const found=await run(active,home.id);return client===active?found:null;}catch(error){if(client!==active)return null;if(error.code==="session"){endSession();return null;}throw error;}
}
const settings=createSettings({$,prefs,build:{get revision(){return build.revision;},get built(){return build.built;}},host:{
  tiles:()=>gridView,setTiles,versionDays,openDialog,save:saveBlob,toTop,moved:()=>overlayChanged(),newest:()=>readJSON("./build.json"),reload:()=>location.reload(),
  shell(on){$("file-panel").toggleAttribute("data-settings",on);$("folder-search").placeholder=searchHint(space||collection&&collection!=="dashboard"?$("files-title").textContent:"");controls();overlayChanged();if(!on&&stale)setTimeout(reread);},
  changed(name){if(["sort","turn","folders","ends","space"].includes(name)){if(renderEntry&&!busy)repaint();else showView();}},
  firstSteps:()=>guide.replay(),
  analytics:{quota:()=>home?.quota??null,read:signal=>counted(c=>c.analytics(home.id,signal)),usage:signal=>counted(c=>c.usage(home.id,signal)),
    open(id){if(busy)return;settings.close();openLink(id,"Opening…");}},
  profile:{name:()=>account?.name||"",wear:(node,id)=>photos.wear(node,id),has:async()=>!!await photos.ask("me"),
    async choose(file){
      const cut=cutter??=createCutter({$,open:openDialog});let photo;try{photo=await cut(file);}catch(error){status(error.message,"negative");return false;}
      return photo?keepPhoto(photo,"Your photo is saved. Others see it when you share something."):false;
    },
    remove:()=>keepPhoto(null,"Your letters are shown now."),
  },
  // An upload that was interrupted does not end by itself: nothing waits for it.
  trash:{days:trashDays,idle:()=>!busy||!client||!!pendingUpload(),status,names:someNames,tell:tellResult,work:runApart,ask:askForever,
    place:()=>{const s=client?.canUseTrash(space?.id)?space:client?.canUseTrash(home?.id)?home:null;stale=true;return s&&{id:s.id,name:spaceLabel(s)};},
    changed(){gone.clear();stale=true;refreshQuota();},hold:(line,choose)=>holdable(line,null,null,()=>{dropHold();held=performance.now()+1500;choose();})},
  programs:()=>ofMine((c,space)=>c.programs(space)),letIn:(id,role)=>ofMine((c,space)=>c.letIn(space,id,role)),endAccess:permission=>ofMine((c,space)=>c.endAccess(space,permission)),
  async serverWorks(){const active=client;try{return !!active&&!!home&&!!await active.readQuota(home.id);}catch(error){if(error.code==="session"&&client===active)endSession();return false;}},
}});
let cutter=null;
async function counted(run){const active=client;try{return await run(active);}catch(error){if(error.code==="session"&&client===active)endSession();throw error;}}
async function keepPhoto(photo,text){
  const done=await runApart("Saving…",c=>c.setPhoto(photo));if(!done||done.error)return false;
  photos.forget("me");showAccount();status(text,"positive");return true;
}
import("./build-info.mjs").then(m=>{build=readBuild(m.default)??build;},()=>{});
function openSettings(){
  if(!client||settings.on()||guide.isOpen())return;
  if(selecting){dropSelection();if(renderEntry&&!busy)repaint();}
  if(pair.on()){if(busy)return;dropPair();renderPath();if(renderEntry)repaint();}
  if(details.over())details.close();
  settings.open();
}
$("settings-open").addEventListener("click",()=>settings.on()?settings.close(true):openSettings());
$("account-settings").addEventListener("click",()=>{$("account-menu").hidePopover();openSettings();});
// What leads away from a text waits until it is stored.
for(const box of [...document.querySelectorAll(".drive-side > button"),$("new-menu"),$("account-settings"),$("disconnect")])box.addEventListener("click",event=>{
  const button=event.target.closest("button");if(!writer.on()||!button)return;event.preventDefault();event.stopImmediatePropagation();writer.leave().then(gone=>{if(gone)button.click();});
},true);
// Whatever leads to files leads out of the settings.
for(const box of [...document.querySelectorAll(".drive-side > button:not(#settings-open)"),$("new-menu")])box.addEventListener("click",event=>{if(settings.on()&&event.target.closest("button"))settings.close();},true);
if(/^(Mac|iP)/.test(navigator.platform))$("find-key").textContent="⌘ K";
$("find-open").addEventListener("click",()=>openFinder());
$("folder-search").addEventListener("click",()=>{if(phone.matches||settings.on()||writer.on()||collection==="dashboard"){$("folder-search").blur();openFinder();}});
$("folder-search").addEventListener("input",event=>{if(settings.on()||writer.on()||collection==="dashboard"){event.stopImmediatePropagation();const text=$("folder-search").value;$("folder-search").value="";openFinder(text);}},true);
addEventListener("keydown",event=>{
  if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==="k"&&client){event.preventDefault();openFinder();}
});
// The setup guide and the tips.
const guide=createGuide({$,store:()=>localStorage,host:{
  named:key=>finder.owner(key),tiles:()=>gridView,setTiles,still:subject=>account?.subject===subject,overlay:()=>overlayChanged(),
  calm:()=>!!client&&!settings.on()&&!writer.on()&&!busy&&!pendingUpload()&&!selecting&&!pair.on()&&!client.pickedItem()&&!DIALOGS.some(id=>$(id).open)&&!MENUS.some(id=>$(id).matches(":popover-open"))&&!$("toast").hasAttribute("data-show"),
  focus:()=>{if(!$("file-panel").hidden)titleNode().focus({preventScroll:true});},
  choose:folder=>{if(!busy&&!pendingUpload()&&client?.canUpload(space?.id,stack.at(-1)?.id))$(folder?"upload-folder":"upload-file").click();else status("Open one of your folders first, then use New.");},
}});
// Asks first, if the person wants that. Nothing is lost either way.
let asked=null;
function askTrash(records,run){
  if(!prefs.get("ask")){run();return;}
  asked=run;$("ask-title").textContent=records.length===1?"Move “"+records[0].name+"” to the trash?":"Move "+records.length.toLocaleString()+" items to the trash?";
  $("ask-text").textContent=(records.length>1?someNames(records)+". ":"")+(space?.received?"It goes to the trash of "+space.name+". Only they can bring it back.":"You can bring "+(records.length===1?"it":"them")+" back from there.");
  openDialog("trash-ask");$("ask-run").focus();
}
$("ask-run").addEventListener("click",()=>{const run=asked;asked=null;closeDialog("trash-ask");run?.();});
$("trash-ask").addEventListener("close",()=>{asked=null;});
// The list behind the dialog still shows the file as it was.
function reloadAfter(last){if(last?.changed&&!busy&&client){if(collection)showCollection(collection);else if(space)showFolder();}}
$("versions-dialog").addEventListener("close",()=>setTimeout(()=>writer.refresh()));
$("versions-dialog").addEventListener("close",()=>{const last=versions;versions=null;$("versions-list").replaceChildren();last?.stop.abort();reloadAfter(last);});
// The looks of folders. They come together with a list; one that takes long is not waited for.
function takeLooks(found){
  let changed=false;
  for(const [id,look] of found??[]){const before=looks.get(id)??NO_LOOK;if(sameLook(before,look))continue;changed=true;if(sameLook(look,NO_LOOK))looks.delete(id);else looks.set(id,look);}
  return changed;
}
async function folderLooks(c,spaceId,id){
  let late=false;
  const asked=c.looksIn(spaceId,id).then(found=>{if(client===c&&takeLooks(found)&&late)paintLooks();},()=>{});
  await Promise.race([asked,new Promise(done=>setTimeout(done,2500))]);late=true;
}
async function readLooks(records){
  const active=client;try{const found=await active.looksOf(records.filter(r=>r.kind==="folder").map(r=>r.id));if(client===active&&takeLooks(found))paintLooks();}catch{}
}
// Only the symbols change, so nothing jumps and nothing loses the focus.
function paintLooks(){
  if(!renderEntry)return;
  if(!pair.on()&&!busy&&(orders.get(orderPlace()).sort==="color"||/color:/i.test($("folder-search").value))){repaint();return;}
  for(const record of [...shown,...(pair.on()?pair.rest.inventory??[]:[])])if(record.kind==="folder")(lines.get(record.id)??listNode()).querySelector?.('.drive-icon[data-type="folder"]')?.replaceWith(typeIcon("folder",shownLook(looks,record)));
}
let choosing=null;
function openLook(record){
  const {color,sign}=lookOf(looks,record);choosing={record,color:color||PLAIN,sign};
  $("look-title").textContent=record.name;$("look-find").value="";listSigns();drawLook();$("look-signs").scrollTop=0;openDialog("look-dialog");$("look-title").focus();
}
function drawLook(){
  const {color,sign}=choosing,plain=color===PLAIN?"":color;
  $("look-art").replaceChildren(typeIcon("folder",{color:plain,sign:sign||usualSign(choosing.record.name)}));$("look-plain").disabled=!plain&&!sign;
  const set=(box,name,values,now,draw)=>{
    if(box.children.length!==values.length)box.replaceChildren(...values.map(value=>{
      const l=document.createElement("label"),i=document.createElement("input");i.type="radio";i.name=name;i.value=value;draw(l,i,value);
      i.addEventListener("change",()=>{choosing={...choosing,[name==="look-color"?"color":"sign"]:value};drawLook();});l.prepend(i);return l;}));
    for(const i of box.querySelectorAll("input"))i.checked=i.value===now;
  };
  set($("look-colors"),"look-color",COLORS,color,(l,i,value)=>{i.setAttribute("aria-label",value[0].toUpperCase()+value.slice(1));l.title=i.getAttribute("aria-label");if(value!==PLAIN)l.dataset.look=value;l.innerHTML=glyph("check",20);});
  for(const i of $("look-signs").querySelectorAll("input"))i.checked=i.value===sign;
}
// The signs in their groups, or those that fit the typed words.
function listSigns(){
  const text=$("look-find").value.trim(),found=findSigns(text);
  const option=value=>{
    const l=document.createElement("label"),i=document.createElement("input");i.type="radio";i.name="look-sign";i.value=value;i.checked=value===choosing.sign;
    i.setAttribute("aria-label",signName(value));l.title=signName(value);l.innerHTML=value?'<svg xmlns="http://www.w3.org/2000/svg" width="25" height="25" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">'+signPath(value)+"</svg>":glyph("close",18);
    i.addEventListener("change",()=>{choosing={...choosing,sign:value};drawLook();});l.prepend(i);return l;
  };
  $("look-signs").replaceChildren(...found.flatMap(([group,signs],at)=>{
    const h=document.createElement("h3"),box=document.createElement("div");h.textContent=group;box.className="drive-look__group";box.append(...(text||at?signs:["",...signs]).map(option));return [h,box];
  }));
  $("look-none").textContent=found.length?"":"No icon fits these words.";
}
async function saveLook({record,color,sign}){
  const look=Object.freeze({color:color===PLAIN?"":color,sign}),place=space,folder=stack.at(-1);closeDialog("look-dialog");
  if(sameLook(look,lookOf(looks,record))||!place)return;
  const done=await runApart("Saving the look…",c=>c.setLook(place.id,folder.id,record.id,look));if(!done||done.error)return;
  takeLooks([[record.id,look]]);paintLooks();details.listed(inventory);status("Saved: the look of "+record.name,"positive");
  if(stack.at(-1)===folder)keepMark(client,place.id,folder.id);
  (lines.get(record.id)?.querySelector(".drive-manage")??titleNode()).focus({preventScroll:true});
}
$("look-find").addEventListener("input",()=>{if(choosing)listSigns();});
$("look-find").addEventListener("keydown",event=>{if(event.key==="Enter")event.preventDefault();});
$("look-form").addEventListener("submit",event=>{event.preventDefault();if(choosing)saveLook(choosing);});
$("look-plain").addEventListener("click",()=>{if(choosing)saveLook({...choosing,color:PLAIN,sign:""});});

// The dashboard
let pins=null,recents=[],told=[];
const orNothing=async run=>{try{return await run();}catch(error){if(error.code==="session")throw error;return null;}};
async function readDash(c){
  recents=(await c.listRecent()).filter(r=>!gone.has(r.id));
  const before=[...opened.all()].sort((a,b)=>b[1]-a[1]).slice(0,6).map(([id])=>id).filter(id=>!recents.some(r=>r.id===id));
  const [more,folders,happened]=await Promise.all([orNothing(()=>c.readItems(before)),orNothing(async()=>{const ids=await c.readPins(home.id);return {ids,list:(await c.readItems(ids)).filter(r=>r.kind==="folder")};}),orNothing(async()=>{const [list,me]=await Promise.all([c.happened(home.id,AbortSignal.timeout(8000)),c.whoAmI()]);return tellHappened(list,me,home.name);})]);
  told=happened??[];
  // Nobody waits for this note, and nothing depends on it.
  if(home?.quota)c.noteUsage(home.id,home.quota.used).catch(()=>{});
  if(folders){pins=folders.ids;takeLooks(await orNothing(()=>c.looksOf(folders.list.map(r=>r.id))));}
  return [...recents,...(more??[]).filter(r=>r.kind==="file"&&!gone.has(r.id)),...(folders?.list??[])];
}
function dashData(){
  const files=inventory.filter(r=>r.kind==="file"),cards=pickUp(files,opened.all()),there=new Set(cards.map(c=>c.record.id));
  return {cards,folders:inventory.filter(r=>r.kind==="folder"),recent:recents.filter(r=>!there.has(r.id)).slice(0,5),lines:told};
}
const dash=createDash({$,host:{
  open(record){if(busy)return;if(record.kind==="file"&&client.canDownload(spaceOf(record),record.id))selectDownload(record);else openLink(record.id,"Opening…");},
  menu(button,record,event){openMenu(button,record,()=>openLink(record.id,"Opening…"),event);},face(node,{id,name}){node.textContent=initials(name);node.dataset.tone=String(tone(id||name));node.setAttribute("aria-hidden","true");photos.wear(node,id);},look:record=>shownLook(looks,record),picture:(node,record,size,show)=>pictures.add(node,record,size,show),
  start:startNew,goto:id=>$(id).click(),where:record=>record.path?.at(-1)??spaceLabel(spaceNamed(record.space)),openDialog,
  async topFolders(){const active=client,own=home,[list]=await Promise.all([active.topFolders(own.id),folderLooks(active,own.id,own.root)]);return client===active?list.map(r=>({...r,space:own.id})):[];},
  async savePins(ids){const active=client;await active.setPins(home.id,ids);if(client!==active)return;pins=ids;setTimeout(()=>{if(collection==="dashboard")showCollection("dashboard");});},
}});
async function switchPin(record){
  const done=await runApart("Saving…",async c=>{const now=await c.readPins(home.id),on=!now.includes(record.id),next=on?[...now,record.id]:now.filter(id=>id!==record.id);if(on&&now.length>=MAX_PINS)throw Error("At most "+MAX_PINS+" folders can be pinned.");await c.setPins(home.id,next);pins=next;return on;});
  if(!done||done.error)return;
  if(collection==="dashboard")await showCollection("dashboard");status(done.value?"On your dashboard: "+record.name:"Off your dashboard: "+record.name,"positive");
}

// Until the search of the server knows: these are not where they were any more.
function leave(ids,deleted=true){for(const id of ids){starChanges.delete(id);if(deleted)gone.set(id,Date.now());}}
// Run one change, then show the folder again whatever happened: a refused or
// unknown change is best judged by the actual content.
async function runChange(progress,action,refused=null){
  if(busy||!client||!space||pendingUpload())return;
  const active=client,target=space,folder=stack.at(-1),current=++generation;
  busy=true;controls();status(progress);
  let outcome,kind="positive";
  const still=()=>current===generation&&client===active;
  try{
    outcome=await action(active,target.id,folder.id,still);
    if(typeof outcome!=="string"){kind=outcome.kind;outcome=outcome.text;}
  }
  catch(error){
    if(current!==generation||client!==active)return;
    if(error.code==="session"){endSession();return;}
    outcome=error.message||"The change could not be confirmed.";kind="negative";
    if(error.code==="invalid"){status(outcome,kind,!!refused);refused?.(outcome);return;}
  }finally{if(current===generation&&client===active){busy=false;controls();}}
  if(current!==generation||client!==active)return;
  if(await showFolder()&&client===active&&stack.at(-1)?.id===folder.id){status(outcome,kind);refreshQuota();}
}
$("rename-form").addEventListener("submit",event=>{
  event.preventDefault();
  const record=managed,typed=$("rename-name").value,name=typed.normalize("NFC");if(!record||busy)return;
  closeDialog("rename-dialog");
  if(name===record.name)return;
  runChange("Renaming…",async(c,s,f)=>{const next=await c.renameItem(s,f,record.id,name);leave([record.id],false);return "Renamed to: "+next.name;},
    problem=>{openRename(record);$("rename-name").value=typed;$("rename-error").textContent=problem;});
});
function startMove(record){
  if(busy)return;
  try{client.pickItem(space.id,stack.at(-1).id,record.id);}catch(error){status(error.message,"negative");return;}
  clearManage();controls();$("move-panel").scrollIntoView({block:"nearest"});$("move-cancel").focus();
}
$("move-here").addEventListener("click",()=>{
  const picked=client?.pickedItem();if(!picked||busy)return;
  leave(picked.items?.map(i=>i.id)??[picked.id],false);
  if(picked.items)changeMany("Moving","moved here",(c,s,f,tell)=>c.placeItems(s,f,stack.map(x=>x.id),undefined,tell));
  else runChange("Moving…",async(c,s,f)=>"Moved here: "+(await c.placePicked(s,f,stack.map(x=>x.id))).name);
});
$("move-cancel").addEventListener("click",()=>{if(busy)return;client?.dropPicked();controls();titleNode().focus();status("Nothing was moved.");});

// Runs one step beside the open list. Null: it was not tried, or the session is over.
async function runApart(progress,action,quiet=false){
  if(busy||!client||pendingUpload()){status("Wait until the current work is finished.","negative");return null;}
  const active=client,run=generation;busy=true;controls();status(progress,"info",quiet);
  try{const value=await action(active);return client===active?{value}:null;}
  catch(error){if(client!==active)return null;if(error.code==="session"){endSession();return null;}status(error.message||"This did not work.","negative");return {error};}
  finally{if(client===active&&generation===run){busy=false;controls();}}
}
// The trash ends the listing of the open folder, which is read again after the settings.
let stale=false;
async function reread(){
  if(!stale||busy||!client||settings.on()||writer.on()||pendingUpload())return;
  stale=false;if(collection)await showCollection(collection);else if(space)await showFolder();
}
// Deleting for good needs a second, separate step which names what is lost.
let forever=null;
function askForever(title,names,run){forever=run;$("trash-question").textContent=title;$("trash-names").textContent=names;openDialog("trash-confirm");$("trash-keep").focus();}
function closeForever(){forever=null;closeDialog("trash-confirm");}
$("trash-keep").addEventListener("click",()=>{if(!busy)closeForever();});
$("trash-purge").addEventListener("click",()=>{if(busy||!forever)return;const run=forever;closeForever();run();});
// The event of an earlier closing may arrive when the next question is already open.
$("trash-confirm").addEventListener("close",()=>{if(!$("trash-confirm").open)forever=null;});

$("folder-create-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const folder=stack.at(-1);
  if(busy||!folder||!client?.canCreateFolder(space?.id,folder.id))return;
  const active=client,current=++generation,name=$("new-folder-name").value;
  closeDialog("folder-dialog");clearDownload();clearSubtree();busy=true;controls();status("Creating folder…");
  let outcome=null;
  try{
    const created=await active.createFolder(space.id,folder.id,name);
    if(current!==generation||client!==active)return;
    outcome="Folder created: "+created.name;
  }catch(error){
    if(current!==generation||client!==active)return;
    if(error.code==="session"){endSession();return;}
    const problem=error.message||"The new folder could not be confirmed.";status(problem,"negative",true);
    openDialog("folder-dialog");$("folder-error").textContent=problem;
  }finally{
    if(current===generation&&client===active){busy=false;controls();}
  }
  if(current===generation&&client===active&&outcome!==null){
    const refreshed=await showFolder();
    if(refreshed&&client===active&&space&&stack.at(-1)?.id===folder.id)status(outcome,"positive");
  }
});


$("subtree-clear").addEventListener("click",()=>{if(!busy){clearSubtree();controls();$("folder-search").focus();}});
$("subtree-cancel").addEventListener("click",()=>searchController?.abort());
$("subtree-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const folder=stack.at(-1),active=client,selected=space;
  const query=$("folder-search").value.trim();
  if(busy||pendingUpload()||!active||!selected||!folder||!renderEntry||!query)return;
  const current=++generation;
  // The results have their place in the view with one folder.
  if(pair.on()){dropPair();renderPath();repaint();}
  clearDownload();$("subtree-results").replaceChildren();
  const controller=new AbortController();searchController=controller;
  $("subtree-panel").hidden=false;$("subtree-status").textContent="Searching…";busy=true;controls();
  try{
    const report=await active.searchSubtree(selected.id,folder.id,query,controller.signal);
    if(current!==generation||client!==active)return;
    // What is in the open folder itself is listed above already.
    for(const result of report.results.filter(r=>r.path.length)){
      const open=openPart(result.record,()=>{
        if(busy||client!==active||pendingUpload()||space!==selected||stack.at(-1)?.id!==folder.id)return;
        if(result.path.some(step=>stack.some(ancestor=>ancestor.id===step.id))){
          $("subtree-status").textContent="Folder path repeats an ancestor; navigation refused.";return;
        }
        if(stack.length+result.path.length>64){
          $("subtree-status").textContent="Folder depth limit reached.";return;
        }
        stack.push(...result.path);showFolder();
      },"in "+[folder.name,...result.path.map(step=>step.name)].join(" / "));
      open.querySelector(".drive-size").remove();open.setAttribute("aria-label","Open the folder of "+result.record.name);
      $("subtree-results").append(entryLine(open));
    }
    $("subtree-status").textContent=count($("subtree-results").children.length,"match","matches")+" in "+count(report.folders,"folder")+(report.limited?". There may be more: the search stops after 32 folders, 5,000 items or 100 matches.":".");
  }catch(error){
    if(current!==generation||client!==active)return;
    if(error.code==="session"){endSession();return;}
    $("subtree-results").replaceChildren();
    $("subtree-status").textContent=controller.signal.aborted?"Search cancelled.":error.message||"Search failed.";
  }finally{
    if(current===generation&&client===active){searchController=null;busy=false;controls();}
  }
});

function closeTray(){clearTimeout(trayTimer);tray=null;renderBatch();$("upload-status").textContent="";}
$("upload-close").addEventListener("click",()=>{if(!pendingUpload()){closeTray();controls();}});
function renderBatch(){
  const items=tray?.items??[];
  $("upload-list").hidden=!items.length;
  $("upload-list").replaceChildren(...items.map(item=>{
    const line=document.createElement("li"),name=document.createElement("span"),state=document.createElement("span");
    name.textContent=item.name;name.dir="auto";line.append(name,state);
    line.dataset.state=item.state;state.textContent=describe(item);return line;
  }));
}
function updateBatch(item,progress=null){
  const line=$("upload-list").children[tray.items.indexOf(item)];if(!line)return;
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
  const tell=done=>{if(!done?.replaced)return null;if(total===1)queue.text="New version uploaded: "+done.name+"."+({yes:" The earlier one is kept.",changed:" The file was changed in the meantime; that content is kept as an earlier version."}[done.kept]??"");return {how:"version"};};
  // The name can be taken. The person chose in the settings what happens then.
  async function sendFile(file,target){
    const {way,one,taken}=await active.uploadPlace(selected.id,target,file,signal),same=prefs.get("same");
    if(way==="same")return {how:"same"};
    if(way==="version"&&same==="version")return tell(await active.startReplace(selected.id,target,{id:one.id,version:one.version},file,signal,progress));
    if(way!=="new"&&same==="skip")throw Object.assign(new Error("Left out: this name is already there."),{code:"conflict"});
    const free=way!=="new"&&same==="both"?freeName(file.name,taken):null;
    await active.startUpload(selected.id,target,free?new File([file],free,{type:file.type}):file,signal,progress);return free?{how:"both",as:free}:null;
  }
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
      start:async(file,target)=>queue.replace?tell(await active.startReplace(selected.id,target,queue.replace,file,signal,progress)):sendFile(file,target),
      resume:async()=>tell(await active.resumeUpload(signal,progress)),
      retryWait:ms=>waitForNetwork(ms,signal),
      onChange(item){
        if(!still())return;
        sending=item.state==="sending"?item:null;updateBatch(item);uploadControls();
        if(item.state==="retrying"){$("upload-status").textContent=describe(item);status(describe(item)+" You can also pause the upload.","warning");}
        else if(item.state==="sending"&&$("graph-status").dataset.kind==="warning")status("Uploading…");
      }});
  }catch(e){
    if(!still())return;
    if(e.code==="session"){endSession();return;}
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
  const outcome=mode==="cancel"?{kind:"positive",text:"Upload cancelled."+(total>1?" "+summarize(queue).text:"")}:queue.text?{kind:"positive",text:queue.text}:summarize(queue);
  batch=null;
  const refreshed=await showFolder();
  if(client===active&&space?.id===selected.id&&stack.at(-1)?.id===folder.id){
    tray=queue;renderBatch();
    $("upload-status").textContent=outcome.text+(refreshed?"":" The folder could not be read again.");
    if(refreshed){status(outcome.text,outcome.kind);refreshQuota();}
    // Nothing is left to read when everything arrived.
    if(outcome.kind==="positive")trayTimer=setTimeout(()=>{if(!pendingUpload()){closeTray();controls();}},8000);
    uploadControls();
  }
}
function startBatch(found){
  if(!mayDrop())return;
  found=[...found];$("upload-file").value="";$("upload-folder").value="";
  if(!found.length){status("There is nothing to upload in this folder.","negative");return;}
  if(found.length>MAX_FILES){status("Choose up to "+MAX_FILES.toLocaleString()+" files at a time.","negative");return;}
  clearTimeout(trayTimer);tray=batch=createBatch(found);renderBatch();performUpload("start");
}
// A new version keeps the name of the file, whatever the chosen one is called.
let replacing=null;
function pickReplacement(record){replacing=record;$("replace-file").value="";$("replace-file").click();}
$("replace-file").addEventListener("change",()=>{
  const [file]=$("replace-file").files,record=replacing;replacing=null;$("replace-file").value="";
  if(!file||!record||!mayDrop()||!client.canReplace(space.id,stack.at(-1).id,record.id))return;
  if(!sameKind(record.name,file.name)){status("“"+file.name+"” is another kind of file than “"+record.name+"”. Upload it as a file of its own.","negative");return;}
  clearTimeout(trayTimer);tray=batch=createBatch([new File([file],record.name,{type:file.type})]);batch.replace={id:record.id,version:record.version};renderBatch();performUpload("start");
});
$("upload-file").addEventListener("change",()=>{if($("upload-file").files.length)startBatch($("upload-file").files);});
$("upload-folder").addEventListener("change",()=>{
  try{if($("upload-folder").files.length)startBatch(fromPicker($("upload-folder").files));}
  catch(error){$("upload-folder").value="";status(error.message,"negative");}
});
// A file dropped beside the page would otherwise replace it and end the session.
const holdsFiles=event=>[...event.dataTransfer?.types??[]].includes("Files");
const mayDrop=()=>!writer.on()&&!busy&&!pendingUpload()&&!!client?.canUpload(space?.id,stack.at(-1)?.id);
const markDrop=(on,node=null)=>{for(const id of ["file-panel","guide"])$(id).toggleAttribute("data-drop",on);pair.markDrop(on?node:null);};
const mayDropOn=node=>pair.isRest(node)?!busy&&!pendingUpload()&&!!client?.mayFill(pair.rest.space.id,pair.rest.stack.at(-1).id):mayDrop();
addEventListener("dragover",event=>{
  if(!holdsFiles(event))return;
  event.preventDefault();const ok=mayDropOn(event.target);event.dataTransfer.dropEffect=ok?"copy":"none";markDrop(ok,event.target);
});
addEventListener("dragleave",event=>{if(!event.relatedTarget)markDrop(false);});
addEventListener("drop",event=>{
  if(!holdsFiles(event))return;
  event.preventDefault();markDrop(false);if(!mayDropOn(event.target)||pair.isRest(event.target)&&!changeSides()||!mayDrop())return;
  guide.finish();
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
  batch=null;controls();
  if(await showFolder()&&client===active){
    renderBatch();uploadControls();
    status("The folder was read again. If the file is listed, it arrived; otherwise upload it again.");
  }
});
// Ask before leaving while an upload can still be finished.
addEventListener("beforeunload",event=>{
  const pending=client?.uploadState();
  if((pending&&pending.phase!=="uncertain")||(batch&&remaining(batch))||bundling)event.preventDefault();
});
showView();
start();
