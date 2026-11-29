/**
 * @file The live feed: every viewer holds one Server-Sent Events response and
 * the hub writes the same bytes to all of them. Encoders here turn the host's
 * people into the compact rows `src/net/apply.js` reads back.
 * @module server/sim/stream
 */

/** Real seconds between heartbeats, so proxies keep the connection open. @type {number} */
const HEARTBEAT = 15;
/** Most viewers held at once; the rest get a 503 and retry. @type {number} */
export const MAX_VIEWERS = 400;

/**
 * One SSE frame.
 * @param {string} event Event name. @param {*} data JSON-serialisable payload.
 * @returns {string} Wire text.
 */
export function frame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * The per-tick row for one inhabitant: position, facing, state, working, asleep.
 * @param {Object} a The agent.
 * @returns {Array} [id, x, y, z, facing, state, working, sleeping].
 */
export function tickRow(a) {
  const p = a.position;
  return [a.id, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +a.facing.toFixed(2), a.state, a.plan && a.plan.working ? 1 : 0, a.plan && a.plan.sleep ? 1 : 0];
}

/**
 * The slower row: what they are doing and feeling, for panels and bubbles.
 * @param {Object} a The agent.
 * @returns {Object} Vitals.
 */
export function vitalsRow(a) {
  return {
    id: a.id, verb: a.verb, think: a.think, mind: a.mindThought || '', carrying: a.carrying,
    needs: { ...a.needs }, affect: { ...a.affect }, health: a.health, possessed: Boolean(a.possessed),
  };
}

export class Hub {
  constructor() {
    /** @type {Set<import('node:http').ServerResponse>} */
    this.clients = new Set();
    this.heartbeat = HEARTBEAT;
    this.sent = 0;
  }

  /** @returns {number} Viewers connected right now. */
  get size() { return this.clients.size; }

  /**
   * Attach a response as a viewer. Writes the headers and the hello frame.
   * @param {import('node:http').ServerResponse} res The response to hold open.
   * @param {Object} hello Payload for the `hello` event.
   * @param {Object} [headers] Extra headers (CORS).
   * @returns {boolean} False when the hub is full.
   */
  attach(res, hello, headers = {}) {
    if (this.clients.size >= MAX_VIEWERS) return false;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      ...headers,
    });
    res.write(`retry: 3000\n${frame('hello', hello)}`);
    this.clients.add(res);
    const drop = () => this.clients.delete(res);
    res.on('close', drop);
    res.on('error', drop);
    return true;
  }

  /**
   * Send one event to everyone.
   * @param {string} event Event name. @param {*} data Payload.
   * @returns {void}
   */
  broadcast(event, data) {
    if (!this.clients.size) return;
    const text = frame(event, data);
    for (const res of this.clients) {
      try { res.write(text); } catch { this.clients.delete(res); }
    }
    this.sent += 1;
  }

  /**
   * Keep proxies from closing idle streams.
   * @param {number} dt Real seconds since the last call.
   * @returns {void}
   */
  pulse(dt) {
    this.heartbeat -= dt;
    if (this.heartbeat > 0) return;
    this.heartbeat = HEARTBEAT;
    for (const res of this.clients) {
      try { res.write(': hb\n\n'); } catch { this.clients.delete(res); }
    }
  }

  /** Close every stream, e.g. on shutdown. @returns {void} */
  closeAll() {
    for (const res of this.clients) { try { res.end(); } catch { /* already gone */ } }
    this.clients.clear();
  }
}
