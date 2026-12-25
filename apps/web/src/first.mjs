// SPDX-License-Identifier: Apache-2.0
// What the setup guide and the tips decide without a page: what was seen, which tip is
// next, and where it fits beside its control.
const FIELDS=new Set(["guide","tips"]),VALUE=/^[a-z0-9 ]{0,60}$/;
// Without an account (owner null), or if the browser keeps nothing, it lasts as long
// as the page.
export function createMemory(store,digest=text=>crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))){
  let page=new Map();
  const key=(owner,field)=>{if(!FIELDS.has(field))throw Error("unknown field");return "drive-first-"+field+(owner?"-"+owner:"");};
  return Object.freeze({
    // The account is not named: only the start of a fingerprint is kept.
    async nameOf(subject){return [...new Uint8Array(await digest("GoreeCloud Drive guide\n"+subject))].slice(0,6).map(b=>b.toString(16).padStart(2,"0")).join("");},
    get(owner,field){
      const name=key(owner,field);if(page.has(name))return page.get(name);
      let value=null;if(owner)try{value=store()?.getItem(name)??null;}catch{}
      return value!==null&&VALUE.test(value)?value:"";
    },
    set(owner,field,value){
      const name=key(owner,field);if(!VALUE.test(value))throw Error("unknown value");
      page.set(name,value);if(owner)try{store()?.setItem(name,value);}catch{}
    },
    forget(){page=new Map();},
  });
}
export const nextTip=(names,seen,visible)=>names.find(name=>!seen.includes(name)&&visible(name))??null;
// target: {x,y,width,height}. Beside it if there is room, else below or above it. "tail"
// is where the tail sits on the side that faces the control.
export function placeTip(target,{width,height},page,gap=22,edge=12){
  const {x,y,width:w,height:h}=target,cx=x+w/2,cy=y+h/2,fit=(v,size,all)=>Math.max(edge,Math.min(v,all-edge-size));
  const tailOf=(at,start,size)=>Math.max(30,Math.min(size-30,at-start));
  const free={right:page.width-(x+w)-gap-edge>=width&&height+2*edge<=page.height,left:x-gap-edge>=width&&height+2*edge<=page.height,below:page.height-(y+h)-gap-edge>=height,above:y-gap-edge>=height};
  const side=["right","left","below","above"].find(s=>free[s])??(cy<page.height/2?"below":"above");
  if(side==="right"||side==="left"){const top=fit(cy-height*.32,height,page.height);return {side,x:side==="right"?x+w+gap:x-gap-width,y:top,tail:tailOf(cy,top,height)};}
  const left=fit(cx-width/2,width,page.width);
  return {side,x:left,y:side==="below"?y+h+gap:Math.max(edge,y-gap-height),tail:tailOf(cx,left,width)};
}
