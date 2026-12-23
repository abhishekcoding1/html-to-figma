// Picture -> page made of real text, boxes, vector icons and photos, in the same size as the picture.
import { ocr, read } from './ocr.mjs';
import { loadFonts, googleCss, ink, fit, compare, repair, inkOf, med } from './type.mjs';
import { segment, inpaint, noise, smooth, parentOf, css, hex, dist } from './seg.mjs';
import { trace } from './trace.mjs';
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const r2 = (n) => +n.toFixed(2), rest = () => new Promise((r) => setTimeout(r));
const png = async (w, h, data, type = 'image/png') => { const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0); const u = new Uint8Array(await (await c.convertToBlob({ type, quality: 0.95 })).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };

// ---------- text ----------
const columns = (K) => { const col = []; for (const b of K.blobs.slice().sort((a, c) => a.l - c.l)) { const p = col[col.length - 1]; if (p && b.l < p.r + 0.5) { p.r = Math.max(p.r, b.r); p.t = Math.min(p.t, b.t); p.b = Math.max(p.b, b.b); } else col.push({ ...b }); } return col; };
/** Leaves out shapes beside the words that are not letters: arrows, ticks, badges, small icons. */
async function trim(l, src, D, W, H) {
  for (let round = 0; round < 3; round++) {
    const K = l.K, ch = l.chars.filter((c) => c.c.trim()); if (!K || !ch.length) return; const col = columns(K), n = col.length; if (n < 2) return;
    const cap = med(col.map((c) => c.b - c.t)), gaps = col.slice(1).map((c, i) => c.l - col[i].r), typ = med(gaps); let a = 0, z = n - 1;
    const off = (d, g) => (d > 0.4 * cap && g > 0.38 * cap) || (d > cap && g > 0.2 * cap); while (z > a && off(col[z].l - ch[ch.length - 1].x, gaps[z - 1])) z--; while (a < z && off(ch[0].x - col[a].r, gaps[a])) a++;
    let words = l.text.trim().split(/\s+/), re = false; const wide = Math.max(0.62 * cap, typ * 3.2), sign = /^[^\p{L}\p{N}"“”'‘’(&–—-]{1,2}$/u, last = words[words.length - 1], tail = /(_.?|[>›<‹⌄∨→])$/.test(last);
    if (z === n - 1) { if ((words.length > 1 && sign.test(last) && last !== '·') || tail) { let k = z; while (k > a && gaps[k - 1] < 0.16 * cap) k--; if (k > a) { z = k - 1; re = true; } } else { for (let k = z; k > a && k > n - 3; k--) if (gaps[k - 1] > wide && (words.length < 2 || last.length <= 2)) { z = k - 1; re = true; break; } } }
    if (a === 0) { if (words.length > 1 && sign.test(words[0])) { let k = 0; while (k < z && gaps[k] < 0.16 * cap) k++; if (k < z) { a = k + 1; re = true; } } else for (let k = 0; k < z && k < 3; k++) if (gaps[k] > wide && words[0].length <= 2 && words.length > 1) { a = k + 1; re = true; break; } }
    if (a === 0 && z === n - 1) return;
    const L = col[a].l, R = col[z].r, pl = a ? Math.min(0.5 * cap, (L - col[a - 1].r) * 0.5) : Math.max(0, L - l.x), pr = z < n - 1 ? Math.min(0.5 * cap, (col[z + 1].l - R) * 0.5) : Math.max(0, l.x + l.w - R);
    const b = { x: L - pl, y: l.y, w: R - L + pl + pr, h: l.h }, k2 = ink(D, W, H, b), r = await read(src, b); if (!k2 || !r.text.trim() || r.conf < l.conf - 0.15) return; Object.assign(l, b, r); l.K = k2; if (!re && round) return;
  }
}
async function lines(src, D, W, H) {
  let L = await ocr(src, W, H, [1]); for (const l of L) l.K = ink(D, W, H, l);
  // a first or last letter that the finder left outside
  for (const l of L) { const K = l.K; if (!K) continue; const cap = K.B - K.T, b = { x: Math.max(0, l.x - cap), y: l.y, h: l.h }; b.w = Math.min(W, l.x + l.w + cap) - b.x; if (L.some((o) => o !== l && o.x < b.x + b.w && o.x + o.w > b.x && o.y < b.y + b.h * 0.8 && o.y + o.h > b.y + b.h * 0.2)) continue; const k2 = ink(D, W, H, b); if (!k2 || dist(k2.fg, K.fg) > 40) continue;
    let x0 = K.L, x1 = K.R; const s = k2.blobs.filter((q) => q.b - q.t > cap * 0.4 && q.b - q.t < cap * 1.6).sort((p, q) => p.l - q.l); for (const q of s.slice().reverse()) if (q.l < x0 - 1 && q.r > x0 - cap * 0.2 && q.r < x0 + cap * 0.6) x0 = q.l; for (const q of s) if (q.r > x1 + 1 && q.l < x1 + cap * 0.2 && q.l > x1 - cap * 0.6) x1 = q.r;
    if (x0 > K.L - 1.5 && x1 < K.R + 1.5) continue; const n = { x: Math.max(0, x0 - cap * 0.3), y: Math.max(0, l.y - cap * 0.22) }; n.h = Math.min(H, l.y + l.h + cap * 0.22) - n.y; n.w = Math.min(W, x1 + cap * 0.3) - n.x; const r = await read(src, n); if (r.conf > l.conf - 0.06 && r.text.trim().length > l.text.trim().length) { Object.assign(l, n, r); l.K = ink(D, W, H, l); } }
  // pieces of one line that the finder cut up
  for (let again = true; again;) { again = false; L.sort((a, b) => a.x - b.x);
    for (let i = 0; i < L.length && !again; i++) for (let j = i + 1; j < L.length; j++) { const a = L[i], b = L[j]; if (!a.K || !b.K || a === b) continue; const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y), hm = Math.min(a.h, b.h), gap = b.K.L - a.K.R;
      if (y < hm * 0.6 || Math.max(a.h, b.h) > hm * 1.45 || gap > 0.42 * hm || gap < -0.5 * Math.min(a.w, b.w)) continue; if (dist(a.K.fg, b.K.fg) > 60) continue;
      const u = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }; u.w = Math.max(a.x + a.w, b.x + b.w) - u.x; u.h = Math.max(a.y + a.h, b.y + b.h) - u.y; const r = await read(src, u); if (r.conf < Math.min(a.conf, b.conf, 0.9) - 0.08) continue;
      Object.assign(u, r, { score: 1 }); u.K = ink(D, W, H, u); if (!u.K) continue; L = L.filter((l) => l !== a && l !== b); L.push(u); again = true; break; } }
  // separate texts that were read as one
  const out = []; for (const l of L) { if (!l.K) continue; const K = l.K, cap = K.B - K.T, s = K.blobs.slice().sort((a, b) => a.l - b.l), g = []; let r = -1; const cuts = []; for (const b of s) { if (r > 0 && b.l - r > 0) g.push([b.l - r, r, b.l]); r = Math.max(r, b.r); } const typ = med(g.map((v) => v[0])), sp = g.map((v) => v[0]).filter((v) => v > Math.max(0.15 * cap, typ * 1.8)).sort((a, b) => a - b), sm = sp.length > 2 ? sp[(sp.length - 1) >> 1] : 1e9; for (const v of g) if (v[0] > Math.max(1.5 * cap, typ * 3.2) || (v[0] > 0.8 * cap && v[0] > sm * 2.3 && l.text !== l.text.toUpperCase())) cuts.push((v[1] + v[2]) / 2);
    if (!cuts.length) { out.push(l); continue; } const xs = [l.x, ...cuts, l.x + l.w]; for (let i = 0; i < xs.length - 1; i++) { const b = { x: xs[i], y: l.y, w: xs[i + 1] - xs[i], h: l.h }; b.K = ink(D, W, H, b); if (!b.K) continue; b.x = b.K.L - cap * 0.5; b.w = b.K.R - b.K.L + cap; b.x = Math.max(xs[i], b.x); b.w = Math.min(xs[i + 1] - b.x, b.w); Object.assign(b, await read(src, b)); if (b.text.trim()) out.push(b); } }
  for (const l of out) await trim(l, src, D, W, H);
  { const area = (k) => (k.R - k.L) * (k.B - k.T), twice = out.filter((a) => a.K && out.some((b) => { if (b === a || !b.K || area(b.K) < area(a.K) || (area(b.K) === area(a.K) && out.indexOf(b) < out.indexOf(a))) return false; const w = Math.min(a.K.R, b.K.R) - Math.max(a.K.L, b.K.L), h = Math.min(a.K.B, b.K.B) - Math.max(a.K.T, b.K.T); return w > 0 && h > 0 && w * h > 0.6 * area(a.K); })); for (const l of twice) out.splice(out.indexOf(l), 1); }
  for (const l of out) { l.text = repair(l, l.K); l.cap = l.K.B - l.K.T; }
  return out.filter((l) => l.text && l.conf > 0.62 && l.cap >= 4 && !(l.text.length === 1 && (l.conf < 0.93 || /[^A-Za-z0-9+×→←>]/.test(l.text) || l.cap > 60)) && !(l.text.length < 3 && l.conf < 0.8));
}

