const SHELL_CACHE = 'scene-vocab-shell-v14';
const AUDIO_CACHE = 'scene-vocab-audio-v1';
const IMAGE_CACHE = 'scene-vocab-images-v12';

const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/srs.js',
  './js/audio.js',
  './js/app.js',
  './data/vocab.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== AUDIO_CACHE && k !== IMAGE_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Audio clips: Cache-First
  if (url.pathname.includes('/audio/') && url.pathname.endsWith('.mp3')) {
    event.respondWith(
      caches.open(AUDIO_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        try {
          const resp = await fetch(request);
          if (resp && resp.ok) cache.put(request, resp.clone());
          return resp;
        } catch {
          return new Response('', { status: 503, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  // Scene illustrations: Cache-First
  if (url.pathname.includes('/images/') && url.pathname.endsWith('.webp')) {
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        try {
          const resp = await fetch(request);
          if (resp && resp.ok) cache.put(request, resp.clone());
          return resp;
        } catch {
          return new Response('', { status: 503, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  // App shell & vocab JSON: Network-First for fast refresh, cache fallback offline
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      try {
        const resp = await fetch(request);
        if (resp && resp.ok) cache.put(request, resp.clone());
        return resp;
      } catch {
        const cached = await cache.match(request);
        return cached || caches.match('./index.html');
      }
    })
  );
});
