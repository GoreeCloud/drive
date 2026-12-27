// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createGraphClient} from "../src/graph.mjs";
import {branches} from "../dist/programs.mjs";
const origin="https://drive.example.test",S="storage$mine",A="storage$alice";
const ROLE={view:"a8d5fe5e-96e3-418d-825b-534dbdf22b99",edit:"58c63c02-1d89-4572-916a-870abc5a1b7d",owner:"312c0871-5ef7-4b3a-85b6-0e4074c64049"};
const json=(v,status=200)=>new Response(v===null?null:JSON.stringify(v),{status,headers:{"Content-Type":"application/json"}});
const names={backup:"Backup",laptop:"Lap\u202etop",old:"Old program",me:"Me"};
async function setup({writes=true,offered=["backup","laptop"],inside=[["me","owner"]],drop=null}={}){
  const state={inside:new Map(inside),drop,calls:[]};
  const fetcher=async(url,{method,body,headers})=>{
    const path=decodeURIComponent(new URL(url).pathname);state.calls.push(method+" "+path);assert.equal(new URL(url).origin,origin);assert.equal(headers.Authorization,"Bearer secret");
    if(path==="/graph/v1.0/me/drives")return json({value:[{id:S,name:"Me",driveType:"personal",root:{id:S}},{id:A,name:"Team",driveType:"project",root:{id:A}}]});
    if(path==="/graph/v1beta1/me/drive/programs")return json({value:offered.map(id=>({id,displayName:names[id]}))});
    const top="/graph/v1beta1/drives/"+S+"/root";
    if(path===top+"/permissions")return state.drop==="read"?json({},500):json({value:[...state.inside].map(([id,role])=>({id:"u:"+id,roles:[ROLE[role]??role],grantedToV2:{user:{id,displayName:names[id]}}}))});
    if(path===top+"/invite"){
      const wanted=JSON.parse(body),id=wanted.recipients[0].objectId;assert.equal(wanted.recipients.length,1);
      if(state.drop==="refused")return json({},403);if(state.inside.has(id))return json({},409);
      if(state.drop!=="kept nothing")state.inside.set(id,Object.keys(ROLE).find(r=>ROLE[r]===wanted.roles[0]));if(state.drop==="answer")throw new TypeError("lost");return json({value:[]});
    }
    if(method==="DELETE"&&path.startsWith(top+"/permissions/u:")){const id=path.split("u:")[1];if(!state.inside.has(id))return json({},404);if(state.drop!=="kept nothing")state.inside.delete(id);return new Response(null,{status:204});}
    return json({},404);
  };
  const client=createGraphClient({token:"secret",origin,fetcher,accountWrites:writes});await client.listSpaces();state.calls.length=0;
  return {client,state};
}
const short=list=>list.map(p=>[p.id,p.role]);
test("the owner sees each program, also one that is inside but not offered any more",async()=>{
  const {client}=await setup({inside:[["me","owner"],["laptop","view"],["old","edit"]]}),list=await client.programs(S);
  assert.deepEqual(short(list),[["backup",null],["laptop","view"],["old","edit"]]);assert.equal(list[1].name,"Laptop");assert.equal(list[2].permission,"u:old");
  const none=await setup({offered:[]});assert.deepEqual(await none.client.programs(S),[]);
  const strange=await setup({inside:[["laptop","00000000-0000-4000-8000-000000000000"]]});assert.deepEqual(short(await strange.client.programs(S)),[["backup",null],["laptop","other"]]);
});
test("a program is let in with one of two rights, and out again",async()=>{
  const {client,state}=await setup();
  assert.deepEqual(short(await client.letIn(S,"backup","edit")),[["backup","edit"],["laptop",null]]);
  assert.deepEqual(short(await client.letIn(S,"laptop","view")),[["backup","edit"],["laptop","view"]]);
  assert.deepEqual(short(await client.endAccess(S,"u:backup")),[["backup",null],["laptop","view"]]);
  assert.deepEqual([...state.inside],[["me","owner"],["laptop","view"]]);
});
test("the list of the server decides, also when an answer is lost",async()=>{
  let {client}=await setup({drop:"answer"});assert.deepEqual(short(await client.letIn(S,"backup","edit"))[0],["backup","edit"]);
  ({client}=await setup({drop:"kept nothing"}));await assert.rejects(client.letIn(S,"backup","edit"),{code:"uncertain"});
  ({client}=await setup({drop:"kept nothing",inside:[["backup","edit"]]}));await assert.rejects(client.endAccess(S,"u:backup"),{code:"uncertain"});
  // Let in from another window meanwhile, or ended there: what is there now is shown.
  ({client}=await setup({inside:[["backup","edit"]]}));assert.deepEqual(short(await client.letIn(S,"backup","edit"))[0],["backup","edit"]);await assert.rejects(client.letIn(S,"backup","view"),{code:"uncertain"});
  assert.deepEqual(short(await client.endAccess(S,"u:gone"))[0],["backup","edit"]);
  ({client}=await setup({drop:"refused"}));await assert.rejects(client.letIn(S,"backup","edit"),{code:"denied"});
});
test("only in the own space, and never as its owner",async()=>{
  const {client,state}=await setup();
  for(const run of [()=>client.programs(A),()=>client.letIn(A,"backup","edit"),()=>client.endAccess(A,"u:backup"),()=>client.programs("storage$other")])await assert.rejects(run(),{code:"denied"});
  for(const role of ["owner","manage",undefined,ROLE.edit])await assert.rejects(client.letIn(S,"backup",role),{code:"invalid"});
  await assert.rejects(client.letIn(S,"../x","edit"),{code:"invalid"});await assert.rejects(client.endAccess(S,"a/b"),{code:"invalid"});
  assert.deepEqual(state.calls,[]);
  const reading=await setup({writes:false});await assert.rejects(reading.client.programs(S),{code:"denied"});
  client.close();await assert.rejects(client.programs(S),{code:"session"});
});
test("each line leads from Drive to its program",()=>{
  assert.deepEqual(branches(208,[{y:52,inside:true},{y:156,inside:false}]).map(b=>[b.inside,/^M0 104H22C/.test(b.d),b.d.split(" ").at(-1)]),[[true,true,"52H92"],[false,true,"156H92"]]);
});
