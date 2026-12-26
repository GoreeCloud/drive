// SPDX-License-Identifier: Apache-2.0
// Two folders side by side. The active side is the folder which the page has open, with
// all its actions; the page fills it. "rest" is the other one. What is chosen is always
// on the active side, and goes to the other.
import {fileType,typeIcon,glyph} from "./icons.mjs";
import {formatSize} from "./transfer.mjs";
import {noticeFor,countText,dayText} from "./copy.mjs";
const make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
export function createPair({$,host}){
  const root=$("pair"),shell=$("file-panel"),room=matchMedia("(min-width:1100px)"),tools=$("pair-tools"),bar=$("pair-toggle").parentNode;
  let open=false,side=0,rest=null,days=null;
  const panes=[0,1].map(n=>{
    const box=make("section","drive-pane"),head=make("div","drive-pane__head"),crumbs=make("nav","drive-pane__way"),line=make("div","drive-pane__name"),title=make("h2"),dot=make("span","drive-pane__dot"),
      columns=make("div","drive-pane__columns"),list=make("div","drive-pane__list"),note=make("p","drive-pane__count");
    title.id="pair-title-"+n;title.tabIndex=-1;title.dir="auto";box.setAttribute("aria-labelledby",title.id);
    dot.setAttribute("role","img");dot.setAttribute("aria-label","Active side");
    crumbs.setAttribute("aria-label","Folder path");list.setAttribute("role","list");columns.setAttribute("aria-hidden","true");
    columns.append(make("span","","Name"),make("span","","Changed"),make("span","","Size"));
    line.append(title,dot);head.append(crumbs,line);box.append(head,columns,list,note);root.querySelector(".drive-pair__panes").append(box);
    // A click beside everything makes this the active side.
    box.addEventListener("click",event=>{if(n!==side&&!event.target.closest("button"))host.wake();});
    return {box,crumbs,title,dot,list,note};
  });
  const active=()=>panes[side],other=()=>panes[1-side];
  function head(pane,stack,up){
    pane.title.textContent=stack.at(-1)?.name??"";
    pane.crumbs.replaceChildren(...stack.slice(0,-1).map((folder,index)=>{
      const step=make("button","",folder.name);step.type="button";step.dir="auto";step.addEventListener("click",()=>up(index));return step;
    }));
  }
  function row(record,{act,pick,menu}){
    const line=make("div","drive-entry"),check=make("button","drive-check"),view=make(act?"button":"div","drive-open"),name=make("span","drive-name",record.name),when=make("span","drive-when",record.modified?dayText(record.modified):""),weight=make("span","drive-size",record.kind==="file"&&record.size!==null?formatSize(record.size):"");
    line.setAttribute("role","listitem");
    check.type="button";check.setAttribute("role","checkbox");check.setAttribute("aria-checked","false");check.setAttribute("aria-label","Choose "+record.name);check.innerHTML=glyph("check",16);
    if(record.kind==="other")check.dataset.never="";else check.addEventListener("click",pick);
    if(act){view.type="button";view.addEventListener("click",act);}
    name.dir="auto";name.title=record.name;host.name(name,record);if(record.modified)when.title=new Date(record.modified).toLocaleString();
    const label=make("span","drive-pane__label");label.append(name);
    if(record.starred){const star=make("span","drive-pane__star");star.innerHTML=glyph("star",17);star.setAttribute("role","img");star.setAttribute("aria-label","Starred");label.append(star);}
    view.append(typeIcon(fileType(record)),label,when,weight);
    if(menu)line.addEventListener("contextmenu",event=>{event.preventDefault();menu(view,event);});
    line.append(check,view);return line;
  }
  function showRest(){
    if(!open)return;const pane=other(),{stack,inventory}=rest;
    head(pane,stack,host.restUp);
    pane.list.replaceChildren(...host.sorted(inventory??[]).map(record=>row(record,{act:host.restAct(record),pick:()=>host.restPick(record),menu:(button,event)=>host.restMenu(record,event)})));
    pane.note.textContent=inventory?countText({all:inventory,shown:inventory,chosen:[]}):"Loading…";
  }
  function place(){
    panes.forEach((pane,n)=>{pane.dot.hidden=n!==side;pane.box.toggleAttribute("data-active",n===side);});
  }
  $("pair-copy").addEventListener("click",()=>host.send("copy"));
  $("pair-move").addEventListener("click",()=>host.send("move"));
  $("pair-rename").addEventListener("click",()=>host.rename());
  $("pair-compare").addEventListener("click",()=>host.compare());
  $("pair-toggle").addEventListener("click",()=>host.toggle());
  room.addEventListener("change",()=>{if(open&&!room.matches)host.toggle();else host.fits();});
  return Object.freeze({
    on:()=>open,fits:()=>room.matches,row,showRest,
    get rest(){return rest;},set rest(value){rest=value;},
    list:()=>active().list,title:()=>active().title,restTitle:()=>other().title,
    snapshot:()=>open?{side,rest:{space:rest.space,stack:[...rest.stack]}}:null,
    start(next,onSide=0){
      open=true;side=onSide;rest={...next,inventory:null};root.hidden=false;shell.toggleAttribute("data-pair",true);
      // The same buttons serve both views.
      tools.append($("pair-toggle"),$("lens-toggle"));$("pair-toggle").setAttribute("aria-pressed","true");place();
    },
    stop(){
      if(!open)return;
      open=false;rest=null;side=0;root.hidden=true;shell.toggleAttribute("data-pair",false);
      bar.insertBefore($("pair-toggle"),$("refresh-folder"));bar.insertBefore($("lens-toggle"),$("refresh-folder"));$("pair-toggle").setAttribute("aria-pressed","false");
      for(const pane of panes){pane.list.replaceChildren();pane.crumbs.replaceChildren();pane.title.textContent=pane.note.textContent="";}
      $("pair-note").hidden=true;$("pair-note-text").replaceChildren();
    },
    flip(mine){side=1-side;rest=mine;place();},
    head(stack){if(open)head(active(),stack,host.up);},
    isRest:node=>open&&other().box.contains(node),
    markDrop(node){for(const pane of panes)pane.box.toggleAttribute("data-drop",!!node&&pane.box.contains(node));},
    setDays(value){days=value;},
    // what: {all,shown,chosen,sameFolder,mayFill,mayMove,mayRename}
    controls(locked,what){
      if(!open)return;
      const name=rest.stack.at(-1).name,{chosen}=what,some=chosen.length>0;
      active().note.textContent=what.all?countText(what):"Loading…";
      for(const pane of panes)pane.box.querySelectorAll("button").forEach(b=>{b.disabled=locked||b.dataset.never==="";});
      const notice=some&&rest.inventory&&!what.sameFolder&&what.mayFill?noticeFor(chosen,rest.inventory,name,days):{parts:[],ready:0};
      const hint=what.sameFolder?"Both sides show the same folder. Open another one on either side.":!what.mayFill&&rest.inventory?"You can look at "+name+", but not add to it.":"";
      $("pair-count").textContent=some?chosen.length.toLocaleString()+" chosen":what.sameFolder?"Nothing to copy or move":"Choose what to copy or move to "+name;
      $("pair-copy-text").textContent="Copy to "+name;
      for(const id of ["pair-copy","pair-move","pair-rename"])$(id).hidden=!some;
      $("pair-move").hidden=!some||!what.mayMove;$("pair-rename").hidden=!some||!what.mayRename;$("pair-rename").textContent=chosen.length<2?"Rename":chosen.length===2?"Rename both":"Rename "+chosen.length.toLocaleString();
      $("pair-compare").hidden=what.sameFolder;$("pair-compare").disabled=locked||!rest.inventory||!what.all;
      $("pair-copy").disabled=$("pair-move").disabled=locked||!notice.ready;$("pair-rename").disabled=locked;
      $("pair-toggle").disabled=locked;
      const parts=notice.parts.length?notice.parts:hint?[hint]:[];
      $("pair-note").hidden=!parts.length;
      $("pair-note-text").replaceChildren(...parts.map(p=>{if(typeof p==="string")return p;const b=make("strong","",p.strong);b.dir="auto";return b;}));
    },
  });
}
