const CACHE='nightshift-pwa-v65';
const SHELL=['./','./index.html','./admin.html','./shop.html','./manifest.webmanifest','./icon.svg'];
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    await Promise.all(SHELL.map(async path=>{
      try{const response=await fetch(path,{cache:'no-store'});if(response.ok)await cache.put(path,response)}catch(_){}
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>key.startsWith('nightshift-pwa-')&&key!==CACHE).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||url.pathname.includes('/api/'))return;
  if(request.mode==='navigate'||/\\.(?:js|css|svg|webmanifest|png|jpe?g|webp|woff2?)$/i.test(url.pathname)){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE);
      try{
        const response=await fetch(request,{cache:'no-store'});
        if(response&&response.ok)await cache.put(request,response.clone());
        return response;
      }catch(error){
        const cached=await cache.match(request)||await cache.match(request.mode==='navigate'?'./index.html':'./');
        if(cached)return cached;
        throw error;
      }
    })());
    return;
  }
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const cached=await cache.match(request);
    if(cached)return cached;
    try{const response=await fetch(request);if(response.ok)await cache.put(request,response.clone());return response}
    catch(error){throw error}
  })());
});
