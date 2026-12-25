// SPDX-License-Identifier: Apache-2.0
// Turns a chosen or dropped folder into a flat list of files with their folders.
export const MAX_DEPTH=32;
// Files which systems leave in folders on their own.
const LEFTOVER=/^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
const fail=message=>{throw Object.assign(Error(message),{code:"invalid"});};
const TOO_DEEP="This folder has too many levels.";

// From a folder picker, where every file carries its path. Empty folders are not reported.
export function fromPicker(files){
  const found=[];
  for(const file of files){
    const folders=(file.webkitRelativePath||"").split("/").slice(0,-1);
    if(folders.length>MAX_DEPTH)fail(TOO_DEEP);
    if(folders.length&&LEFTOVER.test(file.name))continue;
    found.push({file,folders});
  }
  return found;
}
const listed=reader=>new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
const opened=entry=>new Promise((resolve,reject)=>entry.file(resolve,reject));
// From dropped entries. Stops as soon as there are more than "most".
export async function fromEntries(entries,most){
  const found=[];
  async function visit(entry,folders){
    if(found.length>most)return;
    if(entry.isFile){
      if(!folders.length||!LEFTOVER.test(entry.name))found.push({file:await opened(entry),folders});
      return;
    }
    const inside=[...folders,entry.name],children=[];
    if(inside.length>MAX_DEPTH)fail(TOO_DEEP);
    // A reader hands over the content in parts, and nothing at the end.
    for(const reader=entry.createReader();;){
      const part=await listed(reader);if(!part.length)break;
      children.push(...part);if(children.length>most+1)break;
    }
    if(!children.length)found.push({file:null,folders:inside});
    // Files first, so that the files of one folder follow each other.
    for(const child of [...children.filter(c=>c.isFile),...children.filter(c=>!c.isFile)])await visit(child,inside);
  }
  try{for(const entry of entries)await visit(entry,[]);}
  catch(error){if(error.code==="invalid"&&error instanceof Error&&!(typeof DOMException==="function"&&error instanceof DOMException))throw error;fail("The folder could not be read completely. Nothing was uploaded.");}
  return found;
}