async function pool(files) {
  const n = Math.max(1, Math.min(7, (navigator.hardwareConcurrency || 2) - 1)), wait = new Map(), busy = []; let id = 0;
  const ws = Array.from({ length: n }, (_, i) => { const w = new Worker(new URL('./fitter.mjs', import.meta.url), { type: 'module' }); busy[i] = 0; w.onmessage = (e) => { busy[i]--; wait.get(e.data.id)(e.data.out); wait.delete(e.data.id); }; return w; });
  const ask = (i, m) => new Promise((r) => { const k = ++id; busy[i]++; wait.set(k, r); ws[i].postMessage({ ...m, id: k }); });
  await Promise.all(ws.map((_, i) => ask(i, { files })));
  return { fits: (l, faces, fine, fixed) => { const { x, y, w, h, a, L, R, T, B, lcd } = l.K; return ask(busy.indexOf(Math.min(...busy)), { K: { x, y, w, h, a, L, R, T, B, lcd }, text: l.text, faces, fine, fixed }); }, end: () => ws.forEach((w) => w.terminate()) };
}

async function fonts(L, log) {
  const { faces, web, files } = await loadFonts(L.map((l) => l.text).join('') + 'abcXYZ 0123456789.,'); log(`fonts: ${faces.size} (${web.size} web)`);
  const P = await pool(files), all = [...faces].flatMap(([name, v]) => v.map((x) => ({ name, ...x }))), top = (r) => r.sort((a, b) => b.s - a.s), key = (f) => `${f.name}|${f.w}|${f.it}`;
  // a few telling lines against every font
  const letters = L.filter((l) => l.text.replace(/\W/g, '').length >= 5 && l.K.w <= 1600 && l.conf > 0.9).sort((a, b) => b.cap * Math.min(20, b.text.length) - a.cap * Math.min(20, a.text.length)), pick = []; for (const l of letters) if (pick.length < 16 && pick.filter((p) => Math.abs(p.cap - l.cap) < l.cap * 0.12 && dist(p.K.fg, l.K.fg) < 30).length < 2) pick.push(l);
  const first = all.filter((f) => !f.it && (f.w === 400 || f.w === 700 || faces.get(f.name).filter((x) => !x.it).length === 1)), keep = new Set(), tot = new Map();
  await Promise.all(pick.map(async (l) => { const by = new Map(); for (const r of await P.fits(l, first, false)) if (r.s > (by.get(r.f.name) ?? -1)) by.set(r.f.name, r.s); const t = [...by].sort((a, b) => b[1] - a[1]), wt = Math.min(30, l.cap); t.slice(0, 5).forEach(([n]) => keep.add(n)); for (const [n, s] of t) tot.set(n, (tot.get(n) || 0) + wt * (s - t[0][1])); }));
  [...tot].sort((a, b) => b[1] - a[1]).slice(0, 5).forEach(([n]) => keep.add(n)); if (!keep.size) keep.add('Inter'); log(`shortlist ${keep.size}`);
  // the fewest families that still explain the page
  const wt = (l) => Math.min(40, l.cap) * Math.min(30, l.text.length) ** 0.5, use = [], total = L.reduce((s, l) => s + wt(l), 0), cur = new Map(L.map((l) => [l, 0])), few = first.filter((f) => keep.has(f.name));
  await Promise.all(L.map(async (l) => { l.by = new Map(); for (const r of await P.fits(l, few, false)) if (r.s > (l.by.get(r.f.name) ?? -1)) l.by.set(r.f.name, r.s); }));
  for (let k = 0; k < 5; k++) { let best = null; for (const n of keep) { if (use.includes(n)) continue; let g = 0; for (const l of L) g += wt(l) * Math.max(0, (l.by.get(n) ?? 0) - cur.get(l)); if (!best || g > best.g) best = { n, g }; } if (!best || (use.length && best.g < total * 0.009)) break; use.push(best.n); for (const l of L) cur.set(l, Math.max(cur.get(l), l.by.get(best.n) ?? 0)); }
  log('families: ' + use.join(', '));
  const mine = all.filter((f) => use.includes(f.name));
  await Promise.all(L.map(async (l) => { const r = top(await P.fits(l, mine, false)), pickF = []; for (const x of r) { const n = pickF.filter((y) => y.name === x.f.name).length; if (pickF.length < 9 && n < (x.f.name === r[0].f.name ? 6 : 3)) pickF.push(x.f); } l.fits = top(await P.fits(l, pickF, true)); l.best = l.fits[0]; }));
  // lines that look alike share one style
  const ok = L.filter((l) => l.best), done = new Set(), up = (l) => l.text === l.text.toUpperCase(), near = (a, b) => Math.abs(a.best.size - b.best.size) < Math.max(0.8, a.best.size * 0.07) && up(a) === up(b) && dist(a.K.bg, b.K.bg) < 60 && dist(a.K.fg, b.K.fg) < 60;
  for (const l of ok.slice().sort((a, b) => wt(b) - wt(a))) { if (done.has(l)) continue; const grp = ok.filter((m) => !done.has(m) && near(l, m)); done.add(l);
    if (grp.length > 1) { const sc = new Map(); for (const m of grp) { const lo = m.fits[m.fits.length - 1].s - 0.01; for (const f of mine) { const r = m.fits.find((x) => key(x.f) === key(f)), k = key(f), e = sc.get(k) || { f, s: 0 }; e.s += wt(m) * (r ? r.s : lo); sc.set(k, e); } } const f = [...sc.values()].sort((a, b) => b.s - a.s)[0].f, in2 = [];
      await Promise.all(grp.map(async (m) => { const r = key(m.best.f) === key(f) ? m.best : m.fits.find((x) => key(x.f) === key(f)) || (await P.fits(m, [f], true))[0]; if (r && r.s > m.best.s - (m.text.length < 14 ? 0.04 : 0.024)) { m.best = r; in2.push(m); } }));
      const sz = in2.flatMap((m) => Array(Math.min(40, m.text.length)).fill(m.best.size)), md = med(sz), size = Math.abs(md - Math.round(md)) < 0.3 ? Math.round(md) : Math.round(md * 2) / 2;
      await Promise.all(in2.map(async (m) => { done.add(m); if (Math.abs(m.best.size - size) > size * 0.05) { done.delete(m); return; } const r = (await P.fits(m, [f], true, size))[0]; if (r && r.raw > m.best.raw - 0.02) m.best = r; }));
      const g2 = in2.filter((m) => done.has(m) && m.best.ls), lsm = med(g2.map((m) => m.best.ls)); for (const m of in2) if (done.has(m) && m !== l && Math.abs(m.best.ls - lsm) * m.text.length < 2 && g2.length > 2) m.best.ls = m.best.ls && lsm; } }
  for (const l of ok) if (Math.abs(l.best.ls) * l.text.length < 1.2) l.best.ls = 0;
  // a line that is hard to see (on a photo) follows the clear line next to it
  await Promise.all(ok.filter((m) => m.best.raw < 0.84).map(async (m) => { const c = ok.filter((q) => q !== m && q.best.raw > 0.88 && up(q) === up(m) && Math.abs(q.cap - m.cap) < m.cap * 0.14 && Math.abs(q.best.base - m.best.base) < m.best.size * 3 && Math.min(q.K.R, m.K.R) > Math.max(q.K.L, m.K.L) && dist(q.K.fg, m.K.fg) < 90).sort((a, b) => b.best.raw - a.best.raw)[0]; if (!c) return; const r = (await P.fits(m, [c.best.f], true, c.best.size))[0]; if (r && r.raw > m.best.raw - 0.2) { m.best = r; } }));
  // the line has to be as wide as in the picture
  for (const l of ok) { const b = l.best, n = [...l.text].length, k = inkOf(l.text, b.f, b.size, b.ls), off = l.K.R - l.K.L - (k.r - k.l) - (l.K.lcd ? 0.6 : 0); if (n > 2 && Math.abs(off) > Math.max(2.2, l.cap * 0.14)) b.ls += off / (n - 1); b.left = l.K.L - inkOf(l.text, b.f, b.size, b.ls).l; }
  P.end(); return { web, faces };
}

