// MEKA FIT CLUB Â· ç¦»çº¿ç¼“å­˜ï¼ˆåŽŸåž‹é˜¶æ®µï¼‰
// ç­–ç•¥ï¼š
//   - é¡µé¢ï¼ˆHTMLï¼‰ä¼˜å…ˆè”ç½‘ï¼Œä¿è¯éƒ¨ç½²åŽèƒ½æ‹¿åˆ°æ–°ç‰ˆæœ¬ï¼›æ–­ç½‘æ—¶æ‰ç”¨ç¼“å­˜ã€‚
//   - å›¾ç‰‡ã€å›¾æ ‡ç­‰ç´ æä¼˜å…ˆè¯»ç¼“å­˜ï¼ŒåŠ å¿«å¯åŠ¨ã€‚
//   - æ–°ç‰ˆæœ¬å®‰è£…åŽè¿›å…¥ç­‰å¾…çŠ¶æ€ï¼Œç”±é¡µé¢æç¤ºç”¨æˆ·ç‚¹å‡»â€œç«‹å³æ›´æ–°â€åŽæ‰ç”Ÿæ•ˆï¼ˆä¸æ‰“æ–­æ­£åœ¨ä½¿ç”¨çš„é¡µé¢ï¼‰ã€‚
//   - æ¯æ¬¡å‘å¸ƒæ–°ç‰ˆæœ¬æ—¶ï¼Œä¿®æ”¹ä¸‹é¢çš„ CACHE ç‰ˆæœ¬å·ï¼›æ—§ç‰ˆæœ¬ç¼“å­˜ä¼šåœ¨æ¿€æ´»æ—¶æ¸…ç†ã€‚
// æ³¨æ„ï¼šä»…ä¸ºåŽŸåž‹æœåŠ¡ï¼Œä¸åŒ…å«ä»»ä½•æŽ¥å£æˆ–çœŸå®žæ•°æ®ã€‚
const CACHE = 'meka-proto-v6';
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './prototype/scene-v7.html',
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
  // ä¸è‡ªåŠ¨ skipWaitingï¼šç­‰é¡µé¢ä¸Šçš„ç”¨æˆ·ç¡®è®¤åŽå†åˆ‡æ¢åˆ°æ–°ç‰ˆæœ¬
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)));
});

// é¡µé¢æ”¶åˆ°ç”¨æˆ·ç‚¹å‡»â€œç«‹å³æ›´æ–°â€åŽï¼Œå‘é€æ­¤æ¶ˆæ¯è®©æ–°ç‰ˆæœ¬ç”Ÿæ•ˆ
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
  // åªå¤„ç†åŒæºè¯·æ±‚ï¼›å¤–éƒ¨èµ„æºç›´æŽ¥èµ°ç½‘ç»œ
  if (url.origin !== self.location.origin) return;

  if (isPage(req, url)) {
    // é¡µé¢ï¼šå…ˆè”ç½‘ï¼Œå¤±è´¥æ—¶ç”¨ç¼“å­˜
    e.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./prototype/scene-v7.html')))
    );
    return;
  }

  // ç´ æï¼šå…ˆè¯»ç¼“å­˜ï¼Œæ²¡æœ‰å†è”ç½‘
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
