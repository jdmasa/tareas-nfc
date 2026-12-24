"use strict";

// Service worker de Tareas NFC: cachea el app shell para que la PWA instalada
// funcione sin conexión. Al cambiar assets, subir el número de versión.
const CACHE = "tareas-nfc-v13";
const ASSETS = [
  "./",
  "./index.html",
  "./app.js",
  "./styles.css",
  "./tareas.json",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    // Precarga sin pasar por la caché HTTP: tras publicar, la copia cacheada
    // del navegador/CDN puede ser la versión anterior durante unos minutos.
    caches.open(CACHE).then(async (cache) => {
      for (const asset of ASSETS) {
        const res = await fetch(asset, { cache: "no-store" });
        if (!res.ok) throw new Error("No se ha podido descargar " + asset);
        await cache.put(asset, res);
      }
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;

  // El catálogo se lee siempre de la red si hay conexión (editable en el repo);
  // la caché es solo el respaldo sin conexión.
  if (new URL(request.url).pathname.endsWith("/tareas.json")) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  if (request.mode === "navigate") {
    // Navegaciones: red primero, caché como respaldo sin conexión.
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put("./index.html", copy));
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // Estáticos: caché primero y actualización en segundo plano.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
