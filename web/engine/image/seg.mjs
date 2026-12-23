// Splits a picture without its text into boxes, lines, icons and photos.
const hex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const dist = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const med = (a) => { const s = Array.from(a).sort((x, y) => x - y); return s[s.length >> 1] ?? 0; };
export { hex, dist };

/** Fills masked pixels smoothly from around them (pull-push pyramid). */
export function inpaint(D, W, H, mask, region) {
  const { x0, y0, x1, y1 } = region; let w = x1 - x0, h = y1 - y0; if (w < 1 || h < 1) return;
  const levels = []; let c = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = (y + y0) * W + x + x0, i = (y * w + x) * 4; if (!mask[s]) { c[i] = D[s * 4]; c[i + 1] = D[s * 4 + 1]; c[i + 2] = D[s * 4 + 2]; c[i + 3] = 1; } }
  levels.push({ c, w, h });
  while (w > 1 || h > 1) { const p = levels[levels.length - 1], nw = Math.max(1, (p.w + 1) >> 1), nh = Math.max(1, (p.h + 1) >> 1), n = new Float32Array(nw * nh * 4);
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const i = (y * p.w + x) * 4, j = ((y >> 1) * nw + (x >> 1)) * 4, a = p.c[i + 3]; n[j] += p.c[i] * a; n[j + 1] += p.c[i + 1] * a; n[j + 2] += p.c[i + 2] * a; n[j + 3] += a; }
    for (let j = 0; j < n.length; j += 4) if (n[j + 3] > 0) { const a = n[j + 3]; n[j] /= a; n[j + 1] /= a; n[j + 2] /= a; n[j + 3] = Math.min(1, a); }
    levels.push({ c: n, w: nw, h: nh }); w = nw; h = nh; }
  for (let k = levels.length - 2; k >= 0; k--) { const p = levels[k], q = levels[k + 1]; for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const i = (y * p.w + x) * 4, a = p.c[i + 3]; if (a >= 1) continue;
    const fx = Math.max(0, Math.min(q.w - 1, (x + 0.5) / 2 - 0.5)), fy = Math.max(0, Math.min(q.h - 1, (y + 0.5) / 2 - 0.5)), X = Math.floor(fx), Y = Math.floor(fy), X2 = Math.min(q.w - 1, X + 1), Y2 = Math.min(q.h - 1, Y + 1), u = fx - X, v = fy - Y;
    for (let t = 0; t < 3; t++) { const b = (q.c[(Y * q.w + X) * 4 + t] * (1 - u) + q.c[(Y * q.w + X2) * 4 + t] * u) * (1 - v) + (q.c[(Y2 * q.w + X) * 4 + t] * (1 - u) + q.c[(Y2 * q.w + X2) * 4 + t] * u) * v; p.c[i + t] = p.c[i + t] * a + b * (1 - a); } p.c[i + 3] = 1; } }
  c = levels[0].c; w = x1 - x0; h = y1 - y0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = (y + y0) * W + x + x0, i = (y * w + x) * 4; if (mask[s]) for (let t = 0; t < 3; t++) D[s * 4 + t] = Math.round(c[i + t]); }
}

/** How grainy the picture is: 2 for clean screenshots, up to 9 for strong JPEG. */
export function noise(D, W, H) {
  const hist = new Uint32Array(16); let n = 0; for (let y = 1; y < H - 1; y += 3) for (let x = 1; x < W - 1; x += 3) { const i = (y * W + x) * 4, d = Math.max(Math.abs(D[i] - D[i + 4]), Math.abs(D[i + 1] - D[i + 5]), Math.abs(D[i + 2] - D[i + 6])); if (d < 12) { hist[d]++; n++; } }
  return hist[0] / n > 0.45 ? 2 : hist[0] / n > 0.25 ? 4 : 6;
}

/** Evens out JPEG grain without touching edges. */
export function smooth(D, W, H, lim, rounds = 2) {
  let A = D; for (let k = 0; k < rounds; k++) { const B = new Uint8ClampedArray(A); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, r = A[i], g = A[i + 1], b = A[i + 2]; let R = 0, G = 0, L = 0, n = 0; for (let dy = -2; dy <= 2; dy++) { const Y = y + dy; if (Y < 0 || Y >= H) continue; for (let dx = -2; dx <= 2; dx++) { const X = x + dx; if (X < 0 || X >= W) continue; const j = (Y * W + X) * 4, a = A[j] - r, c = A[j + 1] - g, e = A[j + 2] - b; if (a <= lim && a >= -lim && c <= lim && c >= -lim && e <= lim && e >= -lim) { R += A[j]; G += A[j + 1]; L += A[j + 2]; n++; } } } B[i] = R / n; B[i + 1] = G / n; B[i + 2] = L / n; } A = B; } return A;
}

