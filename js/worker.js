// Listens to a song away from the screen's thread, so the app stays smooth meanwhile.
import { analyze } from './engine/analyze.js';
import { parseNet } from './engine/net.js';
let net = null;
onmessage = async e => {
  try {
    net ??= fetch(new URL('./engine/net.bin', import.meta.url)).then(r => { if (!r.ok) throw new Error('listening model missing'); return r.arrayBuffer(); }).then(parseNet);
    const { L, R } = e.data, model = await net;
    postMessage({ result: analyze(L, R || L, p => postMessage({ progress: p }), { net: model }) });
  } catch (err) { net = null; postMessage({ error: String(err?.message || err) }); }
};
