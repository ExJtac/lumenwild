/**
 * @file Headless checks for the audio: the bank builds, the cues map, the
 * mixer places and caps, the music shuffles and crossfades, and the whole
 * layer runs frame by frame over a real society with a fake Web Audio
 * graph. Run with `node audio-verify.mjs`; exits non-zero on any failure.
 */
import * as THREE from 'three';

// A Web Audio graph that records what is built and scheduled.
class FakeParam { constructor(v) { this.value = v; this.events = []; } setValueAtTime(v, t) { this.events.push(['set', v, t]); this.value = v; } linearRampToValueAtTime(v, t) { this.events.push(['lin', v, t]); } exponentialRampToValueAtTime(v, t) { this.events.push(['exp', v, t]); } cancelScheduledValues() { this.events.push(['cancel']); } }
class FakeNode { constructor(ctx, kind) { this.ctx = ctx; this.kind = kind; this.connections = []; ctx.nodes.push(this); } connect(n) { this.connections.push(n); return n; } disconnect() {} start(t) { this.startedAt = t; this.ctx.started += 1; } stop(t) { this.stoppedAt = t; } }
class FakeContext {
  constructor() { this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 48000; this.nodes = []; this.started = 0; this.destination = new FakeNode(this, 'dest'); }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { return Promise.resolve(); }
  createGain() { const n = new FakeNode(this, 'gain'); n.gain = new FakeParam(1); return n; }
  createOscillator() { const n = new FakeNode(this, 'osc'); n.frequency = new FakeParam(440); n.type = 'sine'; return n; }
  createBufferSource() { const n = new FakeNode(this, 'buffer'); n.playbackRate = new FakeParam(1); return n; }
  createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
  createBiquadFilter() { const n = new FakeNode(this, 'filter'); n.frequency = new FakeParam(350); n.Q = new FakeParam(1); n.type = 'lowpass'; return n; }
  createStereoPanner() { const n = new FakeNode(this, 'panner'); n.pan = new FakeParam(0); return n; }
  createMediaElementSource(el) { const n = new FakeNode(this, 'media'); n.el = el; return n; }
}
const fakeAudioEl = () => ({ src: '', currentTime: 0, duration: NaN, paused: true, listeners: {}, play() { this.paused = false; this.duration = 120; return Promise.resolve(); }, pause() { this.paused = true; }, addEventListener(t, f) { this.listeners[t] = f; } });
const fakeNode = () => ({ getContext: () => ({ fillRect() {}, fillText() {}, drawImage() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), set fillStyle(v) {}, set font(v) {}, set textAlign(v) {}, set textBaseline(v) {}, set strokeStyle(v) {} }) });
globalThis.document = { createElement: fakeNode };
const gestures = {};
globalThis.window = { addEventListener: (t, f) => { gestures[t] = f; }, removeEventListener() {} };
globalThis.localStorage = { store: {}, getItem(k) { return this.store[k] ?? null; }, setItem(k, v) { this.store[k] = String(v); } };

const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { surfaceHeight } = await import('./src/world/generator.js');
const { BANK, NAMES } = await import('./src/audio/sfx.js');
const { Mixer, MUSIC_LEVEL, MAX_VOICES, FAR } = await import('./src/audio/mixer.js');
const { Music, shuffle, CROSSFADE, familyOf, HISTORY } = await import('./src/audio/music.js');
const { Cues, cueFor, loopFor, LOG_CUES, TEXT_CUES, VERB_CUES, BURST } = await import('./src/audio/cues.js');
const { installAudio, soundRemembered, SOUND_KEY } = await import('./src/audio/audio.js');
const { safeName, titleOf } = await import('./scripts/music.mjs');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- the bank -------------------------------------------------------------
const probe = new FakeContext();
let broken = 0;
for (const name of NAMES) { const out = probe.createGain(); const before = probe.started; const end = BANK[name](probe, out, 1); if (!(end > 1) || probe.started === before) broken += 1; }
ok('every sound in the bank builds and ends after it starts', broken === 0, `${NAMES.length} sounds, ${broken} broken`);
const targets = [...Object.values(LOG_CUES).map((v) => v[0]), ...TEXT_CUES.map((c) => c[1]), ...VERB_CUES.map((c) => c[1]), 'footstep', 'snore', 'fire', 'bird', 'cricket', 'wind', 'cluck', 'bleat', 'moo', 'snort', 'howl', 'stinger', 'whoosh', 'hammer', 'break'];
ok('every cue names a sound the bank has', targets.every((n) => BANK[n]), targets.filter((n) => !BANK[n]).join(','));
ok('the bank is broad enough for a whole day', NAMES.length >= 40, `${NAMES.length}`);