/** Areas of even colour, with their outline measured row by row and column by column. */
function areas(D, W, H, tol, minArea) {
  const N = W * H, lab = new Int32Array(N), st = new Int32Array(N), list = []; let id = 0;
  for (let s = 0; s < N; s++) {
    if (lab[s]) continue; id++; let top = 0, n = 0, x0 = W, x1 = 0, y0 = H, y1 = 0; st[top++] = s; lab[s] = id;
    while (top) { const i = st[--top], x = i % W, y = (i - x) / W, r = D[i * 4], g = D[i * 4 + 1], b = D[i * 4 + 2]; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const go = (j) => { if (lab[j]) return; const a = D[j * 4] - r, c = D[j * 4 + 1] - g, e = D[j * 4 + 2] - b; if (a <= tol && a >= -tol && c <= tol && c >= -tol && e <= tol && e >= -tol) { lab[j] = id; st[top++] = j; } };
      if (x > 0) go(i - 1); if (x < W - 1) go(i + 1); if (y > 0) go(i - W); if (y < H - 1) go(i + W); }
    if (n >= minArea) list.push({ id, n, x0, y0, x1: x1 + 1, y1: y1 + 1 });
  }
  for (const a of list) {
    const w = a.x1 - a.x0, h = a.y1 - a.y0, L = new Int32Array(h).fill(W), R = new Int32Array(h).fill(-1), T = new Int32Array(w).fill(H), B = new Int32Array(w).fill(-1), step = Math.max(1, Math.floor(Math.sqrt(a.n / 6000))), smp = []; let k = 0;
    for (let y = 0; y < h; y++) { const row = (y + a.y0) * W + a.x0; for (let x = 0; x < w; x++) if (lab[row + x] === a.id) { if (x < L[y]) L[y] = x; if (x > R[y]) R[y] = x; if (y < T[x]) T[x] = y; if (y > B[x]) B[x] = y; if (k++ % (step * step) === 0) { const i = (row + x) * 4; smp.push([x, y, D[i], D[i + 1], D[i + 2]]); } } }
    Object.assign(a, { w, h, L, R, T, B, smp });
  }
  return { lab, list };
}

/** Plain colour, gradient, or null when the area is a photo. */
function paint(a, tol) {
  const s = a.smp, n = s.length, cnt = new Map(); for (const p of s) { const k = (p[2] >> 1 << 16) | (p[3] >> 1 << 8) | p[4] >> 1; cnt.set(k, (cnt.get(k) || 0) + 1); }
  const top = [...cnt].sort((x, y) => y[1] - x[1])[0][0], m = [((top >> 16) & 255) * 2, ((top >> 8) & 255) * 2, (top & 255) * 2], near = s.filter((p) => dist(p.slice(2), m) <= (tol > 2 ? tol : 2) + 1), c = [2, 3, 4].map((t) => med(near.map((p) => p[t])));
  if (near.length / n > 0.82) return { c, share: near.length / n };
  // gradient along a straight direction
  let sx = 0, sy = 0; for (const p of s) { sx += p[0]; sy += p[1]; } sx /= n; sy /= n; let xx = 0, xy = 0, yy = 0; const gx = [0, 0, 0], gy = [0, 0, 0], mc = [2, 3, 4].map((t) => s.reduce((u, p) => u + p[t], 0) / n);
  for (const p of s) { const x = p[0] - sx, y = p[1] - sy; xx += x * x; xy += x * y; yy += y * y; for (let t = 0; t < 3; t++) { gx[t] += x * (p[t + 2] - mc[t]); gy[t] += y * (p[t + 2] - mc[t]); } }
  const det = xx * yy - xy * xy; let best = null, dirs = [[0, 1], [1, 0]];
  if (det > 0) { let dx = 0, dy = 0, top2 = 0; for (let t = 0; t < 3; t++) { const u = (gx[t] * yy - gy[t] * xy) / det, v = (gy[t] * xx - gx[t] * xy) / det, l = Math.hypot(u, v); if (l > top2) { top2 = l; dx = u / l; dy = v / l; } } if (top2) dirs.push([dx, dy]); }
  for (const [dx, dy] of dirs) {
    const ang = Math.atan2(dx, -dy), half = (Math.abs(a.w * Math.sin(ang)) + Math.abs(a.h * Math.cos(ang))) / 2, K = 24, bins = Array.from({ length: K + 1 }, () => [0, 0, 0, 0]), pos = (p) => Math.max(0, Math.min(1, ((p[0] + 0.5 - a.w / 2) * dx + (p[1] + 0.5 - a.h / 2) * dy) / (2 * half) + 0.5));
    for (const p of s) { const b = bins[Math.round(pos(p) * K)]; b[0]++; for (let t = 0; t < 3; t++) b[t + 1] += p[t + 2]; }
    const st = bins.map((b, i) => (b[0] ? { o: i / K, c: [b[1] / b[0], b[2] / b[0], b[3] / b[0]] } : null)).filter(Boolean); if (st.length < 3) continue;
    const val = (o) => { let i = 0; while (i < st.length - 2 && st[i + 1].o < o) i++; const A = st[i], B = st[i + 1], u = Math.max(0, Math.min(1, (o - A.o) / (B.o - A.o))); return A.c.map((v, t) => v + (B.c[t] - v) * u); };
    let err = 0; for (const p of s) err += dist(p.slice(2), val(pos(p))) ** 2; err = Math.sqrt(err / n);
    if (!best || err < best.err - 0.3) best = { err, st, deg: ang * 180 / Math.PI };
  }
  if (!best || best.err > (tol > 2 ? tol * 0.6 : 1.1)) return null;
  const keep = [best.st[0]]; (function cut(i, j) { const A = best.st[i], B = best.st[j]; let w = 0, at = -1; for (let k = i + 1; k < j; k++) { const u = (best.st[k].o - A.o) / (B.o - A.o), d = dist(best.st[k].c, A.c.map((v, t) => v + (B.c[t] - v) * u)); if (d > w) { w = d; at = k; } } if (w > 2) { cut(i, at); keep.push(best.st[at]); cut(at, j); } })(0, best.st.length - 1); keep.push(best.st[best.st.length - 1]);
  return { c: mc, share: 1, grad: `linear-gradient(${+best.deg.toFixed(1)}deg,${keep.map((k) => hex(k.c) + ' ' + +(k.o * 100).toFixed(1) + '%').join(',')})` };
}

