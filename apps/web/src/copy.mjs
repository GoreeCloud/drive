// SPDX-License-Identifier: Apache-2.0
// Copies items into another folder. A file with the same name there gets the content as
// a new version, so the server keeps what it had. A folder with the same name is left
// alone: the server would delete it first. What the server says is not enough, because
// it can skip parts of a folder; the copy is read and compared.
import {folderPath,nameKey,validateFolderName} from "./workspace.mjs";
import {MAX_TRANSFER,formatSize} from "./transfer.mjs";
import {whenText} from "./lens.mjs";
export class CopyError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
const fail=(code,message)=>{throw new CopyError(code,message);};
const enc=encodeURIComponent,READS=3,MAX_ITEMS=2000,MAX_DEPTH=64;

// What happens to an item among the items which are there: "new", "version" with the
// file that gets the content, or "blocked" with the item in the way.
export function placeFor(item,there){
  const same=there.filter(r=>nameKey(r.name)===nameKey(item.name)),[one]=same;
  if(!one)return {way:"new"};
  if(same.length===1&&item.kind==="file"&&one.kind==="file"&&one.name===item.name&&one.version&&one.id!==item.id)return {way:"version",one};
  return {way:"blocked",one};
}
const blockedText=(item,one)=>one.kind==="folder"?item.kind==="folder"?"A folder with this name is already there.":"A folder has this name there.":
  item.kind==="folder"?"A file has this name there.":one.id===item.id?"It is already there.":"“"+one.name+"” is already there, written differently.";
const count=(n,one)=>n.toLocaleString()+" "+one+(n===1?"":"s");

// What to know before copying or moving, as parts of a sentence. {strong} is a name.
export function noticeFor(chosen,there,place,days){
  const kept=days?" for "+count(days,"day"):" as an earlier version",ways=chosen.map(item=>({item,...placeFor(item,there)}));
  const versions=ways.filter(w=>w.way==="version"),blocked=ways.filter(w=>w.way==="blocked"),parts=[];
  if(versions.length===1){
    const [{item,one}]=versions,known=Number.isSafeInteger(item.modified)&&Number.isSafeInteger(one.modified),older=known&&one.modified<item.modified,newer=known&&one.modified>item.modified;
    parts.push(place+" already has "+(older?"an older ":newer?"a newer ":""),{strong:item.name},". Yours is added as a new version. The "+(older?"older one":newer?"newer one":"one there now")+" is kept"+kept+".");
  }else if(versions.length)parts.push(place+" already has "+versions.length.toLocaleString()+" of these files. Yours are added as new versions. The ones there now are kept"+kept+".");
  if(blocked.length){
    if(parts.length)parts.push(" ");
    if(blocked.length===1)parts.push({strong:blocked[0].item.name}," stays where it is: "+(blocked[0].one.kind==="folder"?"a folder":"a file")+" with this name is already in "+place+".");
    else parts.push(count(blocked.length,"item")+" stay where they are: their names are already taken in "+place+".");
  }
  return {parts,ready:ways.length-blocked.length};
}

// The day, and today the time as well. The line below a side counts its items.
export const dayText=(at,now=new Date())=>{const text=whenText(at,now);return text.startsWith("Today")?text:text.slice(0,text.lastIndexOf(", "));};
const size=records=>{const known=records.filter(r=>r.kind==="file"&&Number.isSafeInteger(r.size));return known.length?", "+formatSize(known.reduce((sum,r)=>sum+r.size,0)):"";};
export function countText({all,shown,chosen}){
  if(chosen.length)return chosen.length.toLocaleString()+" of "+all.length.toLocaleString()+" chosen"+size(chosen);
  if(!all.length)return "This folder is empty";
  return shown.length===all.length?count(all.length,"item")+size(all):shown.length.toLocaleString()+" of "+count(all.length,"item");
}

