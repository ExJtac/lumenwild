/**
 * @file Installs the autonomous settlement on top of the running world.
 *
 * Kept out of `main.js` deliberately: the renderer bootstrap is already at its
 * line budget, and the society is a self-contained layer that owns its own
 * camera, its own UI and its own update step. `main.js` gains four lines and
 * knows nothing about councils.
 *
 * While this layer is active it takes the camera. The original free-roam player
 * body stops driving, but `Targeting` still raycasts from the camera, so the
 * Leader can break and place cells from whichever viewpoint they are in.
 *
 * @module boot/societyLayer
 */

import * as THREE from 'three';
import { Society, TIME_SCALE } from '../agents/society.js';
import { Council } from '../council/council.js';
import { Director, MODE } from '../camera/director.js';
import { Roster } from '../ui/roster.js';
import { CouncilPanel } from '../ui/councilPanel.js';
import { LifePanel } from '../ui/lifePanel.js';
import { ChronicleView } from '../ui/chronicleView.js';
import { SelfResolver } from '../systems/resolve.js';
import { floorAt } from '../agents/pathfind.js';
import { PHASE } from '../council/voting.js';
import { WorkFx } from '../render/workFx.js';
import { installRave } from '../render/rave.js';
import { TagBudget } from '../render/tags.js';
import { installBeds } from '../render/beds.js';
import { installGuests } from '../render/guests.js';
import { MindLoop } from '../systems/mind.js';
import { installSystems } from './systemsLayer.js';
import { installTown } from './townLayer.js';
import { Bubbles } from '../render/bubbles.js';
import { installPick } from '../camera/pick.js';
import { MapPanel } from '../ui/mapPanel.js';
import { topOf } from '../world/places.js';

/** Real seconds between roster refreshes. @type {number} */
const REFRESH_INTERVAL = 0.35;

/**
 * Stand the settlement up and wire every panel to it.
 *
 * @param {Object} deps Live objects from the bootstrap.
 * @param {import('../world/world.js').World} deps.world The world.
 * @param {import('three').Scene} deps.scene Scene to add bodies to.
 * @param {import('three').PerspectiveCamera} deps.camera Shared camera.
 * @param {HTMLCanvasElement} deps.canvas Input surface.
 * @param {Object} deps.player The free-roam player body, used for the spawn point.
 * @param {Object} deps.targeting Targeting, re-pointed at the active viewpoint.
 * @param {Object} deps.hud The HUD, for status messages.
 * @returns {Object} Layer handle with `update`, `focus`, `drivesCamera` and `dispose`.
 */
