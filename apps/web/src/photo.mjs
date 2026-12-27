// SPDX-License-Identifier: Apache-2.0
// Photos of people. Everybody may give Drive a photo for themselves; it is cut to a square
// and drawn anew in the browser, so the place and other hidden details do not leave it.
export const EDGE=512,MAX_PHOTO=1024*1024,MAX_SOURCE=40*1024*1024;
// Where the picture lies in the square. zoom 1: it just covers the square. x and y are the
// middle of what is seen, from 0 to 1 of the picture; nothing outside of it can be seen.
export function placePhoto({width,height},{x=.5,y=.5,zoom=1}={}){
  const side=Math.min(width,height)/Math.min(4,Math.max(1,zoom)),half=v=>side/2/v,keep=(v,h)=>Math.min(1-h,Math.max(h,v));
  const cx=keep(x,half(width)),cy=keep(y,half(height));return {x:cx,y:cy,zoom:Math.min(4,Math.max(1,zoom)),left:cx*width-side/2,top:cy*height-side/2,side};
}
// Remembers the photos of this session. load(id) returns a Blob or null; "me" is the person.
export function createPhotos({load,makeUrl=b=>URL.createObjectURL(b),dropUrl=u=>URL.revokeObjectURL(u)}){
  let known=new Map(),round=0;
  const ask=id=>{
    if(!known.has(id)){const now=round;known.set(id,Promise.resolve().then(()=>load(id)).then(blob=>now===round&&blob?makeUrl(blob):null,()=>null));}
    return known.get(id);
  };
  const forget=id=>{const old=known.get(id);known.delete(id);old?.then(url=>{if(url)dropUrl(url);});};
  return Object.freeze({
    ask,forget,
    // Letters stay until there is a photo, and where there is none.
    async wear(node,id){const url=id?await ask(id):null;if(!url||node.dataset.photo===url)return !!url;const i=document.createElement("img");i.alt="";i.draggable=false;await new Promise(done=>{i.onload=i.onerror=done;i.src=url;});if(!i.naturalWidth)return false;node.dataset.photo=url;node.replaceChildren(i);return true;},
    clear(){round++;for(const id of [...known.keys()])forget(id);known=new Map();},
  });
}
// The window in which a photo is cut to fit. choose() resolves with a Blob, or null.
export function createCutter({$,open}){
  const canvas=$("photo-canvas"),zoom=$("photo-zoom"),dialog=$("photo-dialog");let picture=null,at={},done=null,drag=null;
  const draw=()=>{if(!picture)return;const p=at=placePhoto(picture,at),c=canvas.getContext("2d");c.imageSmoothingQuality="high";c.fillStyle="#fff";c.fillRect(0,0,EDGE,EDGE);c.drawImage(picture,p.left,p.top,p.side,p.side,0,0,EDGE,EDGE);};
  const move=(dx,dy)=>{const p=placePhoto(picture,at);at={...at,x:p.x+dx*p.side/picture.width,y:p.y+dy*p.side/picture.height};draw();};
  canvas.width=canvas.height=EDGE;
  canvas.addEventListener("pointerdown",event=>{if(!event.isPrimary)return;canvas.setPointerCapture(event.pointerId);drag={x:event.clientX,y:event.clientY};});
  canvas.addEventListener("pointermove",event=>{if(!drag||!picture)return;const size=canvas.getBoundingClientRect().width;move((drag.x-event.clientX)/size,(drag.y-event.clientY)/size);drag={x:event.clientX,y:event.clientY};});
  for(const type of ["pointerup","pointercancel"])canvas.addEventListener(type,()=>{drag=null;});
  canvas.addEventListener("keydown",event=>{const step={ArrowLeft:[-.03,0],ArrowRight:[.03,0],ArrowUp:[0,-.03],ArrowDown:[0,.03]}[event.key];if(!step||!picture)return;event.preventDefault();move(...step);});
  canvas.addEventListener("wheel",event=>{if(!picture)return;event.preventDefault();zoom.value=String(Number(zoom.value)-event.deltaY/600);at={...at,zoom:Number(zoom.value)};draw();},{passive:false});
  zoom.addEventListener("input",()=>{at={...at,zoom:Number(zoom.value)};draw();});
  const end=value=>{const run=done;done=null;picture?.close?.();picture=null;run?.(value);};
  dialog.addEventListener("close",()=>end(null));
  $("photo-form").addEventListener("submit",event=>{event.preventDefault();if(!picture)return;const run=done;done=null;canvas.toBlob(blob=>{run?.(blob);dialog.close();},"image/jpeg",.9);});
  return async file=>{
    if(!file.type.startsWith("image/")||file.type==="image/svg+xml"||file.size>MAX_SOURCE)throw Error("Choose a picture, for example a JPEG or PNG file, up to 40 MB.");
    let next;try{next=await createImageBitmap(file);}catch{throw Error("This browser cannot read this picture. Try a JPEG or PNG file.");}
    if(Math.min(next.width,next.height)<64){next.close();throw Error("This picture is too small.");}
    end(null);picture=next;at={};zoom.value="1";draw();open("photo-dialog");canvas.focus();return new Promise(ok=>{done=ok;});
  };
}
