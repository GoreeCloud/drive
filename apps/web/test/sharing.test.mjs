// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {receivedItems,sharedItems} from "../src/sharing.mjs";
import {createGraphClient} from "../src/graph.mjs";
const origin="https://drive.example.test",S="storage$mine",A="storage$alice",V="storage$shares";
const VIEW="b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5",EDIT="fb6c3e19-e378-47e5-b277-9732f9de6e21",EDITFILE="2d00ce52-1fc2-4dbc-8b95-a73b73395f5a";
const json=(v,status=200)=>new Response(v===null?null:JSON.stringify(v),{status,headers:{"Content-Type":"application/json"}});
const item=(space,id,folder,name=id)=>({id:space+"!"+id,name,...(folder?{folder:{}}:{file:{},size:3})});
const people={me:"Me Myself",bob:"Bob Baker",bea:"Bea Baker",ann:"Ann"};
const received=(id,folder,role,more={})=>({id:V+"!"+id,name:id,"@UI.Hidden":false,remoteItem:{...item(A,id,folder),parentReference:{driveId:A},createdBy:{user:{id:"alice",displayName:"Alice"}},permissions:[{id:"s:"+id,roles:[role]}]},...more});
// A small server with the answers which the real one gives, see the rehearsal.
async function setup({writes=true,mine=[],drop=null,open=true}={}){
  const rights=new Map(),calls=[],state={drop,mine};let number=0;
  const tree={[S]:[item(S,"docs",true),item(S,"a.txt",false)],[S+"!docs"]:[item(S,"inner",true)],[S+"!inner"]:[],[A+"!pics"]:[item(A,"sub",true),item(A,"p.txt",false)],[A+"!sub"]:[],[A+"!team"]:[item(A,"plans",true)],[A+"!plans"]:[]};
  const show=(id)=>(rights.get(id)??[]).map(p=>({id:p.id,roles:[p.role],grantedToV2:{user:{id:p.who,displayName:people[p.who]}}}));
  const fetcher=async(url,{method,body,headers})=>{
    const u=new URL(url),path=decodeURIComponent(u.pathname);calls.push(method+" "+path);
    assert.equal(u.origin,origin);assert.equal(headers.Authorization,"Bearer secret");
    if(path==="/graph/v1.0/me/drives")return json({value:[{id:S,name:"Me",driveType:"personal",root:{id:S}},{id:V,name:"Shares",driveType:"virtual",root:{id:V}},
      ...state.mine.map((m,i)=>({id:V+"!a:b:"+i,name:m.name,driveType:"mountpoint",root:{id:V+"!a:b:"+i}}))]});
    if(path==="/graph/v1.0/me")return json({id:"me",displayName:people.me});
    if(path==="/graph/v1.0/users"){const q=/^"(.*)"$/.exec(u.searchParams.get("$search"))[1].toLowerCase();state.asked=q;return json({value:Object.entries(people).filter(([,n])=>n.toLowerCase().includes(q)).map(([id,displayName])=>({id,displayName}))});}
    if(path==="/graph/v1beta1/me/drive/sharedWithMe")return json({value:state.mine});
    if(path==="/graph/v1beta1/me/drive/sharedByMe")return json({value:[...rights].filter(([,l])=>l.length).map(([id])=>({...Object.values(tree).flat().find(e=>e.id===id),parentReference:{driveId:S,path:id===S+"!inner"?"/docs":"/"},permissions:show(id)}))});
    let m=/items\/(.+)\/children$/.exec(path);
    if(m&&state.places?.[m[1]])return json({value:[]});
    if(m)return tree[m[1]]?json({value:tree[m[1]]}):json(null,404);
    m=/^\/graph\/v1\.0\/drives\/[^/]+\/items\/([^/]+)$/.exec(path);
    if(m){
      const there=state.places?.[m[1]];
      if(there)return json({id:m[1],name:there[0],[there[1]]:{},parentReference:{driveId:A,id:there[2]}});
      if(m[1]===S+"!top")return json({id:m[1],name:"Me",root:{},parentReference:{driveId:S,id:m[1],path:"/"}});
      const own=Object.entries(tree).find(([,list])=>list.some(e=>e.id===m[1])),id={circle:m[1],elsewhere:A+"!x",none:undefined}[state.way];
      return own?json({...own[1].find(e=>e.id===m[1]),parentReference:{driveId:S,...(state.way?{id}:{id:own[0]===S?S+"!top":own[0]})}}):json(null,404);
    }
    m=/^\/graph\/v1beta1\/drives\/(.+?)\/items\/(.+?)\/(invite|permissions)(?:\/(.+))?$/.exec(path);
    if(m){
      const [,space,id,what,pid]=m,list=rights.get(id)??[];assert.equal(space,S);
      if(method==="GET")return state.drop==="read"?json({},500):json(list.length?{value:show(id)}:{});
      if(state.drop==="before")throw TypeError("offline");
      const wanted=body?JSON.parse(body):null;
      if(what==="invite"){
        const who=wanted.recipients[0].objectId;if(list.some(p=>p.who===who))return json({},409);
        if(!state.lie)rights.set(id,[...list,{id:"st:sp:"+ ++number,who,role:wanted.roles[0]}]);
      }else if(method==="PATCH")rights.set(id,list.map(p=>p.id===pid?{...p,role:wanted.roles[0]}:p));
      else rights.set(id,list.filter(p=>p.id!==pid));
      if(state.drop==="after"){state.drop=null;throw TypeError("offline");}
      if(state.drop==="then")state.drop="read";
      return method==="DELETE"?json(null,204):json({value:[]});
    }
    return json(null,404);
  };
  const client=createGraphClient({origin,token:"secret",fetcher,accountWrites:writes});
  await client.listSpaces();if(open)await client.listChildren(S,S);
  return {client,rights,calls,state};
}
const code=want=>error=>error.code===want;
test("a received share does not stop the list of spaces",async()=>{
  const {client}=await setup({mine:[received("pics",true,VIEW)]});
  assert.deepEqual((await client.listSpaces()).map(s=>s.id),[S,V]);
});
test("people are found by three letters or more, without oneself",async()=>{
  const {client,calls,state}=await setup();
  assert.deepEqual((await client.findPeople(" Baker ")).map(p=>p.id),["bob","bea"]);
  assert.deepEqual(await client.findPeople("myself"),[]);
  assert.equal(calls.filter(c=>c==="GET /graph/v1.0/me").length,1);
  await client.findPeople('bak" OR "x');assert.equal(state.asked,"bak  or  x");
  const before=calls.length;
  for(const text of ["ba",'b"'," b  "])await assert.rejects(client.findPeople(text),code("invalid"),text);
  assert.equal(calls.length,before);
});
test("a right is given, changed and taken, and each time read back",async()=>{
  const {client,rights,calls}=await setup();
  let now=await client.changeAccess(S,S+"!docs",{account:"bob",role:"view"});
  assert.deepEqual(now.map(p=>({...p})),[{permission:"st:sp:1",role:"view",kind:"person",id:"bob",name:"Bob Baker"}]);
  now=await client.changeAccess(S,S+"!docs",{permission:"st:sp:1",role:"edit"});assert.equal(now[0].role,"edit");assert.equal(rights.get(S+"!docs")[0].role,EDIT);
  await assert.rejects(client.changeAccess(S,S+"!docs",{account:"bob",role:"view"}),code("conflict"));
  assert.deepEqual(await client.changeAccess(S,S+"!docs",{permission:"st:sp:1"}),[]);
  await client.changeAccess(S,S+"!a.txt",{account:"ann",role:"edit"});assert.equal(rights.get(S+"!a.txt")[0].role,EDITFILE);
  assert.equal(calls.filter(c=>c.endsWith("/permissions")).length,4);
});
test("rights on folders above are named",async()=>{
  const {client}=await setup();
  await client.changeAccess(S,S+"!docs",{account:"bob",role:"view"});
  await client.listChildren(S,S+"!docs");
  const {people:own,inherited}=await client.readAccess(S,S+"!inner",[{id:S+"!docs",name:"docs"},{id:"storage$x!y",name:"unknown"}]);
  assert.deepEqual(own,[]);assert.deepEqual(inherited.map(p=>[p.id,p.role,p.via]),[["bob","view","docs"]]);
});
test("who can open an item is read beside other work, and only for own items that were seen",async()=>{
  const {client,calls}=await setup();
  await client.changeAccess(S,S+"!docs",{account:"bob",role:"view"});
  const [people]=await Promise.all([client.accessOf(S,S+"!docs"),client.listChildren(S,S)]);assert.deepEqual(people.map(p=>p.name),["Bob Baker"]);
  await client.listChildren(S,S+"!docs");
  // The folder that is open is not in its own list.
  assert.equal(client.canExplain(S,S+"!docs"),true);assert.equal(client.canShare(S,S+"!docs"),true);assert.equal((await client.accessOf(S,S+"!docs")).length,1);
  const before=calls.length;
  for(const [space,id] of [[S,S],[S,S+"!other"],[V,V+"!x"],["storage$no","storage$no!x"]]){assert.equal(client.canExplain(space,id),false,id);await assert.rejects(client.accessOf(space,id),code("denied"));await assert.rejects(client.wayTo(space,id),code("denied"));}
  assert.equal(calls.length,before);
  const seen=await setup({mine:[received("pics",true,VIEW)]});await seen.client.listShared();assert.equal(seen.client.canExplain(A,A+"!pics"),false);
});
test("the way to an item is followed up to its space, and odd ways are refused",async()=>{
  const {client,state}=await setup();await client.listChildren(S,S+"!docs");
  assert.deepEqual((await client.wayTo(S,S+"!inner")).map(f=>({...f})),[{id:S+"!docs",name:"docs"}]);
  await client.listChildren(S,S);assert.deepEqual(await client.wayTo(S,S+"!docs"),[]);
  for(const way of ["circle","elsewhere","none"]){state.way=way;await assert.rejects(client.wayTo(S,S+"!docs"),code("invalid"),way);}
});
test("the item of a link is found by its ID, only in the own spaces",async()=>{
  const {client,state,calls}=await setup();const plain=v=>JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(await client.locate(S+"!inner")),{space:S,item:{id:S+"!inner",name:"inner",kind:"folder"},folders:[{id:S+"!docs",name:"docs"}]});
  // A folder deep inside can be opened although its folders were never listed.
  await client.listChildren(S,S+"!inner");
  assert.deepEqual(plain(await client.locate(S)),{space:S,item:null,folders:[]});
  for(const id of ["storage$no!x","storage$no",A+"!pics"])await assert.rejects(client.locate(id),code("denied"),id);
  // For a space of somebody else only the list of what is shared is asked for.
  assert.deepEqual([...new Set(calls.slice(-3))],["GET /graph/v1beta1/me/drive/sharedWithMe"]);
  state.way="circle";await assert.rejects(client.locate(S+"!docs"),code("invalid"));
});
test("a link leads into what somebody shares, and never above it",async()=>{
  const places={[A+"!inner"]:["Inner","folder",A+"!pics"],[A+"!deep.jpg"]:["deep.jpg","file",A+"!inner"],[A+"!pics"]:["pics","folder",A+"!secret"],[A+"!other"]:["other","file",A+"!secret"],[A+"!secret"]:["secret","folder",A+"!top"],[A+"!top"]:["Ann","root",A+"!top"]};
  for(const edit of [false,true]){
    const {client,state}=await setup({mine:[received("pics",true,edit?EDIT:VIEW),received("one.txt",false,VIEW)]}),plain=v=>JSON.parse(JSON.stringify(v));state.places=places;
    const deep=await client.locate(A+"!deep.jpg");assert.equal(deep.top.id,A+"!pics");assert.deepEqual(plain({item:deep.item,folders:deep.folders}),{item:{id:A+"!deep.jpg",name:"deep.jpg",kind:"file"},folders:[{id:A+"!inner",name:"Inner"}]});
    assert.deepEqual(plain((await client.locate(A+"!inner")).folders),[]);assert.equal(client.knowsFolder(A,A+"!inner"),true);await client.listChildren(A,A+"!inner");assert.equal(client.canUpload(A,A+"!inner"),edit);
    for(const id of [A+"!pics",A+"!one.txt"]){const found=await client.locate(id);assert.equal(found.top.id,id);assert.equal(found.item.id,id);}
    for(const id of [A+"!other",A+"!secret",A+"!top",A+"!gone",A])await assert.rejects(client.locate(id),error=>["denied","invalid"].includes(error.code)||!!error.code,id);
    assert.equal(client.knowsFolder(A,A+"!secret"),false);
  }
});
test("when something was shared is read, and an odd date is left out",()=>{
  const share=created=>({entry:{},parentReference:{driveId:S},permissions:[{id:"a",roles:[VIEW],createdDateTime:created,grantedToV2:{user:{id:"bob",displayName:"Bob"}}}]});
  assert.equal(sharedItems({value:[share("2026-12-02T10:00:00Z")]})[0].people[0].created,Date.UTC(2026,11,2,10));
  assert.equal("created" in sharedItems({value:[share("soon")]})[0].people[0],false);
});
test("lost answers are resolved by the list of the server",async()=>{
  const {client,rights,state}=await setup({drop:"after"});
  assert.equal((await client.changeAccess(S,S+"!docs",{account:"bob",role:"view"})).length,1);
  state.drop="before";await assert.rejects(client.changeAccess(S,S+"!docs",{account:"bea",role:"view"}),e=>e.code==="uncertain"&&/was not made/.test(e.message));
  state.drop="then";await assert.rejects(client.changeAccess(S,S+"!docs",{permission:"st:sp:1"}),e=>e.code==="uncertain"&&/not known/.test(e.message));
  assert.equal(rights.get(S+"!docs").length,0);
  state.drop=null;state.lie=true;await assert.rejects(client.changeAccess(S,S+"!docs",{account:"bea",role:"view"}),e=>e.code==="uncertain"&&/did not keep/.test(e.message));
});
test("only listed items of own spaces can be shared, and only in a session that may write",async()=>{
  const {client}=await setup({mine:[received("team",true,EDIT)]});
  assert.equal(client.canShare(S,S+"!docs"),true);
  for(const [space,id] of [[S,S],[S,S+"!inner"],[A,A+"!team"],[V,V+"!x"],["other$x","other$x!y"]])assert.equal(client.canShare(space,id),false,id);
  await client.listShared();await client.listChildren(A,A+"!team");
  assert.equal(client.canShare(A,A+"!plans"),false);await assert.rejects(client.changeAccess(A,A+"!plans",{account:"bob",role:"view"}),code("denied"));
  assert.equal((await setup({writes:false})).client.canShare(S,S+"!docs"),false);
});
test("received folders open by themselves and keep to the right that was given",async()=>{
  const {client}=await setup({mine:[received("pics",true,VIEW),received("team",true,EDIT),received("p.txt",false,VIEW),received("old",true,VIEW,{"@UI.Hidden":true})]});
  await assert.rejects(client.listChildren(A,A+"!pics"),code("denied"));
  const list=await client.listShared();
  assert.deepEqual(list.map(r=>[r.name,r.kind,r.by,r.edit]),[["pics","folder","Alice",false],["team","folder","Alice",true],["p.txt","file","Alice",false]]);
  assert.equal(client.canDownload(A,A+"!p.txt"),true);
  await assert.rejects(client.listChildren(A,A),code("denied"));
  await client.listChildren(A,A+"!pics");assert.equal(client.canUpload(A,A+"!pics"),false);assert.equal(client.canChange(A,A+"!pics",A+"!p.txt"),false);
  await client.listChildren(A,A+"!sub");assert.equal(client.canUpload(A,A+"!sub"),false);
  await client.listShared();await client.listChildren(A,A+"!team");assert.equal(client.canUpload(A,A+"!team"),true);assert.equal(client.canChange(A,A+"!team",A+"!plans"),true);
  await client.listChildren(A,A+"!plans");assert.equal(client.canUpload(A,A+"!plans"),true);
  assert.equal(client.canUseTrash(A),false);assert.equal(client.canStar(A,A+"!plans"),false);
  assert.equal(client.knowsFolder(A,A+"!team"),true);await client.listSpaces();assert.equal(client.knowsFolder(A,A+"!team"),false);
});
test("a right that was lowered is lower after the next look",async()=>{
  const {client,state}=await setup({mine:[received("team",true,EDIT)]});
  await client.listShared();await client.listChildren(A,A+"!team");assert.equal(client.canUpload(A,A+"!team"),true);
  state.mine=[received("team",true,VIEW)];await client.listShared();await client.listChildren(A,A+"!team");assert.equal(client.canUpload(A,A+"!team"),false);
  await client.listChildren(A,A+"!plans");assert.equal(client.canUpload(A,A+"!plans"),false);
});
test("the own shares name place and people",async()=>{
  const {client}=await setup();
  await client.changeAccess(S,S+"!docs",{account:"bob",role:"view"});await client.listChildren(S,S+"!docs");await client.changeAccess(S,S+"!inner",{account:"ann",role:"edit"});
  const list=await client.listSharedByMe();
  assert.deepEqual(list.map(r=>[r.name,r.path.join("/"),r.people.map(p=>p.name).join()]),[["docs","","Bob Baker"],["inner","docs","Ann"]]);
  assert.equal(client.canShare(S,S+"!inner"),true);
});
test("odd answers are refused, and unknown rights are not translated",()=>{
  const bad=structuredClone(received("pics",true,VIEW));bad.remoteItem.parentReference.driveId="storage$other";
  for(const body of [null,{value:{}},{value:[bad]}])assert.throws(()=>receivedItems(body),code("invalid"));
  assert.deepEqual(receivedItems({}),[]);
  const p=(more)=>({value:[{id:S+"!x",name:"x",folder:{},parentReference:{driveId:S,path:"/"},permissions:[{id:"p:1",roles:[VIEW],grantedToV2:{user:{id:"bob",displayName:"B\u202eob"}},...more}]}]});
  const read=more=>sharedItems(p(more))[0].people[0];
  assert.equal(read({}).name,"Bob");assert.equal(read({roles:["x"]}).role,"other");assert.equal(read({roles:[VIEW,EDIT]}).role,"other");
  assert.equal(read({link:{type:"view"}}).kind,"link");assert.equal(read({grantedToV2:{group:{id:"g",displayName:"All"}}}).kind,"group");
  assert.equal(read({expirationDateTime:"2027-01-01T00:00:00Z"}).until,Date.UTC(2027,0,1));
  assert.throws(()=>read({id:"../x"}),code("invalid"));assert.throws(()=>read({grantedToV2:{user:{id:"a/b",displayName:"x"}}}),code("invalid"));
});
