/**
 * @file The model-backed routes as one function, so the HTTP server and the
 * always-on host (which calls them in-process) share every rule: validation,
 * prompt, model ladder, parse. Nothing here touches a request or a response.
 * @module server/routes/model
 */

import { CONFIG, requestText } from '../model.js';
import { validateLorePayload, buildPrompt } from '../lore-route.js';
import { validateCouncilPayload, buildCouncilPrompt, parseCouncilLines } from '../council-route.js';
import { validateMindPayload, validateTalkPayload, buildMindPrompt, buildTalkPrompt, parseMindReply, parseTalkReply } from '../mind-route.js';

/** The routes this module answers. @type {ReadonlySet<string>} */
export const MODEL_ROUTES = new Set(['/api/lore', '/api/council', '/api/hall', '/api/mind', '/api/talk']);

/** Characters of lore returned; the client discards anything at or over 600. @type {number} */
const LORE_CHARS = 599;

/**
 * Run one model route on a parsed body.
 * @param {string} url Route path.
 * @param {*} parsed Parsed JSON body (untrusted).
 * @returns {Promise<{status: number, body: Object}>} What to send.
 */
export async function runModelRoute(url, parsed) {
  if (!MODEL_ROUTES.has(url)) return { status: 404, body: { error: 'Not found.' } };
  if (!CONFIG.key) return { status: 503, body: { error: 'Model service is not configured.' } };
  if (url === '/api/mind' || url === '/api/talk') {
    const isMind = url === '/api/mind';
    const check = isMind ? validateMindPayload(parsed) : validateTalkPayload(parsed);
    if (!check.ok) return { status: 400, body: { error: check.error } };
    const raw = await requestText(isMind ? buildMindPrompt(check.value) : buildTalkPrompt(check.value), { maxTokens: 700, limit: 4000, temperature: 0.9, models: CONFIG.mindModels, noReasoning: true });
    return { status: 200, body: isMind ? parseMindReply(raw, check.value) : parseTalkReply(raw) };
  }
  if (url === '/api/council' || url === '/api/hall') {
    const check = validateCouncilPayload(parsed, url === '/api/hall' ? 24 : undefined);
    if (!check.ok) return { status: 400, body: { error: check.error } };
    // One line per speaker needs more room than a lore snippet; parse defensively.
    const raw = await requestText(buildCouncilPrompt(check.value), { maxTokens: 900, limit: 4000, temperature: 0.85, models: CONFIG.mindModels, noReasoning: true });
    return { status: 200, body: { lines: raw === null ? {} : parseCouncilLines(raw, check.value.speakers) } };
  }
  const check = validateLorePayload(parsed);
  if (!check.ok) return { status: 400, body: { error: check.error } };
  const text = await requestText(buildPrompt(check.value), { limit: LORE_CHARS });
  if (text === null) return { status: 502, body: { error: 'Lore is unavailable right now.' } };
  return { status: 200, body: { text } };
}
