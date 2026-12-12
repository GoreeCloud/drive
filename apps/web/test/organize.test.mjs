import {test} from "node:test";
import assert from "node:assert/strict";
import {organize,classify,favoriteKey,toggleFavorite} from "../src/organize.mjs";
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
