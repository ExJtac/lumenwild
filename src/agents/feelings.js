/**
 * @file The feeling a mind names, turned into a push on the body's weather.
 *
 * Minds and talk replies end with one word for how the speaker feels —
 * "anxious", "glad", "bitter", "at peace". This lexicon maps a few hundred of
 * those words onto the six affect axes of `affect.js` (each nudge a twentieth
 * to a seventh of the scale, so a word colours the hour and never rewrites the
 * person) and onto one of seven basic emotions a face can wear. Shared by the
 * browser and the host: no DOM, no env, nothing that throws.
 *
 * @module agents/feelings
 */

import { FEELINGS } from './affect.js';

/** Basic emotions: the classifier's vocabulary and the face's. @type {ReadonlyArray<string>} */
export const EMOTIONS = Object.freeze(['joy', 'sadness', 'anger', 'fear', 'surprise', 'disgust', 'neutral']);

/** Emotion to an expression in `bodySkin.js` EXPRESSIONS. Surprise borrows fear's wide eyes and round mouth; disgust the cold grimace. */
const EXPRESSION = Object.freeze({ joy: 'content', neutral: 'content', sadness: 'lonely', anger: 'restless', fear: 'afraid', surprise: 'afraid', disgust: 'cold' });

/**
 * Families of feeling words: `[emotion, nudge on the affect axes, ...words]`.
 * Words within a family share a nudge, so intensity comes from the family:
 * "uneasy" moves less than "afraid", "irritated" less than "furious". Phrases
 * are written with spaces; hyphens are folded to spaces on lookup.
 * @type {ReadonlyArray<Array>}
 */
