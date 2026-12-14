"use strict";
// The web version's service worker. It stands in for the desktop app's local server: the page's api/ calls,
// attachments and calendar.ics are answered here from this browser's storage (vfs.js, api.js), and the app's own
// files are kept for offline use. web/build.py fills in the version and the list of files.

const WEB_VERSION = "__VERSION__";
const ASSETS = __ASSETS__;
importScripts("web/vfs.js", "web/api.js", "web/remind.js", "web/github.js");

const CACHE = "whetnotes-app-" + WEB_VERSION;
const SW_STARTED = Date.now();
const SW_ERRORS = [], SW_SEEN = [];               // kept for the tests on this computer (api/web-debug)
const swError = e => { SW_ERRORS.push(String(e && e.stack || e)); SW_ERRORS.splice(0, SW_ERRORS.length - 30); };
self.addEventListener("error", e => swError(e.error || e.message));
self.addEventListener("unhandledrejection", e => swError(e.reason));

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try { await cache.addAll(ASSETS.map(a => new Request(a, {cache:"reload"}))); }
    catch {                                  // a bad connection: one at a time, a few tries each
      for (const a of ASSETS){
        if (await cache.match(new URL(a, self.registration.scope).href)) continue;
        let done = false;
        for (let i = 0; i < 3 && !done; i++){ try { await cache.add(new Request(a, {cache:"reload"})); done = true; } catch { await new Promise(r => setTimeout(r, 500 * (i + 1))); } }
        if (!done && !a.startsWith("vendor/")) throw new Error("Couldn't download " + a);    // maths and diagram files can come later
      }
    }
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("whetnotes-app-") && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url), scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;      // GitHub, other sites: not ours
  const rel = url.pathname.slice(scope.pathname.length);
  if (rel.startsWith("api/") || rel.startsWith("attachments/") || rel === "calendar.ics"){ event.respondWith(handle(event.request, rel).catch(err => { swError(err); return send(500, {error:String(err && err.message || err)}); })); return; }
  if (event.request.method !== "GET") return;
  if (/\.js$/.test(rel)){ SW_SEEN.push(rel); SW_SEEN.splice(0, SW_SEEN.length - 60); }
  event.respondWith(fromCache(event.request, rel).catch(err => { swError(`Offline copy failed for ${rel}: ${err}`); return fetch(event.request); }));
});

async function fromCache(req, rel){
  const cache = await caches.open(CACHE);
  const key = rel === "" || rel === "index.html" ? "index.html" : rel === "guide" ? "guide.html" : rel;
  const hit = await cache.match(new URL(key, self.registration.scope).href, {ignoreSearch:true});
  if (hit) return hit;
  if (ASSETS.includes(rel)) swError(`Not in the offline copy: ${rel}`);
  try {
    const r = await fetch(req);
    if (r.ok) cache.put(req, r.clone());
    return r;
  } catch (err){
    swError(`Couldn't fetch ${rel}: ${err}`);
    return new Response("Whetnotes is offline and this file wasn't saved for offline use.", {status:503, headers:{"Content-Type":"text/plain; charset=utf-8"}});
  }
}

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({type:"window", includeUncontrolled:true}).then(ws => ws.length ? ws[0].focus() : self.clients.openWindow(self.registration.scope)));
});
