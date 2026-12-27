// リボン・記号の一覧・パレットのボタンが、見えている四角のとおりに押せるかを調べる（中を 5×5 点で押してみる）
//   node tools/check_buttons.mjs
// 楽譜の文字（Bravura）は見えない箱が上下に長く、1つ下の段の記号が押されてしまうことがあった（18.0.0 で直した）
import { serve, open } from './lib_browser.mjs';
const sv = await serve(); let bad = 0;
for (const [w, h] of [[1080, 760], [820, 1180], [390, 780]]) {
  const { p, close } = await open(sv.url, { w, h });
  const r = await p.evaluate(async () => {
    const a = window.kanade, out = {}, S = await import('/js/ui/symbols.js'), nap = (t) => new Promise(r => setTimeout(r, t));
    const test = (root, where) => { let n = 0; for (const el of root.querySelectorAll('button:not(:disabled)')) {
      const q = el.getBoundingClientRect(); if (q.width < 4 || q.height < 4) continue;
      const bad = []; let tot = 0;
      for (let i = 1; i <= 5; i++) for (let j = 1; j <= 5; j++) { const x = q.left + q.width * i / 6, y = q.top + q.height * j / 6; const t = document.elementFromPoint(x, y); if (!t) continue; const c = t.closest('button'); if (!root.contains(t)) continue; tot++; if (c !== el) bad.push(c ? (c.title || c.dataset.sym || c.textContent).slice(0, 12) : t.tagName); }
      if (bad.length) { n++; (out[where] ||= []).push(`${(el.title || el.dataset.sym || el.textContent).trim().slice(0, 14)} ${bad.length}/${tot}→${[...new Set(bad)].join('・')}`); }
    } return n; };
    for (const t of a.ribbon.tabs) { a.ribbon.setTab ? a.ribbon.setTab(t.id) : document.querySelector(`#rbTabs [data-tab="${t.id}"]`).click(); await nap(80); test(document.getElementById('rbPanel'), 'リボン ' + t.ja); }
    for (const c of S.CATEGORIES) { a.ribbon.openGallery(c.id, document.querySelector('#rbTabs')); await nap(130); const m = document.querySelector('.menu.gallery'); if (m) test(m, '一覧 ' + c.ja); a.dialogs.closeMenu(); }
    a.ribbon.togglePanel(true); await nap(300); const sp = document.getElementById('sidePanel'); for (const s of sp.querySelectorAll('.sp-sec')) { s.classList.add('open'); s.scrollIntoView(); await nap(20); test(s, 'パレット ' + s.textContent.slice(0, 8)); s.classList.remove('open'); } a.ribbon.togglePanel(false);
    return out;
  });
  for (const [k, v] of Object.entries(r)) { bad += v.length; console.log(`✗ ${w}×${h} ${k}：${v.slice(0, 5).join(' | ')}`); }
  await close();
}
sv.close();
console.log(bad ? `${bad} 個のボタンに、別のボタンが重なっています` : 'どのボタンも、見えている四角のとおりに押せます');
process.exitCode = bad ? 1 : 0;
