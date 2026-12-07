// 앱 화면과 글꼴을 폰에 보관해서, 인터넷이 없어도 열리게 합니다.
const V = 'reader-v7';
const SHELL = ['./', './index.html', './ai-voice.js', './manifest.webmanifest', './apple-touch-icon.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== V).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  // AI 목소리 모델은 ai-voice.js가 직접 보관하므로 여기서는 건드리지 않음
  if (/(^|\.)(huggingface\.co|hf\.co)$/.test(new URL(req.url).hostname)) return;
  // 앱 화면: 인터넷이 되면 새 버전, 안 되면 보관본
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req)
      .then(r => { const copy = r.clone(); caches.open(V).then(c => c.put('./index.html', copy)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  // 아이콘·글꼴 등: 보관본 먼저, 없으면 받아서 보관
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
    if (r && (r.ok || r.type === 'opaque')) { const copy = r.clone(); caches.open(V).then(c => c.put(req, copy)); }
    return r;
  })));
});