/** Is the outline a (rounded) rectangle? -> { r:[4], fit } */
function rounded(a) {
  const { w, h, L, R, T, B } = a, half = Math.min(w, h) / 2, miss = [0, 0, 0, 0], hh = Math.floor(h / 2);
  const lim = Math.floor(half); let l = 0, r = 0;
  for (let y = 0; y < Math.min(hh, lim); y++) { const b = h - 1 - y; miss[0] += Math.min(lim, L[y]); miss[1] += Math.min(lim, w - 1 - R[y]); miss[2] += Math.min(lim, w - 1 - R[b]); miss[3] += Math.min(lim, L[b]); }
  let rad = miss.map((m) => { if (m < 1) return 0; const k = 0.55; return Math.min(half, (-k + Math.sqrt(k * k + 4 * 0.2146 * m)) / (2 * 0.2146)); });
  const near = med(rad); if (rad.filter((v) => Math.abs(v - near) <= Math.max(1.2, near * 0.12)).length >= 3) rad = rad.map(() => near); // one odd corner is something lying on top
  rad = rad.map((v) => (v > half - 1.2 ? half : Math.round(v * 2) / 2)); if (rad.every((v) => v === half) && Math.abs(w - h) < 2) rad = rad.map(() => half);
  const ins = (d, v) => (d < v ? v - Math.sqrt(Math.max(0, v * v - (v - d - 0.5) ** 2)) : 0); let ok = 0, n = 0, tol = 1.35;
  for (let y = 0; y < h; y++) { const b = h - 1 - y; ok += Math.abs(L[y] - Math.max(ins(y, rad[0]), ins(b, rad[3]))) <= tol; ok += Math.abs(w - 1 - R[y] - Math.max(ins(y, rad[1]), ins(b, rad[2]))) <= tol; n += 2; }
  for (let x = 0; x < w; x++) { const b = w - 1 - x; ok += Math.abs(T[x] - Math.max(ins(x, rad[0]), ins(b, rad[1]))) <= tol; ok += Math.abs(h - 1 - B[x] - Math.max(ins(x, rad[3]), ins(b, rad[2]))) <= tol; n += 2; }
  return { r: rad, fit: ok / n };
}