/** True text colour: the ink the picture has, divided by the ink this font needs. Optional x range in picture pixels. */
function colour(l, D, W, from = -1e9, to = 1e9) {
  const b = l.best, K = l.K, w = Math.min(2400, K.w), h = Math.min(260, K.h), r = l.r ||= compare(K, l.text, b.f, b.size, b.ls, b.left, b.base, true), num = [0, 0, 0]; let den = 0, tot = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (K.x + x < from || K.x + x >= to) continue; den += r.p[(y * w + x) * 4 + 3] / 255; if (K.a[y * K.w + x] < 0.02) continue; const i = ((y + K.y) * W + x + K.x) * 4, k = K.back(x); for (let c = 0; c < 3; c++) num[c] += D[i + c] - k[c]; tot += K.a[y * K.w + x]; }
  if (!den || !tot) return K.fg; const k = K.back(K.w >> 1), dir = num.map((v) => v / (Math.hypot(...num) || 1)), pr = []; for (let y = 0; y < h; y++) for (let x = Math.max(0, Math.floor(from - K.x)); x < Math.min(w, to - K.x); x++) if (K.a[y * K.w + x] > 0.15) { const i = ((y + K.y) * W + x + K.x) * 4, q = K.back(x); pr.push((D[i] - q[0]) * dir[0] + (D[i + 1] - q[1]) * dir[1] + (D[i + 2] - q[2]) * dir[2]); } pr.sort((a, c) => c - a); const L2 = pr[Math.floor(pr.length * 0.04)] || 1; let len = Math.hypot(...num) / den; const sw = b.size * 0.085 * (b.f.w / 400) ** 0.7; len = Math.max(L2 * 0.94, Math.min(len, L2 * (1 + 0.3 * Math.max(0, Math.min(1, 1.5 - sw))))); // never paler than the darkest pixel seen
  return dir.map((v, c) => Math.max(0, Math.min(255, k[c] + v * len)));
}

