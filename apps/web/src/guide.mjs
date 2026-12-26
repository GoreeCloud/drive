// SPDX-License-Identifier: Apache-2.0
// The setup guide at the first use, and tips beside real controls. Both can be
// skipped and seen again. What was seen is kept in this browser only, for each
// account under a name that tells nothing about it.
import {createMemory,nextTip,placeTip} from "./first.mjs";
import {fileType,typeIcon} from "./icons.mjs";
const STEPS=4;
// Files that exist only in the picture of the second step.
const SAMPLE=[["House","folder","December 2",""],["Photos","folder","Yesterday",""],["Budget.xlsx","file","Today, 8:40 AM","48 KB"],["Floor plan.pdf","file","Today, 9:12 AM","4.2 MB"],["Oak and sage.jpg","file","December 19","3.1 MB"],["Paint list.docx","file","December 21","22 KB"]];
const TIPS={
  new:{target:()=>"#new-button",title:"Everything starts here",text:{fine:"Press New to add files, a whole folder or an empty one. You can also drop files anywhere on the page.",coarse:"Tap New to add files, a whole folder or an empty one."}},
  more:{target:()=>"#entries .drive-manage",title:"More for every file",text:{fine:"Press the dots, or right-click the file: details, sharing, moving and more.",coarse:"Tap the dots for details, sharing, moving and more. Hold a file to choose several."}},
  access:{target:()=>"#lens-access",title:"No guessing who sees it",text:{fine:"Press here to see each person who can open this file, why, and how to stop it.",coarse:"Tap here to see each person who can open this file, why, and how to stop it."}},
};
export function createGuide({$,host,store}){
  const dialog=$("guide"),tip=$("tip"),ring=$("tip-ring"),memory=createMemory(store),coarse=matchMedia("(pointer:coarse)");
  let step=1,owner=null,asked=false,shown=null,frame=0,due=null;
  const pages=[...dialog.querySelectorAll("[data-step]")];

  // The guide
  function preview(){
    const list=$("guide-sample"),grid=host.tiles();list.dataset.view=grid?"grid":"list";
    list.replaceChildren(...SAMPLE.map(([name,kind,when,size])=>{
      const line=document.createElement("div");line.append(typeIcon(fileType({name,kind})),...[name,when,size].map(t=>{const s=document.createElement("span");s.textContent=t;return s;}));return line;
    }));
    for(const [id,on] of [["guide-list",!grid],["guide-tiles",grid]]){$(id).setAttribute("aria-checked",String(on));$(id).tabIndex=on?0:-1;}
  }
  function show(focus=true){
    for(const page of pages)page.hidden=Number(page.dataset.step)!==step;
    dialog.dataset.at=String(step);dialog.setAttribute("aria-labelledby","guide-title-"+step);
    $("guide-back").hidden=step===1;$("guide-skip").textContent=step===STEPS?"Do this later":"Skip the guide";
    $("guide-next").firstElementChild.textContent=step===1?"Start":step===STEPS?"Open Drive":"Next";
    $("guide-count").textContent="Step "+step+" of "+STEPS;
    $("guide-bar").setAttribute("width",String(Math.round(64*step/STEPS)));
    [...$("guide-lights").children].forEach((light,i)=>{light.dataset.light=i+1===step?"now":i+1<step?"done":"";});
    preview();dialog.scrollTop=0;if(focus)$("guide-title-"+step).focus();
  }
  function open(at=1){
    if(dialog.open)return;
    hideTip();step=at;dialog.showModal();show();host.overlay();
  }
  function end(){memory.set(owner,"guide","done");if(dialog.open)dialog.close();}
  dialog.addEventListener("close",()=>{host.overlay();host.focus();look();});
  // Escape and the Back button of a phone lead one step back, and out from the first.
  // What was reached is kept: the guide goes on there the next time.
  const back=()=>{if(step===1){end();return false;}go(step-1);return true;};
  const go=to=>{step=to;memory.set(owner,"guide",String(step));show();};
  dialog.addEventListener("cancel",event=>{if(event.target!==dialog)return;if(step>1){event.preventDefault();back();}else memory.set(owner,"guide","done");});
  $("guide-back").addEventListener("click",back);
  $("guide-next").addEventListener("click",()=>{if(step===STEPS)end();else go(step+1);});
  $("guide-skip").addEventListener("click",end);
  const view=grid=>{host.setTiles(grid);preview();};
  $("guide-list").addEventListener("click",()=>view(false));$("guide-tiles").addEventListener("click",()=>view(true));
  $("guide-view").addEventListener("keydown",event=>{if(!["ArrowDown","ArrowUp","ArrowLeft","ArrowRight"].includes(event.key))return;event.preventDefault();view(!host.tiles());$(host.tiles()?"guide-tiles":"guide-list").focus();});
  for(const id of ["guide-choose","guide-folder"])$(id).addEventListener("click",()=>{end();host.choose(id==="guide-folder");});

  // The tips. One at a time, only while its control can be seen and used.
  const targetOf=name=>[...document.querySelectorAll(TIPS[name].target())].find(e=>e.checkVisibility()&&!e.disabled&&inside(e)&&reachable(e))??null;
  // What lies under an open dialog can be seen but not used.
  const reachable=e=>{const over=document.querySelector("dialog:modal");return !over||over.contains(e);};
  function inside(element){const r=element.getBoundingClientRect();return r.width>0&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth;}
  const seen=()=>memory.get(owner,"tips").split(" ").filter(Boolean);
  function look(){clearTimeout(due);due=setTimeout(()=>{
    if(!owner&&!asked||dialog.open||!host.calm())  {if(shown)hideTip();return;}
    if(shown)return;
    const name=nextTip(Object.keys(TIPS),seen(),n=>!!targetOf(n));if(name)showTip(name);
  },450);}
  function showTip(name){
    const target=targetOf(name),done=seen();if(!target)return;
    shown={name,target,described:target.getAttribute("aria-describedby")};
    $("tip-title").textContent=TIPS[name].title;$("tip-text").textContent=TIPS[name].text[coarse.matches?"coarse":"fine"];
    const all=Object.keys(TIPS),at=all.filter(t=>done.includes(t)).length;
    $("tip-lights").replaceChildren(...all.map((_,i)=>{const l=document.createElement("span");l.dataset.light=i===at?"now":i<at?"done":"";return l;}));
    $("tip-count").textContent="Tip "+(at+1)+" of "+all.length;
    target.setAttribute("aria-describedby",[shown.described,"tip-text"].filter(Boolean).join(" "));
    // Only what is inside an open dialog can be reached.
    const home=target.closest("dialog[open]")??document.body;home.append(ring,tip);
    for(const e of [ring,tip])try{e.showPopover({source:target});}catch{e.showPopover();}
    $("tip-said").textContent="Tip: "+TIPS[name].title+". "+$("tip-text").textContent;
    follow();
  }
  // Keeps the ring on its control while the page moves, and leaves with it.
  function follow(){
    cancelAnimationFrame(frame);if(!shown)return;
    if(!shown.target.isConnected||!shown.target.checkVisibility()||!inside(shown.target)||!host.calm()){hideTip();look();return;}
    const r=shown.target.getBoundingClientRect(),key=[r.x,r.y,r.width,r.height,innerWidth,innerHeight,tip.offsetHeight].join();
    if(key!==shown.key){
      shown.key=key;const radius=Math.min(parseFloat(getComputedStyle(shown.target).borderRadius)||12,r.height/2)+7,gap=6;
      Object.assign(ring.style,{left:r.x-gap+"px",top:r.y-gap+"px",width:r.width+2*gap+"px",height:r.height+2*gap+"px",borderRadius:radius+"px"});
      const p=placeTip(r,{width:tip.offsetWidth,height:tip.offsetHeight},{width:document.documentElement.clientWidth,height:innerHeight});
      Object.assign(tip.style,{left:p.x+"px",top:p.y+"px"});tip.dataset.side=p.side;$("tip-tail").style.setProperty("--at",p.tail+"px");
    }
    frame=requestAnimationFrame(follow);
  }
  function hideTip(){
    if(!shown)return;cancelAnimationFrame(frame);
    const {target,described}=shown;shown=null;if(described)target.setAttribute("aria-describedby",described);else target.removeAttribute("aria-describedby");
    for(const e of [ring,tip]){if(e.matches(":popover-open"))e.hidePopover();document.body.append(e);}
    $("tip-said").textContent="";
  }
  function learned(name){memory.set(owner,"tips",[...new Set([...seen(),name])].join(" "));if(shown?.name===name)hideTip();look();}
  $("tip-ok").addEventListener("click",()=>{if(!shown)return;const {name,target}=shown;learned(name);target.focus({preventScroll:true});});
  $("tip-off").addEventListener("click",()=>{const target=shown?.target;memory.set(owner,"tips",Object.keys(TIPS).join(" "));hideTip();target?.focus({preventScroll:true});});
  tip.addEventListener("keydown",event=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();$("tip-ok").click();}});
  // Using the control is the best answer to its tip.
  document.addEventListener("click",event=>{
    if(!owner&&!asked)return;
    for(const name of Object.keys(TIPS))if(event.target.closest?.(TIPS[name].target())&&!seen().includes(name))learned(name);
  },true);
  addEventListener("resize",look);document.addEventListener("scroll",()=>{if(!shown)look();},{capture:true,passive:true});

  return Object.freeze({
    look,back,open,isOpen:()=>dialog.open,
    // Files were dropped on the last step, or on any other.
    finish(){if(dialog.open)end();},
    // Once for each account in this browser. An interrupted guide goes on where it was.
    async welcome(subject){
      const key=await memory.nameOf(subject);if(!host.still(subject))return;host.named?.(key);
      owner=key;const at=memory.get(owner,"guide");
      if(at!=="done")open(Math.min(STEPS,Math.max(1,Number(at)||1)));else look();
    },
    // Both again: the tips follow when the guide is closed.
    replay(){asked=true;memory.set(owner,"tips","");open();},
    reset(){clearTimeout(due);hideTip();owner=null;asked=false;memory.forget();if(dialog.open)dialog.close();},
  });
}
