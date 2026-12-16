// Finds and reads text in a picture. PP-OCRv5 models on ONNX Runtime, all on this computer.
import * as ort from './ort.wasm.bundle.min.mjs';
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(6, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
ort.env.wasm.wasmPaths = new URL('./', import.meta.url).href; ort.env.logLevel = 'error';
let ready;
const load = () => ready || (ready = (async () => {
  const get = async (f) => new Uint8Array(await (await fetch(new URL(f, import.meta.url))).arrayBuffer());
  const [d, r, t] = await Promise.all([get('det.onnx'), get('rec.onnx'), fetch(new URL('dict.txt', import.meta.url)).then((x) => x.text())]);
  const o = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  return { det: await ort.InferenceSession.create(d, o), rec: await ort.InferenceSession.create(r, o), dict: ['', ...t.replace(/\r/g, '').replace(/\n$/, '').split('\n'), ' '] };
})());

function tensor(cv, w, h, mean, std) {
  const px = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data, n = w * h, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (px[i * 4 + 2 - c] / 255 - mean[c]) / std[c];
  return new ort.Tensor('float32', out, [1, 3, h, w]);
}
const canvas = (w, h) => new OffscreenCanvas(w, h);

/** Text boxes of a source canvas: [{x,y,w,h,score}] */
async function detect(src, W, H, scale) {
  const { det } = await load(), tileW = Math.ceil(1280 / 32) * 32, tileH = 960, over = 96, boxes = [];
  const sw = Math.round(W * scale), sh = Math.round(H * scale);
  for (let ty = 0; ty === 0 || ty + over < sh; ty += tileH - over) for (let tx = 0; tx === 0 || tx + over < sw; tx += (sw <= tileW + 320 ? sw : tileW - over)) {
    const tw = sw <= tileW + 320 ? sw : Math.min(tileW, sw - tx), th = Math.min(tileH, sh - ty), cw = Math.max(64, Math.ceil(tw / 32) * 32), ch = Math.max(64, Math.ceil(th / 32) * 32);
    const cv = canvas(cw, ch), g = cv.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
    g.drawImage(src, tx / scale, ty / scale, tw / scale, th / scale, 0, 0, tw, th);
    const t = tensor(cv, cw, ch, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
    const r = await det.run({ [det.inputNames[0]]: t }), p = r[det.outputNames[0]].data, seen = new Uint8Array(cw * ch), st = new Int32Array(cw * ch);
    for (let s = 0; s < p.length; s++) {
      if (seen[s] || p[s] < 0.3) continue;
      let top = 0, n = 0, sum = 0, x0 = cw, x1 = 0, y0 = ch, y1 = 0; st[top++] = s; seen[s] = 1;
      while (top) { const i = st[--top], x = i % cw, y = (i - x) / cw; n++; sum += p[i]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && !seen[i - 1] && p[i - 1] >= 0.3) { seen[i - 1] = 1; st[top++] = i - 1; } if (x < cw - 1 && !seen[i + 1] && p[i + 1] >= 0.3) { seen[i + 1] = 1; st[top++] = i + 1; }
        if (y > 0 && !seen[i - cw] && p[i - cw] >= 0.3) { seen[i - cw] = 1; st[top++] = i - cw; } if (y < ch - 1 && !seen[i + cw] && p[i + cw] >= 0.3) { seen[i + cw] = 1; st[top++] = i + cw; } }
      const w = x1 - x0 + 1, h = y1 - y0 + 1, score = sum / n; if (score < 0.5 || w < 3 || h < 3) continue;
      const cutTop = ty > 0 && y0 <= 2, cutBot = ty + th < sh && y1 >= th - 3; if (cutTop || cutBot) continue; // the neighbouring tile has it whole
      const d = (w * h * 1.6) / (2 * (w + h));
      boxes.push({ x: (tx + x0 - d) / scale, y: (ty + y0 - d) / scale, w: (w + 2 * d) / scale, h: (h + 2 * d) / scale, score, fill: n / (w * h) });
    }
  }
  return boxes;
}

/** Reads one box. -> { text, conf, chars:[{c,x0,x1}] } with x in picture pixels */
async function read(src, b) {
  const { rec, dict } = await load(), H = 48, w = Math.max(16, Math.round(b.w * H / b.h)), W = Math.max(320, Math.ceil(w / 8) * 8), cv = canvas(W, H), g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.fillStyle = '#808080'; g.fillRect(0, 0, W, H); g.drawImage(src, b.x, b.y, b.w, b.h, 0, 0, w, H);
  const r = await rec.run({ [rec.inputNames[0]]: tensor(cv, W, H, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]) }), o = r[rec.outputNames[0]], [, T, C] = o.dims, p = o.data;
  const chars = []; let last = 0, conf = 0, n = 0;
  for (let t = 0; t < T; t++) {
    let best = 0, v = -1; for (let c = 0; c < C; c++) if (p[t * C + c] > v) { v = p[t * C + c]; best = c; }
    const x = b.x + (t + 0.5) * (W / T) * (b.w / w);
    if (best && best !== last) { chars.push({ c: dict[best] ?? '', x, p: v }); conf += v; n++; } else if (best && chars.length) chars[chars.length - 1].x1 = x;
    last = best;
  }
  return { text: chars.map((c) => c.c).join(''), conf: n ? conf / n : 0, chars };
}

const iou = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h / Math.min(a.w * a.h, b.w * b.h) : 0; };
export { read, detect, iou };
export async function ocr(src, W, H, scales = [1]) {
  let all = []; for (const s of scales) for (const b of await detect(src, W, H, s)) if (!all.some((o) => iou(o, b) > 0.4)) all.push(b);
  const out = [];
  for (const b of all) { b.x = Math.max(0, b.x); b.y = Math.max(0, b.y); b.w = Math.min(W - b.x, b.w); b.h = Math.min(H - b.y, b.h); const r = await read(src, b); if (r.text.trim()) out.push({ ...b, ...r }); }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}
