/**
 * @file Headless checks for the sleep renderer: beds only where homes
 * stand, never under the map, standing all day; z's over sleepers, pooled,
 * silent when nobody sleeps or nobody is near; and a clean dispose. Run
 * with `node beds-verify.mjs`; exits non-zero on any failure.
 */
import * as THREE from 'three';

// A DOM small enough for canvas faces and the z glyph.
let strokes = 0, texts = 0;
const fakeNode = () => ({
  width: 0, height: 0,
  getContext: () => ({
    fillRect() {}, clearRect() {}, fillText() { texts += 1; }, strokeText() { strokes += 1; },
    drawImage() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    set fillStyle(v) {}, set font(v) {}, set textAlign(v) {}, set textBaseline(v) {},
    set strokeStyle(v) {}, set lineWidth(v) {},
  }),
});
globalThis.document = { createElement: fakeNode };

const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { surfaceHeight } = await import('./src/world/generator.js');
const { SEA_LEVEL, MAT } = await import('./src/core/constants.js');
const { interiorOf, bedFor } = await import('./src/agents/rest.js');
const { BLUEPRINTS } = await import('./src/agents/blueprints.js');
const { installBeds, Z_POOL, Z_LIFE, Z_REACH, SANE_DROP } = await import('./src/render/beds.js');
const { BED_CAP } = await import('./src/render/bedShapes.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };

// --- a valley ----------------------------------------------------------------
const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const GROUND = surfaceHeight(1337, 0, 0) + 1;
const society = new Society(world, scene, { x: 0, y: GROUND, z: 0 });
const hearth = society.settlement.hearth;
for (const p of society.agents) { p.plan = { working: true, sleep: false }; p.state = 'acting'; p.verb = 'working'; }
const baseline = scene.children.length;
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 500);
camera.position.set(hearth.x, hearth.y + 6, hearth.z + 8);

const beds = installBeds({ scene, world, society });
ok('install adds one group and nothing else', scene.children.length === baseline + 1);
ok('the glyph is drawn with an outline so it reads on any sky', texts > 0 && strokes > 0);

// --- no homes, no beds --------------------------------------------------------
beds.update(1 / 60, camera, 0.9);
ok('no beds before a home stands', beds.beds === 0 && beds.parts.frame.count === 0 && !beds.parts.frame.visible);

// --- a lodge goes up ----------------------------------------------------------
society.settlement.built.add('lodgeA');
beds.update(1 / 60, camera, 0.9);
const lodgeA = BLUEPRINTS.find((b) => b.id === 'lodgeA');
const interiorA = interiorOf(lodgeA, hearth);
ok('a bed on every interior cell of the standing lodge', beds.beds === interiorA.length && interiorA.length > 0, `${beds.beds} beds, ${interiorA.length} cells`);
ok('three instanced parts carry them, one draw call each', beds.parts.all.length === 3 && beds.parts.all.every((m) => m instanceof THREE.InstancedMesh && m.count === beds.beds && m.visible));
ok('the parts have room for a full settlement', beds.parts.frame.instanceMatrix.count === BED_CAP && BED_CAP >= 24);

// They stand where `bedFor` sends people.
const handed = new Set();
for (let i = 0; i < society.agents.length; i += 1) {
  const spot = bedFor(society.agents[i], society.settlement, i);
  handed.add(`${Math.floor(spot.x)},${Math.floor(spot.z)}`);
}
const laid = new Set(beds.cells.map((c) => `${Math.floor(c.x)},${Math.floor(c.z)}`));
ok('every bed handed out has furniture under it', [...handed].every((k) => laid.has(k)), `handed ${[...handed].join(' ')} laid ${[...laid].join(' ')}`);
ok('every bed sits on the floor, not in it', beds.cells.every((c) => c.y >= SEA_LEVEL && Math.abs(c.y - hearth.y) <= SANE_DROP));

// --- a second home, then a whole day ------------------------------------------
society.settlement.built.add('lodgeB');
beds.update(1 / 60, camera, 0.9);
const interiorB = interiorOf(BLUEPRINTS.find((b) => b.id === 'lodgeB'), hearth);
ok('a second lodge brings its own beds', beds.beds === interiorA.length + interiorB.length, `${beds.beds}`);
const countAfterBuild = beds.beds;
const firstMatrix = beds.parts.frame.instanceMatrix.array.slice(0, 16);
for (let i = 0; i < 60 * 60; i += 1) beds.update(1 / 60, camera, (i / (60 * 60)) % 1);
ok('beds are furniture: a whole day changes nothing', beds.beds === countAfterBuild && beds.parts.frame.instanceMatrix.array.slice(0, 16).every((v, k) => Math.abs(v - firstMatrix[k]) < 1e-9));
ok('they stand by day as well as by night', beds.parts.blanket.visible && beds.parts.blanket.count === countAfterBuild);

