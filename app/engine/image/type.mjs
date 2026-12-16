// Works out how each line of text in the picture was set: font, weight, size, spacing, colour and exact place.
const GOOGLE = 'Inter|Roboto|Open Sans|Montserrat|Poppins|Lato|Raleway|Nunito|Nunito Sans|Work Sans|DM Sans|Manrope|Plus Jakarta Sans|Outfit|Sora|Urbanist|Figtree|Rubik|Mulish|Karla|Source Sans 3|Noto Sans|PT Sans|Ubuntu|Oswald|Bebas Neue|Barlow|Barlow Condensed|Quicksand|Josefin Sans|Jost|Lexend|Space Grotesk|Syne|Archivo|Public Sans|IBM Plex Sans|Titillium Web|Cabin|Hind|Exo 2|Kanit|League Spartan|Red Hat Display|Albert Sans|Be Vietnam Pro|Onest|Geist|Hanken Grotesk|Instrument Sans|Bricolage Grotesque|Anton|Mona Sans|Playfair Display|Merriweather|Lora|Cormorant Garamond|Cormorant|EB Garamond|Libre Baskerville|Crimson Pro|DM Serif Display|Bodoni Moda|Cinzel|Marcellus|Fraunces|Instrument Serif|Noto Serif|Source Serif 4|Libre Caslon Text|Prata|Bitter|Roboto Slab|Zilla Slab|Arvo|Roboto Mono|JetBrains Mono|Space Mono|IBM Plex Mono|Fira Code|Source Code Pro|Geist Mono|Dancing Script|Great Vibes|Pacifico|Caveat|Sacramento'.split('|');
const LOCAL = ['Segoe UI', 'Arial', 'Georgia', 'Times New Roman', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Calibri', 'Cambria', 'Courier New', 'Consolas'];
const NARROW = new Set(['Oswald', 'Bebas Neue', 'Anton', 'Barlow Condensed']);
export const googleCss = (fams, extra = '') => 'https://fonts.googleapis.com/css?family=' + fams.map((f) => encodeURIComponent(f.name).replace(/%20/g, '+') + ':' + f.w.join(',')).join('%7C') + extra;
const W9 = [300, 400, 500, 600, 700, 800];
const q = (f) => `"${f}"`;
const g2 = new OffscreenCanvas(8, 8).getContext('2d', { willReadFrequently: true });
const setFont = (g, f, size, ls = 0) => { g.letterSpacing = ls + 'px'; g.font = `${f.it ? 'italic ' : ''}${f.w} ${size}px ${q(f.name)}, "Adobe Blank"`; g.fontKerning = 'normal'; };

/** Loads every candidate font. -> faces: Map name -> [{w,it}], files: [{name,w,it,buf}] */
export async function loadFonts(chars) {
  const out = new Map(), files = [], abs = [...new Set(chars)].filter((c) => c > ' ').join(''), put = (n, f) => { if (!out.has(n)) out.set(n, []); out.get(n).push(f); };
  const add = async (names) => {
    const url = googleCss(names.map((n) => ({ name: n, w: [...W9, '400italic', '700italic'] })), '&text=' + encodeURIComponent(abs));
    const css = await fetch(url, { signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.text() : '')).catch(() => ''); if (!css) return;
    const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map((m) => { const p = (k) => (new RegExp(k + ':\\s*([^;]+)').exec(m[1]) || [])[1]?.trim(); return { name: p('font-family').replace(/['"]/g, ''), w: +p('font-weight') || 400, it: p('font-style') === 'italic', url: /url\(([^)]+)\)/.exec(m[1])[1].replace(/['"]/g, '') }; });
    await Promise.all(faces.map(async (f) => { try { const buf = await (await fetch(f.url, { signal: AbortSignal.timeout(15000) })).arrayBuffer(); files.push({ name: f.name, w: f.w, it: f.it, buf }); put(f.name, { w: f.w, it: f.it }); } catch { /* offline */ } }));
  };
  const jobs = []; for (let i = 0; i < GOOGLE.length; i += 12) jobs.push(add(GOOGLE.slice(i, i + 12))); await Promise.all(jobs);
  const web = new Set(out.keys());
  if (!out.has('Inter')) { for (const it of [false, true]) { const r = await fetch(new URL(it ? "InterVariable-Italic.woff2" : "InterVariable.woff2", import.meta.url)).catch(() => null); if (r?.ok) files.push({ name: 'Inter', w: '100 900', it, buf: await r.arrayBuffer() }); } for (const w of W9) put('Inter', { w, it: false }); put('Inter', { w: 400, it: true }); }
  const probe = 'mmmmWWiil1@&gQ', size = (f) => { g2.font = `40px ${f}`; return g2.measureText(probe).width; }, mono = size('monospace'), sans = size('sans-serif');
  for (const n of LOCAL) { const z = size(`"${n}", monospace`); if (out.has(n) || (z === mono && !/Courier|Consolas/.test(n)) || (z === sans && n !== 'Arial')) continue; for (const f of [{ w: 400 }, { w: 700 }, { w: 400, it: true }, ...(n === 'Segoe UI' ? [{ w: 300 }, { w: 600 }] : [])]) put(n, { it: false, ...f }); }
  await useFonts(files); return { faces: out, web, files };
}
export const useFonts = (files) => Promise.all(files.map(async (f) => { try { const ff = new FontFace(f.name, f.buf, { weight: String(f.w), style: f.it ? 'italic' : 'normal' }); await ff.load(); (self.document?.fonts || self.fonts).add(ff); } catch { /* skip a broken file */ } }));

// ---------- pixels of one line ----------
const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1] ?? 0; };
/** Ink of a line: alpha map over its box, colours, tight bounds. */
export function ink(D, W, H, b) {
  const x0 = Math.max(0, Math.floor(b.x) - 1), y0 = Math.max(0, Math.floor(b.y) - 1), x1 = Math.min(W, Math.ceil(b.x + b.w) + 1), y1 = Math.min(H, Math.ceil(b.y + b.h) + 1), w = x1 - x0, h = y1 - y0;
  if (w < 4 || h < 4) return null;
  const at = (x, y) => (y * W + x) * 4, ring = [[], [], []];
  for (let x = x0; x < x1; x++) for (const y of [y0, y0 + 1, y1 - 1, y1 - 2]) for (let c = 0; c < 3; c++) ring[c].push(D[at(x, y) + c]);
  for (let y = y0; y < y1; y++) for (const x of [x0, x1 - 1]) for (let c = 0; c < 3; c++) ring[c].push(D[at(x, y) + c]);
  let bg = ring.map(med), dev = med(ring[0].map((v, i) => Math.max(Math.abs(v - bg[0]), Math.abs(ring[1][i] - bg[1]), Math.abs(ring[2][i] - bg[2]))));
  const flat = ring[0].filter((v, i) => Math.max(Math.abs(v - bg[0]), Math.abs(ring[1][i] - bg[1]), Math.abs(ring[2][i] - bg[2])) <= 6).length / ring[0].length > 0.8;
  // Background per column when it is a photo or a gradient.
  let cols = null;
  if (!flat) { const R = Math.max(4, Math.round(h * 0.7)); cols = []; for (let x = 0; x < w; x += 4) { const s = [[], [], []]; for (let k = Math.max(0, x - R); k < Math.min(w, x + R); k += 2) for (const y of [y0, y0 + 1, y1 - 2, y1 - 1]) for (let c = 0; c < 3; c++) s[c].push(D[at(x0 + k, y) + c]); cols.push(s.map(med)); } }
  const back = (x) => (cols ? cols[Math.min(cols.length - 1, x >> 2)] : bg);
  const diff = new Float32Array(w * h); let max = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = at(x0 + x, y0 + y), k = back(x), v = Math.hypot(D[i] - k[0], D[i + 1] - k[1], D[i + 2] - k[2]); diff[y * w + x] = v; }
  const order = Array.from(diff).filter((v) => v > 12).sort((a, b2) => b2 - a); if (order.length < 6) return null; max = order[Math.floor(order.length * 0.04)];
  if (max < 24) return null;
  const e3 = [0, 0, 0]; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (diff[y * w + x] >= max * 0.2) { const i = at(x0 + x, y0 + y), k = back(x); for (let c = 0; c < 3; c++) e3[c] += D[i + c] - k[c]; }
  const en = Math.hypot(...e3) || 1, dir = e3.map((v) => v / en), pr = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (diff[y * w + x] >= max * 0.5) { const i = at(x0 + x, y0 + y), k = back(x); pr.push((D[i] - k[0]) * dir[0] + (D[i + 1] - k[1]) * dir[1] + (D[i + 2] - k[2]) * dir[2]); }
  pr.sort((p, q2) => q2 - p); const peak = pr[Math.floor(pr.length * 0.06)] || max, fg = dir.map((v, c) => Math.max(0, Math.min(255, back(w >> 1)[c] + v * peak))), a = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = at(x0 + x, y0 + y), k = back(x), v = [fg[0] - k[0], fg[1] - k[1], fg[2] - k[2]], n = v[0] ** 2 + v[1] ** 2 + v[2] ** 2 || 1; a[y * w + x] = Math.max(0, Math.min(1, ((D[i] - k[0]) * v[0] + (D[i + 1] - k[1]) * v[1] + (D[i + 2] - k[2]) * v[2]) / n)); }
  // Keep the shapes that belong to this line; drop pieces of the lines above and below.
  const lab = new Int32Array(w * h), st = [], keep = []; let n = 0;
  for (let s = 0; s < a.length; s++) { if (lab[s] || a[s] < 0.3) continue; n++; st.push(s); lab[s] = n; let t = h, bt = 0, l = w, r = 0, area = 0; while (st.length) { const i = st.pop(), x = i % w, y = (i - x) / w; area++; if (y < t) t = y; if (y > bt) bt = y; if (x < l) l = x; if (x > r) r = x; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy, j = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && !lab[j] && a[j] >= 0.3) { lab[j] = n; st.push(j); } } } keep[n] = { t, b: bt, l, r, area }; }
  const mid = h / 2; for (const k of keep) if (k) { const c = (k.t + k.b) / 2, hh = k.b - k.t + 1; k.ok = !((k.t === 0 && k.b < h * 0.3) || (k.b === h - 1 && k.t > h * 0.7) || (hh >= h && k.r - k.l < 3) || (k.r - k.l > w * 0.9 && hh <= 3) || (k.r - k.l > h * 1.4 && hh <= Math.max(2, h * 0.08))) && Math.abs(c - mid) < h * 0.49; }
  let T = h, B = 0, L = w, R2 = 0, tot = 0;
  const clean = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; let ok = lab[i] && keep[lab[i]].ok; if (!ok && a[i] > 0.04 && !lab[i]) for (let dy = -1; dy <= 1 && !ok; dy++) for (let dx = -1; dx <= 1 && !ok; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h && lab[Y * w + X] && keep[lab[Y * w + X]].ok) ok = true; } if (ok) { clean[i] = a[i]; tot += a[i]; if (lab[i]) { if (y < T) T = y; if (y > B) B = y; if (x < L) L = x; if (x > R2) R2 = x; } } }
  if (R2 <= L || tot < 4) return null;
  // Sub-pixel edges from how strongly the first and last rows/columns are covered.
  const rowMax = (y) => { let m = 0; if (y >= 0 && y < h) for (let x = L; x <= R2; x++) m = Math.max(m, clean[y * w + x]); return m; }, colMax = (x) => { let m = 0; if (x >= 0 && x < w) for (let y = T; y <= B; y++) m = Math.max(m, clean[y * w + x]); return m; };
  const e = { top: T + 1 - Math.min(1, rowMax(T)) - rowMax(T - 1), bottom: B + Math.min(1, rowMax(B)) + rowMax(B + 1), left: L + 1 - Math.min(1, colMax(L)) - colMax(L - 1), right: R2 + Math.min(1, colMax(R2)) + colMax(R2 + 1) };
  let fr = 0, fn = 0; if (Math.max(...fg) - Math.min(...fg) < 40 && Math.max(...bg) - Math.min(...bg) < 40) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = clean[y * w + x]; if (v > 0.2 && v < 0.8) { const i = at(x0 + x, y0 + y), k = back(x); fr += Math.abs((D[i] - k[0]) - (D[i + 2] - k[2])); fn++; } }
  const lcd = fn > 8 && fr / fn > 0.1 * Math.hypot(fg[0] - bg[0], fg[1] - bg[1], fg[2] - bg[2]);
  return { lcd, x: x0, y: y0, w, h, a: clean, bg, fg, flat, back, dev, L: x0 + e.left, R: x0 + e.right, T: y0 + e.top, B: y0 + e.bottom, blobs: keep.filter((k) => k && k.ok).map((k) => ({ ...k, l: k.l + x0, r: k.r + x0 + 1, t: k.t + y0, b: k.b + y0 + 1 })) };
}