/** Words in another colour inside a line. */
function spans(l, D, W) {
  const words = l.text.split(' '); if (words.length < 2 || l.best.raw < 0.75) return null; const b = l.best, out = []; let pre = '';
  for (const w of words) { const x0 = b.left + (pre ? inkOf(pre, b.f, b.size, b.ls).adv : 0), x1 = x0 + inkOf(w, b.f, b.size, b.ls).adv; pre += w + ' '; out.push({ w, c: colour(l, D, W, x0 - 1, x1 + 1) }); }
  const parts = [{ w: [out[0]] }];
  // neighbours of one colour form a part; a part needs a few letters to count
  for (const w of out.slice(1)) { const p = parts[parts.length - 1], a = p.w.reduce((x, y) => (y.w.length > x.w.length ? y : x)); if (dist(a.c, w.c) < (w.w.length < 3 ? 90 : 48)) p.w.push(w); else parts.push({ w: [w] }); }
  const len = (p) => p.w.reduce((s, w) => s + w.w.length, 0), mean = (p) => [0, 1, 2].map((c) => p.w.reduce((s, w) => s + w.c[c] * w.w.length, 0) / len(p)); if (parts.length < 2 || parts.length > 4 || parts.some((p) => len(p) < 3)) return null;
  if (!parts.some((p, i) => i && dist(mean(p), mean(parts[i - 1])) > 55)) return null; return parts.map((p) => ({ t: p.w.map((w) => w.w).join(' '), c: mean(p) }));
}

