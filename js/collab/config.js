// 共同編集サーバーの場所。PC で開発しているとき（localhost）は、手元のサーバー（server/）を使う
const LOCAL = typeof location !== 'undefined' && ['localhost', '127.0.0.1'].includes(location.hostname);
let over = null; try { over = LOCAL ? localStorage.getItem('kanade.server') : null; } catch (e) { /* 使えない環境 */ }
export const SERVER = over || (LOCAL ? `http://${location.hostname}:8790` : 'https://kanade.152-70-104-86.sslip.io');
export const APP_URL = typeof location === 'undefined' ? '' : location.origin + location.pathname.replace(/index\.html$/, '');
