// SPDX-License-Identifier: Apache-2.0
// A GoreeMark or Markdown document as a page that can be changed in place. The text is the
// truth: every part knows where it stands in it, and a change touches only that part.
// Nothing from a document becomes markup here; elements are made and get their text.
import {glyph} from "./icons.mjs";
import {partOf,withTask,marked,linked,nextItem,toDo,around,without,hintOf,PARTS,slug} from "./mark.mjs";
const make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
const LEVELS=["Text","Heading 1","Heading 2","Heading 3"],NOTES={note:["info","Note"],tip:["sparkle","Tip"],warning:["alert","Warning"]};
// host: {open(address),tell(text)}. area: the text field that holds the whole document.
export function createMarkPage({root,tools,style,area,engine,host}){
  let text="",page=null,editing=null,extended=false,locked=false,on=false,entries=new Map(),past=[];
  const icon=(name,size=20)=>{const s=make("span");s.innerHTML=glyph(name,size);s.setAttribute("aria-hidden","true");return s;};
  const keep=next=>{text=next;if(area.value!==next){area.value=next;area.dispatchEvent(new Event("input",{bubbles:true}));}};
  const step=()=>{if(past.at(-1)!==text){past.push(text);if(past.length>100)past.shift();}};

  // ---- What is shown
  function inline(runs,into){
    for(let i=0;i<runs.length;){
      const to=runs[i].a;let box=into;
      if(to){box=make("a");const out=/^(?:https?|mailto):/i.test(to);box.href=out?to:"#";if(out){box.target="_blank";box.rel="noopener noreferrer";}box.addEventListener("click",event=>{event.stopPropagation();if(!out){event.preventDefault();to.startsWith("#")?jump(to):host.open(to);}});into.append(box);}
      for(;i<runs.length&&runs[i].a===to;i++){
        const r=runs[i];let at=box;for(const [name,tag] of [["b","strong"],["i","em"],["x","del"],["c","code"]])if(r[name]){const e=make(tag);at.append(e);at=e;}
        if(r.p){const e=make("span","mark-picture");e.append(icon("camera",18));at.append(e);at=e;}
        r.t.split("\n").forEach((line,n)=>{if(n)at.append(make("br"));at.append(line);});
      }
    }
    return into;
  }
  function jump(to){let name=to.slice(1);try{name=decodeURIComponent(name);}catch{}const found=[...root.querySelectorAll("h1,h2,h3,h4,h5,h6")].find(h=>slug(h.textContent)===name);found?.scrollIntoView({block:"start",behavior:matchMedia("(prefers-reduced-motion:reduce)").matches?"auto":"smooth"});}
  function table(head,rows,align=[],fill=(cell,into)=>inline(cell,into)){
    const wrap=make("div","mark-table"),t=make("table"),line=(cells,tag)=>{const tr=make("tr");cells.forEach((cell,n)=>{const c=make(tag);if(tag==="th")c.scope="col";if(align[n]&&align[n]!=="none")c.style.textAlign=align[n];fill(cell,c);tr.append(c);});return tr;},top=make("thead"),body=make("tbody");
    top.append(line(head,"th"));body.append(...rows.map(r=>line(r,"td")));t.append(top,body);wrap.append(t);wrap.tabIndex=-1;return wrap;
  }
  const plain=(cell,into)=>{into.textContent=cell;},titled=(name,box,title)=>{const f=make("figure",name);if(title)f.append(make("figcaption","mark-title",title));f.append(...[box].flat());return f;};
  function chart(b){
    const most=Math.max(1,...b.bars.map(x=>x.value)),grid=make("div","mark-bars"),sum=b.bars.reduce((n,x)=>n+x.value,0);grid.setAttribute("role","list");
    for(const {label,value} of b.bars){const row=make("div");row.setAttribute("role","listitem");const bar=make("i");bar.style.inlineSize=100*value/most+"%";const slot=make("span","mark-bar");slot.setAttribute("aria-hidden","true");slot.append(bar);row.append(make("span","",label),slot,make("span","mark-number",value.toLocaleString()));grid.append(row);}
    const parts=[grid];if(b.bars.length>1){const all=make("p","mark-sum");all.append(make("span","","Together"),make("span","mark-number",sum.toLocaleString()));parts.push(all);}
    return titled("mark-card",parts,b.title);
  }
  const shownValue=v=>/^-?\d+$/.test(v)?Number(v).toLocaleString():v==="true"?"Yes":v==="false"?"No":v;
  function form(b){
    const box=make("div","mark-form"),out=make("div","mark-results"),said=make("p","mark-problem"),given=entries.get(b.index)??[],fields=new Map();out.setAttribute("role","status");
    const show=state=>{if(state.error&&!state.outputs){said.textContent="This entry does not fit.";return;}said.textContent=state.ok===false?"This entry does not fit.":"";out.replaceChildren(...state.outputs.map(o=>make("strong","",shownValue(o.value))));for(const [name,field] of fields){const v=state.values[name]?.value;if(document.activeElement!==field&&v!==undefined)field.type==="checkbox"?field.checked=v==="true":field.value=v;}};
    const enter=(name,value)=>{const next=[...given.filter(([n])=>n!==name),[name,value]],state=engine.form(text,b.index,next);if(state.ok){given.splice(0,Infinity,...next);entries.set(b.index,given);}show(state.ok?state:{...state,ok:false});};
    for(const {name,label,constraints:c} of b.state.schema.fields){
      const line=make("label","mark-field"),words=make("span","",label);let field;
      if(c.kind==="choice"){field=make("select","gc-input");for(const o of c.options)field.append(new Option(o,o));}
      else{field=make("input",c.kind==="checkbox"?"":"gc-input");field.type={checkbox:"checkbox",slider:"range",text:"text"}[c.kind]??"number";if(c.min!==undefined){field.min=c.min;field.max=c.max;field.step=c.step??1;}if(c.kind==="slider"){const now=make("output","mark-number");field.addEventListener("input",()=>{now.textContent=Number(field.value).toLocaleString();});words.append(now);setTimeout(()=>{now.textContent=Number(field.value).toLocaleString();});}}
      field.addEventListener(c.kind==="text"?"input":"change",()=>enter(name,c.kind==="checkbox"?String(field.checked):field.value));fields.set(name,field);line.append(words,field);box.append(line);
    }
    show(given.length?engine.form(text,b.index,given):b.state);return titled("mark-card",[box,out,said,make("p","drive-quiet","What you enter here is not saved in the document.")],b.title);
  }
  function quiz(b){
    const list=make("ol","mark-choices"),said=make("p","mark-answer");said.setAttribute("role","status");
    b.choices.forEach((c,n)=>{const li=make("li"),t=make("button","",c);t.type="button";t.addEventListener("click",()=>{const right=n===b.answer;list.querySelectorAll("button").forEach((x,k)=>{x.dataset.now=k===b.answer?"right":k===n?"wrong":"";});said.textContent=(right?"That is right. ":"Not quite. The answer is: "+b.choices[b.answer]+". ")+(b.explanation??"");});li.append(t);list.append(li);});
    return titled("mark-card",[list,said],b.title);
  }
  const DRAW={
    heading:b=>inline(b.runs,make("h"+b.level)),text:b=>inline(b.runs,make("p")),rule:()=>make("hr"),
    quote:b=>{const q=make("blockquote");q.append(...b.blocks.map(draw));return q;},
    code:b=>{const pre=make("pre");pre.append(make("code","",b.text.replace(/\n$/,"")));pre.tabIndex=-1;return pre;},html:b=>make("pre","mark-raw",b.text.trim()),
    table:b=>table(b.head,b.rows,b.align),data:b=>titled("",table(b.headers,b.rows,[],plain),b.title),chart,form,quiz,
    list(b){
      const list=make(b.start===null?"ul":"ol");if(b.start!==null&&b.start!==1)list.start=b.start;if(b.items.every(i=>i.task))list.className="mark-todo";
      for(const item of b.items){
        const li=make("li"),inner=item.blocks.map(draw);
        if(item.task){
          const tick=make("button","mark-tick");tick.type="button";tick.setAttribute("role","checkbox");tick.setAttribute("aria-checked",String(item.task.done));tick.setAttribute("aria-label",inner[0]?.textContent||"Item");tick.append(icon("check",15));tick.disabled=locked;
          tick.addEventListener("click",event=>{event.stopPropagation();const at=item.task.at[0];if(editing&&!finish()){editing.box.focus({preventScroll:true});return;}const task=find(at);if(!task)return;step();keep(withTask(text,task));render();root.querySelector(`[data-task="${at}"]`)?.focus({preventScroll:true});});tick.dataset.task=item.task.at[0];
          const words=make("div");words.append(...inner);li.className="mark-item";li.append(tick,words);
        }else li.append(...inner);
        list.append(li);
      }
      return list;
    },
    details:b=>{const d=make("details","mark-card");d.append(make("summary","","Details"),make("p","mark-lines",b.text.trim()));d.addEventListener("click",event=>event.stopPropagation());return d;},
    calculation:b=>{const box=make("div","mark-card mark-results");box.append(...b.values.map(v=>make("strong","",shownValue(v))));return box;},
    progress:b=>{const box=make("div","mark-card mark-progress"),p=make("progress");p.max=b.max;p.value=b.value;p.setAttribute("aria-label",b.title);box.append(make("span","",b.title),make("span","mark-number",b.value.toLocaleString()+" of "+b.max.toLocaleString()),p);return box;},
    image:b=>{const f=make("figure","mark-card mark-missing");f.append(icon("camera",26),make("p","",b.alt));if(b.caption)f.append(make("figcaption","",b.caption));return f;},
    layout:b=>{const s=make("section","mark-layout");s.style.setProperty("--tracks",b.tracks);if(b.title)s.append(make("h3","",b.title));const grid=make("div");for(const p of b.panels){const c=make("div",b.mode==="Section"?"":"mark-card");if(p.title)c.append(make("h4","",p.title));c.append(...p.paragraphs.map(t=>make("p","",t)));grid.append(c);}s.append(grid);return s;},
  };
  for(const [kind,[sign,name]] of Object.entries(NOTES))DRAW[kind]=b=>{const a=make("aside","mark-note"),words=make("div");a.dataset.kind=kind;words.append(make("strong","",name),make("p","mark-lines",b.text.trim()));a.append(icon(sign,22),words);return a;};
  const draw=block=>(DRAW[block.kind]??(b=>make("p","drive-quiet","Something here cannot be shown: "+b.kind)))(block);
  // The tick box that stands at this place now.
  function find(at,blocks=page?.blocks??[]){for(const b of blocks){for(const i of b.items??[]){if(i.task?.at[0]===at)return i.task;const inner=find(at,i.blocks);if(inner)return inner;}if(b.blocks){const inner=find(at,b.blocks);if(inner)return inner;}}return null;}
  const problem=error=>error==="large"?"This document is too long to be shown as a page. Its source can be shown.":"This document cannot be shown as a page yet: something in line "+(page.line??"?")+" is not as it should be.";
  function render(){
    page=engine.read(text,extended);past.length||step();
    if(!page.blocks){const box=make("div","mark-stop"),b=make("button","gc-button gc-button--secondary gc-button--round","Show the source");b.type="button";b.addEventListener("click",()=>host.source(page.line));box.append(make("p","",page.line||page.error==="large"?problem(page.error):"This document cannot be shown as a page."),b);root.replaceChildren(box);return;}
    if(page.language)root.lang=page.language;else root.removeAttribute("lang");
    const parts=page.blocks.map(b=>{const part=make("div","mark-part");part.dataset.kind=b.kind;part.dataset.at=b.at[0];part.append(draw(b));if(!locked)part.tabIndex=0;return part;});
    if(!parts.length)parts.push(make("p","mark-empty",locked?"This document is empty.":"Write something"));
    root.replaceChildren(...parts);if(!locked){const end=make("button","mark-end");end.type="button";end.setAttribute("aria-label","Write at the end");end.addEventListener("click",()=>add());root.append(end);}
    marks();
  }

  // ---- Changing one part
  const grow=box=>{if(CSS.supports("field-sizing","content"))return;box.style.blockSize="auto";box.style.blockSize=box.scrollHeight+"px";};
  function sync(){const e=editing;keep(e.before+e.head+e.box.value+e.foot+e.after);}
  function open({before,head,inner,foot,after,kind,fresh=false,node,caret=null}){
    const wrap=make("div","mark-edit"),box=make("textarea"),hint=hintOf(kind),said=make("p","mark-problem");said.setAttribute("role","alert");
    wrap.dataset.kind=kind;wrap.dataset.level=/^ {0,3}(#{1,6})/.exec(head)?.[1].length??"";box.value=inner;box.rows=1;box.spellcheck=!["code","table","chart","calculation","data","form"].includes(kind);box.setAttribute("aria-label",kind==="heading"?"Heading":"Text of this part");
    wrap.append(box);if(hint)wrap.append(make("p","drive-quiet",hint));wrap.append(said);
    editing={before,head,foot,after,kind,fresh,box,wrap,said,first:text};if(node)node.replaceWith(wrap);else root.insertBefore(wrap,root.querySelector(".mark-end"));root.querySelector(".mark-empty")?.remove();
    grow(box);box.focus({preventScroll:true});const at=caret===null?inner.length:Math.max(0,Math.min(inner.length,caret));box.setSelectionRange(at,at);wrap.scrollIntoView({block:"nearest"});
    box.addEventListener("input",()=>{grow(box);said.textContent="";wrap.dataset.kind=kind;sync();marks();});box.addEventListener("keydown",keys);box.addEventListener("select",marks);
    box.addEventListener("blur",()=>setTimeout(()=>{if(editing?.box===box&&!wrap.contains(document.activeElement)&&!tools.contains(document.activeElement)&&document.hasFocus())finish();}));
    marks();
  }
  // Closes the part that is being changed. False if it does not fit yet: then it stays open.
  function finish(){
    const e=editing;if(!e)return true;const inner=e.box.value;
    if(!inner.trim()&&!e.foot){const next=e.fresh?e.first:without(text,{from:e.before.length,to:text.length-e.after.replace(/^\s+/,"").length});editing=null;if(next!==e.first)step();keep(next);if(next!==e.first)step();render();return true;}
    if(inner===e.start&&!e.fresh){editing=null;render();return true;}
    const now=engine.read(text,extended);
    if(!now.blocks&&page?.blocks){e.said.textContent=now.error==="large"?"The document is too long now.":"This does not fit yet.";const back=make("button","mark-undo","Undo this change");back.type="button";back.addEventListener("click",()=>{editing=null;keep(e.first);render();});e.said.append(" ",back);return false;}
    editing=null;if(text!==e.first){if(past.at(-1)!==e.first)past.push(e.first);step();}render();return true;
  }
  const blockAt=at=>page?.blocks?.find(b=>b.at[0]<=at&&at<b.at[1])??page?.blocks?.findLast(b=>b.at[0]<=at);
  function edit(block,caret=null){
    if(locked||!block)return;const node=root.querySelector(`.mark-part[data-at="${block.at[0]}"]`);if(!node||block.kind==="rule"){node?.focus();return;}
    const p=partOf(text,block);open({before:text.slice(0,p.from),head:p.head,inner:p.inner,foot:p.foot,after:p.tail+text.slice(p.to),kind:block.kind,node,caret});editing.start=p.inner;
  }
  // A new part behind the one that begins at this place, or at the end.
  function add({behind=null,head="",inner="",foot="",kind="text",caret=null}={}){
    if(locked||!finish()||!page?.blocks)return;const block=behind===null?page.blocks.at(-1):blockAt(behind),at=block?block.at[0]+text.slice(...block.at).trimEnd().length:text.length,{before,after}=around(text,at),next=block?root.querySelector(`.mark-part[data-at="${block.at[0]}"]`)?.nextSibling:null;
    const first=text,hold=make("div");root.insertBefore(hold,next??root.querySelector(".mark-end"));open({before,head,inner,foot,after,kind,fresh:true,node:hold,caret});editing.first=first;if(inner||head)sync();
  }
  function keys(event){
    const e=editing,box=e?.box;if(!e||event.isComposing)return;const at=box.selectionStart,none=at===box.selectionEnd,value=box.value,mod=event.ctrlKey||event.metaKey,words=["text","heading","list","quote"].includes(e.kind);
    const set=(next,from,to=from)=>{box.value=next;box.setSelectionRange(from,to);box.dispatchEvent(new Event("input"));};
    if(event.key==="Escape"){event.preventDefault();event.stopPropagation();const from=e.before.length;if(finish())root.querySelector(`.mark-part[data-at="${from}"]`)?.focus({preventScroll:true});return;}
    if(mod&&!event.altKey&&!event.shiftKey&&["b","i","k"].includes(event.key.toLowerCase())){event.preventDefault();event.stopPropagation();({b:bold,i:italic,k:link})[event.key.toLowerCase()]();return;}
    if(event.key==="Enter"&&!event.shiftKey&&!mod&&words){
      const item=nextItem(value,at);
      if(item){event.preventDefault();set(item.value,item.at);return;}
      if(item===undefined&&e.kind!=="text"&&e.kind!=="heading")return;
      event.preventDefault();
      let left=value.slice(0,at),right=value.slice(box.selectionEnd);
      if(item===null){const from=value.lastIndexOf("\n",at-1)+1,stop=value.indexOf("\n",at);left=value.slice(0,Math.max(0,from-1));right="";if(stop>=0){set(value.slice(0,from)+value.slice(stop+1),from);return;}}
      box.value=left.replace(/[ \t]+$/,"");sync();const behind=e.before.length;if(!left.trim()&&item!==null){box.value=value;sync();return;}
      if(finish())add({behind,inner:right.replace(/^\s+/,""),caret:0});return;
    }
    if(event.key==="Backspace"&&none&&at===0&&!mod){
      if(e.kind==="heading"&&e.head){event.preventDefault();e.head="";e.kind="text";e.wrap.dataset.kind="text";e.wrap.dataset.level="";sync();marks();return;}
      const before=page.blocks?.findLast(b=>b.at[0]<e.before.length);
      if(["text","heading"].includes(e.kind)&&before&&["text","heading"].includes(before.kind)){
        event.preventDefault();const p=partOf(text,before),start=p.from+p.head.length,joined=p.inner+(p.inner&&value?" ":"")+value;step();const rest=e.after;editing=null;keep(text.slice(0,start)+joined+p.foot+rest);step();render();edit(blockAt(p.from),p.inner.length);
      }
      return;
    }
    const go=(back,caret)=>{const list=page.blocks??[],n=e.fresh?list.findLastIndex(b=>b.at[0]<e.before.length)+(back?1:0):list.findIndex(b=>b.at[0]===e.before.length),target=list[back?n-1:n+1];if(!target)return;event.preventDefault();const place=target.at[0],size=text.length;if(finish()){const moved=back?0:text.length-size;edit(blockAt(place+moved),caret);}};
    if(none&&!event.shiftKey&&!mod&&at===0&&["ArrowUp","ArrowLeft"].includes(event.key))go(true,null);
    else if(none&&!event.shiftKey&&!mod&&at===value.length&&["ArrowDown","ArrowRight"].includes(event.key))go(false,0);
  }
  root.addEventListener("click",event=>{
    if(locked||event.target.closest("a,button,input,select,label,summary,.mark-edit"))return;const node=event.target.closest(".mark-part");if(!node){if(event.target.closest(".mark-empty"))add();return;}
    if(String(getSelection()).trim())return;let at=Number(node.dataset.at);const e=editing;
    // The text before may have become longer or shorter since the page was drawn.
    if(e){const after=e.wrap.compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING,was=e.first.length;if(!finish()){e.box.focus({preventScroll:true});return;}if(after)at+=text.length-was;}
    edit(blockAt(at));
  });
  root.addEventListener("keydown",event=>{
    if(event.key==="Enter"&&event.target.classList.contains("mark-part")){event.preventDefault();edit(blockAt(Number(event.target.dataset.at)));}
    else if((event.key==="Delete"||event.key==="Backspace")&&event.target.classList.contains("mark-part")&&!locked){event.preventDefault();const b=blockAt(Number(event.target.dataset.at));step();keep(without(text,{from:b.at[0],to:b.at[1]}));step();render();(root.querySelector(`.mark-part[data-at="${b.at[0]}"]`)??root.querySelector(".mark-end"))?.focus();}
    else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="z"&&!event.shiftKey&&!editing&&past.length>1){event.preventDefault();past.pop();keep(past.at(-1));render();}
  });

  // ---- The tools
  const change=run=>{const e=editing;if(!e){host.tell("Choose a place in the text first.");return;}const {box}=e,next=run(box.value,box.selectionStart,box.selectionEnd);box.value=next.value;box.focus({preventScroll:true});box.setSelectionRange(next.start,next.end);box.dispatchEvent(new Event("input"));};
  const bold=()=>change((v,s,t)=>marked(v,s,t,"**")),italic=()=>change((v,s,t)=>marked(v,s,t,"*")),link=()=>change(linked);
  function level(n){
    const e=editing;if(!e||!["text","heading"].includes(e.kind))return;e.head=n?"#".repeat(n)+" ":"";e.kind=n?"heading":"text";if(n)e.box.value=e.box.value.replace(/\s*\n\s*/g," ");e.wrap.dataset.kind=e.kind;e.wrap.dataset.level=n||"";grow(e.box);sync();e.box.focus({preventScroll:true});marks();
  }
  function insert(kind){
    if(kind==="todo"){const e=editing;if(e&&["text","list"].includes(e.kind)){const next=toDo(e.box.value);e.box.value=next;e.box.focus({preventScroll:true});e.box.setSelectionRange(next.length,next.length);e.box.dispatchEvent(new Event("input"));return;}add({behind:e?e.before.length:null,inner:"- [ ] ",kind:"list"});return;}
    const p=PARTS[kind],behind=editing&&!(editing.fresh&&!editing.box.value.trim())?editing.before.length:editing?Math.max(0,editing.first.slice(0,editing.before.length).trimEnd().length-1):null;add({behind,...p,kind});
  }
  const ACTS={bold,italic,link,todo:()=>insert("todo"),table:()=>insert("table"),chart:()=>insert("chart"),calculation:()=>insert("calculation")};
  tools.addEventListener("pointerdown",event=>{if(event.target.closest("button"))event.preventDefault();});
  tools.addEventListener("click",event=>{const act=ACTS[event.target.closest("button")?.dataset.mark];if(act&&on)act();});
  style.append(...LEVELS.map((name,n)=>new Option(name,n)));style.addEventListener("change",()=>level(Number(style.value)));
  function marks(){
    const e=editing,can=!!e&&["text","heading"].includes(e.kind);style.disabled=!can;style.value=String(e?.kind==="heading"?Math.min(3,(/#+/.exec(e.head)?.[0].length)||1):0);
    for(const b of tools.querySelectorAll('[data-mark="bold"],[data-mark="italic"],[data-mark="link"]'))b.disabled=!e||!["text","heading","list","quote","table"].includes(e.kind);
    for(const b of tools.querySelectorAll('[data-mark="chart"],[data-mark="calculation"]'))b.hidden=!page?.goreemark;
  }
  return Object.freeze({
    on:()=>on,finish,
    async show({readOnly=false}={}){await engine.start();on=true;locked=readOnly;text=area.value.replace(/\r\n?/g,"\n");extended=!/^<!-- goreemark:/.test(text);past=[];entries=new Map();editing=null;render();},
    // The text was changed elsewhere.
    renew(){if(on){editing=null;text=area.value;past=[];render();}},
    write(){if(!on||locked)return;const last=page?.blocks?.at(-1);last?.kind==="text"?edit(last):add();},
    hide(){if(on)finish();on=false;editing=null;page=null;root.replaceChildren();},
  });
}
