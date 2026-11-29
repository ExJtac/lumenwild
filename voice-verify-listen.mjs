/** Ear and button checks for voice-verify.mjs: resampling, the listener, and the talk box's voice row on a fake DOM. */

/** A MediaRecorder stand-in that hands back one chunk on stop. */
class FakeRecorder {
  constructor(stream) { this.stream = stream; this.state = 'inactive'; this.mimeType = 'audio/webm'; this.ondataavailable = null; this.onstop = null; FakeRecorder.made += 1; }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; setTimeout(() => { if (this.ondataavailable) this.ondataavailable({ data: new Blob([new Uint8Array(8)]) }); if (this.onstop) this.onstop(); }, 0); }
}
FakeRecorder.made = 0;

/** A DOM node with just enough surface for the panels. */
const makeNode = (tag) => {
  const classes = new Set();
  const attrs = {};
  const node = {
    tag, children: [], hidden: false, value: '', disabled: false, title: '', type: '', placeholder: '', maxLength: 0,
    dataset: {}, style: { setProperty() {} }, listeners: {}, focused: 0,
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), toggle: (c, force) => { const on = force === undefined ? !classes.has(c) : Boolean(force); if (on) classes.add(c); else classes.delete(c); return on; }, contains: (c) => classes.has(c) },
    append(...kids) { node.children.push(...kids); },
    prepend(...kids) { node.children.unshift(...kids); },
    remove() {},
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
    addEventListener(type, fn) { (node.listeners[type] ||= []).push(fn); },
    click() { for (const fn of node.listeners.click || []) fn({ preventDefault() {} }); },
    focus() { node.focused += 1; },
    get childElementCount() { return node.children.length; },
    get lastElementChild() { return node.children[node.children.length - 1] || null; },
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); for (const c of String(v).split(/\s+/)) if (c) classes.add(c); },
  };
  Object.defineProperty(node, 'textContent', { get() { return node._text || ''; }, set(v) { node._text = v; if (v === '') node.children.length = 0; } });
  return node;
};

/**
 * Run the ear and button checks.
 * @param {Object} h The harness from voice-verify.mjs: ok, tick, settle, stubs and the imported modules.
 * @returns {Promise<void>} Done.
 */
