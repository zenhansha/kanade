// 楽譜のページを、自分で絵にして PDF を作る（ブラウザの印刷の画面に頼らない）。
// iPad のホーム画面に追加したアプリでは window.print() が何も起こさないことがあるので、PDF と印刷はここで作ったものを使う。
//   paintPage(pg, canvas, dpi, 用紙の幅mm) … 1ページをキャンバスに描く（PNG の書き出しでも使う）
//   makePdf(pages, {w, h}, …)              … 全ページの PDF（Blob）
// SVG を画像として読み込む方法は、Safari で音楽の文字（Bravura）が抜けることがあるので、線・図形・文字を1つずつ描く。

const NS = 'http://www.w3.org/2000/svg';
const MAX_PX = 16_000_000; // iPad のキャンバスは 約1677万画素まで
export const fitDpi = (wmm, hmm, dpi) => Math.min(dpi, Math.floor(Math.sqrt(MAX_PX / (wmm * hmm)) * 25.4));

let host = null;
// 画面の外に置いて、文字の大きさや色を CSS から読む（色は紙用に黒）
function mount(pg) {
  if (!host) { host = document.createElement('div'); host.className = 'xport'; host.setAttribute('aria-hidden', 'true'); }
  document.body.appendChild(host);
  host.innerHTML = `<svg class="page" xmlns="${NS}" viewBox="0 0 ${pg.w} ${pg.h}">${pg.svg}</svg>`;
  return host.firstChild;
}
const unmount = () => { if (host) { host.innerHTML = ''; host.remove(); } };
const clear = (c) => !c || c === 'none' || c === 'transparent' || /^rgba\(.*,\s*0\)$/.test(c);
const num = (el, k) => +el.getAttribute(k) || 0;

export async function fontsReady() {
  try { await Promise.all([document.fonts.load('40px Bravura', '\uE050'), document.fonts.ready]); } catch (e) { /* 読めなければ、今ある文字で */ }
}

function draw(el, cx, k) {
  const cs = getComputedStyle(el);
  if (cs.display === 'none') return;
  const tag = el.tagName.toLowerCase(), op = +cs.opacity;
  if (op === 0) return;
  const m = el.transform?.baseVal?.numberOfItems ? el.transform.baseVal.consolidate().matrix : null;
  cx.save();
  if (m) cx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
  if (op < 1) cx.globalAlpha *= op;
  if (tag === 'svg' || tag === 'g') { for (const c of el.children) draw(c, cx, m ? k * Math.hypot(m.a, m.b) : k); cx.restore(); return; }
  const fill = clear(cs.fill) ? null : cs.fill, stroke = clear(cs.stroke) || !(parseFloat(cs.strokeWidth) > 0) ? null : cs.stroke;
  if (tag === 'text') {
    // SVG と同じく、頭とおしりの空白は詰める
    const str = /pre/.test(cs.whiteSpace) ? el.textContent : el.textContent.replace(/[ \t\n]+/g, ' ').replace(/^ | $/g, '');
    if (fill && str) {
      // 小さい文字のまま拡大すると字の間がずれるので、実際の大きさで描く
      const s = m ? k * Math.hypot(m.a, m.b) : k, anchor = cs.textAnchor;
      cx.translate(num(el, 'x'), num(el, 'y')); cx.scale(1 / s, 1 / s);
      cx.font = `${cs.fontStyle} ${cs.fontWeight} ${parseFloat(cs.fontSize) * s}px ${cs.fontFamily}`;
      cx.textAlign = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
      cx.textBaseline = 'alphabetic';
      cx.fillStyle = fill;
      cx.fillText(str, 0, 0);
    }
    cx.restore(); return;
  }
  let p = null;
  if (tag === 'path') p = new Path2D(el.getAttribute('d') || '');
  else {
    p = new Path2D();
    if (tag === 'line') { p.moveTo(num(el, 'x1'), num(el, 'y1')); p.lineTo(num(el, 'x2'), num(el, 'y2')); } else if (tag === 'circle') p.arc(num(el, 'cx'), num(el, 'cy'), num(el, 'r'), 0, Math.PI * 2);
    else if (tag === 'rect') {
      const x = num(el, 'x'), y = num(el, 'y'), w = num(el, 'width'), h = num(el, 'height'), r = Math.min(num(el, 'rx'), w / 2, h / 2);
      if (r > 0) { p.moveTo(x + r, y); p.arcTo(x + w, y, x + w, y + h, r); p.arcTo(x + w, y + h, x, y + h, r); p.arcTo(x, y + h, x, y, r); p.arcTo(x, y, x + w, y, r); p.closePath(); } else p.rect(x, y, w, h);
    } else if (tag === 'polygon' || tag === 'polyline') {
      const a = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < a.length; i += 2) p[i ? 'lineTo' : 'moveTo'](a[i], a[i + 1]);
      if (tag === 'polygon') p.closePath();
    } else p = null;
  }
  if (p) {
    if (fill && tag !== 'line') { cx.fillStyle = fill; cx.fill(p, cs.fillRule === 'evenodd' ? 'evenodd' : 'nonzero'); }
    if (stroke) {
      cx.strokeStyle = stroke; cx.lineWidth = parseFloat(cs.strokeWidth);
      cx.lineCap = cs.strokeLinecap; cx.lineJoin = cs.strokeLinejoin; cx.miterLimit = +cs.strokeMiterlimit || 4;
      if (cs.strokeDasharray && cs.strokeDasharray !== 'none') cx.setLineDash(cs.strokeDasharray.split(/[\s,]+/).map(parseFloat));
      cx.stroke(p);
    }
  }
  cx.restore();
}

