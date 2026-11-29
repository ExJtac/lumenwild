/**
 * @file The words and the wire shape behind a portrait: the shared style,
 * the palette turned into hair, skin and garment words, the traits turned
 * into a look, the deterministic prompt and seed, and the request for each
 * provider on the Hugging Face router. Pure functions, no I/O; `portraits.js`
 * owns the queue and the files.
 * @module server/sim/portraitPrompt
 */

/** The one style every portrait shares. @type {string} */
export const STYLE = 'painted woodcut portrait, warm lantern light, dark moss-green background, head and shoulders, no text';
/** What the painter is told to leave out. @type {string} */
export const NEGATIVE = 'text, letters, caption, watermark, signature, frame, border, blurry, deformed, extra heads, photograph';
/** Providers on the Hugging Face router, tried in order with the same token. @type {ReadonlyArray<{provider: string, model: string}>} */
export const ROUTES = Object.freeze([
  { provider: 'hf-inference', model: 'stabilityai/stable-diffusion-3-medium-diffusers' },
  { provider: 'nscale', model: 'black-forest-labs/FLUX.1-schnell' },
]);
/** Root of the Inference Providers router. @type {string} */
const ROUTER = 'https://router.huggingface.co';
/** Portrait edge in pixels. @type {number} */
const SIZE = 512;
/** Hue names around the wheel, each with its upper bound in degrees. @type {ReadonlyArray<[number, string]>} */
const HUES = Object.freeze([[15, 'red'], [35, 'rust'], [50, 'amber'], [68, 'ochre'], [100, 'olive'], [160, 'green'], [200, 'teal'], [250, 'blue'], [290, 'violet'], [330, 'plum'], [360, 'red']]);
/** Trait, threshold, the look it gives the face, and whether the rule reads below the threshold. @type {ReadonlyArray<[string, number, string, boolean?]>} */
const LOOKS = Object.freeze([
  ['grit', 0.75, 'a hard steady gaze'], ['warmth', 0.7, 'kind open eyes'], ['warmth', 0.25, 'a guarded expression', true],
  ['curiosity', 0.85, 'bright searching eyes'], ['volatility', 0.7, 'a restless brow'], ['guile', 0.8, 'a knowing half-smile'],
  ['diligence', 0.9, 'a weathered working face'], ['conviction', 0.9, 'a set jaw'], ['deference', 0.9, 'an obliging smile'],
]);

/**
 * Hue, saturation, lightness and chroma of a hex colour. Chroma, not HSL
 * saturation, decides what counts as grey: saturation inflates near white
 * and black, where every coat and skin tone lives.
 * @param {number} hex Colour.
 * @returns {{h: number, s: number, l: number, c: number}} Hue 0..360, the rest 0..1.
 */
