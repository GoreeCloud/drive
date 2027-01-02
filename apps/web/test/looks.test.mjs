// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {COLORS,SIGNS,NO_LOOK,findSigns,shownLook,usualSign,MAX_PINS,readLook,writeLook,changeBody,parseLooks,parsePins,writePins,signPath,signName,lookOf} from "../src/looks.mjs";
import {createOrders,createOpened} from "../src/order.mjs";
import {createPrefs} from "../src/prefs.mjs";
import {pickUp,dayText} from "../dist/dash.mjs";
import {createGraphClient} from "../src/graph.mjs";
const shelf=()=>{const box=new Map();return {box,store:()=>({getItem:k=>box.get(k)??null,setItem:(k,v)=>box.set(k,v),removeItem:k=>box.delete(k)})};};

test("a look is a color and a sign, and nothing else is taken",()=>{
  assert.equal(new Set(COLORS).size,20);assert.equal(new Set(SIGNS).size,144);
  // What earlier versions stored still means the same.
  for(const old of "home heart school plane car food leaf camera music film book work money health gift paw tool flag star lock code box sun".split(" "))assert.ok(SIGNS.includes(old),old);
  for(const old of "teal blue violet pink red orange gold green slate".split(" "))assert.ok(COLORS.includes(old),old);
  for(const s of SIGNS){assert.match(signPath(s),/^<(path|rect|circle)/);assert.ok(signName(s));}
  for(const look of [{color:"green",sign:"home"},{color:"red",sign:""},{color:"",sign:"heart"}])assert.deepEqual({...readLook(writeLook(look))},look);
  assert.equal(writeLook({}),"");assert.equal(writeLook({sign:"car"}),"- car");
  for(const bad of ["","crimson","green house","green home x","<b>","constructor","- constructor",null,undefined])assert.equal(readLook(bad),NO_LOOK,String(bad));
  assert.throws(()=>writeLook({color:"crimson",sign:""}));assert.throws(()=>writeLook({color:"red",sign:"__proto__"}));assert.equal(signPath("constructor"),"");
  assert.equal(lookOf(new Map([["a",readLook("red")]]),{kind:"file",id:"a"}),NO_LOOK);
});
test("signs are found by what people type, and usual folders have one by themselves",()=>{
  const found=text=>findSigns(text).flatMap(([,signs])=>signs);
  assert.equal(found("").length,144);assert.equal(findSigns("").length,12);assert.ok(found("holiday").includes("plane"));assert.deepEqual(found("bathroom"),["bath"]);assert.ok(found("Sport").length>=12);assert.deepEqual(found("piggy BANK"),["savings"]);assert.deepEqual(found("xyz"),[]);
  assert.equal(usualSign(" Photos "),"image");assert.equal(usualSign("House"),"");assert.equal(usualSign("constructor"),"");for(const n of ["Documents","Pictures","Music","Videos","Scans","Archive"])assert.ok(SIGNS.includes(usualSign(n)));
  const looks=new Map([["a",readLook("red")],["b",readLook("red star")]]),folder=(id,name)=>({kind:"folder",id,name});
  assert.deepEqual({...shownLook(looks,folder("a","Music"))},{color:"red",sign:"music"});assert.equal(shownLook(looks,folder("b","Music")).sign,"star");assert.equal(shownLook(looks,folder("c","House")).sign,"");assert.equal(shownLook(looks,{kind:"file",id:"x",name:"Music"}).sign,"");
});
test("what is sent holds no sign that could change its meaning",()=>{
  assert.match(changeBody("look","green home"),/<d:set><d:prop><g:look>green home<\/g:look><\/d:prop><\/d:set>/);assert.match(changeBody("pins",""),/<d:remove><d:prop><g:pins\/><\/d:prop><\/d:remove>/);
  for(const [name,value] of [["look","<x>"],["look","a&b"],["pins",'"'],["other","a"]])assert.throws(()=>changeBody(name,value));
});
test("looks and pinned folders are read from the answer of the server",()=>{
  const part=(id,inner)=>"<d:response><d:href>/x</d:href><d:propstat><d:prop><oc:fileid>"+id+"</oc:fileid>"+inner+"</d:prop></d:propstat></d:response>";
  const found=parseLooks(part("a",'<look xmlns="http://goreecloud.com/ns/drive">blue plane</look>')+part("b","")+part("c","<x:look>evil &lt;b&gt;</x:look>")+part("d","<g:look>red</g:look>"));
  assert.deepEqual([...found].map(([k,v])=>[k,v.color,v.sign]),[["a","blue","plane"],["b","",""],["c","",""],["d","red",""]]);
  assert.deepEqual(parsePins('<pins xmlns="x">s$a!1 s$a!2 s$a!1 bad &lt;</pins>'),["s$a!1","s$a!2"]);assert.deepEqual(parsePins("<d:multistatus/>"),[]);
  const many=Array.from({length:40},(_,i)=>"s$a!"+i);assert.equal(writePins(many).split(" ").length,MAX_PINS);assert.equal(parsePins("<pins>"+many.join(" ")+"</pins>").length,MAX_PINS);
});
test("a folder has an order of its own only when that is wanted; lists always have one",()=>{
  const {box,store}=shelf(),prefs=createPrefs(store),orders=createOrders(prefs,store);
  assert.deepEqual(orders.get("f1"),{sort:"name",turn:false,group:"off",only:false});assert.equal(orders.get("recent").sort,"changed");assert.equal(orders.get("recent").only,true);
  orders.set("f1",{sort:"size",turn:true,group:"kind",only:false});assert.equal(orders.get("f2").sort,"size");assert.equal(prefs.get("group"),"kind");
  orders.set("f1",{sort:"color",turn:false,group:"off",only:true});assert.equal(orders.get("f1").sort,"color");assert.equal(orders.get("f2").sort,"size");
  orders.set("starred",{sort:"kind",turn:false,group:"off",only:false});assert.equal(orders.get("starred").sort,"kind");assert.equal(prefs.get("sort"),"size");
  assert.equal(createOrders(prefs,store).get("f1").sort,"color");orders.drop("f1");assert.equal(orders.get("f1").sort,"size");
  assert.throws(()=>orders.set("f1",{sort:"random",turn:false,group:"off",only:true}));for(const bad of ["{","[1]",'{"f1":["x",true,"off"],"f2":"y"}']){box.set("drive-orders",bad);assert.equal(createOrders(prefs,store).get("f1").sort,"size");}
  for(let i=0;i<250;i++)orders.set("g"+i,{sort:"kind",turn:false,group:"off",only:true});assert.equal(Object.keys(JSON.parse(box.get("drive-orders"))).length,200);
});
test("what was opened is kept by its identity, the newest 300, and forgotten at sign-out",()=>{
  const {box,store}=shelf();let now=0;const o=createOpened(store,()=>++now);for(let i=0;i<310;i++)o.note("i"+i);o.note("i20");
  assert.equal(o.all().size,300);assert.equal([...o.all().keys()].at(-1),"i20");assert.equal(createOpened(store).all().get("i20"),311);o.drop(["i20"]);assert.equal(o.all().has("i20"),false);
  o.forget();assert.equal(box.size,0);assert.equal(o.all().size,0);const none=createOpened(()=>{throw Error();},()=>1);none.note("a");assert.equal(none.all().get("a"),1);
});
test("the dashboard starts with what was opened or changed last, each file once",()=>{
  const f=(id,modified,kind="file")=>({id,kind,modified}),opened=new Map([["b",50],["c",5]]);
  assert.deepEqual(pickUp([f("a",40),f("b",10),f("b",10),f("c",20),f("d",90,"folder"),f("e")],opened).map(e=>e.record.id+e.how),["bOpened","aChanged","cChanged"]);
  const now=new Date(2026,11,27,9,0);assert.match(dayText(new Date(2026,11,27,8,5).getTime(),now),/^today, /);assert.match(dayText(new Date(2026,11,26,8,5).getTime(),now),/^yesterday, /);assert.doesNotMatch(dayText(new Date(2026,2,3).getTime(),now),/2026/);assert.match(dayText(new Date(2024,2,3).getTime(),now),/2024/);
});
test("looks and pins are asked for and saved only where this person may",async()=>{
  const S="st$me",calls=[],json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}}),xml=(t,status=207)=>new Response("<d:multistatus>"+t+"</d:multistatus>",{status});let status=207;
  const answer=(id,inner)=>"<d:response><d:propstat><d:prop><oc:fileid>"+id+"</oc:fileid>"+inner+"</d:prop></d:propstat></d:response>";
  const client=createGraphClient({origin:"https://drive.example.test",token:"fixture.test-token",accountWrites:true,fetcher:async(url,o)=>{
    const path=decodeURIComponent(new URL(url).pathname);calls.push([o.method,path,o.headers.Depth??null,o.body??null]);
    if(path.endsWith("/me/drives"))return json({value:[{id:S,name:"Me",driveType:"personal",root:{id:S}},{id:"st$team",name:"Team",driveType:"project",root:{id:"st$team"}}]});
    if(path.endsWith("/children"))return json({value:[{id:S+"!f",name:"House",folder:{}},{id:S+"!d",name:"a.txt",file:{},size:1}]});
    if(o.method==="PROPPATCH")return xml("",status);
    if(o.method==="PROPFIND")return xml(o.body.includes("pins")?"<d:response><g:pins>"+S+"!f "+S+"!gone</g:pins></d:response>":answer(S+"!f",'<look xmlns="n">green home</look>'));
    if(path.endsWith("!f"))return json({id:S+"!f",name:"House",folder:{},size:7,parentReference:{driveId:S,id:S,path:"/"}});
    return new Response("",{status:404});
  }});
  await client.listSpaces();await assert.rejects(client.setLook(S,S,S+"!f",{color:"red",sign:""}),{code:"denied"});await client.listChildren(S,S);
  assert.equal((await client.looksIn(S,S)).get(S+"!f").sign,"home");assert.equal(calls.at(-1)[2],"1");assert.equal((await client.looksOf([S+"!f","st$x!unknown"])).size,1);assert.equal(calls.at(-1)[2],"0");
  assert.equal(client.canLook(S,S,S+"!f"),true);assert.equal(client.canLook(S,S,S+"!d"),false);await client.setLook(S,S,S+"!f",{color:"red",sign:"car"});assert.equal(calls.at(-1)[1],"/dav/spaces/"+S+"!f");assert.match(calls.at(-1)[3],/>red car</);
  assert.deepEqual(await client.readPins(S),[S+"!f",S+"!gone"]);const items=await client.readItems([S+"!f",S+"!gone","st$other!x"]);assert.deepEqual(items.map(r=>[r.name,r.space,r.path.join("/")]),[["House",S,""]]);
  await client.setPins(S,[S+"!f"]);assert.match(calls.at(-1)[3],/<g:pins>st\$me!f<\/g:pins>/);await assert.rejects(client.readPins("st$team"),{code:"denied"});await assert.rejects(client.setPins("st$team",[]),{code:"denied"});
  assert.deepEqual((await client.topFolders(S)).map(r=>r.name),["House"]);assert.equal(client.canChange(S,S,S+"!d"),true,"the open list stays as it is");status=403;await assert.rejects(client.setLook(S,S,S+"!f",{color:"",sign:""}),{code:"denied"});
});
