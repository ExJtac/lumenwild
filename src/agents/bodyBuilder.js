/**
 * @file Assembles an inhabitant's body from their role and traits.
 *
 * A dozen shared rounded shapes (`bodyShapes.js`) are scaled into every part:
 * capsules for the torso and limbs, spheres for hands and feet, a rounded box
 * for the head carrying the canvas face on its front. Role decides the
 * silhouette — headgear, coat, pack, the tool in hand — and traits the
 * proportions: grit broadens and lengthens, curiosity enlarges the head, the
 * elderly stoop, and volatility, diligence and warmth pick the hair. Limbs
 * hang from pivot groups at the joint so they swing correctly; hair and hats
 * are children of the head so they turn with it for free. Nothing here
 * animates; `body.js` does.
 *
 * @module agents/bodyBuilder
 */

import * as THREE from 'three';
import { faceTexture, garmentTexture } from './bodySkin.js';
import { SHAPES, TORSO_HEIGHT, LIMB_HEIGHT, part, across, disposeShapes } from './bodyShapes.js';

/**
 * What each role wears and carries.
 * @type {Object<string, {hat: string|null, tool: string, pack?: string, coat?: boolean, belt?: boolean, satchel?: boolean, quiver?: boolean, shoulders?: number, stoop?: number}>}
 */
const ROLES = Object.freeze({
  warden: { hat: 'helm', tool: 'spear', shoulders: 1.3 },
  quartermaster: { hat: null, tool: 'ledger', pack: 'large' },
  archivist: { hat: 'hood', tool: 'scroll', coat: true },
  mason: { hat: 'cap', tool: 'hammer', belt: true },
  tinker: { hat: 'goggles', tool: 'spanner', belt: true },
  healer: { hat: 'wrap', tool: 'bundle', satchel: true },
  forager: { hat: 'brim', tool: 'basket' },
  scout: { hat: 'cowl', tool: 'staff', quiver: true },
  cook: { hat: 'cap', tool: 'ladle' },
  digger: { hat: 'hardcap', tool: 'pick' },
  herder: { hat: 'brim', tool: 'crook' },
  cartographer: { hat: 'cap', tool: 'map', satchel: true },
  apprentice: { hat: null, tool: 'bundle', pack: 'small' },
  elder: { hat: 'hood', tool: 'staff', coat: true, stoop: 0.2 },
});

/** Forward bend of every elbow in radians; tools are counter-rotated so they hang straight. @type {number} */
const ELBOW_BEND = -0.35;

/**
 * One Lambert material per palette slot, plus the textured coat and face.
 * @param {import('./personas.js').Persona} persona Whose colours.
 * @returns {Object<string, THREE.MeshLambertMaterial>} Keyed base, accent, trim, dark, skin, coat, face, hair.
 */
function materialsFor(persona) {
  const [base, accent, trim] = persona.palette;
  const lambert = (color) => new THREE.MeshLambertMaterial({ color });
  const grey = persona.role === 'elder';
  return {
    base: lambert(base), accent: lambert(accent), trim: lambert(trim),
    dark: lambert(new THREE.Color(base).multiplyScalar(0.6)),
    skin: lambert(new THREE.Color(trim).multiplyScalar(0.92)),
    coat: new THREE.MeshLambertMaterial({ map: garmentTexture(persona) }),
    face: new THREE.MeshLambertMaterial({ map: faceTexture(persona, 'content') }),
    hair: lambert(new THREE.Color(grey ? trim : base).multiplyScalar(grey ? 0.65 : 0.7)),
  };
}

/**
 * A jointed limb hanging from a pivot at the joint: an upper capsule, a
 * tapered lower segment and a rounded end. Arms get an elbow group, bent a
 * little forward, that the lower arm, hand and tool hang from; legs keep the
 * shin and foot straight under the hip so boots can sit on the same pivot.
 * @param {THREE.Material} upperM Sleeve or trouser material.
 * @param {THREE.Material} endM Hand or foot material.
 * @param {string} name Part name, e.g. `armL`.
 * @param {number} w Width. @param {number} d Depth. @param {number} len Joint-to-end length.
 * @param {number} x Joint X. @param {number} y Joint Y.
 * @param {boolean} arm Whether this is an arm.
 * @returns {{pivot: THREE.Group, joint: THREE.Object3D, upper: THREE.Mesh, lower: THREE.Mesh, end: THREE.Mesh, reach: number}} Pivot to rotate, the parts, and the end's distance below the joint.
 */