/** Same colour as a frame with nothing in the middle? -> line thickness or 0 */
function frame(a, lab, W) {
  const { w, h, x0, y0, id } = a; if (w < 12 || h < 10 || a.n > w * h * 0.6) return 0;
  const run = (x, y, dx, dy) => { let n = 0; while (n < 14 && lab[(y0 + y) * W + x0 + x] === id) { x += dx; y += dy; n++; if (x < 0 || y < 0 || x >= w || y >= h) break; } return n; }, S = [[], [], [], []];
  for (let i = 1; i < 12; i++) { const y = Math.round(h * (0.2 + 0.6 * i / 12)), x = Math.round(w * (0.2 + 0.6 * i / 12)); S[0].push(run(0, y, 1, 0)); S[1].push(run(w - 1, y, -1, 0)); S[2].push(run(x, 0, 0, 1)); S[3].push(run(x, h - 1, 0, -1)); }
  const t = S.map(med); return Math.min(...t) >= 1 && Math.max(...t) <= 8 && Math.max(...t) - Math.min(...t) <= 1 && a.n < 2 * (w + h) * Math.max(...t) * 1.25 ? med(t) : 0;
}

export function css(b) { return (b.grad ? `background:${b.grad};` : b.c ? `background:${hex(b.c)};` : '') + (b.bw ? `border:${b.bw}px solid ${hex(b.bc)};` : '') + (b.r.some(Boolean) ? `border-radius:${b.r.every((v) => v === b.r[0]) ? b.r[0] + 'px' : b.r.map((v) => v + 'px').join(' ')};` : '') + (b.shadow ? `box-shadow:0 ${b.shadow.y}px ${b.shadow.blur}px rgba(${b.shadow.c.join(',')},${b.shadow.a});` : ''); }
function drawBox(g, b) {
  const x = b.x0, y = b.y0, w = b.w, h = b.h, path = (i) => { g.beginPath(); g.roundRect(x + i, y + i, w - 2 * i, h - 2 * i, b.r.map((v) => Math.max(0, v - i))); };
  if (b.shadow) { g.save(); g.beginPath(); g.rect(x - 200, y - 200, w + 400, h + 400); g.roundRect(x, y, w, h, b.r); g.clip('evenodd'); g.shadowColor = `rgba(${b.shadow.c.join(',')},${b.shadow.a})`; g.shadowBlur = b.shadow.blur; g.shadowOffsetY = b.shadow.y; g.fillStyle = '#000'; path(0); g.fill(); g.restore(); }
  if (b.bw) { path(0); g.roundRect(x + b.bw, y + b.bw, w - 2 * b.bw, h - 2 * b.bw, b.r.map((v) => Math.max(0, v - b.bw))); g.fillStyle = hex(b.bc); g.fill('evenodd'); }
  if (b.grad) { const m = /\(([-\d.]+)deg,(.+)\)$/.exec(b.grad), an = m[1] * Math.PI / 180, L = (Math.abs(w * Math.sin(an)) + Math.abs(h * Math.cos(an))) / 2, cx = x + w / 2, cy = y + h / 2, G = g.createLinearGradient(cx - Math.sin(an) * L, cy + Math.cos(an) * L, cx + Math.sin(an) * L, cy - Math.cos(an) * L); for (const s of m[2].split(',')) { const [c, o] = s.split(' '); G.addColorStop(Math.max(0, Math.min(1, parseFloat(o) / 100)), c); } g.fillStyle = G; path(b.bw || 0); g.fill(); } else if (b.c) { g.fillStyle = hex(b.c); path(b.bw || 0); g.fill(); }
}

