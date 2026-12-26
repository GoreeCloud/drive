// SPDX-License-Identifier: Apache-2.0
// Shows what is different in two folders, and what a copy would do.
import {typeIcon,fileType,glyph} from "./icons.mjs";
import {dayText} from "./copy.mjs";
import {formatSize} from "./transfer.mjs";
import {known,some,suggested,differenceText,outcomeText} from "./compare.mjs";
export function createCompareView({$,host}){
  const root=$("compare"),make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
  let data=null,picked=new Set(),showSame=false;
  const ready=line=>line.can&&data.may[line.way==="r"?1:0],going=way=>data.lines.filter(l=>l.way===way&&picked.has(l.name)&&ready(l));
  function side(line,n){
    const record=n?line.right:line.left,cell=make("span","drive-diff__side");
    if(!record){cell.classList.add("drive-quiet");cell.textContent="Not there";return cell;}
    const more=record.kind==="folder"?line.counts[n]===null?"":some(line.counts[n],"item"):record.size===null?"":formatSize(record.size),when=known(record)?dayText(record.modified):"";
    if(when)cell.append(line.way===(n?"l":"r")?make("strong","",when):when);
    if(more)cell.append(make("span","drive-quiet",(when?", ":"")+more));
    if(record.modified)cell.title=new Date(record.modified).toLocaleString();
    return cell;
  }
  function middle(line){
    if(line.state==="same")return make("span","drive-diff__mid drive-quiet","Same");
    if(line.folders){const b=make("button","drive-diff__mid drive-diff__in","Look inside");b.type="button";b.setAttribute("aria-label","Compare what is in "+line.name);b.addEventListener("click",()=>host.inside(line));return b;}
    if(!line.way)return make("span","drive-diff__mid drive-quiet","Not alike");
    const span=make("span","drive-diff__mid");span.innerHTML='<svg width="50" height="24" viewBox="0 0 50 24" aria-hidden="true"><path d="'+(line.way==="r"?"M2 12H46M36 3L46 12L36 21":"M48 12H4M14 3L4 12L14 21")+'"/></svg>';return span;
  }
  function row(line){
    const li=make("li","drive-diff"),name=make("span","drive-diff__name",line.name);let check=make("span");
    if(ready(line)){
      check=make("button","drive-check");check.type="button";check.setAttribute("role","checkbox");check.setAttribute("aria-checked",String(picked.has(line.name)));check.innerHTML=glyph("check",16);
      check.setAttribute("aria-label","Copy "+line.name+" to "+data.names[line.way==="r"?1:0]);
      check.addEventListener("click",()=>{if(!picked.delete(line.name))picked.add(line.name);check.setAttribute("aria-checked",String(picked.has(line.name)));controls(false);});
    }
    name.dir="auto";name.title=line.name;
    li.append(check,typeIcon(fileType(line)),name,side(line,0),middle(line),side(line,1));return li;
  }
  function group(title,lines){
    if(!lines.length)return [];
    const box=make("section"),head=make("h3","",title),list=make("ul","drive-diffs");head.dir="auto";list.append(...lines.map(row));box.append(head,list);return [box];
  }
  function draw(){
    const by=state=>data.lines.filter(l=>l.state===state),same=by("same");
    $("compare-count").textContent=differenceText(data.lines.length-same.length-by("unread").length);
    [0,1].forEach(n=>{const head=$("compare-name-"+n);head.replaceChildren(make("span","",data.names[n]));head.firstChild.dir="auto";if(n===data.active){const dot=make("span","drive-pane__dot");dot.setAttribute("role","img");dot.setAttribute("aria-label","Active side");head.append(dot);}});
    $("compare-groups").replaceChildren(...group("Only in "+data.names[0],by("left")),...group("In both, but different",by("both")),...group("Only in "+data.names[1],by("right")),...group("In both, but too much inside to compare from here",by("unread")),...(showSame?group("The same on both sides",same):[]));
    $("compare-same").hidden=!same.length;$("compare-same-text").textContent=some(same.length,"item")+(same.length===1?" is":" are")+" the same on both sides";
    $("compare-show").textContent=(showSame?"Hide ":"Show ")+(same.length===1?"it":"them");$("compare-show").setAttribute("aria-expanded",String(showSame));
    controls(false);
  }
  function controls(locked){
    if(!data)return;
    for(const way of ["r","l"]){
      const n=going(way).length,to=way==="r"?1:0,button=$(to===data.active?"compare-back":"compare-copy");
      button.hidden=!n;button.disabled=locked;button.dataset.way=way;$(button.id+"-text").textContent="Copy "+n.toLocaleString()+" to "+data.names[to];
    }
    root.querySelectorAll(".drive-check,.drive-diff__in,#compare-show,#compare-end").forEach(b=>b.disabled=locked);
    $("compare-note-text").textContent=outcomeText([...going("r"),...going("l")].filter(l=>l.state==="both").length,data.days);
  }
  for(const id of ["compare-copy","compare-back"])$(id).addEventListener("click",()=>{const {way}=$(id).dataset,lines=going(way);if(lines.length)host.copy(way,lines.map(l=>(way==="r"?l.left:l.right).id));});
  $("compare-show").addEventListener("click",()=>{showSame=!showSame;draw();$("compare-show").focus();});
  $("compare-end").addEventListener("click",()=>host.end());
  return Object.freeze({
    on:()=>!!data,controls,
    // Read again after a copy: what was chosen or left out by hand stays so.
    show(next){
      const before=data&&new Map(data.lines.map(l=>[l.name,picked.has(l.name)]));data=next;
      picked=new Set(next.lines.filter(l=>before?.has(l.name)?before.get(l.name):suggested(l,next.active)).map(l=>l.name));
      if(!before)showSame=false;
      root.hidden=false;$("pair").toggleAttribute("data-compare",true);$("compare-tools").prepend($("pair-toggle"));draw();
    },
    hide(){
      if(!data)return;
      data=null;picked=new Set();root.hidden=true;$("pair").toggleAttribute("data-compare",false);$("pair-tools").prepend($("pair-toggle"));$("compare-groups").replaceChildren();
      for(const id of ["compare-name-0","compare-name-1","compare-count","compare-note-text"])$(id).textContent="";
    },
  });
}
