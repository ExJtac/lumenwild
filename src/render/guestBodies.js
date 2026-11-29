/**
 * @file Real bodies for the guests nearest the camera. The settlers' own
 * pipeline (`Body` → `buildBody`: role silhouettes, trait proportions, hats,
 * packs, tools, canvas faces, a name tag) builds each one from the guest's
 * persona, so up close a guest is a person, not a block. A budget of
 * bodies is picked every half second as the nearest guests, with
 * hysteresis so the boundary does not thrash; bodies are built a few per
 * frame, kept for a while when a guest walks out of range in case they
 * come back, and freed when the guest is gone. Guest-only props ride on
 * top: a backpack for those whose role has none, and sunglasses that pulse
 * at night. Dancing, drinking and the rest come free from `bodyDance.js`,
 * because the guest's verb is a rave verb.
 *
 * @module render/guestBodies
 */

import * as THREE from 'three';
import { Body } from '../agents/body.js';
import { GUEST_STATE, guestVerb, guestPersona } from '../agents/guests.js';

/** Most full bodies at once, seconds between picks, cells of hysteresis, builds a frame, seconds a spare body is kept. */
export const NEAR_BODIES = 48, REPICK = 0.5, HYSTERESIS = 6, BUILDS_PER_FRAME = 4, KEEP_SPARE = 20;
/** Seconds between sunglasses colour writes. @type {number} */
export const FLASH_EVERY = 0.1;
/** Cells of movement in a frame that reads as walking. @type {number} */
const STEP = 0.02;
/** Sunglasses when dark, and how a sitter drops. */
const GLASSES_DARK = 0x101014, SIT_DROP = 0.45, SIT_LEGS = -1.35;

/** Head-local sunglasses (the head is a scaled unit box; children inherit the scale). */
const GLASS_GEOMETRY = new THREE.BoxGeometry(1.06, 0.22, 0.16);
/** Torso-local backpack. */
const PACK_GEOMETRY = new THREE.BoxGeometry(0.7, 0.55, 0.45);
const _c = new THREE.Color();

/** Whether the sky reads as night. @param {number} phase Sky phase. @returns {boolean} Dark. */
const isNight = (phase) => phase < 0.25 || phase > 0.75;

/** A mood word per state, for the face. */
const MOODS = Object.freeze({ [GUEST_STATE.DANCING]: 'restless', [GUEST_STATE.BAR]: 'content', [GUEST_STATE.CHILL]: 'content', [GUEST_STATE.MINGLING]: 'content', [GUEST_STATE.ARRIVING]: 'eager', [GUEST_STATE.LEAVING]: 'tired' });

