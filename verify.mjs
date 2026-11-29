/**
 * @file Strict headless verification harness for Lumenwild.
 *
 * Imports the real engine modules and asserts their observable contracts.
 * Every check prints `PASS` or `FAIL`; the process exits non-zero when any
 * check fails. No module is stubbed except `localStorage`, which Node does not
 * provide and which `systems/persistence.js` legitimately requires.
 *
 * Run with: `node verify.mjs`
 * @module verify
 */

import * as THREE from 'three';

import {
  CHUNK_X,
  CHUNK_Y,
  CHUNK_Z,
  CHUNK_VOLUME,
  cellIndex,
  MAT,
  MATERIALS,
  FACE,
  FACE_NORMALS,
  PLAYER_AABB,
  SEA_LEVEL,
  VIEW_RADIUS,
  isSolid,
} from './src/core/constants.js';
import { Chunk } from './src/world/chunk.js';
import { World } from './src/world/world.js';
import { surfaceHeight, generateChunk } from './src/world/generator.js';
import { sweepMove } from './src/player/physics.js';
import { castVoxel } from './src/interaction/raycast.js';
import { Sky } from './src/render/sky.js';
import { LumenField } from './src/systems/lumen.js';
import { saveGame, loadGame, applySave, clearSave } from './src/systems/persistence.js';

/* ------------------------------------------------------------------ *
 * Minimal harness
 * ------------------------------------------------------------------ */

/** Seed used by every deterministic check. @type {number} */
const SEED = 1337;

/** Names of checks that failed. @type {string[]} */
const failures = [];

/** Sequential check counter, for readable output. @type {number} */
let counter = 0;

/**
 * Throw when a condition does not hold.
 * @param {*} condition Truthy value to require.
 * @param {string} message Explanation used as the failure reason.
 * @returns {void}
 */
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * Throw unless two values are strictly equal.
 * @param {*} actual Observed value.
 * @param {*} expected Required value.
 * @param {string} message Context for the failure message.
 * @returns {void}
 */
function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

/**
 * Throw unless two numbers agree within a tolerance.
 * @param {number} actual Observed value.
 * @param {number} expected Required value.
 * @param {number} tolerance Largest accepted absolute difference.
 * @param {string} message Context for the failure message.
 * @returns {void}
 */
function assertClose(actual, expected, tolerance, message) {
  assert(Number.isFinite(actual), `${message}: ${String(actual)} is not finite`);
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`${message}: expected ${expected} +/- ${tolerance}, got ${actual}`);
  }
}

/**
 * Run one named check, reporting PASS or FAIL and never throwing onward.
 * @param {string} name Human-readable check name.
 * @param {function(): (void|string)} body Check body; may return a detail note.
 * @returns {void}
 */
function check(name, body) {
  counter += 1;
  const label = `${String(counter).padStart(2, '0')}. ${name}`;
  try {
    const note = body();
    console.log(`PASS  ${label}${note ? ` -- ${note}` : ''}`);
  } catch (err) {
    failures.push(name);
    console.log(`FAIL  ${label} -- ${err && err.message ? err.message : String(err)}`);
  }
}

/* ------------------------------------------------------------------ *
 * Support
 * ------------------------------------------------------------------ */

/**
 * Install an in-memory `localStorage` so persistence can be exercised in Node.
 * Node 20 ships no Web Storage, and `systems/persistence.js` correctly treats
 * its absence as "saving unavailable", which would make the round trip vacuous.
 * @returns {void}
 */
function installLocalStorage() {
  if (typeof globalThis.localStorage !== 'undefined') return;
  const store = new Map();
  const shim = {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(String(k)); },
    clear: () => { store.clear(); },
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: shim, writable: true, configurable: true,
  });
}

/** Materials the generator grows above ground; not counted by `surfaceHeight`. */
const FOLIAGE = new Set([MAT.CANOPY, MAT.EMBERWOOD]);

/**
 * Topmost solid *terrain* cell of a column, skipping foliage, matching the
 * documented contract of `surfaceHeight` ("Foliage is not counted").
 * @param {World} world Loaded world.
 * @param {number} x World X.
 * @param {number} z World Z.
 * @returns {number} Integer Y, or -1 when the column holds no terrain.
 */
function topSolidTerrain(world, x, z) {
  for (let y = CHUNK_Y - 1; y >= 0; y -= 1) {
    const id = world.getBlock(x, y, z);
    if (id === MAT.VOID || id === MAT.TIDEWATER) continue;
    if (FOLIAGE.has(id)) continue;
    if (isSolid(id)) return y;
  }
  return -1;
}

/** Independent chunk-coordinate maths, written out rather than imported. */
const chunkOf = (n, size) => Math.floor(n / size);
/** Independent chunk-local maths, written out rather than imported. */
const localOf = (n, size) => ((n % size) + size) % size;

/**
 * A synthetic world exposing only `getBlock`, for collision and ray tests that
 * need exactly-known geometry rather than procedural terrain.
 * @param {function(number, number, number): number} fn Cell lookup.
 * @returns {{ getBlock: function(number, number, number): number }} Voxel source.
 */
const stubWorld = (fn) => ({ getBlock: (x, y, z) => fn(Math.floor(x), Math.floor(y), Math.floor(z)) });

installLocalStorage();

console.log('Lumenwild verification harness');
console.log(`seed=${SEED} chunk=${CHUNK_X}x${CHUNK_Y}x${CHUNK_Z} volume=${CHUNK_VOLUME} sea=${SEA_LEVEL}`);
console.log('');

/* ------------------------------------------------------------------ *
 * Shared world
 * ------------------------------------------------------------------ */

const world = new World(SEED);
const fresh = world.ensureAround(0, 0, 2);
world.ensureAround(-40, -40, 1);

/* ------------------------------------------------------------------ *
 * 1. Terrain generates non-empty chunks and is deterministic
 * ------------------------------------------------------------------ */

