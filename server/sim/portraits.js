/**
 * @file One painted likeness per inhabitant. With a Hugging Face token the
 * host paints them once, one at a time, through the Inference Providers
 * router (`hf-inference` first, then a fallback provider on the same token)
 * and keeps each file at `DATA_DIR/portraits/<id>.png` for good. Without a
 * token nothing here runs and every viewer draws the canvas face instead.
 *
 * The queue never touches the simulation tick: requests fire from a slow
 * timer, failures back off, a refused token halts everything, and no
 * inhabitant is attempted more than a few times an hour. The token lives in
 * memory only and never reaches a log line. The prompt and the request
 * shapes live in `portraitPrompt.js`.
 *
 * @module server/sim/portraits
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { ROUTES, portraitPrompt, seedFor, requestFor, imageType } from './portraitPrompt.js';

export { STYLE, NEGATIVE, ROUTES, colourWord, hairWord, skinWord, traitLooks, portraitPrompt, seedFor, requestFor, imageType } from './portraitPrompt.js';

/** Milliseconds: between polls, after a success, before a request is abandoned, and one hour. @readonly */
const MS = Object.freeze({ poll: 5000, pace: 3000, timeout: 120000, hour: 3600000 });
/** Waits after the first, second, third and later failures of one portrait. @type {ReadonlyArray<number>} */
const BACKOFF_MS = Object.freeze([30000, 120000, 600000, 1800000]);
/** Attempts allowed per inhabitant per hour, and in total before giving up. @readonly */
const ATTEMPTS = Object.freeze({ hour: 3, total: 12 });
/** Ids that may name a file. @type {RegExp} */
const ID = /^[a-z0-9_-]{1,32}$/;

export class Portraits {
  /**
   * @param {Object} options { dataDir, token, personas, routes, fetch, log }: the
   *   volume, the Hugging Face token (empty for none), the persona list, an
   *   optional route ladder, an optional fetch for tests, and a line sink.
   */
  constructor({ dataDir, token = '', personas = [], routes = ROUTES, fetch = null, log = null }) {
    this.dir = join(dataDir, 'portraits');
    this.token = typeof token === 'string' ? token.trim() : '';
    this.personas = personas.filter((p) => p && typeof p.id === 'string' && ID.test(p.id));
    this.routes = Array.isArray(routes) && routes.length ? routes : ROUTES;
    this.fetchImpl = fetch;
    this.say = typeof log === 'function' ? log : () => {};
    /** @type {Set<string>} */ this.ready = new Set();
    /** @type {Map<string, Buffer>} */ this.cache = new Map();
    /** @type {Map<string, {attempts: number[], failures: number, nextAt: number}>} */ this.queue = new Map();
    /** @type {Set<string>} */ this.failed = new Set();
    this.routeIndex = 0;
    this.halted = null;
    this.pauseUntil = 0;
    this.inFlight = false;
    this.timer = null;
    this.painted = 0;
    // A read-only volume paints nothing new; whatever is already there still serves.
    try { mkdirSync(this.dir, { recursive: true }); } catch { this.halted = 'the portraits folder cannot be created'; }
    for (const p of this.personas) {
      if (existsSync(this.file(p.id))) this.ready.add(p.id);
      else this.queue.set(p.id, { attempts: [], failures: 0, nextAt: 0 });
    }
    this.say(`Portraits: ${this.ready.size} painted, ${this.queue.size} to paint${this.token ? '' : ' (no Hugging Face token: canvas faces stand in)'}.`);
  }

  /** @param {string} id Persona id. @returns {string} Where its PNG lives. */
  file(id) { return join(this.dir, `${id}.png`); }

  /** @returns {{provider: string, model: string}} The route in use. */
  get route() { return this.routes[this.routeIndex]; }