function paragraphs(L) {
  const S = L.slice().sort((a, b) => a.best.base - b.best.base), out = [], same = (a, b) => a.best.f.name === b.best.f.name && a.best.f.w === b.best.f.w && a.best.f.it === b.best.f.it && Math.abs(a.best.size - b.best.size) <= a.best.size * 0.03 && dist(a.c, b.c) < 26 && Math.abs(a.best.ls - b.best.ls) < a.best.size * 0.03 && !a.sp && !b.sp;
  for (const l of S) { const w = l.K.R - l.K.L; let hit = null; for (const p of out) { const z = p.l[p.l.length - 1], gap = l.best.base - z.best.base, sz = l.best.size; if (gap < sz * 0.85 || gap > sz * 2.05 || !same(z, l) || (p.pitch && Math.abs(gap - p.pitch) > 1.5)) continue;
      const left = Math.abs(l.best.left - p.l[0].best.left) < Math.max(2, sz * 0.12), mid = Math.abs((l.K.L + l.K.R) - (p.l[0].K.L + p.l[0].K.R)) < 5, right = Math.abs(l.K.R - p.l[0].K.R) < 2.5; const al = p.al ? (p.al === 'left' ? left : p.al === 'center' ? mid : right) && p.al : left ? 'left' : mid ? 'center' : right ? 'right' : null; if (!al) continue;
      // a list or a menu is not a paragraph: the line above has to be full
      const prevW = z.K.R - z.K.L, widest = Math.max(...p.l.map((q) => q.K.R - q.K.L), w), first = l.text.split(' ')[0], fw = inkOf(first, l.best.f, sz, l.best.ls).adv + sz * 0.25; if (prevW + fw < widest * 0.97 || (p.l.length === 1 && gap > sz * 1.8) || (widest < sz * 5.5 && sz < 30)) continue;
      hit = { p, al, gap }; }
    if (hit) { hit.p.l.push(l); hit.p.al = hit.al; hit.p.pitch = hit.p.pitch ? (hit.p.pitch * (hit.p.l.length - 2) + hit.gap) / (hit.p.l.length - 1) : hit.gap; } else out.push({ l: [l] }); }
  return out;
}

