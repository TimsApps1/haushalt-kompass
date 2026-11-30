// Service Worker: App-Dateien offline verfügbar, Daten nach dem ersten Abruf aus dem Zwischenspeicher.
// Bei jeder Änderung an App-Dateien CACHE_VERSION erhöhen.
const CACHE_VERSION = "v3";
const CACHE = "hk-" + CACHE_VERSION;
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./css/app.css", "./js/app.js", "./js/data.js", "./js/format.js", "./js/treemap.js",
  "./js/charts.js", "./js/share.js", "./js/settings.js", "./js/ai.js", "./js/update.js", "./icons/icon.svg", "./icons/icon-192.png", "./data/haushalte.json", "./data/plaene.json"];

self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

// Alles: zuerst Netz (damit neue Zahlen sofort ankommen), bei fehlendem Netz der Zwischenspeicher.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request, { cache: "no-cache" });
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true })) || (e.request.mode === "navigate" ? cache.match("./index.html") : Response.error());
    }
  })());
});
