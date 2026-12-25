// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {createGraphClient} from "../src/graph.mjs";
import {noticeFor,placeFor,countText,dayText} from "../src/copy.mjs";
const origin="https://drive.example.test",S="storage$mine",T="storage$team",token="fixture.test-token",status=s=>new Response(null,{status:s});
const json=v=>new Response(JSON.stringify(v),{headers:{"Content-Type":"application/json"}});
// A small server: folders with items, and what a change does to them.
async function setup({answer=null,spoil=null,broken=null,options={}}={}){
  let number=0;const tag=()=>'"e'+(++number)+'"',calls=[];
  const file=(space,id,name,size=3)=>({id:space+"!"+id,name,file:{},size,eTag:tag()}),folder=(space,id,name)=>({id:space+"!"+id,name,folder:{}});
  const tree=new Map([[S,[folder(S,"a","A"),folder(S,"b","B"),file(S,"top","top.txt")]],[T,[]],
    [S+"!a",[file(S,"plan","Plan.pdf",42),file(S,"oak","Oak.jpg",31),folder(S,"quotes","Quotes"),folder(S,"tiles","Tiles")]],
    [S+"!b",[file(S,"old","Plan.pdf",40),folder(S,"quotes2","Quotes")]],
    [S+"!quotes",[]],[S+"!quotes2",[]],[S+"!tiles",[file(S,"t1","one.png",5),folder(S,"deep","Deep")]],[S+"!deep",[file(S,"t2","two.png",7)]]]);
  const versions=new Map(),find=id=>[...tree].flatMap(([where,list])=>list.filter(r=>r.id===id).map(record=>({where,record})))[0];
  const put=(source,where,name)=>{
    const list=tree.get(where),there=list.find(r=>r.name===name),space=where.split("!")[0];
    if(there?.file&&source.file){versions.set(there.id,[there.eTag,...versions.get(there.id)??[]]);Object.assign(there,{size:source.size,eTag:tag()});return there;}
    const made=source.file?file(space,"n"+(++number),name,source.size):folder(space,"n"+(++number),name);list.push(made);
    if(source.folder){tree.set(made.id,[]);for(const child of tree.get(source.id))if(!spoil?.(child))put(child,made.id,child.name);}
    return made;
  };
  const client=createGraphClient({origin,token,accountWrites:true,processingDelay:1,parseVersions:text=>JSON.parse(text),...options,fetcher:async(url,o)=>{
    const path=decodeURIComponent(new URL(url).pathname);calls.push({path,method:o.method??"GET",headers:o.headers});
    if(path.endsWith("/me/drives"))return json({value:[{id:S,name:"Mine",driveType:"personal",root:{id:S}},{id:T,name:"Team",root:{id:T}}]});
    let m=/\/items\/([^/]+)\/children$/.exec(path);
    if(m)return tree.has(m[1])?json({value:structuredClone(tree.get(m[1]))}):status(404);
    m=/^\/dav\/meta\/([^/]+)\/v$/.exec(path);
    if(m)return new Response(JSON.stringify((versions.get(m[1])??[]).map((etag,i)=>({href:"/dav/meta/"+m[1]+"/v/"+m[1].split("!")[1]+".REV.2026-12-0"+(9-i)+"T10:00:00Z",etag,size:"1"}))),{status:207});
    const {where,record}=find(path.slice(12)),to=o.headers.Destination?decodeURIComponent(new URL(o.headers.Destination).pathname).slice(12):"",[parent,name]=[to.slice(0,to.lastIndexOf("/")),to.slice(to.lastIndexOf("/")+1)];
    const said=answer?.({method:o.method,record,name});if(said)return said;
    const drop=()=>tree.set(where,tree.get(where).filter(r=>r!==record));
    if(o.method==="DELETE"){drop();return status(204);}
    const taken=tree.get(parent).find(r=>r.name===name);
    if(taken&&o.headers.Overwrite!=="T")return status(412);
    assert.ok(!taken||taken.file&&record.file,"the server would delete a folder");
    if(o.method==="MOVE"){drop();tree.get(parent).push({...record,name});return status(201);}
    put(record,parent,name);if(broken?.(record))throw Error("network");
    return status(taken?204:201);
  }});
  await client.listSpaces();await client.listChildren(S,S);await client.listChildren(S,S+"!b");await client.listChildren(S,S+"!a");await client.listBeside(S,S+"!b");
  return {client,calls,tree,versions,changes:()=>calls.filter(c=>["COPY","MOVE","DELETE","PUT"].includes(c.method)),names:id=>tree.get(id).map(r=>r.name).sort(),
    from:(...ids)=>({space:S,folder:S+"!a",ids:ids.map(id=>S+"!"+id)}),to:{space:S,folder:S+"!b",ancestors:[S,S+"!b"]}};
}
const code=expected=>error=>error.code===expected;

