/** Headless checks for roads, the town blueprints, and upkeep. */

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

const { MAT, MATERIALS, SEA_LEVEL, isSolid } = await import('./src/core/constants.js');
const { World } = await import('./src/world/world.js');
const { surfaceHeight } = await import('./src/world/generator.js');
const { floorAt, standable } = await import('./src/agents/pathfind.js');
const { Settlement } = await import('./src/agents/settlement.js');
const { Roads, roadPlan, onRoad, planRoadsWhenReady, ROAD_MAT, ROAD_SPEED, RUT_AT } = await import('./src/world/roads.js');
const { TOWN_BLUEPRINTS, bridgePlan, bridgeBlueprint, housePlan } = await import('./src/agents/blueprintsTown.js');
const { Upkeep, INSPECT_EVERY_S, FAIL_CHANCE } = await import('./src/agents/upkeep.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

// --- a world with a settlement on real ground --------------------------------
const world = new World(1337);
world.ensureAround(0, 0, 4);
/** True when consecutive cells are 4-adjacent with at most the pathfinder's two-cell drop. */
const connectedRoad = (cells) => cells.length > 0 && cells.every((b, i) => {
  if (i === 0) return true;
  const a = cells[i - 1];
  return Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1 && Math.abs(a.y - b.y) <= 2;
});

/** First moss or loam column near the origin with open ground: a straight road 20 cells out and reachable hubs. */
function findGround() {
  for (let x = -30; x <= 30; x += 3) for (let z = -30; z <= 30; z += 3) {
    const y = surfaceHeight(1337, x, z);
    const m = world.getBlock(x, y, z);
    if (m !== MAT.MOSS && m !== MAT.LOAM) continue;
    const fy = floorAt(world, x, z, y + 1);
    if (fy <= 0 || !standable(world, x, fy, z)) continue;
    const road = roadPlan({ x, y: fy, z: z + 3 }, { x: x + 20, y: fy, z: z + 3 }, world);
    const end = road[road.length - 1];
    if (road.length < 18 || !connectedRoad(road) || end.x !== x + 20 || end.z !== z + 3) continue;
    const hubs = new Roads(world, new Settlement(world, { x, y: fy, z })).hubs();
    if (['store', 'well', 'plot'].every((k) => roadPlan(hubs.hearth, hubs[k], world).length > 0)) return { x, y: fy, z };
  }
  return null;
}
const ground = findGround();
ok('found ground near the origin', Boolean(ground), JSON.stringify(ground));
const settlement = new Settlement(world, ground);
settlement.stock.stone = 500; settlement.stock.timber = 500; settlement.stock.lumen = 50;
const hearth = settlement.hearth;

// --- road plan: connected surface cells ------------------------------------
const far = { x: hearth.x + 20, y: hearth.y, z: hearth.z + 3 };
const plan = roadPlan({ x: hearth.x, y: hearth.y, z: hearth.z + 3 }, far, world);
ok('road plan reaches 20 cells away', plan.length >= 18, `${plan.length} cells`);
ok('road cells are 4-connected with steps of at most two', connectedRoad(plan));
const surface = plan.every((c) => isSolid(world.getBlock(c.x, c.y, c.z)) && !isSolid(world.getBlock(c.x, c.y + 1, c.z)));
ok('road cells are surface floor cells', surface);
ok('road material is packed earth or the palesand fallback', ROAD_MAT === (MAT.PACKEDEARTH !== undefined ? MAT.PACKEDEARTH : MAT.PALESAND) && plan.every((c) => c.id === ROAD_MAT), `id=${ROAD_MAT}`);
const last = plan[plan.length - 1] || { x: NaN, z: NaN };
ok('road ends at the destination', last.x === far.x && last.z === far.z);

// --- laying, onRoad, speed --------------------------------------------------
const events = [];
const roads = new Roads(world, settlement, { log: (text, data) => events.push({ text, data }) });
const first = plan[0];
ok('laying sets the material', roads.lay(first) && world.getBlock(first.x, first.y, first.z) === ROAD_MAT);
ok('onRoad is true standing on a laid cell', onRoad(world, first.x, first.y + 1, first.z));
ok('road speed factor is 1.35', ROAD_SPEED === 1.35);
ok('floor still standable after paving', floorAt(world, first.x, first.z, first.y + 1) === first.y + 1);

// --- wear and ruts ------------------------------------------------------------
const hauler = { id: 'hauler', carrying: { key: 'stone', amount: 3 }, position: { x: first.x + 0.5, y: first.y + 1, z: first.z + 0.5 } };
const off = { x: first.x + 0.5, y: first.y + 1, z: first.z + 5.5 };
for (let i = 0; i < RUT_AT; i += 1) {
  roads.traverse(hauler);
  hauler.position = { ...off }; roads.traverse(hauler);
  hauler.position = { x: first.x + 0.5, y: first.y + 1, z: first.z + 0.5 };
}
const key = `${first.x},${first.y},${first.z}`;
ok('wear accumulates per loaded crossing', roads.wear.get(key) === RUT_AT, `wear=${roads.wear.get(key)}`);
const unloaded = { id: 'walker', carrying: null, position: { ...hauler.position } };
roads.traverse(unloaded);
ok('an unloaded walker adds no wear', roads.wear.get(key) === RUT_AT);
roads.traverse(hauler);
ok('cell ruts to loam past the threshold', world.getBlock(first.x, first.y, first.z) === MAT.LOAM && roads.ruts === 1);
const rutRepair = roads.pending.find((c) => c.x === first.x && c.z === first.z);
ok('rut queues a repair cell', Boolean(rutRepair) && rutRepair.repair === true && rutRepair.id === ROAD_MAT);
roads.syncQueue();
const queued = settlement.queue.find((c) => c.x === first.x && c.y === first.y && c.z === first.z);
ok('repair reaches the settlement queue with the shape claimWork expects', Boolean(queued) && queued.label === 'road' && queued.repair === true);
const claimedRoad = settlement.queue.find((c) => c.repair);
ok('a builder can claim and complete a road cell', Boolean(claimedRoad) && settlement.completeWork({ ...claimedRoad, key: `${claimedRoad.x},${claimedRoad.y},${claimedRoad.z}` }, { credit() {} }) && world.getBlock(first.x, first.y, first.z) === ROAD_MAT);
roads.syncQueue();
ok('laid pending cell is dropped', !roads.pending.some((c) => c.x === first.x && c.z === first.z));

// --- planRoadsWhenReady --------------------------------------------------------
ok('no road before the storehouse stands', planRoadsWhenReady(settlement, roads) === 0 && roads.planned.size === 0);
settlement.built.add('store');
const started = planRoadsWhenReady(settlement, roads);
ok('storehouse done: hearth to storehouse road queued', started === 1 && roads.planned.has('store') && roads.pending.length > 0, `${roads.pending.length} cells`);
ok('road planning is logged', events.some((e) => e.data && e.data.kind === 'road'));
ok('a second call queues nothing new', planRoadsWhenReady(settlement, roads) === 0);
settlement.built.add('well'); settlement.built.add('plot');
ok('well and plot open their roads', planRoadsWhenReady(settlement, roads) === 2 && roads.planned.has('well') && roads.planned.has('plot'));
const blocked = new Roads(world, settlement);
blocked.hubs = () => ({ hearth: { x: 0, y: 200, z: 0 }, store: { x: 1, y: 200, z: 0 } });
ok('an unreachable road is not marked planned and waits to retry', planRoadsWhenReady(settlement, blocked) === 0 && !blocked.planned.has('store') && blocked.retry.get('store') > 0);
roads.update({ agents: [hauler] });
ok('update stocks the settlement queue', settlement.queue.filter((c) => c.blueprint === 'road').length === roads.pending.length);
const s = roads.serialize();
const roads2 = new Roads(world, settlement); roads2.restore(JSON.parse(JSON.stringify(s)));
ok('roads round-trip through serialize/restore', roads2.planned.size === roads.planned.size && roads2.pending.length === roads.pending.length && roads2.ruts === 1);

// --- town blueprints ------------------------------------------------------------
const origin = { ...hearth };
const townOk = TOWN_BLUEPRINTS.every((b) => {
  const cells = b.plan(origin);
  return cells.length > 0 && cells.every((c) => Number.isInteger(c.id) && c.id > 0 && c.id < MATERIALS.length);
});
ok('every town blueprint plans non-empty cells with ids in MATERIALS range', townOk, `${TOWN_BLUEPRINTS.length} blueprints`);
ok('town priorities lie in 4..9', TOWN_BLUEPRINTS.every((b) => b.priority >= 4 && b.priority <= 9));
ok('town ids unique', new Set(TOWN_BLUEPRINTS.map((b) => b.id)).size === TOWN_BLUEPRINTS.length);
const house = housePlan(4, 4, 3, 0, 0)(origin);
ok('house has a doorway and two canopy layers', !house.some((c) => c.x === origin.x + 2 && c.z === origin.z && c.y < origin.y + 2) && house.some((c) => c.y === origin.y + 4 && c.id === MAT.CANOPY));
const mill = TOWN_BLUEPRINTS.find((b) => b.id === 'mill').plan(origin);
ok('mill is six high with a lumen top', mill.some((c) => c.id === MAT.LUMEN && c.y === origin.y + 7));
const wall = TOWN_BLUEPRINTS.find((b) => b.id === 'wallNorth').plan(origin);
ok('wall has posts every four cells', wall.filter((c) => c.y === origin.y + 1).length === Math.ceil(31 / 4) && wall.every((c) => c.id === MAT.CHALKRIB));
const bridge = bridgePlan({ x: 10, z: 40 }, { x: 22, z: 40 });
ok('bridge cells sit at SEA_LEVEL+1, two wide, emberwood', bridge.length === 26 && bridge.every((c) => c.y === SEA_LEVEL + 1 && c.id === MAT.EMBERWOOD));
ok('bridge blueprint wraps as a queue-able plan', bridgeBlueprint('bridgeA', { x: 0, z: 0 }, { x: 0, z: 5 }).plan().length === 12);
const reserved = [[-6, 0, 4, 4], [-5 - 1, 3 - 1, 3, 3], [0, -8, 6, 6], [7, -2, 4, 4], [7, 4, 4, 4], [-8, 7, 2, 2], [8, 8, 8, 8], [-3, 6, 1, 1], [-9, -6, 3, 3], [-2, -2, 5, 5]];
const collides = TOWN_BLUEPRINTS.some((b) => b.plan({ x: 0, y: 10, z: 0 }).some((c) => reserved.some(([x, z, w, d]) => c.x >= x && c.x < x + w && c.z >= z && c.z < z + d)));
ok('town blueprints avoid the existing footprints', !collides);

// --- upkeep -------------------------------------------------------------------
// Everything is up: the queue is empty and only the hearth stands.
settlement.queue.length = 0; settlement.claimed.clear(); settlement.currentBlueprint = null;
settlement.built.clear();
settlement.built.add('hearth');
// Stand the hearth up so upkeep has something intact to inspect.
const { BLUEPRINTS } = await import('./src/agents/blueprints.js');
for (const c of BLUEPRINTS[0].plan(origin)) world.setBlock(c.x, c.y, c.z, c.id);
const log = [];
const society = { log: { record: (kind, who, text, data) => log.push({ kind, who, text, data }) } };
const seq = [0, 0, 0.01];
let si = 0;
const rand = () => seq[si++ % seq.length];
const upkeep = new Upkeep(world, settlement, society, rand);
upkeep.update(INSPECT_EVERY_S - 1);
ok('no inspection before 1800 s', upkeep.stats().inspections === 0);
upkeep.update(1);
const st = upkeep.stats();
ok('upkeep inspects and breaks a cell on a bad roll', st.inspections === 1 && st.failures === 1 && st.pending === 1, JSON.stringify(st));
const broken = upkeep.pending[0];
ok('broken cell is void in the world', world.getBlock(broken.x, broken.y, broken.z) === MAT.VOID);
ok('repair is queued first with label and repair flag', settlement.queue[0] && settlement.queue[0].repair === true && settlement.queue[0].label === 'repairing the hearth' && settlement.queue[0].x === broken.x);
ok('decay is logged as an event', log.some((e) => e.kind === 'event' && /of the hearth/.test(e.text)), log[0] && log[0].text);
const repairSite = settlement.claimWork({ id: 'mason' });
settlement.completeWork(repairSite, { credit() {} });
upkeep.update(0);
ok('a completed repair clears the pending list and is logged', upkeep.stats().pending === 0 && upkeep.stats().repaired === 1 && log.some((e) => /mended/.test(e.text)));
const luckySeq = [0, 0, 0.5];
si = 0;
const upkeep2 = new Upkeep(world, settlement, society, () => luckySeq[si++ % luckySeq.length]);
upkeep2.update(INSPECT_EVERY_S);
ok('a good roll breaks nothing', upkeep2.stats().failures === 0 && FAIL_CHANCE === 0.08);
const u = upkeep.serialize();
const upkeep3 = new Upkeep(world, settlement, society, rand); upkeep3.restore(JSON.parse(JSON.stringify(u)));
ok('upkeep round-trips', upkeep3.stats().failures === 1 && upkeep3.stats().repaired === 1);

// --- nothing NaN ---------------------------------------------------------------
const numbers = [...Object.values(roads.stats()), ...Object.values(upkeep.stats()), ...plan.flatMap((c) => [c.x, c.y, c.z]), ...bridge.flatMap((c) => [c.x, c.y, c.z])];
ok('nothing NaN', numbers.every((n) => Number.isFinite(n)));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
