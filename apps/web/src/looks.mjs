// SPDX-License-Identifier: Apache-2.0
// The look of a folder: a color and a sign. It is kept with the folder on the server, so
// everybody who can open the folder sees it. The folders pinned to the dashboard are kept
// with the own space, which only its person can change.
import {readUsage} from "./analytics.mjs";
import {SIGN_GROUPS} from "./signs.mjs";
export const COLORS=Object.freeze(["teal","cyan","sky","blue","indigo","violet","purple","magenta","pink","rose","red","coral","orange","amber","gold","lime","green","emerald","brown","slate"]);
export const PLAIN="teal";
const S=new Map(SIGN_GROUPS.flatMap(([,signs])=>signs).map(([id,label,,path])=>[id,{label,path}]));
// A word never changes its meaning on the server, and none is taken away.
export const SIGNS=Object.freeze([...S.keys()]),signName=sign=>S.get(sign)?.label??"No icon";
export const signPath=sign=>S.has(sign)?'<path d="'+S.get(sign).path+'"/>':"";
// The signs that fit what somebody types, in their groups. Every typed word counts.
export function findSigns(text){
  const wanted=text.toLowerCase().split(" ").filter(Boolean);
  return SIGN_GROUPS.map(([group,signs])=>[group,signs.filter(([,label,words])=>{const all=(group+" "+label+" "+words).toLowerCase().split(/[ -]/);return wanted.every(w=>all.some(a=>a.startsWith(w)));}).map(([id])=>id)]).filter(([,signs])=>signs.length);
}
// Folders with a usual name get a sign by themselves, until somebody chooses one.
const USUAL=new Map(Object.entries({documents:"file",pictures:"image",photos:"image",music:"music",videos:"film",scans:"scan",archive:"archive"}));
export const usualSign=name=>USUAL.get(String(name??"").trim().toLowerCase())??"";
const look=(color,sign)=>Object.freeze({color,sign});
export const NO_LOOK=look("","");
// "green home", "green" or "- home". Anything else counts as no look.
export function readLook(text){
  const [color,sign="",...rest]=String(text??"").split(" ");
  if(rest.length||!(color==="-"||COLORS.includes(color))||!(sign===""||S.has(sign)))return NO_LOOK;
  return look(color==="-"?"":color,sign);
}
export function writeLook({color="",sign=""}){
  const text=[color||"-",sign].filter(Boolean).join(" ");
  if(readLook(text).color!==color||readLook(text).sign!==sign)throw Error("unknown look");
  return text==="-"?"":text;
}
export const sameLook=(a,b)=>a.color===b.color&&a.sign===b.sign;

// On the server they are properties of the folder.
const SPACE="http://goreecloud.com/ns/drive",HEAD='<?xml version="1.0" encoding="utf-8"?>';
export const LOOK_QUERY=HEAD+'<d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:g="'+SPACE+'"><d:prop><oc:fileid/><g:look/></d:prop></d:propfind>';
export const PIN_QUERY=HEAD+'<d:propfind xmlns:d="DAV:" xmlns:g="'+SPACE+'"><d:prop><g:pins/></d:prop></d:propfind>';
export const USAGE_QUERY=PIN_QUERY.replace("<g:pins/>","<g:usage/>");
// value: only letters, digits and signs that need no escape.
export function changeBody(name,value){
  if(!["look","pins","usage"].includes(name)||!/^[A-Za-z0-9 $!_:-]*$/.test(value))throw Error("unknown property");
  const prop="<d:prop><g:"+name+(value?">"+value+"</g:"+name+">":"/>")+"</d:prop>";
  return HEAD+'<d:propertyupdate xmlns:d="DAV:" xmlns:g="'+SPACE+'">'+(value?"<d:set>"+prop+"</d:set>":"<d:remove>"+prop+"</d:remove>")+"</d:propertyupdate>";
}
const valueOf=(part,name)=>new RegExp("<(?:\\w+:)?"+name+"(?: [^<>]*)?>([^<]{0,4000})</").exec(part)?.[1]??"";
export function parseLooks(text){
  const found=new Map();
  for(const [,part] of text.matchAll(/<d:response>([\s\S]*?)<\/d:response>/g)){
    const id=/<oc:fileid>([^<]*)<\/oc:fileid>/.exec(part)?.[1],seen=readLook(valueOf(part,"look"));
    if(id)found.set(id,seen);
  }
  return found;
}
export const MAX_PINS=24;
const UUIDS=/^[A-Za-z0-9$_-]+![A-Za-z0-9_-]+$/;
export const parsePins=text=>[...new Set(valueOf(text,"pins").split(" ").filter(id=>UUIDS.test(id)))].slice(0,MAX_PINS);
export const parseUsage=text=>readUsage(valueOf(text,"usage"));
export const writePins=ids=>[...new Set(ids)].slice(0,MAX_PINS).join(" ");

// Which looks this page knows, by the item. A folder without one is known as well.
export const lookOf=(looks,record)=>record?.kind==="folder"?looks.get(record.id)??NO_LOOK:NO_LOOK;
// The same as it is drawn: with the sign of a usual name.
export const shownLook=(looks,record)=>{const l=lookOf(looks,record);return l.sign||record?.kind!=="folder"?l:look(l.color,usualSign(record.name));};
