// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createGraphClient} from "../src/graph.mjs";
import {trashEntries} from "../src/manage.mjs";
const origin="https://drive.example.test",space="storage$space",token="fixture.test-token",other="storage$other";
const json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}});
const list=(...records)=>json({value:records});
const file=(id,name)=>({id:space+"!"+id,name,file:{},size:3}),folder=(id,name)=>({id:space+"!"+id,name,folder:{}});
const status=s=>new Response(null,{status:s});
const A=file("a","Report.txt"),B=file("b","Other.txt"),F=folder("f","Archive");
const row=(key,location,extra={})=>({href:"/dav/spaces/trash-bin/storage$space/"+key,location,deleted:"1766400000",size:"3",folder:false,...extra});
async function setup(replies,options={}){
  const calls=[];
  const client=createGraphClient({origin,token,accountWrites:true,processingDelay:1,parseTrash:text=>JSON.parse(text),...options,fetcher:async(url,o)=>{
    calls.push({url,...o});
    assert.equal(o.redirect,"error");assert.equal(o.credentials,"omit");assert.equal(o.headers.Authorization,"Bearer "+token);
    if(url.endsWith("/me/drives"))return json({value:[{id:space,name:"Mine",driveType:options.driveType??"personal",root:{id:space}},{id:other,name:"Other",root:{id:other}}]});
    const next=replies.shift();assert.ok(next,"unexpected request "+o.method+" "+url);
    return typeof next==="function"?next():next;
  }});
  await client.listSpaces();await client.listChildren(space,space);
  return {client,calls,replies,changes:()=>calls.filter(c=>!["GET","PROPFIND"].includes(c.method))};
}
const code=expected=>error=>error.code===expected;

