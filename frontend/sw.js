const CACHE='nightshift-pwa-v49';
const SHELL=['./','./index.html','./admin.html','./manifest.webmanifest','./icon.svg','./icon-192.png','./app.js?v=nightshift-opening-system-v3-no-catalog-flash-20261228','./admin.js?v=admin-panel-navigation-v1-20261228'];
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||url.pathname.includes('/api/'))return;
  if(request.mode==='navigate'){const cacheKey=url.pathname.endsWith('/admin.html')?'./admin.html':'./index.html';event.respondWith(fetch(request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(cacheKey,copy))}return response}).catch(()=>caches.match(request).then(cached=>cached||caches.match(cacheKey))));return}
  if(/\.(?:js|css|svg|webmanifest)$/.test(url.pathname)){event.respondWith(fetch(request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy))}return response}).catch(()=>caches.match(request)));return}
  event.respondWith(caches.match(request).then(cached=>cached||fetch(request)));
});
