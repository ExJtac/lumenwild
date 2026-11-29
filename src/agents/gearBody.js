/**
 * @file Shows equipment on a body: the tool in hand, a cloak, boots.
 *
 * Built the way `bodyBuilder.js` builds everything else — the shared rounded
 * shapes from `bodyShapes.js` scaled into parts, the body's own Lambert
 * materials — so gear adds no geometry and no materials of its own beyond a
 * single shared lumen glow for torch and lantern heads. A cloak is a half
 * shell down the back, boots are rounded caps over the feet. `applyGear` runs
 * every frame but compares a numeric signature first, so a body whose kit has
 * not changed costs a few integer ops.
 *
 * @module agents/gearBody
 */

import * as THREE from 'three';
import { MAT, MATERIALS } from '../core/constants.js';
import { GEAR_KINDS, toolFor } from './gear.js';
import { SHAPES, TORSO_HEIGHT, LIMB_HEIGHT, part, across } from './bodyShapes.js';

/** Glow shared by every torch and lantern head. */
const LUMEN_TINT = MATERIALS[MAT.LUMEN] ? MATERIALS[MAT.LUMEN].tint : 0x63e8ff;
const LUMEN_MATERIAL = new THREE.MeshLambertMaterial({ color: LUMEN_TINT, emissive: LUMEN_TINT, emissiveIntensity: 0.8 });

/** Which held piece to show when the current work does not call for one. */
const SHOW_ORDER = Object.freeze(['lantern', 'torch', 'axe', 'pickaxe', 'hoe', 'shears', 'bucket', 'knife']);

/** Signature bits above the tool index. */
const CLOAK_BIT = 16;
const BOOTS_BIT = 32;

/**
 * Build a held tool, origin at the grip, shaft running up the arm.
 * @param {string} kind Gear kind.
 * @param {THREE.Material} accent Accent material.
 * @param {THREE.Material} trim Trim material.
 * @param {THREE.Material} dark Darkened base material.
 * @returns {THREE.Group} Tool group named `tool-<kind>`.
 */
export function buildTool(kind, accent, trim, dark) {
  const g = new THREE.Group();
  g.name = `tool-${kind}`;
  switch (kind) {
    case 'axe': g.add(part(SHAPES.rod, dark, 'handle', 0.05, 0.6, 0.05, 0, 0.05, 0), across(SHAPES.limb, trim, 'head', 0.22, 0.16, 0.06, 0.09, 0.3, 0, LIMB_HEIGHT)); break;
    case 'pickaxe': g.add(part(SHAPES.rod, dark, 'handle', 0.05, 0.6, 0.05, 0, 0.05, 0), across(SHAPES.limb, trim, 'head', 0.42, 0.07, 0.07, 0, 0.33, 0, LIMB_HEIGHT)); break;
    case 'hoe': g.add(part(SHAPES.rod, dark, 'handle', 0.05, 0.72, 0.05, 0, 0.1, 0), part(SHAPES.knob, trim, 'blade', 0.16, 0.05, 0.1, 0.06, 0.45, 0.03)); break;
    case 'shears': g.add(part(SHAPES.rod, trim, 'bladeL', 0.035, 0.3, 0.025, -0.03, 0.08, 0), part(SHAPES.rod, trim, 'bladeR', 0.035, 0.3, 0.025, 0.03, 0.08, 0), part(SHAPES.knob, dark, 'pivot', 0.1, 0.05, 0.04, 0, -0.06, 0)); break;
    case 'bucket': g.add(part(SHAPES.rod, accent, 'pail', 0.22, 0.22, 0.22, 0, -0.16, 0), part(SHAPES.ring, trim, 'rim', 0.24, 0.03, 0.24, 0, -0.06, 0), part(SHAPES.shin, dark, 'bail', 0.02, 0.1, 0.02, 0, 0, 0)); break;
    case 'knife': g.add(part(SHAPES.cone, trim, 'blade', 0.04, 0.26, 0.02, 0, 0.14, 0), part(SHAPES.rod, dark, 'grip', 0.05, 0.14, 0.05, 0, -0.05, 0)); break;
    case 'torch': g.add(part(SHAPES.rod, dark, 'shaft', 0.05, 0.5, 0.05, 0, 0.1, 0), part(SHAPES.knob, LUMEN_MATERIAL, 'flame', 0.1, 0.14, 0.1, 0, 0.42, 0)); break;
    case 'lantern': g.add(part(SHAPES.shin, dark, 'bail', 0.03, 0.1, 0.03, 0, 0, 0), part(SHAPES.disc, dark, 'cap', 0.16, 0.04, 0.16, 0, -0.06, 0), part(SHAPES.knob, LUMEN_MATERIAL, 'glass', 0.12, 0.16, 0.12, 0, -0.16, 0), part(SHAPES.knob, dark, 'base', 0.16, 0.05, 0.16, 0, -0.26, 0)); break;
    default: g.add(part(SHAPES.knob, accent, 'bundle', 0.2, 0.14, 0.14, 0, -0.16, 0));
  }
  return g;
}

