// SPDX-License-Identifier: Apache-2.0
// The analytics, a page of the settings, and the page below it with files that are here
// more than once.
import {glyph,typeIcon,fileType} from "./icons.mjs";
import {formatSize} from "./transfer.mjs";
import {byKind,lastYear,scaleTop} from "./analytics.mjs";
const make=(tag,name="",text="")=>{const e=document.createElement(tag);if(name)e.className=name;if(text)e.textContent=text;return e;};
const count=(n,one,many=one+"s")=>n.toLocaleString()+" "+(n===1?one:many);
const day=new Intl.DateTimeFormat(undefined,{month:"long",day:"numeric",year:"numeric"}),short=new Intl.DateTimeFormat(undefined,{month:"short"}),long=new Intl.DateTimeFormat(undefined,{month:"long",year:"numeric"});
// host: {read(signal),usage(signal),quota(),open(id),show(page)}. read gives null while the server counts.
export function createAnalytics({host}){
  let known=null,usage=new Map(),shown=5;
  const wait=(ms,signal)=>new Promise(done=>{const t=setTimeout(done,ms);signal.addEventListener("abort",()=>{clearTimeout(t);done();},{once:true});});
  const row=(item,more="")=>{
    const li=make("li"),b=make("button","drive-count__file"),words=make("span"),name=make("strong","",item.name),where=make("span","drive-quiet",(item.path.length?item.path.join(" / "):"My files")+(more?", "+more:""));
    b.type="button";name.dir=where.dir="auto";words.append(name,where);b.append(typeIcon(fileType({kind:"file",name:item.name})),words,make("span","drive-count__size",formatSize(item.size,1)));b.addEventListener("click",()=>host.open(item.id));li.append(b);return li;
  };
  const head=(text,more=null)=>{const h=make("div","drive-count__head");h.append(make("h3","",text));if(more)h.append(more);return h;};
  const link=(text,act)=>{const b=make("button","drive-set__plain",text);b.type="button";b.addEventListener("click",act);return b;};
  function kinds(){
    const all=byKind(known.ends),most=all[0]?.bytes??1,table=make("table","drive-count__kinds"),body=make("tbody");table.append(make("caption","drive-hidden","What takes the space"),body);
    for(const k of all){
      const tr=make("tr"),name=make("th"),bar=make("td","drive-count__bar"),fill=make("span"),size=make("td","drive-count__size",formatSize(k.bytes,1));name.scope="row";name.append(typeIcon(k.type),make("span","",k.name));fill.style.inlineSize=Math.max(.6,100*k.bytes/most)+"%";
      tr.title=k.name+": "+formatSize(k.bytes,1)+" in "+count(k.files,"file");bar.setAttribute("aria-hidden","true");bar.append(fill);tr.append(name,bar,size);body.append(tr);
    }
    return table;
  }
  function months(){
    const year=lastYear(usage),noted=year.filter(m=>m.bytes!==null);if(!noted.length)return null;
    const top=scaleTop(Math.max(...noted.map(m=>m.bytes))),box=make("div","drive-count__year"),scale=make("div","drive-count__scale"),plot=make("ol"),tip=make("p","drive-count__tip");scale.setAttribute("aria-hidden","true");tip.setAttribute("aria-hidden","true");tip.hidden=true;
    scale.append(...[top,top/2,0].map(v=>make("span","",v?formatSize(v):"0")));
    for(const [i,{month,bytes}] of year.entries()){
      const li=make("li"),bar=make("span","drive-count__column"),text=long.format(month)+": "+(bytes===null?"not noted":formatSize(bytes,1));li.setAttribute("aria-label",text);li.append(bar,make("span","drive-count__month",short.format(month)));li.lastChild.setAttribute("aria-hidden","true");
      if(bytes!==null){bar.style.blockSize=Math.max(1,100*bytes/top)+"%";li.tabIndex=0;if(i===11)bar.append(make("b","",formatSize(bytes)));}
      const say=()=>{if(bytes===null)return;tip.textContent=text;tip.hidden=false;tip.style.insetInlineStart=(100*(i+.5)/12)+"%";};
      li.addEventListener("pointerenter",say);li.addEventListener("focus",say);for(const e of ["pointerleave","blur"])li.addEventListener(e,()=>{tip.hidden=true;});plot.append(li);
    }
    const area=make("div","drive-count__plot");area.append(plot,tip);box.append(scale,area);
    const since=[...usage.keys()][0],[y,m]=since.split("-").map(Number);
    return [head("Space used in each month"),box,...(noted.length<12?[make("p","drive-quiet","Noted since "+long.format(new Date(y,m-1,1))+", in each month in which you open Drive.")]:[])];
  }
  function fill(root){
    const quota=host.quota(),nodes=[],sum=make("p","drive-count__sum");
    sum.append(make("strong","",formatSize(quota?.used??known.bytes)),make("span","",(quota?.total?"of "+formatSize(quota.total)+", in ":"in ")+count(known.files,"file")+" and "+count(known.folders,"folder")));nodes.push(sum);
    if(!known.files){root.replaceChildren(sum,make("p","drive-quiet","When there are files, you see here what takes the space."));return;}
    nodes.push(head("What takes the space"),kinds(),...(months()??[]));
    const files=make("ul","drive-count__files"),draw=()=>{files.replaceChildren(...known.largest.slice(0,shown).map(f=>row(f,f.modified?"changed "+day.format(f.modified):"")));more.hidden=shown>=known.largest.length;},more=link("Show more",()=>{const from=shown;shown+=15;draw();files.children[from]?.firstChild.focus();});
    nodes.push(head("Largest files",more),files);draw();
    if(known.repeated){const box=make("div","drive-count__twice"),words=make("p"),b=make("button","gc-button gc-button--secondary gc-button--round","Look at them");b.type="button";b.id="settings-repeated";words.append(make("strong","",count(known.repeated,"file is","files are")+" here more than once. "),"The spare copies take "+formatSize(known.spare)+".");b.addEventListener("click",()=>host.show("repeated"));box.append(words,b);nodes.push(box);}
    nodes.push(make("p","drive-quiet","Counted "+new Date(known.at).toLocaleString(undefined,{dateStyle:"long",timeStyle:"short"})+(known.incomplete?". Some folders could not be read, so this is not everything.":".")));root.replaceChildren(...nodes);
  }
  const failed=(root,error,again)=>{const b=make("button","gc-button gc-button--secondary gc-button--round","Try again");b.type="button";b.addEventListener("click",again);root.replaceChildren(make("p","",error.code==="denied"?"This server cannot count your files yet.":error.message||"Your files could not be counted."),...(error.code==="denied"?[]:[b]));};
  async function load(root,signal){
    if(known)fill(root);else{const p=make("p","drive-count__wait"),turn=make("span","drive-count__turn");turn.innerHTML=glyph("chart",22);turn.setAttribute("aria-hidden","true");p.setAttribute("role","status");p.append(turn,"Counting your files. With many files this takes a minute.");root.replaceChildren(p);}
    try{
      // Observe the parallel usage request immediately: polling may stop before we await it.
      const notes=host.usage(signal).then(value=>({value}),error=>({error}));let next=null;
      for(let n=0;!signal.aborted&&!next;n++){next=await host.read(signal);if(!next){if(n>240)throw Error("Counting takes too long. Look again later.");await wait(Math.min(5000,800+n*400),signal);}}
      const note=await notes;if(signal.aborted||!next)return;if(note.error?.code==="session")throw note.error;
      known=next;usage=note.value??usage;shown=Math.max(5,shown);fill(root);
    }catch(error){if(!signal.aborted&&error.code!=="session"&&!known)failed(root,error,()=>load(root,signal));}
  }
  return Object.freeze({
    page(signal){const root=make("div","drive-count");root.id="analytics";load(root,signal);return ["How your Drive is used. It is worked out on your own server and shown only to you.",root];},
    repeated(){
      if(!known)return ["",make("p","drive-quiet","Open Analytics first.")];
      const root=make("div","drive-count"),{groups,repeated,spare}=known;
      for(const g of groups){const s=make("section","drive-count__group"),list=make("ul","drive-count__files");s.append(make("h3","",g.items[0].name+", "+count(g.copies,"time")),list);s.firstChild.dir="auto";list.append(...g.items.map(i=>row(i,i.modified?"changed "+day.format(i.modified):"")));if(g.copies>g.items.length)s.append(make("p","drive-quiet","And "+(g.copies-g.items.length).toLocaleString()+" more"));root.append(s);}
      if(repeated>groups.length)root.append(make("p","drive-quiet",(repeated-groups.length).toLocaleString()+" more files that take less are not listed."));
      return ["The content is exactly the same. Drive deletes nothing by itself: open a file to see it in its folder and decide there. The spare copies take "+formatSize(spare)+".",root];
    },
    summary:()=>known?formatSize(known.bytes)+" in "+count(known.files,"file"):"How your space is used",
    reset(){known=null;usage=new Map();shown=5;},
  });
}
