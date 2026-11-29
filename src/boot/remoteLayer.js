/**
 * @file Joins the living world when one is hosted. Probes `/api/world`; with
 * no host the game stays local exactly as before. With one, the snapshot
 * replaces the local session, the society layer becomes a puppet of the
 * stream, the sky follows the host's clock, the Leader-facing verbs go over
 * the wire, and a sign-in bar appears. See `memory/host.md`.
 * @module boot/remoteLayer
 */

import { Session, MEMBERS_MESSAGE } from '../net/session.js';
import { Remote } from '../net/remote.js';
import { applyTick, applyVitals, applyLog, applyEdits, applyState, applyCouncil } from '../net/apply.js';
import { bindRemote } from '../net/bind.js';
import { SignIn } from '../ui/signIn.js';
import { applySave } from '../systems/persistence.js';

/** What a non-owner hears on trying to break or place. @type {string} */
const EDIT_HINT = 'Only the Leader shapes the ground here. Talk to them instead.';

/**
 * Whether an API base is another origin than this page.
 * @param {string} base Candidate origin.
 * @returns {boolean} True when it is absolute and different.
 */
function foreign(base) {
  if (typeof base !== 'string' || !/^https?:\/\//.test(base)) return false;
  try { return new URL(base).origin !== window.location.origin; } catch { return false; }
}

/**
 * Attach to the hosted world, if there is one.
 * @param {Object} deps Live objects.
 * @param {Object} deps.state The persistence state (`world`, `sky`, `settlement`, …).
 * @param {Object} deps.hud The HUD.
 * @param {HTMLElement} deps.root Where the sign-in bar mounts.
 * @param {function(): void} deps.remeshAll Drop every chunk mesh so the snapshot's cells are drawn.
 * @returns {Promise<Object|null>} A handle, or null when the game stays local.
 */
export async function installRemote({ state, hud, root, remeshAll }) {
  const session = new Session('');
  const remote = new Remote(session);
  const info = await remote.probe();
  if (!info.hosted) return null;
  if (foreign(info.base)) session.base = info.base;

  const layer = state.settlement;
  const world = state.world;
  const say = (text) => { if (hud && hud.setStatus) hud.setStatus(text); };
  let applying = false;

  /** Replace the local session with the host's. @returns {Promise<boolean>} Whether it landed. */
  async function sync() {
    const raw = await remote.snapshot();
    if (!raw) return false;
    applying = true;
    try { applySave(raw, state); } finally { applying = false; }
    remeshAll();
    return true;
  }
  if (!(await sync())) return null;

  const bound = bindRemote({ layer, remote, session, hud });
  layer.setRemote({ send: bound.send, locked: () => (session.member ? '' : MEMBERS_MESSAGE) });
  const sky = state.sky;
  if (sky) sky.realTime = false;
  const signIn = new SignIn(root, session);

  // The Leader's own hand on the ground goes to the host; streamed cells do not echo back.
  const setBlock = world.setBlock.bind(world);
  world.setBlock = (x, y, z, id) => {
    const changed = setBlock(x, y, z, id);
    if (changed && !applying && session.owner) remote.act('edit', { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z), id });
    return changed;
  };

  remote.hooks.onEvent = (name, data) => {
    applying = true;
    try {
      if (name === 'tick') {
        applyTick(layer.society, data);
        if (sky && typeof data.phase === 'number' && Math.abs(sky.phase - data.phase) > 0.0005) sky.setTime(data.phase);
        signIn.setViewers(data.viewers || 0);
        document.documentElement.dataset.viewers = String(data.viewers || 0);
        document.documentElement.dataset.ticker = typeof data.ticker === 'string' ? data.ticker : '';
      } else if (name === 'vitals') applyVitals(layer.society, data);
      else if (name === 'log') applyLog(layer.society, data);
      else if (name === 'edits') applyEdits(world, data);
      else if (name === 'state') applyState(layer, data);
      else if (name === 'council' || name === 'hello') applyCouncil(layer.council, layer.society, { session: data.session || null, standing: data.standing });
    } finally { applying = false; }
  };
  remote.hooks.onDrop = () => say('The valley went quiet. Reconnecting…');
  remote.hooks.onOpen = () => { sync().then((okay) => say(okay ? 'Back with the valley.' : 'Reconnected, but the snapshot did not load.')); };
  remote.connect();
  session.refresh();

  for (const hook of ['onSave', 'onLoad', 'onReset']) {
    const button = hud && hud.el ? hud.el.querySelector(`.hud-btn[data-hook="${hook}"]`) : null;
    if (button) button.hidden = true;
  }
  // A watcher has no pack and places nothing: the hotbar and the pack are the Leader's.
  const tools = () => {
    for (const sel of ['.hud-inventory', '.hud-hotbar', '.hud-target']) { const n = hud && hud.el ? hud.el.querySelector(sel) : null; if (n) n.hidden = !session.owner; }
  };
  tools();
  session.listeners.push(tools);
  document.documentElement.dataset.world = 'hosted';
  document.documentElement.dataset.apiBase = session.base;
  say('You are watching the living valley. It goes on whether or not anyone is here.');

  return {
    remote,
    session,
    /** @returns {boolean} Whether this person may break or place. */
    canEdit: () => session.owner,
    editHint: EDIT_HINT,
    /** Leave the wire. @returns {void} */
    dispose() {
      remote.disconnect();
      bound.unbind();
      signIn.dispose();
      world.setBlock = setBlock;
      layer.setRemote(null);
    },
  };
}
