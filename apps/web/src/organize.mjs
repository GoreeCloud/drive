// SPDX-License-Identifier: Apache-2.0
const MAX_FAVORITES=5000;
export const FOLDER_COLORS=Object.freeze(["red","coral","orange","amber","yellow","lime","green","mint","teal","cyan","sky","blue","indigo","purple","pink","slate"]);
export function setFolderColor(colors,space,record,color){
  if(!space||record.kind!=="folder"||typeof record.id!=="string"||!record.id)return false;
  const key=favoriteKey(space,record);
  if(color===""){colors.delete(key);return true;}
  if(!FOLDER_COLORS.includes(color)||(!colors.has(key)&&colors.size>=5000))return false;
  colors.set(key,color);return true;
}
export function folderColor(colors,space,record){
  return space&&record.kind==="folder"?colors.get(favoriteKey(space,record))||"":"";
}

const fold=value=>value.normalize("NFC").toLowerCase();
const compare=(a,b)=>a<b?-1:a>b?1:0;
const extensions={
  documents:new Set(["pdf","txt","md","doc","docx","odt","rtf","ppt","pptx","odp","xls","xlsx","ods","csv"]),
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
export function toggleFavorite(favorites,key){
  if(favorites.has(key)){favorites.delete(key);return true;}
  if(favorites.size>=MAX_FAVORITES)return false;
  favorites.add(key);return true;
}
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
        if(value!=="default"&&!FOLDER_COLORS.includes(value))return null;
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
function matchesTerm(record,term,colors,space){
  if(term.field==="color"){
    if(!space||record.kind!=="folder")return false;
    return ((folderColor(colors,space,record)||"default")===term.value)!==term.exclude;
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
export function organize(records,{query="",type="all",sort="name",onlyFavorites=false,favorites=new Set(),space="",colors=new Map()}={}){
  const terms=parseNameQuery(query);
  if(terms===null)return [];
  const filtered=records.filter(r=>matchesType(r,type)&&
    (!onlyFavorites||favorites.has(favoriteKey(space,r)))&&terms.every(t=>matchesTerm(r,t,colors,space)));
  return filtered.sort((a,b)=>{
    const group=Number(classify(b)==="folders")-Number(classify(a)==="folders");
    if(group)return group;
    if(sort==="newest"||sort==="oldest"){
      const av=a.modified??null,bv=b.modified??null;
      if(av===null&&bv!==null)return 1;if(bv===null&&av!==null)return -1;
      if(av!==bv)return (av>bv?-1:1)*(sort==="oldest"?-1:1);
    }
    if(sort==="size"||sort==="smallest"){
      const av=knownSize(a),bv=knownSize(b);
      if(av==null&&bv!=null)return 1;if(bv==null&&av!=null)return -1;
      if(av!=null&&bv!=null&&av!==bv)return (av>bv?-1:1)*(sort==="smallest"?-1:1);
    }
    const name=compare(fold(a.name),fold(b.name));
    return (sort==="reverse"?-name:name)||compare(a.id,b.id);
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
