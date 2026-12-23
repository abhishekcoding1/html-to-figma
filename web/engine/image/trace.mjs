// One-colour shapes -> smooth vector outlines.
export function trace(a, w, h) {
  const W = w + 2, H = h + 2, v = (x, y) => (x < 1 || y < 1 || x > w || y > h ? 0 : a[(y - 1) * w + x - 1]), seg = new Map(), key = (x, y) => x + ',' + y, pts = new Map(), T = 0.5;
  const add = (p, q) => { const k = key(...p.k); if (!seg.has(k)) seg.set(k, []); seg.get(k).push(q.k); pts.set(k, p.p); pts.set(key(...q.k), q.p); };
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const A = v(x, y), B = v(x + 1, y), C = v(x + 1, y + 1), D = v(x, y + 1), m = (A >= T ? 8 : 0) | (B >= T ? 4 : 0) | (C >= T ? 2 : 0) | (D >= T ? 1 : 0); if (!m || m === 15) continue;
    const n = { k: [x * 2 + 1, y * 2], p: [x + (T - A) / (B - A), y] }, e = { k: [x * 2 + 2, y * 2 + 1], p: [x + 1, y + (T - B) / (C - B)] }, s = { k: [x * 2 + 1, y * 2 + 2], p: [x + (T - D) / (C - D), y + 1] }, o = { k: [x * 2, y * 2 + 1], p: [x, y + (T - A) / (D - A)] };
    const t = { 1: [[s, o]], 2: [[e, s]], 3: [[e, o]], 4: [[n, e]], 5: (A + B + C + D) / 4 >= T ? [[n, o], [s, e]] : [[n, e], [s, o]], 6: [[n, s]], 7: [[n, o]], 8: [[o, n]], 9: [[s, n]], 10: (A + B + C + D) / 4 >= T ? [[o, s], [e, n]] : [[o, n], [e, s]], 11: [[e, n]], 12: [[o, e]], 13: [[s, e]], 14: [[o, s]] }[m]; for (const [p, q] of t) add(p, q);
  }
  const loops = []; for (const start of [...seg.keys()]) { let k = start; const L = []; while (seg.get(k)?.length) { L.push(pts.get(k)); const nx = seg.get(k).pop(); k = key(...nx); if (k === start) break; } if (L.length > 3) loops.push(L.map(([x, y]) => [x - 0.5, y - 0.5])); }
  const f = (n) => +n.toFixed(2); let d = '', count = 0;
  for (const L0 of loops) {
    let area = 0; L0.forEach((p, i) => { const q = L0[(i + 1) % L0.length]; area += p[0] * q[1] - q[0] * p[1]; }); if (Math.abs(area) / 2 < 0.35) continue;
    // simplify from the point farthest from the first one
    let far = 0, fd = 0; L0.forEach((p, i) => { const r = Math.hypot(p[0] - L0[0][0], p[1] - L0[0][1]); if (r > fd) { fd = r; far = i; } });
    const dp = (P, eps) => { if (P.length < 3) return P; const [a0, b0] = [P[0], P[P.length - 1]], l = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]) || 1e-6; let m = 0, at = 0; for (let i = 1; i < P.length - 1; i++) { const r = Math.abs((b0[0] - a0[0]) * (a0[1] - P[i][1]) - (a0[0] - P[i][0]) * (b0[1] - a0[1])) / l; if (r > m) { m = r; at = i; } } return m <= eps ? [a0, b0] : [...dp(P.slice(0, at + 1), eps).slice(0, -1), ...dp(P.slice(at), eps)]; };
    const P = [...dp(L0.slice(0, far + 1), 0.14).slice(0, -1), ...dp([...L0.slice(far), L0[0]], 0.14).slice(0, -1)], n = P.length; if (n < 3) continue; count += n;
    const corner = P.map((p, i) => { const a1 = P[(i + n - 1) % n], b1 = P[(i + 1) % n], u = [p[0] - a1[0], p[1] - a1[1]], w2 = [b1[0] - p[0], b1[1] - p[1]], lu = Math.hypot(...u), lw = Math.hypot(...w2), c = (u[0] * w2[0] + u[1] * w2[1]) / (lu * lw || 1); return c < 0.55 || (Math.min(lu, lw) > 4 && c < 0.95); });
    const tan = P.map((p, i) => { const a1 = P[(i + n - 1) % n], b1 = P[(i + 1) % n]; return [(b1[0] - a1[0]), (b1[1] - a1[1])]; });
    d += `M${f(P[0][0])} ${f(P[0][1])}`; for (let i = 0; i < n; i++) { const p = P[i], q = P[(i + 1) % n], j = (i + 1) % n, l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (corner[i] && corner[j]) { d += `L${f(q[0])} ${f(q[1])}`; continue; } const ct = (k, s, o) => { if (corner[k]) return [o[0] + (s > 0 ? 1 : -1) * (q[0] - p[0]) / 3, o[1] + (s > 0 ? 1 : -1) * (q[1] - p[1]) / 3]; const t = tan[k], tl = Math.hypot(...t) || 1; return [o[0] + s * t[0] / tl * l / 3, o[1] + s * t[1] / tl * l / 3]; }, c1 = ct(i, 1, p), c2 = ct(j, -1, q); d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(q[0])} ${f(q[1])}`; } d += 'Z';
  }
  return { d, count };
}
