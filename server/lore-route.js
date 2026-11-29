/**
 * @file Pure request handling for `POST /api/lore`: validation and prompt.
 * Split from `index.js` so the Netlify function can share it without pulling
 * in the Node http server.
 * @module server/lore-route
 */

/** Caps on an untrusted lore payload. @readonly */
export const LORE_LIMITS = Object.freeze({ materials: 24, materialChars: 32, textChars: 600 });

/**
 * Validate an untrusted `/api/lore` payload.
 * @param {unknown} body Parsed JSON body.
 * @returns {{ ok: true, value: { seed: number, x: number, y: number, z: number, materials: string[], phase: number } } | { ok: false, error: string }} Result.
 */
export function validateLorePayload(body) {
  const bad = (error) => ({ ok: false, error });
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return bad('Body must be an object.');
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  const { seed, x, y, z, materials, phase } = /** @type {Object} */ (body);
  if (!finite(seed) || !finite(x) || !finite(y) || !finite(z)) return bad('seed, x, y and z must be finite numbers.');
  if (!finite(phase) || phase < 0 || phase > 1) return bad('phase must be a number between 0 and 1.');
  if (!Array.isArray(materials) || materials.length > LORE_LIMITS.materials) {
    return bad('materials must be an array of at most 24 entries.');
  }
  const clean = [];
  for (const entry of materials) {
    if (typeof entry !== 'string' || entry.length === 0 || entry.length > LORE_LIMITS.materialChars) {
      return bad('materials entries must be short non-empty strings.');
    }
    clean.push(entry.replace(/[^\w \-']/g, '').slice(0, LORE_LIMITS.materialChars));
  }
  const t = Math.trunc;
  return { ok: true, value: { seed: t(seed), x: t(x), y: t(y), z: t(z), materials: clean, phase } };
}

/**
 * Compose the short lore prompt for one spot in the world.
 * @param {{ seed: number, x: number, y: number, z: number, materials: string[], phase: number }} p Validated payload.
 * @returns {string} Prompt text.
 */
export function buildPrompt(p) {
  const hour = Math.round(p.phase * 24) % 24;
  const nearby = p.materials.length ? p.materials.join(', ') : 'bare ground';
  return 'Write exactly two sentences of original environmental lore for one spot in an'
    + ' invented voxel world called Lumenwild. Be concrete and sensory, invent nothing'
    + ' branded, reference no existing game or franchise, and do not name the player.'
    + `\nWorld seed ${p.seed}. Location x ${p.x}, y ${p.y}, z ${p.z}.`
    + `\nMaterials nearby: ${nearby}.\nTime of day: hour ${hour} of 24.`;
}
