/**
 * @file Visible bodies for inhabitants: posture, gesture, expression, name tag.
 *
 * `bodyBuilder.js` assembles the rounded parts from role and traits; this
 * file makes them live. Walking and working swing the limbs from their joints. Mood shows
 * in posture — exhaustion slumps, cold shivers, fear hunches, loneliness lowers
 * the head — and on the face, which swaps expression texture as the dominant
 * need changes. Between tasks an inhabitant does something with their hands
 * that their temperament would: the curious look around, the volatile shift
 * their weight, the cold-hearted fold their arms. Every pose target is lerped
 * without allocation, so eighteen bodies stay cheap on a phone.
 *
 * @module agents/body
 */

import * as THREE from 'three';
import { buildBody, disposeSharedGeometry } from './bodyBuilder.js';
import { faceTexture, tagTexture, expressionFor, hashId, disposeSkins } from './bodySkin.js';
import { applyGear, disposeGearShared } from './gearBody.js';
import { applyDance } from './bodyDance.js';

/** How far a sleeper's body settles below the spot their feet stand on. @type {number} */
export const SLEEP_DROP = 0.35;
/** Cells past which a name is not drawn at all, and where it starts to fade. */
export const TAG_FAR = 30, TAG_FADE = 22;
/** Reused each frame so the pose costs no allocation. */
const _target = new THREE.Vector3();

/** How fast a pose moves toward its target, per second. @type {number} */
const POSE_RATE = 6;

/**
 * Idle gestures. Each sets pose targets; `weight` reads the agent to decide how
 * likely this temperament is to do it right now.
 * @type {ReadonlyArray<{id: string, hold: number, weight: Function, pose: Object}>}
 */
const GESTURES = Object.freeze([
  { id: 'look', hold: 2.4, weight: (a) => 0.3 + a.traits.curiosity, pose: { headY: 0.7 } },
  { id: 'glance', hold: 1.4, weight: (a) => 0.2 + a.traits.curiosity * 0.6, pose: { headY: -0.55 } },
  { id: 'shift', hold: 1.8, weight: (a) => 0.15 + a.traits.volatility, pose: { lean: 0.06, armLz: 0.15 } },
  { id: 'hips', hold: 2.6, weight: (a) => a.traits.volatility * 0.5 + a.traits.grit * 0.4, pose: { armLx: 0.45, armRx: 0.45, armLz: 0.75, armRz: -0.75 } },
  { id: 'stretch', hold: 2.0, weight: (a) => (1 - a.needs.energy) * 1.4, pose: { armLx: -2.7, armRx: -2.7, back: -0.12 } },
  { id: 'warm', hold: 3.0, weight: (a) => (1 - a.needs.warmth) * 1.8, pose: { armLx: -1.2, armRx: -1.2, armLz: 0.55, armRz: -0.55, back: 0.12 } },
  { id: 'fold', hold: 3.2, weight: (a) => (1 - a.traits.warmth) * 0.8 + a.traits.conviction * 0.5, pose: { armLx: -1.0, armRx: -1.0, armLz: 0.95, armRz: -0.95 } },
  { id: 'scratch', hold: 1.6, weight: (a) => a.traits.guile * 0.7 + (1 - a.traits.conviction) * 0.4, pose: { armRx: -2.9, armRz: -0.3, headZ: 0.14 } },
]);

/** Neutral pose every gesture returns to. */
const NEUTRAL = Object.freeze({ armLx: 0, armRx: 0, armLz: 0, armRz: 0, headY: 0, headZ: 0, lean: 0, back: 0 });

/** Beyond this many cells the small parts hide and faces stop swapping. @type {number} */
export const LOD_DETAIL_DISTANCE = 40;
/** Beyond this many cells limbs and poses freeze; only position and facing update. @type {number} */
export const LOD_STILL_DISTANCE = 70;
/** Part keys that vanish past {@link LOD_DETAIL_DISTANCE}; hands and feet are sub-pixel there. */
const SMALL_PARTS = Object.freeze(['hair', 'hat', 'tool', 'pack', 'satchel', 'quiver', 'belt', 'pauldronL', 'pauldronR', 'coat', 'handL', 'handR', 'footL', 'footR']);

