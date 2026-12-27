// SPDX-License-Identifier: Apache-2.0
// In what order a list stands, and when something was opened. Both are kept in this browser
// only, with the identities of folders and files, never with their names.
import {ORDERS,GROUPS} from "./organize.mjs";
const KEY="drive-orders",OPENED="drive-opened",MOST=200,MOST_OPENED=300;
// Lists from everywhere always have an order of their own.
const LISTS={recent:"changed",starred:"name",shared:"name",sharing:"name"};
export const isList=place=>Object.hasOwn(LISTS,place);
const read=(store,key)=>{try{const kept=JSON.parse(store()?.getItem(key)??"{}");return kept&&typeof kept==="object"&&!Array.isArray(kept)?kept:{};}catch{return {};}};
const write=(store,key,value)=>{try{Object.keys(value).length?store()?.setItem(key,JSON.stringify(value)):store()?.removeItem(key);}catch{}};
const valid=o=>!!o&&Object.hasOwn(ORDERS,o[0]??"")&&typeof o[1]==="boolean"&&Object.hasOwn(GROUPS,o[2]??"");
// prefs: the order for everywhere, see prefs.mjs. place: a list from everywhere or a folder.
export function createOrders(prefs,store){
  const own=new Map(Object.entries(read(store,KEY)).filter(([,o])=>Array.isArray(o)&&valid(o)).slice(-MOST));
  const keep=()=>write(store,KEY,Object.fromEntries(own));
  const everywhere=()=>({sort:prefs.get("sort"),turn:prefs.get("turn"),group:prefs.get("group")});
  return Object.freeze({
    get(place){
      const mine=own.get(place);
      if(mine)return {sort:mine[0],turn:mine[1],group:mine[2],only:true};
      return isList(place)?{sort:LISTS[place],turn:false,group:"off",only:true}:{...everywhere(),only:false};
    },
    // Back to the order for everywhere.
    drop(place){if(own.delete(place))keep();},
    set(place,{sort,turn,group,only}){
      const next=[sort,turn,group];if(!valid(next))throw Error("unknown order");
      own.delete(place);
      if(isList(place)||only&&place){own.set(place,next);while(own.size>MOST)own.delete(own.keys().next().value);}
      else for(const [name,value] of Object.entries({sort,turn,group}))prefs.set(name,value);
      keep();
    },
  });
}
export function createOpened(store,clock=Date.now){
  let when=new Map(Object.entries(read(store,OPENED)).filter(([,at])=>Number.isSafeInteger(at)&&at>0));
  return Object.freeze({
    all:()=>when,
    note(id){when.delete(id);when.set(id,clock());while(when.size>MOST_OPENED)when.delete(when.keys().next().value);write(store,OPENED,Object.fromEntries(when));},
    drop(ids){let gone=false;for(const id of ids)gone=when.delete(id)||gone;if(gone)write(store,OPENED,Object.fromEntries(when));},
    forget(){when=new Map();write(store,OPENED,{});},
  });
}
