/** Headless checks for regrowth: the valley heals what the gatherers take. */

// Minimal DOM in case a transitive import touches a canvas under Node.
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
const { harvest, HARVEST_MEMORY } = await import('./src/agents/work.js');
const { Regrowth, serializeHarvested, restoreHarvested, SCAN_PER_CALL, MOSS_REGROW_S, EMBERWOOD_REGROW_S, PRUNE_S } = await import('./src/world/regrowth.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

const world = new World(1337);
world.ensureAround(0, 0, 3);
const settlement = { world, harvested: [] };
const society = { elapsed: 0 };
const ctx = { night: false, settlement, society };
const agent = { credit() {}, carrying: null };

/** Find a cell of `mat` within the loaded area satisfying `test(x,y,z)`. */
function findCell(mat, test) {
  for (let x = -40; x <= 40; x += 1) for (let z = -40; z <= 40; z += 1) for (let y = 95; y >= 1; y -= 1) {
    if (world.getBlock(x, y, z) === mat && test(x, y, z)) return { x, y, z };
  }
  return null;
}
const mossCell = findCell(MAT.MOSS, (x, y, z) => world.getBlock(x, y + 1, z) === MAT.VOID);
const woodCell = findCell(MAT.EMBERWOOD, (x, y, z) => world.getBlock(x, y - 1, z) !== MAT.EMBERWOOD && world.getBlock(x, y + 1, z) === MAT.EMBERWOOD);
const rockCell = findCell(MAT.CHALKRIB, () => true);
ok('world offers moss, emberwood and chalkrib to take', Boolean(mossCell && woodCell && rockCell), JSON.stringify({ mossCell, woodCell, rockCell }));

// --- harvest records the cell ----------------------------------------------
society.elapsed = 100;
harvest(agent, ctx, { action: 'forage', verb: 'foraging', cell: mossCell });
ok('harvest records the taken cell', settlement.harvested.length === 1 && settlement.harvested[0].was === MAT.MOSS && settlement.harvested[0].t === 100 && settlement.harvested[0].x === mossCell.x, JSON.stringify(settlement.harvested[0]));
ok('harvest left loam behind', world.getBlock(mossCell.x, mossCell.y, mossCell.z) === MAT.LOAM);
harvest(agent, ctx, { action: 'forage', verb: 'foraging', cell: mossCell });
ok('a missed harvest records nothing', settlement.harvested.length === 1);

// --- moss regrows only after 600s, only when still loam with void above -----
const events = [];
const regrowth = new Regrowth(world, settlement, (cell, mat) => events.push({ ...cell, mat }), () => society.elapsed);
society.elapsed = 100 + MOSS_REGROW_S - 1;
regrowth.update(1);
ok('moss does not regrow before 600s', world.getBlock(mossCell.x, mossCell.y, mossCell.z) === MAT.LOAM && settlement.harvested.length === 1);
society.elapsed = 100 + MOSS_REGROW_S;
regrowth.update(1);
ok('moss regrows at 600s', world.getBlock(mossCell.x, mossCell.y, mossCell.z) === MAT.MOSS && settlement.harvested.length === 0);
ok('regrowth is reported', events.length === 1 && events[0].mat === MAT.MOSS && events[0].x === mossCell.x);
ok('stats count it', regrowth.stats().regrown === 1 && regrowth.stats().pending === 0, JSON.stringify(regrowth.stats()));

// something built on the loam: no regrowth, entry dropped
society.elapsed = 1000;
harvest(agent, ctx, { action: 'forage', verb: 'foraging', cell: mossCell });
world.setBlock(mossCell.x, mossCell.y + 1, mossCell.z, MAT.CHALKRIB);
society.elapsed = 1000 + MOSS_REGROW_S;
regrowth.update(1);
ok('moss does not regrow under a built cell, entry is forgotten', world.getBlock(mossCell.x, mossCell.y, mossCell.z) === MAT.LOAM && settlement.harvested.length === 0);
world.setBlock(mossCell.x, mossCell.y + 1, mossCell.z, MAT.VOID);
society.elapsed = 2000;
harvest(agent, ctx, { action: 'forage', verb: 'foraging', cell: mossCell });
world.setBlock(mossCell.x, mossCell.y, mossCell.z, MAT.PALESAND);
society.elapsed = 2000 + MOSS_REGROW_S;
regrowth.update(1);
ok('moss does not regrow when the cell is no longer loam', world.getBlock(mossCell.x, mossCell.y, mossCell.z) === MAT.PALESAND && settlement.harvested.length === 0);

// --- emberwood regrows after 1500s with a sapling canopy --------------------
society.elapsed = 3000;
harvest(agent, ctx, { action: 'timber', verb: 'felling', cell: woodCell });
// Clear the trunk above so the sapling has room, as a full felling would.
for (let y = woodCell.y + 1; y < woodCell.y + 8; y += 1) world.setBlock(woodCell.x, y, woodCell.z, MAT.VOID);
ok('felling leaves a hole over solid ground', world.getBlock(woodCell.x, woodCell.y, woodCell.z) === MAT.VOID && settlement.harvested[0].was === MAT.EMBERWOOD);
society.elapsed = 3000 + EMBERWOOD_REGROW_S - 1;
regrowth.update(1);
ok('emberwood does not regrow before 1500s', world.getBlock(woodCell.x, woodCell.y, woodCell.z) === MAT.VOID);
society.elapsed = 3000 + EMBERWOOD_REGROW_S;
regrowth.update(1);
ok('emberwood regrows at 1500s', world.getBlock(woodCell.x, woodCell.y, woodCell.z) === MAT.EMBERWOOD && settlement.harvested.length === 0);
ok('a canopy sapling tops the new trunk', world.getBlock(woodCell.x, woodCell.y + 1, woodCell.z) === MAT.CANOPY);
ok('the sapling is reported', events.some((e) => e.mat === MAT.EMBERWOOD && e.x === woodCell.x));

// --- chalkrib never regrows, pruned after 3000s ------------------------------
society.elapsed = 5000;
harvest(agent, ctx, { action: 'quarry', verb: 'quarrying', cell: rockCell });
ok('quarrying records the rock', settlement.harvested.length === 1 && settlement.harvested[0].was === MAT.CHALKRIB);
society.elapsed = 5000 + PRUNE_S - 1;
regrowth.update(1);
ok('chalkrib entry waits until 3000s', settlement.harvested.length === 1 && world.getBlock(rockCell.x, rockCell.y, rockCell.z) === MAT.VOID);
society.elapsed = 5000 + PRUNE_S;
regrowth.update(1);
ok('chalkrib never regrows and is pruned', settlement.harvested.length === 0 && world.getBlock(rockCell.x, rockCell.y, rockCell.z) === MAT.VOID);

// --- per-call scan is bounded, round-robin ----------------------------------
society.elapsed = 9000;
for (let i = 0; i < 50; i += 1) settlement.harvested.push({ x: 500 + i, y: 10, z: 500, was: MAT.CHALKRIB, t: 0 });
const beforeScan = settlement.harvested.length;
regrowth.update(1);
ok('one update prunes at most 12 entries', beforeScan - settlement.harvested.length === SCAN_PER_CALL, `${beforeScan} -> ${settlement.harvested.length}`);
let calls = 0;
while (settlement.harvested.length > 0 && calls < 20) { regrowth.update(1); calls += 1; }
ok('successive updates work through the list', settlement.harvested.length === 0 && calls === 4, `${calls} more calls`);

// --- memory is capped --------------------------------------------------------
for (let i = 0; i < HARVEST_MEMORY + 25; i += 1) settlement.harvested.push({ x: i, y: 1, z: 1, was: MAT.LUMEN, t: 9000 });
harvest(agent, ctx, { action: 'forage', verb: 'foraging', cell: findCell(MAT.MOSS, (x, y, z) => world.getBlock(x, y + 1, z) === MAT.VOID) });
ok('the memory is capped at 400 and drops the oldest', settlement.harvested.length === HARVEST_MEMORY && settlement.harvested[settlement.harvested.length - 1].was === MAT.MOSS && settlement.harvested[0].x === 26, `${settlement.harvested.length}`);

// --- serialize / restore round trip -----------------------------------------
const raw = JSON.parse(JSON.stringify(serializeHarvested(settlement)));
const other = { world };
restoreHarvested(other, raw);
ok('serialize/restore round-trips the list', other.harvested.length === settlement.harvested.length && JSON.stringify(other.harvested) === JSON.stringify(settlement.harvested));
ok('restore ignores garbage', (restoreHarvested(other, [null, { x: 'a' }, { x: 1, y: 2, z: 3, was: 3, t: 4 }]), other.harvested.length === 1));
ok('restore of a missing key is harmless', (restoreHarvested(other, undefined), other.harvested.length === 1));
ok('a settlement without memory serialises to an empty list', serializeHarvested({}).length === 0);
ok('a settlement without memory updates without throwing', (() => { try { new Regrowth(world, {}).update(1); return true; } catch (e) { return false; } })());

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