function hsl(hex) {
  const r = ((hex >> 16) & 255) / 255, g = ((hex >> 8) & 255) / 255, b = (hex & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, c = max - min;
  const s = c === 0 ? 0 : c / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (c > 0) {
    h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s, l, c };
}

/**
 * A painter's word for a garment colour, e.g. "dark slate" or "deep red".
 * @param {number} hex Colour.
 * @returns {string} One or two words.
 */
export function colourWord(hex) {
  const { h, s, l, c } = hsl(hex);
  if (c < 0.1) return l < 0.2 ? 'black' : l < 0.45 ? 'charcoal' : l < 0.72 ? 'grey' : 'chalk-white';
  if (s < 0.3 && h >= 190 && h <= 260) return l < 0.45 ? 'dark slate' : 'slate';
  const tone = l < 0.22 ? 'near-black' : l < 0.38 ? 'dark' : l < 0.55 ? 'deep' : l < 0.75 ? 'warm' : 'pale';
  return `${tone} ${HUES.find(([top]) => h < top)[1]}`;
}

/**
 * A natural hair colour read from the body colour, as the canvas face does.
 * @param {number} hex Body colour (`palette[0]`).
 * @param {string} role Elders go grey whatever the palette says.
 * @returns {string} Hair colour words.
 */
export function hairWord(hex, role) {
  if (role === 'elder') return 'grey';
  const { h, l, c } = hsl(hex);
  if (l < 0.22) return 'black';
  if (c < 0.1) return l < 0.45 ? 'dark grey' : l < 0.7 ? 'iron grey' : 'silver';
  if (h < 12 || h >= 330) return l < 0.4 ? 'dark red' : 'red';
  if (h < 45) return l < 0.4 ? 'dark auburn' : 'copper';
  if (h < 70) return l < 0.4 ? 'dark blond' : 'straw blond';
  if (h < 200) return l < 0.45 ? 'dark brown' : 'ash brown';
  return l < 0.4 ? 'blue-black' : 'slate grey';
}

/**
 * Skin words from the trim colour, which the canvas face uses as skin.
 * @param {number} hex Trim colour (`palette[2]`).
 * @returns {string} Skin words.
 */
export function skinWord(hex) {
  const { l } = hsl(hex);
  return l >= 0.92 ? 'pale' : l >= 0.8 ? 'fair' : l >= 0.7 ? 'tan' : l >= 0.58 ? 'olive brown' : 'deep brown';
}

/**
 * The two strongest trait-driven looks, or a calm face.
 * @param {Object<string, number>} traits Trait scores 0..1.
 * @returns {string} A short phrase.
 */
export function traitLooks(traits) {
  const t = traits || {};
  const picks = LOOKS.map(([key, min, words, below]) => ({ words, over: below ? min - (t[key] ?? 1) : (t[key] ?? 0) - min }))
    .filter((x) => x.over >= 0).sort((a, b) => b.over - a.over).slice(0, 2).map((x) => x.words);
  return picks.length ? picks.join(' and ') : 'a calm face';
}

/**
 * The prompt for one inhabitant: the shared style, then who they are and
 * what the canvas face already says about them. Deterministic.
 * @param {import('../../src/agents/personas.js').Persona} persona Whose portrait.
 * @returns {string} Prompt text.
 */
export function portraitPrompt(persona) {
  const [base, accent, trim] = persona.palette;
  const noun = persona.pronouns === 'she/her' ? 'woman' : persona.pronouns === 'he/him' ? 'man' : 'person';
  const subject = persona.role === 'elder' ? `an old ${noun}` : `a ${noun}`;
  const role = `${/^[aeiou]/.test(persona.role) ? 'an' : 'a'} ${persona.role}`;
  return `${STYLE}. ${persona.name}, ${persona.epithet}, ${role} of a forest settlement: ${subject} with ${hairWord(base, persona.role)} hair and ${skinWord(trim)} skin, ${traitLooks(persona.traits)}, wearing a ${colourWord(base)} coat with ${colourWord(accent)} trim. ${persona.bio}`;
}

/**
 * A stable seed for an id, so a repaint after a lost volume looks the same.
 * @param {string} id Persona id.
 * @returns {number} Positive 31-bit integer.
 */
export function seedFor(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % 2147483647;
}

/**
 * Fetch arguments for one route. The token goes in the header and nowhere
 * else. `hf-inference` takes `{ inputs, parameters }` and answers with raw
 * image bytes; every other provider takes the OpenAI images shape and
 * answers with `{ data: [{ b64_json }] }`.
 * @param {{provider: string, model: string}} route Provider and model.
 * @param {string} prompt Prompt text.
 * @param {number} seed Deterministic seed.
 * @param {string} token Bearer token.
 * @returns {{url: string, init: Object}} URL and init for `fetch`.
 */
export function requestFor(route, prompt, seed, token) {
  const direct = route.provider === 'hf-inference';
  const url = direct ? `${ROUTER}/hf-inference/models/${route.model}` : `${ROUTER}/${route.provider}/v1/images/generations`;
  const body = direct
    ? { inputs: prompt, parameters: { width: SIZE, height: SIZE, negative_prompt: NEGATIVE, seed } }
    : { model: route.model, prompt, response_format: 'b64_json', size: `${SIZE}x${SIZE}` };
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: direct ? 'image/png' : 'application/json' };
  return { url, init: { method: 'POST', headers, body: JSON.stringify(body) } };
}

/**
 * The image type of a byte buffer by its signature.
 * @param {Buffer} bytes Body.
 * @returns {string} `image/png`, `image/jpeg`, or empty when it is neither.
 */
export function imageType(bytes) {
  if (!bytes || bytes.length < 64) return '';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return '';
}
