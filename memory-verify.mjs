/**
 * @file Headless checks for the host's semantic memory and the mind route's
 * "You remember" line. Hashed embeddings only: the model path is exercised
 * through injected fakes, so no model is loaded, no network is used and no
 * browser is needed. Run: `node memory-verify.mjs`.
 */
import { readFileSync } from 'node:fs';

process.env.HF_LOCAL = '0';
process.env.OPENROUTER_API_KEY = '';

const { Memory, HashedEmbedder, MiniLmEmbedder, tokenize, cosine, CAPACITY, LINE, MODEL } = await import('./server/sim/memory.js');
const { validateMindPayload, validateTalkPayload, buildMindPrompt, buildTalkPrompt, MIND_LIMITS } = await import('./server/mind-route.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
};
const settle = async (mem) => { for (let i = 0; i < 200 && (mem.draining || mem.queue.length); i += 1) await new Promise((r) => setTimeout(r, 2)); };
const lines = (path) => (readFileSync(path, 'utf8').match(/\n/g) || []).length;

// --- the hashed embedder ---------------------------------------------------------------
{
  const h = new HashedEmbedder();
  ok('tokens are lowercased, stopwords dropped, endings trimmed', tokenize('The Wolves took two Chickens in the dark, hunting').join(' ') === 'wolve took two chicken dark hunt', tokenize('The Wolves took two Chickens in the dark, hunting').join(' '));
  const a = h.embedOne('A wolf took a chicken from the pen.'), b = h.embedOne('The wolf takes chickens at night.'), c = h.embedOne('The council sits on the matter of the well.');
  const len = Math.sqrt(a.reduce((s, x) => s + x * x, 0));
  ok('hashed vectors are unit length, 256 wide and deterministic', a.length === 256 && Math.abs(len - 1) < 1e-6 && cosine(a, h.embedOne('A wolf took a chicken from the pen.')) > 0.999999);
  ok('kin sentences sit closer than strangers', cosine(a, b) > 0.3 && cosine(a, b) > cosine(a, c) + 0.2, `${cosine(a, b).toFixed(3)} vs ${cosine(a, c).toFixed(3)}`);
  ok('a text of nothing but stopwords is a zero vector, not a throw', h.embedOne('the and of it').every((x) => x === 0) && cosine(h.embedOne('the'), a) === 0);
  ok('a mismatched pair scores zero', cosine(a, new Float32Array(8)) === 0 && cosine(null, a) === 0);
}

