// Local HTML -> Figma app. UI on http://localhost:4747, uploaded sites on http://<id>.localhost:4748.
// Everything stays in memory on this computer.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { unzipSync } from 'fflate';
import { toFigmaClipboard } from './engine/figclip.mjs';
import { fontFile } from './fonts.mjs';
import { PLUGIN_TOKEN, writeKey } from './token.mjs';
import { serveLab, splitImage, kindOf } from './image.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = 4747, SITE_PORT = 4748, VERSION = '1.3';
// Changes with any change to the app, so an older copy that is still running can be told apart.
const BUILD = createHash('sha1').update(['server.mjs', 'fonts.mjs', 'engine/capture.js', 'engine/figclip.mjs', 'public/index.html', 'public/app.js', 'public/image.js', 'image.mjs', ...['lab', 'ocr', 'type', 'seg', 'trace', 'fitter'].map((f) => `engine/image/${f}.mjs`)].map((f) => fs.readFileSync(path.join(DIR, f))).join()).digest('hex').slice(0, 10);
const ENGINE = fs.readFileSync(path.join(DIR, 'engine/capture.js'), 'utf8');
const MAX_UPLOAD = 500 * 1024 * 1024;
const projects = new Map(), jobs = new Map();
const keep = (map, n) => { while (map.size > n) map.delete(map.keys().next().value); };
const id = () => randomBytes(6).toString('hex');

const MIME = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', txt: 'text/plain; charset=utf-8', xml: 'application/xml', wasm: 'application/wasm' };
const mimeOf = (p) => MIME[p.split('.').pop().toLowerCase()] || 'application/octet-stream';

