/**
 * @file Diagnostic: one raw model call. Never prints the key.
 * Usage: `node server/probe.mjs [model] [payload.json]` — with a payload file
 * the mind prompt is built from it; otherwise a tiny JSON-echo prompt is sent.
 * @module server/probe
 */

import { readFileSync } from 'node:fs';
import { loadConfig } from './config.js';
import { validateMindPayload, buildMindPrompt } from './mind-route.js';

const CONFIG = loadConfig();
const model = process.argv[2] || CONFIG.mindModels[0];
let prompt = 'Reply with ONLY this JSON: {"thought":"I am here.","intent":"forage","note":null,"proposal":null,"feeling":"steady"}';
if (process.argv[3]) {
  const check = validateMindPayload(JSON.parse(readFileSync(process.argv[3], 'utf8')));
  if (!check.ok) { process.stdout.write(`payload invalid: ${check.error}\n`); process.exit(1); }
  prompt = buildMindPrompt(check.value);
}

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), CONFIG.timeout);
const started = performance.now();
try {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${CONFIG.key}`, 'content-type': 'application/json', 'x-title': 'Lumenwild' },
    body: JSON.stringify({ model, max_tokens: 420, temperature: 0.9, messages: [{ role: 'user', content: prompt }] }),
    signal: controller.signal,
  });
  const text = await res.text();
  const ms = Math.round(performance.now() - started);
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  const choice = data?.choices?.[0];
  process.stdout.write(`status ${res.status} model ${model} in ${ms}ms prompt ${prompt.length} chars\n`);
  if (choice) {
    const m = choice.message || {};
    process.stdout.write(`finish ${choice.finish_reason} content ${String(m.content || '').length} chars reasoning ${String(m.reasoning || m.reasoning_content || '').length} chars usage ${JSON.stringify(data.usage || {})}\n`);
    process.stdout.write(`content: ${String(m.content || '').slice(0, 600)}\n`);
  } else {
    process.stdout.write(`body: ${text.split(CONFIG.key).join('[key]').slice(0, 500)}\n`);
  }
} catch (err) {
  process.stdout.write(`failed: ${String(err && err.name)}\n`);
} finally {
  clearTimeout(timer);
}
