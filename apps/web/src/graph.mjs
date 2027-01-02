// SPDX-License-Identifier: Apache-2.0
import {checkIntegrity, MAX_BYTES} from "./integrity.mjs";
import {createUploadEngine} from "./upload.mjs";
import {MAX_TRANSFER,CHECKSUM_QUERY,createChecksum,createBreather,createCollector,parseChecksum,parseChecksums,waitForNetwork} from "./transfer.mjs";
import {createContinuity} from "./continuity.mjs";
import {createManager} from "./manage.mjs";
import {createCopier,placeFor} from "./copy.mjs";
import {compareFolders} from "./compare.mjs";
import {MAX_FOUND} from "./find.mjs";
import {MAX_PHOTO} from "./photo.mjs";
import {readAnalytics,noteUsage,writeUsage} from "./analytics.mjs";
import {MAX_HAPPENED,readHappened} from "./happened.mjs";
import {LOOK_QUERY,PIN_QUERY,USAGE_QUERY,parseUsage,changeBody,parseLooks,parsePins,writePins,writeLook} from "./looks.mjs";
import {createSharing} from "./sharing.mjs";
import {createVersions,versionPath,VERSION_TAG} from "./versions.mjs";
import {validateFolderName,folderPath,nameKey,isLocalWriteOrigin} from "./workspace.mjs";
const PREFIX = "/graph/v1.0";
const MAX_BODY = 4 * 1024 * 1024;
const MAX_ENTRIES = 5000;
const FOLDER_PAGE_QUERY = "?gc-page-size=200";
const MAX_FOLDER_PAGES = 32;
const MAX_FOLDER_BYTES = 32 * 1024 * 1024;
const FOLDER_CONTINUATION = /^\?gc-page-size=200&gc-page-token=([1-9][0-9]{0,3})\.([0-9a-f]{64})$/;
function continuation(value) {
  if (typeof value !== "string" || value.length > 120) fail("incomplete","Unsupported folder continuation.");
  const match=FOLDER_CONTINUATION.exec(value);
  if (!match || match[0]!==value) fail("incomplete","Unsupported folder continuation.");
  return {offset:Number(match[1]),digest:match[2]};
}
const ID = /^[A-Za-z0-9_$!.@+-]{1,512}$/;
const TOKEN = /^[A-Za-z0-9._~+/-]{1,8192}={0,2}$/;
const MAX_PROCESSING_WAITS=20;
// Pauses before an interrupted download asks for the rest, in seconds.
const DOWNLOAD_WAITS=[1,2,4,8,15,30,30,60,60,60];
// Allowance for moving content on a slow connection (64 KiB per second), on top
// of the fixed limit for an answer to start.
const transferTime=bytes=>15000+Math.ceil(bytes/65.536);
const NOT_HERE="This link leads to something that is not in your Drive, or that you may not open.";
export class GraphError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
function fail(code, message) { throw new GraphError(code, message); }
// The server was not reached at all. That is not the same as an answer that says no.
function unreached(message) { throw Object.assign(new GraphError("network",message),{away:true}); }
// The web server in front answers like this when Drive itself does not.
const noAnswer=status=>[502,503,504].includes(status);
function validId(value) {
  if (typeof value !== "string" || !ID.test(value) || value === "." || value === "..")
    fail("invalid", "Unsupported resource identifier.");
  return value;
}
const MAX_BUNDLE=2000, MAX_STARRED=500, MAX_RECENT=100, MAX_PICTURE=2*1024*1024;
function label(value) {
  if (typeof value !== "string" || !value.length || value.length > 1024 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value))
    fail("invalid", "Invalid resource name.");
  return value;
}
function object(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
// Shown only; a missing or odd value is left out instead of refusing the space.
function spaceQuota(value) {
  if (!object(value) || !Number.isSafeInteger(value.used) || value.used < 0) return null;
  return Object.freeze({used:value.used, total:Number.isSafeInteger(value.total) && value.total > 0 ? value.total : null});
}
// Starred and recent items come from the search of the server. Only items of spaces
// which were discovered are taken; "path" are the names of the folders they are in.
function searchHits(body, spaces, wanted) {
  const containers=object(body)&&Array.isArray(body.value)&&body.value.length===1&&object(body.value[0])?body.value[0].hitsContainers:null;
  if (!Array.isArray(containers) || containers.length!==1 || !object(containers[0])) fail("invalid","Invalid search result.");
  const hits=containers[0].hits ?? [];
  if (!Array.isArray(hits) || hits.length>MAX_STARRED) fail("invalid","Invalid search result.");
  const own=hits.map(h=>object(h)?h.resource:null).filter(r=>object(r)&&!r.remoteItem&&wanted(r)&&
    spaces.has(r.parentReference?.driveId)&&typeof r.id==="string"&&r.id.startsWith(r.parentReference.driveId+"!"));
  const records=validateList({value:own},false).records.map((record,i)=>{
    const {driveId,path}=own[i].parentReference,names=typeof path==="string"?path.split("/").filter(Boolean):null;
    if (!names || names.length>64) fail("invalid","Invalid search result.");
    return Object.freeze({...record, space:driveId, path:Object.freeze(names.map(label))});
  });
  return {records:records.filter(r=>r.kind!=="other"), more:containers[0].moreResultsAvailable===true};
}
// Hits of the search window. What others share comes with the shared folder it is in: its
// way starts there, because nothing above is known.
function foundItems(body, spaces) {
  const {records,more}=searchHits(body,spaces,r=>object(r.file)||object(r.folder)),seen=new Set(records.map(r=>r.id)),place=new Map(),shared=[];
  body.value[0].hitsContainers[0].hits?.forEach((hit,i)=>{
    const r=object(hit)?hit.resource:null;if(!object(r))return;
    if(!place.has(r.id))place.set(r.id,i);if(!object(r.remoteItem)||seen.has(r.id))return;
    const cut=typeof r.id==="string"?r.id.indexOf("!"):-1,path=r.parentReference?.path,names=typeof path==="string"?path.split("/").filter(Boolean):[];
    if(cut<1||names.length>64||typeof r.remoteItem.id!=="string")fail("invalid","Invalid search result.");
    const [record]=validateList({value:[{...r,remoteItem:undefined}]},false).records;if(record.kind==="other")return;
    seen.add(r.id);shared.push(Object.freeze({...record,starred:false,space:r.id.slice(0,cut),path:Object.freeze(names.map(label)),shared:Object.freeze({root:validId(r.remoteItem.id),name:label(r.remoteItem.name??record.name)})}));
  });
  return Object.freeze({records:Object.freeze([...records,...shared].sort((a,b)=>place.get(a.id)-place.get(b.id))),more});
}
function validateList(body, spaces) {
  // OpenCloud v1 GetDrivesV1 can emit null; ListResponse omits empty value.
  if (spaces && body === null) return {records:[],next:null};
  if (!object(body)) fail("invalid", "Invalid Graph response.");
  const pagingKeys=Object.keys(body).filter(k=>/nextlink|skiptoken|deltalink/i.test(k));
  let next=null;
  if (pagingKeys.length) {
    if (spaces || pagingKeys.length!==1 || pagingKeys[0]!=="@odata.nextLink")
      fail("incomplete","Unsupported Graph continuation.");
    next=body["@odata.nextLink"];
    continuation(next);
  }
  let value = Object.hasOwn(body, "value") ? body.value : (Object.keys(body).length === 0 ? [] : null);
  if (!Array.isArray(value) || value.length > MAX_ENTRIES)
    fail("invalid", "Invalid or oversized Graph inventory.");
  // The server also lists every received share as a space of its own, with an
  // identifier of another form. They are read as what they are, see sharing.mjs.
  if (spaces) value=value.filter(entry=>!(object(entry)&&entry.driveType==="mountpoint"));
  const seen = new Set();
  const records=value.map(entry => {
    if (!object(entry)) fail("invalid", "Invalid Graph item.");
    const id = validId(entry.id);
    if (seen.has(id)) fail("invalid", "Duplicate resource identifier.");
    seen.add(id);
    const name = label(entry.name);
    if (spaces) {
      if (!object(entry.root)) fail("invalid", "Missing space root.");
      // A virtual space only collects what others shared; nothing can be added to it.
      const quota=spaceQuota(entry.quota);
      return Object.freeze({id, name, root:validId(entry.root.id), ...(entry.driveType==="virtual"?{virtual:true}:{}),
        ...(entry.driveType==="personal"?{personal:true}:{}), ...(quota?{quota}:{})});
    }
    const folder = object(entry.folder), file = object(entry.file);
    // Unknown facets (remote items, packages etc.) cannot be traversed.
    const kind = folder && !file && !entry.remoteItem ? "folder" : file && !folder && !entry.remoteItem ? "file" : "other";
    const size = entry.size;
    if (size !== undefined && (!Number.isSafeInteger(size) || size < 0)) fail("invalid", "Invalid resource size.");
    const modified=typeof entry.lastModifiedDateTime==="string"?Date.parse(entry.lastModifiedDateTime):NaN;
    return Object.freeze({id, name, kind, size:size ?? null, ...(Number.isSafeInteger(modified)?{modified}:{}),
      ...(kind==="file"&&typeof entry.eTag==="string"&&VERSION_TAG.test(entry.eTag)?{version:entry.eTag}:{}),
      ...(entry["@libre.graph.me.following"]===true?{starred:true}:{})});
  });
  return {records,next};
}
async function readJSON(response) {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") || ""))
    fail("invalid", "Graph did not return JSON.");
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY))
    fail("invalid", "Graph response exceeds size limit.");
  if (!response.body) fail("invalid", "Empty Graph response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", {fatal:true});
  let size=0, text="";
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>MAX_BODY) fail("invalid", "Graph response exceeds size limit.");
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    return {body:JSON.parse(text),bytes:size};
  } catch (error) {
    if (error instanceof GraphError) throw error;
    fail("invalid", "Malformed or interrupted Graph response.");
  } finally {
    try { await reader.cancel(); } catch {}
    reader.releaseLock();
  }
}
export function createGraphClient({origin, token, fetcher=globalThis.fetch, accountWrites=false, developmentWrites=false, processingDelay=500, lostDelay=300, parseTrash, parseVersions, authorize=null}) {
  let base;
  try { base=new URL(origin); } catch { fail("invalid","Invalid application origin."); }
  const loopback = base.protocol==="http:" && ["127.0.0.1","localhost","[::1]"].includes(base.hostname);
  if (base.origin!==origin || !(base.protocol==="https:" || loopback))
    fail("invalid","A secure same-origin deployment is required.");
  if (typeof token!=="string" || !TOKEN.test(token)) fail("invalid","Enter a valid access token.");
  // accountWrites is for tokens the provider issued to this page at sign-in.
  // Pasted tokens may write only on a local test server.
  const writesEnabled=accountWrites===true||developmentWrites===true&&isLocalWriteOrigin(origin);
  const writable=(spaceId,itemId)=>!!spaceId&&!!itemId&&writesEnabled&&!closed&&!upload.state()&&spaces.get(spaceId)?.virtual!==true&&
    (spaces.get(spaceId)?.received!==true||rights.get(itemId)===true)&&
    currentFolder?.spaceId===spaceId&&currentFolder?.itemId===itemId;
  // The same without the folder being open. What is in it is read right before a change.
  const mayWrite=(spaceId,itemId)=>!!spaceId&&!!itemId&&writesEnabled&&!closed&&!upload.state()&&!!spaces.get(spaceId)&&spaces.get(spaceId).virtual!==true&&
    (spaces.get(spaceId).received!==true||rights.get(itemId)===true)&&allowed.get(spaceId)?.has(itemId)===true;
  let secret=token;
  token=null;
  let closed=false, busy=false, session=new AbortController(), spaces=new Map(), allowed=new Map(), files=new Map();
  // Folders which others share: true if this person may change what is in them.
  // It only decides what is offered here; the server decides what is done.
  const rights=new Map();
  // "collected" are the items of the last list that is not a folder.
  let continuity=null, currentFolder=null, collected=[], starTouched=new Map();
  // The listing of a second folder which is shown beside the open one.
  let beside=null;
  const fileOf=id=>files.get(id)??beside?.files.get(id);
  // Items whose rights were read, with the folders on the way to them.
  const explained=new Map();
  const shareable=(space,id)=>listed(id)??(allowed.get(space)?.has(id)?{id,kind:"folder"}:explained.get(space+" "+id));
  const listed=id=>currentFolder?.records.find(r=>r.id===id)??collected.find(r=>r.id===id)??starTouched.get(id);
  function clearContinuity(){continuity?.transfer.discard();continuity=null;}
  async function serial(action) {
    if (closed) fail("session", "Session is closed.");
    if (busy) fail("busy", "Another Graph request is active.");
    busy=true;
    try { return await action(); } finally { busy=false; }
  }
  // The token may have expired while the device was offline or asleep.
  async function authorized(){
    const ready=await authorize();
    if(closed)fail("session","Session is closed.");
    if(!ready)unreached("The sign-in could not be renewed yet.");
  }
  // Another Wi-Fi, or a VPN that connects, makes a browser drop every request under way.
  // What only reads, or does no harm twice, is asked for again. Changes never are.
  async function send(url,options,again){
    for(let n=0;;n++){
      try{return await fetcher(url,options);}
      catch(error){if(!again||n===2||closed||options.signal.aborted)throw error;}
      await waitForNetwork(lostDelay*3**n,options.signal);
      if(closed||options.signal.aborted)throw new Error("stopped");
    }
  }
  async function requestResponse(path, signal, binary=false, range=null, size=0) {
    if (closed) fail("session","Session is closed.");
    if(authorize)await authorized();
    const url=new URL((binary?"":PREFIX)+path,base);
    // The answer must start in time; its content may then take longer.
    const answer=new AbortController(),timer=setTimeout(()=>answer.abort(),15000);
    const requestSignal=AbortSignal.any([session.signal,answer.signal,AbortSignal.timeout(transferTime(size)),...(signal?[signal]:[])]);
    let response;
    try {
      response=await send(url.href,{method:"GET",headers:{Accept:binary?"application/octet-stream":"application/json",Authorization:"Bearer "+secret,...(range?{Range:"bytes="+range.start+"-"+range.end,...(range.etag?{"If-Range":range.etag,"If-Match":range.etag}:{})}:{})},
        credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:requestSignal},!binary);
    } catch {
      if(closed||signal?.aborted)fail("network","Graph request failed or was cancelled.");
      unreached("Graph request failed or was cancelled.");
    }
    finally { clearTimeout(timer); }
    if (closed || requestSignal.aborted) {
      try { await response.body?.cancel(); } catch {}
      fail(closed?"session":range?"network":"session","Request was cancelled.");
    }
    if (response.redirected || (response.url && response.url!==url.href)) {
      try { await response.body?.cancel(); } catch {}
      fail(range?"invalid":"network","Unexpected Graph response destination.");
    }
    if (response.status!==(range?206:200)) {
      try { await response.body?.cancel(); } catch {}
      if(response.status===401) { close(); fail("session","Access token rejected or expired."); }
      if(response.status===403 || response.status===404) fail("denied","Resource unavailable or access denied.");
      if(binary && response.status===425) {
        const error=new GraphError("network","The file is still being processed; try again shortly.");
        error.processing=true;throw error;
      }
      if(binary && response.status===429) fail("busy","The server is making other previews.");
      if(!binary && response.status===409) fail("stale","Folder changed during enumeration; refresh and try again.");
      if(range && (response.status===200||response.status===412||response.status===416)) fail("stale","Server did not honor the range or version; restart transfer.");
      if(!range&&noAnswer(response.status))unreached("Graph request failed (HTTP "+response.status+").");
      fail(range && ![408,429,500,502,503,504].includes(response.status)?"invalid":"network","Graph request failed (HTTP "+response.status+").");
    }
    return {response,requestSignal};
  }
  async function request(path, signal) {
    const {response,requestSignal}=await requestResponse(path,signal);
    const result=await readJSON(response);
    if (closed || requestSignal.aborted) fail("session","Request was cancelled.");
    return result;
  }
  async function readChildren(spaceId,itemId,signal) {
    const path="/drives/"+encodeURIComponent(spaceId)+"/items/"+encodeURIComponent(itemId)+"/children";
    const deadline=AbortSignal.timeout(30000);
    const listingSignal=AbortSignal.any([session.signal,deadline,...(signal?[signal]:[])]);
    const guard=()=>{
      if(closed)fail("session","Session closed.");
      if(listingSignal.aborted)fail("network","Folder enumeration cancelled or timed out.");
    };
    let query=FOLDER_PAGE_QUERY,previous=null,digest=null,totalBytes=0;
    const records=[],seen=new Set();
    try {
      for(let pageIndex=0;pageIndex<MAX_FOLDER_PAGES;pageIndex++) {
        guard();
        // The selected origin and collection path are fixed. A continuation
        // can supply only the exact validated query, never a URL or path.
        const {body,bytes}=await request(path+query,listingSignal);
        guard();
        totalBytes+=bytes;
        if(totalBytes>MAX_FOLDER_BYTES)fail("incomplete","Folder enumeration exceeds the byte limit.");
        const page=validateList(body,false);
        const paginated=pageIndex>0||page.next!==null;
        if(paginated&&(page.records.length<1||page.records.length>200))
          fail("incomplete","Invalid folder page size.");
        if(records.length+page.records.length>MAX_ENTRIES)
          fail("incomplete","Folder enumeration exceeds the item limit.");
        for(const record of page.records) {
          guard();
          if(seen.has(record.id)||(paginated&&previous!==null&&record.id<=previous))
            fail("invalid","Repeated or unordered folder identity.");
          seen.add(record.id);previous=record.id;records.push(record);
        }
        if(page.next===null){guard();return records;}
        const next=continuation(page.next);
        if(next.offset!==records.length||(digest!==null&&digest!==next.digest)||records.length>=MAX_ENTRIES)
          fail("incomplete","Folder continuation does not match the current inventory.");
        digest=next.digest;query=page.next;
      }
      fail("incomplete","Folder enumeration exceeds the page limit.");
    } catch(error) {
      guard();
      throw error;
    }
  }
  function uploadGuard(signal){
    if(closed)fail("session","Session closed.");
    if(signal?.aborted)fail("network","Upload paused.");
  }
  async function uploadRequest(path,{method,signal,body,headers,auth=false,work=0,again=["GET","PROPFIND"].includes(method)}){
    uploadGuard(signal);
    const url=new URL(path,base);
    if(url.origin!==origin)fail("invalid","Unexpected transfer destination.");
    if(auth&&authorize){await authorized();uploadGuard(signal);}
    const requestSignal=AbortSignal.any([session.signal,AbortSignal.timeout(transferTime(body?.size??work)),...(signal?[signal]:[])]);
    let r;
    try{r=await send(url.href,{method,body,headers:{...(auth?{Accept:"application/json"}:{}),...headers,...(auth?{Authorization:"Bearer "+secret}:{})},credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:requestSignal},again);}
    catch{if(closed)fail("session","Session closed.");if(signal?.aborted)fail("network","The connection was interrupted. Try again.");unreached("The connection was interrupted. Try again.");}
    if(closed||requestSignal.aborted||r.redirected||(r.url&&r.url!==url.href)){
      try{await r.body?.cancel();}catch{}
      uploadGuard(signal);fail("network","Transfer response not confirmed.");
    }
    if(auth&&r.status===401){try{await r.body?.cancel();}catch{}close();fail("session","Access token rejected or expired.");}
    return r;
  }
  // The backend finishes uploads asynchronously and answers 425 until then.
  // Wait a bounded time for the published content; this never writes.
  async function processedContent(path,signal,size){
    for(let wait=0;;wait++){
      try{return await requestResponse(path,signal,true,null,size);}
      catch(error){if(!error.processing||wait>=MAX_PROCESSING_WAITS)throw error;}
      const stop=AbortSignal.any([session.signal,...(signal?[signal]:[])]);
      if(!stop.aborted)await new Promise(resolve=>{
        const timer=setTimeout(resolve,processingDelay);
        stop.addEventListener("abort",()=>{clearTimeout(timer);resolve();},{once:true});
      });
      uploadGuard(signal);
    }
  }
  async function uploadReadback(id,size,digest,signal){
    const {response,requestSignal}=await processedContent("/dav/spaces/"+encodeURIComponent(id),signal,size);
    const reader=response.body?.getReader();
    if(!reader)fail("integrity","Missing upload readback.");
    try{
      if(response.headers.get("OC-FileId")!==id||response.headers.has("Content-Range")||response.headers.get("Content-Length")!==String(size))
        fail("integrity","Upload readback identity or size differs.");
      const bytes=new Uint8Array(size);let received=0;
      for(;;){
        uploadGuard(requestSignal);
        const {done,value}=await reader.read();if(done)break;
        if(received+value.byteLength>size)fail("integrity","Upload readback exceeds size.");
        bytes.set(value,received);received+=value.byteLength;
      }
      if(received!==size)fail("integrity","Upload readback incomplete.");
      const result=await checkIntegrity(new Blob([bytes]),digest);
      uploadGuard(requestSignal);
      if(!result.match)fail("integrity","Upload readback SHA-256 mismatch.");
      return result;
    }catch(e){if(e instanceof GraphError)throw e;fail("network","Upload readback interrupted.");}
    finally{try{await reader.cancel();}catch{}reader.releaseLock();}
  }
  // The checksum the server stores for a file, or null while it has none.
  async function storedChecksum(id,signal){
    const response=await uploadRequest("/dav/spaces/"+encodeURIComponent(id),{method:"PROPFIND",signal,auth:true,body:CHECKSUM_QUERY,headers:{Depth:"0","Content-Type":"application/xml"}});
    const length=Number(response.headers.get("content-length")??0);
    if(response.status!==207||length>65536){
      try{await response.body?.cancel();}catch{}
      if([207,403,404].includes(response.status))fail("denied","The stored file could not be checked.");
      if(response.status===425)return null;
      fail("network","The stored file could not be checked.");
    }
    let text;try{text=await response.text();}catch{fail("network","The stored file could not be checked.");}
    return parseChecksum(text,id);
  }
  // The checksums of all files in a folder. Empty if the server does not tell them.
  async function folderChecksums(id,signal){
    const response=await uploadRequest("/dav/spaces/"+encodeURIComponent(id),{method:"PROPFIND",signal,auth:true,body:CHECKSUM_QUERY,headers:{Depth:"1","Content-Type":"application/xml"}});
    if(response.status!==207||Number(response.headers.get("content-length")??0)>MAX_BODY){try{await response.body?.cancel();}catch{}return new Map();}
    try{return parseChecksums(await response.text());}catch{return new Map();}
  }
  // Properties of folders which the server keeps for this app, see looks.mjs.
  async function property(id,{depth="0",body,change=false,signal}){
    const response=await uploadRequest("/dav/spaces/"+encodeURIComponent(id),{method:change?"PROPPATCH":"PROPFIND",signal,auth:true,body,again:true,headers:{...(change?{}:{Depth:depth}),"Content-Type":"application/xml"}});
    if(response.status!==207||Number(response.headers.get("content-length")??0)>MAX_BODY){
      try{await response.body?.cancel();}catch{}
      if(!change&&noAnswer(response.status))unreached("This could not be read.");
      fail([403,404].includes(response.status)?"denied":"network",change?"This could not be saved.":"This could not be read.");
    }
    try{return await response.text();}catch{fail("network","The connection was interrupted.");}
  }
  // A large file takes longer to be processed.
  async function processedChecksum(id,size,signal){
    for(let left=MAX_PROCESSING_WAITS+Math.ceil(size/33554432);;left--){
      const found=await storedChecksum(id,signal);
      if(found)return found;
      if(left<=0)fail("network","The file is still being processed; try again shortly.");
      const stop=AbortSignal.any([session.signal,...(signal?[signal]:[])]);
      await waitForNetwork(processingDelay,stop,{});
      uploadGuard(signal);
    }
  }
  // The item and the folders above it, from the top.
  // In what somebody else shares, the way ends at the shared folder: what it is in stays hidden.
  async function above(spaceId,itemId,signal,shared=null){
    const {root}=spaces.get(spaceId),folders=[],seen=new Set();let first=null;
    for(let id=itemId;;){
      const {body:item}=await request("/drives/"+encodeURIComponent(spaceId)+"/items/"+encodeURIComponent(id),signal),parent=item?.parentReference?.id;
      if(!object(item)||item.id!==id||seen.has(id)||typeof parent!=="string"||!(parent===root||parent.startsWith(spaceId+"!"))||folders.length>=64)fail("invalid","The folders above this item could not be read.");
      // The server names the top of a space here in another way than in the list of spaces.
      if(object(item.root)){if(shared)fail("denied",NOT_HERE);return {item:first,folders};}
      seen.add(id);
      if(id===itemId)first=item;else folders.unshift(Object.freeze({id:validId(id),name:label(item.name)}));
      if(shared?.has(parent))return {item:first,folders,top:shared.get(parent)};
      if(parent===root)return {item:first,folders};
      id=parent;
    }
  }
  async function readListing(spaceId,itemId,signal){
    const records=await readChildren(spaceId,itemId,signal);
    if(closed)fail("session","Session closed.");
    if(signal?.aborted)fail("network","Folder enumeration cancelled.");
    const found=new Map();
    const scope=allowed.get(spaceId);
    if(!scope) fail("session","Space discovery changed.");
    const newFolders=records.filter(entry=>entry.kind==="folder"&&!scope.has(entry.id));
    if([...allowed.values()].reduce((sum,folders)=>sum+folders.size,0)+newFolders.length>50000) fail("invalid","Session folder limit reached; reconnect to continue.");
    for(const entry of newFolders) scope.add(entry.id);
    if(spaces.get(spaceId).received)for(const entry of records)if(entry.kind==="folder")rights.set(entry.id,rights.get(itemId)===true);
    for(const entry of records) {
      // Only files in the currently displayed directory, with full matching space identity.
      if(entry.kind==="file" && entry.size!==null && entry.size<=MAX_TRANSFER &&
         /^[^$!]+\$[^$!]+$/.test(spaceId) &&
         entry.id.startsWith(spaceId+"!") && entry.id.slice(spaceId.length+1).length>0 &&
         !/[$!]/.test(entry.id.slice(spaceId.length+1)))
        found.set(entry.id,{spaceId,size:entry.size});
    }
    return {folder:{spaceId,itemId,records:[...records]},files:found,records};
  }
  const manager=createManager({origin,request:uploadRequest,list:readChildren,readDelay:2*processingDelay,...(parseTrash?{parse:parseTrash}:{})});
  const copier=createCopier({origin,request:uploadRequest,list:readChildren,readDelay:2*processingDelay,
    async kept(space,id,version,signal){
      if(spaces.get(space)?.received)return false;
      try{return (await versions.list(id,signal)).some(e=>e.version===version);}catch(error){if(error.code==="session")throw error;return false;}
    }});
  // Reads two folders right before something goes from one to the other.
  async function admitBoth(from,to,signal){
    if(!spaces.has(from.space)||!allowed.get(from.space)?.has(from.folder)||!mayWrite(to.space,to.folder))fail("denied","Open both folders first.");
    if(from.folder===to.folder)fail("conflict","Both sides show the same folder.");
    if(!Array.isArray(from.ids)||!from.ids.length||new Set(from.ids).size!==from.ids.length)fail("denied","Choose items of the open folder.");
    currentFolder=null;files.clear();clearContinuity();
    const source=await readChildren(from.space,from.folder,signal),there=await readChildren(to.space,to.folder,signal);
    if(closed)fail("session","Session closed.");
    const items=from.ids.map(id=>source.find(r=>r.id===id)).filter(r=>r&&r.kind!=="other");
    if(items.length!==from.ids.length)fail("conflict","The folder has changed. Look at it again and choose once more.");
    for(const item of items)try{folderPath(from.space,item.id,"probe");}catch{fail("denied","“"+item.name+"” cannot be changed here.");}
    return {items,there};
  }
  // Admit one listed item of the open folder for a change. Any attempt ends the
  // admission of this listing: only a new one admits further changes.
  function admitChange(spaceId,itemId,id){
    const item=writable(spaceId,itemId)?currentFolder.records.find(r=>r.id===id&&r.kind!=="other"):null;
    if(!item)fail("denied","Open the folder first.");
    try{folderPath(spaceId,id,"probe");}catch{fail("denied","This item cannot be changed here.");}
    const {records}=currentFolder;
    return {item,records,begin(){currentFolder=null;files.clear();clearContinuity();}};
  }
  function admitMany(spaceId,itemId,ids){
    if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)fail("denied","Choose items of the open folder.");
    const admitted=ids.map(id=>admitChange(spaceId,itemId,id));
    return {items:admitted.map(a=>a.item),begin:admitted[0].begin};
  }
  async function collect(query,signal){
    clearContinuity();currentFolder=null;collected=[];files.clear();
    const r=await uploadRequest("/graph/v1beta1/search/query",{method:"POST",again:true,signal,auth:true,headers:{"Content-Type":"application/json"},
      body:JSON.stringify({requests:[{entityTypes:["driveItem"],from:0,...query.request}]})});
    if(r.status!==200){try{await r.body?.cancel();}catch{}noAnswer(r.status)?unreached(query.problem):fail("network",query.problem);}
    const {records,more}=searchHits((await readJSON(r)).body,spaces,query.wanted);
    if(closed)fail("session","Session closed.");
    collected=records;
    for(const record of records){
      if(record.kind==="folder")allowed.get(record.space).add(record.id);
      else if(record.size!==null&&record.size<=MAX_TRANSFER)files.set(record.id,{spaceId:record.space,size:record.size});
    }
    return Object.assign([...records],{more});
  }
  async function readPicture(response,requestSignal){
      const type=/^image\/(jpeg|png|gif)$/.exec(response.headers.get("content-type")||""),reader=response.body?.getReader();
      if(!type||!reader){try{await response.body?.cancel();}catch{}fail("denied","There is no preview.");}
      const parts=[];let size=0;
      try{
        for(;;){
          const {done,value}=await reader.read();if(done)break;
          size+=value.byteLength;if(size>MAX_PICTURE)fail("denied","The preview is too large.");
          parts.push(value);
        }
      }catch(error){if(error instanceof GraphError)throw error;fail("network","The preview was interrupted.");}
      finally{try{await reader.cancel();}catch{}reader.releaseLock();}
      if(closed||requestSignal.aborted)fail("network","The preview was interrupted.");
      return new Blob(parts,{type:type[0]});
  }
  const sharing=createSharing({request:uploadRequest,json:readJSON});
  function ownSpace(spaceId){const s=spaces.get(spaceId);if(closed)fail("session","Session closed.");if(!writesEnabled||!s?.personal||s.virtual||s.received)fail("denied","This is not your own Drive.");}
  const versions=createVersions({request:uploadRequest,readDelay:2*processingDelay,...(parseVersions?{parse:parseVersions}:{})});
  // The versions of one file which were listed last. Only these can be read or restored.
  let history=null;
  // Tells whether the replaced content was kept, and whether it was the one on the screen.
  async function replaced(space,done,signal){
    if(!done.replaced)return done;
    let kept="unknown";
    if(!spaces.get(space)?.received)try{
      const list=await versions.list(done.id,signal),place=list.findIndex(e=>e.version===done.replaced.version);
      kept=place===0?"yes":place>0?"changed":"unknown";
    }catch(error){if(error.code==="session")throw error;}
    return Object.freeze({...done,kept});
  }
  const upload=createUploadEngine({origin,request:uploadRequest,list:readChildren,readback:uploadReadback,checksum:processedChecksum,guard:uploadGuard});
  // Without a trusted fingerprint only the identity and size are checked, and
  // the calculated fingerprint is returned for the user to compare.
  // Files over MAX_BYTES are taken in pieces, continue after an interruption, and
  // are compared with the server's checksum instead of a fingerprint.
  // Of an earlier version the server states an SHA-1. It is compared for files up to
  // MAX_BYTES, because the browser can only calculate it over all content at once.
  async function readLarge(size,itemId,signal,onProgress,version=null){
    const path=version?versionPath(itemId,version):"/dav/spaces/"+encodeURIComponent(itemId),sum=createChecksum(),content=createCollector(),breathe=createBreather();
    let total=0,etag=null,failures=0,stated=null;
    while(total<size){
      const before=total;let reader=null;
      try{
        const {response,requestSignal}=await requestResponse(path,signal,true,{start:total,end:size-1,etag},size-total);
        const h=response.headers,tag=h.get("etag"),declared=h.get("content-length");
        const problem=h.get("oc-fileid")!==itemId?"Download resource identity differs.":
          h.get("content-range")!=="bytes "+total+"-"+(size-1)+"/"+size||(declared!==null&&Number(declared)!==size-total)?"Download size differs from inventory.":
          !tag||(etag!==null&&tag!==etag)?"The file changed during the download. Start again.":!response.body?"Missing download body.":"";
        if(problem){try{await response.body?.cancel();}catch{}fail("invalid",problem);}
        // A weak version cannot be continued.
        etag=tag;reader=response.body.getReader();stated??=/^SHA1:([0-9a-f]{40})$/.exec(h.get("oc-checksum")??"")?.[1]??null;
        for(;;){
          let part;try{part=await reader.read();}catch{fail(closed?"session":"network","Download interrupted.");}
          if(closed)fail("session","Session closed.");
          if(requestSignal.aborted)fail("network","Download interrupted.");
          if(part.done)break;
          if(total+part.value.byteLength>size)fail("invalid","Download exceeds expected size.");
          total+=part.value.byteLength;sum.update(part.value);content.add(part.value);onProgress(Object.freeze({received:total,total:size}));
          await breathe();
        }
        if(total<size)fail("network","Download interrupted.");
      }catch(error){
        if(signal?.aborted&&!closed)fail("cancelled","Download cancelled.");
        if(error.code!=="network"||(total&&!/^"/.test(etag??"")))throw error;
        failures=total>before?0:failures;
        if(failures>=DOWNLOAD_WAITS.length)throw error;
        onProgress(Object.freeze({received:total,total:size,waiting:true}));
        await waitForNetwork(DOWNLOAD_WAITS[failures++]*2*processingDelay,AbortSignal.any([session.signal,...(signal?[signal]:[])]));
        if(closed)fail("session","Session closed.");
        if(signal?.aborted)fail("cancelled","Download cancelled.");
      }finally{
        if(reader){try{await reader.cancel();}catch{}reader.releaseLock();}
      }
    }
    if(version){
      const blob=content.finish("application/octet-stream");
      if(size&&size<=MAX_BYTES&&stated){
        const found=[...new Uint8Array(await crypto.subtle.digest("SHA-1",await blob.arrayBuffer()))].map(b=>b.toString(16).padStart(2,"0")).join("");
        if(found!==stated)fail("integrity","The downloaded version is damaged and was not saved. Download it again.");
      }
      return {blob,bytes:total};
    }
    // Without a stored checksum there is nothing to compare with.
    let stored=null;
    try{stored=await storedChecksum(itemId,signal);}catch(error){if(error.code==="session"||closed)throw error;}
    if(stored&&stored!==sum.hex())fail("integrity","The downloaded file is damaged and was not saved. Download it again.");
    return {blob:content.finish("application/octet-stream"),digest:null,bytes:total};
  }
  async function readFile(spaceId,itemId,expected,signal,onProgress=()=>{}){
      clearContinuity();
      validId(spaceId); validId(itemId);
      if(expected!==null && (typeof expected!=="string" || !/^[a-fA-F0-9]{64}$/.test(expected)))
        fail("invalid","A trusted SHA-256 fingerprint is required.");
      const file=fileOf(itemId);
      if(!file || file.spaceId!==spaceId) fail("denied","Choose an eligible file in the current folder.");
      if(file.size>MAX_BYTES){
        if(expected!==null)fail("invalid","Fingerprints can be compared for files up to 32 MiB.");
        return readLarge(file.size,itemId,signal,onProgress);
      }
      const path="/dav/spaces/"+encodeURIComponent(itemId);
      const {response,requestSignal}=await requestResponse(path,signal,true,null,file.size);
      const rejectBody=async(message)=>{
        try { await response.body?.cancel(); } catch {}
        fail("invalid",message);
      };
      // The DAV data provider exposes the resource identifier in OC-FileId.
      if(response.headers.get("oc-fileid")!==itemId)
        await rejectBody("Download resource identity differs.");
      if(response.headers.has("content-range"))
        await rejectBody("Partial response refused.");
      const declared=response.headers.get("content-length");
      if(declared!==null && (!/^\d+$/.test(declared) || Number(declared)!==file.size))
        await rejectBody("Download size differs from inventory.");
      if(!response.body) fail("invalid","Missing download body.");
      const reader=response.body.getReader();
      const buffer=new Uint8Array(file.size);
      let total=0;
      try {
        for(;;) {
          if(closed||requestSignal.aborted) fail("session","Download cancelled.");
          const {done,value}=await reader.read();
          if(done)break;
          if(!value.byteLength) continue;
          total+=value.byteLength;
          if(total>file.size||total>MAX_BYTES) fail("invalid","Download exceeds expected size.");
          buffer.set(value,total-value.byteLength);
          onProgress(Object.freeze({received:total,total:file.size}));
        }
        if(total!==file.size) fail("invalid","Incomplete download.");
        const blob=new Blob([buffer],{type:"application/octet-stream"});
        const result=await checkIntegrity(blob,expected??undefined);
        if(closed||requestSignal.aborted) fail("session","Download cancelled.");
        if(expected!==null&&!result.match) fail("integrity","Fingerprint mismatch; file not saved.");
        return {blob,digest:result.digest,bytes:result.bytes};
      } catch(error) {
        if(error instanceof GraphError)throw error;
        fail("network","Download interrupted or verification failed.");
      } finally {
        try { await reader.cancel(); } catch {}
        reader.releaseLock();
      }
  }
  function close() {
    closed=true; upload.discard(); manager.clear(); secret=""; currentFolder=null; beside=null; collected=[]; starTouched.clear(); explained.clear(); session.abort(); clearContinuity(); spaces.clear(); allowed.clear(); files.clear(); rights.clear(); sharing.clear(); history=null;
  }
  return Object.freeze({
    close,
    // Continue the open session with a renewed token of the same account.
    replaceToken(next) {
      if (closed) fail("session","Session is closed.");
      if (typeof next!=="string" || !TOKEN.test(next)) fail("invalid","Invalid access token.");
      secret=next;
    },
    clearContinuity() { if(!busy)clearContinuity(); },
    canDownload(spaceId,itemId) { return !closed && fileOf(itemId)?.spaceId===spaceId; },
    async listSpaces(signal) { return serial(async()=>{
      // Reset all traversal permissions before starting a new discovery.
      clearContinuity(); currentFolder=null; beside=null; collected=[]; explained.clear(); spaces.clear(); allowed.clear(); files.clear(); rights.clear();
      const {body}=await request("/me/drives",signal);
      const {records}=validateList(body,true);
      if(closed||signal?.aborted)fail("session","Request was cancelled.");
      for(const record of records) {
        spaces.set(record.id,record);
        allowed.set(record.id,new Set([record.root]));
      }
      return records;
    }); },
    // Reads how full a space is without leaving the open folder.
    // It changes nothing here, so it does not get in the way of other requests.
    async readQuota(spaceId,signal) {
      const {body}=await request("/me/drives",signal);
      return validateList(body,true).records.find(r=>r.id===spaceId)?.quota??null;
    },
    async listChildren(spaceId,itemId,signal) { return serial(async()=>{
      validId(spaceId); validId(itemId);
      if(!spaces.has(spaceId) || !allowed.get(spaceId)?.has(itemId))
        fail("denied","Choose a discovered space and folder.");
      clearContinuity(); currentFolder=null; collected=[]; files.clear();
      const read=await readListing(spaceId,itemId,signal);
      currentFolder=read.folder;files=read.files;
      return read.records;
    }); },
    // Lists a second folder. The open one stays open.
    async listBeside(spaceId,itemId,signal) { return serial(async()=>{
      validId(spaceId); validId(itemId);
      if(!spaces.has(spaceId) || !allowed.get(spaceId)?.has(itemId))
        fail("denied","Choose a discovered space and folder.");
      beside=null;beside=await readListing(spaceId,itemId,signal);
      return beside.records;
    }); },
    // The second folder becomes the open one, and the other way around.
    switchSides(){
      if(closed||busy||!beside||!currentFolder)return false;
      const {records}=currentFolder,open={folder:currentFolder,files,records};
      clearContinuity();currentFolder=beside.folder;files=beside.files;beside=open;return true;
    },
    dropBeside(){if(!busy)beside=null;},
    mayFill:mayWrite,
    // from: {space,folder,ids}. to: {space,folder,ancestors}, the identities from the top to the folder.
    async copyItems(from,to,signal,onProgress){return serial(async()=>{
      const {items,there}=await admitBoth(from,to,signal);
      return copier.many(from,items,to,there,signal,onProgress);
    });},
    // Moves within a space. Onto a file with the same name, the content goes as a new
    // version, and the item itself to the trash as soon as that is certain.
    async moveItems(from,to,signal,onProgress=()=>{}){return serial(async()=>{
      if(from.space!==to.space||!mayWrite(from.space,from.folder))fail("denied","Items can only be moved within their space.");
      const {items,there}=await admitBoth(from,to,signal),over=items.filter(i=>placeFor(i,there).way==="version"),plain=items.filter(i=>!over.includes(i));
      let moved={done:0,left:[]};
      if(plain.length){manager.pickMany(from.space,from.folder,plain);moved=await manager.placeMany(to.space,to.folder,to.ancestors,there,signal,p=>onProgress({done:p.done,total:items.length}));}
      if(!over.length||moved.left.some(l=>l.problem==="The connection was interrupted."))return Object.freeze({done:moved.done,left:[...moved.left,...over.map(i=>({id:i.id,name:i.name,problem:"It was not tried."}))],kept:[],replaced:0});
      const put=await copier.many(from,over,to,there,signal,p=>onProgress({done:moved.done+p.done,total:items.length}),item=>manager.remove(from.space,from.folder,item,signal));
      return Object.freeze({...put,done:moved.done+put.done,left:[...moved.left,...put.left]});
    });},
    // Search is explicit and read-only. It neither caches file bytes nor
    // grants download/write admission to a result until its parent is opened.
    async searchSubtree(spaceId,itemId,query,signal) { return serial(async()=>{
      if(currentFolder?.spaceId!==spaceId||currentFolder?.itemId!==itemId)
        fail("denied","Open the folder to search first.");
      if(typeof query!=="string"||query.length>256||!query.trim())
        fail("invalid","Enter a search term of 1–256 characters.");
      try{folderPath(spaceId,itemId,"probe");}
      catch{fail("invalid","Search requires a supported folder identity.");}
      const term=nameKey(query.trim());
      const scope=allowed.get(spaceId);
      if(!scope)fail("session","Space discovery changed.");
      const root=currentFolder;
      const deadline=AbortSignal.timeout(30000);
      const searchSignal=AbortSignal.any([deadline,...(signal?[signal]:[])]);
      const queue=[{id:itemId,path:[]}], seen=new Set([itemId]), discovered=new Set();
      const results=[];
      let folders=0, inspected=0, limited=false;
      try{
        while(queue.length){
          if(closed)fail("session","Session closed.");
          if(searchSignal.aborted)fail("network","Search cancelled or timed out.");
          if(folders>=32){limited=true;break;}
          const parent=queue.shift();
          const records=await readChildren(spaceId,parent.id,searchSignal);
          folders++;
          for(const record of records){
            if(inspected>=5000||results.length>=100){limited=true;break;}
            inspected++;
            // Only ordinary resources whose IDs belong to this exact space.
            try{folderPath(spaceId,record.id,"probe");}
            catch{fail("invalid","Search encountered an unsupported resource identity.");}
            if(record.id===spaceId||seen.has(record.id))fail("invalid","Search encountered a repeated or root resource identity.");
            seen.add(record.id);
            if(nameKey(record.name).includes(term))
              results.push(Object.freeze({record,parentId:parent.id,path:Object.freeze([...parent.path])}));
            if(record.kind==="folder"){
              if(parent.path.length>=15||queue.length+folders>=32){
                limited=true;
              }else{
                const step=Object.freeze({id:record.id,name:record.name});
                discovered.add(record.id);
                queue.push({id:record.id,path:[...parent.path,step]});
              }
            }
          }
          if(inspected>=5000||results.length>=100){
            limited=true;break;
          }
        }
      }catch(error){
        if(!closed&&searchSignal.aborted)fail("network","Search cancelled or timed out.");
        throw error;
      }
      if(closed||currentFolder!==root)fail("session","Search context changed.");
      if(searchSignal.aborted)fail("network","Search cancelled or timed out.");
      const newCount=[...discovered].filter(id=>!scope.has(id)).length;
      if([...allowed.values()].reduce((sum,items)=>sum+items.size,0)+newCount>50000)
        fail("invalid","Session folder limit reached; reconnect to continue.");
      for(const id of discovered)scope.add(id);
      return Object.freeze({results:Object.freeze(results),folders,inspected,limited});
    }); },
    uploadState:upload.state,
    canUpload(spaceId,itemId){
      return writable(spaceId,itemId);
    },
    async startUpload(spaceId,itemId,file,signal,onProgress) {return serial(async()=>{
      if(!writable(spaceId,itemId))fail("denied","Open the destination folder first.");
      return upload.start({space:spaceId,parent:itemId,records:currentFolder.records,file,signal,onProgress,invalidate(){currentFolder=null;files.clear();clearContinuity();}});
    });},
    // A new version of a listed file. What it had before stays as an earlier version.
    // What is in the way of a file in the folder that was read last: nothing ("new"), a file
    // that can get a new version ("version"), one with the same content already ("same"),
    // or something else ("blocked"). Only SHA-1 counts as proof of the same content.
    async uploadPlace(spaceId,itemId,file,signal){return serial(async()=>{
      if(!writable(spaceId,itemId))fail("denied","Open the destination folder first.");
      const {records}=currentFolder,taken=name=>records.some(r=>nameKey(r.name)===nameKey(name)),{way,one}=placeFor({kind:"file",name:file.name},records);
      if(way!=="version"||!this.canReplace(spaceId,itemId,one.id))return {way:way==="new"?"new":"blocked",one,taken};
      if(one.size===file.size&&file.size>0&&file.size<=MAX_BYTES){
        const stated=(await folderChecksums(itemId,signal)).get(one.id);uploadGuard(signal);
        if(stated){
          let sum=null;try{sum=[...new Uint8Array(await crypto.subtle.digest("SHA-1",await file.arrayBuffer()))].map(b=>b.toString(16).padStart(2,"0")).join("");}catch{fail("invalid","This file could not be read.");}
          if(sum===stated)return {way:"same",one,taken};
        }
      }
      return {way,one,taken};
    });},
    canReplace(spaceId,itemId,id){return this.canChange(spaceId,itemId,id)&&!!currentFolder.records.find(r=>r.id===id)?.version;},
    async startReplace(spaceId,itemId,{id,version},file,signal,onProgress){return serial(async()=>{
      if(!this.canReplace(spaceId,itemId,id))fail("denied","Open the folder of this file first.");
      const done=await upload.start({space:spaceId,parent:itemId,records:currentFolder.records,file,replace:Object.freeze({id,version,space:spaceId}),signal,onProgress,invalidate(){currentFolder=null;files.clear();clearContinuity();}});
      return replaced(spaceId,done,signal);
    });},
    async resumeUpload(signal,onProgress){return serial(async()=>{const done=await upload.resume(signal,onProgress);return done.replaced?replaced(done.replaced.space,done,signal):done;});},
    canListVersions(spaceId,itemId){const s=spaces.get(spaceId);return !closed&&!!s&&!s.virtual&&!s.received&&itemId.startsWith(spaceId+"!")&&(listed(itemId)?.kind==="file"||history?.id===itemId);},
    canRestoreVersions(){return writesEnabled&&!closed&&!upload.state();},
    async listVersions(spaceId,itemId,signal){return serial(async()=>{
      if(!this.canListVersions(spaceId,itemId))fail("denied","Open the folder of this file first.");
      const entries=await versions.list(itemId,signal);history={id:itemId,space:spaceId,entries};return entries;
    });},
    async downloadVersion(itemId,key,signal,onProgress=()=>{}){return serial(async()=>{
      const entry=history?.id===itemId?history.entries.find(e=>e.key===key):null;
      if(!entry)fail("denied","Open the list of versions first.");
      if(entry.size>MAX_TRANSFER)fail("invalid","This version is larger than 2 GB.");
      return readLarge(entry.size,itemId,signal,onProgress,key);
    });},
    async restoreVersion(itemId,key,signal){return serial(async()=>{
      const entry=history?.id===itemId?history.entries.find(e=>e.key===key):null;
      if(!entry||!this.canRestoreVersions())fail("denied","Open the list of versions first.");
      currentFolder=null;files.clear();clearContinuity();
      const entries=await versions.restore(itemId,entry,signal);history={...history,entries};return entries;
    });},
    async cancelUpload(signal){return serial(()=>upload.cancel(signal));},
    // Forget an upload whose outcome is unknown. Uploads never lose anything that was
    // there, so a fresh listing is enough to see what happened.
    dismissUpload(){
      if(busy||upload.state()?.phase!=="uncertain")return false;
      upload.discard();return true;
    },
    canCreateFolder(spaceId,itemId) {
      if(!writable(spaceId,itemId))return false;
      try{folderPath(spaceId,itemId,"probe");return true;}catch{return false;}
    },
    async createFolder(spaceId,itemId,name,signal) { return serial(async()=>{
      if(!writable(spaceId,itemId))
        fail("denied","Open the destination folder first.");
      let path;
      try{validateFolderName(name);path=folderPath(spaceId,itemId,name);}catch(error){fail("invalid",error.message);}
      if(currentFolder.records.some(record=>nameKey(record.name)===nameKey(name)))
        fail("conflict","An item with this name is already listed.");
      // Invalidate the listing and any transfer before attempting a mutation.
      // Even a network error may have committed; only a fresh listing re-admits writes.
      const previousIds=new Set(currentFolder.records.map(r=>r.id));
      currentFolder=null;files.clear();clearContinuity();
      const url=new URL(path,base);
      const requestSignal=AbortSignal.any([session.signal,AbortSignal.timeout(15000),...(signal?[signal]:[])]);
      let response;
      try {
        response=await fetcher(url.href,{method:"MKCOL",headers:{Authorization:"Bearer "+secret,Accept:"application/xml"},
          credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:requestSignal});
      }catch{if(closed)fail("session","Session closed.");fail("uncertain","Folder creation outcome unknown. Refresh before retrying.");}
      try{
        if(closed)fail("session","Session closed.");
        if(requestSignal.aborted||response.redirected||(response.url&&response.url!==url.href))
          fail("uncertain","Folder creation outcome unknown. Refresh before retrying.");
        if(response.status===401){close();fail("session","Access token rejected or expired.");}
        if(response.status===403||response.status===404)fail("denied","Destination unavailable or access denied.");
        if([405,409,412].includes(response.status))fail("conflict","Folder exists or destination changed. Refresh before retrying.");
        if(response.status!==201)fail("uncertain","Folder creation not confirmed. Refresh before retrying.");
      }finally{try{await response.body?.cancel();}catch{}}
      if(closed)fail("session","Session closed.");
      // A successful status alone is not proof of a visible folder.
      let records;
      try{records=await readChildren(spaceId,itemId,signal);}
      catch(error){if(error.code==="session")throw error;fail("uncertain","Creation acknowledged; readback failed. Refresh before retrying.");}
      const matches=records.filter(r=>{
        if(r.name!==name||r.kind!=="folder"||r.id===spaceId||r.id===itemId||previousIds.has(r.id))return false;
        try{folderPath(spaceId,r.id,"probe");return true;}catch{return false;}
      });
      if(matches.length!==1)fail("uncertain","Server acknowledged creation but folder readback did not match.");
      allowed.get(spaceId)?.add(matches[0].id);
      return matches[0];
    }); },
    // Opens the folder "names" below an open one and creates what is missing. An
    // existing folder is used as it is. "known" keeps the results of one upload.
    // Errors with the code "network" may be tried again.
    async openPath(spaceId,itemId,names,known,signal){
      let id=itemId,key="";
      if(known.get(key)?.error)throw known.get(key).error;
      for(const name of names){
        key+="/"+name;
        let step=known.get(key);
        if(!step){
          try{validateFolderName(name);}
          catch{step={error:new GraphError("invalid","Rename the folder “"+name+"” first: its name does not work on every device.")};}
        }
        if(!step){
          const same=(await this.listChildren(spaceId,id,signal)).filter(r=>nameKey(r.name)===nameKey(name));
          if(same.length===1&&same[0].kind==="folder")step={id:same[0].id};
          else if(same.length)step={error:new GraphError("conflict","The folder “"+name+"” cannot be created: a file has this name.")};
          else{
            try{step={id:(await this.createFolder(spaceId,id,name,signal)).id};}
            catch(error){
              // It may exist now. The next attempt looks first.
              if(["uncertain","conflict"].includes(error.code))fail("network","The folder “"+name+"” could not be confirmed.");
              if(error.code==="denied")known.set(key,{error});
              throw error;
            }
          }
        }
        known.set(key,step);
        if(step.error)throw step.error;
        id=step.id;
      }
      // A refusal holds for the rest of the files as well.
      try{
        if(!writable(spaceId,id))await this.listChildren(spaceId,id,signal);
        if(!writable(spaceId,id))fail("denied","This folder does not accept files.");
      }catch(error){if(error.code==="denied")known.set(key,{error});throw error;}
      return id;
    },
    // A small preview, cut to the given size. The server refuses it to everyone who
    // may not download the file. It gets in the way of no other request.
    async picture(spaceId,itemId,[width,height],signal){
      if(files.get(itemId)?.spaceId!==spaceId)fail("stale","Open the folder first.");
      const {response,requestSignal}=await requestResponse("/dav/spaces/"+encodeURIComponent(itemId)+"?preview=1&x="+Number(width)+"&y="+Number(height)+"&processor=thumbnail",signal,true);
      return readPicture(response,requestSignal);
    },
    // How the own files use the space. Null while the server is still counting.
    async analytics(spaceId,signal){
      ownSpace(spaceId);const r=await uploadRequest("/graph/v1beta1/me/drive/analytics",{method:"GET",signal,auth:true,again:true});
      if(![200,202].includes(r.status)){try{await r.body?.cancel();}catch{}fail([403,404,405].includes(r.status)?"denied":"network","Your files could not be counted.");}
      return readAnalytics((await readJSON(r)).body);
    },
    // The space used in each month. Drive notes the present one when it is opened.
    async usage(spaceId,signal){ownSpace(spaceId);return parseUsage(await property(spaceId,{body:USAGE_QUERY,signal}));},
    async noteUsage(spaceId,used,signal){
      const next=noteUsage(await this.usage(spaceId,signal),used);if(!next)return false;
      await property(spaceId,{change:true,body:changeBody("usage",writeUsage(next)),signal});return true;
    },
    // What happened in the own space, newest first.
    async happened(spaceId,signal){
      ownSpace(spaceId);
      const r=await uploadRequest("/graph/v1beta1/extensions/org.libregraph/activities?kql="+encodeURIComponent("itemid:"+spaceId+"!"+spaceId.split("$")[1]+" AND depth:-1 AND limit:"+MAX_HAPPENED+" AND sort:desc"),{method:"GET",signal,auth:true,headers:{"Accept-Language":"en"}});
      if(r.status!==200){try{await r.body?.cancel();}catch{}fail([403,404].includes(r.status)?"denied":"network","What happened could not be read.");}
      return readHappened((await readJSON(r)).body);
    },
    // The own identity, to tell "you" from others.
    whoAmI:signal=>sharing.whoAmI(signal),
    // The photo of a person, or null. "me" is this person. It gets in the way of nothing.
    async photoOf(id,signal){
      if(id!=="me"&&!/^[0-9a-f-]{36}$/.test(id))return null;
      try{const {response,requestSignal}=await requestResponse((id==="me"?"/me":"/users/"+id)+"/photo/$value",signal);return await readPicture(response,requestSignal);}
      catch(error){if(error.code==="denied")return null;throw error;}
    },
    // photo: a small JPEG picture, or null to have none.
    async setPhoto(photo,signal){
      if(!writesEnabled||photo&&(photo.type!=="image/jpeg"||!photo.size||photo.size>MAX_PHOTO))fail("invalid","This photo cannot be used.");
      const r=await uploadRequest(PREFIX+"/me/photo/$value",{method:photo?"PUT":"DELETE",signal,auth:true,again:true,...(photo?{body:photo,headers:{"Content-Type":"image/jpeg"}}:{})});
      try{await r.body?.cancel();}catch{}
      if(![200,201,204].includes(r.status))fail("network",photo?"The photo could not be saved.":"The photo could not be removed.");
    },
    canStar(spaceId,itemId){return writesEnabled&&!closed&&spaces.has(spaceId)&&!spaces.get(spaceId).received&&itemId.startsWith(spaceId+"!")&&["file","folder"].includes(listed(itemId)?.kind);},
    // Stars belong to the person, not to the item, and need no right to change it.
    // Setting or removing one twice does no harm.
    async setStar(spaceId,itemId,on,signal){return serial(async()=>{
      if(!this.canStar(spaceId,itemId))fail("denied","Open the folder of this item first.");
      const item=listed(itemId),id=encodeURIComponent(itemId),r=await uploadRequest("/graph/v1.0/me/drive/"+(on?"items/"+id+"/follow":"following/"+id),{method:on?"POST":"DELETE",again:true,signal,auth:true});
      try{await r.body?.cancel();}catch{}
      if(on?r.status!==201:![204,400,404].includes(r.status))fail(r.status===403?"denied":"network",on?"The star could not be set.":"The star could not be removed.");
      // A star that was just set can be taken back from any list.
      starTouched.set(itemId,item);
    });},
    // The looks of the folders in an open folder, or of single folders. They only read, and
    // get in the way of no other request.
    async looksIn(spaceId,itemId,signal){
      if(!this.knowsFolder(spaceId,itemId))fail("denied","Open this folder first.");
      return parseLooks(await property(itemId,{depth:"1",body:LOOK_QUERY,signal}));
    },
    async looksOf(ids,signal){
      const found=new Map(),left=ids.filter(id=>[...allowed.values()].some(known=>known.has(id)));
      const next=async()=>{for(let id;(id=left.shift());)try{for(const [key,look] of parseLooks(await property(id,{body:LOOK_QUERY,signal})))found.set(key,look);}catch(error){if(error.code==="session")throw error;}};
      await Promise.all([next(),next(),next(),next()]);return found;
    },
    canLook(spaceId,itemId,id){return this.canChange(spaceId,itemId,id)&&listed(id)?.kind==="folder";},
    async setLook(spaceId,itemId,id,look,signal){return serial(async()=>{
      if(!this.canLook(spaceId,itemId,id))fail("denied","Open the folder first.");
      await property(id,{change:true,body:changeBody("look",writeLook(look)),signal});
    });},
    // The folders on the dashboard, in their order. Only the own space keeps them.
    async readPins(spaceId,signal){ownSpace(spaceId);return parsePins(await property(spaceId,{body:PIN_QUERY,signal}));},
    async setPins(spaceId,ids,signal){ownSpace(spaceId);await property(spaceId,{change:true,body:changeBody("pins",writePins(ids)),signal});},
    // Single items by their identity, wherever they are in the own spaces, with the names of
    // the folders above them. What is gone is left out. They can be opened like a list.
    async readItems(ids,signal){
      const left=ids.map((id,i)=>[id,i]).filter(([id])=>{const s=spaces.get(id.split("!")[0]);return !!s&&!s.virtual&&!s.received;}),found=[];
      const next=async()=>{for(let entry;(entry=left.shift());){
        const [id,i]=entry,spaceId=id.split("!")[0];let body;
        try{({body}=await request("/drives/"+encodeURIComponent(spaceId)+"/items/"+encodeURIComponent(id),signal));}catch(error){if(error.code==="session")throw error;continue;}
        if(!object(body)||body.id!==id||object(body.deleted))continue;
        const [record]=validateList({value:[body]},false).records;if(record.kind==="other")continue;
        const path=typeof body.parentReference?.path==="string"?body.parentReference.path.split("/").filter(Boolean):null;
        found[i]=Object.freeze({...record,space:spaceId,path:path&&path.length<=64?Object.freeze(path.map(label)):null});
      }};
      await Promise.all([next(),next(),next(),next()]);
      const records=found.filter(Boolean);
      for(const record of records){
        if(record.kind==="folder")allowed.get(record.space).add(record.id);
        else if(record.size!==null&&record.size<=MAX_TRANSFER)files.set(record.id,{spaceId:record.space,size:record.size});
      }
      collected=[...collected,...records.filter(r=>!collected.some(c=>c.id===r.id))];
      return records;
    },
    // The folders at the top of the own space. The open list stays as it is.
    async topFolders(spaceId,signal){
      ownSpace(spaceId);const found=(await readChildren(spaceId,spaces.get(spaceId).root,signal)).filter(r=>r.kind==="folder");
      if(closed)fail("session","Session closed.");for(const r of found)allowed.get(spaceId).add(r.id);return found;
    },
    // With how many people each item is shared by this person.
    async sharedWith(signal){return new Map((await sharing.shared(signal)).map(f=>[f.entry.id,f.people.length]));},
    async listStarred(signal){return serial(()=>collect({request:{query:{queryString:"is:favorite"},size:MAX_STARRED},
      wanted:r=>r["@libre.graph.me.following"]===true,problem:"The starred items could not be loaded."},signal));},
    // The files that were changed last, newest first.
    async listRecent(signal){return serial(()=>collect({request:{query:{queryString:"type:file"},size:MAX_RECENT,
      sortProperties:[{name:"lastModifiedDateTime",isDescending:true}]},wanted:r=>r.file&&!r.folder,problem:"The recent files could not be loaded."},signal));},
    // What others share with this person. Their spaces are known from then on, but
    // only the shared folders in them can be opened.
    async listShared(signal){return serial(async()=>{
      clearContinuity();currentFolder=null;collected=[];files.clear();
      const found=await sharing.received(signal),{records}=validateList({value:found.map(f=>f.entry)},false);
      if(closed)fail("session","Session closed.");
      const items=records.map((record,i)=>{
        const {space,by,edit}=found[i],known=spaces.get(space);
        if(!/^[^$!]+\$[^$!]+$/.test(space)||/[$!]/.test(record.id.slice(space.length+1)))fail("invalid","Invalid list of shared items.");
        if(!known||known.received){spaces.set(space,Object.freeze({id:space,name:by,received:true}));if(!known)allowed.set(space,new Set());}
        return Object.freeze({...record,starred:false,space,path:Object.freeze([]),by,edit,origin:spaces.get(space)});
      }).filter(r=>r.kind!=="other");
      collected=items;
      for(const item of items){
        if(item.kind==="folder"){allowed.get(item.space).add(item.id);if(item.origin.received)rights.set(item.id,item.edit);}
        else if(item.size!==null&&item.size<=MAX_TRANSFER)files.set(item.id,{spaceId:item.space,size:item.size});
      }
      return items;
    });},
    // What this person shares with others.
    async listSharedByMe(signal){return serial(async()=>{
      clearContinuity();currentFolder=null;collected=[];files.clear();
      const found=(await sharing.shared(signal)).filter(f=>spaces.has(f.space)&&typeof f.entry.id==="string"&&f.entry.id.startsWith(f.space+"!"));
      const {records}=validateList({value:found.map(f=>f.entry)},false);
      if(closed)fail("session","Session closed.");
      const items=records.map((record,i)=>{
        const {space,path,people}=found[i],names=typeof path==="string"?path.split("/").filter(Boolean):null;
        if(!names||names.length>64)fail("invalid","Invalid list of shared items.");
        return Object.freeze({...record,space,path:Object.freeze(names.map(label)),people});
      }).filter(r=>r.kind!=="other");
      collected=items;
      for(const item of items){
        if(item.kind==="folder")allowed.get(item.space).add(item.id);
        else if(item.size!==null&&item.size<=MAX_TRANSFER)files.set(item.id,{spaceId:item.space,size:item.size});
      }
      return items;
    });},
    knowsFolder(spaceId,itemId){return !closed&&spaces.has(spaceId)&&allowed.get(spaceId)?.has(itemId)===true;},
    canShare(spaceId,itemId){const s=spaces.get(spaceId);return writesEnabled&&!closed&&!!s&&!s.virtual&&!s.received&&itemId!==spaceId&&itemId!==s.root&&itemId.startsWith(spaceId+"!")&&["file","folder"].includes(shareable(spaceId,itemId)?.kind);},
    // Who can open one item, and the folders on the way to it. These only read, and get
    // in the way of no other request.
    canExplain(spaceId,itemId){const s=spaces.get(spaceId);return !closed&&!!s&&!s.virtual&&!s.received&&itemId!==spaceId&&itemId!==s.root&&itemId.startsWith(spaceId+"!")&&["file","folder"].includes(shareable(spaceId,itemId)?.kind);},
    async accessOf(spaceId,itemId,signal){
      if(!this.canExplain(spaceId,itemId))fail("denied","Open the folder of this item first.");
      return sharing.people(spaceId,itemId,signal);
    },
    async wayTo(spaceId,itemId,signal){
      if(!this.canExplain(spaceId,itemId))fail("denied","Open the folder of this item first.");
      const {folders}=await above(spaceId,itemId,signal);
      for(const folder of folders)explained.set(spaceId+" "+folder.id,Object.freeze({...folder,kind:"folder"}));
      return folders;
    },
    // Where the item of a link is, whatever it is called today: in the spaces of this person,
    // or below something that somebody shares with this person ("top").
    async locate(id,signal){
      const spaceId=id.split("!")[0],place=spaces.get(spaceId);
      if(!place||place.received){
        const given=new Map((await this.listShared(signal)).filter(r=>r.space===spaceId).map(r=>[r.id,r]));
        if(!given.size)fail("denied",NOT_HERE);
        if(given.has(id))return {space:spaceId,top:given.get(id),item:given.get(id),folders:[]};
        const {item,folders,top}=await above(spaceId,id,signal,given);
        for(const folder of [...folders,...(object(item.folder)?[{id}]:[])]){allowed.get(spaceId).add(folder.id);rights.set(folder.id,top.edit===true);}
        return {space:spaceId,top,item:{id,name:label(item.name),kind:object(item.folder)?"folder":"file"},folders};
      }
      if(id===spaceId||id===place.root)return {space:spaceId,item:null,folders:[]};
      const {item,folders}=await above(spaceId,id,signal),known=allowed.get(spaceId);
      // The server showed this person each of them, so they can be opened from here.
      for(const folder of folders)known.add(folder.id);if(object(item?.folder))known.add(id);
      return {space:spaceId,item:item&&{id,name:label(item.name),kind:object(item.folder)?"folder":"file"},folders};
    },
    async countVersions(spaceId,itemId,signal){
      if(!this.canListVersions(spaceId,itemId))fail("denied","Open the folder of this file first.");
      return (await versions.list(itemId,signal)).length;
    },
    async readAccess(spaceId,itemId,ancestors,signal){return serial(async()=>{
      if(!this.canShare(spaceId,itemId))fail("denied","Open the folder of this item first.");
      const people=await sharing.people(spaceId,itemId,signal);
      return {people,inherited:await sharing.inherited(spaceId,ancestors.filter(a=>allowed.get(spaceId).has(a.id)&&a.id!==spaceId).slice(-16),signal)};
    });},
    // Programs in the own space. They get in the way of no other request.
    async programs(spaceId,signal){ownSpace(spaceId);return sharing.programs(spaceId,signal);},
    async letIn(spaceId,account,role,signal){ownSpace(spaceId);return sharing.letIn(spaceId,account,role,signal);},
    async endAccess(spaceId,permission,signal){ownSpace(spaceId);return sharing.endAccess(spaceId,permission,signal);},
    async findPeople(text,signal){return serial(()=>sharing.find(text,signal));},
    async changeAccess(spaceId,itemId,change,signal){return serial(async()=>{
      if(!this.canShare(spaceId,itemId))fail("denied","Open the folder of this item first.");
      const item=shareable(spaceId,itemId);
      return change.account?sharing.grant(spaceId,item,change.account,change.role,signal):
        change.role?sharing.setRole(spaceId,item,change.permission,change.role,signal):sharing.revoke(spaceId,item,change.permission,signal);
    });},
    // Changes whenever anything in this folder does. It only reads, and gets in the way of
    // no other request.
    async folderMark(spaceId,itemId,signal){
      if(!this.knowsFolder(spaceId,itemId))fail("denied","Open this folder first.");
      const {body}=await request("/drives/"+encodeURIComponent(spaceId)+"/items/"+encodeURIComponent(itemId),signal);
      return typeof body?.eTag==="string"&&body.eTag?body.eTag:null;
    },
    // Looks for names in everything this person may open. It changes nothing here, and gets
    // in the way of no other request.
    async search(query,signal){
      const r=await uploadRequest("/graph/v1beta1/search/query",{method:"POST",again:true,signal,auth:true,headers:{"Content-Type":"application/json"},body:JSON.stringify({requests:[{entityTypes:["driveItem"],from:0,size:MAX_FOUND,
        query:{queryString:query},sortProperties:[{name:"lastModifiedDateTime",isDescending:true}]}]})});
      if(r.status!==200){try{await r.body?.cancel();}catch{}fail(r.status===400?"invalid":"network",r.status===400?"The server does not understand this search.":"The search did not work. Try again.");}
      const {body}=await readJSON(r);if(closed)fail("session","Session closed.");
      return foundItems(body,spaces);
    },
    // Finds the folders with these names, one inside the other, from the root of a space
    // or from a folder which is known.
    async findPath(spaceId,names,signal,start=null){
      let id=start??spaces.get(spaceId)?.root;const found=[];
      for(const name of names){
        const next=(await this.listChildren(spaceId,id,signal)).find(r=>r.kind==="folder"&&r.name===name);
        if(!next)fail("conflict","This was moved or renamed. Open the list again.");
        id=next.id;found.push({id,name});
      }
      return found;
    },
    canChange(spaceId,itemId,id){
      if(!writable(spaceId,itemId)||!currentFolder.records.some(r=>r.id===id&&r.kind!=="other"))return false;
      try{folderPath(spaceId,id,"probe");return true;}catch{return false;}
    },
    async renameItem(spaceId,itemId,id,name,signal){return serial(async()=>{
      const {item,records,begin}=admitChange(spaceId,itemId,id);
      let unused=false;
      try{return await manager.rename(spaceId,itemId,item,name,records,signal);}
      catch(error){unused=error.code==="invalid";throw error;}
      finally{if(!unused)begin();}
    });},
    // names: {id,name} in an order in which every name is free when its turn comes.
    async renameItems(spaceId,itemId,names,signal,onProgress){return serial(async()=>{
      const {items,begin}=admitMany(spaceId,itemId,names.map(n=>n.id));begin();
      return manager.renameMany(spaceId,itemId,items.map((item,i)=>({id:item.id,name:item.name,kind:item.kind,next:names[i].name})),signal,onProgress);
    });},
    // Reads two folders and what is in them. The open listings stay as they are.
    async compareFolders(left,right,signal){return serial(async()=>{
      for(const side of [left,right])if(!spaces.has(side.space)||!allowed.get(side.space)?.has(side.folder))fail("denied","Open both folders first.");
      return compareFolders(left,right,{list:(space,folder)=>readChildren(space,folder,signal),checksums:(space,folder)=>folderChecksums(folder,signal),
        stop(){if(closed)fail("session","Session closed.");}});
    });},
    async deleteItem(spaceId,itemId,id,signal){return serial(async()=>{
      const {item,begin}=admitChange(spaceId,itemId,id);begin();
      return manager.remove(spaceId,itemId,item,signal);
    });},
    pickedItem:()=>closed?null:manager.picked(),
    async deleteItems(spaceId,itemId,ids,signal,onProgress){return serial(async()=>{
      const {items,begin}=admitMany(spaceId,itemId,ids);begin();
      return manager.removeMany(spaceId,itemId,items,signal,onProgress);
    });},
    pickItems(spaceId,itemId,ids){if(busy)fail("busy","Another Graph request is active.");return manager.pickMany(spaceId,itemId,admitMany(spaceId,itemId,ids).items);},
    async placeItems(spaceId,itemId,ancestors,signal,onProgress){return serial(async()=>{
      if(!writable(spaceId,itemId))fail("denied","Open the destination folder first.");
      const {records}=currentFolder;
      currentFolder=null;files.clear();clearContinuity();
      return manager.placeMany(spaceId,itemId,ancestors,records,signal,onProgress);
    });},
    pickItem(spaceId,itemId,id){if(busy)fail("busy","Another Graph request is active.");return manager.pick(spaceId,itemId,admitChange(spaceId,itemId,id).item);},
    dropPicked(){if(!busy)manager.drop();},
    // ancestors: identities from the space root to the open folder.
    async placePicked(spaceId,itemId,ancestors,signal){return serial(async()=>{
      if(!writable(spaceId,itemId))fail("denied","Open the destination folder first.");
      const {records}=currentFolder;
      currentFolder=null;files.clear();clearContinuity();
      return manager.placePicked(spaceId,itemId,ancestors,records,signal);
    });},
    canUseTrash(spaceId){return writesEnabled&&!closed&&!upload.state()&&spaces.has(spaceId)&&spaces.get(spaceId).virtual!==true&&!spaces.get(spaceId).received;},
    async listTrash(spaceId,signal){return serial(async()=>{
      if(!this.canUseTrash(spaceId))fail("denied","Choose a space first.");
      currentFolder=null;files.clear();clearContinuity();
      return manager.listTrash(spaceId,signal);
    });},
    async purgeItems(spaceId,keys,signal,onProgress){return serial(async()=>{
      if(!this.canUseTrash(spaceId))fail("denied","Choose a space first.");
      return manager.purge(spaceId,keys,signal,onProgress);
    });},
    async restoreItems(spaceId,keys,signal,onProgress){return serial(async()=>{
      if(!this.canUseTrash(spaceId))fail("denied","Choose a space first.");
      return manager.restoreMany(spaceId,keys,signal,onProgress);
    });},
    async restoreItem(spaceId,key,signal){return serial(async()=>{
      if(!this.canUseTrash(spaceId))fail("denied","Choose a space first.");
      return manager.restore(spaceId,key,signal);
    });},
    async resumeVerified(spaceId,itemId,expected,signal,onProgress=()=>{}) { return serial(async()=>{
      validId(spaceId); validId(itemId);
      if(typeof expected!=="string"||!/^[a-fA-F0-9]{64}$/.test(expected))
        fail("invalid","A trusted SHA-256 fingerprint is required.");
      const file=files.get(itemId);
      if(!file||file.spaceId!==spaceId||file.size===0)fail("denied","Choose an eligible nonempty file.");
      const key=JSON.stringify([spaceId,itemId,expected.toLowerCase(),file.size]);
      if(continuity?.key!==key){
        clearContinuity();
        continuity={key,transfer:createContinuity({size:file.size,resourceId:itemId,expected})};
      }
      const transfer=continuity.transfer;
      const guard=()=>{if(closed)fail("session","Session closed.");if(signal?.aborted)fail("network","Transfer paused; retry available.");};
      const path="/dav/spaces/"+encodeURIComponent(itemId);
      try{
        let progress=transfer.checkpoint();
        onProgress(progress);
        while(progress.received<progress.total){
          guard();
          progress=await transfer.step(async range=>{
            const {response}=await requestResponse(path,signal,true,range);
            return response;
          },guard);
          onProgress(progress);
        }
        const result=await transfer.finish(guard);
        clearContinuity();
        return result;
      }catch(error){
        if(error.code!=="network")clearContinuity();
        throw error;
      }
    }); },
    canBundle(items){return !closed&&items.length>0&&items.every(({space,id})=>{
      const kind=listed(id)?.kind;return kind==="folder"?allowed.get(space)?.has(id)===true:kind==="file"&&files.get(id)?.spaceId===space;});},
    // Lists chosen items with everything below them, folders before their content.
    // "parent" is the position of the folder in the list. It reads only, and leaves
    // the open folder as it is.
    async planBundle(items,signal){return serial(async()=>{
      if(!this.canBundle(items))fail("denied","Open the folder of these items first.");
      const found=[],queue=[];let total=0,count=0;
      const take=(space,record,parent,depth)=>{
        const {id,name,kind,size,modified}=record;
        if(!/^[^$!]+\$[^$!]+$/.test(space)||!id.startsWith(space+"!")||/[$!]/.test(id.slice(space.length+1))||id.length===space.length+1||!["file","folder"].includes(kind))
          fail("invalid","“"+name+"” cannot be downloaded together with others.");
        if(kind==="folder"){
          if(depth>=64)fail("invalid","“"+name+"” has too many levels of folders.");
          queue.push({space,id,name,at:found.length,depth:depth+1});
        }else{
          if(size===null)fail("invalid","The size of “"+name+"” is unknown.");
          total+=size;count++;
        }
        if(total>MAX_TRANSFER)fail("invalid","This is more than 2 GB together. Choose fewer items.");
        if(count>MAX_BUNDLE||found.length-count>=MAX_BUNDLE)fail("invalid","These are more than "+MAX_BUNDLE.toLocaleString()+" files or folders. Choose fewer items.");
        found.push(Object.freeze({space,id,name,parent,modified,...(kind==="folder"?{folder:true}:{size})}));
      };
      for(const {space,id} of items)take(space,listed(id),null,0);
      for(let next;(next=queue.shift());){
        let records;
        try{records=await readChildren(next.space,next.id,signal);}
        catch(error){if(error.code==="denied")fail("denied","The folder “"+next.name+"” cannot be opened.");throw error;}
        if(closed)fail("session","Session closed.");
        for(const record of records)take(next.space,record,next.at,next.depth);
      }
      for(const entry of found)if(!entry.folder)files.set(entry.id,{spaceId:entry.space,size:entry.size});
      return found;
    });},
    async download(spaceId,itemId,signal,onProgress) { return serial(()=>readFile(spaceId,itemId,null,signal,onProgress)); },
    async downloadVerified(spaceId,itemId,expected,signal) { return serial(()=>readFile(spaceId,itemId,expected??"",signal)); }
  });
}
