// MEKA FIT CLUB · 离线缓存（原型阶段）
// 策略：页面与素材优先读缓存，缓存没有时再联网；缓存版本号变化时清理旧缓存。
// 注意：仅为原型服务，不包含任何接口或真实数据。
const CACHE = 'meka-proto-v1';
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './prototype/scene-v7.html',
  './public/assets/avatar-frames/default-frame.webp',
  './public/assets/backgrounds/gym/gym-morning.webp',
  './public/assets/backgrounds/gym/gym-afternoon.webp',
  './public/assets/backgrounds/gym/gym-sunset.webp',
  './public/assets/backgrounds/gym/gym-night.webp',
  './public/assets/icons/currency/gold-coin.webp',
  './public/assets/icons/currency/reward-ticket.webp',
  './public/assets/icons/currency/club-vault.webp',
  './public/assets/icons/ranking/ranking-header.webp',
  './public/assets/icons/ranking/trophy-gold.webp',
  './public/assets/icons/ranking/trophy-silver.webp',
  './public/assets/icons/ranking/trophy-bronze.webp',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // 只处理同源请求；Google Fonts 等外部资源直接走网络
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('./prototype/scene-v7.html'));
    })
  );
});
