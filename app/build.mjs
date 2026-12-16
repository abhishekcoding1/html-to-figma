// Rebuilds the bundled files after a change in src/ or engine/capture.js:  npm run build
import { build } from 'esbuild';
import fs from 'node:fs';
import { writeKey } from './token.mjs';
const ext = '../chrome-extension', plug = '../figma-plugin';
await build({ entryPoints: ['src/figclip.mjs'], bundle: true, minify: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], outfile: 'engine/figclip.mjs' });
if (!fs.existsSync(ext) || !fs.existsSync(plug)) { console.log('build ok (app only)'); process.exit(0); }
await build({ entryPoints: ['src/figclip.mjs'], bundle: true, minify: true, format: 'iife', globalName: 'H2FClip', platform: 'browser', outfile: `${ext}/figclip.js` });
await build({ entryPoints: ['src/plugin.js'], bundle: true, format: 'iife', target: 'es2017', outfile: `${plug}/code.js` });
fs.copyFileSync('engine/capture.js', `${ext}/capture.js`);
for (const f of ['InterVariable.woff2', 'InterVariable-Italic.woff2', 'Inter-LICENSE.txt']) fs.copyFileSync('engine/fonts/' + f, `${ext}/${f}`);
writeKey();
console.log('build ok');
