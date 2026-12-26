// SPDX-License-Identifier: Apache-2.0
// Links to one item: https://<this Drive>/f/<ID>. The web server turns them into the page
// with the ID behind "#", which no server and no provider gets to see. An ID gives no
// right: the server decides what this person may open.
const WAITING="drive-open-link",LIFETIME=10*60*1000;
const UUID="[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}",ITEM=new RegExp("^"+UUID+"\\$"+UUID+"(?:!"+UUID+")?$");
export function linkedItem(hash,valid=ITEM){
  if(!hash.startsWith("#f=")||hash.length>300)return null;
  try{const id=decodeURIComponent(hash.slice(3));return valid.test(id)?id:null;}catch{return null;}
}
// The way over the sign-in page loses everything behind "#", so the ID waits in this tab.
export function keepLink(id,storage=sessionStorage,now=Date.now()){try{storage.setItem(WAITING,JSON.stringify({id,since:now}));}catch{}}
export function takeLink(storage=sessionStorage,now=Date.now()){
  try{const kept=JSON.parse(storage.getItem(WAITING));storage.removeItem(WAITING);return kept&&typeof kept.id==="string"&&now-kept.since>=0&&now-kept.since<=LIFETIME?kept.id:null;}catch{return null;}
}