/**
 * Which held piece to show: the one the current work uses, else the most
 * telling thing they own.
 * @param {Object} agent The inhabitant.
 * @returns {string|null} Gear kind, or null to show the role's own tool.
 */
export function heldKind(agent) {
  const g = agent.gear;
  if (!g) return null;
  if (agent.plan && agent.plan.action) {
    const kind = toolFor(agent, agent.plan.action);
    if (kind) return kind;
  }
  for (let i = 0; i < SHOW_ORDER.length; i += 1) if (g.tools[SHOW_ORDER[i]] > 0) return SHOW_ORDER[i];
  return null;
}

/**
 * A cheap number that changes only when the visible kit changes.
 * @param {Object} agent The inhabitant.
 * @returns {number} Signature; 0 when nothing is held or worn.
 */
export function gearSignature(agent) {
  const g = agent.gear;
  if (!g) return 0;
  const held = heldKind(agent);
  let sig = held ? GEAR_KINDS.indexOf(held) + 1 : 0;
  if (g.worn.cloak > 0) sig |= CLOAK_BIT;
  if (g.worn.boots > 0) sig |= BOOTS_BIT;
  return sig;
}

/**
 * Swap the tool in the right hand. The new tool goes wherever the role's own
 * tool hangs — the elbow group — with the same grip position and tilt.
 * @param {Object} body The body, with `parts`, `pivots`, `materials`.
 * @param {Object} state The body's gear state.
 * @param {string|null} kind Kind to show, or null for the role's own tool.
 * @returns {void}
 */
function swapTool(body, state, kind) {
  const holder = state.roleTool.parent || body.pivots.armR;
  const show = !(body.lod > 0);
  if (state.tool) { holder.remove(state.tool); state.tool = null; }
  if (!kind) {
    body.parts.tool = state.roleTool;
    state.roleTool.visible = show;
    return;
  }
  const [, accent, trim, dark] = body.materials;
  const tool = buildTool(kind, accent, trim, dark);
  tool.position.copy(state.roleTool.position);
  tool.rotation.copy(state.roleTool.rotation);
  tool.visible = show;
  holder.add(tool);
  state.roleTool.visible = false;
  state.tool = tool;
  body.parts.tool = tool;
}

/**
 * Put on or take off the cloak: a half shell hugging the back of the torso
 * from the collar to mid-thigh.
 * @param {Object} body The body.
 * @param {boolean} on Whether a cloak is worn.
 * @returns {void}
 */
function setCloak(body, on) {
  const parts = body.parts;
  if (on === Boolean(parts.cloak)) return;
  if (!on) { body.group.remove(parts.cloak); delete parts.cloak; return; }
  const torso = parts.torso;
  const w = torso.scale.x, h = torso.scale.y * TORSO_HEIGHT, d = torso.scale.z;
  parts.cloak = part(SHAPES.shell, body.materials[3], 'cloak', w * 1.16, h * 1.45, d * 1.25, 0, torso.position.y - h * 0.2, -0.01);
  body.group.add(parts.cloak);
}

/**
 * Put on or take off the boots: a darker, slightly larger cap over each foot,
 * hung from the leg pivot so it swings with the stride.
 * @param {Object} body The body.
 * @param {boolean} on Whether boots are worn.
 * @returns {void}
 */
function setBoots(body, on) {
  const parts = body.parts;
  if (on === Boolean(parts.bootL)) return;
  if (!on) {
    body.pivots.legL.remove(parts.bootL); body.pivots.legR.remove(parts.bootR);
    delete parts.bootL; delete parts.bootR;
    return;
  }
  const boot = (name, foot) => part(SHAPES.knob, body.materials[3], name,
    foot.scale.x * 1.3, foot.scale.y * 1.6, foot.scale.z * 1.2, foot.position.x, foot.position.y + 0.035, foot.position.z);
  parts.bootL = boot('bootL', parts.footL);
  parts.bootR = boot('bootR', parts.footR);
  body.pivots.legL.add(parts.bootL);
  body.pivots.legR.add(parts.bootR);
}

/**
 * Make a body show what its agent holds and wears. Call once per frame from
 * `Body.update`; returns immediately when nothing changed.
 * @param {Object} body The body (`Body` instance or the raw `buildBody` result).
 * @param {Object} agent The inhabitant, read for `gear` and `plan`.
 * @returns {boolean} Whether the kit changed this call.
 */
export function applyGear(body, agent) {
  const sig = gearSignature(agent);
  const state = body.gearState || (body.gearState = { sig: 0, roleTool: body.parts.tool, tool: null, held: null });
  if (sig === state.sig) return false;
  state.sig = sig;
  const held = heldKind(agent);
  if (held !== state.held) { state.held = held; swapTool(body, state, held); }
  setCloak(body, (sig & CLOAK_BIT) !== 0);
  setBoots(body, (sig & BOOTS_BIT) !== 0);
  return true;
}

/**
 * Release the module-level shared resources. Call only on teardown. The
 * shapes themselves belong to `bodyShapes.js` and go with `disposeSharedGeometry`.
 * @returns {void}
 */
export function disposeGearShared() {
  LUMEN_MATERIAL.dispose();
}
