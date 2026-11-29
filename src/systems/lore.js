/**
 * @file Optional flavour-text bridge for Lumenwild. Asks a small local service
 * to describe the region the player is standing in. Every path is best-effort:
 * the module never throws and never rejects, so the game stays fully playable
 * when the service is absent, slow, or returning nonsense.
 * @module systems/lore
 */

import { MATERIALS, MAT_COUNT, DEFAULT_SEED } from '../core/constants.js';

/** Endpoint that returns a region description. @type {string} */
const LORE_URL = '/api/lore';

/** Default abort timeout for a lore request, in milliseconds. @type {number} */
const DEFAULT_TIMEOUT_MS = 12000;

/** Hard ceiling on an accepted description, in characters. @type {number} */
const MAX_TEXT_CHARS = 600;

/** Most material names forwarded with a request. @type {number} */
const MAX_MATERIALS = 12;

/**
 * Coerce a value into a finite number, or fall back.
 * @param {*} value Candidate number.
 * @param {number} fallback Value used when `value` is unusable.
 * @returns {number} A finite number.
 */
function finiteOr(value, fallback) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Normalize the material list into plain, known material names.
 * Accepts either {@link MATERIALS} ids or already-resolved name strings, drops
 * anything unrecognised, and caps the list so the request stays small on a
 * mobile connection.
 * @param {*} materials Candidate material list.
 * @returns {string[]} Unique material names, at most {@link MAX_MATERIALS}.
 */
function normalizeMaterials(materials) {
  if (!Array.isArray(materials)) return [];
  const out = [];
  for (let i = 0; i < materials.length && out.length < MAX_MATERIALS; i += 1) {
    const entry = materials[i];
    let name = null;
    if (typeof entry === 'number' && Number.isInteger(entry) && entry >= 0 && entry < MAT_COUNT) {
      name = MATERIALS[entry].name;
    } else if (typeof entry === 'string' && entry.length > 0 && entry.length <= 32) {
      name = entry;
    }
    if (name !== null && out.indexOf(name) === -1) out.push(name);
  }
  return out;
}

/**
 * Build the exact request body the service expects, discarding anything else
 * the caller happened to pass so no unrelated game state leaves the client.
 * @param {Object} payload Caller-supplied region description request.
 * @returns {{seed: number, x: number, y: number, z: number, materials: string[], phase: number}} Request body.
 */
function buildBody(payload) {
  const src = payload && typeof payload === 'object' ? payload : {};
  const phase = finiteOr(src.phase, 0);
  return {
    seed: Math.trunc(finiteOr(src.seed, DEFAULT_SEED)),
    x: Math.round(finiteOr(src.x, 0)),
    y: Math.round(finiteOr(src.y, 0)),
    z: Math.round(finiteOr(src.z, 0)),
    materials: normalizeMaterials(src.materials),
    phase: Math.min(1, Math.max(0, phase)),
  };
}

/**
 * Run `fetch` under an abort timeout, optionally chained to a caller signal.
 * Resolves to `null` instead of rejecting on any transport failure.
 * @param {string} url Same-origin URL to request.
 * @param {Object} init Fetch init, minus `signal`.
 * @param {number} timeoutMs Abort timeout in milliseconds.
 * @param {AbortSignal|null} external Caller signal that also aborts the request.
 * @returns {Promise<Response|null>} The response, or `null` on failure.
 */
async function fetchWithTimeout(url, init, timeoutMs, external) {
  if (typeof fetch !== 'function' || typeof AbortController !== 'function') return null;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, timeoutMs);
  if (external) {
    if (external.aborted) abort();
    else external.addEventListener('abort', abort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    return null;
  } finally {
    clearTimeout(timer);
    if (external) external.removeEventListener('abort', abort);
  }
}

/**
 * Parse a response body as JSON without ever rejecting.
 * @param {Response} response A fetch response.
 * @returns {Promise<*>} The parsed value, or `null` when the body is not JSON.
 */
async function readJson(response) {
  try {
    return await response.json();
  } catch (err) {
    return null;
  }
}

/**
 * Validate and tidy the description returned by the service.
 * @param {*} data Parsed response body.
 * @returns {string|null} A clean description, or `null` when unusable.
 */
function extractText(data) {
  if (!data || typeof data !== 'object') return null;
  const raw = data.text;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 0 || text.length >= MAX_TEXT_CHARS) return null;
  return text;
}

/**
 * Ask the optional lore service to describe a region of the world.
 *
 * Posts `{ seed, x, y, z, materials, phase }` to `/api/lore` under an
 * {@link AbortController} timeout. Never throws and never rejects: offline,
 * 4xx, 5xx, timeout, malformed JSON, a missing `text` field, or a description
 * of {@link MAX_TEXT_CHARS} characters or more all resolve to `null`.
 *
 * @param {Object} payload Region context.
 * @param {number} payload.seed World seed.
 * @param {number} payload.x World X of the region centre.
 * @param {number} payload.y World Y of the region centre.
 * @param {number} payload.z World Z of the region centre.
 * @param {Array<number|string>} [payload.materials] Nearby material ids or names.
 * @param {number} [payload.phase] Day-cycle phase, 0..1.
 * @param {Object} [options] Request options.
 * @param {number} [options.timeout=12000] Abort timeout in milliseconds.
 * @param {AbortSignal} [options.signal] Caller signal that also cancels the request.
 * @returns {Promise<{text: string}|null>} The description, or `null` on any failure.
 */
export async function describeRegion(payload, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const timeout = Math.max(1, finiteOr(opts.timeout, DEFAULT_TIMEOUT_MS));
  const external = opts.signal && typeof opts.signal === 'object' ? opts.signal : null;

  let body;
  try {
    body = JSON.stringify(buildBody(payload));
  } catch (err) {
    return null;
  }

  const response = await fetchWithTimeout(
    LORE_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
      cache: 'no-store',
      credentials: 'same-origin',
    },
    timeout,
    external,
  );

  if (!response || !response.ok) return null;

  const text = extractText(await readJson(response));
  if (text === null) return null;
  return { text };
}
