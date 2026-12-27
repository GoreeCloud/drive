// SPDX-License-Identifier: Apache-2.0
// How the own files use the space. The server counts them; what a month held is noted when
// Drive is opened, because nobody knows it afterwards.
import {fileType} from "./kinds.mjs";
const KINDS={video:"Videos",image:"Pictures",audio:"Sound",pdf:"PDF files",document:"Documents",mark:"Documents",sheet:"Spreadsheets",slides:"Presentations",archive:"Archives",code:"Code"};
const fail=()=>{throw Object.assign(Error("The answer of the server could not be read."),{code:"invalid"});};
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v),whole=v=>Number.isSafeInteger(v)&&v>=0?v:fail();
const plain=v=>typeof v==="string"?v.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu,"\ufffd").slice(0,1024):fail();
const ID=/^[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+![A-Za-z0-9_-]+$/;
const list=(v,most,read)=>Array.isArray(v)&&v.length<=most?v.map(read):fail();
const item=v=>{if(!object(v)||!ID.test(v.id??""))fail();const modified=Date.parse(v.modified??"");return Object.freeze({id:v.id,name:plain(v.name),path:Object.freeze(plain(v.path).split("/").filter(Boolean)),size:whole(v.size),...(Number.isSafeInteger(modified)?{modified}:{})});};
// Null: the server is still counting.
export function readAnalytics(v){
  if(!object(v))fail();if(v.state==="counting")return null;if(v.state!=="done")fail();
  const at=Date.parse(v.at);if(!Number.isSafeInteger(at))fail();
  return Object.freeze({at,files:whole(v.files),folders:whole(v.folders),bytes:whole(v.bytes),incomplete:v.incomplete===true,repeated:whole(v.repeated),spare:whole(v.spare),
    ends:list(v.ends,1000,e=>object(e)?{end:plain(e.end),files:whole(e.files),bytes:whole(e.bytes)}:fail()),largest:list(v.largest,200,item),
    groups:list(v.groups,500,g=>object(g)?Object.freeze({size:whole(g.size),copies:whole(g.copies),items:list(g.items,100,item)}):fail())});
}
// The kinds of files, the largest first. What takes least is told together.
export function byKind(ends,most=8){
  const sums=new Map();
  for(const {end,files,bytes} of ends){
    const type=end?fileType({kind:"file",name:"x."+end}):"file",name=KINDS[type]??"Other files",sum=sums.get(name)??{name,type:KINDS[type]?type==="mark"?"document":type:"file",files:0,bytes:0};
    sum.files+=files;sum.bytes+=bytes;sums.set(name,sum);
  }
  const all=[...sums.values()].filter(s=>s.bytes).sort((a,b)=>b.bytes-a.bytes||a.name.localeCompare(b.name));if(all.length<=most)return all;
  const other=all.find(s=>s.name==="Other files")??{name:"Other files",type:"file",files:0,bytes:0},named=all.filter(s=>s!==other),rest=named.splice(most-1);
  for(const s of rest){other.files+=s.files;other.bytes+=s.bytes;}
  return [...named,other].sort((a,b)=>b.bytes-a.bytes);
}

// "2026-12:38000000000 2027-01:...", the space used in each month, at most three years.
const MONTHS=36;
export const monthOf=(date=new Date())=>date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0");
export function readUsage(text){
  const found=new Map();
  for(const part of String(text??"").split(" ")){const m=/^(\d{4}-(?:0[1-9]|1[0-2])):(\d{1,15})$/.exec(part);if(m)found.set(m[1],Number(m[2]));}
  return new Map([...found].sort(([a],[b])=>a<b?-1:1).slice(-MONTHS));
}
export const writeUsage=usage=>[...usage].sort(([a],[b])=>a<b?-1:1).slice(-MONTHS).map(([m,b])=>m+":"+b).join(" ");
// The notes with this month's, or null where that would tell nothing new.
export function noteUsage(usage,used,month=monthOf()){
  if(!Number.isSafeInteger(used)||used<0||used>=1e15)return null;const now=usage.get(month);
  if(now!==undefined&&Math.abs(now-used)<=Math.max(1e6,now/100))return null;
  return new Map([...usage,[month,used]]);
}
// The last twelve months, those without a note as null.
export function lastYear(usage,now=new Date()){
  return Array.from({length:12},(_,i)=>{const d=new Date(now.getFullYear(),now.getMonth()-11+i,1);return {month:d,bytes:usage.get(monthOf(d))??null};});
}
// A round number at or above the largest, for the scale.
export function scaleTop(bytes){
  if(!bytes)return 1;const unit=1000**Math.floor(Math.log10(bytes)/3),n=bytes/unit;
  return unit*[1,2,4,6,10,20,40,60,100,200,400,600,1000].find(s=>s>=n);
}
