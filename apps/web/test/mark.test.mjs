// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createEngine,placed,partOf,withTask,marked,linked,nextItem,toDo,around,without,newMark,slug,MARKER,PARTS,MAX_PAGE,isPage} from "../src/mark.mjs";
const engine=createEngine(()=>readFile(new URL("../../../third_party/goreemark/goreemark_web.wasm",import.meta.url)));await engine.start();
const M=MARKER+"\n",read=(text,extended)=>engine.read(text,extended);

test("places are positions in the text, also behind other scripts",()=>{
  const text=M+"# Größe 𝒳\n\nä **b**\n\n- [ ] ü\n",page=read(text),part=b=>text.slice(...b.at).trim();
  assert.deepEqual(page.blocks.map(part),["# Größe 𝒳","ä **b**","- [ ] ü"]);assert.equal(text.slice(...page.blocks[2].items[0].task.at),"[ ]");assert.equal(page.body,M.length);
  assert.equal(placed({error:"x"},"").error,"x");
});
test("what the engine refuses is told with its line, and a large text is left alone",()=>{
  assert.equal(read(M+"\n```gmd:chart bar\ntitle: x\nA | many\n```\n").line,3);assert.equal(read("x".repeat(MAX_PAGE+1)).error,"large");
  assert.deepEqual(read("| A |\n|-|\n| 1 |\n",true).blocks.map(b=>b.kind),["table"]);assert.deepEqual(read("").blocks,[]);
});
test("a part is changed without its signs, and the rest stays byte for byte",()=>{
  const text=M+"## Costs\n\nText\nmore\n\n```gmd:chart bar\ntitle: C\nA | 1\n```\n\n~~~js\nx\n~~~\n\n    indented\n\nSet\n===\n",blocks=read(text).blocks;
  const inner=blocks.map(b=>{const p=partOf(text,b);assert.equal(text.slice(0,p.from)+p.head+p.inner+p.foot+p.tail+text.slice(p.to),text);return [b.kind,p.inner];});
  assert.deepEqual(inner,[["heading","Costs"],["text","Text\nmore"],["chart","title: C\nA | 1"],["code","x"],["code","    indented"],["heading","Set\n==="]]);
  for(const kind of ["chart","calculation"]){const p=PARTS[kind],page=read(M+p.head+p.inner+p.foot+"\n");assert.equal(page.blocks[0].kind,kind);}
  assert.equal(read(PARTS.table.inner+"\n",true).blocks[0].rows.length,1);assert.equal(partOf("```\n```",{kind:"code",at:[0,7]}).inner,"");
});
test("ticks, bold words and links",()=>{
  const text=M+"- [x] a\n- [ ] b\n",[one,two]=read(text).blocks[0].items;assert.equal(withTask(withTask(text,one.task),two.task),M+"- [ ] a\n- [x] b\n");
  assert.deepEqual(marked("a word b",2,6,"**"),{value:"a **word** b",start:4,end:8});assert.deepEqual(marked("a **word** b",4,8,"**"),{value:"a word b",start:2,end:6});assert.deepEqual(marked("**word**",0,8,"**"),{value:"word",start:0,end:4});
  assert.equal(marked("**word**",2,6,"*").value,"***word***");assert.equal(marked("a word ",1,7,"*").value,"a *word* ");assert.deepEqual(marked("ab",1,1,"**"),{value:"a****b",start:3,end:3});
  assert.deepEqual(linked("see plan now",4,8),{value:"see [plan](https://) now",start:11,end:19});assert.deepEqual(linked("https://a.example",0,17),{value:"[text](https://a.example)",start:1,end:5});
});
test("lists go on, end, and become things to do",()=>{
  assert.deepEqual(nextItem("- [x] a",7),{value:"- [x] a\n- [ ] ",at:14});assert.deepEqual(nextItem("9. a\nb",4),{value:"9. a\n10. \nb",at:9});assert.equal(nextItem("- a\n- ",6),null);assert.equal(nextItem("text",4),undefined);
  assert.equal(toDo("one\ntwo"),"- [ ] one\n- [ ] two");assert.equal(toDo("- one\n\n2. two"),"- [ ] one\n\n- [ ] two");assert.equal(toDo("- [ ] one\n- [x] two"),"one\ntwo");assert.equal(toDo(""),"- [ ] ");
});
test("parts come and go with one empty line around them",()=>{
  const put=(text,at)=>{const {before,after}=around(text,at);return before+"NEW"+after;};
  assert.equal(put("",0),"NEW\n");assert.equal(put(M,M.length),M+"NEW\n");assert.equal(put("a\n",2),"a\n\nNEW\n");assert.equal(put("a\n\nb\n",3),"a\n\nNEW\n\nb\n");assert.equal(put("a",1),"a\n\nNEW\n");
  assert.equal(without("a\n\nb\n\nc\n",{from:3,to:5}),"a\n\nc\n");assert.equal(without("a\n\nb\n",{from:3,to:5}),"a\n");
});
test("new documents, names and headings to jump to",()=>{
  assert.equal(read(newMark("Trip *2027*.gmd")).blocks[0].runs.map(r=>r.t).join(""),"Trip *2027*");assert.ok(isPage("a.GMD")&&isPage("b.md")&&!isPage("c.txt")&&!isPage("gmd"));assert.equal(slug("Was es kostet, 2. Teil"),"was-es-kostet-2-teil");
});
test("forms work, and a fault does not stay",()=>{
  const text=M+"```gmd:form\ntitle: B\ninput integer n | N | 1 | 9 | 2\nshow n * 10\n```\n";assert.equal(engine.form(text,1,[["n","4"]]).outputs[0].value,"40");assert.equal(engine.form(text,1,[["n","40"]]).ok,false);assert.ok(engine.form(text,2,[]).error);assert.equal(read(M+"a\n").blocks.length,1);
});
