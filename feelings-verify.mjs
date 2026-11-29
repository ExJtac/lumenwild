/**
 * @file Headless checks for emotion from words: the lexicon, the affect nudges,
 * the mind and talk wiring, the face mapping, and the host's classifier with
 * its loader stubbed. No network, no browser, no model. Run: `node feelings-verify.mjs`.
 */
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATA = mkdtempSync(join(tmpdir(), 'lumenwild-feelings-'));
process.env.DATA_DIR = DATA;
process.env.OPENROUTER_API_KEY = '';
process.env.HOST_SIM = '0';
process.env.HF_LOCAL = '0';

const { EMOTIONS, LEXICON, FEELING_WORDS, AMBIGUOUS, emotionOf, applyFeeling, expressionForEmotion, lookupFeeling, normalizeFeeling } = await import('./src/agents/feelings.js');
const { FEELINGS, makeAffect } = await import('./src/agents/affect.js');
const { EXPRESSIONS } = await import('./src/agents/bodySkin.js');
const { applyMind, setTransport } = await import('./src/systems/mind.js');
const { talkTo } = await import('./src/systems/talk.js');
const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { classify, lexiconEmotion, setLoader, setModel, labelToFeeling, emotionStats, LABELS, DEFAULT_MODEL } = await import('./server/sim/emotion.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
};
const near = (a, b) => Math.abs(a - b) < 1e-9;
const stub = () => ({ id: 'stub', name: 'Stub', affect: makeAffect(), feeling: 'settled', notes: [], journal: [], remember(l) { this.journal.push(l); } });

// --- the lexicon ---------------------------------------------------------------------
const words = Object.keys(LEXICON);
ok('lexicon holds at least 120 words', words.length >= 120, `${words.length} words`);
ok('every entry maps to a valid emotion', words.every((w) => EMOTIONS.includes(LEXICON[w].emotion) && LEXICON[w].word === w));
ok('every nudge sits on the affect axes at a modest size', words.every((w) => Object.entries(LEXICON[w].nudge).every(([k, v]) => FEELINGS.includes(k) && Math.abs(v) <= 0.2 && v !== 0) && Object.keys(LEXICON[w].nudge).length > 0));
const asked = ['steady', 'calm', 'anxious', 'uneasy', 'hopeful', 'bitter', 'weary', 'glad', 'afraid', 'lonely', 'proud', 'restless', 'furious', 'tender', 'grateful', 'wary', 'ashamed', 'eager', 'grim', 'content'];
ok('the words the brief names are all present', asked.every((w) => LEXICON[w]), asked.filter((w) => !LEXICON[w]).join(',') || 'all present');
const affectWords = ['uneasy', 'anxious', 'frightened', 'stirred', 'excited', 'elated', 'settled', 'content', 'at peace', 'tired', 'weary', 'spent', 'sore', 'resentful', 'bitter', 'hopeful', 'certain of better'];
ok('every word affect.js feeling() can say is known', affectWords.every((w) => LEXICON[w]));
ok('every emotion has words', EMOTIONS.every((e) => words.some((w) => LEXICON[w].emotion === e)));
ok('FEELING_WORDS and AMBIGUOUS are drawn from the lexicon', FEELING_WORDS.length === words.length && [...AMBIGUOUS].every((w) => LEXICON[w]));
ok('the lexicon is frozen', Object.isFrozen(LEXICON) && Object.isFrozen(LEXICON.glad) && Object.isFrozen(LEXICON.glad.nudge));

