/* 나의 하루 Service Worker
   - 앱 껍데기(7개 정적 파일)는 캐시 우선, 백그라운드에서 갱신
   - 외부 API 요청은 캐시하지 않고 그대로 통과
   - 알림 표시/클릭 처리 (Android Chrome) */
'use strict';

var CACHE = 'myday-shell-v2';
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
        return cache.addAll(ASSETS);
      })
      .then(function () {
        return self.skipWaiting();
      })
      .catch(function () {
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
      caches.match('./index.html', { ignoreSearch: true }).then(function (hit) {
        return (
          hit ||
          fetch(req).catch(function () {
            return caches.match('./', { ignoreSearch: true });
          })
        );
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      var network = fetch(req)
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
          return hit;
        });
      return hit || network;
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