export function paintPage(pg, cv, dpi, wmm) {
  const W = Math.round(wmm / 25.4 * dpi), H = Math.round(W * pg.h / pg.w);
  cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  if (!cx) throw new Error('絵を作るメモリーが足りません');
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H);
  const svg = mount(pg);
  try { cx.save(); cx.scale(W / pg.w, W / pg.w); draw(svg, cx, W / pg.w); cx.restore(); } finally { unmount(); }
  return cv;
}

// 白黒の濃さ（1画素1バイト）にして、少しずつ圧縮する
async function grayDeflate(cv) {
  const cx = cv.getContext('2d'), W = cv.width, H = cv.height, zs = new CompressionStream('deflate'), wr = zs.writable.getWriter(), out = new Response(zs.readable).arrayBuffer();
  for (let y = 0; y < H; y += 256) {
    const h = Math.min(256, H - y), d = cx.getImageData(0, y, W, h).data, g = new Uint8Array(W * h);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 77 + d[j + 1] * 151 + d[j + 2] * 28) >> 8;
    await wr.write(g);
  }
  await wr.close();
  return new Uint8Array(await out);
}
const jpeg = async (cv) => new Uint8Array(await (await new Promise((ok, ng) => cv.toBlob(b => (b ? ok(b) : ng(new Error('絵を作れませんでした'))), 'image/jpeg', 0.92))).arrayBuffer());

// pages = layoutScore の pages、paper = { w, h }（mm）
export async function makePdf(pages, paper, { title = '', dpi = 400, onPage = null, alive = () => true } = {}) {
  await fontsReady();
  const enc = new TextEncoder(), chunks = [], pos = [];
  let len = 0;
  const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); len += b.length; };
  const obj = (n, head, data = null) => { pos[n] = len; put(`${n} 0 obj\n${head}\n`); if (data) { put('stream\n'); put(data); put('\nendstream\n'); } put('endobj\n'); };
  const pt = (mm) => +(mm * 72 / 25.4).toFixed(3), PW = pt(paper.w), PH = pt(paper.h), N = pages.length, res = fitDpi(paper.w, paper.h, dpi);
  const hex = (s) => '<FEFF' + [...Array(s.length).keys()].map(i => s.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase() + '>';
  put('%PDF-1.5\n'); put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${N} /Kids [${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Title ${hex(title)} /Creator ${hex('KANADE')} >>`);
  const cv = document.createElement('canvas'), z = typeof CompressionStream !== 'undefined';
  try {
    for (let i = 0; i < N; i++) {
      await new Promise(r => setTimeout(r, 0)); // 画面を止めない
      if (!alive()) return null;
      paintPage(pages[i], cv, res, paper.w);
      const data = z ? await grayDeflate(cv) : await jpeg(cv), n = 4 + i * 3;
      const body = `q ${PW} 0 0 ${PH} 0 0 cm /I Do Q`;
      obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /I ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
      obj(n + 1, `<< /Length ${body.length} >>`, body);
      obj(n + 2, `<< /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /${z ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /${z ? 'FlateDecode' : 'DCTDecode'} /Length ${data.length} >>`, data);
      if (onPage) onPage(i + 1, N);
    }
  } finally { cv.width = cv.height = 0; }
  const start = len, count = pos.length;
  put(`xref\n0 ${count}\n0000000000 65535 f \n${pos.slice(1).map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
