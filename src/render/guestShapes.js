/**
 * @file The impostor guest: a silhouette shared by every far guest through
 * instanced meshes — torso, head, two legs, hair, a hat by role (brim, cap
 * or hood), a backpack for those who carry one and a bar of sunglasses for
 * those who wear them — so a hundred and fifty cost nine draw calls.
 * Colours come from the guest's own persona palette (jacket, legs, trim)
 * so a guest looks the same far as near, with the style table as the
 * fallback when no persona is known.
 *
 * @module render/guestShapes
 */

import * as THREE from 'three';
import { STYLES } from '../agents/guests.js';

/** Jacket, legs, hat and pack colours by style, bright enough for a night. @type {ReadonlyArray<Object>} */
export const PALETTE = Object.freeze([
  { jacket: 0xff3d7f, legs: 0x1a1a2e, hat: 0xffe066, pack: 0x2ec4b6, neon: 0xff3d7f },
  { jacket: 0x2ec4b6, legs: 0x22223b, hat: 0xff3d7f, pack: 0xffe066, neon: 0x2ec4b6 },
  { jacket: 0xffe066, legs: 0x2b2d42, hat: 0x7b2cbf, pack: 0xff3d7f, neon: 0xffe066 },
  { jacket: 0x7b2cbf, legs: 0x1b1b2f, hat: 0x2ec4b6, pack: 0xff9f1c, neon: 0xb388ff },
  { jacket: 0xff9f1c, legs: 0x1f2937, hat: 0x2ec4b6, pack: 0x7b2cbf, neon: 0xff9f1c },
  { jacket: 0x4cc9f0, legs: 0x1b1b2f, hat: 0xff3d7f, pack: 0xffe066, neon: 0x4cc9f0 },
  { jacket: 0x80ffdb, legs: 0x2b2d42, hat: 0xff9f1c, pack: 0x4cc9f0, neon: 0x80ffdb },
  { jacket: 0xf72585, legs: 0x1a1a2e, hat: 0x4cc9f0, pack: 0x80ffdb, neon: 0xf72585 },
]);
/** Hair colours, picked by id. @type {ReadonlyArray<number>} */
export const HAIR = Object.freeze([0x2a1b12, 0x0f0f14, 0x5a3a1e, 0xc9a24a, 0x8c2f1a, 0xd9d3c7, 0xff3d7f, 0x2ec4b6, 0x7b2cbf]);

/** Body measures in cells. */
export const TORSO = Object.freeze({ w: 0.5, h: 0.7, d: 0.3, y: 0.95 });
export const HEAD = Object.freeze({ s: 0.34, y: 1.47 });
export const LEG = Object.freeze({ w: 0.16, h: 0.6, y: 0.3, apart: 0.13 });
export const PACK = Object.freeze({ w: 0.36, h: 0.44, d: 0.2, y: 1.0, back: 0.26 });
export const GLASSES = Object.freeze({ w: 0.36, h: 0.08, d: 0.06, y: 1.5, front: 0.19 });
export const HAIR_SHAPE = Object.freeze({ s: 0.36, h: 0.12, y: 1.68 });
/** Hat kinds the impostor can wear, and the shape of each: [radiusTop, radiusBottom, height, y]. */
export const HAT_KINDS = Object.freeze(['brim', 'cap', 'hood']);
const HAT_SHAPE = Object.freeze({ brim: [0.16, 0.34, 0.1, 1.68], cap: [0.18, 0.2, 0.14, 1.7], hood: [0.06, 0.26, 0.3, 1.76] });
/** Body-builder hat names → an impostor hat kind (null for bare heads). */
const ROLE_HATS = Object.freeze({ warden: 'cap', quartermaster: null, archivist: 'hood', mason: 'cap', tinker: 'cap', healer: 'cap', forager: 'brim', scout: 'hood', cook: 'cap', digger: 'cap', herder: 'brim', cartographer: 'cap', apprentice: null, elder: 'hood' });
/** Sunglasses when dark: barely there. @type {number} */
export const GLASSES_DARK = 0x101014;

const _color = new THREE.Color();

/**
 * The palette entry for a style index.
 * @param {number} style Any integer.
 * @returns {Object} A palette entry.
 */
export const styleOf = (style) => PALETTE[((style % STYLES) + STYLES) % STYLES] || PALETTE[0];

/**
 * The hat kind a role wears on an impostor.
 * @param {string} role A persona role.
 * @returns {string|null} 'brim', 'cap', 'hood' or null.
 */