check('terrain generates non-empty chunks', () => {
  assert(fresh.length > 0, 'ensureAround generated no chunks');
  let inspected = 0;
  for (const chunk of world.chunks.values()) {
    assert(chunk.generated, `chunk ${chunk.cx},${chunk.cz} was never generated`);
    assert(!chunk.isEmpty(), `chunk ${chunk.cx},${chunk.cz} is entirely void`);
    assertEqual(chunk.cells.length, CHUNK_VOLUME, `chunk ${chunk.cx},${chunk.cz} cell count`);
    let solid = 0;
    for (let i = 0; i < chunk.cells.length; i += 1) {
      const id = chunk.cells[i];
      assert(id < MATERIALS.length, `chunk ${chunk.cx},${chunk.cz} holds unknown material ${id}`);
      if (id !== MAT.VOID) solid += 1;
    }
    assert(solid > CHUNK_X * CHUNK_Z, `chunk ${chunk.cx},${chunk.cz} has only ${solid} filled cells`);
    inspected += 1;
  }
  return `${inspected} chunks, all non-empty, materials in range`;
});

check('terrain is deterministic for a fixed seed', () => {
  const a = new World(SEED);
  const b = new World(SEED);
  a.ensureAround(0, 0, 1);
  b.ensureAround(0, 0, 1);
  assertEqual(b.chunks.size, a.chunks.size, 'chunk count differs between equal-seed worlds');

  let compared = 0;
  for (const [key, chunkA] of a.chunks) {
    const chunkB = b.chunks.get(key);
    assert(chunkB, `chunk ${key} missing from the second world`);
    for (let i = 0; i < CHUNK_VOLUME; i += 1) {
      if (chunkA.cells[i] !== chunkB.cells[i]) {
        throw new Error(`chunk ${key} cell ${i}: ${chunkA.cells[i]} vs ${chunkB.cells[i]}`);
      }
    }
    compared += 1;
  }

  // Generation order must not matter: a chunk built alone must equal the same
  // chunk built as part of a sweep.
  const lone = new Chunk(3, -2);
  generateChunk(lone, SEED);
  const viaWorld = new World(SEED);
  viaWorld.ensureAround(3 * CHUNK_X, -2 * CHUNK_Z, 0);
  const peer = viaWorld.getChunk(3, -2);
  assert(peer, 'chunk 3,-2 was not generated');
  for (let i = 0; i < CHUNK_VOLUME; i += 1) {
    if (lone.cells[i] !== peer.cells[i]) {
      throw new Error(`order-dependence at chunk 3,-2 cell ${i}`);
    }
  }

  // A different seed must actually produce different terrain.
  const other = new World(SEED + 1);
  other.ensureAround(0, 0, 0);
  const mine = world.getChunk(0, 0);
  const theirs = other.getChunk(0, 0);
  let differs = false;
  for (let i = 0; i < CHUNK_VOLUME && !differs; i += 1) {
    if (mine.cells[i] !== theirs.cells[i]) differs = true;
  }
  assert(differs, 'seed is ignored: a different seed produced identical terrain');

  return `${compared} chunks byte-identical, order-independent, seed-sensitive`;
});

/* ------------------------------------------------------------------ *
 * 2. surfaceHeight agrees with the topmost solid terrain cell
 * ------------------------------------------------------------------ */

check('surfaceHeight matches the topmost solid terrain cell (200+ columns)', () => {
  let columns = 0;
  let negatives = 0;
  const bad = [];

  for (const chunk of world.chunks.values()) {
    for (let lz = 0; lz < CHUNK_Z; lz += 1) {
      for (let lx = 0; lx < CHUNK_X; lx += 1) {
        const wx = chunk.cx * CHUNK_X + lx;
        const wz = chunk.cz * CHUNK_Z + lz;
        const claimed = surfaceHeight(SEED, wx, wz);
        const actual = topSolidTerrain(world, wx, wz);
        columns += 1;
        if (wx < 0 || wz < 0) negatives += 1;
        if (claimed !== actual && bad.length < 6) bad.push(`(${wx},${wz}) claimed ${claimed} actual ${actual}`);
        else if (claimed !== actual) bad.push('...');

        // The cell above the surface must never be solid terrain.
        const above = world.getBlock(wx, claimed + 1, wz);
        if (isSolid(above) && !FOLIAGE.has(above) && bad.length < 8) {
          bad.push(`(${wx},${wz}) solid ${MATERIALS[above].name} above surface ${claimed}`);
        }
      }
    }
  }

  assert(columns >= 200, `only ${columns} columns tested, need 200+`);
  assert(negatives > 0, 'no negative-coordinate columns were covered');
  assertEqual(bad.length, 0, `surfaceHeight disagreements [${bad.slice(0, 8).join('; ')}]`);
  return `${columns} columns (${negatives} with a negative coordinate) all agree`;
});

/* ------------------------------------------------------------------ *
 * 3. Negative world coordinates resolve to the correct chunk and cell
 * ------------------------------------------------------------------ */

