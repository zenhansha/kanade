// 印刷 / PDF の窓。開くとすぐに PDF を作り始めて、できたら「印刷」と「保存」を押せるようにする。
//   PC ………………… 印刷 = ブラウザの印刷の画面、PDF = 保存先を選ぶ
//   iPad・iPhone … 作った PDF を共有メニューへ渡す（その中の「プリント」で印刷、「"ファイル"に保存」で PDF）。
//                    ホーム画面に追加したアプリでは window.print() が何も起こさないことがあるため
import { makePdf } from '../io/pdf.js';
import { saveFile, appleTouch } from '../io/storage.js';
import { layoutScore } from '../engrave/layout.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const installed = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// 紙の形に組んだページ（1段スクロールで見ていても、ページに分ける）
export const paperLayout = (a) => {
  const vo = a.viewOpts;
  return layoutScore(a.score, { measureText: a.measureText, parts: vo.part != null ? [vo.part] : null, transposed: vo.transposed, multiRest: vo.multiRest });
};

export function openPrint(a) {
  if (a.sandbox) return a.toast('練習用の楽譜なので、印刷はしません（本番の楽譜では、ここで印刷や PDF ができます）', 3000);
  if (a.player.playing) { a.player.stop(); a.updateUI(); }
  const L = paperLayout(a), paper = a.score.settings.page, n = L.pages.length, pg = L.pages[0];
  const title = a.fileBaseName(), part = a.viewOpts.part != null ? a.score.parts[a.viewOpts.part]?.name : '', name = title + (part ? `（${part.replace(/[\\/:*?"<>|]/g, '_')}）` : '');
  const native = !(appleTouch && installed()); // ブラウザの印刷の画面が使えるか
  let pdf = null, open = true;
  const bd = a.dialogs.open({
    title: '印刷 / PDF',
    body: `<div class="prt"><div class="prt-pv" style="aspect-ratio:${pg.w}/${pg.h}"><svg class="page" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pg.w} ${pg.h}">${pg.svg}</svg></div>
      <div class="prt-r"><p class="prt-n"><b>${esc(a.score.meta.title || '無題')}</b><span>${part ? esc(part) + ' · ' : ''}${n}ページ · ${paper.w}×${paper.h} mm</span></p>
      ${appleTouch ? `<button class="btn primary prt-b" data-pr="share" disabled>${native ? 'PDF を送る・保存する' : '印刷・PDF の保存'}</button>
        <p class="prt-h">出てくるメニューの<b>「プリント」</b>で印刷、<b>「"ファイル"に保存」</b>で PDF になります。${native ? '' : 'メールや AirDrop で送ることもできます。'}</p>
        ${native ? '<button class="btn prt-b" data-pr="print">印刷の画面を開く</button>' : ''}`
    : `<button class="btn primary prt-b" data-pr="print">印刷する</button>
        <button class="btn prt-b" data-pr="save" disabled>PDF を保存</button>`}
      <p class="prt-st" role="status"></p></div></div>`,
    buttons: [{ label: '閉じる' }],
    onClose: () => { open = false; },
  });
  const q = (s) => bd.querySelector(s), st = q('.prt-st'), main = q('[data-pr="share"], [data-pr="save"]');
  const say = (t, bad = false) => { st.textContent = t; st.classList.toggle('bad', bad); };
  const make = async () => {
    say(n > 1 ? `PDF を作っています… 0 / ${n}` : 'PDF を作っています…');
    try {
      const b = await makePdf(L.pages, paper, { title: name, alive: () => open, onPage: (i) => { if (n > 1) say(`PDF を作っています… ${i} / ${n}`); } });
      if (!b) return;
      pdf = b; main.disabled = false; say('');
    } catch (e) { console.error(e); if (open) say('PDF を作れませんでした：' + e.message, true); }
  };
  bd.querySelector('.prt').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pr]');
    if (!b) return;
    if (b.dataset.pr === 'print') {
      const ok = await browserPrint(a);
      if (open && !ok) say(appleTouch ? 'この端末では、印刷の画面を開けませんでした。上のボタンから「プリント」を選んでください' : '印刷の画面を開けませんでした。「PDF を保存」して、その PDF を印刷してください', true);
      return;
    }
    if (!pdf) return;
    try {
      const r = await saveFile(name + '.pdf', pdf, 'pdf');
      if (r && typeof r === 'object') { a.dialogs.close(); a.toast(`「${r.name}」を保存しました`, 2600); }
    } catch (err) { console.error(err); say('保存できませんでした：' + err.message, true); }
  });
  q('[data-pr="print"]')?.focus({ preventScroll: true });
  make();
}

// ブラウザの印刷の画面。開いたら true（開いたかどうかは beforeprint で分かる）
function browserPrint(a) {
  const back = a.home.visible, arr = a.viewOpts.arrange, sel = a.state.sel, { w, h } = a.score.settings.page;
  a.state.sel = null;
  a.home.el.hidden = true; document.body.classList.remove('home-open');
  if (arr === 'scroll') a.viewOpts.arrange = 'vertical'; // 1段スクロールは、ページの形に直して印刷する
  a.relayout(); a.refreshOverlays();
  // 紙の大きさは、楽譜のページ設定に合わせる
  const css = document.createElement('style');
  css.textContent = `@media print { @page { size: ${w}mm ${h}mm; margin: 0; } .pagewrap { width: ${w}mm !important; height: ${h - 0.2}mm !important; } }`;
  document.head.appendChild(css);
  return new Promise((done) => {
    let ok = false;
    const before = () => { ok = true; };
    window.addEventListener('beforeprint', before);
    try { window.print(); } catch (e) { console.warn(e); }
    setTimeout(() => {
      window.removeEventListener('beforeprint', before);
      const restore = () => {
        css.remove();
        if (arr === 'scroll') a.viewOpts.arrange = arr;
        a.state.sel = sel;
        if (back) { a.home.el.hidden = false; document.body.classList.add('home-open'); }
        a.relayout(); a.refreshOverlays(); a.updateUI();
      };
      // 印刷の画面が開いている間（iPad は print() がすぐ戻る）は、紙の形のままにしておく
      if (ok && appleTouch) window.addEventListener('afterprint', restore, { once: true }); else restore();
      done(ok);
    }, 900);
  });
}
