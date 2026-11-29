/**
 * @file Who you are to the living world. No email, no password: a username
 * claims a watcher's name, and an access code from Danks turns it into a
 * member. The token lives in `localStorage`; every call here is guarded and
 * never throws, so a missing host just leaves you a guest.
 * @module net/session
 */

/** Storage slot for the token and name. @type {string} */
const KEY = 'lumenwild.session';
/** Request timeout, ms. @type {number} */
const TIMEOUT = 12000;
/** Where a member finds a code, for every locked control. @type {string} */
export const MEMBERS_MESSAGE = 'Members only: sign in and enter an access code from the members lives or the Club Vatra community.';

export class Session {
  /**
   * @param {string} [base] Origin the API lives on; empty for same-origin.
   */
  constructor(base = '') {
    this.base = base;
    this.token = '';
    this.name = '';
    this.member = false;
    this.owner = false;
    /** Called after any change of standing. @type {Array<function(Session): void>} */
    this.listeners = [];
    this.load();
  }

  /** @returns {boolean} Whether a name has been claimed. */
  get signedIn() { return Boolean(this.token); }

  /** @returns {string} A short label of who you are. */
  get standing() {
    if (!this.token) return 'guest';
    return this.owner ? 'the Leader' : this.member ? 'member' : 'watcher';
  }

  /** Read the stored token; never throws. @returns {void} */
  load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (raw && typeof raw.token === 'string') { this.token = raw.token; this.name = String(raw.name || ''); }
    } catch { /* private mode or no storage: a guest */ }
  }

  /** Store the token; never throws. @returns {void} */
  save() {
    try {
      if (this.token) localStorage.setItem(KEY, JSON.stringify({ token: this.token, name: this.name }));
      else localStorage.removeItem(KEY);
    } catch { /* storage full or blocked */ }
  }

  /** Tell listeners the standing changed. @returns {void} */
  changed() { for (const fn of this.listeners) { try { fn(this); } catch { /* a listener fault is not ours */ } } }

  /**
   * A full URL for an API path.
   * @param {string} path Path beginning with `/api`.
   * @returns {string} URL.
   */
  url(path) { return `${this.base}${path}`; }

  /**
   * One JSON request. Never throws.
   * @param {string} method GET or POST. @param {string} path API path. @param {Object} [body] JSON body.
   * @returns {Promise<{status: number, body: Object}>} Status 0 when the network failed.
   */
  async request(method, path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT);
    try {
      const headers = { ...(body ? { 'content-type': 'application/json' } : {}), ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) };
      const res = await fetch(this.url(path), { method, headers, body: body ? JSON.stringify(body) : undefined, signal: controller.signal });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      return { status: res.status, body: data && typeof data === 'object' ? data : {} };
    } catch {
      return { status: 0, body: { error: 'The valley is out of reach right now.' } };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Ask the host who this token is; a dead token becomes a guest.
   * @returns {Promise<boolean>} Whether the token still stands.
   */
  async refresh() {
    if (!this.token) return false;
    const out = await this.request('GET', '/api/me');
    if (out.status === 401) { this.signOut(); return false; }
    if (out.status === 200) { this.name = out.body.name || this.name; this.member = Boolean(out.body.member); this.owner = Boolean(out.body.owner); this.save(); this.changed(); }
    return true;
  }

  /**
   * Claim a username.
   * @param {string} name 3–20 letters, digits, _ or -.
   * @returns {Promise<{ok: boolean, error?: string}>} Result.
   */
  async register(name) {
    const out = await this.request('POST', '/api/register', { name: String(name || '').trim() });
    if (out.status === 200 && out.body.ok) {
      this.token = out.body.token; this.name = out.body.name; this.member = false; this.owner = false;
      this.save(); this.changed();
      return { ok: true };
    }
    return { ok: false, error: out.body.error || 'Could not claim that name.' };
  }

  /**
   * Redeem an access code.
   * @param {string} code The code from Danks.
   * @returns {Promise<{ok: boolean, error?: string}>} Result.
   */
  async join(code) {
    const out = await this.request('POST', '/api/join', { code: String(code || '').trim() });
    if (out.status === 200 && out.body.ok) {
      this.member = Boolean(out.body.member); this.owner = Boolean(out.body.owner);
      this.save(); this.changed();
      return { ok: true };
    }
    return { ok: false, error: out.body.error || 'That code did not work.' };
  }

  /** Forget the token. @returns {void} */
  signOut() {
    this.token = ''; this.name = ''; this.member = false; this.owner = false;
    this.save(); this.changed();
  }
}
