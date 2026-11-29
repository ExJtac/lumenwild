/**
 * @file The guest crowd, drawn. The guests nearest the camera get real
 * bodies from the settlers' pipeline (`guestBodies.js`); everyone beyond
 * is an impostor with a silhouette — torso, head, legs, hair, a hat by
 * role, a pack, sunglasses — coloured from the same persona so nobody
 * changes clothes at the boundary. Reads the crowd's typed arrays each
 * frame: walking swings legs from how far they moved, talking sways with a
 * head that turns toward the circle, dancing bobs on the beat, chilling
 * sits low and still; sunglasses flash at night and go dark by day. With
 * nobody here everything hides and the update costs nothing.
 *
 * @module render/guests
 */

import * as THREE from 'three';
import { GUEST_STATE, GUEST_COUNT, guestPersona } from '../agents/guests.js';
import { SEA_LEVEL } from '../core/constants.js';
import { DEFAULT_BPM } from '../agents/rave.js';
import { makeGuestParts, coloursOf, hatKindOf, hairOf, hatY, tint, TORSO, HEAD, LEG, PACK, GLASSES, HAIR_SHAPE, GLASSES_DARK } from './guestShapes.js';
import { GuestBodies } from './guestBodies.js';

/** Real seconds between sunglasses colour writes, and between look refreshes. */
export const FLASH_EVERY = 0.1, LOOKS_EVERY = 2;
/** Cells of bob on the beat while dancing, of sway while talking, and how low a sitter drops. */
const BOB = 0.12, SWAY = 0.03, SIT = 0.42;
/** Cells above or below the settlement's own ground a guest may be and still be drawn. @type {number} */
export const HEIGHT_BAND = 24;
/** Radians of leg swing per cell walked. @type {number} */
const STRIDE = 4.2;

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _e = new THREE.Euler();
const _c = new THREE.Color();

/** Whether the sky reads as night. @param {number} phase Sky phase. @returns {boolean} Dark. */
export const isNight = (phase) => phase < 0.25 || phase > 0.75;

/**
 * Stand the crowd renderer up.
 * @param {Object} deps { scene, world, society, crowd: () => GuestCrowd|null, near?: number }.
 * @returns {{update: Function, dispose: Function, drawn: number, parts: Object, bodies: GuestBodies}} Handle.
 */