// ---------- comparing a font with the ink ----------
const cv = new OffscreenCanvas(2400, 260), cg = cv.getContext('2d', { willReadFrequently: true });
const inkOf = (text, f, size, ls = 0) => { setFont(g2, f, size, ls); const m = g2.measureText(text); return { l: -m.actualBoundingBoxLeft, r: m.actualBoundingBoxRight, a: m.actualBoundingBoxAscent, d: m.actualBoundingBoxDescent, adv: m.width, fa: m.fontBoundingBoxAscent, fd: m.fontBoundingBoxDescent }; };
const lut = (g) => (g === 1 ? null : Uint8Array.from({ length: 256 }, (_, i) => Math.round(255 * (i / 255) ** g))), PG = 0.65, PL = 0.85, GG = lut(PG), GL = lut(PL); // browsers draw text a little stronger than plain coverage
/** Draws the text so that its ink starts at K.L with the baseline on `base`, and compares. -> likeness 0..1 */
export function compare(K, text, f, size, ls, left, base, want, maxW = 2400) {
  const w = Math.min(cv.width, K.w, maxW), h = Math.min(cv.height, K.h); cg.clearRect(0, 0, w, h); setFont(cg, f, size, ls); cg.fillStyle = '#000'; cg.fillText(text, left - K.x, base - K.y);
  const p = cg.getImageData(0, 0, w, h).data, G = K.lcd ? GL : GG; if (G) for (let i = 3; i < p.length; i += 4) if (p[i]) p[i] = G[p[i]]; if (K.lcd) for (let y = 0; y < h; y++) { let a = 0; for (let x = 0; x < w; x++) { const i = (y * w + x) * 4 + 3, c = p[i]; p[i] = 0.23 * a + 0.54 * c + 0.23 * (x < w - 1 ? p[i + 4] : 0); a = c; } } let ab = 0, aa = 0, bb = 0, ink = 0, got = 0;
  // compare after a light blur, so half-pixel offsets do not decide
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, u = p[i * 4 + 3] / 255 * 2 + (p[i * 4 + 7] + p[i * 4 - 1] + p[(i + w) * 4 + 3] + p[(i - w) * 4 + 3]) / 510, j = y * K.w + x, v = K.a[j] * 2 + (K.a[j + 1] + K.a[j - 1] + K.a[j + K.w] + K.a[j - K.w]) / 2; ab += u * v; aa += u * u; bb += v * v; ink += p[i * 4 + 3] / 255; got += K.a[j]; }
  return want ? { s: ab / Math.sqrt(aa * bb || 1), p, ink, got } : ab / Math.sqrt(aa * bb || 1);
}
/** Best size and spacing for one font. */
export function fit(K, text, f, fine, fixed) {
  const n = [...text].length, m = inkOf(text, f, 100), hh = (m.a + m.d) / 100, ww = (m.r - m.l) / 100; if (!(hh > 0) || !(ww > 0)) return null;
  const H = K.B - K.T, Wd = K.R - K.L, byH = H / hh, byW = Wd / ww, up = text === text.toUpperCase() && /[A-Z]{2}/.test(text), tries = [], maxW = fine ? 2400 : 280;
  const push = (size, ls) => { if (size > 4 && ls > -0.09 * size && ls < 0.6 * size) tries.push([size, n > 1 ? ls : 0]); }, forW = (z) => (Wd - ww * z) / Math.max(1, n - 1);
  if (fixed) { push(fixed, forW(fixed)); if (Math.abs(byW / fixed - 1) < 0.015) push(fixed, 0); } else {
    if (Math.abs(byW / byH - 1) < 0.14) { push(byW, 0); if (fine) push(Math.round(byW), 0); }
    for (const s of fine ? [-0.05, -0.025, 0, 0.025, 0.05] : [0]) { const z = fine ? Math.round(byH * (1 + s) * 2) / 2 : byH; push(z, forW(z)); }
  }
  const cost = (size, ls) => { const r = Math.abs(ls) / size; return (r < 0.004 ? 0 : 0.004 + (up ? Math.min(0.015, r * 0.04) : Math.min(0.1, r * 0.8))) + (Math.abs(size - Math.round(size)) < 0.06 ? 0 : 0.003) + (f.it ? (up ? 0.04 : 0.022) : 0) + (f.w === 400 ? 0 : f.w === 500 || f.w === 700 ? 0.006 : 0.008); };
  const at = (size, ls, left, base) => { const c = compare(K, text, f, size, ls, left, base, true, maxW), raw = c.s, heavy = fine && c.ink > 0 ? Math.min(0.03, Math.max(0, Math.abs(Math.log(c.got / c.ink)) - 0.06) * (H > 18 ? 0.07 : 0)) : 0; return { s: raw - cost(size, ls) - heavy, raw, size, ls, left, base, f }; };
  let best = null;
  for (const [size, ls] of tries) { const k = inkOf(text, f, size, ls), b0 = (K.T + k.a + K.B - k.d) / 2, bs = fine ? [...new Set([Math.round(b0), Math.floor(b0), Math.ceil(b0)])] : [Math.round(b0)]; for (const bl of bs) { const r = at(size, ls, K.L - k.l, bl); if (!best || r.s > best.s) best = r; } }
  if (best && fine) { // small steps in every direction while it gets better
    const ow = (z, l) => inkOf(text, f, z, l); for (let step = 1; step > 0.2; step /= 2) for (let go = true, k = 0; go && k < 6; k++) { go = false; const { size, ls, left, base } = best, T = [[size, ls, left + 0.4 * step, base], [size, ls, left - 0.4 * step, base]]; if (step === 1) T.push([size, ls, left, base + 1], [size, ls, left, base - 1]);
      if (n > 1) T.push([size, ls + 0.6 * step / n * 2, left, base], [size, ls - 0.6 * step / n * 2, left, base]); if (!fixed) for (const d of [0.5 * step, -0.5 * step]) { const z = size + d; if (z > 5) T.push([z, ls === 0 ? 0 : ls - d * ww / Math.max(1, n - 1), left, base]); }
      for (const v of T) { const r = at(...v); if (r.s > best.s + 0.0004) { best = r; go = true; } } }
    if (best.ls && Math.abs(best.ls) * n < 2.5) { const r = at(best.size, 0, best.left, best.base); if (r.s >= best.s - 0.002) best = r; }
    const z = Math.round(best.size * 2) / 2; if (!fixed && Math.abs(z - best.size) > 0.001 && Math.abs(z - best.size) < 0.3) { const r = at(z, best.ls === 0 ? 0 : best.ls - (z - best.size) * ww / Math.max(1, n - 1), best.left, best.base); if (r.s >= best.s - 0.004) best = r; }
  }
  return best;
}