function limb(upperM, endM, name, w, d, len, x, y, arm) {
  const pivot = new THREE.Group();
  pivot.name = `${name}-pivot`;
  pivot.position.set(x, y, 0);
  const upperLen = len * 0.5;
  const capR = upperLen / (LIMB_HEIGHT * 2);
  const upper = part(SHAPES.limb, upperM, name, w, upperLen / LIMB_HEIGHT, d, 0, -upperLen / 2, 0);
  pivot.add(upper);
  // The lower segment starts inside the upper cap so no open ring shows at the joint.
  const jointY = -(upperLen - capR);
  let joint = pivot;
  if (arm) {
    joint = new THREE.Group();
    joint.name = `${name}-elbow-pivot`;
    joint.position.y = jointY;
    joint.rotation.x = ELBOW_BEND;
    pivot.add(joint);
  }
  const top = arm ? 0 : jointY;
  const reach = len + jointY - (arm ? 0 : 0.05);
  const lower = part(SHAPES.shin, upperM, `${name}-lower`, w * 0.86, reach, d * 0.86, 0, top - reach / 2, 0);
  const end = arm
    ? part(SHAPES.sphere, endM, `${name}-hand`, w * 0.95, w * 0.85, w * 0.95, 0, top - reach, 0)
    : part(SHAPES.knob, endM, `${name}-foot`, w * 1.15, 0.1, d * 1.6, 0, top - reach, d * 0.3);
  joint.add(lower, end);
  return { pivot, joint, upper, lower, end, reach };
}

/**
 * Hair style from temperament: the composed wear a bun, the diligent tie it
 * back, the warm let it grow, the rest crop it.
 * @param {Object<string, number>} t Persona traits.
 * @returns {string} One of crop, long, bun, tail.
 */
function hairStyle(t) {
  return t.volatility < 0.2 ? 'bun' : t.diligence > 0.8 ? 'tail' : t.warmth > 0.6 ? 'long' : 'crop';
}

/** Hats that hide the crown entirely, so no hair is built under them. */
const COVERS_CROWN = new Set(['helm', 'hood', 'cowl', 'hardcap']);
/** Hats that leave a fringe showing under the rim. */
const CAPS_CROWN = new Set(['cap', 'brim', 'wrap']);

/**
 * Hair as a child of the head, so positions are in head units (1 = head size).
 * A bare or goggled head gets a full crown; under a cap only a low fringe is
 * built; under a helm or hood nothing but the bun or tail that shows behind.
 * @param {import('./personas.js').Persona} persona Whose hair.
 * @param {THREE.Material} material Hair material.
 * @param {string|null} hatKind The role's hat, if any.
 * @returns {THREE.Group} Hair group named `hair`.
 */
function hair(persona, material, hatKind) {
  const g = new THREE.Group();
  g.name = 'hair';
  const style = hairStyle(persona.traits);
  const covered = COVERS_CROWN.has(hatKind);
  if (CAPS_CROWN.has(hatKind)) g.add(part(SHAPES.knob, material, 'hair-crown', 1.1, 0.5, 1.1, 0, 0.26, -0.02));
  else if (!covered) g.add(part(SHAPES.dome, material, 'hair-crown', 1.1, 0.64, 1.1, 0, 0.3, -0.02));
  if (style === 'long') g.add(part(SHAPES.shell, material, 'hair-long', 1.14, 0.9, 1.14, 0, -0.12, -0.02));
  else if (style === 'bun') g.add(part(SHAPES.knob, material, 'hair-bun', 0.36, 0.36, 0.36, 0, hatKind ? 0.3 : 0.5, hatKind ? -0.55 : -0.5));
  else if (style === 'tail') g.add(part(SHAPES.knob, material, 'hair-tail', 0.24, 0.7, 0.24, 0, -0.12, -0.56));
  return g;
}

