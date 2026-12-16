// Draws the layers that Figma will receive, letters from their outlines. Used for the small pictures and the image score.
const col = (c, a = 1) => `rgba(${[c.r, c.g, c.b].map((v) => Math.round(v * 255)).join()},${(c.a ?? 1) * a})`;
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };

function markup({ nodeChanges, blobs }) {
  const gid = (g) => g.sessionID + ':' + g.localID, kids = new Map(), urls = new Map(); let gs = 0;
  for (const n of nodeChanges) if (n.parentIndex) { const k = gid(n.parentIndex.guid); if (!kids.has(k)) kids.set(k, []); kids.get(k).push(n); }
  for (const l of kids.values()) l.sort((a, c) => (a.parentIndex.position < c.parentIndex.position ? -1 : 1));
  const view = (u) => new DataView(u.buffer, u.byteOffset, u.length);
  const image = (i) => {
    if (!urls.has(i)) { const u = blobs[i].bytes; urls.set(i, `data:image/${u[0] === 0xff ? 'jpeg' : u[0] === 0x47 ? 'gif' : 'png'};base64,${b64(u)}`); }
    return urls.get(i);
  };
  const path = (i, k = 1, f = 1) => {
    const u = blobs[i].bytes, v = view(u); let o = 0, d = '';
    while (o < u.length) { const c = u[o++], n = { 0: 0, 1: 2, 2: 2, 4: 6 }[c], a = []; for (let q = 0; q < n; q++) { a.push((v.getFloat32(o, true) * (q % 2 ? k * f : k)).toFixed(2)); o += 4; } d += { 0: 'Z', 1: 'M', 2: 'L', 4: 'C' }[c] + a.join(' '); }
    return d;
  };
  const net = (i) => {
    const v = view(blobs[i].bytes), V = v.getUint32(0, true), S = v.getUint32(4, true), P = []; let o = 12, d = '', last = -1;
    for (let q = 0; q < V; q++) { P.push([v.getFloat32(o + 4, true), v.getFloat32(o + 8, true)]); o += 12; }
    for (let q = 0; q < S; q++) {
      const a = v.getUint32(o + 4, true), x = v.getFloat32(o + 8, true), y = v.getFloat32(o + 12, true), z = v.getUint32(o + 16, true), X = v.getFloat32(o + 20, true), Y = v.getFloat32(o + 24, true); o += 28;
      if (a !== last) d += `M${P[a]}`; d += `C${P[a][0] + x} ${P[a][1] + y} ${P[z][0] + X} ${P[z][1] + Y} ${P[z]}`; last = z;
    }
    return d;
  };
  const blend = (b) => (b && !/NORMAL|PASS/.test(b) ? `;mix-blend-mode:${b.toLowerCase().replace('_', '-')}` : '');
  const paint = (p, w, h) => {
    if (p.visible === false) return ''; const op = p.opacity ?? 1, bl = blend(p.blendMode);
    if (p.type === 'SOLID') return `<i style="background:${col(p.color, op)}${bl}"></i>`;
    if (p.type === 'IMAGE') {
      const bg = `url(${image(p.image.dataBlob)})`, t = p.transform;
      if (p.imageScaleMode === 'TILE') return `<i style="opacity:${op};background:${bg} 0 0/${p.originalImageWidth * p.scale}px ${p.originalImageHeight * p.scale}px"></i>`;
      if (p.imageScaleMode === 'STRETCH' && t) { const X = w / t.m00, Y = h / t.m11; return `<i style="opacity:${op};background:${bg} ${-t.m02 * X}px ${-t.m12 * Y}px/${X}px ${Y}px no-repeat"></i>`; }
      return `<i style="opacity:${op};background:${bg} center/${p.imageScaleMode === 'FIT' ? 'contain' : 'cover'} no-repeat"></i>`;
    }
    const { m00: a, m01: c, m02: e, m10: d, m11: f, m12: g } = p.transform, D = a * f - c * d || 1e-9, id = 'g' + gs++, T = `gradientTransform="matrix(${[f / D, -d / D, -c / D, a / D, (c * g - e * f) / D, (e * d - a * g) / D].join(' ')})"`;
    const st = p.stops.map((s) => `<stop offset="${s.position}" stop-color="${col({ ...s.color, a: 1 })}" stop-opacity="${s.color.a}"/>`).join('');
    return `<svg style="position:absolute;inset:0;width:100%;height:100%;opacity:${op}${bl}"><defs>${p.type === 'GRADIENT_LINEAR' ? `<linearGradient id="${id}" x1="0" y1=".5" x2="1" y2=".5" ${T}>${st}</linearGradient>` : `<radialGradient id="${id}" cx=".5" cy=".5" r=".5" ${T}>${st}</radialGradient>`}</defs><rect width="100%" height="100%" fill="url(#${id})"/></svg>`;
  };
  const flat = (ps) => { const p = (ps || []).find((x) => x.visible !== false); return !p ? 'none' : p.type === 'SOLID' ? col(p.color, p.opacity ?? 1) : p.stops ? col(p.stops[0].color) : '#888'; };
  const letters = (n, w, h) => {
    const D = n.derivedTextData, ov = new Map((n.textData.styleOverrideTable || []).map((o) => [o.styleID, o])), fill = (id) => flat((ov.get(id) || n).fillPaints); if (!D) return '';
    const glyphs = D.glyphs.slice(0, D.truncationStartIndex >= 0 ? D.truncationStartIndex : undefined).map((g) => (g.commandsBlob === undefined ? '' : `<path transform="translate(${g.position.x} ${g.position.y})" fill="${fill(g.styleID || 0)}" d="${path(g.commandsBlob, g.fontSize, -1)}"/>`));
    const lines = (D.decorations || []).flatMap((d) => d.rects.map((q) => `<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="${fill(d.styleID || 0)}"/>`));
    return `<svg width="${w}" height="${h}" style="position:absolute;overflow:visible">${glyphs.join('')}${lines.join('')}</svg>`;
  };
  const vector = (n, w, h) => {
    const fill = n.fillGeometry ? `<path d="${path(n.fillGeometry[0].commandsBlob)}" fill="${flat(n.fillPaints)}" fill-rule="${n.fillGeometry[0].windingRule === 'ODD' ? 'evenodd' : 'nonzero'}"/>` : '';
    const line = n.strokePaints?.length ? `<path d="${net(n.vectorData.vectorNetworkBlob)}" fill="none" stroke="${flat(n.strokePaints)}" stroke-width="${n.strokeWeight}" stroke-linecap="${(n.strokeCap || 'butt').toLowerCase().replace('none', 'butt')}" stroke-linejoin="${(n.strokeJoin || 'miter').toLowerCase()}" stroke-dasharray="${(n.dashPattern || []).join(' ')}"/>` : '';
    return `<svg width="${w}" height="${h}" style="position:absolute;overflow:visible">${fill}${line}</svg>`;
  };
  const box = (n, w, h) => {
    let out = `<b style="position:absolute;inset:0;border-radius:inherit;overflow:hidden">${(n.fillPaints || []).map((p) => paint(p, w, h)).join('')}</b>`;
    if (n.strokePaints?.length) {
      const W = n.borderStrokeWeightsIndependent ? [n.borderTopWeight, n.borderRightWeight, n.borderBottomWeight, n.borderLeftWeight].map((v) => v || 0) : Array(4).fill(n.strokeWeight);
      out += `<b style="position:absolute;box-sizing:border-box;inset:${n.strokeAlign === 'OUTSIDE' ? -W[0] : 0}px;border-radius:inherit;border:${n.dashPattern?.length ? 'dashed' : 'solid'} ${flat(n.strokePaints)};border-width:${W.join('px ')}px"></b>`;
    }
    const ch = (kids.get(gid(n.guid)) || []).map((c) => node(c)).join('');
    return out + (n.frameMaskDisabled === false ? `<b style="position:absolute;inset:0;overflow:hidden;border-radius:inherit">${ch}</b>` : ch);
  };
  function node(n, root) {
    const { x: w, y: h } = n.size, t = n.transform, text = n.type === 'TEXT', fx = n.effects || [];
    const s = [`position:absolute;left:0;top:0;width:${w}px;height:${h}px;transform-origin:0 0;transform:matrix(${t.m00},${t.m10},${t.m01},${t.m11},${root ? 0 : t.m02},${root ? 0 : t.m12});opacity:${n.opacity ?? 1}${blend(n.blendMode)}`];
    const r = [n.rectangleTopLeftCornerRadius, n.rectangleTopRightCornerRadius, n.rectangleBottomRightCornerRadius, n.rectangleBottomLeftCornerRadius].map((v) => v || 0); if (!text && r.some(Boolean)) s.push(`border-radius:${r.join('px ')}px`);
    const sh = fx.filter((e) => /SHADOW/.test(e.type)).reverse(), filters = [];
    if (text) filters.push(...sh.map((e) => `drop-shadow(${e.offset.x}px ${e.offset.y}px ${e.radius / 2}px ${col(e.color)})`));
    else if (sh.length) s.push('box-shadow:' + sh.map((e) => `${e.type[0] === 'I' ? 'inset ' : ''}${e.offset.x}px ${e.offset.y}px ${e.radius}px ${e.spread || 0}px ${col(e.color)}`).join());
    for (const e of fx) if (e.type === 'FOREGROUND_BLUR') filters.push(`blur(${e.radius / 2}px)`);
    if (filters.length) s.push('filter:' + filters.join(' '));
    return `<div style="${s.join(';')}">${text ? letters(n, w, h) : n.type === 'VECTOR' ? vector(n, w, h) : box(n, w, h)}</div>`;
  }
  const top = nodeChanges.find((n) => n.parentIndex && n.parentIndex.guid.localID === 1 && n.parentIndex.guid.sessionID === 0);
  return { html: node(top, true), w: top.size.x, h: top.size.y };
}

/** -> a canvas with the first frame; `scale` and `max` (height in page pixels) keep small pictures cheap. */
export async function drawScene(scene, { scale = 1, max = Infinity } = {}) {
  const { html, w, h } = markup(scene), H = Math.min(h, max);
  const box = new DOMParser().parseFromString(`<div style="position:relative;width:${w}px;height:${H}px;overflow:hidden"><style>i{position:absolute;inset:0}</style>${html}</div>`, 'text/html').body.firstChild;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${H * scale}" viewBox="0 0 ${w} ${H}"><foreignObject width="${w}" height="${H}">${new XMLSerializer().serializeToString(box)}</foreignObject></svg>`;
  const im = new Image(); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await im.decode();
  const c = document.createElement('canvas'); c.width = Math.round(w * scale); c.height = Math.round(H * scale); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c;
}
