/** Headless checks for the valley's animals: herds, steering, taming, yields, saves. */
import * as THREE from 'three';

// Minimal DOM so body.js (canvas name tags) can load under Node.
globalThis.document = {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({
      fillRect(){}, fillText(){}, drawImage(){}, beginPath(){}, arc(){}, fill(){}, stroke(){},
      createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}), putImageData(){},
      getImageData:(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
      set fillStyle(v){}, set font(v){}, set textAlign(v){}, set textBaseline(v){}, set strokeStyle(v){},
    }),
  }),
};

const { World } = await import('./src/world/world.js');
const { Society, TIME_SCALE } = await import('./src/agents/society.js');
const { standable, floorAt } = await import('./src/agents/pathfind.js');
const { Fauna } = await import('./src/fauna/fauna.js');
const { groundAt, flatAround } = await import('./src/fauna/ground.js');
const { SPECIES, SPECIES_IDS, ADULT_AGE } = await import('./src/fauna/species.js');
const { STATE } = await import('./src/fauna/steer.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const society = new Society(world, scene, { x: 0, y: 53, z: 0 });
const logged = [];
const fauna = new Fauna(scene, world, society, { log: (text, data) => logged.push({ text, data }) });
const hearth = society.settlement.hearth;

/** Run `seconds` of in-game time through the fauna at a 0.1 s real step. */
const run = (seconds) => { const step = 0.1; for (let t = 0; t < seconds; t += step * TIME_SCALE) fauna.update(step); };
const herd = (id) => fauna.herds.get(id);
const distToHearth = (h, i) => Math.hypot(h.x[i] - hearth.x, h.z[i] - hearth.z);
const meanToCentroid = (h) => { let s = 0; for (let i = 0; i < h.count; i += 1) s += Math.hypot(h.x[i] - h.cx, h.z[i] - h.cz); return h.count ? s / h.count : 0; };
const anyNaN = () => {
  for (const h of fauna.herds.values()) for (const arr of [h.x, h.y, h.z, h.heading, h.speed, h.hunger, h.age, h.gait]) {
    for (let i = 0; i < h.count; i += 1) if (!Number.isFinite(arr[i])) return true;
  }
  return false;
};

// --- populations -------------------------------------------------------------
const c0 = fauna.counts();
ok('species table is complete', SPECIES_IDS.length === 8 && SPECIES_IDS.every((id) => SPECIES[id].colours.length === 2 && SPECIES[id].speed > 0), SPECIES_IDS.join(','));
ok('starting populations spawn', c0.chicken === 6 && c0.sheep === 5 && c0.cow === 2 && c0.pig === 2 && c0.dog === 2 && c0.cat === 2 && c0.deer >= 5 && c0.wolf >= 2, JSON.stringify(c0));
let grounded = true;
for (const h of fauna.herds.values()) for (let i = 0; i < h.count; i += 1) if (!standable(world, Math.floor(h.x[i]), Math.round(h.y[i]), Math.floor(h.z[i]))) grounded = false;
ok('every animal stands on walkable ground', grounded);
let nearOk = true, farOk = true;
for (const id of ['chicken', 'sheep', 'cow', 'pig', 'dog', 'cat']) { const h = herd(id); for (let i = 0; i < h.count; i += 1) if (distToHearth(h, i) > 21) nearOk = false; }
for (let i = 0; i < herd('deer').count; i += 1) { const d = distToHearth(herd('deer'), i); if (d < 39 || d > 71) farOk = false; }
for (let i = 0; i < herd('wolf').count; i += 1) { const d = distToHearth(herd('wolf'), i); if (d < 59 || d > 91) farOk = false; }
ok('farm animals near the hearth, deer and wolves out in the wild', nearOk && farOk);
ok('one InstancedMesh per part type per herd', [...fauna.herds.values()].every((h) => h.body.isInstancedMesh && h.head.isInstancedMesh && h.legs.isInstancedMesh && h.legs.count === h.count * 4), `${herd('chicken').legs.count} chicken legs`);

// --- motion and flocking -------------------------------------------------------
const before = [...fauna.herds.values()].map((h) => Float32Array.from(h.x.subarray(0, h.count)));
const sheepSpread0 = meanToCentroid(herd('sheep'));
run(40);
let moved = 0;
[...fauna.herds.values()].forEach((h, k) => { for (let i = 0; i < h.count; i += 1) if (Math.abs(h.x[i] - before[k][i]) > 0.3) moved += 1; });
ok('animals move over time', moved >= 5, `${moved} moved`);
run(200);
const sheepSpread1 = meanToCentroid(herd('sheep'));
ok('sheep flock together', sheepSpread1 < sheepSpread0 || sheepSpread1 < SPECIES.sheep.flock * 1.5, `${sheepSpread0.toFixed(1)} -> ${sheepSpread1.toFixed(1)} cells from centroid`);
const states = new Set(); for (const h of fauna.herds.values()) for (let i = 0; i < h.count; i += 1) states.add(h.state[i]);
ok('herds show more than one behaviour', states.size >= 2 && states.has(STATE.GRAZE), [...states].join(','));

// --- deer flee people ----------------------------------------------------------
{
  const deer = herd('deer');
  const walker = society.agents[0];
  // Pick a deer standing on calm ground so the check is about steering, not cliffs.
  let k = 0;
  for (let i = 0; i < deer.count; i += 1) if (flatAround(world, Math.floor(deer.x[i]), Math.floor(deer.z[i]), deer.floorY[i], 2)) { k = i; break; }
  deer.evade[k] = 0; // not mid-sidestep, so the first tick is a clean reaction
  walker.position.set(deer.x[k] + 3, deer.y[k], deer.z[k]);
  const d0 = Math.hypot(deer.x[k] - walker.position.x, deer.z[k] - walker.position.z);
  fauna.update(0.1);
  const bolted = deer.state[k] === STATE.FLEE && deer.speed[k] > SPECIES.deer.speed;
  let dMax = d0;
  for (let t = 0; t < 6; t += 0.3) { fauna.update(0.1); dMax = Math.max(dMax, Math.hypot(deer.x[k] - walker.position.x, deer.z[k] - walker.position.z)); }
  ok('deer flee an approaching person', bolted && dMax > d0 + 1.5, `deer ${k}: bolted=${bolted}, ${d0.toFixed(1)} -> ${dMax.toFixed(1)} cells at furthest`);
  walker.position.set(hearth.x + 0.5, hearth.y, hearth.z + 0.5);
}

// --- wolves hunt at night ------------------------------------------------------
{
  const wolves = herd('wolf'), hens = herd('chicken');
  const hensBefore = hens.count;
  society.night = true;
  // Each wolf starts a few cells from a different hen, on that hen's own ground level.
  for (let i = 0; i < wolves.count; i += 1) {
    const hen = i % hens.count;
    let placed = false;
    for (let slack = 0; slack <= 2 && !placed; slack += 1) {
      for (let dx = -4; dx <= 4 && !placed; dx += 1) for (let dz = -4; dz <= 4 && !placed; dz += 1) {
        if (Math.abs(dx) + Math.abs(dz) < 3) continue;
        const cx = Math.floor(hens.x[hen]) + dx, cz = Math.floor(hens.z[hen]) + dz;
        const gy = groundAt(world, cx, cz);
        if (gy < 0 || Math.abs(gy - hens.floorY[hen]) > slack) continue;
        wolves.x[i] = cx + 0.5; wolves.z[i] = cz + 0.5; wolves.y[i] = gy; wolves.floorY[i] = gy;
        wolves.cellX[i] = cx; wolves.cellZ[i] = cz; wolves.hunger[i] = 0.8; wolves.evade[i] = 0; placed = true;
      }
    }
  }
  run(90);
  society.night = false;
  ok('a wolf reduces the chicken count at night', hens.count < hensBefore, `${hensBefore} -> ${hens.count}`);
  ok('the kill is chronicled', logged.some((e) => /wolf took a chicken/.test(e.text)), logged.length ? logged[logged.length - 1].text : 'nothing logged');
  for (let i = 0; i < wolves.count; i += 1) { wolves.x[i] = hearth.x + 80; wolves.z[i] = hearth.z; wolves.hunger[i] = 0; }
}

// --- dogs bond and follow ------------------------------------------------------
{
  const dogs = herd('dog');
  const keeper = society.agents[1];
  // Dogs drift toward people, so by now one may already have a keeper; start this one fresh.
  dogs.bondedTo[0] = null; dogs.tame[0] = 0; dogs.tameWho[0] = null;
  keeper.position.set(dogs.x[0], dogs.y[0], dogs.z[0]);
  run(12);
  ok('a dog does not bond on a short visit', dogs.bondedTo[0] === null, `${dogs.tame[0].toFixed(1)}s so far`);
  run(12);
  ok('a dog bonds after 20 s of company', dogs.bondedTo[0] === keeper.id && keeper.journal.includes('A dog has taken to me.'), `${dogs.tame[0].toFixed(1)}s`);
  let ax = Math.floor(dogs.x[0]) + 7, az = Math.floor(dogs.z[0]), ay = -1;
  for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (let d = 7; d > 3 && ay < 0; d -= 1) {
      ax = Math.floor(dogs.x[0]) + sx * d; az = Math.floor(dogs.z[0]) + sz * d;
      if (Math.abs(floorAt(world, ax, az, dogs.floorY[0]) - dogs.floorY[0]) <= 1) ay = floorAt(world, ax, az, dogs.floorY[0]);
    }
    if (ay >= 0) break;
  }
  keeper.position.set(ax + 0.5, ay >= 0 ? ay : dogs.y[0], az + 0.5);
  const far = Math.hypot(dogs.x[0] - keeper.position.x, dogs.z[0] - keeper.position.z);
  run(40);
  const near = Math.hypot(dogs.x[0] - keeper.position.x, dogs.z[0] - keeper.position.z);
  ok('the bonded dog follows its person', near < far && near < 3.5, `${far.toFixed(1)} -> ${near.toFixed(1)} cells`);
}

