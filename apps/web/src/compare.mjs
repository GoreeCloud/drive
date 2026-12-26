// SPDX-License-Identifier: Apache-2.0
// Compares two folders. It only reads. Files with the same size and another date are
// compared by the checksums of their content, which the server keeps. Folders with the
// same name are compared with everything in them.
import {placeFor} from "./copy.mjs";
const MAX_FOLDERS=300;
export const known=r=>Number.isSafeInteger(r?.modified),order=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"});
// left, right: {space,folder}. Answers with one line for each name:
// {name,kind,left,right,state,way,can,counts}. state: "left" or "right" if it is only
// there, "both" if it differs, "same". way: "r" or "l", where a copy would go.
export async function compareFolders(left,right,{list,checksums,stop=()=>{}}){
  let budget=MAX_FOLDERS;
  const read=async side=>{stop();if(--budget<0)throw Object.assign(Error("too many folders"),{code:"budget"});return list(side.space,side.folder);};
  const inside=(side,record)=>({space:side.space,folder:record.id});
  async function level(a,b){
    const [ours,theirs]=[await read(a),await read(b)],lines=[];let sums=null;
    const sameContent=async(l,r)=>{sums??=[await checksums(a.space,a.folder),await checksums(b.space,b.folder)];const one=sums[0].get(l.id);return !!one&&one===sums[1].get(r.id);};
    for(const name of new Set([...ours,...theirs].map(r=>r.name))){
      const l=ours.find(r=>r.name===name)??null,r=theirs.find(e=>e.name===name)??null,line={name,kind:(l??r).kind,left:l,right:r,counts:[null,null],can:true};
      if(!l||!r){
        const [side,record,other]=l?[a,l,theirs]:[b,r,ours];line.state=l?"left":"right";line.way=l?"r":"l";
        line.can=record.kind!=="other"&&placeFor(record,other).way!=="blocked";
        if(record.kind==="folder")line.inner={side,record,at:l?0:1};
      }else if(l.kind!==r.kind||l.kind==="other")Object.assign(line,{kind:l.kind,state:"both",way:null,can:false,mixed:true});
      else if(l.kind==="folder")line.pair=[inside(a,l),inside(b,r)];
      else{
        const same=l.size===r.size&&l.size!==null&&(known(l)&&known(r)&&Math.abs(l.modified-r.modified)<=2000||await sameContent(l,r));
        line.state=same?"same":"both";line.way=same?null:known(l)&&known(r)&&r.modified>l.modified?"l":"r";
        line.can=!same&&placeFor(line.way==="r"?l:r,line.way==="r"?theirs:ours).way!=="blocked";
      }
      lines.push(line);
    }
    return lines;
  }
  // True if everything in both is the same. Stops at the first difference.
  async function sameTree(pair,counts){
    const lines=await level(...pair);
    if(counts){counts[0]=lines.filter(l=>l.left).length;counts[1]=lines.filter(l=>l.right).length;}
    if(lines.some(l=>l.state&&l.state!=="same"))return false;
    for(const line of lines)if(line.pair&&!await sameTree(line.pair,null))return false;
    return true;
  }
  const lines=await level(left,right);
  for(const line of lines){
    if(line.pair){
      Object.assign(line,{state:"both",way:null,can:false,folders:true});
      try{if(await sameTree(line.pair,line.counts))line.state="same";}catch(error){if(error.code!=="budget")throw error;line.state="unread";}
      delete line.pair;
    }else if(line.inner){
      try{line.counts[line.inner.at]=(await read(inside(line.inner.side,line.inner.record))).length;}catch(error){if(error.code!=="budget"&&error.code!=="denied")throw error;}
      delete line.inner;
    }
  }
  return lines.sort((a,b)=>(a.kind!=="folder")-(b.kind!=="folder")||order.compare(a.name,b.name)).map(line=>Object.freeze(line));
}
// What is chosen at first: what is missing on the other side, and what is newer.
export const suggested=(line,active)=>line.can&&(line.state==="both"?known(line.left)&&known(line.right)&&line.left.modified!==line.right.modified:line.state===(active?"right":"left"));
export const some=(n,one)=>n.toLocaleString()+" "+one+(n===1?"":"s");
export const differenceText=n=>n?some(n,"difference"):"No differences";
export function outcomeText(versions,days){
  const kept=" What was there is kept"+(days?" for "+some(days,"day"):" as an earlier version")+", and nothing is deleted.";
  return (versions?(versions===1?"One file gets":versions.toLocaleString()+" files get")+" a new version."+kept:"Nothing is replaced or deleted.")+" Compared by name, size and date, or by content where only the date differs.";
}
