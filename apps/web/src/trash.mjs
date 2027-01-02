// SPDX-License-Identifier: Apache-2.0
// The trash, a page of the settings. What is in it can be brought back, or deleted forever
// after a second question which names what is lost.
import {glyph,typeIcon,shortDate,fileType} from "./icons.mjs";
import {formatSize} from "./transfer.mjs";
const make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
const stays=n=>"Things stay here for "+n.toLocaleString()+(n===1?" day":" days")+". Until then you can bring them back.";
const items=n=>n.toLocaleString()+(n===1?" item":" items");
// The whole days until the server deletes something that was put here at that time.
export const daysLeft=(deleted,days,now=Date.now())=>Math.max(0,Math.ceil((deleted+days*864e5-now)/864e5));
const goneIn=(deleted,days)=>{const n=daysLeft(deleted,days);return n?"Gone in "+n.toLocaleString()+(n===1?" day":" days"):"Gone soon";};
// host: {days(),idle(),work(progress,action),place(),status(text,kind),ask(title,names,run),names(items),tell(result,what),changed(),hold(line,choose)}
export function createTrash({host}){
  let days=null,place=null,entries=null,choosing=false,anchor=null,root=null,tools=null,round=0,problem="",running=null;
  const marked=new Set(),lines=new Map(),rows=new Map();
  const button=(text,label,style,act,icon="")=>{const b=make("button","gc-button gc-button--"+style+(icon?" gc-button--icon":" gc-button--round"));b.type="button";if(icon){b.innerHTML=glyph(icon,20);b.title=text;}else b.textContent=text;if(label)b.setAttribute("aria-label",label);b.addEventListener("click",act);return b;};
  // Runs one step and shows the trash afterwards. Nothing is guessed: what the server lists counts.
  async function step(progress,action,quiet=false){
    if(!place)return;
    // What was begun goes on when the page is left. Its end is told anyway, and whoever
    // comes back sees what is still there and then the same end.
    const now=++round,work=quiet?null:running={space:place.id,entries},done=await host.work(progress,c=>action(c,place.id),quiet);
    if(running===work)running=null;
    if(!root||(work?place?.id!==work.space:now!==round)){if(work&&done?.value?.text){host.changed();host.status(done.value.text,done.value.kind??"positive");}return;}
    lock(false);
    if(!done){if(!entries){problem="Drive is still busy with something else.";draw();}return;}
    if(done.error){if(!entries||done.error.code==="uncertain"){entries=null;problem=done.error.message||"The trash could not be read.";draw();}return;}
    problem="";entries=done.value.entries;for(const key of marked)if(!entries.some(e=>e.key===key))marked.delete(key);
    if(!entries.length||done.value.ended)choosing=false;
    draw();if(done.value.text){host.changed();host.status(done.value.text,done.value.kind??"positive");root.focus({preventScroll:true});}
  }
  const lock=on=>{for(const box of [root,tools])box?.querySelectorAll("button").forEach(b=>{b.disabled=on;});};
  // Drive may still be reading the list behind this page. That takes a moment, so it is waited for.
  async function read(){
    const mine=root;
    for(let n=0;(running||n<60)&&root===mine&&!host.idle();n++)await new Promise(ok=>setTimeout(ok,150));
    if(root===mine)step("Reading the trash…",async(c,s)=>({entries:await c.listTrash(s)}),true);
  }
  const total=()=>{const sum=entries.reduce((n,e)=>n+(e.folder?0:e.size??0),0);return items(entries.length)+(sum?", "+formatSize(sum):"");};
  // One thing less. Its line goes at once, so that much work never looks like none.
  function less(key){
    if(!running)return;
    running.entries=running.entries.filter(e=>e.key!==key);if(!root||!entries)return;
    entries=running.entries;marked.delete(key);rows.get(key)?.remove();rows.delete(key);lines.delete(key);bar(true);
    const count=document.getElementById("trash-count");if(count)count.textContent=total();
  }
  const back=chosen=>{
    lock(true);
    if(chosen.length===1)step("Bringing it back…",async(c,s)=>({entries:(await c.restoreItem(s,chosen[0].key)).entries,text:"Restored: "+chosen[0].name,ended:true}));
    else step("Bringing them back…",async(c,s)=>{const result=await c.restoreItems(s,chosen.map(e=>e.key),undefined,p=>host.status("Bringing back "+p.done.toLocaleString()+" of "+p.total.toLocaleString()+"…"));return {entries:result.entries,ended:true,...host.tell(result,"restored")};});
  };
  const purge=chosen=>{
    const many=chosen.length>1,[only]=chosen,all=chosen.length===entries.length;
    host.ask("Delete "+(many?(all?"all ":"")+chosen.length.toLocaleString()+(all?" items listed here":" items"):"“"+only.name+"”"+(only.folder?" and everything in it":""))+" forever?",
      many?host.names(chosen)+(chosen.some(e=>e.folder)?". Folders go with everything in them.":""):"",()=>{
        lock(true);step("Deleting…",async(c,s)=>{
          const {entries,deleted,left,problem}=await c.purgeItems(s,chosen.map(e=>e.key),undefined,p=>{less(p.key);if(many)host.status("Deleting "+p.done.toLocaleString()+" of "+p.total.toLocaleString()+"…");});
          return {entries,ended:true,text:left?deleted+" of "+chosen.length+" deleted forever. "+problem:many?deleted.toLocaleString()+" items deleted forever.":"Deleted forever: "+only.name,kind:left?"negative":"positive"};
        });
      });
  };
  const chosen=()=>entries.filter(e=>marked.has(e.key));
  function choose(on,entry=null){choosing=on;marked.clear();anchor=entry?.key??null;if(entry)marked.add(entry.key);draw();(on?lines.get(anchor)??root.querySelector(".drive-bin__pick"):tools.querySelector("button"))?.focus({preventScroll:true});}
  function pick(entry,event){
    const from=entries.findIndex(e=>e.key===anchor),to=entries.indexOf(entry);
    if(event?.shiftKey&&from>=0)for(const e of entries.slice(Math.min(from,to),Math.max(from,to)+1))marked.add(e.key);else if(!marked.delete(entry.key))marked.add(entry.key);
    anchor=entry.key;for(const [key,box] of lines){box.setAttribute("aria-checked",String(marked.has(key)));box.closest(".drive-entry").toggleAttribute("data-selected",marked.has(key));}
    bar();
  }
  let bar=()=>{};
  function line(entry){
    const row=make("div","drive-entry drive-bin__row");rows.set(entry.key,row);const what=make(choosing?"button":"div","drive-bin__what"),words=make("span","drive-bin__words"),name=make("span","drive-name",entry.name),from=make("span","drive-quiet","from "+(entry.parents.length?entry.parents.join(" / "):place.name));
    row.setAttribute("role","listitem");name.dir=from.dir="auto";words.append(name,from);what.append(typeIcon(fileType({name:entry.name,kind:entry.folder?"folder":"file"})),words);
    row.append(what,make("span","drive-when","Deleted "+shortDate(entry.deleted)),make("span",days?"drive-size drive-bin__left":"drive-size",days&&Number.isFinite(+entry.deleted)?goneIn(+entry.deleted,days):entry.folder||entry.size===null?"":formatSize(entry.size)));
    if(choosing){
      const mark=make("span","drive-mark");mark.innerHTML=glyph("check",16);mark.setAttribute("aria-hidden","true");what.type="button";what.classList.add("drive-bin__pick");what.setAttribute("role","checkbox");what.setAttribute("aria-checked",String(marked.has(entry.key)));what.append(mark);
      what.addEventListener("click",event=>pick(entry,event));lines.set(entry.key,what);row.toggleAttribute("data-selected",marked.has(entry.key));
    }else{
      const acts=make("div","drive-bin__acts");acts.append(button("Bring back","Bring back "+entry.name,"secondary",()=>back([entry])),button("Delete forever","Delete forever: "+entry.name,"quiet",()=>purge([entry]),"trash"));row.append(acts);
    }
    host.hold(row,()=>{if(!choosing)choose(true,entry);else if(!marked.has(entry.key))pick(entry);});
    return row;
  }
  function draw(){paint();if(running)lock(true);}
  function paint(){
    if(!root)return;
    lines.clear();rows.clear();tools.replaceChildren();bar=()=>{};
    if(!entries){root.replaceChildren(...(problem?[make("p","",problem),button("Look again","","secondary",()=>{lock(true);read();})]:[make("p","drive-quiet","Reading the trash…")]));return;}
    if(!entries.length){const box=make("div","drive-empty"),art=make("span","drive-empty__art");art.innerHTML=glyph("trash",56);art.setAttribute("aria-hidden","true");box.append(art,make("p","","The trash is empty"));root.replaceChildren(box);return;}
    const list=make("div","drive-entries");list.id="trash-entries";list.setAttribute("role","list");list.toggleAttribute("data-selecting",choosing);list.append(...entries.map(line));
    const count=make("p","drive-quiet",total());count.id="trash-count";
    if(!choosing){
      if(entries.length>1)tools.append(button("Choose several","","quiet",()=>choose(true)),Object.assign(button("Empty trash","","outline",()=>purge(entries)),{id:"trash-all"}));
      root.replaceChildren(list,count);return;
    }
    const top=make("div","drive-bin__bar"),said=make("p"),end=button("End selection","","quiet",()=>choose(false),"close"),everything=button("Select all","","quiet",()=>{const none=chosen().length===entries.length;marked.clear();if(!none)for(const e of entries)marked.add(e.key);draw();root.querySelector(".drive-bin__all")?.focus();}),restore=button("Bring back","","secondary",()=>back(chosen())),kill=button("Delete forever","","quiet",()=>purge(chosen()));
    said.setAttribute("role","status");everything.classList.add("drive-bin__all");restore.id="trash-restore";kill.id="trash-kill";top.append(end,said,everything,restore,kill);
    bar=(going=false)=>{const n=chosen().length;said.textContent=n.toLocaleString()+" selected";if(going)return;everything.textContent=n===entries.length?"Select none":"Select all";restore.disabled=kill.disabled=!n;};bar();
    root.replaceChildren(top,list,count);
  }
  addEventListener("keydown",event=>{if(event.key==="Escape"&&choosing&&root?.isConnected&&!event.defaultPrevented&&!document.querySelector("dialog[open]")){event.preventDefault();choose(false);}});
  return Object.freeze({
    page(slot){
      place=host.place();root=make("div","drive-bin");root.tabIndex=-1;tools=slot;entries=place&&running?.space===place.id?running.entries:null;choosing=false;marked.clear();problem=place?"":"There is no trash of your own here.";draw();if(place&&!entries)read();
      // Older servers do not say it; then nothing goes by itself.
      const mine=root;host.days().then(n=>{if(root!==mine)return;days=n;if(n){const lead=document.getElementById("settings-lead");if(lead)lead.textContent=stays(n);}if(entries)draw();});
      return [days?stays(days):"What you delete stays here, and takes up space, until you delete it forever.",root];
    },
    leave(){round++;root=null;entries=null;choosing=false;marked.clear();lines.clear();rows.clear();tools?.replaceChildren();},
  });
}
