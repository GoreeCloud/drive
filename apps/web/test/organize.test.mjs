import {test} from "node:test";
import assert from "node:assert/strict";
import {organize,classify,favoriteKey,summarizeListing,groupOf,ORDERS} from "../src/organize.mjs";
import {COLORS} from "../src/looks.mjs";
const rows=[{id:"a",name:"Café Report.PDF",kind:"file",size:8},{id:"b",name:"Photos",kind:"folder"},
 {id:"c",name:"PHOTO.jpg",kind:"file",size:12},{id:"d",name:"report archive.ZIP",kind:"file",size:2},
 {id:"e",name:"unknown",kind:"file",size:null},{id:"f",name:"archive.zip",kind:"other"}];
const ids=x=>x.map(r=>r.id);
test("normalized case-insensitive multiword search",()=>assert.deepEqual(ids(organize(rows,{query:"cafe\u0301 REPORT"})),["a"]));
test("type filters do not infer file facets",()=>{
 assert.deepEqual(ids(organize(rows,{type:"archives"})),["d"]);
 assert.equal(classify({kind:"file",name:".pdf"}),"other");
 assert.equal(classify({kind:"space",name:"X"}),"folders");
});
test("folder first, deterministic name order, original unchanged",()=>{
 assert.deepEqual(ids(organize(rows)),["b","f","a","c","d","e"]);
 assert.deepEqual(ids(rows),["a","b","c","d","e","f"]);
});
test("size descending and unknown last",()=>assert.deepEqual(ids(organize(rows,{sort:"size"})),["b","c","a","d","f","e"]));
test("reverse order still puts folder first",()=>assert.deepEqual(ids(organize(rows,{sort:"name",turn:true})),["b","e","d","c","a","f"]));
test("favorites are scoped and only select current records",()=>{
 const favorites=new Set([favoriteKey("space",rows[0]),favoriteKey("other",rows[2]),JSON.stringify(["space","missing"])]);
 assert.deepEqual(ids(organize(rows,{onlyFavorites:true,favorites,space:"space"})),["a"]);
 assert.equal(organize([],{onlyFavorites:true,favorites,space:"space"}).length,0);
});
test("listing summary includes only visible direct files",()=>{
 assert.deepEqual(summarizeListing(rows),{spaces:0,folders:1,files:4,other:1,emptyFiles:0,unknownSizes:1,knownBytes:22n});
 assert.deepEqual(summarizeListing(organize(rows,{type:"images"})),{spaces:0,folders:0,files:1,other:0,emptyFiles:0,unknownSizes:0,knownBytes:12n});
});
test("listing summary preserves exact totals beyond safe integer and distinguishes zero from unknown",()=>{
 const sizes=[Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER,0,null,-1,NaN,1.5,Number.MAX_SAFE_INTEGER+1];
 const records=sizes.map(size=>({kind:"file",size}));
 assert.deepEqual(summarizeListing(records),{spaces:0,folders:0,files:8,other:0,emptyFiles:1,unknownSizes:5,knownBytes:18014398509481982n});
});
test("listing summary excludes folder and space aggregate sizes; empty is exact",()=>{
 assert.deepEqual(summarizeListing([{kind:"folder",size:100},{kind:"space",size:200},{kind:"other",size:300}]),{spaces:1,folders:1,files:0,other:1,emptyFiles:0,unknownSizes:0,knownBytes:0n});
 assert.deepEqual(summarizeListing([]),{spaces:0,folders:0,files:0,other:0,emptyFiles:0,unknownSizes:0,knownBytes:0n});
});

test("smallest known direct files first, unknown last, stable ties",()=>{
 const extra=[{id:"zero",name:"zero",kind:"file",size:0},{id:"negative",name:"negative",kind:"file",size:-1},{id:"folder",name:"A folder",kind:"folder",size:100},{id:"tie",name:"Café Report.PDF",kind:"file",size:8}];
 assert.deepEqual(ids(organize([...rows,...extra],{sort:"size",turn:true})),["folder","b","zero","d","a","tie","c","f","negative","e"]);
 assert.deepEqual(ids(organize(extra,{sort:"size"})),["folder","tie","zero","negative"]);
});

test("empty and unknown size filters distinguish files from folders and unsupported items",()=>{
 const extra=[{id:"zero",name:"zero",kind:"file",size:0},{id:"invalid",name:"invalid",kind:"file",size:-1},{id:"folder0",name:"folder",kind:"folder",size:0}];
 assert.deepEqual(ids(organize([...rows,...extra],{type:"empty"})),["zero"]);
 assert.deepEqual(ids(organize([...rows,...extra],{type:"unknown-size"})),["invalid","e"]);
 assert.deepEqual(ids(organize([...rows,...extra],{type:"empty",query:"missing"})),[]);
});

test("empty-file summary counts only visible known zero-byte files",()=>{
 const items=[...rows,{id:"zero",name:"zero",kind:"file",size:0},{id:"empty-folder",name:"empty folder",kind:"folder",size:0},{id:"invalid",name:"invalid",kind:"file",size:-1}];
 const empty=summarizeListing(organize(items,{type:"empty"}));
 assert.equal(empty.files,1);assert.equal(empty.emptyFiles,1);assert.equal(empty.knownBytes,0n);assert.equal(empty.unknownSizes,0);
 const unknown=summarizeListing(organize(items,{type:"unknown-size"}));
 assert.equal(unknown.files,2);assert.equal(unknown.emptyFiles,0);assert.equal(unknown.unknownSizes,2);
});

