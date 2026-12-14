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
export function organize(records,{query="",type="all",sort="name",onlyFavorites=false,favorites=new Set(),space=""}={}){
  const words=fold(query.slice(0,256)).trim().split(/\s+/u).filter(Boolean);
  const filtered=records.filter(r=>matchesType(r,type)&&
    (!onlyFavorites||favorites.has(favoriteKey(space,r)))&&words.every(w=>fold(r.name).includes(w)));
  return filtered.sort((a,b)=>{
    const group=Number(classify(b)==="folders")-Number(classify(a)==="folders");
    if(group)return group;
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
