// SPDX-License-Identifier: Apache-2.0
// The look of a folder: a color and a sign. It is kept with the folder on the server, so
// everybody who can open the folder sees it. The folders pinned to the dashboard are kept
// with the own space, which only its person can change.
import {readUsage} from "./analytics.mjs";
export const COLORS=Object.freeze(["teal","blue","violet","pink","red","orange","gold","green","slate"]);
export const PLAIN="teal";
const S={
  home:["House",'<path d="M4 11.500 12 4.500l8 7M6 10v9.500h12V10M10 19.500V14h4v5.500"/>'],
  heart:["Heart",'<path d="M12 20S4 15 4 9.300A4.300 4.300 0 0 1 12 7a4.300 4.300 0 0 1 8 2.300C20 15 12 20 12 20z"/>'],
  school:["School",'<path d="M2.500 9.500 12 5l9.500 4.500L12 14zM6.500 11.500V16c3 2.500 8 2.500 11 0v-4.500"/>'],
  plane:["Travel",'<path d="M20.500 3.500 3.500 10.500l6.500 3 3 6.500zM10 13.500l4-4"/>'],
  car:["Car",'<path d="M4 16v-4l2-5.500h12L20 12v4zM4 12h16M7 16v2.500M17 16v2.500"/>'],
  food:["Food",'<path d="M7 3.500V20M4.500 3.500v5a2.500 2.500 0 0 0 5 0v-5M17 20v-7M17 13c-3 0-3-9 0-9.500z"/>'],
  leaf:["Leaf",'<path d="M5 19c0-9 5-14 15-14 0 10-5 14-12 14M5 19c2-5 5-8 9-9.500"/>'],
  camera:["Camera",'<path d="M3.500 8h4L9 5.500h6L16.500 8h4v11h-17z"/><circle cx="12" cy="13" r="3.400"/>'],
  music:["Music",'<path d="M9 17.500V6l10-2v11.500"/><circle cx="6.500" cy="17.500" r="2.500"/><circle cx="16.500" cy="15.500" r="2.500"/>'],
  film:["Film",'<rect x="3.500" y="5" width="17" height="14" rx="2"/><path d="M8 5v14M16 5v14M3.500 12h17"/>'],
  book:["Book",'<path d="M12 6.500C10 5 7 4.500 4 5v13.500c3-.5 6 0 8 1.500 2-1.500 5-2 8-1.500V5c-3-.5-6 0-8 1.500zM12 6.500V20"/>'],
  work:["Work",'<rect x="3.500" y="8" width="17" height="11.500" rx="2"/><path d="M9 8V5h6v3M3.500 13h17"/>'],
  money:["Money",'<rect x="3.500" y="6" width="17" height="13" rx="2.500"/><path d="M20.500 10.500H16a2 2 0 0 0 0 4h4.500"/>'],
  health:["Health",'<path d="M9.500 4h5v5.500H20v5h-5.500V20h-5v-5.500H4v-5h5.500z"/>'],
  gift:["Gift",'<path d="M4 9.500h16V13H4zM5.500 13v7h13v-7M12 9.500V20M12 9.500C9 9.500 7 8 7.500 6S11 5 12 9.500c1-4.500 4-5.500 4.500-3.500S15 9.500 12 9.500z"/>'],
  paw:["Pets",'<circle cx="6" cy="11" r="1.800"/><circle cx="10" cy="6.500" r="1.800"/><circle cx="14.500" cy="6.500" r="1.800"/><circle cx="18.500" cy="11" r="1.800"/><path d="M12.200 11.500c-3 0-5 4-4.600 6s2.600 1.500 4.600 1.500 4.300.5 4.700-1.500-1.700-6-4.700-6z"/>'],
  tool:["Tools",'<path d="M14.500 6.500a4 4 0 0 1 5-2.500l-2.500 2.700.8 2.200 2.200.6L22 7a4.300 4.300 0 0 1-6 5L7.500 20.500l-4-4L12 8"/>'],
  flag:["Flag",'<path d="M5.500 21V4M5.500 5c5-2.500 8 2.500 13.500 0v9c-5.500 2.500-8.500-2.500-13.500 0"/>'],
  star:["Star",'<path d="m12 3 2.700 5.700 6.300.8-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.8z"/>'],
  lock:["Lock",'<rect x="5" y="10.500" width="14" height="10" rx="2.500"/><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500"/>'],
  code:["Code",'<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.500 5l-3 14"/>'],
  box:["Box",'<path d="M4 8l8-4 8 4v8.500l-8 4-8-4zM4 8l8 4 8-4M12 12v8.500"/>'],
  sun:["Sun",'<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600 7 7M17 17l1.400 1.400M18.400 5.600 17 7M7 17l-1.400 1.400"/>'],
};
export const SIGNS=Object.freeze(Object.keys(S)),signName=sign=>S[sign]?.[0]??"No sign";
export const signPath=sign=>Object.hasOwn(S,sign)?S[sign][1]:"";
const look=(color,sign)=>Object.freeze({color,sign});
export const NO_LOOK=look("","");
// "green home", "green" or "- home". Anything else counts as no look.
export function readLook(text){
  const [color,sign="",...rest]=String(text??"").split(" ");
  if(rest.length||!(color==="-"||COLORS.includes(color))||!(sign===""||Object.hasOwn(S,sign)))return NO_LOOK;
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