/**
 * Headgear for a role as a child of the head, in head units.
 * @param {string|null} kind Hat kind from {@link ROLES}.
 * @param {Object<string, THREE.Material>} m Body materials.
 * @returns {THREE.Group|null} The hat group named after its kind, or null for bare heads.
 */
function hat(kind, m) {
  const g = new THREE.Group();
  g.name = kind || '';
  switch (kind) {
    case 'helm': g.add(part(SHAPES.dome, m.dark, 'helm-dome', 1.16, 0.9, 1.16, 0, 0.15, 0), part(SHAPES.ring, m.trim, 'helm-band', 1.2, 0.16, 1.2, 0, 0.16, 0)); break;
    case 'hood': g.add(part(SHAPES.dome, m.dark, 'hood-dome', 1.3, 1.0, 1.3, 0, 0.12, -0.08), part(SHAPES.shell, m.dark, 'hood-fall', 1.32, 0.9, 1.32, 0, -0.33, -0.08)); break;
    case 'cap': g.add(part(SHAPES.dome, m.accent, 'cap-dome', 1.1, 0.6, 1.1, 0, 0.3, 0), part(SHAPES.knob, m.accent, 'cap-peak', 0.62, 0.08, 0.5, 0, 0.32, 0.6)); break;
    case 'hardcap': g.add(part(SHAPES.dome, m.accent, 'hardcap-dome', 1.2, 0.7, 1.2, 0, 0.26, 0), part(SHAPES.disc, m.accent, 'hardcap-brim', 1.34, 0.05, 1.34, 0, 0.27, 0)); break;
    case 'brim': g.add(part(SHAPES.dome, m.accent, 'brim-crown', 1.1, 0.6, 1.1, 0, 0.3, 0), part(SHAPES.disc, m.accent, 'brim-brim', 1.8, 0.05, 1.8, 0, 0.31, 0)); break;
    case 'cowl': g.add(part(SHAPES.dome, m.dark, 'cowl-dome', 1.14, 0.72, 1.14, 0, 0.24, -0.06), part(SHAPES.shell, m.dark, 'cowl-fall', 1.16, 0.5, 1.16, 0, -0.01, -0.06)); break;
    case 'wrap': g.add(part(SHAPES.dome, m.trim, 'wrap-cloth', 1.12, 0.5, 1.12, 0, 0.32, 0), part(SHAPES.knob, m.trim, 'wrap-knot', 0.24, 0.24, 0.24, 0.5, 0.36, 0.15)); break;
    case 'goggles': g.add(part(SHAPES.knob, m.accent, 'goggles-l', 0.34, 0.24, 0.16, -0.22, 0.3, 0.5), part(SHAPES.knob, m.accent, 'goggles-r', 0.34, 0.24, 0.16, 0.22, 0.3, 0.5), part(SHAPES.ring, m.dark, 'goggles-strap', 1.06, 0.14, 1.06, 0, 0.3, 0)); break;
    default: return null;
  }
  return g;
}

/**
 * The tool a role carries, built at the hand with the shaft running up the arm.
 * @param {string} kind Tool kind from {@link ROLES}.
 * @param {Object<string, THREE.Material>} m Body materials.
 * @returns {THREE.Group} Tool group named `tool-<kind>`, origin at the grip.
 */