check('negative world coordinates resolve to the correct chunk and cell', () => {
  // Hand-checked anchors, so a matching-but-wrong formula cannot pass.
  const anchors = [
    { w: -1, size: CHUNK_X, chunk: -1, local: 15 },
    { w: -16, size: CHUNK_X, chunk: -1, local: 0 },
    { w: -17, size: CHUNK_X, chunk: -2, local: 15 },
    { w: -32, size: CHUNK_X, chunk: -2, local: 0 },
    { w: -33, size: CHUNK_Z, chunk: -3, local: 15 },
    { w: 0, size: CHUNK_X, chunk: 0, local: 0 },
    { w: 15, size: CHUNK_X, chunk: 0, local: 15 },
    { w: 16, size: CHUNK_X, chunk: 1, local: 0 },
  ];
  for (const a of anchors) {
    assertEqual(chunkOf(a.w, a.size), a.chunk, `chunk index of ${a.w}`);
    assertEqual(localOf(a.w, a.size), a.local, `local index of ${a.w}`);
  }

  // Reads: World#getBlock must route to that exact chunk cell.
  const coords = [-1, -2, -15, -16, -17, -31, -32, -33, -40, -41, -47, -48];
  let reads = 0;
  for (const wx of coords) {
    for (const wz of coords) {
      const cx = chunkOf(wx, CHUNK_X);
      const cz = chunkOf(wz, CHUNK_Z);
      const chunk = world.getChunk(cx, cz);
      if (!chunk) continue;
      const lx = localOf(wx, CHUNK_X);
      const lz = localOf(wz, CHUNK_Z);
      for (const y of [0, 1, SEA_LEVEL, CHUNK_Y - 1]) {
        const viaWorld = world.getBlock(wx, y, wz);
        const viaChunk = chunk.cells[cellIndex(lx, y, lz)];
        assertEqual(viaWorld, viaChunk, `getBlock(${wx},${y},${wz}) vs chunk ${cx},${cz} cell (${lx},${y},${lz})`);
        reads += 1;
      }
    }
  }
  assert(reads >= 100, `only ${reads} negative-coordinate reads performed`);

  // Writes must land in the same cell, and nowhere else.
  const writeWorld = new World(SEED);
  writeWorld.ensureAround(-40, -40, 2);
  for (const [wx, wz] of [[-1, -1], [-16, -16], [-17, -33], [-40, -41], [-33, -1]]) {
    const cx = chunkOf(wx, CHUNK_X);
    const cz = chunkOf(wz, CHUNK_Z);
    const lx = localOf(wx, CHUNK_X);
    const lz = localOf(wz, CHUNK_Z);
    const y = surfaceHeight(SEED, wx, wz) + 2;
    const before = writeWorld.getBlock(wx, y, wz);
    const target = before === MAT.LUMEN ? MAT.CHALKRIB : MAT.LUMEN;
    assert(writeWorld.setBlock(wx, y, wz, target), `setBlock(${wx},${y},${wz}) reported no change`);
    const chunk = writeWorld.getChunk(cx, cz);
    assert(chunk, `chunk ${cx},${cz} absent after setBlock`);
    assertEqual(chunk.cells[cellIndex(lx, y, lz)], target, `write landed wrong for (${wx},${y},${wz})`);
    assertEqual(writeWorld.getBlock(wx, y, wz), target, `read-back wrong for (${wx},${y},${wz})`);
    // The positive mirror must be untouched, which catches a missing wrap.
    if (wx < 0 && wz < 0) {
      const mirror = writeWorld.getBlock(-wx, y, -wz);
      const mirrorChunk = writeWorld.getChunk(chunkOf(-wx, CHUNK_X), chunkOf(-wz, CHUNK_Z));
      if (mirrorChunk) {
        assertEqual(
          mirror,
          mirrorChunk.cells[cellIndex(localOf(-wx, CHUNK_X), y, localOf(-wz, CHUNK_Z))],
          `mirror cell (${-wx},${y},${-wz}) inconsistent`,
        );
      }
    }
  }

  // surfaceHeight must be a pure function of the floored coordinate, negatives
  // included: a fractional negative X must not round toward zero.
  for (const wx of [-1, -7.5, -16.25, -33.75]) {
    assertEqual(
      surfaceHeight(SEED, wx, -41),
      surfaceHeight(SEED, Math.floor(wx), -41),
      `surfaceHeight flooring at x=${wx}`,
    );
  }
  return `${reads} reads plus 5 writes across 6 negative chunks`;
});

/* ------------------------------------------------------------------ *
 * 4. Chunk serialize / deserialize is byte-exact
 * ------------------------------------------------------------------ */

check('Chunk serialize/deserialize is byte-exact', () => {
  let round = 0;
  for (const chunk of world.chunks.values()) {
    const blob = chunk.serialize();
    assertEqual(typeof blob.cells, 'string', `chunk ${chunk.cx},${chunk.cz} payload type`);
    const copy = Chunk.deserialize(blob);
    assertEqual(copy.cx, chunk.cx, 'cx survived the round trip');
    assertEqual(copy.cz, chunk.cz, 'cz survived the round trip');
    assertEqual(copy.cells.length, chunk.cells.length, 'cell count survived the round trip');
    for (let i = 0; i < CHUNK_VOLUME; i += 1) {
      if (copy.cells[i] !== chunk.cells[i]) {
        throw new Error(`chunk ${chunk.cx},${chunk.cz} cell ${i}: ${chunk.cells[i]} -> ${copy.cells[i]}`);
      }
    }
    // Re-encoding must reproduce the identical payload.
    assertEqual(copy.serialize().cells, blob.cells, `chunk ${chunk.cx},${chunk.cz} payload not stable`);
    assert(copy.generated, `chunk ${chunk.cx},${chunk.cz} lost its generated flag`);
    round += 1;
  }

  // Every material id, including 0 and the high end, must survive.
  const spread = new Chunk(-5, 7);
  for (let i = 0; i < CHUNK_VOLUME; i += 1) spread.cells[i] = i % MATERIALS.length;
  const back = Chunk.deserialize(spread.serialize());
  for (let i = 0; i < CHUNK_VOLUME; i += 1) {
    if (back.cells[i] !== spread.cells[i]) throw new Error(`material spread lost at cell ${i}`);
  }
  assertEqual(back.cx, -5, 'negative cx survived');
  assertEqual(back.cz, 7, 'cz survived');

  // A byte value above the material table must still round-trip unchanged.
  const raw = new Chunk(0, 0);
  raw.cells[0] = 255;
  raw.cells[CHUNK_VOLUME - 1] = 254;
  const rawBack = Chunk.deserialize(raw.serialize());
  assertEqual(rawBack.cells[0], 255, 'byte 255 survived');
  assertEqual(rawBack.cells[CHUNK_VOLUME - 1], 254, 'last byte survived');

  return `${round} generated chunks plus 3 synthetic chunks, payloads stable`;
});

/* ------------------------------------------------------------------ *
 * 5. setBlock on a chunk border marks the neighbour dirty
 * ------------------------------------------------------------------ */

