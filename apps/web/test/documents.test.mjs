// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {readDocument,documentRaw,documentName,firstText,mayWrite,wordsIn,MAX_DOCUMENT} from "../dist/documents.mjs";
const file=(name,size=5)=>({kind:"file",name,size});
test("what can be written is plain text of a known kind and size",()=>{
  for(const name of ["a.txt","B.MD","c.gmd","d.json","e.csv"])assert.equal(mayWrite(file(name)),true,name);assert.equal(mayWrite(file("empty.txt",0)),true);
  for(const r of [file("a.docx"),file("a.gmdx"),file("a.png"),file("a"),file("a.txt",MAX_DOCUMENT+1),file("a.txt",null),{kind:"folder",name:"a.txt",size:1}])assert.equal(mayWrite(r),false,r.name);
});
test("bytes stay as they were around a change",async()=>{
  for(const raw of ["","a\nb\n","a\r\nb\r\n","\ufeffa\r\nb","\ufeffa\n","ä 𝒳 é\n","\ta\n"]){
    const d=await readDocument(new Blob([raw]));assert.equal(d.raw,raw);assert.ok(!d.text.includes("\r")&&!d.text.startsWith("\ufeff"));if(raw)assert.equal(documentRaw(d.text,d.form),raw);assert.equal(documentRaw(d.text+"x",d.form),raw+"x");
  }
  assert.equal(documentRaw("",{}),"\n");assert.equal(documentRaw("a\r\nb\rc"),"a\nb\nc");
});
test("what would be lost is refused",async()=>{
  for(const raw of [new Uint8Array([0xff,0xfe,65]),"a\0b","a\rb","a\r\nb\nc","a\u202eb","a\x1b[0m"])await assert.rejects(readDocument(new Blob([raw])),{code:"invalid"});
  await assert.rejects(readDocument(new Blob([new Uint8Array(MAX_DOCUMENT+1)])),/1 MB/);
});
test("names, first lines and words",()=>{
  assert.equal(documentName(" List ","markdown"),"List.md");assert.equal(documentName("List.MD","markdown"),"List.MD");assert.equal(documentName("a.md","text"),"a.md.txt");assert.equal(documentName("  ","text"),"");
  assert.equal(firstText("List.md","markdown"),"# List\n\n");assert.equal(firstText("List","text"),"");
  assert.equal(wordsIn(""),"0 words");assert.equal(wordsIn("It’s 4 p.m."),"3 words");assert.equal(wordsIn("- Käse"),"1 word");
});