  /** Begin painting whatever is missing, if there is a token. @returns {void} */
  start() {
    if (this.timer || !this.token || this.halted || !this.queue.size) return;
    this.timer = setInterval(() => { this.pump().catch(() => {}); }, MS.poll);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  /** Stop the timer; a request in flight still lands. @returns {void} */
  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  /**
   * A finished portrait, read once and then kept in memory.
   * @param {string} id Persona id.
   * @returns {Buffer|null} The file bytes, or null when not painted (or unknown).
   */
  get(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    if (!this.ready.has(id)) return null;
    try {
      const bytes = readFileSync(this.file(id));
      this.cache.set(id, bytes);
      return bytes;
    } catch { return null; }
  }

  /** @param {string} id Persona id. @returns {string} The content type to serve it with. */
  mime(id) { return imageType(this.get(id)) || 'image/png'; }

  /** @returns {{ready: string[], pending: string[], failed: string[], token: boolean, halted: ?string, route: string}} Where things stand. */
  status() {
    const ids = this.personas.map((p) => p.id);
    return {
      ready: ids.filter((id) => this.ready.has(id)), pending: ids.filter((id) => this.queue.has(id)), failed: ids.filter((id) => this.failed.has(id)),
      token: Boolean(this.token), halted: this.halted, route: `${this.route.provider}/${this.route.model}`,
    };
  }

  /**
   * The next inhabitant whose turn has come.
   * @param {number} now Epoch milliseconds.
   * @returns {string} Persona id, or empty when nobody is due.
   */
  nextDue(now) {
    for (const [id, entry] of this.queue) if (entry.nextAt <= now) return id;
    return '';
  }

  /**
   * Paint at most one portrait, if one is due. Called by the timer and, with
   * an injected clock, by headless checks. Never throws.
   * @param {number} [now] Epoch milliseconds.
   * @returns {Promise<boolean>} Whether an attempt was made.
   */
  async pump(now = Date.now()) {
    if (!this.token || this.inFlight || this.halted || now < this.pauseUntil) return false;
    const id = this.nextDue(now);
    if (!id) return false;
    this.inFlight = true;
    try { await this.paint(id, now); } catch { this.setback(id, 0, now); } finally { this.inFlight = false; }
    return true;
  }

  /**
   * One attempt for one inhabitant on the current route.
   * @param {string} id Persona id.
   * @param {number} now Epoch milliseconds.
   * @returns {Promise<void>} Resolves when the outcome is recorded.
   */
  async paint(id, now) {
    const persona = this.personas.find((p) => p.id === id);
    const entry = this.queue.get(id);
    if (!persona || !entry) return;
    entry.attempts.push(now);
    const route = this.route;
    const result = await this.request(route, portraitPrompt(persona), seedFor(id));
    if (!result.ok) { this.setback(id, result.status, now); return; }
    const tmp = `${this.file(id)}.tmp`;
    writeFileSync(tmp, result.bytes);
    renameSync(tmp, this.file(id));
    this.cache.set(id, result.bytes);
    this.ready.add(id);
    this.queue.delete(id);
    this.painted += 1;
    this.pauseUntil = now + MS.pace;
    this.say(`Portrait painted: ${persona.name} (${route.provider}, ${Math.round(result.bytes.length / 1024)} KB, ${this.queue.size} to go).`);
  }

  /**
   * One request to the router. Never throws; never echoes a provider message.
   * @param {{provider: string, model: string}} route Provider and model.
   * @param {string} prompt Prompt text.
   * @param {number} seed Seed.
   * @returns {Promise<{ok: true, bytes: Buffer}|{ok: false, status: number}>} Image bytes, or the status to act on (0 for a network fault).
   */
  async request(route, prompt, seed) {
    const { url, init } = requestFor(route, prompt, seed, this.token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MS.timeout);
    try {
      const doFetch = this.fetchImpl || globalThis.fetch;
      const res = await doFetch(url, { ...init, signal: controller.signal });
      if (!res.ok) return { ok: false, status: res.status };
      let bytes;
      if (String(res.headers.get('content-type') || '').includes('application/json')) {
        const data = await res.json();
        const b64 = data && Array.isArray(data.data) && data.data[0] ? data.data[0].b64_json : '';
        bytes = typeof b64 === 'string' && b64 ? Buffer.from(b64, 'base64') : null;
      } else bytes = Buffer.from(await res.arrayBuffer());
      return imageType(bytes) ? { ok: true, bytes } : { ok: false, status: 200 };
    } catch {
      return { ok: false, status: 0 };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Record a failure: a refused token halts the queue, a route that cannot
   * serve moves everyone to the next one, and anything else waits and retries
   * within the hourly budget until the total budget is spent.
   * @param {string} id Persona id.
   * @param {number} status HTTP status, or 0 for a network fault.
   * @param {number} now Epoch milliseconds.
   * @returns {void}
   */
  setback(id, status, now) {
    const entry = this.queue.get(id);
    if (!entry) return;
    if (status === 401) { this.halt('the Hugging Face token was refused (401)'); return; }
    if (status === 403 || status === 404 || status === 410) {
      this.routeIndex += 1;
      if (this.routeIndex >= this.routes.length) { this.routeIndex = 0; this.pauseUntil = now + MS.hour; }
      this.say(`Portraits: route unavailable (${status}); ${this.routeIndex ? `trying ${this.route.provider}` : 'trying again in an hour'}.`);
      return;
    }
    entry.failures += 1;
    if (entry.failures >= ATTEMPTS.total) { this.queue.delete(id); this.failed.add(id); this.say(`Portraits: giving up on ${id} after ${entry.failures} failures.`); return; }
    const recent = entry.attempts.filter((t) => t > now - MS.hour);
    let wait = BACKOFF_MS[Math.min(entry.failures - 1, BACKOFF_MS.length - 1)];
    if (recent.length >= ATTEMPTS.hour) wait = Math.max(wait, recent[0] + MS.hour - now);
    entry.nextAt = now + wait;
  }

  /**
   * Stop painting for the life of this process.
   * @param {string} reason Operator-facing reason, never containing the token.
   * @returns {void}
   */
  halt(reason) {
    this.halted = reason;
    this.stop();
    this.say(`Portraits halted: ${reason}. ${this.queue.size} left unpainted; canvas faces stand in.`);
  }
}
