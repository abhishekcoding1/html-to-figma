// Fonts that are not in the page itself: the bundled Inter, and the ones installed on this computer.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const INTER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'engine/fonts');
const WEIGHTS = { 100: ['Thin'], 200: ['ExtraLight', 'Extra Light'], 300: ['Light'], 400: ['', 'Regular'], 500: ['Medium'], 600: ['Semibold', 'SemiBold', 'Semi Bold'], 700: ['Bold'], 800: ['ExtraBold', 'Extra Bold'], 900: ['Black'] };
let installed = null;
const list = () => installed || (installed = (async () => {
  const fonts = new Map(); if (process.platform !== 'win32') return fonts;
  const dir = path.join(process.env.WINDIR || 'C:/Windows', 'Fonts');
  for (const root of ['HKLM', 'HKCU']) {
    const out = await new Promise((res) => execFile('reg', ['query', root + '\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'], { maxBuffer: 1 << 24 }, (e, s) => res(s || '')));
    for (const m of out.matchAll(/^ {4}(.+?)(?: \((?:TrueType|OpenType|All res)\))? {4}REG_SZ {4}(.+?)\r?$/gm)) for (const n of m[1].split(' & ')) if (/\.(ttf|otf|ttc)$/i.test(m[2])) fonts.set(n.toLowerCase().replace(/-/g, ' '), path.resolve(dir, m[2]));
  }
  return fonts;
})());

export async function fontFile(family, weight, italic) {
  if (/^inter$/i.test(family)) return fs.promises.readFile(path.join(INTER, italic ? 'InterVariable-Italic.woff2' : 'InterVariable.woff2'));
  const fonts = await list(), order = Object.keys(WEIGHTS).map(Number).sort((a, b) => Math.abs(a - weight) - Math.abs(b - weight) || (weight > 500 ? b - a : a - b));
  for (const it of italic ? [' italic', ''] : ['']) for (const w of order) for (const s of WEIGHTS[w]) {
    const file = fonts.get((family + (s && ' ' + s) + it).toLowerCase().replace(/-/g, ' ')); if (file) return fs.promises.readFile(file).catch(() => null);
  }
  return null;
}
