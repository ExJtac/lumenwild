/**
 * Headless checks for `render/props` and the mesher's `hidden` option: crowns,
 * root flares, grass and loose canopy drawn over the cells, never through them.
 * No WebGL, no DOM, no network. Run with `node props-verify.mjs`.
 */

import * as THREE from 'three';
import { CHUNK_X, CHUNK_Y, CHUNK_Z, FACE_NORMALS, MAT, cellIndex, isSolid } from './src/core/constants.js';
import { World } from './src/world/world.js';
import { Chunk } from './src/world/chunk.js';
import { CLEARING_RADIUS } from './src/world/clearing.js';
import { buildChunkMesh } from './src/render/mesher.js';
import { Props, PROP_HIDDEN, GRASS_PER_MOSS } from './src/render/props.js';
import { BLOBS_PER_TREE, SWAY_PERIOD, roofGeometry } from './src/render/propShapes.js';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); }
  else { fail += 1; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
};

/** Crowned trunk tops of a chunk, found independently: emberwood with canopy directly above. */
function crownedTops(chunk) {
  const out = [];
  for (let lz = 0; lz < CHUNK_Z; lz += 1) for (let lx = 0; lx < CHUNK_X; lx += 1) for (let y = 0; y < CHUNK_Y - 1; y += 1) {
    if (chunk.get(lx, y, lz) === MAT.EMBERWOOD && chunk.get(lx, y + 1, lz) === MAT.CANOPY) out.push({ lx, y, lz });
  }
  return out;
}
/** Moss cells with air above, found independently. */
function mossTops(chunk) {
  let n = 0;
  for (let lz = 0; lz < CHUNK_Z; lz += 1) for (let lx = 0; lx < CHUNK_X; lx += 1) for (let y = 0; y < CHUNK_Y - 1; y += 1) {
    if (chunk.get(lx, y, lz) === MAT.MOSS && chunk.get(lx, y + 1, lz) === MAT.VOID) n += 1;
  }
  return n;
}
const meshNamed = (group, name) => (group ? group.children.find((m) => m.name === name) || null : null);
const instanceAt = (mesh, i) => {
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  mesh.getMatrixAt(i, m); m.decompose(p, q, s);
  return { p, s };
};
/** Count vertices per material in a chunk mesh built against an atlas whose u encodes the material id. */
function vertsByMaterial(group) {
  const counts = new Map();
  if (!group) return counts;
  for (const mesh of group.children) {
    const uv = mesh.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i += 1) { const id = Math.floor(uv.getX(i)); counts.set(id, (counts.get(id) || 0) + 1); }
  }
  return counts;
}

// --- a 7x7 chunk square, so every chunk within two of the origin has all eight neighbours -----
const world = new World(1337);
for (let cx = -3; cx <= 3; cx += 1) for (let cz = -3; cz <= 3; cz += 1) world.ensureAround(cx * CHUNK_X + 8, cz * CHUNK_Z + 8, 0);
const surrounded = [];
for (let cx = -2; cx <= 2; cx += 1) for (let cz = -2; cz <= 2; cz += 1) surrounded.push(world.getChunk(cx, cz));
const scene = new THREE.Scene();
const props = new Props(scene, world);

let totalCrowned = 0, chunksWithTrees = 0, mismatches = [], looseTotal = 0, blobMismatch = 0;
const t0 = Date.now();
for (const chunk of surrounded) {
  const tops = crownedTops(chunk);
  props.rebuild(chunk);
  const st = props.stats(chunk);
  totalCrowned += tops.length;
  if (tops.length) chunksWithTrees += 1;
  if (st.crowned !== tops.length || st.trees !== tops.length || st.flares !== tops.length) mismatches.push(`${chunk.cx},${chunk.cz}: ${JSON.stringify(st)} vs ${tops.length} tops`);
  looseTotal += st.loose;
  const canopy = meshNamed(props.groupOf(chunk), 'props-canopy');
  if ((canopy ? canopy.count : 0) !== tops.length * BLOBS_PER_TREE) blobMismatch += 1;
}
const rebuildMs = Date.now() - t0;
ok('the generated square holds a grove', totalCrowned > 0 && chunksWithTrees > 1, `${totalCrowned} crowned trunks in ${chunksWithTrees} chunks, ${rebuildMs}ms for 25 rebuilds`);
ok('one crown, one flare per crowned trunk top in every surrounded chunk', mismatches.length === 0, mismatches.slice(0, 3).join(' | '));
ok('three blobs per crown', blobMismatch === 0);
ok('every generated canopy cell belongs to a tree, across chunk seams', looseTotal === 0, `${looseTotal} loose`);