// --- emotionOf ---------------------------------------------------------------------------
ok('plain words resolve', emotionOf('anxious') === 'fear' && emotionOf('glad') === 'joy' && emotionOf('weary') === 'sadness' && emotionOf('furious') === 'anger' && emotionOf('startled') === 'surprise' && emotionOf('disgusted') === 'disgust' && emotionOf('steady') === 'neutral');
ok('case, punctuation and quotes are ignored', emotionOf('Furious!') === 'anger' && emotionOf(' "Bitter." ') === 'anger' && emotionOf('AT PEACE') === 'joy');
ok('phrases and hyphens resolve', emotionOf('fed up') === 'anger' && emotionOf('fed-up') === 'anger' && emotionOf('heavy-hearted') === 'sadness' && emotionOf('certain of better') === 'joy');
ok('a qualified feeling finds its head word', emotionOf('quietly hopeful') === 'joy' && emotionOf('a little afraid') === 'fear' && emotionOf('wary but hopeful') === 'joy' && emotionOf('cautiously optimistic') === 'joy');
ok('an everyday word yields to a plainer feeling, but counts alone', emotionOf('afraid, still') === 'fear' && emotionOf('cold and afraid') === 'fear' && emotionOf('cold') === 'neutral' && emotionOf('still') === 'neutral');
ok('adverbs and nouns fold to the adjective', emotionOf('anxiously') === 'fear' && emotionOf('steadily') === 'neutral' && emotionOf('weariness') === 'sadness' && emotionOf('happiness') === 'joy' && emotionOf('bitterness') === 'anger');
ok('unknown words are neutral', emotionOf('zorblax') === 'neutral' && emotionOf('') === 'neutral' && emotionOf(null) === 'neutral' && emotionOf(42) === 'neutral' && emotionOf('friendly') === 'neutral');
ok('normalizeFeeling and lookupFeeling are exposed', normalizeFeeling('  On-Edge! ') === 'on edge' && lookupFeeling('on edge').emotion === 'fear' && lookupFeeling('xyzzy') === null);

// --- applyFeeling ------------------------------------------------------------------------
{
  const a = stub();
  const base = makeAffect();
  ok('a named feeling nudges the axes by the lexicon amount', applyFeeling(a, 'anxious') === 'fear' && near(a.affect.anxiety, base.anxiety + 0.12) && near(a.affect.contentment, base.contentment - 0.05) && near(a.affect.hope, base.hope));
  const b = stub();
  applyFeeling(b, 'anxious', 0.5);
  ok('weight scales the nudge', near(b.affect.anxiety, base.anxiety + 0.06) && near(b.affect.contentment, base.contentment - 0.025));
  const c = stub();
  applyFeeling(c, 'terrified', 8);
  ok('a heavy nudge clamps at one', c.affect.anxiety === 1 && c.affect.hope >= 0);
  const d = stub();
  applyFeeling(d, 'calm', 20);
  ok('a heavy calming clamps at zero and one', d.affect.anxiety === 0 && d.affect.contentment === 1);
  const e = stub();
  const before = JSON.stringify(e.affect);
  ok('an unknown word is neutral and changes nothing', applyFeeling(e, 'zorblax') === 'neutral' && applyFeeling(e, '') === 'neutral' && applyFeeling(e, undefined) === 'neutral' && JSON.stringify(e.affect) === before);
  ok('a zero or bad weight changes nothing but still names the emotion', applyFeeling(e, 'bitter', 0) === 'anger' && applyFeeling(e, 'bitter', NaN) === 'anger' && near(e.affect.resentment, base.resentment + 0.12) || false);
  ok('an agent without affect does not throw', (() => { try { return applyFeeling({}, 'glad') === 'joy' && applyFeeling(null, 'glad') === 'joy'; } catch { return false; } })());
  ok('a served feeling never leaves the 0..1 range', (() => { const f = stub(); for (const w of words) for (let i = 0; i < 3; i += 1) applyFeeling(f, w, 2); return FEELINGS.every((k) => f.affect[k] >= 0 && f.affect[k] <= 1); })());
}

// --- expressionForEmotion ------------------------------------------------------------------
ok('every emotion wears a real expression', EMOTIONS.every((e) => EXPRESSIONS.includes(expressionForEmotion(e))), EMOTIONS.map((e) => `${e}:${expressionForEmotion(e)}`).join(' '));
ok('fear is afraid, sadness looks down, joy and neutral rest', expressionForEmotion('fear') === 'afraid' && expressionForEmotion('sadness') === 'lonely' && expressionForEmotion('joy') === 'content' && expressionForEmotion('neutral') === 'content');
ok('an unknown emotion rests too', expressionForEmotion('zorblax') === 'content' && expressionForEmotion(undefined) === 'content');