function tool(kind, m) {
  const g = new THREE.Group();
  g.name = `tool-${kind}`;
  switch (kind) {
    case 'spear': g.add(part(SHAPES.rod, m.dark, 'shaft', 0.05, 1.5, 0.05, 0, 0.35, 0), part(SHAPES.cone, m.trim, 'head', 0.09, 0.24, 0.05, 0, 1.22, 0)); break;
    case 'staff': case 'crook': g.add(part(SHAPES.rod, m.dark, 'shaft', 0.06, 1.4, 0.06, 0, 0.3, 0)); if (kind === 'crook') g.add(part(SHAPES.knob, m.dark, 'hook', 0.16, 0.1, 0.1, 0.06, 1.0, 0)); break;
    case 'hammer': g.add(part(SHAPES.rod, m.dark, 'handle', 0.05, 0.5, 0.05, 0, -0.1, 0), across(SHAPES.rod, m.trim, 'head', 0.2, 0.09, 0.09, 0, 0.16, 0)); break;
    case 'pick': g.add(part(SHAPES.rod, m.dark, 'handle', 0.05, 0.5, 0.05, 0, -0.1, 0), across(SHAPES.limb, m.trim, 'head', 0.34, 0.07, 0.08, 0, 0.16, 0, LIMB_HEIGHT)); break;
    case 'spanner': case 'ladle': g.add(part(SHAPES.rod, m.trim, 'handle', 0.04, 0.34, 0.04, 0, -0.05, 0), part(SHAPES.knob, m.trim, 'head', 0.12, 0.08, kind === 'ladle' ? 0.12 : 0.06, 0, 0.14, 0)); break;
    case 'ledger': g.add(part(SHAPES.slab, m.accent, 'ledger', 0.22, 0.28, 0.05, 0, -0.1, 0.06)); break;
    case 'map': case 'scroll': g.add(across(SHAPES.rod, kind === 'scroll' ? m.trim : m.accent, kind, 0.3, 0.06, 0.06, 0, -0.08, 0.06)); break;
    case 'basket': g.add(part(SHAPES.rod, m.accent, 'basket', 0.28, 0.2, 0.22, 0, -0.2, 0), part(SHAPES.ring, m.dark, 'basket-rim', 0.3, 0.04, 0.24, 0, -0.1, 0)); break;
    default: g.add(part(SHAPES.knob, m.accent, 'bundle', 0.2, 0.14, 0.14, 0, -0.16, 0));
  }
  return g;
}

/**
 * Build a body.
 * @param {import('./personas.js').Persona} persona Whose body.
 * @returns {{group: THREE.Group, parts: Object<string, THREE.Object3D>, pivots: Object<string, THREE.Group>, materials: THREE.Material[], faceMaterial: THREE.MeshLambertMaterial, height: number, headY: number, stoop: number}} Assembled body.
 */