// ---------- uploaded sites ----------
function openProject(bytes, name) {
  const files = new Map();
  for (const [p, data] of Object.entries(unzipSync(bytes, { filter: (f) => !/(^|[\\/])(__MACOSX|node_modules|\.git)[\\/]|\.DS_Store$/.test(f.name) && f.originalSize < 200 * 1024 * 1024 }))) if (!/[\\/]$/.test(p)) files.set(p.replace(/\\/g, '/').replace(/^\.?\//, ''), data);
  const html = [...files.keys()].filter((p) => /\.html?$/i.test(p));
  if (!html.length) {
    if (files.has('package.json') || [...files.keys()].some((p) => /\/package\.json$/.test(p))) throw new Error('This is project source code, not a finished website. Run "npm run build" first, then add the dist / build / out folder.');
    throw new Error('No .html page was found in this file.');
  }
  // Site root = folder of the shallowest index.html, so /assets/... links work.
  const depth = (p) => p.split('/').length;
  const index = html.filter((p) => /(^|\/)index\.html?$/i.test(p)).sort((a, b) => depth(a) - depth(b) || a.length - b.length)[0] || html.slice().sort((a, b) => depth(a) - depth(b))[0];
  const root = index.includes('/') ? index.slice(0, index.lastIndexOf('/') + 1) : '';
  const pages = html.sort((a, b) => (b === index) - (a === index) || depth(a) - depth(b) || a.localeCompare(b));
  const warn = /<script[^>]+src=["'][^"']*\/src\/[^"']+\.(jsx|tsx|ts)["']/i.test(Buffer.from(files.get(index)).toString('utf8')) ? 'This looks like React/Vite source code. If the page comes out empty, run "npm run build" and add the dist folder.' : '';
  const pid = id(); projects.set(pid, { files, root, name }); keep(projects, 8);
  return { project: pid, name, pages, warn };
}
const siteUrl = (pid, page) => { const p = projects.get(pid); const inRoot = page.startsWith(p.root); return `http://${pid}.localhost:${SITE_PORT}/${(inRoot ? page.slice(p.root.length) : '__up/' + page).split('/').map(encodeURIComponent).join('/')}`; };

const site = http.createServer((req, res) => {
  if (serveLab(req, res)) return;
  const pid = (req.headers.host || '').split('.')[0], p = projects.get(pid);
  const bad = (c) => { res.writeHead(c); res.end(); };
  if (!p || !/^[0-9a-f]{12}\.localhost(:\d+)?$/.test(req.headers.host || '')) return bad(404);
  let url; try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, ''); } catch { return bad(400); }
  const key = url.startsWith('__up/') ? url.slice(5) : p.root + url;
  const tries = [key, key.replace(/\/?$/, '/index.html').replace(/^\//, ''), key + '.html', url];
  let hit = tries.find((t) => p.files.has(t));
  if (!hit) { const low = key.toLowerCase(); hit = [...p.files.keys()].find((f) => f.toLowerCase() === low); } // Windows-made sites mix cases
  if (!hit && !/\.[a-z0-9]{2,5}$/i.test(url) && p.files.has(p.root + 'index.html')) hit = p.root + 'index.html'; // single-page apps
  if (!hit) return bad(404);
  const data = p.files.get(hit), m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || ''), head = { 'content-type': mimeOf(hit), 'accept-ranges': 'bytes' };
  if (m) { const a = +m[1], b = Math.min(m[2] ? +m[2] : data.length - 1, data.length - 1); res.writeHead(206, { ...head, 'content-range': `bytes ${a}-${b}/${data.length}` }); return res.end(data.subarray(a, b + 1)); }
  res.writeHead(200, head); res.end(data);
});

// ---------- browser ----------
const CHROMES = [process.env.CHROME_PATH, ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).flatMap((b) => [path.join(b, 'Google/Chrome/Application/chrome.exe'), path.join(b, 'Microsoft/Edge/Application/msedge.exe')]), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'];
let browserP = null;
function browser() {
  if (!browserP) {
    const exe = CHROMES.find((p) => p && fs.existsSync(p)); if (!exe) return Promise.reject(new Error('Google Chrome was not found. Install Chrome and try again.'));
    browserP = puppeteer.launch({ executablePath: exe, headless: true, args: ['--hide-scrollbars', '--no-first-run', '--mute-audio', '--force-color-profile=srgb', '--font-render-hinting=none'] });
    browserP.then((b) => b.on('disconnected', () => { browserP = null; }), () => { browserP = null; });
  }
  return browserP;
}
const isPrivate = (host) => { const h = host.replace(/^\[|\]$/g, '').toLowerCase(); return h === 'localhost' || /\.(localhost|local|internal)$/.test(h) || (net.isIP(h) !== 0 && (/^(0|10|127|169\.254|192\.168)\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^(::|f[cd]|fe80|::ffff:)/.test(h))); };

async function capturePage({ url, name, width, height, autoLayout, page: group }) {
  const b = await browser(), page = await b.newPage();
  try {
    const own = new URL(url).host, seen = new Map(), ua = (await b.userAgent()).replace('Headless', '');
    await page.setBypassCSP(true);
    await page.setViewport({ width, height: height || (width < 600 ? 844 : 900), deviceScaleFactor: 1 });
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    page.on('response', (r) => { if (/^(image|stylesheet|font)$/.test(r.request().resourceType()) && r.ok()) seen.set(r.url(), r.buffer().then((buf) => ({ mime: (r.headers()['content-type'] || '').split(';')[0], b64: buf.toString('base64') }), () => null)); });
    const allowed = (u) => /^https?:$/.test(u.protocol) && (u.host === own || !isPrivate(u.hostname));
    await page.exposeFunction('__h2fFetch', async (u) => {
      const hit = await seen.get(u); if (hit && hit.b64) return hit;
      let at = new URL(u);
      for (let hop = 0; hop < 5; hop++) {
        if (!allowed(at)) return null;
        const local = at.port === String(SITE_PORT) && at.hostname.endsWith('.localhost');
        const r = await fetch(local ? `http://127.0.0.1:${SITE_PORT}${at.pathname}${at.search}` : at, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { ...(local ? {} : { referer: url }), accept: 'image/*,*/*', 'user-agent': ua } }).catch(() => null);
        if (!r) return null;
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { at = new URL(r.headers.get('location'), at); continue; }
        if (!r.ok) return null;
        return { mime: (r.headers.get('content-type') || '').split(';')[0], b64: Buffer.from(await r.arrayBuffer()).toString('base64') };
      }
      return null;
    });
    await page.exposeFunction('__h2fShoot', async (c) => ({ mime: 'image/png', b64: await page.screenshot({ clip: { x: c.x, y: c.y, width: c.w, height: c.h }, encoding: 'base64', captureBeyondViewport: true, omitBackground: true }) }));
    const res = await page.goto(url, { waitUntil: 'networkidle2', timeout: 45000 }).catch((e) => { if (/timeout/i.test(e.message)) return null; throw new Error('The page did not open: ' + e.message.split('\n')[0]); });
    if (res && res.status() >= 400) throw new Error(`The page returned an error (HTTP ${res.status()})`);
    await page.bringToFront();
    await page.evaluate(ENGINE);
    await page.evaluate(() => __h2f.prepare());
    await page.waitForNetworkIdle({ idleTime: 400, timeout: 8000 }).catch(() => {});
    const shot = await page.screenshot({ fullPage: true, type: 'jpeg', quality: 70, encoding: 'base64' }).catch(() => null);
    const doc = JSON.parse(await page.evaluate(async (o) => JSON.stringify(await __h2f.capture({ ...o, fetchBytes: (u) => __h2fFetch(u), shoot: (c) => __h2fShoot(c) })), { name, autoLayout }));
    if (!doc) throw new Error('The page is empty.');
    doc.page = group; doc.width = width; return { doc, shot };
  } finally { await page.close().catch(() => {}); }
}

// A picture is first rebuilt as a small page of its own, which then goes through the same converter as any other page.
async function captureImage({ image, name }, slot) {
  const b = await browser(), lab = await splitImage(b, SITE_PORT, image, name, (s) => { slot.step = s; }), pid = id();
  try {
    slot.step = 'Building the frame'; slot.width = lab.width; projects.set(pid, { files: lab.files, root: '', name });
    const url = siteUrl(pid, 'index.html'), r = await capturePage({ url, name, width: lab.width, height: Math.min(lab.height, 900), autoLayout: false, page: name }), p = await b.newPage();
    try { await p.setViewport({ width: lab.width, height: Math.min(lab.height, 1200) }); await p.goto(url, { waitUntil: 'networkidle2', timeout: 45000 }); slot.match = await lab.compare(Buffer.from(await p.screenshot({ clip: { x: 0, y: 0, width: lab.width, height: lab.height }, captureBeyondViewport: true }))); } catch { /* only the score is missing */ } finally { await p.close().catch(() => {}); }
    slot.stats = lab.stats; return r;
  } finally { projects.delete(pid); await lab.done(); }
}

// One page at a time, across all jobs: Chrome stops drawing background tabs, so parallel pages hang on screenshots and scroll reveals.
let queue = Promise.resolve();
const runJob = (job, tasks) => (queue = queue.then(() => runTasks(job, tasks)).catch((e) => console.error(e)));
async function runTasks(job, tasks) {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++, t = tasks[i], slot = job.results[i]; slot.state = 'running';
      try { const { doc, shot } = t.image ? await captureImage(t, slot) : await capturePage(t); Object.assign(slot, { state: 'done', doc, shot, layers: doc.count, h: Math.round(doc.h), warnings: doc.warnings }); } catch (e) { Object.assign(slot, { state: 'error', error: e.message }); }
    }
  };
  await worker(); job.done = true;
}
const docsOf = (job, ids) => job.results.filter((r) => r.state === 'done' && (!ids || ids.includes(r.i))).map((r) => r.doc);
const publicJob = (j) => ({ id: j.id, title: j.title, done: j.done, results: j.results.map(({ doc, shot, ...r }) => r) });