check('setBlock on a chunk border marks the neighbouring chunk dirty', () => {
  const w = new World(SEED);
  w.ensureAround(0, 0, 2);

  /** Clears every dirty flag so the next write is the only cause. */
  const settle = () => { for (const c of w.chunks.values()) c.dirty = false; };
  /** Picks a material different from the one already there. */
  const other = (x, y, z) => (w.getBlock(x, y, z) === MAT.LUMEN ? MAT.CHALKRIB : MAT.LUMEN);

  const y = SEA_LEVEL + 20;

  // -X border of chunk 0,0 must dirty chunk -1,0.
  settle();
  assert(w.setBlock(0, y, 5, other(0, y, 5)), 'write at lx=0 reported no change');
  assertEqual(w.getChunk(0, 0).dirty, true, 'owning chunk not dirty after a -X border write');
  assertEqual(w.getChunk(-1, 0).dirty, true, 'chunk -1,0 not dirty after a -X border write');
  assertEqual(w.getChunk(1, 0).dirty, false, 'chunk 1,0 wrongly dirtied by a -X border write');

  // +X border of chunk 0,0 must dirty chunk 1,0.
  settle();
  assert(w.setBlock(CHUNK_X - 1, y, 5, other(CHUNK_X - 1, y, 5)), 'write at lx=15 reported no change');
  assertEqual(w.getChunk(1, 0).dirty, true, 'chunk 1,0 not dirty after a +X border write');
  assertEqual(w.getChunk(-1, 0).dirty, false, 'chunk -1,0 wrongly dirtied by a +X border write');

  // -Z and +Z borders.
  settle();
  assert(w.setBlock(5, y, 0, other(5, y, 0)), 'write at lz=0 reported no change');
  assertEqual(w.getChunk(0, -1).dirty, true, 'chunk 0,-1 not dirty after a -Z border write');
  settle();
  assert(w.setBlock(5, y, CHUNK_Z - 1, other(5, y, CHUNK_Z - 1)), 'write at lz=15 reported no change');
  assertEqual(w.getChunk(0, 1).dirty, true, 'chunk 0,1 not dirty after a +Z border write');

  // A corner cell must also dirty the diagonal neighbour.
  settle();
  assert(w.setBlock(0, y, 0, other(0, y, 0)), 'corner write reported no change');
  assertEqual(w.getChunk(-1, 0).dirty, true, 'corner write missed chunk -1,0');
  assertEqual(w.getChunk(0, -1).dirty, true, 'corner write missed chunk 0,-1');
  assertEqual(w.getChunk(-1, -1).dirty, true, 'corner write missed diagonal chunk -1,-1');

  // Negative-side borders must work the same way.
  settle();
  assert(w.setBlock(-1, y, -1, other(-1, y, -1)), 'negative corner write reported no change');
  assertEqual(w.getChunk(-1, -1).dirty, true, 'negative corner: owning chunk -1,-1 not dirty');
  assertEqual(w.getChunk(0, -1).dirty, true, 'negative corner missed chunk 0,-1');
  assertEqual(w.getChunk(-1, 0).dirty, true, 'negative corner missed chunk -1,0');
  assertEqual(w.getChunk(0, 0).dirty, true, 'negative corner missed diagonal chunk 0,0');

  // An interior write must dirty nothing but its own chunk.
  settle();
  assert(w.setBlock(8, y, 8, other(8, y, 8)), 'interior write reported no change');
  assertEqual(w.getChunk(0, 0).dirty, true, 'interior write did not dirty its own chunk');
  for (const c of w.chunks.values()) {
    if (c.cx === 0 && c.cz === 0) continue;
    assertEqual(c.dirty, false, `interior write wrongly dirtied chunk ${c.cx},${c.cz}`);
  }

  // A no-op write must report false and dirty nothing.
  settle();
  const held = w.getBlock(8, y, 8);
  assertEqual(w.setBlock(8, y, 8, held), false, 'redundant write reported a change');
  assertEqual(w.getChunk(0, 0).dirty, false, 'redundant write dirtied the chunk');

  return 'both X borders, both Z borders, 2 corners, interior and no-op writes';
});

/* ------------------------------------------------------------------ *
 * 6. castVoxel: no NaN on axis-aligned rays, correct face
 * ------------------------------------------------------------------ */

