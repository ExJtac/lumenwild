/**
 * @file How a body dances. Called from `body.js` after the normal pose so
 * the rave overrides it: dancers bob on the beat with their arms up, glow
 * dancers get two sticks in their hands, fire dancers swing both arms in
 * circles, the DJ nods over the decks, the bartender works, drinkers hold a
 * cup, smokers stand and lift a hand now and then, beggars reach for the
 * stage, and a surfer lies back over the crowd while everyone within reach
 * puts their arms straight up. Garments take a party tint while it lasts
 * and get their colours back after. The beat comes from `setBeat` (the
 * mixer's pulse) or a steady clock when nothing plays; `setSurfer` and
 * `setStage` are the renderer's word on who is up and where the decks are.
 *
 * @module agents/bodyDance
 */

import * as THREE from 'three';
import { isRaving, VERBS, DEFAULT_BPM } from './rave.js';
import { PALETTE } from '../render/raveLights.js';

/** Shared glowstick and cup geometry, and the stick materials by palette colour. */
const STICK = new THREE.CylinderGeometry(0.02, 0.02, 0.34, 5);
const CUP = new THREE.CylinderGeometry(0.05, 0.04, 0.12, 6);
const STICK_MATS = PALETTE.map((c) => new THREE.MeshBasicMaterial({ color: c }));
const CUP_MAT = new THREE.MeshBasicMaterial({ color: 0xffe08a });
/** How high a surfer rides over their position, and how close the crowd must be to reach. */
export const SURF_LIFT = 1.6, REACH = 3;

let beatNow = -1, clock = 0;
/** Where the surfer is this frame, or null. @type {?{x: number, y: number, z: number}} */
let surferPos = null;
/** Where the main stage's decks are, or null. @type {?{x: number, y: number, z: number}} */
let stagePos = null;

/**
 * The mixer's pulse for this frame, 0..1 peaking on the kick.
 * @param {number} beat The pulse.
 * @returns {void}
 */
export function setBeat(beat) { beatNow = beat; }

/**
 * Who is up over the crowd this frame.
 * @param {?{x: number, y: number, z: number}} pos The surfer's position, or null.
 * @returns {void}
 */
export function setSurfer(pos) { surferPos = pos || null; }

/**
 * Where the main stage stands, so beggars know where to face.
 * @param {?{x: number, y: number, z: number}} pos The stage top, or null.
 * @returns {void}
 */
export function setStage(pos) { stagePos = pos || null; }

/**
 * The beat to use: the mixer's when set this frame, else a steady clock.
 * @param {number} dt Frame seconds.
 * @returns {number} Pulse 0..1.
 */
function pulse(dt) {
  clock += dt;
  if (beatNow >= 0) return beatNow;
  const period = 60 / DEFAULT_BPM;
  return 1 - ((clock % period) / period);
}

/** A stable number from an id. @param {string} id Persona id. @returns {number} Non-negative int. */
function hash(id) { let h = 7; for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) >>> 0; return h; }

/**
 * Put on the party: save garment colours and tint them.
 * @param {import('./body.js').Body} body The body. @param {Object} d Its dance record.
 * @returns {void}
 */
function begin(body, d) {
  d.on = true;
  const [base, accent, , , , coat] = body.materials;
  d.saved = [base.color.getHex(), accent.color.getHex(), coat ? coat.color.getHex() : 0xffffff];
  const hue = (d.hash % 360) / 360;
  base.color.setHSL(hue, 0.85, 0.5);
  accent.color.setHSL((hue + 1 / 3) % 1, 0.9, 0.55);
  if (coat) coat.color.setHSL(hue, 0.6, 0.65);
  d.toolWas = body.parts.tool ? body.parts.tool.visible : true;
  if (body.parts.tool) body.parts.tool.visible = false;
  if (body.gearState && body.gearState.tool) body.gearState.tool.visible = false;
}

/**
 * Take the party off again.
 * @param {import('./body.js').Body} body The body. @param {Object} d Its dance record.
 * @returns {void}
 */
function end(body, d) {
  d.on = false;
  const [base, accent, , , , coat] = body.materials;
  if (d.saved) { base.color.setHex(d.saved[0]); accent.color.setHex(d.saved[1]); if (coat) coat.color.setHex(d.saved[2]); }
  if (body.parts.tool) body.parts.tool.visible = d.toolWas !== false;
  if (body.gearState && body.gearState.tool) body.gearState.tool.visible = true;
  props(body, d, '');
}

/**
 * Sticks for glow dancers (kept while they surf), a cup for drinkers, nothing otherwise.
 * @param {import('./body.js').Body} body The body. @param {Object} d Its dance record. @param {string} verb The verb.
 * @returns {void}
 */
function props(body, d, verb) {
  const wantSticks = verb === VERBS.GLOW || (verb === VERBS.SURF && d.sticks), wantCup = verb === VERBS.DRINK;
  if (wantSticks && !d.sticks) {
    d.sticks = [];
    for (const side of ['L', 'R']) {
      const stick = new THREE.Mesh(STICK, STICK_MATS[(d.hash + (side === 'L' ? 0 : 2)) % STICK_MATS.length]);
      stick.name = 'glowstick';
      const hand = body.parts[`hand${side}`];
      stick.position.copy(hand.position); stick.position.y -= 0.02; stick.position.z += 0.1;
      stick.rotation.x = 1.2;
      body.pivots[`elbow${side}`].add(stick); d.sticks.push(stick);
    }
  } else if (!wantSticks && d.sticks) { for (const s of d.sticks) s.parent.remove(s); d.sticks = null; }
  if (wantCup && !d.cup) {
    d.cup = new THREE.Mesh(CUP, CUP_MAT); d.cup.name = 'cup';
    d.cup.position.copy(body.parts.handR.position); d.cup.position.z += 0.08;
    body.pivots.elbowR.add(d.cup);
  } else if (!wantCup && d.cup) { d.cup.parent.remove(d.cup); d.cup = null; }
}

