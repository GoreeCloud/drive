// SPDX-License-Identifier: Apache-2.0
// Who may open an item. The server decides and enforces; this only asks for it and
// reads the result back. Only named people with an account, no links.
export class SharingError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
const fail=(code,message)=>{throw new SharingError(code,message);};
const enc=encodeURIComponent,object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const VIEW="b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5";
const EDIT={folder:"fb6c3e19-e378-47e5-b277-9732f9de6e21",file:"2d00ce52-1fc2-4dbc-8b95-a73b73395f5a"};
const roleId=(role,kind)=>role==="view"?VIEW:role==="edit"?EDIT[kind]:null;
// A role which this client does not offer is shown, but not translated into another.
const roleOf=roles=>!Array.isArray(roles)||roles.length!==1?"other":roles[0]===VIEW?"view":Object.values(EDIT).includes(roles[0])?"edit":"other";
// A program gets into the whole space of its owner, with rights of their own.
const SPACE={view:"a8d5fe5e-96e3-418d-825b-534dbdf22b99",edit:"58c63c02-1d89-4572-916a-870abc5a1b7d",owner:"312c0871-5ef7-4b3a-85b6-0e4074c64049"};
const spaceRoleOf=roles=>!Array.isArray(roles)||roles.length!==1?"other":Object.keys(SPACE).find(name=>SPACE[name]===roles[0])??"other";
const ACCOUNT=/^[A-Za-z0-9_.@:+-]{1,256}$/,PERMISSION=/^[A-Za-z0-9_.$!@:+-]{1,512}$/;
const MAX_PEOPLE=500;
export const MIN_SEARCH=3;
function person(value){
  const name=value?.displayName;
  if(!object(value)||!ACCOUNT.test(value.id??"")||typeof name!=="string"||name.length>512)fail("invalid","Invalid list of people.");
  // A name is text of somebody else. Characters which turn or hide text are left out.
  return Object.freeze({id:value.id,name:name.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu,"").trim()||"Person without a name"});
}
function permissions(body,readRole=roleOf){
  const list=object(body)?body.value??[]:null;
  if(!Array.isArray(list)||list.length>MAX_PEOPLE)fail("invalid","Invalid list of people.");
  return list.map(p=>{
    if(!object(p)||!PERMISSION.test(p.id??""))fail("invalid","Invalid list of people.");
    const at=value=>typeof value==="string"?Date.parse(value):NaN,until=at(p.expirationDateTime),created=at(p.createdDateTime),rest={permission:p.id,role:readRole(p.roles),...(Number.isSafeInteger(until)?{until}:{}),...(Number.isSafeInteger(created)?{created}:{})};
    if(object(p.link))return Object.freeze({...rest,role:"other",kind:"link",id:p.id,name:"Link"});
    const to=p.grantedToV2;
    if(object(to?.group))return Object.freeze({...rest,kind:"group",...person(to.group)});
    return Object.freeze({...rest,kind:"person",...person(to?.user)});
  });
}
// Items which others share with this person. Each names its real space and identity.
export function receivedItems(body){
  const list=object(body)?body.value??[]:null;
  if(!Array.isArray(list)||list.length>5000)fail("invalid","Invalid list of shared items.");
  return list.filter(entry=>object(entry)&&entry["@UI.Hidden"]!==true&&object(entry.remoteItem)).map(({remoteItem:r,createdBy})=>{
    const space=r.parentReference?.driveId,own=Array.isArray(r.permissions)?r.permissions:[];
    if(typeof space!=="string"||typeof r.id!=="string"||!r.id.startsWith(space+"!"))fail("invalid","Invalid list of shared items.");
    const roles=own.map(p=>roleOf(p?.roles)),owner=r.createdBy?.user??createdBy?.user??own[0]?.invitation?.invitedBy?.user;
    return {space,by:object(owner)?person(owner).name:"Someone",edit:roles.includes("edit"),
      entry:{id:r.id,name:r.name,...(object(r.folder)?{folder:{}}:{}),...(object(r.file)?{file:{}}:{}),...(r.size===undefined?(object(r.file)?{size:0}:{}):{size:r.size}),lastModifiedDateTime:r.lastModifiedDateTime}};
  });
}
export function sharedItems(body){
  const list=object(body)?body.value??[]:null;
  if(!Array.isArray(list)||list.length>5000)fail("invalid","Invalid list of shared items.");
  return list.filter(object).map(entry=>({entry,space:entry.parentReference?.driveId,path:entry.parentReference?.path,people:permissions({value:entry.permissions??[]})}));
}
// request(path,{method,body,signal}) sends with the session's token, json(response)
// reads a bounded answer.
export function createSharing({request,json}){
  let me=null;
  const top=space=>"/graph/v1beta1/drives/"+enc(space)+"/root";
  const base=(space,id)=>"/graph/v1beta1/drives/"+enc(space)+"/items/"+enc(id);
  async function call(path,options={},wanted=[200]){
    const {body,...rest}=options;
    const response=await request(path,{method:"GET",...rest,auth:true,...(body===undefined?{}:{body:JSON.stringify(body),headers:{"Content-Type":"application/json"}})});
    if(wanted.includes(response.status))return response;
    try{await response.body?.cancel();}catch{}
    if(response.status===409)fail("conflict","This person can open it already.");
    if(response.status===403)fail("denied","You are not allowed to do this.");
    if(response.status===404)fail("denied","This item or permission is no longer there.");
    fail("network","The server did not accept this (HTTP "+response.status+").");
  }
  const read=async(path,signal)=>(await json(await call(path,{signal}))).body;
  async function people(space,id,signal){return permissions(await read(base(space,id)+"/permissions",signal));}
  // After a change the list decides, also when the answer to the change was lost.
  async function changed(send,list,done){
    let problem="The server did not keep the change.";
    try{const r=await send();try{await r?.body?.cancel();}catch{}}
    catch(error){if(error.code!=="network")throw error;problem="The change was not made. Try again.";}
    let now;
    try{now=await list();}
    catch(error){if(error.code==="session")throw error;fail("uncertain","It is not known if this change was made. Check the list again before you try it once more.");}
    if(!done(now))fail("uncertain",problem);
    return now;
  }
  // The programs which the owner of this space may let in, and whoever else is in it.
  async function programs(space,signal){
    const body=await read("/graph/v1beta1/me/drive/programs",signal),list=object(body)?body.value??[]:null;
    if(!Array.isArray(list)||list.length>100)fail("invalid","Invalid list of programs.");
    const known=list.map(person),inside=permissions(await read(top(space)+"/permissions",signal),spaceRoleOf).filter(p=>p.role!=="owner"&&p.kind!=="link");
    return [...known.map(p=>{const has=inside.find(i=>i.kind==="person"&&i.id===p.id);return Object.freeze({...p,permission:has?.permission??null,role:has?.role??null});}),
      ...inside.filter(i=>!known.some(p=>p.id===i.id)).map(({id,name,permission,role})=>Object.freeze({id,name,permission,role}))];
  }
  return Object.freeze({
    people,programs,
    async letIn(space,account,role,signal){
      if(!["view","edit"].includes(role)||!ACCOUNT.test(account))fail("invalid","Choose what it may do.");
      return changed(async()=>{try{return await call(top(space)+"/invite",{method:"POST",signal,body:{recipients:[{objectId:account,"@libre.graph.recipient.type":"user"}],roles:[SPACE[role]]}});}catch(error){if(error.code==="conflict")return null;throw error;}},
        ()=>programs(space,signal),now=>now.some(p=>p.id===account&&p.role===role));
    },
    async endAccess(space,permission,signal){
      if(!PERMISSION.test(permission))fail("invalid","Choose a program.");
      return changed(()=>call(top(space)+"/permissions/"+enc(permission),{method:"DELETE",signal},[200,204,404]),()=>programs(space,signal),now=>!now.some(p=>p.permission===permission));
    },
    // The rights on folders above hold for what is in them. They are not listed there.
    async inherited(space,ancestors,signal){
      const found=[];
      for(const {id,name} of ancestors)for(const p of await people(space,id,signal))found.push(Object.freeze({...p,via:name}));
      return found;
    },
    async whoAmI(signal){return me??=person(await read("/graph/v1.0/me",signal)).id;},
    async find(text,signal){
      const term=text.normalize("NFC").replace(/["\\\x00-\x1f\x7f]/g," ").trim();
      if([...term].length<MIN_SEARCH||term.length>200)fail("invalid","Type at least three letters.");
      me??=person(await read("/graph/v1.0/me",signal)).id;
      const body=await read("/graph/v1.0/users?$search="+enc('"'+term+'"'),signal),list=object(body)?body.value??[]:null;
      if(!Array.isArray(list)||list.length>5000)fail("invalid","Invalid list of people.");
      return list.map(person).filter(p=>p.id!==me).slice(0,20);
    },
    async grant(space,{id,kind},account,role,signal){
      const wanted=roleId(role,kind);if(!wanted||!ACCOUNT.test(account))fail("invalid","Choose a person and a right.");
      return changed(()=>call(base(space,id)+"/invite",{method:"POST",signal,body:{recipients:[{objectId:account,"@libre.graph.recipient.type":"user"}],roles:[wanted]}}),()=>people(space,id,signal),now=>now.some(p=>p.id===account&&p.role===role));
    },
    async setRole(space,{id,kind},permission,role,signal){
      const wanted=roleId(role,kind);if(!wanted||!PERMISSION.test(permission))fail("invalid","Choose a right.");
      return changed(()=>call(base(space,id)+"/permissions/"+enc(permission),{method:"PATCH",signal,body:{roles:[wanted]}}),()=>people(space,id,signal),now=>now.some(p=>p.permission===permission&&p.role===role));
    },
    async revoke(space,{id},permission,signal){
      if(!PERMISSION.test(permission))fail("invalid","Choose a person.");
      return changed(()=>call(base(space,id)+"/permissions/"+enc(permission),{method:"DELETE",signal},[200,204,404]),()=>people(space,id,signal),now=>!now.some(p=>p.permission===permission));
    },
    received:async signal=>receivedItems(await read("/graph/v1beta1/me/drive/sharedWithMe",signal)),
    shared:async signal=>sharedItems(await read("/graph/v1beta1/me/drive/sharedByMe",signal)),
    clear(){me=null;},
  });
}
