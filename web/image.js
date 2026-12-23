// "Image to Figma": its own list of results, below the HTML part. Uses api, toast and $ from app.js.
let imgJob = null, imgClips = new Map(), imgBusy = false;
const imgFail = (e) => { $('imgErr').textContent = e ? e.message || e : ''; };

async function takeImages(list) { // [[path, File]]
  imgFail(); if (!list.length) return; if (imgBusy) return imgFail('Wait until the current images are ready.');
  imgBusy = true; $('imgDrop').disabled = true;
  try {
    const q = JSON.stringify(list.map(([p, f]) => [p.split('/').pop(), f.size]));
    imgJob = await (await api('/api/image?list=' + encodeURIComponent(q), { method: 'POST', body: new Blob(list.map(([, f]) => f)) })).json();
    imgClips = new Map(); $('imgGrid').replaceChildren(); $('imgOut').hidden = false; imgDraw(); $('imgOut').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    while (!imgJob.done) { await new Promise((r) => setTimeout(r, 600)); imgJob = await (await api('/api/job?job=' + imgJob.id)).json(); imgDraw(); }
    const ok = imgJob.results.filter((r) => r.state === 'done'); await Promise.all([...ok.map((r) => imgLoad(r.i)), ok.length > 1 && imgLoad('all')]); imgDraw();
  } catch (e) { imgFail(e); } finally { imgBusy = false; $('imgDrop').disabled = false; $('imgFile').value = ''; }
}
const imgLoad = async (key) => imgClips.set(key, await (await api(`/api/clip?job=${imgJob.id}${key === 'all' ? '' : '&i=' + key}`)).text());
function imgCopy(key) {
  const html = imgClips.get(key); if (!html) return; const on = (e) => { e.preventDefault(); e.clipboardData.setData('text/html', html); };
  document.addEventListener('copy', on, { once: true }); const ok = document.execCommand('copy'); document.removeEventListener('copy', on);
  toast(ok ? 'Copied. Now press Ctrl+V on the Figma canvas.' : 'Copy failed. Press it again.');
}
function imgDraw() {
  const R = imgJob.results, ok = R.filter((r) => r.state === 'done').length, bad = R.filter((r) => r.state === 'error').length, el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x) n.textContent = x; return n; };
  $('imgState').textContent = !imgJob.done ? `Converting… ${ok + bad} / ${R.length}` : bad ? `${ok} ready, ${bad} failed` : `${ok} ready`; $('imgCopyAll').hidden = R.length < 2; $('imgCopyAll').disabled = !imgClips.has('all');
  for (const r of R) {
    const old = $('i' + r.i), key = r.state + (r.step || '') + imgClips.has(r.i); if (old && old.dataset.k === key) continue;
    const card = el('div', 'card'), shot = el('div', 'shot'), meta = el('div', 'meta'); card.id = 'i' + r.i; card.dataset.k = key; meta.append(el('strong', '', r.name));
    if (r.state === 'done') {
      shot.classList.add('pic'); const im = el('img'); im.alt = ''; api(`/api/shot?job=${imgJob.id}&i=${r.i}`).then((x) => x.blob()).then((b) => { im.src = URL.createObjectURL(b); }, () => {}); shot.append(im);
      const s = r.stats || {}, n = (v, w) => `${v} ${w}${v === 1 ? '' : 's'}`, b = el('button', 'btn copy', 'Copy for Figma'); b.type = 'button'; b.disabled = !imgClips.has(r.i); b.onclick = () => imgCopy(r.i);
      meta.append(el('small', '', `${r.width} × ${r.h}${r.match ? `, ${r.match}% the same as the image` : ''}`), el('small', '', [n(s.texts, 'text'), s.boxes === 1 ? '1 box' : s.boxes + ' boxes', n(s.icons, 'icon'), n(s.images, 'photo')].join(', ')), b);
      if (s.fonts?.length) { const d = el('details'); d.append(el('summary', '', 'Fonts found'), el('p', '', s.fonts.join(', '))); meta.append(d); }
    } else shot.textContent = r.state === 'error' ? r.error : r.state === 'wait' ? 'Waiting' : (r.step || 'Starting') + '…';
    card.append(shot, meta); if (old) old.replaceWith(card); else $('imgGrid').append(card);
  }
}
$('imgDrop').onclick = () => $('imgFile').click();
$('imgFile').onchange = (e) => takeImages([...e.target.files].map((f) => [f.name, f]));
$('imgCopyAll').onclick = () => imgCopy('all');
addEventListener('paste', (e) => { if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'checkbox') return; const f = [...(e.clipboardData?.files || [])].filter((x) => /^image\/(png|jpeg|webp)$/.test(x.type)); if (f.length) { e.preventDefault(); takeImages(f.map((x, i) => [x.name && x.name !== 'image.png' ? x.name : `Screenshot${f.length > 1 ? ' ' + (i + 1) : ''}.png`, x])); } });
