const $ = (id) => document.getElementById(id);
const H = { 'x-h2f': '1' };
let source = null, job = null, clips = new Map();

const api = async (path, opt = {}) => {
  let r; try { r = await fetch(path, { ...opt, headers: H }); } catch { throw new Error('The app is closed. Run START.bat again.'); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Something went wrong (' + r.status + ')');
  return r;
};
const fail = (e) => { $('err').textContent = e ? e.message || e : ''; };
let toastT; const toast = (t) => { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 4500); };

// ---------- input ----------
async function readEntry(entry, base, out) {
  if (entry.isFile) out.push([base + entry.name, await new Promise((a, b) => entry.file(a, b))]);
  else if (!/^(node_modules|\.git|__MACOSX)$/.test(entry.name)) { const rd = entry.createReader(); for (;;) { const list = await new Promise((a, b) => rd.readEntries(a, b)); if (!list.length) break; for (const e of list) await readEntry(e, base + entry.name + '/', out); } }
}
async function take(list) { // [[path, File]]
  fail(); if (!list.length) return;
  if (list.every(([p]) => /\.(png|jpe?g|webp)$/i.test(p))) return takeImages(list); // pictures only: see image.js
  try {
    $('drop').querySelector('b').textContent = 'Reading the file…';
    let bytes, name;
    const zips = list.filter(([p]) => /\.zip$/i.test(p));
    if (zips.length && list.length > 1) throw new Error('Add one ZIP at a time.');
    if (zips.length) { bytes = new Uint8Array(await list[0][1].arrayBuffer()); name = list[0][0]; } else {
      if (!list.some(([p]) => /\.html?$/i.test(p))) throw new Error('There is no .html file in this. Add a ZIP, an HTML file or a whole folder.');
      const files = {}; for (const [p, f] of list) files[p] = [new Uint8Array(await f.arrayBuffer()), { level: 0 }];
      bytes = fflate.zipSync(files); name = list.length === 1 ? list[0][0] : list[0][0].split('/')[0];
    }
    setup(await (await api('/api/upload?name=' + encodeURIComponent(name), { method: 'POST', body: bytes })).json());
  } catch (e) { fail(/invalid zip/i.test(e.message) ? 'This ZIP file is damaged or cannot be opened.' : e); } finally { $('drop').querySelector('b').textContent = 'Drop a ZIP, an HTML file or a whole folder here'; $('file').value = $('folder').value = ''; }
}
$('drop').onclick = () => $('file').click();
$('pickFolder').onclick = () => $('folder').click();
$('file').onchange = (e) => take([...e.target.files].map((f) => [f.name, f]));
$('folder').onchange = (e) => take([...e.target.files].filter((f) => !/(^|\/)(node_modules|\.git)\//.test(f.webkitRelativePath)).map((f) => [f.webkitRelativePath, f]));
let depth = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); depth++; $('drop').classList.add('over'); });
addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').classList.remove('over'); } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault(); depth = 0; $('drop').classList.remove('over');
  const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean), out = [];
  try { for (const en of entries) await readEntry(en, '', out); } catch (x) { return fail(x); }
  take(out);
});
$('urlForm').onsubmit = (e) => { e.preventDefault(); const url = $('url').value.trim(); if (url) { fail(); setup({ url, name: url, pages: [] }); convert(); } };