check('castVoxel returns no NaN for axis-aligned rays and reports the correct face', () => {
  // One solid cell at (10,10,10) in an otherwise empty world: the expected hit,
  // face, normal and distance are all known exactly.
  const solo = stubWorld((x, y, z) => (x === 10 && y === 10 && z === 10 ? MAT.DEEPSTONE : MAT.VOID));
  const cases = [
    { dir: [1, 0, 0], from: [5.5, 10.5, 10.5], face: FACE.NX, dist: 4.5, name: '+X' },
    { dir: [-1, 0, 0], from: [15.5, 10.5, 10.5], face: FACE.PX, dist: 4.5, name: '-X' },
    { dir: [0, 1, 0], from: [10.5, 5.5, 10.5], face: FACE.NY, dist: 4.5, name: '+Y' },
    { dir: [0, -1, 0], from: [10.5, 15.5, 10.5], face: FACE.PY, dist: 4.5, name: '-Y' },
    { dir: [0, 0, 1], from: [10.5, 10.5, 5.5], face: FACE.NZ, dist: 4.5, name: '+Z' },
    { dir: [0, 0, -1], from: [10.5, 10.5, 15.5], face: FACE.PZ, dist: 4.5, name: '-Z' },
  ];

  for (const c of cases) {
    const hit = castVoxel(
      solo,
      new THREE.Vector3(...c.from),
      new THREE.Vector3(...c.dir),
      32,
    );
    assert(hit.hit, `${c.name} ray missed the solitary block`);
    assertEqual(hit.x, 10, `${c.name} hit x`);
    assertEqual(hit.y, 10, `${c.name} hit y`);
    assertEqual(hit.z, 10, `${c.name} hit z`);
    assertEqual(hit.face, c.face, `${c.name} face`);
    assertClose(hit.distance, c.dist, 1e-9, `${c.name} distance`);
    for (const key of ['x', 'y', 'z', 'distance']) {
      assert(!Number.isNaN(hit[key]), `${c.name} produced NaN ${key}`);
      assert(Number.isFinite(hit[key]), `${c.name} produced non-finite ${key}`);
    }
    // The reported normal must be the face normal, and must oppose the ray.
    const n = hit.normal;
    assert(Array.isArray(n) && n.length === 3, `${c.name} normal shape`);
    for (let i = 0; i < 3; i += 1) {
      assertEqual(n[i], FACE_NORMALS[c.face][i], `${c.name} normal component ${i}`);
      assert(!Number.isNaN(n[i]), `${c.name} normal component ${i} is NaN`);
    }
    const dot = n[0] * c.dir[0] + n[1] * c.dir[1] + n[2] * c.dir[2];
    assertEqual(dot, -1, `${c.name} normal does not face back down the ray`);
    // Stepping out along the normal must leave the solid cell: that is what
    // block placement relies on.
    assertEqual(
      solo.getBlock(hit.x + n[0], hit.y + n[1], hit.z + n[2]),
      MAT.VOID,
      `${c.name} normal does not point into open space`,
    );
  }

  // A non-unit direction must give the same geometry, at true world distance.
  const scaled = castVoxel(solo, new THREE.Vector3(5.5, 10.5, 10.5), new THREE.Vector3(7, 0, 0), 32);
  assert(scaled.hit, 'non-unit direction missed');
  assertEqual(scaled.face, FACE.NX, 'non-unit direction face');
  assertClose(scaled.distance, 4.5, 1e-9, 'non-unit direction distance');

  // Reach must be honoured: the same ray, one notch short, must miss.
  assertEqual(
    castVoxel(solo, new THREE.Vector3(5.5, 10.5, 10.5), new THREE.Vector3(1, 0, 0), 4.4).hit,
    false,
    'maxDistance was not honoured',
  );

  // Degenerate rays must miss cleanly rather than produce NaN.
  for (const dir of [[0, 0, 0], [NaN, 0, 0], [Infinity, 0, 0]]) {
    const miss = castVoxel(solo, new THREE.Vector3(5.5, 10.5, 10.5), new THREE.Vector3(...dir), 32);
    assertEqual(miss.hit, false, `degenerate direction [${dir}] should miss`);
    assertEqual(miss.distance, undefined, `degenerate direction [${dir}] leaked a distance`);
  }

  // The real terrain: every axis-aligned ray, from many origins, NaN-free.
  let rays = 0;
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const [ox, oz] of [[0.5, 0.5], [8.5, 8.5], [-0.5, -0.5], [-37.5, -41.5], [15.5, 31.5]]) {
    const h = surfaceHeight(SEED, Math.floor(ox), Math.floor(oz));
    for (const oy of [h + 0.5, h + 2.5, h + 8.5, 1.5, CHUNK_Y - 0.5]) {
      for (const d of dirs) {
        const r = castVoxel(world, new THREE.Vector3(ox, oy, oz), new THREE.Vector3(...d), 24);
        rays += 1;
        if (!r.hit) {
          assertEqual(Object.keys(r).length, 1, `miss record carried extra fields at [${ox},${oy},${oz}] dir [${d}]`);
          continue;
        }
        for (const key of ['x', 'y', 'z', 'distance', 'face']) {
          assert(
            Number.isFinite(r[key]),
            `NaN/non-finite ${key} at origin [${ox},${oy},${oz}] dir [${d}]: ${String(r[key])}`,
          );
        }
        assert(r.face >= 0 && r.face <= 5, `face out of range (${r.face}) at [${ox},${oy},${oz}] dir [${d}]`);
        assert(r.distance >= 0 && r.distance <= 24, `distance ${r.distance} out of reach`);
        assert(isSolid(world.getBlock(r.x, r.y, r.z)), `reported cell is not solid at [${r.x},${r.y},${r.z}]`);
        // Only the axis of travel may change, since the ray is axis-aligned.
        const off = [r.x - Math.floor(ox), r.y - Math.floor(oy), r.z - Math.floor(oz)];
        for (let i = 0; i < 3; i += 1) {
          if (d[i] === 0) assertEqual(off[i], 0, `axis-aligned ray drifted on axis ${i}`);
        }
      }
    }
  }
  assert(rays >= 100, `only ${rays} real-world rays cast`);
  return `6 exact face cases, ${rays} real-world axis rays, degenerate rays handled`;
});

/* ------------------------------------------------------------------ *
 * 7. sweepMove purity and no tunnelling at 90 cells/s
 * ------------------------------------------------------------------ */

check('sweepMove does not mutate its arguments', () => {
  const floor = stubWorld((x, y) => (y <= 20 ? MAT.DEEPSTONE : MAT.VOID));
  const position = new THREE.Vector3(4.25, 30.75, -6.5);
  const velocity = new THREE.Vector3(3.5, -90, -2.25);
  const before = { px: position.x, py: position.y, pz: position.z, vx: velocity.x, vy: velocity.y, vz: velocity.z };

  const result = sweepMove(floor, position, velocity, 1 / 60);

  assertEqual(position.x, before.px, 'position.x was mutated');
  assertEqual(position.y, before.py, 'position.y was mutated');
  assertEqual(position.z, before.pz, 'position.z was mutated');
  assertEqual(velocity.x, before.vx, 'velocity.x was mutated');
  assertEqual(velocity.y, before.vy, 'velocity.y was mutated');
  assertEqual(velocity.z, before.vz, 'velocity.z was mutated');
  assert(result.position !== position, 'result.position aliases the argument');
  assert(result.velocity !== velocity, 'result.velocity aliases the argument');

  // The same must hold on a frame that actually collides, and across repeats:
  // a freshly-supplied identical input must give an identical result.
  const landing = new THREE.Vector3(4.25, 21.0005, -6.5);
  const falling = new THREE.Vector3(0, -90, 0);
  const first = sweepMove(floor, landing, falling, 1 / 60);
  const second = sweepMove(floor, landing, falling, 1 / 60);
  assertEqual(landing.y, 21.0005, 'colliding frame mutated position');
  assertEqual(falling.y, -90, 'colliding frame mutated velocity');
  assertEqual(first.position.y, second.position.y, 'sweepMove is not repeatable');
  assertEqual(first.onGround, second.onGround, 'onGround is not repeatable');
  assert(first.onGround, 'a player resting on the floor did not report onGround');

  // Purity must also hold for a zero and a non-finite dt.
  for (const dt of [0, -1, NaN, Infinity]) {
    const p = new THREE.Vector3(4.25, 30.75, -6.5);
    const v = new THREE.Vector3(1, -90, 1);
    const r = sweepMove(floor, p, v, dt);
    assertEqual(p.y, 30.75, `dt=${dt} mutated position`);
    assertEqual(v.y, -90, `dt=${dt} mutated velocity`);
    assert(Number.isFinite(r.position.y), `dt=${dt} produced a non-finite position`);
  }
  return 'arguments untouched for colliding, free and degenerate frames';
});