export function buildBody(persona) {
  const t = persona.traits;
  const role = ROLES[persona.role] || ROLES.apprentice;
  const m = materialsFor(persona);
  const materials = [m.base, m.accent, m.trim, m.dark, m.skin, m.coat, m.face, m.hair];

  // Proportions.
  const scale = 0.94 + t.grit * 0.12;
  const legLen = (0.5 + t.grit * 0.06) * scale;
  const torsoH = (0.6 + t.diligence * 0.04) * scale;
  const torsoW = (0.44 + t.grit * 0.14 + t.diligence * 0.04) * scale;
  const torsoD = (0.26 + t.grit * 0.06) * scale;
  const hs = (0.31 + t.curiosity * 0.05) * scale;
  const armLen = legLen * 0.92;
  const shoulderW = torsoW * (role.shoulders || 1);
  const hipY = legLen;
  const torsoY = hipY + torsoH / 2;
  const shoulderY = hipY + torsoH - 0.04;
  const headY = hipY + torsoH + hs / 2 + 0.02;

  const group = new THREE.Group();
  const parts = {};
  const pivots = {};

  parts.torso = part(SHAPES.torso, m.coat, 'torso', torsoW, torsoH / TORSO_HEIGHT, torsoD, 0, torsoY, 0);
  // The neck is an open taper, wider end down, hidden inside the head and torso at both ends.
  parts.neck = part(SHAPES.shin, m.skin, 'neck', hs * 0.4, 0.16, hs * 0.4, 0, hipY + torsoH - 0.01, 0);
  parts.neck.rotation.x = Math.PI;
  if (role.coat) {
    const coatH = torsoH * 0.3 + legLen * 0.4;
    parts.coat = part(SHAPES.skirt, m.dark, 'coat', torsoW * 1.12, coatH, torsoD * 1.16, 0, hipY + torsoH * 0.3 - coatH / 2, 0);
  }
  if (role.belt) parts.belt = part(SHAPES.ring, m.accent, 'belt', torsoW * 1.06, 0.07, torsoD * 1.1, 0, hipY + torsoH * 0.3, 0);
  if (role.shoulders) {
    parts.pauldronL = part(SHAPES.knob, m.dark, 'pauldron', 0.22, 0.14, torsoD * 1.1, -shoulderW / 2 - 0.02, shoulderY + 0.03, 0);
    parts.pauldronR = part(SHAPES.knob, m.dark, 'pauldron', 0.22, 0.14, torsoD * 1.1, shoulderW / 2 + 0.02, shoulderY + 0.03, 0);
  }

  // Head: skin on five groups, the drawn face on the front (+z, group 4). Hair and hat ride on it.
  parts.head = part(SHAPES.head, [m.skin, m.skin, m.skin, m.skin, m.face, m.skin], 'head', hs, hs, hs, 0, headY, 0);
  parts.hair = hair(persona, m.hair, role.hat);
  parts.head.add(parts.hair);
  const worn = hat(role.hat, m);
  if (worn) { parts.hat = worn; parts.head.add(worn); }

  const limbW = 0.14 * scale, limbD = 0.15 * scale;
  const lL = limb(m.base, m.dark, 'legL', limbW, limbD, legLen, -torsoW * 0.28, hipY, false);
  const lR = limb(m.base, m.dark, 'legR', limbW, limbD, legLen, torsoW * 0.28, hipY, false);
  const aL = limb(m.accent, m.skin, 'armL', limbW * 0.9, limbD * 0.9, armLen, -shoulderW / 2 - limbW * 0.5, shoulderY, true);
  const aR = limb(m.accent, m.skin, 'armR', limbW * 0.9, limbD * 0.9, armLen, shoulderW / 2 + limbW * 0.5, shoulderY, true);
  pivots.legL = lL.pivot; pivots.legR = lR.pivot; pivots.armL = aL.pivot; pivots.armR = aR.pivot;
  pivots.elbowL = aL.joint; pivots.elbowR = aR.joint;
  parts.legL = lL.upper; parts.legR = lR.upper; parts.armL = aL.upper; parts.armR = aR.upper;
  parts.shinL = lL.lower; parts.shinR = lR.lower; parts.forearmL = aL.lower; parts.forearmR = aR.lower;
  parts.footL = lL.end; parts.footR = lR.end; parts.handL = aL.end; parts.handR = aR.end;

  parts.tool = tool(role.tool, m);
  parts.tool.position.set(0, -aR.reach + 0.02, 0.03);
  parts.tool.rotation.x = -ELBOW_BEND;
  aR.joint.add(parts.tool);

  if (role.pack) {
    const s = role.pack === 'large' ? 0.42 : 0.26;
    parts.pack = part(SHAPES.limb, m.accent, 'pack', s * 0.9, s / LIMB_HEIGHT, 0.18, 0, torsoY + 0.02, -torsoD / 2 - 0.09);
  }
  parts.carry = part(SHAPES.knob, m.trim, 'carry', 0.36, 0.3, 0.26, 0, torsoY + 0.08, -torsoD / 2 - 0.2);
  parts.carry.visible = false;
  if (role.satchel) parts.satchel = part(SHAPES.knob, m.trim, 'satchel', 0.2, 0.16, 0.1, torsoW / 2 + 0.07, hipY + 0.12, 0.02);
  if (role.quiver) {
    parts.quiver = part(SHAPES.rod, m.dark, 'quiver', 0.1, 0.5, 0.1, torsoW * 0.3, torsoY + 0.1, -torsoD / 2 - 0.07);
    parts.quiver.rotation.z = 0.2;
  }

  for (const piece of Object.values(parts)) if (piece.parent === null) group.add(piece);
  for (const pivot of Object.values(pivots)) if (pivot.parent === null) group.add(pivot);

  return { group, parts, pivots, materials, faceMaterial: m.face, height: headY + hs / 2, headY, stoop: role.stoop || 0 };
}

/** Release the shared geometry. Call only on teardown of the simulation. @returns {void} */
export function disposeSharedGeometry() {
  disposeShapes();
}