const FAMILIES = Object.freeze([
  // fear: from a watchful unease to outright terror, and the distrust between.
  ['fear', { anxiety: 0.07, contentment: -0.03 }, 'uneasy', 'unsettled', 'wary', 'cautious', 'tense', 'apprehensive', 'nervous', 'jumpy', 'on edge', 'ill at ease', 'guarded', 'skittish'],
  ['fear', { anxiety: 0.12, contentment: -0.05 }, 'anxious', 'worried', 'fretful', 'jittery', 'troubled', 'fearful', 'dread', 'dreading', 'insecure', 'haunted'],
  ['fear', { anxiety: 0.15, hope: -0.04, excitement: 0.03 }, 'afraid', 'scared', 'frightened', 'terrified', 'panicked', 'panicking', 'alarmed', 'petrified', 'spooked', 'horrified'],
  ['fear', { anxiety: 0.06, resentment: 0.05 }, 'suspicious', 'distrustful', 'mistrustful', 'paranoid'],
  // anger: the slow sour kind, the hot kind, the small daily kind, and the kind that stands its ground.
  ['anger', { resentment: 0.12, contentment: -0.06, hope: -0.04 }, 'bitter', 'resentful', 'aggrieved', 'wronged', 'slighted', 'spiteful', 'sour', 'embittered', 'vengeful'],
  ['anger', { resentment: 0.1, excitement: 0.06, contentment: -0.06 }, 'angry', 'furious', 'enraged', 'livid', 'seething', 'incensed', 'outraged', 'irate', 'wrathful', 'fuming'],
  ['anger', { resentment: 0.06, contentment: -0.04 }, 'irritated', 'annoyed', 'irked', 'vexed', 'cross', 'grumpy', 'testy', 'impatient', 'exasperated', 'frustrated', 'fed up', 'sore', 'prickly'],
  ['anger', { resentment: 0.06, excitement: 0.06, hope: 0.03 }, 'defiant', 'indignant', 'rebellious', 'stubborn', 'obstinate'],
  // sadness: low, worn, hopeless, alone, grieving, ashamed, let down, hurt, wistful, numb.
  ['sadness', { contentment: -0.1, hope: -0.06, excitement: -0.03 }, 'sad', 'sorrowful', 'unhappy', 'downcast', 'low', 'blue', 'melancholy', 'gloomy', 'glum', 'dejected', 'heavy hearted', 'miserable', 'wretched'],
  ['sadness', { weariness: 0.12, excitement: -0.04 }, 'weary', 'tired', 'exhausted', 'spent', 'drained', 'worn', 'worn out', 'fatigued', 'sleepy', 'sluggish', 'drowsy', 'jaded', 'listless', 'collapsing'],
  ['sadness', { hope: -0.12, contentment: -0.05, anxiety: 0.03 }, 'grim', 'hopeless', 'despairing', 'defeated', 'discouraged', 'disheartened', 'bleak', 'resigned', 'forlorn', 'despondent', 'crushed'],
  ['sadness', { contentment: -0.1, anxiety: 0.04, hope: -0.04 }, 'lonely', 'isolated', 'alone', 'abandoned', 'homesick', 'forsaken', 'friendless', 'unwanted', 'neglected'],
  ['sadness', { contentment: -0.12, weariness: 0.05, hope: -0.05 }, 'grieving', 'bereaved', 'heartbroken', 'mournful', 'heartsick', 'devastated', 'grief stricken'],
  ['sadness', { contentment: -0.08, anxiety: 0.06, hope: -0.03 }, 'ashamed', 'guilty', 'remorseful', 'embarrassed', 'humiliated', 'regretful', 'sheepish', 'mortified', 'sorry', 'contrite'],
  ['sadness', { hope: -0.08, contentment: -0.05 }, 'disappointed', 'let down', 'deflated', 'crestfallen', 'dismayed'],
  ['sadness', { contentment: -0.08, resentment: 0.05 }, 'hurt', 'wounded', 'stung', 'betrayed', 'rejected'],
  ['sadness', { hope: 0.03, contentment: -0.04 }, 'wistful', 'nostalgic', 'longing', 'yearning'],
  ['sadness', { contentment: -0.06, excitement: -0.06, hope: -0.03 }, 'hollow', 'empty', 'numb', 'flat'],
  // joy: glad, at peace, hopeful, proud, grateful, tender, eager, amused, relieved, admiring.
  ['joy', { contentment: 0.1, excitement: 0.05 }, 'glad', 'happy', 'pleased', 'cheerful', 'delighted', 'merry', 'joyful', 'jolly', 'chipper', 'bright', 'sunny', 'upbeat'],
  ['joy', { contentment: 0.1, anxiety: -0.05 }, 'content', 'contented', 'satisfied', 'at peace', 'peaceful', 'serene', 'comfortable', 'cosy', 'cozy', 'snug', 'fulfilled', 'at ease', 'mellow', 'relaxed'],
  ['joy', { hope: 0.12, anxiety: -0.03 }, 'hopeful', 'optimistic', 'encouraged', 'confident', 'expectant', 'assured', 'certain of better', 'heartened', 'buoyant', 'sanguine'],
  ['joy', { contentment: 0.08, hope: 0.06, excitement: 0.05 }, 'proud', 'accomplished', 'triumphant', 'vindicated', 'capable'],
  ['joy', { contentment: 0.1, resentment: -0.06, hope: 0.04 }, 'grateful', 'thankful', 'appreciative', 'blessed', 'indebted', 'touched', 'moved'],
  ['joy', { contentment: 0.08, anxiety: -0.03, resentment: -0.04 }, 'tender', 'fond', 'loving', 'warm', 'affectionate', 'caring', 'kind', 'soft', 'gentle', 'doting', 'devoted', 'protective', 'sympathetic', 'compassionate'],
  ['joy', { excitement: 0.12, hope: 0.06 }, 'eager', 'excited', 'keen', 'enthusiastic', 'stirred', 'elated', 'thrilled', 'exhilarated', 'energised', 'energized', 'fired up', 'lively', 'inspired'],
  ['joy', { contentment: 0.06, excitement: 0.05 }, 'amused', 'playful', 'tickled', 'mischievous', 'wry', 'giddy'],
  ['joy', { anxiety: -0.12, contentment: 0.06 }, 'relieved', 'reassured', 'unburdened', 'lighter', 'safe', 'secure', 'soothed', 'comforted'],
  ['joy', { hope: 0.05, contentment: 0.04, resentment: -0.03 }, 'admiring', 'impressed', 'approving', 'won over'],
  // surprise: startled, curious, confused.
  ['surprise', { excitement: 0.1, anxiety: 0.04 }, 'surprised', 'startled', 'astonished', 'amazed', 'stunned', 'shocked', 'taken aback', 'jolted', 'dumbfounded'],
  ['surprise', { excitement: 0.08, hope: 0.04 }, 'curious', 'intrigued', 'wondering', 'fascinated', 'interested', 'inquisitive', 'awed', 'wonderstruck', 'alert', 'attentive'],
  ['surprise', { anxiety: 0.06, contentment: -0.03, excitement: 0.02 }, 'confused', 'puzzled', 'bewildered', 'baffled', 'perplexed', 'uncertain', 'unsure', 'torn', 'conflicted', 'lost', 'dazed', 'muddled', 'flustered'],
  // disgust: revulsion and contempt.
  ['disgust', { resentment: 0.08, contentment: -0.08 }, 'disgusted', 'revolted', 'repulsed', 'sickened', 'nauseated', 'appalled', 'repelled'],
  ['disgust', { resentment: 0.1, contentment: -0.04 }, 'contemptuous', 'scornful', 'disdainful', 'dismissive', 'disapproving', 'cynical', 'sneering', 'unimpressed'],
  // neutral: steady, thoughtful, restless, bored, busy, determined, fine, and the body's own complaints.
  ['neutral', { anxiety: -0.05, contentment: 0.05 }, 'steady', 'calm', 'composed', 'level', 'even', 'settled', 'collected', 'grounded', 'stable', 'unbothered', 'unhurried', 'patient', 'tranquil', 'placid', 'still', 'quiet', 'sober'],
  ['neutral', { anxiety: -0.02, hope: 0.02 }, 'thoughtful', 'pensive', 'reflective', 'contemplative', 'musing', 'watchful', 'observant', 'mindful'],
  ['neutral', { excitement: 0.06, anxiety: 0.05, contentment: -0.06 }, 'restless', 'antsy', 'fidgety', 'agitated', 'edgy', 'itching', 'adrift'],
  ['neutral', { excitement: -0.08, contentment: -0.03, weariness: 0.03 }, 'bored', 'indifferent', 'apathetic', 'uninterested', 'unmoved', 'detached', 'aloof', 'blank'],
  ['neutral', { excitement: 0.04, weariness: 0.02 }, 'busy', 'focused', 'absorbed', 'occupied', 'preoccupied', 'intent', 'engrossed', 'diligent', 'industrious'],
  ['neutral', { hope: 0.08, excitement: 0.06, weariness: -0.03 }, 'determined', 'resolute', 'driven', 'purposeful', 'motivated', 'dogged', 'resolved', 'ready', 'willing', 'steadfast'],
  ['neutral', { contentment: 0.03, anxiety: -0.02 }, 'fine', 'okay', 'alright', 'well', 'ordinary'],
  ['neutral', { contentment: -0.06, anxiety: 0.03, weariness: 0.04 }, 'hungry', 'famished', 'starving', 'peckish', 'thirsty', 'parched', 'dehydrated', 'cold', 'chilly', 'freezing', 'shivering', 'hot', 'feverish', 'achy', 'sick', 'ill', 'unwell', 'queasy', 'faint', 'dizzy'],
]);

