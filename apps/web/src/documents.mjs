// SPDX-License-Identifier: Apache-2.0
// Plain text files that can be written in Drive: what is one, and how its bytes stay
// as they were around what somebody changed.
import {previewKind} from "./icons.mjs";
import {newMark} from "./mark.mjs";
export const MAX_DOCUMENT=1024*1024;
export const mayWrite=record=>record.kind==="file"&&record.size!==null&&(previewKind({...record,size:record.size||1},{maxText:MAX_DOCUMENT,maxMedia:0})?.as==="text");
const refuse=text=>{throw Object.assign(Error(text),{code:"invalid"});};
// The text, and what is needed to write it back in the same form.
export async function readDocument(blob){
  if(blob.size>MAX_DOCUMENT)refuse("Texts of more than 1 MB cannot be changed here. You can download it.");
  let raw;try{raw=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await blob.arrayBuffer());}catch{refuse("This file is not plain text in UTF-8, so it cannot be changed here. You can download it.");}
  const mark=raw.startsWith("\ufeff"),body=mark?raw.slice(1):raw,windows=body.includes("\r\n"),text=body.replaceAll("\r\n","\n");
  if(text.includes("\r")||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(text)||(windows&&body.replaceAll("\r\n","").includes("\n")))refuse("This file has signs that would be lost here. You can download it.");
  return {text,raw,form:{mark,windows}};
}
// A file cannot be stored without any content, so nothing becomes an empty line.
export function documentRaw(text,{mark,windows}={}){
  const lines=(text||"\n").replace(/\r\n?/g,"\n");
  return (mark?"\ufeff":"")+(windows?lines.replaceAll("\n","\r\n"):lines);
}
const ENDS={text:".txt",markdown:".md",mark:".gmd"};
// The name of a new document, with the end that belongs to its kind.
export function documentName(name,kind){
  const plain=name.trim(),end=ENDS[kind];
  return !plain?"":plain.toLowerCase().endsWith(end)?plain:plain+end;
}
export const firstText=(name,kind)=>kind==="mark"?newMark(name):kind==="markdown"?"# "+name.trim().replace(/\.md$/i,"")+"\n\n":"";
export function wordsIn(text){const n=(text.match(/[\p{L}\p{N}]+(?:['’.\-][\p{L}\p{N}]+)*/gu)??[]).length;return n.toLocaleString()+" "+(n===1?"word":"words");}
