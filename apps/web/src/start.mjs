// SPDX-License-Identifier: Apache-2.0
// Starts Drive. If the connection breaks while the page is loading, for example because a
// phone changes from Wi-Fi to mobile data, the page loads itself again, a few times at most.
const KEY="drive-start",MOST=4,store={get:()=>{try{return Number(sessionStorage.getItem(KEY))||0;}catch{return MOST;}},set(n){try{n?sessionStorage.setItem(KEY,String(n)):sessionStorage.removeItem(KEY);}catch{}}};
const styled=()=>new Promise((ok,no)=>{
  // The last rule of the last file says that all of it arrived.
  const style=()=>getComputedStyle(document.documentElement),look=()=>[...document.querySelectorAll('link[rel="stylesheet"]')].every(l=>l.sheet)&&style().getPropertyValue("--gc-brand")&&style().getPropertyValue("--drive-ready")?ok():no(Error("styles"));
  document.readyState==="complete"?look():addEventListener("load",look,{once:true});
});
// Not without a connection: it is waited for.
const online=()=>navigator.onLine===false?new Promise(done=>addEventListener("online",done,{once:true})):undefined;
try{await Promise.all([import("./explorer.mjs"),styled()]);store.set(0);
  // Keeps the page for a broken connection on this device. Everything works without it.
  navigator.serviceWorker?.register("/worker.js",{updateViaCache:"none"}).catch(()=>{});}
catch(error){
  // A mistake in the program itself does not get better that way, and is not hidden.
  const tries=store.get(),broken=error instanceof TypeError||error.message==="styles";if(!broken){store.set(0);throw error;}
  const say=text=>{document.getElementById("graph-status").textContent=text;document.getElementById("toast").toggleAttribute("data-show",true);};
  if(tries<MOST){store.set(tries+1);await online();setTimeout(()=>location.reload(),300*2**tries);}
  else{store.set(0);say("Drive could not be loaded. Check your connection, then open this page again.");addEventListener("online",()=>location.reload(),{once:true});}
}