/** Soft shadow under a box, when the colours around it fall off evenly. */
function shadowOf(b, D, W, H, bg, others) {
  const side = (dx, dy) => { const out = []; for (let d = 1; d <= 70; d++) { const v = []; for (let k = 0.3; k <= 0.701; k += 0.05) { const x = Math.round(dx ? (dx > 0 ? b.x1 - 1 + d : b.x0 - d) : b.x0 + b.w * k), y = Math.round(dy ? (dy > 0 ? b.y1 - 1 + d : b.y0 - d) : b.y0 + b.h * k); if (x < 0 || y < 0 || x >= W || y >= H) return out; if (others.some((o) => o !== b && !(o.x0 <= b.x0 && o.y0 <= b.y0 && o.x1 >= b.x1 && o.y1 >= b.y1) && x >= o.x0 - 1 && x <= o.x1 && y >= o.y0 - 1 && y <= o.y1)) return out; const i = (y * W + x) * 4; v.push(bg.reduce((s, c, t) => s + c - D[i + t], 0) / 3); } out.push(med(v)); } return out; };
  const S = { t: side(0, -1), b: side(0, 1), l: side(-1, 0), r: side(1, 0) }, peak = Math.max(S.b[0] || 0, S.l[0] || 0, S.r[0] || 0); if (peak < 2.5 || S.b.length < 6) return null;
  const base = bg.reduce((s, c) => s + c, 0) / 3; if (base < 30) return null;
  if (S.l.length > 2 && S.r.length > 2 && Math.abs(S.l[0] - S.r[0]) > Math.max(3, 0.4 * Math.max(S.l[0], S.r[0]))) return null;
  if (S.b.length > 30 && S.b[29] > Math.max(3, 0.5 * S.b[0])) return null;
  { const v = [[], [], []], y = Math.min(H - 1, b.y1 + 1); for (let k = 0.3; k < 0.71; k += 0.05) { const i = (y * W + Math.round(b.x0 + b.w * k)) * 4; for (let t = 0; t < 3; t++) v[t].push(bg[t] - D[i + t]); } const d = v.map(med), m = (d[0] + d[1] + d[2]) / 3; if (d.some((q, t) => Math.abs(q - m * bg[t] / base) > Math.max(4, 0.6 * m))) return null; }
  for (const k of ['b', 'l', 'r']) for (let i = 2; i < S[k].length; i++) if (S[k][i] > S[k][i - 2] + 1.5) { S[k].length = i; break; }
  const phi = (z) => { const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2), e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2); return z >= 0 ? (1 + e) / 2 : (1 - e) / 2; };
  let best = null; for (const blur of [2, 3, 4, 6, 8, 10, 12, 16, 20, 24, 28, 32, 40, 48, 60, 80]) for (let y = 0; y <= Math.min(40, blur); y += blur > 16 ? 2 : 1) {
    const sg = blur / 2, pr = { t: -y, b: y, l: 0, r: 0 }; let ab = 0, aa = 0, n = 0; const pts = [];
    for (const k in S) S[k].forEach((v, i) => { if (i > (k === 't' ? 8 : 26)) return; const m = (1 - phi((i + 0.5 - pr[k]) / sg)) * (k === 'l' || k === 'r' ? phi((b.h / 2 + y) / sg) - phi((-b.h / 2 + y) / sg) : 1); ab += m * v; aa += m * m; pts.push([m, v]); n++; });
    const A = ab / aa, e = Math.sqrt(pts.reduce((s, [m, v]) => s + (v - A * m) ** 2, 0) / n); if (!best || e < best.e - 0.02) best = { e, blur, y, A };
  }
  if (!best || best.e > Math.max(1.1, peak * 0.2) || best.A < 3) return null; const al = best.A / base; return al > 0.7 ? null : { y: best.y, blur: best.blur, a: +al.toFixed(3), c: [0, 0, 0] };
}

