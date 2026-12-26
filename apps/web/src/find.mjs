// SPDX-License-Identifier: Apache-2.0
// What the search window asks the server, and how it orders and marks the answer. The
// server searches the names of everything this person may open. It does not look inside
// files.
import {nameKey} from "./workspace.mjs";
export const TYPES=Object.freeze({any:"Any type",folders:"Folders",documents:"Documents",images:"Images",media:"Audio and video",archives:"Archives"});
export const DATES=Object.freeze({any:"Any date",today:"Today",week:"Last 7 days",month:"Last 30 days",year:"This year"});
const KINDS={folders:["folder"],documents:["document","pdf","spreadsheet","presentation"],images:["image"],media:["audio","video"],archives:["archive"]};
export const MAX_FOUND=100,MAX_TEXT=200;
const MAX_WORDS=12;

// Words, "exact words" and -words to leave out. A quote that is still open counts already.
export function parseWords(text){
  const found=[];
  for(const m of text.normalize("NFC").slice(0,MAX_TEXT).matchAll(/(-?)(?:["“”„]([^"“”„]*)(?:["“”]|$)|([^\s"“”„]+))/gu)){
    const exact=m[2]!==undefined,word=(exact?m[2]:m[3]).replace(/[\\*?\x00-\x1f\x7f]/g," ").replace(/\s+/g," ").trim();
    if(word&&word!=="-")found.push(Object.freeze({word,exact,not:m[1]==="-"}));
  }
  return found.slice(0,MAX_WORDS);
}
export function sinceDate(date,now=new Date()){
  const day=n=>new Date(now.getFullYear(),now.getMonth(),now.getDate()-n);
  return date==="today"?day(0):date==="week"?day(6):date==="month"?day(29):date==="year"?new Date(now.getFullYear(),0,1):null;
}
// The question in the language of the server, or null while there is nothing to ask.
// Only words of this list get in, and everything typed is quoted.
export function buildQuery({text="",type="any",date="any",folder=null},now){
  const words=parseWords(text),parts=words.filter(w=>!w.not).map(w=>w.exact?'name:"'+w.word+'"':w.word.split(" ").map(p=>'name:"*'+p+'*"').join(" AND ")),since=sinceDate(date,now);
  if(Object.hasOwn(KINDS,type))parts.push("("+KINDS[type].map(k=>"mediatype:"+k).join(" OR ")+")");
  if(since)parts.push("mtime>="+since.toISOString().slice(0,19)+"Z");
  // One letter would find nearly everything.
  if(!parts.length||(parts.length===words.filter(w=>!w.not).length&&words.filter(w=>!w.not).every(w=>[...w.word].length<2)))return null;
  for(const w of words)if(w.not)parts.push("NOT name:"+(w.exact?'"'+w.word+'"':'"*'+w.word+'*"'));
  if(folder!==null){
    if(!/^[A-Za-z0-9_$!.@+-]{1,512}$/.test(folder))return null;
    parts.push('scope:"'+folder+'"');
  }
  return parts.join(" AND ");
}
// Names that begin with the first word come first, then those in which a word begins with
// it. Among equals the newest is first.
export function orderFound(records,text){
  const first=parseWords(text).find(w=>!w.not),term=first?nameKey(first.word):"";
  const rank=r=>{if(!term)return 0;const name=nameKey(r.name),at=name.indexOf(term);return at===0?0:at>0&&!/[\p{L}\p{N}]/u.test(name[at-1])?1:2;};
  return [...records].map(r=>({r,n:rank(r)})).sort((a,b)=>a.n-b.n||(b.r.modified??0)-(a.r.modified??0)).map(({r})=>r);
}
// The parts of a name. What was looked for is marked.
export function markWords(name,text){
  const terms=parseWords(text).filter(w=>!w.not).flatMap(w=>w.exact?[w.word]:w.word.split(" ")).map(w=>w.replace(/[\\^$.*+?()[\]{}|/]/g,"\\$&")).sort((a,b)=>b.length-a.length);
  if(!terms.length)return [{text:name}];
  const parts=[];let from=0;
  for(const hit of name.matchAll(new RegExp(terms.join("|"),"giu"))){
    if(hit.index>from)parts.push({text:name.slice(from,hit.index)});
    parts.push({text:hit[0],mark:true});from=hit.index+hit[0].length;
  }
  if(from<name.length||!parts.length)parts.push({text:name.slice(from)});
  return parts;
}

// Searches that somebody chose to keep. They stay in this browser, under the start of a
// fingerprint of the account. Without an account they last as long as the page.
const MAX_KEPT=20,same=(a,b)=>a.text===b.text&&a.type===b.type&&a.date===b.date;
const valid=k=>k&&typeof k==="object"&&typeof k.text==="string"&&k.text.length<=MAX_TEXT&&Object.hasOwn(TYPES,k.type)&&Object.hasOwn(DATES,k.date);
export function createKept(store){
  let owner=null,list=[];
  const name=()=>"drive-searches-"+owner,write=()=>{if(owner)try{list.length?store()?.setItem(name(),JSON.stringify(list)):store()?.removeItem(name());}catch{}};
  return Object.freeze({
    open(next){
      owner=/^[0-9a-f]{12}$/.test(next??"")?next:null;list=[];
      if(owner)try{const read=JSON.parse(store()?.getItem(name())??"[]");if(Array.isArray(read))list=read.filter(valid).slice(0,MAX_KEPT).map(({text,type,date})=>Object.freeze({text,type,date}));}catch{}
    },
    close(){owner=null;list=[];},
    all:()=>[...list],
    has:search=>list.some(k=>same(k,search)),
    // True if it is kept afterwards. The newest is first, and the oldest makes room.
    toggle({text,type,date}){
      const search=Object.freeze({text:text.trim(),type,date});if(!valid(search))return false;
      const had=list.some(k=>same(k,search));list=list.filter(k=>!same(k,search));if(!had)list=[search,...list].slice(0,MAX_KEPT);
      write();return !had;
    },
  });
}
export const keptText=({text,type,date})=>[text,type==="any"?"":TYPES[type],date==="any"?"":DATES[date]].filter(Boolean).join(" · ");
