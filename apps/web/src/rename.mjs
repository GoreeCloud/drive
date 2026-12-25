// SPDX-License-Identifier: Apache-2.0
// New names for several items at once. All of them are worked out and checked first, so
// that nothing starts which cannot be finished. The end of a file name always stays.
import {validateFolderName,nameKey} from "./workspace.mjs";
export function splitName({name,kind}){
  const dot=kind==="file"?name.lastIndexOf("."):-1;
  return dot>0?[name.slice(0,dot),name.slice(dot)]:[name,""];
}
export const nounFor=(items,n=items.length)=>(items.every(i=>i.kind==="file")?"file":items.every(i=>i.kind==="folder")?"folder":"item")+(n===1?"":"s");
const plain=text=>text.normalize("NFC");
// The parts of a new name. What is new in it is marked.
function build(item,index,total,rule){
  const [stem,end]=splitName(item),rest=text=>text?[{text}]:[],fresh=text=>text?[{text,mark:true}]:[];
  if(rule.mode==="front")return [...fresh(plain(rule.front??"")),...rest(stem+end)];
  if(rule.mode==="number"){
    const first=Number.isSafeInteger(rule.first)&&rule.first>=0?rule.first:1,number=String(first+index).padStart(String(first+total-1).length,"0"),base=plain(rule.base??"").trim();
    return base?[...fresh(base+" "+number),...rest(end)]:rest(stem+end);
  }
  const find=plain(rule.find??""),parts=[];if(!find)return rest(stem+end);
  let from=0;
  for(const hit of stem.matchAll(new RegExp(find.replace(/[\\^$.*+?()[\]{}|/]/g,"\\$&"),"giu"))){
    parts.push(...rest(stem.slice(from,hit.index)),...fresh(plain(rule.replace??"")));from=hit.index+hit[0].length;
  }
  return [...parts,...rest(stem.slice(from)+end)];
}
// items: what was chosen, in the order of the page. there: everything in the folder.
// Answers with one line for each item, and the order in which the changes work.
export function planNames(items,there,rule){
  const lines=items.map((item,i)=>{
    const parts=build(item,i,items.length,rule),name=parts.map(p=>p.text).join("");
    return {item,parts,name,changed:name!==item.name,problem:""};
  });
  const changed=lines.filter(l=>l.changed),moving=new Set(changed.map(l=>l.item.id)),wanted=new Map();
  for(const line of changed)wanted.set(nameKey(line.name),(wanted.get(nameKey(line.name))??0)+1);
  const staying=new Set(there.filter(r=>!moving.has(r.id)).map(r=>nameKey(r.name)));
  for(const line of changed){
    try{validateFolderName(line.name);}catch{line.problem=line.name.length?"This name does not work on every device.":"Nothing would be left of the name.";continue;}
    if(wanted.get(nameKey(line.name))>1)line.problem="Two of them would get this name.";
    else if(staying.has(nameKey(line.name)))line.problem="This name is already taken.";
  }
  // A name that is still in use by one of them is free after that one has its new name.
  const order=[],taken=new Set(changed.map(l=>nameKey(l.item.name)));let open=changed.filter(l=>!l.problem);
  for(let left=-1;open.length&&open.length!==left;){
    left=open.length;
    open=open.filter(line=>{
      const own=nameKey(line.item.name),next=nameKey(line.name);
      if(next!==own&&taken.has(next))return true;
      taken.delete(own);taken.add(next);order.push({id:line.item.id,name:line.name});return false;
    });
  }
  if(!changed.some(l=>l.problem))for(const line of open)line.problem="These would swap their names. Use another name in between.";
  return {lines,order,ready:changed.length>0&&!changed.some(l=>l.problem)};
}
export function createRenamer({$,host}){
  const dialog=$("rename-many"),make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;},MAX_SHOWN=100;
  let items=[],there=[],plan=null;
  const mode=()=>dialog.querySelector('input[name="rename-mode"]:checked').value;
  const rule=()=>({mode:mode(),front:$("rename-front").value,find:$("rename-find").value,replace:$("rename-replace").value,base:$("rename-base").value,first:Number($("rename-first").value||1)});
  function show(){
    for(const part of dialog.querySelectorAll("[data-mode]"))part.hidden=part.dataset.mode!==mode();
    plan=planNames(items,there,rule());
    // What is wrong comes first, or it might be out of sight.
    const lines=[...plan.lines.filter(l=>l.problem),...plan.lines.filter(l=>!l.problem)],changed=plan.lines.filter(l=>l.changed).length;
    $("rename-list").replaceChildren(...lines.slice(0,MAX_SHOWN).map(line=>{
      const row=make("li","drive-newname"),text=make("span","drive-newname__text"),name=make("span","drive-newname__name"),was=make("span","drive-quiet",line.problem||(line.changed?"was "+line.item.name:"stays as it is"));
      name.dir=was.dir="auto";name.append(...line.parts.map(p=>p.mark?make("mark","",p.text):p.text));
      row.toggleAttribute("data-problem",!!line.problem);text.append(name,was);row.append(host.icon(line.item),text);return row;
    }));
    $("rename-more").textContent=lines.length>MAX_SHOWN?"and "+(lines.length-MAX_SHOWN).toLocaleString()+" more":"";
    $("rename-many-run").textContent="Rename "+(changed||items.length).toLocaleString()+" "+nounFor(items,changed||items.length);$("rename-many-run").disabled=!plan.ready;
  }
  dialog.addEventListener("input",show);
  dialog.addEventListener("change",event=>{if(event.target.name==="rename-mode"){show();dialog.querySelector("[data-mode]:not([hidden]) input").focus();}});
  $("rename-many-form").addEventListener("submit",event=>{
    event.preventDefault();show();if(!plan.ready)return;
    const {order}=plan;dialog.close();host.run(order,items);
  });
  dialog.addEventListener("close",()=>{items=there=[];plan=null;$("rename-list").replaceChildren();});
  return Object.freeze({open(chosen,all){
    items=chosen;there=all;for(const id of ["rename-front","rename-find","rename-replace","rename-base"])$(id).value="";$("rename-first").value="1";
    dialog.querySelector('input[value="front"]').checked=true;
    $("rename-many-title").textContent="Rename "+chosen.length.toLocaleString()+" "+nounFor(chosen);show();host.openDialog("rename-many");$("rename-front").focus();
  }});
}
