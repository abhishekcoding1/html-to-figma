// The key that lets the Chrome extension and the Figma plugin talk to this app.
// Every computer makes its own on the first start. It stays in app/.key and never goes to GitHub.
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const at = (p) => fileURLToPath(new URL(p, import.meta.url)), read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
let key = read(at('.key')).trim();
if (!/^[0-9a-f]{32,}$/.test(key)) { key = randomBytes(18).toString('hex'); try { fs.writeFileSync(at('.key'), key); } catch { /* a read-only folder: the key lasts until the app closes */ } }
export const PLUGIN_TOKEN = key;
// Puts the key into the extension and the plugin. Writes only when something changed.
export function writeKey() {
  const put = (dir, name, text) => { if (fs.existsSync(at(dir)) && read(at(dir + name)) !== text) { try { fs.writeFileSync(at(dir + name), text); } catch (e) { console.log('Could not write ' + name + ': ' + e.message); } } };
  put('../chrome-extension/', 'token.js', `const H2F_TOKEN = '${key}';\n`);
  put('../figma-plugin/', 'ui.html', read(at('src/plugin-ui.html')).replace('__TOKEN__', key));
}