test("rename moves by identity, never replaces, and reads the result back",async()=>{
  const f=await setup([list(A,B),status(201),list({...A,name:"Summary é.txt"},B)]);
  assert.equal(f.client.canChange(space,space,A.id),true);
  const renamed=await f.client.renameItem(space,space,A.id,"Summary é.txt");
  assert.equal(renamed.name,"Summary é.txt");
  const [move]=f.changes();
  assert.equal(move.method,"MOVE");assert.equal(move.url,origin+"/dav/spaces/storage%24space!a");
  assert.equal(move.headers.Destination,origin+"/dav/spaces/storage%24space/Summary%20%C3%A9.txt");assert.equal(move.headers.Overwrite,"F");
  // A new listing is needed before the next change.
  assert.equal(f.client.canChange(space,space,A.id),false);
  await assert.rejects(f.client.deleteItem(space,space,A.id),code("denied"));
  assert.equal(f.changes().length,1);
});
test("unusable or taken names are refused before any request",async()=>{
  const f=await setup([list(A,B)]);
  for(const name of ["","..","a/b","a\\b","x.","CON.txt","a%2fb","a\u202eb",A.name])await assert.rejects(f.client.renameItem(space,space,A.id,name),code("invalid"));
  assert.equal(f.client.canChange(space,space,A.id),true);
  await assert.rejects(f.client.renameItem(space,space,A.id,"OTHER.txt"),code("conflict"));
  assert.equal(f.changes().length,0);
  // Changing only the case of the own name is not a conflict.
  const g=await setup([list(A,B),status(201),list({...A,name:"REPORT.txt"},B)]);
  assert.equal((await g.client.renameItem(space,space,A.id,"REPORT.txt")).name,"REPORT.txt");
});
test("server answers are explained and never retried",async()=>{
  for(const [reply,expected] of [[403,"denied"],[404,"denied"],[409,"conflict"],[412,"conflict"],[423,"locked"],[425,"locked"],[500,"uncertain"],[200,"uncertain"],[401,"session"]]){
    const f=await setup([list(A),status(reply)]);
    await assert.rejects(f.client.renameItem(space,space,A.id,"New.txt"),code(expected),String(reply));
    assert.equal(f.changes().length,1);
  }
  const lost=await setup([list(A),()=>{throw Error("network");}]);
  await assert.rejects(lost.client.renameItem(space,space,A.id,"New.txt"),code("uncertain"));
  assert.equal(lost.changes().length,1);
  for(const after of [list(A),list({...A,name:"Else.txt"}),list(),list({...folder("a","New.txt")}),()=>{throw Error("network");}]){
    const f=await setup([list(A),status(201),after]);
    await assert.rejects(f.client.renameItem(space,space,A.id,"New.txt"),code("uncertain"));
  }
});
test("a dropped connection is resolved by looking, not by sending again",async()=>{
  const drop=()=>{throw Error("network changed");};
  const renamed=()=>list({...A,name:"New.txt"});
  // The change arrived, the answer was lost; the change was slow; the first look was dropped too.
  for(const replies of [[drop,renamed],[drop,()=>list(A),renamed],[drop,drop,renamed],[status(201),drop,renamed]]){
    const f=await setup([list(A),...replies]);
    assert.equal((await f.client.renameItem(space,space,A.id,"New.txt")).name,"New.txt");
    assert.equal(f.changes().length,1);assert.equal(f.replies.length,0);
  }
  // It never shows: unconfirmed after three looks.
  const never=await setup([list(A),drop,()=>list(A),()=>list(A),()=>list(A)]);
  await assert.rejects(never.client.renameItem(space,space,A.id,"New.txt"),code("uncertain"));
  assert.equal(never.changes().length,1);assert.equal(never.replies.length,0);
  const removed=await setup([list(A,B),drop,()=>list(A,B),()=>list(B)]);
  await removed.client.deleteItem(space,space,A.id);assert.equal(removed.changes().length,1);
  const restored=await setup([list(),listing(row("k1","Old.txt")),drop,()=>listing()]);
  await restored.client.listTrash(space);
  assert.equal((await restored.client.restoreItem(space,"k1")).entries.length,0);assert.equal(restored.changes().length,1);
  // Losing the session ends it at once.
  const ended=await setup([list(A),drop,()=>status(401)]);
  await assert.rejects(ended.client.renameItem(space,space,A.id,"New.txt"),code("session"));
  assert.equal(ended.replies.length,0);
});
test("an item is picked in one folder and placed in another of the same space",async()=>{
  const f=await setup([list(A,F),list(B),status(201),list(B,A)]);
  assert.deepEqual({...f.client.pickItem(space,space,A.id)},{space,parent:space,id:A.id,name:A.name,kind:"file"});
  await assert.rejects(f.client.placePicked(space,space,[space]),code("conflict"));
  await f.client.listChildren(space,F.id);
  assert.equal(f.client.pickedItem().id,A.id);
  await f.client.placePicked(space,F.id,[space,F.id]);
  assert.equal(f.client.pickedItem(),null);
  const [move]=f.changes();
  assert.equal(move.headers.Destination,origin+"/dav/spaces/storage%24space!f/Report.txt");
  const taken=await setup([list(A,F),list({...B,name:"report.TXT"})]);
  taken.client.pickItem(space,space,A.id);await taken.client.listChildren(space,F.id);
  await assert.rejects(taken.client.placePicked(space,F.id,[space,F.id]),code("conflict"));
  assert.equal(taken.client.pickedItem().id,A.id);assert.equal(taken.changes().length,0);
  taken.client.dropPicked();assert.equal(taken.client.pickedItem(),null);
});
test("a folder cannot enter itself, and items stay in their space",async()=>{
  const f=await setup([list(F),list(folder("g","Inner")),list()]);
  f.client.pickItem(space,space,F.id);
  await f.client.listChildren(space,F.id);
  await assert.rejects(f.client.placePicked(space,F.id,[space,F.id]),code("conflict"));
  await f.client.listChildren(other,other);
  await assert.rejects(f.client.placePicked(other,other,[other]),code("denied"));
  assert.equal(f.changes().length,0);
  f.client.close();assert.equal(f.client.pickedItem(),null);
});
test("delete is confirmed by the listing",async()=>{
  const f=await setup([list(A,B),status(204),list(B)]);
  f.client.pickItem(space,space,A.id);
  await f.client.deleteItem(space,space,A.id);
  assert.deepEqual(f.changes().map(c=>[c.method,c.url]),[["DELETE",origin+"/dav/spaces/storage%24space!a"]]);
  assert.equal(f.client.pickedItem(),null);
  const still=await setup([list(A),status(204),list(A)]);
  await assert.rejects(still.client.deleteItem(space,space,A.id),code("uncertain"));
});
test("only listed items of an open, writable folder can be changed",async()=>{
  const remote={id:space+"!r",name:"Remote",remoteItem:{},folder:{}};
  const f=await setup([list(A,remote)]);
  for(const id of [remote.id,space,space+"!unknown",other+"!a"]){
    assert.equal(f.client.canChange(space,space,id),false);
    await assert.rejects(f.client.deleteItem(space,space,id),code("denied"));
    assert.throws(()=>f.client.pickItem(space,space,id),code("denied"));
  }
  for(const options of [{accountWrites:false},{accountWrites:false,developmentWrites:true},{driveType:"virtual"}]){
    const g=await setup([list(A)],options);
    assert.equal(g.client.canChange(space,space,A.id),false);assert.equal(g.client.canUseTrash(space),false);
    await assert.rejects(g.client.renameItem(space,space,A.id,"New.txt"),code("denied"));
    await assert.rejects(g.client.deleteItem(space,space,A.id),code("denied"));
    await assert.rejects(g.client.listTrash(space),code("denied"));
    assert.equal(g.changes().length,0);
  }
});
const listing=(...rows)=>new Response(JSON.stringify([{href:"/dav/spaces/trash-bin/storage%24space/",location:null,deleted:null,size:null,folder:true},...rows]),{status:207});
test("trash is listed and an item goes back to its original place",async()=>{
  const f=await setup([list(A),listing(row("k1","Archive/Old é.txt"),row("k2","Top",{folder:true,href:"/dav/spaces/trash-bin/storage$space/k2/",deleted:"1766400001"})),status(201),listing(row("k2","Top",{folder:true}))]);
  const entries=await f.client.listTrash(space);
  assert.deepEqual(entries.map(e=>[e.key,e.name,e.parents.join("/"),e.folder,e.size]),[["k2","Top","",true,null],["k1","Old é.txt","Archive",false,3]]);
  const call=f.calls.at(-1);assert.equal(call.method,"PROPFIND");assert.equal(call.headers.Depth,"1");assert.equal(call.url,origin+"/dav/spaces/trash-bin/storage%24space");
  assert.equal(f.client.canChange(space,space,A.id),false);
  await assert.rejects(f.client.restoreItem(space,"unknown"),code("denied"));
  const {entry,entries:left}=await f.client.restoreItem(space,"k1");
  assert.equal(entry.name,"Old é.txt");assert.equal(left.length,1);
  const [move]=f.changes();
  assert.equal(move.url,origin+"/dav/spaces/trash-bin/storage%24space/k1");assert.equal(move.headers.Overwrite,"F");
  assert.equal(move.headers.Destination,origin+"/dav/spaces/storage%24space/Archive/Old%20%C3%A9.txt");
});
test("a restore that would replace something is refused and explained",async()=>{
  for(const [location,text] of [["Archive/Old.txt","no longer exists"],["Old.txt","already exists"]]){
    const f=await setup([list(),listing(row("k1",location)),status(location.includes("/")?409:412)]);
    await f.client.listTrash(space);
    await assert.rejects(f.client.restoreItem(space,"k1"),e=>e.code==="conflict"&&e.message.includes(text));
    assert.equal(f.changes().length,1);
  }
  const kept=await setup([list(),listing(row("k1","Old.txt")),status(201),listing(row("k1","Old.txt"))]);
  await kept.client.listTrash(space);
  await assert.rejects(kept.client.restoreItem(space,"k1"),code("uncertain"));
});
test("only listed items are deleted for good, each by itself, and the result is read back",async()=>{
  const rows=["k1","k2","k3"].map(k=>row(k,k+".txt")),late=row("late","late.txt");
  const f=await setup([list(),listing(...rows),status(204),status(404),listing(rows[2],late)]);
  await f.client.listTrash(space);const seen=[];
  const result=await f.client.purgeItems(space,["k1","k2"],undefined,p=>seen.push(p.done+"/"+p.total));
  assert.deepEqual([result.deleted,result.left,result.problem],[2,0,""]);assert.deepEqual(result.entries.map(e=>e.key).sort(),["k3","late"]);assert.deepEqual(seen,["1/2","2/2"]);
  assert.deepEqual(f.changes().map(c=>[c.method,c.url]),["k1","k2"].map(k=>["DELETE",origin+"/dav/spaces/trash-bin/storage%24space/"+k]));
  for(const keys of [[],["unknown"],["k1"],["k3","unknown"],[""]])await assert.rejects(f.client.purgeItems(space,keys),code("denied"));
  assert.equal(f.changes().length,2);
});
test("an incomplete deletion is reported as such",async()=>{
  const rows=["k1","k2","k3"].map(k=>row(k,k+".txt"));
  // What the first one is refused, the others are not asked for.
  const refused=await setup([list(),listing(...rows),status(403),listing(...rows)]);
  await refused.client.listTrash(space);
  const r=await refused.client.purgeItems(space,["k1","k2","k3"]);
  assert.deepEqual([r.deleted,r.left],[0,3]);assert.match(r.problem,/not allowed/);assert.equal(refused.changes().length,1);
  // A later problem: what is under way is awaited and counted as the server lists it.
  const later=await setup([list(),listing(...rows),status(204),status(403),status(204),listing(rows[1])]);
  await later.client.listTrash(space);
  const l=await later.client.purgeItems(space,["k1","k2","k3"]);
  assert.deepEqual([l.deleted,l.left],[2,1]);assert.match(l.problem,/not allowed/);assert.equal(later.changes().length,3);
  // A lost answer is repeated: the item is gone, or goes now.
  const lost=await setup([list(),listing(rows[0]),()=>{throw Error("network");},status(404),listing()]);
  await lost.client.listTrash(space);assert.equal((await lost.client.purgeItems(space,["k1"])).deleted,1);
  const dead=await setup([list(),listing(rows[0]),...Array.from({length:3},()=>()=>{throw Error("network");}),listing(rows[0])]);
  await dead.client.listTrash(space);const d=await dead.client.purgeItems(space,["k1"]);assert.equal(d.left,1);assert.match(d.problem,/could not be confirmed/);
  const ended=await setup([list(),listing(rows[0]),status(401)]);
  await ended.client.listTrash(space);await assert.rejects(ended.client.purgeItems(space,["k1"]),code("session"));
});
test("many items leave the trash several at once, never more than six, and nothing new after a problem",async()=>{
  const keys=Array.from({length:40},(_,i)=>"k"+i),rows=keys.map(k=>row(k,k+".txt"));
  for(const bad of [-1,10]){
    let now=0,most=0,sent=0;const alone=[],gone=new Set();
    const answer=async()=>{const n=sent++;now++;most=Math.max(most,now);if(n<2)alone.push(now);await new Promise(ok=>setTimeout(ok,3));now--;if(n===bad)return status(403);gone.add(keys[n]);return status(204);};
    const f=await setup([list(),listing(...rows),...keys.map(()=>answer)]);await f.client.listTrash(space);
    if(bad>=0)f.replies.splice(16);f.replies.push(()=>listing(...rows.filter(r=>!gone.has(r.href.split("/").at(-1)))));
    const said=[],r=await f.client.purgeItems(space,keys,undefined,p=>said.push(p));
    assert.equal(most,6);assert.deepEqual(alone,[1,1]);assert.deepEqual(said.map(p=>p.done),said.map((_,i)=>i+1));assert.deepEqual(new Set(said.map(p=>p.key)),gone);
    if(bad<0){assert.deepEqual([r.deleted,r.left,r.problem],[40,0,""]);assert.equal(new Set(f.changes().map(c=>c.url)).size,40);}
    else{assert.equal(sent,16);assert.deepEqual([r.deleted,r.left],[15,25]);assert.match(r.problem,/not allowed/);}
  }
});
test("foreign or malformed trash entries are refused",()=>{
  for(const bad of [row("k","../x"),row("k","a//b"),row("k","/a"),row("k",""),row("k",null),row("k","a\u0000"),row("a/b","x"),row("..","x"),row("%2e%2e","x"),row("k","x",{deleted:null}),row("k","x",{size:"-1"}),
    row("k","x",{href:"/dav/spaces/trash-bin/storage$other/k"}),row("k","x",{href:"https://other.invalid/k"}),row("k","x",{href:"%"})])
    assert.throws(()=>trashEntries(space,[bad]),code("invalid"),JSON.stringify(bad));
  assert.throws(()=>trashEntries(space,[row("k","x"),row("k","y")]),code("invalid"));
  assert.throws(()=>trashEntries(space,Array(5002).fill(row("k","x"))),code("incomplete"));
});
const C=file("c","Third.txt"),D=file("d","other.TXT");
test("several items are deleted one by one, and the folder afterwards decides",async()=>{
  const steps=[],f=await setup([list(A,B,F),status(204),status(204),list(F)]);
  const result=await f.client.deleteItems(space,space,[A.id,B.id],undefined,p=>steps.push(p.done+"/"+p.total));
  assert.deepEqual([result.done,result.left.length,steps],[2,0,["1/2","2/2"]]);
  assert.deepEqual(f.changes().map(c=>[c.method,c.url]),[["DELETE",origin+"/dav/spaces/storage%24space!a"],["DELETE",origin+"/dav/spaces/storage%24space!b"]]);
  // As after any change, a new listing is needed first.
  await assert.rejects(f.client.deleteItems(space,space,[F.id]),code("denied"));assert.equal(f.changes().length,2);
});
test("a refusal concerns only its item",async()=>{
  // The second is not allowed, the third is gone already, the server lies about the fourth.
  const f=await setup([list(A,B,C,D),status(204),status(403),status(404),status(204),list(B,D)]);
  const result=await f.client.deleteItems(space,space,[A.id,B.id,C.id,D.id]);
  assert.equal(result.done,2);assert.equal(f.changes().length,4);
  assert.deepEqual(result.left.map(i=>[i.name,i.problem]),[["Other.txt","You are not allowed to change this item."],["other.TXT","The server kept it."]]);
});
test("after a broken connection the rest is not tried, and nothing is sent twice",async()=>{
  const lost=()=>{throw Error("network");};
  for(const after of [[list(B,C)],[lost,list(A,B,C),list(A,B,C),list(B,C)]]){
    const f=await setup([list(A,B,C),lost,...after,list(B,C),list(B,C)]);
    const result=await f.client.deleteItems(space,space,[A.id,B.id,C.id]);
    assert.equal(f.changes().length,1);assert.equal(result.done,1);assert.deepEqual(result.left.map(i=>i.problem),Array(2).fill("The connection was interrupted."));
  }
  const blind=await setup([list(A,B),lost,lost,lost,lost]);
  await assert.rejects(blind.client.deleteItems(space,space,[A.id,B.id]),code("uncertain"));
  const ended=await setup([list(A,B),status(204),status(401)]);
  await assert.rejects(ended.client.deleteItems(space,space,[A.id,B.id]),code("session"));
});
test("only different, listed items can be chosen",async()=>{
  const f=await setup([list(A,B)]);
  for(const ids of [[],null,[A.id,A.id],[A.id,space+"!gone"],[A.id,space]]){
    await assert.rejects(f.client.deleteItems(space,space,ids),code("denied"));
    assert.throws(()=>f.client.pickItems(space,space,ids),code("denied"));
  }
  assert.equal(f.changes().length,0);assert.equal(f.client.canChange(space,space,A.id),true);
});
test("several items are moved to another folder without replacing anything",async()=>{
  const taken=file("t","OTHER.txt"),f=await setup([list(A,B,D,F),list(taken),status(201),list(taken,A)]);
  const picked=f.client.pickItems(space,space,[A.id,B.id,D.id]);
  assert.equal(picked.items.length,3);assert.equal(picked.id,undefined);
  await f.client.listChildren(space,F.id);
  const result=await f.client.placeItems(space,F.id,[space,F.id]);
  assert.equal(result.done,1);assert.deepEqual(result.left.map(i=>i.problem),Array(2).fill("An item with this name is already there."));
  const [move]=f.changes();assert.equal(f.changes().length,1);assert.equal(move.headers.Overwrite,"F");
  assert.equal(move.headers.Destination,origin+"/dav/spaces/storage%24space!f/Report.txt");
  assert.equal(f.client.pickedItem(),null);
});
test("two chosen items whose names differ only in case do not meet",async()=>{
  const f=await setup([list(B,D,F),list(),status(201),list(B)]);
  f.client.pickItems(space,space,[B.id,D.id]);await f.client.listChildren(space,F.id);
  const result=await f.client.placeItems(space,F.id,[space,F.id]);
  assert.equal(f.changes().length,1);assert.deepEqual([result.done,result.left[0].name],[1,"other.TXT"]);
});
test("a chosen folder stays out of itself, and spaces are not left",async()=>{
  const f=await setup([list(A,F),list(),status(201),list(A)]);
  f.client.pickItems(space,space,[A.id,F.id]);await f.client.listChildren(space,F.id);
  const result=await f.client.placeItems(space,F.id,[space,F.id]);
  assert.equal(f.changes().length,1);assert.deepEqual(result.left.map(i=>i.problem),["A folder cannot be moved into itself."]);
  const g=await setup([list(A,B),list(),list(A,B)]);g.client.pickItems(space,space,[A.id,B.id]);
  await g.client.listChildren(other,other);await assert.rejects(g.client.placeItems(other,other,[other]),code("denied"));
  await g.client.listChildren(space,space);await assert.rejects(g.client.placeItems(space,space,[space]),code("conflict"));
  assert.equal(g.changes().length,0);g.client.dropPicked();
  await g.client.listChildren(space,space).catch(()=>{});await assert.rejects(g.client.placeItems(space,space,[space]),code("denied"));
});
const bin=(...rows)=>new Response(JSON.stringify([{href:"/dav/spaces/trash-bin/storage$space/"},...rows]),{status:207});
test("several items leave the trash, folders before what was in them",async()=>{
  const inner=row("k1","Trip/photo.jpg"),outer=row("k2","Trip",{folder:true}),top=row("k3","list.txt"),steps=[];
  const f=await setup([list(),bin(inner,outer,top),status(201),status(201),status(201),bin(top)]);
  await f.client.listTrash(space);
  const result=await f.client.restoreItems(space,["k1","k2","k3"],undefined,p=>steps.push(p.done));
  assert.deepEqual(f.changes().map(c=>[c.method,c.url.split("/").at(-1),c.headers.Destination.split("storage%24space/")[1],c.headers.Overwrite]),
    [["MOVE","k2","Trip","F"],["MOVE","k3","list.txt","F"],["MOVE","k1","Trip/photo.jpg","F"]]);
  assert.deepEqual(steps,[1,2,3]);assert.equal(result.done,2);assert.deepEqual(result.left.map(i=>[i.name,i.problem]),[["list.txt","The server kept it."]]);
  assert.deepEqual(result.entries.map(e=>e.key),["k3"]);
});
test("a name that is taken keeps only its own item in the trash",async()=>{
  const f=await setup([list(),bin(row("a","x.txt"),row("b","Gone/y.txt")),status(412),status(409),bin(row("a","x.txt"),row("b","Gone/y.txt"))]);
  await f.client.listTrash(space);
  const result=await f.client.restoreItems(space,["a","b"]);
  assert.equal(result.done,0);assert.match(result.left[0].problem,/already exists/);assert.match(result.left[1].problem,/“Gone” no longer exists/);
});
test("restoring several items stops at a broken connection and at the end of a session",async()=>{
  const lost=()=>{throw Error("network");},two=[row("a","x.txt"),row("b","y.txt")];
  const f=await setup([list(),bin(...two),lost,bin(two[1]),bin(two[1]),bin(two[1])]);
  await f.client.listTrash(space);
  const result=await f.client.restoreItems(space,["a","b"]);
  assert.equal(f.changes().length,1);assert.deepEqual([result.done,result.left.length,result.left[0].problem],[1,1,"The connection was interrupted."]);
  const g=await setup([list(),bin(...two),status(401)]);await g.client.listTrash(space);
  await assert.rejects(g.client.restoreItems(space,["a","b"]),code("session"));
  const h=await setup([list(),bin(...two)]);await h.client.listTrash(space);
  for(const keys of [[],["a","a"],["a","unknown"]])await assert.rejects(h.client.restoreItems(space,keys),code("denied"));
  assert.equal(h.changes().length,0);
});
