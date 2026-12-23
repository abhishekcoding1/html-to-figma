// Rebuilds the bundled files after a change in src/ or engine/capture.js:  npm run build
import { build } from 'esbuild';
import fs from 'node:fs';
import { writeKey } from './token.mjs';
const ext = '../chrome-extension', plug = '../figma-plugin';
await build({ entryPoints: ['src/figclip.mjs'], bundle: true, minify: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], outfile: 'engine/figclip.mjs' });
// index.html of the browser-only version: the same page, answered by web/web.js instead of the local server.
let page = fs.readFileSync('public/index.html', 'utf8'); const swap = (x, y) => { if (page.split(x).length !== 2) throw new Error('index.html changed: ' + x); page = page.replace(x, () => y); };
// Search engines: the Cloudflare address is the main one, the GitHub Pages copy points to it.
swap('<title>HTML to Figma</title>', "<title>HTML to Figma – Free Converter with Editable Layers</title>\n<meta name=\"description\" content=\"Free HTML to Figma converter. Turn HTML files, ZIP folders, website links and screenshots into editable Figma layers. Copy, then paste into Figma. No plugin, no sign-up.\">\n<link rel=\"canonical\" href=\"https://html-to-figma.figmatools.workers.dev/\">\n<meta property=\"og:type\" content=\"website\">\n<meta property=\"og:title\" content=\"HTML to Figma – Free Converter with Editable Layers\">\n<meta property=\"og:description\" content=\"Free HTML to Figma converter. Turn HTML files, ZIP folders, website links and screenshots into editable Figma layers. Copy, then paste into Figma. No plugin, no sign-up.\">\n<meta property=\"og:url\" content=\"https://html-to-figma.figmatools.workers.dev/\">\n<meta name=\"twitter:card\" content=\"summary\">\n<script type=\"application/ld+json\">{\"@context\":\"https://schema.org\",\"@type\":\"WebApplication\",\"name\":\"HTML to Figma\",\"url\":\"https://html-to-figma.figmatools.workers.dev/\",\"applicationCategory\":\"DesignApplication\",\"operatingSystem\":\"Any (web browser)\",\"offers\":{\"@type\":\"Offer\",\"price\":\"0\",\"priceCurrency\":\"USD\"},\"description\":\"Free HTML to Figma converter. Turn HTML files, ZIP folders, website links and screenshots into editable Figma layers. Copy, then paste into Figma. No plugin, no sign-up.\"}</script>");
swap('<script src="/fflate.js"></script>', '<script src="web/fflate.js"></script>\n<script src="web/web.js"></script>'); swap('src="/app.js"', 'src="app/public/app.js"'); swap('src="/image.js"', 'src="app/public/image.js"');
swap('<form class="url" id="urlForm">', '<form class="url" id="urlForm" hidden>'); swap('<button class="btn" id="save" type="button" disabled>', '<button class="btn" id="save" type="button" disabled hidden>'); swap(' If the plugin is open, the pages also appear there.', '');
swap('</style>', '.fonts{display:flex;gap:12px 16px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-top:14px;padding:12px 12px 12px 16px;border:1px solid var(--line);border-radius:var(--r);background:var(--bg)}\n.fonts p{flex:1 1 320px;color:var(--mute)}\n</style>');
fs.writeFileSync('../index.html', page);
if (!fs.existsSync(ext) || !fs.existsSync(plug)) { console.log('build ok (app only)'); process.exit(0); }
await build({ entryPoints: ['src/figclip.mjs'], bundle: true, minify: true, format: 'iife', globalName: 'H2FClip', platform: 'browser', outfile: `${ext}/figclip.js` });
await build({ entryPoints: ['src/plugin.js'], bundle: true, format: 'iife', target: 'es2017', outfile: `${plug}/code.js` });
fs.copyFileSync('engine/capture.js', `${ext}/capture.js`);
for (const f of ['InterVariable.woff2', 'InterVariable-Italic.woff2', 'Inter-LICENSE.txt']) fs.copyFileSync('engine/fonts/' + f, `${ext}/${f}`);
writeKey();
console.log('build ok');