function textNode(p) {
  const a = p.l[0], b = a.best, n = p.l.length, size = r2(med(p.l.map((l) => l.best.size))), ls = r2(med(p.l.map((l) => l.best.ls))), m = inkOf('x', b.f, size), fa = Math.round(m.fa), fd = Math.round(m.fd), pitch = n > 1 ? (p.l[n - 1].best.base - b.base) / (n - 1) : Math.max(fa + fd, Math.round(size * 1.2)), lh = Math.abs(pitch - Math.round(pitch)) < 0.13 ? Math.round(pitch) : r2(pitch);
  const wd = p.l.map((l) => inkOf(l.text, l.best.f, size, ls).adv - ls), w = Math.max(...wd), al = p.al || 'left', i = wd.indexOf(w); const x = al === 'left' ? med(p.l.map((l) => l.best.left)) : p.l[i].best.left, y = b.base - fa - (lh - fa - fd) / 2, box = Math.ceil(w + Math.max(1, ls));
  const sty = `font:${b.f.it ? 'italic ' : ''}${b.f.w} ${size}px/${lh}px '${b.f.name}',${/Mono|Code|Consol|Courier/.test(b.f.name) ? 'monospace' : 'sans-serif'};color:${hex(a.c)};${ls ? `letter-spacing:${ls}px;` : ''}${al !== 'left' ? `text-align:${al};` : ''}`;
  const body = p.l.map((l) => (l.sp ? l.sp.map((s) => (s.c ? `<span style="color:${hex(s.c)}">${esc(s.t)}</span>` : esc(s.t))).join(' ') : esc(l.text)));
  const K = { x0: Math.min(...p.l.map((l) => l.K.L)), y0: Math.min(...p.l.map((l) => l.K.T)), x1: Math.max(...p.l.map((l) => l.K.R)), y1: Math.max(...p.l.map((l) => l.K.B)) };
  return { kind: 'text', x: r2(al === 'center' ? (K.x0 + K.x1) / 2 - box / 2 : al === 'right' ? K.x1 - box : x), y: r2(y), bw: box, bh: r2(lh * n), sty, body, ...K, w: K.x1 - K.x0, h: K.y1 - K.y0, f: b.f };
}

// ---------- icons and photos ----------
async function pictures(seg, D, W, H, assets) {
  const out = []; for (const p of seg.pics) {
    const { w, h, x0, y0 } = p, bgS = (i) => [seg.S[i], seg.S[i + 1], seg.S[i + 2]], small = w * h < 400 * 400 && Math.max(w, h) <= 700, own = (j) => p.set.has(seg.seen[j]);
    if (small) { // one colour on an even background -> vector
      const mid = [], bgs = []; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const j = y * W + x; if (!own(j)) continue; const v = dist([D[j * 4], D[j * 4 + 1], D[j * 4 + 2]], bgS(j * 4)); bgs.push(bgS(j * 4)); if (v > seg.hi) mid.push([v, D[j * 4], D[j * 4 + 1], D[j * 4 + 2]]); }
      const bg = [0, 1, 2].map((c) => med(bgs.map((v) => v[c]))), even = bgs.filter((v) => dist(v, bg) < 6).length / bgs.length; mid.sort((a, b) => b[0] - a[0]); const pk = mid[Math.floor(mid.length * 0.05)]?.[0] || 0, full = mid.filter((v) => v[0] >= pk * 0.85), fg = [1, 2, 3].map((c) => med(full.map((v) => v[c])));
      if (even > 0.95 && pk > 18) {
        const a = new Float32Array(w * h), d = fg.map((v, c) => v - bg[c]), n = d.reduce((s, v) => s + v * v, 0); let off = 0, cnt = 0;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = (y + y0) * W + x + x0; if (!own(j)) continue; const q = [0, 1, 2].map((c) => D[j * 4 + c] - bg[c]), t = Math.max(0, Math.min(1, q.reduce((s, v, c) => s + v * d[c], 0) / n)); a[y * w + x] = t; if (t > 0.06) { off += dist(q, d.map((v) => v * t)); cnt++; } }
        if (off / Math.max(1, cnt) < 9 + seg.hi * 0.3) { const t = trace(a, w, h); if (t.d && t.count < 1400) { const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }); g.fill(new Path2D(t.d), 'evenodd'); const q = g.getImageData(0, 0, w, h).data; let e = 0, m = 0; for (let i = 0; i < w * h; i++) { e += (q[i * 4 + 3] / 255 - a[i]) ** 2; m += a[i] ** 2; } if (e / m < 0.09) { out.push({ ...p, kind: 'svg', d: t.d, fill: hex(fg) }); continue; } } }
      }
    }
    // photo
    const px = new Uint8ClampedArray(w * h * 4); let cover = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (own((y + y0) * W + x + x0)) cover++; cover /= w * h;
    const rect = cover > 0.9, r = [0, 0, 0, 0]; if (rect && Math.min(w, h) > 16) { const lim = Math.min(w, h) >> 1, c = (X, Y, sx, sy) => { let m = 0; for (let y = 0; y < lim; y++) { let k = 0; while (k < lim - y && seg.df[(Y + sy * y) * W + X + sx * k] <= seg.hi) k++; if (!k) break; m += k; } return m < 3 ? 0 : Math.min(lim, (-0.55 + Math.sqrt(0.3 + 0.8584 * m)) / 0.4292); }; const v = [c(x0, y0, 1, 1), c(x0 + w - 1, y0, -1, 1), c(x0 + w - 1, y0 + h - 1, -1, -1), c(x0, y0 + h - 1, 1, -1)], md = med(v), ok = v.filter((q) => Math.abs(q - md) <= Math.max(1.5, md * 0.2)).length >= 3; if (ok && md > 1 && (md <= 64 || (Math.abs(w - h) < 4 && md > w * 0.47))) r.fill(Math.round(md)); }
    // what lies on top of the photo gets filled in from the photo around it
    const holes = seg.boxes.filter((b) => b.x0 > x0 && b.y0 > y0 && b.x1 < x0 + w && b.y1 < y0 + h && !(b.ring && !b.c)), F = new Uint8ClampedArray(D.buffer.slice(0)); if (holes.length && rect) { const M = new Uint8Array(W * H); for (const b of holes) for (let y = Math.max(y0, b.y0 - 2); y < Math.min(y0 + h, b.y1 + 2); y++) M.fill(1, y * W + Math.max(x0, b.x0 - 2), y * W + Math.min(x0 + w, b.x1 + 2)); for (const b of holes) { const g = 60; inpaint(F, W, H, M, { x0: Math.max(x0, b.x0 - g), y0: Math.max(y0, b.y0 - g), x1: Math.min(x0 + w, b.x1 + g), y1: Math.min(y0 + h, b.y1 + g) }); } }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = (y + y0) * W + x + x0, i = (y * w + x) * 4; px[i] = F[j * 4]; px[i + 1] = F[j * 4 + 1]; px[i + 2] = F[j * 4 + 2]; px[i + 3] = rect || (own(j) && seg.df[j] > 2) ? 255 : 0; }
    const big = rect && w * h > 90000, name = `img${assets.length + 1}.${big ? 'jpg' : 'png'}`; assets.push({ name, b64: await png(w, h, px, big ? 'image/jpeg' : 'image/png') }); out.push({ ...p, kind: 'img', src: name, r, rect }); await rest();
  }
  return out;
}