/**
 * The moves, by verb.
 * @param {import('./body.js').Body} body The body. @param {Object} d Its dance record. @param {import('./agent.js').Agent} agent Whose body. @param {number} beat Pulse 0..1.
 * @returns {void}
 */
function pose(body, d, agent, beat) {
  const verb = agent.verb, p = body.pivots, t = d.t, torso = body.parts.torso, head = body.parts.head, g = body.group;
  if (verb === VERBS.SURF) {
    // Face up over the crowd, spread out, riding a slow swell.
    g.rotation.x = -Math.PI / 2;
    g.position.y = agent.position.y + SURF_LIFT + Math.sin(t * 2.2) * 0.12;
    p.armL.rotation.x = -0.4; p.armR.rotation.x = -0.4; p.armL.rotation.z = 1.4; p.armR.rotation.z = -1.4;
    p.legL.rotation.z = 0.4; p.legR.rotation.z = -0.4; p.legL.rotation.x = 0; p.legR.rotation.x = 0;
    return;
  }
  if (verb === VERBS.BEG) {
    if (stagePos) g.rotation.y = Math.atan2(stagePos.x - agent.position.x, stagePos.z - agent.position.z);
    p.armL.rotation.x = -2.0 + Math.sin(t * 5) * 0.15; p.armR.rotation.x = -2.0 + Math.cos(t * 5) * 0.15;
    p.armL.rotation.z = 0.25; p.armR.rotation.z = -0.25;
    g.position.y += beat * 0.12;
    return;
  }
  // Anyone dancing within reach of a surfer holds their arms straight up to carry them.
  const carrying = surferPos && (verb === VERBS.DANCE || verb === VERBS.GLOW) && Math.hypot(agent.position.x - surferPos.x, agent.position.z - surferPos.z) < REACH;
  if (carrying) {
    p.armL.rotation.x = -3.0; p.armR.rotation.x = -3.0; p.armL.rotation.z = 0.15; p.armR.rotation.z = -0.15;
    g.position.y += beat * 0.05;
    return;
  }
  if (verb === VERBS.DJ) {
    head.rotation.x += beat * 0.3;
    p.armR.rotation.x = -1.3 + Math.sin(t * 6) * 0.25; p.armR.rotation.z = -0.3;
    p.armL.rotation.x = -1.0 + Math.cos(t * 4) * 0.2; p.armL.rotation.z = 0.2;
    g.position.y += beat * 0.04;
  } else if (verb === VERBS.FIRE) {
    p.armL.rotation.x = t * 7; p.armR.rotation.x = t * 7 + Math.PI;
    p.armL.rotation.z = 0.5; p.armR.rotation.z = -0.5;
    torso.rotation.z = Math.sin(t * 3.5) * 0.15;
    g.position.y += beat * 0.06;
  } else if (verb === VERBS.SMOKE) {
    p.armR.rotation.x = Math.sin(t * 0.7) > 0.55 ? -2.4 : -0.4; p.armR.rotation.z = -0.3;
  } else if (verb === VERBS.BAR) {
    p.armR.rotation.x = -1.0 + Math.sin(t * 5) * 0.35; p.armL.rotation.x = -0.9;
    head.rotation.x -= 0.15;
  } else if (verb === VERBS.DRINK) {
    p.armR.rotation.x = -2.2; p.armR.rotation.z = -0.35;
    g.position.y += beat * 0.05;
  } else {
    p.armL.rotation.x = -2.5 + Math.sin(t * 4) * 0.35; p.armR.rotation.x = -2.5 + Math.cos(t * 4) * 0.35;
    p.armL.rotation.z = 0.5 + beat * 0.2; p.armR.rotation.z = -0.5 - beat * 0.2;
    p.legL.rotation.x = Math.sin(t * 4) * 0.25; p.legR.rotation.x = -Math.sin(t * 4) * 0.25;
    torso.rotation.z = Math.sin(t * 2.1) * 0.14;
    head.rotation.y = Math.sin(t * 1.3) * 0.4;
    g.position.y += beat * 0.1;
  }
}

/**
 * Dance if the verb says so; put everything back when it stops.
 * @param {import('./body.js').Body} body The body, already posed for the frame.
 * @param {import('./agent.js').Agent} agent Whose body.
 * @param {number} dt Frame seconds.
 * @param {number} [beat] The pulse 0..1; the mixer's or a steady clock when omitted.
 * @returns {boolean} Whether the body is dancing.
 */
export function applyDance(body, agent, dt, beat) {
  const raving = isRaving(agent.verb) && (agent.state !== 'travelling' || agent.verb === VERBS.SURF) && body.lod < 2;
  let d = body.dance;
  if (!raving) { if (d && d.on) end(body, d); return false; }
  if (!d) d = body.dance = { on: false, t: (hash(agent.id) % 100) / 10, hash: hash(agent.id), sticks: null, cup: null, saved: null, toolWas: true };
  if (!d.on) begin(body, d);
  d.t += dt;
  props(body, d, agent.verb);
  pose(body, d, agent, beat === undefined ? pulse(dt) : beat);
  return true;
}

/** Release the shared geometry and materials. Call only on teardown. @returns {void} */
export function disposeDanceShared() {
  STICK.dispose(); CUP.dispose(); CUP_MAT.dispose();
  for (const m of STICK_MATS) m.dispose();
}