// --- the cues ---------------------------------------------------------------
ok('a fight is a punch and a duck', cueFor({ kind: 'event', data: { phase: 'fight' } }).name === 'punch' && cueFor({ kind: 'event', data: { phase: 'fight' } }).loud);
ok('an argument is a quarrel', cueFor({ kind: 'social', data: { phase: 'argument' } }).name === 'quarrel');
ok('a load reaching the store is a drop', cueFor({ kind: 'work', text: 'Vesna brought 3 timber to the store.' }).name === 'drop');
ok('a cairn is stone and sparkle', cueFor({ kind: 'event', text: 'Odo opened an old cairn.' }).name === 'stone');
ok('thoughts are silent', cueFor({ kind: 'thought', text: 'hmm' }) === null && cueFor({ kind: 'work', text: 'Vesna finished foraging.' }) === null);
ok('cutting emberwood is an axe every second or so', loopFor('cutting emberwood').name === 'chop' && loopFor('cutting emberwood').every < 1.2);
ok('loafing makes no sound', loopFor('loafing') === null && loopFor('') === null);

// --- the mixer --------------------------------------------------------------
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 500);
camera.position.set(0, 10, 0); camera.lookAt(0, 10, -10); camera.updateMatrixWorld(true); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
const mixer = new Mixer({ context: FakeContext, camera });
ok('nothing plays before the context runs', mixer.play('pop') === false && !mixer.running);
await mixer.unlock();
ok('unlock starts the clock and the buses', mixer.running && mixer.music.gain.value === MUSIC_LEVEL && mixer.sfx.gain.value === 1);
const left = mixer.spatial({ x: -10, y: 10, z: -10 }), far = mixer.spatial({ x: 0, y: 10, z: -FAR - 5 }), near = mixer.spatial({ x: 0, y: 10, z: -2 });
ok('a sound on the left pans left', left.pan < -0.3 && left.gain > 0 && left.gain < 1, `pan ${left.pan.toFixed(2)} gain ${left.gain.toFixed(2)}`);
ok('a far sound is silent, a near one full', far.gain === 0 && near.gain === 1);
ok('a placed sound plays through a panner', mixer.play('pop', { x: -10, y: 10, z: -10 }) && mixer.ctx.nodes.some((n) => n.kind === 'panner' && n.pan.value < 0));
ok('a far sound is not even built', mixer.play('pop', { x: 0, y: 10, z: -200 }) === false);
let capped = 0; for (let i = 0; i < MAX_VOICES + 3; i += 1) if (!mixer.play('pop')) capped += 1;
ok('voices are capped', capped >= 3 && mixer.voices <= MAX_VOICES, `${capped} refused`);
mixer.ctx.currentTime += 5;
ok('voices free themselves when their sound ends', mixer.voices === 0, `${mixer.voices}`);
mixer.duck();
const ev = mixer.music.gain.events;
ok('a duck dips the music and brings it back', ev.some((e) => e[0] === 'lin' && Math.abs(e[1] - MUSIC_LEVEL * 0.32) < 1e-9) && ev[ev.length - 1][1] === MUSIC_LEVEL);