export function installSociety({ world, scene, camera, canvas, player, targeting, hud }) {
  const spawn = player && player.position
    ? { x: Math.round(player.position.x), y: Math.round(player.position.y), z: Math.round(player.position.z) }
    : { x: 0, y: 40, z: 0 };

  // Bodies need standable ground on their first tick, so guarantee terrain first.
  world.ensureAround(spawn.x, spawn.z, 3);
  const groundY = floorAt(world, spawn.x, spawn.z, spawn.y);
  const centre = { x: spawn.x, y: groundY >= 0 ? groundY : spawn.y, z: spawn.z };

  // The free-roam body's own controls would fight the director for WASD and
  // would steal pointer lock on the first click, killing drag-look. Retire them.
  if (player && player.controls && typeof player.controls.dispose === 'function') {
    player.controls.enabled = false;
    player.controls.dispose();
  }

  const society = new Society(world, scene, centre);
  const root = document.getElementById('hud') || document.body;

  const panel = new CouncilPanel(root, {
    onDirective: (optionId) => {
      council.castLeaderVote(optionId);
      panel.render();
    },
    onDissent: (action) => {
      council.resolveDissent(action);
      panel.render();
    },
    onFocus: (agentId) => director.setSubject(agentId, MODE.THIRD),
  });

  const fx = new WorkFx(scene);
  /** Reused for each name offered, so the frame allocates nothing. */
  const _tagAt = new THREE.Vector3();
  // The rave: lights, stages and fire every evening, over the same people.
  const rave = installRave({ scene, world, society });
  // The guests: the evening's crowd, instanced, read from the town's crowd when it has one.
  const guests = installGuests({ scene, world, society, crowd: () => (town && town.guests ? town.guests : null) });
  /** Where the beat comes from once the audio layer is up; the rig keeps its own clock until then. @type {?Function} */
  let beatSource = null;

  // Minds: one inhabitant thinks through the model every few seconds. Proposals
  // are recorded for the envelope; with the server off nothing here runs.
  const minds = new MindLoop(society, {
    context: () => systems.mindContext(),
    onProposal: (agent, p) => systems.onProposal(agent, p),
  });

  const council = new Council(society, {
    // A sitting never takes the screen. The chamber button lights up; the
    // Leader opens it if they want to, and the council proceeds either way.
    onOpen: (session) => {
      if (panel.visible) panel.show(session, council);
      roster.councilButton.classList.add('is-live');
      roster.councilButton.textContent = `Council sits: ${session.proposal.title}`;
      if (hud && hud.setStatus) hud.setStatus(`The council convenes: ${session.proposal.title}`);
    },
    onPhase: () => { if (panel.visible) panel.render(); },
    onResolved: (session) => {
      // The ledger measures before the law acts; a mirror gets the host's ledger with the state event.
      if (!remote) { systems.notifyCouncil(session); town.law.onCouncilResolved(session); }
      if (panel.visible) panel.render();
      roster.councilButton.classList.remove('is-live');
      roster.councilButton.textContent = 'Council chamber';
    },
  });

  const director = new Director(camera, canvas, society, {
    onModeChange: (mode, subject) => {
      if (hud && hud.setStatus) {
        hud.setStatus(mode === MODE.OVERSEER
          ? 'Overseeing the settlement.'
          : `${mode === MODE.FIRST ? 'Inhabiting' : 'Watching'} ${subject ? subject.name : 'nobody'}.`);
      }
      repointTargeting();
    },
    onSubjectChange: () => repointTargeting(),
  });

  const roster = new Roster(root, society, {
    onWatch: (id) => director.setSubject(id, MODE.THIRD),
    onPossess: (id) => director.setSubject(id, MODE.FIRST),
    onMode: (mode) => director.setMode(mode),
    onLife: (id) => { systems.concealHall(); life.show(id); },
    onCouncil: () => {
      if (council.session) panel.show(council.session, council);
      else if (hud && hud.setStatus) hud.setStatus('The council has nothing on the floor.');
    },
  });
  const life = new LifePanel(root, society, {
    onWatch: (id) => director.setSubject(id),
    context: () => systems.mindContext(),
    // With the world on the host, words go over the wire and members only.
    send: (agent, text, extra) => (remote ? remote.send(agent, text, extra) : undefined),
    locked: () => (remote && remote.locked ? remote.locked() : ''),
  });
  const chronicle = new ChronicleView(roster.chronicleSlot, society, { onPerson: (id) => life.show(id) });
  const systems = installSystems({ society, council, root, roster, life, hud });
  const town = installTown({ scene, world, society, council, envelope: systems.envelope, fx });

  // The map of the valley: named places, the people as dots, click one to watch them.
  const map = new MapPanel(root, {
    world, society, treasure: town.treasure, camera,
    onPerson: (id) => director.setSubject(id, MODE.THIRD),
    onPlace: (x, z) => director.flyTo(x, z, topOf(world, Math.round(x), Math.round(z), society.settlement.hearth.y + 24).y),
  });
  // Thought bubbles over heads, and a click on anyone opens their Life.
  const bubbles = new Bubbles(scene, camera);
  // Names are budgeted: the subject first, then the nearest, never overlapping.
  const tags = new TagBudget();
  // Beds stand in every home; sleepers put up z's.
  const beds = installBeds({ scene, world, society });
  const heads = society.agents.map((a) => ({ id: a.id, text: '', position: a.position, height: 2, accent: a.persona.palette[1] }));
  const detachPick = installPick(canvas, camera, society, (id) => { director.setSubject(id, MODE.THIRD); systems.concealHall(); life.show(id); });

  /**
   * Keep the placement guard pointed at whatever body the Leader currently is.
   * @returns {void}
   */
  function repointTargeting() {
    if (!targeting) return;
    const subject = director.subject;
    targeting.playerPosition = director.mode === MODE.FIRST && subject ? subject.position : camera.position;
  }
  repointTargeting();

  // Now and then the neediest settles their own need; nothing routes through the Leader.
  const resolver = new SelfResolver(society);
  let refreshTimer = 0;
  /** When the world lives on the host, this is the wire; the layer only presents. @type {?Object} */
  let remote = null;

  /**
   * Advance the settlement, the council and the camera. With a remote world
   * nothing simulates here: bodies follow the stream and the animals amble.
   * @param {number} dt Real frame delta in seconds.
   * @param {number} phase Sky phase, 0..1.
   * @returns {void}
   */
  function update(dt, phase) {
    if (remote) {
      society.pose(dt, camera.position);
      town.fauna.update(dt);
    } else {
      society.update(dt, phase, camera.position);
      minds.update(dt);
      const scaled = dt * TIME_SCALE;
      council.update(scaled);
      systems.update(scaled, phase);
      town.update(dt, scaled);
      resolver.update(scaled);
    }
    fx.update(dt, society);
    rave.update(dt, phase, camera, beatSource ? beatSource() : undefined);
    beds.update(dt, camera, phase);
    guests.update(dt, phase, camera, beatSource ? beatSource() : undefined);
    for (let i = 0; i < heads.length; i += 1) {
      const a = society.agents[i];
      const body = society.bodies.get(a.id);
      heads[i].text = a.mindThought || a.think;
      heads[i].height = body ? body.height : 2;
    }
    bubbles.selectedId = director.subjectId;
    bubbles.update(dt, heads);
    director.update(dt);

    // Whose name is readable this frame: the subject, then whoever is nearest.
    tags.begin(camera);
    for (const a of society.agents) {
      const body = society.bodies.get(a.id);
      if (!body) continue;
      _tagAt.set(a.position.x, a.position.y + (body.height || 2) + 0.3, a.position.z);
      tags.offer(body, _tagAt, a.id === director.subjectId ? 100 : 1);
    }
    if (guests && typeof guests.offerTags === 'function') guests.offerTags(tags);
    tags.commit();

    refreshTimer -= dt;
    if (refreshTimer <= 0) {
      refreshTimer = REFRESH_INTERVAL;
      roster.refresh({ mode: director.mode, subjectId: director.subjectId, standing: council.standing, fauna: town.faunaSummary() });
      map.refresh(REFRESH_INTERVAL, director.subjectId);
      chronicle.refresh();
      life.refresh();
      systems.refresh();
      if (panel.visible && council.session && council.session.phase !== PHASE.RESOLVED) panel.tick();
    }
  }

  return {
    society,
    council,
    director,
    /** @returns {Object} The Leader-facing systems (envelope, hall, assembly), with serialize/restore. */
    get systems() { return systems; },
    /** @returns {Object} The world systems (animals, farm, roads, relations, fire, law), with serialize/restore. */
    get town() { return town; },
    /** @returns {boolean} Whether this layer owns the camera. */
    get drivesCamera() { return true; },
    /** @returns {import('three').Vector3} Point chunk streaming should centre on. */
    get focus() {
      const subject = director.subject;
      return director.mode === MODE.OVERSEER || !subject ? camera.position : subject.position;
    },
    update,
    /** Hand the rig the music's beat. @param {() => number} fn Returns a 0..1 pulse. @returns {void} */
    setBeat(fn) { beatSource = typeof fn === 'function' ? fn : null; },
    /** @returns {number} Guests drawn this frame. */
    get guestsDrawn() { return guests.drawn || 0; },
    /**
     * Become a puppet of a hosted world, or stop being one.
     * @param {?{send: Function, locked: Function}} handle The wire, or null to simulate locally again.
     * @returns {void}
     */
    setRemote(handle) {
      remote = handle || null;
      // A mirror's animals amble for smoothness but must not write the chronicle.
      const mute = () => {};
      town.fauna.log = remote ? mute : (text, data) => society.log.record('event', null, text, data);
      town.fauna.ctx.log = town.fauna.log;
      if (town.guests) town.guests.log = town.fauna.log;
    },
    /** @returns {Object} Serialisable settlement state. */
    serialize: () => ({ society: society.serialize(), council: council.serialize(), systems: systems.serialize(), town: town.serialize() }),
    /**
     * Restore settlement state from a save.
     * @param {Object} raw Previously serialised layer state.
     * @returns {void}
     */
    restore: (raw) => {
      if (!raw) return;
      society.restore(raw.society);
      council.restore(raw.council);
      systems.restore(raw.systems);
      town.restore(raw.town);
    },
    /** Tear the layer down. @returns {void} */
    dispose: () => {
      fx.dispose();
      rave.dispose();
      beds.dispose();
      guests.dispose();
      director.dispose();
      roster.dispose();
      life.dispose();
      chronicle.dispose();
      panel.dispose();
      systems.dispose();
      town.dispose();
      bubbles.dispose();
      map.dispose();
      detachPick();
      society.dispose();
    },
  };
}
