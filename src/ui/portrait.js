/**
 * @file The face of an inhabitant on a panel: the host's painted portrait
 * when it has one, the canvas face otherwise. Every `<img>` starts on the
 * network URL and, on any failure, swaps itself for a data URL drawn from
 * `faceTexture`, then looks again now and then in case the painter is still
 * at work. Nothing here throws and nothing here reads a credential.
 * @module ui/portrait
 */

import { faceTexture } from '../agents/bodySkin.js';

/** Milliseconds before a missing portrait is looked for again. @type {number} */
const RETRY_MS = 5 * 60 * 1000;
/** Looks per image for a portrait still being painted. @type {number} */
const RETRIES = 6;

/**
 * The URL of one inhabitant's portrait.
 * @param {string} id Persona id.
 * @param {string} [base] API origin; empty for same-origin.
 * @returns {string} URL.
 */
export const portraitUrl = (id, base = '') => `${base || ''}/api/portrait/${encodeURIComponent(id)}`;

/** @returns {string} The API origin the page was told to use, or empty. */
const apiBase = () => document.documentElement.dataset.apiBase || '';

/**
 * The canvas face as a data URL, for when there is no painting.
 * @param {Object} agent The inhabitant, with a `persona`.
 * @returns {string} A PNG data URL, or empty when the canvas cannot draw.
 */
export function faceUrl(agent) {
  try {
    const image = faceTexture(agent.persona, 'content').image;
    return image && typeof image.toDataURL === 'function' ? image.toDataURL('image/png') : '';
  } catch { return ''; }
}

/**
 * An `<img class="portrait">` for one inhabitant, already loading.
 * @param {Object} agent The inhabitant (`id`, `name`, `persona`).
 * @param {number} [size] Edge in CSS pixels.
 * @returns {HTMLImageElement} The image.
 */
export function portraitNode(agent, size = 96) {
  const img = document.createElement('img');
  img.className = 'portrait';
  img.width = size;
  img.height = size;
  img.alt = agent.name || '';
  img.decoding = 'async';
  img.draggable = false;
  let looks = 0;

  /** Show the canvas face and, a while later, ask for the painting again. */
  const fallBack = () => {
    const face = faceUrl(agent);
    img.classList.add('is-face');
    if (face) img.src = face; else img.removeAttribute('src');
    if (looks < RETRIES) { looks += 1; setTimeout(lookAgain, RETRY_MS); }
  };

  /** Probe the painting off-screen; swap it in only once it exists. */
  const lookAgain = () => {
    if (!img.isConnected) return;
    const url = portraitUrl(agent.id, apiBase());
    const probe = new Image();
    probe.onload = () => {
      img.classList.remove('is-face');
      img.addEventListener('error', fallBack, { once: true });
      img.src = url;
    };
    probe.onerror = () => { if (looks < RETRIES) { looks += 1; setTimeout(lookAgain, RETRY_MS); } };
    probe.src = url;
  };

  img.addEventListener('error', fallBack, { once: true });
  img.src = portraitUrl(agent.id, apiBase());
  return img;
}
