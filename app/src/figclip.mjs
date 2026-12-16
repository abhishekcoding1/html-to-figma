// Layers JSON -> the HTML Figma itself puts on the clipboard, so Ctrl+V on the canvas creates real layers.
// Kiwi encoding and schema: @figit/fig-kiwi (MIT).
import { encodeFigmaData, composeClipboardHtml } from '@figit/fig-kiwi';
import { createShaper } from './glyphs.mjs';

const GAP = 100;
const WEIGHTS = [[100, 'Thin'], [200, 'ExtraLight'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'SemiBold'], [700, 'Bold'], [800, 'ExtraBold'], [900, 'Black']];
// Families whose files only have these weights; anything else would paste as a missing font.
const SYSTEM = {
  arial: [400, 700], 'times new roman': [400, 700], 'courier new': [400, 700], georgia: [400, 700], verdana: [400, 700], tahoma: [400, 700], 'trebuchet ms': [400, 700], impact: [400], 'comic sans ms': [400, 700], consolas: [400, 700],
  'segoe ui': [300, 400, 600, 700, 900],
};

export function fontName(f) {
  const family = f.fam[0] || 'Inter', key = family.toLowerCase(), sys = SYSTEM[key];
  const w = (sys || WEIGHTS.map((x) => x[0])).reduce((a, b) => (Math.abs(b - f.w) < Math.abs(a - f.w) ? b : a));
  let style = WEIGHTS.find((x) => x[0] === w)[1];
  if (key === 'segoe ui' && w === 600) style = 'Semibold';
  if (key === 'inter') style = style.replace(/^(Extra|Semi)(?=[A-Z])/, '$1 '); // Figma ships Inter 3, which spaces these
  if (f.it) style = style === 'Regular' ? 'Italic' : style + ' Italic';
  return { family, style, postscript: '' };
}

const b64bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const sha1 = async (u8) => new Uint8Array(await crypto.subtle.digest('SHA-1', u8));
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');

