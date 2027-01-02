// SPDX-License-Identifier: Apache-2.0
// Served in place of worker.js, this takes a faulty version off every device that opens
// Drive. WITHDRAW_OFFLINE=1 makes build.mjs do that.
self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith("drive-away-"))await caches.delete(name);
  await self.registration.unregister();
})()));