// --- forty varied entries -----------------------------------------------------------------
const TALES = [
  ['vashti', 'work', 'Vashti Corr hauls timber to the hearth.', { verb: 'hauling' }],
  ['odo', 'work', 'Odo forages berries along the chalkrib ridge.', null],
  [null, 'event', 'A wolf took a chicken from the pen in the dark.', { species: 'wolf' }],
  [null, 'event', 'Rain on the roof all morning; the paths turned to mud.', null],
  ['odo', 'thought', 'I should sharpen the axe before the next felling.', { phase: 'decide' }],
  ['vashti', 'social', 'Vashti Corr, of Odo: he works harder than he lets on.', { about: 'odo', phase: 'note' }],
  [null, 'council', 'The council sits on the matter of the well.', { phase: 'open' }],
  [null, 'build', 'The storehouse gains a second wall.', null],
  ['maren', 'need', 'Maren is cold and heads for the fire.', null],
  [null, 'event', 'The dark came early and the fire burned low.', null],
  ['odo', 'thought', 'The stores look thin; another day of foraging would not hurt.', { phase: 'muse' }],
  ['vashti', 'work', 'Vashti Corr quarries stone from the ridge.', null],
  [null, 'event', 'A fox sniffed at the henhouse at dusk and slunk away.', null],
  ['maren', 'social', 'Maren and Odo share a meal by the hearth.', { with: 'odo' }],
  [null, 'council', 'The Leader sets an aim: dig a well before winter.', { phase: 'objective', speaker: 'leader' }],
  ['odo', 'work', 'Odo delves for lumen in the deep seam.', null],
  [null, 'event', 'Frost on the moss at first light.', null],
  ['vashti', 'thought', 'Someone must keep watch tonight; it may as well be me.', { phase: 'decide' }],
  [null, 'build', 'A road of packed earth now runs to the quarry.', null],
  ['maren', 'work', 'Maren plants the first row of crops in the new plot.', null],
  [null, 'event', 'The lumen vein glows brighter after the rain.', null],
  ['odo', 'social', 'Odo quarrels with Maren over the last of the bread.', { with: 'maren' }],
  [null, 'council', 'The council resolves to raise a palisade.', { phase: 'resolved' }],
  ['vashti', 'need', 'Vashti Corr eats a cold supper and sleeps.', null],
  [null, 'event', 'A lamb is born in the fold.', null],
  ['maren', 'thought', 'The seedlings need water and the sky gives none.', { phase: 'muse' }],
  ['odo', 'work', 'Odo fells an emberwood on the north slope.', null],
  [null, 'event', 'Smoke from the kiln drifts across the clearing.', null],
  ['vashti', 'social', 'The Leader, to Vashti Corr: Hold the line tonight.', { speaker: 'leader', phase: 'talk' }],
  ['maren', 'work', 'Maren mends the fence around the pen.', null],
  [null, 'event', 'Wind tore the thatch from the smithy.', null],
  ['odo', 'thought', 'That fox will be back; the pen wants a gate.', { phase: 'after' }],
  [null, 'council', 'A trial is called over the stolen tools.', { phase: 'trial' }],
  ['vashti', 'work', 'Vashti Corr patrols the clearing at dusk.', null],
  [null, 'event', 'The river rose a hand higher overnight.', null],
  ['maren', 'social', 'Maren, of Vashti Corr: she never rests.', { about: 'vashti', phase: 'note' }],
  ['odo', 'need', 'Odo drinks at the spring.', null],
  [null, 'build', 'The kiln is finished and fired for the first time.', null],
  ['vashti', 'thought', 'If the wolves come again we lose the flock.', { phase: 'muse' }],
  [null, 'event', 'Stars out; a still, clear night.', null],
];
const entries = TALES.map(([who, kind, text, data], i) => ({ id: i + 1, t: (i + 1) * 30, who, kind, text, data }));
const NOW = TALES.length * 30;
const mem = new Memory({ embedder: null });
ok('a fresh memory is hashed and empty', JSON.stringify(mem.status()) === '{"embedder":"hashed","size":0,"pending":0}', JSON.stringify(mem.status()));
ok('recall on an empty memory returns []', (await mem.recall('a wolf took a chicken in the dark')).length === 0 && mem.recallSync('anything').length === 0 && mem.search('anything').length === 0);
let kept = 0;
for (const e of entries) if (mem.remember(e)) kept += 1;
ok('forty entries are kept', kept === 40 && mem.status().size === 40 && mem.status().pending === 0, JSON.stringify(mem.status()));
ok('empty or bad entries are skipped, not thrown', mem.remember({ id: 900, t: 5, who: null, kind: 'event', text: '   ' }) === false && mem.remember(null) === false && mem.remember({ id: 901, text: 42 }) === false && mem.status().size === 40);
ok('the same id is not kept twice', mem.remember(entries[2]) === false && mem.status().size === 40);
const hits = await mem.recall('a wolf took a chicken in the dark', { now: NOW });
ok('the wolf entry comes first', hits.length > 0 && /A wolf took a chicken from the pen in the dark\.$/.test(hits[0]), hits[0]);
ok('lines carry the day stamp as the log writes it (t 90 is 01:30 of day 1)', /^Day 1 · 01:30 — /.test(hits[0]), hits[0]);
ok('a line that shares a word still surfaces, lower down', hits.slice(1).some((l) => /The dark came early/.test(l)), hits.join(' | '));
ok('unrelated lines stay out', !hits.some((l) => /council|kiln|lamb/.test(l)) && hits.length <= 5, `${hits.length}`);
ok('the limit is honoured and defaults to five', (await mem.recall('the fire the hearth the pen the ridge the well', { now: NOW, limit: 2 })).length === 2 && (await mem.recall('the fire the hearth the pen the ridge the well', { now: NOW })).length === 5);
ok('recallSync agrees with recall in the hashed space', JSON.stringify(mem.recallSync('a wolf took a chicken in the dark', { now: NOW })) === JSON.stringify(hits));
ok('an empty or non-string query recalls nothing', (await mem.recall('   ')).length === 0 && (await mem.recall(null)).length === 0 && mem.search(undefined).length === 0);
{
  const fresh = mem.search('a wolf took a chicken in the dark', { now: NOW }), stale = mem.search('a wolf took a chicken in the dark', { now: NOW + 20 * 1440 });
  ok('recency is a mild bonus that fades over days', fresh[0].id === 3 && stale[0].id === 3 && fresh[0].score > stale[0].score && fresh[0].score - stale[0].score < 0.09, `${fresh[0].score.toFixed(3)} -> ${stale[0].score.toFixed(3)}`);
}
{
  const byName = mem.search('patrols the clearing at dusk', { who: 'vashti', now: NOW })[0], plain = mem.search('patrols the clearing at dusk', { now: NOW })[0];
  ok('a line naming the rememberer earns the who bonus', byName.id === 34 && plain.id === 34 && Math.abs(byName.score - plain.score - 0.05) < 1e-6, `${plain.score.toFixed(3)} -> ${byName.score.toFixed(3)}`);
}

