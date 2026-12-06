// 新しい版が出ていないか確かめて、あれば読み込み直す。
// iPad のホーム画面アプリは閉じても前の版が残りやすいので、ホーム画面の右下のバージョン表示から確かめられるようにしてある。
import { VERSION } from './version.js';

// 公開されている最新の版の番号（ネットにつながっていなければ null）
export async function latestVersion() {
  try {
    const res = await fetch('js/version.js?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return null;
    const m = (await res.text()).match(/VERSION\s*=\s*(\d+)/);
    return m ? +m[1] : null;
  } catch (e) {
    return null;
  }
}

export const isNewer = (v) => v != null && v > VERSION;

// 古いアプリ本体のキャッシュを捨てて、Service Worker も新しくしてから読み込み直す（音源のキャッシュは残す）
export async function reloadFresh() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) || [];
    await Promise.all(regs.map(r => r.update().catch(() => {})));
  } catch (e) { /* 使えない環境 */ }
  try {
    for (const k of await caches.keys()) if (k.startsWith('kanade-app-')) await caches.delete(k);
  } catch (e) { /* 使えない環境 */ }
  location.reload();
}
