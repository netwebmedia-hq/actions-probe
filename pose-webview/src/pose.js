// Body tracking for the swing coach. Runs on the phone (MediaPipe Pose, bundled with the app): the video is never uploaded.
const BASE = './pose/';
const COARSE = 48;   // frames over the whole clip, to find the swing
const FINE = 72;     // frames over the swing itself
let detP = null;
export const resetDetector = () => { detP = null; };

async function detector() {
  if (!detP) {
    detP = (async () => {
      const { PoseLandmarker } = await import('@mediapipe/tasks-vision');
      const res = await fetch(`${BASE}pose_full.task`);
      if (!res.ok) throw new Error('model');
      const model = new Uint8Array(await res.arrayBuffer());
      return PoseLandmarker.createFromOptions(
        { wasmLoaderPath: `${BASE}wasm/vision_wasm_internal.js`, wasmBinaryPath: `${BASE}wasm/vision_wasm_internal.wasm` },
        { baseOptions: { modelAssetBuffer: model, delegate: globalThis.DELEGATE || 'CPU' }, runningMode: 'IMAGE', numPoses: 1 }
      );
    })();
    detP = detP.catch(() => { detP = null; throw new Error('model'); });
  }
  return detP;
}

function seek(v, t) {
  return new Promise((resolve, reject) => {
    const done = (fn, x) => { clearTimeout(id); v.removeEventListener('seeked', ok); v.removeEventListener('error', bad); fn(x); };
    const ok = () => done(resolve);
    const bad = () => done(reject, new Error('video'));
    const id = setTimeout(bad, 8000);
    v.addEventListener('seeked', ok);
    v.addEventListener('error', bad);
    v.currentTime = t;
  });
}

const times = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * (i + 0.5)) / n);

async function withVideo(url, size, fn) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  try {
    await new Promise((resolve, reject) => {
      const id = setTimeout(() => reject(new Error('video')), 15000);
      v.onloadedmetadata = () => { clearTimeout(id); resolve(); };
      v.onerror = () => { clearTimeout(id); reject(new Error('video')); };
      v.src = url;
      v.load();
    });
    if (!(v.duration > 0.3) || !Number.isFinite(v.duration)) throw new Error('video');
    // iPhone decodes no frame of an untouched video: start it once, muted, so the seeks below have a picture.
    await Promise.race([v.play().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
    v.pause();
    const scale = Math.min(1, size / Math.max(v.videoWidth, v.videoHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.round(v.videoWidth * scale); cv.height = Math.round(v.videoHeight * scale);
    return await fn(v, cv, cv.getContext('2d', { willReadFrequently: true }));
  } finally {
    v.removeAttribute('src'); v.load();
  }
}

/** Stills around the golfer at the given seconds, as JPEG data URLs (null where the video gave no picture). */
async function stills(v, cv, ctx, { frames, aspect }, ts) {
  const scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
  cv.width = Math.round(v.videoWidth * scale); cv.height = Math.round(v.videoHeight * scale);
  const c = document.createElement('canvas');
  c.width = c.height = 320;
  const out = [];
  for (const t of ts) {
    try { await seek(v, t); } catch (_) { out.push(null); continue; }
    ctx.drawImage(v, 0, 0, cv.width, cv.height);
    const { p } = frames.reduce((x, y) => (Math.abs(y.t - t) < Math.abs(x.t - t) ? y : x));
    const xs = p.map((q) => (q[0] / aspect) * cv.width); const ys = p.map((q) => q[1] * cv.height);
    const h = Math.max(...ys) - Math.min(...ys);
    const side = Math.min(h * 1.35, cv.width, cv.height);
    const at = (arr, max) => Math.max(0, Math.min(max - side, (Math.max(...arr) + Math.min(...arr)) / 2 - side / 2));
    c.getContext('2d').drawImage(cv, at(xs, cv.width), at(ys, cv.height), side, side, 0, 0, 320, 320);
    out.push(c.toDataURL('image/jpeg', 0.8));
  }
  return out;
}

/**
 * Track the golfer through a clip. findWindow(frames) returns [from, to] in seconds (the swing) or null.
 * stillsAt(pose) returns the seconds to photograph, in the same opened video: iPhone often fails to open it a second time.
 * Returns { frames: [{ t, p: [[x, y, visibility] x 33] }], aspect, sampled, stills }: x and y in heights of the image, so angles are true.
 */
export async function trackSwing(url, { findWindow, stillsAt, onProgress = () => {}, alive = () => true } = {}) {
  const det = await detector();
  return withVideo(url, 720, async (v, cv, ctx) => {
    const aspect = v.videoWidth / v.videoHeight;
    const frames = [];
    let n = 0;
    let total = COARSE + FINE;
    const run = async (ts) => {
      for (const t of ts) {
        if (!alive()) throw new Error('left');
        await seek(v, t);
        ctx.drawImage(v, 0, 0, cv.width, cv.height);
        const lm = det.detect(cv).landmarks[0];
        if (lm) frames.push({ t, p: lm.map((q) => [q.x * aspect, q.y, q.visibility ?? 1]) });
        onProgress(++n / total);
        await new Promise((r) => setTimeout(r)); // let the progress bar paint
      }
    };
    await run(times(0, v.duration, COARSE));
    frames.sort((a, b) => a.t - b.t);
    const w = findWindow?.(frames);
    if (w) { await run(times(w[0], w[1], FINE)); frames.sort((a, b) => a.t - b.t); } else total = COARSE;
    const pose = { frames, aspect, sampled: n };
    const at = stillsAt?.(pose) || [];
    pose.stills = at.length ? await stills(v, cv, ctx, pose, at) : [];
    return pose;
  });
}
