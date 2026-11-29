/**
 * @file The broadcast: an unattended camera operator for a 24/7 stream.
 *
 * Switched on by `?broadcast=1` (or `?tv=1`, `#broadcast`). The operator's
 * cards go away, the on-air panels come up — the cast card, the full log,
 * the story strip, the LIVE chip — and the director's chair takes the
 * camera: it scores what is happening, plans two alternating beats (a
 * person, then the valley), and flies them with eased blends. Nobody at the
 * keyboard can touch it: every key, click, wheel and drag is swallowed
 * before anything else sees it, so a stray hand on the streaming machine
 * cannot knock the stream off. For a machine that runs for days there is a
 * screen wake lock, a stall watchdog and a periodic reload.
 *
 * @module broadcast/broadcast
 */

import { HIDDEN_CLASS } from '../ui/curtain.js';
import { allPlaces } from '../world/places.js';
import { rivalsOf } from '../agents/relationsQuery.js';
import { Interest, BREAKING, HALF_LIFE, weightOf, participants } from './interest.js';
import { Rig } from './shots.js';
import { Planner } from './planner.js';
import { Overlay } from './overlay.js';
import { Stories } from './stories.js';
import { CastCard } from './castCard.js';
import { LogPanel } from './logPanel.js';
import { Strip } from './strip.js';
import { GuestCard } from './guestCard.js';
import { Ticker, tickerFromUrl } from './ticker.js';

/** Hours between full reloads, taken at a shot boundary. @type {number} */
const RELOAD_HOURS = 8;
/** Real seconds the valley's clock may stand still before the page reloads. @type {number} */
const STALL_SECONDS = 180;
/** Real seconds between panel refreshes and between place rescans. */
const PANEL_INTERVAL = 0.25, PLACES_TTL = 90;
/** Real seconds a narrator's line steers the chair toward its person. @type {number} */
const TALE_HOLD = 75;
/** Chronicle weight at or above which a line runs on the strip. @type {number} */
const STRIP_FLOOR = 4;
/** Every input event swallowed while broadcasting. @type {ReadonlyArray<string>} */
export const SWALLOWED = Object.freeze(['keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchmove', 'touchend']);

/**
 * Whether the page asked for the broadcast.
 * @param {string} [search] `location.search`.
 * @param {string} [hash] `location.hash`.
 * @returns {boolean} True for `?broadcast=1`, `?tv=1` or `#broadcast`.
 */
