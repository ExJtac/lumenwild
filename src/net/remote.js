/**
 * @file The wire to the living world: probe it, fetch its snapshot, hold its
 * stream open, and send acts. Reconnects on its own; every failure is a null
 * or an `{ ok: false }`, never a throw.
 * @module net/remote
 */

/** Events the host sends, in the order they are handled. @type {ReadonlyArray<string>} */
const EVENTS = Object.freeze(['hello', 'tick', 'vitals', 'log', 'edits', 'state', 'council']);
/** Milliseconds before a dropped stream is reopened. @type {number} */
const RECONNECT_MS = 3000;

export class Remote {
  /**
   * @param {import('./session.js').Session} session Where the API is and who you are.
   * @param {Object} [hooks] { onEvent(name, data), onDrop(), onOpen() }.
   */
  constructor(session, hooks = {}) {
    this.session = session;
    this.hooks = hooks;
    this.source = null;
    this.dropped = false;
    this.timer = null;
    this.received = 0;
    this.info = null;
  }

  /**
   * Ask whether a world is hosted here. Never throws.
   * @returns {Promise<Object>} `/api/world` facts, or `{ hosted: false }`.
   */
  async probe() {
    const out = await this.session.request('GET', '/api/world');
    this.info = out.status === 200 && out.body.hosted ? out.body : { hosted: false };
    return this.info;
  }

  /**
   * The full save payload of the hosted world.
   * @returns {Promise<Object|null>} Payload or null.
   */
  async snapshot() {
    const out = await this.session.request('GET', '/api/snapshot');
    return out.status === 200 && out.body && out.body.v ? out.body : null;
  }

  /** Open the stream; reopen it whenever it drops. @returns {void} */
  connect() {
    if (this.source || typeof EventSource !== 'function') return;
    const source = new EventSource(this.session.url('/api/stream'));
    this.source = source;
    for (const name of EVENTS) {
      source.addEventListener(name, (e) => {
        let data = null;
        try { data = JSON.parse(e.data); } catch { data = null; }
        if (!data) return;
        this.received += 1;
        if (name === 'hello' && this.dropped) { this.dropped = false; if (this.hooks.onOpen) this.hooks.onOpen(data); }
        if (this.hooks.onEvent) this.hooks.onEvent(name, data);
      });
    }
    source.onerror = () => {
      // The browser retries a half-open stream itself; a closed one we reopen
      // after a pause, and the layer refetches the snapshot when hello returns.
      if (source.readyState !== EventSource.CLOSED) { this.dropped = true; return; }
      this.disconnect();
      this.dropped = true;
      if (this.hooks.onDrop) this.hooks.onDrop();
      this.timer = setTimeout(() => { this.timer = null; this.connect(); }, RECONNECT_MS);
    };
  }

  /** Close the stream and stop reconnecting. @returns {void} */
  disconnect() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.source) { this.source.close(); this.source = null; }
  }

  /**
   * Do something to the world. Never throws.
   * @param {string} type Act type. @param {Object} [fields] Act fields.
   * @returns {Promise<Object>} `{ ok, status, error?, … }`.
   */
  async act(type, fields = {}) {
    const out = await this.session.request('POST', '/api/act', { type, ...fields });
    return { ok: out.status === 200 && Boolean(out.body.ok), status: out.status, ...out.body };
  }
}