test("advanced name terms combine phrases and exclusions",()=>{
 assert.deepEqual(ids(organize(rows,{query:'report -archive'})),["a"]);
 assert.deepEqual(ids(organize(rows,{query:'"cafe\u0301 report"'})),["a"]);
 assert.deepEqual(ids(organize(rows,{query:'report -"café report"'})),["d"]);
 assert.deepEqual(ids(organize(rows,{query:'"report archive"',type:"archives"})),["d"]);
 for(const query of ['"report','""','"report"x','report"']){
   assert.deepEqual(ids(organize(rows,{query})),[]);
 }
});

test("color and extension queries are scoped and composable",()=>{
 const opts={space:"space",looks:new Map([["b",{color:"violet",sign:""}]])};
 assert.deepEqual(ids(organize(rows,{...opts,query:"color:violet photos"})),["b"]);
 assert.deepEqual(ids(organize(rows,{...opts,query:"color:default"})),[]);
 assert.deepEqual(ids(organize(rows,{query:"color:default"})),["b"]);
 assert.deepEqual(ids(organize(rows,{...opts,query:"-color:violet"})),[]);
 assert.deepEqual(ids(organize(rows,{query:"report ext:PDF"})),["a"]);
 assert.deepEqual(ids(organize(rows,{query:"report -ext:pdf"})),["d"]);
 assert.deepEqual(ids(organize(rows,{...opts,query:"-color:unknown"})),[]);
 assert.deepEqual(ids(organize(rows,{query:"ext:"})),[]);
 assert.deepEqual(ids(organize([{id:"literal",kind:"file",name:"color:purple"}],{query:'"color:purple"'})),["literal"]);
});

test("inclusive byte ranges only match known cross-platform safe file sizes",()=>{
 const extra=[{id:"zero",kind:"file",name:"zero.pdf",size:0},{id:"big",kind:"file",name:"big",size:Number.MAX_SAFE_INTEGER},{id:"invalid",kind:"file",name:"invalid",size:Number.MAX_SAFE_INTEGER+1},{id:"folder",kind:"folder",name:"folder",size:8}];
 const all=[...rows,...extra], search=query=>ids(organize(all,{query}));
 assert.deepEqual(search("minbytes:2 maxbytes:8"),["a","d"]);
 assert.deepEqual(search("maxbytes:0"),["zero"]);
 assert.deepEqual(search("minbytes:9007199254740991"),["big"]);
 assert.deepEqual(search("report minbytes:2 ext:pdf"),["a"]);
 assert.deepEqual(search("-minbytes:8"),["d","zero"]);
 for(const q of ["minbytes:","maxbytes:-1","minbytes:1.5","minbytes:9007199254740992","-maxbytes:bad","minbytes:8 maxbytes:2"])
   assert.deepEqual(search(q),[]);
});

test("every order has a direction, and what is not known comes last either way",()=>{
 const list=[{id:"1",name:"b.pdf",kind:"file",size:1,modified:30},{id:"2",name:"a.txt",kind:"file",size:1,modified:10},{id:"3",name:"c.txt",kind:"file",size:1},{id:"4",name:"d.gmd",kind:"file",size:1,modified:20}];
 const by=(sort,more={})=>ids(organize(list,{sort,...more})).join("");
 assert.equal(by("name"),"2134");assert.equal(by("name",{turn:true}),"4312");
 assert.equal(by("changed"),"1423");assert.equal(by("changed",{turn:true}),"2413");
 const opened=new Map([["3",5],["1",9]]);assert.equal(by("opened",{opened}),"1324");assert.equal(by("opened",{opened,turn:true}),"3124");
 assert.equal(by("kind"),"2341");assert.equal(by("kind",{turn:true}),"1423");
 const people=new Map([["4",3],["2",1]]);assert.equal(by("shared",{people}),"4213");assert.equal(by("shared",{people,turn:true}),"1324");
 assert.deepEqual(Object.keys(ORDERS),["name","changed","opened","size","kind","color","shared"]);
});
test("folders stand in the order of the colors, those without one last",()=>{
 const f=COLORS.map((c,i)=>({id:c,name:"z"+(9-i),kind:"folder"})).concat({id:"none",name:"a",kind:"folder"}),looks=new Map(COLORS.map(c=>[c,{color:c,sign:""}]));
 assert.deepEqual(ids(organize([...f].reverse(),{sort:"color",looks})),[...COLORS,"none"]);
});
test("groups by kind and by date keep the order inside",()=>{
 const now=new Date(2026,11,27,9,0),at=(...a)=>new Date(...a).getTime();
 const list=[{id:"o",name:"o.txt",kind:"file",size:1,modified:at(2025,0,1)},{id:"t",name:"t.png",kind:"file",size:1,modified:at(2026,11,27,1)},{id:"y",name:"y.txt",kind:"file",size:1,modified:at(2026,11,26,23)},{id:"n",name:"n.txt",kind:"file",size:1},{id:"w",name:"w",kind:"folder",modified:at(2026,11,21)},{id:"m",name:"m.zip",kind:"file",size:1,modified:at(2026,11,1)}];
 assert.deepEqual(ids(organize(list,{group:"date",now})),["t","y","w","m","o","n"]);
 assert.deepEqual(list.map(r=>groupOf(r,"date",now)[1]),["Older","Today","Yesterday","No date","The last 7 days","The last 30 days"]);
 assert.deepEqual(ids(organize(list,{group:"kind",now,sort:"changed",foldersFirst:false})),["w","y","o","n","t","m"]);assert.equal(groupOf(list[1],"kind")[1],"Pictures");assert.equal(groupOf(list[1],"off")[1],"");
});