export class GuestBodies {
  /**
   * @param {THREE.Scene} scene Where bodies go.
   * @param {Object} [opts] { max?: number, personaOf?: (slot: number) => Object }.
   */
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.max = opts.max ?? NEAR_BODIES;
    this.personaOf = opts.personaOf || null;
    /** Live records by slot. @type {Map<number, Object>} */
    this.records = new Map();
    /** Hidden bodies kept by persona id, with when they were shelved. @type {Map<string, Object>} */
    this.spare = new Map();
    /** Slots waiting for a body. @type {number[]} */
    this.queue = [];
    /** Group centroids by group index. @type {Map<number, {x: number, z: number}>} */
    this.centroids = new Map();
    this.clock = 0; this.repickAt = -Infinity; this.flashAt = 0;
    this.dist = new Float32Array(0);
  }

  /** @returns {number} Bodies on screen. */
  get count() { return this.records.size; }

  /** @param {number} slot A crowd slot. @returns {boolean} Whether it has a full body. */
  has(slot) { return this.records.has(slot); }

  /**
   * One frame: pick who is near, build a few, drive them all.
   * @param {Object} crowd The crowd (typed arrays, `list()`, optional `persona(i)`).
   * @param {number} n Slots in use.
   * @param {number} dt Frame seconds.
   * @param {THREE.Camera} camera The lens.
   * @param {number} phase Sky phase.
   * @param {Array<Object>} looks The crowd's looks by slot.
   * @returns {void}
   */
  update(crowd, n, dt, camera, phase, looks, sane = null) {
    /** A slot with an impossible height is treated exactly like one that has gone. @returns {boolean} */
    this.gone = (i) => crowd.state[i] === GUEST_STATE.GONE || (sane ? !sane(crowd.y[i]) : false);
    this.clock += dt;
    if (this.clock >= this.repickAt) { this.repickAt = this.clock + REPICK; this.repick(crowd, n, camera); }
    for (let b = 0; b < BUILDS_PER_FRAME && this.queue.length; b += 1) this.build(crowd, this.queue.shift(), looks);
    const night = isNight(phase);
    const flash = this.clock >= this.flashAt;
    if (flash) this.flashAt = this.clock + FLASH_EVERY;
    for (const rec of this.records.values()) this.drive(rec, crowd, dt, camera, night, flash, looks);
    for (const [id, s] of this.spare) if (this.clock - s.since > KEEP_SPARE) { s.body.dispose(); this.spare.delete(id); }
  }

  /**
   * Choose the nearest guests, keeping the current ones unless they fell well outside.
   * @param {Object} crowd The crowd. @param {number} n Slots. @param {THREE.Camera} camera The lens.
   * @returns {void}
   */
  repick(crowd, n, camera) {
    if (this.dist.length < n) this.dist = new Float32Array(n);
    const cx = camera ? camera.position.x : 0, cz = camera ? camera.position.z : 0;
    const order = [];
    this.centroids.clear();
    const sums = new Map();
    for (let i = 0; i < n; i += 1) {
      if (this.gone(i)) { this.dist[i] = Infinity; continue; }
      this.dist[i] = Math.hypot(crowd.x[i] - cx, crowd.z[i] - cz);
      order.push(i);
      const g = crowd.group ? crowd.group[i] : 0;
      const s = sums.get(g) || { x: 0, z: 0, k: 0 }; s.x += crowd.x[i]; s.z += crowd.z[i]; s.k += 1; sums.set(g, s);
    }
    for (const [g, s] of sums) this.centroids.set(g, { x: s.x / s.k, z: s.z / s.k });
    order.sort((p, q) => this.dist[p] - this.dist[q]);
    const edge = order.length >= this.max ? this.dist[order[this.max - 1]] : Infinity;
    const keep = new Set();
    for (const slot of this.records.keys()) if (this.dist[slot] <= edge + HYSTERESIS) keep.add(slot);
    for (const slot of order) { if (keep.size >= this.max) break; keep.add(slot); }
    for (const slot of [...this.records.keys()]) if (!keep.has(slot)) this.shelve(slot);
    this.queue = [...keep].filter((slot) => !this.records.has(slot) && !this.queue.includes(slot));
  }

  /**
   * Build or revive a body for a slot.
   * @param {Object} crowd The crowd. @param {number} slot The slot. @param {Array<Object>} looks Looks by slot.
   * @returns {void}
   */
  build(crowd, slot, looks) {
    if (this.records.has(slot) || (this.gone ? this.gone(slot) : crowd.state[slot] === GUEST_STATE.GONE)) return;
    const look = (looks && looks[slot]) || {};
    const persona = this.personaOf ? this.personaOf(slot) : guestPersona(typeof look.id === 'number' ? look.id : slot);
    if (!persona) return;
    const kept = this.spare.get(persona.id);
    let body, glasses = null;
    if (kept) { this.spare.delete(persona.id); body = kept.body; glasses = kept.glasses; body.setVisible(true); }
    else {
      body = new Body(persona);
      this.scene.add(body.group);
      const pl = persona.look || look;
      if (pl.pack && !body.parts.pack) {
        const pack = new THREE.Mesh(PACK_GEOMETRY, new THREE.MeshLambertMaterial({ color: persona.palette[1] }));
        pack.position.set(0, 0.1, -0.72); pack.name = 'guestpack'; body.parts.torso.add(pack); body.guestPack = pack;
      }
      if (pl.glasses) {
        glasses = new THREE.Mesh(GLASS_GEOMETRY, new THREE.MeshBasicMaterial({ color: GLASSES_DARK }));
        glasses.position.set(0, 0.12, 0.55); glasses.name = 'guestglasses'; body.parts.head.add(glasses);
      }
    }
    const agent = {
      id: persona.id, persona, position: new THREE.Vector3(crowd.x[slot], crowd.y[slot], crowd.z[slot]), facing: crowd.facing ? crowd.facing[slot] : 0,
      state: 'acting', verb: guestVerb(crowd.state[slot], persona.look || look), plan: null, possessed: false, carrying: null, gear: null,
      traits: persona.traits, needs: { energy: 1, safety: 1, warmth: 1, belonging: 1 }, affect: {}, mood: 'content',
    };
    body.group.position.copy(agent.position);
    this.records.set(slot, { slot, id: persona.id, persona, agent, body, glasses, hash: this.hash(persona.id), lastX: crowd.x[slot], lastZ: crowd.z[slot] });
  }

  /** @param {string} id A persona id. @returns {number} A stable non-negative int. */
  hash(id) { let h = 7; for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) >>> 0; return h; }

  /**
   * Move one body for the frame.
   * @param {Object} rec The record. @param {Object} crowd The crowd. @param {number} dt Frame seconds.
   * @param {THREE.Camera} camera The lens. @param {boolean} night Dark. @param {boolean} flash Whether glasses colours are written this frame.
   * @param {Array<Object>} looks Looks by slot.
   * @returns {void}
   */
  drive(rec, crowd, dt, camera, night, flash, looks) {
    const i = rec.slot, state = crowd.state[i];
    if (state === GUEST_STATE.GONE || (this.gone && this.gone(i))) { this.free(i); return; }
    const a = rec.agent, x = crowd.x[i], y = crowd.y[i], z = crowd.z[i];
    const moved = Math.hypot(x - rec.lastX, z - rec.lastZ);
    rec.lastX = x; rec.lastZ = z;
    a.state = moved > STEP ? 'travelling' : 'acting';
    a.position.set(x, y, z);
    a.facing = crowd.facing ? crowd.facing[i] : a.facing;
    a.verb = guestVerb(state, rec.persona.look || (looks && looks[i]) || {});
    a.mood = MOODS[state] || 'content';
    rec.body.update(a, dt, camera ? camera.position : undefined);
    const body = rec.body;
    if (a.verb === 'talking' && a.state === 'acting') {
      const g = crowd.group ? crowd.group[i] : 0, c = this.centroids.get(g);
      if (c) { let turn = Math.atan2(c.x - x, c.z - z) - a.facing; turn = Math.atan2(Math.sin(turn), Math.cos(turn)); body.parts.head.rotation.y = Math.max(-0.9, Math.min(0.9, turn)); }
    } else if (a.verb === 'chilling' && a.state === 'acting') {
      body.group.position.y -= SIT_DROP;
      body.pivots.legL.rotation.x = SIT_LEGS; body.pivots.legR.rotation.x = SIT_LEGS;
    }
    if (rec.glasses && (flash || !night)) {
      const m = rec.glasses.material;
      if (night) { const g = 0.35 + 0.65 * Math.max(0, Math.sin(this.clock * 6 + rec.hash * 0.01)); m.color.copy(_c.setHex(rec.persona.palette[1]).multiplyScalar(g)); }
      else if (m.color.getHex() !== GLASSES_DARK) m.color.setHex(GLASSES_DARK);
    }
  }

  /** Hide a body and keep it a while for its guest. @param {number} slot The slot. @returns {void} */
  shelve(slot) {
    const rec = this.records.get(slot);
    if (!rec) return;
    this.records.delete(slot);
    rec.body.setVisible(false);
    this.spare.set(rec.id, { body: rec.body, glasses: rec.glasses, since: this.clock });
  }

  /** Free a gone guest's body. @param {number} slot The slot. @returns {void} */
  free(slot) {
    const rec = this.records.get(slot);
    if (!rec) return;
    this.records.delete(slot);
    rec.body.dispose();
  }

  /** Free every body. @returns {void} */
  dispose() {
    for (const rec of this.records.values()) rec.body.dispose();
    for (const s of this.spare.values()) s.body.dispose();
    this.records.clear(); this.spare.clear(); this.queue = [];
  }
}