check('sweepMove does not tunnel at 90 cells/s', () => {
  const SPEED = 90;
  const FLOOR_Y = 20;
  const TOP = FLOOR_Y + 1;

  // A floor exactly one cell thick, with void above and below: the hardest
  // case for a sweep, since overshooting it by any amount falls forever.
  const thinFloor = stubWorld((x, y) => (y === FLOOR_Y ? MAT.DEEPSTONE : MAT.VOID));

  let pos = new THREE.Vector3(0.5, 60, 0.5);
  let landed = false;
  let lowest = Infinity;
  for (let frame = 0; frame < 400 && !landed; frame += 1) {
    const r = sweepMove(thinFloor, pos, new THREE.Vector3(0, -SPEED, 0), 1 / 60);
    pos = r.position;
    lowest = Math.min(lowest, pos.y);
    assert(Number.isFinite(pos.y), `frame ${frame} produced a non-finite y`);
    if (r.onGround) landed = true;
  }
  assert(landed, `fell through a 1-cell floor at ${SPEED} cells/s (reached y=${lowest})`);
  assert(lowest >= TOP - 1e-6, `penetrated the floor: lowest y was ${lowest}, floor top is ${TOP}`);
  assertClose(pos.y, TOP, 0.01, 'did not come to rest flush on the floor');

  // Oversized frames must not tunnel either. Past the substep cap a single
  // substep travels more than one cell, so whether a layer is skipped depends
  // on where the fall happens to start. The start height and dt are therefore
  // swept, so a moveAxis that samples only its destination layer instead of
  // sweeping every layer in between cannot slip through on a lucky phase.
  let worstPhase = null;
  for (const bigDt of [0.5, 0.75, 1.0, 1.5, 2.0]) {
    for (let offset = 0; offset < 1; offset += 0.05) {
      const startY = 60 + offset;
      const r = sweepMove(thinFloor, new THREE.Vector3(0.5, startY, 0.5), new THREE.Vector3(0, -SPEED, 0), bigDt);
      const substep = (SPEED * bigDt) / Math.min(64, Math.max(1, Math.ceil((SPEED * bigDt) / 0.4)));
      if (!r.onGround || r.position.y < TOP - 1e-6) {
        worstPhase = `dt=${bigDt} startY=${startY.toFixed(2)} substep=${substep.toFixed(4)} `
          + `ended y=${r.position.y} onGround=${r.onGround}`;
        break;
      }
      assertEqual(r.velocity.y, 0, `dt=${bigDt} startY=${startY.toFixed(2)}: velocity not zeroed on impact`);
    }
    if (worstPhase) break;
  }
  assert(worstPhase === null, `oversized step tunnelled through a 1-cell floor -- ${worstPhase}`);

  // The same phase sweep against a stack of thin floors: the player must always
  // come to rest on the topmost one, never slip past it to a lower one.
  const stacked = stubWorld((x, y) => (y === FLOOR_Y || y === 10 || y === 4 ? MAT.DEEPSTONE : MAT.VOID));
  for (const bigDt of [0.5, 1.0, 2.0]) {
    for (let offset = 0; offset < 1; offset += 0.05) {
      const r = sweepMove(stacked, new THREE.Vector3(0.5, 60 + offset, 0.5), new THREE.Vector3(0, -SPEED, 0), bigDt);
      assert(
        r.onGround && r.position.y >= TOP - 1e-6,
        `dt=${bigDt} startY=${(60 + offset).toFixed(2)}: fell past the top floor to y=${r.position.y}`,
      );
    }
  }

  // Upwards at 90 cells/s must not pass through a 1-cell ceiling either.
  const CEIL_Y = 30;
  const ceiling = stubWorld((x, y) => (y === CEIL_Y ? MAT.DEEPSTONE : MAT.VOID));
  let up = new THREE.Vector3(0.5, 20, 0.5);
  let highest = -Infinity;
  for (let frame = 0; frame < 200; frame += 1) {
    const r = sweepMove(ceiling, up, new THREE.Vector3(0, SPEED, 0), 1 / 60);
    up = r.position;
    highest = Math.max(highest, up.y + PLAYER_AABB.height);
  }
  assert(highest <= CEIL_Y + 1e-6, `head passed through the ceiling: reached ${highest}, ceiling at ${CEIL_Y}`);

  // Horizontally at 90 cells/s into a 1-cell-thick wall.
  const WALL_X = 20;
  const wall = stubWorld((x) => (x === WALL_X ? MAT.DEEPSTONE : MAT.VOID));
  let side = new THREE.Vector3(2.5, 10, 0.5);
  let furthest = -Infinity;
  for (let frame = 0; frame < 200; frame += 1) {
    const r = sweepMove(wall, side, new THREE.Vector3(SPEED, 0, 0), 1 / 60);
    side = r.position;
    furthest = Math.max(furthest, side.x + PLAYER_AABB.width * 0.5);
  }
  assert(furthest <= WALL_X + 1e-6, `passed through the wall: box reached x=${furthest}, wall at ${WALL_X}`);
  assertClose(side.x + PLAYER_AABB.width * 0.5, WALL_X, 0.01, 'did not come to rest flush on the wall');

  // Horizontal phase sweep past the substep cap, same reasoning as the floor.
  for (const bigDt of [0.5, 1.0, 2.0]) {
    for (let offset = 0; offset < 1; offset += 0.05) {
      const r = sweepMove(wall, new THREE.Vector3(2.5 - offset, 10, 0.5), new THREE.Vector3(SPEED, 0, 0), bigDt);
      const lead = r.position.x + PLAYER_AABB.width * 0.5;
      assert(
        lead <= WALL_X + 1e-6,
        `dt=${bigDt} startX=${(2.5 - offset).toFixed(2)}: box reached x=${lead}, wall at ${WALL_X}`,
      );
    }
  }

  // And on real terrain: a 90 cells/s fall must end on the ground, never inside.
  const gx = 8.5;
  const gz = 8.5;
  let real = new THREE.Vector3(gx, CHUNK_Y - 1, gz);
  let realLanded = false;
  for (let frame = 0; frame < 600 && !realLanded; frame += 1) {
    const r = sweepMove(world, real, new THREE.Vector3(0, -SPEED, 0), 1 / 60);
    real = r.position;
    realLanded = r.onGround;
  }
  assert(realLanded, 'a 90 cells/s fall never landed on real terrain');
  const feet = Math.floor(real.y + 1e-6);
  assert(
    !isSolid(world.getBlock(gx, feet, gz)),
    `came to rest inside solid ${MATERIALS[world.getBlock(gx, feet, gz)].name} at y=${feet}`,
  );
  assert(
    isSolid(world.getBlock(gx, feet - 1, gz)),
    `came to rest floating: nothing solid beneath y=${feet}`,
  );
  assert(real.y >= surfaceHeight(SEED, 8, 8), `sank below the terrain surface (y=${real.y})`);

  return `1-cell floor, ceiling, wall and real terrain all held at ${SPEED} cells/s`;
});

