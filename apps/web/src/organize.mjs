// SPDX-License-Identifier: Apache-2.0
import {COLORS,lookOf} from "./looks.mjs";
import {fileType,typeLabel,extensionOf} from "./kinds.mjs";

const fold=value=>value.normalize("NFC").toLowerCase();
const compare=(a,b)=>a<b?-1:a>b?1:0;
const extensions={
  documents:new Set(["pdf","txt","md","doc","docx","odt","rtf","ppt","pptx","odp","xls","xlsx","ods","csv","gmd","gmdx"]),
  images:new Set(["png","jpg","jpeg","gif","webp","heic","avif","svg","bmp","tiff"]),
  media:new Set(["mp3","wav","flac","ogg","m4a","mp4","mkv","mov","webm","avi"]),
  archives:new Set(["zip","tar","gz","7z","rar","bz2","xz"])
};
export function classify(record) {
  if(record.kind==="folder"||record.kind==="space")return "folders";
  if(record.kind!=="file")return "other";
  const name=fold(record.name), dot=name.lastIndexOf(".");
  const extension=dot>0?name.slice(dot+1):"";
  return Object.keys(extensions).find(key=>extensions[key].has(extension))||"other";
}
export function favoriteKey(space,record){return JSON.stringify([space,record.id]);}
const knownSize=r=>r.kind==="file"&&Number.isSafeInteger(r.size)&&r.size>=0?r.size:null;
function matchesType(r,type){
  if(type==="all")return true;
  if(type==="empty")return knownSize(r)===0;
  if(type==="unknown-size")return r.kind==="file"&&knownSize(r)===null;
  return classify(r)===type;
}
// Current-listing query only: all terms must match, leading minus excludes,
 // quoted terms match a contiguous phrase. An incomplete quote yields no results.
