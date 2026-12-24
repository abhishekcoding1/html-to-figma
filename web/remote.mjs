// A website link -> layers. The page is read through the relay and opens in a closed frame that cannot reach this site.
// Its own scripts may run there; when they break the page, it is read once more without them. The frame sends the layers back.
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const URLS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*?))\s*\)/g;
const calm = (t) => t.replace(/\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/g, '(min-width:0px)').replace(/\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/g, '(max-width:0px)');
const toB64 = (blob) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.onerror = rej; f.readAsDataURL(blob); });
const NEEDS_JS = 'This website draws itself with JavaScript, so its link cannot be read here. Save the page as a file, or add the built ZIP.';

export function createRemote({ relay, engine, frame }) {
  // Script modules of a page come through the relay at /m/<scheme>/<host>/<path>, so the closed frame may run them.
  const relayAt = new URL(relay).origin;
  const mod = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? `${relayAt}/m/${x.protocol.slice(0, -1)}/${x.host}${x.pathname}${x.search}` : u; } catch { return u; } };
  const unmod = (u) => { const m = typeof u === 'string' && u.startsWith(relayAt + '/m/') && /^\/m\/(https?)\/([^/]+)(.*)$/.exec(u.slice(relayAt.length)); return m ? `${m[1]}://${m[2]}${m[3] || '/'}` : u; };
  async function read(url, { page = false, ref = '' } = {}) {
    let r; try { r = await fetch(`${relay}?url=${encodeURIComponent(url)}${page ? '&page=1' : ''}${ref ? '&ref=' + encodeURIComponent(ref) : ''}`, { signal: AbortSignal.timeout(30000) }); } catch { throw new Error('The link tool did not answer. Check the internet connection and try again.'); }
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The website did not answer.');
    const status = Number(r.headers.get('x-page-status')) || 200;
    if (status >= 400) throw new Error(/^(401|403|429|503)$/.test(status) ? `This website does not let tools read its pages (HTTP ${status}). Save the page as a file and add it here.` : `The page returned an error (HTTP ${status})`);
    return { blob: await r.blob(), url: r.headers.get('x-final-url') || url };
  }
  const textOf = async (blob) => {
    const buf = await blob.arrayBuffer(), head = new TextDecoder('latin1').decode(buf.slice(0, 2048)), cs = /charset=["']?([\w-]+)/i.exec(blob.type)?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] || 'utf-8';
    try { return new TextDecoder(cs).decode(buf); } catch { return new TextDecoder().decode(buf); }
  };
  const abs = (u, base) => { try { const x = new URL(u.trim(), base); return /^https?:$/.test(x.protocol) ? x.href.replace(/^http:/, 'https:') : u; } catch { return u; } };
  const absCss = (css, base) => css.replace(URLS, (m, a, b, c) => { const u = (a ?? b ?? c ?? '').trim(); return !u || /^(data:|#|blob:|about:)/i.test(u) ? m : `url("${abs(u, base)}")`; });
  const hits = (range, chars) => range.split(',').some((x) => { const [a, b] = x.trim().replace(/^u\+/i, '').split('-'), lo = parseInt(a.replace(/\?/g, '0'), 16), hi = parseInt((b || a).replace(/\?/g, 'f'), 16); return chars.some((c) => c >= lo && c <= hi); });

  async function sheet(url, seen, ref) {
    if (seen.has(url) || seen.size > 250) return ''; seen.add(url);
    const r = await read(url, { ref }).catch(() => null); return r ? imports(await textOf(r.blob), r.url, seen, ref) : '';
  }
  async function imports(css, base, seen, ref) {
    const found = [...css.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/g)], parts = await Promise.all(found.map((m) => sheet(abs(m[1], base), seen, ref))); let rest = css; const head = [];
    found.forEach((m, i) => { rest = rest.replace(m[0], ''); const media = m[2].replace(/(layer|supports)(\([^)]*\))?/g, '').trim(); head.push(media ? `@media ${media}{${parts[i]}}` : parts[i]); });
    return head.join('\n') + '\n' + absCss(rest, base);
  }
  // Fonts and icon masks only load from another website when it allows that, so they travel inside the page.
  async function embed(css, chars, ref) {
    const jobs = new Map(), want = (u) => { if (/^https?:/.test(u) && jobs.size < 80 && !jobs.has(u)) jobs.set(u, read(u, { ref }).then((r) => toB64(r.blob)).catch(() => null)); };
    const used = (face) => { const m = /unicode-range\s*:\s*([^;}]+)/i.exec(face); return !m || hits(m[1], chars); };
    const pick = (face) => {
      const all = [...face.matchAll(/url\("([^"]+)"\)\s*(?:format\(\s*["']?([\w-]+)["']?\s*\))?/g)].filter((m) => !/embedded-opentype|^svg/i.test(m[2] || '') && !/\.(eot|svg)(\?|#|$)/i.test(m[1]));
      return (all.find((m) => /woff2/i.test((m[2] || '') + m[1])) || all[0])?.[1];
    };
    const faces = /@font-face\s*\{[^}]*\}/gi, masks = /((?:-webkit-)?mask(?:-image)?\s*:[^;}]*?url\()"(https?:[^"]+)"/gi;
    for (const [f] of css.matchAll(faces)) if (used(f)) { const u = pick(f); if (u) want(u); }
    for (const m of css.matchAll(masks)) want(m[2]);
    const done = new Map(await Promise.all([...jobs].map(async ([u, p]) => [u, await p])));
    return css.replace(faces, (f) => {
      if (!used(f)) return ''; const u = pick(f), d = u && done.get(u); if (!d) return f;
      return f.replace(/([{;]\s*)src\s*:[^;}]*/gi, '$1').replace(/\}\s*$/, `;src:url("${d}")}`);
    }).replace(masks, (m, a, u) => (done.get(u) ? `${a}"${done.get(u)}"` : m));
  }

  /** -> the page in two forms: `live` with its scripts, `still` without them */
  async function load(link) {
    const r = await read(link, { page: true }), type = r.blob.type; if (!/html|xml|^$/i.test(type)) throw new Error('This link is not a web page.');
    const doc = new DOMParser().parseFromString(await textOf(r.blob), 'text/html'), home = r.url, base = abs(doc.querySelector('base[href]')?.getAttribute('href') || home, home);
    // parts of the page with their own styles (shadow roots) count too
    const roots = [doc]; for (let i = 0; i < roots.length; i++) for (const t of roots[i].querySelectorAll('template[shadowrootmode]')) roots.push(t.content);
    const $$ = (s) => roots.flatMap((x) => [...x.querySelectorAll(s)]), drop = (s) => $$(s).forEach((n) => n.parentNode?.removeChild(n));
    // late styles that a script would switch on
    for (const l of $$('link[rel~=preload][as=style],link[rel~=stylesheet][media=print][onload]')) { l.rel = 'stylesheet'; l.removeAttribute('media'); }
    // styles that a speed plugin holds back until the visitor moves (rel="stylesheet/lzl-nc" and the like)
    for (const l of $$('link[rel^=stylesheet][href]')) if (!/(^|\s)stylesheet(\s|$)/i.test(l.rel)) l.rel = 'stylesheet';
    // pictures that a script would load while scrolling
    const LAZY = [['src', ['data-src', 'data-lazy-src', 'data-original', 'data-lazy']], ['srcset', ['data-srcset', 'data-lazy-srcset']]];
    for (const im of $$('img,source')) for (const [a, names] of LAZY) { const v = names.map((x) => im.getAttribute(x)).find(Boolean), now = im.getAttribute(a); if (v && (!now || a !== 'src' || /^data:|placeholder|blank|spacer|lazy/i.test(now))) im.setAttribute(a, v); }
    for (const el of $$('[data-bg],[data-background-image]')) { const v = el.dataset.bg || el.dataset.backgroundImage; if (/^(https?:|\/|\.|url\()/.test(v) && !el.style.backgroundImage) el.style.backgroundImage = /^url\(/.test(v) ? v : `url("${v}")`; }
    drop('base,object,embed,meta[http-equiv]'); for (const f of $$('iframe')) { f.removeAttribute('src'); f.removeAttribute('srcdoc'); }
    for (const s of $$('script')) { s.removeAttribute('integrity'); if (s.type !== 'module') s.removeAttribute('crossorigin'); }
    const plain = doc.body.cloneNode(true); plain.querySelectorAll('script,style,noscript,template').forEach((n) => n.parentNode.removeChild(n));
    const words = plain.textContent.replace(/\s+/g, ' ').trim(), empty = words.length < 60 && plain.querySelectorAll('img,svg,picture,video').length < 3, pics = plain.querySelectorAll('img').length;

    const seen = new Set(), sheets = $$('link[rel~=stylesheet][href],style'), css = await Promise.all(sheets.map((s) => (s.nodeName === 'STYLE' ? imports(s.textContent, base, seen, home) : sheet(abs(s.getAttribute('href'), base), seen, home))));
    const chars = [...new Set(doc.body.textContent + words.toUpperCase() + 'A')].map((c) => c.codePointAt(0)); for (const m of css.join('').matchAll(/content\s*:\s*["']\\([0-9a-f]{2,6})/gi)) chars.push(parseInt(m[1], 16));
    const ready = await Promise.all(css.map((c) => embed(c, chars, home)));
    sheets.forEach((s, i) => { const n = doc.createElement('style'), m = s.getAttribute('media'); n.textContent = calm(ready[i]).replace(/<\/style/gi, '<\\/style'); if (m) n.setAttribute('media', calm(m)); s.replaceWith(n); }); drop('link');

    // icon files shared by many <use> tags
    const files = new Map(); for (const u of $$('use')) { const h = u.getAttribute('href') || u.getAttribute('xlink:href') || ''; if (h && h[0] !== '#' && h.includes('#')) { const [f, id] = abs(h, base).split('#'); if (!files.has(f)) files.set(f, []); files.get(f).push([u, id]); } }
    await Promise.all([...files].map(async ([f, list], k) => {
      const text = await read(f, { ref: home }).then((x) => textOf(x.blob)).catch(() => ''), from = new DOMParser().parseFromString(text, 'image/svg+xml'), box = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'), have = new Set(); box.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden');
      for (const [u, id] of list) { const at = `${id}-h2f${k}`, it = from.getElementById(id); if (!it) continue; if (!have.has(at)) { have.add(at); const c = doc.importNode(it, true); c.id = at; box.append(c); } u.removeAttribute('xlink:href'); u.setAttribute('href', '#' + at); }
      if (have.size) doc.body.prepend(box);
    }));
    for (const el of $$('*')) for (const { name, value } of [...el.attributes]) {
      if (/^(src|poster|data|background)$/.test(name) || (name === 'href' && value[0] !== '#')) { if (/^\s*javascript:/i.test(value)) el.removeAttribute(name); else if (value && !/^(data:|#|mailto:|tel:)/i.test(value)) el.setAttribute(name, abs(value, base)); }
      else if (name === 'srcset' || name === 'imagesrcset') el.setAttribute(name, value.replace(/(^|,\s+|,(?=https?:|\/))\s*([^\s,]\S*)/g, (m, a, u) => (/^data:/.test(u) ? m : `${a ? ', ' : ''}${abs(u, base)}`)));
      else if (name === 'style' && /url\(/.test(value)) el.setAttribute(name, absCss(value, base));
    }
    // Modules: their files through the relay, and an import map that sends their imports there too.
    const modules = $$('script[type=module]');
    if (modules.length) {
      const origins = new Set([new URL(base).origin]), map = { imports: {}, scopes: {} }, add = (u) => { try { origins.add(new URL(u).origin); } catch { /* not a link */ } };
      const fix = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => { if (typeof v !== 'string') return [k, v]; const u = abs(v, base); add(u); return [k, mod(u)]; }));
      for (const old of $$('script[type=importmap]')) { try { const j = JSON.parse(old.textContent); Object.assign(map.imports, fix(j.imports)); for (const [k, v] of Object.entries(j.scopes || {})) map.scopes[mod(abs(k, base))] = fix(v); } catch { /* a broken map is left out */ } old.parentNode.removeChild(old); }
      for (const m of modules) { const src = m.getAttribute('src'); if (src) { const u = abs(src, base); add(u); m.setAttribute('src', mod(u)); } m.removeAttribute('integrity'); }
      map.imports[relayAt + '/m/'] = relayAt + '/m/';
      for (const o of origins) { map.imports[o + '/'] ??= mod(o + '/'); map.scopes[mod(o + '/')] = { ...map.scopes[mod(o + '/')], [relayAt + '/']: mod(o + '/'), [relayAt + '/m/']: relayAt + '/m/' }; }
      const im = doc.createElement('script'); im.type = 'importmap'; im.textContent = JSON.stringify(map); doc.head.prepend(im);
    }
    const out = () => (doc.compatMode === 'BackCompat' ? '' : '<!DOCTYPE html>') + doc.documentElement.outerHTML, scripted = $$('script').some((x) => !x.type || /javascript|module/.test(x.type)), live = scripted ? out() : null;
    for (const n of $$('noscript')) { const im = n.querySelector('img'), prev = n.previousElementSibling; if (im && prev && prev.matches('img') && /^data:|^$/.test(prev.getAttribute('src') || '')) prev.replaceWith(im); }
    // Without scripts, but keeping the small early script that picks the light or dark look (it runs before the page shows).
    const theme = (x) => (x.parentNode === doc.head || (x.parentNode === doc.body && [...doc.body.children].indexOf(x) < 4)) && !x.src && (!x.type || /javascript/.test(x.type)) && x.textContent.length < 4000 && /theme|dark|color-?scheme/i.test(x.textContent) && /classList|setAttribute|className|dataset/.test(x.textContent) && !/location\s*(\.href)?\s*=|document\.write/.test(x.textContent);
    drop('noscript'); for (const x of $$('script')) if (!theme(x)) x.parentNode?.removeChild(x);
    for (const el of $$('*')) for (const { name } of [...el.attributes]) if (/^on/i.test(name)) el.removeAttribute(name);
    return { url: home, base, words: words.length, pics, live, still: empty ? null : out(), weak: false };
  }

  // Runs inside the closed frame, next to the capture engine and before the page's own scripts.
  const bridge = () => {
    const boss = parent, send = boss.postMessage.bind(boss), wait = new Map(); let n = 0;
    const ask = (u) => new Promise((r) => { const id = ++n; wait.set(id, r); send({ h2f: 'bytes', id, u }, '*'); });
    // What a closed frame lacks, in a harmless form, so ordinary pages do not stop with an error.
    const give = (o, k, d) => { try { Object.defineProperty(o, k, { configurable: true, ...d }); } catch { /* the page does without it */ } };
    const store = () => { const m = new Map(); return { getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null), setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: (k) => { m.delete(String(k)); }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
    for (const k of ['localStorage', 'sessionStorage']) give(window, k, { value: store() });
    let jar = ''; give(document, 'cookie', { get: () => jar, set: (v) => { jar = (jar ? jar + '; ' : '') + String(v).split(';')[0]; } });
    for (const k of ['pushState', 'replaceState']) { const old = history[k].bind(history); history[k] = (d, t) => { try { old(d, t); } catch { /* the frame has no address of its own */ } }; }
    const mm = window.matchMedia.bind(window); window.matchMedia = (q) => mm(String(q).replace(/\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/g, '(min-width:0px)').replace(/\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/g, '(max-width:0px)'));
    const net = window.fetch.bind(window);
    window.fetch = async (i, o) => {
      try { return await net(i, o); } catch (e) {
        const u = new URL(typeof i === 'string' ? i : i.url || i, document.baseURI).href; if (!/^https?:/.test(u) || (o?.method && !/^get$/i.test(o.method))) throw e;
        const r = await ask(u); if (!r) throw e; return new Response(Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0)), { headers: { 'content-type': r.mime || 'text/plain' } });
      }
    };
    const quiet = async (idle, max) => { const t0 = performance.now(); let c = -1, t = t0; while (performance.now() - t0 < max) { const k = performance.getEntriesByType('resource').length; if (k !== c) { c = k; t = performance.now(); } else if (performance.now() - t > idle) return; await new Promise((r) => setTimeout(r, 60)); } };
    const healthy = (words, pics = 0) => {
      const c = document.body.cloneNode(true); c.querySelectorAll('script,style,noscript,template').forEach((x) => x.parentNode.removeChild(x)); const t = c.textContent.replace(/\s+/g, ' ').trim();
      return t.length >= words * 0.7 && (pics < 4 || c.querySelectorAll('img').length >= pics * 0.6) && (t.length >= 60 || c.querySelectorAll('img,svg,canvas,video').length > 2) && !/Application error: a client-side exception|Unexpected Application Error/i.test(t);
    };
    // The base address is needed by scripts, but it breaks "#icon" links, so it goes before the capture.
    const settle = () => {
      const bs = document.querySelector('base'); if (!bs) return;
      for (const el of document.querySelectorAll('[src],[href],[poster]')) for (const a of ['src', 'href', 'poster']) { const v = el.getAttribute(a); if (v && el !== bs && !/^([a-z][a-z0-9+.-]*:|#)/i.test(v)) { try { el.setAttribute(a, new URL(v, bs.href).href); } catch { /* leave it */ } } }
      bs.parentNode.removeChild(bs);
    };
    const wake = () => {
      const at = { bubbles: true, cancelable: true, view: window, clientX: 8, clientY: 8 }, make = (C, t) => { try { return new (window[C] || Event)(t, at); } catch { return new Event(t, at); } };
      for (const [C, t] of [['PointerEvent', 'pointermove'], ['MouseEvent', 'mousemove'], ['MouseEvent', 'mouseover'], ['TouchEvent', 'touchstart'], ['KeyboardEvent', 'keydown'], ['WheelEvent', 'wheel']]) {
        try { document.documentElement.dispatchEvent(make(C, t)); } catch { /* the page does without it */ }
      }
      try { dispatchEvent(new Event('scroll')); } catch { /* the page does without it */ }
    };
    addEventListener('message', async (e) => {
      if (e.source !== boss || !e.data) return;
      if (e.data.h2f === 'bytes') { wait.get(e.data.id)?.(e.data.r); wait.delete(e.data.id); return; }
      if (e.data.h2f !== 'run') return;
      try {
        // Speed plugins (WP Rocket, LiteSpeed, Perfmatters, Seraph and others) hold the page's scripts until a visitor moves:
        // one pretend move lets them load everything, as for a person.
        if (e.data.words !== undefined) wake();
        await quiet(500, 8000); if (e.data.words !== undefined && !healthy(e.data.words, e.data.pics)) throw new Error('weak');
        // A slow pass down the page first, so scroll effects that wait for a frame or two (Webflow, GSAP) run.
        if (e.data.words !== undefined) { const h = document.documentElement, step = Math.max(300, innerHeight * 0.6); for (let y = 0, i = 0; y < h.scrollHeight && i < 40; y += step, i++) { scrollTo(0, y); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 140))); } scrollTo(0, 0); await new Promise((r) => setTimeout(r, 500)); }
        await window.__h2f.prepare(); settle(); await quiet(400, 8000);
        const doc = await window.__h2f.capture({ ...e.data.opt, fetchBytes: (u) => (/^(blob|data):/.test(u) ? null : ask(u)) }); send({ h2f: 'done', doc: JSON.parse(JSON.stringify(doc)) }, '*');
      } catch (x) { send({ h2f: 'done', error: x.message }, '*'); }
    });
  };

  async function shoot(page, html, words, { name, width, autoLayout, bytes }) {
    const f = frame(width, width < 600 ? 844 : 900), code = `<style>*{scrollbar-width:none!important}</style><script>${(await engine()).replace(/<\/script/gi, '<\\/script')}\n(${bridge})()</script>`;
    const head = '<meta charset="utf-8"><meta name="referrer" content="no-referrer">' + code + (words === undefined ? '' : `<base href="${page.base.replace(/"/g, '%22')}">`);
    f.setAttribute('sandbox', 'allow-scripts'); f.setAttribute('referrerpolicy', 'no-referrer'); f.srcdoc = html.replace(/<head(\s[^>]*)?>/i, (m) => m + head);
    let finish, times = 0; const result = new Promise((r) => { finish = r; });
    const on = async (e) => {
      if (e.source !== f.contentWindow || !e.data) return; if (e.data.h2f === 'done') { finish(e.data); return; }
      if (e.data.h2f === 'bytes') { const u = unmod(e.data.u), r = /^https?:/.test(u) ? await bytes(u, page.url) : null; f.contentWindow?.postMessage({ h2f: 'bytes', id: e.data.id, r }, '*'); }
    };
    const loaded = new Promise((r) => f.addEventListener('load', () => { if (++times === 1) r(); else finish({ error: 'The page moved to another address.' }); }));
    addEventListener('message', on); document.body.append(f);
    try {
      await Promise.race([loaded, nap(20000)]); f.contentWindow.postMessage({ h2f: 'run', words, pics: page.pics, opt: { name, autoLayout } }, '*');
      const r = await Promise.race([result, nap(words === undefined ? 150000 : 90000).then(() => ({ error: 'This page took too long.' }))]);
      if (r.error) throw new Error(r.error); if (!r.doc) throw new Error('The page is empty.');
      r.doc.url = page.url; return r.doc;
    } finally { removeEventListener('message', on); f.remove(); }
  }
  async function capture(page, o) {
    if (page.live && !page.weak) {
      try { return await shoot(page, page.live, page.words, o); } catch (e) { if (!page.still) throw new Error(NEEDS_JS); page.weak = true; console.info('Read again without scripts: ' + e.message); }
    }
    if (!page.still) throw new Error(page.live ? NEEDS_JS : 'The page is empty.');
    return shoot(page, page.still, undefined, o);
  }
  return { load, capture, read: async (u, ref) => { const r = await read(u, { ref }), d = await toB64(r.blob); return { mime: r.blob.type.split(';')[0], b64: d.slice(d.indexOf(',') + 1) }; } };
}