export async function convert(url, title, step = () => {}) {
  const log = () => {}; step('Reading the text'); const blob = await (await fetch(url)).blob(), head = new Uint8Array(await blob.slice(0, 4).arrayBuffer()), im = await createImageBitmap(blob), W = im.width, H = im.height;
  const cv = new OffscreenCanvas(W, H), g = cv.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.drawImage(im, 0, 0); im.close?.(); const D = g.getImageData(0, 0, W, H).data, lossy = head[0] === 0xff || head[0] === 0x52, grain = noise(D, W, H), tol = lossy ? 3 : grain; if (W * H > 45e6 || W > 12000 || H > 16000) throw new Error('This picture is too big. Use one up to 16000 px high.'); log(`${W}x${H} tol ${tol}`);
  let L = await lines(cv, D, W, H); log(`${L.length} lines`); let used = { web: new Set() }; step('Matching the fonts');
  if (L.length) used = await fonts(L, log); L = L.filter((l) => l.best); log('fitted');
  // text that no font comes close to stays as it is drawn (logos, lettering)
  const kept = []; L = L.filter((l) => { const n = l.text.replace(/\s/g, '').length, bad = l.best.raw < (n <= 3 ? 0.78 : n <= 12 ? 0.62 : 0.5) || (n < 6 && /[^\u0000-\u024f\u2000-\u2fff]/.test(l.text)); if (bad) kept.push(l); return !bad; });
  for (const l of L) { l.c = colour(l, D, W); l.sp = spans(l, D, W); delete l.r; }
  for (const l of L.slice().sort((a, b) => b.best.size - a.best.size)) { if (l.cs) continue; for (const m of L) if (!m.cs && dist(m.c, l.c) < 20) { m.c = l.c; m.cs = 1; } }
  step('Splitting the layers');
  // take the text out of the picture
  const T = new Uint8ClampedArray(D), M = new Uint8Array(W * H); for (const l of L) { const K = l.K, R = 2; for (let y = 0; y < K.h; y++) for (let x = 0; x < K.w; x++) if (K.a[y * K.w + x] > 0.05) for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const X = K.x + x + dx, Y = K.y + y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H) M[Y * W + X] = 1; } }
  for (const l of L) { const K = l.K, x0 = Math.max(0, K.x - 3), y0 = Math.max(0, K.y - 3), x1 = Math.min(W, K.x + K.w + 3), y1 = Math.min(H, K.y + K.h + 3), e = [[], [], []]; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const j = y * W + x; if (M[j] || !((x > 0 && M[j - 1] === 1) || (x < W - 1 && M[j + 1] === 1) || (y > 0 && M[j - W] === 1) || (y < H - 1 && M[j + W] === 1))) continue; for (let c = 0; c < 3; c++) e[c].push(D[j * 4 + c]); }
    const m = e.map(med), even = e[0].length && e[0].filter((v, i) => dist([v, e[1][i], e[2][i]], m) <= 3 + (lossy ? 4 : 0)).length / e[0].length > 0.8;
    if (even) { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const j = y * W + x; if (M[j] === 1) { T[j * 4] = m[0]; T[j * 4 + 1] = m[1]; T[j * 4 + 2] = m[2]; M[j] = 2; } } } else inpaint(T, W, H, M, { x0: Math.max(0, K.x - 24), y0: Math.max(0, K.y - 24), x1: Math.min(W, K.x + K.w + 24), y1: Math.min(H, K.y + K.h + 24) }); }
  await rest(); const seg = segment(lossy ? smooth(T, W, H, 5) : T, W, H, tol, lossy ? 10 : 0); log(`${seg.boxes.length} boxes, ${seg.pics.length} pictures`);
  const assets = [], pics = await pictures(seg, T, W, H, assets); log('pictures done');
  const ps = paragraphs(L).map(textNode), boxesL = seg.boxes.map((b) => Object.assign(b, { kind: 'box', ch: [] })), root = { x0: 0, y0: 0, ch: [] };
  const z = { img: 0, box: 1, svg: 2, text: 3 }; for (const n of [...boxesL, ...pics, ...ps]) (parentOf(n, boxesL) || root).ch.push(n);
  const html = (n, px, py) => {
    const at = (x, y, w, h) => `position:absolute;left:${r2(x - px)}px;top:${r2(y - py)}px;width:${r2(w)}px;height:${r2(h)}px;`;
    if (n.kind === 'text') return `<div style="${at(n.x, n.y, n.bw, n.bh)}white-space:pre;${n.sty.replace(/"/g, "'")}">${n.body.join('<br>')}</div>`;
    if (n.kind === 'svg') return `<svg aria-label="icon" style="${at(n.x0, n.y0, n.w, n.h)}" width="${n.w}" height="${n.h}" viewBox="0 0 ${n.w} ${n.h}"><path fill="${n.fill}" fill-rule="evenodd" d="${n.d}"/></svg>`;
    if (n.kind === 'img') return `<img alt="image" src="${n.src}" style="${at(n.x0, n.y0, n.w, n.h)}${n.r[0] ? `border-radius:${n.r[0]}px;` : ''}">`;
    const bw = n.bw || 0; return `<div style="${at(n.x0, n.y0, n.w, n.h)}${css(n)}">${kids(n, n.x0 + bw, n.y0 + bw)}</div>`;
  }, kids = (n, x, y) => n.ch.sort((a, b) => z[a.kind] - z[b.kind] || (a.kind === 'text' ? a.y0 - b.y0 : b.w * b.h - a.w * a.h)).map((c) => html(c, x, y)).join('\n');
  const fam = new Map(); for (const p of ps) if (used.web.has(p.f.name)) { if (!fam.has(p.f.name)) fam.set(p.f.name, new Set()); fam.get(p.f.name).add(p.f.w + (p.f.it ? 'italic' : '')); }
  const link = fam.size ? `<link rel="stylesheet" href="${esc(googleCss([...fam].map(([name, w]) => ({ name, w: [...w] }))))}">` : '';
  const page = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>${link}<style>*{box-sizing:border-box;margin:0}body{position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${hex(seg.bg)}}img,svg{display:block}</style></head><body>${kids(root, 0, 0)}</body></html>`;
  log('done'); return { page, assets, W, H, stats: { texts: ps.length, boxes: boxesL.length, icons: pics.filter((p) => p.kind === 'svg').length, images: pics.filter((p) => p.kind === 'img').length, fonts: [...new Set(ps.map((p) => p.f.name))], left: kept.map((l) => l.text) } };
}
/** Share of pixels that look the same in both pictures. */
export async function same(a, b, quick) {
  const get = async (u) => { const i = await createImageBitmap(await (await fetch(u)).blob()), c = new OffscreenCanvas(i.width, i.height), g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height); }, [p, q] = await Promise.all([get(a), get(b)]), w = Math.min(p.width, q.width), h = Math.min(p.height, q.height), out = new Uint8ClampedArray(w * h * 4); let bad = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * p.width + x) * 4, j = (y * q.width + x) * 4, d = dist(p.data.subarray(i, i + 3), q.data.subarray(j, j + 3)), o = (y * w + x) * 4; if (d > 24) bad++; out[o] = 255; out[o + 1] = out[o + 2] = 255 - Math.min(255, d * 2); out[o + 3] = 255; }
  return { pct: +(100 - 100 * bad / (w * h)).toFixed(2), diff: quick ? null : await png(w, h, out) };
}
