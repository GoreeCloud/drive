// SPDX-License-Identifier: Apache-2.0
// Puts several downloaded files into one ZIP file, inside the browser. The content
// is stored as it is: photos and videos do not get smaller, and it saves time.
import {createBreather} from "./transfer.mjs";
const utf8=new TextEncoder(),LIMIT=0xffffffff;
const TABLES=(()=>{
  const all=[new Uint32Array(256)];
  for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;all[0][n]=c;}
  for(let t=1;t<4;t++){all.push(new Uint32Array(256));for(let n=0;n<256;n++){const c=all[t-1][n];all[t][n]=(c>>>8)^all[0][c&255];}}
  return all;
})();
// The CRC-32 which every ZIP program checks when it unpacks.
export function createCrc(){
  const [a,b,c,d]=TABLES;let crc=0xffffffff;
  return {
    update(bytes){
      let i=0;const end=bytes.length-3;
      for(;i<end;i+=4){crc^=bytes[i]|bytes[i+1]<<8|bytes[i+2]<<16|bytes[i+3]<<24;crc=d[crc&255]^c[crc>>>8&255]^b[crc>>>16&255]^a[crc>>>24];}
      for(;i<bytes.length;i++)crc=(crc>>>8)^a[(crc^bytes[i])&255];
    },
    value:()=>(crc^0xffffffff)>>>0,
  };
}
// Names which every system can unpack. A path can never leave its folder.
const RESERVED=/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
export function cleanName(name){
  let clean=name.normalize("NFC").replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,"_");
  if([...clean].length>180){
    const ending=/\.[A-Za-z0-9]{1,10}$/.exec(clean)?.[0]??"";
    clean=[...clean].slice(0,180-ending.length).join("")+ending;
  }
  clean=clean.replace(/[. ]+$/,"");
  return !clean?"file":RESERVED.test(clean)?"_"+clean:clean;
}
// Gives every entry of a plan its path. Names that meet, also only by upper and
// lower case, get a number. "parent" is the position of the folder in the plan.
export function namePaths(plan){
  const used=new Map(),paths=[];
  for(const entry of plan){
    const inside=entry.parent===null?"":paths[entry.parent]+"/";
    if(!used.has(inside))used.set(inside,new Set());
    const names=used.get(inside),clean=cleanName(entry.name),dot=entry.folder?-1:clean.lastIndexOf(".");
    const stem=dot>0?clean.slice(0,dot):clean,ending=dot>0?clean.slice(dot):"";
    let name=clean;
    for(let n=2;names.has(name.toLowerCase());n++)name=stem+" ("+n+")"+ending;
    names.add(name.toLowerCase());paths.push(inside+name);
  }
  return paths;
}
function dosTime(ms){
  const d=new Date(ms),year=d.getFullYear();
  if(!(year>=1980&&year<=2107))return [0,33];
  return [d.getHours()<<11|d.getMinutes()<<5|d.getSeconds()>>1,(year-1980)<<9|(d.getMonth()+1)<<5|d.getDate()];
}
export function createZip(){
  const parts=[],central=[];let offset=0,entries=0,directory=0;
  function add(path,blob,crc,modified,folder){
    const name=utf8.encode(folder?path+"/":path),[time,date]=dosTime(modified??Date.now());
    if(name.length>65535||entries>=65534||offset+blob.size+name.length+30>=LIMIT)throw RangeError("ZIP limit");
    const head=new DataView(new ArrayBuffer(30)),entry=new DataView(new ArrayBuffer(46));
    // Bit 11: the name is UTF-8. Method 0: stored.
    const shared=(view,at)=>{
      view.setUint16(at,20,true);view.setUint16(at+2,0x0800,true);view.setUint16(at+4,0,true);view.setUint16(at+6,time,true);view.setUint16(at+8,date,true);
      view.setUint32(at+10,crc,true);view.setUint32(at+14,blob.size,true);view.setUint32(at+18,blob.size,true);view.setUint16(at+22,name.length,true);
    };
    head.setUint32(0,0x04034b50,true);shared(head,4);
    entry.setUint32(0,0x02014b50,true);entry.setUint16(4,20,true);shared(entry,6);
    entry.setUint32(38,folder?0x10:0,true);entry.setUint32(42,offset,true);
    parts.push(head.buffer,name,blob);central.push(entry.buffer,name);
    offset+=30+name.length+blob.size;directory+=46+name.length;entries++;
  }
  return {
    file:(path,blob,crc,modified)=>add(path,blob,crc,modified,false),
    folder:(path,modified)=>add(path,new Blob([]),0,modified,true),
    finish(){
      if(offset+directory>=LIMIT)throw RangeError("ZIP limit");
      const end=new DataView(new ArrayBuffer(22));
      end.setUint32(0,0x06054b50,true);end.setUint16(8,entries,true);end.setUint16(10,entries,true);end.setUint32(12,directory,true);end.setUint32(16,offset,true);
      return new Blob([...parts,...central,end.buffer],{type:"application/zip"});
    },
  };
}
const RETRY_WAITS=[1000,3000,8000];
// download(entry,onProgress) returns a checked Blob. One file that cannot be read
// ends it: an archive which silently lacks something is worse than none.
export async function buildBundle(plan,{download,signal,wait,onProgress=()=>{}}){
  const paths=namePaths(plan),zip=createZip(),files=plan.filter(e=>!e.folder),total=files.reduce((n,e)=>n+e.size,0),breathe=createBreather();
  let done=0,count=0;
  const stop=()=>{if(signal?.aborted)throw Object.assign(Error("Download cancelled."),{code:"cancelled"});};
  for(const [i,entry] of plan.entries()){
    stop();
    if(entry.folder){zip.folder(paths[i],entry.modified);continue;}
    const tell=(received=0,waiting=false)=>onProgress(Object.freeze({file:count+1,files:files.length,name:entry.name,received:done+received,total,waiting}));
    tell();
    let blob;
    for(let tries=0;;tries++){
      try{blob=await download(entry,p=>tell(p.received,p.waiting===true));break;}
      catch(error){
        stop();
        if(error.code==="session")throw error;
        if(error.code==="network"&&tries<RETRY_WAITS.length){tell(0,true);await wait(RETRY_WAITS[tries]);continue;}
        throw Object.assign(Error("“"+entry.name+"” could not be downloaded, so nothing was saved. "+error.message),{code:error.code});
      }
    }
    const crc=createCrc(),reader=blob.stream().getReader();
    for(;;){const {done:end,value}=await reader.read();if(end)break;crc.update(value);stop();await breathe();}
    zip.file(paths[i],blob,crc.value(),entry.modified);
    done+=entry.size;count++;
  }
  return zip.finish();
}