// --- eggs ------------------------------------------------------------------------
{
  const stock = society.settlement.stock;
  const eggs0 = stock.eggs || 0;
  run(640);
  ok('hens lay eggs into the stores', (stock.eggs || 0) >= eggs0 + 1, `eggs ${eggs0} -> ${stock.eggs}`);
}

// --- breeding ----------------------------------------------------------------------
{
  const sheep = herd('sheep');
  const n0 = sheep.count;
  sheep.breedCooldown = 0;
  sheep.x[1] = sheep.x[0] + 0.5; sheep.z[1] = sheep.z[0]; sheep.y[1] = sheep.y[0]; sheep.floorY[1] = sheep.y[0];
  sheep.hunger[0] = 0; sheep.hunger[1] = 0; sheep.age[0] = ADULT_AGE; sheep.age[1] = ADULT_AGE;
  run(6);
  ok('two well-fed sheep produce a lamb', sheep.count === n0 + 1 && logged.some((e) => /lamb is born/.test(e.text)), `${n0} -> ${sheep.count}`);
}

// --- saves -------------------------------------------------------------------------
{
  const raw = JSON.parse(JSON.stringify(fauna.serialize()));
  const twin = new Fauna(null, world, society, {});
  twin.restore(raw);
  const a = fauna.counts(), b = twin.counts();
  ok('serialize/restore keeps counts', SPECIES_IDS.every((id) => a[id] === b[id]), JSON.stringify(b));
  ok('serialize/restore keeps bonds', twin.herds.get('dog').bondedTo[0] === fauna.herds.get('dog').bondedTo[0] && twin.herds.get('dog').bondedTo[0] !== null);
  ok('restore ignores garbage', (() => { twin.restore(null); twin.restore({ herds: { dog: { animals: [{ x: 'no' }] } } }); return twin.herds.get('dog').count === 0; })());
  twin.dispose();
}

ok('no NaN anywhere in the herds', !anyNaN());
ok('herds never exceed capacity', [...fauna.herds.values()].every((h) => h.count <= h.capacity));
ok('summary reads as a roster line', /chicken/.test(fauna.summary()) && /sheep/.test(fauna.summary()), fauna.summary());
let threw = false; try { fauna.dispose(); } catch (e) { threw = true; }
ok('fauna disposes cleanly', !threw && fauna.herds.size === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
