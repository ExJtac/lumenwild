/**
 * @file Cell targeting: the reusable selection highlight plus break and place.
 * Casts from the camera every frame, parks a single reused `LineSegments` box
 * on the struck cell, and commits edits to the world through veto-able hooks.
 * @module interaction/targeting
 */

import * as THREE from 'three';
import gsap from 'gsap';
import {
  CHUNK_Y,
  MAT,
  MATERIALS,
  PLAYER_AABB,
  REACH,
  isSolid,
  isLiquid,
} from '../core/constants.js';
import { castVoxel } from './raycast.js';

/** Outward inflation of the highlight box, in cells, to beat z-fighting. */
const HIGHLIGHT_INFLATE = 1.006;
/** Highlight line colour. */
const HIGHLIGHT_COLOR = 0xf2f6ff;
/** Opacity the highlight settles at once a cell is targeted. */
const HIGHLIGHT_OPACITY = 0.92;
/** Seconds the highlight takes to fade in or out. */
const HIGHLIGHT_FADE = 0.12;
/** Render order, so the outline draws after opaque chunk geometry. */
const HIGHLIGHT_ORDER = 3;
/** Shrink applied to the player box so merely touching a cell is not a hit. */
const AABB_EPSILON = 1e-3;

/**
 * Aims at world cells from the camera and edits them.
 *
 * `hooks.onBreak(id, x, y, z)` and `hooks.onPlace(id, x, y, z)` are consulted
 * before the world is touched; returning exactly `false` from either vetoes the
 * edit, which is how an empty inventory blocks a placement. Any other return
 * value (including `undefined`) lets the edit through.
 */
export class Targeting {
  /**
   * @param {import('../world/world.js').World} world World to read and edit.
   * @param {THREE.Camera} camera Camera the ray is cast from.
   * @param {THREE.Scene} scene Scene the highlight is added to.
   * @param {{ onBreak?: Function, onPlace?: Function, getPlayerPosition?: Function,
   *           playerPosition?: THREE.Vector3 }} [hooks] Callbacks and player source.
   */
  constructor(world, camera, scene, hooks = {}) {
    /** @type {import('../world/world.js').World} */
    this.world = world;
    /** @type {THREE.Camera} */
    this.camera = camera;
    /** @type {THREE.Scene} */
    this.scene = scene;
    /** @type {Object} */
    this.hooks = hooks || {};

    /** Material id placed by {@link Targeting#placeBlock}. @type {number} */
    this.selectedMaterial = MAT.LOAM;

    /**
     * Player feet position used to refuse self-trapping placements. Assign a
     * `THREE.Vector3` (or any `{x, y, z}`) here, or supply `hooks.playerPosition`
     * / `hooks.getPlayerPosition()`. When none is set the camera is used.
     * @type {?THREE.Vector3}
     */
    this.playerPosition = hooks.playerPosition || null;

    /**
     * Current aim, rewritten in place each {@link Targeting#update}.
     * @type {{ hit: boolean, x: number, y: number, z: number, face: number,
     *          normal: number[], distance: number, material: number, name: string }}
     */
    this.target = {
      hit: false, x: 0, y: 0, z: 0, face: 0,
      normal: [0, 0, 0], distance: 0, material: MAT.VOID, name: '',
    };

    this._origin = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._feet = new THREE.Vector3();
    this._visible = false;

    const box = new THREE.BoxGeometry(HIGHLIGHT_INFLATE, HIGHLIGHT_INFLATE, HIGHLIGHT_INFLATE);
    this._geometry = new THREE.EdgesGeometry(box);
    box.dispose();
    this._material = new THREE.LineBasicMaterial({
      color: HIGHLIGHT_COLOR,
      transparent: true,
      opacity: 0,
      depthTest: true,
      depthWrite: false,
      fog: false,
    });

    /** Reused selection outline. @type {THREE.LineSegments} */
    this.highlight = new THREE.LineSegments(this._geometry, this._material);
    this.highlight.name = 'lumenwild-highlight';
    this.highlight.renderOrder = HIGHLIGHT_ORDER;
    this.highlight.frustumCulled = false;
    this.highlight.matrixAutoUpdate = false;
    this.highlight.visible = false;
    this.scene.add(this.highlight);
  }

  /**
   * Re-casts from the camera and moves or hides the highlight.
   * Safe to call every frame; it allocates nothing per call.
   * @returns {boolean} True when a cell is currently targeted.
   */
  update() {
    this.camera.getWorldPosition(this._origin);
    this.camera.getWorldDirection(this._dir);

    const hit = castVoxel(this.world, this._origin, this._dir, REACH);
    const t = this.target;

    if (!hit || !hit.hit) {
      t.hit = false;
      t.material = MAT.VOID;
      t.name = '';
      this._setHighlightVisible(false);
      return false;
    }

    t.hit = true;
    t.x = hit.x;
    t.y = hit.y;
    t.z = hit.z;
    t.face = hit.face;
    t.normal[0] = hit.normal[0];
    t.normal[1] = hit.normal[1];
    t.normal[2] = hit.normal[2];
    t.distance = hit.distance;
    t.material = this.world.getBlock(hit.x, hit.y, hit.z);
    t.name = MATERIALS[t.material] ? MATERIALS[t.material].name : '';

    this.highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    this.highlight.updateMatrix();
    this._setHighlightVisible(true);
    return true;
  }