export function installGuests({ scene, crowd, near, society = null }) {
  /** The settlement's ground, the height a guest is judged against. @returns {number} */
  const floorY = () => (society && society.settlement ? society.settlement.hearth.y : SEA_LEVEL + 1);
  /** Whether a guest's height is believable enough to draw. @returns {boolean} */
  const sane = (y) => Number.isFinite(y) && y >= SEA_LEVEL && Math.abs(y - floorY()) <= HEIGHT_BAND;
  let parts = makeGuestParts(GUEST_COUNT);
  for (const m of parts.all) scene.add(m);
  let drawn = 0, skipped = 0, clock = 0, flashAt = 0, looksAt = -Infinity, looks = [], personas = [], lastNight = null, source = null;
  let prevX = new Float32Array(GUEST_COUNT), prevZ = new Float32Array(GUEST_COUNT), stride = new Float32Array(GUEST_COUNT);
  const personaOf = (i) => {
    if (personas[i]) return personas[i];
    let p = null;
    try { p = source && typeof source.persona === 'function' ? source.persona(i) : null; } catch { p = null; }
    if (!p) { const look = looks[i]; p = guestPersona(look && typeof look.id === 'number' ? look.id : i); }
    personas[i] = p;
    return p;
  };
  const bodies = new GuestBodies(scene, { max: near, personaOf });

  /** Grow the parts when the crowd is bigger than planned. @param {number} n Slots. @returns {void} */
  const fit = (n) => {
    if (n <= parts.torso.instanceMatrix.count) return;
    for (const m of parts.all) scene.remove(m);
    disposeParts();
    parts = makeGuestParts(n);
    for (const m of parts.all) scene.add(m);
    const px = new Float32Array(n), pz = new Float32Array(n), st = new Float32Array(n);
    px.set(prevX); pz.set(prevZ); st.set(stride);
    prevX = px; prevZ = pz; stride = st;
  };
  /** Free geometry and materials. @returns {void} */
  const disposeParts = () => { for (const g of parts.geometries) g.dispose(); for (const mt of parts.materials) mt.dispose(); for (const m of parts.all) m.dispose(); };

  /** The look for a slot, from the crowd's list or the persona. @param {number} i Slot. @returns {Object} Look. */
  const lookOf = (i) => {
    const l = looks[i];
    if (l && typeof l === 'object') return l;
    const p = personaOf(i);
    return p && p.look ? { ...p.look, id: i, group: Math.floor(i / 4) } : { style: i % 8, group: Math.floor(i / 4), pack: i % 5 < 3, glasses: i % 10 < 7 };
  };

  /**
   * Place one part instance.
   * @param {THREE.InstancedMesh} mesh The part. @param {number} k Instance index.
   * @param {number} x World X. @param {number} y World Y. @param {number} z World Z. @param {number} yaw Facing. @param {number} [pitch] Lean.
   * @returns {void}
   */
  const place = (mesh, k, x, y, z, yaw, pitch = 0) => {
    _e.set(pitch, yaw, 0, 'YXZ'); _q.setFromEuler(_e); _p.set(x, y, z);
    _m.compose(_p, _q, _s); mesh.setMatrixAt(k, _m);
  };

  /**
   * One frame.
   * @param {number} dt Frame seconds. @param {number} phase Sky phase. @param {THREE.Camera} [camera] The lens, for who is near. @param {number} [beat] 0..1 pulse.
   * @returns {void}
   */
  function update(dt, phase, camera, beat) {
    clock += dt;
    const c = crowd ? crowd() : null;
    const n = c && c.x && c.state ? Math.min(c.x.length, c.present || 0) : 0;
    if (!n) { if (drawn) { for (const m of parts.all) { m.visible = false; m.count = 0; } drawn = 0; } return; }
    fit(c.x.length);
    if (c !== source) { source = c; personas = []; }
    if (clock - looksAt >= LOOKS_EVERY) { looksAt = clock; try { looks = typeof c.list === 'function' ? c.list() || [] : []; } catch { looks = []; } }
    bodies.update(c, n, dt, camera, phase, looks, sane);
    const pulse = typeof beat === 'number' ? beat : 1 - ((clock % (60 / DEFAULT_BPM)) / (60 / DEFAULT_BPM));
    const night = isNight(phase);
    const flash = night && clock >= flashAt;
    if (flash) flashAt = clock + FLASH_EVERY;
    const darken = !night && lastNight !== false;
    lastNight = night;

    let k = 0, kp = 0, kg = 0;
    skipped = 0;
    const kh = { brim: 0, cap: 0, hood: 0 };
    for (let i = 0; i < n; i += 1) {
      const state = c.state[i];
      if (state === GUEST_STATE.GONE) continue;
      const x = c.x[i], y = c.y[i], z = c.z[i], yaw = c.facing ? c.facing[i] : 0;
      // Never draw somebody under the map, whatever the wire says.
      if (!sane(y)) { skipped += 1; continue; }
      const moved = Math.hypot(x - prevX[i], z - prevZ[i]);
      prevX[i] = x; prevZ[i] = z;
      stride[i] += moved * STRIDE;
      if (bodies.has(i)) continue;
      const look = lookOf(i), persona = personaOf(i);
      const dancing = state === GUEST_STATE.DANCING, talking = state === GUEST_STATE.MINGLING || state === GUEST_STATE.BAR, sitting = state === GUEST_STATE.CHILL;
      const swing = moved > 0.001 ? Math.sin(stride[i]) * 0.6 : 0;
      const lift = dancing ? pulse * BOB : sitting ? -SIT : 0;
      const sway = talking ? Math.sin(clock * 1.3 + i) * SWAY : 0;
      const headYaw = yaw + (talking ? Math.sin(clock * 0.5 + i * 0.7) * 0.4 : 0);
      const fx = Math.sin(yaw), fz = Math.cos(yaw), sx = Math.cos(yaw), sz = -Math.sin(yaw);
      const legPitch = sitting ? -1.45 : swing, legY = sitting ? y + LEG.y + 0.1 : y + LEG.y + lift;
      const legFwd = sitting ? 0.22 : 0;

      place(parts.torso, k, x + sway, y + TORSO.y + lift, z, yaw);
      place(parts.head, k, x + sway, y + HEAD.y + lift, z, headYaw);
      place(parts.hair, k, x + sway, y + HAIR_SHAPE.y + lift, z, headYaw);
      place(parts.legs, k * 2, x + sx * LEG.apart + fx * legFwd, legY, z + sz * LEG.apart + fz * legFwd, yaw, legPitch);
      place(parts.legs, k * 2 + 1, x - sx * LEG.apart + fx * legFwd, legY, z - sz * LEG.apart + fz * legFwd, yaw, sitting ? legPitch : -swing);
      const pal = coloursOf(persona, look);
      parts.torso.setColorAt(k, tint(pal.jacket, look.group || 0, i));
      parts.head.setColorAt(k, _c.setHex(0xe8c39e));
      parts.hair.setColorAt(k, _c.setHex(hairOf(persona ? persona.id : i)));
      parts.legs.setColorAt(k * 2, tint(pal.legs, look.group || 0, i)); parts.legs.setColorAt(k * 2 + 1, tint(pal.legs, look.group || 0, i));
      const hat = hatKindOf(persona ? persona.role : '');
      if (hat) { const mesh = parts.hats[hat]; place(mesh, kh[hat], x + sway, y + hatY(hat) + lift, z, headYaw); mesh.setColorAt(kh[hat], tint(pal.hat, look.group || 0, i + 7)); kh[hat] += 1; }
      if (look.pack) { place(parts.pack, kp, x + sway - fx * PACK.back, y + PACK.y + lift, z - fz * PACK.back, yaw); parts.pack.setColorAt(kp, tint(pal.pack, look.group || 0, i + 5)); kp += 1; }
      if (look.glasses) {
        place(parts.glasses, kg, x + sway + Math.sin(headYaw) * GLASSES.front, y + GLASSES.y + lift, z + Math.cos(headYaw) * GLASSES.front, headYaw);
        if (flash) { const g = 0.35 + 0.65 * Math.max(0, Math.sin(clock * 6 + i * 1.7)); parts.glasses.setColorAt(kg, _c.setHex(pal.neon).multiplyScalar(g)); }
        else if (darken || kg >= parts.glasses.count) parts.glasses.setColorAt(kg, _c.setHex(GLASSES_DARK));
        kg += 1;
      }
      k += 1;
    }
    drawn = k + bodies.count;
    parts.torso.count = k; parts.head.count = k; parts.hair.count = k; parts.legs.count = k * 2; parts.pack.count = kp; parts.glasses.count = kg;
    for (const kind in kh) parts.hats[kind].count = kh[kind];
    for (const m of parts.all) { m.visible = m.count > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }

  return {
    update, bodies,
    /** @returns {Object} The instanced parts in use (they are remade when the crowd outgrows them). */
    get parts() { return parts; },
    /** @returns {number} Guests drawn this frame, bodies and impostors together. */
    get drawn() { return drawn; },
    /**
     * Put the guests' names forward for the frame's tag budget, so a crowd
     * of forty-eight does not bury the settlers' names in text.
     * @param {Object} budget A `TagBudget`.
     * @returns {void}
     */
    offerTags(budget) {
      const c = crowd && crowd(); if (!c || !budget) return;
      for (const rec of bodies.records.values()) {
        if (!rec || !rec.body || !rec.agent) continue;
        const p = rec.agent.position;
        budget.offer(rec.body, { x: p.x, y: p.y + (rec.body.height || 2) + 0.3, z: p.z }, 0.5);
      }
    },
    /** @returns {number} Guests left undrawn last frame because their height was impossible. */
    get skipped() { return skipped; },
    /** Take the crowd out of the scene. @returns {void} */
    dispose() { bodies.dispose(); for (const m of parts.all) scene.remove(m); disposeParts(); drawn = 0; },
  };
}
