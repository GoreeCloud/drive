// SPDX-License-Identifier: Apache-2.0
// GoreeMark and Markdown: the engine, which is GoreeMark's own library as WebAssembly, and
// how a part of a document is changed without touching the rest of it.
export const MARKER="<!-- goreemark:0.1 -->",MAX_PAGE=256*1024;
export const isPage=name=>/\.(?:gmd|md|markdown)$/i.test(name);
const encoder=new TextEncoder(),decoder=new TextDecoder();
// load gives a Response or bytes. The module imports nothing: it only sees what it is given.
export function createEngine(load){
  let ready=null,module=null,live=null;
  async function start(){
    ready??=(async()=>{const got=await load();module=got instanceof WebAssembly.Module?got:await WebAssembly.compile(got instanceof ArrayBuffer||ArrayBuffer.isView(got)?got:await got.arrayBuffer());})();
    try{await ready;}catch(error){ready=null;throw Object.assign(Error("The part of Drive that shows documents could not be loaded."),{cause:error});}
  }
  function ask(bytes,call){
    // A new instance after a fault, and none is needed for longer than one document.
    try{
      live??=new WebAssembly.Instance(module,{}).exports;const at=live.room(bytes.length);new Uint8Array(live.memory.buffer,at,bytes.length).set(bytes);
      const length=call(live);return JSON.parse(decoder.decode(new Uint8Array(live.memory.buffer,live.answer(),length)));
    }catch{live=null;return {error:"This document could not be read.",line:null};}
  }
  return Object.freeze({
    start,
    // The page of a text, with places as positions in that text, or {error,line}.
    read(text,extended=false){const bytes=encoder.encode(text);if(bytes.length>MAX_PAGE)return {error:"large",line:null};return placed(ask(bytes,e=>e.read(extended?1:0)),text);},
    form(text,number,entries){const source=encoder.encode(text),more=encoder.encode(JSON.stringify(entries)),all=new Uint8Array(source.length+more.length);all.set(source);all.set(more,source.length);return ask(all,e=>e.form(source.length,number));},
  });
}
// The engine counts bytes, the page counts UTF-16 units.
export function placed(page,text){
  if(!page?.blocks)return page;const found=[];
  const walk=v=>{if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==="object"){if(Array.isArray(v.at))found.push(v.at);for(const key of ["blocks","items","task"])if(v[key])walk(v[key]);}};walk(page.blocks);
  const wanted=[...new Set([...found.flat(),page.body])].sort((a,b)=>a-b),index=new Map();let byte=0,unit=0;
  for(const want of wanted){while(byte<want&&unit<text.length){const point=text.codePointAt(unit);byte+=point<0x80?1:point<0x800?2:point<0x10000?3:4;unit+=point>0xffff?2:1;}index.set(want,unit);}
  for(const at of found){at[0]=index.get(at[0]);at[1]=index.get(at[1]);}page.body=index.get(page.body);return page;
}

