// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {explainAccess,stopQuestion,whenText} from "../src/lens.mjs";
const plan={id:"f",name:"Floor plan.pdf",kind:"file"},above=[{id:"h",name:"House"},{id:"k",name:"Kitchen"}];
const robin={kind:"person",id:"r",name:"Robin",permission:"1",role:"edit"},sam={kind:"person",id:"s",name:"Sam",permission:"2",role:"view"};
test("each person is explained by the place where they come in",()=>{
  const a=explainAccess({item:plan,above,people:[sam],inherited:[{...robin,from:"h"}]});
  assert.equal(a.title,"3 people can open this");assert.equal(a.text,"You, Robin and Sam. See why");
  assert.deepEqual(a.levels.map(l=>[l.name,l.note]),[["House","You and Robin come in here"],["Kitchen","Adds nobody"],["Floor plan.pdf","Sam comes in here"]]);
  assert.deepEqual(a.others.map(p=>[p.name,p.role,p.ways[0].why,p.ways[0].stop]),[["Robin","edit","You shared House.","Stop sharing House"],["Sam","view","You shared only this file.","Stop sharing this file"]]);
  assert.equal(stopQuestion(a.others[0],a.others[0].ways[0]),"Robin cannot open anything in House any more.");
  assert.equal(stopQuestion(a.others[1],a.others[1].ways[0]),"Sam cannot open it any more.");
});
test("an item nobody else can open says so",()=>{
  const a=explainAccess({item:plan,above:[],people:[],inherited:[]});
  assert.equal(a.title,"Only you can open this");assert.deepEqual(a.levels.map(l=>l.note),["You come in here"]);assert.equal(a.others.length,0);
});
test("two ways to the same item are both named, and stopping one is not called the end",()=>{
  const a=explainAccess({item:plan,above,people:[{...robin,permission:"9",role:"view"}],inherited:[{...robin,from:"h"}]});
  assert.equal(a.title,"2 people can open this");assert.equal(a.others.length,1);assert.equal(a.others[0].role,"edit");assert.equal(a.others[0].ways.length,2);
  assert.equal(stopQuestion(a.others[0],a.others[0].ways[1]),"Robin can still open it, because you shared House as well.");
  assert.equal(stopQuestion(a.others[0],a.others[0].ways[0]),"Robin can still open it, because you shared this as well.");
});
test("unknown folders above are not passed over in silence",()=>{
  const a=explainAccess({item:plan,above:null,people:[],inherited:[]});
  assert.equal(a.known,false);assert.equal(a.title,"Who can open this");assert.doesNotMatch(a.title+a.text,/Only you|not shared/);
});
test("groups, links and spaces of several people are never counted as single people",()=>{
  const group={kind:"group",id:"g",name:"Family",permission:"3",role:"view"},link={kind:"link",id:"l",name:"Link",permission:"4",role:"other"};
  const a=explainAccess({item:plan,above:[],people:[group,link],inherited:[]});
  assert.equal(a.title,"You and others can open this");assert.equal(a.link,true);assert.match(a.text,/the group Family and everyone with the link/);
  assert.equal(a.others[1].ways[0].stop,"Delete the link");assert.equal(stopQuestion(a.others[1],a.others[1].ways[0]),"The link stops working for everyone.");
  const s=explainAccess({item:{...plan,kind:"folder"},above:[],people:[],inherited:[],members:"Team"});
  assert.equal(s.title,"Everyone in Team can open this");assert.equal(s.levels[0].note,"Everyone in Team comes in here");
});
test("a long way is shortened, and places which add somebody stay",()=>{
  const deep=["a","b","c","d","e"].map(id=>({id,name:"Folder "+id}));
  const a=explainAccess({item:plan,above:deep,people:[],inherited:[{...sam,from:"d"}]});
  assert.deepEqual(a.levels.map(l=>l.name),["Folder a","3 folders","Folder d","Floor plan.pdf"]);assert.equal(a.levels[1].note,"Add nobody");
});
test("first names are used unless two people share one",()=>{
  const a=explainAccess({item:plan,above:[],people:[{...robin,name:"Robin Lane"},{...sam,name:"Sam Patel"}],inherited:[]});
  assert.equal(a.text,"You, Robin and Sam. See why");assert.equal(a.others[0].name,"Robin Lane");assert.equal(stopQuestion(a.others[0],a.others[0].ways[0]),"Robin Lane cannot open it any more.");
  const b=explainAccess({item:plan,above:[],people:[{...robin,name:"Robin Lane"},{...sam,name:"Robin Patel"}],inherited:[]});
  assert.equal(b.text,"You, Robin Lane and Robin Patel. See why");
});
test("when something changed is said by the day",()=>{
  const now=new Date(2026,11,25,15,0),time=(...a)=>new Date(...a).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"});
  assert.equal(whenText(new Date(2026,11,25,9,12).getTime(),now),"Today, "+time(2026,11,25,9,12));
  assert.equal(whenText(new Date(2026,11,24,23,59).getTime(),now),"Yesterday, "+time(2026,11,24,23,59));
  assert.match(whenText(new Date(2025,11,25,9,12).getTime(),now),/2025/);
});
test("dates and ends are part of the reason",()=>{
  const now=new Date(),at=new Date(now.getFullYear(),2,5,12).getTime(),old=new Date(2020,2,5,12).getTime();
  const a=explainAccess({item:plan,above:[],people:[{...sam,created:at,until:old}],inherited:[]});
  assert.equal(a.others[0].ways[0].why,"You shared only this file on "+new Date(at).toLocaleDateString(undefined,{month:"long",day:"numeric"})+". Ends on "+new Date(old).toLocaleDateString(undefined,{month:"long",day:"numeric",year:"numeric"})+".");
});