export class Body {
  /**
   * @param {import('./personas.js').Persona} persona Whose body this is.
   */
  constructor(persona) {
    const built = buildBody(persona);
    this.persona = persona;
    this.group = built.group;
    this.group.name = `body:${persona.id}`;
    this.parts = built.parts;
    this.pivots = built.pivots;
    this.materials = built.materials;
    this.faceMaterial = built.faceMaterial;
    this.height = built.height;
    this.headY = built.headY;
    this.stoop = built.stoop;

    const accent = persona.palette[1];
    // Small, depth-tested, and hidden past a distance: a tag is a label, not a billboard.
    this.tagMaterial = new THREE.SpriteMaterial({ map: tagTexture(persona.name, accent), transparent: true, depthTest: true, depthWrite: false });
    this.tag = new THREE.Sprite(this.tagMaterial);
    this.tag.scale.set(0.9, 0.22, 1);
    this.tag.position.y = this.height + 0.22;
    this.tag.renderOrder = 10;
    this.group.add(this.tag);

    /** Selection ring, shown when this agent is the camera subject. */
    this.ringMaterial = new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.56, 20), this.ringMaterial);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.06;
    this.ring.visible = false;
    this.group.add(this.ring);

    this.phase = hashId(persona.id) % 100 / 16;
    this.expression = 'content';
    this.target = { ...NEUTRAL };
    this.pose = { ...NEUTRAL };
    this.gesture = null;
    this.gestureTimer = 1 + (hashId(persona.id) % 40) / 10;
    this.seed = hashId(persona.id) || 1;
    /** Current level of detail: 0 full, 1 small parts hidden, 2 still. */
    this.lod = 0;
    /** How far the body is currently lying below its spot, eased. @type {number} */
    this.sleepDrop = 0;
    /** Whether the director wants this name on screen this frame. @type {boolean} */
    this.tagWanted = true;
  }

  /**
   * Pick the detail tier for this frame from distance to the viewer and
   * show or hide the small parts when the tier crosses the detail line.
   * @param {THREE.Vector3|undefined} lookAt Camera position, if known.
   * @returns {number} Distance to the viewer, or 0 with no viewer.
   */
  applyLod(lookAt) {
    const d = lookAt ? lookAt.distanceTo(this.group.position) : 0;
    const lod = d > LOD_STILL_DISTANCE ? 2 : d > LOD_DETAIL_DISTANCE ? 1 : 0;
    if ((lod > 0) !== (this.lod > 0)) {
      const show = lod === 0;
      for (let i = 0; i < SMALL_PARTS.length; i += 1) {
        const part = this.parts[SMALL_PARTS[i]];
        if (part) part.visible = show;
      }
    }
    this.lod = lod;
    return d;
  }

  /**
   * Cheap deterministic random in 0..1, so idle behaviour is stable per body.
   * @returns {number} Next value.
   */
  rand() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /**
   * Choose an idle gesture weighted by temperament and current needs.
   * @param {import('./agent.js').Agent} agent The agent.
   * @returns {void}
   */
  pickGesture(agent) {
    let total = 0;
    for (const g of GESTURES) total += Math.max(0, g.weight(agent));
    let roll = this.rand() * total;
    for (const g of GESTURES) {
      roll -= Math.max(0, g.weight(agent));
      if (roll <= 0) { this.gesture = g; break; }
    }
    if (!this.gesture) this.gesture = GESTURES[0];
    Object.assign(this.target, NEUTRAL, this.gesture.pose);
    this.gestureTimer = this.gesture.hold;
  }

  /**
   * Pose the body for this frame.
   * @param {import('./agent.js').Agent} agent The agent this body represents.
   * @param {number} dt Frame delta in seconds.
   * @param {THREE.Vector3} [lookAt] Optional point the tag should face.
   * @returns {void}
   */
  update(agent, dt, lookAt) {
    // Asleep: lie down where they stand, feet at the spot, head away from it.
    // The drop eases on its own and is part of the target the body glides to;
    // subtracting it from the glided position would feed back through the next
    // frame's lerp and sink the sleeper further under the ground every frame,
    // by an amount that depends on the frame rate.
    const asleep = Boolean(agent.plan && agent.plan.sleep && agent.state === 'acting');
    this.sleepDrop += ((asleep ? SLEEP_DROP : 0) - this.sleepDrop) * Math.min(1, dt * 4);
    _target.set(agent.position.x, agent.position.y - this.sleepDrop, agent.position.z);
    // Brains tick a few times a second; the body glides between ticks.
    if (this.group.position.distanceToSquared(_target) > 9) this.group.position.copy(_target);
    else this.group.position.lerp(_target, Math.min(1, dt * 10));
    this.group.rotation.y = agent.facing;
    this.group.rotation.x += ((asleep ? -Math.PI * 0.46 : 0) - this.group.rotation.x) * Math.min(1, dt * 4);
    const d = this.applyLod(lookAt);
    this.parts.carry.visible = Boolean(agent.carrying);
    applyGear(this, agent);

    // Far away: position and facing are all anyone can read. Skip the rest.
    if (this.lod < 2) this.animate(agent, dt);
    if (lookAt) {
      this.tag.lookAt(lookAt);
      this.tag.visible = this.tagWanted && !agent.possessed && d < TAG_FAR && d > 1.1;
      this.tagMaterial.opacity = d > TAG_FADE ? Math.max(0, 1 - (d - TAG_FADE) / 8) : 1;
    } else this.tag.visible = this.tagWanted && !agent.possessed;
  }

  /**
   * Limb swing, posture and expression for a body near enough to be read.
   * At the middle tier (`lod === 1`) faces stop swapping and gestures stop
   * being picked; the pose still lerps home so nothing pops when it returns.
   * @param {import('./agent.js').Agent} agent The agent this body represents.
   * @param {number} dt Frame delta in seconds.
   * @returns {void}
   */
  animate(agent, dt) {
    const walking = agent.state === 'travelling';
    const working = agent.state === 'acting' && agent.plan && agent.plan.working;
    const idle = !walking && !working && !agent.possessed && this.lod === 0;
    this.phase += dt * (walking ? 8.5 : working ? 5.0 : 1.4);

    // Face: swap the texture only when the dominant need actually changes.
    if (this.lod === 0) {
      const expression = expressionFor(agent.mood);
      if (expression !== this.expression) {
        this.expression = expression;
        this.faceMaterial.map = faceTexture(this.persona, expression);
        this.faceMaterial.needsUpdate = true;
      }
    }

    // Idle gestures run their hold, then rest a while before the next.
    if (idle) {
      this.gestureTimer -= dt;
      if (this.gestureTimer <= 0) {
        if (this.gesture) { this.gesture = null; Object.assign(this.target, NEUTRAL); this.gestureTimer = 2 + this.rand() * 6 * (1.2 - agent.traits.volatility); }
        else this.pickGesture(agent);
      }
    } else if (this.gesture) { this.gesture = null; Object.assign(this.target, NEUTRAL); this.gestureTimer = 1.5; }

    const k = Math.min(1, dt * POSE_RATE);
    for (const key in this.pose) this.pose[key] += (this.target[key] - this.pose[key]) * k;

    // Locomotion and labour swing the limbs from their joints.
    const swing = walking ? Math.sin(this.phase) * 0.55 : 0;
    const work = working ? Math.sin(this.phase) * 0.9 - 0.7 : 0;
    this.pivots.legL.rotation.x = swing;
    this.pivots.legR.rotation.x = -swing;
    this.pivots.armL.rotation.x = working ? work * 0.4 : -swing * 0.8 + this.pose.armLx;
    this.pivots.armR.rotation.x = working ? work : swing * 0.8 + this.pose.armRx;
    this.pivots.armL.rotation.z = this.pose.armLz;
    this.pivots.armR.rotation.z = this.pose.armRz;

    // Mood in the spine and the head. Exhaustion slumps, fear hunches, cold
    // shivers, loneliness looks at the ground; the elderly always stoop a little.
    // Hair and hat are children of the head, so they follow without help.
    const droop = (1 - agent.needs.energy) * 0.22 + (1 - agent.needs.safety) * 0.1 + this.stoop;
    const shiver = agent.needs.warmth < 0.35 ? Math.sin(this.phase * 9) * 0.02 * (1 - agent.needs.warmth) : 0;
    this.parts.torso.rotation.x = droop + this.pose.back;
    this.parts.torso.rotation.z = this.pose.lean + shiver;
    this.parts.head.position.y = this.headY - droop * 0.4;
    this.parts.head.rotation.x = (1 - agent.needs.belonging) * 0.3 - this.pose.back * 0.5;
    this.parts.head.rotation.y = this.pose.headY;
    this.parts.head.rotation.z = this.pose.headZ + shiver;
    this.group.position.y += walking ? Math.abs(Math.sin(this.phase)) * 0.05 : 0;
    applyDance(this, agent, dt);
  }

  /**
   * Show or hide the selection ring.
   * @param {boolean} on Whether this body is the current subject.
   * @returns {void}
   */
  setSelected(on) {
    this.ring.visible = on;
  }

  /**
   * Hide the whole body, used when the Leader is seeing through its eyes.
   * @param {boolean} visible Whether to draw it.
   * @returns {void}
   */
  setVisible(visible) {
    this.group.visible = visible;
  }

  /**
   * Release this body's GPU resources. Shared geometry and cached skin textures
   * are intentionally left alone; see {@link disposeShared}.
   * @returns {void}
   */
  dispose() {
    if (this.group.parent) this.group.parent.remove(this.group);
    for (const material of this.materials) material.dispose();
    this.ring.geometry.dispose();
    this.ringMaterial.dispose();
    this.tagMaterial.dispose();
  }
}

/**
 * Release the module-level shared resources. Call only on teardown of the
 * whole simulation.
 * @returns {void}
 */
export function disposeShared() {
  disposeSharedGeometry();
  disposeSkins();
  disposeGearShared();
}
