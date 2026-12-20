import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { trackSwing, resetDetector } from './pose.js';
import windows from './windows.json';
const out = { ua: navigator.userAgent, cores: navigator.hardwareConcurrency, errors: [], clips: {} };
const save = () => Filesystem.writeFile({ path: 'result.json', data: JSON.stringify(out), directory: Directory.Documents, encoding: Encoding.UTF8 });
addEventListener('error', (e) => out.errors.push(String(e.message)));
addEventListener('securitypolicyviolation', (e) => out.errors.push(`CSP ${e.violatedDirective} ${e.blockedURI}`));
for (const dg of ['CPU', 'GPU']) for (const [name, w] of Object.entries(windows).filter(([n]) => ['s1', 's2', 's2rot'].includes(n))) {
  globalThis.DELEGATE = dg; resetDetector();
  const r = out.clips[`${name}-${dg}`] = {};
  try {
    const file = name === 's2rot' ? 'clips/s2rot.mov' : `clips/${name}.mp4`;
    const buf = await (await fetch(file)).arrayBuffer();
    const url = URL.createObjectURL(new Blob([buf], { type: file.endsWith('mov') ? 'video/quicktime' : 'video/mp4' }));
    const t0 = performance.now(); // includes loading the model for this delegate
    r.pose = await trackSwing(url, { findWindow: () => w, stillsAt: () => [w[0] + 1, (w[0] + w[1]) / 2] });
    r.seconds = (performance.now() - t0) / 1000;
    r.stills = r.pose.stills;
  } catch (e) { r.error = `${e.name}: ${e.message}`; }
  document.getElementById('o').textContent += `\n${name} ${r.seconds || ''} ${r.error || 'ok'}`;
  await save();
}
out.done = true;
await save();