// --- the grove chunk: never touches cells, loses its crown when the cells go ----------------
const grove = surrounded.slice().sort((a, b) => crownedTops(b).length - crownedTops(a).length)[0];
const before = crownedTops(grove);
const snapshot = Uint8Array.from(grove.cells);
grove.dirty = false;
props.rebuild(grove);
ok('rebuild never writes a cell or dirties the chunk', grove.cells.every((v, i) => v === snapshot[i]) && grove.dirty === false, `${before.length} trees in chunk ${grove.cx},${grove.cz}`);

const felled = before[0];
const ox = grove.cx * CHUNK_X, oz = grove.cz * CHUNK_Z;
let removed = 0;
for (let dy = -1; dy <= 2; dy += 1) for (let dz = -2; dz <= 2; dz += 1) for (let dx = -2; dx <= 2; dx += 1) {
  if (world.getBlock(ox + felled.lx + dx, felled.y + dy, oz + felled.lz + dz) === MAT.CANOPY) { world.setBlock(ox + felled.lx + dx, felled.y + dy, oz + felled.lz + dz, MAT.VOID); removed += 1; }
}
const after = crownedTops(grove);
props.rebuild(grove);
const stFelled = props.stats(grove);
ok('a trunk whose crown cells were removed gets no canopy', removed > 0 && after.length === before.length - 1 && stFelled.crowned === after.length && meshNamed(props.groupOf(grove), 'props-canopy').count === after.length * BLOBS_PER_TREE, `${removed} cells removed, crowned ${before.length} -> ${stFelled.crowned}`);
ok('the bare trunk is still a tree with its root flare', stFelled.trees === before.length && stFelled.flares === before.length && stFelled.loose === 0, JSON.stringify(stFelled));

// --- grass: never in the clearing, at most one tuft per three moss tops, always on moss ----
const inClearing = [[0, 0], [-1, 0], [0, -1], [-1, -1]].map(([cx, cz]) => world.getChunk(cx, cz));
let clearingMoss = 0, clearingGrass = 0;
for (const chunk of inClearing) { props.rebuild(chunk); clearingMoss += mossTops(chunk); clearingGrass += props.stats(chunk).grass; }
ok('no grass inside the founding clearing', clearingMoss > 0 && clearingGrass === 0, `${clearingMoss} moss tops, ${clearingGrass} tufts`);

const far = world.getChunk(3, 0);
props.rebuild(far);
const farMoss = mossTops(far), farStats = props.stats(far);
const farGrass = meshNamed(props.groupOf(far), 'props-grass');
let offMoss = 0, insideRadius = 0;
for (let i = 0; farGrass && i < farGrass.count; i += 1) {
  const { p } = instanceAt(farGrass, i);
  const x = Math.floor(p.x), z = Math.floor(p.z), y = Math.round(p.y);
  if (far.get(x, y - 1, z) !== MAT.MOSS || far.get(x, y, z) !== MAT.VOID) offMoss += 1;
  if (Math.hypot(far.cx * CHUNK_X + p.x, far.cz * CHUNK_Z + p.z) < CLEARING_RADIUS) insideRadius += 1;
}
ok('grass respects the density outside the clearing', farStats.mossTops === farMoss && farStats.grass <= Math.floor(farMoss / GRASS_PER_MOSS) && (farMoss < 12 || farStats.grass > 0), `${farStats.grass} tufts on ${farMoss} moss tops`);
ok('every tuft stands on a moss top beyond the clearing', offMoss === 0 && insideRadius === 0);

const open = new Props(scene, world, { clearingRadius: 0 });
const origin = world.getChunk(0, 0);
open.rebuild(origin);
const originMoss = mossTops(origin), originStats = open.stats(origin);
ok('clearingRadius 0 lets grass grow at the origin, still capped', originStats.grass > 0 && originStats.grass <= Math.floor(originMoss / GRASS_PER_MOSS), `${originStats.grass} tufts on ${originMoss} moss tops`);
open.dispose();

