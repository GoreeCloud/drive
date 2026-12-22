// SPDX-License-Identifier: Apache-2.0
// Uploads several files one after another. Every file takes the verified
// create-only path of a single upload. A file that is refused does not stop the
// others; an interruption or an unknown result holds the queue for the user.
export const MAX_FILES=200;
const READS=3;
const OPEN=["waiting","held"];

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
  const {signal,pending,start,resume,onChange}=io;
  const set=(item,state,note="")=>{item.state=state;item.note=note;if(!OPEN.includes(state)&&state!=="sending")item.file=null;onChange(item);};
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
    set(item,"sending");
    try{await (open?resume():start(item.file));set(item,"done");}
    catch(error){
      if(error.code==="session")throw error;
      const left=pending();
      if(left){set(item,left.phase==="uncertain"?"unclear":"held",error.message);return "held";}
      if(signal.aborted){set(item,"waiting");return "held";}
      set(item,"failed",error.message||"Not uploaded.");
    }
  }
  return "finished";
}
