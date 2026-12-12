// SPDX-License-Identifier: Apache-2.0
import {checkIntegrity, MAX_BYTES} from "./integrity.mjs";

export const CHUNK_BYTES = 1024 * 1024;
const STRONG_ETAG = /^"[\x21\x23-\x7e]{1,256}"$/;
export class ContinuityError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
function fail(code,message){throw new ContinuityError(code,message);}

// A session-local checkpoint; no disk, token, destination or network URL is retained.
// Only complete, matching HTTP 206 chunks advance the committed offset.
export function createContinuity({size,resourceId,expected,chunkBytes=CHUNK_BYTES}) {
  if(!Number.isSafeInteger(size)||size<1||size>MAX_BYTES||
     typeof resourceId!=="string"||!/^[A-Za-z0-9_$!.@+-]{1,512}$/.test(resourceId)||
     typeof expected!=="string"||!/^[a-fA-F0-9]{64}$/.test(expected)||
     !Number.isSafeInteger(chunkBytes)||chunkBytes<1||chunkBytes>CHUNK_BYTES)
    fail("invalid","Invalid resumable transfer parameters.");
  let bytes=new Uint8Array(size), offset=0, etag=null, disposed=false, busy=false;
  const guard=()=>{if(disposed)fail("session","Transfer discarded.");};
  function discard(){disposed=true;bytes?.fill(0);bytes=null;offset=0;etag=null;}
  function checkpoint(){guard();return {received:offset,total:size};}
  async function step(fetchRange,checkActive=()=>{}) {
    guard();if(busy)fail("busy","Transfer already active.");
    if(offset===size)return checkpoint();
    busy=true;
    const start=offset,end=Math.min(size-1,start+chunkBytes-1),count=end-start+1;
    let response,reader,committed=false;
    try{
      checkActive();
      response=await fetchRange({start,end,etag});
      guard();checkActive();
      if(response.status!==206)fail("invalid","Server did not honor the requested range.");
      const h=response.headers,version=h.get("etag"),length=h.get("content-length"),encoding=h.get("content-encoding");
      if(h.get("oc-fileid")!==resourceId)fail("invalid","Range resource identity differs.");
      if(!version||!STRONG_ETAG.test(version)||(etag!==null&&version!==etag))fail("stale","Missing or changed strong ETag; restart transfer.");
      if(h.get("content-range")!=="bytes "+start+"-"+end+"/"+size)fail("invalid","Range bounds differ.");
      if(length!==null&&(!/^\d+$/.test(length)||Number(length)!==count))fail("invalid","Range length differs.");
      if(encoding!==null&&encoding.toLowerCase()!=="identity")fail("invalid","Encoded ranges are unsupported.");
      if(!response.body)fail("invalid","Missing range body.");
      reader=response.body.getReader();
      let received=0,empty=0;
      for(;;){
        guard();checkActive();
        const {done,value}=await reader.read();
        guard();checkActive();
        if(done)break;
        if(!value.byteLength){if(++empty>=100)fail("network","Range stopped making progress.");continue;}
        empty=0;
        if(received+value.byteLength>count)fail("invalid","Range exceeds expected length.");
        bytes.set(value,start+received);received+=value.byteLength;
      }
      if(received!==count)fail("network","Range interrupted; retry available.");
      etag=version;offset=end+1;committed=true;
      return checkpoint();
    }catch(error){
      // A transport failure can retry the same range; protocol violations destroy the checkpoint.
      if(typeof error.code==="string" && !["network","busy"].includes(error.code)){discard();throw error;}
      if(disposed)fail("session","Transfer discarded.");
      fail("network","Range interrupted; retry available.");
    }finally{
      if(!committed&&bytes)bytes.fill(0,start,end+1);
      try{if(reader){await reader.cancel();reader.releaseLock();}else await response?.body?.cancel();}catch{}
      busy=false;
    }
  }
  async function finish(checkActive=()=>{}){
    guard();if(busy||offset!==size)fail("invalid","Transfer is incomplete.");
    busy=true;
    try{
      checkActive();
      const blob=new Blob([bytes],{type:"application/octet-stream"});
      const result=await checkIntegrity(blob,expected);
      guard();checkActive();
      if(!result.match)fail("integrity","Fingerprint mismatch; file not saved.");
      discard();return {blob,digest:result.digest,bytes:result.bytes};
    }catch(error){
      if(error.code==="network"&&!disposed)throw error;
      discard();throw error;
    }finally{busy=false;}
  }
  return Object.freeze({step,finish,checkpoint,discard});
}