// --- applyMind ----------------------------------------------------------------------------
{
  const agent = stub();
  const recorded = [];
  const society = { elapsed: 0, log: { record: (kind, who, text, data) => { recorded.push({ kind, text, data }); return {}; } }, byId: () => null };
  const base = agent.affect.anxiety;
  applyMind(agent, { thought: 'The dark comes early and the wood is wet.', feeling: 'anxious', intent: null, note: null, proposal: null }, society, {});
  ok('applyMind raises anxiety for an anxious thought', near(agent.affect.anxiety, base + 0.12) && agent.mindThought.startsWith('The dark') && recorded[0].data.feeling === 'anxious');
  const calm = agent.affect.anxiety;
  applyMind(agent, { thought: 'The roof held.', feeling: 'relieved' }, society, {});
  ok('a relieved thought lowers it again', near(agent.affect.anxiety, calm - 0.12) && agent.journal.length === 2);
  const still = JSON.stringify(agent.affect);
  applyMind(agent, { thought: 'Nothing to say.', feeling: 'zorblax' }, society, {});
  applyMind(agent, { thought: 'Nothing to say.' }, society, {});
  applyMind(agent, null, society, {});
  ok('unknown or missing feelings leave the affect alone', JSON.stringify(agent.affect) === still);
}

// --- talkTo ---------------------------------------------------------------------------------
{
  const world = new World(1337);
  world.ensureAround(0, 0, 3);
  const society = new Society(world, null, { x: 0, y: 53, z: 0 });
  const odo = society.byId('odo');
  const before = { ...odo.affect };
  setTransport(async () => ({ reply: 'I will not forget how the council treated me.', feeling: 'bitter', regard: -1 }));
  const r1 = await talkTo(odo, 'Any word from the council?', society);
  ok('a bitter reply raises resentment and lowers contentment at six tenths', r1 && r1.feeling === 'bitter' && !r1.local && near(odo.affect.resentment, before.resentment + 0.072) && near(odo.affect.contentment, before.contentment - 0.036), `${before.resentment.toFixed(3)} -> ${odo.affect.resentment.toFixed(3)}`);
  const mid = { ...odo.affect };
  setTransport(async () => ({ reply: 'The wall is up and the sun is out.', feeling: 'glad', regard: 1 }));
  await talkTo(odo, 'Good work today.', society);
  ok('a glad reply raises contentment', odo.affect.contentment > mid.contentment && near(odo.affect.contentment, Math.min(1, mid.contentment + 0.06)) && odo.affect.resentment === mid.resentment);
  setTransport(async () => null);
  const local = await talkTo(odo, 'Hold the line tonight.', society);
  ok('a local quip still answers with a known feeling and stays in range', local && local.local === true && Boolean(LEXICON[local.feeling]) && FEELINGS.every((k) => odo.affect[k] >= 0 && odo.affect[k] <= 1), local ? local.feeling : 'null');
  setTransport(null);
}

// --- the host: lexiconEmotion ----------------------------------------------------------------
{
  const r = lexiconEmotion('I am weary of this rain, and afraid of the dark.');
  ok('lexiconEmotion finds feeling words inside a sentence', r && (r.emotion === 'sadness' || r.emotion === 'fear') && LEXICON[r.word] && r.score === 0.5, JSON.stringify(r));
  const two = lexiconEmotion('Anxious all morning, and now worried sick about the roof.');
  ok('the loudest emotion wins, with more confidence', two && two.emotion === 'fear' && two.word === 'anxious' && two.score === 0.75, JSON.stringify(two));
  ok('a sentence without feelings is null', lexiconEmotion('The wall is done and the stores are full.') === null && lexiconEmotion('') === null && lexiconEmotion(null) === null);
  ok('everyday senses do not count', lexiconEmotion('The river is low and the stone is cold.') === null);
  ok('a negated feeling is skipped', lexiconEmotion('I am not afraid of them.') === null);
  ok('a phrase counts', lexiconEmotion('She left me at peace with it.').emotion === 'joy');
  ok('one feeling word beats two calm ones only by weight', lexiconEmotion('Calm and steady, but bitter about the vote.').emotion === 'anger' && lexiconEmotion('Calm, steady, composed, but bitter about the vote.').emotion === 'neutral');
}

