// SPDX-License-Identifier: Apache-2.0
// What Drive shows while it waits: the outlines of files that are on their way, and a page of
// its own for a broken connection. A list that is there already is never covered by either.
import {typeIcon} from "./icons.mjs";
const make=(tag,name,...inside)=>{const e=document.createElement(tag);if(name)e.className=name;e.append(...inside);return e;};
const bar=()=>make("i","drive-outline");
const hidden=node=>{node.setAttribute("aria-hidden","true");return node;};
// The same parts as a real line, so that nothing moves when the files arrive.
export function outlines(kinds=["folder","folder","folder","file","file","file","file"]){
  return kinds.map(kind=>hidden(make("div","drive-entry drive-ghost",
    make("div","drive-open",typeIcon(kind),make("span","drive-name",bar()),make("span","drive-when",bar()),make("span","drive-size",bar())),
    make("div","drive-entry-tools",make("i","drive-dots")))));
}
// The dashboard has its own shape: three cards and the pinned folders.
export function dashOutlines(){
  const words=()=>make("span","drive-dash__words",make("strong","",bar()),make("span","drive-quiet",bar())),head=()=>make("div","drive-dash__head",bar());
  const card=()=>make("div","drive-card drive-ghost",make("span","drive-card__art",typeIcon("file")),make("span","drive-card__row",typeIcon("file"),words()));
  const pin=()=>make("div","drive-pin drive-ghost",typeIcon("folder"),words());
  const cards=make("section","drive-dash__part",head(),make("div","drive-cards",card(),card(),card())),pins=make("section","drive-dash__part",head(),make("div","drive-pins",pin(),pin(),pin(),pin()));
  cards.dataset.part="cards";pins.dataset.part="pins";
  return hidden(make("div","drive-dash__main",cards,pins));
}

// Words that only say what is known. A browser that has a network can still be cut off.
export const awayText=online=>online
  ?["Drive does not answer","Your connection may be interrupted, or Drive is starting again."]
  :["You are offline","Your files open again when the connection is back."];
// Pauses between the tries that Drive makes by itself.
export const TRIES=[3000,10000,30000,60000];
// parts: {page,title,text,button}. now: whether the browser has a network.
export function createAway({parts,now=()=>navigator.onLine!==false,target=globalThis,later=(f,ms)=>setTimeout(f,ms),stop=clearTimeout}){
  let run=null,timer=null,tries=0,quiet=false;
  const shown=()=>!parts.page.hidden;
  const plan=ms=>{stop(timer);timer=later(()=>{if(target.document?.hidden)plan(1000);else go(true);},ms);};
  function say(){const [title,text]=awayText(now());if(parts.title.textContent!==title)parts.title.textContent=title;parts.text.textContent=text;}
  // By itself, nothing flickers: this page stays until there is an answer.
  function go(byItself){
    if(!run||!shown())return;
    stop(timer);quiet=byItself;try{run();}finally{quiet=false;}
  }
  parts.button.addEventListener("click",()=>{tries=0;go(false);});
  target.addEventListener?.("online",()=>{if(shown()){say();tries=0;plan(500);}});
  target.addEventListener?.("offline",()=>{if(shown())say();});
  return Object.freeze({
    shown,quiet:()=>quiet,
    show(again){
      const first=!shown();run=again;say();parts.page.hidden=false;
      // Without a network there is nothing to try; the browser tells when it is back.
      stop(timer);if(now())plan(TRIES[Math.min(tries++,TRIES.length-1)]);
      if(first)parts.title.focus({preventScroll:true});
    },
    hide(){stop(timer);run=null;tries=0;parts.page.hidden=true;},
  });
}
