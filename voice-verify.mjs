/** Headless checks for the voices: deterministic voice picks, the speech queue, status transitions, resampling, the buttons. No network, no browser. */
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 6) => { for (let i = 0; i < n; i += 1) await tick(); };

// --- the modules must not reach for the browser at import time --------------
const touched = [];
for (const name of ['window', 'document', 'navigator']) {
  try { Object.defineProperty(globalThis, name, { configurable: true, get() { touched.push(name); return undefined; } }); } catch { /* fine */ }
}
const speak = await import('./src/voice/speak.js');
const listen = await import('./src/voice/listen.js');
const audioOut = await import('./src/voice/audioOut.js');
const progress = await import('./src/voice/progress.js');
const controls = await import('./src/ui/voiceControls.js');
ok('voice modules import without touching window, document or navigator', touched.length === 0 && speak.Speaker && listen.Listener && controls.VoiceControls, touched.join(',') || 'clean');
for (const name of ['window', 'document', 'navigator']) delete globalThis[name];
const { PERSONAS } = await import('./src/agents/personas.js');

// --- shared stubs: a Kokoro engine, its module, and an audio sink --------------
/** A fake KokoroTTS: records generate calls, fails on lines `failWhen` flags. */
const makeEngine = (failWhen = () => false) => {
  const engine = { calls: [], voices: Object.fromEntries(speak.KOKORO_VOICES.map((v) => [v, { name: v }])) };
  engine.generate = async (text, o) => { engine.calls.push({ text, voice: o.voice }); await tick(); if (failWhen(text)) throw new Error('bad'); return { audio: new Float32Array(240), sampling_rate: 24000 }; };
  return engine;
};
/** A fake kokoro-js module whose from_pretrained records its options and can refuse WebGPU. */
const moduleFor = (engine, seen = []) => ({ KokoroTTS: { from_pretrained: async (id, opts) => { seen.push({ id, ...opts }); await tick(); if (opts.device === 'webgpu' && engine.noGpu) throw new Error('no adapter'); return engine; } } });
/** A fake AudioOut: play() stays pending until finish() or stop(). */
const makeOut = () => {
  const out = { played: [], stops: 0, pending: null, unlocks: 0, disposed: 0 };
  out.unlock = () => { out.unlocks += 1; };
  out.dispose = () => { out.disposed += 1; out.stop(); };
  out.play = (samples, rate) => { out.played.push({ n: samples.length, rate }); return new Promise((resolve) => { out.pending = resolve; }); };
  out.stop = () => { out.stops += 1; out.finish(); };
  out.finish = () => { if (out.pending) { const r = out.pending; out.pending = null; r(); } };
  return out;
};

const harness = { ok, tick, settle, makeEngine, moduleFor, makeOut, PERSONAS, speak, listen, audioOut, progress, controls };
const { speakChecks } = await import('./voice-verify-speak.mjs');
const { listenChecks } = await import('./voice-verify-listen.mjs');
await speakChecks(harness);
await listenChecks(harness);

// --- file hygiene ---------------------------------------------------------------
{
  const owned = ['src/voice/speak.js', 'src/voice/voices.js', 'src/voice/listen.js', 'src/voice/signal.js', 'src/voice/audioOut.js', 'src/voice/progress.js', 'src/ui/voiceControls.js', 'src/ui/talkBox.js', 'src/ui/hall.css', 'voice-verify.mjs', 'voice-verify-speak.mjs', 'voice-verify-listen.mjs'];
  const read = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
  const lines = owned.map((f) => [f, read(f).split('\n').length]);
  ok('every owned file is at or under 300 lines', lines.every(([, n]) => n <= 300), lines.map(([f, n]) => `${f.split('/').pop()} ${n}`).join(', '));
  const sources = owned.filter((f) => f.startsWith('src/')).map((f) => [f, read(f)]);
  ok('no console.log, process or env reads under src', sources.every(([, s]) => !/console\.log|process\.env|import\.meta\.env|\bprocess\b/.test(s)));
  ok('every src module carries @file and @module headers', sources.filter(([f]) => f.endsWith('.js')).every(([, s]) => /@module /.test(s) && /@file /.test(s)));
  ok('the CDN imports are dynamic and vite-ignored', /import\(\/\* @vite-ignore \*\/ KOKORO_URL\)/.test(read('src/voice/speak.js')) && /import\(\/\* @vite-ignore \*\/ TRANSFORMERS_URL\)/.test(read('src/voice/listen.js')));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
