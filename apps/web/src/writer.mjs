// SPDX-License-Identifier: Apache-2.0
// The page on which a text is written. It lies over the files like the settings do. What is
// written is kept as a new version of the file, a while after the last key, with
// Ctrl+S, and when the page is left.
import {typeIcon,fileType} from "./icons.mjs";
import {readDocument,documentRaw,wordsIn} from "./documents.mjs";
export const PAUSE=15000;
const clock=()=>new Date().toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"});
// host: {shell(on),status(text,kind),save(blob,name),share(record),versions(record),mayShare(record),
//  read(place,id) gives {record,blob} or null when Drive is busy,
//  store({place,record,raw,file,free}) gives the stored record, or null when Drive is busy}
export function createWriter({$,host,pause=PAUSE}){
  const root=$("writer"),area=$("writer-text"),state=$("writer-state");
  let doc=null,timer=null,saving=null,opener=null;
  const dirty=()=>!!doc&&area.value!==doc.text;
  const say=(text,kind="")=>{state.textContent=text;root.dataset.state=kind;$("writer-again").hidden=kind!=="failed";$("writer-copy").hidden=kind!=="conflict";};
  const count=()=>{$("writer-words").textContent=wordsIn(area.value);};
  function head(){
    const {record,name}=doc;$("writer-name").textContent=name;$("writer-icon").replaceChildren(typeIcon(fileType({kind:"file",name})));
    $("writer-versions").hidden=!record;$("writer-share").hidden=!record||!host.mayShare(record);area.setAttribute("aria-label","Text of "+name);
  }
  function later(ms=pause){clearTimeout(timer);timer=doc?setTimeout(()=>save(),ms):null;}
  function begin(next){
    doc=next;opener=document.activeElement;area.value=doc.text;area.scrollTop=0;head();count();root.hidden=false;host.shell(true);
    say(doc.record?"":"Not saved yet");area.focus({preventScroll:true});
  }
  function end(){
    clearTimeout(timer);timer=null;const back=opener;doc=null;opener=null;saving=null;area.value="";root.hidden=true;host.shell(false);
    if(back?.isConnected&&back.checkVisibility())back.focus({preventScroll:true});
  }
  // True when everything that was written is stored.
  async function save({copy=false}={}){
    clearTimeout(timer);timer=null;
    if(saving)await saving;
    if(!doc)return true;if(!copy&&!dirty()&&(doc.record||!doc.text))return true;
    const mine=doc,text=area.value,run=(async()=>{
      say("Saving…","busy");const raw=documentRaw(text,mine.form),file=new File([raw],mine.name,{type:"text/plain"});
      try{
        const record=await host.store({place:mine.place,record:copy?null:mine.record,raw:mine.raw,file,free:copy});if(doc!==mine)return false;
        if(!record){say("Not saved yet");later(3000);return false;}
        Object.assign(mine,{record,raw,text,name:record.name});head();
        if(dirty()){say("Not saved yet");later();}else say("Saved, "+clock(),"saved");return true;
      }catch(error){
        if(doc!==mine)return false;
        say(error.code==="conflict"&&mine.record?"Somebody changed this file meanwhile. Yours is not saved.":error.message||"It could not be saved.",error.code==="conflict"&&mine.record?"conflict":"failed");return false;
      }
    })();
    saving=run;try{return await run;}finally{if(saving===run)saving=null;}
  }
  async function leave(){
    if(!doc)return true;const mine=doc;
    if(dirty()||saving||(!doc.record&&doc.text&&doc.written)){for(let n=0;n<5&&!await save();n++){if(doc!==mine)return !doc;if(["failed","conflict"].includes(root.dataset.state)){$("writer-ask").showModal();return false;}await new Promise(r=>setTimeout(r,600));}if(doc===mine&&dirty()){$("writer-ask").showModal();return false;}}
    if(doc===mine)end();return true;
  }
  // The content may have changed elsewhere. What is written here is never replaced by it.
  async function refresh(tries=6){
    const mine=doc;if(!mine?.record||dirty()||saving)return;
    try{
      const found=await host.read(mine.place,mine.record.id,mine.record.version);if(doc!==mine||dirty())return;
      // Drive is busy, for example because the list is read again.
      if(!found){if(tries>1)setTimeout(()=>{if(doc===mine)refresh(tries-1);},700);return;}
      if(found.blob){const next=await readDocument(found.blob);if(doc!==mine||dirty())return;if(next.raw!==mine.raw){const at=area.selectionStart;area.value=next.text;area.setSelectionRange(at,at);count();say("Brought up to date, "+clock());}Object.assign(mine,next);}
      Object.assign(mine,{record:found.record,name:found.record.name});head();
    }catch{}
  }
  area.addEventListener("input",()=>{if(!doc)return;doc.written=true;count();if(!saving)say(dirty()||!doc.record?"Not saved yet":"");later();});
  root.addEventListener("keydown",event=>{
    if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==="s"){event.preventDefault();save();}
    else if(event.key==="Escape"&&!event.isComposing){event.preventDefault();leave();}
  });
  $("writer-leave").addEventListener("click",()=>leave());
  $("writer-again").addEventListener("click",()=>save().then(()=>area.focus({preventScroll:true})));
  $("writer-copy").addEventListener("click",()=>save({copy:true}).then(()=>area.focus({preventScroll:true})));
  $("writer-versions").addEventListener("click",async()=>{if(await save()&&doc?.record)host.versions(doc.record);});
  $("writer-share").addEventListener("click",async()=>{if(await save()&&doc?.record)host.share(doc.record);});
  $("writer-stay").addEventListener("click",()=>{$("writer-ask").close();area.focus({preventScroll:true});});
  $("writer-keep").addEventListener("click",()=>{$("writer-ask").close();if(!doc)return;host.save(new Blob([documentRaw(area.value,doc.form)],{type:"text/plain"}),doc.name);end();});
  document.addEventListener("visibilitychange",()=>{if(!doc)return;if(document.hidden)save();else refresh();});
  addEventListener("beforeunload",event=>{if(dirty()||saving){event.preventDefault();event.returnValue="";}});
  return Object.freeze({
    on:()=>!!doc,save,leave,refresh,
    // record: null for a new file, which is stored when something is written.
    async open({place,record,blob}){begin({place,record,name:record.name,...await readDocument(blob)});},
    create({place,name,text=""}){begin({place,record:null,name,text,raw:"",form:{mark:false,windows:false},written:false});area.setSelectionRange(text.length,text.length);},
    // The session is over. What was not stored goes to the device, or it would be lost.
    drop(){
      if(!doc)return false;const lost=dirty()||!!saving;
      if(lost)host.save(new Blob([documentRaw(area.value,doc.form)],{type:"text/plain"}),doc.name);
      if($("writer-ask").open)$("writer-ask").close();end();return lost;
    },
  });
}