/* ------------------------------------------------------------------ *
 * 8. save -> prune -> regenerate -> applySave preserves a player edit
 * ------------------------------------------------------------------ */

check('save -> prune -> regenerate -> applySave preserves a player edit', () => {
  assert(typeof localStorage !== 'undefined', 'localStorage shim was not installed');
  clearSave();

  const w = new World(SEED);
  w.ensureAround(0, 0, 2);

  // Two edits: one in the origin chunk, one in a negative chunk, so key parsing
  // and the minus sign are both exercised.
  const spots = [
    { x: 5, z: 5 },
    { x: -20, z: -12 },
  ];
  w.ensureAround(-20, -12, 1);

  const edits = spots.map((s) => {
    const y = surfaceHeight(SEED, s.x, s.z) + 1;
    const pristine = w.getBlock(s.x, y, s.z);
    const id = pristine === MAT.LUMEN ? MAT.CHALKRIB : MAT.LUMEN;
    assert(w.setBlock(s.x, y, s.z, id), `edit at (${s.x},${y},${s.z}) reported no change`);
    assertEqual(w.getBlock(s.x, y, s.z), id, `edit at (${s.x},${y},${s.z}) did not stick`);
    return { ...s, y, pristine, id };
  });

  const state = {
    world: w,
    player: { position: new THREE.Vector3(5.5, edits[0].y + 2, 5.5), controls: { yaw: 0.75, pitch: -0.25 } },
    inventory: null,
    lumen: new LumenField(42),
    sky: { phase: 0.5, setTime(p) { this.phase = p; } },
  };

  assertEqual(saveGame(state), true, 'saveGame did not report success');

  const raw = loadGame();
  assert(raw, 'loadGame returned nothing after a successful save');
  assertEqual(raw.seed, SEED, 'saved seed');
  assert(raw.edits && Object.keys(raw.edits).length >= 2, 'save carried fewer than 2 edited chunks');

  // The save must be a diff, not the world: only edited chunks are stored.
  assert(
    Object.keys(raw.edits).length < w.chunks.size,
    `save stored ${Object.keys(raw.edits).length} chunks for ${w.chunks.size} resident -- not a diff`,
  );
  for (const key of Object.keys(raw.edits)) {
    assertEqual(raw.edits[key].length, 1, `chunk ${key} stored ${raw.edits[key].length} cells for 1 edit`);
  }

  // Prune everything, then regenerate: the edits must be gone, which is what
  // makes the restore below a real test rather than a no-op.
  const dropped = w.prune(1e6, 1e6, 0);
  assertEqual(dropped, w.chunks.size + dropped, 'prune did not drop every chunk');
  assertEqual(w.chunks.size, 0, `${w.chunks.size} chunks survived a full prune`);

  w.ensureAround(0, 0, 2);
  w.ensureAround(-20, -12, 1);
  for (const e of edits) {
    assertEqual(
      w.getBlock(e.x, e.y, e.z),
      e.pristine,
      `regenerated terrain at (${e.x},${e.y},${e.z}) is not pristine -- the test would be vacuous`,
    );
  }

  // Restore into a brand-new world and session.
  const restoredWorld = new World(SEED + 99);
  const restored = {
    world: restoredWorld,
    player: { position: new THREE.Vector3(), velocity: new THREE.Vector3(1, 2, 3), controls: { yaw: 0, pitch: 0 } },
    inventory: null,
    lumen: new LumenField(0),
    sky: { phase: 0, setTime(p) { this.phase = p; } },
  };
  assertEqual(applySave(raw, restored), true, 'applySave did not report success');

  assertEqual(restoredWorld.seed, SEED, 'applySave did not restore the seed');
  for (const e of edits) {
    assertEqual(
      restoredWorld.getBlock(e.x, e.y, e.z),
      e.id,
      `edit at (${e.x},${e.y},${e.z}) was lost across the round trip`,
    );
  }

  // Unedited terrain must come back pristine, not blank.
  const controlY = surfaceHeight(SEED, 9, 9);
  assert(isSolid(restoredWorld.getBlock(9, controlY, 9)), 'unedited terrain did not regenerate');
  assertEqual(
    restoredWorld.getBlock(9, controlY, 9),
    w.getBlock(9, controlY, 9),
    'restored terrain disagrees with a freshly generated world',
  );

  // Scalars must ride along.
  assertClose(restored.player.position.x, 5.5, 1e-9, 'player x');
  assertClose(restored.player.position.z, 5.5, 1e-9, 'player z');
  assertClose(restored.player.controls.yaw, 0.75, 1e-9, 'player yaw');
  assertClose(restored.player.controls.pitch, -0.25, 1e-9, 'player pitch');
  assertEqual(restored.player.velocity.y, 0, 'velocity was not reset on load');
  assertClose(restored.lumen.charge, 42, 1e-9, 'lumen charge');
  assertClose(restored.sky.phase, 0.5, 1e-9, 'sky phase');

  // A second save must not drop the edits of a chunk that has since been
  // pruned: that is what mergePrunedEdits exists for.
  restoredWorld.prune(edits[0].x, edits[0].z, 0);
  assertEqual(saveGame({ ...restored, world: restoredWorld }), true, 're-save failed');
  const again = loadGame();
  assert(again, 'second save did not load');
  const survivors = Object.keys(again.edits).length;
  assert(survivors >= 2, `a re-save after pruning kept only ${survivors} edited chunks, expected 2`);

  clearSave();
  return `2 edits survived prune+regenerate; save held ${Object.keys(raw.edits).length} chunks, not ${w.chunks.size}`;
});

