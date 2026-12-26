// SPDX-License-Identifier: Apache-2.0
// The search window. The focus stays in the field; the arrow keys walk through the list
// below it, and Enter does what the marked line says.
import {typeIcon,fileType,glyph} from "./icons.mjs";
import {dayText} from "./copy.mjs";
import {TYPES,DATES,buildQuery,orderFound,markWords,createKept,keptText} from "./find.mjs";
const make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
export function createFinder({$,store,host}){
  const dialog=$("finder"),field=$("find-text"),list=$("find-list"),kept=createKept(store),PAUSE=220;
  let timer=null,run=new AbortController(),lines=[],at=-1,here=false,pending=false,enter=false,opener=null;
  for(const [id,choices] of [["find-type",TYPES],["find-date",DATES]])$(id).replaceChildren(...Object.entries(choices).map(([value,text])=>new Option(text,value)));
  const wish=()=>({text:field.value.trim(),type:$("find-type").value,date:$("find-date").value});
  // While an answer is on its way, the list still shows the one before.
  const wait=on=>{pending=on;enter=false;list.setAttribute("aria-busy",String(on));};
  const say=text=>{$("find-status").textContent=text;};
  function mark(next,scroll=true){
    at=next;lines.forEach((l,i)=>{l.node.toggleAttribute("data-now",i===at);l.node.setAttribute("aria-selected",String(i===at));});
    const now=lines[at];if(now){field.setAttribute("aria-activedescendant",now.node.id);if(scroll)now.node.scrollIntoView({block:"nearest"});}else field.removeAttribute("aria-activedescendant");
  }
  const named=(name,text)=>markWords(name,text).map(p=>p.mark?make("mark","",p.text):p.text);
  // icon: a node. title: parts. act: what Enter does. more: a button at the end.
  function line({icon,title,detail="",label,act,more=null}){
    const node=make("div","drive-hit"),text=make("span","drive-hit__text"),name=make("span","drive-hit__name"),i=lines.length;
    node.id="find-line-"+i;node.setAttribute("role","option");node.setAttribute("aria-label",label);node.setAttribute("aria-selected","false");
    name.dir="auto";name.append(...title);text.append(name);if(detail){const d=make("span","drive-quiet drive-hit__where"),way=make("span","",detail[0]);way.dir="auto";d.append(way);if(detail[1])d.append(make("span","",", "+detail[1]));text.append(d);}
    node.append(icon,text,make("span","drive-hit__enter","Enter"));if(more)node.append(more);
    node.addEventListener("click",event=>{if(!event.target.closest("button"))act();});
    // Moving the page below a still mouse is no choice.
    node.addEventListener("pointermove",()=>{if(at!==i)mark(i,false);});
    lines.push({node,act});return node;
  }
  const sign=name=>{const s=make("span","drive-hit__sign");s.innerHTML=glyph(name,22);return s;};
  function group(title,nodes){const box=make("div"),head=make("p","drive-find__group",title);box.setAttribute("role","group");box.setAttribute("aria-label",title);head.setAttribute("aria-hidden","true");box.append(head,...nodes);return box;}
  const leave=action=>{opener=null;dialog.close();action();};
  function showFound(records,more){
    lines=[];const {text}=wish(),groups=[];
    if(records.length){
      groups.push(group("Files and folders",records.map(r=>{const where=host.where(r),when=r.modified?dayText(r.modified):"";return line({icon:typeIcon(fileType(r)),title:named(r.name,text),detail:[where,when],label:r.name+", in "+where+(when?", changed "+when:""),act:()=>leave(()=>host.open(r))});})));
      const [first]=records,actions=[];
      if(host.mayShare(first)){
        actions.push(line({icon:sign("share"),title:["Share ",...named(first.name,text)],label:"Share "+first.name,act:()=>leave(()=>host.share(first))}));
        actions.push(line({icon:sign("users"),title:["Show who can open ",...named(first.name,text)],label:"Show who can open "+first.name,act:()=>leave(()=>host.who(first))}));
      }
      if(actions.length)groups.push(group("Do something",actions));
    }
    list.replaceChildren(...groups);mark(records.length?0:-1);
    say(records.length?more?"The newest "+records.length.toLocaleString()+" are shown. Add a word to find less.":"":"Nothing found");
    $("find-status").toggleAttribute("data-none",!records.length);
  }
  function showStart(){
    lines=[];const all=kept.all();
    list.replaceChildren(...(all.length?[group("Kept searches",all.map(k=>{
      const drop=make("button","gc-button gc-button--quiet gc-button--icon");drop.type="button";drop.tabIndex=-1;drop.innerHTML=glyph("close",20);drop.setAttribute("aria-label","Do not keep “"+keptText(k)+"”");
      drop.addEventListener("click",()=>{kept.toggle(k);showStart();field.focus();});
      return line({icon:sign("star"),title:[keptText(k)],label:"Search again: "+keptText(k),more:drop,act:()=>{field.value=k.text;$("find-type").value=k.type;$("find-date").value=k.date;here=false;ask(true);}});
    }))]:[]));
    mark(-1);say(field.value.trim()?"Type at least two letters":all.length?"":"Type a part of a name, or choose a type or a date");$("find-status").toggleAttribute("data-none",!all.length);
  }
  function shape(){
    const folder=host.folder();if(!folder)here=false;
    $("find-here").hidden=!folder;$("find-all").setAttribute("aria-pressed",String(!here));$("find-here").setAttribute("aria-pressed",String(here));$("find-here").title=folder?"In "+folder.name+" and the folders inside it":"";
    for(const id of ["find-type","find-date"])$(id).parentNode.toggleAttribute("data-set",$(id).value!=="any");
    const search=wish(),can=buildQuery(search)!==null,is=can&&kept.has(search);
    $("find-keep").hidden=!can;$("find-keep").setAttribute("aria-pressed",String(is));$("find-keep-text").textContent=is?"Kept":"Keep this search";
  }
  function ask(now=false){
    clearTimeout(timer);run.abort();run=new AbortController();const {signal}=run;shape();
    const query=buildQuery({...wish(),folder:here?host.folder()?.id??null:null});
    wait(query!==null);if(query===null){showStart();return;}
    timer=setTimeout(async()=>{
      if(!lines.length){say("Searching…");$("find-status").removeAttribute("data-none");}
      try{
        const found=await host.search(query,signal);if(signal.aborted)return;
        const go=enter;wait(false);showFound(orderFound(found.records,wish().text),found.more);if(go)lines[0]?.act();
      }catch(error){
        if(signal.aborted)return;if(host.ended(error)){dialog.close();return;}
        wait(false);lines=[];list.replaceChildren();mark(-1);say(error.message||"The search did not work. Try again.");$("find-status").toggleAttribute("data-none",true);
      }
    },now?0:PAUSE);
  }
  field.addEventListener("input",()=>ask());
  for(const id of ["find-type","find-date"])$(id).addEventListener("change",()=>{ask(true);field.focus();});
  $("find-all").addEventListener("click",()=>{here=false;ask(true);field.focus();});$("find-here").addEventListener("click",()=>{here=true;ask(true);field.focus();});
  $("find-keep").addEventListener("click",()=>{kept.toggle(wish());shape();field.focus();});
  $("find-close").addEventListener("click",()=>dialog.close());
  $("find-form").addEventListener("submit",event=>{event.preventDefault();if(pending)enter=true;else lines[at]?.act();});
  field.addEventListener("keydown",event=>{
    const step={ArrowDown:1,ArrowUp:-1}[event.key];
    if(step&&lines.length){event.preventDefault();enter=false;mark((at+step+lines.length)%lines.length);}
  });
  dialog.addEventListener("close",()=>{clearTimeout(timer);run.abort();wait(false);lines=[];at=-1;list.replaceChildren();field.value="";say("");const back=opener;opener=null;if(back?.isConnected&&back.checkVisibility())back.focus({preventScroll:true});});
  return Object.freeze({
    open(text=""){
      if(dialog.open)return;
      opener=document.activeElement;field.value=text;$("find-type").value=$("find-date").value="any";here=false;host.openDialog("finder");field.focus();field.select();ask(true);
    },
    owner:name=>kept.open(name),
    reset(){kept.close();if(dialog.open)dialog.close();},
  });
}
