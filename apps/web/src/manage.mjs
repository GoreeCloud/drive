// SPDX-License-Identifier: Apache-2.0
// Rename, move, delete to the trash and restore. Every change is sent once,
// never replaces an item and is confirmed by reading the listing again.
import {folderPath,nameKey,validateFolderName} from "./workspace.mjs";
export class ManageError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
const fail=(code,message)=>{throw new ManageError(code,message);};
const uncertain=()=>fail("uncertain","The result could not be confirmed. The folder is shown again so you can check.");
const MAX_TRASH_BYTES=4*1024*1024,MAX_TRASH=5000;
const DAV="DAV:",OC="http://owncloud.org/ns";
const TRASH_QUERY='<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><oc:trashbin-original-location/><oc:trashbin-delete-timestamp/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>';
const enc=encodeURIComponent;
// A browser drops open requests when the device changes networks. Reading is safe to
// repeat, so the result is looked up this many times. A change is never sent again.
const READS=3;
// So many things leave the trash at the same time.
const AT_ONCE=6;

// Existing names may be older than this client's rules for new ones, but a path
// must still be a plain list of names.
function locationSegments(location){
  const parts=typeof location==="string"&&location.length<=4096?location.split("/"):[];
  if(!parts.length||parts.some(p=>!p||p==="."||p===".."||/[\x00-\x1f\x7f\ud800-\udfff]/u.test(p)))return null;
  return parts;
}

// The browser parses the listing without fetching or running anything from it.
export function parseTrash(text){
  const document=new DOMParser().parseFromString(text,"application/xml");
  if(document.doctype||document.getElementsByTagName("parsererror").length||
     document.documentElement.namespaceURI!==DAV||document.documentElement.localName!=="multistatus")throw Error();
  return [...document.documentElement.children].map(response=>{
    const found=[...response.getElementsByTagNameNS(DAV,"propstat")].find(p=>/ 200 /.test(p.getElementsByTagNameNS(DAV,"status")[0]?.textContent+" "));
    const value=(namespace,name)=>found?.getElementsByTagNameNS(namespace,name)[0]?.textContent??null;
    return {href:response.getElementsByTagNameNS(DAV,"href")[0]?.textContent??"",
      location:value(OC,"trashbin-original-location"),deleted:value(OC,"trashbin-delete-timestamp"),size:value(DAV,"getcontentlength"),
      folder:!!found?.getElementsByTagNameNS(DAV,"resourcetype")[0]?.getElementsByTagNameNS(DAV,"collection").length};
  });
}

// Admit only direct entries of this space's trash.
export function trashEntries(space,raw){
  if(!Array.isArray(raw)||raw.length>MAX_TRASH+1)fail("incomplete","The trash holds more than can be shown.");
  const base="/dav/spaces/trash-bin/"+space+"/",seen=new Set(),entries=[];
  for(const item of raw){
    let path;try{path=decodeURIComponent(item.href);}catch{fail("invalid","Invalid trash listing.");}
    if(path===base)continue;
    const key=path.startsWith(base)?path.slice(base.length).replace(/\/$/,""):"";
    const parts=locationSegments(item.location);
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(key)||seen.has(key)||!parts||!/^[0-9]{1,12}$/.test(item.deleted??"")||
       (item.size!==null&&!/^[0-9]{1,16}$/.test(item.size)))fail("invalid","Invalid trash listing.");
    seen.add(key);
    entries.push(Object.freeze({key,name:parts.at(-1),folder:item.folder===true,parents:Object.freeze(parts.slice(0,-1)),
      deleted:Number(item.deleted)*1000,size:item.folder||item.size===null?null:Number(item.size)}));
  }
  return entries.sort((a,b)=>b.deleted-a.deleted||a.name.localeCompare(b.name));
}

async function readText(response){
  const reader=response.body?.getReader();if(!reader)fail("invalid","Invalid trash listing.");
  const decoder=new TextDecoder("utf-8",{fatal:true});let text="",size=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
      if(size>MAX_TRASH_BYTES)fail("incomplete","The trash holds more than can be shown.");text+=decoder.decode(value,{stream:true});}
    return text+decoder.decode();
  }catch(error){if(error instanceof ManageError)throw error;fail("network","The trash could not be read.");}
  finally{try{await reader.cancel();}catch{}reader.releaseLock();}
}

