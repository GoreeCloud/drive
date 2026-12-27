// SPDX-License-Identifier: Apache-2.0
// Writing texts in a real browser, against a small server that keeps what is uploaded.
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
import {loadStaticHandler} from "../static-host.mjs";
import {startChromium} from "./chromium.mjs";
const S="storage$mine",serveStatic=await loadStaticHandler();let number=0,refuse=0,starts=0;
const files=new Map(),add=(name,text)=>{const id=S+"!f"+(++number);files.set(id,{id,name,data:Buffer.from(text),tag:'"t'+(++number)+'"',at:new Date().toISOString()});return id;},of=name=>[...files.values()].find(f=>f.name===name),textOf=name=>of(name)?.data.toString();
add("Notes.txt","one\ntwo\n");add("Windows.txt","\ufeffone\r\ntwo\r\n");add("Photo.png","no text");add("Old.txt",Buffer.from([0xff,0xfe,0x41]));
const facts=f=>({id:f.id,name:f.name,file:{},size:f.data.length,lastModifiedDateTime:f.at,eTag:f.tag,parentReference:{driveId:S,id:S,path:"/"}}),sessions=new Map();
const server=createServer((req,res)=>{
  const url=new URL(req.url,"http://localhost"),path=decodeURIComponent(url.pathname),send=(c,v,h={})=>{res.writeHead(c,{"Content-Type":"application/json",...h});res.end(v===undefined?"":JSON.stringify(v));};
  if(path==="/settings.json"){send(200,{versionDays:90,trashDays:90});return;}
  if(!/^\/(graph|dav|data)\//.test(path)){serveStatic(req,res);return;}
  const parts=[];req.on("data",d=>parts.push(d)).on("end",()=>{
    const body=Buffer.concat(parts),tus={"Tus-Resumable":"1.0.0"},file=files.get(path.split("/").at(-1));
    const session=(size,name,id)=>{const key=(id?"tus/00000000-0000-4000-8000-"+String(++number).padStart(12,"0")+"/":"")+"a.b"+(++number)+".c";sessions.set("/data/"+key,{size,name,id,data:Buffer.alloc(0)});return "/data/"+key;};
    if(path.startsWith("/data/")){
      const s=sessions.get(path);if(!s){send(404);return;}
      if(req.method==="HEAD"){res.writeHead(200,{...tus,"Upload-Offset":String(s.data.length),"Upload-Length":String(s.size)});res.end();return;}
      if(req.method==="DELETE"){sessions.delete(path);res.writeHead(204,tus);res.end();return;}
      s.data=Buffer.concat([s.data,body]);let id=s.id;
      if(s.data.length===s.size){sessions.delete(path);if(id)Object.assign(files.get(id),{data:s.data,tag:'"t'+(++number)+'"',at:new Date().toISOString()});else id=add(s.name,s.data);}
      res.writeHead(204,{...tus,"Upload-Offset":String(s.data.length),...(id?{"OC-FileId":id}:{})});res.end();return;
    }
    if(path==="/graph/v1.0/me/drives"){send(200,{value:[{id:S,name:"Alex",driveType:"personal",root:{id:S},quota:{used:1e9,total:1e11}}]});return;}
    if(path==="/graph/v1.0/me"){send(200,{id:"11111111-1111-4111-8111-111111111111",displayName:"Alex"});return;}
    if(path.endsWith("/children")){send(200,{value:[...files.values()].map(facts)});return;}
    if(path.endsWith("/createUploadSession")){starts++;if(refuse){refuse--;send(403,{});return;}const {name,fileSize}=JSON.parse(body).item;if(of(name)){send(412,{});return;}send(200,{uploadUrl:session(fileSize,name,null),protocol:"tus",uploadLength:fileSize});return;}
    if(req.method==="POST"&&path.startsWith("/dav/spaces/")){
      starts++;if(refuse){refuse--;send(403);return;}const name=Buffer.from(/filename (\S+)/.exec(req.headers["upload-metadata"])[1],"base64").toString(),f=of(name);
      if(req.headers["if-match"]!==f?.tag){send(412);return;}res.writeHead(201,{...tus,Location:"http://127.0.0.1:"+server.address().port+session(Number(req.headers["upload-length"]),name,f.id)});res.end();return;
    }
    if(req.method==="GET"&&/\/items\/[^/]+$/.test(path)){if(path.endsWith("/"+S)){send(200,{id:S,name:"Alex",root:{},folder:{},eTag:'"r'+number+'"',parentReference:{id:S}});return;}file?send(200,facts(file)):send(404,{});return;}
    if(req.method==="GET"&&path.startsWith("/dav/spaces/")&&file){res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":String(file.data.length),"OC-FileId":file.id,ETag:file.tag});res.end(file.data);return;}
    if(req.method==="PROPFIND"&&path.startsWith("/dav/spaces/")){res.writeHead(207,{"Content-Type":"application/xml"});res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>');return;}
    if(req.method==="GET"&&/sharedByMe|sharedWithMe|permissions|programs/.test(path)){send(200,{value:[]});return;}
    send(404,{});
  });
});
let c;
try{
  await new Promise((ok,no)=>{server.once("error",no);server.listen(0,"127.0.0.1",ok);});c=await startChromium("writer");
  const {evaluate,click,screen,shot,press,key,errors,cdp}=c,text=id=>`document.getElementById("${id}").textContent`,shown=id=>`document.getElementById("${id}").checkVisibility()`,quiet='document.getElementById("file-panel").getAttribute("aria-busy")==="false"';
  const until=(what,expression)=>c.until(what,`(${expression})&&${quiet}`,`[${text("graph-status")},${text("writer-state")},document.activeElement.outerHTML.slice(0,120)].join(" | ")`),names='[...document.querySelectorAll("#entries .drive-name")].map(e=>e.textContent)',area='document.getElementById("writer-text")',state=text("writer-state"),saved=`${state}.startsWith("Saved, ")`;
  const menu=async(name,act)=>{await evaluate(`[...document.querySelectorAll("#entries .drive-manage")].find(b=>b.getAttribute("aria-label")===${JSON.stringify("Actions for "+name)}).click()`);const there=await evaluate(`!document.querySelector('#item-menu [data-act="${act}"]').hidden`);if(there)await press(`document.querySelector('#item-menu [data-act="${act}"]')`);else await key("Escape");await delay(200);return there;};
  const type=async words=>{await evaluate(`(e=>{e.focus();e.setSelectionRange(e.value.length,e.value.length);})(${area})`);await cdp("Input.insertText",{text:words});},store=()=>evaluate(`${area}.dispatchEvent(new KeyboardEvent("keydown",{key:"s",ctrlKey:true,bubbles:true,cancelable:true}))`);
  const fits=root=>`(()=>{const p=document.querySelector("${root}");return [document.documentElement.scrollWidth<=innerWidth,[...p.querySelectorAll("button")].filter(b=>b.checkVisibility()&&(q=>q.height<43.5||q.width<43.5||q.left<-1||q.right>innerWidth+1)(b.getBoundingClientRect())).map(b=>b.outerHTML.slice(0,100))];})()`,sees=(what,expression,wanted)=>evaluate(expression).then(v=>assert.deepEqual(v,wanted,what));
  await screen(1440,900);await cdp("Page.navigate",{url:"http://127.0.0.1:"+server.address().port+"/explorer.html"});await c.until("the page",'document.readyState==="complete"&&document.getElementById("connect-form")?.checkVisibility()');
  await evaluate('document.getElementById("test-writes").checked=true;document.getElementById("access-token").value="fixture.test-token";document.getElementById("connect-form").requestSubmit()');
  await until("the dashboard",shown("dash"));

  // A new one, from the dashboard, in the own files
  await click("new-button");await delay(200);await sees("the menu fits",fits("#new-menu"),[true,[]]);await shot("write-menu");await press('document.querySelector(\'#new-menu [data-act="text"]\')');await until("the question",'document.getElementById("text-dialog").open');
  await press('document.querySelector("#text-form input[value=markdown]")');await evaluate('document.getElementById("text-name").value="a/b";document.getElementById("text-form").requestSubmit()');await sees("a name that does not work",text("text-error"),"This name does not work on every device. Try another one.");await shot("write-new");
  await evaluate('document.getElementById("text-name").value="Packing list";document.getElementById("text-form").requestSubmit()');await until("the page",`${shown("writer")}&&${text("writer-name")}==="Packing list.md"`);await sees("begun",`[${area}.value,${state},document.activeElement===${area}]`,["# Packing list\n\n","Not saved yet",true]);
  await type("- socks\n- a book");await store();await until("saved",saved);assert.equal(textOf("Packing list.md"),"# Packing list\n\n- socks\n- a book");await sees("fits",fits("#writer"),[true,[]]);await shot("write");await c.scheme("dark");await shot("write-dark");await c.scheme("");
  await type("\n- tea");await sees("not yet",state,"Not saved yet");await click("writer-leave");await until("back in the files",`!${shown("writer")}&&(${names}).includes("Packing list.md")`);assert.ok(textOf("Packing list.md").endsWith("- tea"));assert.equal(files.size,5);await delay(300);
  // The form of the bytes stays, and only text can be written
  assert.equal(await menu("Photo.png","write"),false);assert.equal(await menu("Windows.txt","write"),true);await until("the other form",`${area}.value==="one\\ntwo\\n"`);await type("three");await store();await until("saved",saved);assert.equal(textOf("Windows.txt"),"\ufeffone\r\ntwo\r\nthree");const before=starts;await store();await delay(200);assert.equal(starts,before,"nothing new is not stored");await key("Escape");await until("back",`!${shown("writer")}&&(${names}).length===5`);await delay(300);
  await menu("Old.txt","write");await until("no text",`${text("graph-status")}.startsWith("This file is not plain text in UTF-8")&&!${shown("writer")}`);await delay(200);
  // A star changes the version, somebody else changes the text
  await menu("Notes.txt","write");await until("the notes",`${area}.value==="one\\ntwo\\n"`);of("Notes.txt").tag='"star"';await type("mine");await store();await until("saved in spite of a star",saved);assert.equal(textOf("Notes.txt"),"one\ntwo\nmine");
  Object.assign(of("Notes.txt"),{data:Buffer.from("theirs"),tag:'"theirs"'});await type(" too");await store();await until("somebody was here",`${state}==="Somebody changed this file meanwhile. Yours is not saved."&&${shown("writer-copy")}`);assert.equal(textOf("Notes.txt"),"theirs");await sees("fits",fits("#writer"),[true,[]]);await shot("write-conflict");
  await click("writer-copy");await until("a copy",`${saved}&&${text("writer-name")}==="Notes (2).txt"`);assert.equal(textOf("Notes (2).txt"),"one\ntwo\nmine too");assert.equal(textOf("Notes.txt"),"theirs");
  // An earlier version that was brought back shows up here
  Object.assign(of("Notes (2).txt"),{data:Buffer.from("from before"),tag:'"back"'});await evaluate('document.getElementById("versions-dialog").showModal();document.getElementById("versions-dialog").close()');await until("brought up to date",`${area}.value==="from before"&&${state}.startsWith("Brought up to date, ")`);await type(" too");await store();await until("saved on top",saved);
  // Refused: nothing is lost, and leaving asks
  refuse=2;await type("!");await store();await until("refused",`${shown("writer-again")}&&!${saved}`);await click("writer-leave");await until("the question",'document.getElementById("writer-ask").open');await shot("write-ask");await click("writer-stay");await delay(200);await sees("still there",`${area}.value.endsWith("too!")`,true);
  await click("writer-again");await until("saved again",saved);assert.ok(textOf("Notes (2).txt").endsWith("too!"));
  // Whatever leads away stores first
  await type("?");await click("go-dash");await until("the dashboard after the text",`${shown("dash")}&&!${shown("writer")}`);assert.ok(textOf("Notes (2).txt").endsWith("too!?"));await delay(300);

  // On a phone, with Back
  await screen(390,844,true,2);await click("go-home");await until("my files",`(${names}).length===6`);await delay(200);await evaluate(`[...document.querySelectorAll("#entries .drive-entry button")].find(b=>b.textContent.includes("Packing list.md")).click()`);await until("the look at it",'document.getElementById("download-panel").open&&document.getElementById("download-write").checkVisibility()');await delay(300);await click("download-write");await until("to write",shown("writer"));await sees("fits",fits("#writer"),[true,[]]);await delay(300);await shot("write-phone");
  await type("\n- map");await delay(100);await evaluate("history.back()");await until("Back stores and closes",`!${shown("writer")}&&(${names}).length===6`);assert.ok(textOf("Packing list.md").endsWith("- map"));await delay(300);
  await menu("Packing list.md","write");await until("once more",shown("writer"));await type("\n- end");await evaluate('document.getElementById("disconnect").click()');await c.until("signed out after storing",`!${shown("file-panel")}&&${area}.value===""`);assert.ok(textOf("Packing list.md").endsWith("- end"));
  assert.deepEqual(errors,[]);
  console.log("Chromium writing: new Markdown, saving, the form of the bytes, refusals, a star, somebody else's change, a copy, leaving, phone, Back, dark and sign-out PASS");
}finally{await c?.stop();server.closeAllConnections();await new Promise(ok=>server.close(ok));}