// --- idempotence, drop, dispose ------------------------------------------------------------
const first = props.rebuild(grove);
const second = props.rebuild(grove);
const groupsFor = (key) => scene.children.filter((c) => c.name === 'props:' + key).length;
ok('rebuilding twice leaves exactly one group in the scene', first !== second && first.parent === null && second.parent === scene && groupsFor(`${grove.cx},${grove.cz}`) === 1);
let disposed = 0;
const meshes = second.children.slice();
for (const m of meshes) m.addEventListener('dispose', () => { disposed += 1; });
ok('drop removes the group and disposes every instanced mesh', props.drop(grove) === true && groupsFor(`${grove.cx},${grove.cz}`) === 0 && props.groupOf(grove) === null && disposed === meshes.length && props.drop(grove) === false, `${disposed} meshes disposed`);
ok('an empty chunk draws nothing', props.rebuild(new Chunk(9, 9)) === null && props.stats(new Chunk(9, 9)) === null);
let materialsDisposed = 0;
props.swayMaterial.addEventListener('dispose', () => { materialsDisposed += 1; });
props.roofMaterial.addEventListener('dispose', () => { materialsDisposed += 1; });
props.dispose();
ok('dispose empties the scene and frees both materials', scene.children.filter((c) => String(c.name).startsWith('props:')).length === 0 && props.entries.size === 0 && materialsDisposed === 2);

// --- the clock and the shader hook ---------------------------------------------------------
const clock = new Props(scene, world);
clock.update(0.5); const t1 = clock.time.value;
clock.update(SWAY_PERIOD); const t2 = clock.time.value;
clock.update(NaN); clock.update(-1);
ok('update advances the shared sway clock and wraps a whole period', Math.abs(t1 - 0.5) < 1e-9 && Math.abs(t2 - 0.5) < 1e-6 && clock.time.value === t2);
const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
clock.swayMaterial.onBeforeCompile(shader);
const vs = shader.vertexShader;
ok('the sway hook lands in the Lambert vertex shader once, on the shared clock', shader.uniforms.uTime === clock.time && vs.split('uniform float uTime;').length === 2 && vs.includes('attribute float sway;') && vs.split('#include <begin_vertex>').length === 2 && vs.indexOf('transformed.x +=') > vs.indexOf('#include <begin_vertex>') && vs.indexOf('transformed.x +=') < vs.indexOf('#include <project_vertex>'));
clock.dispose();

// --- pruned chunks take their props with them ----------------------------------------------
const w2 = new World(1337);
w2.ensureAround(40, 0, 0);
const p2 = new Props(scene, w2);
p2.rebuild(w2.getChunk(2, 0));
const hadGroup = p2.groupOf(w2.getChunk(2, 0)) !== null;
w2.prune(1e6, 1e6, 0);
ok('prune drops the props of chunks the world let go', hadGroup && p2.prune() === 1 && p2.entries.size === 0 && p2.prune() === 0);
p2.dispose();

// --- mesher: hidden ids emit no faces, everything else is unchanged --------------------------
const fakeAtlas = { texture: null, uvFor: (id, face) => [id + 0.1, face + 0.1, id + 0.9, face + 0.9] };
const plain = vertsByMaterial(buildChunkMesh(world, grove, fakeAtlas));
const hidden = vertsByMaterial(buildChunkMesh(world, grove, fakeAtlas, { hidden: PROP_HIDDEN }));
const empty = vertsByMaterial(buildChunkMesh(world, grove, fakeAtlas, {}));
const sameButCanopy = [...plain.keys()].every((id) => id === MAT.CANOPY || plain.get(id) === hidden.get(id));
ok('buildChunkMesh emits canopy faces by default', (plain.get(MAT.CANOPY) || 0) > 0, `${plain.get(MAT.CANOPY)} canopy vertices`);
ok('buildChunkMesh with hidden={CANOPY} emits none and leaves other faces untouched', !hidden.has(MAT.CANOPY) && sameButCanopy);
ok('empty options behave like no options', [...plain.keys()].every((id) => plain.get(id) === empty.get(id)) && plain.size === empty.size);
ok('PROP_HIDDEN is exactly the canopy', PROP_HIDDEN.size === 1 && PROP_HIDDEN.has(MAT.CANOPY));

