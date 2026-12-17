import {test} from "node:test";
import assert from "node:assert/strict";
import {organize,classify,favoriteKey,toggleFavorite,summarizeListing,FOLDER_COLORS,setFolderColor,folderColor} from "../src/organize.mjs";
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
test("reverse order still puts folder first",()=>assert.deepEqual(ids(organize(rows,{sort:"reverse"})),["b","e","d","c","a","f"]));
test("favorites are scoped and only select current records",()=>{
 const favorites=new Set([favoriteKey("space",rows[0]),favoriteKey("other",rows[2]),JSON.stringify(["space","missing"])]);
 assert.deepEqual(ids(organize(rows,{onlyFavorites:true,favorites,space:"space"})),["a"]);
 assert.equal(organize([],{onlyFavorites:true,favorites,space:"space"}).length,0);
});
test("favorite cap and removal",()=>{
 const favorites=new Set(Array.from({length:5000},(_,i)=>String(i)));
 assert.equal(toggleFavorite(favorites,"new"),false);
 assert.equal(toggleFavorite(favorites,"0"),true);
 assert.equal(toggleFavorite(favorites,"new"),true);
 assert.equal(favorites.size,5000);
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
 assert.deepEqual(ids(organize([...rows,...extra],{sort:"smallest"})),["folder","b","zero","d","a","tie","c","f","negative","e"]);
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

test("sixteen unique session folder colors, scope and reset",()=>{
 const colors=new Map(), folder=rows[1];
 assert.equal(FOLDER_COLORS.length,16);assert.equal(new Set(FOLDER_COLORS).size,16);
 for(const color of FOLDER_COLORS){
   assert.equal(setFolderColor(colors,"space",folder,color),true);
   assert.equal(folderColor(colors,"space",folder),color);
 }
 assert.equal(folderColor(colors,"other",folder),"");
 assert.equal(setFolderColor(colors,"space",rows[0],"red"),false);
 assert.equal(setFolderColor(colors,"space",folder,"invalid"),false);
 assert.equal(setFolderColor(colors,"space",folder,""),true);
 assert.equal(folderColor(colors,"space",folder),"");
});
test("bounded folder annotations allow replacement and clearing",()=>{
 const colors=new Map(Array.from({length:5000},(_,i)=>[String(i),"red"]));
 assert.equal(setFolderColor(colors,"space",rows[1],"blue"),false);
 colors.delete("0");assert.equal(setFolderColor(colors,"space",rows[1],"blue"),true);
 assert.equal(setFolderColor(colors,"space",rows[1],"pink"),true);
 assert.equal(setFolderColor(colors,"space",rows[1],""),true);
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
 const colors=new Map();
 setFolderColor(colors,"space",rows[1],"purple");
 const opts={space:"space",colors};
 assert.deepEqual(ids(organize(rows,{...opts,query:"color:purple photos"})),["b"]);
 assert.deepEqual(ids(organize(rows,{...opts,query:"color:default"})),[]);
 assert.deepEqual(ids(organize(rows,{...opts,space:"other",query:"color:default"})),["b"]);
 assert.deepEqual(ids(organize(rows,{...opts,space:"",query:"color:default"})),[]);
 assert.deepEqual(ids(organize(rows,{...opts,query:"-color:purple"})),[]);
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