const FENCED=new Set(["code","note","tip","warning","details","calculation","data","chart","progress","quiz","image","form","layout"]);
// What somebody changes in a part, and what stays around it: the signs of a heading, the
// fences of a chart, and the empty lines after it.
export function partOf(text,block){
  const [from,to]=block.at,whole=text.slice(from,to),tail=/\s*$/.exec(whole)[0],body=whole.slice(0,whole.length-tail.length);let head="",foot="";
  if(block.kind==="heading"){const m=/^ {0,3}#{1,6}[ \t]+/.exec(body);if(m&&!body.includes("\n"))head=m[0];}
  else if(FENCED.has(block.kind)){
    const open=/^( {0,3})(`{3,}|~{3,})[^\n]*\n/.exec(body);
    if(open){const lines=body.slice(open[0].length).split("\n"),last=lines.at(-1),closed=new RegExp("^ {0,3}"+open[2][0]+"{"+open[2].length+",}\\s*$").test(last);head=open[0];if(closed){lines.pop();foot=(lines.length?"\n":"")+last;}return {from,to,head,inner:lines.join("\n"),foot,tail};}
  }
  return {from,to,head,inner:body.slice(head.length),foot,tail};
}
export const withTask=(text,task)=>text.slice(0,task.at[0])+(task.done?"[ ]":"[x]")+text.slice(task.at[1]);
// Puts signs around the chosen words, or takes them away.
export function marked(value,start,end,sign){
  const n=sign.length,inside=value.slice(start,end),single=sign==="*",alone=(before,after)=>!single||!(before==="*"||after==="*");
  if(value.slice(start-n,start)===sign&&value.slice(end,end+n)===sign&&start>=n&&alone(value[start-n-1],value[end+n]))return {value:value.slice(0,start-n)+inside+value.slice(end+n),start:start-n,end:end-n};
  if(inside.length>=2*n&&inside.startsWith(sign)&&inside.endsWith(sign)&&alone(inside[n],inside.at(-n-1)))return {value:value.slice(0,start)+inside.slice(n,-n)+value.slice(end),start,end:end-2*n};
  // Signs only count when they stand right at the words.
  const lead=/^\s*/.exec(inside)[0].length,trail=inside.trim()?/\s*$/.exec(inside)[0].length:0;start+=lead;end-=trail;if(end<start)end=start;
  return {value:value.slice(0,start)+sign+value.slice(start,end)+sign+value.slice(end),start:start+n,end:end+n};
}
export function linked(value,start,end){
  const words=value.slice(start,end)||"text",address=/^(?:https?:\/\/|mailto:)\S+$/.test(words),name=address?"text":words,to=address?words:"https://";
  const next=value.slice(0,start)+"["+name+"]("+to+")"+value.slice(end),at=address?start+1:start+name.length+3;return {value:next,start:at,end:at+(address?name.length:to.length)};
}
const ITEM=/^(\s*)([-*+]|(\d{1,9})([.)]))(\s+)(\[[ xX]\]\s+)?/;
// Enter in a list: the next item, or null where the item is empty, which ends the list, or
// undefined where the line is no item.
export function nextItem(value,at){
  const from=value.lastIndexOf("\n",at-1)+1,line=value.slice(from,at),m=ITEM.exec(line);if(!m)return undefined;
  const stop=value.indexOf("\n",at),whole=value.slice(from,stop<0?undefined:stop);if(!whole.slice(m[0].length).trim())return null;
  const sign=m[1]+(m[3]?Number(m[3])+1+m[4]:m[2])+m[5]+(m[6]?"[ ] ":"");return {value:value.slice(0,at)+"\n"+sign+value.slice(at),at:at+1+sign.length};
}
// The lines as a list of things to do, or as text again.
export function toDo(value){
  const lines=value.split("\n"),all=lines.filter(l=>l.trim()).every(l=>/^\s*[-*+]\s+\[[ xX]\]\s/.test(l))&&value.trim();
  if(all)return lines.map(l=>l.replace(/^(\s*)[-*+]\s+\[[ xX]\]\s+/,"$1")).join("\n");
  return lines.map(l=>l.trim()||lines.length===1?l.replace(ITEM,"$1").replace(/^(\s*)/,"$1- [ ] "):l).join("\n");
}
// Puts a part of its own after the place, with one empty line on both sides.
export function around(text,at){
  const before=text.slice(0,at),after=text.slice(at),lead=!before.trim()&&!before?"":before.endsWith("\n\n")||/^<!-- goreemark:[^\n]*\n$/.test(before)?"":before.endsWith("\n")?"\n":"\n\n",rest=after.replace(/^\n+/,"");
  return {before:before+lead,after:rest?"\n\n"+rest:"\n"};
}
// Without the part, and without a gap where it was.
export function without(text,{from,to}){const before=text.slice(0,from),after=text.slice(to).replace(/^\n+/,"");return after?before+after:before.replace(/\n+$/,"\n");}

export const PARTS=Object.freeze({
  table:{head:"",inner:"| Name | Amount |\n| --- | --- |\n| First | 1 |",foot:"",hint:"One line for each row. A bar | stands between the columns."},
  chart:{head:"```gmd:chart bar\n",inner:"title: Costs\nFirst | 10\nSecond | 5",foot:"\n```",hint:"The first line is the title. Then a name, a bar | and a whole number in each line."},
  calculation:{head:"```gmd:calc\n",inner:"let first = 10\nlet second = 5\nshow first + second",foot:"\n```",hint:"“let” gives a number a name, “show” shows a result. You can use + - * / and brackets."},
});
export const hintOf=kind=>PARTS[kind]?.hint??{data:"The first line is the title, the second the columns. A bar | stands between them.",progress:"Three lines: label, value and max.",quiz:"A question, at least two choices, and the number of the right answer.",form:"A title, one line for each entry, then “let” and “show”.",image:"The name of the picture, alt with a description, and a caption if you like.",list:"One line for each item. A minus or a number begins it.",layout:"Fields and parts of this block, one in each line."}[kind]??"";
export const newMark=name=>MARKER+"\n# "+name.trim().replace(/\.gmd$/i,"").replace(/([\\`*_[\]<>])/g,"\\$1")+"\n\n";
export const slug=text=>text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu,"").replace(/\s/g,"-");
