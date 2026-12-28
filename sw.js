// Service Worker：アプリ本体をキャッシュして、オフラインでも起動できるようにする
// 方針：ネットにつながっていれば最新を取りに行き（更新がすぐ反映される）、つながらなければキャッシュを使う。
// 高音質音源（CDN の大きなファイル）は一度取ったらキャッシュ優先。
// GitHub Pages は「10分間は前のファイルを使ってよい」と返すので、アプリ本体はブラウザのキャッシュを通さず、
// 毎回サーバーに確かめる（変わっていなければ 304 で軽い）。これで公開した版がすぐ iPad にも届く。
// APP の数は js/version.js の VERSION と同じにする（テストで確かめている）。
const APP = 'kanade-app-v20.3.0';
const SOUNDS = 'kanade-sounds-v1';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'css/learn.css', 'css/collab.css', 'fonts/Bravura.woff2', 'icons/icon.svg', 'icons/icon-192.png',
  'js/main.js', 'js/version.js', 'js/update.js', 'js/prefs.js', 'js/ui/settings.js', 'js/ui/lasso.js', 'js/ui/lassomenu.js', 'js/app.js', 'js/smufl.js', 'js/midi.js',
  'js/core/music.js', 'js/core/score.js', 'js/core/edit.js', 'js/core/marks.js', 'js/core/history.js',
  'js/core/stream.js', 'js/core/perc.js', 'js/core/massedit.js', 'js/ui/tools.js', 'js/audio/recorder.js', 'js/io/midifile.js', 'js/core/rebar.js', 'js/core/block.js',
  'js/engrave/layout.js', 'js/ui/view.js', 'js/ui/ribbon.js', 'js/ui/classicribbon.js', 'js/ui/home.js', 'js/ui/symbols.js', 'js/ui/piano.js', 'js/ui/chordbox.js', 'js/ui/dialogs.js', 'js/ui/keys.js',
  'js/audio/synth.js', 'js/audio/piano.js', 'js/audio/pianodata.js', 'js/audio/room.js', 'js/audio/listen.js', 'js/audio/follow.js', 'js/core/accomp.js', 'js/ui/live.js', 'js/ui/notice.js', 'js/ui/cloud.js', 'js/ui/collab.js', 'js/collab/doc.js', 'js/collab/session.js', 'js/collab/config.js', 'js/collab/qr.js', 'js/changelog.js',
  'js/learn/guide.js', 'js/learn/learn.js', 'js/learn/lessons.js', 'js/learn/steps.js', 'js/learn/course.js', 'js/learn/more.js', 'js/learn/samples.js',
  'js/audio/player.js', 'js/io/storage.js', 'js/io/pdf.js', 'js/ui/printer.js', 'js/io/kanade.js', 'js/io/musicxml.js', 'js/io/xml.js', 'js/io/mxl.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== APP && k !== SOUNDS).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'gleitz.github.io' || (url.origin === location.origin && url.pathname.includes('/sounds/'))) {
    e.respondWith(caches.open(SOUNDS).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/videos/')) return; // 動画はそのまま（iPad の Safari は、少しずつ読むために範囲を指定してくる）
  if (url.searchParams.has('t')) return; // 新しい版が出たかの確認（?t=時刻）はためない
  const fresh = e.request.mode === 'navigate'
    ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })
    : new Request(e.request, { cache: 'no-cache' });
  e.respondWith(fetch(fresh).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(APP).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