// --- a synthetic chunk: walls, posts, beams and floating canopy are not trees ---------------
const syn = new Chunk(0, 0);
for (let lz = 0; lz < CHUNK_Z; lz += 1) for (let lx = 0; lx < CHUNK_X; lx += 1) syn.cells[cellIndex(lx, 10, lz)] = MAT.LOAM;
const put = (x, y, z, id) => { syn.cells[cellIndex(x, y, z)] = id; };
for (let x = 3; x <= 5; x += 1) { put(x, 11, 3, MAT.EMBERWOOD); put(x, 12, 3, MAT.CANOPY); }      // a wall under a roof
put(8, 11, 8, MAT.EMBERWOOD);                                                                    // a fence post
put(8, 11, 12, MAT.EMBERWOOD); put(8, 12, 12, MAT.CANOPY);                                       // a regrown sapling
for (let y = 11; y <= 15; y += 1) put(12, y, 12, MAT.EMBERWOOD);                                // a full tree ...
for (const [dy, r2] of [[-1, 5], [0, 5], [1, 4], [2, 1]]) for (let dz = -2; dz <= 2; dz += 1) for (let dx = -2; dx <= 2; dx += 1) {
  if (dx * dx + dz * dz <= r2 && syn.get(12 + dx, 15 + dy, 12 + dz) === MAT.VOID) put(12 + dx, 15 + dy, 12 + dz, MAT.CANOPY);
}
for (let y = 11; y <= 13; y += 1) put(2, y, 8, MAT.EMBERWOOD);                                  // a bare trunk, crown gone
for (let y = 11; y <= 13; y += 1) put(14, y, 2, MAT.EMBERWOOD); put(14, 14, 2, MAT.CHALKRIB);   // a post under a beam
put(1, 20, 1, MAT.CANOPY);                                                                       // a floating canopy cell
const stub = { seed: 7, getBlock: (x, y, z) => (x >= 0 && x < CHUNK_X && z >= 0 && z < CHUNK_Z ? syn.get(x, y, z) : MAT.VOID) };
const synProps = new Props(scene, stub);
const synGroup = synProps.rebuild(syn);
const synStats = synProps.stats(syn);
ok('synthetic chunk: only the sapling and the tree are crowned; the bare trunk is a tree too', synStats.trees === 3 && synStats.crowned === 2 && synStats.flares === 3, JSON.stringify(synStats));
ok('wall roof and floating canopy are drawn as loose boxes, nothing else', synStats.loose === 4 && meshNamed(synGroup, 'props-roof').count === 4);
const synCanopy = meshNamed(synGroup, 'props-canopy');
const sapling = instanceAt(synCanopy, 0), tree = instanceAt(synCanopy, BLOBS_PER_TREE);
ok('the sapling gets a small blob, the full crown a big one centred on its cells', sapling.s.x < 1.2 && tree.s.x > 2.4 && Math.abs(tree.p.x - 12.5) < 1e-6 && Math.abs(tree.p.y - 16) < 1e-6 && Math.abs(tree.p.z - 12.5) < 1e-6, `sapling rx=${sapling.s.x.toFixed(2)} tree rx=${tree.s.x.toFixed(2)} at ${tree.p.x},${tree.p.y},${tree.p.z}`);
const synFlare = meshNamed(synGroup, 'props-flare');
const flareYs = [0, 1, 2].map((i) => instanceAt(synFlare, i).p.y);
ok('root flares sit on the ground under each trunk base', flareYs.every((y) => y === 11) && isSolid(syn.get(12, 10, 12)), flareYs.join(','));
synProps.dispose();

// --- the roof box wears the atlas tiles in FACE order ---------------------------------------
const box = roofGeometry(fakeAtlas);
const normal = box.getAttribute('normal'), uv = box.getAttribute('uv');
let faceOrder = true, tiles = true;
for (let f = 0; f < 6; f += 1) {
  const n = FACE_NORMALS[f], v = f * 4;
  if (normal.getX(v) !== n[0] || normal.getY(v) !== n[1] || normal.getZ(v) !== n[2]) faceOrder = false;
  for (let k = v; k < v + 4; k += 1) if (uv.getX(k) < MAT.CANOPY || uv.getX(k) > MAT.CANOPY + 1 || uv.getY(k) < f || uv.getY(k) > f + 1) tiles = false;
}
ok('roof box faces follow FACE order and sample the canopy tiles', faceOrder && tiles);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