/**
 * Build the word table from the families. The first family to claim a word keeps it.
 * @returns {Readonly<Object<string, {word: string, emotion: string, nudge: Object<string, number>}>>} Frozen entries by word.
 */
function build() {
  const out = {};
  for (const [emotion, nudge, ...words] of FAMILIES) {
    const push = Object.freeze({ ...nudge });
    for (const word of words) if (!out[word]) out[word] = Object.freeze({ word, emotion, nudge: push });
  }
  return Object.freeze(out);
}

/** Every feeling word, mapped to its emotion and its nudge on the affect axes. */
export const LEXICON = build();

/** The feeling words, in family order. @type {ReadonlyArray<string>} */
export const FEELING_WORDS = Object.freeze(Object.keys(LEXICON));

/**
 * Lexicon words with an everyday sense that is not a feeling ("the river is
 * low", "crushed stone", "still working"). A sentence scan skips them; a word
 * offered on its own as a feeling still counts.
 * @type {Set<string>}
 */
export const AMBIGUOUS = new Set([
  'well', 'still', 'even', 'low', 'blue', 'lost', 'fine', 'ready', 'cross', 'hot', 'cold', 'soft', 'bright', 'level', 'intent', 'busy', 'quiet',
  'flat', 'empty', 'blank', 'kind', 'warm', 'ill', 'faint', 'sick', 'moved', 'touched', 'stung', 'worn', 'spent', 'driven', 'lighter', 'safe',
  'secure', 'stable', 'sober', 'patient', 'alert', 'sorry', 'okay', 'alright', 'willing', 'sunny', 'snug', 'collected', 'settled', 'resolved',
  'occupied', 'absorbed', 'capable', 'grounded', 'guarded', 'crushed', 'drained', 'sour', 'hollow', 'itching', 'ordinary', 'dread',
]);

