// SPDX-License-Identifier: Apache-2.0
// Uploads several files one after another. Every file takes the verified
// create-only path of a single upload. A file that is refused does not stop the
// others; an interruption or an unknown result holds the queue for the user.
export const MAX_FILES=2000;
const OPEN=["waiting","held"];
// Pauses before an interrupted upload goes on by itself, in seconds. Any progress
// starts the list again. Continuing is safe: the server is asked first how much
// has arrived. A file is only started again if none of it was sent.
export const RETRY_WAITS=[1,2,4,8,15,30,30,60,60,60,60,60];

// Some systems hand over decomposed letters; Drive stores one form.
function composed(file){
  const name=file.name.normalize("NFC");
  return name===file.name?file:new File([file],name);
}
// found: files, or {file,folders} with the folders below the open one. Without a
// file, only the folder is created.
export function createBatch(found){
  return {known:new Map(),items:found.map(entry=>{
    const {file,folders=[]}=entry instanceof Blob?{file:entry}:entry,path=folders.map(f=>f.normalize("NFC"));
    const whole=file?composed(file):null;
    return {name:[...path,...(whole?[whole.name]:[])].join(" / "),size:whole?.size??0,file:whole,only:!whole,folders:path,state:"waiting",note:""};
  })};
}
export const remaining=batch=>batch.items.filter(i=>OPEN.includes(i.state)).length;

// Drops the files that were not sent yet.
export function stopBatch(batch){
  for(const item of batch.items)if(OPEN.includes(item.state)){item.state="stopped";item.note="Not uploaded.";item.file=null;}
}
export function describe(item,progress=null){
  if(item.state==="waiting")return "Waiting";
  if(item.state==="sending")return progress?.phase==="verify"?"Checking":progress?.total?"Uploading "+Math.floor(100*progress.received/progress.total)+"%":"Uploading";
  if(item.state==="retrying")return "Connection lost. Trying again…";
  if(item.state==="held")return "Paused";
  if(item.state==="unclear")return "Not confirmed. Check whether it is in the folder.";
  if(item.state!=="done")return item.note;
  return item.only?"Folder ready":item.how==="same"?"Already there, with the same content":item.how==="version"?"Added as a new version":item.how==="both"?"Uploaded as “"+item.as+"”":"Uploaded";
}
export function summarize(batch){
  const total=batch.items.length,done=batch.items.filter(i=>i.state==="done").length,[only]=batch.items;
  const kind=done===total?"positive":done?"warning":"negative";
  const files=batch.items.some(i=>i.only)?"items":"files";
  const same=batch.items.filter(i=>i.how==="same").length,versions=batch.items.filter(i=>i.how==="version").length;
  if(total===1&&done&&only.how)return {kind,text:{same:"Already there, with the same content: "+only.name,version:"New version uploaded: "+only.name+".",both:"Uploaded and verified as “"+only.as+"”."}[only.how]};
  if(total===1)return {kind,text:done?(only.only?"Folder ready: ":"Uploaded and verified: ")+only.name:describe(only)};
  if(done===total)return {kind,text:(same===total?"All "+total+" "+files+" were already there, with the same content.":total-same+" "+files+" uploaded and verified."+(versions?" "+versions+(versions===1?" is a new version":" are new versions")+" of what was there.":"")+(same?" "+same+(same===1?" was":" were")+" already there, with the same content.":""))};
  return {kind,text:done+" of "+total+" "+files+(same?" are in the folder now.":" uploaded and verified.")+" The upload list shows what happened to the others."};
}

// Opens the folder of an item, which every write needs. Looking and creating a
// missing folder are safe to repeat. Returns null when the queue has to wait.
async function place(item,{open,signal,retryWait,onChange}){
  for(let tries=0;;){
    if(signal.aborted)return null;
    try{return await open(item.folders);}
    catch(error){
      if(error.code==="session")throw error;
      if(signal.aborted)return null;
      if(error.code!=="network")throw error;
      if(tries>=RETRY_WAITS.length)return null;
      item.state="retrying";onChange(item);
      await retryWait(1000*RETRY_WAITS[tries++]);
      item.state="waiting";onChange(item);
    }
  }
}
// Returns "finished", or "held" when only the user can decide how to go on.
export async function runBatch(batch,io){
  const {signal,pending,start,resume,onChange,retryWait}=io;
  const set=(item,state,note="")=>{item.state=state;item.note=note;if(!OPEN.includes(state)&&!["sending","retrying"].includes(state))item.file=null;onChange(item);};
  for(const item of batch.items){
    if(!OPEN.includes(item.state))continue;
    const open=pending();let target=null;
    if(!open){
      try{target=await place(item,io);}
      catch(error){if(error.code==="session")throw error;set(item,"failed",error.message||"Not uploaded.");continue;}
      if(target===null||signal.aborted)return "held";
      if(item.only){set(item,"done");continue;}
    }
    let started=!!open,received=open?.received??-1,phase=open?.phase,tries=0;
    for(;;){
      set(item,"sending");
      try{const end=await (started?resume():start(item.file,target));item.how=end?.how??"";item.as=end?.as??"";set(item,"done");break;}
      catch(error){
        if(error.code==="session")throw error;
        const left=pending();
        if(!left){
          if(signal.aborted){set(item,"waiting");return "held";}
          // Not started at all. The folder is read again first, as before every start.
          if(error.unsent){
            if(tries>=RETRY_WAITS.length){set(item,"held",error.message);return "held";}
            set(item,"retrying");await retryWait(1000*RETRY_WAITS[tries++]);
            if(signal.aborted){set(item,"waiting");return "held";}
            try{target=await place(item,io);}
            catch(again){if(again.code==="session")throw again;set(item,"failed",again.message||"Not uploaded.");break;}
            if(target===null||signal.aborted){if(item.state!=="waiting")set(item,"held",error.message);return "held";}
            started=false;continue;
          }
          set(item,"failed",error.message||"Not uploaded.");break;
        }
        if(left.phase==="uncertain"){set(item,"unclear",error.message);return "held";}
        if(left.received>received||left.phase!==phase){tries=0;received=left.received;phase=left.phase;}
        if(signal.aborted||error.code!=="network"||tries>=RETRY_WAITS.length){set(item,"held",error.message);return "held";}
        set(item,"retrying");started=true;
        await retryWait(1000*RETRY_WAITS[tries++]);
        if(signal.aborted){set(item,"held",error.message);return "held";}
      }
    }
  }
  return "finished";
}
