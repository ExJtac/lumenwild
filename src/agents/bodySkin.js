/**
 * @file Canvas-generated skins for inhabitant bodies: faces, garments, name tags.
 *
 * Every texture is drawn at runtime from the persona's palette, traits and a
 * hash of its id, so each of the eighteen has a face and a coat that is theirs
 * alone without the repository shipping a single image. Textures are tiny
 * (64 px) and nearest-filtered for a crisp read on the rounded head and torso.
 * Only `fillRect`, `arc` and `fill` are used, so the headless test stub can
 * draw them too.
 *
 * @module agents/bodySkin
 */

import * as THREE from 'three';

/** Texture edge in pixels. @type {number} */
const SIZE = 64;

const faceCache = new Map();
const garmentCache = new Map();
const tagCache = new Map();

/** Facial expressions the face texture can wear. @type {ReadonlyArray<string>} */
export const EXPRESSIONS = Object.freeze(['content', 'tired', 'hungry', 'cold', 'afraid', 'lonely', 'restless']);

/** Mood label (from `needs.js` moodLabel) to expression. */
const MOOD_TO_EXPRESSION = Object.freeze({
  content: 'content',
  tired: 'tired', exhausted: 'tired', collapsing: 'tired',
  peckish: 'hungry', hungry: 'hungry', starving: 'hungry',
  thirsty: 'hungry', parched: 'hungry', dehydrated: 'hungry',
  chilly: 'cold', cold: 'cold', freezing: 'cold',
  uneasy: 'afraid', afraid: 'afraid', panicking: 'afraid',
  lonely: 'lonely', isolated: 'lonely', despairing: 'lonely',
  restless: 'restless', adrift: 'restless', hollow: 'restless',
});

/**
 * The expression a mood label should wear.
 * @param {string} mood Output of `moodLabel`.
 * @returns {string} One of {@link EXPRESSIONS}.
 */
export const expressionFor = (mood) => MOOD_TO_EXPRESSION[mood] || 'content';

/**
 * Deterministic 32-bit hash of an id, so marks and patches are stable.
 * @param {string} id Persona id.
 * @returns {number} Unsigned hash.
 */
export function hashId(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Lighten or darken a hex colour.
 * @param {number} colour Hex colour.
 * @param {number} amount -1..1, negative darkens.
 * @returns {string} CSS colour.
 */
export function shade(colour, amount) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount)));
  const r = c((colour >> 16) & 255), g = c((colour >> 8) & 255), b = c(colour & 255);
  return `rgb(${r},${g},${b})`;
}

/** @param {number} size Edge. @returns {HTMLCanvasElement} A square canvas. */
function canvas(size) {
  const el = document.createElement('canvas');
  el.width = size;
  el.height = size;
  return el;
}

/** @param {HTMLCanvasElement} el Drawn canvas. @returns {THREE.CanvasTexture} Crisp texture. */
function crisp(el) {
  const texture = new THREE.CanvasTexture(el);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  return texture;
}

/**
 * Draw the eyes for an expression.
 * @param {CanvasRenderingContext2D} ctx Context.
 * @param {string} expression Expression.
 * @param {string} iris Iris colour.
 * @param {string} skin Skin colour.
 * @returns {void}
 */
function drawEyes(ctx, expression, iris, skin) {
  const wide = expression === 'afraid';
  const h = wide ? 9 : 7;
  for (const x of [18, 38]) {
    ctx.fillStyle = '#f4f6f8';
    ctx.fillRect(x, 26, 8, h);
    ctx.fillStyle = iris;
    const px = expression === 'restless' ? x + 4 : expression === 'lonely' ? x + 1 : x + 2;
    const py = expression === 'lonely' ? 30 : 28;
    ctx.fillRect(px, py, 3, 3);
    if (expression === 'tired') { ctx.fillStyle = skin; ctx.fillRect(x, 26, 8, 4); }
  }
}

/**
 * Draw the mouth for an expression.
 * @param {CanvasRenderingContext2D} ctx Context.
 * @param {string} expression Expression.
 * @param {string} dark Mouth colour.
 * @returns {void}
 */
