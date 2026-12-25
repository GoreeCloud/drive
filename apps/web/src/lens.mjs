// SPDX-License-Identifier: Apache-2.0
// Who can open an item, and why. Turns the rights which the server lists for an item
// and for the folders above it into words. It decides nothing and asks for nothing.
const list=names=>names.length<2?names.join(""):names.slice(0,-1).join(", ")+" and "+names.at(-1);
const come=names=>list(names)+(names.length===1&&names[0]!=="You"?" comes":" come")+" in here";
export const ROLES={view:"Can view",edit:"Can change",other:"Other access"};
const day=at=>{
  const d=new Date(at),same=d.getFullYear()===new Date().getFullYear();
  return d.toLocaleDateString(undefined,{month:"long",day:"numeric",...(same?{}:{year:"numeric"})});
};
// "Today, 9:12 AM", "Yesterday, 9:12 AM", else the day and the time.
export function whenText(at,now=new Date()){
  const d=new Date(at),midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()),days=Math.round((midnight-new Date(d.getFullYear(),d.getMonth(),d.getDate()))/864e5);
  const time=d.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"});
  return (days===0?"Today":days===1?"Yesterday":d.toLocaleDateString(undefined,{month:"long",day:"numeric",...(d.getFullYear()===now.getFullYear()?{}:{year:"numeric"})}))+", "+time;
}
// item: {id,name,kind}. above: the folders on the way to it, the outermost first, or
// null if they are not known. people: rights on the item. inherited: rights on a folder
// above, each with "from", the identity of that folder. members: the name of a space
// that belongs to several people, else null.
export function explainAccess({item,above,people,inherited,members=null}){
  const places=[...(above??[]).map(({id,name})=>({id,name,kind:"folder",direct:false})),{id:item.id,name:item.name,kind:item.kind,direct:true}];
  // The first name is enough where nobody else has the same one.
  const first=name=>name.split(" ")[0],everybody=[...new Map([...people,...inherited].filter(p=>p.kind==="person").map(p=>[p.id,p.name])).values()];
  const call=p=>p.kind==="group"?"the group "+p.name:p.kind==="link"?"everyone with the link":everybody.filter(n=>first(n)===first(p.name)).length>1?p.name:first(p.name);
  const found=new Map(),own=members?"Everyone in "+members:"You";
  places.forEach((place,index)=>{
    place.names=index?[]:[own];place.marks=index||members?[]:[{name:"You",you:true}];
    const rights=place.direct?people:inherited.filter(p=>p.from===place.id);
    for(const p of rights){
      place.names.push(call(p));place.marks.push({name:p.name,id:p.id});
      const key=p.kind+" "+p.id,known=found.get(key)??{kind:p.kind,id:p.id,name:p.name,ways:[]};
      const what=place.direct?"only this "+(item.kind==="folder"?"folder":"file"):place.name;
      known.ways.push({place:place.id,name:place.name,direct:place.direct,permission:p.permission,role:p.role,
        why:(p.kind==="link"?"A link opens ":"You shared ")+what+(p.created?" on "+day(p.created):"")+"."+(p.until?" Ends on "+day(p.until)+".":""),
        stop:p.kind==="link"?"Delete the link":"Stop sharing "+(place.direct?"this "+(item.kind==="folder"?"folder":"file"):place.name)});
      found.set(key,known);
    }
    const names=place.names;
    place.note=names.length?names.some(n=>n.startsWith("Everyone in"))||names.length>4?names.length+" come in here":come(names):"Adds nobody";
    if(names.length===1&&members&&!index)place.note=own+" comes in here";
  });
  const others=[...found.values()].map(p=>({...p,role:p.ways.some(w=>w.role==="edit")?"edit":p.ways.some(w=>w.role==="view")?"view":"other"}));
  const plain=!members&&others.every(p=>p.kind==="person"),names=others.map(call);
  // Folders in the middle which add nobody say nothing. A long way is shortened.
  const quiet=places.filter((p,i)=>i&&!p.direct&&!p.names.length);
  const levels=quiet.length>2?places.filter(p=>!quiet.includes(p)||p===quiet[0]).map(p=>p===quiet[0]?{...p,name:quiet.length.toLocaleString()+" folders",note:"Add nobody"}:p):places;
  const short=names.length>3?[own,...names.slice(0,2),(names.length-2)+" more"]:[own,...names];
  return {levels,others,known:above!==null,link:others.some(p=>p.kind==="link"),
    title:above===null?"Who can open this":!others.length&&!members?"Only you can open this":plain?(others.length+1).toLocaleString()+" people can open this":members&&!others.length?own+" can open this":own+" and others can open this",
    text:above===null?"See who and why":!others.length?(members?"See why":"You have not shared it"):list(short)+". See why"};
}
// What stopping one right leads to, said before it is done.
export function stopQuestion(person,way){
  const left=person.ways.filter(w=>w!==way),who=person.kind==="group"?"The group "+person.name:person.kind==="link"?"The link":person.name;
  if(person.kind==="link")return "The link stops working for everyone.";
  if(left.length)return who+" can still open it, because you shared "+(left[0].direct?"this as well":left[0].name+" as well")+".";
  return way.direct?who+" cannot open it any more.":who+" cannot open anything in "+way.name+" any more.";
}
