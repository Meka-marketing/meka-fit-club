// MEKA FIT CLUB · 离线缓存（原型阶段）
// 策略：
//   - 页面（HTML）优先联网，保证部署后能拿到新版本；断网时才用缓存。
//   - 图片、图标等素材优先读缓存，加快启动。
//   - 新版本安装后进入等待状态，由页面提示用户点击“立即更新”后才生效（不打断正在使用的页面）。
//   - 每次发布新版本时，修改下面的 CACHE 版本号；旧版本缓存会在激活时清理。
// 注意：仅为原型服务，不包含任何接口或真实数据。
const CACHE = 'meka-proto-v14';
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './prototype/scene-v7.html',
  './prototype/v0.3-test.html',
  './prototype/ledger.js?v=dev2',
  './public/assets/icons/training/quest-strength.webp',
  './public/assets/icons/training/quest-cardio.webp',
  './public/assets/icons/training/quest-exempt.webp',
  './public/assets/icons/training/quest-missed.webp',
  './public/assets/icons/training/quest-complete.webp',
  './public/assets/icons/training/weekly-chest-closed.webp',
  './public/assets/icons/training/weekly-chest-open.webp',
  './public/assets/icons/stats/streak-flame.webp',
  './public/assets/icons/ranking/trophy-gold.webp',
  './public/assets/icons/currency/coin-change.webp',
  './public/assets/avatars/avatar-luffy.webp',
  './public/assets/avatars/avatar-zoro.webp',
  './public/assets/avatars/avatar-nami.webp',
  './public/assets/avatars/avatar-street-boy.webp',
  './public/assets/avatars/avatar-violet.webp',
  './public/assets/avatars/avatar-boxer.webp',
  './public/assets/avatars/registry.json',
  './public/assets/brand/splash-s1.webp',
  './public/assets/fonts/PixelifySans-Variable.ttf',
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
  './public/assets/icons/training/quest-complete.webp',
  './public/assets/icons/training/weekly-chest-open.webp',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  // 新版本安装后立即接管（原型阶段）：避免手机长期停留在旧版 HTML / 旧素材缓存
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

// 页面收到用户点击“立即更新”后，发送此消息让新版本生效
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isPage(req, url) {
  return req.mode === 'navigate' || req.destination === 'document' || /\.(html?)$/i.test(url.pathname) || url.pathname.endsWith('/');
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // 只处理同源请求；外部资源直接走网络
  if (url.origin !== self.location.origin) return;

  if (isPage(req, url)) {
    // 页面：先联网，失败时用缓存
    // cache: 'no-cache' 强制向服务器校验，绕过浏览器 HTTP 缓存（GitHub Pages 默认缓存约 10 分钟）
    e.respondWith(
      fetch(req.url, { cache: 'no-cache' }).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./prototype/scene-v7.html')))
    );
    return;
  }

  // 素材：先读缓存，没有再联网
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      });
    })
  );
});
