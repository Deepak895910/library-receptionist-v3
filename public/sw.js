// Push-only service worker. Never caches pages, APIs, student records or credentials.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>e.waitUntil(self.registration.showNotification('Library App',{body:'A request or approval has been updated. Open the app to view it.',icon:'/icon-192.png',tag:'library-request',data:{url:'/staff'}})));
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil((async()=>{const url=new URL('/staff',self.location.origin).href;const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});for(const w of windows){if(new URL(w.url).origin===self.location.origin){await w.navigate(url);return w.focus();}}return self.clients.openWindow(url);})());});
