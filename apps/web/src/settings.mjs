// SPDX-License-Identifier: Apache-2.0
// The settings: a list of parts at the side and one part beside it. Where there is no
// room for both, the list is a page of its own and leads to the parts.
import {glyph} from "./icons.mjs";
import {ORDERS} from "./organize.mjs";
import {createTrash} from "./trash.mjs";
import {createAnalytics} from "./analytics-page.mjs";
import {SAME,LIMITS,reportText,shortRevision,matches} from "./prefs.mjs";
import {createPrograms} from "./programs.mjs";
import {initials} from "./details.mjs";
import {QUESTIONS,STOPPED,PROBLEMS,NEWS,LICENSES} from "./words.mjs";
const REPO="https://github.com/GoreeCloud/drive";
const make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
const icon=(name,size=22)=>{const s=make("span");s.dataset.icon=name;s.innerHTML=glyph(name,size);s.setAttribute("aria-hidden","true");return s;};
const PARTS={profile:{group:"You",icon:"user",title:"Profile"},files:{group:"Drive",icon:"folder",title:"Files and folders"},analytics:{group:"Drive",icon:"chart",title:"Analytics"},trash:{group:"Drive",icon:"trash",title:"Trash"},programs:{group:"Safety",icon:"plug",title:"Programs"},ai:{group:"More",icon:"sparkle",title:"AI"},support:{group:"More",icon:"help",title:"Support"},about:{group:"More",icon:"info",title:"About"}};
// Pages that a part leads to.
const BELOW={repeated:{of:"analytics",title:"Files that are here more than once"},questions:{of:"support",title:"Questions and answers",list:QUESTIONS},stopped:{of:"support",title:"When a transfer stops",list:STOPPED},problems:{of:"support",title:"Known problems",list:PROBLEMS},
  news:{of:"about",title:"What is new",list:NEWS},licenses:{of:"about",title:"Licenses and thanks",list:LICENSES}};
// Everything that can be found. row: where the page scrolls to.
const FINDABLE=[["profile","photo","Your photo","","picture face avatar letters"],["profile","name","Name","","account"],["files","tiles","Open folders as","List or tiles","view grid look"],["files","space","Space between rows","Roomy or compact","density small"],["files","sort","Sort by","","order date size"],["analytics",null,"Analytics","","space used storage largest files statistics duplicates twice months"],["trash",null,"Trash","","deleted bring back restore empty bin"],["files","turn","Other way round","","order reverse"],["files","folders","Folders first","","order"],["files","ends","Show the end of file names","","extension pdf jpg type"],
  ["files","ask","Ask before moving to the trash","","delete confirm"],["files","same","When a name exists already","","upload replace duplicate copy version"],["files","days","Earlier versions","","history restore days"],
  ["programs",null,"Programs","","key access let in end backup robot service"],
  ["ai",null,"AI","","GoreeCloud AI OpenRouter assistant key"],["support","report","Report a problem","","bug error help"],["support","first","First steps","Setup guide and tips","tour tutorial"],["questions",null,"Questions and answers","","help faq"],["stopped",null,"When a transfer stops","","upload download resume"],["problems",null,"Known problems","","bug"],["support","security","Report a security problem","","vulnerability private"],["support","suggest","Suggest something","","idea feature"],
  ["about","version","Version","","revision build update"],["news",null,"What is new","","changes"],["about","source","Source code","","github"],["licenses",null,"Licenses and thanks","","open source"],["about","server","Status of your server","","online working"]].map(([page,row,title,text,more])=>({page,row,title,text,more}));