/** docs: [{ name, w, h, root, images, fonts }] -> clipboard html, all frames side by side. fontFile: see createShaper. */
export async function toFigmaClipboard(docs, { fontFile, onScene } = {}) {
  const shaper = createShaper(fontFile); let doc = null;
  const blobs = [], changes = [], imageMeta = new Map();
  const addBlob = (bytes) => blobs.push({ bytes }) - 1;
  let localID = 1; const sessionID = 1;
  const root = { sessionID: 0, localID: 0 }, canvas = { sessionID: 0, localID: 1 };
  changes.push({ guid: root, phase: 'CREATED', type: 'DOCUMENT', name: 'Document', visible: true, opacity: 1, transform: matrix(0, 0) });
  changes.push({ guid: canvas, phase: 'CREATED', parentIndex: { guid: root, position: '!' }, type: 'CANVAS', name: 'Page 1', visible: true, opacity: 1, transform: matrix(0, 0) });

  function matrix(x, y, rot = 0, w = 0, h = 0) {
    if (!rot) return { m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y };
    const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), X = x + w / 2, Y = y + h / 2;
    return { m00: c, m01: -s, m02: X - (c * w - s * h) / 2, m10: s, m11: c, m12: Y - (s * w + c * h) / 2 };
  }
  // Sibling order is the lexicographic order of these strings.
  const position = (i) => String.fromCharCode(33 + Math.floor(i / 8100) % 90, 33 + Math.floor(i / 90) % 90, 34 + i % 90);
  const rgba = (c) => ({ r: c[0], g: c[1], b: c[2], a: 1 });
  const mat = (m) => ({ m00: m[0][0], m01: m[0][1], m02: m[0][2], m10: m[1][0], m11: m[1][1], m12: m[1][2] });

  function paints(fills, images) {
    return (fills || []).map((f) => {
      const base = { visible: true, opacity: 1, blendMode: 'NORMAL' };
      if (f.t === 'solid') return { ...base, type: 'SOLID', color: rgba(f.c), opacity: f.c[3] };
      if (f.t === 'img') {
        const im = images.get(f.id); if (!im) return null;
        const p = { ...base, type: 'IMAGE', image: { hash: im.hash, name: im.name, dataBlob: im.blob }, imageScaleMode: f.mode === 'CROP' ? 'STRETCH' : f.mode, originalImageWidth: im.w, originalImageHeight: im.h, imageShouldColorManage: false, rotation: 0, scale: f.mode === 'TILE' ? f.s : 0.5 };
        if (f.mode === 'CROP') p.transform = mat(f.m);
        return p;
      }
      return { ...base, type: { lin: 'GRADIENT_LINEAR', rad: 'GRADIENT_RADIAL', ang: 'GRADIENT_ANGULAR' }[f.t], stops: f.stops.map(([pos, c]) => ({ color: { r: c[0], g: c[1], b: c[2], a: c[3] }, position: pos })), transform: mat(f.m) };
    }).filter(Boolean);
  }
  const effects = (fx) => (fx || []).map((e) => {
    if (e.t === 'blur' || e.t === 'bgblur') return { type: e.t === 'blur' ? 'FOREGROUND_BLUR' : 'BACKGROUND_BLUR', radius: e.b, visible: true };
    return { type: e.t === 'inner' ? 'INNER_SHADOW' : 'DROP_SHADOW', color: { r: e.c[0], g: e.c[1], b: e.c[2], a: e.c[3] }, offset: { x: e.x, y: e.y }, radius: e.b, spread: e.s, visible: true, blendMode: 'NORMAL', showShadowBehindNode: false };
  });

  function base(n, type, parent, i) {
    const nc = { guid: { sessionID, localID: ++localID }, phase: 'CREATED', parentIndex: { guid: parent, position: position(i) }, type, name: n.n || type.toLowerCase(), visible: true, opacity: n.op ?? 1, blendMode: n.blend || (type === 'FRAME' ? 'PASS_THROUGH' : 'NORMAL'), size: { x: n.w, y: n.h }, transform: matrix(n.x, n.y, n.rot, n.w, n.h) };
    if (n.abs) nc.stackPositioning = 'ABSOLUTE';
    return nc;
  }
  function boxProps(nc, n, images) {
    nc.fillPaints = paints(n.fills, images);
    if (n.fx) nc.effects = effects(n.fx);
    if (n.r) {
      const same = n.r.every((v) => v === n.r[0]);
      Object.assign(nc, { cornerRadius: same ? n.r[0] : 0, rectangleCornerRadiiIndependent: !same, rectangleTopLeftCornerRadius: n.r[0], rectangleTopRightCornerRadius: n.r[1], rectangleBottomRightCornerRadius: n.r[2], rectangleBottomLeftCornerRadius: n.r[3] });
    }
    if (n.stroke) {
      const { w, c, style } = n.stroke, max = Math.max(...w);
      Object.assign(nc, { strokePaints: paints([{ t: 'solid', c }], images), strokeWeight: max, strokeAlign: n.stroke.out ? 'OUTSIDE' : 'INSIDE', strokeJoin: 'MITER' });
      if (!w.every((v) => v === max)) Object.assign(nc, { borderStrokeWeightsIndependent: true, borderTopWeight: w[0], borderRightWeight: w[1], borderBottomWeight: w[2], borderLeftWeight: w[3] });
      if (style === 'dashed') nc.dashPattern = [max * 3, max * 3]; if (style === 'dotted') nc.dashPattern = [max, max];
    }
  }
  const pxv = (value) => ({ value, units: 'PIXELS' });
  function runProps(r, images) {
    const o = { fontName: fontName(r.f), fontSize: r.f.sz, fillPaints: paints(r.fills, images), lineHeight: pxv(r.lh), letterSpacing: pxv(r.ls || 0), textDecoration: r.dec || 'NONE', textCase: r.tc || 'ORIGINAL' };
    if (r.href) o.hyperlink = { url: r.href };
    return o;
  }
  function text(n, parent, i, images) {
    const nc = base(n, 'TEXT', parent, i), runs = n.runs, characters = runs.map((r) => r.s).join('');
    const main = runs.reduce((a, b) => (b.s.length > a.s.length ? b : a)), mainProps = runProps(main, images), key = (r) => JSON.stringify({ ...r, s: 0 });
    Object.assign(nc, mainProps);
    const ids = [], table = [], seen = new Map([[key(main), 0]]);
    for (const r of runs) {
      const k = key(r); if (!seen.has(k)) { seen.set(k, table.length + 1); table.push({ styleID: table.length + 1, ...runProps(r, images) }); }
      for (let j = 0; j < r.s.length; j++) ids.push(seen.get(k));
    }
    nc.textData = { characters, lines: characters.split('\n').map(() => ({ lineType: 'PLAIN', styleId: 0, indentationLevel: 0, sourceDirectionality: 'AUTO', listStartOffset: 0, isFirstLineOfList: false })) };
    if (table.length) { nc.textData.characterStyleIDs = ids; nc.textData.styleOverrideTable = table; }
    const multi = n.lines > 1;
    if (multi && !n.trunc) nc.size = { x: Math.ceil(n.w) + 1, y: n.h };
    Object.assign(nc, { textAutoResize: n.trunc || n.box ? 'NONE' : multi ? 'HEIGHT' : 'WIDTH_AND_HEIGHT', textAlignHorizontal: n.al, textAlignVertical: 'TOP', textUserLayoutVersion: 4, textExplicitLayoutVersion: 1, textBidiVersion: 1, fontVariantCommonLigatures: true, fontVariantContextualLigatures: true, fontVersion: '', emojiImageSet: 'APPLE', autoRename: true });
    if (n.trunc) { nc.textTruncation = 'ENDING'; nc.maxLines = n.trunc; }
    if (n.fx) nc.effects = effects(n.fx);
    if (n.stroke) Object.assign(nc, { strokePaints: paints([{ t: 'solid', c: n.stroke.c }], images), strokeWeight: n.stroke.w[0], strokeAlign: 'CENTER' });
    const derived = shaper.derive(doc, n, nc.size, (r) => seen.get(key(r)), fontName, addBlob); if (derived) nc.derivedTextData = derived;
    changes.push(nc);
  }

  function commandsBlob(p) {
    const parts = []; let size = 0;
    for (const s of p) { const n = s[0] === 'Z' ? 1 : 1 + 4 * (s.length - 1); size += n; parts.push(s); }
    const u = new Uint8Array(size), v = new DataView(u.buffer); let o = 0;
    for (const s of parts) { u[o++] = { Z: 0, M: 1, L: 2, C: 4 }[s[0]]; for (let i = 1; i < s.length; i++) { v.setFloat32(o, s[i], true); o += 4; } }
    return u;
  }
  function networkBlob(p, rule, filled, stroked) {
    const verts = [], segs = [], loops = []; let loop = [], start = -1, cur = -1;
    const vert = (x, y) => verts.push([x, y]) - 1, near = (a, x, y) => Math.abs(verts[a][0] - x) < 0.002 && Math.abs(verts[a][1] - y) < 0.002;
    const seg = (a, b, t1, t2) => { loop.push(segs.push([a, b, t1, t2]) - 1); };
    // A filled shape without an outline is closed, as browsers fill it; with one, closing would draw an extra line.
    const end = (z) => { const close = z || (filled && !stroked); if (loop.length) { if (close && cur !== start) seg(cur, start, [0, 0], [0, 0]); loops.push({ segs: loop, closed: close || cur === start }); } loop = []; };
    for (const s of p) {
      if (s[0] === 'M') { end(false); start = cur = vert(s[1], s[2]); continue; }
      if (s[0] === 'Z') { end(true); cur = start; continue; }
      const x = s[s.length - 2], y = s[s.length - 1], back = loop.length > 0 && near(start, x, y), b = back ? start : vert(x, y), A = verts[cur];
      if (s[0] === 'L') { if (!near(cur, x, y)) seg(cur, b, [0, 0], [0, 0]); } else seg(cur, b, [s[1] - A[0], s[2] - A[1]], [s[3] - x, s[4] - y]);
      cur = b;
    }
    end(false);
    const closed = loops.filter((l) => l.closed), regions = filled && closed.length ? 1 : 0;
    const size = 12 + verts.length * 12 + segs.length * 28 + (regions ? 8 + closed.reduce((a, l) => a + 4 + l.segs.length * 4, 0) : 0);
    const v = new DataView(new ArrayBuffer(size)); let o = 0; const U = (n) => { v.setUint32(o, n, true); o += 4; }, F = (n) => { v.setFloat32(o, n, true); o += 4; };
    U(verts.length); U(segs.length); U(regions);
    for (const [x, y] of verts) { U(0); F(x); F(y); }
    for (const [a, b, t1, t2] of segs) { U(0); U(a); F(t1[0]); F(t1[1]); U(b); F(t2[0]); F(t2[1]); }
    if (regions) { U(rule === 'ODD' ? 0 : 1); U(closed.length); for (const l of closed) { U(l.segs.length); l.segs.forEach(U); } }
    return new Uint8Array(v.buffer);
  }
  function svg(n, parent, i, images) {
    if (!n.vec) { const nc = base(n, 'ROUNDED_RECTANGLE', parent, i); nc.fillPaints = n.img ? paints([{ t: 'img', id: n.img, mode: 'FILL' }], images) : []; changes.push(nc); return; }
    const nc = base(n, 'FRAME', parent, i); Object.assign(nc, { fillPaints: [], frameMaskDisabled: true }); if (n.fx) nc.effects = effects(n.fx); changes.push(nc);
    n.vec.forEach((s, j) => {
      const v = base({ n: s.n, x: s.x, y: s.y, w: s.w, h: s.h, op: s.op }, 'VECTOR', nc.guid, j);
      Object.assign(v, { fillPaints: paints(s.fill && [s.fill], images), vectorData: { vectorNetworkBlob: addBlob(networkBlob(s.p, s.rule, !!s.fill, !!s.stroke)), normalizedSize: { x: s.w, y: s.h }, styleOverrideTable: [] } });
      if (s.fill) v.fillGeometry = [{ windingRule: s.rule, commandsBlob: addBlob(commandsBlob(s.p)), styleID: 0 }];
      if (s.stroke) { Object.assign(v, { strokePaints: paints([s.stroke], images), strokeWeight: s.sw, strokeAlign: 'CENTER', strokeCap: { round: 'ROUND', square: 'SQUARE' }[s.cap] || 'NONE', strokeJoin: { round: 'ROUND', bevel: 'BEVEL' }[s.join] || 'MITER' }); if (s.dash) v.dashPattern = s.dash; }
      changes.push(v);
    });
  }
  function node(n, parent, i, images) {
    if (n.t === 'text') return text(n, parent, i, images);
    if (n.t === 'svg') return svg(n, parent, i, images);
    const nc = base(n, n.t === 'rect' ? 'ROUNDED_RECTANGLE' : 'FRAME', parent, i); boxProps(nc, n, images);
    if (n.t !== 'rect') nc.frameMaskDisabled = !n.clip;
    if (n.al) Object.assign(nc, { stackMode: n.al.dir === 'H' ? 'HORIZONTAL' : 'VERTICAL', stackSpacing: n.al.gap, stackVerticalPadding: n.al.p[0], stackPaddingRight: n.al.p[1], stackPaddingBottom: n.al.p[2], stackHorizontalPadding: n.al.p[3], stackPrimarySizing: 'FIXED', stackCounterSizing: 'FIXED', stackPrimaryAlignItems: n.al.main, stackCounterAlignItems: n.al.cross });
    changes.push(nc);
    (n.ch || []).forEach((c, j) => node(c, nc.guid, j, images));
  }

  let x = 0;
  for (const [i, d] of docs.entries()) {
    const images = new Map();
    for (const [id, im] of Object.entries(d.images || {})) {
      const bytes = b64bytes(im.b64), hash = await sha1(bytes), name = hex(hash);
      if (!imageMeta.has(name)) imageMeta.set(name, { hash, name, blob: addBlob(bytes), w: im.w, h: im.h });
      images.set(id, imageMeta.get(name));
    }
    const runs = []; (function walk(n) { if (n.runs) runs.push(...n.runs); (n.ch || []).forEach(walk); })(d.root);
    doc = d; await shaper.prepare(d, runs);
    node({ ...d.root, n: d.name, x, y: 0 }, canvas, i, images); x += d.w + GAP;
  }
  if (onScene) onScene({ nodeChanges: changes, blobs }); // the web version draws its preview from this
  const pasteID = Math.floor(Math.random() * 2 ** 30), fileKey = 'htmltofigmalocal000000';
  const { base64 } = encodeFigmaData({ type: 'NODE_CHANGES', sessionID: 0, ackID: 0, pasteID, pasteFileKey: fileKey, pasteAssetType: 'UNKNOWN', nodeChanges: changes, blobs });
  return composeClipboardHtml(base64, { fileKey, pasteID, dataType: 'scene' });
}