function parseNameQuery(query){
  const terms=[], input=fold(query.slice(0,256));
  let i=0;
  while(i<input.length){
    while(i<input.length&&/\s/u.test(input[i]))i++;
    if(i===input.length)break;
    const exclude=input[i]==="-"&&i+1<input.length&&!/\s/u.test(input[i+1]);
    if(exclude)i++;
    let value="",field="name";
    if(input[i]==='"'){
      const end=input.indexOf('"',i+1);
      if(end<0||end===i+1)return null;
      value=input.slice(i+1,end);i=end+1;
      if(i<input.length&&!/\s/u.test(input[i]))return null;
    }else{
      const start=i;
      while(i<input.length&&!/\s/u.test(input[i]))i++;
      value=input.slice(start,i);
      if(value.includes('"'))return null;
      if(value.startsWith("color:")){
        field="color";value=value.slice(6);
        if(value!=="default"&&!COLORS.includes(value))return null;
      }else if(value.startsWith("ext:")){
        field="ext";value=value.slice(4);
        if(!/^[a-z0-9]{1,16}$/.test(value))return null;
      }else if(value.startsWith("minbytes:")||value.startsWith("maxbytes:")){
        field=value.slice(0,8);value=value.slice(9);
        if(!/^[0-9]{1,16}$/.test(value)||!Number.isSafeInteger(Number(value)))return null;
      }

    }
    terms.push({value,exclude,field});
  }
  return terms;
}
function matchesTerm(record,term,looks){
  if(term.field==="color"){
    if(record.kind!=="folder")return false;
    return ((lookOf(looks,record).color||"default")===term.value)!==term.exclude;
  }
  if(term.field==="ext"){
    if(record.kind!=="file")return false;
    const name=fold(record.name),dot=name.lastIndexOf(".");
    return (dot>0&&name.slice(dot+1)===term.value)!==term.exclude;
  }
  if(term.field==="minbytes"||term.field==="maxbytes"){
    const size=knownSize(record);
    if(size===null)return false;
    return (term.field==="minbytes"?size>=Number(term.value):size<=Number(term.value))!==term.exclude;
  }
  return fold(record.name).includes(term.value)!==term.exclude;
}
// What a list can be put in order by. "turn" is the other way round.
export const ORDERS=Object.freeze({name:"Name",changed:"Last changed",opened:"Last opened",size:"Size",kind:"Kind",color:"Folder color",shared:"Shared with most people"});
export const WAYS=Object.freeze({name:["A to Z","Z to A"],changed:["Newest first","Oldest first"],opened:["Newest first","Oldest first"],size:["Largest first","Smallest first"],kind:["A to Z","Z to A"],color:["",""],shared:["Most first","Fewest first"]});
export const GROUPS=Object.freeze({off:"Off",kind:"Kind",date:"Date"});
const KINDS={folders:"Folders",documents:"Documents",images:"Pictures",media:"Sound and video",archives:"Archives",other:"Other"};
// The group of an item: its place among the groups, and its name.
export function groupOf(record,group,now=new Date()){
  if(group==="kind"){const kind=classify(record);return [Object.keys(KINDS).indexOf(kind),KINDS[kind]];}
  if(group!=="date")return [0,""];
  if(!record.modified)return [5,"No date"];
  const day=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime(),past=days=>new Date(now.getFullYear(),now.getMonth(),now.getDate()-days).getTime(),at=record.modified;
  return at>=day?[0,"Today"]:at>=past(1)?[1,"Yesterday"]:at>=past(7)?[2,"The last 7 days"]:at>=past(30)?[3,"The last 30 days"]:[4,"Older"];
}
// Newest, largest and most first. What is not known comes last either way.
const byNumber=(a,b,turn)=>a===null||b===null?(a===b?0:a===null?1:-1):a===b?0:(a>b?-1:1)*(turn?-1:1);
export function organize(records,{query="",type="all",sort="name",turn=false,group="off",onlyFavorites=false,favorites=new Set(),space="",looks=new Map(),opened=new Map(),people=new Map(),foldersFirst=true,now=new Date()}={}){
  const terms=parseNameQuery(query);
  if(terms===null)return [];
  const filtered=records.filter(r=>matchesType(r,type)&&
    (!onlyFavorites||favorites.has(favoriteKey(space,r)))&&terms.every(t=>matchesTerm(r,t,looks)));
  const colorAt=r=>{const at=COLORS.indexOf(lookOf(looks,r).color);return at<0?COLORS.length:at;};
  const kindOf=r=>r.kind==="folder"||r.kind==="space"?"":typeLabel(fileType(r))+" "+extensionOf(r.name);
  const judge={
    changed:(a,b)=>byNumber(a.modified??null,b.modified??null,turn),
    opened:(a,b)=>byNumber(opened.get(a.id)??null,opened.get(b.id)??null,turn),
    size:(a,b)=>byNumber(knownSize(a),knownSize(b),turn),
    kind:(a,b)=>compare(kindOf(a),kindOf(b))*(turn?-1:1),
    color:(a,b)=>(colorAt(a)-colorAt(b))*(turn?-1:1),
    shared:(a,b)=>byNumber(people.get(a.id)??0,people.get(b.id)??0,turn),
  }[sort];
  return filtered.sort((a,b)=>{
    const together=groupOf(a,group,now)[0]-groupOf(b,group,now)[0];if(together)return together;
    const folders=Number(classify(b)==="folders")-Number(classify(a)==="folders");
    if(folders&&(foldersFirst||[a,b].some(r=>r.kind==="space")))return folders;
    const name=compare(fold(a.name),fold(b.name));
    return judge?.(a,b)||(sort==="name"&&turn?-name:name)||compare(a.id,b.id);
  });
}

// Direct listing only; folder sizes are not recursive totals. BigInt prevents
// rounding when multiple individually safe integer sizes exceed MAX_SAFE_INTEGER.
export function summarizeListing(records){
  const summary={spaces:0,folders:0,files:0,other:0,emptyFiles:0,unknownSizes:0,knownBytes:0n};
  for(const record of records){
    if(record.kind==="space")summary.spaces++;
    else if(record.kind==="folder")summary.folders++;
    else if(record.kind==="file"){
      summary.files++;
      const size=knownSize(record);
      if(size===null)summary.unknownSizes++;
      else {
        summary.knownBytes+=BigInt(size);
        if(size===0)summary.emptyFiles++;
      }
    }else summary.other++;
  }
  return summary;
}
