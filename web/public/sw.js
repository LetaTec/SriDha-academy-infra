// SriDha Academy service worker: what makes the site an installable app.
//
// It does two things and nothing else:
// - pages: always from the network, so every visit gets the newest site;
//   only when the network fails (offline) is the last copy of the app shown
// - built files under /assets/: their names change with every release, so a
//   copy, once fetched, is reused for ever (they load instantly next time)
//
// It never touches the API, sign-in, payments (Razorpay), fonts, analytics or
// any other site: those requests go to the network exactly as without it.
// See docs/app/INSTALLABLE_APP.md. Changing this file is a new release of the
// worker; browsers check it on every visit (it is served with no-cache).

const VERSION = 'v1';
const SHELL_CACHE = `sridha-shell-${VERSION}`;
const ASSET_CACHE = `sridha-assets-${VERSION}`;
const SHELL_KEY = '/';
// Old releases' files are dropped once this many are kept
const MAX_ASSETS = 200;

// What to do with a request: 'page', 'asset', or null (leave it alone)
const routeFor = request => {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') {
    return null;
  }
  if (request.mode === 'navigate') return 'page';
  if (url.pathname.startsWith('/assets/')) return 'asset';
  return null;
};

const isCacheable = response =>
  Boolean(response) &&
  response.ok &&
  response.type === 'basic' &&
  !response.redirected;

const trimAssets = async () => {
  const cache = await caches.open(ASSET_CACHE);
  const keys = await cache.keys();
  await Promise.all(
    keys
      .slice(0, Math.max(0, keys.length - MAX_ASSETS))
      .map(key => cache.delete(key)),
  );
};

const handlePage = async request => {
  try {
    const response = await fetch(request);
    // Every page is the same app shell; keep the newest for offline use
    const isHtml = (response.headers.get('content-type') || '').includes(
      'text/html',
    );
    if (isCacheable(response) && isHtml) {
      const copy = response.clone();
      caches.open(SHELL_CACHE).then(cache => cache.put(SHELL_KEY, copy));
    }
    return response;
  } catch (error) {
    const cached = await caches.match(SHELL_KEY, { cacheName: SHELL_CACHE });
    if (cached) return cached;
    throw error;
  }
};

const handleAsset = async request => {
  const cached = await caches.match(request, { cacheName: ASSET_CACHE });
  if (cached) return cached;
  const response = await fetch(request);
  if (isCacheable(response)) {
    const copy = response.clone();
    caches
      .open(ASSET_CACHE)
      .then(cache => cache.put(request, copy))
      .then(trimAssets);
  }
  return response;
};

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then(cache => cache.add(SHELL_KEY))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  const current = [SHELL_CACHE, ASSET_CACHE];
  event.waitUntil(
    caches
      .keys()
      .then(names =>
        Promise.all(
          names
            .filter(
              name => name.startsWith('sridha-') && !current.includes(name),
            )
            .map(name => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const route = routeFor(event.request);
  if (route === 'page') event.respondWith(handlePage(event.request));
  else if (route === 'asset') event.respondWith(handleAsset(event.request));
});
