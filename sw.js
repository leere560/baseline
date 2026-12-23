/**
 * sw.js — Offline-first Service Worker for Baseline.
 * Caches only the static application shell so Baseline works 100% in Airplane Mode
 * while automatically refreshing the shell whenever online updates are published.
 * Never intercepts or sends user photos anywhere.
 */

const CACHE_NAME = 'baseline-shell-v5';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './align.js',
  './db.js',
  './exif.js',
  './manifest.webmanifest',
  './icons/favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'CHECK_UPDATE') {
    const port = event.ports?.[0];
    event.waitUntil(
      fetch('./sw.js', { cache: 'no-store' })
        .then((res) => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((text) => {
          const m = text.match(/CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
          const remoteCache = m ? m[1] : null;
          const hasUpdate = Boolean(remoteCache && remoteCache !== CACHE_NAME);
          port?.postMessage({ ok: true, current: CACHE_NAME, remote: remoteCache, hasUpdate });
        })
        .catch((err) => {
          port?.postMessage({ ok: false, error: err?.message || 'offline' });
        })
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(request, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('', { status: 504, statusText: 'Offline' });
        })
      )
  );
});