export function createManager({origin,request,list,parse=parseTrash,readDelay=1000}){
  let picked=null,trash=null;
  // False: the connection broke, so only a later look can tell what happened.
  async function change(method,path,headers,signal,gone=false){
    let response;
    try{response=await request(path,{method,signal,auth:true,headers});}
    catch(error){if(error.code==="session")throw error;return false;}
    try{await response.body?.cancel();}catch{}
    const {status}=response;
    if(status===201||status===204||(gone&&status===404))return true;
    if(status===403)fail("denied","You are not allowed to change this item.");
    if(status===404)fail("denied","This item is no longer there, or you are not allowed to change it.");
    if(status===409||status===412)fail("conflict","The name is already taken there, or the folder no longer exists. Nothing was changed.");
    if(status===423)fail("locked","This item is locked by another program. Try again later.");
    if(status===425)fail("locked","This file is still being processed. Try again shortly.");
    uncertain();
  }
  // Reads until the wanted result shows. After an answered change one good read decides;
  // after a broken connection the server may still be working on it.
  async function confirm(answered,read,wanted){
    for(let n=1;;n++){
      let result,known=false;
      try{result=await read();known=true;}catch(error){if(error.code==="session")throw error;}
      if(known&&wanted(result))return result;
      if(n===READS||(known&&answered))uncertain();
      await new Promise(resolve=>setTimeout(resolve,readDelay));
    }
  }
  const destination=(space,parent,name)=>({Destination:origin+folderPath(space,parent,name),Overwrite:"F"});
  // Moves by identity, so a listing that is out of date cannot hit another item.
  async function place(space,item,parent,name,records,signal){
    if(records.some(r=>r.id!==item.id&&nameKey(r.name)===nameKey(name)))fail("conflict","An item with this name is already there.");
    const answered=await change("MOVE","/dav/spaces/"+enc(item.id),destination(space,parent,name),signal);
    const same=listing=>listing.filter(r=>r.id===item.id);
    const listing=await confirm(answered,()=>list(space,parent,signal),l=>{
      const found=same(l);return found.length===1&&found[0].name===name&&found[0].kind===item.kind;});
    return same(listing)[0];
  }
  // Sends one change for each item, one after another. A refusal concerns only its
  // item. After a broken connection the rest is not tried.
  async function changeEach(items,send,onProgress){
    const problems=new Map();let broken=false,done=0;
    for(const item of items){
      try{broken=!await send(item);}
      catch(error){
        if(error.code==="session")throw error;
        problems.set(item.id,error.message);broken=error.code==="uncertain";
      }
      if(broken)break;
      onProgress(Object.freeze({done:++done,total:items.length}));
    }
    return {problems,broken};
  }
  // What counts is the folder afterwards, not the answers to the single changes.
  async function report(items,{problems,broken},read,arrived){
    let listing;
    for(let n=1;;n++){
      listing=await confirm(false,read,()=>true);
      if(!broken||n===READS||items.every(item=>arrived(listing,item)))break;
      await new Promise(resolve=>setTimeout(resolve,readDelay));
    }
    const left=items.filter(item=>!arrived(listing,item)).map(item=>Object.freeze({id:item.id,name:item.name,
      problem:problems.get(item.id)??(broken?"The connection was interrupted.":"The server kept it.")}));
    return Object.freeze({done:items.length-left.length,left:Object.freeze(left)});
  }
  async function putBack(space,entry,signal){
    const target=[...entry.parents,entry.name].map(enc).join("/");
    try{return await change("MOVE","/dav/spaces/trash-bin/"+enc(space)+"/"+enc(entry.key),{Destination:origin+"/dav/spaces/"+enc(space)+"/"+target,Overwrite:"F"},signal);}
    catch(error){
      if(error.code==="conflict")fail("conflict",entry.parents.length?"Not restored: its folder “"+entry.parents.join(" / ")+"” no longer exists, or the name is taken there.":"Not restored: an item with this name already exists. Rename that one first.");
      throw error;
    }
  }
  return Object.freeze({
    clear(){picked=null;trash=null;},
    picked:()=>picked,
    drop(){picked=null;},
    pick(space,parent,item){picked=Object.freeze({space,parent,id:item.id,name:item.name,kind:item.kind});return picked;},
    pickMany(space,parent,items){
      picked=Object.freeze({space,parent,items:Object.freeze(items.map(({id,name,kind})=>Object.freeze({id,name,kind})))});return picked;
    },
    async rename(space,parent,item,name,records,signal){
      try{validateFolderName(name);}catch{fail("invalid","This name does not work on every device. Avoid \\ / : * ? \" < > | % and a dot or space at the end.");}
      if(name===item.name)fail("invalid","This is already the name.");
      return place(space,item,parent,name,records,signal);
    },
    // items: with "next", the new name, in an order in which every name is free.
    async renameMany(space,parent,items,signal,onProgress=()=>{}){
      const sent=await changeEach(items,item=>{
        try{validateFolderName(item.next);}catch{fail("invalid","This name does not work on every device.");}
        return change("MOVE","/dav/spaces/"+enc(item.id),destination(space,parent,item.next),signal);
      },onProgress);
      return report(items,sent,()=>list(space,parent,signal),(l,item)=>l.some(r=>r.id===item.id&&r.name===item.next&&r.kind===item.kind));
    },
    async placePicked(space,parent,ancestors,records,signal){
      const item=picked;
      if(!item||item.space!==space)fail("denied","Items can only be moved within their space.");
      if(item.parent===parent)fail("conflict","The item is already in this folder.");
      if(ancestors.includes(item.id))fail("conflict","A folder cannot be moved into itself.");
      try{validateFolderName(item.name);}catch{fail("invalid","Rename this item first: its name does not work on every device.");}
      const placed=await place(space,item,parent,item.name,records,signal);
      picked=null;return placed;
    },
    async remove(space,parent,item,signal){
      const answered=await change("DELETE","/dav/spaces/"+enc(item.id),{},signal);
      await confirm(answered,()=>list(space,parent,signal),l=>!l.some(r=>r.id===item.id));
      if(picked?.id===item.id)picked=null;
    },
    // Both answer with the number of items done and a list of those left, with reasons.
    async removeMany(space,parent,items,signal,onProgress=()=>{}){
      const sent=await changeEach(items,item=>change("DELETE","/dav/spaces/"+enc(item.id),{},signal),onProgress);
      if(picked)picked=null;
      return report(items,sent,()=>list(space,parent,signal),(l,item)=>!l.some(r=>r.id===item.id));
    },
    async placeMany(space,parent,ancestors,records,signal,onProgress=()=>{}){
      if(!picked?.items||picked.space!==space)fail("denied","Items can only be moved within their space.");
      if(picked.parent===parent)fail("conflict","The items are already in this folder.");
      const {items}=picked,taken=new Set(records.map(r=>nameKey(r.name)));picked=null;
      const sent=await changeEach(items,async item=>{
        if(ancestors.includes(item.id))fail("conflict","A folder cannot be moved into itself.");
        try{validateFolderName(item.name);}catch{fail("invalid","Its name does not work on every device. Rename it first.");}
        if(taken.has(nameKey(item.name)))fail("conflict","An item with this name is already there.");
        const answered=await change("MOVE","/dav/spaces/"+enc(item.id),destination(space,parent,item.name),signal);
        taken.add(nameKey(item.name));return answered;
      },onProgress);
      return report(items,sent,()=>list(space,parent,signal),(l,item)=>l.some(r=>r.id===item.id&&r.name===item.name&&r.kind===item.kind));
    },
    async listTrash(space,signal){
      trash=null;
      let response;
      try{response=await request("/dav/spaces/trash-bin/"+enc(space),{method:"PROPFIND",signal,auth:true,body:TRASH_QUERY,headers:{Depth:"1","Content-Type":"application/xml"}});}
      catch(error){if(error.code==="session")throw error;fail("network","The trash could not be read.");}
      if(response.status!==207){
        try{await response.body?.cancel();}catch{}
        fail([403,404].includes(response.status)?"denied":"network",[403,404].includes(response.status)?"You are not allowed to see the trash of this space.":"The trash could not be read.");
      }
      const text=await readText(response);
      let raw;try{raw=parse(text);}catch{fail("invalid","Invalid trash listing.");}
      const entries=trashEntries(space,raw);
      trash={space,entries:new Map(entries.map(e=>[e.key,e]))};
      return entries;
    },
    async restore(space,key,signal){
      const entry=trash?.space===space?trash.entries.get(key):null;
      if(!entry)fail("denied","Open the trash of this space first.");
      const answered=await putBack(space,entry,signal);
      const entries=await confirm(answered,()=>this.listTrash(space,signal),l=>!l.some(e=>e.key===key));
      return {entry,entries};
    },
    // Folders come before what was in them, so that both can go back together.
    async restoreMany(space,keys,signal,onProgress=()=>{}){
      if(trash?.space!==space||!keys.length||new Set(keys).size!==keys.length||keys.some(key=>!trash.entries.has(key)))fail("denied","Open the trash of this space first.");
      const items=keys.map(key=>({...trash.entries.get(key),id:key})).sort((a,b)=>a.parents.length-b.parents.length);
      const sent=await changeEach(items,item=>putBack(space,item,signal),onProgress);
      let entries;
      const result=await report(items,sent,async()=>entries=await this.listTrash(space,signal),(l,item)=>!l.some(e=>e.key===item.key));
      return {...result,entries};
    },
    // Deletes the given items of the last listing for good, each with its own request.
    // The request that empties the whole trash is not used: it would also take items
    // which arrived after the person looked. Repeating a deletion is safe. The first one
    // goes alone, because what it is refused the others are refused as well; then several
    // go at once. After a problem nothing new is begun, but what is under way is awaited.
    async purge(space,keys,signal,onProgress=()=>{}){
      if(trash?.space!==space||!keys.length||keys.some(key=>!trash.entries.has(key)))fail("denied","Open the trash of this space first.");
      const waiting=[...keys];let problem="",ended=null,done=0;
      const next=async()=>{
        const key=waiting.shift();
        try{
          for(let n=1;!await change("DELETE","/dav/spaces/trash-bin/"+enc(space)+"/"+enc(key),{},signal,true);n++){
            if(n===READS)uncertain();
            await new Promise(resolve=>setTimeout(resolve,readDelay));
          }
        }catch(error){if(error.code==="session")ended??=error;problem||=error.message;return;}
        onProgress(Object.freeze({done:++done,total:keys.length,key}));
      };
      await next();
      await Promise.all(Array.from({length:AT_ONCE},async()=>{while(waiting.length&&!problem)await next();}));
      if(ended)throw ended;
      const entries=await confirm(true,()=>this.listTrash(space,signal),()=>true);
      const left=keys.filter(key=>entries.some(e=>e.key===key)).length;
      return {entries,deleted:keys.length-left,left,problem:left?problem||"The server kept them.":""};
    },
  });
}