// --- a world whose chunks never arrive -----------------------------------------
{
  const voidScene = new THREE.Scene();
  const voidSociety = new Society(world, voidScene, { x: 0, y: GROUND, z: 0 });
  voidSociety.settlement.built.add('lodgeA');
  voidSociety.settlement.built.add('houseA');
  const unstreamed = { getBlock: () => MAT.VOID, ensureAround() {} };
  const voidBeds = installBeds({ scene: voidScene, world: unstreamed, society: voidSociety });
  voidBeds.update(1 / 60, camera, 0.9);
  ok('an unstreamed world still gets beds, none under the map', voidBeds.beds > 0 && voidBeds.cells.every((c) => c.y >= SEA_LEVEL), `${voidBeds.beds} beds, lowest ${Math.min(...voidBeds.cells.map((c) => c.y))}`);
  ok('and it knows the ground was a guess, so it tries again', voidBeds.guessed === true);
  voidBeds.dispose();
}

// --- the z's -------------------------------------------------------------------
const sleeper = society.agents[0];
sleeper.position.set(hearth.x + 1, hearth.y, hearth.z + 1);
sleeper.plan = { working: false, sleep: true }; sleeper.state = 'acting';
beds.update(1 / 60, camera, 0.9);
ok('a sleeper is counted', beds.sleepers === 1);
const spawnedBefore = beds.pool.spawned;
for (let i = 0; i < 60 * 5; i += 1) beds.update(1 / 60, camera, 0.9);
ok('z rise over a sleeper within a few seconds', beds.pool.spawned > spawnedBefore && beds.pool.alive > 0, `${beds.pool.spawned - spawnedBefore} spawned, ${beds.pool.alive} alive`);
const live = [];
for (let i = 0; i < Z_POOL; i += 1) if (beds.pool.age[i] < Z_LIFE) live.push(beds.pool.positions[i * 3 + 1]);
ok('they are drawn above the sleeper, not under the world', live.length > 0 && live.every((y) => y > hearth.y), `${live.map((y) => y.toFixed(1)).join(',')}`);

// The whole valley asleep: the pool caps.
for (const p of society.agents) { p.position.set(hearth.x + (Math.random() - 0.5) * 6, hearth.y, hearth.z + (Math.random() - 0.5) * 6); p.plan = { working: false, sleep: true }; p.state = 'acting'; }
for (let i = 0; i < 60 * 30; i += 1) beds.update(1 / 60, camera, 0.9);
ok('every sleeper counts', beds.sleepers === society.agents.length, `${beds.sleepers}`);
ok('the glyphs never pass the pool', beds.pool.alive <= Z_POOL && beds.pool.alive > 0, `${beds.pool.alive} of ${Z_POOL}`);
ok('one draw call carries them all', beds.pool.points instanceof THREE.Points);

// Awake: they stop, and what is in the air fades out.
for (const p of society.agents) { p.plan = { working: true, sleep: false }; }
const spawnedAtWake = beds.pool.spawned;
for (let i = 0; i < 60 * (Z_LIFE + 1); i += 1) beds.update(1 / 60, camera, 0.4);
ok('waking stops the z and the last of them fade', beds.pool.spawned === spawnedAtWake && beds.pool.alive === 0 && beds.sleepers === 0);

// Out of sight: nothing is emitted.
sleeper.plan = { working: false, sleep: true }; sleeper.state = 'acting';
camera.position.set(hearth.x + Z_REACH + 60, hearth.y + 10, hearth.z);
const spawnedFar = beds.pool.spawned;
for (let i = 0; i < 60 * 10; i += 1) beds.update(1 / 60, camera, 0.9);
ok('a sleeper far from the lens costs nothing', beds.pool.spawned === spawnedFar, `${beds.pool.spawned - spawnedFar} spawned`);
ok('but they are still counted as sleeping', beds.sleepers === 1);

// --- and away ------------------------------------------------------------------
beds.dispose();
ok('dispose leaves the scene as it found it', scene.children.length === baseline);
ok('and frees the beds', beds.beds === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
