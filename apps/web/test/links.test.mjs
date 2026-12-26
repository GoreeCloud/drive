// SPDX-License-Identifier: Apache-2.0
import test from "node:test";
import assert from "node:assert/strict";
import {keepLink,linkedItem,takeLink} from "../src/links.mjs";
const A="0a1b2c3d-1111-4111-8111-0123456789ab",B="0a1b2c3d-2222-4222-8222-0123456789ab",C="0a1b2c3d-3333-4333-8333-0123456789ab";
test("only a complete ID of an item or a space is taken from an address",()=>{
  for(const id of [`${A}$${B}!${C}`,`${A}$${B}`]){assert.equal(linkedItem("#f="+id),id);assert.equal(linkedItem("#f="+encodeURIComponent(id)),id);}
  for(const bad of ["","#","#f=","#f="+A,`#f=${A}$${B}!`,`#f=${A}$${B}!${C}/../x`,`#f=${A}$${B}!${C}?a=1`,`#f=https://example.org`,`#g=${A}$${B}`,"#f=%E0%A4%A","#f="+"a".repeat(400)])assert.equal(linkedItem(bad),null,bad);
});
test("the ID waits once, and not for long",()=>{
  const kept=new Map(),storage={getItem:k=>kept.get(k)??null,setItem:(k,v)=>kept.set(k,v),removeItem:k=>kept.delete(k)};
  assert.equal(takeLink(storage),null);
  keepLink("x",storage,1000);assert.equal(takeLink(storage,2000),"x");assert.equal(takeLink(storage,2000),null);
  for(const now of [999,1000+11*60*1000]){keepLink("x",storage,1000);assert.equal(takeLink(storage,now),null);assert.equal(kept.size,0);}
  kept.set("drive-open-link","{broken");assert.equal(takeLink(storage),null);
  keepLink("x",{setItem(){throw Error("no storage");}});
});
