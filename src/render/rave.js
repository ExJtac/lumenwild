/**
 * @file The rave renderer: stands the light rig and the furniture up over
 * the stages whenever the party is live — the evening window, or anyone
 * still at it after — and takes them down when the last dancer stops.
 * Fades in and out over two seconds with GSAP; places everything from the
 * hearth and the ground under each spot, on the built platform when the
 * settlement has raised one and floating at the platform's height when it
 * has not; feeds the beat, the surfer and the stage to the bodies so
 * dancers, lights and flames move together. Confetti when someone goes up
 * over the crowd and when the night runs past closing.
 *
 * @module render/rave
 */

import gsap from 'gsap';
import { ravePlanned, raveLive, STAGES, BAR, VERBS, spotAt, DEFAULT_BPM } from '../agents/rave.js';
import { topOf, solidTop } from '../world/places.js';
import { SEA_LEVEL, isLiquid, isSolid } from '../core/constants.js';
import { RaveLights } from './raveLights.js';
import { RaveProps } from './raveProps.js';
import { setBeat, setSurfer, setStage } from '../agents/bodyDance.js';

/** Seconds the rig takes to fade in or out. @type {number} */
export const FADE_SECONDS = 2;
/** Real seconds between attempts to re-place while any column is still a guess. @type {number} */
export const REPLACE_EVERY = 2;
/** Cells a stage may sit from the hearth's own ground before it is refused. @type {number} */
export const SANE_DROP = 12;

/**
 * Stand the rave up.
 * @param {Object} deps Live objects.
 * @param {import('three').Scene} deps.scene The scene.
 * @param {import('../world/world.js').World} deps.world The world, for ground heights.
 * @param {import('../agents/society.js').Society} deps.society The people and the hearth.
 * @returns {{update: Function, dispose: Function, lights: RaveLights, props: RaveProps, fade: {alpha: number}, on: boolean, after: boolean, surfer: Object|null, stages: Array}} Handle.
 */