export function createSettings({$,prefs,host,build}){
  const root=$("settings"),nav=$("settings-nav"),menu=$("settings-menu"),field=$("settings-find"),body=$("settings-body"),title=$("settings-part"),narrow=matchMedia("(max-width:1020px)");
  let page=null,open=false,opener=null,draft={what:"",before:"",add:true},checks=new AbortController(),news=null;
  const say=text=>{$("settings-said").textContent="";$("settings-said").textContent=text;};

  // Programs are there only for whoever has one to let in.
  const programs=createPrograms({$,host,say,changed(now=false){
    if(!open)return;
    const focused=menu.contains(document.activeElement)?document.activeElement.id:"";list();if(focused)$(focused)?.focus({preventScroll:true});
    if(page==="programs"&&(now||!$("program-ask").open&&!$("program-end").open)){const had=body.contains(document.activeElement)?document.activeElement.dataset.program:null;draw();if(had)[...body.querySelectorAll("[data-program]")].find(b=>b.dataset.program===had)?.focus({preventScroll:true});}
  }}),there=name=>name!=="programs"||programs.known()||page==="programs";

  // Rows
  function row(name,heading,text="",right=null,{lead=null}={}){
    const line=make("div","drive-set"),words=make("div","drive-set__words"),head=make("strong","",heading);head.id="set-"+name;words.append(head);
    if(text){const t=make("span","drive-quiet",text);t.id="set-"+name+"-text";words.append(t);}
    line.dataset.row=name;if(lead)line.append(lead);line.append(words);if(right)line.append(right);return line;
  }
  function toggle(name,heading,text,on,set){
    const label=make("label","gc-switch drive-set__switch"),box=make("input");box.type="checkbox";box.setAttribute("role","switch");box.checked=on;box.setAttribute("aria-label",heading);
    box.addEventListener("change",()=>set(box.checked));label.append(box);const line=row(name,heading,text,label);if(text)box.setAttribute("aria-describedby","set-"+name+"-text");return line;
  }
  function either(name,heading,text,choices,now,set){
    const group=make("fieldset","drive-seg drive-set__seg"),legend=make("legend","drive-hidden",heading);group.append(legend);
    for(const [value,label] of Object.entries(choices)){
      const l=make("label"),input=make("input");input.type="radio";input.name="set-choice-"+name;input.value=value;input.checked=value===now;
      input.addEventListener("change",()=>{if(input.checked)set(value);});l.append(input,make("span","",label));group.append(l);
    }
    return row(name,heading,text,group);
  }
  function choose(name,heading,text,choices,now,set){
    const box=make("label","drive-set__choose"),select=make("select");select.append(...Object.entries(choices).map(([value,label])=>new Option(label,value,false,value===now)));
    select.setAttribute("aria-label",heading);if(text)select.setAttribute("aria-describedby","set-"+name+"-text");select.addEventListener("change",()=>set(select.value));box.append(select,icon("chevronDown",18));return row(name,heading,text,box);
  }
  // A row that leads somewhere is one large button or link.
  function go(name,heading,text,act){
    const line=make(typeof act==="string"?"a":"button","drive-set drive-set--go"),words=make("span","drive-set__words");words.append(make("strong","",heading));if(text)words.append(make("span","drive-quiet",text));
    line.dataset.row=name;line.id="settings-"+name;
    if(typeof act==="string"){line.href=act;line.target="_blank";line.rel="noopener noreferrer";words.append(make("span","drive-hidden","Opens in a new tab"));}else{line.type="button";line.addEventListener("click",act);}
    line.append(words,icon(typeof act==="string"?"external":"chevronRight",20));return line;
  }
  const button=(text,act,kind="")=>{const b=make("button","gc-button gc-button--round"+(kind?" gc-button--"+kind:""),text);b.type="button";b.addEventListener("click",act);return b;};
  const plain=(text,act)=>{const b=make("button","drive-set__plain",text);b.type="button";b.addEventListener("click",act);return b;};
  const part=(heading,...lines)=>{const s=make("section","drive-set__part");if(heading)s.append(make("h3","",heading));s.append(...lines.filter(Boolean));return s;};
  const paragraph=(text,name="drive-quiet")=>make("p",name,text);

  const trash=createTrash({host:host.trash}),analytics=createAnalytics({host:{...host.analytics,show:name=>show(name)}});
  const set=(name,value)=>{prefs.set(name,value);host.changed(name);};
  const pages={
    profile(){
      const box=make("div","drive-faces2"),input=make("input"),{signal}=checks,mine=host.profile;input.type="file";input.accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/*";input.hidden=true;box.setAttribute("role","radiogroup");box.setAttribute("aria-label","Your photo");
      const card=(value,heading,text,art,act)=>{const b=make("button","drive-faces2__card"),words=make("span");b.type="button";b.dataset.value=value;b.setAttribute("role","radio");b.setAttribute("aria-checked","false");words.append(make("strong","",heading),make("span","drive-quiet",text));b.append(art,words);b.addEventListener("click",act);return b;};
      const face=make("span","drive-faces2__art"),letters=make("span","drive-faces2__art drive-faces2__letters",initials(mine.name()||"You")),again=plain("Choose another photo",()=>input.click());face.innerHTML=glyph("user",34);again.hidden=true;
      const show=async()=>{const has=await mine.has();if(signal.aborted)return;for(const b of box.children)b.setAttribute("aria-checked",String((b.dataset.value==="own")===has));again.hidden=!has;if(has){delete face.dataset.photo;await mine.wear(face,"me");}else{delete face.dataset.photo;face.innerHTML=glyph("camera",34);}};
      input.addEventListener("change",async()=>{const [file]=input.files;input.value="";if(file&&await mine.choose(file))await show();});
      box.append(card("own","A photo only for Drive","Choose one and cut it to fit",face,async()=>{if(!await mine.has())input.click();}),card("letters","Your letters","No photo",letters,async()=>{if(await mine.has()&&await mine.remove())await show();}));show();
      const photo=part("Your photo",box,again,input,paragraph("The photo in GoreeCloud Identity cannot be used here yet, because Identity does not hand it to other apps."));photo.dataset.row="photo";
      return ["How others see you when you share something.",photo,part("About you",row("name","Name",(mine.name()||"Not known")+". It comes from the page where you sign in and is changed there"))];
    },
    files(){
      const days=make("span","drive-set__fixed");days.innerHTML=glyph("lock",20);days.setAttribute("role","img");days.setAttribute("aria-label","Cannot be changed here");
      const kept=row("days","Earlier versions","Set by the person who runs this server",days),{signal}=checks;
      host.versionDays().then(n=>{if(!signal.aborted)kept.querySelector(".drive-quiet").textContent=(n?"Kept for "+n.toLocaleString()+(n===1?" day":" days"):"Kept until the file is deleted")+". Set by the person who runs this server";});
      return ["How your files look and behave in this browser.",
        part("Showing files",either("tiles","Open folders as","",{list:"List",grid:"Tiles"},host.tiles()?"grid":"list",v=>host.setTiles(v==="grid")),
          either("space","Space between rows","Compact shows more files at once",{roomy:"Roomy",compact:"Compact"},prefs.get("space"),v=>set("space",v)),
          choose("sort","Sort by","For every folder without an order of its own",ORDERS,prefs.get("sort"),v=>set("sort",v)),
          toggle("turn","Other way round","",prefs.get("turn"),v=>set("turn",v)),
          toggle("folders","Folders first","",prefs.get("folders"),v=>set("folders",v)),
          toggle("ends","Show the end of file names","For example .pdf or .jpg",prefs.get("ends"),v=>set("ends",v))),
        part("Changing files",toggle("ask","Ask before moving to the trash","You can bring things back from there",prefs.get("ask"),v=>set("ask",v)),
          choose("same","When a name exists already","For uploads. A new version keeps the older file",SAME,prefs.get("same"),v=>set("same",v)),kept)];
    },
    analytics(){return analytics.page(checks.signal);},repeated(){return analytics.repeated();},
    trash(){return trash.page($("settings-tools"));},
    programs(){return programs.page(part,checks.signal);},
    ai(){
      const picture=make("div","drive-set__way"),end=(name,label,on)=>{const n=make("div"),slot=make("span","drive-set__slot");slot.toggleAttribute("data-on",on);slot.append(name);n.append(slot,make("strong","",label));return n;};
      const mark=make("img");mark.src="./brand/app-icon.svg";mark.alt="";picture.append(end(mark,"Your Drive",true),make("span","drive-set__line"),end(icon("sparkle",27),"Nothing connected",false));picture.setAttribute("role","img");picture.setAttribute("aria-label","Your Drive is connected to no AI.");
      return ["Drive works completely without it. Nothing is sent anywhere.",picture,
        paragraph("Drive has no AI features yet, so it asks for no address and no key. When there are some, they stay off until you connect one of these yourself:",""),
        part("",row("server-ai","GoreeCloud AI server","The one you run yourself, with its address and a token"),row("openrouter","OpenRouter","With your own key. Some models cost money")),
        paragraph("It will never move, change, share or delete a file by itself.")];
    },
    support(){
      const what=make("input","gc-input"),before=make("textarea","gc-input drive-set__area"),label=(name,text,node)=>{const f=make("div","gc-field"),l=make("label","",text);node.id="report-"+name;l.htmlFor=node.id;f.append(l,node);return f;};
      what.type="text";what.maxLength=LIMITS.what;what.value=draft.what;what.addEventListener("input",()=>{draft.what=what.value;what.removeAttribute("aria-invalid");missing.textContent="";});
      before.rows=3;before.maxLength=LIMITS.before;before.value=draft.before;before.addEventListener("input",()=>{draft.before=before.value;});
      const missing=make("span","gc-field__error");missing.id="report-missing";missing.setAttribute("role","alert");what.setAttribute("aria-describedby",missing.id);
      const ready=act=>()=>{if(!draft.what.trim()){missing.textContent="Say in a few words what went wrong.";what.setAttribute("aria-invalid","true");what.focus();return;}act();};
      const first=label("what","What went wrong?",what);first.append(missing);
      const tools=make("div","drive-actions");const see=button("See the report",ready(showReport)),save=button("Save as a file",ready(saveReport),"secondary");see.id="report-see";save.id="report-save";tools.append(see,save);
      const report=part("Report a problem",first,label("before","What did you do before that?",before),toggle("add","Add the versions of Drive and the browser","No file names, no addresses",draft.add,v=>{draft.add=v;}),tools,
        paragraph("Drive cannot send it by itself yet. Give the file to the person who runs this server. Nothing is made public."));report.dataset.row="report";
      const help=part("Help",go("first","First steps","Show the setup and tips again",()=>{close();host.firstSteps();}),go("questions","Questions and answers","",()=>show("questions")),go("stopped","When a transfer stops","",()=>show("stopped")),go("problems","Known problems",PROBLEMS.length+" in this version",()=>show("problems")));
      const elsewhere=part("Elsewhere",go("security","Report a security problem","Private, on GitHub",REPO+"/security/advisories/new"),go("suggest","Suggest something","Public, on GitHub",REPO+"/issues/new")),side=make("div");side.append(help,elsewhere);
      const both=make("div","drive-set__two");both.append(report,side);return ["",both];
    },
    about(){
      const short=shortRevision(build.revision),built=build.built?new Date(build.built).toLocaleDateString(undefined,{dateStyle:"long"}):null,version=short?"Revision "+short+(built?", "+built:""):"Not built from a known revision";
      const copy=plain("Copy",async()=>{try{await navigator.clipboard.writeText("GoreeCloud Drive on the web, development version, "+version);say("Copied");copy.textContent="Copied";}catch{say("This browser did not allow copying.");copy.textContent="Not copied";}});
      const fresh=row("newest","Checking…","Asking this server",plain("Check again",()=>look(true))),state=row("server","Status of your server","Asking…",make("span","drive-set__fixed"));
      const look=async(again=false)=>{
        const {signal}=checks;if(again||!news)news=await host.newest().then(found=>({found,at:new Date()}));if(signal.aborted)return;
        const {found,at}=news,time=at.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"}),old=found&&found.revision!==build.revision;
        fresh.querySelector("strong").textContent=!found?"The server did not answer":old?"A newer version is ready":"Up to date";fresh.querySelector(".drive-quiet").textContent=old?"Loading it takes a moment":"Checked today, "+time;
        fresh.querySelector("button").replaceWith(old?plain("Load it",()=>host.reload()):plain("Check again",()=>look(true)));if(again)say(fresh.querySelector("strong").textContent);
      };
      const ask=async()=>{
        const {signal}=checks,works=await host.serverWorks();if(signal.aborted)return;
        state.querySelector(".drive-quiet").textContent=works?"Working. It answered just now":"It did not answer. Your files are not lost by that";const sign=state.querySelector(".drive-set__fixed");sign.dataset.kind=works?"good":"bad";sign.innerHTML=glyph(works?"check":"alert",22);
      };
      look();ask();
      return ["All your files, in one private place.",part("",row("version","Development version",version,copy),fresh,go("news","What is new","",()=>show("news")),go("source","Source code","GoreeCloud/drive on GitHub"+(short?", revision "+short:""),REPO+(short?"/tree/"+build.revision:"")),
        go("licenses","Licenses and thanks","Apache 2.0. Built on OpenCloud",()=>show("licenses")),state),paragraph("Drive collects nothing about how you use it.")];
    },
  };
  function below({list}){
    const box=make("dl","drive-set__list");
    for(const [heading,text,link] of list){
      const words=make("dd","",text);if(link){const a=make("a","drive-link","Read the license");a.href=link;a.target="_blank";a.rel="noopener noreferrer";words.append(" ",a);}
      box.append(make("dt","",heading),words);
    }
    return box;
  }
  // The report
  const text=()=>reportText({...draft,build,agent:draft.add?navigator.userAgent:null});
  function showReport(){$("report-text").textContent=text();$("report-copy").textContent="Copy";host.openDialog("report-dialog");$("report-text").scrollTop=0;}
  function saveReport(){host.save(new Blob([text()],{type:"text/plain"}),"GoreeCloud Drive report.txt");say("Saved");}
  $("report-keep").addEventListener("click",saveReport);
  $("report-copy").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(text());$("report-copy").textContent="Copied";}catch{$("report-copy").textContent="Not copied";}});

  // The list, and what is found in it
  const summary={profile:()=>"Your photo and name",files:()=>(host.tiles()?"Tiles":"List")+", "+ORDERS[prefs.get("sort")].replace(/^[A-Z]/,c=>c.toLowerCase()),analytics:()=>analytics.summary(),trash:()=>"Bring back what you deleted",programs:()=>programs.summary(),ai:()=>"Off",support:()=>"Help and reporting a problem",about:()=>shortRevision(build.revision)?"Revision "+shortRevision(build.revision):"Development version"};
  function item(label,note,act,{sign=null,current=false,id=""}={}){
    const b=make("button","drive-set__item"),words=make("span");b.type="button";if(id)b.id=id;if(sign)b.append(icon(sign,21));words.append(make("span","drive-set__name",label));if(note)words.append(make("span","drive-quiet",note));b.append(words);
    if(current)b.setAttribute("aria-current","page");b.addEventListener("click",act);return b;
  }
  function list(){
    const query=field.value.trim();
    if(query){
      const found=FINDABLE.filter(e=>there(e.page)&&matches(e,query));
      menu.replaceChildren(...found.map(e=>item(e.title,(PARTS[e.page]??PARTS[BELOW[e.page].of]).title,()=>{const {row:name}=e;field.value="";show(e.page,name);})));
      if(!found.length)menu.append(paragraph("No setting has this name"));say(found.length?found.length+(found.length===1?" setting":" settings"):"No setting has this name");return;
    }
    const nodes=[];let group="";const at=BELOW[page]?.of??page;
    for(const [name,p] of Object.entries(PARTS)){if(!there(name))continue;if(p.group!==group){group=p.group;nodes.push(make("h2","",group));}nodes.push(item(p.title,narrow.matches?summary[name]():"",()=>show(name),{sign:p.icon,current:!narrow.matches&&name===at,id:"settings-go-"+name}));}
    menu.replaceChildren(...nodes);
  }
  function draw(){
    root.dataset.page=page??"";nav.hidden=narrow.matches&&!!page;$("settings-page").hidden=!page;
    checks.abort();checks=new AbortController();programs.leave();trash.leave();list();if(!page){body.replaceChildren();return;}
    const sub=BELOW[page],p=sub??PARTS[page];$("settings-back").hidden=!sub&&!narrow.matches;$("settings-back").setAttribute("aria-label",sub?"Back to "+PARTS[sub.of].title:"Back to the list of settings");
    $("settings-art").hidden=page!=="about";title.textContent=page==="ai"?"AI is off":page==="about"?"GoreeCloud Drive":p.title;
    if(sub?.list){$("settings-lead").textContent="";body.replaceChildren(below(sub));}
    else{const [lead,...nodes]=pages[page]();$("settings-lead").textContent=lead;body.replaceChildren(...nodes);}
  }
  function show(next,name=null,focus=true){
    page=next;draw();host.moved();
    const line=name?body.querySelector('[data-row="'+name+'"]'):null;
    if(line){line.scrollIntoView({block:"center"});line.dataset.found="";(line.matches("a,button")?line:line.querySelector("input,select,button"))?.focus({preventScroll:true});}
    else{host.toTop();if(focus)(page?title:$("settings-title")).focus({preventScroll:true});}
  }
  function start(next=null){
    if(open)return;
    open=true;opener=document.activeElement;field.value="";root.hidden=false;host.shell(true);show(next??(narrow.matches?null:"files"));programs.load();
  }
  function close(focus=false){
    if(!open)return;
    open=false;page=null;checks.abort();programs.leave();trash.leave();root.hidden=true;body.replaceChildren();menu.replaceChildren();host.shell(false);
    if(focus&&opener?.isConnected&&opener.checkVisibility())opener.focus({preventScroll:true});opener=null;
  }
  // One step back. False if that leads out of the settings.
  function back(){
    if(BELOW[page]){const from=page;show(BELOW[page].of,from);return true;}
    if(narrow.matches&&page){const from=page;show(null);$("settings-go-"+from)?.focus();return true;}
    return false;
  }
  $("settings-back").addEventListener("click",()=>{if(!back())close(true);});
  $("settings-leave").addEventListener("click",()=>close(true));
  field.addEventListener("input",list);
  field.addEventListener("keydown",event=>{if(event.key==="Escape"&&field.value){event.preventDefault();field.value="";list();}else if(event.key==="Enter"){event.preventDefault();if(field.value.trim())menu.querySelector("button")?.click();}else if(event.key==="ArrowDown"){event.preventDefault();menu.querySelector("button")?.focus();}});
  menu.addEventListener("keydown",event=>{const step={ArrowDown:1,ArrowUp:-1}[event.key];if(!step)return;event.preventDefault();const all=[...menu.querySelectorAll("button")],next=all.indexOf(document.activeElement)+step;(next<0?field:all[Math.min(next,all.length-1)]).focus();});
  narrow.addEventListener("change",()=>{if(!open)return;if(!narrow.matches&&!page)page="files";draw();});
  return Object.freeze({on:()=>open,open:start,close,back,reset(){close();programs.reset();analytics.reset();draft={what:"",before:"",add:true};news=null;$("report-text").textContent="";}});
}
