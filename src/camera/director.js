/**
 * @file Camera direction: overseeing, watching, or being an inhabitant.
 *
 * Three modes share one camera:
 * - `overseer` — detached. Orbits and flies over the settlement. The default,
 *   because the Leader's normal relationship to the settlement is watching it.
 * - `third` — follows one inhabitant over the shoulder while their own brain
 *   drives them. Watching, not steering.
 * - `first` — through that inhabitant's eyes. Possesses them, so their brain
 *   stands down and the Leader's input drives the body.
 *
 * Every transition is a GSAP tween rather than a cut, including the mode changes,
 * so the relationship between viewpoints stays legible.
 *
 * @module camera/director
 */

import * as THREE from 'three';
import gsap from 'gsap';
import { attachInput } from './directorInput.js';

/** Camera modes. @readonly @enum {string} */
export const MODE = { OVERSEER: 'overseer', THIRD: 'third', FIRST: 'first' };

/** Eye height for first person, in cells. @type {number} */
const EYE = 1.58;

/** Over-the-shoulder offset for third person. @type {THREE.Vector3} */
const SHOULDER = new THREE.Vector3(0, 2.15, -4.4);

const _desired = new THREE.Vector3();
const _look = new THREE.Vector3();
const _offset = new THREE.Vector3();

export class Director {
  /**
   * @param {THREE.PerspectiveCamera} camera The shared camera.
   * @param {HTMLElement} domElement Element that receives input.
   * @param {import('../agents/society.js').Society} society The population.
   * @param {Object} [hooks] Callbacks: { onModeChange, onSubjectChange }.
   */
  constructor(camera, domElement, society, hooks = {}) {
    this.camera = camera;
    this.dom = domElement;
    this.society = society;
    this.hooks = hooks;

    this.mode = MODE.OVERSEER;
    /** @type {string|null} */
    this.subjectId = null;
    this.yaw = 0.6;
    this.pitch = -0.45;
    this.distance = 34;
    /** Overseer focus point, orbited around. */
    this.focus = new THREE.Vector3(society.settlement.hearth.x, society.settlement.hearth.y + 2, society.settlement.hearth.z);
    this.transitioning = false;
    /** True while the broadcast rig places the camera; `update` then leaves it alone. @type {boolean} */
    this.driven = false;

    this.input = { forward: 0, right: 0, up: 0, sprint: false };
    this.dragging = false;
    this.lastPointer = { x: 0, y: 0 };
    this.pointerId = null;

    this.detachInput = attachInput(this);
  }

  /** @returns {import('../agents/agent.js').Agent|null} The current subject. */
  get subject() {
    return this.subjectId ? this.society.byId(this.subjectId) || null : null;
  }

  /**
   * Move through overseer, third and first person in order.
   * @returns {void}
   */
  cycleMode() {
    if (this.mode === MODE.OVERSEER) this.setMode(MODE.THIRD);
    else if (this.mode === MODE.THIRD) this.setMode(MODE.FIRST);
    else this.setMode(MODE.OVERSEER);
  }

  /**
   * Change camera mode, picking a subject if one is needed.
   * @param {string} mode One of {@link MODE}.
   * @returns {void}
   */
  setMode(mode) {
    if (mode !== MODE.OVERSEER && !this.subject) {
      const first = this.society.council[0] || this.society.agents[0];
      if (!first) return;
      this.subjectId = first.id;
    }
    const previous = this.mode;
    this.mode = mode;

    // Only first person takes the body over; third person is watching.
    this.society.possess(mode === MODE.FIRST ? this.subjectId : null);
    this.society.setSubject(mode === MODE.OVERSEER ? null : this.subjectId);
    for (const [id, body] of this.society.bodies) {
      body.setVisible(!(mode === MODE.FIRST && id === this.subjectId));
    }

    if (previous !== mode) {
      this.transitioning = true;
      gsap.killTweensOf(this);
      gsap.to(this, {
        duration: 0.85, ease: 'power2.inOut',
        distance: mode === MODE.THIRD ? 5.2 : mode === MODE.FIRST ? 0 : 34,
        pitch: mode === MODE.FIRST ? 0 : mode === MODE.THIRD ? -0.16 : -0.45,
        onComplete: () => { this.transitioning = false; },
      });
    }
    if (this.hooks.onModeChange) this.hooks.onModeChange(mode, this.subject);
  }

