const CACHE = "lumi-baby-1.0.24";
const CORE = [
  "./",
  "./index.html",
  "./styles.css?v=1.0.24",
  "./local-app.js?v=1.0.24",
  "./manifest.webmanifest",
  "./assets/icon.svg"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(CORE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key !== CACHE).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;

  const network = fetch(event.request)
    .then(response => {
      if (!response.ok) return response;
      const copy = response.clone();
      return caches.open(CACHE)
        .then(cache => cache.put(event.request, copy))
        .then(() => response);
    })
    .catch(async () => {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      if (event.request.mode === "navigate") {
        return (await caches.match("./index.html")) || Response.error();
      }
      return Response.error();
    });

  event.respondWith(network);
});
