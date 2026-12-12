// SPDX-License-Identifier: Apache-2.0
import {applyTheme} from "./gc-ui/foundation.js";
import {createGraphClient} from "./graph.mjs";
applyTheme(document.documentElement,{mode:"auto",accent:"neutral"});
const $=id=>document.getElementById(id);
let client=null, generation=0, stack=[], space=null, busy=false;
const status=(text,kind="info")=>{ $("graph-status").textContent=text; $("graph-status").dataset.kind=kind; };
function reset(message="Disconnected.") {
  generation++; client?.close(); client=null; stack=[];space=null;busy=false;
  $("entries").replaceChildren(); $("files-title").textContent="Spaces";
  $("file-panel").hidden=true; $("connect-panel").hidden=false;
  $("access-token").value=""; status(message);
}
function controls() {
  $("spaces").disabled=busy; $("back").disabled=busy||stack.length<2;
  $("file-panel").setAttribute("aria-busy",String(busy));
  $("entries").querySelectorAll("button").forEach(b=>b.disabled=busy);
}
async function load(title,fn,render) {
  if(!client || busy) return;
  const current=++generation, active=client;
  busy=true; $("entries").replaceChildren(); controls();status("Loading…");
  try {
    const records=await fn(active);
    if(current!==generation||client!==active)return;
    $("files-title").textContent=title;render(records);
    status(records.length?records.length+" entries":"No entries.");
    $("files-title").focus();
  } catch(error) {
    if(current!==generation||client!==active)return;
    if(error.code==="session"){reset("Session expired or closed. Connect again.");return;}
    status(error.message||"Unable to load entries.","negative");
  } finally {
    if(current===generation&&client===active){busy=false;controls();}
  }
}
function row(name,detail,action) {
  const line=document.createElement("div");line.className="drive-entry";
  const title=document.createElement(action?"button":"span");
  title.textContent=name;title.dir="auto";
  if(action){title.type="button";title.className="gc-button gc-button--quiet drive-entry-button";title.addEventListener("click",action);}
  const meta=document.createElement("span");meta.className="gc-field__hint";meta.textContent=detail;
  line.append(title,meta);$("entries").append(line);
}
function showSpaces() {
  if(busy)return;
  space=null;stack=[];
  load("Spaces",c=>c.listSpaces(),records=>{
    for(const record of records)row(record.name,"Space",()=>{space=record;stack=[{id:record.root,name:record.name}];showFolder();});
  });
}
function showFolder() {
  if(!space||!stack.length||busy)return;
  const selected=space,folder=stack.at(-1);
  load(folder.name,c=>c.listChildren(selected.id,folder.id),records=>{
    for(const record of records) {
      const traversable=record.kind==="folder"&&!stack.some(s=>s.id===record.id)&&stack.length<64;
      row(record.name,record.kind==="file"?(record.size===null?"File":record.size.toLocaleString()+" bytes"):record.kind==="folder"?"Folder":"Unsupported item",
        traversable?()=>{stack.push({id:record.id,name:record.name});showFolder();}:null);
    }
  });
}
$("connect-form").addEventListener("submit",event=>{
  event.preventDefault();
  const input=$("access-token");
  try { client=createGraphClient({origin:location.origin,token:input.value}); }
  catch(error){status(error.message,"negative");return;}
  finally{input.value="";}
  $("connect-panel").hidden=true;$("file-panel").hidden=false;showSpaces();
});
$("spaces").addEventListener("click",showSpaces);
$("back").addEventListener("click",()=>{if(!busy&&stack.length>1){stack.pop();showFolder();}});
$("disconnect").addEventListener("click",()=>reset());
addEventListener("pagehide",()=>reset());