/* ------------------------------------------------------------------ *
 * 9. LumenField against the sky's real phase convention
 * ------------------------------------------------------------------ */

check("LumenField charges at the sky's noon phase and drains at its midnight phase", () => {
  // Read the phase convention out of render/sky.js rather than assuming it:
  // whichever phase the sky lights brightest and from highest is noon.
  const scene = new THREE.Scene();
  const sky = new Sky(scene);

  /** Samples the sky's own lighting state at a phase. */
  const sample = (phase) => {
    sky.setTime(phase);
    return { phase: sky.phase, intensity: sky.sunLight.intensity, elevation: sky.sunDirection.y };
  };

  let brightest = null;
  let darkest = null;
  const STEPS = 200;
  for (let i = 0; i < STEPS; i += 1) {
    const s = sample(i / STEPS);
    if (!brightest || s.intensity > brightest.intensity) brightest = s;
    if (!darkest || s.intensity < darkest.intensity) darkest = s;
  }

  const noon = brightest.phase;
  const midnight = darkest.phase;
  assert(
    brightest.intensity > darkest.intensity,
    'sky lighting is flat: cannot identify noon from midnight',
  );
  assert(
    brightest.elevation > darkest.elevation,
    `sky sun elevation does not peak with its intensity (${brightest.elevation} vs ${darkest.elevation})`,
  );
  // Sanity-anchor the convention documented in sky.js: 0 midnight, 0.5 noon.
  assertClose(noon, 0.5, 0.02, 'sky brightest phase is not ~0.5 (noon)');
  assert(
    Math.min(midnight, 1 - midnight) < 0.02,
    `sky darkest phase is not ~0 (midnight): got ${midnight}`,
  );

  sky.dispose();

  // Now hold the field to that same convention, with no Lumen nearby so the
  // proximity bonus cannot mask a wrong sign.
  const ctxNoon = { nearLumen: 0, phase: noon };
  const ctxMidnight = { nearLumen: 0, phase: midnight };
  const dt = 0.25;

  const day = new LumenField(50);
  day.update(dt, ctxNoon);
  assert(day.charge > 50, `charge did not rise at noon (phase ${noon}): ${day.charge}`);
  assertClose(day.charge, 50 + 3.2 * dt, 1e-9, 'noon gain rate');

  const night = new LumenField(50);
  night.update(dt, ctxMidnight);
  assert(night.charge < 50, `charge did not fall at midnight (phase ${midnight}): ${night.charge}`);
  assertClose(night.charge, 50 - 2.4 * dt, 1e-9, 'midnight drain rate');

  // Sustained: a long noon must fill the field, a long midnight must empty it.
  const filling = new LumenField(50);
  const draining = new LumenField(50);
  for (let i = 0; i < 400; i += 1) {
    filling.update(dt, ctxNoon);
    draining.update(dt, ctxMidnight);
  }
  assertClose(filling.charge, filling.capacity, 1e-9, 'noon did not fill the field to capacity');
  assertClose(draining.charge, 0, 1e-9, 'midnight did not drain the field to empty');
  assertEqual(filling.ratio, 1, 'full field ratio');
  assertEqual(draining.ratio, 0, 'empty field ratio');

  // Monotonicity across the whole cycle: gaining only while the sky's sun is
  // above the horizon, draining only while it is below.
  for (let i = 0; i < STEPS; i += 1) {
    const phase = i / STEPS;
    const s = sample(phase);
    const f = new LumenField(50);
    f.update(dt, { nearLumen: 0, phase });
    const sunUp = Math.cos(phase * Math.PI * 2) < 0;
    if (sunUp && s.intensity > darkest.intensity) {
      assert(f.charge >= 50, `phase ${phase.toFixed(3)} is daylight but charge fell to ${f.charge}`);
    } else if (!sunUp) {
      assert(f.charge <= 50, `phase ${phase.toFixed(3)} is night but charge rose to ${f.charge}`);
    }
  }

  // Nearby Lumen must shelter the field: enough of it turns the night drain off.
  const sheltered = new LumenField(50);
  sheltered.update(dt, { nearLumen: 64, phase: midnight });
  assert(
    sheltered.charge > night.charge,
    `nearby Lumen did not slow the night drain (${sheltered.charge} vs ${night.charge})`,
  );

  // A wrapped phase must behave like its in-range equivalent.
  const wrapped = new LumenField(50);
  wrapped.update(dt, { nearLumen: 0, phase: noon + 3 });
  assertClose(wrapped.charge, day.charge, 1e-9, 'phase wrapping changed the outcome');

  return `noon=${noon.toFixed(3)} midnight=${midnight.toFixed(3)} read from sky.js; gain/drain signs and rates correct`;
});

/* ------------------------------------------------------------------ *
 * Summary
 * ------------------------------------------------------------------ */

console.log('');
if (failures.length === 0) {
  console.log(`ALL ${counter} CHECKS PASSED`);
  process.exit(0);
}
console.log(`${failures.length} of ${counter} CHECKS FAILED: ${failures.join('; ')}`);
process.exit(1);