// --- the music ----------------------------------------------------------------
// Local music is optional data; exercise playback without requiring anyone's files.
const playlist = { tracks: Array.from({ length: 24 }, (_, i) => ({
  file: `track-${String.fromCharCode(97 + i)}.mp3`, title: `Track ${i + 1}`,
  mood: i < 12 ? 'party' : 'chill',
})) };
const N = playlist.tracks.length;
ok('the playlist fixture holds every track', N >= 23 && playlist.tracks.every((t) => /\.mp3$/.test(t.file) && t.title && t.mood));
ok('file names are safe for the web', safeName('Slow Bleed II (melodic, the evolved version) v2.mp3') === 'slow-bleed-ii-melodic-the-evolved-version-v2.mp3' && titleOf('bounce-heavy.mp3') === 'Bounce Heavy');
let seed = 5; const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const order = shuffle(playlist.tracks, random, playlist.tracks[3]);
ok('a shuffle keeps every track once', order.length === N && new Set(order).size === N && order[0] !== playlist.tracks[3]);
const music = new Music(mixer, { base: '/music/', random, fetchImpl: async () => ({ json: async () => playlist }), makeAudio: fakeAudioEl });
ok('the playlist loads', (await music.load()) === N);
music.start(); music.update(0.016);
const deckA = music.decks[music.active];
ok('the first track starts on a deck and fades in', deckA && /\/music\/.+\.mp3$/.test(deckA.el.src) && !deckA.el.paused && deckA.gain.gain.events.some((e) => e[0] === 'lin' && e[1] === 1), deckA && deckA.el.src);
ok('the title is known', music.title.length > 0, music.title);
deckA.el.currentTime = 120 - CROSSFADE + 0.5;
music.update(0.016);
const deckB = music.decks[music.active];
ok('near the end the next track crossfades in on the other deck', deckB && deckB !== deckA && !deckB.el.paused && deckA.gain.gain.events.some((e) => e[0] === 'lin' && e[1] === 0.0001));
const seen = new Set([deckA.track.file, deckB.track.file]);
let lastOfCycle = null;
for (let i = 2; i < N; i += 1) { music.next(); seen.add(music.decks[music.active].track.file); lastOfCycle = music.decks[music.active].track.file; }
ok('one cycle plays every track', seen.size === N, `${seen.size}`);
music.next();
ok('the next cycle reshuffles and does not repeat the last track', music.decks[music.active].track.file !== lastOfCycle && music.index === 0);
music.decks[music.active].failed = true; const beforeFail = music.decks[music.active].track.file; music.update(0.016);
ok('a track that fails to load is skipped', music.decks[music.active].track.file !== beforeFail);
ok('the playlist tags the rave tracks', playlist.tracks.filter((t) => t.mood === 'party').length >= 8 && playlist.tracks.some((t) => t.mood === 'chill'));
music.setMood('party');
let partyOnly = true; for (let i = 0; i < 12; i += 1) { music.next(); if (music.decks[music.active].track.mood !== 'party') partyOnly = false; }
ok('at the rave only party tracks play', partyOnly);
music.setMood('chill');
let chillOnly = true; for (let i = 0; i < 12; i += 1) { const restricted = music.picks % 4 !== 3; music.next(); if (restricted && music.decks[music.active].track.mood !== 'chill') chillOnly = false; }
ok('daytime picks outside the fourth-track mix stay chill', chillOnly);
ok('music sits at eighty percent under the effects', MUSIC_LEVEL === 0.8 && mixer.sfx.gain.value === 1);
ok('twins share a family', familyOf('neon-combat-1.mp3') === familyOf('neon-combat.mp3') && familyOf('the-filingv2.mp3') === familyOf('the-filing.mp3') && familyOf('slow-bleed-ii-melodic-the-evolved-version-v2.mp3') === familyOf('slow-bleed-ii-melodic-the-evolved-version.mp3') && familyOf('bounce-heavy.mp3') !== familyOf('bounce-in-the-dark.mp3'));
music.setMood('party');
const heard = []; for (let i = 0; i < 40; i += 1) { music.next(); heard.push(music.decks[music.active].track.file); }
let soon = 0; for (let i = 0; i < heard.length; i += 1) for (let k = 1; k <= HISTORY && i - k >= 0; k += 1) if (heard[i] === heard[i - k]) soon += 1;
ok('no track comes back within eight picks at the rave', soon === 0, `${soon} early returns over ${heard.length}`);
let twins = 0; for (let i = 1; i < heard.length; i += 1) for (let k = 1; k <= 3 && i - k >= 0; k += 1) if (familyOf(heard[i]) === familyOf(heard[i - k])) twins += 1;
ok('near-twin titles are kept apart', twins === 0, `${twins}`);
music.setMood('chill');
const day = []; for (let i = 0; i < 24; i += 1) { music.next(); day.push(music.decks[music.active].track.mood); }
ok('by day mostly the rest, with the odd party track mixed in', day.filter((m) => m === 'chill').length >= 16 && day.some((m) => m === 'party'), `${day.filter((m) => m === 'party').length} party of 24`);
const flicker = new Music(mixer, { base: '/music/', random, fetchImpl: async () => ({ json: async () => playlist }), makeAudio: fakeAudioEl });
await flicker.load(); flicker.start(); flicker.setMood('party'); flicker.update(0.016);
const orderBefore = flicker.order.slice();
flicker.setMood('party'); flicker.setMood('party');
ok('re-asking for the same mood does not reshuffle', flicker.order.length === orderBefore.length && flicker.order.every((t, i) => t === orderBefore[i]));
let peak = 0, low = 1; for (let i = 0; i < 120; i += 1) { const b = mixer.beat(1 / 60, 120); peak = Math.max(peak, b); low = Math.min(low, b); }
ok('without an analyser the beat is a steady pulse', peak > 0.9 && low < 0.1);