/** Everything that is not text. D = RGBA without text. */
export function boxes(D, W, H, tol) {
  const { lab, list } = areas(D, W, H, tol, 10), out = [], at = (x, y) => { const i = (Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))) * 4; return [D[i], D[i + 1], D[i + 2]]; };
  for (const a of list) {
    const line = Math.min(a.w, a.h) <= 4; if (line ? Math.max(a.w, a.h) < 14 || a.n < a.w * a.h * 0.9 : a.w < 8 || a.h < 8) continue;
    const whole = a.w * a.h > W * H * 0.6 || (a.w === W && a.n > W * a.h * 0.4), f = rounded(a), bw = line ? 0 : frame(a, lab, W); if (f.fit < (whole ? 0.6 : bw ? 0.86 : 0.88)) continue;
    const p = paint(a, tol); if (!p) continue;
    const dens = a.n / (a.w * a.h); if (!bw && !whole && dens < 0.25) continue;
    // a photo can hold even patches: only keep areas with a clear edge all around
    let sharp = 0, n = 0; const own = (x, y) => (p.grad ? at(Math.max(a.x0 + 1, Math.min(a.x1 - 2, x)), Math.max(a.y0 + 1, Math.min(a.y1 - 2, y))) : p.c);
    for (let i = 1; i < 24; i++) { const y = a.y0 + Math.round(a.h * (0.1 + 0.8 * i / 24)), x = a.x0 + Math.round(a.w * (0.1 + 0.8 * i / 24)); for (const [X, Y, e] of [[a.x0 - 2, y, a.x0 < 2], [a.x1 + 1, y, a.x1 > W - 2], [x, a.y0 - 2, a.y0 < 2], [x, a.y1 + 1, a.y1 > H - 2]]) { n++; if (e || dist(at(X, Y), own(X, Y)) >= Math.max(2, tol)) sharp++; } }
    if (sharp / n < 0.8) continue;
    out.push({ ...p, id: a.id, x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1, w: a.w, h: a.h, r: line && Math.min(a.w, a.h) < 4 ? [0, 0, 0, 0] : f.r, n: a.n, ring: bw, fit: f.fit, whole, line });
  }
  // grids: lines that cross are one shape, so take them apart
  for (const a of list) { if (a.n > a.w * a.h * 0.2 || Math.max(a.w, a.h) < 40 || out.some((b) => b.id === a.id)) continue; const runs = [];
    for (const flip of [false, true]) { const n = flip ? a.w : a.h, m = flip ? a.h : a.w; let open = []; for (let v = 0; v <= n; v++) { const now = []; if (v < n) for (let u = 0, s = -1; u <= m; u++) { const on = u < m && lab[flip ? (a.y0 + u) * W + a.x0 + v : (a.y0 + v) * W + a.x0 + u] === a.id; if (on && s < 0) s = u; if (!on && s >= 0) { if (u - s >= 30) now.push([s, u]); s = -1; } }
        for (const o of open) { const k = now.findIndex((r) => r && Math.abs(r[0] - o.s) <= 4 && Math.abs(r[1] - o.e) <= 4); if (k >= 0) { now.splice(k, 1); o.t++; now.push(null); o.keep = true; } else o.keep = false; } for (const o of open) if (!o.keep && o.t <= 4) runs.push({ flip, ...o }); open = open.filter((o) => o.keep); for (const r of now) if (r) open.push({ s: r[0], e: r[1], v, t: 1 }); } }
    const p = runs.length && runs.length < 60 && paint({ ...a, smp: a.smp }, tol); if (p && !p.grad) for (const r of runs) { const x0 = a.x0 + (r.flip ? r.v : r.s), y0 = a.y0 + (r.flip ? r.s : r.v), w = r.flip ? r.t : r.e - r.s, h = r.flip ? r.e - r.s : r.t; out.push({ ...p, id: -a.id, x0, y0, x1: x0 + w, y1: y0 + h, w, h, r: [0, 0, 0, 0], n: w * h, ring: 0, fit: 1, line: true }); } }
  // frames become the border of what they surround
  for (const f of out.filter((b) => b.ring)) {
    const t = f.ring, inner = out.find((b) => b !== f && !b.gone && !b.ring && Math.abs(b.x0 - f.x0 - t) <= 1.5 && Math.abs(b.y0 - f.y0 - t) <= 1.5 && Math.abs(f.x1 - t - b.x1) <= 1.5 && Math.abs(f.y1 - t - b.y1) <= 1.5);
    f.bw = t; f.bc = f.c; f.c = null; f.grad = null; if (inner) { f.c = inner.c; f.grad = inner.grad; f.n += inner.n; inner.gone = true; }
  }
  // exact corner radius from how much of the corner is covered
  for (const b of out) { if (b.gone || b.line || !b.r.some(Boolean) || Math.min(b.w, b.h) < 8) continue; const half = Math.min(b.w, b.h) / 2, r0 = med(b.r), lim = Math.floor(Math.min(half, r0 + 7)), v = [];
    for (const [X, Y, sx, sy] of [[b.x0, b.y0, 1, 1], [b.x1 - 1, b.y0, -1, 1], [b.x1 - 1, b.y1 - 1, -1, -1], [b.x0, b.y1 - 1, 1, -1]]) { const own = b.bw ? b.bc : b.c && !b.grad ? b.c : at(X + sx * Math.round(half), Y), o = at(X, Y); if (dist(o, own) < 6) { v.push(0); continue; } let m = 0; for (let y = 0; y < lim; y++) { let x = 0; for (; x < lim; x++) { const d = dist(at(X + sx * x, Y + sy * y), own); if (d <= tol + 2) break; m += Math.min(1, d / dist(o, own)); } if (!x) break; } v.push(Math.sqrt(m / 0.2146)); }
    const md = med(v), all = v.filter((q) => Math.abs(q - md) <= Math.max(1.2, md * 0.14)).length >= 3, fix = (q) => (q > half - 0.8 ? half : Math.abs(q - Math.round(q)) < 0.35 ? Math.round(q) : +q.toFixed(1)); b.r = all ? b.r.map(() => fix(md)) : v.map(fix); }
  // remove patches found inside photos: many small "boxes" that touch no even background
  const res = out.filter((b) => !b.gone).sort((a, b) => b.w * b.h - a.w * a.h);
  return { res, lab };
}

const inside = (a, b, s = 1.5) => a.x0 >= b.x0 - s && a.y0 >= b.y0 - s && a.x1 <= b.x1 + s && a.y1 <= b.y1 + s;
export const parentOf = (n, list) => { let p = null; for (const b of list) if (b !== n && !b.line && inside(n, b) && (b.w * b.h > n.w * n.h) && (!p || b.w * b.h < p.w * p.h)) p = b; return p; };