// ---------- options ----------
function setup(s) {
  source = s; $('setup').hidden = false; $('title').textContent = s.url ? s.url : `${s.name}: ${s.pages.length} page${s.pages.length > 1 ? 's' : ''}`; $('warn').textContent = s.warn || '';
  $('pages').replaceChildren(...s.pages.map((p) => { const l = document.createElement('label'), c = document.createElement('input'); c.type = 'checkbox'; c.checked = true; c.value = p; l.append(c, p); return l; }));
  $('pages').hidden = $('all').hidden = s.pages.length < 2;
  if (!s.url) $('setup').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('all').onclick = () => { const c = [...$('pages').querySelectorAll('input')], on = !c.every((x) => x.checked); c.forEach((x) => { x.checked = on; }); };
$('go').onclick = () => convert();

async function convert() {
  fail(); const widths = [...document.querySelectorAll('[name=w]:checked')].map((x) => +x.value);
  const pages = [...$('pages').querySelectorAll('input:checked')].map((x) => x.value);
  if (!widths.length) return fail('Choose at least one size.');
  if (!source.url && !pages.length) return fail('Choose at least one page.');
  $('go').disabled = true;
  try {
    job = await (await api('/api/convert', { method: 'POST', body: JSON.stringify({ project: source.project, url: source.url, pages, widths, autoLayout: $('al').checked }) })).json();
    clips = new Map(); $('grid').replaceChildren(); $('out').hidden = false; draw(); $('out').scrollIntoView({ behavior: 'smooth', block: 'start' });
    while (!job.done) { await new Promise((r) => setTimeout(r, 600)); job = await (await api('/api/job?job=' + job.id)).json(); draw(); }
    await Promise.all([load('all'), ...job.results.filter((r) => r.state === 'done').map((r) => load(r.i))]).catch(fail); draw();
  } catch (e) { fail(e); } finally { $('go').disabled = false; }
}

// ---------- results ----------
// The payload is fetched ahead, so the click can put it on the clipboard at once.
async function load(key) { const j = job.id; if (!job.results.some((r) => r.state === 'done')) return; const t = await (await api(`/api/clip?job=${j}${key === 'all' ? '' : '&i=' + key}`)).text(); if (job.id === j) clips.set(key, t); }
function copy(key) {
  const html = clips.get(key); if (!html) return;
  const on = (e) => { e.preventDefault(); e.clipboardData.setData('text/html', html); };
  document.addEventListener('copy', on, { once: true }); const ok = document.execCommand('copy'); document.removeEventListener('copy', on);
  toast(ok ? 'Copied. Now press Ctrl+V on the Figma canvas.' : 'Copy failed. Press it again.');
}
function draw() {
  const R = job.results, ok = R.filter((r) => r.state === 'done').length, bad = R.filter((r) => r.state === 'error').length;
  $('state').textContent = !job.done ? `Converting… ${ok + bad} / ${R.length}` : bad ? `${ok} ready, ${bad} failed` : `${ok} ready`;
  $('copyAll').hidden = R.length < 2; $('copyAll').disabled = !clips.has('all'); $('save').disabled = !(job.done && ok);
  for (const r of R) {
    let el = $('r' + r.i); const key = r.state + clips.has(r.i); if (el && el.dataset.k === key) continue;
    const card = document.createElement('div'); card.className = 'card'; card.id = 'r' + r.i; card.dataset.k = key;
    const shot = document.createElement('div'); shot.className = 'shot';
    if (r.state === 'done') { shot.classList.add('pic'); const im = document.createElement('img'); im.alt = ''; shotUrl(r.i).then((u) => { im.src = u; }, () => {}); shot.append(im); } else shot.textContent = { wait: 'Waiting', running: 'Converting…', error: r.error }[r.state];
    const meta = document.createElement('div'); meta.className = 'meta'; const n = document.createElement('strong'); n.textContent = r.name; meta.append(n);
    if (r.state === 'done') {
      const s = document.createElement('small'); s.textContent = `${r.width} × ${r.h}, ${r.layers} layers`; const b = document.createElement('button'); b.className = 'btn copy'; b.type = 'button'; b.textContent = 'Copy for Figma'; b.disabled = !clips.has(r.i); b.onclick = () => copy(r.i); meta.append(s, b);
      if (r.warnings?.length) { const d = document.createElement('details'), m = document.createElement('summary'); m.textContent = `${r.warnings.length} to check`; d.append(m, ...r.warnings.map((w) => { const p = document.createElement('p'); p.textContent = w; return p; })); meta.append(d); }
    }
    card.append(shot, meta); if (el) el.replaceWith(card); else $('grid').append(card);
  }
}
const shotUrl = async (i) => URL.createObjectURL(await (await api(`/api/shot?job=${job.id}&i=${i}`)).blob());
$('copyAll').onclick = () => copy('all');
$('save').onclick = async () => { try { const b = await (await api('/api/file?job=' + job.id)).blob(), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = job.title.replace(/^https?:\/\//, '').replace(/\.zip$/i, '').replace(/[^\w.-]+/g, '-') + '.h2f'; a.click(); } catch (e) { fail(e); } };

// ---------- version ----------
// The page and the running app can be from different versions; reload as soon as they are.
const NEEDS = '1.3'; let build = null; // the version this page was written for
async function version() { try { const v = await (await fetch('/api/ping', { cache: 'no-store' })).json(); if (build && v.build !== build) return location.reload(); build = v.build; const old = v.version !== NEEDS; $('ver').textContent = old ? 'An older version is still running. Double-click START.bat again.' : 'Version ' + v.version; $('ver').className = old ? 'bad' : ''; } catch { $('ver').textContent = 'The app is closed. Run START.bat.'; $('ver').className = 'bad'; } }
version(); setInterval(version, 4000);
