// Serves the files a visitor adds, from this browser's own storage, so their pages open like on a real website.
// Nothing is uploaded. Files live under <site>/site/<id>/ and are removed when the visitor leaves, or at the latest on the next visit.
const BASE = new URL(self.registration.scope).pathname, SITE = BASE + 'site/';
const owners = new Map(), lists = new Map(); // open page -> its project; project -> { root, names }

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url); if (url.origin !== location.origin || !/^(GET|HEAD)$/.test(e.request.method)) return;
  if (/\/app\/engine\/image\/InterVariable[\w-]*\.woff2$/.test(url.pathname)) { e.respondWith(fetch(url.href.replace('/engine/image/', '/engine/fonts/'))); return; }
  e.respondWith(answer(e, url));
});

const pidIn = (path) => (path.startsWith(SITE) ? path.slice(SITE.length).split('/')[0] : null);
async function answer(e, url) {
  let pid = pidIn(url.pathname);
  if (!pid && e.clientId) { pid = owners.get(e.clientId); if (pid === undefined) { const c = await self.clients.get(e.clientId); pid = (c && pidIn(new URL(c.url).pathname)) || null; owners.set(e.clientId, pid); } }
  if (!pid) return fetch(e.request);
  if (e.resultingClientId) owners.set(e.resultingClientId, pid);
  const path = url.pathname.startsWith(SITE) ? url.pathname.slice(SITE.length + pid.length + 1) : url.pathname.slice(1);
  return serve(pid, path, e.request);
}

async function serve(pid, path, req) {
  const box = await caches.open('h2f-' + pid), none = () => new Response('', { status: 404 });
  if (!lists.has(pid)) { const r = await box.match(BASE + '__list'); if (!r) return none(); const l = await r.json(); lists.set(pid, { root: l.root, names: new Set(l.names), all: l.names }); }
  const { root, names, all } = lists.get(pid); let p; try { p = decodeURIComponent(path).replace(/^\/+/, ''); } catch { return none(); }
  const key = p.startsWith('__up/') ? p.slice(5) : root + p;
  let hit = [key, key.replace(/\/?$/, '/index.html').replace(/^\//, ''), key + '.html', p].find((t) => names.has(t));
  if (!hit) { const low = key.toLowerCase(); hit = all.find((f) => f.toLowerCase() === low); } // Windows-made sites mix cases
  if (!hit && !/\.[a-z0-9]{2,5}$/i.test(p) && names.has(root + 'index.html')) hit = root + 'index.html'; // single-page apps
  const r = hit && await box.match(BASE + '__file/' + encodeURIComponent(hit)); if (!r) return none();
  const type = r.headers.get('content-type') || '';
  if (/^text\/(html|css)/.test(type)) {
    // Animations are asked to rest, as for a visitor who prefers less motion.
    let t = (await r.text()).replace(/\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/g, '(min-width:0px)').replace(/\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/g, '(max-width:0px)');
    if (/html/.test(type)) {
      const at = '/' + (hit.startsWith(root) ? hit.slice(root.length).replace(/(^|\/)index\.html?$/i, '$1') : '__up/' + hit).split('/').map(encodeURIComponent).join('/');
      const head = `<style>*{scrollbar-width:none!important}</style><script>(()=>{try{history.replaceState(null,'',${JSON.stringify(at)}+location.search+location.hash)}catch{}const mm=window.matchMedia.bind(window);window.matchMedia=(q)=>mm(String(q).replace(/\\(\\s*prefers-reduced-motion\\s*:\\s*reduce\\s*\\)/g,'(min-width:0px)').replace(/\\(\\s*prefers-reduced-motion\\s*:\\s*no-preference\\s*\\)/g,'(max-width:0px)'));try{navigator.serviceWorker.register=()=>new Promise(()=>{})}catch{}})()</script>`;
      t = t.replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');
      const m = /<head(\s[^>]*)?>/i.exec(t) || /<html(\s[^>]*)?>/i.exec(t) || /^\s*<!doctype[^>]*>/i.exec(t), i = m ? m.index + m[0].length : 0; t = t.slice(0, i) + head + t.slice(i);
    }
    return new Response(t, { headers: { 'content-type': type } });
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') || ''); if (!range) return r;
  const blob = await r.blob(), a = +range[1], b = Math.min(range[2] ? +range[2] : blob.size - 1, blob.size - 1);
  return new Response(blob.slice(a, b + 1), { status: 206, headers: { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${b}/${blob.size}` } });
}
