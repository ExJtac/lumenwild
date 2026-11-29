/**
 * @file Zero-dependency server for Lumenwild. Keeps the OpenRouter key
 * server-side behind the model routes (`/api/lore`, `/api/council`,
 * `/api/hall`, `/api/mind`, `/api/talk`), serves the built client when asked,
 * and with `HOST_SIM=1` runs the living world (`server/routes/sim.js`).
 * Nothing here ever echoes the key, any part of it, or a raw provider error
 * back to a caller or to a log. Run with `node server/index.js`.
 * @module server/index
 */

import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parseEnvFile, loadConfig } from './config.js';
import { serveStatic } from './static.js';
import { validateLorePayload, buildPrompt } from './lore-route.js';
import { CONFIG, requestText } from './model.js';
import { sendJson, readBody } from './http.js';
import { runModelRoute, MODEL_ROUTES } from './routes/model.js';
import { isSimRoute, createSim } from './routes/sim.js';

export { parseEnvFile, loadConfig, validateLorePayload, buildPrompt, requestText };

/** Rate window in ms and hits per window, per remote address. @readonly */
const RATE = Object.freeze({ windowMs: 60_000, max: 60 });
/** Sliding-window hit log, keyed by remote address. @type {Map<string, number[]>} */
const HITS = new Map();
/** The living world, once `start()` has stood it up. @type {?{handle: Function, shutdown: Function}} */
let sim = null;

/**
 * Lore through the model ladder, kept for callers of the old name.
 * @param {string} prompt Prompt text.
 * @returns {Promise<string|null>} Text, or null when every attempt failed.
 */
export const requestLore = (prompt) => requestText(prompt);

/**
 * Record a hit and report whether the caller is within the rate limit. Prunes
 * stale windows so the map cannot grow without bound.
 * @param {string} addr Remote address key.
 * @param {number} [now] Current epoch milliseconds.
 * @returns {boolean} True when the request is allowed.
 */
export function allowRequest(addr, now = Date.now()) {
  const cutoff = now - RATE.windowMs;
  for (const [k, times] of HITS) {
    const kept = times.filter((t) => t > cutoff);
    if (kept.length === 0) HITS.delete(k);
    else HITS.set(k, kept);
  }
  const mine = HITS.get(addr) ?? [];
  if (mine.length >= RATE.max) return false;
  mine.push(now);
  HITS.set(addr, mine);
  return true;
}

/**
 * Node request handler.
 * @param {import('node:http').IncomingMessage} req Incoming request.
 * @param {import('node:http').ServerResponse} res Outgoing response.
 * @returns {Promise<void>} Resolves once the response is written.
 */
export async function handleRequest(req, res) {
  const url = (req.url || '/').split('?')[0];
  // CORS headers only restrain browsers; reject a disallowed origin server-side
  // so nothing but a listed client can spend credit through this process.
  const origin = req.headers.origin;
  const allowed = origin && CONFIG.origins.includes(origin) ? origin : CONFIG.origins[0];
  const send = (status, payload) => sendJson(res, status, payload, allowed);
  if (origin && allowed !== origin) return send(403, { error: 'Forbidden.' });
  if (req.method === 'OPTIONS') return send(204, {});
  if (req.method === 'GET' && url === '/api/health') return send(200, { ok: true, model: CONFIG.model, hosted: Boolean(sim) });
  if (isSimRoute(url)) {
    if (sim) { await sim.handle(req, res, url, send, allowed); return undefined; }
    if (url === '/api/world' && req.method === 'GET') return send(200, { hosted: false });
    return send(404, { error: 'No world is hosted here.' });
  }
  if (CONFIG.serveStatic && (req.method === 'GET' || req.method === 'HEAD') && !url.startsWith('/api/')) {
    return serveStatic(CONFIG.staticDir, url, res, req.method === 'HEAD');
  }
  if (req.method !== 'POST' || !MODEL_ROUTES.has(url)) return send(404, { error: 'Not found.' });
  // A hosted world keeps its key to itself: the minds run in-process and
  // members speak through /api/act. The open routes exist only for a client
  // playing locally against a plain minds server.
  if (sim && !CONFIG.modelRoutesPublic) return send(404, { error: 'This world speaks through /api/act. Sign in to talk to them.' });
  const addr = req.socket.remoteAddress || 'unknown';
  if (!allowRequest(addr)) return send(429, { error: 'Too many lore requests. Try again in a minute.' });
  const raw = await readBody(req);
  if (raw === null) return send(413, { error: 'Request body too large.' });
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return send(400, { error: 'Body must be valid JSON.' });
  }
  const out = await runModelRoute(url, parsed);
  return send(out.status, out.body);
}

/**
 * Start the HTTP server, and the living world when `HOST_SIM=1`.
 * @param {number} [port] Port to listen on, defaults to `AGENT_PORT`.
 * @returns {Promise<import('node:http').Server>} The listening server.
 */
export async function start(port = CONFIG.port) {
  const say = (line) => process.stdout.write(`${line}\n`);
  if (CONFIG.hostSim && !sim) {
    sim = createSim(CONFIG, say);
    const stop = () => { sim.shutdown(); process.exit(0); };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  }
  const server = createServer((req, res) => {
    handleRequest(req, res).catch(() => sendJson(res, 500, { error: 'Internal error.' }, CONFIG.origins[0]));
  });
  const host = CONFIG.bindHost;
  const mode = `${CONFIG.serveStatic ? ' (serving static client)' : ''}${sim ? ' (hosting the world)' : ''}`;
  server.listen(port, host, () => say(`Lumenwild server on ${host}:${port}${mode}`));
  return server;
}

// Listen only when run directly (`node server/index.js`), so headless checks
// can import the handlers without opening a port.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) start();
