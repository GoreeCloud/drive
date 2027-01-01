// SPDX-License-Identifier: Apache-2.0
// A small server for the browser checks. It keeps what is uploaded, in memory only.
import {createServer} from "node:http";
import {loadStaticHandler} from "../static-host.mjs";
export const S="storage$mine",serveStatic=await loadStaticHandler();let number=0;export const state={refuse:0,starts:0};
export const files=new Map(),add=(name,text)=>{const id=S+"!f"+(++number);files.set(id,{id,name,data:Buffer.from(text),tag:'"t'+(++number)+'"',at:new Date().toISOString()});return id;},of=name=>[...files.values()].find(f=>f.name===name),textOf=name=>of(name)?.data.toString();
const facts=f=>({id:f.id,name:f.name,file:{},size:f.data.length,lastModifiedDateTime:f.at,eTag:f.tag,parentReference:{driveId:S,id:S,path:"/"}}),sessions=new Map();
export const server=createServer((req,res)=>{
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
    if(path.endsWith("/createUploadSession")){state.starts++;if(state.refuse){state.refuse--;send(403,{});return;}const {name,fileSize}=JSON.parse(body).item;if(of(name)){send(412,{});return;}send(200,{uploadUrl:session(fileSize,name,null),protocol:"tus",uploadLength:fileSize});return;}
    if(req.method==="POST"&&path.startsWith("/dav/spaces/")){
      state.starts++;if(state.refuse){state.refuse--;send(403);return;}const name=Buffer.from(/filename (\S+)/.exec(req.headers["upload-metadata"])[1],"base64").toString(),f=of(name);
      if(req.headers["if-match"]!==f?.tag){send(412);return;}res.writeHead(201,{...tus,Location:"http://127.0.0.1:"+server.address().port+session(Number(req.headers["upload-length"]),name,f.id)});res.end();return;
    }
    if(req.method==="GET"&&/\/items\/[^/]+$/.test(path)){if(path.endsWith("/"+S)){send(200,{id:S,name:"Alex",root:{},folder:{},eTag:'"r'+number+'"',parentReference:{id:S}});return;}file?send(200,facts(file)):send(404,{});return;}
    if(req.method==="GET"&&path.startsWith("/dav/spaces/")&&file){res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":String(file.data.length),"OC-FileId":file.id,ETag:file.tag});res.end(file.data);return;}
    if(req.method==="PROPFIND"&&path.startsWith("/dav/spaces/")){res.writeHead(207,{"Content-Type":"application/xml"});res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>');return;}
    if(req.method==="GET"&&/sharedByMe|sharedWithMe|permissions|programs/.test(path)){send(200,{value:[]});return;}
    send(404,{});
  });
});