// --- the who bonus on ties ----------------------------------------------------------------
{
  const tie = 'The pen wants a gate.';
  mem.remember({ id: 41, t: NOW + 30, who: 'odo', kind: 'thought', text: tie, data: null });
  mem.remember({ id: 42, t: NOW + 30, who: 'maren', kind: 'thought', text: tie, data: null });
  mem.remember({ id: 43, t: NOW + 30, who: 'odo', kind: 'social', text: tie, data: { about: 'vashti' } });
  const q = 'the pen wants a gate';
  ok('the who bonus reorders ties: by them', mem.search(q, { who: 'maren' })[0].id === 42 && mem.search(q, { who: 'odo' })[0].id !== 42);
  ok('the who bonus reorders ties: about them', mem.search(q, { who: 'vashti' })[0].id === 43);
  ok('identical lines are recalled once', mem.recallSync(q, { who: 'maren' }).filter((l) => l.endsWith(tie)).length === 1);
  ok('an unknown or odd who is harmless', mem.search(q, { who: 'nobody(' }).length > 0 && mem.search(q, { who: 42 }).length > 0);
}
{
  const long = 'Odo '.repeat(80).trim();
  mem.remember({ id: 44, t: NOW + 60, who: 'odo', kind: 'thought', text: long, data: null });
  const line = mem.recallSync('odo odo odo', { now: NOW + 60 })[0];
  ok('a long line is cut to the route\'s cap with an ellipsis', line.length === LINE && line.endsWith('…') && LINE === MIND_LIMITS.memory, `${line.length}`);
  const { EventLog } = await import('./src/systems/log.js');
  const log = new EventLog(() => 0, 1440);
  ok('stamps match the log to the minute', [0, 59, 60, 845, 1439, 1440, 1440 * 2 + 845, 1440 * 30 + 1000.5].every((t) => mem.stamp(t) === log.stamp(t)) && mem.stamp(1440 * 2 + 845).startsWith('Day 3 · 14:0'), mem.stamp(1440 * 2 + 845));
}
ok('prime skips what is already here', mem.prime(entries) === 0 && mem.prime(null) === 0 && mem.status().size === 44);
{
  const restored = new Memory({ embedder: null });
  ok('prime remembers a restored log, oldest first', restored.prime([...entries].reverse()) === 40 && restored.ring[0].id === 1 && restored.ring[39].id === 40 && restored.recallSync('wolf chicken dark')[0] === hits[0]);
}