test("a copy is new, or a new version of the file with the same name",async()=>{
  const f=await setup(),seen=[],before=f.tree.get(S+"!b")[0].eTag;
  const r=await f.client.copyItems(f.from("plan","oak"),f.to,undefined,p=>seen.push(p.done+"/"+p.total));
  assert.deepEqual([r.done,r.left,r.kept,r.replaced],[2,[],["Plan.pdf"],1]);assert.deepEqual(seen,["1/2","2/2"]);
  assert.deepEqual(f.names(S+"!b"),["Oak.jpg","Plan.pdf","Quotes"]);assert.equal(f.names(S+"!a").length,4);
  assert.deepEqual(f.versions.get(S+"!old"),[before]);
  const [plan,oak]=f.changes();
  assert.equal(plan.path,"/dav/spaces/"+S+"!plan");assert.equal(plan.headers.Overwrite,"T");assert.equal(oak.headers.Overwrite,"F");
  assert.equal(oak.headers.Destination,origin+"/dav/spaces/storage%24mine!b/Oak.jpg");
});
test("a folder is copied whole, compared, and never put over another one",async()=>{
  const f=await setup(),r=await f.client.copyItems(f.from("quotes","tiles"),f.to);
  assert.equal(r.done,1);assert.match(r.left[0].problem,/folder with this name is already there/);assert.equal(f.changes().length,1);assert.equal(f.changes()[0].headers.Overwrite,"F");
  const copy=f.tree.get(S+"!b").find(e=>e.name==="Tiles");assert.deepEqual(f.names(copy.id),["Deep","one.png"]);
  // The server skipped something and still said that all went well.
  const g=await setup({spoil:child=>child.name==="two.png"}),part=await g.client.copyItems(g.from("tiles","oak"),g.to);
  assert.equal(part.done,1);assert.match(part.left[0].problem,/Only a part arrived: 1 item of 3 is missing/);
});
test("a lost answer is judged by what is there",async()=>{
  const f=await setup({broken:()=>true}),r=await f.client.copyItems(f.from("plan","oak"),f.to);
  assert.deepEqual([r.done,r.left.length,f.changes().length],[2,0,2]);
  const g=await setup({answer:()=>{throw Error("network");}}),none=await g.client.copyItems(g.from("oak","tiles"),g.to);
  assert.deepEqual([none.done,none.left.map(l=>l.problem)],[0,["The connection was interrupted. Look at the folder before you try again.","It was not tried."]]);assert.equal(g.changes().length,1);
  const h=await setup({answer:()=>status(500)});assert.equal((await h.client.copyItems(h.from("oak"),h.to)).done,0);assert.equal(h.changes().length,1);
});
test("refusals concern one item, a full space ends it, and a session ends all",async()=>{
  for(const [reply,text] of [[403,/not allowed/],[404,/no longer there/],[412,/taken in the meantime/],[423,/locked/],[425,/processed/]]){
    const f=await setup({answer:({record})=>record.name==="Oak.jpg"?status(reply):null}),r=await f.client.copyItems(f.from("oak","plan"),f.to);
    assert.equal(r.done,1);assert.match(r.left[0].problem,text);
  }
  const full=await setup({answer:()=>status(507)}),r=await full.client.copyItems(full.from("oak","plan"),full.to);
  assert.match(r.left[0].problem,/not enough space/);assert.equal(full.changes().length,1);
  const out=await setup({answer:()=>status(401)});await assert.rejects(out.client.copyItems(out.from("oak"),out.to),code("session"));
});
test("between spaces only a copy is possible, and never within one folder or into itself",async()=>{
  const f=await setup(),team={space:T,folder:T,ancestors:[T]};
  assert.equal((await f.client.copyItems(f.from("oak"),team)).done,1);assert.deepEqual(f.names(T),["Oak.jpg"]);
  await assert.rejects(f.client.moveItems(f.from("oak"),team),code("denied"));
  await assert.rejects(f.client.copyItems(f.from("oak"),{space:S,folder:S+"!a",ancestors:[]}),code("conflict"));
  await assert.rejects(f.client.copyItems(f.from("gone"),f.to),code("conflict"));await assert.rejects(f.client.copyItems(f.from(),f.to),code("denied"));
  await assert.rejects(f.client.copyItems({space:S,folder:S+"!secret",ids:["x"]},f.to),code("denied"));
  await f.client.listChildren(S,S+"!tiles");
  const inside=await f.client.copyItems({space:S,folder:S+"!a",ids:[S+"!tiles"]},{space:S,folder:S+"!deep",ancestors:[S,S+"!a",S+"!tiles",S+"!deep"]});
  assert.match(inside.left[0].problem,/into itself/);
  const read=await setup({options:{accountWrites:false}});await assert.rejects(read.client.copyItems(read.from("oak"),read.to),code("denied"));assert.equal(read.client.mayFill(S,S+"!b"),false);
});
test("a move onto a file adds a version, and only then puts the item into the trash",async()=>{
  const f=await setup(),seen=[],r=await f.client.moveItems(f.from("plan","oak","quotes"),f.to,undefined,p=>seen.push(p.done));
  assert.deepEqual([r.done,r.kept,r.left.map(l=>l.name)],[2,["Plan.pdf"],["Quotes"]]);assert.deepEqual(f.names(S+"!a"),["Quotes","Tiles"]);assert.deepEqual(f.names(S+"!b"),["Oak.jpg","Plan.pdf","Quotes"]);
  assert.deepEqual(f.changes().map(c=>c.method),["MOVE","COPY","DELETE"]);assert.equal(seen.at(-1),2);
  const g=await setup({answer:({method})=>method==="COPY"?status(500):null}),kept=await g.client.moveItems(g.from("plan"),g.to);
  assert.equal(kept.done,0);assert.ok(g.names(S+"!a").includes("Plan.pdf"));assert.deepEqual(g.changes().map(c=>c.method),["COPY"]);
});
test("both sides stay open, and change places without being read again",async()=>{
  const f=await setup(),reads=f.calls.length;
  assert.equal(f.client.canChange(S,S+"!a",S+"!oak"),true);assert.equal(f.client.canChange(S,S+"!b",S+"!old"),false);assert.equal(f.client.canDownload(S,S+"!old"),true);
  assert.equal(f.client.switchSides(),true);assert.equal(f.client.canChange(S,S+"!b",S+"!old"),true);assert.equal(f.client.canChange(S,S+"!a",S+"!oak"),false);assert.equal(f.client.canDownload(S,S+"!oak"),true);
  assert.equal(f.calls.length,reads);
  // After a change the listings are read again first.
  await f.client.copyItems({space:S,folder:S+"!b",ids:[S+"!old"]},{space:S,folder:S,ancestors:[S]});assert.equal(f.client.switchSides(),false);
  f.client.dropBeside();assert.equal(f.client.canDownload(S,S+"!oak"),false);
});
test("the notice says what will happen to files with the same name",()=>{
  const file=(name,modified,extra={})=>({id:name+modified,name,kind:"file",version:'"v"',size:1,modified,...extra}),folder=name=>({id:"f"+name,name,kind:"folder"}),say=(...args)=>noticeFor(...args).parts.map(p=>p.strong??p).join("");
  assert.equal(say([file("Plan.pdf",9),file("Oak.jpg",9)],[file("Plan.pdf",5)],"House papers",90),"House papers already has an older Plan.pdf. Yours is added as a new version. The older one is kept for 90 days.");
  assert.equal(say([file("Plan.pdf",2)],[file("Plan.pdf",5)],"B",null),"B already has a newer Plan.pdf. Yours is added as a new version. The newer one is kept as an earlier version.");
  assert.equal(say([file("a",1),file("b",1)],[file("a",1,{id:"x"}),file("b",1,{id:"y"})],"B",1),"B already has 2 of these files. Yours are added as new versions. The ones there now are kept for 1 day.");
  assert.equal(say([folder("Quotes")],[{...folder("Quotes"),id:"z"}],"B",90),"Quotes stays where it is: a folder with this name is already in B.");
  assert.deepEqual(noticeFor([file("a",1)],[],"B",90),{parts:[],ready:1});assert.equal(noticeFor([folder("Q")],[file("q",1)],"B",90).ready,0);
  assert.equal(placeFor(file("plan.pdf",1),[file("Plan.pdf",1)]).way,"blocked");assert.equal(placeFor(file("a",1),[file("a",1,{version:undefined,id:"o"})]).way,"blocked");
});
test("the line below a side counts what is chosen",()=>{
  const f=size=>({kind:"file",size}),d={kind:"folder",size:9};
  assert.equal(countText({all:[d,f(42e5),f(31e5)],shown:[d,f(42e5)],chosen:[f(42e5),f(31e5)]}),"2 of 3 chosen, 7.3 MB");
  assert.equal(countText({all:[d,f(1e3)],shown:[d,f(1e3)],chosen:[]}),"2 items, 1 kB".replace("kB",countText({all:[f(1e3)],shown:[f(1e3)],chosen:[]}).split(" ").at(-1)));
  assert.equal(countText({all:[d,d,d],shown:[d],chosen:[]}),"1 of 3 items");assert.equal(countText({all:[],shown:[],chosen:[]}),"This folder is empty");
  const now=new Date(2026,11,25,15);assert.match(dayText(new Date(2026,11,25,9).getTime(),now),/^Today, /);assert.equal(dayText(new Date(2026,11,24,9).getTime(),now),"Yesterday");assert.doesNotMatch(dayText(new Date(2026,10,30,9).getTime(),now),/:/);
});