function drawMouth(ctx, expression, dark) {
  ctx.fillStyle = dark;
  if (expression === 'content') { ctx.fillRect(26, 44, 12, 2); ctx.fillRect(24, 42, 2, 2); ctx.fillRect(38, 42, 2, 2); }
  else if (expression === 'hungry') ctx.fillRect(28, 43, 8, 5);
  else if (expression === 'cold') { for (let x = 25; x < 39; x += 2) ctx.fillRect(x, 44, 1, 3); }
  else if (expression === 'afraid') { ctx.beginPath(); ctx.arc(32, 45, 4, 0, Math.PI * 2); ctx.fill(); }
  else if (expression === 'lonely') { ctx.fillRect(26, 43, 12, 2); ctx.fillRect(24, 45, 2, 2); ctx.fillRect(38, 45, 2, 2); }
  else if (expression === 'tired') ctx.fillRect(27, 45, 10, 1);
  else ctx.fillRect(29, 44, 6, 3);
}

/**
 * A persona's face wearing one expression. Cached per persona and expression.
 * @param {import('./personas.js').Persona} persona Whose face.
 * @param {string} expression One of {@link EXPRESSIONS}.
 * @returns {THREE.CanvasTexture} Face texture for the front of the head.
 */
export function faceTexture(persona, expression) {
  const key = `${persona.id}|${expression}`;
  if (faceCache.has(key)) return faceCache.get(key);

  const [base, accent, trim] = persona.palette;
  const t = persona.traits;
  const h = hashId(persona.id);
  const skin = shade(trim, -0.08);
  const dark = shade(base, -0.55);
  const el = canvas(SIZE);
  const ctx = el.getContext('2d');

  ctx.fillStyle = skin;
  ctx.fillRect(0, 0, SIZE, SIZE);

  // Hair line: fringe depth and parting from the hash; the elderly go grey.
  ctx.fillStyle = persona.role === 'elder' ? shade(trim, -0.35) : shade(base, -0.3);
  const fringe = 8 + (h & 7);
  ctx.fillRect(0, 0, SIZE, fringe);
  if (h & 8) ctx.fillRect(0, fringe, 10, 14);
  if (h & 16) ctx.fillRect(SIZE - 10, fringe, 10, 14);

  // Brows: conviction lowers the inner ends, volatility thickens them.
  ctx.fillStyle = dark;
  const thick = t.volatility > 0.6 ? 3 : 2;
  const slant = Math.round(t.conviction * 3);
  ctx.fillRect(17, 21 + slant, 10, thick);
  ctx.fillRect(37, 21 + slant, 10, thick);
  ctx.fillRect(25, 21, 3, thick);
  ctx.fillRect(36, 21, 3, thick);

  drawEyes(ctx, expression, shade(accent, -0.3), skin);
  drawMouth(ctx, expression, dark);

  // Marks that make them recognisable: chosen by hash bits, at most two.
  if (h & 32) { ctx.fillStyle = shade(trim, -0.3); for (const [x, y] of [[14, 36], [17, 39], [46, 37], [49, 40]]) ctx.fillRect(x, y, 2, 2); }
  if (h & 64) { ctx.fillStyle = shade(skin === dark ? trim : base, -0.45); ctx.fillRect(44, 18, 2, 2); ctx.fillRect(46, 20, 2, 2); ctx.fillRect(48, 22, 2, 2); }
  if ((h & 128) && t.warmth > 0.6) { ctx.fillStyle = 'rgba(220, 110, 100, 0.45)'; ctx.fillRect(12, 36, 8, 4); ctx.fillRect(44, 36, 8, 4); }
  if ((h & 256) && persona.pronouns !== 'she/her') { ctx.fillStyle = shade(base, -0.3); ctx.fillRect(20, 48, 24, 12); }
  if (h & 512) { ctx.fillStyle = dark; ctx.fillRect(41, 34, 2, 2); }

  const texture = crisp(el);
  faceCache.set(key, texture);
  return texture;
}

/**
 * A persona's coat, patterned by role and worn by hash. Cached per persona.
 * @param {import('./personas.js').Persona} persona Whose coat.
 * @returns {THREE.CanvasTexture} Garment texture for the torso.
 */
