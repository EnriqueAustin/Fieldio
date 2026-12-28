// Fieldio service worker.
// Hand-written (no workbox/next-pwa). Strategies:
//   - navigations: network-first → cached page → cached shell → offline.html
//   - same-origin static assets: stale-while-revalidate
//   - non-GET / cross-origin: passthrough (the RQ persister + offline queue
//     own read caching and mutation replay)
//
// Update flow: this SW does NOT auto-skipWaiting. A freshly installed worker
// parks in `waiting` until the app posts { type: 'SKIP_WAITING' } (driven by
// the in-app "update available" toast), then activates and clientsClaim()s so
// the next controllerchange can trigger a single reload.

const CACHE_NAME = "fieldio-v6";
const OFFLINE_URL = "/offline.html";
// The signed-in home. "/" is the public website, which the app never falls back to.
const HOME_URL = "/home";
// Older home-screen icons and alerts still open "/" or "/?job=<id>".
const appPath = (path) => path.replace(/^\/(?=$|\?)/, HOME_URL);
// Bumped when the push/notificationclick handlers change. The app asks the
// active worker for this (GET_CAPABILITIES) before subscribing, so an older
// worker without the handlers never receives pushes it can't display.
const PUSH_HANDLER_VERSION = 1;

// Pages a tech can open on a cold, signal-less launch, stored with the scripts they need.
const APP_PAGES = [HOME_URL, "/my-schedule", "/my-van/stock"];
const APP_FILES = [
  OFFLINE_URL,
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-192.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

// Activation deletes the old cache, so a page stored without its scripts would
// open blank with no signal until it had been visited again online.
async function precachePage(cache, url) {
  const response = await fetch(url, { cache: "reload" });
  if (!response.ok || response.redirected) return;
  const html = await response.clone().text();
  const assets = new Set(html.match(/\/_next\/static\/[^"'\\\s<>]+/g));
  await Promise.allSettled([...assets].map((asset) => cache.add(asset)));
  await cache.put(url, response);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // Don't let one 404 abort the whole precache.
      Promise.allSettled([
        ...APP_FILES.map((url) => cache.add(url)),
        ...APP_PAGES.map((url) => precachePage(cache, url)),
      ]),
    ),
  );
  // NB: intentionally no skipWaiting() here — see file header.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames.map((name) =>
          name !== CACHE_NAME ? caches.delete(name) : undefined,
        ),
      );
      await self.clients.claim();
    })(),
  );
});

// The app posts this when the user accepts the "update available" toast.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
  if (
    event.data &&
    event.data.type === "GET_CAPABILITIES" &&
    event.ports &&
    event.ports[0]
  ) {
    event.ports[0].postMessage({ push: PUSH_HANDLER_VERSION });
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Never touch writes or non-GET verbs — let them go straight to the
  // network so the app's own offline queue owns retry/replay semantics.
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Only the web app's own origin is cacheable here. API reads (a different
  // origin) are cached by the React Query persister, not the SW.
  if (url.origin !== self.location.origin) return;

  // App navigations: network-first, and cache each successful page so it can be
  // served on a later cold, signal-less launch. On failure fall
  // back to the matching cached page, then the cached app shell, then the
  // dedicated offline page so a cold offline launch shows the Fieldio frame.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          // Cache successful, non-redirected same-origin navigations only.
          // (A redirect to /login can't be cache.put under a nav request,
          // and we never want to pin an auth bounce as a page.)
          if (
            url.pathname !== "/" &&
            networkResponse &&
            networkResponse.ok &&
            networkResponse.type === "basic" &&
            !networkResponse.redirected
          ) {
            const copy = networkResponse.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return networkResponse;
        } catch {
          if (url.pathname === "/") {
            return Response.redirect(appPath(`/${url.search}`));
          }
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match(request)) ||
            (await cache.match(HOME_URL)) ||
            (await cache.match(OFFLINE_URL))
          );
        }
      })(),
    );
    return;
  }

  // Next.js route payloads (client navigations + prefetches): network-first.
  // Serving these stale-first hands the router payloads from an older build,
  // which forces a full page reload on navigation after every deploy.
  if (request.headers.get("RSC") === "1" || url.searchParams.has("_rsc")) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.ok &&
            networkResponse.type === "basic"
          ) {
            const copy = networkResponse.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return networkResponse;
        })
        .catch(async () => (await caches.match(request)) || Response.error()),
    );
    return;
  }

  // Static assets: stale-while-revalidate.
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            networkResponse.type === "basic"
          ) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);
      return cachedResponse || fetchPromise;
    }),
  );
});

// ----- Web Push: job alerts while the app is closed -----
// Payload (from the API's push service): { title, body, url, tag }. Same tag
// replaces the earlier notification for that job instead of stacking.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Fieldio";
  const options = {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-maskable-192.png",
    // In-app paths only; '//host' would leave the origin.
    data: {
      url:
        typeof data.url === "string" && /^\/(?![/\\])/.test(data.url)
          ? appPath(data.url)
          : HOME_URL,
    },
  };
  if (data.tag) {
    options.tag = data.tag;
    // Re-alert for an update to the same job, not just silently replace it.
    options.renotify = true;
  }
  event.waitUntil(self.registration.showNotification(title, options));
});

// Focus an open Fieldio window (navigating it to the alert's page) or open one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = appPath(
    (event.notification.data && event.notification.data.url) || HOME_URL,
  );
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        if (client.url !== target && "navigate" in client) {
          try {
            await client.navigate(target);
          } catch {
            // Uncontrolled clients can't be navigated; focusing is enough.
          }
        }
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
