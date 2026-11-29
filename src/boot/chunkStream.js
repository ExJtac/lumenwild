/**
 * @file Chunk streaming for the renderer: generate terrain around a focus,
 * rebuild dirty chunks nearest first under a per-frame budget, prune the far
 * field on a border crossing, and keep the props layer (trees, grass) in
 * step with every mesh that comes and goes. Split out of `main.js` so the
 * bootstrap stays inside its line budget.
 * @module boot/chunkStream
 */

import { CHUNK_X, CHUNK_Z, VIEW_RADIUS } from '../core/constants.js';
import { buildChunkMesh } from '../render/mesher.js';
import { Props, PROP_HIDDEN } from '../render/props.js';
import { stashPruned, replayFresh } from '../systems/persistence.js';

/** Milliseconds of a frame a chunk rebuild may claim. @type {number} */
const MESH_MS = 6;

/**
 * Stand the streamer up.
 * @param {Object} deps Live objects.
 * @param {import('../world/world.js').World} deps.world The world.
 * @param {import('three').Scene} deps.scene Scene the meshes live in.
 * @param {Object} deps.atlas The painted atlas from `buildAtlas`.
 * @returns {{stream: Function, clearMeshes: Function, update: Function, built: number, dispose: Function}} Handle.
 */
export function installChunkStream({ world, scene, atlas }) {
  // Canopy cells are drawn as low-poly crowns and grass by the props layer, not as cubes.
  const props = new Props(scene, world, { atlas });
  let built = 0;
  let lastKey = '';

  /** Detach and free one chunk's mesh and its props. @param {Object} chunk Owning chunk. @returns {void} */
  function dropMesh(chunk) {
    props.drop(chunk);
    if (!chunk.mesh) return;
    scene.remove(chunk.mesh);
    if (typeof chunk.mesh.dispose === 'function') chunk.mesh.dispose();
    chunk.mesh = null;
  }

  /** Free every chunk mesh, leaving the cells intact and dirty. @returns {void} */
  function clearMeshes() {
    world.chunks.forEach((chunk) => { dropMesh(chunk); chunk.dirty = true; });
    props.prune();
    built = 0;
    lastKey = '';
  }

  /** Rebuild one chunk and swap it into the scene. @param {Object} chunk Chunk. @returns {void} */
  function remesh(chunk) {
    dropMesh(chunk);
    const group = buildChunkMesh(world, chunk, atlas, { hidden: PROP_HIDDEN });
    chunk.dirty = false;
    props.rebuild(chunk);
    if (!group) return;
    // Solid ground casts and receives; a water sheet only receives.
    for (const mesh of group.children) { mesh.castShadow = mesh.name === 'opaque'; mesh.receiveShadow = true; }
    chunk.mesh = group;
    scene.add(group);
    built += 1;
  }

  /**
   * Generate what is missing around the focus, rebuild dirty chunks nearest
   * first for at most `MESH_MS` of this frame — always at least one, so
   * streaming still progresses — and prune the far field on a border crossing.
   * @param {{x: number, z: number}} centre Point to stream around.
   * @returns {void}
   */
  function stream(centre) {
    const px = centre.x, pz = centre.z;
    replayFresh(world.ensureAround(px, pz, VIEW_RADIUS));
    const ccx = Math.floor(Math.floor(px) / CHUNK_X), ccz = Math.floor(Math.floor(pz) / CHUNK_Z);
    const key = `${ccx},${ccz}`;
    if (key !== lastKey) {
      lastKey = key;
      stashPruned(world, px, pz, VIEW_RADIUS + 1, world.seed);
      world.prune(px, pz, VIEW_RADIUS + 1);
      props.prune();
    }
    const meshStart = performance.now();
    let meshed = 0;
    while (meshed === 0 || performance.now() - meshStart < MESH_MS) {
      let best = null, bestDist = Infinity;
      for (const chunk of world.chunks.values()) {
        if (!chunk.dirty || !chunk.generated) continue;
        const dx = chunk.cx - ccx, dz = chunk.cz - ccz, dist = dx * dx + dz * dz;
        if (dist >= bestDist) continue;
        bestDist = dist; best = chunk;
      }
      if (!best) return;
      remesh(best); meshed += 1;
    }
  }

  return {
    stream,
    clearMeshes,
    /** Advance the props' sway. @param {number} dt Real seconds. @returns {void} */
    update: (dt) => props.update(dt),
    /** @returns {number} Meshes built since the last clear. */
    get built() { return built; },
    /** Release the props layer. @returns {void} */
    dispose: () => props.dispose(),
  };
}
