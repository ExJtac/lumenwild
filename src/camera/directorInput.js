/**
 * @file Keyboard, pointer and wheel input for the camera director.
 *
 * Pure listener plumbing: every handler reads and writes the director's own
 * fields (`input`, `yaw`, `pitch`, `distance`) and calls its mode methods, so
 * the director stays the single owner of camera state. Split out so the
 * director file holds only camera logic.
 *
 * @module camera/directorInput
 */

import { MODE } from './director.js';

/**
 * Keyboard handling. Movement keys, mode cycling, and subject stepping.
 * @param {import('./director.js').Director} d The director.
 * @param {boolean} down Whether the key went down.
 * @param {KeyboardEvent} event The event.
 * @returns {void}
 */
function handleKey(d, down, event) {
  // Typing into a panel must never steer the camera.
  const tag = event.target && event.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (event.target && event.target.isContentEditable)) return;
  const code = event.code;
  const value = down ? 1 : 0;
  if (code === 'KeyW' || code === 'ArrowUp') d.input.forward = value;
  else if (code === 'KeyS' || code === 'ArrowDown') d.input.forward = -value;
  else if (code === 'KeyA' || code === 'ArrowLeft') d.input.right = -value;
  else if (code === 'KeyD' || code === 'ArrowRight') d.input.right = value;
  else if (code === 'Space') d.input.up = value;
  else if (code === 'KeyC') d.input.up = -value;
  else if (code === 'ShiftLeft' || code === 'ShiftRight') d.input.sprint = down;
  else if (down && code === 'Tab') { event.preventDefault(); d.cycleMode(); }
  else if (down && code === 'BracketRight') d.stepSubject(1);
  else if (down && code === 'BracketLeft') d.stepSubject(-1);
  else if (down && code === 'Escape' && d.mode !== MODE.OVERSEER) d.setMode(MODE.OVERSEER);
  else return;
  if (down && (code === 'Space' || code === 'Tab')) event.preventDefault();
}

/**
 * Attach every listener the director needs.
 * @param {import('./director.js').Director} d The director; must expose `dom`.
 * @returns {() => void} Detach function that removes every listener installed.
 */
export function attachInput(d) {
  const onKeyDown = (e) => handleKey(d, true, e);
  const onKeyUp = (e) => handleKey(d, false, e);

  const onPointerDown = (event) => {
    if (d.pointerId !== null) return;
    d.pointerId = event.pointerId;
    d.dragging = true;
    d.lastPointer.x = event.clientX;
    d.lastPointer.y = event.clientY;
  };
  const onPointerMove = (event) => {
    if (!d.dragging || event.pointerId !== d.pointerId) return;
    const dx = event.clientX - d.lastPointer.x;
    const dy = event.clientY - d.lastPointer.y;
    d.lastPointer.x = event.clientX;
    d.lastPointer.y = event.clientY;
    d.yaw -= dx * 0.005;
    d.pitch = Math.max(-1.45, Math.min(1.45, d.pitch - dy * 0.005));
  };
  const onPointerUp = (event) => {
    if (event.pointerId !== d.pointerId) return;
    d.pointerId = null;
    d.dragging = false;
  };
  const onWheel = (event) => {
    if (d.mode !== MODE.OVERSEER) return;
    event.preventDefault();
    d.distance = Math.max(8, Math.min(120, d.distance + Math.sign(event.deltaY) * 3.5));
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  d.dom.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  d.dom.addEventListener('wheel', onWheel, { passive: false });

  return () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    d.dom.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    d.dom.removeEventListener('wheel', onWheel);
  };
}