// --- the ring cap ---------------------------------------------------------------------------
{
  const small = new Memory({ embedder: null, capacity: 50 });
  for (let i = 0; i < 120; i += 1) small.remember({ id: 1000 + i, t: i, who: null, kind: 'event', text: `Chronicle line number ${i} about ${['sheep', 'goats', 'stone'][i % 3]}.`, data: null });
  ok('a small ring holds its cap and drops the oldest', small.status().size === 50 && small.ids.size === 50 && !small.ids.has(1000) && small.ids.has(1119) && small.ring[0].id === 1070);
  const full = new Memory({ embedder: null });
  for (let i = 0; i < CAPACITY + 5; i += 1) full.remember({ id: i + 1, t: i, who: null, kind: 'event', text: `Line ${i} of the long chronicle about ${i % 7} sheep.`, data: null });
  ok('the default ring holds three thousand', CAPACITY === 3000 && full.status().size === 3000 && full.ids.size === 3000 && full.ring[0].id === 6, `${full.status().size}`);
  ok('a full ring still recalls quickly', (() => { const t0 = performance.now(); const r = full.recallSync('sheep chronicle line', { limit: 3 }); return r.length === 3 && performance.now() - t0 < 200; })());
}

// --- the model path degrades ----------------------------------------------------------------
{
  const missing = new Memory({ embedder: new MiniLmEmbedder({ load: async () => null }) });
  for (const e of entries.slice(0, 5)) missing.remember(e);
  await settle(missing);
  ok('a missing package falls back to hashed and drains the queue', missing.status().embedder === 'hashed' && missing.status().pending === 0 && missing.embedder.failed === true && (await missing.recall('wolf chicken dark')).length > 0, JSON.stringify(missing.status()));
  const thrower = new Memory({ embedder: new MiniLmEmbedder({ load: async () => { throw new Error('boom'); } }) });
  thrower.remember(entries[2]);
  await settle(thrower);
  ok('a loader that throws is swallowed', thrower.status().embedder === 'hashed' && thrower.embedder.failed === true && thrower.status().size === 1);
  ok('the default loader is the hf.js door, which HF_LOCAL=0 keeps shut', (await new MiniLmEmbedder().start()) === false);
}
{
  const calls = [];
  const fake = { pipeline: async (task, model, opts) => { calls.push({ task, model, opts }); return async (texts, o) => { calls.push({ texts, o }); return { dims: [texts.length, 8], data: Float32Array.from(texts.flatMap((t) => { const v = new Array(8).fill(0); for (const w of tokenize(t)) v[w.charCodeAt(0) % 8] += 1; return v; })) }; }; } };
  const modelled = new Memory({ embedder: new MiniLmEmbedder({ load: async () => fake }) });
  const pendingAtOnce = (() => { for (const e of entries) modelled.remember(e); return modelled.status().pending; })();
  ok('remember never waits for the model', pendingAtOnce === 40 && modelled.status().size === 40 && modelled.status().embedder === 'hashed');
  await settle(modelled);
  ok('the pipeline is asked for MiniLM, q8, mean-pooled and normalised', calls[0].task === 'feature-extraction' && calls[0].model === MODEL && calls[0].opts.dtype === 'q8' && calls[1].o.pooling === 'mean' && calls[1].o.normalize === true);
  ok('every memory gets a model vector, in batches', modelled.status().embedder === 'minilm' && modelled.status().pending === 0 && modelled.ring.every((m) => m.v && m.v.length === 8) && calls.filter((c) => c.texts).length === 3, JSON.stringify(modelled.status()));
  const before = calls.length;
  const got = await modelled.recall('a wolf took a chicken in the dark', { who: 'odo', now: NOW });
  ok('recall embeds the query with the model and answers in lines', calls.length === before + 1 && calls[before].texts[0] === 'a wolf took a chicken in the dark' && got.length > 0 && got.every((l) => /^Day \d+ · \d\d:\d\d — /.test(l)), got[0]);
  ok('the sync path stays in the hashed space', modelled.recallSync('a wolf took a chicken in the dark', { now: NOW })[0] === hits[0]);
  const broken = new Memory({ embedder: new MiniLmEmbedder({ load: async () => ({ pipeline: async () => async () => { throw new Error('onnx died'); } }) }) });
  for (const e of entries) broken.remember(e);
  await settle(broken);
  ok('a model that keeps failing is retired and the hashed space carries on', broken.status().embedder === 'hashed' && broken.embedder.failed === true && broken.status().pending === 0 && (await broken.recall('wolf chicken dark')).length > 0 && broken.ring.every((m) => m.v === null), JSON.stringify(broken.status()));
  broken.remember({ id: 500, t: NOW, who: null, kind: 'event', text: 'After the model died the chronicle goes on.', data: null });
  ok('nothing is queued once the model is retired', broken.status().pending === 0 && broken.status().size === 41);
}