export function broadcastRequested(search = '', hash = '') {
  if (/^#broadcast$/i.test(hash || '')) return true;
  try {
    const q = new URLSearchParams(search || '');
    return ['1', 'true', 'on'].includes(String(q.get('broadcast') || q.get('tv') || '').toLowerCase());
  } catch { return false; }
}

/**
 * How two people stand to each other, for the space between their cards.
 * @param {Object|null} rel The relations system.
 * @param {Object} a One person. @param {Object} b The other.
 * @returns {string} "partners", "rivals", "friends", "wary of each other", "strangers".
 */
export function relationLine(rel, a, b) {
  if (!a || !b) return '';
  if (rel && rel.partnerOf && rel.partnerOf(a) === b) return 'partners';
  if (rel && rel.rivalries && rivalsOf(rel, a).some((r) => r === b || r.id === b.id)) return 'rivals';
  const mutual = Math.min(a.opinions[b.id] || 0, b.opinions[a.id] || 0);
  if (mutual > 0.35) return 'friends';
  if (mutual < -0.2) return 'wary of each other';
  return 'neighbours';
}

/**
 * Stand the broadcast up.
 * @param {Object} deps Live objects.
 * @param {Object} deps.settlement The society layer handle (`society`, `council`, `director`, `town`).
 * @param {import('../world/world.js').World} deps.world The world.
 * @param {import('three').PerspectiveCamera} deps.camera The shared camera.
 * @param {HTMLElement} deps.root Where the graphics mount.
 * @param {Object} [deps.audio] The audio handle, for the cut's whoosh and the song on the strip.
 * @returns {{update: Function, dispose: Function, rig: Rig, planner: Planner, interest: Interest, stories: Stories}} Handle.
 */
export function installBroadcast({ settlement, world, camera, root, audio = null }) {
  const { society, council, director } = settlement;
  const town = settlement.town || null;
  document.body.classList.add('broadcast', HIDDEN_CLASS);
  try { localStorage.setItem('lumenwild.welcomed', '1'); } catch { /* private mode */ }

  // Hands off: nothing a person does at this machine reaches the page.
  const swallow = (e) => { e.stopImmediatePropagation(); if (e.cancelable && e.type !== 'wheel') e.preventDefault(); };
  for (const type of SWALLOWED) window.addEventListener(type, swallow, { capture: true, passive: type === 'wheel' || type.startsWith('touch') });
  if (typeof director.detachInput === 'function') director.detachInput();

  let clock = 0, placesAt = -Infinity, places = [];
  const placeList = () => {
    if (clock - placesAt > PLACES_TTL) {
      placesAt = clock;
      try { places = allPlaces({ world, settlement: society.settlement, treasure: town ? town.treasure : null }); } catch { places = []; }
    }
    return places;
  };
  const relations = () => (town ? town.relations || null : null);
  const fauna = () => (town && town.faunaSummary ? town.faunaSummary() : '');
  const viewers = () => Number(document.documentElement.dataset.viewers || 0);

  const interest = new Interest(society, 0);
  const rig = new Rig(camera, society, world);
  const stories = new Stories(society, { places: placeList, relations, council, fauna });
  /** The narrator's latest line about a person, while it is fresh. @type {?Object} */
  let tale = null;
  const guestCrowd = () => (town && town.guests ? town.guests : null);
  const planner = new Planner({ interest, society, council, places: placeList, story: () => (tale && clock - tale.seen < TALE_HOLD ? tale : null), guests: guestCrowd });
  const overlay = new Overlay(root, society, { address: window.location.host });
  const cast = new CastCard(root, society, { relations });
  const guestCard = new GuestCard(root);
  const log = new LogPanel(root, society);
  const strip = new Strip(root, society, { fauna, viewers, music: () => (audio ? audio.nowPlaying : ''), guests: () => settlement.guestsDrawn || 0 });
  const ticker = new Ticker(root, tickerFromUrl(window.location.search));

  rig.adopt(director);
  director.driven = true;
  let panelTimer = 0, breaking = null;
  let lastElapsed = society.elapsed, stillFor = 0;
  const bootAt = Date.now();

  /** Put a shot on. @param {boolean} [cut] Hard transition. @returns {void} */
  const roll = (cut = false) => {
    if (rig.shot) interest.charge(rig.shot.ids, clock);
    const shot = planner.next(clock);
    rig.start(shot, cut);
    if (audio) audio.cue(cut ? 'stinger' : 'whoosh', null, cut ? 1 : 0.6, cut);
    director.subjectId = shot.subject || null;
    society.setSubject(shot.subject || null);
    const a = shot.subject ? society.byId(shot.subject) : null, b = shot.other ? society.byId(shot.other) : null;
    cast.show(shot.guests ? [] : shot.ids, a && b ? relationLine(relations(), a, b) : '');
    if (shot.guests) guestCard.show(shot.guests, shot.spot || ''); else guestCard.hide();
  };

  let lock = null;
  /** Keep the screen awake for the capture. @returns {void} */
  const wake = () => {
    if (!navigator.wakeLock || document.visibilityState !== 'visible') return;
    navigator.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => { lock = null; });
  };
  wake();
  document.addEventListener('visibilitychange', wake);

  /**
   * One frame of direction.
   * @param {number} dt Frame seconds.
   * @returns {void}
   */
  function update(dt) {
    clock += dt;
    const fresh = interest.ingest(clock);
    for (const m of fresh) {
      if (m.weight >= BREAKING && (!breaking || m.weight > breaking.weight)) breaking = m;
      if (m.weight >= STRIP_FLOOR && m.kind !== 'thought') strip.push({ text: m.text, who: m.who[0] || null, kind: m.kind, at: society.elapsed, priority: m.weight / 3 });
    }
    if (breaking && (breaking.covered || clock - breaking.at > HALF_LIFE)) breaking = null;
    for (const u of stories.update(clock)) {
      strip.push(u);
      if (u.who && u.priority >= 2) tale = { ...u, seen: clock };
    }

    if (!rig.shot || rig.done) roll();
    else if (breaking && planner.shouldCut(breaking, rig.shot, rig.elapsed)) roll(true);
    rig.update(dt);

    // The valley's clock standing still on a hosted world means the wire is dead.
    if (society.elapsed !== lastElapsed) { lastElapsed = society.elapsed; stillFor = 0; } else stillFor += dt;
    const hosted = document.documentElement.dataset.world === 'hosted';
    if (hosted && stillFor > STALL_SECONDS) window.location.reload();
    if (rig.done && Date.now() - bootAt > RELOAD_HOURS * 3600 * 1000) window.location.reload();

    panelTimer -= dt;
    if (panelTimer <= 0) {
      panelTimer = PANEL_INTERVAL;
      overlay.refresh({ shot: rig.shot, hosted, viewers: viewers() });
      cast.refresh(clock);
      log.refresh(rig.shot ? rig.shot.ids : []);
      strip.refresh(clock);
      ticker.refresh(document.documentElement.dataset.ticker || '');
    }
  }

  return {
    rig, planner, interest, stories, ticker, update,
    /** Give the camera back and take the graphics down. @returns {void} */
    dispose() {
      for (const type of SWALLOWED) window.removeEventListener(type, swallow, { capture: true });
      document.removeEventListener('visibilitychange', wake);
      if (lock) lock.release().catch(() => {});
      rig.dispose();
      overlay.dispose(); cast.dispose(); guestCard.dispose(); log.dispose(); strip.dispose(); ticker.dispose();
      director.driven = false;
      document.body.classList.remove('broadcast', HIDDEN_CLASS);
    },
  };
}

export { weightOf, participants };
