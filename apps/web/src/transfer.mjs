// SPDX-License-Identifier: Apache-2.0
// Shared parts of transfers that are too large to keep in memory.
export const MAX_TRANSFER=2*1024*1024*1024;
export const TOO_LARGE="Choose a nonempty file up to 2 GB.";

// The Adler-32 checksum of RFC 1950, which the server also stores for every
// file. It finds accidental damage; it is no protection against forgery, for
// which the encrypted connection is responsible.
export function createChecksum(){
  let a=1,b=0;
  return {
    update(bytes){
      for(let i=0;i<bytes.length;){
        // The largest run that keeps b below 2^32.
        const end=Math.min(i+5552,bytes.length);
        for(;i<end;i++){a+=bytes[i];b+=a;}
        a%=65521;b%=65521;
      }
    },
    hex:()=>(b*65536+a).toString(16).padStart(8,"0"),
  };
}

export const CHECKSUM_QUERY='<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><oc:fileid/><oc:checksums/></d:prop></d:propfind>';
// Reads the stored checksum of exactly the requested item, or null without one.
export function parseChecksum(text,id){
  const all=re=>[...text.matchAll(re)].map(m=>m[1]);
  const ids=all(/<oc:fileid>([^<]*)<\/oc:fileid>/g),sums=all(/<oc:checksum>([^<]*)<\/oc:checksum>/g);
  if(ids.length!==1||ids[0]!==id||sums.length>1)return null;
  const found=/(?:^| )ADLER32:([0-9a-f]{8})(?: |$)/.exec(sums[0]??"");
  return found?found[1]:null;
}

// The SHA-1 of every item in a listing, by identity.
export function parseChecksums(text){
  const found=new Map();
  for(const [,part] of text.matchAll(/<d:response>([\s\S]*?)<\/d:response>/g)){
    const id=/<oc:fileid>([^<]*)<\/oc:fileid>/.exec(part)?.[1],sum=/<oc:checksum>(?:[^<]* )?SHA1:([0-9a-f]{40})(?: [^<]*)?<\/oc:checksum>/.exec(part)?.[1];
    if(id&&sum)found.set(id,sum);
  }
  return found;
}

// Collects a stream in pieces which the browser can move out of memory.
export function createCollector(piece=8*1024*1024){
  const blobs=[];let parts=[],held=0;
  const flush=()=>{if(parts.length){blobs.push(new Blob(parts));parts=[];held=0;}};
  return {
    add(bytes){parts.push(bytes);held+=bytes.byteLength;if(held>=piece)flush();},
    finish(type){flush();return new Blob(blobs,{type});},
  };
}

// A stream that always has data ready keeps the page busy without a break: buttons
// freeze, and an answer to another request, such as a renewed sign-in, times out.
// A message is not slowed down in a hidden page, unlike a timer.
export function createBreather(every=30){
  let since=performance.now();
  return async()=>{
    if(performance.now()-since<every)return;
    await new Promise(resolve=>{const {port1,port2}=new MessageChannel();port1.onmessage=()=>{port1.close();resolve();};port2.postMessage(0);});
    since=performance.now();
  };
}

const UNITS=["KB","MB","GB","TB"];
export function formatSize(bytes,digits=0){
  if(bytes<1000)return bytes===1?"1 byte":bytes+" bytes";
  let n=bytes,unit=-1;
  while(unit<0||(n>=999.5&&unit<UNITS.length-1)){n/=1000;unit++;}
  return n.toLocaleString(undefined,{maximumFractionDigits:n<10?1:digits})+" "+UNITS[unit];
}

// Waits, but goes on at once when the device is online again or the page is
// shown again, and stops waiting when the transfer is paused.
export function waitForNetwork(ms,signal,target=globalThis){
  return new Promise(resolve=>{
    const events=[[target,"online"],[target.document,"visibilitychange"],[signal,"abort"]];
    const done=()=>{clearTimeout(timer);for(const [t,name] of events)t?.removeEventListener?.(name,done);resolve();};
    const timer=setTimeout(done,ms);
    for(const [t,name] of events)t?.addEventListener?.(name,done);
    if(signal?.aborted)done();
  });
}
