/** Speech checks for voice-verify.mjs: voice picks, chunking, the queue, status transitions, audio output. */

/**
 * Run the speech checks.
 * @param {Object} h The harness from voice-verify.mjs: ok, tick, settle, stubs and the imported modules.
 * @returns {Promise<void>} Done.
 */
export async function speakChecks(h) {
  const { ok, tick, settle, makeEngine, moduleFor, makeOut, PERSONAS } = h;
  const { Speaker, voiceFor, poolFor, assignVoices, hashId, chunkText, KOKORO_VOICES, KOKORO_URL, KOKORO_MODEL } = h.speak;
  const { AudioOut, encodeWav } = h.audioOut;
  const { TRANSFORMERS_URL, WHISPER_MODELS } = h.listen;

  // --- voices ----------------------------------------------------------------
  {
    const picks = PERSONAS.map((p) => voiceFor(p));
    ok('there are eighteen personas and twenty-eight English voices', PERSONAS.length === 18 && KOKORO_VOICES.length === 28);
    ok('every persona gets a voice from the set', picks.every((v) => KOKORO_VOICES.includes(v)));
    ok('voiceFor is deterministic', PERSONAS.every((p) => voiceFor(p) === voiceFor(p) && voiceFor({ id: p.id, pronouns: p.pronouns }) === voiceFor(p)));
    ok('the eighteen spread across eighteen distinct voices', new Set(picks).size === PERSONAS.length, `${new Set(picks).size} distinct`);
    ok('she/her personas get feminine voices', PERSONAS.filter((p) => p.pronouns === 'she/her').every((p) => /^[ab]f_/.test(voiceFor(p))));
    ok('he/him personas get masculine voices', PERSONAS.filter((p) => p.pronouns === 'he/him').every((p) => /^[ab]m_/.test(voiceFor(p))));
    ok('they/them personas draw from every voice', PERSONAS.filter((p) => p.pronouns === 'they/them').every((p) => KOKORO_VOICES.includes(voiceFor(p))) && poolFor('they/them').length === 28);
    const stranger = { id: 'nobody', pronouns: 'she/her' };
    ok('a stranger gets a stable, pronoun-respecting voice', /^[ab]f_/.test(voiceFor(stranger)) && voiceFor(stranger) === voiceFor({ ...stranger }));
    const small = ['af_heart', 'am_adam', 'bf_emma'];
    ok('a restricted set is respected', PERSONAS.every((p) => small.includes(voiceFor(p, small))) && voiceFor(PERSONAS[0], small) !== 'am_adam' && voiceFor(PERSONAS[1], small) === 'am_adam');
    ok('no persona and no voices never throw', typeof voiceFor(null) === 'string' && typeof voiceFor(PERSONAS[0], []) === 'string' && poolFor('she/her', ['am_adam']).length === 1);
    ok('hashId is stable and unsigned', hashId('vashti') === hashId('vashti') && hashId('vashti') >= 0 && hashId('vashti') !== hashId('odo'));
    const table = assignVoices(PERSONAS, KOKORO_VOICES);
    ok('assignVoices hands out a full table', table.size === 18 && [...table.values()].every((v) => KOKORO_VOICES.includes(v)));
    ok('the CDN and hub ids are pinned', /kokoro-js@1\.2\.1\/\+esm$/.test(KOKORO_URL) && KOKORO_MODEL === 'onnx-community/Kokoro-82M-v1.0-ONNX' && /transformers@4\.2\.0\/\+esm$/.test(TRANSFORMERS_URL) && WHISPER_MODELS[0] === 'onnx-community/whisper-tiny.en');
  }

  // --- text chunking -----------------------------------------------------------
  {
    ok('a short line stays whole', chunkText('The dark does not negotiate.').join('|') === 'The dark does not negotiate.');
    ok('short sentences ride together in one piece', chunkText('One. Two. Three.').join('|') === 'One. Two. Three.');
    const long = Array.from({ length: 12 }, (_, i) => `Sentence number ${i + 1} is here to fill the line.`).join(' ');
    const chunks = chunkText(long, 120);
    ok('long text splits at sentence ends under the cap', chunks.length > 1 && chunks.every((c) => c.length <= 120 && /\.$/.test(c)) && chunks.join(' ') === long, `${chunks.length} pieces`);
    ok('an endless sentence breaks at spaces', chunkText('word '.repeat(100).trim(), 50).every((c) => c.length <= 50 && !/^\s|\s$/.test(c)));
    ok('silence yields nothing', chunkText('...').length === 0 && chunkText('').length === 0 && chunkText(null).length === 0 && chunkText('   ').length === 0);
  }

  // --- speaker status and queue --------------------------------------------------
  {
    const engine = makeEngine((t) => /bad/.test(t));
    const out = makeOut();
    const seen = [], loads = [];
    const speaker = new Speaker({ load: async () => moduleFor(engine, loads), out, onStatus: (s) => { if (seen[seen.length - 1] !== s) seen.push(s); } });
    const texts = () => engine.calls.map((c) => c.text);
    ok('a speaker starts off and says nothing', speaker.status === 'off' && speaker.say('Hello.', PERSONAS[0]) === false && engine.calls.length === 0);
    const first = speaker.enable();
    ok('enable moves to loading at once and unlocks audio', speaker.status === 'loading' && out.unlocks === 1);
    speaker.say('Hold the line.', PERSONAS[0]);
    ok('a line said while loading waits', speaker.queue.length === 1 && engine.calls.length === 0);
    const second = speaker.enable();
    ok('load resolves to ready once', (await first) === true && (await second) === true && speaker.status === 'ready' && loads.length === 1, seen.join(' > '));
    ok('the model is asked for with q8 on wasm when there is no WebGPU', loads[0].id === KOKORO_MODEL && loads[0].dtype === 'q8' && loads[0].device === 'wasm' && typeof loads[0].progress_callback === 'function');
    ok('status went off > loading > ready', seen.join('>') === 'loading>ready');
    await settle();
    ok('the waiting line plays in her voice once ready', engine.calls.length === 1 && engine.calls[0].voice === voiceFor(PERSONAS[0]) && out.played.length === 1 && out.played[0].rate === 24000 && speaker.speaking && speaker.detail === 'Speaking…');
    speaker.say('One.', PERSONAS[0]); speaker.say('Two.', PERSONAS[0]); speaker.say('Three.', PERSONAS[0]);
    ok('lines queue behind the current one', speaker.queue.length === 3 && engine.calls.length === 1);
    out.finish(); await settle(); out.finish(); await settle(); out.finish(); await settle();
    ok('the queue plays in order, one at a time', texts().join('|') === 'Hold the line.|One.|Two.|Three.' && out.played.length === 4 && speaker.queue.length === 0);
    out.finish(); await settle();
    ok('an empty queue reports voice on', !speaker.speaking && speaker.detail === 'Voice on');
    speaker.say('Start.', PERSONAS[0]); speaker.say('Middle.', PERSONAS[0]); speaker.say('End.', PERSONAS[0]);
    await settle();
    const stopsBefore = out.stops;
    speaker.say('Whatever the Leader thinks.', PERSONAS[1]);
    ok('a new speaker cancels the old queue and cuts playback', out.stops === stopsBefore + 1 && speaker.queue.length + (speaker.current ? 1 : 0) === 1);
    await settle();
    ok('the new speaker is heard in his own voice', engine.calls[engine.calls.length - 1].voice === voiceFor(PERSONAS[1]) && texts().includes('Whatever the Leader thinks.') && !texts().includes('Middle.') && !texts().includes('End.'));
    out.finish(); await settle();
    speaker.say('A.', PERSONAS[1]); speaker.say('B.', PERSONAS[1]); speaker.say('C.', PERSONAS[1]);
    const stops = out.stops;
    speaker.cancel();
    await settle();
    ok('cancel empties the queue and stops the sound', speaker.queue.length === 0 && !speaker.speaking && out.stops === stops + 1 && !texts().includes('B.') && !texts().includes('C.'));
    const n = engine.calls.length;
    speaker.say('This is bad.', PERSONAS[1]); speaker.say('This is fine.', PERSONAS[1]);
    await settle(); out.finish(); await settle();
    ok('a line the engine rejects is skipped and the next plays', engine.calls.length === n + 2 && engine.calls[n + 1].text === 'This is fine.' && speaker.status === 'ready' && out.played[out.played.length - 1].n === 240);
    out.finish(); await settle();
    speaker.disable();
    ok('disable goes quiet and refuses lines', speaker.status === 'off' && speaker.say('x', PERSONAS[1]) === false && speaker.queue.length === 0);
    ok('enable again is instant with the cached engine', (await speaker.enable()) === true && speaker.status === 'ready' && loads.length === 1);
    for (let i = 0; i < 12; i += 1) speaker.say(`Line ${i}.`, PERSONAS[1]);
    ok('the queue is capped at eight', speaker.queue.length === 8);
    speaker.dispose();
    ok('dispose releases the output and refuses to come back', out.disposed === 1 && speaker.status === 'off' && (await speaker.enable()) === false);
  }

  // --- speaker failure modes ---------------------------------------------------------
  {
    const seen = [];
    const dead = new Speaker({ load: async () => { throw new Error('no cdn'); }, out: makeOut(), onStatus: (s) => seen.push(s) });
    const p = dead.enable();
    ok('a failing import goes loading > unavailable without throwing', dead.status === 'loading' && (await p) === false && dead.status === 'unavailable' && seen.join('>') === 'loading>unavailable');
    ok('an unavailable speaker refuses lines', dead.say('x', PERSONAS[0]) === false);
    const junk = new Speaker({ load: async () => ({}), out: makeOut() });
    ok('a module without KokoroTTS is unavailable', (await junk.enable()) === false && junk.status === 'unavailable');
    const engine = makeEngine(); engine.noGpu = true;
    const loads = [];
    globalThis.navigator = { gpu: {} };
    const gpu = new Speaker({ load: async () => moduleFor(engine, loads), out: makeOut() });
    ok('WebGPU is tried first and WASM is the fallback', (await gpu.enable()) === true && loads.map((l) => l.device).join(',') === 'webgpu,wasm' && gpu.device === 'wasm');
    delete globalThis.navigator;
    const forced = new Speaker({ load: async () => moduleFor(makeEngine(), loads), out: makeOut(), device: 'wasm', dtype: 'fp32' });
    await forced.enable();
    ok('device and dtype can be forced', loads[loads.length - 1].device === 'wasm' && loads[loads.length - 1].dtype === 'fp32');
    const late = new Speaker({ load: async () => { await settle(3); return moduleFor(makeEngine()); }, out: makeOut() });
    const q = late.enable();
    late.disable();
    ok('disable during a load stays off when the load lands', (await q) === false && late.status === 'off' && late.engine !== null);
    ok('and enable after that is instant', (await late.enable()) === true && late.status === 'ready');
    const files = new Map();
    const { foldProgress } = h.progress;
    ok('foldProgress averages per-file percentages', foldProgress(files, { status: 'progress', file: 'a', progress: 50 }) === 0.5 && foldProgress(files, { status: 'done', file: 'b' }) === 0.75 && foldProgress(files, { status: 'initiate', file: 'c' }) === -1 && foldProgress(files, null) === -1);
    late.track({ status: 'progress', file: 'model_quantized.onnx', progress: 40 });
    ok('progress is folded into the speaker', Math.abs(late.progress - 0.4) < 1e-9);
  }

  // --- audio output ---------------------------------------------------------------------
  {
    const fakeContext = () => {
      const ctx = { state: 'suspended', resumed: 0, closed: 0, sources: [], destination: {} };
      ctx.resume = () => { ctx.resumed += 1; ctx.state = 'running'; return Promise.resolve(); };
      ctx.close = () => { ctx.closed += 1; return Promise.resolve(); };
      ctx.createBuffer = (channels, n, rate) => { const data = new Float32Array(n); return { rate, data, getChannelData: () => data }; };
      ctx.createBufferSource = () => { const s = { buffer: null, onended: null, started: 0, stopped: 0, connect() {}, start() { s.started += 1; }, stop() { s.stopped += 1; } }; ctx.sources.push(s); return s; };
      return ctx;
    };
    const ctx = fakeContext();
    const out = new AudioOut({ makeContext: () => ctx });
    out.unlock();
    ok('unlock resumes a suspended context', ctx.resumed === 1 && ctx.state === 'running');
    let ended = false;
    out.play(new Float32Array([0.1, -0.2, 0.3]), 24000).then(() => { ended = true; });
    await tick();
    ok('play starts one buffer source carrying the samples', ctx.sources.length === 1 && ctx.sources[0].started === 1 && ctx.sources[0].buffer.rate === 24000 && Math.abs(ctx.sources[0].buffer.data[2] - 0.3) < 1e-6 && !ended);
    ctx.sources[0].onended(); await tick();
    ok('play resolves when the source ends', ended);
    let cut = false;
    out.play(new Float32Array(10), 24000).then(() => { cut = true; });
    out.stop(); await tick();
    ok('stop cuts the source and settles the promise', cut && ctx.sources[1].stopped === 1 && out.source === null);
    let empty = false;
    out.play(new Float32Array(0), 24000).then(() => { empty = true; }); await tick();
    ok('an empty buffer resolves at once', empty && ctx.sources.length === 2);
    out.dispose();
    ok('dispose closes the context', ctx.closed === 1 && out.ctx === null);
    const element = { onended: null, onerror: null, paused: false, play() { return Promise.resolve(); }, pause() { this.paused = true; }, removeAttribute() {} };
    const fallback = new AudioOut({ makeContext: () => null, makeAudio: () => element });
    let played = false;
    fallback.play(new Float32Array([0.5, -0.5]), 16000).then(() => { played = true; });
    await tick();
    ok('without Web Audio a WAV plays through an Audio element', !played && typeof element.onended === 'function');
    element.onended(); await tick();
    ok('the element path resolves on ended', played);
    const broken = new AudioOut({ makeContext: () => { throw new Error('no audio'); }, makeAudio: () => null });
    let quiet = false;
    broken.play(new Float32Array(4), 16000).then(() => { quiet = true; }); await tick();
    ok('a browser with no audio at all resolves quietly', quiet);
    const wav = encodeWav(new Float32Array([0, 1, -1, 0.5]), 16000);
    const v = new DataView(wav);
    const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    ok('encodeWav writes a 16-bit mono RIFF header', wav.byteLength === 52 && tag(0) === 'RIFF' && tag(8) === 'WAVE' && tag(12) === 'fmt ' && tag(36) === 'data' && v.getUint32(24, true) === 16000 && v.getUint16(22, true) === 1 && v.getUint16(34, true) === 16 && v.getUint32(40, true) === 8);
    ok('encodeWav clips to the int16 range', v.getInt16(44, true) === 0 && v.getInt16(46, true) === 32767 && v.getInt16(48, true) === -32768 && v.getInt16(50, true) === 16384);
  }
}
