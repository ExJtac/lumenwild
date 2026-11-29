/**
 * @file Click an inhabitant to select them. A click is a pointer-down and
 * pointer-up within a few pixels; drags are the director's business.
 * @module camera/pick
 */

import * as THREE from 'three';

/** Pixels of movement past which a press is a drag, not a click. @type {number} */
const SLOP = 6;

const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();

/**
 * Install click-to-select on the canvas.
 * @param {HTMLElement} dom Input surface.
 * @param {THREE.Camera} camera The camera.
 * @param {import('../agents/society.js').Society} society The population, for bodies.
 * @param {(id: string) => void} onPick Called with the clicked inhabitant's id.
 * @returns {() => void} Detach function.
 */
export function installPick(dom, camera, society, onPick) {
  let downX = 0, downY = 0, downId = null;
  const onDown = (e) => { downId = e.pointerId; downX = e.clientX; downY = e.clientY; };
  const onUp = (e) => {
    if (e.pointerId !== downId) return;
    downId = null;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > SLOP) return;
    _ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    _ray.setFromCamera(_ndc, camera);
    let best = null, bestD = Infinity;
    for (const [id, body] of society.bodies) {
      if (!body.group.visible) continue;
      const hits = _ray.intersectObject(body.group, true);
      if (hits.length && hits[0].distance < bestD) { bestD = hits[0].distance; best = id; }
    }
    if (best) onPick(best);
  };
  dom.addEventListener('pointerdown', onDown);
  dom.addEventListener('pointerup', onUp);
  return () => { dom.removeEventListener('pointerdown', onDown); dom.removeEventListener('pointerup', onUp); };
}
