// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {compareFolders,suggested,differenceText,outcomeText} from "../src/compare.mjs";
import {parseChecksums} from "../src/transfer.mjs";
const file=(id,name,size,modified)=>({id,name,kind:"file",size,modified,version:'"v"'}),folder=(id,name,modified=1e6)=>({id,name,kind:"folder",size:null,modified});
const S=(folder)=>({space:"s",folder}),day=864e5;
async function run(tree,sums={},extra={}){
  const reads=[],asked=[];
  const lines=await compareFolders(S("L"),S("R"),{list:async(space,id)=>{reads.push(id);if(!tree[id])throw Object.assign(Error("gone"),{code:"denied"});return tree[id];},checksums:async(space,id)=>{asked.push(id);return new Map(Object.entries(sums));},...extra});
  return {lines,reads,asked,say:lines.map(l=>[l.name,l.state,l.way,l.can].join(" "))};
}
test("what is only on one side, newer, or the same",async()=>{
  const r=await run({L:[folder("a","Before"),file("1","Plan.pdf",42,9*day),file("2","Budget.xlsx",41,2*day),file("3","Oak.jpg",31,day),file("4","Same.txt",5,day)],
    R:[file("11","Plan.pdf",40,day),file("12","Budget.xlsx",48,9*day),file("13","Sink.jpg",26,day),file("14","Same.txt",5,day+1500)],a:[file("x","x",1,1),file("y","y",1,1)]});
  assert.deepEqual(r.say,["Before left r true","Budget.xlsx both l true","Oak.jpg left r true","Plan.pdf both r true","Same.txt same  false","Sink.jpg right l true"]);
  assert.deepEqual(r.lines[0].counts,[2,null]);assert.deepEqual(r.asked,[]);
  assert.deepEqual(r.lines.filter(l=>suggested(l,0)).map(l=>l.name),["Before","Budget.xlsx","Oak.jpg","Plan.pdf"]);assert.deepEqual(r.lines.filter(l=>suggested(l,1)).map(l=>l.name),["Budget.xlsx","Plan.pdf","Sink.jpg"]);
});
test("another date with the same content is no difference",async()=>{
  const tree={L:[file("1","a",5,day),file("2","b",5,day),file("3","c",5,day)],R:[file("11","a",5,3*day),file("12","b",5,3*day),file("13","c",5,day)]};
  const r=await run(tree,{1:"x",11:"x",2:"y",12:"z"});assert.deepEqual(r.say,["a same  false","b both l true","c same  false"]);assert.deepEqual(r.asked,["L","R"]);
  // Without checksums the date decides.
  assert.deepEqual((await run(tree)).lines.map(l=>l.state),["both","both","same"]);
  // The same date but another size: nothing says which one is wanted, so nothing is chosen.
  const [odd]=(await run({L:[file("1","a",5,day)],R:[file("2","a",6,day)]})).lines;assert.deepEqual([odd.state,odd.can,suggested(odd,0)],["both",true,false]);
});
test("folders with the same name are compared whole, and never copied over each other",async()=>{
  const tree={L:[folder("a","Deep"),folder("b","Like")],R:[folder("A","Deep"),folder("B","Like")],a:[folder("c","In")],A:[folder("C","In"),file("z","z",1,1)],b:[folder("d","In")],B:[folder("D","In")],d:[file("1","f",3,day)],D:[file("2","f",3,day)],c:[],C:[]};
  const r=await run(tree);assert.deepEqual(r.say,["Deep both  false","Like same  false"]);assert.deepEqual(r.lines[0].counts,[1,2]);assert.equal(r.lines[0].folders,true);
  tree.D=[file("2","f",4,day)];assert.equal((await run(tree)).lines[1].state,"both");
  // A gigantic tree is not read to its end.
  const wide={L:[folder("w","Wide")],R:[folder("W","Wide")]};for(const [top,p] of [["w","l"],["W","r"]]){wide[top]=Array.from({length:400},(_,i)=>folder(p+i,"f"+i));for(let i=0;i<400;i++)wide[p+i]=[];}
  const big=await run(wide);assert.equal(big.lines[0].state,"unread");assert.ok(big.reads.length<=301);
});
test("what cannot go to the other side is not offered",async()=>{
  const r=await run({L:[file("1","Plan.pdf",1,1),folder("2","Mixed"),{id:"3",name:"Link",kind:"other",size:null}],R:[file("11","plan.pdf",1,1),file("12","Mixed",1,1)],2:[]});
  assert.deepEqual(r.lines.map(l=>l.name+" "+l.state+" "+l.can).sort(),["Link left false","Mixed both false","Plan.pdf left false","plan.pdf right false"]);
  await assert.rejects(run({L:[],R:[]},{},{stop(){throw Object.assign(Error("closed"),{code:"session"});}}),e=>e.code==="session");
});
test("the words, and the checksums of the server",()=>{
  assert.equal(differenceText(0),"No differences");assert.equal(differenceText(1),"1 difference");
  assert.match(outcomeText(2,90),/^2 files get a new version\. What was there is kept for 90 days, and nothing is deleted\. Compared by name/);assert.match(outcomeText(1,null),/^One file gets a new version\. What was there is kept as an earlier version,/);assert.match(outcomeText(0,90),/^Nothing is replaced or deleted\./);
  const one=(id,sum)=>`<d:response><d:href>/x</d:href><d:propstat><d:prop><oc:fileid>${id}</oc:fileid>${sum?`<oc:checksums><oc:checksum>${sum}</oc:checksum></oc:checksums>`:""}</d:prop></d:propstat></d:response>`,sha="a".repeat(40);
  assert.deepEqual([...parseChecksums(`<d:multistatus>${one("s!1","SHA1:"+sha+" MD5:"+"b".repeat(32)+" ADLER32:00000001")}${one("s!2")}${one("s!3","MD5:"+"b".repeat(32)+" SHA1:"+sha)}</d:multistatus>`)],[["s!1",sha],["s!3",sha]]);
});