/** Full split. -> { boxes, pics, bg } */
export function segment(D, W, H, tol, hi0) {
  const { res } = boxes(D, W, H, tol); let list = res;
  const edge = new Map(); for (let x = 0; x < W; x += 3) for (const y of [0, H - 1]) { const i = (y * W + x) * 4, k = D[i] << 16 | D[i + 1] << 8 | D[i + 2]; edge.set(k, (edge.get(k) || 0) + 1); } for (let y = 0; y < H; y += 3) for (const x of [0, W - 1]) { const i = (y * W + x) * 4, k = D[i] << 16 | D[i + 1] << 8 | D[i + 2]; edge.set(k, (edge.get(k) || 0) + 1); }
  const k = [...edge].sort((a, b) => b[1] - a[1])[0][0]; let bg = [k >> 16, k >> 8 & 255, k & 255]; const full = list.find((b) => b.w >= W - 2 && b.h >= H - 2 && !b.ring); if (full && !full.grad) { bg = full.c; list = list.filter((b) => b !== full); }
  const cv = new OffscreenCanvas(W, H), g = cv.getContext('2d', { willReadFrequently: true }), under = (b) => { const p = parentOf(b, list); return p ? (p.grad ? null : p.c) : bg; };
  for (const b of list) { if (b.line || b.w < 24 || b.h < 18) continue; const u = under(b); if (u) b.shadow = shadowOf(b, D, W, H, u, list); }
  for (const b of list) if (!b.shadow && !b.line && b.w >= 24 && b.h >= 18 && b.c) { const o = list.find((q) => q.shadow && q.c && dist(q.c, b.c) < 4 && Math.abs(q.r[0] - b.r[0]) <= 1.5 && under(q) && under(b) && dist(under(q), under(b)) < 4), u = under(b); if (!o) continue; const y = Math.min(H - 1, b.y1 + 1), v = [0.35, 0.5, 0.65].map((k) => { const i = (y * W + Math.round(b.x0 + b.w * k)) * 4; return u.reduce((s, c, t) => s + c - D[i + t], 0) / 3; }); if (med(v) > 2) b.shadow = o.shadow; }
  const render = (l) => { g.fillStyle = hex(bg); g.fillRect(0, 0, W, H); for (const b of l) drawBox(g, b); return g.getImageData(0, 0, W, H).data; };
  let S = render(list);
  // a box has to make the picture better, or it was a guess
  const bad = new Set(); for (const b of list) { if (b.w * b.h > W * H * 0.5) continue; let e = 0, n = 0; const st = Math.max(1, Math.floor(Math.sqrt(b.w * b.h / 4000))); for (let y = b.y0; y < b.y1; y += st) for (let x = b.x0; x < b.x1; x += st) { if (b.ring && !b.c && !b.grad && x > b.x0 + b.bw && x < b.x1 - b.bw - 1 && y > b.y0 + b.bw && y < b.y1 - b.bw - 1) continue; const i = (y * W + x) * 4; n++; if (Math.max(Math.abs(S[i] - D[i]), Math.abs(S[i + 1] - D[i + 1]), Math.abs(S[i + 2] - D[i + 2])) > 14) e++; } if (e / n > 0.7) bad.add(b); }
  if (bad.size) { list = list.filter((b) => !bad.has(b)); S = render(list); }

  const hi = hi0 || 8 + tol * 2, differs = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return false; const i = (y * W + x) * 4; return Math.max(Math.abs(S[i] - D[i]), Math.abs(S[i + 1] - D[i + 1]), Math.abs(S[i + 2] - D[i + 2])) > hi; };
  // even patches inside a photo are part of the photo, unless they look like a button or a card
  { const drop = new Set(); for (const b of list) { if (b.w >= 44 && b.h >= 22 && b.fit > 0.95 && b.share > 0.9 && !b.grad) continue; if (b.w * b.h > W * H * 0.2) continue; let n = 0, e = 0; for (let k = 0.05; k < 1; k += 0.1) { const x = Math.round(b.x0 + b.w * k), y = Math.round(b.y0 + b.h * k); for (const [X, Y] of [[x, b.y0 - 4], [x, b.y1 + 3], [b.x0 - 4, y], [b.x1 + 3, y]]) { n++; e += differs(X, Y); } } if (e / n > (b.line ? 0.25 : 0.45)) drop.add(b); } if (drop.size) { list = list.filter((b) => !drop.has(b)); S = render(list); } }

  // ---- what is left: icons and photos ----
  const N = W * H, df = new Uint8Array(N), near = new Uint8Array(N); for (let i = 0; i < N; i++) { const j = i * 4; df[i] = Math.min(255, Math.max(Math.abs(S[j] - D[j]), Math.abs(S[j + 1] - D[j + 1]), Math.abs(S[j + 2] - D[j + 2]))); }
  const R = 4; { const tmp = new Uint8Array(N); for (let y = 0; y < H; y++) { let c = -99; for (let x = 0; x < W; x++) { if (df[y * W + x] > hi) c = x; if (x - c <= R) tmp[y * W + x] = 1; } c = 1e9; for (let x = W - 1; x >= 0; x--) { if (df[y * W + x] > hi) c = x; if (c - x <= R) tmp[y * W + x] = 1; } } for (let x = 0; x < W; x++) { let c = -99; for (let y = 0; y < H; y++) { if (tmp[y * W + x]) c = y; if (y - c <= R) near[y * W + x] = 1; } c = 1e9; for (let y = H - 1; y >= 0; y--) { if (tmp[y * W + x]) c = y; if (c - y <= R) near[y * W + x] = 1; } } }
  const seen = new Int32Array(N), st = new Int32Array(N); let pics = [], id = 0;
  for (let s = 0; s < N; s++) { if (!near[s] || seen[s]) continue; id++; let top = 0, n = 0, pk = 0, x0 = W, x1 = -1, y0 = H, y1 = -1; st[top++] = s; seen[s] = id;
    while (top) { const i = st[--top], x = i % W, y = (i - x) / W; if (df[i] > hi) { n++; if (df[i] > pk) pk = df[i]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x > 0 && near[i - 1] && !seen[i - 1]) { seen[i - 1] = id; st[top++] = i - 1; } if (x < W - 1 && near[i + 1] && !seen[i + 1]) { seen[i + 1] = id; st[top++] = i + 1; } if (y > 0 && near[i - W] && !seen[i - W]) { seen[i - W] = id; st[top++] = i - W; } if (y < H - 1 && near[i + W] && !seen[i + W]) { seen[i + W] = id; st[top++] = i + W; } }
    if (n < 4 || (n < 10 && pk < 26)) continue; pics.push({ ids: [id], n, pk, x0, y0, x1: x1 + 1, y1: y1 + 1 }); }
  // slivers left at rounded corners are not layers
  { const edgy = list.filter((b) => b.r.some(Boolean)); pics = pics.filter((p) => { const w = p.x1 - p.x0, h = p.y1 - p.y0, m = Math.max(w, h); if (hi0 && p.pk < 22 && p.n < 500) return false; return !edgy.some((b) => { const r = Math.max(...b.r) + 4; return m <= r && p.n < w * h * 0.75 && (Math.abs(p.x0 - b.x0) <= 3 || Math.abs(p.x1 - b.x1) <= 3) && (Math.abs(p.y0 - b.y0) <= 3 || Math.abs(p.y1 - b.y1) <= 3) && m < Math.min(b.w, b.h) * 0.6; }); }); }
  for (const p of pics) if (p.n > 3000) { let top = 0; const lim = Math.max(1, tol - 1), k = p.ids[0]; for (let y = p.y0; y < p.y1; y++) for (let x = p.x0; x < p.x1; x++) if (seen[y * W + x] === k) st[top++] = y * W + x;
    while (top) { const i = st[--top], x = i % W, y = (i - x) / W, go = (j, X, Y) => { if (seen[j] || df[j] <= lim) return; seen[j] = k; st[top++] = j; if (X < p.x0) p.x0 = X; if (X >= p.x1) p.x1 = X + 1; if (Y < p.y0) p.y0 = Y; if (Y >= p.y1) p.y1 = Y + 1; }; if (x > 0) go(i - 1, x - 1, y); if (x < W - 1) go(i + 1, x + 1, y); if (y > 0) go(i - W, x, y - 1); if (y < H - 1) go(i + W, x, y + 1); } }
  // pieces lying inside a bigger piece belong to it
  pics.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0)); const tops = [];
  for (const p of pics) { const o = tops.find((q) => q.n > 400 && q.n > 0.3 * (q.x1 - q.x0) * (q.y1 - q.y0) && inside(p, q, 0)); if (o) { o.ids.push(...p.ids); o.n += p.n; } else tops.push(p); }
  pics = tops.map((p) => ({ ...p, w: p.x1 - p.x0, h: p.y1 - p.y0, set: new Set(p.ids) }));
  return { boxes: list, pics, bg, S, df, seen, hi };
}