/** Text and spacing repairs that need the ink: dots read as dashes, gaps read as spaces and the other way round. */
export function repair(line, K) {
  const H = K.B - K.T; let raw = line.text;
  if (line.chars && / /.test(raw.trim()) && raw !== raw.toUpperCase()) { // a gap as wide as the other spaces is a space
    const cs = line.chars, cl = []; for (const b of K.blobs.slice().sort((a, b2) => a.l - b2.l)) { const p = cl[cl.length - 1]; if (p && b.l < p.r + 0.5) p.r = Math.max(p.r, b.r); else cl.push({ ...b }); }
    const gp = cl.slice(1).map((c, i) => ({ g: c.l - cl[i].r, x: (c.l + cl[i].r) / 2 })), known = [], open = []; for (const q of gp) { const k = cs.findIndex((c) => c.c !== ' ' && c.x > q.x); if (k <= 0) continue; const sp = cs[k - 1].c === ' ' || (cs[k].c === ' '); (sp ? known : open).push({ ...q, k }); }
    const typ = med(known.map((q) => q.g)), lt = med(open.map((q) => q.g)); if (known.length) { const add = open.filter((q) => q.g > (H >= 20 ? lt + 0.46 * (typ - lt) : Math.max(typ * 0.86, lt + 0.7 * (typ - lt))) && q.g > 0.2 * H && typ > lt * 1.8).map((q) => q.k); raw = cs.map((c, i) => (add.includes(i) ? ' ' : '') + c.c).join(''); }
  }
  let t = raw.replace(/\s+/g, ' ').trim();
  t = t.replace(/[│|]/g, (c, i) => (/[A-Z]/.test(t.replace(/[^A-Za-z]/g, '')) && t === t.toUpperCase() ? 'I' : c));
  // one shape per letter: letter-spaced capitals
  const sh = K.blobs.slice().sort((a, b) => a.l - b.l), col = []; for (const b of sh) { const p = col[col.length - 1]; if (p && b.l < p.r - 0.35 * Math.min(p.r - p.l, b.r - b.l)) { p.r = Math.max(p.r, b.r); p.t = Math.min(p.t, b.t); p.b = Math.max(p.b, b.b); } else col.push({ ...b }); }
  const ch = [...t.replace(/ /g, '')];
  if (ch.length > 2 && col.length === ch.length) {
    const gaps = col.slice(1).map((c, i) => c.l - col[i].r), s = gaps.slice().sort((a, b) => a - b), base = s[Math.floor(s.length * 0.35)], cut = base + Math.max(0.2 * H, 0.17 * (H / 0.72));
    if (t === t.toUpperCase()) t = ch.map((c, i) => (i && gaps[i - 1] > cut ? ' ' : '') + c).join('');
    let i = 0; t = [...t].map((c) => { if (c === ' ') return c; const b = col[i++]; if (/[-–—·•]/.test(c)) { const w = b.r - b.l, h = b.b - b.t, cy = (b.t + b.b) / 2; if (w < h * 1.6 && cy < K.B - H * 0.3 && H > h * 2) return h > 0.3 * H ? '•' : '·'; } return c; }).join('');
  } else if (/ [-–—] /.test(t)) { // dashes that are really dots
    const dots = K.blobs.filter((b) => b.b - b.t < H * 0.35 && b.r - b.l < (b.b - b.t) * 1.6 && b.b < K.B - H * 0.18 && b.t > K.T + H * 0.2).length, dash = K.blobs.filter((b) => b.b - b.t < H * 0.25 && b.r - b.l >= (b.b - b.t) * 2).length;
    if (dots >= (t.match(/ [-–—] /g) || []).length && !dash) t = t.replace(/ [-–—] /g, ' · ');
  }
  if (t.includes(' · ')) t = t.replace(/ [-–] /g, ' · ');
  t = t.replace(/\b[Oo](?=\d+\b)/g, '0').replace(/(\d)[Oo]\b/g, '$10');
  return t.replace(/\s+([,.;:!?])(?=\s|$)/g, '$1');
}
export { inkOf, setFont, med };
