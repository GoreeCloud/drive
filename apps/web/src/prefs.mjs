// SPDX-License-Identifier: Apache-2.0
// What the settings decide without a page: the choices and where they are kept, the
// name for a second file, and the text of a report.
import {ORDERS,GROUPS} from "./organize.mjs";
export const SAME=Object.freeze({version:"Add as a new version",both:"Keep both files",skip:"Leave the file out"});
const CHOICES={space:["roomy","compact"],sort:Object.keys(ORDERS),turn:[false,true],group:Object.keys(GROUPS),folders:[true,false],ends:[true,false],ask:[false,true],same:Object.keys(SAME)};
// How an order was called before it had two directions.
const BEFORE={newest:["changed",false],oldest:["changed",true],reverse:["name",true],smallest:["size",true]};
const KEY="drive-settings",usual=name=>["sort","same"].includes(name)?{sort:"name",same:"version"}[name]:CHOICES[name][0];
// Kept in this browser, and only what differs from the usual. A value that is not
// one of the choices counts as not chosen.
export function createPrefs(store){
  let page={};
  try{const kept=JSON.parse(store()?.getItem(KEY)??"{}");if(Object.hasOwn(BEFORE,kept?.sort??""))[kept.sort,kept.turn]=BEFORE[kept.sort];for(const [name,values] of Object.entries(CHOICES))if(Object.hasOwn(kept??{},name)&&values.includes(kept[name]))page[name]=kept[name];}catch{}
  return Object.freeze({
    get(name){if(!Object.hasOwn(CHOICES,name))throw Error("unknown setting");return Object.hasOwn(page,name)?page[name]:usual(name);},
    set(name,value){
      if(!Object.hasOwn(CHOICES,name)||!CHOICES[name].includes(value))throw Error("unknown choice");
      if(value===usual(name))delete page[name];else page[name]=value;
      try{Object.keys(page).length?store()?.setItem(KEY,JSON.stringify(page)):store()?.removeItem(KEY);}catch{}
    },
  });
}

// "Plan.pdf" becomes "Plan (2).pdf", or the next number that is free. taken: a test for a name.
export function freeName(name,taken){
  const dot=name.lastIndexOf("."),stem=dot>0?name.slice(0,dot):name,end=dot>0?name.slice(dot):"";
  for(let n=2;n<1000;n++){const next=stem+" ("+n+")"+end;if(!taken(next))return next;}
  return null;
}

export const LIMITS=Object.freeze({what:200,before:2000});
// build: {revision,built}. agent: how the browser calls itself, or null to leave both out.
export function reportText({what,before,build,agent,now=new Date()}){
  const part=(title,text)=>"\n\n"+title+"\n"+(text.trim()||"(nothing written)");
  return "GoreeCloud Drive: report of a problem\nWritten "+now.toISOString().slice(0,16).replace("T"," ")+" UTC"+part("What went wrong",what.slice(0,LIMITS.what))+part("What I did before that",before.slice(0,LIMITS.before))+
    (agent===null?"":part("Versions","Drive on the web, revision "+build.revision+(build.built?", built "+build.built:"")+"\nBrowser: "+agent))+"\n";
}
export const shortRevision=revision=>/^[0-9a-f]{40}$/.test(revision)?revision.slice(0,8):null;
// The answer of the server about the newest page, or null if it is not one.
export function readBuild(value){
  const {revision,built}=value&&typeof value==="object"?value:{};
  if(revision!=="unknown"&&!/^[0-9a-f]{40}$/.test(revision??""))return null;
  return Object.freeze({revision,built:typeof built==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(built)?built:null});
}

// words: {title,text,more}. All words have to be there, anywhere.
export function matches(entry,query){
  const text=[entry.title,entry.text,entry.more].filter(Boolean).join(" ").normalize("NFC").toLowerCase();
  return query.normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean).every(word=>text.includes(word));
}
