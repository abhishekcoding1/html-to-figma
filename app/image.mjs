// Picture -> layers. The work runs in a hidden Chrome page on http://lab.localhost; nothing is sent out except Google Fonts names.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'engine'), pics = new Map();
const TYPES = { mjs: 'text/javascript', wasm: 'application/wasm', txt: 'text/plain; charset=utf-8', onnx: 'application/octet-stream', woff2: 'font/woff2' };
export const kindOf = (b) => (b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null);

/** Answers requests for http://lab.localhost. -> true when it was one */
export function serveLab(req, res) {
  if (!/^lab\.localhost(:\d+)?$/.test(req.headers.host || '')) return false;
  const p = new URL(req.url, 'http://x').pathname, head = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin', 'cache-control': 'no-store' };
  const send = (type, data) => { res.writeHead(200, { ...head, 'content-type': type }); res.end(data); };
  if (p === '/') send('text/html; charset=utf-8', '<!DOCTYPE html><meta charset="utf-8"><link rel="icon" href="data:,"><title>lab</title>');
  else if (p.startsWith('/pic/') && pics.has(p.slice(5))) { const d = pics.get(p.slice(5)); send(kindOf(d), d); } else {
    const m = /^\/engine\/([\w-]+(?:\.[\w-]+)+)$/.exec(p), f = m && path.join(DIR, /^InterVariable/.test(m[1]) ? 'fonts' : 'image', m[1]);
    if (f && fs.existsSync(f)) send(TYPES[f.split('.').pop()] || 'application/octet-stream', fs.readFileSync(f)); else { res.writeHead(404, head); res.end(); }
  }
  return true;
}

/** -> { html, files: Map, width, height, stats, compare(png) } */
export async function splitImage(browser, port, bytes, name, onStep) {
  const page = await browser.newPage(), id = randomBytes(8).toString('hex'); pics.set(id, bytes);
  const done = async () => { for (const k of [...pics.keys()]) if (k.startsWith(id)) pics.delete(k); await page.close().catch(() => {}); };
  try {
    await page.goto(`http://lab.localhost:${port}/`); await page.exposeFunction('__step', onStep);
    // started without waiting: long pictures can take longer than one browser call may
    await page.evaluate((u, t) => { window.__out = null; import('/engine/lab.mjs').then((m) => m.convert(u, t, (s) => window.__step(s))).then((r) => { window.__out = { r }; }, (e) => { window.__out = { e: e.message }; }); }, '/pic/' + id, name);
    let out = null; for (const t0 = Date.now(); !out;) { if (Date.now() - t0 > 600000) throw new Error('This picture took too long. Try a smaller part of it.'); await new Promise((r) => setTimeout(r, 400)); if (await page.evaluate(() => !!window.__out)) out = JSON.parse(await page.evaluate(() => JSON.stringify(window.__out))); }
    if (out.e) throw new Error(/decod|source image/i.test(out.e) ? 'This picture cannot be opened.' : out.e);
    const { page: html, assets, W, H, stats } = out.r, files = new Map([['index.html', Buffer.from(html)], ...assets.map((a) => [a.name, Buffer.from(a.b64, 'base64')])]);
    return { files, width: W, height: H, stats, done, compare: async (png) => { pics.set(id + 'b', png); return page.evaluate(async (a, b) => (await (await import('/engine/lab.mjs')).same(a, b, true)).pct, '/pic/' + id, '/pic/' + id + 'b'); } };
  } catch (e) { await done(); throw e; }
}
