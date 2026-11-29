/**
 * @file The one place the server talks to OpenRouter. Used by the HTTP routes
 * and by the always-on simulation host's minds. Never logs or returns the key.
 * @module server/model
 */

import { loadConfig } from './config.js';

/** OpenRouter chat completions endpoint. @type {string} */
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

/** Loaded once; `process.env` overrides `.env`. */
export const CONFIG = loadConfig();

/**
 * What the key has been spent on since the process started, from the
 * provider's own usage counts: the audit log and the daily dossier read it.
 * @type {{calls: number, failures: number, prompt: number, completion: number, byModel: Object<string, number>}}
 */
export const USAGE = { calls: 0, failures: 0, prompt: 0, completion: 0, byModel: {} };

/**
 * Add one call's usage to the running total.
 * @param {string} model Model id. @param {Object} [usage] Provider usage block.
 * @param {boolean} ok Whether text came back.
 * @returns {void}
 */
function account(model, usage, ok) {
  USAGE.calls += 1;
  if (!ok) USAGE.failures += 1;
  if (usage && typeof usage === 'object') {
    USAGE.prompt += Number(usage.prompt_tokens) || 0;
    USAGE.completion += Number(usage.completion_tokens) || 0;
  }
  USAGE.byModel[model] = (USAGE.byModel[model] || 0) + 1;
}

/**
 * Call OpenRouter for one model, enforcing the configured timeout.
 * @param {string} model Model identifier.
 * @param {string} prompt Prompt text.
 * @param {Object} [options] { maxTokens, limit, temperature, noReasoning }.
 * @returns {Promise<{ ok: true, text: string } | { ok: false, retry: boolean }>} Result, never a provider message.
 */
export async function callModel(model, prompt, options = {}) {
  const maxTokens = options.maxTokens || 220;
  const limit = options.limit || 599;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG.timeout);
  try {
    const res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${CONFIG.key}`,
        'content-type': 'application/json',
        'http-referer': CONFIG.origins[0],
        'x-title': 'Lumenwild',
      },
      body: JSON.stringify({
        model, max_tokens: maxTokens, temperature: options.temperature ?? 0.9, messages: [{ role: 'user', content: prompt }],
        // Reasoning models spend the whole budget thinking and return no text;
        // these routes want the answer, not the working.
        ...(options.noReasoning ? { reasoning: { enabled: false } } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) { account(model, null, false); return { ok: false, retry: res.status === 429 || res.status >= 500 }; }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    const good = typeof text === 'string' && text.trim() !== '';
    account(model, data && data.usage, good);
    if (!good) return { ok: false, retry: true };
    return { ok: true, text: text.trim().slice(0, limit) };
  } catch {
    account(model, null, false);
    return { ok: false, retry: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Walk the model ladder for any prompt, retrying per `OPENROUTER_RETRIES`.
 * @param {string} prompt Prompt text.
 * @param {Object} [options] Passed through to the model call; `models` prepends a preferred list.
 * @returns {Promise<string|null>} Text, or null when every attempt failed.
 */
export async function requestText(prompt, options) {
  const preferred = options && Array.isArray(options.models) ? options.models : [];
  for (const model of [...preferred, CONFIG.model, ...CONFIG.fallbacks]) {
    for (let attempt = 0; attempt <= CONFIG.retries; attempt += 1) {
      const out = await callModel(model, prompt, options);
      if (out.ok) return out.text;
      if (!out.retry) break;
    }
  }
  return null;
}

/** Whether a key is configured, so callers can skip the network entirely. @returns {boolean} Configured. */
export const modelConfigured = () => Boolean(CONFIG.key);
