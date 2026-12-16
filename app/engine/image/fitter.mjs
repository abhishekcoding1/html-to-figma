// Worker: tries fonts on one line of text.
import { fit, useFonts } from './type.mjs';
onmessage = async (e) => { const m = e.data; if (m.files) { await useFonts(m.files); return postMessage({ id: m.id }); } postMessage({ id: m.id, out: m.faces.map((f) => fit(m.K, m.text, f, m.fine, m.fixed)).filter(Boolean) }); };