/** Inflections tried after the word itself, so adverbs and nouns fold back to the adjective. */
const STEMS = Object.freeze([[/ily$/, 'y'], [/ly$/, ''], [/iness$/, 'y'], [/ness$/, '']]);

const clamp = (n) => Math.max(0, Math.min(1, n));

/**
 * Lower-case a feeling word or phrase, fold hyphens to spaces and drop
 * everything but letters and spaces.
 * @param {*} word Anything a model or a person might hand over.
 * @returns {string} Clean text, possibly empty.
 */
export function normalizeFeeling(word) {
  if (typeof word !== 'string') return '';
  return word.toLowerCase().replace(/-/g, ' ').replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The entry one clean token names, allowing "anxiously", "weariness", "steadily".
 * @param {string} token One lower-case word.
 * @returns {?{word: string, emotion: string, nudge: Object<string, number>}} Entry or null.
 */
export function tokenFeeling(token) {
  if (LEXICON[token]) return LEXICON[token];
  for (const [suffix, tail] of STEMS) {
    if (suffix.test(token)) { const hit = LEXICON[token.replace(suffix, tail)]; if (hit) return hit; }
  }
  return null;
}

/**
 * Find the entry a feeling names: the whole phrase first ("at peace"), then
 * the last feeling word in it, since the modifier comes before the head
 * ("quietly hopeful" is hopeful, "wary but hopeful" is hopeful). A word with
 * an everyday sense ("still", "cold") only counts when no plainer feeling is there.
 * @param {*} word A feeling word or short phrase.
 * @returns {?{word: string, emotion: string, nudge: Object<string, number>}} Entry, or null when unknown.
 */
export function lookupFeeling(word) {
  const s = normalizeFeeling(word);
  if (!s) return null;
  if (LEXICON[s]) return LEXICON[s];
  const tokens = s.split(' ');
  let loose = null;
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const hit = tokenFeeling(tokens[i]);
    if (!hit) continue;
    if (!AMBIGUOUS.has(hit.word)) return hit;
    if (!loose) loose = hit;
  }
  return loose;
}

/**
 * The basic emotion behind a feeling word.
 * @param {*} word A feeling word or short phrase.
 * @returns {string} One of {@link EMOTIONS}; "neutral" for anything unknown.
 */
export function emotionOf(word) {
  const entry = lookupFeeling(word);
  return entry ? entry.emotion : 'neutral';
}

/**
 * Let a named feeling move an inhabitant. Each axis of `agent.affect` takes
 * the word's nudge scaled by `weight` and is clamped to 0..1; an unknown word,
 * a missing affect or a zero weight changes nothing.
 * @param {Object} agent The inhabitant, with `affect` from `affect.js`.
 * @param {*} word The feeling they named.
 * @param {number} [weight=1] How much of the nudge to apply; a talk reply uses less than a mind turn.
 * @returns {string} The emotion behind the word, "neutral" when unknown.
 */
export function applyFeeling(agent, word, weight = 1) {
  const entry = lookupFeeling(word);
  if (!entry) return 'neutral';
  const a = agent && agent.affect;
  const w = Number.isFinite(weight) ? weight : 1;
  if (a && typeof a === 'object' && w !== 0) {
    for (const key of FEELINGS) {
      const n = entry.nudge[key];
      if (n) a[key] = clamp((Number.isFinite(a[key]) ? a[key] : 0) + n * w);
    }
  }
  return entry.emotion;
}

/**
 * The face an emotion wears.
 * @param {string} emotion One of {@link EMOTIONS}.
 * @returns {string} One of `bodySkin.js` EXPRESSIONS; "content" for anything unknown.
 */
export function expressionForEmotion(emotion) {
  return EXPRESSION[emotion] || 'content';
}
