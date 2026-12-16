// Lays text out with the page's own font files, so the clipboard carries every letter's outline, as Figma's own copies do.
// Without outlines Figma leaves some pasted text (Inter above all) blank until it is edited.
import * as fontkit from 'fontkit';

const b64bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const RTL = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;
const CJK = /[⺀-鿿가-힯豈-﫿＀-￯]/;
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}️/u;
const SYMBOLS = ['Segoe UI Symbol', 'Segoe UI', 'Nirmala UI', 'Microsoft YaHei', 'Inter'];
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** fontFile(family, weight, italic) -> font bytes for fonts that are not in the page, or null. */
export function createShaper(fontFile = async () => null) {
  const opened = new Map(), varied = new Map(), outside = new Map(), stacks = new Map();
  let ids = 0;

  function open(key, bytes, family) {
    if (!opened.has(key)) {
      let f = null;
      try { f = fontkit.create(bytes); if (f.fonts) f = f.fonts.find((x) => x.familyName === family) || f.fonts[0]; f.hasGlyphForCodePoint(65); } catch { f = null; }
      opened.set(key, f);
    }
    return opened.get(key);
  }
  function instance(font, w, sz) {
    if (!font) return null;
    const axes = font.fvar ? font.variationAxes : {}, set = {};
    const fit = (a, v) => { if (axes[a]) set[a] = Math.min(axes[a].max, Math.max(axes[a].min, v)); };
    fit('wght', w); fit('opsz', sz);
    if (!varied.has(font)) varied.set(font, new Map());
    const m = varied.get(font), k = JSON.stringify(set);
    if (!m.has(k)) { let f = font; if (Object.keys(set).length) { try { f = font.getVariation(set); } catch { /* default weight */ } } m.set(k, { id: ++ids, f, u: f.unitsPerEm, asc: f.ascent / f.unitsPerEm, desc: -f.descent / f.unitsPerEm }); }
    return m.get(k);
  }
  async function external(family, w, it) {
    const k = [family.toLowerCase(), w, it].join('/');
    if (!outside.has(k)) outside.set(k, (async () => { const b = await fontFile(family, w, it).catch(() => null); return b ? open('x' + k, b, family) : null; })());
    return outside.get(k);
  }

  const keyOf = (f) => JSON.stringify([f.css, f.fam, f.w, f.it, f.sz]);
  /** Finds the fonts for every style of one page before it is laid out. */
  async function prepare(doc, runs) {
    const fonts = doc.fonts || { faces: [], files: {} }, map = new Map();
    const groups = new Map(); for (const r of runs) { const k = keyOf(r.f); if (!groups.has(k)) groups.set(k, { f: r.f, text: '' }); groups.get(k).text += r.s + r.s.toUpperCase(); }
    for (const [k, { f, text }] of groups) {
      const list = [];
      for (const name of f.css || []) {
        let faces = fonts.faces.filter((x) => x.fam === name.toLowerCase()); if (faces.some((x) => x.it === f.it)) faces = faces.filter((x) => x.it === f.it);
        const dist = (x) => (f.w < x.lo ? x.lo - f.w : f.w > x.hi ? f.w - x.hi : 0), best = Math.min(...faces.map(dist));
        faces = faces.filter((x) => dist(x) === best);
        for (const x of faces) { const i = instance(open(x.file + fonts.files[x.file].length + fonts.files[x.file].slice(-40), b64bytes(fonts.files[x.file])), Math.min(x.hi, Math.max(x.lo, f.w)), f.sz); if (i) list.push({ ...i, ur: x.ur }); }
        if (!faces.length) { const i = instance(await external(name, f.w, f.it), f.w, f.sz); if (i) list.push(i); }
      }
      if (!list.length) { const i = instance(await external(f.fam[0], f.w, f.it), f.w, f.sz); if (i) list.push(i); }
      if (list.length && [...new Set(text)].some((c) => !/\s/.test(c) && !list.some((x) => has(x, c.codePointAt(0))))) for (const s of SYMBOLS) { const i = instance(await external(s, f.w, false) || await external(s, 400, false), f.w, f.sz); if (i) list.push(i); }
      map.set(k, list);
    }
    stacks.set(doc, map);
  }
  const has = (x, cp) => (!x.ur || x.ur.some(([a, b]) => cp >= a && cp <= b)) && x.f.hasGlyphForCodePoint(cp);

  /** One paragraph -> glyphs with widths; `at` is its first character in the whole text. Null when a letter has no outline. */
  function shape(parts, stackOf, rtl) {
    const out = [];
    for (const { r, s, at, style } of parts) {
      const stack = stackOf(r.f); if (!stack.length) return null;
      const segs = []; let cur = null, o = at, word = out.length ? /\w/.test(out.lastChar || '') : false;
      for (const { segment: g } of graphemes.segment(s)) {
        let d = g; if (r.tc === 'UPPER') d = g.toUpperCase(); else if (r.tc === 'LOWER') d = g.toLowerCase(); else if (r.tc === 'TITLE' && !word) d = g.toUpperCase();
        word = /[\p{L}\p{N}'’]/u.test(g); out.lastChar = g;
        const cp = d.codePointAt(0), space = /\s/.test(d);
        if (space) d = ' ';
        let font = space && cur && cur.font ? cur.font : stack.find((x) => has(x, space ? 32 : cp)), emoji = null;
        if (EMOJI.test(d) && !(font && stack.indexOf(font) === 0)) { emoji = [...d].map((c) => c.codePointAt(0)); font = stack[0]; }
        if (!font) return null;
        if (emoji || !cur || cur.font !== font || cur.emoji) { cur = { font, emoji, text: '', map: [] }; segs.push(cur); }
        for (let i = 0; i < d.length; i++) cur.map.push([o, i === 0 ? g.length : 0]);
        cur.text += d; o += g.length;
      }
      for (const { font, emoji, text, map } of segs) {
        const k = r.f.sz / font.u, ls = r.ls || 0;
        if (emoji) { out.push({ o: map[0][0], n: map[0][1], font, emoji, dx: 0, dy: 0, adv: r.f.sz * 1.36 + ls, r, style, space: false }); continue; }
        const run = font.f.layout(text, ls ? { liga: false, clig: false } : undefined), order = run.glyphs.map((_, j) => j); let i = 0;
        if (rtl && run.direction === 'rtl') order.reverse(); // back to reading order
        order.forEach((j) => {
          const g = run.glyphs[j], p = run.positions[j], len = Math.max(0, (g.codePoints || []).reduce((a, c) => a + (c > 0xffff ? 2 : 1), 0)), from = Math.min(i, map.length - 1);
          let n = 0; for (let q = i; q < Math.min(map.length, i + len); q++) n += map[q][1]; i += len;
          out.push({ o: map[from][0], n, font, g, dx: p.xOffset * k, dy: -p.yOffset * k, adv: p.xAdvance * k + (len ? ls : 0), r, style, space: text[from] === ' ' });
        });
      }
    }
    return out;
  }

  /** Greedy lines, as browsers and Figma break them. */
  function wrap(gl, W, chars) {
    const lines = []; let s = 0, w = 0, ink = 0, brk = -1, brkInk = 0;
    for (let i = 0; i < gl.length; i++) {
      const g = gl[i]; w += g.adv; if (!g.space) ink = w;
      if (!g.space && ink > W + 0.02 && brk > s) { lines.push({ a: s, b: brk, w: brkInk }); s = brk; w = 0; for (let j = s; j <= i; j++) w += gl[j].adv; ink = w; brk = -1; }
      const c = chars[g.o + Math.max(g.n, 1) - 1] || '', nx = chars[g.o + Math.max(g.n, 1)] || '';
      if ((g.space && c !== ' ' && c !== ' ') || (/[-‐–—]/.test(c) && /\S/.test(nx) && !g.space) || CJK.test(c) || CJK.test(nx)) { if (gl[i + 1] && !gl[i + 1].space) { brk = i + 1; brkInk = ink; } }
    }
    lines.push({ a: s, b: gl.length, w: ink }); return lines;
  }

  /** n: text layer. size: its box. -> Figma's derivedTextData, or undefined when Figma has to lay the text out itself. */
  function derive(doc, n, size, styleOf, fontName, addBlob) {
    const map = stacks.get(doc), chars = n.runs.map((r) => r.s).join('');
    const rtl = RTL.test(chars);
    if (!map || (rtl && /[A-Za-z0-9\u0660-\u0669]/.test(chars)) || n.runs.some((r) => r.tc === 'SMALL_CAPS')) return undefined; // mixed directions are left to Figma
    const paras = []; let at = 0, cur = []; const starts = [0];
    for (const r of n.runs) { r.s.split('\n').forEach((s, i) => { if (i) { paras.push(cur); cur = []; at += 1; starts.push(at); } if (s) { cur.push({ r, s, at, style: styleOf(r) }); at += s.length; } }); }
    paras.push(cur);
    const shaped = paras.map((p) => shape(p, (f) => map.get(keyOf(f)) || [], rtl)); if (shaped.includes(null)) return undefined;
    const multi = (n.lines > 1 || n.box) && n.trunc !== 1, all = (W) => shaped.map((g) => (multi ? wrap(g, W, chars) : [{ a: 0, b: g.length, w: g.reduce((a, x, i) => (x.space && g.slice(i).every((y) => y.space) ? a : a + x.adv), 0) }]));
    let laid = all(size.x); const total = (l) => l.reduce((a, x) => a + x.length, 0);
    // The page decides how many lines there are; a hair of width settles a close call.
    if (n.lines > 1 && !n.trunc && !n.box && total(laid) !== n.lines) for (const d of [0.002, -0.002, 0.005, -0.005, 0.01, -0.01, 0.02, -0.02, 0.04, -0.04, 0.08, -0.08, 0.15]) { const l = all(size.x * (1 + d)); if (total(l) === n.lines) { laid = l; break; } }
    const glyphs = [], baselines = [], offsets = new Array(chars.length).fill(0), deco = new Map(), fonts = new Map();
    let y = 0, row = 0, cut = false; const max = n.trunc || Infinity;
    for (const r of n.runs) { const fn = fontName(r.f), st = (map.get(keyOf(r.f)) || [])[0]; fonts.set(JSON.stringify(fn), { key: fn, fontLineHeight: st ? st.asc + st.desc : 1.2, fontStyle: r.f.it ? 'ITALIC' : 'NORMAL', fontWeight: r.f.w }); }
    laid.forEach((lines, pi) => lines.forEach((L, li) => {
      if (row >= max) return; row++;
      const gl = shaped[pi].slice(L.a, L.b), rs = gl.length ? [...new Set(gl.map((g) => g.r))] : [n.runs.find((r) => r.s.includes('\n')) || n.runs[0]];
      const base = (r) => { const f = (map.get(keyOf(r.f)) || [])[0], z = r.f.sz; return (r.lh - (f.asc + f.desc) * z) / 2 + f.asc * z; };
      const lh = Math.max(...rs.map((r) => r.lh)), asc = Math.max(...rs.map(base)), more = row === max && (li < lines.length - 1 || pi < laid.length - 1 || L.w > size.x + 0.5);
      let keep = gl, width = L.w, dots = null;
      if (n.trunc && more && gl.length) {
        const last = gl[0], f = last.font, e = f.f.glyphForCodePoint(0x2026), ew = e.advanceWidth / f.u * last.r.f.sz; let w = 0, k = 0;
        while (k < gl.length && w + gl[k].adv + ew <= size.x) w += gl[k++].adv;
        while (k > 0 && gl[k - 1].space) w -= gl[--k].adv;
        keep = gl.slice(0, k); dots = { g: e, font: f, r: last.r, style: last.style, adv: ew, dx: 0, dy: 0, o: k ? gl[k - 1].o + 1 : last.o, n: 0 }; width = w + ew; cut = true;
      }
      const free = size.x - width, x0 = n.al === 'CENTER' ? free / 2 : n.al === 'RIGHT' ? free : 0;
      const gaps = n.al === 'JUSTIFIED' && multi && li < lines.length - 1 ? keep.filter((g, i) => g.space && keep.slice(i).some((z) => !z.space)).length : 0, extra = gaps ? free / gaps : 0;
      const first = gl.length ? gl[0].o : starts[pi], next = li < lines.length - 1 ? shaped[pi][L.b].o : pi < laid.length - 1 ? starts[pi + 1] : chars.length;
      baselines.push({ position: { x: x0, y: y + asc }, width, lineY: y, lineHeight: lh, firstCharacter: first, endCharacter: next, lineAscent: asc });
      let x = x0; const under = [];
      for (const g of dots ? [...keep, dots] : keep) {
        glyphs.push({ commandsBlob: outline(g, addBlob), position: { x: (rtl ? 2 * x0 + width - x - g.adv : x) + g.dx, y: y + asc + g.dy }, styleID: g.style, fontSize: g.r.f.sz, firstCharacter: g.o, advance: g.adv / g.r.f.sz, rotation: 0, ...(g.emoji ? { emojiCodePoints: g.emoji } : {}) });
        for (let i = 0; i < g.n; i++) offsets[g.o + i] = x - x0 + g.adv * i / g.n;
        const a = g.adv + (g.space ? extra : 0);
        if (g.r.dec) { const u = under[under.length - 1]; if (u && u.r === g.r) u.w = x + a - u.x; else under.push({ r: g.r, font: g.font, style: g.style, x, w: a }); }
        x += a;
      }
      for (let i = keep.length ? keep[keep.length - 1].o + keep[keep.length - 1].n : first; i < next; i++) offsets[i] = x - x0;
      for (const u of under) {
        const k = u.r.f.sz / u.font.u, h = Math.max(1, (u.font.f.underlineThickness || u.font.u * 0.05) * k), os = u.font.f['OS/2'];
        const top = u.r.dec === 'UNDERLINE' ? y + asc - (u.font.f.underlinePosition || -u.font.u * 0.1) * k - h / 2 : y + asc - ((os && os.yStrikeoutPosition) || u.font.u * 0.3) * k - h / 2;
        if (!deco.has(u.style)) deco.set(u.style, []); deco.get(u.style).push({ x: u.x, y: top, w: u.w, h });
      }
      y += lh;
    }));
    return { layoutSize: size, baselines, glyphs, ...(deco.size ? { decorations: [...deco].map(([styleID, rects]) => ({ rects, styleID })) } : {}), fontMetaData: [...fonts.values()], logicalIndexToCharacterOffsetMap: offsets, derivedLines: laid.map(() => ({ directionality: rtl ? 'RTL' : 'LTR' })), truncationStartIndex: cut ? glyphs.length : -1, truncatedHeight: cut ? y : -1 };
  }

  const blobs = new Map(), EMPTY = Uint8Array.of(0);
  function outline(g, addBlob) {
    const k = g.emoji ? 'empty' : g.font.id + '/' + g.g.id; if (blobs.has(k)) return blobs.get(k);
    const cmds = g.emoji ? [] : g.g.path.commands; let bytes = EMPTY;
    if (cmds.length) {
      const size = cmds.reduce((a, c) => a + { moveTo: 9, lineTo: 9, quadraticCurveTo: 25, bezierCurveTo: 25, closePath: 1 }[c.command], 0), v = new DataView(new ArrayBuffer(size)), u = g.font.u; let o = 0, X = 0, Y = 0;
      const put = (code, ...a) => { v.setUint8(o++, code); for (const q of a) { v.setFloat32(o, q / u, true); o += 4; } if (a.length) [X, Y] = a.slice(-2); };
      for (const { command: c, args: a } of cmds) {
        if (c === 'moveTo') put(1, ...a); else if (c === 'lineTo') put(2, ...a); else if (c === 'bezierCurveTo') put(4, ...a); else if (c === 'closePath') put(0);
        else put(4, X + 2 / 3 * (a[0] - X), Y + 2 / 3 * (a[1] - Y), a[2] + 2 / 3 * (a[0] - a[2]), a[3] + 2 / 3 * (a[1] - a[3]), a[2], a[3]);
      }
      bytes = new Uint8Array(v.buffer);
    }
    blobs.set(k, addBlob(bytes)); return blobs.get(k);
  }
  return { prepare, derive };
}
