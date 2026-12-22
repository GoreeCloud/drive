// SPDX-License-Identifier: Apache-2.0
import {checkIntegrity,MAX_BYTES} from "./integrity.mjs";
import {folderPath,nameKey,validateFolderName} from "./workspace.mjs";
const CHUNK=1024*1024;
const TUS="1.0.0";
const CAP=/^\/data\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export class UploadError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
const fail=(code,message)=>{throw new UploadError(code,message);};
const uncertain=()=>fail("uncertain","The upload could not be confirmed. Check the folder before uploading this file again.");
const paused=()=>fail("network","Upload paused. Resume to continue where it stopped.");
const exact=(value,re)=>typeof value==="string"&&re.test(value)&&re.exec(value)[0]===value;
function scopedId(space,id){
  if(typeof id!=="string"||id===space)return false;
  try{folderPath(space,id,"probe");return true;}catch{return false;}
}
function offsetHeader(response,key){
  const raw=response.headers.get(key);
  if(!exact(raw,/^(0|[1-9][0-9]{0,8})$/))uncertain();
  return Number(raw);
}
async function receipt(response){
  if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type")||"")||!response.body)uncertain();
  const reader=response.body.getReader();let text="",size=0;
  const decoder=new TextDecoder("utf-8",{fatal:true});
  try{
    for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384)uncertain();text+=decoder.decode(value,{stream:true});}
    text+=decoder.decode();
    const v=JSON.parse(text);
    // The server emits a fixed ordered three-field struct. Require that exact
    // JSON representation (allow trailing newline), including unique keys.
    if(!v||Object.keys(v).join(",")!=="uploadUrl,protocol,uploadLength"||text.trim()!==JSON.stringify(v))uncertain();
    return v;
  }catch{uncertain();}finally{try{await reader.cancel();}catch{}reader.releaseLock();}
}
// One memory-only transfer per Graph session. All network destinations are
// built locally; the only server-provided URL is a restricted /data JWT path.
export function createUploadEngine({request,list,readback,guard}){
  let active=null;
  const snapshot=()=>active?Object.freeze({name:active.name,total:active.size,received:active.offset,phase:active.phase}):null;
  const discard=()=>{active=null;};
  const emit=cb=>{if(active)cb(snapshot());};
  async function send(a,method,signal,body,headers={}){
    guard(signal);
    let response;
    try{response=await request(a.path,{method,signal,body,headers:{"Tus-Resumable":TUS,...headers}});}
    catch(e){if(e.code==="session")throw e;paused();}
    return response;
  }
  async function reconcile(a,signal){
    const response=await send(a,"HEAD",signal);
    try{
      if(response.status===404&&a.attempted===a.size&&a.id){a.phase="verify";return;}
      if(response.status===423||response.status===408||response.status===429||response.status>=500)paused();
      if(response.status===410)fail("expired","The upload expired. Check the folder before uploading this file again.");
      if(response.status!==200||response.headers.get("Tus-Resumable")!==TUS||offsetHeader(response,"Upload-Length")!==a.size)uncertain();
      const n=offsetHeader(response,"Upload-Offset");
      if(n<a.offset||n>a.attempted||n>a.size)uncertain();
      a.offset=n;
      // A fully staged upload isn't proof of publication. Readback requires
      // a prior validated PATCH resource identity.
      if(n===a.size){if(!a.id)uncertain();a.phase="verify";}
    }finally{try{await response.body?.cancel();}catch{}}
  }
  async function run(a,signal,progress){
    try{
      guard(signal);
      if(a.phase!=="verify")await reconcile(a,signal);
      while(a.phase!=="verify"&&a.offset<a.size){
        guard(signal);
        const end=Math.min(a.offset+CHUNK,a.size);
        a.attempted=end;
        const response=await send(a,"PATCH",signal,a.file.slice(a.offset,end),{"Upload-Offset":String(a.offset),"Content-Type":"application/offset+octet-stream"});
        try{
          if([408,409,423,429,500,502,503,504].includes(response.status))paused();
          if(response.status===410)fail("expired","The upload expired. Check the folder before uploading this file again.");
          if(response.status!==204||response.headers.get("Tus-Resumable")!==TUS||offsetHeader(response,"Upload-Offset")!==end)uncertain();
          const id=response.headers.get("OC-FileId");
          if(!scopedId(a.space,id)||a.previous.has(id)||id===a.parent||(a.id&&a.id!==id))uncertain();
          a.id=id;a.offset=end;if(end===a.size)a.phase="verify";
        }finally{try{await response.body?.cancel();}catch{}}
        emit(progress);
      }
      guard(signal);
      a.phase="verify";emit(progress);
      if(!a.id)uncertain();
      const records=await list(a.space,a.parent,signal);
      const matches=records.filter(r=>nameKey(r.name)===nameKey(a.name));
      if(matches.length!==1||matches[0].name!==a.name||matches[0].id!==a.id||matches[0].kind!=="file"||matches[0].size!==a.size)uncertain();
      const result=await readback(a.id,a.size,a.digest,signal);
      guard(signal);
      const completed=Object.freeze({id:a.id,name:a.name,bytes:a.size,digest:result.digest});
      discard();return completed;
    }catch(e){
      if(active!==a)throw e;
      if(e.code==="network"||signal?.aborted){if(a.phase!=="verify")a.phase="paused";paused();}
      // Verification can be retried without any further writes on a
      // transient read failure, but never after an identity/integrity mismatch.
      a.phase="uncertain";a.file=null;a.path=null;
      if(e.code==="expired"||e.code==="session"||e.code==="integrity")throw e;
      uncertain();
    }
  }
  return Object.freeze({
    state:snapshot,discard,
    async start({space,parent,records,file,signal,onProgress=()=>{},invalidate}){
      if(active)fail("busy","Resolve the existing upload first.");
      if(!(file instanceof Blob)||!Number.isSafeInteger(file.size)||file.size<1||file.size>MAX_BYTES)fail("invalid","Choose a nonempty file up to 32 MiB.");
      const name=file.name;
      try{validateFolderName(name);folderPath(space,parent,name);if(/[\p{Cc}\p{Cf}\uFFFD]/u.test(name)||/-chunking-\w+-[0-9]+-[0-9]+$/.test(name))throw Error();}
      catch{fail("invalid","Rename this file first: its name is not usable on every device.");}
      if(records.some(r=>nameKey(r.name)===nameKey(name)))fail("conflict","An item with this name already exists.");
      const {digest}=await checkIntegrity(file);
      guard(signal);
      // Invalidate admission before POST. An uncertain POST is never retried.
      const a={space,parent,name,size:file.size,file,digest,previous:new Set(records.map(r=>r.id)),offset:0,attempted:0,id:null,path:null,phase:"initiating"};
      active=a;invalidate();emit(onProgress);
      try{
        const path="/graph/v1.0/drives/"+encodeURIComponent(space)+"/items/"+encodeURIComponent(parent)+"/createUploadSession";
        const response=await request(path,{method:"POST",signal,auth:true,headers:{"Content-Type":"application/json","If-None-Match":"*"},body:JSON.stringify({item:{name,fileSize:a.size,"@microsoft.graph.conflictBehavior":"fail"}})});
        if(response.status!==200){
          try{await response.body?.cancel();}catch{}
          if([400,403,404,412,501,507].includes(response.status)){discard();
            fail(response.status===412?"conflict":"denied",response.status===412?"An item with this name already exists.":response.status===507?"There is not enough space left.":"Drive refused this upload. You may not be allowed to add files here.");}
          uncertain();
        }
        const r=await receipt(response);
        guard(signal);
        if(r.protocol!=="tus"||r.uploadLength!==a.size||typeof r.uploadUrl!=="string"||r.uploadUrl.length>8198||!exact(r.uploadUrl,CAP))uncertain();
        a.path=r.uploadUrl;a.phase="paused";
      }catch(e){
        if(active===a){a.phase="uncertain";a.file=null;a.path=null;}
        if(e.code==="conflict"||e.code==="denied"||e.code==="session")throw e;
        uncertain();
      }
      return run(a,signal,onProgress);
    },
    async resume(signal,onProgress=()=>{}){
      if(!active?.path||!["paused","verify"].includes(active.phase))uncertain();
      return run(active,signal,onProgress);
    },
    async cancel(signal){
      const a=active;
      if(!a?.path||a.phase!=="paused")uncertain();
      try{
        await reconcile(a,signal);
        if(a.phase==="verify"||a.offset>=a.size)fail("uncertain","Fully staged upload cannot be cancelled; verify it instead.");
        a.phase="cancelling";
        const r=await send(a,"DELETE",signal);
        try{if(r.status!==204||r.headers.get("Tus-Resumable")!==TUS)uncertain();}
        finally{try{await r.body?.cancel();}catch{}}
        discard();
      }catch(e){
        if((e.code==="network"&&a.phase==="paused")||a.phase==="verify")throw e;
        if(e.code==="session")throw e;
        a.phase="uncertain";a.file=null;a.path=null;uncertain();
      }
    }
  });
}
