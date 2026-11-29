/**
 * @file Who may touch the world. Anyone may watch. A member — someone who
 * joined with an access code the owner handed out — may talk, vote, approve,
 * summon and pardon. No email, no password: a username, a code, a token.
 *
 * Stored as two small JSON files in the data directory: `users.json` and
 * `codes.json`. Codes are single-use by default (`uses` counts down). The
 * owner mints codes with `node server/codes.mjs add N`.
 *
 * @module server/sim/users
 */

import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/** Username rules: 3–20 characters, letters, digits, underscore, hyphen. */
const NAME_RE = /^[A-Za-z0-9_-]{3,20}$/;

/**
 * Atomic JSON write.
 * @param {string} path File path. @param {*} value JSON value.
 * @returns {void}
 */
function writeJson(path, value) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 1));
  renameSync(tmp, path);
}

/**
 * Read JSON or a fallback.
 * @param {string} path File path. @param {*} fallback Used when missing or broken.
 * @returns {*} Parsed value.
 */
function readJson(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; }
}

export class Users {
  /**
   * @param {string} dataDir Directory for `users.json` and `codes.json`.
   * @param {string} [adminCode] A code that grants the owner's seat without spending a code.
   */
  constructor(dataDir, adminCode = '') {
    mkdirSync(dataDir, { recursive: true });
    this.usersPath = join(dataDir, 'users.json');
    this.codesPath = join(dataDir, 'codes.json');
    /** @type {Object<string, {name: string, member: boolean, owner: boolean, token: string, since: number}>} */
    this.users = readJson(this.usersPath, {});
    /** @type {Array<{code: string, uses: number}>} */
    this.codes = readJson(this.codesPath, []);
    this.adminCode = adminCode;
    /** Token -> username, rebuilt from the file. @type {Map<string, string>} */
    this.tokens = new Map();
    for (const u of Object.values(this.users)) if (u.token) this.tokens.set(u.token, u.name);
  }

  /** Persist both files. @returns {void} */
  save() {
    writeJson(this.usersPath, this.users);
    writeJson(this.codesPath, this.codes);
  }

  /**
   * Whether a username is acceptable and free.
   * @param {string} name Candidate.
   * @returns {{ok: boolean, error?: string}} Verdict.
   */
  check(name) {
    if (typeof name !== 'string' || !NAME_RE.test(name)) return { ok: false, error: 'Usernames are 3–20 letters, digits, _ or -.' };
    if (this.users[name.toLowerCase()]) return { ok: false, error: 'That name is taken.' };
    return { ok: true };
  }

  /**
   * Create a watcher account. Watching never needed one; this just claims a
   * name so a later code can turn it into a member.
   * @param {string} name Username.
   * @returns {{ok: boolean, error?: string, token?: string, name?: string, member?: boolean}} Result with a session token.
   */
  register(name) {
    const verdict = this.check(name);
    if (!verdict.ok) return verdict;
    const token = randomBytes(24).toString('hex');
    this.users[name.toLowerCase()] = { name, member: false, owner: false, token, since: Date.now() };
    this.tokens.set(token, name);
    this.save();
    return { ok: true, token, name, member: false };
  }

  /**
   * Redeem an access code on an account, making it a member.
   * @param {string} token Session token. @param {string} code Access code.
   * @returns {{ok: boolean, error?: string, member?: boolean, owner?: boolean}} Result.
   */
  join(token, code) {
    const name = this.tokens.get(token);
    if (!name) return { ok: false, error: 'Sign in first.' };
    const user = this.users[name.toLowerCase()];
    const clean = String(code || '').trim();
    if (this.adminCode && clean === this.adminCode) {
      user.member = true; user.owner = true; this.save();
      return { ok: true, member: true, owner: true };
    }
    const entry = this.codes.find((c) => c.code === clean && c.uses > 0);
    if (!entry) return { ok: false, error: 'That code is not valid.' };
    entry.uses -= 1;
    user.member = true;
    this.save();
    return { ok: true, member: true, owner: false };
  }

  /**
   * Resolve a session token.
   * @param {string} token Session token.
   * @returns {{name: string, member: boolean, owner: boolean}|null} The user or null.
   */
  auth(token) {
    const name = token ? this.tokens.get(token) : null;
    if (!name) return null;
    const u = this.users[name.toLowerCase()];
    return u ? { name: u.name, member: u.member, owner: u.owner } : null;
  }

  /**
   * Mint access codes.
   * @param {number} count How many. @param {number} [uses=1] Redemptions per code.
   * @returns {string[]} The new codes.
   */
  mint(count, uses = 1) {
    const made = [];
    for (let i = 0; i < count; i += 1) {
      const code = randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8).toUpperCase();
      this.codes.push({ code, uses });
      made.push(code);
    }
    this.save();
    return made;
  }

  /** @returns {{users: number, members: number, codesLeft: number}} Counts for the owner. */
  stats() {
    const all = Object.values(this.users);
    return { users: all.length, members: all.filter((u) => u.member).length, codesLeft: this.codes.reduce((n, c) => n + c.uses, 0) };
  }
}
