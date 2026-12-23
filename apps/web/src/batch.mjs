// SPDX-License-Identifier: Apache-2.0
// Uploads several files one after another. Every file takes the verified
// create-only path of a single upload. A file that is refused does not stop the
// others; an interruption or an unknown result holds the queue for the user.
export const MAX_FILES=200;
const READS=3;
const OPEN=["waiting","held"];
// Pauses before an interrupted upload goes on by itself, in seconds. Any progress
// starts the list again. Continuing is safe: the server is asked first how much
// has arrived, and a file is never started twice.
export const RETRY_WAITS=[1,2,4,8,15,30,30,60,60,60,60,60];

// Some systems hand over decomposed letters; Drive stores one form.
function composed(file){
  const name=file.name.normalize("NFC");
  return name===file.name?file:new File([file],name);
}
export function createBatch(files,folders=[]){
  const item=(name,size,file,state,note)=>({name,size,file,state,note});
  return {items:[...files.map(composed).map(f=>item(f.name,f.size,f,"waiting","")),
    ...folders.map(name=>item(name.normalize("NFC"),0,null,"failed","Folders cannot be uploaded yet."))]};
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
  return item.state==="done"?"Uploaded":item.note;
}
export function summarize(batch){
  const total=batch.items.length,done=batch.items.filter(i=>i.state==="done").length,[only]=batch.items;
  const kind=done===total?"positive":done?"warning":"negative";
  if(total===1)return {kind,text:done?"Uploaded and verified: "+only.name:describe(only)};
  if(done===total)return {kind,text:total+" files uploaded and verified."};
  return {kind,text:done+" of "+total+" files uploaded and verified. The upload list shows what happened to the others."};
}

// A new listing is needed before every write. Reading is safe to repeat.
async function admit({admitted,refresh,signal,wait}){
  for(let n=1;!admitted();n++){
    if(signal.aborted)return true;
    try{await refresh();if(!admitted())return false;}
    catch(error){
      if(error.code==="session")throw error;
      if(signal.aborted)return true;
      if(n===READS)return false;
      await wait();
    }
  }
  return true;
}
// Returns "finished", or "held" when only the user can decide how to go on.
export async function runBatch(batch,io){
  const {signal,pending,start,resume,onChange,retryWait}=io;
  const set=(item,state,note="")=>{item.state=state;item.note=note;if(!OPEN.includes(state)&&!["sending","retrying"].includes(state))item.file=null;onChange(item);};
  for(const item of batch.items){
    if(!OPEN.includes(item.state))continue;
    const open=pending();
    if(!open){
      if(!await admit(io)){
        for(const left of batch.items)if(OPEN.includes(left.state))set(left,"failed","Not uploaded: the folder could not be read or does not accept files.");
        return "finished";
      }
      if(signal.aborted)return "held";
    }
    let started=!!open,received=open?.received??-1,phase=open?.phase,tries=0;
    for(;;){
      set(item,"sending");
      try{await (started?resume():start(item.file));set(item,"done");break;}
      catch(error){
        if(error.code==="session")throw error;
        const left=pending();
        if(!left){
          if(signal.aborted){set(item,"waiting");return "held";}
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
