/**
 * @file The living world's HTTP face: facts, the snapshot, the stream,
 * accounts, acts, portraits and the daily reports. Built once by
 * `server/index.js` when `HOST_SIM=1`; every request it answers is written
 * to the audit log with its status, timing and a hashed address.
 * @module server/routes/sim
 */

import { Host } from '../sim/host.js';
import { Users } from '../sim/users.js';
import { Acts } from '../sim/act.js';
import { Portraits } from '../sim/portraits.js';
import { installObservatory } from '../sim/observatory.js';
import { PERSONAS } from '../../src/agents/personas.js';
import { setTransport } from '../../src/systems/mind.js';
import { runModelRoute } from './model.js';
import { servePortrait, PORTRAIT_PREFIX } from './portraitRoute.js';
import { serveReports, isReportRoute } from './reportRoute.js';
import { readBody, bearer, sendJsonText, corsHeaders } from '../http.js';

export { servePortrait, PORTRAIT_PREFIX };

/** Exact routes this module answers. @type {ReadonlySet<string>} */
export const SIM_ROUTES = new Set(['/api/world', '/api/snapshot', '/api/stream', '/api/register', '/api/join', '/api/me', '/api/act', '/api/portraits']);
/** Per-address ceilings per hour for account routes. @readonly */
const ACCOUNT_LIMITS = Object.freeze({ register: 5, join: 12 });

/**
 * Whether a path belongs to this module, prefix routes included.
 * @param {string} url Path without query.
 * @returns {boolean} True when `handle` should see it.
 */
export const isSimRoute = (url) => SIM_ROUTES.has(url) || url.startsWith(PORTRAIT_PREFIX) || isReportRoute(url);

/**
 * Stand the world up and return its route handler.
 * @param {Object} config Server config.
 * @param {function(string): void} log Line sink for operator messages.
 * @returns {{host: Host, users: Users, acts: Acts, portraits: Portraits, observatory: Object, handle: Function, shutdown: Function}} The sim.
 */
export function createSim(config, log) {
  // The host is the server: talk and town-hall calls run the model in-process.
  setTransport(async (url, payload) => { const out = await runModelRoute(url, payload); return out.status === 200 ? out.body : null; });
  const host = new Host({ seed: config.worldSeed, dataDir: config.dataDir, log });
  const observatory = installObservatory(host, config, log);
  const users = new Users(config.dataDir, config.adminCode);
  const acts = new Acts(host, config.actDailyCap, { audit: observatory.audit, users });
  const portraits = new Portraits({ dataDir: config.dataDir, token: config.hfToken, personas: PERSONAS, log });
  /** Sliding windows for account routes. @type {Map<string, number[]>} */
  const windows = new Map();
  const allow = (key, max) => {
    const now = Date.now();
    const kept = (windows.get(key) || []).filter((t) => t > now - 3600_000);
    if (kept.length >= max) { windows.set(key, kept); return false; }
    kept.push(now); windows.set(key, kept); return true;
  };
  host.start();
  portraits.start();

  /**
   * Answer one request if it is ours.
   * @param {import('node:http').IncomingMessage} req Request.
   * @param {import('node:http').ServerResponse} res Response.
   * @param {string} url Path without query.
   * @param {function(number, Object): void} sendRaw JSON responder with CORS applied.
   * @param {string} origin Allowed origin to echo.
   * @returns {Promise<boolean>} True when handled.
   */
  async function handle(req, res, url, sendRaw, origin) {
    if (!isSimRoute(url)) return false;
    const started = Date.now();
    const addr = req.socket.remoteAddress || 'unknown';
    const user = users.auth(bearer(req));
    const note = (status) => observatory.audit.record('http', { method: req.method, url: url.slice(0, 80), status, ms: Date.now() - started, ip: addr, user: user ? user.name : undefined });
    const send = (status, payload) => { sendRaw(status, payload); note(status); };
    if (req.method === 'GET') {
      if (url.startsWith(PORTRAIT_PREFIX)) { servePortrait(portraits, url, res, send, origin); return true; }
      if (isReportRoute(url)) { serveReports(observatory.store, url, res, send, origin); return true; }
      if (url === '/api/portraits') { const { ready, pending } = portraits.status(); send(200, { ready, pending }); return true; }
      if (url === '/api/world') { send(200, { hosted: true, base: config.publicUrl, ...host.info() }); return true; }
      if (url === '/api/snapshot') { sendJsonText(res, host.snapshotText(), origin); note(200); return true; }
      if (url === '/api/stream') {
        if (host.hub.attach(res, host.hello(), corsHeaders(origin))) note(200);
        else send(503, { error: 'The valley is full of watchers right now. Try again in a minute.' });
        return true;
      }
      if (url === '/api/me') { if (!user) send(401, { error: 'Not signed in.' }); else send(200, user); return true; }
      send(405, { error: 'Method not allowed.' });
      return true;
    }
    if (req.method !== 'POST' || url === '/api/portraits' || url.startsWith(PORTRAIT_PREFIX) || isReportRoute(url)) { send(405, { error: 'Method not allowed.' }); return true; }
    const raw = await readBody(req, 4096);
    if (raw === null) { send(413, { error: 'Request body too large.' }); return true; }
    let body;
    try { body = JSON.parse(raw); } catch { send(400, { error: 'Body must be valid JSON.' }); return true; }
    if (!body || typeof body !== 'object') { send(400, { error: 'Body must be an object.' }); return true; }
    if (url === '/api/register') {
      if (!allow(`${addr}:register`, ACCOUNT_LIMITS.register)) { send(429, { error: 'Too many new names from here. Try later.' }); return true; }
      const out = users.register(body.name);
      observatory.audit.record('auth', { event: out.ok ? 'register' : 'fail', name: out.ok ? out.name : undefined, ip: addr, ok: out.ok });
      send(out.ok ? 200 : 400, out);
      return true;
    }
    if (url === '/api/join') {
      if (!allow(`${addr}:join`, ACCOUNT_LIMITS.join)) { send(429, { error: 'Too many code attempts. Try later.' }); return true; }
      const out = users.join(bearer(req), body.code);
      observatory.audit.record('auth', { event: out.ok ? 'join' : 'fail', name: user ? user.name : undefined, ip: addr, ok: out.ok, owner: out.owner || false });
      send(out.ok ? 200 : 400, out);
      return true;
    }
    const result = await acts.apply(user, body);
    // A Leader act changed the world; every viewer sees it on the next half second, not the next minute.
    if (result.ok && user && user.owner) host.clocks.state = 0;
    const { status, ...payload } = result;
    send(status || (result.ok ? 200 : 400), payload);
    return true;
  }

  return { host, users, acts, portraits, observatory, handle, shutdown: () => { portraits.stop(); host.stop(); } };
}
