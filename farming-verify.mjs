/** Headless checks for the farm: plots, crops, shearing, milking, butchering, hunting, fishing, the larder, saves. */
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

const { MAT } = await import('./src/core/constants.js');
const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { Fauna } = await import('./src/fauna/fauna.js');
const { Farm, CROP_SECONDS, RIPE, GRAIN_PER_CELL } = await import('./src/agents/farm.js');
const { FARM_ACTIONS, takeFood, foodStock, FOOD_ORDER, WOOL_EVERY, MILK_EVERY } = await import('./src/agents/actionsFarm.js');
const { FARM_BLUEPRINTS, plotPlan, penPlan, coopPlan, barnPlan } = await import('./src/agents/blueprintsFarm.js');
const { BLUEPRINTS } = await import('./src/agents/blueprints.js');
const { groundAt } = await import('./src/fauna/ground.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const society = new Society(world, scene, { x: 0, y: 53, z: 0 });
const fauna = new Fauna(scene, world, society, { log: (text, data) => society.log.record('event', null, text, data) });
const farm = new Farm(world, society.settlement, society);
society.fauna = fauna;
society.farm = farm;
const settlement = society.settlement;
const hearth = settlement.hearth;
const ctx = { night: false, settlement, society };
const action = (id) => FARM_ACTIONS.find((a) => a.id === id);
const run = (plan, agent) => plan.complete(agent, ctx, plan);
const advance = (seconds) => { for (let t = 0; t < seconds; t += 5) { society.elapsed += 5; farm.update(5); } };
const placeAt = (agent, x, z) => { agent.position.set(x + 0.5, groundAt(world, x, z) || hearth.y, z + 0.5); };
const logs = (test) => society.log.recent({ kind: 'work', limit: 40 }).filter((e) => test(e));

// --- the ground ----------------------------------------------------------------
ok('eight farm actions', FARM_ACTIONS.length === 8 && ['shear','milk','plant','tend','reap','butcher','hunt','fish'].every((id) => action(id)), FARM_ACTIONS.map((a) => a.id).join(','));
const place = farm.placement();
ok('the first plot is placed at hearth +8,+8', place.x === hearth.x + 8 && place.z === hearth.z + 8, `${place.x},${place.z}`);
const plot = farm.till(place);
ok('a plot tills to 4x4 loam', plot.cells.length === 16 && plot.cells.every((c) => world.getBlock(c.x, c.y, c.z) === MAT.LOAM));
ok('tilling twice returns the same plot', farm.till(place) === plot && farm.plots.length === 1);

// --- sowing, growing, reaping --------------------------------------------------
const forager = society.agents.find((a) => a.role === 'forager');
forager.carrying = null;
settlement.stock.grain = 0;
ok('sowing scores with free seed and no grain', action('plant').score(forager, ctx) > 0, action('plant').score(forager, ctx).toFixed(2));
run(action('plant').begin(forager, ctx), forager);
const sown = plot.cells[0];
ok('the sower puts a crop in the first empty cell', Boolean(sown.crop) && sown.crop.stage === 0 && farm.freeSeeds === 3);
farm.plant(plot, 1);
advance(CROP_SECONDS / 3);
ok('a third grown is still bare loam', sown.crop.stage === 1 && world.getBlock(sown.x, sown.y, sown.z) === MAT.LOAM, `stage ${sown.crop.stage}`);
advance(CROP_SECONDS / 3 + 5);
ok('two thirds grown shows as moss', sown.crop.stage === 2 && world.getBlock(sown.x, sown.y, sown.z) === MAT.MOSS, `stage ${sown.crop.stage}`);
ok('a growing plot is not yet reapable', action('reap').score(forager, ctx) === 0);
advance(CROP_SECONDS / 3);
ok('900 s ripens the crop with a canopy marker above', sown.crop.stage === RIPE && world.getBlock(sown.x, sown.y + 1, sown.z) === MAT.CANOPY && sown.marked);
ok('ripening is chronicled', society.log.recent({ kind: 'event', limit: 10 }).some((e) => /ripened/.test(e.text)));
const cook = society.agents.find((a) => a.role === 'cook');
cook.carrying = null;
ok('reap scores for the cook once ripe', action('reap').score(cook, ctx) > 0);
run(action('reap').begin(cook, ctx), cook);
ok('reaping yields 4 grain per ripe cell into the pack', cook.carrying && cook.carrying.key === 'grain' && cook.carrying.amount === 2 * GRAIN_PER_CELL, JSON.stringify(cook.carrying));
ok('reaping clears the marker and the crop', !sown.crop && !sown.marked && world.getBlock(sown.x, sown.y + 1, sown.z) === MAT.VOID && world.getBlock(sown.x, sown.y, sown.z) === MAT.LOAM);

// --- tending -------------------------------------------------------------------
const other = farm.till({ x: hearth.x - 14, z: hearth.z + 12 });
farm.plant(plot, 2); farm.plant(other, 2);
const herder = society.agents.find((a) => a.role === 'herder');
herder.carrying = null;
ok('tend scores for the herder while something grows', action('tend').score(herder, ctx) > 0);
farm.tend(plot);
advance(300);
const tended = plot.cells[2].crop.growth, untended = other.cells[2].crop.growth;
ok('a tended plot grows 20% faster', Math.abs(tended / untended - 1.2) < 0.01, `${tended.toFixed(0)} vs ${untended.toFixed(0)}`);

// --- the animals -----------------------------------------------------------------
const sheep = fauna.herds.get('sheep'), cows = fauna.herds.get('cow');
placeAt(herder, hearth.x + 3, hearth.z + 3);
// The starting flock was collected earlier today; only the two test animals are due.
for (const h of [sheep, cows]) for (let i = 0; i < h.count; i += 1) h.yieldClock[i] = Math.max(1, society.elapsed);
const si = sheep.add(herder.position.x + 1, herder.position.y, herder.position.z, { yieldClock: 0 });
const ci = cows.add(herder.position.x - 1, herder.position.y, herder.position.z, { yieldClock: 0 });
ok('shear and milk score for the herder', action('shear').score(herder, ctx) > 0 && action('milk').score(herder, ctx) > 0);
const shearPlan = action('shear').begin(herder, ctx);
ok('shearing walks to the sheep', shearPlan.destination && Math.hypot(shearPlan.destination.x - sheep.x[si], shearPlan.destination.z - sheep.z[si]) < 3);
run(shearPlan, herder);
ok('shearing yields 2 wool', herder.carrying && herder.carrying.key === 'wool' && herder.carrying.amount === 2 && sheep.yieldClock[si] > 0);
herder.carrying = null;
const milkPlan = action('milk').begin(herder, ctx);
ok('milking dwells 8', milkPlan.dwell === 8);
run(milkPlan, herder);
ok('milking yields 1 milk', herder.carrying && herder.carrying.key === 'milk' && herder.carrying.amount === 1);
herder.carrying = null;
const t0 = society.elapsed;
ok('a shorn sheep and a milked cow are not ready again at once', action('shear').score(herder, ctx) === 0 && action('milk').score(herder, ctx) === 0);
society.elapsed = t0 + MILK_EVERY + 1;
ok('the cow is ready after the milking interval, the sheep not yet', action('milk').score(herder, ctx) > 0 && action('shear').score(herder, ctx) === 0);
society.elapsed = t0 + WOOL_EVERY + 1;
ok('the sheep is ready after the wool interval', action('shear').score(herder, ctx) > 0);

// --- butchering ------------------------------------------------------------------
const pigs = fauna.herds.get('pig');
settlement.stock.forage = 10; settlement.stock.grain = 0;
while (pigs.count < 5) pigs.add(cook.position.x + 1, cook.position.y, cook.position.z);
ok('nobody butchers while the larder holds', action('butcher').score(cook, ctx) === 0);
settlement.stock.forage = 2;
ok('scarcity and a herd over three make butchering thinkable', action('butcher').score(cook, ctx) > 0);
const softHeart = society.agents.find((a) => a !== cook && a.traits.warmth >= 0.65);
softHeart.position.copy(cook.position);
const resentBefore = softHeart.affect.resentment;
const pigsBefore = pigs.count;
const bPlan = action('butcher').begin(cook, ctx);
cook.carrying = null;
run(bPlan, cook);
ok('butchering removes one animal and yields 5 meat', pigs.count === pigsBefore - 1 && cook.carrying && cook.carrying.key === 'meat' && cook.carrying.amount === 5);
ok('the killing is logged plainly', logs((e) => e.who === cook.id && /slaughtered a pig/.test(e.text)).length === 1);
ok('a warm-hearted witness holds a grudge', softHeart.affect.resentment > resentBefore, `${resentBefore.toFixed(2)} -> ${softHeart.affect.resentment.toFixed(2)}`);
cook.carrying = null;
while (pigs.count > 3) pigs.remove(pigs.count - 1);
while (sheep.count > 3) sheep.remove(sheep.count - 1);
ok('a herd of three is spared', action('butcher').score(cook, ctx) === 0);

// --- hunting ---------------------------------------------------------------------
const deer = fauna.herds.get('deer');
const scout = society.agents.find((a) => a.role === 'scout');
while (deer.count) deer.remove(deer.count - 1);
ok('no deer, no hunt', action('hunt').score(scout, ctx) === 0);
let threw = false;
try { run(action('hunt').begin(scout, ctx), scout); } catch { threw = true; }
ok('a hunt with no deer never throws', !threw && !scout.carrying);
ok('nobody hunts at night', action('hunt').score(scout, { ...ctx, night: true }) === 0);
placeAt(scout, hearth.x + 5, hearth.z - 5);
deer.add(scout.position.x + 2, scout.position.y, scout.position.z);
ok('a deer within range draws the scout', action('hunt').score(scout, ctx) > 0 && action('hunt').score(cook, ctx) === 0);
const rnd = Math.random;
Math.random = () => 0.2;
run(action('hunt').begin(scout, ctx), scout);
ok('a lucky shot yields 4 meat and a hide, deer gone', deer.count === 0 && scout.carrying && scout.carrying.key === 'meat' && scout.carrying.amount === 4 && settlement.stock.hide === 1);
scout.carrying = null;
const d2 = deer.add(scout.position.x + 2, scout.position.y, scout.position.z);
Math.random = () => 0.9;
run(action('hunt').begin(scout, ctx), scout);
ok('a miss is logged and the deer bolts', deer.count === 1 && !scout.carrying && deer.state[d2] === 2 && logs((e) => e.who === scout.id && /missed/.test(e.text)).length === 1);

// --- fishing ---------------------------------------------------------------------
const water = settlement.waterSpot(cook);
if (water) {
  Math.random = () => 0.1;
  run(action('fish').begin(cook, ctx), cook);
  ok('a good cast lands 2 fish', cook.carrying && cook.carrying.key === 'fish' && cook.carrying.amount === 2);
  cook.carrying = null;
  Math.random = () => 0.9;
  run(action('fish').begin(cook, ctx), cook);
  ok('a bad cast is logged, nothing carried', !cook.carrying && logs((e) => /caught nothing/.test(e.text)).length === 1);
} else {
  ok('no water, no fishing', action('fish').score(cook, ctx) === 0);
  ok('fishing begin tolerates no water', Boolean(action('fish').begin(cook, ctx).destination));
}
Math.random = rnd;

// --- the larder ------------------------------------------------------------------
Object.assign(settlement.stock, { forage: 0, grain: 2, meat: 1, fish: 0, eggs: 3 });
ok('food counts every edible stock', foodStock(settlement.stock) === 6 && FOOD_ORDER[0] === 'forage');
const order = [takeFood(settlement), takeFood(settlement), takeFood(settlement), takeFood(settlement), takeFood(settlement), takeFood(settlement)];
ok('the hearth draws forage, then grain, then meat, then fish, then eggs', order.join(',') === 'grain,grain,meat,eggs,eggs,eggs', order.join(','));
ok('a bare larder yields nothing', takeFood(settlement) === null);

// --- pens --------------------------------------------------------------------------
farm.addPen(hearth.x + 3, hearth.z + 12);
const penned = sheep.add(hearth.x + 4, hearth.y, hearth.z + 10);
ok('livestock within 6 cells of a pen centre are kept', farm.kept(sheep).includes(penned) && farm.isKept(hearth.x + 3, hearth.z + 12) && !farm.isKept(hearth.x + 30, hearth.z));

// --- saves ---------------------------------------------------------------------------
{
  const raw = JSON.parse(JSON.stringify(farm.serialize()));
  const world2 = new World(1337);
  world2.ensureAround(0, 0, 3);
  const society2 = new Society(world2, new THREE.Scene(), { x: 0, y: 53, z: 0 });
  society2.elapsed = society.elapsed;
  const farm2 = new Farm(world2, society2.settlement, society2);
  farm2.restore(raw);
  const c = farm2.plots[0].cells[2];
  ok('plots, pens and growth survive a save', farm2.plots.length === 2 && farm2.pens.length === 1 && c.crop && Math.abs(c.crop.growth - plot.cells[2].crop.growth) < 1e-6 && farm2.freeSeeds === farm.freeSeeds);
  ok('restored crops are drawn again', farm2.plots[0].cells.every((cell) => world2.getBlock(cell.x, cell.y, cell.z) === (cell.crop && cell.crop.stage >= 2 ? MAT.MOSS : MAT.LOAM)));
  farm2.restore(null); farm2.restore({ plots: 'nonsense' });
  ok('a bad save is ignored', farm2.plots.length === 2);
}

// --- blueprints ------------------------------------------------------------------------
{
  const o = { x: 0, y: 60, z: 0 };
  const cells = plotPlan(o);
  ok('plot plan tills 16 loam and sets three corner posts', cells.filter((c) => c.id === MAT.LOAM && c.y === 59).length === 16 && cells.filter((c) => c.id === MAT.EMBERWOOD).length === 3);
  const pen = penPlan(o);
  ok('pen plan is a 6x6 emberwood ring with one gap', pen.length === 19 && pen.every((c) => c.id === MAT.EMBERWOOD && c.y === 60));
  const coop = coopPlan(o), barn = barnPlan(o);
  ok('coop is chalkrib under canopy, barn is emberwood on chalkrib', coop.some((c) => c.id === MAT.CHALKRIB) && coop.filter((c) => c.id === MAT.CANOPY).length === 9 && barn.some((c) => c.id === MAT.EMBERWOOD) && barn.filter((c) => c.id === MAT.CANOPY).length === 24);
  const footprint = (list) => new Set(list.map((c) => `${c.x},${c.z}`));
  const farmIds = new Set(FARM_BLUEPRINTS.map((b) => b.id));
  const old = footprint(BLUEPRINTS.filter((b) => b.id !== 'hearth' && !farmIds.has(b.id)).flatMap((b) => b.plan(o)));
  const mine = FARM_BLUEPRINTS.flatMap((b) => b.plan(o));
  ok('farm buildings avoid the existing structures and the hearth', mine.every((c) => !old.has(`${c.x},${c.z}`) && Math.max(Math.abs(c.x), Math.abs(c.z)) > 2));
  const pri = FARM_BLUEPRINTS.map((b) => b.priority);
  ok('farm blueprints carry their priorities', pri.join(',') === '1.6,2.5,2.6,3.5' && FARM_BLUEPRINTS.every((b) => b.id && b.label));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
