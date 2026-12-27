// SPDX-License-Identifier: Apache-2.0
// The panel with the details of one item, and with who can open it and why. Beside the
// files on a wide screen, over them on a narrow one. It reads only; what changes
// something goes through "host", the page it belongs to.
import {fileType,typeIcon,glyph} from "./icons.mjs";
import {hasPicture} from "./pictures.mjs";
import {formatSize} from "./transfer.mjs";
import {ROLES,explainAccess,stopQuestion,whenText} from "./lens.mjs";
const make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
const TONES=6,MAX_WAY=32;
// Two letters and a color, which is the same for a person everywhere.
export function initials(name){
  const words=name.split(/[\s.@_-]+/u).filter(w=>/[\p{L}\p{N}]/u.test(w));
  return (words.length>1?[words[0],words.at(-1)]:words.slice(0,1)).map(w=>[...w].find(c=>/[\p{L}\p{N}]/u.test(c)).toUpperCase()).join("")||"?";
}
export function tone(id){let n=0;for(const c of id)n=(n*31+c.codePointAt(0))%9973;return 1+n%TONES;}
function face({name,id,you=false},own,wear){
  const mark=make("span","drive-face",you?initials(own):initials(name));
  mark.dataset.tone=you?"0":String(tone(id??name));if(you)mark.dataset.you="";mark.setAttribute("aria-hidden","true");wear?.(mark,you?"me":id);return mark;
}
export function createDetails({$,host}){
  const dialog=$("lens"),shell=$("file-panel"),narrow=matchMedia("(max-width:1099px)");
  // "pinned": it stays open beside the files. "item": what was chosen, else the open folder.
  let pinned=false,item=null,view="details",data=null,problem="",picture=null,run=new AbortController(),available=false,stopping=null,stale=true,last=null;
  let faces=new AbortController();
  // Rights and ways which were read since the listing was. A folder is asked for once.
  let known=new Map(),ways=new Map();
  try{pinned=localStorage.getItem("drive-details")==="on";}catch{}
  const over=()=>dialog.open&&dialog.matches(":modal"),shown=()=>item??host.folder(),wide=()=>!narrow.matches;
  const later=(map,key,read)=>{if(!map.has(key)){const answer=read();map.set(key,answer);answer.catch(()=>map.delete(key));}return map.get(key);};
  async function read(record,signal){
    const client=host.client(),space=host.space(record);if(!client?.canExplain(space,record.id))return null;
    const rights=known,routes=ways,people=id=>later(rights,id,()=>client.accessOf(space,id));
    const above=host.above(record)??await later(routes,record.id,()=>client.wayTo(space,record.id));
    if(above.length>MAX_WAY)return null;
    const [own,...others]=await Promise.all([people(record.id),...above.map(f=>people(f.id))]);
    if(signal.aborted)return null;
    return {space,record,...explainAccess({item:record,above,people:own,inherited:others.flatMap((list,i)=>list.map(p=>({...p,from:above[i].id}))),members:host.members(space)})};
  }
  function dropPicture(){if(picture)URL.revokeObjectURL(picture);picture=null;}
  function show(){
    host.changed();const record=shown(),open=!!record,received=host.received(record);
    for(const id of ["lens-art","lens-actions","lens-facts"])$(id).hidden=!open;
    $("lens-empty").hidden=open;$("lens-name").textContent=record?.name??"Details";
    $("lens-where").textContent=open?host.where(record):"";
    const may=open?host.may(record):{};
    for(const [id,on] of [["lens-open",may.open],["lens-share",may.share],["lens-more",may.menu],["lens-menu",may.menu],["lens-download",may.download],["lens-star",may.star]])$(id).hidden=!on;
    $("lens-actions").hidden=!$("lens-actions").querySelector("button:not([hidden])");
    for(const id of ["lens-more","lens-menu"])$(id).setAttribute("aria-label","Actions for "+(record?.name??""));
    $("lens-star").setAttribute("aria-label",record?.starred?"Remove star":"Star");$("lens-star").toggleAttribute("data-on",!!record?.starred);
    // Who can open it
    $("lens-access").hidden=!open||!!received||!host.client()?.canExplain(host.space(record),record.id);
    $("lens-access-title").textContent=data?.title??"Who can open this";
    $("lens-access-text").textContent=(data&&data.others.length&&!wide()?"See who and why":data?.text)??(problem||"Loading…");
    $("lens-faces").replaceChildren(...(data?marks(data).slice(0,4):[]));
    if(view==="trust"&&(!open||$("lens-access").hidden))view="details";
    $("lens-details").hidden=view!=="details";$("lens-trust").hidden=view!=="trust";
    dialog.setAttribute("aria-labelledby",view==="trust"?"lens-trust-title":"lens-name");
    if(view==="trust")showTrust(record);
    host.marked(pinned&&wide()||over()?item?.id??null:null);
  }
  const marks=found=>[...(host.members(found.space)?[]:[{name:"You",you:true}]),...found.others].map(p=>face(p,host.me(),host.wear));
  function showFacts(record,versions){
    const rows=[],received=host.received(record);
    const add=(name,value)=>{const dt=make("dt","",name),dd=make("dd");dd.append(value);dd.dir="auto";rows.push(dt,dd);};
    if(received){add("Shared by",received.by);add("You",received.edit===undefined?"can open it":received.edit?"can change it":"can view it");}
    if(record.modified)add("Changed",whenText(record.modified));
    if(host.holds(record))add("Holds",host.holds(record));
    if(versions!==null){
      if(typeof versions==="number"&&versions>0){const link=make("button","drive-link",versions.toLocaleString()+" earlier "+(versions===1?"one":"ones"));link.type="button";link.addEventListener("click",()=>host.versions(record));add("Versions",link);}
      else add("Versions",versions===0?"No earlier ones":versions);
    }
    if(record.kind==="file"&&record.size!==null&&record.size!==undefined)add("Size",formatSize(record.size));
    $("lens-facts").replaceChildren(...rows);
  }
  function showArt(record){
    dropPicture();const art=$("lens-art");art.replaceChildren(typeIcon(fileType(record),host.look(record)));
    if(!hasPicture(record))return;
    const {signal}=run,client=host.client();
    (async()=>{
      for(let n=1;n<6;n++){
        try{
          const blob=await client.picture(host.space(record),record.id,[720,480],signal);if(signal.aborted)return;
          const image=make("img");image.alt="";image.draggable=false;picture=URL.createObjectURL(blob);
          image.addEventListener("load",()=>{if(!signal.aborted)art.replaceChildren(image);},{once:true});image.src=picture;return;
        }catch(error){if(signal.aborted||error?.code!=="busy")return;await new Promise(done=>setTimeout(done,400*n));}
      }
    })();
  }
  // Reads all there is to know about the item. What was read for another one is dropped.
  function load(){
    run.abort();run=new AbortController();data=null;problem="";const record=last=shown(),{signal}=run;
    if(!record){dropPicture();$("lens-facts").replaceChildren();$("lens-art").replaceChildren();show();return;}
    const client=host.client(),old=host.versionsOf(record);
    showArt(record);showFacts(record,old?"Loading…":null);show();
    if(old)client.countVersions(host.space(record),record.id,signal).then(n=>{if(!signal.aborted)showFacts(record,n);},error=>{if(!signal.aborted&&!host.ended(error))showFacts(record,"Could not be read");});
    loadAccess(record,signal);
  }
  async function loadAccess(record,signal){
    try{
      const found=await read(record,signal);if(signal.aborted)return;
      data=found;if(!found)problem="This is too deep in other folders to show.";
    }catch(error){if(signal.aborted||host.ended(error))return;problem="This could not be read. Try again.";}
    show();
  }
  function again(){
    const record=shown();known=new Map();ways=new Map();if(!record)return;
    data=null;problem="";show();loadAccess(record,run.signal);loadFaces();
  }
  function showTrust(record){
    $("lens-trust-of").textContent=record.name;$("lens-trust-share").hidden=!host.may(record).share;
    $("lens-trust-status").textContent=data?"":problem||"Loading…";
    for(const id of ["lens-levels","lens-people","lens-note"])$(id).hidden=!data;
    if(!data)return;
    const found=data;
    $("lens-levels").replaceChildren(...found.levels.map((level,i)=>{
      const line=make("li","drive-level"),text=make("span","drive-level__text"),name=make("strong","",level.name),note=make("span","drive-quiet",level.note),who=make("span","drive-faces");
      name.dir=note.dir="auto";line.dataset.depth=String(Math.min(i,5));text.append(name,note);who.append(...level.marks.slice(0,3).map(m=>face(m,host.me(),host.wear)));
      line.append(typeIcon(level.kind==="folder"?"folder":fileType(record),level.id?host.look({kind:"folder",id:level.id}):null),text,who);return line;
    }));
    const members=host.members(found.space);
    $("lens-people").replaceChildren(
      personLine(members?{name:"Everyone in "+members,id:found.space,role:"Members",why:["This belongs to the space "+members+"."]}:{name:"You",you:true,role:"Owner",why:["It is in your files."]}),
      ...found.others.map(p=>personLine({name:p.name,id:p.id,role:ROLES[p.role],ways:p.ways,person:p})));
    $("lens-note-text").textContent=(found.link?"There is an open link: whoever has it can open this.":"There is no open link.")+" The person who runs this server can reach the files stored on it.";
  }
  function personLine({name,id,you,role,why=[],ways:reasons=[],person}){
    const line=make("li","drive-reach"),body=make("div","drive-reach__body"),head=make("div","drive-reach__head"),title=make("strong","",name);
    title.dir="auto";head.append(title,make("span","drive-quiet",role));body.append(head);
    for(const text of why)body.append(make("p","drive-quiet",text));
    for(const way of reasons){
      const reason=make("p","drive-quiet",way.why);reason.dir="auto";body.append(reason);
      if(!host.client()?.canShare(data.space,way.place))continue;
      const stop=make("button","drive-stop",way.stop);stop.type="button";stop.dir="auto";stop.setAttribute("aria-label",way.stop+" with "+name);
      stop.addEventListener("click",()=>askStop(person,way));body.append(stop);
    }
    line.append(face({name,id,you},host.me(),host.wear),body);return line;
  }
  function askStop(person,way){
    stopping={person,way,space:data.space};
    $("stop-title").textContent=person.kind==="link"?"Delete the link?":way.stop+" with "+person.name+"?";
    $("stop-text").textContent="After this, "+stopQuestion(person,way).replace(/^The /,"the ");$("stop-run").textContent=person.kind==="link"?"Delete":"Stop sharing";
    host.openDialog("stop-dialog");$("stop-keep").focus();
  }
  $("stop-keep").addEventListener("click",()=>$("stop-dialog").close());
  // This comes a moment after the closing. By then the next question may be open.
  $("stop-dialog").addEventListener("close",()=>{if(!$("stop-dialog").open)stopping=null;});
  $("stop-run").addEventListener("click",async()=>{
    const wanted=stopping;if(!wanted)return;
    $("stop-dialog").close();
    const done=await host.change("Stopping…",client=>client.changeAccess(wanted.space,wanted.way.place,{permission:wanted.way.permission}),stopQuestion(wanted.person,wanted.way));
    // Also after a failure: the server knows what is true now.
    if(done!==null){again();if(dialog.open)$(view==="trust"?"lens-trust-title":"lens-name").focus();}
  });

  // The people who can open the folder that is open, beside its name.
  async function loadFaces(){
    faces.abort();faces=new AbortController();const {signal}=faces,record=host.folder(),button=$("folder-faces");button.hidden=true;
    if(!record||!host.client()?.canExplain(host.space(record),record.id))return;
    try{
      const found=await read(record,signal);if(signal.aborted||!found||!found.others.length)return;
      const people=marks(found),text=found.title.replace("open this","open this folder");
      button.replaceChildren(...people.slice(0,3));if(people.length>3){const more=make("span","drive-face drive-face--more","+"+(people.length-3));more.setAttribute("aria-hidden","true");button.append(more);}
      button.setAttribute("aria-label",text);button.title=text;button.hidden=false;
      // On a phone they take some room from the way to the folder, which stays at its end.
      const way=$("folder-crumbs");way.scrollLeft=way.scrollWidth;
    }catch(error){if(!signal.aborted)host.ended(error);}
  }

  // Opening and closing. Over the files it is a dialog of its own; beside them it is a
  // part of the page, which takes no focus away.
  function place(){
    const beside=pinned&&available&&wide();
    if(over()&&(wide()||!available)){const keep=wide();dialog.close();if(keep){pinned=true;return place();}}
    if(beside&&!dialog.open){dialog.setAttribute("open","");shell.toggleAttribute("data-lens",true);load();}
    else if(!beside&&dialog.open&&!over()){dialog.removeAttribute("open");leave();}
    $("lens-toggle").setAttribute("aria-pressed",String(beside));$("lens-toggle").hidden=!available||!wide()&&!host.folder();
  }
  function leave(){
    shell.toggleAttribute("data-lens",false);run.abort();dropPicture();data=null;view="details";item=null;
    $("lens-art").replaceChildren();host.marked(null);
  }
  function remember(){try{localStorage.setItem("drive-details",pinned?"on":"off");}catch{}}
  function open(record,part="details"){
    if(!available)return;
    const same=dialog.open&&shown()?.id===(record??host.folder())?.id;item=record;view=part;
    if(wide()){pinned=true;remember();const was=dialog.open;place();if(was&&!same)load();else show();}
    else if(dialog.open){same?show():load();}
    else{dialog.showModal();host.overlay(true);load();}
    if(part==="trust")$("lens-trust-title").focus();else if(!wide())$("lens-name").focus();
    dialog.scrollTop=0;
  }
  function close(){
    const gone=item;
    if(over()){dialog.close();return;}
    pinned=false;remember();place();host.focus(gone);
  }
  dialog.addEventListener("close",()=>{
    if(!dialog.hasAttribute("open")){const gone=item;leave();host.focus(gone);}
    host.overlay(false);
  });
  // Back leads from the reasons to the details, and only from there to the files.
  const back=()=>{if(view!=="trust")return false;view="details";show();$("lens-access").focus();return true;};
  dialog.addEventListener("cancel",event=>{if(event.target===dialog&&back())event.preventDefault();});
  narrow.addEventListener("change",()=>place());
  $("lens-toggle").addEventListener("click",()=>{if(wide()&&dialog.open){close();$("lens-toggle").focus();}else open(null);});
  $("folder-faces").addEventListener("click",()=>open(null,"trust"));
  for(const id of ["lens-close","lens-leave","lens-trust-close"])$(id).addEventListener("click",close);
  $("lens-back").addEventListener("click",back);
  $("lens-access").addEventListener("click",()=>{if(problem&&!data){again();return;}view="trust";show();dialog.scrollTop=0;$("lens-trust-title").focus();});
  $("lens-open").addEventListener("click",()=>host.open(shown()));
  for(const id of ["lens-share","lens-trust-share"])$(id).addEventListener("click",()=>host.share(shown()));
  $("lens-download").addEventListener("click",()=>host.download(shown()));
  $("lens-star").addEventListener("click",()=>host.star(shown()));
  for(const id of ["lens-more","lens-menu"])$(id).addEventListener("click",event=>host.menu($(id),shown(),event));
  dialog.addEventListener("keydown",event=>{if(event.key==="Escape"&&!over()&&!event.defaultPrevented){event.preventDefault();if(!back())close();}});
  return Object.freeze({
    open,close,over,again,back,
    beside:()=>dialog.open&&!over(),
    shows:id=>dialog.open&&item?.id===id,
    // A listing is about to be read. Rights may be others by then.
    forget(){known=new Map();ways=new Map();faces.abort();$("folder-faces").hidden=true;stale=true;},
    // The files on the page are others now, or have changed.
    listed(records){
      const again=stale;stale=false;if(again)loadFaces();
      if(!dialog.open)return;
      const now=item?records.find(r=>r.id===item.id)??null:null;
      if(over()&&(item?!now:last&&host.folder()?.id!==last.id)){dialog.close();return;}
      item=now;const next=shown();
      if(!again&&last&&next&&["id","modified","name","size"].every(k=>last[k]===next[k]))show();else load();
    },
    controls(on,locked){
      available=on;place();
      dialog.querySelectorAll("button").forEach(b=>{if(!["lens-close","lens-leave","lens-back","lens-trust-close","lens-access"].includes(b.id))b.disabled=locked;});
      $("folder-faces").disabled=locked;
    },
    reset(){available=false;if(over())dialog.close();place();item=last=data=null;known=new Map();ways=new Map();faces.abort();$("folder-faces").hidden=true;$("folder-faces").replaceChildren();$("lens-people").replaceChildren();$("lens-levels").replaceChildren();$("lens-facts").replaceChildren();$("lens-name").textContent="";$("lens-where").textContent="";$("lens-trust-of").textContent="";},
  });
}