export const hatKindOf = (role) => (role in ROLE_HATS ? ROLE_HATS[role] : null);

/**
 * A guest's hair colour, stable for their id.
 * @param {string|number} id The guest's id.
 * @returns {number} A colour.
 */
export function hairOf(id) {
  const s = String(id);
  let h = 5; for (let i = 0; i < s.length; i += 1) h = (h * 33 + s.charCodeAt(i)) >>> 0;
  return HAIR[h % HAIR.length];
}

/**
 * A group's tint: a small hue nudge so members match each other.
 * @param {number} hex Base colour.
 * @param {number} group Group index.
 * @param {number} person Per-person salt.
 * @returns {THREE.Color} A fresh colour (shared scratch; copy if kept).
 */
export function tint(hex, group, person) {
  _color.setHex(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  _color.getHSL(hsl);
  hsl.h = (hsl.h + ((group * 37) % 100) / 1000 + ((person * 13) % 7) / 300) % 1;
  hsl.l = Math.min(0.85, Math.max(0.2, hsl.l + (((person * 29) % 9) - 4) / 60));
  return _color.setHSL(hsl.h, hsl.s, hsl.l);
}

/**
 * The three colours an impostor wears: from the persona when there is one.
 * @param {Object|null} persona A guest persona with `palette`, or null.
 * @param {Object} look The look (`style`).
 * @returns {{jacket: number, legs: number, hat: number, pack: number, neon: number}} Colours.
 */
export function coloursOf(persona, look) {
  if (persona && Array.isArray(persona.palette) && persona.palette.length >= 3) {
    const [base, accent, trim] = persona.palette;
    return { jacket: base, legs: accent, hat: trim, pack: accent, neon: accent };
  }
  return styleOf(look ? look.style : 0);
}

/**
 * Make one instanced mesh with per-instance colour ready.
 * @param {THREE.BufferGeometry} geometry Shared geometry.
 * @param {THREE.Material} material Shared material.
 * @param {number} n Capacity.
 * @returns {THREE.InstancedMesh} The mesh, hidden until filled.
 */
function instanced(geometry, material, n) {
  const mesh = new THREE.InstancedMesh(geometry, material, n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, _color.setHex(0xffffff));
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.visible = false;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Every part, sized for `capacity` guests.
 * @param {number} capacity Most guests drawn at once.
 * @returns {{torso: THREE.InstancedMesh, head: THREE.InstancedMesh, legs: THREE.InstancedMesh, hair: THREE.InstancedMesh, hats: Object<string, THREE.InstancedMesh>, pack: THREE.InstancedMesh, glasses: THREE.InstancedMesh, all: THREE.InstancedMesh[], geometries: THREE.BufferGeometry[], materials: THREE.Material[]}} The parts.
 */
export function makeGuestParts(capacity) {
  const geometries = [
    new THREE.BoxGeometry(TORSO.w, TORSO.h, TORSO.d),
    new THREE.BoxGeometry(HEAD.s, HEAD.s, HEAD.s),
    new THREE.BoxGeometry(LEG.w, LEG.h, LEG.w),
    new THREE.BoxGeometry(PACK.w, PACK.h, PACK.d),
    new THREE.BoxGeometry(GLASSES.w, GLASSES.h, GLASSES.d),
    new THREE.BoxGeometry(HAIR_SHAPE.s, HAIR_SHAPE.h, HAIR_SHAPE.s),
  ];
  const lambert = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const glow = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const torso = instanced(geometries[0], lambert, capacity);
  const head = instanced(geometries[1], lambert, capacity);
  const legs = instanced(geometries[2], lambert, capacity * 2);
  const pack = instanced(geometries[3], lambert, capacity);
  const glasses = instanced(geometries[4], glow, capacity);
  const hair = instanced(geometries[5], lambert, capacity);
  const hats = {};
  for (const kind of HAT_KINDS) {
    const [rt, rb, h] = HAT_SHAPE[kind];
    const g = new THREE.CylinderGeometry(rt, rb, h, 6);
    geometries.push(g);
    hats[kind] = instanced(g, lambert, capacity);
  }
  const all = [torso, head, legs, hair, pack, glasses, ...HAT_KINDS.map((k) => hats[k])];
  for (const m of all) m.name = 'guests';
  return { torso, head, legs, hair, hats, pack, glasses, all, geometries, materials: [lambert, glow] };
}

/**
 * Where a hat kind sits above the feet.
 * @param {string} kind A hat kind.
 * @returns {number} Y offset.
 */
export const hatY = (kind) => HAT_SHAPE[kind][3];