  /**
   * Focus a specific inhabitant, keeping the current mode where sensible.
   * @param {string} id Agent id.
   * @param {string} [mode] Optional mode to switch to.
   * @returns {void}
   */
  setSubject(id, mode) {
    if (!this.society.byId(id)) return;
    this.subjectId = id;
    this.setMode(mode || (this.mode === MODE.OVERSEER ? MODE.THIRD : this.mode));
    if (this.hooks.onSubjectChange) this.hooks.onSubjectChange(this.subject);
  }

  /**
   * Step to the next or previous inhabitant.
   * @param {number} delta +1 or -1.
   * @returns {void}
   */
  stepSubject(delta) {
    const agents = this.society.agents;
    if (!agents.length) return;
    const index = agents.findIndex((a) => a.id === this.subjectId);
    const next = agents[(((index < 0 ? 0 : index) + delta) + agents.length) % agents.length];
    this.setSubject(next.id, this.mode === MODE.OVERSEER ? MODE.THIRD : this.mode);
  }

  /**
   * Drive the camera, and the possessed body when in first person.
   * @param {number} dt Frame delta in seconds.
   * @returns {void}
   */
  update(dt) {
    if (this.driven) return;
    const subject = this.subject;

    if (this.mode === MODE.OVERSEER) {
      const speed = (this.input.sprint ? 46 : 18) * dt;
      if (this.input.forward || this.input.right || this.input.up) {
        _offset.set(this.input.right, 0, -this.input.forward).normalize();
        const cos = Math.cos(this.yaw);
        const sin = Math.sin(this.yaw);
        this.focus.x += (_offset.x * cos - _offset.z * sin) * speed;
        this.focus.z += (_offset.x * sin + _offset.z * cos) * speed;
        this.focus.y += this.input.up * speed;
      }
      _desired.set(
        this.focus.x + Math.sin(this.yaw) * Math.cos(this.pitch) * this.distance,
        this.focus.y - Math.sin(this.pitch) * this.distance,
        this.focus.z + Math.cos(this.yaw) * Math.cos(this.pitch) * this.distance,
      );
      this.camera.position.lerp(_desired, this.transitioning ? 0.16 : 1);
      this.camera.lookAt(this.focus);
      return;
    }

    if (!subject) { this.setMode(MODE.OVERSEER); return; }

    if (this.mode === MODE.FIRST) {
      // Possessed: the Leader walks the body with the same keys.
      this.driveSubject(subject, dt);
      _desired.set(subject.position.x, subject.position.y + EYE, subject.position.z);
      this.camera.position.lerp(_desired, this.transitioning ? 0.2 : 1);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.set(this.pitch, this.yaw, 0);
      return;
    }

    // Third person: orbit the subject's shoulder, they drive themselves.
    _offset.copy(SHOULDER).multiplyScalar(Math.max(0.6, this.distance / 5.2));
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    _desired.set(
      subject.position.x + (_offset.x * cos - _offset.z * sin),
      subject.position.y + _offset.y - this.pitch * 4,
      subject.position.z + (_offset.x * sin + _offset.z * cos),
    );
    this.camera.position.lerp(_desired, 1 - Math.pow(0.001, dt));
    _look.set(subject.position.x, subject.position.y + 1.35, subject.position.z);
    this.camera.lookAt(_look);
  }

  /**
   * Move a possessed body from the Leader's input.
   * @param {import('../agents/agent.js').Agent} subject The possessed inhabitant.
   * @param {number} dt Frame delta in seconds.
   * @returns {void}
   */
  driveSubject(subject, dt) {
    if (!this.input.forward && !this.input.right) return;
    const speed = (this.input.sprint ? 6.4 : 3.6) * dt;
    _offset.set(this.input.right, 0, -this.input.forward).normalize();
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    const dx = (_offset.x * cos - _offset.z * sin) * speed;
    const dz = (_offset.x * sin + _offset.z * cos) * speed;
    subject.stepBy(dx, dz);
    subject.facing = Math.atan2(dx, dz);
  }

  /**
   * Fly the overseer camera to look down on a spot, leaving any subject behind.
   * @param {number} x World X. @param {number} z World Z. @param {number} [y] Ground height to hover over.
   * @returns {void}
   */
  flyTo(x, z, y = this.focus.y) {
    if (this.mode !== MODE.OVERSEER) this.setMode(MODE.OVERSEER);
    this.transitioning = true;
    gsap.killTweensOf(this.focus);
    gsap.to(this.focus, { duration: 1.1, ease: 'power2.inOut', x, y: y + 2, z, onComplete: () => { this.transitioning = false; } });
  }

  /**
   * Remove every listener this director installed.
   * @returns {void}
   */
  dispose() {
    gsap.killTweensOf(this);
    gsap.killTweensOf(this.focus);
    this.detachInput();
  }
}
