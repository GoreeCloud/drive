// SPDX-License-Identifier: Apache-2.0
// Which programs may work in the whole Drive. The owner lets each one in and ends it
// here. The server decides; this shows what it says, also after every change.
import {glyph} from "./icons.mjs";
const SVG="http://www.w3.org/2000/svg";
const NEVER=[["users","Share your files, or let anybody in"],["trash","Empty your trash, or delete anything for good"],["key","Sign in as you, or change your account"]];
const RIGHTS={view:"Reads everything in your Drive and changes nothing",edit:"Reads and changes everything in your Drive",other:"Can open your Drive"};
const make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
const icon=(name,size)=>{const s=make("span");s.dataset.icon=name;s.innerHTML=glyph(name,size);s.setAttribute("aria-hidden","true");return s;};
const tile=(inside,size=26)=>{const s=make("span","drive-program__tile");s.toggleAttribute("data-in",inside);s.append(icon("plug",size));s.setAttribute("aria-hidden","true");return s;};
// The way from Drive to each program: whole when it is in, broken when it is not.
export function branches(height,rows,width=92){
  const middle=height/2;
  return rows.map(({y,inside})=>({inside,d:"M0 "+middle+"H22C"+width*.62+" "+middle+" "+width*.3+" "+y+" "+(width-14)+" "+y+"H"+width}));
}
function drawing(height,rows,width){
  const svg=document.createElementNS(SVG,"svg");
  for(const [name,value] of [["width",width],["height",height],["viewBox","0 0 "+width+" "+height],["aria-hidden","true"]])svg.setAttribute(name,value);
  for(const {d,inside} of branches(height,rows,width)){const path=document.createElementNS(SVG,"path");path.setAttribute("d",d);path.setAttribute("class",inside?"drive-program__line":"drive-program__line drive-program__line--none");svg.append(path);}
  return svg;
}
export function createPrograms({$,host,say,changed}){
  let list=null,asked=null,round=0,drawn=null;
  const inside=()=>(list??[]).filter(p=>p.permission);
  // Quietly asks the server. Whoever has no program sees nothing of this page.
  async function load(){
    const mine=++round;let found;
    try{found=await host.programs();}catch{return;}
    if(mine!==round||!found)return;
    list=found;changed();
  }
  function picture(rows){
    const box=make("div","drive-ways"),mark=make("img","drive-ways__mark"),way=make("span","drive-ways__lines"),all=make("ul","drive-ways__list");
    mark.src="./brand/app-icon.svg";mark.alt="";all.setAttribute("aria-label","Programs");
    for(const p of rows){
      const row=make("li","drive-program"),words=make("span","drive-program__words"),name=make("strong","",p.name),b=make("button","gc-button gc-button--round"+(p.permission?" gc-button--outline":""),p.permission?"End access":"Let in");
      name.dir="auto";words.append(name,make("span","drive-quiet",p.permission?RIGHTS[p.role]??RIGHTS.other:"Sees nothing yet"));
      b.type="button";b.dataset.program=p.id;b.setAttribute("aria-label",p.permission?"End the access of "+p.name:"Let "+p.name+" in");b.addEventListener("click",()=>p.permission?askEnd(p):askIn(p));
      row.append(tile(!!p.permission),words,b);all.append(row);
    }
    // Each line ends at its row, however high the words make it.
    drawn?.disconnect();drawn=new ResizeObserver(()=>{
      const height=all.offsetHeight;if(!height)return;
      way.replaceChildren(drawing(height,[...all.children].map((row,i)=>({y:row.offsetTop+row.offsetHeight/2,inside:!!rows[i].permission})),92));
    });drawn.observe(all);
    box.append(mark,way,all);return box;
  }
  function page(part,signal){
    const never=make("ul","drive-never"),kept=make("p","drive-quiet drive-never__kept"),keeps=days=>{kept.textContent="What a program deletes goes to your trash. When it replaces a file, the earlier version is kept"+(days?" for "+days.toLocaleString()+(days===1?" day":" days"):"")+".";};
    for(const [name,text] of NEVER){const line=make("li");line.append(icon(name,22),make("span","",text));never.append(line);}
    keeps(null);host.versionDays().then(days=>{if(!signal.aborted)keeps(days);});
    return ["A program of yours can work in your whole Drive, with a key instead of a password. It gets in only when you let it in here.",
      list?.length?picture(list):make("p","","There is no program to let in."),part("What a program can never do",never,kept)];
  }
  function askIn(program){
    asked=program;$("program-title").textContent="Let "+program.name+" into your Drive?";$("program-form").reset();$("program-problem").textContent="";
    $("program-way").replaceChildren(drawing(56,[{y:28,inside:false}],70));$("program-tile").replaceChildren(tile(false,28));
    host.openDialog("program-ask");$("program-title").focus();
  }
  function askEnd(program){
    asked=program;$("program-end-title").textContent="End the access of "+program.name+"?";$("program-end-problem").textContent="";
    host.openDialog("program-end");$("program-keep").focus();
  }
  // Sends one answer. The question stays open until the server says how it is now.
  async function answer(dialog,run,problem,send,done){
    const program=asked;if(!program||run.disabled)return;
    run.disabled=true;$(problem).textContent="";const mine=++round;
    try{
      const found=await send(program);if(!found||mine!==round)return;
      list=found;asked=null;$(dialog).close();changed(true);say(done(program));
      [...$("settings-body").querySelectorAll("[data-program]")].find(b=>b.dataset.program===program.id)?.focus({preventScroll:true});
    }catch(error){
      if(asked!==program)say(error.message);else $(problem).textContent=error.message;
      if(error.code==="uncertain")load();
    }finally{run.disabled=false;}
  }
  $("program-form").addEventListener("submit",event=>{
    event.preventDefault();const role=new FormData($("program-form")).get("program-role");
    answer("program-ask",$("program-run"),"program-problem",p=>host.letIn(p.id,role),p=>p.name+" can use your Drive now");
  });
  $("program-end-run").addEventListener("click",()=>answer("program-end",$("program-end-run"),"program-end-problem",p=>host.endAccess(p.permission),p=>p.name+" is out"));
  for(const id of ["program-ask","program-end"])$(id).addEventListener("close",()=>{asked=null;});
  return Object.freeze({load,page,known:()=>!!list?.length,summary:()=>{const n=inside().length;return n?n.toLocaleString()+" of "+list.length.toLocaleString()+" let in":"None let in";},
    leave(){drawn?.disconnect();drawn=null;},
    reset(){round++;list=asked=null;drawn?.disconnect();drawn=null;for(const id of ["program-ask","program-end"])if($(id).open)$(id).close();for(const id of ["program-title","program-end-title","program-problem","program-end-problem"])$(id).textContent="";}});
}
