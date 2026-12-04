/* 나의 하루 Service Worker
   - 같은 출처의 파일은 네트워크 우선(온라인이면 항상 최신, 오프라인이면 캐시)
   - 외부 API 요청은 캐시하지 않고 그대로 통과
   - 알림 표시/클릭 처리 (Android Chrome) */
'use strict';

var CACHE = 'myday-shell-v3';
var ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './icon.svg'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(function (cache) {
        var opts = { cache: 'reload' };
        return Promise.all(
          ASSETS.map(function (url) {
            return cache.add(new Request(url, opts)).catch(function () {
              return null;
            });
          })
        );
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys.map(function (k) {
            if (k !== CACHE) return caches.delete(k);
            return Promise.resolve(false);
          })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(function () {
        return caches.match('./index.html', { ignoreSearch: true });
      })
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) {
            cache.put(req, copy);
          });
        }
        return res;
      })
      .catch(function () {
        return caches.match(req, { ignoreSearch: true });
      })
  );
});

self.addEventListener('message', function (event) {
  var data = event.data || {};
  if (data.type === 'SHOW_NOTIFICATION' && data.title) {
    self.registration.showNotification(String(data.title), {
      body: String(data.body || ''),
      icon: './icon.svg',
      badge: './icon.svg',
      tag: 'myday-daily',
      data: { url: './' }
    });
  }
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = './';
  if (event.notification.data && event.notification.data.url) {
    target = event.notification.data.url;
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      var i;
      for (i = 0; i < list.length; i++) {
        if (list[i].url.indexOf(self.registration.scope) === 0 && 'focus' in list[i]) {
          return list[i].focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return null;
    })
  );
});