export function garmentTexture(persona) {
  if (garmentCache.has(persona.id)) return garmentCache.get(persona.id);

  const [base, accent, trim] = persona.palette;
  const h = hashId(persona.id);
  const el = canvas(SIZE);
  const ctx = el.getContext('2d');
  const A = shade(accent, 0), T = shade(trim, 0), D = shade(base, -0.3);

  ctx.fillStyle = shade(base, 0);
  ctx.fillRect(0, 0, SIZE, SIZE);

  const role = persona.role;
  ctx.fillStyle = A;
  if (role === 'warden') { ctx.fillStyle = D; ctx.fillRect(0, 22, SIZE, 8); ctx.fillStyle = A; ctx.fillRect(28, 8, 8, 12); }
  else if (role === 'quartermaster' || role === 'cook') { ctx.fillStyle = T; ctx.fillRect(8, 24, 48, 40); ctx.fillStyle = A; ctx.fillRect(8, 24, 48, 3); ctx.fillRect(20, 0, 4, 24); ctx.fillRect(40, 0, 4, 24); }
  else if (role === 'archivist' || role === 'elder') { ctx.fillStyle = D; ctx.fillRect(28, 0, 8, SIZE); ctx.fillRect(10, 0, 3, SIZE); ctx.fillRect(51, 0, 3, SIZE); ctx.fillStyle = A; ctx.fillRect(30, 0, 4, SIZE); }
  else if (role === 'mason' || role === 'digger') { ctx.fillStyle = D; ctx.fillRect(0, 40, SIZE, 6); ctx.fillStyle = A; ctx.fillRect(12, 48, 12, 10); ctx.fillRect(40, 48, 12, 10); }
  else if (role === 'tinker') { for (let y = 10; y < 60; y += 14) for (let x = 8; x < 56; x += 16) ctx.fillRect(x, y, 8, 8); ctx.fillStyle = D; ctx.fillRect(0, 38, SIZE, 4); }
  else if (role === 'healer') { for (let i = 0; i < 12; i += 1) ctx.fillRect(4 + i * 5, 6 + i * 4, 10, 5); }
  else if (role === 'forager' || role === 'herder') { for (let i = 0; i < 14; i += 1) ctx.fillRect((h >> i) % 56, (h >> (i + 3)) % 56, 4, 4); }
  else if (role === 'scout') { ctx.fillStyle = D; for (let i = 0; i < 18; i += 1) ctx.fillRect((h >> i) % 58, (h >> (i + 5)) % 58, 6, 5); }
  else if (role === 'cartographer') { ctx.fillStyle = T; for (let x = 0; x < SIZE; x += 12) ctx.fillRect(x, 0, 1, SIZE); for (let y = 0; y < SIZE; y += 12) ctx.fillRect(0, y, SIZE, 1); }
  else { ctx.fillRect(38, 40, 12, 12); }

  // Collar and one patch of wear, so no two coats match even within a role.
  ctx.fillStyle = T;
  ctx.fillRect(22, 0, 20, 5);
  ctx.fillStyle = shade(base, -0.18);
  ctx.fillRect(4 + (h % 40), 44 + (h % 12), 10, 8);

  // The torso capsule wraps this twice round, centred on the front, so it must repeat.
  const texture = crisp(el);
  texture.wrapS = THREE.RepeatWrapping;
  garmentCache.set(persona.id, texture);
  return texture;
}

/**
 * Name tag texture. Cached per name and accent.
 * @param {string} text Name to render.
 * @param {number} accent Accent colour as hex.
 * @returns {THREE.CanvasTexture} The tag texture.
 */
export function tagTexture(text, accent) {
  const key = `${text}|${accent}`;
  if (tagCache.has(key)) return tagCache.get(key);

  const el = document.createElement('canvas');
  el.width = 256;
  el.height = 64;
  const ctx = el.getContext('2d');
  ctx.fillStyle = 'rgba(8, 14, 22, 0.72)';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = `#${accent.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 58, 256, 6);
  ctx.font = '600 30px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2f7fb';
  ctx.fillText(text, 128, 30, 240);

  const texture = new THREE.CanvasTexture(el);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  tagCache.set(key, texture);
  return texture;
}

/**
 * Release every cached skin texture. Call only on teardown of the simulation.
 * @returns {void}
 */
export function disposeSkins() {
  for (const cache of [faceCache, garmentCache, tagCache]) {
    for (const texture of cache.values()) texture.dispose();
    cache.clear();
  }
}