// ---------- app ----------
const body = (req, max) => new Promise((res, rej) => { const parts = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { rej(new Error('The file is too big (500 MB limit).')); req.destroy(); } else parts.push(c); }); req.on('end', () => res(Buffer.concat(parts))); req.on('error', rej); });
const STATIC = { '/': 'public/index.html', '/app.js': 'public/app.js', '/image.js': 'public/image.js', '/fflate.js': 'node_modules/fflate/umd/index.js' };

const app = http.createServer(async (req, res) => {
  const send = (code, data, type = 'application/json', extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data)); };
  try {
    if (!/^(localhost|127\.0\.0\.1):4747$/.test(req.headers.host || '')) return send(403, 'no', 'text/plain');
    const url = new URL(req.url, 'http://localhost'), p = url.pathname;
    if (p.startsWith('/plugin/')) { // Figma plugin: its page has no origin, so it proves itself with the token
      const cors = { 'access-control-allow-origin': '*' };
      if (url.searchParams.get('token') !== PLUGIN_TOKEN) return send(403, {}, undefined, cors);
      if (p === '/plugin/jobs') return send(200, [...jobs.values()].reverse().map(publicJob).filter((j) => j.results.some((r) => r.state === 'done')), undefined, cors);
      if (p === '/plugin/font') { const q = url.searchParams, f = await fontFile(q.get('family') || '', Number(q.get('weight')) || 400, q.get('italic') === '1'); return f ? send(200, f, 'application/octet-stream', cors) : send(404, {}, undefined, cors); }
      const job = jobs.get(url.searchParams.get('job')), i = Number(url.searchParams.get('i')), r = job && job.results[i];
      return r && r.doc ? send(200, { ...r.doc, fonts: undefined }, undefined, cors) : send(404, {}, undefined, cors);
    }
    if (STATIC[p] && req.method === 'GET') return send(200, fs.readFileSync(path.join(DIR, STATIC[p])), p === '/' ? MIME.html : MIME.js);
    if (p === '/api/ping') return send(200, { ok: 'html-to-figma', version: VERSION, build: BUILD });
    if (!p.startsWith('/api/')) return send(404, {});
    if (req.headers['x-h2f'] !== '1') return send(403, {}); // other websites cannot add this header
    if (p === '/api/upload' && req.method === 'POST') return send(200, openProject(new Uint8Array(await body(req, MAX_UPLOAD)), url.searchParams.get('name') || 'site'));
    if (p === '/api/convert' && req.method === 'POST') {
      const q = JSON.parse((await body(req, 1e6)).toString()), widths = (q.widths || [1440]).map(Number).filter((w) => w >= 240 && w <= 3840);
      const proj = q.project && projects.get(q.project); if (q.project && !proj) throw new Error('Add the file again: the app was restarted.');
      const pages = q.url ? [{ url: /^https?:\/\//i.test(q.url) ? q.url : 'https://' + q.url }] : q.pages.filter((x) => proj.files.has(x)).map((x) => ({ url: siteUrl(q.project, x), file: x }));
      if (q.url && !URL.canParse(pages[0].url)) throw new Error('This link is not valid.');
      const tasks = pages.flatMap((pg) => { const u = new URL(pg.url), label = pg.file ? pg.file.replace(/\.html?$/i, '') : u.hostname.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname); return widths.map((w) => ({ url: pg.url, width: w, page: label, name: widths.length > 1 ? `${label} – ${w < 600 ? 'Mobile' : w < 1100 ? 'Tablet' : 'Desktop'} ${w}` : label, autoLayout: q.autoLayout !== false })); });
      if (!tasks.length) throw new Error('No page is selected.');
      const job = { id: id(), title: q.url || proj.name, done: false, results: tasks.map((t, i) => ({ i, name: t.name, width: t.width, state: 'wait' })) };
      jobs.set(job.id, job); keep(jobs, 6); runJob(job, tasks); return send(200, publicJob(job));
    }
    if (p === '/api/image' && req.method === 'POST') { // body: the pictures one after another, sizes and names in the query
      const all = await body(req, 200 * 1024 * 1024), list = JSON.parse(url.searchParams.get('list') || '[]'), tasks = []; let at = 0;
      for (const [file, size] of list) { const image = all.subarray(at, at += size); if (!kindOf(image)) throw new Error(`${file} is not a PNG, JPG or WebP picture.`); const label = String(file).replace(/\.\w+$/, '').slice(0, 80) || 'Image'; tasks.push({ image, name: label }); }
      if (!tasks.length) throw new Error('Add a PNG, JPG or WebP picture.');
      const job = { id: id(), title: tasks.length > 1 ? `${tasks.length} pictures` : tasks[0].name, done: false, results: tasks.map((t, i) => ({ i, name: t.name, state: 'wait' })) };
      jobs.set(job.id, job); keep(jobs, 6); runJob(job, tasks); return send(200, publicJob(job));
    }
    const job = jobs.get(url.searchParams.get('job')); if (!job) return send(404, { error: 'This conversion is no longer in memory.' });
    const ids = url.searchParams.has('i') ? url.searchParams.get('i').split(',').map(Number) : null;
    if (p === '/api/job') return send(200, publicJob(job));
    if (p === '/api/shot') { const s = job.results[ids[0]]?.shot; return s ? send(200, Buffer.from(s, 'base64'), 'image/jpeg') : send(404, {}); }
    if (p === '/api/clip') return send(200, await toFigmaClipboard(docsOf(job, ids), { fontFile }), 'text/plain; charset=utf-8');
    if (p === '/api/file') return send(200, { h2f: 1, docs: docsOf(job, ids).map((d) => ({ ...d, fonts: undefined })) });
    return send(404, {});
  } catch (e) { if (!res.headersSent) send(400, { error: e.message }); }
});

