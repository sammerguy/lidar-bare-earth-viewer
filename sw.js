// Service Worker for LiDAR Bare-Earth Fly-Through PWA.
// Works cleanly both at root (localhost:8765) and in a subpath (GitHub Pages /<repo>/).
// Strategy:
//  - Never intercept /api/ or /local-las/ (keeps Range streaming untouched when running locally).
//  - Network-First with Cache Fallback for the app shell so updates arrive immediately online
//    and the installed PWA works 100% offline.

const CACHE_NAME = "lidar-viewer-shell-v16";
const APP_SHELL = [
  "./",
  "./index.html",
  "./atlas.html",
  "./styles.css",
  "./app.js",
  "./camera.js",
  "./renderer.js",
  "./hillshade.js",
  "./profile.js",
  "./geo.js",
  "./cache.js",
  "./usgs.js",
  "./ept.js",
  "./las-worker.js",
  "./atlas/atlas.css",
  "./atlas/schema.js",
  "./atlas/data-io.js",
  "./atlas/exporter.js",
  "./atlas/atlas.js",
  "./vendor/leaflet/leaflet.js",
  "./vendor/leaflet/leaflet.css",
  "./vendor/laz-perf/laz-perf.js",
  "./vendor/laz-perf/laz-perf.wasm",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept local API, local private atlas data, or large Range-streamed .las endpoints
  if (
    url.pathname.includes("/api/") ||
    url.pathname.includes("/local-las/") ||
    url.pathname.includes("/local-data/")
  ) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((networkResp) => {
        if (networkResp && networkResp.ok && networkResp.status === 200) {
          const copy = networkResp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return networkResp;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === "navigate") {
          return (await caches.match("./")) || (await caches.match("./index.html"));
        }
        return new Response("Offline", { status: 503, statusText: "Offline" });
      })
  );
});