export async function listenChecks(h) {
  const { ok, tick, settle, makeEngine, moduleFor, makeOut, PERSONAS } = h;
  const { Speaker, voiceFor } = h.speak;
  const { Listener, resample, toMono, cleanTranscript } = h.listen;

  // --- resampling ------------------------------------------------------------------
  {
    const ramp = Float32Array.from({ length: 64 }, (_, i) => i);
    const half = resample(ramp, 32000, 16000);
    ok('resample halves a 32 kHz buffer, averaging each pair', half.length === 32 && half.every((v, i) => Math.abs(v - (2 * i + 0.5)) < 1e-6));
    const dc16 = resample(new Float32Array(48000).fill(0.25), 48000, 16000);
    ok('a steady 48 kHz signal is steady at 16 kHz', dc16.length === 16000 && dc16.every((v) => Math.abs(v - 0.25) < 1e-6));
    ok('44.1 kHz lands on the right length', resample(new Float32Array(44100), 44100, 16000).length === 16000);
    const same = resample(ramp, 16000, 16000);
    ok('the same rate copies', same.length === 64 && same[5] === 5 && same !== ramp);
    const up = resample(Float32Array.from([0, 1]), 8000, 16000);
    ok('upsampling interpolates', up.length === 4 && up[0] === 0 && Math.abs(up[1] - 0.5) < 1e-6 && up[2] === 1 && up[3] === 1);
    ok('resample handles garbage', resample(null, 1, 1).length === 0 && resample(ramp, 0, 16000).length === 0 && resample([], 16000, 8000).length === 0);
    const mono = toMono([Float32Array.from([1, 0]), Float32Array.from([0, 1])]);
    ok('toMono averages channels', mono.length === 2 && mono[0] === 0.5 && mono[1] === 0.5 && toMono([]).length === 0 && toMono([Float32Array.from([2])])[0] === 2);
    ok('cleanTranscript strips noise tokens', cleanTranscript(' [BLANK_AUDIO] Hold the line. (silence) ') === 'Hold the line.' && cleanTranscript(null) === '');
  }

  // --- listener ----------------------------------------------------------------------
  const tracks = [{ stopped: 0, stop() { this.stopped += 1; } }];
  const env = { isSecureContext: true, navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => tracks }) } }, MediaRecorder: FakeRecorder };
  const heard = [];
  const pipeline = async (task, model, opts) => { heard.push({ task, model, device: opts.device }); await tick(); return async (samples, o) => ({ text: ` heard ${samples.length} samples at ${o.chunk_length_s || 0} ` }); };
  {
    const listener = new Listener({ env, load: async () => ({ pipeline }), decode: async () => ({ samples: new Float32Array(48000).fill(0.1), rate: 48000 }) });
    ok('support is a cheap pre-check', Listener.supported(env) && !Listener.supported({}) && !Listener.supported({ ...env, isSecureContext: false }) && !Listener.supported({ ...env, MediaRecorder: undefined }));
    ok('a listener starts off and refuses to start', listener.status === 'off' && (await listener.start()) === false);
    const en = listener.enable();
    ok('enable moves to loading', listener.status === 'loading');
    ok('enable resolves ready on whisper-tiny.en over wasm', (await en) === true && listener.status === 'ready' && heard[0].task === 'automatic-speech-recognition' && heard[0].model === 'onnx-community/whisper-tiny.en' && heard[0].device === 'wasm');
    ok('stop while not listening returns nothing', (await listener.stop()) === '');
    ok('start records', (await listener.start()) === true && listener.listening && FakeRecorder.made === 1 && listener.detail === 'Listening…');
    ok('a second start is ignored', (await listener.start()) === false && FakeRecorder.made === 1);
    const text = await listener.stop();
    ok('stop transcribes 16 kHz mono and releases the mic', text === 'heard 16000 samples at 0' && !listener.listening && !listener.busy && tracks[0].stopped === 1);
    ok('enable again is instant', (await listener.enable()) === true && heard.length === 1);
    listener.dispose();
    ok('dispose refuses to come back', (await listener.enable()) === false);
  }
  {
    const seen = [];
    const second = new Listener({ env, load: async () => ({ pipeline: async (t, model, o) => { seen.push(`${model}/${o.device}`); if (model.startsWith('onnx-community')) throw new Error('missing'); return async () => ({ text: 'x' }); } }) });
    ok('falls back to Xenova/whisper-tiny.en', (await second.enable()) === true && second.model === 'Xenova/whisper-tiny.en' && seen.join(',') === 'onnx-community/whisper-tiny.en/wasm,Xenova/whisper-tiny.en/wasm');
    const gpuSeen = [];
    const withGpu = new Listener({ env: { ...env, navigator: { ...env.navigator, gpu: {} } }, load: async () => ({ pipeline: async (t, m, o) => { gpuSeen.push(o.device); if (o.device === 'webgpu') throw new Error('no adapter'); return async () => ({ text: 'x' }); } }) });
    ok('WebGPU is tried first and WASM is the fallback', (await withGpu.enable()) === true && gpuSeen.join(',') === 'webgpu,wasm' && withGpu.device === 'wasm');
    const insecure = new Listener({ env: { ...env, isSecureContext: false }, load: async () => ({ pipeline }) });
    ok('no secure context is unavailable', (await insecure.enable()) === false && insecure.status === 'unavailable');
    const statuses = [];
    const offline = new Listener({ env, load: async () => { throw new Error('offline'); }, onStatus: (s) => statuses.push(s) });
    ok('a failed import goes loading > unavailable, not a throw', (await offline.enable()) === false && statuses.join('>') === 'loading>unavailable');
    const junk = new Listener({ env, load: async () => ({}) });
    ok('a module without pipeline is unavailable', (await junk.enable()) === false && junk.status === 'unavailable');
    const denied = new Listener({ env: { ...env, navigator: { mediaDevices: { getUserMedia: async () => { throw new Error('denied'); } } } }, load: async () => ({ pipeline }) });
    await denied.enable();
    ok('a denied microphone fails softly', (await denied.start()) === false && !denied.listening && denied.status === 'ready');
    const undecodable = new Listener({ env, load: async () => ({ pipeline }), decode: async () => { throw new Error('undecodable'); } });
    await undecodable.enable(); await undecodable.start();
    ok('an undecodable recording yields empty text', (await undecodable.stop()) === '' && !undecodable.busy && undecodable.detail === 'Nothing caught');
    const long = new Listener({ env, load: async () => ({ pipeline }), decode: async () => ({ samples: new Float32Array(16000 * 40), rate: 16000 }) });
    await long.enable(); await long.start();
    ok('a long recording is chunked', (await long.stop()) === 'heard 640000 samples at 30');
    const endless = new Listener({ env, load: async () => ({ pipeline }), decode: async () => ({ samples: new Float32Array(16000 * 90), rate: 16000 }) });
    await endless.enable(); await endless.start();
    ok('a recording is capped at sixty seconds', (await endless.stop()) === 'heard 960000 samples at 30');
    const mid = new Listener({ env, load: async () => ({ pipeline }) });
    await mid.enable(); await mid.start();
    mid.disable();
    ok('disable while listening releases the mic', !mid.listening && mid.status === 'off' && mid.recorder === null);
  }

  // --- the buttons, on a fake DOM ---------------------------------------------------------
  globalThis.document = { createElement: makeNode, body: makeNode('body') };
  globalThis.fetch = async () => { throw new Error('offline'); };
  const { TalkBox } = await import('./src/ui/talkBox.js');
  {
    const engine = makeEngine();
    const out = makeOut();
    const speaker = new Speaker({ load: async () => moduleFor(engine), out });
    const listener = new Listener({ env, load: async () => ({ pipeline }), decode: async () => ({ samples: new Float32Array(16000), rate: 16000 }) });
    const society = { log: { record() {} } };
    const agentOf = (p) => ({ id: p.id, name: p.name, persona: p, feeling: 'steady', talkHistory: [] });
    const vashti = agentOf(PERSONAS[0]);
    const box = new TalkBox(makeNode('div'), society, { voice: { speaker, listener, env } });
    const row = box.voice;
    ok('the voice row mounts under the form with both buttons and a status line', box.node.children.includes(row.node) && row.node.children.length === 3 && !row.node.hidden && !row.voiceButton.hidden && !row.micButton.hidden && row.voiceButton.type === 'button' && row.micButton.type === 'button');
    ok('the buttons are toggles for the keyboard', row.voiceButton.getAttribute('aria-pressed') === 'false' && row.micButton.getAttribute('aria-pressed') === 'false' && row.note.getAttribute('aria-live') === 'polite');
    box.setAgent(vashti);
    ok('speakThought before Voice is on says nothing', box.speakThought('I should check the wall.') === false && engine.calls.length === 0);
    row.voiceButton.click();
    ok('clicking Voice starts the load and presses the button', row.on && speaker.status === 'loading' && row.voiceButton.getAttribute('aria-pressed') === 'true' && row.voiceButton.textContent === 'Voice…' && /Loading voice/.test(row.note.textContent));
    await settle();
    ok('voice comes on', speaker.status === 'ready' && row.note.textContent === 'Voice on' && row.voiceButton.textContent === 'Voice');
    box.input.value = 'Hold the line tonight.';
    await box.submit(); await settle();
    ok('the reply is spoken in her voice', engine.calls.length === 1 && engine.calls[0].voice === voiceFor(PERSONAS[0]) && PERSONAS[0].quips.some((q) => q.startsWith(engine.calls[0].text)), engine.calls[0] ? engine.calls[0].text : 'nothing');
    out.finish(); await settle(); out.finish(); await settle();
    ok('speakThought speaks while Voice is on', box.speakThought('The wall needs another course.') === true);
    await settle();
    ok('the thought reaches the engine', engine.calls.some((c) => c.text === 'The wall needs another course.'));
    box.setAgent(agentOf(PERSONAS[1]));
    ok('changing the inhabitant cancels the queue and cuts the sound', speaker.queue.length === 0 && !speaker.speaking && out.stops >= 1);
    row.voiceButton.click();
    ok('clicking Voice again turns it off', !row.on && speaker.status === 'off' && row.voiceButton.getAttribute('aria-pressed') === 'false' && row.note.textContent === '');
    ok('speakThought while off is silent', box.speakThought('quiet') === false);
    row.micButton.click(); await settle();
    ok('clicking Mic loads the ears and starts listening', listener.status === 'ready' && listener.listening && row.micButton.classList.contains('is-listening') && row.micButton.getAttribute('aria-pressed') === 'true' && row.micButton.textContent === 'Stop' && /Listening/.test(row.note.textContent));
    box.input.value = 'Odo,';
    row.micButton.click(); await settle(10);
    ok('clicking Mic again lands the transcript in the input after what was typed', box.input.value === 'Odo, heard 16000 samples at 0' && box.input.focused === 1 && !listener.listening && row.micButton.getAttribute('aria-pressed') === 'false' && row.micButton.textContent === 'Mic');
    const locked = new TalkBox(makeNode('div'), society, { locked: () => 'Members only.', voice: { speaker: new Speaker({ load: async () => moduleFor(makeEngine()), out: makeOut() }), listener: new Listener({ env, load: async () => ({ pipeline }) }), env } });
    locked.setAgent(vashti);
    ok('a locked box hides the Mic but keeps Voice', locked.voice.micButton.hidden && !locked.voice.voiceButton.hidden && locked.form.hidden && !locked.voice.node.hidden);
    const dead = new TalkBox(makeNode('div'), society, { voice: { speaker: new Speaker({ load: async () => { throw new Error('no cdn'); }, out: makeOut() }), listener: new Listener({ env: {}, load: async () => ({ pipeline }) }), env: {} } });
    ok('no microphone support hides the Mic button', dead.voice.micButton.hidden && !dead.voice.node.hidden);
    dead.voice.voiceButton.click(); await settle();
    ok('a failed voice load hides the Voice button and the whole row', dead.voice.voiceButton.hidden && dead.voice.node.hidden && !dead.voice.on && dead.voice.speaker.status === 'unavailable');
    dead.setAgent(vashti);
    dead.input.value = 'Still there?';
    await dead.submit();
    ok('the box still talks with the row hidden', dead.inFlight === false && vashti.talkHistory.length >= 2);
    box.dispose(); locked.dispose(); dead.dispose();
    ok('disposing the box disposes the voices', speaker.disposed && listener.disposed);
  }
}
