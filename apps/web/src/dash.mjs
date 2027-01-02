// SPDX-License-Identifier: Apache-2.0
// The dashboard: what was worked on last, the pinned folders, and a start for something new.
import {glyph,typeIcon,fileType} from "./icons.mjs";
import {formatSize} from "./transfer.mjs";
import {hasPicture} from "./pictures.mjs";
import {MAX_PINS} from "./looks.mjs";
import {dashOutlines} from "./waiting.mjs";
const make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
const clock=new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit"}),date=new Intl.DateTimeFormat(undefined,{month:"long",day:"numeric"}),full=new Intl.DateTimeFormat(undefined,{month:"long",day:"numeric",year:"numeric"});
export function dayText(at,now=new Date()){
  const day=new Date(at),back=new Date(now.getFullYear(),now.getMonth(),now.getDate()-1);
  if(day.toDateString()===now.toDateString())return "today, "+clock.format(day);
  if(day.toDateString()===back.toDateString())return "yesterday, "+clock.format(day);
  return (day.getFullYear()===now.getFullYear()?date:full).format(day);
}
const large=text=>text.replace(/^./u,c=>c.toUpperCase());
// What was opened or changed last comes first. Each file is there once.
export function pickUp(records,opened,most=3){
  const seen=new Map();for(const r of records)if(r.kind==="file"&&!seen.has(r.id))seen.set(r.id,r);
  return [...seen.values()].map(record=>{const o=opened.get(record.id)??0,c=record.modified??0;return {record,at:Math.max(o,c),how:o>c?"Opened":"Changed"};}).filter(e=>e.at).sort((a,b)=>b.at-a.at).slice(0,most);
}
export const NEW=[["folder","folderPlus","Folder"],["files","upload","Upload files"],["tree","folderUp","Upload a folder"]];
// host: {open(record),menu(button,record,event),look(record),picture(node,record,size,show),start(act),goto(id),topFolders(),savePins(ids),where(record),openDialog(id),status(text,kind)}
export function createDash({$,host}){
  const root=$("dash");let pins=[];
  const head=(text,more="",act=null)=>{const h=make("div","drive-dash__head");h.append(make("h2","",text));if(more){const b=make("button","drive-dash__more",more);b.type="button";b.addEventListener("click",act);h.append(b);}return h;};
  const part=(name,...nodes)=>{const s=make("section","drive-dash__part");s.dataset.part=name;s.append(...nodes);return s;};
  const words=(name,note)=>{const w=make("span","drive-dash__words"),n=make("strong","",name),t=make("span","drive-quiet",note);n.dir=t.dir="auto";w.append(n,t);return w;};
  const opens=(node,record)=>{node.type="button";node.dataset.id=record.id;node.addEventListener("click",()=>host.open(record));node.addEventListener("contextmenu",event=>{event.preventDefault();host.menu(node,record,event);});return node;};
  function card({record,at,how}){
    const b=opens(make("button","drive-card"),record),art=make("span","drive-card__art"),row=make("span","drive-card__row"),icon=typeIcon(fileType(record));
    art.append(typeIcon(fileType(record)));if(hasPicture(record))host.picture(art,record,[448,320],url=>{const i=document.createElement("img");i.alt="";i.draggable=false;i.addEventListener("load",()=>art.replaceChildren(i),{once:true});i.src=url;});
    row.append(icon,words(record.name,how+" "+dayText(at)));b.append(art,row);return b;
  }
  const pinned=record=>{const b=opens(make("button","drive-pin"),record);b.append(typeIcon("folder",host.look(record)),words(record.name,record.size===null?"Folder":formatSize(record.size)));return b;};
  const lately=record=>{const li=make("li"),b=opens(make("button","drive-lately"),record),where=host.where(record);b.append(typeIcon(fileType(record)),words(record.name,large(dayText(record.modified))+(where?", in "+where:"")));li.append(b);return li;};
  function happen(e){
    const li=make("li"),b=make(e.item?"button":"div","drive-lately"),face=make("span","drive-face drive-lately__face");host.face(face,e.who);b.append(face,words(e.text,large(dayText(e.at))+(e.folder?", in "+e.folder:"")));
    if(e.item){b.type="button";b.addEventListener("click",()=>{$("happened-dialog").close();setTimeout(()=>host.open({...e.item,kind:"any"}));});}
    li.append(b);return li;
  }
  function show({cards,folders,recent,lines=[]}){
    pins=folders;const main=make("div","drive-dash__main"),nodes=[];
    if(cards.length){const row=make("div","drive-cards");row.append(...cards.map(card));nodes.push(part("cards",head("Pick up where you left off"),row));}
    else nodes.push(part("cards",head("Welcome to your Drive"),make("p","drive-quiet","The files you add and open show up here.")));
    const row=make("div","drive-pins");row.append(...folders.map(pinned));
    nodes.push(part("pins",head("Pinned folders",folders.length?"Choose folders":"",()=>choose()),folders.length?row:(()=>{const b=make("button","drive-dash__first","Choose the folders you use most");b.type="button";b.addEventListener("click",()=>choose());return b;})()));
    const start=make("div","drive-starts");start.append(...NEW.map(([act,icon,text])=>{const b=make("button");b.type="button";b.dataset.act=act;b.innerHTML=glyph(icon,24);b.append(text);b.addEventListener("click",()=>host.start(act));return b;}));nodes.push(part("new",head("Start something new"),start));
    main.append(...nodes);root.replaceChildren(main);
    if(lines.length){
      const side=make("aside","drive-dash__side"),list=make("ul");side.setAttribute("aria-label","What happened");list.append(...lines.slice(0,6).map(happen));
      side.append(head("What happened",lines.length>6?"See all":"",()=>{$("happened-list").replaceChildren(...lines.map(happen));host.openDialog("happened-dialog");$("happened-title").focus();}),list);root.append(side);
    }else if(recent.length){const side=make("aside","drive-dash__side"),list=make("ul");side.setAttribute("aria-label","Changed lately");list.append(...recent.map(lately));side.append(head("Changed lately","See all",()=>host.goto("go-recent")),list);root.append(side);}
  }
  // Which folders are pinned. Folders deeper inside are pinned from their own menu.
  async function choose(){
    const box=$("pins-list"),note=$("pins-problem");note.textContent="";box.replaceChildren(make("p","drive-quiet","Reading your folders…"));$("pins-save").disabled=true;host.openDialog("pins-dialog");
    let found;try{found=await host.topFolders();}catch(error){note.textContent=error.message||"Your folders could not be read.";box.replaceChildren();return;}
    const known=new Set(pins.map(p=>p.id)),all=[...pins,...found.filter(f=>!known.has(f.id)).sort((a,b)=>a.name.localeCompare(b.name))];
    box.replaceChildren(...(all.length?all.map(f=>{const l=make("label"),i=make("input"),n=make("span","",f.name);i.type="checkbox";i.value=f.id;i.checked=known.has(f.id);n.dir="auto";l.append(typeIcon("folder",host.look(f)),n,i);return l;}):[make("p","drive-quiet","There is no folder yet.")]));$("pins-save").disabled=!all.length;
  }
  $("pins-form").addEventListener("submit",async event=>{
    event.preventDefault();const ids=[...$("pins-list").querySelectorAll("input:checked")].map(i=>i.value);
    if(ids.length>MAX_PINS){$("pins-problem").textContent="At most "+MAX_PINS+" folders can be pinned.";return;}
    $("pins-save").disabled=true;try{await host.savePins(ids);$("pins-dialog").close();}catch(error){$("pins-problem").textContent=error.message||"This could not be saved.";}finally{$("pins-save").disabled=false;}
  });
  return Object.freeze({show,wait(){root.replaceChildren(dashOutlines());},clear(){root.replaceChildren();pins=[];},lock(on){root.querySelectorAll("button").forEach(b=>{b.disabled=on;});}});
}
