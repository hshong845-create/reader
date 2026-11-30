// AI 목소리: Supertone의 오픈소스 음성 모델 Supertonic 3를 폰 안에서 돌립니다.
// 코드 원본: github.com/supertone-inc/supertonic — MIT License, Copyright (c) 2025 Supertone Inc. · 모델: OpenRAIL-M
// 처음 한 번 모델(약 400MB)을 받아 폰에 보관하고, 그 뒤로는 인터넷 없이 동작합니다.
(() => {
  const REV = 'aafc6e32416a594460b32413efc49d7fe4ce6d46';
  const BASE = `https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/${REV}/`;
  const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
  const CACHE = 'supertonic-3';
  const FILES = [ // [경로, 대략 MB]
    ['onnx/tts.json', 0.01], ['onnx/unicode_indexer.json', 0.3],
    ['onnx/duration_predictor.onnx', 3.7], ['onnx/text_encoder.onnx', 36.4],
    ['onnx/vocoder.onnx', 101], ['onnx/vector_estimator.onnx', 257]
  ];
  const TOTAL_MB = FILES.reduce((a, f) => a + f[1], 0);
  const VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'];

  let cfgs = null, indexer = null, S = null, backend = '', loading = null;
  const styles = new Map();

  async function cacheGet(path, onBytes) {
    const c = await caches.open(CACHE);
    const hit = await c.match(BASE + path);
    if (hit) return hit.arrayBuffer();
    const res = await fetch(BASE + path);
    if (!res.ok) throw new Error('download ' + res.status);
    const len = +res.headers.get('content-length') || 0;
    const parts = []; let got = 0;
    if (res.body && res.body.getReader) {
      const rd = res.body.getReader();
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onBytes && onBytes(got, len); }
    } else { parts.push(new Uint8Array(await res.arrayBuffer())); }
    const blob = new Blob(parts);
    await c.put(BASE + path, new Response(blob));
    return blob.arrayBuffer();
  }

  async function isDownloaded() {
    try { const c = await caches.open(CACHE); for (const [p] of FILES) if (!(await c.match(BASE + p))) return false; return true; }
    catch (e) { return false; }
  }

  async function download(onProgress) {
    let done = 0;
    for (const [p, mb] of FILES) {
      await cacheGet(p, (got, len) => onProgress && onProgress((done + (len ? got / len : 0) * mb) / TOTAL_MB));
      done += mb; onProgress && onProgress(done / TOTAL_MB);
    }
  }

  async function remove() { S = null; cfgs = null; indexer = null; styles.clear(); loading = null; try { await caches.delete(CACHE); } catch (e) {} }

  function loadOrt() {
    if (window.ort) return Promise.resolve();
    return new Promise((ok, bad) => {
      const s = document.createElement('script'); s.src = ORT + 'ort.webgpu.min.js';
      s.onload = () => { ort.env.wasm.wasmPaths = ORT; ort.env.wasm.numThreads = 1; ok(); };
      s.onerror = () => bad(new Error('ort'));
      document.head.appendChild(s);
    });
  }

  function load() {
    if (S) return Promise.resolve();
    if (loading) return loading;
    loading = (async () => {
      await loadOrt();
      const txt = async p => JSON.parse(new TextDecoder().decode(await cacheGet(p)));
      cfgs = await txt('onnx/tts.json'); indexer = await txt('onnx/unicode_indexer.json');
      const names = ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'];
      const make = async eps => { const out = []; for (const n of names) out.push(await ort.InferenceSession.create(new Uint8Array(await cacheGet(`onnx/${n}.onnx`)), { executionProviders: eps, graphOptimizationLevel: 'all' })); return out; };
      let sess;
      if (navigator.gpu) { try { sess = await make(['webgpu']); backend = 'webgpu'; } catch (e) { sess = null; } }
      if (!sess) { sess = await make(['wasm']); backend = 'wasm'; }
      const [dp, te, ve, vo] = sess; S = { dp, te, ve, vo };
    })();
    loading.catch(() => { loading = null; });
    return loading;
  }

  async function style(v) {
    if (styles.has(v)) return styles.get(v);
    const j = JSON.parse(new TextDecoder().decode(await cacheGet(`voice_styles/${v}.json`)));
    const t = o => new ort.Tensor('float32', new Float32Array(o.data.flat(Infinity)), o.dims);
    const st = { ttl: t(j.style_ttl), dp: t(j.style_dp) };
    styles.set(v, st); return st;
  }

  // 원본 예제의 전처리를 그대로 따릅니다 (한글은 NFKD로 자모 분해).
  function prep(text) {
    text = text.normalize('NFKD');
    text = text.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu, '');
    const rep = { '–': '-', '‑': '-', '—': '-', '_': ' ', '“': '"', '”': '"', '‘': "'", '’': "'", '´': "'", '`': "'", '[': ' ', ']': ' ', '|': ' ', '/': ' ', '#': ' ', '→': ' ', '←': ' ' };
    for (const k in rep) text = text.split(k).join(rep[k]);
    text = text.replace(/[♥☆♡©\\]/g, '').replace(/ ([,.!?;:'])/g, '$1').replace(/""+/g, '"').replace(/''+/g, "'").replace(/\s+/g, ' ').trim();
    if (!/[.!?;:,'"')\]}…。」』】〉》›»]$/.test(text)) text += '.';
    return `<ko>${text}</ko>`;
  }

  function split(text, max = 120) {
    const out = []; let cur = '';
    for (const s of text.trim().split(/(?<=[.!?…。])\s+/)) {
      if (s.length > max) { if (cur) { out.push(cur); cur = ''; } for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max)); continue; }
      if (cur && cur.length + s.length + 1 > max) { out.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s;
    }
    if (cur) out.push(cur);
    return out;
  }

  function gauss(n) {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) { const u = Math.max(1e-4, Math.random()), v = Math.random(); a[i] = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
    return a;
  }

  async function infer(text, st, steps, speed) {
    const t = prep(text), L = t.length;
    const ids = new BigInt64Array(L);
    for (let j = 0; j < L; j++) { const cp = t.codePointAt(j); ids[j] = BigInt(cp < indexer.length ? indexer[cp] : -1); }
    const idsT = new ort.Tensor('int64', ids, [1, L]);
    const maskT = new ort.Tensor('float32', new Float32Array(L).fill(1), [1, 1, L]);
    const dur = (await S.dp.run({ text_ids: idsT, style_dp: st.dp, text_mask: maskT })).duration.data[0] / speed;
    const emb = (await S.te.run({ text_ids: idsT, style_ttl: st.ttl, text_mask: maskT })).text_emb;
    const sr = cfgs.ae.sample_rate, chunk = cfgs.ae.base_chunk_size * cfgs.ttl.chunk_compress_factor;
    const T = Math.max(1, Math.floor((Math.floor(dur * sr) + chunk - 1) / chunk));
    const D = cfgs.ttl.latent_dim * cfgs.ttl.chunk_compress_factor;
    let xt = gauss(D * T);
    const lm = new ort.Tensor('float32', new Float32Array(T).fill(1), [1, 1, T]);
    const tot = new ort.Tensor('float32', new Float32Array([steps]), [1]);
    for (let s = 0; s < steps; s++) {
      const o = await S.ve.run({ noisy_latent: new ort.Tensor('float32', xt, [1, D, T]), text_emb: emb, style_ttl: st.ttl, latent_mask: lm, text_mask: maskT, current_step: new ort.Tensor('float32', new Float32Array([s]), [1]), total_step: tot });
      xt = new Float32Array(o.denoised_latent.data);
    }
    const wav = (await S.vo.run({ latent: new ort.Tensor('float32', xt, [1, D, T]) })).wav_tts.data;
    return new Float32Array(wav);
  }

  // 문단 하나를 음성으로: {pcm: Float32Array, sr}
  async function synth(text, voice = 'F1', steps = 5, speed = 1.05) {
    await load();
    const st = await style(VOICES.includes(voice) ? voice : 'F1');
    const sr = cfgs.ae.sample_rate, gap = new Float32Array(Math.floor(0.25 * sr));
    const parts = [];
    for (const c of split(text)) { if (parts.length) parts.push(gap); parts.push(await infer(c, st, steps, speed)); }
    const n = parts.reduce((a, p) => a + p.length, 0), pcm = new Float32Array(n);
    let o = 0; for (const p of parts) { pcm.set(p, o); o += p.length; }
    return { pcm, sr };
  }

  window.AIVoice = { VOICES, TOTAL_MB, isDownloaded, download, remove, load, synth, get loaded() { return !!S; }, get backend() { return backend; } };
})();