const openUi = () => { if (!process.argv.includes('--no-open') && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', `http://localhost:${PORT}`], { detached: true, stdio: 'ignore' }).unref(); };
let replaced = false;
app.on('error', async (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  const other = await fetch(`http://localhost:${PORT}/api/ping`, { signal: AbortSignal.timeout(4000) }).then((r) => r.json()).catch(() => null);
  if (!other || other.ok !== 'html-to-figma') { console.log(`Another program is using port ${PORT}. Close it and run START.bat again.`); process.exit(1); }
  if (other.build === BUILD) { console.log('The app is already running. Opening the browser.'); openUi(); setTimeout(() => process.exit(0), 800); return; }
  if (replaced || process.platform !== 'win32') { console.log('An older version is still running. Close its window and run START.bat again.'); process.exit(1); }
  replaced = true; console.log('Closing the older version that was still running...');
  const row = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/)).find((c) => c[1] === `127.0.0.1:${PORT}` && c[2] === '0.0.0.0:0');
  try { execFileSync('taskkill', ['/PID', row[4], '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
  setTimeout(listen, 800);
});
const listen = () => app.listen(PORT, '127.0.0.1');
const started = () => site.listen(SITE_PORT, '127.0.0.1', () => { console.log(`\n  HTML to Figma ${VERSION} is running:  http://localhost:${PORT}\n  Close this window to stop it.\n`); openUi(); });
writeKey(); app.once('listening', started); listen();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { if (browserP) await (await browserP).close().catch(() => {}); process.exit(0); });
