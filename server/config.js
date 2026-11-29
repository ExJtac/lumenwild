/**
 * @file Environment and runtime configuration for the Lumenwild lore server.
 * Split out of `server/index.js` purely to keep that file under the 300-line
 * ceiling; only `server/index.js` imports this module. Nothing here ever logs,
 * echoes, or returns the OpenRouter key.
 * @module server/config
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Origins allowed when `ALLOWED_ORIGINS` is unset: Vite dev and preview. @readonly */
const DEFAULT_ORIGINS = 'http://localhost:5173,http://localhost:4173';

/**
 * Parse a `.env` file. Supports `KEY=value`, `export KEY=`, `#` comments, blank
 * lines and quoted values. Unreadable files yield `{}` rather than throwing.
 * @param {string} filePath Absolute path to the `.env` file.
 * @returns {Object<string, string>} Parsed key/value pairs.
 */
export function parseEnvFile(filePath) {
  let raw = '';
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return {};
  }
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const body = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eq = body.indexOf('=');
    if (eq <= 0) continue;
    const key = body.slice(0, eq).trim();
    let value = body.slice(eq + 1).trim();
    const q = value[0];
    if (value.length >= 2 && (q === '"' || q === "'") && value.endsWith(q)) value = value.slice(1, -1);
    else if (value.includes(' #')) value = value.slice(0, value.indexOf(' #')).trim();
    if (key) out[key] = value;
  }
  return out;
}

/**
 * Build the runtime configuration from `.env` and `process.env`.
 * `process.env` wins so a shell export can override the file.
 * Deploy knobs: `ALLOWED_ORIGINS` (comma list), `BIND_HOST` (`0.0.0.0` in a
 * container), `SERVE_STATIC=1` to serve the built client, `STATIC_DIR`.
 * @returns {{ key: string, model: string, fallbacks: string[], timeout: number, retries: number, port: number, mindModels: string[], origins: string[], bindHost: string, serveStatic: boolean, staticDir: string }} Config.
 */
export function loadConfig() {
  const fromFile = parseEnvFile(join(HERE, '..', '.env'));
  const read = (name, fallback) => {
    const v = process.env[name] ?? fromFile[name];
    return v === undefined || v === '' ? fallback : String(v);
  };
  const num = (name, fallback, min, max) => {
    const n = Number(read(name, String(fallback)));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
  };
  const fallbacks = read('OPENROUTER_MODEL_FALLBACKS', '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 6);
  const list = (name, fallback) => read(name, fallback).split(',').map((s) => s.trim()).filter(Boolean);
  const origins = list('ALLOWED_ORIGINS', DEFAULT_ORIGINS);
  const flag = read('SERVE_STATIC', '0').toLowerCase();
  return {
    origins: origins.length ? origins : DEFAULT_ORIGINS.split(','),
    bindHost: read('BIND_HOST', '127.0.0.1'),
    serveStatic: flag === '1' || flag === 'true' || flag === 'yes',
    staticDir: resolve(join(HERE, '..'), read('STATIC_DIR', 'dist')),
    key: read('OPENROUTER_API_KEY', ''),
    model: read('OPENROUTER_MODEL', 'anthropic/claude-3.5-haiku'),
    fallbacks,
    // Documented in seconds (`OPENROUTER_TIMEOUT=90`); a value under 1000 is
    // taken as seconds, anything larger as milliseconds.
    timeout: (() => { const t = num('OPENROUTER_TIMEOUT', 45, 1, 120000); return t < 1000 ? t * 1000 : t; })(),
    retries: num('OPENROUTER_RETRIES', 1, 0, 4),
    // Hosts such as Railway inject PORT and route to it; locally AGENT_PORT rules.
    port: read('PORT', '') ? num('PORT', 8787, 1, 65535) : num('AGENT_PORT', 8787, 1, 65535),
    // Minds want a general chat model, cheap and fast; the ladder is the fallback.
    mindModels: read('OPENROUTER_MIND_MODEL', 'deepseek/deepseek-v4-flash-0731').split(',').map((m) => m.trim()).filter(Boolean).slice(0, 3),
    // The always-on world: HOST_SIM=1 runs it in this process; see memory/host.md.
    hostSim: ['1', 'true', 'yes'].includes(read('HOST_SIM', '0').toLowerCase()),
    // While hosting, the raw model routes (/api/mind, /api/talk, …) are closed:
    // the host calls them in-process and members act through /api/act, which
    // is signed in and capped. Anyone else could otherwise spend the key.
    modelRoutesPublic: ['1', 'true', 'yes'].includes(read('MODEL_ROUTES_PUBLIC', '0').toLowerCase()),
    dataDir: resolve(join(HERE, '..'), read('DATA_DIR', 'data')),
    adminCode: read('ADMIN_CODE', ''),
    worldSeed: num('WORLD_SEED', 1337, 1, 2 ** 31 - 1),
    publicUrl: read('PUBLIC_URL', '').replace(/\/+$/, ''),
    // The minds' budget: real seconds between turns, and a hard ceiling per
    // UTC day so the model bill has a known top whatever happens.
    mindInterval: num('MIND_INTERVAL', 20, 5, 3600),
    mindDailyCap: num('MIND_DAILY_CAP', 4000, 0, 200000),
    actDailyCap: num('ACT_DAILY_CAP', 1500, 0, 200000),
    // The daily dossier: when (UTC hour) it is written, where it is mailed
    // (Resend), and how long the audit log is kept.
    reportHour: num('REPORT_HOUR', 12, 0, 23),
    reportTo: read('REPORT_TO', ''),
    reportFrom: read('REPORT_FROM', ''),
    resendKey: read('RESEND_API_KEY', ''),
    auditDays: num('AUDIT_DAYS', 30, 1, 365),
    // Hugging Face: local models through the optional transformers.js package
    // (HF_LOCAL=0 turns them off), and the Inference API when a token is set.
    hfLocal: !['0', 'false', 'no'].includes(read('HF_LOCAL', '1').toLowerCase()),
    hfToken: read('HF_TOKEN', ''),
  };
}