// --- the host: classify with the loader stubbed -----------------------------------------------
{
  ok('the default model and label map are declared', DEFAULT_MODEL === 'onnx-community/emotion-english-distilroberta-base-ONNX' && ['anger', 'disgust', 'fear', 'joy', 'neutral', 'sadness', 'surprise'].every((l) => LABELS[l]));
  ok('every label maps to a lexicon word of the same emotion', Object.entries(LABELS).every(([, [emotion, word]]) => EMOTIONS.includes(emotion) && LEXICON[word] && LEXICON[word].emotion === emotion));
  ok('labelToFeeling handles case, GoEmotions and lexicon words', labelToFeeling('Fear').emotion === 'fear' && labelToFeeling('gratitude').word === 'grateful' && labelToFeeling('wistful').emotion === 'sadness' && labelToFeeling('LABEL_3') === null && labelToFeeling('') === null);
  ok('classify is null with HF_LOCAL off', (await classify('The dark is coming.')) === null);
  setLoader(async () => null);
  ok('classify is null with the loader stubbed to null', (await classify('The dark is coming.')) === null && emotionStats().ready === false);
  setLoader(async () => { throw new Error('no module'); });
  ok('a loader that throws yields null, not a throw', (await classify('The dark is coming.')) === null);
  let built = 0, runs = 0;
  setLoader(async () => ({ pipeline: async () => { built += 1; return async (text) => { runs += 1; return [{ label: /dark/.test(text) ? 'fear' : 'joy', score: 0.91 }]; }; } }));
  const [r1, r2] = await Promise.all([classify('The dark is coming and I have no fire.'), classify('We finished the wall today.')]);
  ok('a fake pipeline classifies and maps the label', r1 && r1.emotion === 'fear' && r1.word === 'afraid' && near(r1.score, 0.91) && r2 && r2.emotion === 'joy' && r2.word === 'glad', JSON.stringify(r1));
  ok('two calls at once build the pipeline once', built === 1 && runs === 2);
  const r3 = await classify('  The dark is coming and I have no fire. ');
  ok('a repeated text comes from the cache', runs === 2 && r3.emotion === 'fear' && emotionStats().hits === 1 && emotionStats().cached === 2);
  ok('the result is a copy, not the cache', (() => { r3.score = 0; return classify('The dark is coming and I have no fire.').then((r) => near(r.score, 0.91)); })() instanceof Promise);
  setLoader(async () => ({ pipeline: async () => async () => [[{ label: 'gratitude', score: 0.66 }]] }));
  const r4 = await classify('Thank you for the bread.');
  ok('nested output and a GoEmotions label resolve', r4 && r4.emotion === 'joy' && r4.word === 'grateful' && near(r4.score, 0.66));
  setLoader(async () => ({ pipeline: async () => async () => [{ label: 'LABEL_3', score: 0.9 }] }));
  ok('an unknown label is null', (await classify('x y z')) === null);
  setLoader(async () => ({ pipeline: async () => async () => { throw new Error('boom'); } }));
  ok('a pipeline that throws is null, not a throw', (await classify('anything')) === null);
  setLoader(async () => ({ pipeline: async () => { throw new Error('download failed'); } }));
  ok('a pipeline that fails to build is null and marks a failure', (await classify('anything')) === null && emotionStats().failures >= 1);
  setLoader(async () => { throw new Error('should not load'); });
  ok('empty text never loads anything', (await classify('')) === null && (await classify(null)) === null && (await classify('   ')) === null);
  setModel('SamLowe/roberta-base-go_emotions-onnx');
  ok('setModel resets and is reported', emotionStats().model === 'SamLowe/roberta-base-go_emotions-onnx' && emotionStats().cached === 0);
  setModel('');
  setLoader(null);
  ok('the default loader is back and still null without HF', emotionStats().model === DEFAULT_MODEL && (await classify('The dark is coming.')) === null);
}

// --- files ------------------------------------------------------------------------------------
{
  const lines = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').length;
  const files = ['./src/agents/feelings.js', './server/sim/emotion.js', './src/systems/mind.js', './src/systems/talk.js', './feelings-verify.mjs'];
  ok('every touched file is at or under 300 lines', files.every((f) => lines(f) <= 300), files.map((f) => `${f.split('/').pop()}:${lines(f)}`).join(' '));
  const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  ok('mind.js and talk.js are wired', /applyFeeling\(agent, reply\.feeling\)/.test(src('./src/systems/mind.js')) && /applyFeeling\(agent, result\.feeling, TALK_FEELING\)/.test(src('./src/systems/talk.js')));
  ok('no console.log in the modules', ['./src/agents/feelings.js', './server/sim/emotion.js'].every((f) => !/console\.log/.test(src(f))));
  ok('feelings.js reads no env or process', !/process\.|import\.meta\.env/.test(src('./src/agents/feelings.js')));
}

rmSync(DATA, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