export function createCopier({origin,request,list,kept=async()=>false,readDelay=1000}){
  const pause=()=>new Promise(resolve=>setTimeout(resolve,readDelay));
  // Everything below an item, by its way from there. Files hold their size.
  async function inside(space,item,signal){
    const found=new Map(),queue=[{id:item.id,way:"",depth:0}];let bytes=0,files=0;
    const tooMuch=()=>fail("invalid","It holds more than "+formatSize(MAX_TRANSFER)+" or "+MAX_ITEMS.toLocaleString()+" items. Copy its folders one by one.");
    if(item.kind==="file"){
      if(item.size===null||item.size>MAX_TRANSFER)fail("invalid","Files over "+formatSize(MAX_TRANSFER)+" cannot be copied here.");
      return {found,bytes:item.size,files:1};
    }
    for(let next;(next=queue.shift());){
      if(next.depth>=MAX_DEPTH)tooMuch();
      for(const record of await list(space,next.id,signal)){
        const way=next.way+"/"+record.name;
        if(record.kind==="folder")queue.push({id:record.id,way,depth:next.depth+1});
        else if(record.kind==="file"&&record.size!==null){bytes+=record.size;files++;}
        else fail("invalid","It holds something that cannot be copied: "+record.name+".");
        found.set(way,record.kind==="file"?record.size:"folder");
        if(found.size>MAX_ITEMS||bytes>MAX_TRANSFER)tooMuch();
      }
    }
    return {found,bytes,files};
  }
  // False: the connection broke, or the server failed on the way. Only a look can tell.
  async function send(item,to,replace,bytes,signal){
    let status;
    try{
      const r=await request("/dav/spaces/"+enc(item.id),{method:"COPY",signal,auth:true,work:bytes,headers:{Destination:origin+folderPath(to.space,to.folder,item.name),Overwrite:replace?"T":"F"}});
      status=r.status;try{await r.body?.cancel();}catch{}
    }catch(error){if(error.code==="session")throw error;return false;}
    if(status===201||status===204)return true;
    if(status===403)fail("denied","You are not allowed to copy it there.");
    if(status===404)fail("denied","It is no longer there.");
    if(status===409||status===412)fail("conflict","The name was taken in the meantime. Nothing was changed.");
    if(status===423)fail("locked","The file there is locked by another program. Try again later.");
    if(status===425)fail("locked","This file is still being processed. Try again shortly.");
    if(status===507)fail("full","There is not enough space left.");
    return false;
  }
  // One item. Answers with the item that is there afterwards.
  async function one(from,item,to,there,signal){
    try{validateFolderName(item.name);}catch{fail("invalid","Its name does not work on every device. Rename it first.");}
    if(to.ancestors.includes(item.id))fail("conflict","A folder cannot be copied into itself.");
    const {way,one:other}=placeFor(item,there);
    if(way==="blocked")fail("conflict",blockedText(item,other));
    const replace=way==="version"?other:null,plan=await inside(from.space,item,signal),before=new Set(there.map(r=>r.id));
    const answered=await send(item,to,!!replace,plan.bytes,signal);
    let part=null;
    for(let n=1;;n++){
      let listing=null;
      try{listing=await list(to.space,to.folder,signal);}catch(error){if(error.code==="session")throw error;}
      const arrived=listing?.find(r=>r.name===item.name&&r.kind===item.kind&&(replace?r.id===replace.id&&r.version!==replace.version:!before.has(r.id)));
      if(arrived&&item.kind==="file"&&arrived.size===item.size)
        return {record:arrived,replaced:!!replace,kept:!!replace&&await kept(to.space,arrived.id,replace.version,signal)};
      if(arrived&&item.kind==="folder"){
        let copied=null;
        try{copied=(await inside(to.space,arrived,signal)).found;}catch(error){if(error.code==="session")throw error;}
        if(copied){
          const missing=[...plan.found].filter(([path,size])=>copied.get(path)!==size).length;
          if(!missing)return {record:arrived,replaced:false,kept:false};
          part=missing;
        }
      }
      if(n===READS)break;
      await pause();
    }
    if(part)fail("partial","Only a part arrived: "+count(part,"item")+" of "+plan.found.size.toLocaleString()+" "+(part===1?"is":"are")+" missing in the copy. The original is unchanged.");
    fail(answered?"uncertain":"broken",answered?"The copy could not be confirmed. Look at the folder.":"The connection was interrupted. Look at the folder before you try again.");
  }
  return Object.freeze({
    one,
    // One after another. What is refused does not stop the others; an unknown result does.
    async many(from,items,to,there,signal,onProgress=()=>{},after=async()=>{}){
      const left=[],done=[];let stopped=false;
      for(const item of items){
        if(stopped){left.push(Object.freeze({id:item.id,name:item.name,problem:"It was not tried."}));continue;}
        try{
          const result=await one(from,item,to,there,signal);
          await after(item,result);done.push({item,...result});
          there=[...there.filter(r=>r.id!==result.record.id),result.record];
          onProgress(Object.freeze({done:done.length,total:items.length}));
        }catch(error){
          if(error.code==="session")throw error;
          left.push(Object.freeze({id:item.id,name:item.name,problem:error.message}));stopped=["uncertain","broken","full"].includes(error.code);
        }
      }
      return Object.freeze({done:done.length,left:Object.freeze(left),kept:Object.freeze(done.filter(d=>d.kept).map(d=>d.item.name)),replaced:done.filter(d=>d.replaced).length});
    },
  });
}
