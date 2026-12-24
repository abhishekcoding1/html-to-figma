/* HTML -> Figma capture engine. Runs inside the page and returns plain JSON layers.
   await __h2f.capture({ root, name, autoLayout, fetchBytes, shoot })
   fetchBytes(url) -> {mime,b64} | null      shoot({x,y,w,h}) -> {mime,b64} | null */
(() => {
  const VERSION = 1;
  const r2 = (n) => Math.round(n * 100) / 100;
  const px = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const SVGNS = 'http://www.w3.org/2000/svg';
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'TITLE', 'HEAD', 'BASE', 'SOURCE', 'TRACK', 'PARAM', 'MAP', 'AREA', 'DATALIST', 'OPTION', 'OPTGROUP', 'COL', 'COLGROUP', 'H2F-PROBE', 'AUDIO']);
  const ATOMIC = new Set(['IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'INPUT', 'TEXTAREA', 'SELECT', 'OBJECT', 'EMBED', 'PROGRESS', 'METER', 'svg', 'SVG', 'HR']);
  const ICON_FONT = /icon|awesome|material symbols|glyph|fontello|icomoon|themify|feather|etmodules|flaticon|^slick$/i;
  const PUA = /^[\s\uE000-\uF8FF\u{F0000}-\u{10FFFD}]+$/u;
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'];

  // ---------- colour ----------
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const colorCache = new Map();
  function color(str) {
    if (!str) return null;
    str = str.trim();
    if (colorCache.has(str)) return colorCache.get(str);
    let out = null;
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%)?)?\s*\)$/.exec(str);
    const s = /^color\(srgb\s+([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(str);
    if (m) out = [m[1] / 255, m[2] / 255, m[3] / 255, m[4] === undefined ? 1 : m[4] / (m[5] ? 100 : 1)];
    else if (str === 'transparent') out = [0, 0, 0, 0];
    else if (s) out = [+s[1], +s[2], +s[3], s[4] === undefined ? 1 : +s[4]];
    else if (CSS.supports('color', str)) {
      let alpha = 1, opaque = str;
      const a = /\/\s*([\d.]+)(%)?\s*\)$/.exec(str);
      if (a) { alpha = a[1] / (a[2] ? 100 : 1); opaque = str.slice(0, a.index) + ')'; }
      cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = opaque; cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      out = [d[0] / 255, d[1] / 255, d[2] / 255, alpha];
    }
    if (out) out = out.map((v) => Math.min(1, Math.max(0, Math.round(v * 10000) / 10000)));
    colorCache.set(str, out);
    return out;
  }
  const visible = (c) => !!c && c[3] > 0.003;
  const solid = (c) => ({ t: 'solid', c });
  const toHex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');

  function splitTop(str, sep = ',') {
    const out = []; let depth = 0, cur = '', q = null;
    for (const ch of str || '') {
      if (q) { cur += ch; if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (depth === 0 && (sep === ' ' ? /\s/.test(ch) : ch === sep)) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  // ---------- gradients ----------
  const invert = ([[a, b, c], [d, e, f]]) => {
    const det = a * e - b * d;
    if (Math.abs(det) < 1e-9) return [[1, 0, 0], [0, 1, 0]];
    return [[e / det, -b / det, (b * f - c * e) / det], [-d / det, a / det, (c * d - a * f) / det]].map((r) => r.map((v) => Math.round(v * 1e6) / 1e6));
  };
  function parseAngle(s) {
    const m = /^(-?[\d.]+)(deg|rad|turn|grad)$/.exec(s);
    return m ? m[1] * { deg: 1, rad: 180 / Math.PI, turn: 360, grad: 0.9 }[m[2]] : null;
  }
  function parseStops(parts, len, angular) {
    const pos = (tok) => {
      if (/%$/.test(tok)) return parseFloat(tok) / 100;
      if (angular) { const a = parseAngle(tok); return a === null ? null : a / 360; }
      if (/px$/.test(tok) || tok === '0') return parseFloat(tok) / (len || 1);
      const c = /^calc\((-?[\d.]+)%\s*([+-])\s*(-?[\d.]+)px\)$/.exec(tok);
      return c ? c[1] / 100 + (c[2] === '-' ? -1 : 1) * c[3] / (len || 1) : null;
    };
    const stops = [];
    for (const p of parts) {
      const toks = splitTop(p, ' ');
      const c = color(toks[0]);
      if (!c) continue; // colour hints are ignored
      const ps = toks.slice(1).map(pos).filter((v) => v !== null);
      if (!ps.length) stops.push([null, c]); else ps.forEach((v) => stops.push([v, c]));
    }
    if (!stops.length) return null;
    if (stops.length === 1) stops.push([1, stops[0][1]]);
    if (stops[0][0] === null) stops[0][0] = 0;
    if (stops[stops.length - 1][0] === null) stops[stops.length - 1][0] = 1;
    let max = -Infinity;
    for (const s of stops) if (s[0] !== null) { s[0] = Math.max(s[0], max); max = s[0]; }
    for (let i = 1; i < stops.length; i++) if (stops[i][0] === null) {
      let j = i; while (stops[j][0] === null) j++;
      const a = stops[i - 1][0], b = stops[j][0], n = j - i + 1;
      for (let k = i; k < j; k++) stops[k][0] = a + (b - a) * (k - i + 1) / n;
    }
    // CSS blends premultiplied colours; fully transparent stops take their neighbour's hue.
    const out = [];
    stops.forEach(([p, c], i) => {
      if (c[3] > 0) { out.push([p, c]); return; }
      const prev = stops[i - 1]?.[1], next = stops[i + 1]?.[1], a = prev && prev[3] > 0, b = next && next[3] > 0;
      if (a) out.push([p, [prev[0], prev[1], prev[2], 0]]);
      if (b) out.push([p, [next[0], next[1], next[2], 0]]);
      if (!a && !b) out.push([p, c]);
    });
    return out;
  }
  function repeatStops(stops) {
    const a = stops[0][0], span = stops[stops.length - 1][0] - a;
    if (span <= 0.002) return stops;
    const out = [];
    for (let k = Math.floor(-a / span); k < Math.ceil((1 - a) / span) && out.length < 200; k++) for (const [p, c] of stops) out.push([p + k * span, c]);
    return out;
  }
  function gradient(str, w, h) {
    const m = /^(repeating-)?(linear|radial|conic)-gradient\(([\s\S]*)\)$/.exec(str);
    if (!m || w <= 0 || h <= 0) return null;
    const parts = splitTop(m[3]);
    const hasPrelude = !color(splitTop(parts[0], ' ')[0]);
    const pre = (hasPrelude ? parts.shift() : '').replace(/\bin\s+[\w-]+(\s+(shorter|longer|increasing|decreasing)\s+hue)?/, '').trim();
    const point = (s) => {
      const t = (s || '50% 50%').trim().split(/\s+/), kw = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };
      if (t.length === 1) t.push('50%');
      if (/top|bottom/.test(t[0]) || /left|right/.test(t[1])) t.reverse();
      const v = (k, size) => (k in kw ? kw[k] * size : /%$/.test(k) ? parseFloat(k) / 100 * size : px(k));
      return [v(t[0], w), v(t[1], h)];
    };
    let stops, inv, t;
    if (m[2] === 'linear') {
      let ang = 180;
      const to = /^to\s+(.+)$/.exec(pre);
      if (to) {
        const s = to[1], d = Math.atan2(h, w) * 180 / Math.PI;
        const T = /top/.test(s), B = /bottom/.test(s), L = /left/.test(s), R = /right/.test(s);
        ang = T && R ? d : B && R ? 180 - d : B && L ? 180 + d : T && L ? 360 - d : T ? 0 : R ? 90 : L ? 270 : 180;
      } else if (pre) ang = parseAngle(pre) ?? 180;
      const a = ang * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a), L = Math.abs(w * dx) + Math.abs(h * dy);
      stops = parseStops(parts, L); if (!stops) return null;
      if (m[1]) stops = repeatStops(stops);
      const lo = Math.min(0, stops[0][0]), hi = Math.max(1, stops[stops.length - 1][0]);
      stops = stops.map(([p, c]) => [(p - lo) / (hi - lo), c]);
      const x0 = w / 2 + dx * L * (lo - 0.5), y0 = h / 2 + dy * L * (lo - 0.5), len = L * (hi - lo);
      const ux = [dx * len / w, dy * len / h], uy = [-dy * len / w, dx * len / h];
      inv = [[ux[0], uy[0], x0 / w - uy[0] / 2], [ux[1], uy[1], y0 / h - uy[1] / 2]]; t = 'lin';
    } else if (m[2] === 'radial') {
      const [shape, at] = pre.split(/\bat\b/), [ex, ey] = point(at);
      const nums = shape.match(/-?[\d.]+(px|%)/g), circle = /circle/.test(shape) || (nums && nums.length === 1);
      let rx, ry;
      if (nums) { const v = (s, d) => (/%$/.test(s) ? parseFloat(s) / 100 * d : px(s)); rx = v(nums[0], w); ry = nums[1] ? v(nums[1], h) : rx; } else {
        const side = /side/.test(shape), pick = /closest/.test(shape) ? Math.min : Math.max;
        const sx = pick(Math.abs(ex), Math.abs(w - ex)), sy = pick(Math.abs(ey), Math.abs(h - ey));
        if (circle) rx = ry = side ? pick(sx, sy) : Math.hypot(sx, sy); else { const k = side ? 1 : Math.SQRT2; rx = sx * k; ry = sy * k; }
      }
      rx = Math.max(rx, 0.01); ry = Math.max(ry, 0.01);
      stops = parseStops(parts, rx); if (!stops) return null;
      if (m[1]) stops = repeatStops(stops);
      const hi = Math.max(1, stops[stops.length - 1][0]);
      stops = stops.map(([p, c]) => [p / hi, c]); rx *= hi; ry *= hi;
      inv = [[2 * rx / w, 0, (ex - rx) / w], [0, 2 * ry / h, (ey - ry) / h]]; t = 'rad';
    } else {
      const from = /from\s+(-?[\d.]+\w+)/.exec(pre), at = /\bat\b(.+)$/.exec(pre), [ex, ey] = point(at && at[1]);
      const a = ((from ? parseAngle(from[1]) : 0) - 90) * Math.PI / 180, s = Math.max(w, h);
      stops = parseStops(parts, 1, true); if (!stops) return null;
      if (m[1]) stops = repeatStops(stops);
      const ux = [Math.cos(a) * s / w, Math.sin(a) * s / h], uy = [-Math.sin(a) * s / w, Math.cos(a) * s / h];
      inv = [[ux[0], uy[0], ex / w - (ux[0] + uy[0]) / 2], [ux[1], uy[1], ey / h - (ux[1] + uy[1]) / 2]]; t = 'ang';
    }
    return { t, stops: stops.map(([p, c]) => [Math.min(1, Math.max(0, Math.round(p * 1e5) / 1e5)), c]), m: invert(inv) };
  }

  // ---------- fonts ----------
  const fontCache = new Map();
  const GENERIC = { 'sans-serif': 'Arial', serif: 'Times New Roman', monospace: 'Courier New', 'system-ui': 'Segoe UI', '-apple-system': 'Segoe UI', blinkmacsystemfont: 'Segoe UI', 'ui-sans-serif': 'Segoe UI', 'ui-serif': 'Georgia', 'ui-monospace': 'Consolas', cursive: 'Comic Sans MS', fantasy: 'Impact', 'ui-rounded': 'Segoe UI' };
  // Self-hosted names -> the name Figma lists the same font under.
  const ALIAS = { geistsans: 'Geist', geist: 'Geist', geistmono: 'Geist Mono', jetbrainsmono: 'JetBrains Mono', dmsans: 'DM Sans', dmserifdisplay: 'DM Serif Display', dmmono: 'DM Mono', ibmplexsans: 'IBM Plex Sans', ibmplexmono: 'IBM Plex Mono', ptsans: 'PT Sans', ptserif: 'PT Serif', inter: 'Inter', interdisplay: 'Inter', ebgaramond: 'EB Garamond' };
  function hasFont(fam) {
    const probe = 'mmMwWLli10O&@';
    for (const base of ['monospace', 'serif']) {
      cx.font = `72px ${base}`; const a = cx.measureText(probe).width;
      cx.font = `72px "${fam}", ${base}`; if (Math.abs(cx.measureText(probe).width - a) > 0.01) return true;
    }
    return false;
  }
  function families(stack) {
    if (fontCache.has(stack)) return fontCache.get(stack);
    const list = splitTop(stack).map((f) => f.replace(/^["']|["']$/g, '')).filter((f) => !/ fallback$/i.test(f));
    const used = list.filter((f) => GENERIC[f.toLowerCase()] || hasFont(f)), rest = list.filter((f) => !used.includes(f));
    const clean = (f) => {
      if (GENERIC[f.toLowerCase()]) return GENERIC[f.toLowerCase()];
      const n = f.replace(/^__(.+?)_(?:Fallback_)?[0-9a-f]{6}$/i, '$1').replace(/_/g, ' ').replace(/[\s-]*(variable|VF|Var)$/i, '').trim() || f;
      return ALIAS[n.toLowerCase().replace(/[\s-]/g, '')] || (/[\s-]/.test(n) ? n : n.replace(/([a-z])([A-Z])/g, '$1 $2'));
    };
    const out = [...new Set([...used, ...rest].map(clean))].slice(0, 6);
    out.css = (used.length ? used : rest).slice(0, 4).map((f) => GENERIC[f.toLowerCase()] || f); // the names this page's @font-face rules use
    fontCache.set(stack, out);
    return out;
  }

  // ---------- path data -> absolute cubic segments ----------
  function cubics(d) {
    const toks = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
    const out = []; let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lc = null, lq = null;
    const num = () => parseFloat(toks[i++]);
    // Arc flags may be glued to what follows: "a1 1 0 01.5.5"
    const flag = () => { const t = toks[i]; if (t.length > 1 && /^[01]/.test(t)) { toks[i] = t.slice(1); return +t[0]; } i++; return +t; };
    while (i < toks.length) {
      if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
      if (C === 'Z') { out.push(['Z']); x = sx; y = sy; lc = lq = null; continue; }
      if (i >= toks.length) break;
      if (C === 'M') { x = num() + ox; y = num() + oy; sx = x; sy = y; out.push(['M', x, y]); cmd = rel ? 'l' : 'L'; lc = lq = null; } else if (C === 'L' || C === 'H' || C === 'V') { if (C !== 'V') x = num() + ox; if (C !== 'H') y = num() + oy; out.push(['L', x, y]); lc = lq = null; } else if (C === 'C' || C === 'S') {
        let x1, y1; if (C === 'C') { x1 = num() + ox; y1 = num() + oy; } else { x1 = lc ? 2 * x - lc[0] : x; y1 = lc ? 2 * y - lc[1] : y; }
        const x2 = num() + ox, y2 = num() + oy; x = num() + ox; y = num() + oy; out.push(['C', x1, y1, x2, y2, x, y]); lc = [x2, y2]; lq = null;
      } else if (C === 'Q' || C === 'T') {
        let qx, qy; if (C === 'Q') { qx = num() + ox; qy = num() + oy; } else { qx = lq ? 2 * x - lq[0] : x; qy = lq ? 2 * y - lq[1] : y; }
        const nx = num() + ox, ny = num() + oy; out.push(['C', x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y), nx + 2 / 3 * (qx - nx), ny + 2 / 3 * (qy - ny), nx, ny]); x = nx; y = ny; lq = [qx, qy]; lc = null;
      } else if (C === 'A') {
        let rx = Math.abs(num()), ry = Math.abs(num()); const phi = num() * Math.PI / 180, fa = flag(), fs = flag(), nx = num() + ox, ny = num() + oy;
        lc = lq = null;
        if (!rx || !ry) { out.push(['L', nx, ny]); x = nx; y = ny; continue; }
        if (nx === x && ny === y) continue;
        const c = Math.cos(phi), s = Math.sin(phi), dx = (x - nx) / 2, dy = (y - ny) / 2, xp = c * dx + s * dy, yp = -s * dx + c * dy;
        const l = xp * xp / (rx * rx) + yp * yp / (ry * ry); if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
        const f = (fa === fs ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp) / (rx * rx * yp * yp + ry * ry * xp * xp)));
        const cxp = f * rx * yp / ry, cyp = -f * ry * xp / rx, ccx = c * cxp - s * cyp + (x + nx) / 2, ccy = s * cxp + c * cyp + (y + ny) / 2;
        const t1 = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx); let dt = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx) - t1;
        if (fs && dt < 0) dt += 2 * Math.PI; if (!fs && dt > 0) dt -= 2 * Math.PI;
        const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-6)), seg = dt / n, al = 4 / 3 * Math.tan(seg / 4);
        const pt = (a) => [ccx + rx * Math.cos(a) * c - ry * Math.sin(a) * s, ccy + rx * Math.cos(a) * s + ry * Math.sin(a) * c];
        const dv = (a) => [-rx * Math.sin(a) * c - ry * Math.cos(a) * s, -rx * Math.sin(a) * s + ry * Math.cos(a) * c];
        for (let j = 0; j < n; j++) { const a = t1 + j * seg, b = a + seg, p = pt(a), q = pt(b), u = dv(a), v = dv(b); out.push(['C', p[0] + al * u[0], p[1] + al * u[1], q[0] - al * v[0], q[1] - al * v[1], q[0], q[1]]); }
        x = nx; y = ny;
      } else return out;
    }
    return out;
  }
  function shapePath(el) {
    const a = (n) => { const b = el[n]?.baseVal; return b && typeof b.value === 'number' ? b.value : px(el.getAttribute(n)); };
    const tag = el.nodeName.toLowerCase();
    if (tag === 'path') return el.getAttribute('d') || '';
    if (tag === 'line') return `M${a('x1')} ${a('y1')}L${a('x2')} ${a('y2')}`;
    if (tag === 'polyline' || tag === 'polygon') {
      const p = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number); if (p.length < 4) return '';
      let d = `M${p[0]} ${p[1]}`; for (let i = 2; i + 1 < p.length; i += 2) d += `L${p[i]} ${p[i + 1]}`; return d + (tag === 'polygon' ? 'Z' : '');
    }
    if (tag === 'circle' || tag === 'ellipse') {
      const X = a('cx'), Y = a('cy'), rx = tag === 'circle' ? a('r') : a('rx'), ry = tag === 'circle' ? a('r') : a('ry');
      return rx && ry ? `M${X + rx} ${Y}A${rx} ${ry} 0 1 1 ${X - rx} ${Y}A${rx} ${ry} 0 1 1 ${X + rx} ${Y}Z` : '';
    }
    if (tag === 'rect') {
      const X = a('x'), Y = a('y'), W = a('width'), H = a('height'); if (!W || !H) return '';
      let rx = el.hasAttribute('rx') ? a('rx') : a('ry'), ry = el.hasAttribute('ry') ? a('ry') : rx; rx = Math.min(rx, W / 2); ry = Math.min(ry, H / 2);
      return rx ? `M${X + rx} ${Y}H${X + W - rx}A${rx} ${ry} 0 0 1 ${X + W} ${Y + ry}V${Y + H - ry}A${rx} ${ry} 0 0 1 ${X + W - rx} ${Y + H}H${X + rx}A${rx} ${ry} 0 0 1 ${X} ${Y + H - ry}V${Y + ry}A${rx} ${ry} 0 0 1 ${X + rx} ${Y}Z` : `M${X} ${Y}H${X + W}V${Y + H}H${X}Z`;
    }
    return '';
  }

  // ---------- capture ----------
  async function capture(opts = {}) {
    const { autoLayout = true, fetchBytes = null, shoot = null } = opts;
    const root = opts.root || document.documentElement;
    const images = {}, imageKeys = new Map(), warnings = new Set();
    let imgSeq = 0;
    const sx = window.scrollX, sy = window.scrollY;

    // ---- images ----
    const blobToB64 = (blob) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result).split(',')[1] || ''); f.onerror = rej; f.readAsDataURL(blob); });
    const b64ToBlob = (b64, mime) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], { type: mime }); };
    const sniff = (u) => (u[0] === 0x89 && u[1] === 0x50 ? 'image/png' : u[0] === 0xff && u[1] === 0xd8 ? 'image/jpeg' : u[0] === 0x47 && u[1] === 0x49 ? 'image/gif' : u[0] === 0x52 && u[8] === 0x57 ? 'image/webp' : null);
    async function getBlob(url) {
      const m = /^data:([^;,]*)([^,]*),([\s\S]*)$/i.exec(url);
      if (m) return /;base64/i.test(m[2]) ? b64ToBlob(decodeURIComponent(m[3]).replace(/\s/g, ''), m[1] || 'image/png') : new Blob([decodeURIComponent(m[3])], { type: m[1] || 'image/svg+xml' });
      if (fetchBytes && !/^blob:/i.test(url)) { try { const r = await fetchBytes(url); if (r && r.b64) return b64ToBlob(r.b64, r.mime || ''); } catch { /* try the page itself */ } }
      try { const r = await fetch(url); return r.ok ? await r.blob() : null; } catch { return null; }
    }
    function store(b64, mime, w, h) { const id = 'i' + (++imgSeq); images[id] = { mime, b64, w, h }; return { id, w, h }; }
    function storeCanvas(canvas, opaque) { const mime = opaque ? 'image/jpeg' : 'image/png'; return store(canvas.toDataURL(mime, 0.92).split(',')[1], mime, canvas.width, canvas.height); }
    /** -> {id,w,h} for bitmaps, {svg} for vector files, null when it cannot be read. */
    function loadImage(url, filter) {
      const key = url + '|' + (filter || '');
      if (!imageKeys.has(key)) imageKeys.set(key, (async () => {
        let blob = null; try { blob = await getBlob(url); } catch { /* malformed data url */ }
        if (!blob || !blob.size) { warnings.add('Image did not load: ' + url.slice(0, 140)); return null; }
        const kind = sniff(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
        if (!kind && (/svg/.test(blob.type) || /<svg[\s>]/i.test(await blob.slice(0, 4000).text()))) return { svg: await blob.text() };
        const mime = kind || blob.type;
        try {
          const bmp = await createImageBitmap(new Blob([blob], { type: mime })), k = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
          if (!filter && k === 1 && /png|jpeg|gif/.test(mime)) return store(await blobToB64(blob), mime, bmp.width, bmp.height);
          const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
          const g = c.getContext('2d'); if (filter) g.filter = filter; g.drawImage(bmp, 0, 0, c.width, c.height);
          // Photos in formats Figma cannot read go in as JPEG, unless something in them is transparent.
          let opaque = mime === 'image/jpeg'; if (!opaque && c.width * c.height > 150000) { const a = g.getImageData(0, 0, c.width, c.height).data; opaque = true; for (let i = 3; i < a.length; i += 4) if (a[i] < 255) { opaque = false; break; } }
          return storeCanvas(c, opaque);
        } catch { warnings.add('Image format not supported: ' + url.slice(0, 140)); return null; }
      })());
      return imageKeys.get(key);
    }
    /** The web font files behind this text, so the letters arrive in Figma as the page drew them. */
    async function webFonts(runs) {
      const need = new Map(); // css family -> { chars, styles }
      for (const r of runs) for (const c of r.f.css || []) {
        const k = c.toLowerCase(); if (!need.has(k)) need.set(k, { chars: new Set(), styles: new Map() });
        const e = need.get(k); e.styles.set(r.f.w + '/' + r.f.it, r.f); for (const ch of r.s + r.s.toUpperCase() + (r.tc === 'LOWER' ? r.s.toLowerCase() : '')) e.chars.add(ch.codePointAt(0));
      }
      const rules = [], seen = new Set();
      const walk = async (list, base) => {
        for (const r of list) {
          if (r.type === 5) rules.push({ st: r.style, base });
          else if (r.type === 3) await sheet(r.styleSheet, new URL(r.href, base).href);
          else if (r.cssRules && r.type !== 1) await walk(r.cssRules, base);
        }
      };
      const sheet = async (s, href) => {
        if (s && s.disabled) return;
        let list = null; try { list = s && s.cssRules; } catch { /* another site's file, read below */ }
        if (list) return walk(list, (s && s.href) || href || document.baseURI);
        if (!href || seen.has(href)) return; seen.add(href);
        try {
          const b = await getBlob(href), css = b ? await b.text() : '', c = new CSSStyleSheet(); if (!css) return;
          for (const m of css.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/g)) await sheet(null, new URL(m[1], href).href);
          c.replaceSync(css.replace(/@import[^;]+;/g, '')); await walk(c.cssRules, href);
        } catch { /* ignore */ }
      };
      for (const s of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) await sheet(s, s.href);
      const num = (v, d) => (v === 'normal' || !v ? d : v === 'bold' ? 700 : parseFloat(v));
      const faces = [];
      for (const { st, base } of rules) {
        const g = (p) => st.getPropertyValue(p).trim(), fam = g('font-family').replace(/^["']|["']$/g, ''), e = need.get(fam.toLowerCase()); if (!e) continue;
        const urls = [...g('src').matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)\s*(?:format\(\s*["']?([\w-]+))?/g)].map((m) => ({ u: m[1] || m[2] || m[3], k: (m[4] || '') + ' ' + (m[1] || m[2] || m[3]).slice(0, 300) })).filter((x) => !/embedded-opentype|^svg|\.eot|\.svg/i.test(x.k));
        const src = urls.find((x) => /woff2/i.test(x.k)) || urls[0]; if (!src) continue;
        const w = g('font-weight').split(/\s+/), lo = num(w[0], 400), hi = w[1] ? num(w[1], lo) : lo;
        const ur = g('unicode-range') ? g('unicode-range').split(',').map((x) => { const [a, b] = x.trim().replace(/^u\+/i, '').split('-'); return [parseInt(a.replace(/\?/g, '0'), 16), parseInt((b || a).replace(/\?/g, 'f'), 16)]; }) : null;
        faces.push({ fam: fam.toLowerCase(), lo, hi, it: /italic|oblique/.test(g('font-style')), ur, url: src.u.startsWith('data:') ? src.u : new URL(src.u, base).href });
      }
      const pick = new Set();
      for (const [fam, e] of need) for (const f of e.styles.values()) {
        let c = faces.filter((x) => x.fam === fam); if (c.some((x) => x.it === f.it)) c = c.filter((x) => x.it === f.it); if (!c.length) continue;
        // CSS weight matching: 400-500 look at each other first, lighter ones go down, bolder ones go up.
        const cost = (x) => { if (x.lo <= f.w && x.hi >= f.w) return 0; const d = x.lo > f.w ? x.lo - f.w : x.hi - f.w; return f.w > 500 ? (d > 0 ? d : 2000 - d) : f.w >= 400 ? (d > 0 && x.lo <= 500 ? d : d < 0 ? 1000 - d : 3000 + d) : d < 0 ? -d : 2000 + d; };
        const best = Math.min(...c.map(cost));
        for (const x of c) if (cost(x) === best && (!x.ur || x.ur.some(([a, b]) => [...e.chars].some((p) => p >= a && p <= b)))) pick.add(x);
      }
      const files = {}, ids = new Map(), out = [];
      await Promise.all([...new Set([...pick].map((x) => x.url))].map(async (u) => { const b = await getBlob(u).catch(() => null); if (b && b.size) { const id = 'f' + (ids.size + 1); ids.set(u, id); files[id] = await blobToB64(b); } }));
      for (const x of pick) if (ids.has(x.url)) { const { url, ...rest } = x; out.push({ ...rest, file: ids.get(url) }); }
      return { faces: out, files };
    }
    async function shot(x, y, w, h) {
      if (!shoot || w < 1 || h < 1) return null;
      try { const r = await shoot({ x: x + sx, y: y + sy, w, h }); if (r && r.b64) return store(r.b64, r.mime, w, h); } catch { /* ignore */ }
      return null;
    }
    function rasterUrl(url, W, H) {
      return new Promise((res) => {
        const im = new Image(), t = setTimeout(() => res(null), 4000);
        im.onload = () => { clearTimeout(t); try { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(im, 0, 0, W, H); res(storeCanvas(c)); } catch { res(null); } };
        im.onerror = () => { clearTimeout(t); res(null); };
        im.src = url;
      });
    }
    const svgUrl = (s) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
    const rasterSvg = (text, w, h) => { const s = Math.min(3, 4096 / Math.max(w, h)); return rasterUrl(svgUrl(text), Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))); };
    async function cssTile(bg, w, h) {
      const W = Math.max(1, Math.round(w * 4)), H = Math.max(1, Math.round(h * 4)); if (W > 4096 || H > 4096) return null;
      const css = bg.replace(/(-?[\d.]+)px/g, (_, n) => n * 4 + 'px').replace(/"/g, "'").replace(/&/g, '&amp;');
      return rasterUrl(svgUrl(`<svg xmlns="${SVGNS}" width="${W}" height="${H}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${W}px;height:${H}px;background:${css}"></div></foreignObject></svg>`), W, H);
    }

    // ---- paints ----
    const imgFill = (id, box, d) => {
      const m = [[box.w / d.w, 0, -d.x / d.w], [0, box.h / d.h, -d.y / d.h]].map((r) => r.map((v) => Math.round(v * 1e6) / 1e6));
      const centred = Math.abs(m[0][2] * 2 + m[0][0] - 1) < 0.01 && Math.abs(m[1][2] * 2 + m[1][1] - 1) < 0.01;
      return { t: 'img', id, mode: centred && (m[0][0] > 0.995 || m[1][1] > 0.995) && Math.abs(d.w / d.h - d.iw / d.ih) < 0.01 * d.w / d.h ? 'FILL' : 'CROP', m };
    };
    const lenOf = (tok, box, img, k = 1) => {
      if (/%$/.test(tok)) return parseFloat(tok) / 100 * (box - img);
      const m = /calc\((-?[\d.]+)%\s*([+-])\s*(-?[\d.]+)px\)/.exec(tok);
      return m ? m[1] / 100 * (box - img) + (m[2] === '-' ? -1 : 1) * m[3] * k : px(tok) * k;
    };

    /** Background layers, bottom first. `extra` collects layers that need a rectangle of their own. */
    async function backgrounds(cs, w, h, k, extra) {
      const fills = [], bg = color(cs.backgroundColor);
      if (visible(bg)) fills.push(solid(bg));
      if (cs.backgroundImage === 'none') return fills;
      const layers = splitTop(cs.backgroundImage), sizes = splitTop(cs.backgroundSize), poss = splitTop(cs.backgroundPosition), reps = splitTop(cs.backgroundRepeat);
      for (let i = layers.length - 1; i >= 0; i--) {
        const size = sizes[i % sizes.length] || 'auto', pos = splitTop(poss[i % poss.length] || '0% 0%', ' '), once = /no-repeat/.test(reps[i % reps.length] || '');
        const place = (iw, ih) => {
          let dw, dh; const s = size.split(/\s+/);
          if (size === 'cover' || size === 'contain') { const f = (size === 'cover' ? Math.max : Math.min)(w / iw, h / ih); dw = iw * f; dh = ih * f; } else {
            const v = (t, full) => (!t || t === 'auto' ? null : /%$/.test(t) ? parseFloat(t) / 100 * full : px(t) * k);
            dw = v(s[0], w); dh = v(s[1], h);
            if (dw === null && dh === null) { dw = iw; dh = ih; } else if (dw === null) dw = dh * iw / ih; else if (dh === null) dh = dw * ih / iw;
          }
          return { x: lenOf(pos[0], w, dw, k), y: lenOf(pos[1] || '50%', h, dh, k), w: dw, h: dh, iw, ih };
        };
        if (/gradient\(/.test(layers[i])) {
          if (/^(auto|cover|contain|100%( 100%| auto)?)$/.test(size)) { const g = gradient(layers[i], w, h); if (g) fills.push(g); continue; }
          const d = place(w, h), g = gradient(layers[i], d.w, d.h); if (!g || d.w <= 0 || d.h <= 0) continue;
          if (once) { extra.push({ t: 'rect', n: 'background', x: d.x, y: d.y, w: d.w, h: d.h, fills: [g] }); continue; }
          const tile = await cssTile(layers[i], d.w, d.h); // dots, grids: one tile as a picture, repeated
          fills.push(tile ? { t: 'img', id: tile.id, mode: 'TILE', s: d.w / tile.w } : g);
          continue;
        }
        const u = /url\((?:"([^"]*)"|'([^']*)'|([^'")]+))\)/.exec(layers[i]); if (!u) continue;
        let href; try { href = new URL(u[1] ?? u[2] ?? u[3], document.baseURI).href; } catch { continue; }
        const img = await loadImage(href); if (!img) continue;
        if (img.svg) {
          const v = svgFile(img.svg); if (!v) continue; const d = place(v.w, v.h);
          if (once || (d.w >= w - 1 && d.h >= h - 1)) { const n = await svgNode(v.el, d.w, d.h, 'background svg'); if (n) extra.push({ ...n, x: d.x, y: d.y }); } else { const t = await rasterSvg(img.svg, d.w, d.h); if (t) fills.push({ t: 'img', id: t.id, mode: 'TILE', s: d.w / t.w }); }
          continue;
        }
        const d = place(img.w, img.h); if (d.w <= 0 || d.h <= 0) continue;
        if (d.x <= 0.6 && d.y <= 0.6 && d.x + d.w >= w - 0.6 && d.y + d.h >= h - 0.6) fills.push(imgFill(img.id, { w, h }, d));
        else if (once) extra.push({ t: 'rect', n: 'background image', x: d.x, y: d.y, w: d.w, h: d.h, fills: [{ t: 'img', id: img.id, mode: 'FILL' }] });
        else fills.push({ t: 'img', id: img.id, mode: 'TILE', s: d.w / img.w });
      }
      return fills;
    }
    function shadows(str, k, text) {
      if (!str || str === 'none') return [];
      return splitTop(str).map((s) => {
        const toks = splitTop(s, ' '), isLen = (t) => /^-?[\d.]+(e-?\d+)?(px)?$/.test(t);
        const c = color(toks.find((t) => t !== 'inset' && !isLen(t))) || [0, 0, 0, 1], n = toks.filter(isLen).map((t) => px(t) * k);
        return visible(c) && (n[0] || n[1] || n[2] || n[3]) ? { t: toks.includes('inset') ? 'inner' : 'drop', x: r2(n[0] || 0), y: r2(n[1] || 0), b: r2(n[2] || 0), s: text ? 0 : r2(n[3] || 0), c } : null;
      }).filter(Boolean).reverse();
    }
    function filters(cs, k) {
      const fx = [], f = cs.filter, b = cs.backdropFilter; let m;
      if (f && f !== 'none') {
        if ((m = /blur\(([\d.]+)px\)/.exec(f)) && +m[1]) fx.push({ t: 'blur', b: r2(m[1] * k * 2) });
        for (const part of splitTop(f, ' ')) if ((m = /^drop-shadow\(([\s\S]+)\)$/.exec(part))) fx.push(...shadows(m[1], k, true));
      }
      if (b && b !== 'none' && (m = /blur\(([\d.]+)px\)/.exec(b)) && +m[1]) fx.push({ t: 'bgblur', b: r2(m[1] * k * 2) });
      return fx;
    }
    function radii(cs, w, h, k) {
      const one = (v) => { const [a, b] = v.split(/\s+/), p = (t, d) => (/%$/.test(t) ? parseFloat(t) / 100 * d : px(t) * k); return Math.min(p(a, w), p(b || a, h)); };
      let r = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(one);
      const f = Math.min(1, w / (r[0] + r[1] || 1), w / (r[2] + r[3] || 1), h / (r[0] + r[3] || 1), h / (r[1] + r[2] || 1));
      r = r.map((v) => r2(v * f));
      return r.some((v) => v > 0) ? r : null;
    }
    function borders(cs, k) {
      const sides = SIDES.map((n) => { const st = cs[`border${n}Style`], c = color(cs[`border${n}Color`]); return { w: visible(c) && st !== 'none' && st !== 'hidden' ? px(cs[`border${n}Width`]) * k : 0, c, st }; });
      const on = sides.filter((b) => b.w > 0);
      return on.length ? { same: on.every((b) => b.c.join() === on[0].c.join()), sides, style: on[0].st, c: on[0].c } : null;
    }
    const clipsText = (cs) => /text/.test(cs.webkitBackgroundClip || cs.backgroundClip || '');
    const BLEND = new Set(['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity']);
    async function paintBox(node, cs, w, h, k) {
      const extra = [], fills = clipsText(cs) ? [] : await backgrounds(cs, w, h, k, extra);
      if (fills.length) node.fills = fills;
      const r = radii(cs, w, h, k); if (r) node.r = r;
      const b = borders(cs, k);
      // Unstyled form controls: the CSS says 2px inset/outset, Chrome paints a thin grey line.
      if (b && b.same && /inset|outset/.test(b.style) && cs.appearance && cs.appearance !== 'none' && /^rgb\((2[3-5]\d), \1, \1\)$/.test(cs.backgroundColor)) { node.stroke = { c: [0.4627, 0.4627, 0.4627, 1], w: [k, k, k, k], style: 'solid' }; const z = (b.style === 'outset' ? 3 : 2) * k; node.r = node.r || [z, z, z, z]; }
      else if (b && b.same) node.stroke = { c: b.c, w: b.sides.map((s) => r2(s.w)), style: b.style };
      else if (b) b.sides.forEach((s, i) => {
        if (!s.w) return;
        const q = [{ x: 0, y: 0, w, h: s.w }, { x: w - s.w, y: 0, w: s.w, h }, { x: 0, y: h - s.w, w, h: s.w }, { x: 0, y: 0, w: s.w, h }][i];
        extra.push({ t: 'rect', n: 'border ' + SIDES[i].toLowerCase(), ...q, fills: [solid(s.c)] });
      });
      const ol = px(cs.outlineWidth) * k, oc = color(cs.outlineColor);
      if (!/none|auto/.test(cs.outlineStyle) && ol > 0 && visible(oc)) { if (!node.stroke) node.stroke = { c: oc, w: [ol, ol, ol, ol], style: cs.outlineStyle, out: true }; else node.fx = [...(node.fx || []), { t: 'drop', x: 0, y: 0, b: 0, s: r2(ol), c: oc }]; }
      const fx = [...shadows(cs.boxShadow, k), ...filters(cs, k)]; if (fx.length) node.fx = [...(node.fx || []), ...fx];
      const op = parseFloat(cs.opacity); if (op < 1) node.op = r2(op);
      if (BLEND.has(cs.mixBlendMode)) node.blend = cs.mixBlendMode.replace('-', '_').toUpperCase();
      return extra;
    }
    const hasBox = (cs) => visible(color(cs.backgroundColor)) || (cs.backgroundImage !== 'none' && !clipsText(cs)) || cs.boxShadow !== 'none' || !!borders(cs, 1);

    // ---- svg ----
    function svgFile(text) {
      let el = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
      if (!el || el.nodeName.toLowerCase() !== 'svg') return null;
      el = document.importNode(el, true);
      el.querySelectorAll('script,foreignObject').forEach((n) => n.remove());
      const vb = (el.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
      const size = (n, i, d) => { const v = el.getAttribute(n); return v && !/%/.test(v) ? px(v) : vb[i] || d; };
      const w = size('width', 2, 300) || 1, h = size('height', 3, 150) || 1;
      if (vb.length !== 4) el.setAttribute('viewBox', `0 0 ${w} ${h}`);
      return { el, w, h };
    }
    const SVG_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'stop-color', 'stop-opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'letter-spacing', 'clip-rule'];
    function mountSvg(el, w, h) {
      const host = document.createElement('h2f-probe');
      host.style.cssText = 'position:absolute!important;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none';
      const c = el.cloneNode(true); c.setAttribute('width', w); c.setAttribute('height', h); c.removeAttribute('style'); c.removeAttribute('class');
      c.style.cssText = `width:${w}px!important;height:${h}px!important;max-width:none!important;max-height:none!important;display:block!important;transform:none!important`;
      host.appendChild(c); document.body.appendChild(host);
      return { c, done: () => host.remove() };
    }
    /** Standalone copy of an svg with every style written as an attribute. `tint` recolours masks. */
    function flattenSvg(el, w, h, tint) {
      const out = el.cloneNode(true), src = [el, ...el.querySelectorAll('*')], dst = [out, ...out.querySelectorAll('*')], dead = [];
      src.forEach((s, i) => {
        const d = dst[i], cs = getComputedStyle(s);
        if (/^(script|foreignObject|style|title|desc|metadata|animate|animateTransform|animateMotion|set)$/i.test(s.nodeName)) { dead.push(d); return; }
        if (cs.display === 'none' && s !== el && !s.closest('defs,symbol,clipPath,mask,pattern,linearGradient,radialGradient')) { dead.push(d); return; }
        const cur = color(cs.color) || [0, 0, 0, 1], done = new Set();
        for (const p of SVG_PROPS) {
          let v = cs.getPropertyValue(p);
          if (!v || done.has(p) || (p === 'opacity' && s === el) || (v === 'none' && p === 'stroke-dasharray')) continue;
          if (/^(fill|stroke|stop-color)$/.test(p) && v !== 'none' && !/^url/.test(v)) {
            const c = /currentcolor/i.test(v) ? cur : color(v); if (!c) continue;
            const t = tint && visible(c) ? tint : c;
            d.setAttribute(p, visible(c) ? toHex(t) : 'none');
            if (t[3] < 1 && visible(c)) { const o = p === 'stop-color' ? 'stop-opacity' : p + '-opacity'; d.setAttribute(o, r2(t[3] * parseFloat(cs.getPropertyValue(o) || 1))); done.add(o); }
            continue;
          }
          if (/^url/.test(v)) v = v.replace(/url\(["']?[^#"')]*#([^"')]+)["']?\)/, 'url(#$1)');
          d.setAttribute(p, v.replace(/px\b/g, ''));
        }
        if (s !== el && cs.transform !== 'none' && !s.hasAttribute('transform')) {
          try {
            const bb = s.getBBox(), fb = cs.transformBox === 'fill-box', o = cs.transformOrigin.split(' ').map(px), ox = o[0] + (fb ? bb.x : 0), oy = o[1] + (fb ? bb.y : 0);
            const t = new DOMMatrix().translate(ox, oy).multiply(new DOMMatrix(cs.transform)).translate(-ox, -oy); d.setAttribute('transform', `matrix(${[t.a, t.b, t.c, t.d, t.e, t.f].join(' ')})`);
          } catch { /* not rendered */ }
        }
        d.removeAttribute('class'); d.removeAttribute('style');
        for (const a of [...d.attributes]) if (/^(on|data-)/.test(a.name)) d.removeAttribute(a.name);
      });
      dead.forEach((n) => n.remove());
      // <use> -> real shapes, so nothing points outside the file.
      for (let pass = 0; pass < 4; pass++) for (const u of [...out.querySelectorAll('use')]) {
        const href = u.getAttribute('href') || u.getAttribute('xlink:href') || '', id = href.startsWith('#') ? href.slice(1) : '';
        const ref = id ? out.querySelector('#' + CSS.escape(id)) || document.getElementById(id) : null;
        if (!ref) { u.remove(); if (href) warnings.add('SVG sprite file not found: ' + href.slice(0, 100)); continue; }
        const g = document.createElementNS(SVGNS, 'g');
        for (const a of [...u.attributes]) if (!/href|^x$|^y$|^width$|^height$/.test(a.name)) g.setAttribute(a.name, a.value);
        let t = u.getAttribute('transform') || ''; const x = px(u.getAttribute('x')), y = px(u.getAttribute('y')); if (x || y) t += ` translate(${x} ${y})`;
        if (ref.nodeName.toLowerCase() === 'symbol') {
          const vb = (ref.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
          if (vb.length === 4) {
            if (!out.getAttribute('viewBox')) out.setAttribute('viewBox', `0 0 ${w} ${h}`);
            const ov = out.getAttribute('viewBox').trim().split(/[\s,]+/).map(Number), dim = (n, f) => { const v = u.getAttribute(n); return v && !/%/.test(v) ? px(v) : f; };
            const W = dim('width', ov[2]), H = dim('height', ov[3]), f = Math.min(W / vb[2], H / vb[3]);
            t += ` translate(${(W - vb[2] * f) / 2} ${(H - vb[3] * f) / 2}) scale(${f}) translate(${-vb[0]} ${-vb[1]})`;
          }
          for (const a of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin']) { const v = ref.getAttribute(a); if (v && !/currentcolor/i.test(v)) g.setAttribute(a, v); else if (v) g.setAttribute(a, toHex(color(getComputedStyle(el).color) || [0, 0, 0])); }
          [...ref.childNodes].forEach((c) => g.appendChild(document.importNode(c, true)));
        } else { const c = document.importNode(ref, true); c.removeAttribute('id'); g.appendChild(c); }
        const ink = toHex(tint || color(getComputedStyle(el).color) || [0, 0, 0]);
        g.querySelectorAll('*').forEach((c) => {
          for (const d of (c.getAttribute('style') || '').split(';')) { const [pn, pv] = d.split(':'); if (pv && SVG_PROPS.includes(pn.trim())) c.setAttribute(pn.trim(), pv.trim()); }
          c.removeAttribute('style'); c.removeAttribute('class');
          for (const p of ['fill', 'stroke']) if (/currentcolor/i.test(c.getAttribute(p) || '')) c.setAttribute(p, ink);
        });
        if (t.trim()) g.setAttribute('transform', t.trim());
        u.replaceWith(g);
      }
      if (!out.getAttribute('viewBox')) out.setAttribute('viewBox', `0 0 ${r2(w)} ${r2(h)}`);
      out.setAttribute('width', r2(w)); out.setAttribute('height', r2(h));
      for (const a of ['x', 'y', 'opacity']) out.removeAttribute(a);
      return out;
    }
    /** Shapes of a mounted svg in its own pixel space, or null when only a picture can keep it. */
    function vectors(svg) {
      const out = [], rr = svg.getBoundingClientRect(), f3 = (v) => Math.round(v * 1000) / 1000;
      if (svg.querySelector('text,image')) return null;
      for (const el of svg.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon')) {
        if (el.closest('defs,symbol,clipPath,mask,pattern,marker')) continue;
        let op = 1; for (let p = el; p && p !== svg; p = p.parentElement) { op *= parseFloat(getComputedStyle(p).opacity); if (p.getAttribute('filter') || p.getAttribute('mask')) return null; }
        const cs = getComputedStyle(el); let bad = false;
        const paint = (name) => {
          const v = cs.getPropertyValue(name); if (!v || v === 'none') return null;
          const o = parseFloat(cs.getPropertyValue(name + '-opacity') || 1), u = /^url\(["']?[^#]*#([^"')]+)/.exec(v);
          if (!u) { const c = color(v); return c && c[3] * o > 0.003 ? solid([c[0], c[1], c[2], r2(c[3] * o)]) : null; }
          const g = svg.querySelector('#' + CSS.escape(u[1])); if (!g) return null;
          if (!/gradient/i.test(g.nodeName)) { bad = true; return null; }
          const href = g.getAttribute('href') || g.getAttribute('xlink:href'), from = g.querySelector('stop') ? g : href && svg.querySelector('#' + CSS.escape(href.slice(1)));
          const stops = from ? [...from.querySelectorAll('stop')].map((s) => { const q = getComputedStyle(s), c = color(q.stopColor) || [0, 0, 0, 1], off = s.getAttribute('offset') || '0'; return [Math.min(1, Math.max(0, /%/.test(off) ? parseFloat(off) / 100 : +off || 0)), [c[0], c[1], c[2], r2(c[3] * parseFloat(q.stopOpacity || 1) * o)]]; }) : [];
          return !stops.length ? null : stops.length === 1 ? solid(stops[0][1]) : { grad: g, stops };
        };
        const fill = paint('fill'), stroke = paint('stroke'); if (bad) return null;
        const d = shapePath(el), P = d && (fill || stroke) ? el.getScreenCTM() : null; if (!P) continue;
        const ox = P.e - rr.left, oy = P.f - rr.top;
        const seg = cubics(d).map((s) => { const o = [s[0]]; for (let i = 1; i < s.length; i += 2) o.push(P.a * s[i] + P.c * s[i + 1] + ox, P.b * s[i] + P.d * s[i + 1] + oy); return o; });
        if (seg.length < 2) continue;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, X = 0, Y = 0;
        const add = (a, b) => { x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); };
        for (const s of seg) {
          if (s[0] === 'Z') continue;
          if (s[0] === 'C') for (let i = 1; i < 16; i++) { const t = i / 16, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t; add(a * X + b * s[1] + c * s[3] + e * s[5], a * Y + b * s[2] + c * s[4] + e * s[6]); }
          X = s[s.length - 2]; Y = s[s.length - 1]; add(X, Y);
        }
        const w = x1 - x0, h = y1 - y0;
        const real = (p) => {
          if (!p || !p.grad) return p;
          const g = p.grad, n = (a, def) => { const v = g.getAttribute(a); return v === null ? def : /%/.test(v) ? parseFloat(v) / 100 : +v; };
          let M = new DOMMatrix([P.a, P.b, P.c, P.d, ox, oy]);
          if (g.getAttribute('gradientUnits') !== 'userSpaceOnUse') { const b = el.getBBox(); M = M.multiply(new DOMMatrix([b.width, 0, 0, b.height, b.x, b.y])); }
          const gt = g.gradientTransform?.baseVal?.consolidate()?.matrix; if (gt) M = M.multiply(new DOMMatrix([gt.a, gt.b, gt.c, gt.d, gt.e, gt.f]));
          const T = (a, b) => [((M.a * a + M.c * b + M.e) - x0) / (w || 1), ((M.b * a + M.d * b + M.f) - y0) / (h || 1)];
          if (/linear/i.test(g.nodeName)) {
            const ax = n('x1', 0), ay = n('y1', 0), bx = n('x2', 1), by = n('y2', 0), s = T(ax, ay), e = T(bx, by), q = T(ax - (by - ay), ay + (bx - ax)), uy = [q[0] - s[0], q[1] - s[1]];
            return { t: 'lin', stops: p.stops, m: invert([[e[0] - s[0], uy[0], s[0] - uy[0] / 2], [e[1] - s[1], uy[1], s[1] - uy[1] / 2]]) };
          }
          const gx = n('cx', 0.5), gy = n('cy', 0.5), R = n('r', 0.5), c = T(gx, gy), a = T(gx + R, gy), b = T(gx, gy + R), u = [2 * (a[0] - c[0]), 2 * (a[1] - c[1])], v = [2 * (b[0] - c[0]), 2 * (b[1] - c[1])];
          return { t: 'rad', stops: p.stops, m: invert([[u[0], v[0], c[0] - (u[0] + v[0]) / 2], [u[1], v[1], c[1] - (u[1] + v[1]) / 2]]) };
        };
        const sw = px(cs.strokeWidth) * Math.sqrt(Math.abs(P.a * P.d - P.b * P.c));
        const v = { n: el.id || el.nodeName.toLowerCase(), x: f3(x0), y: f3(y0), w: f3(w), h: f3(h), p: seg.map((s) => s.map((c, i) => (i === 0 ? c : f3(c - (i % 2 ? x0 : y0))))), fill: real(fill), rule: cs.fillRule === 'evenodd' ? 'ODD' : 'NONZERO' };
        if (stroke && sw > 0) { v.stroke = real(stroke); v.sw = r2(sw); v.cap = cs.strokeLinecap; v.join = cs.strokeLinejoin; if (cs.strokeDasharray !== 'none') v.dash = cs.strokeDasharray.split(/[\s,]+/).map((n) => r2(px(n) * sw / (px(cs.strokeWidth) || 1))); }
        if (op < 1) v.op = r2(op);
        out.push(v); if (out.length > 1500) return null;
      }
      return out;
    }
    async function svgNode(el, w, h, name, tint) {
      if (w < 0.5 || h < 0.5) return null;
      const live = el.isConnected ? null : mountSvg(el, w, h), flat = flattenSvg(live ? live.c : el, w, h, tint);
      if (live) live.done();
      const m = mountSvg(flat, w, h); let vec = null; try { vec = vectors(m.c); } catch { /* picture below */ } m.done();
      const text = new XMLSerializer().serializeToString(flat), node = { t: 'svg', n: name || 'svg', x: 0, y: 0, w, h, svg: text };
      if (vec) { if (!vec.length) return null; node.vec = vec; } else { const r = await rasterSvg(text, w, h); if (r) node.img = r.id; }
      return node;
    }

    // ---- text ----
    const wsOf = (cs) => cs.whiteSpaceCollapse || cs.whiteSpace;
    const isPre = (cs) => /^(pre|pre-wrap|preserve|break-spaces)$/.test(wsOf(cs));
    function textStyle(el, k, clipFill) {
      const cs = getComputedStyle(el), c = color(cs.webkitTextFillColor) || color(cs.color) || [0, 0, 0, 1];
      const fam = families(cs.fontFamily), run = { f: { fam, css: fam.css, w: parseInt(cs.fontWeight, 10) || 400, it: /italic|oblique/.test(cs.fontStyle), sz: r2(px(cs.fontSize) * k) }, fills: clipFill || (visible(c) ? [solid(c)] : []) };
      run.lh = cs.lineHeight === 'normal' ? null : r2(px(cs.lineHeight) * k);
      const ls = cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing) * k; if (ls) run.ls = r2(ls);
      let dec = ''; for (let p = el; p; p = p.parentElement) { const q = getComputedStyle(p); if (q.textDecorationLine && q.textDecorationLine !== 'none') { dec = q.textDecorationLine; break; } if (q.display !== 'inline') break; }
      if (/underline/.test(dec)) run.dec = 'UNDERLINE'; else if (/line-through/.test(dec)) run.dec = 'STRIKETHROUGH';
      const tc = /small-caps/.test(cs.fontVariantCaps) ? 'SMALL_CAPS' : { uppercase: 'UPPER', lowercase: 'LOWER', capitalize: 'TITLE' }[cs.textTransform]; if (tc) run.tc = tc;
      const a = el.closest('a[href]'); if (a && /^https?:/.test(a.href) && !/(^|\.)localhost$/.test(a.hostname)) run.href = a.href;
      return { run, cs };
    }
    const runKey = (r) => JSON.stringify([r.f, r.lh, r.ls, r.dec, r.tc, r.fills, r.href]);
    const hostOf = (n) => n.parentElement || n.getRootNode().host;

    /** Text lines covered by these text nodes, in viewport coordinates. */
    function linesOf(nodes) {
      const rects = [];
      for (const n of nodes) { const rg = document.createRange(); rg.selectNodeContents(n); for (const q of rg.getClientRects()) if (q.width > 0.01 && q.height > 0.5) rects.push(q); }
      rects.sort((a, b) => a.top - b.top || a.left - b.left);
      const lines = [];
      for (const q of rects) {
        const l = lines.find((L) => Math.min(L.bottom, q.bottom) - Math.max(L.top, q.top) > 0.6 * Math.min(L.bottom - L.top, q.height)), mid = (q.top + q.bottom) / 2;
        if (!l) { lines.push({ left: q.left, right: q.right, top: q.top, bottom: q.bottom, big: q.height, mid }); continue; }
        l.left = Math.min(l.left, q.left); l.right = Math.max(l.right, q.right); if (q.height > l.big) { l.big = q.height; l.mid = mid; } l.top = Math.min(l.top, q.top); l.bottom = Math.max(l.bottom, q.bottom);
      }
      return lines;
    }
    /** Text as drawn: collapsed white space plus the style of every run. `items` are text nodes or 'br'. */
    function collect(items, k, clipFill) {
      const runs = []; let last = '\n', pre = false;
      for (const it of items) {
        if (it === 'br') { if (runs.length) runs[runs.length - 1].s = runs[runs.length - 1].s.replace(/ $/, '') + '\n'; last = '\n'; continue; }
        const { run, cs } = textStyle(hostOf(it), k, clipFill);
        let s = it.data.replace(/[\u200B\u00AD\uFEFF]/g, '');
        if (isPre(cs)) { pre = true; s = s.replace(/\r\n?/g, '\n').replace(/\t/g, ' '.repeat(Math.min(8, parseInt(cs.tabSize, 10) || 4))); } else if (/pre-line|preserve-breaks/.test(wsOf(cs))) s = s.replace(/[ \t]*\r?\n[ \t]*/g, '\n').replace(/[ \t]+/g, ' ');
        else { s = s.replace(/[ \t\r\n\f]+/g, ' '); if (/[ \n]/.test(last)) s = s.replace(/^ /, ''); }
        if (!s) continue;
        last = s[s.length - 1];
        const key = runKey(run), prev = runs[runs.length - 1];
        if (prev && prev.key === key) prev.s += s; else runs.push({ s, ...run, key });
      }
      while (runs.length) { const l = runs[runs.length - 1]; l.s = l.s.replace(/\s+$/, ''); if (l.s) break; runs.pop(); }
      while (runs.length) { runs[0].s = runs[0].s.replace(pre ? /^\n+/ : /^[ \n]+/, ''); if (runs[0].s) break; runs.shift(); }
      runs.forEach((r) => delete r.key);
      return runs;
    }
    /** Icon fonts do not exist in Figma, so their glyphs become sharp transparent pictures. */
    function drawGlyph(str, cs, q, k) {
      if (q.width < 1 || q.height < 1) return null;
      const s = 4, c = document.createElement('canvas'); c.width = Math.ceil(q.width * s); c.height = Math.ceil(q.height * s);
      const g = c.getContext('2d'); g.scale(s, s); g.font = `${cs.fontStyle} ${cs.fontWeight} ${px(cs.fontSize) * k}px ${cs.fontFamily}`; g.fillStyle = cs.webkitTextFillColor || cs.color; g.textBaseline = 'alphabetic';
      const m = g.measureText(str); g.fillText(str, (q.width - m.width) / 2, q.height / 2 + (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2);
      return { t: 'rect', n: 'icon', x: q.left, y: q.top, w: q.width, h: q.height, fills: [{ t: 'img', id: storeCanvas(c).id, mode: 'FILL' }] };
    }
    const blockOf = (el) => { let p = el; while (/^(inline|contents)$/.test(getComputedStyle(p).display) && p.parentElement) p = p.parentElement; return p; };
    function contentBox(el, k) {
      const q = el.getBoundingClientRect(), cs = getComputedStyle(el);
      return { left: q.left + (px(cs.borderLeftWidth) + px(cs.paddingLeft)) * k, right: q.right - (px(cs.borderRightWidth) + px(cs.paddingRight)) * k };
    }
    async function textNodes(items, host, k, sole) {
      const nodes = items.filter((i) => i !== 'br' && i.data.trim()); if (!nodes.length) return [];
      const first = hostOf(nodes[0]) || host, fcs = getComputedStyle(first);
      if (fcs.visibility !== 'visible' || px(fcs.fontSize) < 0.5) return [];
      const all = nodes.map((n) => n.data).join('').trim();
      if (PUA.test(all) || (ICON_FONT.test((splitTop(fcs.fontFamily)[0] || '').replace(/["']/g, '')) && all.length < 40)) {
        const rg = document.createRange(); rg.selectNodeContents(nodes[0]); const g = drawGlyph(all, fcs, rg.getBoundingClientRect(), k); return g ? [g] : [];
      }
      let clipFill = null;
      for (let p = first; p && p !== document.body; p = p.parentElement) {
        const q = getComputedStyle(p);
        if (clipsText(q)) { const b = p.getBoundingClientRect(), f = await backgrounds(q, b.width, b.height, k, []); if (f.length) clipFill = f; break; }
        if (!/^inline/.test(q.display) && p !== first) break;
      }
      const lines = linesOf(isPre(fcs) ? items.filter((i) => i !== 'br') : nodes); if (!lines.length) return []; // in code, indents are part of the text
      const block = blockOf(first), bcs = getComputedStyle(block), box = contentBox(block, k), ta = bcs.textAlign, rtl = bcs.direction === 'rtl';
      const al = /center/.test(ta) ? 'CENTER' : /right/.test(ta) || (ta === 'end' && !rtl) || (ta === 'start' && rtl) ? 'RIGHT' : ta === 'justify' ? 'JUSTIFIED' : 'LEFT';
      const build = (runs, L) => {
        if (!runs.length) return null;
        const left = Math.min(...L.map((l) => l.left)), right = Math.max(...L.map((l) => l.right)), main = runs.reduce((a, b) => (b.f.sz > a.f.sz ? b : a));
        const step = L.length > 1 ? (L[L.length - 1].mid - L[0].mid) / (L.length - 1) : 0;
        runs.forEach((r) => { if (r.lh === null) r.lh = r2(step && runs.length === 1 ? step : L[0].big * (r.f.sz / main.f.sz)); });
        const lh = Math.max(...runs.map((r) => r.lh));
        const node = { t: 'text', n: runs.map((r) => r.s).join('').replace(/\s+/g, ' ').slice(0, 60), x: left, y: L[0].mid - lh / 2, w: right - left, h: L[L.length - 1].mid - L[0].mid + lh, runs, al, lines: L.length };
        if (L.length > 1) {
          // Balanced text breaks before the box edge, so its own widest line sets the width.
          if (/balance|pretty/.test(bcs.textWrapStyle || bcs.textWrap || '')) { node.x -= al === 'CENTER' ? 1 : al === 'RIGHT' ? 2 : 0; node.w += 2; } else if (box.right - box.left >= node.w - 1) { node.x = box.left; node.w = box.right - box.left; }
        } else if (al === 'JUSTIFIED') node.al = 'LEFT';
        const clipped = bcs.overflowX !== 'visible', clamp = parseInt(bcs.webkitLineClamp, 10);
        if (clipped && bcs.textOverflow === 'ellipsis' && block.scrollWidth > block.clientWidth + 1) { node.x = box.left; node.w = box.right - box.left; node.trunc = 1; node.lines = 1; node.h = lh; } else if (clipped && clamp > 0 && L.length > clamp) { node.trunc = clamp; node.lines = clamp; node.h = lh * clamp; }
        const fx = shadows(fcs.textShadow, k, true); if (fx.length) node.fx = fx;
        const st = px(fcs.webkitTextStrokeWidth) * k; if (st > 0) node.stroke = { c: color(fcs.webkitTextStrokeColor), w: [st, st, st, st], style: 'solid' };
        return node;
      };
      // Wrapped text that starts mid-line (after a badge, an icon or a float) is cut into one layer per line.
      // Centred or right-aligned text shares a line with something else when one of its lines is off the centre or the edge.
      const cx = (box.left + box.right) / 2, shared = al === 'CENTER' ? lines.some((l) => Math.abs((l.left + l.right) / 2 - cx) > 3) : al === 'RIGHT' && !rtl ? lines.some((l) => box.right - l.right > 3) : false;
      if (lines.length > 1 && ((al === 'LEFT' && lines[0].left > Math.min(...lines.slice(1).map((l) => l.left)) + 2) || shared)) {
        const per = lines.map(() => []);
        for (const n of nodes) {
          const { run } = textStyle(hostOf(n), k, clipFill), key = runKey(run), re = /\S+\s*/g; let m;
          while ((m = re.exec(n.data))) {
            const rg = document.createRange(); rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].trimEnd().length); const q = rg.getClientRects()[0]; if (!q) continue;
            const mid = (q.top + q.bottom) / 2; let bi = 0; lines.forEach((l, i) => { if (Math.abs(l.mid - mid) < Math.abs(lines[bi].mid - mid)) bi = i; });
            const R = per[bi], prev = R[R.length - 1], w = m[0].replace(/\s+/g, ' '); if (prev && prev.key === key) prev.s += w; else R.push({ s: w, ...run, key });
          }
        }
        return per.map((R, i) => { R.forEach((r) => delete r.key); if (R.length) R[R.length - 1].s = R[R.length - 1].s.trimEnd(); return build(R, [lines[i]]); }).filter(Boolean);
      }
      const n = build(collect(items, k, clipFill), lines); return n ? [n] : [];
    }

    // ---- elements ----
    const isReplaced = (el) => ATOMIC.has(el.nodeName);
    const pseudoOn = (el, p) => { const c = getComputedStyle(el, p); return c.content && c.content !== 'none' && c.content !== 'normal' && c.display !== 'none' && (c.content !== '""' || hasBox(c)) ? c : null; };
    /** Inline element that is only text styling, so its words can live inside the parent's text layer. */
    function plainInline(el) {
      if (el.nodeName === 'BR' || el.nodeName === 'WBR') return true;
      if (isReplaced(el) || SKIP.has(el.nodeName) || el.shadowRoot) return false;
      const cs = getComputedStyle(el);
      if (cs.display !== 'inline' || /absolute|fixed/.test(cs.position) || cs.float !== 'none' || hasBox(cs) || parseFloat(cs.opacity) < 1 || cs.visibility !== 'visible') return false;
      if (px(cs.paddingLeft) + px(cs.paddingRight) > 0 || clipsText(cs) || ICON_FONT.test(splitTop(cs.fontFamily)[0] || '') || pseudoOn(el, '::before') || pseudoOn(el, '::after')) return false;
      return [...el.childNodes].every((c) => c.nodeType !== 1 || plainInline(c));
    }
    const flatten = (n, out) => { if (n.nodeType === 3) out.push(n); else if (n.nodeName === 'BR') out.push('br'); else if (n.nodeType === 1) n.childNodes.forEach((c) => flatten(c, out)); };
    const kidsOf = (el) => (el.nodeName === 'SLOT' && el.assignedNodes().length ? el.assignedNodes() : [...(el.shadowRoot || el).childNodes]);
    const NICE = { header: 'Header', footer: 'Footer', nav: 'Nav', main: 'Main', section: 'Section', article: 'Article', aside: 'Aside', button: 'Button', form: 'Form', ul: 'List', ol: 'List', li: 'List item', a: 'Link', img: 'Image', table: 'Table', tr: 'Row', td: 'Cell', th: 'Cell', label: 'Label', figure: 'Figure' };
    function layerName(el) {
      const tag = el.nodeName.toLowerCase(), id = el.id && el.id.length < 40 ? el.id : '';
      const cls = (typeof el.className === 'string' ? el.className : '').trim().split(/\s+/).filter((c) => c && c.length < 32 && !/[:[\]/]/.test(c)).slice(0, 2).join(' ');
      const hint = el.getAttribute('aria-label') || el.getAttribute('alt') || (/^(a|button)$/.test(tag) ? (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30) : '') || id || cls;
      return [NICE[tag] || tag, hint].filter(Boolean).join(' – ').slice(0, 80);
    }
    const stacking = (cs) => /fixed|sticky/.test(cs.position) || parseFloat(cs.opacity) < 1 || cs.transform !== 'none' || cs.filter !== 'none' || cs.isolation === 'isolate';
    /** Paint order among siblings. A transparent wrapper takes its highest positioned child's. */
    function order(el, cs, inFlex) {
      if ((cs.position !== 'static' || inFlex) && cs.zIndex !== 'auto') return parseInt(cs.zIndex, 10);
      if (stacking(cs)) return 0;
      let best = cs.position !== 'static' ? 0 : -0.5;
      if (!visible(color(cs.backgroundColor)) && cs.backgroundImage === 'none') {
        let n = 0;
        (function look(p, inF) {
          for (const c of p.children) {
            if (++n > 60) return; const q = getComputedStyle(c); if (q.display === 'none') continue;
            // A quarter below: a sibling that asks for this level itself stays on top of a wrapper that only contains it.
            if ((q.position !== 'static' || inF) && q.zIndex !== 'auto') { if (+q.zIndex > 0) best = Math.max(best, +q.zIndex - 0.25); } else if (!stacking(q)) look(c, /flex|grid/.test(q.display));
          }
        })(el, /flex|grid/.test(cs.display));
      }
      return best;
    }
    async function childrenOf(el, cs, k) {
      const out = [], flex = /flex|grid/.test(cs.display), before = pseudoOn(el, '::before'), after = pseudoOn(el, '::after');
      if (before) { const n = await pseudo(el, '::before', before, k); if (n) out.push(n); }
      const mk = marker(el, cs, k); if (mk) out.push({ node: mk, o: -0.5, flow: false });
      const kids = kidsOf(el); let group = [];
      const sole = kids.every((c) => c.nodeType !== 1 || SKIP.has(c.nodeName) || plainInline(c)) && !(before && !/absolute|fixed/.test(before.position));
      const flush = async () => { const items = group; group = []; if (items.length) for (const n of await textNodes(items, el, k, sole)) out.push({ node: n, o: -0.5, flow: true }); };
      for (const c of kids) {
        if (c.nodeType === 3) { group.push(c); continue; }
        if (c.nodeType !== 1 || SKIP.has(c.nodeName)) continue;
        if (plainInline(c)) { if (flex) await flush(); flatten(c, group); if (flex) await flush(); continue; }
        await flush();
        const ccs = getComputedStyle(c);
        if (ccs.display === 'none') continue;
        if (ccs.display === 'contents') { out.push(...(await childrenOf(c, ccs, k))); continue; }
        const n = await element(c, ccs, k);
        if (n) for (const q of [n].flat()) out.push({ node: q, o: order(c, ccs, flex), flow: !/absolute|fixed/.test(ccs.position) });
      }
      await flush();
      if (after) { const n = await pseudo(el, '::after', after, k); if (n) out.push(n); }
      return out;
    }
    function marker(el, cs, k) {
      if (cs.display !== 'list-item' || /^(none|["']\s*["'])$/.test(cs.listStyleType) || cs.listStyleImage !== 'none') return null;
      const walk = document.createTreeWalker(el, 4); let t = null; while (!t && walk.nextNode()) if (walk.currentNode.data.trim()) t = walk.currentNode;
      const l = t && linesOf([t])[0]; if (!l) return null;
      const fs = px(cs.fontSize) * k, left = contentBox(el, k).left, c = color(getComputedStyle(el, '::marker').color) || color(cs.color);
      if (/disc|circle|square/.test(cs.listStyleType)) {
        cx.font = `${cs.fontStyle} ${cs.fontWeight} ${fs}px ${cs.fontFamily}`; const asc = Math.round(cx.measureText('x').fontBoundingBoxAscent), o = Math.floor(asc * 2 / 3), d = Math.max(1, Math.floor((o + 1) / 2)), n = { t: 'rect', n: 'bullet', x: left - o - 8, y: l.top + Math.floor(3 * (asc - o) / 2), w: d, h: d }; // where Chrome paints it
        if (cs.listStyleType === 'circle') n.stroke = { c, w: [1, 1, 1, 1], style: 'solid' }; else n.fills = [solid(c)];
        if (cs.listStyleType !== 'square') n.r = [d / 2, d / 2, d / 2, d / 2];
        return n;
      }
      const list = [...(el.parentElement?.children || [])].filter((x) => x.nodeName === 'LI'), i = (el.parentElement?.start || 1) + list.indexOf(el);
      const s = /^["']/.test(cs.listStyleType) ? cs.listStyleType.slice(1, -1).trim() : (/alpha|latin/.test(cs.listStyleType) ? String.fromCharCode((/upper/.test(cs.listStyleType) ? 65 : 97) + (i - 1) % 26) : /leading-zero/.test(cs.listStyleType) ? String(i).padStart(2, '0') : String(i)) + '.';
      const { run } = textStyle(el, k); run.fills = [solid(c)]; if (run.lh === null) run.lh = r2(l.big);
      cx.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`; const w = cx.measureText(s + ' ').width;
      return { t: 'text', n: s, x: left - w, y: l.mid - run.lh / 2, w, h: run.lh, runs: [{ s, ...run }], al: 'LEFT', lines: 1 };
    }
    const counterText = (el) => String([...(el.parentElement?.children || [])].filter((x) => x.nodeName === el.nodeName && x.className === el.className).indexOf(el) + 1);
    /** A real element with the same styles stands in for the pseudo element just long enough to be read. */
    async function pseudo(el, which, pcs, k) {
      if (el.shadowRoot) return null;
      const abs = /absolute|fixed/.test(pcs.position), z = pcs.zIndex !== 'auto' ? parseInt(pcs.zIndex, 10) : pcs.position === 'static' ? -0.5 : 0;
      const s = document.createElement('span'); let css = 'all:unset;';
      for (let i = 0; i < pcs.length; i++) { const p = pcs[i]; if (p !== 'content' && !/^(animation|transition)/.test(p)) css += `${p}:${pcs.getPropertyValue(p)}!important;`; }
      const inline = pcs.display === 'inline';
      let url = null, txt = '', m;
      for (const part of splitTop(pcs.content.replace(/\s*\/\s*"[^"]*"\s*$/, ''), ' ')) {
        if ((m = /^"((?:[^"\\]|\\.)*)"$/.exec(part))) txt += m[1].replace(/\\(["\\])/g, '$1'); else if ((m = /^url\("?([^")]+)"?\)$/.exec(part))) url = m[1]; else if (/^counter/.test(part)) txt += counterText(el); else if ((m = /^attr\(([\w-]+)\)$/.exec(part))) txt += el.getAttribute(m[1]) || '';
      }
      s.style.cssText = css + 'animation:none!important;transition:none!important;' + (inline && !abs ? 'width:auto!important;height:auto!important;inline-size:auto!important;block-size:auto!important;' : '');
      s.textContent = txt;
      const tag = which === '::before' ? 'data-h2f-nb' : 'data-h2f-na'; el.setAttribute(tag, ''); if (which === '::before') el.prepend(s); else el.append(s);
      let node = null;
      try {
        const cs = getComputedStyle(s);
        if (url) { const q = s.getBoundingClientRect(), im = await loadImage(url); if (im && im.id) node = { t: 'rect', n: which, x: q.left, y: q.top, w: q.width || im.w, h: q.height || im.h, fills: [{ t: 'img', id: im.id, mode: 'FILL' }] }; } else if (cs.display === 'inline' && !hasBox(cs)) node = (await textNodes([...s.childNodes], s, k, true))[0] || null;
        else { node = [await element(s, cs, k)].flat()[0] || null; if (node && node.t === 'frame') node.n = which; }
      } finally { s.remove(); el.removeAttribute(tag); }
      return node && { node, o: z, flow: !abs };
    }

    const shift = (n, dx, dy) => { n.x += dx; n.y += dy; if (n.ch) n.ch.forEach((c) => shift(c, dx, dy)); };
    function matrixOf(cs) {
      let m = null;
      if (cs.transform !== 'none') { const d = new DOMMatrix(cs.transform); if (!d.is2D && (Math.abs(d.m11) < 0.02 || Math.abs(d.m22) < 0.02 || (d.m33 < 0 && cs.backfaceVisibility === 'hidden'))) return 'gone'; m = d; }
      if (cs.scale && cs.scale !== 'none') { const s = cs.scale.split(' ').map(Number); m = new DOMMatrix().scale(s[0], s[1] ?? s[0]).multiply(m || new DOMMatrix()); }
      if (cs.rotate && cs.rotate !== 'none') { const a = parseAngle(cs.rotate); if (a !== null) m = new DOMMatrix().rotate(a).multiply(m || new DOMMatrix()); }
      return m;
    }
    async function element(el, cs, k) {
      if (cs.visibility === 'collapse' || parseFloat(cs.opacity) < 0.01) return null;
      const M = matrixOf(cs); if (M === 'gone') return null;
      const oq = el.getBoundingClientRect(); let q = oq, rot = 0, restore = null;
      // Rotation: measure the subtree straight, then give the layer the angle.
      if (M && (el instanceof HTMLElement || el instanceof SVGSVGElement)) {
        const ang = Math.atan2(M.b, M.a), s = Math.hypot(M.a, M.b);
        if (Math.abs(ang) > 0.002 && s > 0.01 && !(M.a < 0 && M.d > 0 && Math.abs(M.b) < 0.001)) {
          const old = ['transform', 'rotate', 'scale'].map((p) => [p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]);
          el.style.setProperty('rotate', 'none', 'important'); el.style.setProperty('scale', 'none', 'important'); el.style.setProperty('transform', Math.abs(s - 1) > 0.001 ? `scale(${s})` : 'none', 'important');
          restore = () => old.forEach(([p, v, i]) => (v ? el.style.setProperty(p, v, i) : el.style.removeProperty(p)));
          rot = r2(ang * 180 / Math.PI); q = el.getBoundingClientRect();
        }
        if (Math.abs(s - 1) > 0.001 && s > 0.01) k *= s;
      }
      try {
        const node = await build(el, cs, q, k);
        if (rot && node && !Array.isArray(node)) { node.rot = rot; shift(node, (oq.left + oq.right - q.left - q.right) / 2, (oq.top + oq.bottom - q.top - q.bottom) / 2); }
        return node;
      } finally { restore?.(); }
    }

    async function build(el, cs, q, k) {
      const hidden = cs.visibility !== 'visible', w = q.width, h = q.height, tag = el.nodeName.toLowerCase();
      if (w <= 2 && h <= 2 && (/^rect\(/.test(cs.clip) || /inset\((50|100)%/.test(cs.clipPath) || cs.overflow === 'hidden')) return null; // screen-reader-only text
      const node = { t: 'frame', n: layerName(el), x: q.left, y: q.top, w, h, ch: [] };
      if (isReplaced(el)) return hidden ? null : atomic(el, cs, q, k, node);
      if (el instanceof SVGElement) return null;
      if (!hidden && cs.display !== 'inline' && el.clientWidth === 0 && el.clientHeight === 0 && !el.textContent.trim() && w > 1 && h > 1) { // CSS triangles
        const b = SIDES.map((s) => px(cs[`border${s}Width`]) * k), c = SIDES.map((s) => color(cs[`border${s}Color`]));
        if (c.some((x) => !visible(x))) {
          const mid = `${b[3]},${b[0]}`, P = [`0,0 ${w},0 ${mid}`, `${w},0 ${w},${h} ${mid}`, `${w},${h} 0,${h} ${mid}`, `0,${h} 0,0 ${mid}`], s = document.createElementNS(SVGNS, 'svg'); s.setAttribute('viewBox', `0 0 ${w} ${h}`);
          P.forEach((p, i) => { if (visible(c[i]) && b[i]) { const g = document.createElementNS(SVGNS, 'polygon'); g.setAttribute('points', p); g.setAttribute('fill', toHex(c[i])); g.setAttribute('fill-opacity', c[i][3]); s.appendChild(g); } });
          const n = await svgNode(s, w, h, 'triangle'); return n && { ...n, x: q.left, y: q.top };
        }
      }
      const mask = /^url\(["']?([\s\S]*?)["']?\)$/.exec(cs.maskImage || cs.webkitMaskImage || ''), ink = color(cs.backgroundColor);
      if (!hidden && mask && visible(ink) && !el.children.length) { // icons painted through a mask
        const im = await loadImage(mask[1]), f = im && im.svg && svgFile(im.svg);
        if (f) { const s = Math.min(w / f.w, h / f.h), n = await svgNode(f.el, f.w * s, f.h * s, node.n, ink); if (n) return { ...n, x: q.left + (w - f.w * s) / 2, y: q.top + (h - f.h * s) / 2 }; }
      }
      if (!hidden && cs.display === 'inline' && hasBox(cs)) { // wrapped inline box: one rectangle per line
        const rs = [...el.getClientRects()];
        if (rs.length > 1) { const out = []; for (const r of rs) { const f = { ...node, x: r.left, y: r.top, w: r.width, h: r.height, ch: [] }; await paintBox(f, cs, r.width, r.height, k); out.push(f); } for (const c of await childrenOf(el, cs, k)) out.push(c.node); return out; }
      }
      const extra = hidden ? [] : await paintBox(node, cs, w, h, k);
      const clips = /hidden|clip|auto|scroll/.test(cs.overflowX + cs.overflowY) && cs.display !== 'inline';
      if (clips) node.clip = true;
      if (/^inset\(0(px|%)?( round [^)]*)?\)$/.test(cs.clipPath) || /paint|strict|content/.test(cs.contain)) node.clip = true;
      if (/^(circle|ellipse)\(/.test(cs.clipPath)) { const r = Math.min(w, h) / 2; node.r = [r, r, r, r]; node.clip = true; }
      const kids = await childrenOf(el, cs, k);
      extra.forEach((e) => shift(e, q.left, q.top));
      node.ch = [...extra, ...kids.map((c, i) => ({ ...c, i })).sort((a, b) => a.o - b.o || a.i - b.i).map((c) => c.node)];
      // Slides and drawers parked outside a hidden-overflow box are not part of the picture.
      // A slider track can sit outside while the slides it carries show inside, so what a part carries counts too.
      if (clips && !/auto|scroll/.test(cs.overflowX + cs.overflowY)) {
        const meets = (c) => c.x < q.right && c.x + c.w > q.left && c.y < q.bottom && c.y + c.h > q.top;
        const keep = (list) => list.filter((c) => {
          if (c.rot || meets(c)) return true; if (c.clip || !c.ch?.length) return false;
          c.ch = keep(c.ch); return c.ch.length > 0;
        });
        node.ch = keep(node.ch);
      }
      const styled = node.fills || node.stroke || node.fx || node.op !== undefined || node.blend;
      if (!styled && !node.ch.length) return null;
      if (w < 0.5 || h < 0.5) return node.ch.length && !clips ? node.ch : null; // zero-size wrapper: keep its content
      const only = !styled && node.ch.length === 1 ? node.ch[0] : null; // wrapper that adds nothing hands its child up
      if (only && only.t === 'text' && !clips && !/^(button|header|footer|nav|main|section)$/.test(tag)) return only;
      if (only && only.t !== 'text' && !only.rot && Math.abs(only.x - node.x) < 0.6 && Math.abs(only.y - node.y) < 0.6 && Math.abs(only.w - w) < 0.6 && Math.abs(only.h - h) < 0.6) { if (NICE[tag] && only.t === 'frame') only.n = node.n; return only; }
      if (autoLayout && !extra.length) inferLayout(node, kids, cs);
      return node;
    }

    /** Auto layout only where it reproduces the measured positions to within a pixel. */
    function inferLayout(node, kids, cs) {
      const flow = kids.filter((c) => c.flow && node.ch.includes(c.node)).map((c) => c.node);
      if (!flow.length || flow.some((n) => n.rot)) return;
      if (node.ch.filter((n) => flow.includes(n)).some((n, i) => n !== flow[i])) return; // paint order differs from layout order
      const tol = 1, close = (a, b) => Math.abs(a - b) <= tol;
      const attempt = (dir) => {
        const H = dir === 'H', [p, s, cp, cs2] = H ? ['x', 'w', 'y', 'h'] : ['y', 'h', 'x', 'w'], S = node[s], C = node[cs2];
        const at = flow.map((n) => n[p] - node[p]), gaps = flow.slice(1).map((n, i) => at[i + 1] - at[i] - flow[i][s]), gap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
        if (gap < -0.5 || gaps.some((g) => !close(g, gap))) return null;
        const start = at[0], end = S - at[at.length - 1] - flow[flow.length - 1][s], a = flow.map((n) => n[cp] - node[cp]), z = flow.map((n, i) => C - a[i] - n[cs2]);
        if (start < -0.5 || end < -0.5 || [...a, ...z].some((v) => v < -0.5)) return null;
        const mids = flow.map((n, i) => a[i] + n[cs2] / 2); let cross, c0, c1;
        if (flow.length === 1 && close(a[0], z[0])) { cross = 'CENTER'; c0 = c1 = Math.min(a[0], z[0]); } else if (a.every((v) => close(v, a[0]))) { cross = 'MIN'; c0 = a[0]; c1 = Math.min(...z); } else if (mids.every((v) => close(v, mids[0]))) { cross = 'CENTER'; const d = 2 * mids[0] - C; c0 = Math.max(0, d); c1 = Math.max(0, -d); } else if (z.every((v) => close(v, z[0]))) { cross = 'MAX'; c1 = z[0]; c0 = Math.min(...a); } else return null;
        let main = 'MIN';
        if (close(start, end) && (flow.length === 1 || /center/.test(cs.justifyContent))) main = 'CENTER'; else if (flow.length > 1 && /space-between/.test(cs.justifyContent)) main = 'SPACE_BETWEEN';
        return { dir, gap: r2(Math.max(0, gap)), main, cross, p: (H ? [c0, end, c1, start] : [start, c1, end, c0]).map((v) => r2(Math.max(0, v))) };
      };
      const row = (/flex/.test(cs.display) && !/column/.test(cs.flexDirection)) || (flow.length === 1 && /^inline/.test(cs.display));
      const L = attempt(row ? 'H' : 'V') || (flow.length > 1 ? attempt(row ? 'V' : 'H') : null); if (!L) return;
      node.al = L; node.ch.forEach((n) => { if (!flow.includes(n)) n.abs = true; });
    }

    async function atomic(el, cs, q, k, node) {
      const tag = el.nodeName.toUpperCase(), w = q.width, h = q.height; if (w < 0.5 || h < 0.5) return null;
      const extra = await paintBox(node, cs, w, h, k); extra.forEach((e) => shift(e, q.left, q.top)); node.ch.push(...extra);
      const bp = (s) => (px(cs[`border${s}Width`]) + px(cs[`padding${s}`])) * k;
      const ib = { x: q.left + bp('Left'), y: q.top + bp('Top'), w: w - bp('Left') - bp('Right'), h: h - bp('Top') - bp('Bottom') };
      const simple = Math.abs(ib.w - w) < 0.5 && Math.abs(ib.h - h) < 0.5, bare = !node.fills && !node.stroke && !node.fx && !node.r && !node.ch.length;
      const keep = (n) => { if (node.op !== undefined) n.op = node.op; if (node.blend) n.blend = node.blend; return n; };
      const gray = () => { node.fills = node.fills || [solid([0.9, 0.9, 0.92, 1])]; return node; };
      const place = (iw, ih) => {
        const fit = cs.objectFit, pos = cs.objectPosition.split(/\s+/); let dw = ib.w, dh = ib.h;
        if (/cover|contain|scale-down/.test(fit)) { let f = (fit === 'cover' ? Math.max : Math.min)(ib.w / iw, ib.h / ih); if (fit === 'scale-down') f = Math.min(1, f); dw = iw * f; dh = ih * f; } else if (fit === 'none') { dw = iw; dh = ih; }
        return { x: lenOf(pos[0], ib.w, dw), y: lenOf(pos[1] || '50%', ib.h, dh), w: dw, h: dh, iw, ih };
      };
      const bitmap = (im) => {
        const d = place(im.w, im.h), covers = d.x <= 0.6 && d.y <= 0.6 && d.x + d.w >= ib.w - 0.6 && d.y + d.h >= ib.h - 0.6;
        const fill = covers ? imgFill(im.id, ib, d) : { t: 'img', id: im.id, mode: 'FILL' };
        if (simple && covers && !node.ch.length) { const n = { ...node, t: 'rect', fills: [...(node.fills || []), fill] }; delete n.ch; return n; }
        const r = { t: 'rect', n: 'image', x: ib.x + Math.max(0, d.x), y: ib.y + Math.max(0, d.y), w: Math.min(d.w, ib.w), h: Math.min(d.h, ib.h), fills: [fill] };
        if (bare) return keep({ ...r, n: node.n });
        node.clip = true; node.ch.push(r); return node;
      };
      const snap = async (name) => { // photographed alone, so nothing that lies over or behind it gets baked in
        node.n = name || node.n; const solo = document.createElement('style'); solo.textContent = 'html,body{background:transparent!important}*{visibility:hidden!important}[data-h2f-solo],[data-h2f-solo] *{visibility:visible!important}';
        el.setAttribute('data-h2f-solo', ''); document.head.append(solo); let im = null; try { im = await shot(ib.x, ib.y, ib.w, ib.h); } finally { solo.remove(); el.removeAttribute('data-h2f-solo'); }
        return im ? bitmap(im) : gray();
      };
      const label = (str, opt = {}) => {
        const { run } = textStyle(el, k); if (opt.c) run.fills = [solid(opt.c)]; delete run.dec;
        cx.font = `${cs.fontWeight} ${run.f.sz}px ${cs.fontFamily}`; const tm = cx.measureText(str); if (run.lh === null) run.lh = r2(tm.fontBoundingBoxAscent + tm.fontBoundingBoxDescent);
        const tw = Math.min(tm.width + (run.ls || 0) * str.length, ib.w), al = opt.al || (/center/.test(cs.textAlign) ? 'CENTER' : /right|end/.test(cs.textAlign) ? 'RIGHT' : 'LEFT');
        const base = { t: 'text', n: str.slice(0, 60), runs: [{ s: str, ...run }], al };
        node.ch.push(opt.multi ? { ...base, x: ib.x, y: ib.y, w: ib.w, h: Math.max(run.lh, ib.h), lines: 2, box: true } : { ...base, x: al === 'CENTER' ? ib.x + (ib.w - tw) / 2 : al === 'RIGHT' ? ib.x + ib.w - tw : ib.x, y: ib.y + (ib.h - run.lh) / 2, w: tw, h: run.lh, lines: 1 });
      };
      const glyph = async (name, box, d, ink, x, y, gw, gh) => {
        const s = document.createElementNS(SVGNS, 'svg'), p = document.createElementNS(SVGNS, 'path'); s.setAttribute('viewBox', box);
        for (const [a, v] of [['d', d], ['fill', 'none'], ['stroke', ink], ['stroke-width', '1.6']]) p.setAttribute(a, v);
        s.appendChild(p); const n = await svgNode(s, gw, gh, name); if (n) node.ch.push({ ...n, x, y });
      };
      const hint = () => color(getComputedStyle(el, '::placeholder').color);
      if (tag === 'IMG') {
        const url = el.currentSrc || el.src; if (!url) return null;
        const f = cs.filter !== 'none' ? splitTop(cs.filter, ' ').filter((p) => !/^(blur|drop-shadow)/.test(p)).join(' ') : '', im = await loadImage(url, f);
        if (!im) return el.complete && !el.naturalWidth ? gray() : snap();
        if (!im.svg) return bitmap(im);
        const v = svgFile(im.svg); if (!v) return snap();
        const d = place(v.w, v.h), white = /brightness\(0\)\s*invert\(1\)/.test(f), black = !white && /brightness\(0\)/.test(f), n = await svgNode(v.el, d.w, d.h, node.n, white ? [1, 1, 1, 1] : black ? [0, 0, 0, 1] : null);
        if (!n) return snap(); n.x = ib.x + d.x; n.y = ib.y + d.y; if (bare) return keep(n); node.ch.push(n); return node;
      }
      if (tag === 'SVG') { const n = await svgNode(el, ib.w, ib.h, el.getAttribute('aria-label') || el.id || 'icon'); if (!n) return node.fills ? node : null; n.x = ib.x; n.y = ib.y; if (bare) return keep(n); node.ch.push(n); return node; }
      if (tag === 'CANVAS') {
        node.n = 'canvas'; if (!el.width || !el.height) return null;
        for (let i = 0; i < 2; i++) { // 3D canvases only hold their picture within the frame that drew it
          if (i) await new Promise((r) => { const t = setTimeout(r, 300); requestAnimationFrame(() => { clearTimeout(t); r(); }); });
          try {
            const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = el.width; c.height = el.height; g.drawImage(el, 0, 0);
            const t = document.createElement('canvas'), tg = t.getContext('2d'); t.width = t.height = 32; tg.drawImage(c, 0, 0, 32, 32); if (tg.getImageData(0, 0, 32, 32).data.some((v, j) => j % 4 === 3 && v)) return bitmap(storeCanvas(c));
          } catch { break; /* tainted */ }
        }
        return shoot ? snap('canvas') : null;
      }
      if (tag === 'VIDEO') {
        try { if (el.readyState >= 2 && el.videoWidth) { const c = document.createElement('canvas'); c.width = el.videoWidth; c.height = el.videoHeight; c.getContext('2d').drawImage(el, 0, 0); return bitmap(storeCanvas(c, true)); } } catch { /* tainted */ }
        const im = el.poster ? await loadImage(el.poster) : null; return im && im.id ? bitmap(im) : snap('video');
      }
      if (tag === 'HR') return node.fills || node.stroke || node.ch.length ? node : null;
      if (tag === 'TEXTAREA') { if (el.value) label(el.value, { multi: true }); else if (el.placeholder) label(el.placeholder, { multi: true, c: hint() }); node.n = `Textarea – ${el.placeholder || el.name}`; return node; }
      if (tag === 'SELECT') {
        const o = el.selectedOptions[0]; ib.x += 4 * k; ib.w -= 4 * k; if (o) label(o.text.trim(), { al: 'LEFT' }); node.n = `Select – ${el.name}`;
        if (cs.appearance !== 'none') await glyph('chevron', '0 0 12 8', 'M1 1.5L6 6.5L11 1.5', toHex(color(cs.color)), q.right - 16, q.top + h / 2 - 3.3, 10, 6.7);
        return node;
      }
      if (tag === 'INPUT') {
        const ty = el.type; node.n = `Input – ${el.placeholder || el.name || ty}`;
        if (ty === 'checkbox' || ty === 'radio') {
          if (cs.appearance === 'none') return node.fills || node.stroke ? node : null;
          const on = el.checked, ac = color(cs.accentColor) || [0, 0.46, 1, 1], rd = ty === 'radio' ? w / 2 : 2.5; node.r = [rd, rd, rd, rd]; node.fills = [solid(on && ty === 'checkbox' ? ac : [1, 1, 1, 1])]; node.stroke = { c: on ? ac : [0.46, 0.46, 0.46, 1], w: [1, 1, 1, 1], style: 'solid' };
          if (on && ty === 'radio') node.ch.push({ t: 'rect', n: 'dot', x: q.left + w * 0.25, y: q.top + h * 0.25, w: w / 2, h: h / 2, r: [w / 4, w / 4, w / 4, w / 4], fills: [solid(ac)] });
          if (on && ty === 'checkbox') await glyph('check', '0 0 12 12', 'M2.500 6.200L5 8.700L9.700 3.700', '#ffffff', q.left, q.top, w, h);
          return node;
        }
        if (ty === 'image') { const im = await loadImage(el.src); return im && im.id ? bitmap(im) : node; }
        if (/^(range|color|file)$/.test(ty)) return snap();
        const btn = /^(submit|reset|button)$/.test(ty), val = ty === 'password' ? '•'.repeat(el.value.length) : el.value || { submit: 'Submit', reset: 'Reset' }[ty] || '';
        if (val) label(val, btn ? { al: 'CENTER' } : {}); else if (el.placeholder) label(el.placeholder, { c: hint() });
        return node;
      }
      return snap(tag.toLowerCase());
    }

    // ---- run ----
    const guard = document.createElement('style');
    guard.textContent = '[data-h2f-nb]::before,[data-h2f-na]::after{content:none!important;display:none!important}';
    (document.head || document.documentElement).appendChild(guard);
    let tree = null;
    try {
      await document.fonts?.ready;
      const rcs = getComputedStyle(root);
      if (root === document.documentElement) {
        const bcs = getComputedStyle(document.body), W = root.clientWidth, H = Math.max(root.scrollHeight, Math.ceil(document.body.getBoundingClientRect().bottom + sy));
        tree = { t: 'frame', n: document.title || 'Page', x: -sx, y: -sy, w: W, h: H, ch: [], clip: true };
        const src = visible(color(rcs.backgroundColor)) || rcs.backgroundImage !== 'none' ? rcs : bcs, extra = [], fills = await backgrounds(src, W, H, 1, extra);
        tree.fills = fills.length ? fills : [solid([1, 1, 1, 1])]; if (!visible(color(src.backgroundColor)) && fills.length) tree.fills.unshift(solid([1, 1, 1, 1]));
        extra.forEach((e) => shift(e, -sx, -sy));
        const kids = await childrenOf(document.body, bcs, 1);
        tree.ch = [...extra, ...kids.map((c, i) => ({ ...c, i })).sort((a, z) => a.o - z.o || a.i - z.i).map((c) => c.node)];
        if (autoLayout && !extra.length) { inferLayout(tree, kids, bcs); if (tree.al && tree.al.dir !== 'V') { delete tree.al; tree.ch.forEach((c) => delete c.abs); } }
      } else {
        const t = await element(root, rcs, 1);
        if (Array.isArray(t)) { const x = Math.min(...t.map((n) => n.x)), y = Math.min(...t.map((n) => n.y)); tree = { t: 'frame', n: 'Selection', x, y, w: Math.max(...t.map((n) => n.x + n.w)) - x, h: Math.max(...t.map((n) => n.y + n.h)) - y, ch: t }; } else tree = t;
      }
    } finally { guard.remove(); }
    if (!tree) return null;
    if (opts.name) tree.n = opts.name;
    // Viewport coordinates -> offsets from the parent layer.
    let count = 0; const used = new Set(), allRuns = [];
    (function rel(n, ox, oy) {
      count++; const ax = n.x, ay = n.y; n.x = r2(ax - ox); n.y = r2(ay - oy); n.w = r2(Math.max(n.w, 0.01)); n.h = r2(Math.max(n.h, 0.01));
      for (const f of [...(n.fills || []), ...(n.runs || []).flatMap((r) => r.fills)]) if (f.id) used.add(f.id); if (n.img) used.add(n.img); if (n.runs) allRuns.push(...n.runs);
      if (n.ch) { n.ch.forEach((c) => rel(c, ax, ay)); if (!n.ch.length) delete n.ch; }
    })(tree, tree.x, tree.y);
    for (const id of Object.keys(images)) if (!used.has(id)) delete images[id];
    return { v: VERSION, name: tree.n, url: location.href, w: tree.w, h: tree.h, count, root: tree, images, fonts: await webFonts(allRuns), warnings: [...warnings] };
  }

  /** Wakes lazy images and scroll reveals, then settles animations. Returns an undo function. */
  async function prepare({ scroll = true, max = 60 } = {}) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), html = document.documentElement;
    document.querySelectorAll('img[loading=lazy]').forEach((i) => { i.loading = 'eager'; });
    const back = [window.scrollX, window.scrollY], old = html.style.scrollBehavior; html.style.scrollBehavior = 'auto';
    if (scroll) { const step = Math.max(200, window.innerHeight * 0.7); for (let y = 0, i = 0; y < html.scrollHeight && i < max; y += step, i++) { window.scrollTo(0, y); await wait(60); } window.scrollTo(0, 0); await wait(250); }
    await Promise.race([Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); })))), wait(6000)]);
    const settle = () => { for (const a of document.getAnimations?.() || []) { try { if (Number.isFinite(a.effect?.getComputedTiming().endTime)) a.finish(); } catch { /* ignore */ } } };
    settle(); await wait(50);
    const undo = [], woke = new Set(); // scroll reveals that never fired: in-flow content waiting at opacity 0
    for (const el of document.body.querySelectorAll('*')) {
      if (el instanceof SVGElement || /^(INPUT|LABEL)$/.test(el.nodeName) || el.offsetHeight < 4) continue;
      const cs = getComputedStyle(el), cls = el.className?.toString?.() || '', op = parseFloat(cs.opacity);
      if (op > 0.95 || !/static|relative/.test(cs.position) || el.getAttribute('aria-hidden') === 'true' || /swiper|slick|slide|carousel|modal|tooltip|dropdown/i.test(cls)) continue;
      if (op > 0.01 && !/reveal|aos|wow|fade|animate/i.test(cls)) continue;
      // A hidden twin on the very spot of a shown one is the hover look of a button, not content waiting to appear.
      const b = el.getBoundingClientRect(), twin = [...(el.parentElement?.children || [])].some((s) => { const sc = getComputedStyle(s); if (s === el || woke.has(s) || parseFloat(sc.opacity) < 0.95 || !/static|relative/.test(sc.position)) return false; const r = s.getBoundingClientRect(), ix = Math.min(r.right, b.right) - Math.max(r.left, b.left), iy = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top); const ar = (r.width * r.height) / Math.max(1, b.width * b.height); return ix > 0 && iy > 0 && ar > 0.33 && ar < 3 && ix * iy > 0.5 * Math.min(r.width * r.height, b.width * b.height); });
      if (twin) continue;
      undo.push([el, el.getAttribute('style')]); woke.add(el);
      for (const [p, v] of [['transition', 'none'], ['animation', 'none'], ['opacity', '1'], ['transform', 'none'], ['translate', 'none']]) el.style.setProperty(p, v, 'important');
      if (cs.visibility === 'hidden') el.style.setProperty('visibility', 'visible', 'important');
    }
    settle(); await document.fonts?.ready; await wait(50);
    return () => { undo.forEach(([el, s]) => (s === null ? el.removeAttribute('style') : el.setAttribute('style', s))); html.style.scrollBehavior = old; window.scrollTo(...back); };
  }
  globalThis.__h2f = { capture, prepare, VERSION };
})();
