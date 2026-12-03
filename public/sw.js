const BUILD='__BRIDGE_BUILD__';
const CACHE='codex-bridge-shell-'+BUILD;
const SHELL=__BRIDGE_SHELL_PATHS__;
const shellURL='/?v='+BUILD;

self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(SHELL.map(url=>new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('codex-bridge-shell-') && name!==CACHE)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET' || url.origin!==self.location.origin)return;
  const navigation=event.request.mode==='navigate' && url.pathname==='/';
  const versioned=SHELL.includes(url.pathname+url.search);
  if(!navigation && !versioned)return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    if(!navigation){
      const cached=await cache.match(event.request);
      if(cached)return cached;
      const response=await fetch(event.request);
      if(response.ok)await cache.put(event.request,response.clone());
      return response;
    }
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
    try {
      // Refresh always asks the PC for the current HTML. Its versioned imports
      // still use immutable cached files from that same build.
      const response=await fetch(event.request,{signal:controller.signal,cache:'no-cache'});
      if(response.status>=500)throw Error('PC unavailable');
      if(response.ok && response.headers.get('X-Bridge-Build')===BUILD)await cache.put(shellURL,response.clone());
      return response;
    } catch(error){
      const cached=await cache.match(shellURL);
      if(cached)return cached;
      throw error;
    } finally {clearTimeout(timeout);}
  })());
});
