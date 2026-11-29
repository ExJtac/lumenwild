/**
 * @file Bootstrap for Lumenwild. Builds the renderer, scene, sky, world, player,
 * targeting, inventory, lumen field and HUD; streams chunk meshes around the
 * player under a per-frame budget; wires break and place to mouse and touch; and
 * drives the animation loop, the autosave hooks and the optional lore bridge. It
 * all runs inside one guarded call, so a fatal fault is reported in `#loader`.
 * @module main
 */

import * as THREE from 'three';
import gsap from 'gsap';
import { MAT, MATERIALS } from './core/constants.js';
import { World } from './world/world.js';
import { findSpawn, readSeed } from './spawn.js';
import { buildAtlas } from './render/textures.js';
import { Sky } from './render/sky.js';
import { installLighting } from './render/lighting.js';
import { installChunkStream } from './boot/chunkStream.js';
import { Player } from './player/player.js';
import { Targeting } from './interaction/targeting.js';
import { Inventory } from './systems/inventory.js';
import { LumenField } from './systems/lumen.js';
import { Hud } from './ui/hud.js';
import { saveGame, loadGame, clearSave, applySave } from './systems/persistence.js';
import { describeRegion } from './systems/lore.js';
import { installSociety } from './boot/societyLayer.js';
import { installRemote } from './boot/remoteLayer.js';
import { Welcome } from './ui/welcome.js';
import { installCurtain } from './ui/curtain.js';
import { installBroadcast, broadcastRequested } from './broadcast/broadcast.js';
import { installAudio, soundRemembered } from './audio/audio.js';
import { installSoundButton } from './ui/soundButton.js';

/* Longest simulated step in seconds, and meshes that must exist before the
   loader is dismissed. */
const MAX_DELTA = 0.05, READY_MESHES = 9;
/* Seconds between FPS readouts and surroundings scans, then the scan's
   half-extent and stride, in cells, around the player. */
const FPS_INTERVAL = 0.5, SAMPLE_INTERVAL = 0.5, SAMPLE_RADIUS = 5, SAMPLE_STEP = 2;
/* Touch: pixels of travel still read as a tap, and the tap length in
   milliseconds that breaks a cell rather than placing one. */
const TAP_SLOP = 14, TAP_MS = 400;
/* Fly-in lift in cells and duration in seconds, then the camera's field of view
   in degrees with near and far planes in cells; the far plane clears the sky's
   star shell so the night never clips. */
const INTRO_LIFT = 26, INTRO_SECONDS = 2.6, FOV = 72, NEAR_PLANE = 0.1, FAR_PLANE = 500;
/** Shown when the optional lore service declines to answer. @type {string} */
const QUIET_LORE = 'The archive is quiet. No answer comes back across the wire.';

/** Write a visible failure message into the loader. @param {*} err Thrown value. @returns {void} */
function reportFailure(err) {
  console.error('Lumenwild: bootstrap failed', err);
  const loader = document.getElementById('loader');
  if (!loader) return;
  loader.hidden = false; loader.style.opacity = '1';
  loader.textContent = 'Lumenwild could not start: ' + (err && err.message ? err.message : 'unknown error');
}

