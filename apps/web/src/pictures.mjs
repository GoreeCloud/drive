// SPDX-License-Identifier: Apache-2.0
// Small previews of pictures in a listing. Only what is on the screen is asked
// for, two at a time, and everything is kept in memory until sign-out.
import {extensionOf} from "./icons.mjs";
// What the server can read. Others, such as HEIC, keep their symbol.
const KINDS=new Set(["png","jpg","jpeg","webp","gif","bmp","tif","tiff"]);
const MAX_BYTES=50*1000*1000;
export const hasPicture=record=>record.kind==="file"&&record.size>0&&record.size<=MAX_BYTES&&KINDS.has(extensionOf(record.name));

// load(record,size,signal) returns a Blob. Errors: "denied" means that there is no
// preview, "busy" that the server asks to come back; anything else is dropped until
// the picture is shown again. watch(callback) returns an IntersectionObserver.
export function createPictures({load,watch,wait=ms=>new Promise(r=>setTimeout(r,ms)),makeUrl=b=>URL.createObjectURL(b),dropUrl=u=>URL.revokeObjectURL(u),atOnce=2,most=400,tries=6}){
  const known=new Map();
  let queue=[],running=0,round=new AbortController(),jobs=new Map();
  const keyOf=(record,size)=>record.id+" "+size.join("x")+" "+(record.modified??"");
  const observer=watch(changes=>{
    for(const {target,isIntersecting} of changes){
      const job=jobs.get(target);if(!job)continue;
      if(!isIntersecting){queue=queue.filter(j=>j!==job);continue;}
      if(!job.started&&!queue.includes(job))queue.push(job);
    }
    next();
  });
  function finish(job){observer.unobserve(job.node);jobs.delete(job.node);}
  function next(){while(running<atOnce&&queue.length)run(queue.shift());}
  async function run(job){
    const {signal}=round;running++;job.started=true;
    try{
      for(let n=1;;n++){
        try{
          const blob=await load(job.record,job.size,signal);if(signal.aborted)return;
          const url=makeUrl(blob);known.set(job.key,url);
          // The oldest go first. A Map keeps the order in which entries were added.
          for(const [key,old] of known){if(known.size<=most)break;known.delete(key);if(old)dropUrl(old);}
          job.show(url);break;
        }catch(error){
          if(signal.aborted)return;
          if(error?.code==="busy"&&n<tries){await wait(400*n);if(signal.aborted)return;continue;}
          if(error?.code==="denied")known.set(job.key,null);
          break;
        }
      }
      finish(job);
    }finally{if(!signal.aborted){running--;next();}}
  }
  // Forgets what is waiting, for a new listing. What arrived stays.
  function restart(){round.abort();round=new AbortController();queue=[];running=0;for(const node of jobs.keys())observer.unobserve(node);jobs=new Map();}
  return Object.freeze({
    restart,
    add(node,record,size,show){
      const key=keyOf(record,size);
      if(known.has(key)){if(known.get(key))show(known.get(key));return;}
      jobs.set(node,{node,record,size,show,key,started:false});observer.observe(node);
    },
    clear(){restart();for(const url of known.values())if(url)dropUrl(url);known.clear();},
  });
}
