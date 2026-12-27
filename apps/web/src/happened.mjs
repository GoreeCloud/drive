// SPDX-License-Identifier: Apache-2.0
// What happened in Drive, as the server recorded it: who did what, with which item, when.
export const MAX_HAPPENED=60;
const DONE=new Map(Object.entries({
  "{user} added {resource} to {folder}":"added","{user} updated {resource} in {folder}":"changed","{user} deleted {resource} from {folder}":"deleted","{user} moved {resource} to {folder}":"moved","{user} renamed {oldResource} to {resource}":"renamed",
  "{user} shared {resource} with {sharee}":"shared","{user} removed {sharee} from {resource}":"ended","{user} updated {field} for the {resource}":"rights",
}));
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v),plain=["added","changed","deleted","moved"];
const text=v=>typeof v==="string"?v.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu,"").trim().slice(0,255):"";
// What is not known here, or is not complete, is left out.
export function readHappened(body){
  const list=object(body)?body.value??[]:null;if(!Array.isArray(list)||list.length>5000)throw Object.assign(Error("What happened could not be read."),{code:"invalid"});
  return Object.freeze(list.flatMap(a=>{
    const v=a?.template?.variables,what=DONE.get(a?.template?.message),at=Date.parse(a?.times?.recordedTime);
    if(!object(v)||!what||!Number.isSafeInteger(at)||!text(v.user?.displayName)||!text(v.resource?.name))return [];
    return [Object.freeze({what,at,who:Object.freeze({id:text(v.user.id),name:text(v.user.displayName)}),item:Object.freeze({id:text(v.resource.id)||null,name:text(v.resource.name)}),folder:text(v.folder?.name),before:text(v.oldResource?.name),other:text(v.sharee?.displayName)})];
  }));
}
// The same person doing the same with several items in one folder within an hour is one line.
// me: the own identity. top: how the server calls the top of the own files.
const TOGETHER=60*60*1000;
export function tellHappened(list,me=null,top=""){
  const lines=[];
  for(const e of list){
    const last=lines.at(-1);
    if(last&&plain.includes(e.what)&&last.what===e.what&&last.who.id===e.who.id&&last.folder===e.folder&&last.from-e.at<=TOGETHER){if(!last.names.has(e.item.name)){last.names.add(e.item.name);last.item=null;}last.from=e.at;}
    else lines.push({...e,from:e.at,names:new Set([e.item.name])});
  }
  return lines.map(({what,who,at,item,folder,before,other,names})=>{
    const one=[...names][0],thing=names.size>1?names.size.toLocaleString()+" items":one;
    const said={added:"added "+thing,changed:"changed "+thing,deleted:"deleted "+thing,moved:"moved "+thing,renamed:"renamed "+(before||"something")+" to "+one,shared:"shared "+one+(other?" with "+other:""),ended:"ended the access"+(other?" of "+other:"")+" to "+one,rights:"changed what others may do with "+one}[what];
    return Object.freeze({text:(me&&who.id===me?"You":who.name)+" "+said,who,at,item:item?.id&&what!=="deleted"?item:null,folder:plain.includes(what)&&folder?folder===top?"My files":folder:""});
  });
}