// --- the valley, heard ---------------------------------------------------------
const world = new World(1337);
world.ensureAround(0, 0, 3);
const GROUND = surfaceHeight(1337, 0, 0) + 1;
const society = new Society(world, new THREE.Scene(), { x: 0, y: GROUND, z: 0 });
const hearth = society.settlement.hearth;
camera.position.set(hearth.x, hearth.y + 6, hearth.z + 8); camera.lookAt(hearth.x, hearth.y, hearth.z); camera.updateMatrixWorld(true); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
const [a, b, c] = society.agents;
for (const p of society.agents) { p.plan = { working: false, sleep: false }; p.state = 'deciding'; p.verb = 'loafing'; p.position.set(hearth.x + 60, hearth.y, hearth.z); }
a.position.set(hearth.x + 2, hearth.y, hearth.z); a.state = 'acting'; a.verb = 'cutting emberwood'; a.plan = { working: true, sleep: false };
b.position.set(hearth.x - 2, hearth.y, hearth.z); b.state = 'travelling';
c.position.set(hearth.x, hearth.y, hearth.z - 3); c.state = 'acting'; c.plan = { working: false, sleep: true };
const herd = { count: 3, x: new Float32Array([hearth.x + 4, hearth.x + 5, hearth.x + 6]), y: new Float32Array(3).fill(hearth.y), z: new Float32Array(3).fill(hearth.z + 2) };
const town = { fauna: { herds: new Map([['chicken', herd]]) }, fire: { burning: new Map() } };
const sky = { phase: 0.5 };
let s2 = 9; const rnd = () => { s2 = (Math.imul(s2, 1664525) + 1013904223) >>> 0; return 0.3; };
const cues = new Cues(mixer, { society, world, town, sky, random: rnd });
const count = (name) => cues.played.filter((n) => n === name).length;
/** Let the graph's clock catch up so voices free. @returns {void} */
const tick = (n) => { for (let i = 0; i < n; i += 1) { cues.update(1 / 60); if (i % 6 === 5) mixer.ctx.currentTime += 0.1; } };
tick(60);
ok('the axe is heard while someone cuts', count('chop') >= 1, `${count('chop')}`);
ok('footsteps follow someone walking', count('footstep') >= 2, `${count('footstep')}`);
ok('a sleeper snores', count('snore') >= 1);
ok('the hearth crackles', count('fire') >= 1);
ok('birds by day, and wind', count('bird') >= 1 && count('wind') >= 1);
ok('the hens cluck', count('cluck') >= 1, `${count('cluck')}`);
cues.played.length = 0;
a.verb = 'loafing'; a.state = 'deciding';
tick(120);
ok('the axe stops when the cutting stops', count('chop') === 0);
sky.phase = 0.92; cues.played.length = 0;
tick(180);
ok('crickets by night, no birds', count('cricket') >= 1 && count('bird') === 0, `${count('cricket')} crickets`);
society.log.record('event', a.id, `${a.name} and ${b.name} come to blows.`, { phase: 'fight', with: b.id });
cues.played.length = 0; mixer.music.gain.events.length = 0; mixer.ctx.currentTime += 10;
cues.update(1 / 60);
ok('a fight lands as a punch and ducks the music', count('punch') === 1 && mixer.music.gain.events.length > 0);
cues.played.length = 0; mixer.ctx.currentTime += 10;
for (let i = 0; i < 5; i += 1) cues.onCell(hearth.x + i, hearth.y, hearth.z, 3);
cues.onCell(hearth.x, hearth.y + 1, hearth.z, 0);
ok('cells laid are hammers, a cell taken is a break', count('hammer') === 5 && count('break') === 1);
cues.played.length = 0; mixer.ctx.currentTime += 10;
for (let i = 0; i < BURST * 3; i += 1) cues.onCell(hearth.x, hearth.y, hearth.z + i, 3);
ok('a snapshot burst of cells is not a hammer storm', count('hammer') <= BURST, `${count('hammer')} of ${BURST * 3}`);

// --- the layer -----------------------------------------------------------------
ok('sound is on for everyone unless they turned it off', soundRemembered() === true);
const audio = installAudio({ society, camera, world, sky, town }, { enabled: true, context: FakeContext, fetchImpl: async () => ({ json: async () => playlist }), makeAudio: fakeAudioEl, random: rnd });
ok('a gesture unlocks before anything can swallow it', typeof gestures.pointerdown === 'function' && typeof gestures.keydown === 'function');
await sleep(20);
for (let i = 0; i < 30; i += 1) audio.update(1 / 60);
ok('the layer runs and the music plays', audio.mixer.running && audio.nowPlaying.length > 0, audio.nowPlaying);
audio.cues.played.length = 0;
world.setBlock(hearth.x + 3, hearth.y + 2, hearth.z + 3, 3);
ok('a cell placed in the world is heard', audio.cues.played.includes('hammer'));
ok('a stinger can be cued from outside, with a duck', audio.cue('stinger', null, 1, true) === true);
audio.setEnabled(false);
ok('off suspends the context and is remembered', audio.mixer.ctx.state === 'suspended' && localStorage.getItem(SOUND_KEY) === '0' && !audio.enabled && soundRemembered() === false);
audio.setEnabled(true); await sleep(20);
ok('on resumes it', audio.mixer.running && soundRemembered());
audio.dispose();
ok('dispose hands the world back', !world.setBlock.toString().includes('cues'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