// --- the mind route -------------------------------------------------------------------------
{
  const agent = { id: 'odo', name: 'Odo Brightwater', role: 'forager' };
  const good = ['Day 1 · 00:01 — A wolf took a chicken from the pen in the dark.', '  Day 2 · 01:00 — Rain on the roof.  '];
  const v = validateMindPayload({ agent, world: { recall: [good[0], 'x'.repeat(161), 42, null, '', { text: 'no' }, good[1], 'a', 'b', 'c', 'd', 'e', 'f', 'g'], events: ['The kiln is lit.'] } });
  ok('the route accepts a valid recall list', v.ok && v.value.world.recall[0] === good[0] && v.value.world.recall[1] === 'Day 2 · 01:00 — Rain on the roof.');
  ok('over-long items are dropped, not cut', !v.value.world.recall.some((r) => r.length > 160 || /^x+$/.test(r)));
  ok('garbage is ignored and at most six survive', v.value.world.recall.length === 6 && v.value.world.recall.every((r) => typeof r === 'string' && r) && v.value.world.recall[5] === 'd', JSON.stringify(v.value.world.recall));
  ok('exactly 160 chars is allowed', validateMindPayload({ agent, world: { recall: ['y'.repeat(160)] } }).value.world.recall.length === 1);
  ok('a non-list recall is an empty list', validateMindPayload({ agent, world: { recall: 'remember me' } }).value.world.recall.length === 0 && validateMindPayload({ agent, world: {} }).value.world.recall.length === 0 && validateMindPayload({ agent }).value.world.recall.length === 0);
  ok('angle brackets and control characters are scrubbed', validateMindPayload({ agent, world: { recall: ['Day 1 · 00:01 — <b>bold</b>\u0001 line'] } }).value.world.recall[0] === 'Day 1 · 00:01 —  b bold /b   line');
  const prompt = buildMindPrompt(v.value);
  ok('the prompt says You remember when recall is present', /\nYou remember: Day 1 · 00:01 — A wolf took a chicken from the pen in the dark; Day 2 · 01:00 — Rain on the roof; a; b; c; d\.\n/.test(prompt), prompt.split('\n').find((l) => l.startsWith('You remember')));
  ok('the remembered line comes just before the recent events', prompt.indexOf('You remember:') < prompt.indexOf('Lately in the settlement:') && prompt.split('You remember:')[1].split('\n\n')[1].startsWith('Lately in the settlement:'));
  ok('no recall, no line', !/You remember/.test(buildMindPrompt(validateMindPayload({ agent, world: { events: ['The kiln is lit.'] } }).value)) && !/You remember/.test(buildMindPrompt(validateMindPayload({ agent, world: { recall: [42, '', null] } }).value)));
  const talk = validateTalkPayload({ agent, message: 'How are the hens?', world: { recall: [good[0]] } });
  ok('talk shares the world block, so a conversation remembers too', talk.ok && /You remember: Day 1 · 00:01 — A wolf took a chicken from the pen in the dark\./.test(buildTalkPrompt(talk.value)));
  ok('the caps are published', MIND_LIMITS.recall === 6 && MIND_LIMITS.memory === 160);
}

// --- housekeeping ---------------------------------------------------------------------------
ok('both files stay under the 300-line cap', lines('./server/sim/memory.js') <= 300 && lines('./server/mind-route.js') <= 300, `${lines('./server/sim/memory.js')} / ${lines('./server/mind-route.js')}`);
ok('memory.js imports the model only through hf.js', !/@huggingface/.test(readFileSync('./server/sim/memory.js', 'utf8')) && /from '\.\/hf\.js'/.test(readFileSync('./server/sim/memory.js', 'utf8')));
ok('no console.log in the shipped files', !/console\.log/.test(readFileSync('./server/sim/memory.js', 'utf8')) && !/console\.log/.test(readFileSync('./server/mind-route.js', 'utf8')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
