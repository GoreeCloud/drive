// SPDX-License-Identifier: Apache-2.0
// Earlier versions of a file. The server keeps the content that an upload or a
// restore replaces. Nothing here can delete one.
export class VersionsError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
const fail=(code,message)=>{throw new VersionsError(code,message);};
const enc=encodeURIComponent,DAV="DAV:";
const QUERY='<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>';
const MAX_LIST=4*1024*1024,MAX_VERSIONS=5000,READS=3;
export const VERSION_TAG=/^"[A-Za-z0-9:._-]{1,128}"$/;

// The browser parses the listing without fetching or running anything from it.
export function parseVersions(text){
  const document=new DOMParser().parseFromString(text,"application/xml");
  if(document.doctype||document.getElementsByTagName("parsererror").length||
     document.documentElement.namespaceURI!==DAV||document.documentElement.localName!=="multistatus")throw Error();
  return [...document.documentElement.children].map(response=>{
    const found=[...response.getElementsByTagNameNS(DAV,"propstat")].find(p=>/ 200 /.test(p.getElementsByTagNameNS(DAV,"status")[0]?.textContent+" "));
    const value=name=>found?.getElementsByTagNameNS(DAV,name)[0]?.textContent??null;
    return {href:response.getElementsByTagNameNS(DAV,"href")[0]?.textContent??"",etag:value("getetag"),size:value("getcontentlength")};
  });
}
// Admit only versions of this very file. The key holds the time at which the content
// was saved, so it is also the date that is shown.
export function versionEntries(id,raw){
  if(!Array.isArray(raw)||raw.length>MAX_VERSIONS+1)fail("incomplete","This file has more versions than can be shown.");
  const base="/dav/meta/"+id+"/",start=base+"v/",own=id.slice(id.indexOf("!")+1)+".REV.",seen=new Set(),entries=[];
  for(const item of raw){
    let path;try{path=decodeURIComponent(item.href);}catch{fail("invalid","Invalid list of versions.");}
    if(path===base)continue;
    const key=path.startsWith(start+own)?path.slice(start.length):"";
    const time=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z(?:\.\d{1,6})?$/.exec(key.slice(own.length));
    const saved=time?Date.parse(time[1]+"."+(time[2]??"").slice(0,3).padEnd(3,"0")+"Z"):NaN,size=/^[0-9]{1,16}$/.test(item.size??"")?Number(item.size):NaN;
    if(!Number.isSafeInteger(saved)||!Number.isSafeInteger(size)||seen.has(key)||!VERSION_TAG.test(item.etag??""))fail("invalid","Invalid list of versions.");
    seen.add(key);entries.push(Object.freeze({key,saved,size,version:item.etag,order:time[1]+(time[2]??"").padEnd(9,"0")}));
  }
  return entries.sort((a,b)=>a.order<b.order?1:a.order>b.order?-1:a.key<b.key?1:-1);
}
// The version gets its own name, so it does not look like the present file.
export function versionName(name,saved){
  const d=new Date(saved),two=n=>String(n).padStart(2,"0"),dot=name.lastIndexOf(".");
  const when=" ("+d.getFullYear()+"-"+two(d.getMonth()+1)+"-"+two(d.getDate())+" "+two(d.getHours())+"."+two(d.getMinutes())+")";
  return dot>0?name.slice(0,dot)+when+name.slice(dot):name+when;
}
// Another kind of content under the old name would not open any more.
export function sameKind(name,other){
  const end=n=>{const dot=n.lastIndexOf(".");return dot>0?n.slice(dot+1).toLowerCase():"";};
  const one=x=>x==="jpeg"?"jpg":x==="tiff"?"tif":x==="htm"?"html":x;
  return one(end(name))===one(end(other));
}
// After how many days the server deletes an earlier version. Null if this is not known
// or it keeps all of them.
export const versionDays=fetcher=>keptDays("versionDays",fetcher);
// The same for what is in the trash.
export const trashDays=fetcher=>keptDays("trashDays",fetcher);
async function keptDays(name,fetcher=globalThis.fetch){
  try{
    const r=await fetcher("/settings.json",{credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(10000)});
    if(r.status!==200){await r.body?.cancel();return null;}
    const text=await r.text(),days=text.length<=1024?JSON.parse(text)?.[name]:null;
    return Number.isSafeInteger(days)&&days>0&&days<=9999?days:null;
  }catch{return null;}
}
export const versionPath=(id,key)=>"/dav/meta/"+enc(id)+"/v/"+enc(key);
export function createVersions({request,parse=parseVersions,readDelay=1000}){
  const drop=async r=>{try{await r.body?.cancel();}catch{}};
  async function list(id,signal){
    const r=await request("/dav/meta/"+enc(id)+"/v",{method:"PROPFIND",signal,auth:true,body:QUERY,headers:{Depth:"1","Content-Type":"application/xml"}});
    if(r.status!==207||Number(r.headers.get("content-length")??0)>MAX_LIST){
      await drop(r);
      fail([403,404].includes(r.status)?"denied":"network",r.status===403?"Only the owner can see earlier versions.":r.status===404?"This file is no longer there.":"The versions could not be read.");
    }
    let text;try{text=await r.text();}catch{fail("network","The versions could not be read.");}
    let raw;try{raw=parse(text);}catch{fail("invalid","Invalid list of versions.");}
    return versionEntries(id,raw);
  }
  return Object.freeze({
    list,
    // Sent once. The list afterwards and the size of the file tell what happened.
    async restore(id,entry,signal){
      let answered=true;
      try{
        const r=await request(versionPath(id,entry.key),{method:"COPY",signal,auth:true,headers:{}});await drop(r);
        if(r.status===403)fail("denied","You are not allowed to restore this version.");
        if(r.status===404)fail("denied","This version or the file is no longer there.");
        if(r.status===423)fail("locked","This file is locked by another program. Try again later.");
        if(r.status===425||r.status===409)fail("locked","This file is still being processed. Try again shortly.");
        if(r.status===507)fail("denied","There is not enough space left.");
        answered=r.status===204;
      }catch(error){if(error.code!=="network")throw error;answered=false;}
      for(let n=1;;n++){
        try{
          const left=await list(id,signal);
          if(!left.some(e=>e.key===entry.key)){
            const now=await request("/dav/spaces/"+enc(id),{method:"HEAD",signal,auth:true,headers:{}});await drop(now);
            if(now.status===200&&Number(now.headers.get("content-length"))===entry.size)return left;
          }else if(!answered&&n===READS)fail("refused","The version was not restored. Try again.");
        }catch(error){if(["session","refused"].includes(error.code))throw error;}
        if(n===READS)fail("uncertain","The result could not be confirmed. Close this and look at the file.");
        await new Promise(resolve=>setTimeout(resolve,readDelay));
      }
    },
  });
}
