// SPDX-License-Identifier: Apache-2.0
// Keeps the page for a broken connection, and nothing else: no files, names, accounts or
// sign-in. build.mjs fills in the first two lines. The way it works comes from GoreeCloud
// Search (webapp/static/worker.js).
const CACHE="drive-away-$VERSION";
const FILES=$FILES;
const PAGE="/offline.html";
const own=path=>new URL(path,location.origin).href;
// All files or none, and each exactly the file of this version.
self.addEventListener("install",event=>event.waitUntil((async()=>{
  const replies=await Promise.all(Object.entries(FILES).map(async([path,integrity])=>{
    const reply=await fetch(own(path),{cache:"no-store",credentials:"omit",integrity});
    if(!reply.ok||reply.redirected)throw Error("This version is not complete.");
    return [own(path),reply];
  }));
  try{const cache=await caches.open(CACHE);await Promise.all(replies.map(([path,reply])=>cache.put(path,reply)));}
  catch(error){await caches.delete(CACHE);throw error;}
  // Open pages lose nothing: this only steps in when the network fails.
  await self.skipWaiting();
})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith("drive-away-")&&name!==CACHE)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener("fetch",event=>{
  const {request}=event,address=new URL(request.url);
  if(address.origin!==location.origin||request.method!=="GET")return;
  // Only Drive's own pages. Files, the sign-in and everything else go straight to the server.
  if(request.mode==="navigate"){
    if(["/","/explorer.html","/index.html"].includes(address.pathname)||address.pathname.startsWith("/f/"))event.respondWith(openPage(request));
  }else if(!address.search&&Object.hasOwn(FILES,address.pathname))event.respondWith(fetch(request).catch(()=>kept(address.pathname)));
});
const kept=async path=>(await (await caches.open(CACHE)).match(own(path)))??Response.error();
async function openPage(request){
  try{
    const reply=await fetch(request);
    // The web server in front says so when Drive itself is not running.
    if(reply.status!==502&&reply.status!==504)return reply;
  }catch{/* There is no connection. */}
  const page=await kept(PAGE);if(!page.ok)return page;
  const html=(await page.text()).replace('data-about="offline"','data-about="'+(navigator.onLine?"silent":"offline")+'"');
  const headers=new Headers(page.headers);headers.set("Content-Type","text/html; charset=utf-8");headers.set("Cache-Control","no-store");headers.delete("Content-Length");headers.delete("Content-Encoding");
  return new Response(html,{status:503,headers});
}
