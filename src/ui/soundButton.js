/**
 * @file The sound button: one toggle for an ordinary visitor, bottom left
 * beside the curtain's eye. Off until they say so, remembered after. The
 * broadcast hides it (CSS) and keeps its own sound on.
 * @module ui/soundButton
 */

import { el } from './dom.js';

/**
 * Install the button.
 * @param {HTMLElement} root Where it mounts.
 * @param {Object} audio The audio handle from `installAudio`.
 * @returns {{node: HTMLElement, refresh: Function, dispose: Function}} Handle.
 */
export function installSoundButton(root, audio) {
  const button = el('button', 'sound-btn', '');
  button.type = 'button';
  /** Say what it does next. @returns {void} */
  const refresh = () => {
    const on = audio.enabled;
    button.textContent = on ? '🔊' : '🔈';
    button.title = on ? `Sound on${audio.nowPlaying ? ` · ${audio.nowPlaying}` : ''} (click to mute)` : 'Sound off (click for the music and the valley)';
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  };
  const onClick = () => { audio.setEnabled(!audio.enabled); refresh(); };
  button.addEventListener('click', onClick);
  root.append(button);
  refresh();
  const timer = setInterval(refresh, 2000);
  return {
    node: button, refresh,
    /** Remove it. @returns {void} */
    dispose() { clearInterval(timer); button.removeEventListener('click', onClick); button.remove(); },
  };
}
