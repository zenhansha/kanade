// 新しい版が出ていないか確かめて、あれば読み込み直す。
// iPad のホーム画面アプリは閉じても前の版が残りやすいので、ホーム画面の右下のバージョン表示から確かめられるようにしてある。
import { VERSION } from './version.js';

// 公開されている最新の版の番号（ネットにつながっていなければ null）
export async function latestVersion() {
  try {
    const res = await fetch('js/version.js?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return null;
    return readVersion(await res.text());
  } catch (e) {
    return null;
  }
}

// version.js の中身から版を読む（'17.1.0' の形）
export function readVersion(text) { return text.match(/VERSION\s*=\s*'(\d+(?:\.\d+)*)'/)?.[1] || null; }
// 版の新しさを比べる（左の数から順に。a が新しければ正の数）
export function compareVersions(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}
export const isNewer = (v) => v != null && compareVersions(v, VERSION) > 0;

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
