// QRコード（英数字の短いリンク用。バイトモード・誤り訂正 M・型番 1〜10）。PC の画面から iPad へリンクを渡すのに使う
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];            // 1つの塊の訂正符号の数
const GRP = [0, [1, 16], [1, 28], [1, 44], [2, 32], [2, 43], [4, 27], [4, 31], [2, 38, 2, 39], [3, 36, 2, 37], [4, 43, 1, 44]]; // 塊の数と長さ
const ALIGN = [0, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const EXP = [], LOG = []; { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 285; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const mul = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0;
function rs(data, n) {
  let g = [1]; for (let i = 0; i < n; i++) { const h = Array(g.length + 1).fill(0); g.forEach((c, j) => { h[j] ^= c; h[j + 1] ^= mul(c, EXP[i]); }); g = h; }
  const r = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const c = r[i]; if (c) for (let j = 0; j < g.length; j++) r[i + j] ^= mul(g[j], c); }
  return r.slice(data.length);
}
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const cap = (v) => { let n = 0; for (let i = 0; i < GRP[v].length; i += 2) n += GRP[v][i] * GRP[v][i + 1]; return n; };
  let v = 1; while (v <= 10 && cap(v) * 8 < 4 + (v < 10 ? 8 : 16) + bytes.length * 8) v++;
  if (v > 10) throw new Error('長すぎます');
  const bits = [], put = (x, n) => { for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
  const total = cap(v) * 8; put(0, Math.min(4, total - bits.length)); while (bits.length % 8) bits.push(0);
  const cw = []; for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let i = 0; cw.length < total / 8; i++) cw.push(i % 2 ? 17 : 236);
  const blocks = []; let at = 0; for (let i = 0; i < GRP[v].length; i += 2) for (let k = 0; k < GRP[v][i]; k++) { blocks.push(cw.slice(at, at + GRP[v][i + 1])); at += GRP[v][i + 1]; }
  const ecc = blocks.map(b => rs(b, ECC[v])), out = [];
  for (let i = 0; i < Math.max(...blocks.map(b => b.length)); i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ECC[v]; i++) for (const b of ecc) out.push(b[i]);
  const N = 17 + v * 4, M = Array.from({ length: N }, () => Array(N).fill(null)), F = Array.from({ length: N }, () => Array(N).fill(false));
  const set = (y, x, c) => { if (y >= 0 && x >= 0 && y < N && x < N) { M[y][x] = c ? 1 : 0; F[y][x] = true; } };
  for (const [y, x] of [[0, 0], [0, N - 7], [N - 7, 0]]) for (let i = -1; i < 8; i++) for (let j = -1; j < 8; j++) { const r = Math.max(Math.abs(i - 3), Math.abs(j - 3)); set(y + i, x + j, r !== 2 && r < 4); }
  for (let i = 8; i < N - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const y of ALIGN[v]) for (const x of ALIGN[v]) if (!F[y][x] || (y === 6) !== (x === 6)) { if ((y < 9 && x < 9) || (y < 9 && x > N - 10) || (y > N - 10 && x < 9)) continue; for (let i = -2; i < 3; i++) for (let j = -2; j < 3; j++) set(y + i, x + j, Math.max(Math.abs(i), Math.abs(j)) !== 1); }
  const fmt = (mask) => { let d = (0 << 3) | mask, r = d << 10; for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10); return ((d << 10) | r) ^ 0x5412; };
  const drawFmt = (mask) => { const f = fmt(mask), b = (i) => (f >> i) & 1; for (let i = 0; i < 6; i++) set(i, 8, b(i)); set(7, 8, b(6)); set(8, 8, b(7)); set(8, 7, b(8)); for (let i = 9; i < 15; i++) set(8, 14 - i, b(i)); for (let i = 0; i < 8; i++) set(8, N - 1 - i, b(i)); for (let i = 8; i < 15; i++) set(N - 15 + i, 8, b(i)); set(N - 8, 8, 1); };
  drawFmt(0);
  if (v >= 7) { let r = v << 12; for (let i = 17; i >= 12; i--) if ((r >> i) & 1) r ^= 0x1f25 << (i - 12); const w = (v << 12) | r; for (let i = 0; i < 18; i++) { const c = (w >> i) & 1, a = N - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, c); set(b, a, c); } }
  let k = 0; const db = out.flatMap(b => [7, 6, 5, 4, 3, 2, 1, 0].map(i => (b >> i) & 1));
  for (let x = N - 1, up = true; x > 0; x -= 2, up = !up) { if (x === 6) x--; for (let i = 0; i < N; i++) { const y = up ? N - 1 - i : i; for (const c of [x, x - 1]) if (!F[y][c]) M[y][c] = db[k++] || 0; } }
  const MASK = [(y, x) => (y + x) % 2, (y) => y % 2, (y, x) => x % 3, (y, x) => (y + x) % 3, (y, x) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2, (y, x) => (y * x) % 2 + (y * x) % 3, (y, x) => ((y * x) % 2 + (y * x) % 3) % 2, (y, x) => ((y + x) % 2 + (y * x) % 3) % 2];
  const score = (m) => { // 読み取りにくい模様ほど点が高い
    let s = 0, dark = 0; const lines = [...m, ...m[0].map((_, x) => m.map(r => r[x]))];
    for (const l of lines) { let run = 1; for (let i = 1; i <= N; i++) { if (l[i] === l[i - 1]) run++; else { if (run >= 5) s += run - 2; run = 1; } } const t = l.join(''); for (let i = 0; i + 11 <= N; i++) { const q = t.substr(i, 11); if (q === '10111010000' || q === '00001011101') s += 40; } }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { dark += m[y][x]; if (y && x && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) s += 3; }
    return s + Math.floor(Math.abs(dark / N / N * 20 - 10)) * 10;
  };
  let best = null;
  for (let i = 0; i < 8; i++) { drawFmt(i); const m = M.map((r, y) => r.map((c, x) => F[y][x] ? c : c ^ (MASK[i](y, x) === 0 ? 1 : 0))), s = score(m); if (!best || s < best.s) best = { s, m }; }
  return best.m;
}
export function qrSvg(text) {
  const m = qrMatrix(text), n = m.length + 8; let d = '';
  m.forEach((r, y) => r.forEach((c, x) => { if (c) d += `M${x + 4} ${y + 4}h1v1h-1z`; }));
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QRコード"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
