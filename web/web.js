// The browser-only version. app.js and image.js talk to /api/...; here the page answers those calls itself, without a server.
(() => {
  const RELAY = 'https://html-to-figma-relay.abhishek-projects.workers.dev'; // the relay that reads website links (a Cloudflare Worker)
  // A website link opens in the same light or dark look as in the visitor's own browser. Files keep the light look.
  const HERE = new URL('./', location.href), at = (p) => new URL(p, HERE).href, net = window.fetch.bind(window), nap = (ms) => new Promise((r) => setTimeout(r, ms));
  const projects = new Map(), jobs = new Map(), uid = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const MIME = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', txt: 'text/plain; charset=utf-8', xml: 'application/xml', wasm: 'application/wasm' };
  const b64 = (blob) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result).split(',')[1] || ''); f.onerror = rej; f.readAsDataURL(blob); });
  const bytesOf = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  // ---------- the visitor's files, kept in this browser while the page is open ----------
  const tab = uid(); let count = 0;
  const worker = (async () => {
    if (!('serviceWorker' in navigator) || !window.caches || !navigator.locks) throw new Error('This browser cannot convert pages here. Open this site in Chrome or Edge, not in a private window.');
    // Every open tab holds a lock with its own name. Files of tabs that are gone are removed here.
    navigator.locks.request('h2f-' + tab, () => new Promise(() => {})); const open = new Set((await navigator.locks.query()).held.map((l) => l.name));
    for (const k of await caches.keys()) if (k.startsWith('h2f-') && !k.startsWith(`h2f-${tab}.`) && !open.has(k.split('.')[0])) await caches.delete(k);
    await navigator.serviceWorker.register(at('sw.js')); await navigator.serviceWorker.ready;
    for (let i = 0; !navigator.serviceWorker.controller; i++) { if (i > 100) throw new Error('The page is not ready. Reload it and try again.'); await nap(50); }
  })(); worker.catch(() => {});
  const drop = (pid) => { projects.delete(pid); caches.delete('h2f-' + pid); };
  addEventListener('pagehide', (e) => { if (!e.persisted) for (const pid of projects.keys()) caches.delete('h2f-' + pid); });
  async function keep(files, root, name) {
    await worker; const pid = `${tab}.${++count}`, box = await caches.open('h2f-' + pid), base = HERE.pathname;
    await Promise.all([...files].map(([p, d]) => box.put(base + '__file/' + encodeURIComponent(p), new Response(d, { headers: { 'content-type': MIME[p.split('.').pop().toLowerCase()] || 'application/octet-stream' } }))));
    await box.put(base + '__list', new Response(JSON.stringify({ root, names: [...files.keys()] }))); projects.set(pid, { files: new Set(files.keys()), root, name });
    while (projects.size > 8) drop(projects.keys().next().value);
    return pid;
  }
  const siteUrl = (pid, page) => { const { root } = projects.get(pid); return at(`site/${pid}/` + (page.startsWith(root) ? page.slice(root.length) : '__up/' + page).split('/').map(encodeURIComponent).join('/')); };

  async function openProject(bytes, name) {
    const files = new Map(), skip = /(^|[\\/])(__MACOSX|node_modules|\.git)[\\/]|\.DS_Store$/;
    for (const [p, data] of Object.entries(fflate.unzipSync(bytes, { filter: (f) => !skip.test(f.name) && f.originalSize < 200 * 1024 * 1024 }))) if (!/[\\/]$/.test(p)) files.set(p.replace(/\\/g, '/').replace(/^\.?\//, ''), data);
    const html = [...files.keys()].filter((p) => /\.html?$/i.test(p)), depth = (p) => p.split('/').length;
    if (!html.length) throw new Error([...files.keys()].some((p) => /(^|\/)package\.json$/.test(p)) ? 'This is project source code, not a finished website. Run "npm run build" first, then add the dist / build / out folder.' : 'No .html page was found in this file.');
    const index = html.filter((p) => /(^|\/)index\.html?$/i.test(p)).sort((a, b) => depth(a) - depth(b) || a.length - b.length)[0] || html.slice().sort((a, b) => depth(a) - depth(b))[0];
    const root = index.includes('/') ? index.slice(0, index.lastIndexOf('/') + 1) : '', pages = html.sort((a, b) => (b === index) - (a === index) || depth(a) - depth(b) || a.localeCompare(b));
    const warn = /<script[^>]+src=["'][^"']*\/src\/[^"']+\.(jsx|tsx|ts)["']/i.test(new TextDecoder().decode(files.get(index))) ? 'This looks like React/Vite source code. If the page comes out empty, run "npm run build" and add the dist folder.' : '';
    return { project: await keep(files, root, name), name, pages, warn };
  }

  // ---------- a page in a hidden frame -> layers ----------
  let engine = null; const engineCode = () => engine || (engine = net(at('web/engine/capture.js')).then((r) => r.text()));
  const until = (p, ms, text) => Promise.race([p, nap(ms).then(() => { throw new Error(text); })]);
  function frame(width, height, scheme = 'light') {
    const f = document.createElement('iframe'), k = Math.min(1, innerWidth / width, innerHeight / height); f.tabIndex = -1; f.setAttribute('aria-hidden', 'true'); f.title = 'Conversion';
    f.style.cssText = `position:fixed;left:0;top:0;border:0;width:${width}px;height:${height}px;transform-origin:0 0;transform:scale(${k});opacity:0;pointer-events:none;z-index:-1;color-scheme:${scheme}`; return f;
  }
  // Pictures from other websites: read them when that website allows it.
  async function fetchBytes(u, ref) {
    for (const cache of ['default', 'reload']) { try { const r = await net(u, { cache, signal: AbortSignal.timeout(20000) }); if (r.ok) { const b = await r.blob(); return { mime: b.type.split(';')[0], b64: await b64(b) }; } } catch { /* try once more past the cache */ } }
    return RELAY ? (await links()).read(u, ref).catch(() => null) : null;
  }
  async function capturePage({ url, name, width, height, autoLayout, page }) {
    const f = frame(width, height || (width < 600 ? 844 : 900)), own = (u) => new URL(u, location.href).origin === location.origin;
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin'); f.src = url;
    const loaded = new Promise((r) => f.addEventListener('load', r, { once: true })); document.body.append(f);
    const win = () => { let w = null; try { w = f.contentWindow; void w.document.body; } catch { w = null; } if (!w || !w.document.body) throw new Error('This page opens another website, so it cannot be converted.'); return w; };
    const quiet = async (idle, max) => {
      const t0 = performance.now(); let n = -1, t = t0;
      while (performance.now() - t0 < max) { const c = win().performance.getEntriesByType('resource').length; if (c !== n) { n = c; t = performance.now(); } else if (performance.now() - t > idle) return; await nap(60); }
    };
    try {
      await Promise.race([loaded, nap(45000)]); await quiet(500, 8000);
      const w = win(); w.eval(await engineCode()); await w.__h2f.prepare(); await quiet(400, 8000);
      const doc = JSON.parse(JSON.stringify(await w.__h2f.capture({ name, autoLayout, fetchBytes: (u) => (/^(blob|data):/.test(u) || own(u) ? null : fetchBytes(u)) })));
      if (!doc) throw new Error('The page is empty.');
      doc.page = page; doc.width = width; return doc;
    } finally { f.remove(); }
  }

  // ---------- a website link ----------
  let linkTool = null; const links = async () => linkTool || (linkTool = (await import(at('web/remote.mjs'))).createRemote({ relay: RELAY, engine: engineCode, frame: (w, h) => frame(w, h, matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') }));
  async function captureLink(t) {
    const tool = await links(); t.site.page = t.site.page || tool.load(t.site.url); const page = await t.site.page;
    const doc = await tool.capture(page, { name: t.name, width: t.width, autoLayout: t.autoLayout, bytes: fetchBytes }); doc.page = t.page; doc.width = t.width; return doc;
  }

  // ---------- a picture -> a small page of its own, which then goes the same way ----------
  async function captureImage({ image, name }, slot) {
    await worker; const f = frame(800, 600), src = URL.createObjectURL(image), end = () => { f.remove(); URL.revokeObjectURL(src); }; let pid = null;
    const ready = new Promise((r) => { const on = (e) => { if (e.source === f.contentWindow && e.data === 'h2f-lab') { removeEventListener('message', on); r(); } }; addEventListener('message', on); });
    f.src = at('web/lab.html'); document.body.append(f);
    try {
      await until(ready, 60000, 'The image tool did not load. Check the internet connection and try again.'); const lab = f.contentWindow.lab;
      const { page: html, assets, W, H, stats } = await until(lab.convert(src, name, (s) => { slot.step = s; }), 600000, 'This picture took too long. Try a smaller part of it.').catch((e) => { throw new Error(/decod|source image/i.test(e.message) ? 'This picture cannot be opened.' : e.message); });
      slot.step = 'Building the frame'; slot.width = W; pid = await keep(new Map([['index.html', html], ...Array.from(assets, (a) => [a.name, bytesOf(a.b64)])]), '', name);
      const doc = await capturePage({ url: siteUrl(pid, 'index.html'), name, width: W, height: Math.min(H, 900), autoLayout: false, page: name }); slot.stats = JSON.parse(JSON.stringify(stats));
      const score = async (canvas) => { const u = URL.createObjectURL(await new Promise((r) => canvas.toBlob(r))); try { return (await lab.same(src, u, true)).pct; } finally { URL.revokeObjectURL(u); } };
      return { doc, score, end };
    } catch (e) { end(); throw e; } finally { if (pid) drop(pid); }
  }

  // ---------- fonts that are not in the page: Inter comes along, the rest are on the visitor's computer ----------
  const LIKE = { arial: 'Arimo', 'arial nova': 'Arimo', helvetica: 'Arimo', 'helvetica neue': 'Arimo', 'times new roman': 'Tinos', times: 'Tinos', 'courier new': 'Cousine', courier: 'Cousine', georgia: 'Gelasio', calibri: 'Carlito', cambria: 'Caladea', 'segoe ui': 'Open Sans', 'segoe ui variable': 'Open Sans', 'segoe ui variable text': 'Open Sans', 'segoe ui variable display': 'Open Sans', verdana: 'Open Sans', tahoma: 'Open Sans', 'trebuchet ms': 'Fira Sans', consolas: 'Inconsolata', impact: 'Anton', 'comic sans ms': 'Comic Neue' };
  const WORDS = { 100: ['Thin'], 200: ['ExtraLight', 'Extra Light'], 300: ['Light'], 400: ['', 'Regular'], 500: ['Medium'], 600: ['Semibold', 'SemiBold', 'Semi Bold'], 700: ['Bold'], 800: ['ExtraBold', 'Extra Bold'], 900: ['Black'] };
  const near = (w) => Object.keys(WORDS).map(Number).sort((a, b) => Math.abs(a - w) - Math.abs(b - w) || (w > 500 ? b - a : a - b)), plain = (s) => s.toLowerCase().replace(/-/g, ' ');
  let mine = null; const asked = new Set(), google = new Map();
  async function readFonts() {
    const m = new Map(); for (const f of await window.queryLocalFonts()) { m.set(plain(f.fullName), f); if (/^regular$/i.test(f.style)) m.set(plain(f.family), f); }
    if (!m.size) throw new Error('No fonts'); mine = m; asked.clear();
  }
  const pen = document.createElement('canvas').getContext('2d');
  const installed = (fam) => ['monospace', 'serif'].some((b) => { const t = 'mmmwwwiiill10OQ@&'; pen.font = `72px ${b}`; const a = pen.measureText(t).width; pen.font = `72px "${fam.replace(/"/g, '')}", ${b}`; return Math.abs(pen.measureText(t).width - a) > 0.01; });
  const css = (query) => net('https://fonts.googleapis.com/css2?family=' + query).then((r) => (r.ok ? r.text() : ''), () => '');
  function googleFont(family, weight, italic) {
    const k = [family, weight, italic].join(), name = encodeURIComponent(family).replace(/%20/g, '+');
    if (!google.has(k)) google.set(k, (async () => {
      for (const it of italic ? [true, false] : [false]) for (const w of near(weight)) {
        const text = await css(name + (it ? ':ital,wght@1,' : ':wght@') + w), u = /url\((https:[^)]+)\)/.exec(text.slice(Math.max(0, text.indexOf('/* latin */'))));
        if (u) return new Uint8Array(await (await net(u[1])).arrayBuffer());
      }
      return null;
    })().catch(() => null));
    return google.get(k);
  }
  async function fontFile(family, weight, italic) {
    const low = family.toLowerCase(); if (low === 'inter') return new Uint8Array(await (await net(at(`web/engine/fonts/InterVariable${italic ? '-Italic' : ''}.woff2`))).arrayBuffer());
    if (mine) for (const it of italic ? [' italic', ''] : ['']) for (const w of near(weight)) for (const s of WORDS[w]) { const f = mine.get(plain(family + (s && ' ' + s) + it)); if (f) return new Uint8Array(await (await f.blob()).arrayBuffer()); }
    if (!installed(family)) return null;
    if (/^(arial|times|courier|calibri|cambria|helvetica)/.test(low)) weight = weight >= 600 ? 700 : 400; // the look-alikes have two weights
    return /symbol|nirmala|yahei/.test(low) ? null : googleFont(LIKE[low] || family, weight, italic);
  }
  // Fonts whose free twin has the very same letter widths (Arial and Arimo, Times New Roman and Tinos...): no need to ask for them.
  const SAME = /^(arial|helvetica|helvetica neue|times new roman|times|courier new|courier|calibri|cambria|georgia)$/;
  // The fonts of this computer that the design really shows, not the ones it only lists as a spare.
  function note(doc) {
    const have = new Set((doc.fonts?.faces || []).map((x) => x.fam)), walk = (n) => { for (const r of n.runs || []) for (const c of r.f.css || []) { const low = c.toLowerCase(); if (have.has(low) || low === 'inter') break; if (installed(c)) { if (!SAME.test(low)) asked.add(c); break; } } (n.ch || []).forEach(walk); }; walk(doc.root);
  }
  // Offers exact letters when a design uses fonts of this computer.
  function offer(panel, again) {
    panel.querySelector('.fonts')?.remove(); const names = [...asked]; if (mine || !names.length || !window.queryLocalFonts) return;
    const p = document.createElement('div'), t = document.createElement('p'), b = document.createElement('button'); p.className = 'fonts'; t.setAttribute('role', 'status');
    const list = names.slice(0, 3).join(', '), one = names.length === 1;
    t.textContent = `This design uses ${list} from your computer. Press Use my fonts and choose Allow to get the exact letters. Without ${one ? 'it' : 'them'}, a similar font is used.`;
    b.className = 'btn'; b.type = 'button'; b.textContent = 'Use my fonts';
    b.onclick = async () => {
      b.disabled = true;
      try { await readFonts(); } catch {
        b.disabled = false; const state = await navigator.permissions.query({ name: 'local-fonts' }).then((x) => x.state, () => 'denied');
        t.textContent = state === 'denied'
          ? 'Fonts are blocked for this site. Click the icon left of the web address, open Site settings, set Fonts to Allow, then reload this page.'
          : 'The browser did not get an answer. Press Use my fonts again and choose Allow in the small window that opens.';
        return;
      }
      b.textContent = 'Drawing the text again…'; try { await again(); p.remove(); toast('Done. The text now uses your own fonts.'); } catch (e) { b.remove(); t.textContent = e.message; }
    };
    p.append(t, b); panel.querySelector('.note').after(p);
  }

  // ---------- jobs ----------
  let clipTool = null, drawTool = null;
  const clipboard = async (docs, o) => (await (clipTool || (clipTool = import(at('web/engine/figclip.mjs'))))).toFigmaClipboard(docs, { fontFile, ...o });
  const picture = async (scene, o) => (await (drawTool || (drawTool = import(at('web/preview.mjs'))))).drawScene(scene, o);
  async function finish(slot, doc, score) {
    let scene = null; slot.clip = await clipboard([doc], { onScene: (s) => { scene = s; } });
    try { const c = await picture(scene, { scale: Math.min(1, 1000 / doc.w), max: doc.w * 1.2 }); slot.shot = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85)); } catch (e) { console.warn('preview', e); }
    if (score) { try { slot.match = await score(await picture(scene)); } catch (e) { console.warn('score', e); } }
  }
  let queue = Promise.resolve();
  const runJob = (j, tasks) => { queue = queue.then(() => work(j, tasks)).catch((e) => console.error(e)); };
  async function work(j, tasks) {
    asked.clear();
    for (const [i, t] of tasks.entries()) {
      const slot = j.results[i]; slot.state = 'running'; let im = null;
      try {
        if (t.image) im = await captureImage(t, slot); const doc = im ? im.doc : await (t.site ? captureLink(t) : capturePage(t)); note(doc); await finish(slot, doc, im && im.score);
        Object.assign(slot, { state: 'done', doc, layers: doc.count, h: Math.round(doc.h), warnings: doc.warnings });
      } catch (e) { console.warn(e); Object.assign(slot, { state: 'error', error: e.message }); } finally { if (im) im.end(); }
    }
    j.done = true; offer(document.getElementById(j.image ? 'imgOut' : 'out'), async () => { j.all = null; for (const r of j.results) if (r.doc) await finish(r, r.doc); await refresh(j); });
  }
  // After new fonts: hand the fresh copies to the two lists on the page (their state lives in app.js and image.js).
  async function refresh(j) {
    const ok = j.results.filter((r) => r.state === 'done');
    if (j.image) { if (imgJob?.id !== j.id) return; for (const r of ok) await imgLoad(r.i); if (ok.length > 1) await imgLoad('all'); document.getElementById('imgGrid').replaceChildren(); imgDraw(); return; }
    if (job?.id !== j.id) return; for (const r of ok) await load(r.i); await load('all'); document.getElementById('grid').replaceChildren(); draw();
  }
  const show = (j) => ({ id: j.id, title: j.title, done: j.done, results: j.results.map(({ doc, shot, clip, ...r }) => r) });
  const addJob = (j, tasks) => { j.results = tasks.map((t, i) => ({ i, name: t.name, width: t.width, state: 'wait' })); jobs.set(j.id, j); while (jobs.size > 6) jobs.delete(jobs.keys().next().value); runJob(j, tasks); return show(j); };
  const isPicture = (b) => (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45);

  async function answer(path, opt) {
    const url = new URL(path, location.href), p = url.pathname, q = url.searchParams;
    if (p === '/api/ping') return { ok: 'html-to-figma', version: '1.3', build: 'web' };
    if (p === '/api/upload') return openProject(opt.body, q.get('name') || 'site');
    if (p === '/api/convert') {
      const o = JSON.parse(opt.body), named = (label, w) => (o.widths.length > 1 ? `${label} – ${w < 600 ? 'Mobile' : w < 1100 ? 'Tablet' : 'Desktop'} ${w}` : label);
      if (o.url) {
        const link = /^https?:\/\//i.test(o.url) ? o.url : 'https://' + o.url; if (!URL.canParse(link) || !new URL(link).hostname.includes('.')) throw new Error('This link is not valid.');
        const u = new URL(link), label = u.hostname.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname), site = { url: u.href };
        return addJob({ id: uid(), title: o.url, done: false }, o.widths.map((w) => ({ site, width: w, page: label, name: named(label, w), autoLayout: o.autoLayout !== false })));
      }
      const proj = projects.get(o.project); if (!proj) throw new Error('Add the file again.');
      const tasks = o.pages.filter((x) => proj.files.has(x)).flatMap((x) => { const label = x.replace(/\.html?$/i, ''); return o.widths.map((w) => ({ url: siteUrl(o.project, x), width: w, page: label, name: named(label, w), autoLayout: o.autoLayout !== false })); });
      if (!tasks.length) throw new Error('No page is selected.');
      return addJob({ id: uid(), title: proj.name, done: false }, tasks);
    }
    if (p === '/api/image') {
      const tasks = []; let n = 0;
      for (const [file, size] of JSON.parse(q.get('list') || '[]')) { const image = opt.body.slice(n, n += size); if (!isPicture(new Uint8Array(await image.slice(0, 12).arrayBuffer()))) throw new Error(`${file} is not a PNG, JPG or WebP picture.`); tasks.push({ image, name: String(file).replace(/\.\w+$/, '').slice(0, 80) || 'Image' }); }
      if (!tasks.length) throw new Error('Add a PNG, JPG or WebP picture.');
      return addJob({ id: uid(), image: true, title: tasks[0].name, done: false }, tasks);
    }
    const j = jobs.get(q.get('job')); if (!j) throw new Error('This conversion is no longer in memory.'); const r = q.has('i') ? j.results[+q.get('i')] : null, ready = j.results.filter((x) => x.doc);
    if (p === '/api/job') return show(j);
    if (p === '/api/shot' && r?.shot) return r.shot;
    if (p === '/api/clip' && r) return r.clip;
    if (p === '/api/clip') return j.all || (j.all = ready.length === 1 ? ready[0].clip : await clipboard(ready.map((x) => x.doc)));
    throw new Error('Not found');
  }
  if (RELAY) document.getElementById('urlForm').hidden = false;
  window.fetch = async (input, opt = {}) => {
    if (typeof input !== 'string' || !input.startsWith('/api/')) return net(input, opt);
    try { const out = await answer(input, opt); return out instanceof Blob || typeof out === 'string' ? new Response(out) : new Response(JSON.stringify(out)); } catch (e) { return new Response(JSON.stringify({ error: e.message }), { status: 400 }); }
  };
  (async () => { try { if (window.queryLocalFonts && (await navigator.permissions.query({ name: 'local-fonts' })).state === 'granted') await readFonts(); } catch { /* asked for when a design needs them */ } })();
})();
