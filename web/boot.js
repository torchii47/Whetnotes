"use strict";
// The web version starts here. The service worker (sw.js) answers the page's api/ calls, so it has to be running
// before the page's own scripts load. Those are in the page as <script type="whet/later">; this loads them in order.
document.documentElement.classList.add("web");
window.__errors = [];                       // page errors, for the tests and for reporting problems
window.__retries = [];                      // scripts that needed a second try (the browser sometimes restarts the worker mid-load)
addEventListener("error", e => __errors.push(`${e.message} (${String(e.filename).split("/").pop()}:${e.lineno})`));
addEventListener("unhandledrejection", e => __errors.push("Unhandled: " + (e.reason && e.reason.stack || e.reason)));

(async () => {
  const wait = document.createElement("div");
  wait.id = "web-wait"; wait.textContent = "Starting Whetnotes…";
  document.body.append(wait);
  const fail = msg => { wait.innerHTML = `<b>Whetnotes can't start in this browser.</b><br>${msg}`; wait.classList.add("bad"); };
  if (!("serviceWorker" in navigator) || !("indexedDB" in window))
    return fail("It needs to keep files in the browser, which this browser doesn't allow here. Private or incognito windows often block it: open the page in a normal window.");
  const sw = navigator.serviceWorker;
  try {
    if (!sw.controller){
      await sw.register("sw.js");
      const ready = await Promise.race([sw.ready.then(() => true), new Promise(r => setTimeout(() => r(false), 30000))]);
      if (!ready){
        fail('Whetnotes couldn\'t download everything it needs. Check the connection, then <button type="button" onclick="location.reload()">try again</button>.');
        return;
      }
      if (!sw.controller) await new Promise(res => { sw.addEventListener("controllerchange", res, {once:true}); setTimeout(res, 5000); });
      if (!sw.controller){ location.reload(); return; }
    } else sw.register("sw.js").catch(() => {});        // checks for a newer version in the background
  } catch (e){
    return fail("The browser refused to start its offline helper (" + (e && e.message || e) + "). Private windows often do this.");
  }
  sw.addEventListener("controllerchange", () => {
    if (window.toast) toast("Whetnotes has been updated.", "Reload", () => location.reload());
  });
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch {}

  const later = [...document.querySelectorAll('script[type="whet/later"]')].map(s => s.dataset.src);
  const test = new URLSearchParams(location.search).get("webtest");          // tests, on this computer only
  if (test && /^[\w-]+$/.test(test) && ["localhost", "127.0.0.1"].includes(location.hostname)) later.push("/__test/" + test + ".js");
  const load = src => new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src; s.async = false; s.onload = res; s.onerror = () => { s.remove(); rej(new Error(src)); };
    document.body.append(s);
  });
  for (const src of later){
    let tries = 0;
    for (;;){
      try { await load(src); break; }
      catch {
        const e = performance.getEntriesByType("resource").filter(x => x.name.endsWith(src)).pop();
        __retries.push("Didn't load: " + src + (e ? ` [status ${e.responseStatus} worker ${Math.round(e.workerStart)} dur ${Math.round(e.duration)} size ${e.transferSize}/${e.decodedBodySize}]` : " [no timing]"));
        if (++tries === 3){ __errors.push(...__retries); return fail(`A file (${src}) didn't load. Check the connection, then reload the page.`); }
        await new Promise(r => setTimeout(r, 400 * tries));
      }
    }
  }
  wait.remove();
})();