  /**
   * Removes the targeted cell, after letting `hooks.onBreak` veto it.
   * @returns {boolean} True when the world actually changed.
   */
  breakBlock() {
    const t = this.target;
    if (!t.hit) return false;

    const id = this.world.getBlock(t.x, t.y, t.z);
    if (id === MAT.VOID || !isSolid(id)) return false;

    const { onBreak } = this.hooks;
    if (typeof onBreak === 'function' && onBreak(id, t.x, t.y, t.z) === false) return false;

    this.world.setBlock(t.x, t.y, t.z, MAT.VOID);
    t.material = MAT.VOID;
    t.name = MATERIALS[MAT.VOID].name;
    return true;
  }

  /**
   * Places {@link Targeting#selectedMaterial} against the targeted face.
   * Refuses cells that are out of the world, already occupied, or that would
   * intersect the player AABB, and lets `hooks.onPlace` veto before committing.
   * @returns {boolean} True when the world actually changed.
   */
  placeBlock() {
    const t = this.target;
    if (!t.hit) return false;

    const id = this.selectedMaterial;
    if (id === MAT.VOID || !MATERIALS[id]) return false;

    const x = t.x + t.normal[0];
    const y = t.y + t.normal[1];
    const z = t.z + t.normal[2];
    if (y < 0 || y >= CHUNK_Y) return false;

    const existing = this.world.getBlock(x, y, z);
    if (existing !== MAT.VOID && !isLiquid(existing)) return false;

    if (isSolid(id) && this._intersectsPlayer(x, y, z)) return false;

    const { onPlace } = this.hooks;
    if (typeof onPlace === 'function' && onPlace(id, x, y, z) === false) return false;

    this.world.setBlock(x, y, z, id);
    return true;
  }

  /**
   * Frees the highlight geometry, material and scene node.
   * @returns {void}
   */
  dispose() {
    gsap.killTweensOf(this._material);
    if (this.highlight && this.highlight.parent) this.highlight.parent.remove(this.highlight);
    if (this._geometry) this._geometry.dispose();
    if (this._material) this._material.dispose();
    this._geometry = null;
    this._material = null;
    this.highlight = null;
    this.hooks = {};
    this.playerPosition = null;
  }

  /**
   * Fades the highlight in or out, tweening only on an actual state change.
   * @param {boolean} visible Desired visibility.
   * @returns {void}
   * @private
   */
  _setHighlightVisible(visible) {
    if (!this.highlight || this._visible === visible) return;
    this._visible = visible;
    gsap.killTweensOf(this._material);
    if (visible) {
      this.highlight.visible = true;
      gsap.to(this._material, {
        opacity: HIGHLIGHT_OPACITY,
        duration: HIGHLIGHT_FADE,
        ease: 'power2.out',
        overwrite: true,
      });
      return;
    }
    gsap.to(this._material, {
      opacity: 0,
      duration: HIGHLIGHT_FADE,
      ease: 'power2.in',
      overwrite: true,
      onComplete: () => {
        if (this.highlight) this.highlight.visible = false;
      },
    });
  }

  /**
   * Resolves the player's feet position into the reused scratch vector.
   * @returns {THREE.Vector3} Scratch vector holding the feet position.
   * @private
   */
  _resolvePlayerFeet() {
    const explicit = this.playerPosition
      || (typeof this.hooks.getPlayerPosition === 'function' ? this.hooks.getPlayerPosition() : null)
      || this.hooks.playerPosition;
    if (explicit && Number.isFinite(explicit.x)) {
      return this._feet.set(explicit.x, explicit.y, explicit.z);
    }
    this.camera.getWorldPosition(this._feet);
    this._feet.y -= PLAYER_AABB.eye;
    return this._feet;
  }

  /**
   * Tests a unit cell against the player collision box.
   * @param {number} x Cell X in world coords.
   * @param {number} y Cell Y in world coords.
   * @param {number} z Cell Z in world coords.
   * @returns {boolean} True when the cell would overlap the player.
   * @private
   */
  _intersectsPlayer(x, y, z) {
    const feet = this._resolvePlayerFeet();
    const hw = PLAYER_AABB.width / 2 - AABB_EPSILON;
    const hd = PLAYER_AABB.depth / 2 - AABB_EPSILON;
    const minY = feet.y + AABB_EPSILON;
    const maxY = feet.y + PLAYER_AABB.height - AABB_EPSILON;
    return (
      feet.x - hw < x + 1 && feet.x + hw > x
      && minY < y + 1 && maxY > y
      && feet.z - hd < z + 1 && feet.z + hd > z
    );
  }
}