export function installRave({ scene, world, society }) {
  const lights = new RaveLights(scene);
  const props = new RaveProps(scene);
  const fade = { alpha: 0 };
  const handle = { lights, props, fade, on: false, after: false, surfer: null, stages: [], skipped: [], guessed: false, update, dispose };
  let clock = 0, placedSig = '', placedAt = -Infinity;

  /**
   * The standing height over a column, and whether the column was really
   * there to read. A chunk the viewer has not streamed yet, or one that is
   * open water, cannot be trusted: `solidTop` answers from the terrain
   * function or the hearth's own ground instead, so nothing is ever placed
   * under the map. `real` is false for those, and the rig re-places itself
   * once the true column arrives.
   * @param {number} x World X. @param {number} z World Z.
   * @returns {{y: number, real: boolean}} Standing height and whether it is known.
   */
  const groundAt = (x, z) => {
    const h = society.settlement.hearth;
    const cx = Math.round(x), cz = Math.round(z);
    const top = topOf(world, cx, cz, h.y + 14);
    return { y: solidTop(world, cx, cz, h.y + 14, h.y - 1) + 1, real: top.y >= SEA_LEVEL && !isLiquid(top.id) };
  };

  /** Which stages and the bar are built, as a string. @returns {string} Signature. */
  const signature = () => [...STAGES.map((s) => s.id), BAR.id].map((id) => (society.settlement.built.has(id) ? '1' : '0')).join('');

  /**
   * Whether a platform is genuinely standing at a spot, asked of the cells
   * rather than of the settlement's word. The stage coordinates have moved
   * while the world kept running, so a save can carry a `built` flag whose
   * cells were laid somewhere else entirely; believing the flag would hang
   * the decks in mid-air over bare ground.
   * @param {{x: number, z: number}} c The platform's centre column.
   * @param {number} groundY The standing height of the ground beside it.
   * @param {{height: number}} st The stage.
   * @returns {boolean} True when solid cells really reach platform height.
   */
  const standing = (c, groundY, st) => {
    const x = Math.round(c.x), z = Math.round(c.z), top = Math.round(groundY) + st.height - 1;
    for (let dy = -1; dy <= 1; dy += 1) if (isSolid(world.getBlock(x, top + dy, z))) return true;
    return false;
  };

  /**
   * Whether a placed stage can honestly be drawn: above the sea and within
   * a sane drop of the settlement's own ground. Anything else would hang
   * the rig under the map, so it is left out entirely.
   * @param {Object} st A placed stage.
   * @param {number} ground The hearth's standing height.
   * @returns {boolean} True when it is safe to draw.
   */
  const sane = (st, ground) => st.floor.y >= SEA_LEVEL && st.top.y >= SEA_LEVEL
    && Math.abs(st.floor.y - ground) <= SANE_DROP && Math.abs(st.top.y - ground) <= SANE_DROP + st.height;

  /** Place the rig from the hearth and the ground. @returns {void} */
  function place() {
    const h = society.settlement.hearth, built = society.settlement.built;
    let guessed = false;
    const all = STAGES.map((st, i) => {
      const c = spotAt(h, st), f = spotAt(h, st.floor);
      const g = groundAt(c.x, c.z), gf = groundAt(f.x, f.z);
      if (!g.real || !gf.real) guessed = true;
      // On the platform when the cells are really there; on the ground when
      // the settlement only claims them; at the height it will stand at
      // when nobody has built it yet.
      const raised = standing(c, gf.y, st);
      const claimed = built.has(st.id);
      const topY = raised || claimed ? g.y : g.y + st.height;
      return { id: st.id, main: i === 0, size: st.size, height: st.height, raised, top: { x: c.x, y: topY, z: c.z }, floor: { x: f.x, y: gf.y, z: f.z, radius: st.floor.radius } };
    });
    const b = spotAt(h, BAR), gb = groundAt(b.x, b.z);
    if (!gb.real) guessed = true;
    handle.stages = all.filter((st) => sane(st, h.y));
    handle.skipped = all.filter((st) => !sane(st, h.y)).map((st) => st.id);
    handle.guessed = guessed;
    const bar = gb.y - 1 >= SEA_LEVEL && Math.abs(gb.y - h.y) <= SANE_DROP ? { x: b.x, y: gb.y - 1, z: b.z, length: BAR.length } : null;
    lights.place(handle.stages);
    props.place(handle.stages, bar, h);
    setStage(handle.stages[0] ? handle.stages[0].top : null);
    placedSig = signature();
    placedAt = clock;
  }

  /** Whether anyone is dancing right now. @returns {boolean} True for any dance verb. */
  const anyDancing = () => society.agents.some((a) => a.verb === VERBS.DANCE || a.verb === VERBS.GLOW);

  /**
   * One frame.
   * @param {number} dt Frame seconds.
   * @param {number} phase Sky phase 0..1.
   * @param {import('three').Camera} [camera] The viewer, unused for now.
   * @param {number} [beat] The mixer's pulse 0..1; a steady clock when omitted.
   * @returns {void}
   */
  function update(dt, phase, camera, beat) {
    clock += dt;
    const want = raveLive(society, phase);
    if (want !== handle.on) {
      handle.on = want;
      if (want && placedSig !== signature()) place();
      gsap.killTweensOf(fade);
      gsap.to(fade, { alpha: want ? 1 : 0, duration: FADE_SECONDS, ease: 'power2.inOut' });
    } else if (want && placedSig !== signature()) place();
    // A spot placed off a guess — an unstreamed chunk, open water — is
    // placed again as soon as the true column arrives, so the rig walks
    // itself onto the real ground instead of standing where it guessed.
    else if (want && handle.guessed && clock - placedAt >= REPLACE_EVERY) place();
    let b = beat;
    if (b === undefined) { const period = 60 / DEFAULT_BPM; b = 1 - ((clock % period) / period); }
    if (handle.on) setBeat(b);

    // The afterparty: live past closing. Confetti the moment it begins with dancers still on.
    const after = handle.on && !ravePlanned(society, phase);
    if (after && !handle.after && handle.stages[0] && anyDancing()) props.confetti(handle.stages[0].floor);
    handle.after = after;
    // A surfer: whoever is up over the crowd; confetti as they go up.
    let surfer = null;
    for (const a of society.agents) if (a.verb === VERBS.SURF) { surfer = a; break; }
    if (surfer && !handle.surfer && handle.stages[0]) props.confetti(handle.stages[0].floor);
    handle.surfer = surfer;
    setSurfer(surfer ? surfer.position : null);

    if (fade.alpha > 0.001 || handle.on) {
      lights.update(dt, b, fade.alpha, { after, surfing: Boolean(surfer) });
      props.update(dt, b, clock, fade.alpha, society.agents);
    } else { lights.group.visible = false; props.group.visible = false; }
  }

  /** Take everything down. @returns {void} */
  function dispose() {
    gsap.killTweensOf(fade);
    setSurfer(null); setStage(null);
    lights.dispose();
    props.dispose();
  }

  return handle;
}