/** Build and run the whole session. Called once, under a guard. @returns {void} */
function bootstrap() {
  const canvas = document.getElementById('viewport');
  if (!canvas) throw new Error('missing #viewport canvas');
  const loader = document.getElementById('loader');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', display: 'block' });

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, true);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, window.innerWidth / window.innerHeight, NEAR_PLANE, FAR_PLANE);
  const sky = new Sky(scene);
  sky.follow(camera);
  const lighting = installLighting({ renderer, scene, sky, camera });

  const seed = readSeed();
  const world = new World(seed);
  const atlas = buildAtlas({ anisotropy: renderer.capabilities.getMaxAnisotropy() });
  const chunks = installChunkStream({ world, scene, atlas });
  const inventory = new Inventory(), lumen = new LumenField(0);
  const player = new Player(world, camera, canvas, findSpawn(world));

  /** Reused HUD target record, so the frame loop allocates nothing. */
  const targetInfo = { hit: false, id: MAT.VOID, x: 0, y: 0, z: 0 };
  /** Reused lumen context, rewritten each frame instead of reallocated. */
  const lumenCtx = { nearLumen: 0, phase: 0 };
  /** Distinct material ids around the player, refilled by each scan. @type {number[]} */
  const nearbyMaterials = [];
  /** Proxy tweened by the fly-in, added to the camera height each frame. */
  const intro = { lift: INTRO_LIFT };
  let nearLumen = 0, ready = false;
  let lastTime = 0, fpsFrames = 0, fpsElapsed = 0, sampleTimer = 0;
  let tapId = -1, tapX = 0, tapY = 0, tapAt = 0;

  const targeting = new Targeting(world, camera, scene, {
    playerPosition: player.position,
    onBreak: (id) => {
      if (MATERIALS[id] && MATERIALS[id].yield) inventory.add(MATERIALS[id].yield, 1);
      if (id === MAT.LUMEN) lumen.deposit(1);
      return true;
    },
    onPlace: (id) => {
      const key = MATERIALS[id] ? MATERIALS[id].yield : null;
      if (key && inventory.take(key, 1)) return true;
      hud.setStatus('No ' + (key || 'material') + ' left to place.');
      return false;
    },
  });

  /** Live session handed to the persistence layer. */
  const state = { world, player, inventory, lumen, sky };
  const hud = new Hud('#hud', {
    onSelectMaterial: (id) => { targeting.selectedMaterial = id; },
    onSave: () => hud.setStatus(saveGame(state) ? 'Session saved.' : 'Could not save, storage is unavailable.'),
    onLoad: () => {
      const raw = loadGame();
      if (!raw) { hud.setStatus('Nothing saved to restore.'); return; }
      chunks.clearMeshes();
      hud.setStatus(applySave(raw, state) ? 'Session restored.' : 'Nothing saved to restore.');
    },
    onReset: () => {
      clearSave(); chunks.clearMeshes(); world.dispose();
      for (const key of Object.keys(inventory.counts)) delete inventory.counts[key];
      lumen.charge = 0; sky.setTime(0.3);
      player.respawn(findSpawn(world));
      hud.setStatus('The Lumenwild begins again.');
    },
    onAsk: () => { ask(); },
  });
  targeting.selectedMaterial = hud.selected;

  // The settlement takes the camera from here; the free-roam body stands down.
  const settlement = installSociety({ world, scene, camera, canvas, player, targeting, hud });
  state.settlement = settlement;
  // `?broadcast=1`: the unattended camera for the 24/7 stream takes the lens and the cards go away.
  // Sound: music at half and the valley's own noises over it; on for the broadcast, a choice for a visitor.
  const onAir = broadcastRequested(window.location.search, window.location.hash);
  const audio = installAudio({ society: settlement.society, camera, world, sky, town: settlement.town }, { enabled: onAir || soundRemembered() });
  const broadcast = onAir
    ? installBroadcast({ settlement, world, camera, root: document.getElementById('hud') || document.body, audio }) : null;
  if (!onAir) installSoundButton(document.getElementById('hud') || document.body, audio);
  settlement.setBeat(() => audio.beat);
  // If a world is hosted, this session becomes a window onto it; otherwise it stays local.
  let remote = null;
  const hudRoot = document.getElementById('hud') || document.body;
  installRemote({ state, hud, root: hudRoot, remeshAll: () => chunks.clearMeshes() })
    .then((handle) => { remote = handle; welcome.refresh(); });
  // A newcomer is told what this is, once; the "?" brings it back.
  const welcome = new Welcome(hudRoot);
  installCurtain(hudRoot);

  /** The point terrain streams around: the settlement's focus, else the free body. @returns {import('three').Vector3} Focus. */
  const focus = () => (settlement ? settlement.focus : player.position);

  /** Scan the cells around the active viewpoint for lumen proximity and lore context. @returns {void} */
  function sampleSurroundings() {
    const p = focus();
    const px = Math.floor(p.x), py = Math.floor(p.y), pz = Math.floor(p.z);
    let count = 0;
    nearbyMaterials.length = 0;
    for (let dy = -SAMPLE_RADIUS; dy <= SAMPLE_RADIUS; dy += SAMPLE_STEP) {
      for (let dz = -SAMPLE_RADIUS; dz <= SAMPLE_RADIUS; dz += SAMPLE_STEP) {
        for (let dx = -SAMPLE_RADIUS; dx <= SAMPLE_RADIUS; dx += SAMPLE_STEP) {
          const id = world.getBlock(px + dx, py + dy, pz + dz);
          if (id === MAT.VOID) continue;
          if (id === MAT.LUMEN) count += 1;
          if (nearbyMaterials.indexOf(id) === -1) nearbyMaterials.push(id);
        }
      }
    }
    nearLumen = count;
  }

  /** Ask the optional lore service about this region; it never throws. @returns {void} */
  function ask() {
    const p = focus();
    describeRegion({ seed: world.seed, x: p.x, y: p.y, z: p.z, materials: nearbyMaterials, phase: sky.phase })
      .then((result) => hud.showLore(result && result.text ? result.text : QUIET_LORE));
  }

  /** Apply one edit and report it. @param {boolean} breaking Break, else place. @returns {void} */
  function edit(breaking) {
    if (remote && !remote.canEdit()) { hud.setStatus(remote.editHint); return; }
    const changed = breaking ? targeting.breakBlock() : targeting.placeBlock();
    if (changed) hud.setStatus(breaking ? 'Cell taken.' : 'Cell placed.');
  }

  /** Dismiss the loader and start the opening camera fly-in. @returns {void} */
  function revealWorld() {
    ready = true;
    gsap.to(intro, { lift: 0, duration: INTRO_SECONDS, ease: 'power3.out' });
    if (!loader) return;
    gsap.to(loader, { opacity: 0, duration: 0.5, onComplete: () => { loader.hidden = true; } });
  }

  /** One frame: simulate, stream, refresh the HUD and render.
   * @param {number} now Timestamp from `requestAnimationFrame`. @returns {void} */
  function frame(now) {
    window.requestAnimationFrame(frame);
    const dt = lastTime === 0 ? 0.016 : Math.min(MAX_DELTA, (now - lastTime) / 1000);
    lastTime = now;

    sky.update(dt);
    settlement.update(dt, sky.phase);
    if (broadcast) broadcast.update(dt);
    audio.update(dt);
    if (intro.lift !== 0) camera.position.y += intro.lift;
    chunks.stream(focus());
    chunks.update(dt);
    sampleTimer -= dt;
    if (sampleTimer <= 0) { sampleTimer = SAMPLE_INTERVAL; sampleSurroundings(); }
    lumenCtx.nearLumen = nearLumen; lumenCtx.phase = sky.phase;
    lumen.update(dt, lumenCtx);

    targeting.update();
    const t = targeting.target;
    targetInfo.hit = t.hit; targetInfo.id = t.material;
    targetInfo.x = t.x; targetInfo.y = t.y; targetInfo.z = t.z;
    hud.setTarget(targetInfo); hud.setInventory(inventory.counts);
    hud.setLumen(lumen.ratio); hud.setPhase(sky.phase);

    fpsFrames += 1; fpsElapsed += dt;
    if (fpsElapsed >= FPS_INTERVAL) { hud.setFps(fpsFrames / fpsElapsed); fpsFrames = 0; fpsElapsed = 0; }
    if (!ready && chunks.built >= READY_MESHES) revealWorld();
    lighting.update(focus(), dt);
    renderer.render(scene, camera);
  }

  /** Match the renderer and camera to the viewport. @returns {void} */
  function onResize() {
    const width = window.innerWidth, height = Math.max(1, window.innerHeight);
    camera.aspect = width / height; camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, true);
  }

  /** Short tap breaks, longer press places. @param {PointerEvent} e Lifted pointer. @returns {void} */
  function endTap(e) {
    if (e.pointerId !== tapId) return;
    tapId = -1;
    if (e.type !== 'pointerup' || Math.hypot(e.clientX - tapX, e.clientY - tapY) > TAP_SLOP) return;
    edit(e.timeStamp - tapAt < TAP_MS);
  }

  canvas.addEventListener('mousedown', (e) => {
    if (!player.controls || !player.controls.enabled) return;
    if (e.button === 0 || e.button === 2) edit(e.button === 0);
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || tapId !== -1) return;
    tapId = e.pointerId; tapX = e.clientX; tapY = e.clientY; tapAt = e.timeStamp;
  });
  window.addEventListener('pointerup', endTap);
  window.addEventListener('pointercancel', endTap);
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  // A hosted world is saved by the host; a local one here, so a refresh is not a new world.
  window.addEventListener('beforeunload', () => { if (!remote) saveGame(state); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && !remote) saveGame(state);
  });

  const saved = loadGame(); if (saved) { chunks.clearMeshes(); applySave(saved, state); }
  onResize(); hud.setStatus('Click to look. Left click breaks, right click places.');
  window.requestAnimationFrame(frame);
}

try {
  bootstrap();
} catch (err) {
  reportFailure(err);
}
