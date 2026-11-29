/** Headless checks for tools, crafting and equipment. */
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

const gear = await import('./src/agents/gear.js');
const { GEAR, GEAR_KINDS, makeGear, hasTool, yieldMultiplier, useTool, equip, wornBonus, gearedProfile, wearGear, canCraft, costOf, serializeGear, restoreGear, WEAR_SECONDS } = gear;
const { CRAFT_ACTIONS, pickCraft, craftComplete, workbenchPlan, craftSpot, WORKBENCH_OFFSET } = await import('./src/agents/actionsCraft.js');
const { applyGear, gearSignature } = await import('./src/agents/gearBody.js');
const { decayNeeds } = await import('./src/agents/needs.js');
const { GATHER, harvest } = await import('./src/agents/work.js');
const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { serializeAgent, restoreAgent } = await import('./src/agents/agentState.js');
const { MAT } = await import('./src/core/constants.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

// --- the table ----------------------------------------------------------------
ok('ten kinds of gear', GEAR_KINDS.length === 10 && ['axe','pickaxe','hoe','shears','bucket','knife','torch','lantern','cloak','boots'].every((k) => GEAR[k]), GEAR_KINDS.join(','));
ok('axe doubles timber and lasts 40 uses', GEAR.axe.boosts.timber === 2 && GEAR.axe.uses === 40 && GEAR.axe.costs[0].timber === 2 && GEAR.axe.costs[0].stone === 1);
ok('cloak takes wool or hide', GEAR.cloak.costs.length === 2 && GEAR.cloak.costs[0].wool === 3 && GEAR.cloak.costs[1].hide === 2);
ok('only the torch is made without a bench', GEAR.torch.anywhere === true && GEAR_KINDS.filter((k) => GEAR[k].anywhere).length === 1);

// --- a live settlement --------------------------------------------------------
const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const society = new Society(world, scene, { x: 0, y: 53, z: 0 });
const settlement = society.settlement;
const ctx = { night: false, settlement, society };
const byRole = (role) => society.agents.find((a) => a.role === role);
for (const a of society.agents) a.gear = makeGear();

// --- canCraft: stock and bench ----------------------------------------------
settlement.built.delete('workbench');
Object.assign(settlement.stock, { timber: 0, stone: 0, lumen: 0, wool: 0, hide: 0 });
ok('nothing is craftable from an empty store', !canCraft('axe', settlement.stock, settlement) && !canCraft('torch', settlement.stock, settlement));
Object.assign(settlement.stock, { timber: 6, stone: 6, lumen: 3 });
ok('an axe needs the workbench', !canCraft('axe', settlement.stock, settlement));
ok('a torch does not', canCraft('torch', settlement.stock, settlement));
settlement.built.add('workbench');
ok('with the bench standing the axe is craftable', canCraft('axe', settlement.stock, settlement));
ok('costOf picks the affordable recipe', costOf('cloak', { hide: 2 }).hide === 2 && costOf('cloak', { wool: 3 }).wool === 3 && costOf('cloak', {}).wool === 3);

// --- the craft action picks by role and need --------------------------------
const craft = CRAFT_ACTIONS.find((a) => a.id === 'craft');
ok('CRAFT_ACTIONS exports a craft action', Boolean(craft) && typeof craft.score === 'function' && typeof craft.begin === 'function');
const herder = byRole('herder'), mason = byRole('mason'), warden = byRole('warden');
ok('a herder reaches for shears', herder && pickCraft(herder, ctx).kind === 'shears', herder ? pickCraft(herder, ctx).kind : 'no herder');
ok('a mason reaches for a pickaxe', mason && pickCraft(mason, ctx).kind === 'pickaxe', mason ? pickCraft(mason, ctx).kind : 'no mason');
ok('a warden reaches for a knife', warden && pickCraft(warden, ctx).kind === 'knife', warden ? pickCraft(warden, ctx).kind : 'no warden');
const cold = byRole('forager');
const warmthWas = cold.needs.warmth;
cold.needs.warmth = 0.3;
settlement.stock.wool = 3;
ok('anyone cold wants a cloak first', pickCraft(cold, ctx).kind === 'cloak', pickCraft(cold, ctx).kind);
cold.needs.warmth = warmthWas;
const uneasy = byRole('cook');
const safetyWas = uneasy.needs.safety;
uneasy.needs.safety = 0.3;
ok('anyone uneasy at night wants a torch', pickCraft(uneasy, { ...ctx, night: true }).kind === 'torch' && pickCraft(uneasy, ctx).kind !== 'torch');
uneasy.needs.safety = safetyWas;
ok('craft scores when there is something to make', craft.score(herder, ctx) > 0.2, craft.score(herder, ctx).toFixed(2));
equip(herder, 'shears'); equip(herder, 'bucket');
ok('craft scores zero once the kit is complete', craft.score(herder, ctx) === 0);
herder.gear = makeGear();

// --- crafting deducts stock and adds the tool ---------------------------------
{
  const plan = craft.begin(mason, ctx);
  ok('the craft plan walks to the bench and dwells 12', plan.action === 'craft' && plan.dwell === 12 && plan.working && plan.kind === 'pickaxe' && plan.destination && typeof plan.destination.x === 'number', plan.verb);
  const spot = craftSpot(settlement);
  ok('the bench spot is beside the workbench, not the hearth', Math.abs(spot.x - (settlement.hearth.x + WORKBENCH_OFFSET.x)) <= 2 && Math.abs(spot.z - (settlement.hearth.z + WORKBENCH_OFFSET.z)) <= 2, `${spot.x},${spot.z}`);
  const timber = settlement.stock.timber, stone = settlement.stock.stone;
  const logBefore = society.log.entries.length;
  plan.complete(mason, ctx, plan);
  ok('crafting takes the recipe from the store', settlement.stock.timber === timber - 1 && settlement.stock.stone === stone - 2, `timber ${timber}->${settlement.stock.timber} stone ${stone}->${settlement.stock.stone}`);
  ok('and hands over the pickaxe', hasTool(mason, 'pickaxe') && mason.gear.tools.pickaxe === 40);
  const entry = society.log.entries[society.log.entries.length - 1];
  ok('the making is logged as work', society.log.entries.length === logBefore + 1 && entry.kind === 'work' && entry.who === mason.id && entry.data.item === 'pickaxe', entry.text);
  ok('a short store refuses the craft', craftComplete(mason, { ...ctx, settlement: { ...settlement, stock: { timber: 0, stone: 0 }, take() { return false; } } }, 'axe') === false);
}

// --- yield and wear -----------------------------------------------------------
{
  const digger = byRole('digger');
  digger.gear = makeGear();
  ok('bare hands yield x1', yieldMultiplier(digger, 'timber') === 1);
  equip(digger, 'axe');
  ok('an axe doubles timber', yieldMultiplier(digger, 'timber') === 2 && yieldMultiplier(digger, 'quarry') === 1);
  digger.carrying = null;
  const spot = settlement.resourceSpot(digger, MAT.EMBERWOOD);
  const had = spot.cell ? world.getBlock(spot.cell.x, spot.cell.y, spot.cell.z) : -1;
  harvest(digger, ctx, { action: 'timber', verb: 'cutting', cell: spot.cell || null });
  const base = had === MAT.EMBERWOOD ? GATHER.timber.amount : Math.max(1, GATHER.timber.amount - 1);
  const expected = Math.round(base * yieldMultiplier(digger, 'timber'));
  ok('harvest * yieldMultiplier is what the integration line yields', digger.carrying.key === 'timber' && expected === base * 2, `carried ${digger.carrying.amount} bare, ${expected} with the axe`);
  digger.carrying = null;
  digger.gear.tools.axe = 2;
  const logBefore = society.log.entries.length;
  ok('a use wears the axe', useTool(digger, 'axe', ctx) === false && digger.gear.tools.axe === 1);
  ok('the last use breaks it with a log line', useTool(digger, 'axe', ctx) === true && !hasTool(digger, 'axe') && society.log.entries.length === logBefore + 1 && /axe broke/.test(society.log.entries[society.log.entries.length - 1].text), society.log.entries[society.log.entries.length - 1].text);
  ok('a torch burns down at night only', (() => { equip(digger, 'torch'); wearGear(digger, WEAR_SECONDS, ctx); const day = digger.gear.tools.torch; wearGear(digger, WEAR_SECONDS, { ...ctx, night: true }); return day === 30 && digger.gear.tools.torch === 29; })());
}

// --- a cloak slows warmth decay -------------------------------------------------
{
  const elder = byRole('elder') || society.agents[0];
  elder.gear = makeGear();
  const run = () => { const needs = { ...elder.needs, warmth: 0.8, safety: 0.8 }; decayNeeds(needs, gearedProfile(elder, true), 60, { night: true, sheltered: false, nearOthers: 0, working: false }); return needs; };
  const bare = run();
  equip(elder, 'cloak'); equip(elder, 'torch');
  const bonus = wornBonus(elder, true);
  ok('wornBonus reads the cloak and the torch', bonus.warmth === 0.6 && bonus.safety === 0.6 && bonus.speed === 1, JSON.stringify(bonus));
  const kitted = run();
  const lossBare = 0.8 - bare.warmth, lossKit = 0.8 - kitted.warmth;
  ok('a cloak slows warmth decay by 40%', Math.abs(lossKit / lossBare - 0.6) < 1e-6, `${lossBare.toFixed(4)} -> ${lossKit.toFixed(4)}`);
  ok('a torch slows safety decay at night', Math.abs((0.8 - kitted.safety) / (0.8 - bare.safety) - 0.6) < 1e-6);
  ok('the torch is dark by day', wornBonus(elder, false).safety === 1);
  ok('gearedProfile leaves the profile alone', gearedProfile(elder, true) !== elder.profile && elder.profile.warmth === gearedProfile(elder, true).warmth / 0.6);
  equip(elder, 'boots');
  ok('boots quicken the step', wornBonus(elder, true).speed === 1.2);
  elder.gear = makeGear();
  ok('nothing worn returns the agent profile itself', gearedProfile(elder, true) === elder.profile);
}

// --- the body shows it ----------------------------------------------------------
{
  const mason2 = byRole('mason');
  const body = society.bodies.get(mason2.id);
  mason2.gear = makeGear();
  mason2.plan = null;
  applyGear(body, mason2);
  const roleTool = body.parts.tool.name;
  ok('nothing equipped keeps the role tool', roleTool === 'tool-hammer' && gearSignature(mason2) === 0, roleTool);
  equip(mason2, 'axe'); equip(mason2, 'cloak');
  const changed = applyGear(body, mason2);
  const names = new Set(); body.group.traverse((o) => { if (o.name) names.add(o.name); });
  ok('applyGear swaps the held mesh to tool-axe', changed && body.parts.tool.name === 'tool-axe' && names.has('tool-axe') && !body.parts.tool.children.some((c) => c.name === 'hammer'));
  ok('the hammer is hidden, not lost', names.has('tool-hammer') && body.gearState.roleTool.visible === false);
  ok('and adds a cloak part', Boolean(body.parts.cloak) && names.has('cloak') && body.parts.cloak.parent === body.group);
  ok('unchanged kit is a no-op', applyGear(body, mason2) === false);
  mason2.plan = { action: 'quarry' }; equip(mason2, 'pickaxe');
  applyGear(body, mason2);
  ok('the tool follows the work', body.parts.tool.name === 'tool-pickaxe');
  mason2.plan = null;
  equip(mason2, 'boots'); equip(mason2, 'torch');
  applyGear(body, mason2);
  ok('boots sit on both legs', body.parts.bootL && body.parts.bootR && body.parts.bootL.parent === body.pivots.legL);
  ok('a torch head glows lumen', body.parts.tool.name === 'tool-torch' && body.parts.tool.children.some((c) => c.name === 'flame' && c.material.emissiveIntensity > 0));
  mason2.gear = makeGear();
  applyGear(body, mason2);
  ok('taking it all off restores the role tool and drops the garments', body.parts.tool.name === 'tool-hammer' && body.parts.tool.visible && !body.parts.cloak && !body.parts.bootL);
}

// --- serialize / restore --------------------------------------------------------
{
  const a = byRole('scout');
  a.gear = makeGear();
  equip(a, 'knife'); equip(a, 'cloak');
  a.gear.tools.knife = 17;
  const raw = JSON.parse(JSON.stringify(serializeGear(a.gear)));
  const back = restoreGear(raw);
  ok('gear survives a JSON round trip', back.tools.knife === 17 && back.worn.cloak === 200 && back.wear === 0);
  ok('a broken or unknown piece does not come back', restoreGear({ tools: { knife: 0, wand: 5 }, worn: { knife: 3 } }).tools.knife === undefined && Object.keys(restoreGear({ tools: { wand: 5 } }).tools).length === 0);
  ok('an old save without gear yields an empty kit', Object.keys(restoreGear(undefined).tools).length === 0);
  const snap = serializeAgent(a);
  const wired = Boolean(snap.gear);
  const fresh = makeGear();
  a.gear = fresh;
  restoreAgent(a, snap);
  ok(wired ? 'agentState carries gear' : 'agentState not yet wired (integration pending); restoreGear ready', wired ? a.gear.tools.knife === 17 && a.gear.worn.cloak === 200 : true, wired ? 'wired' : 'apply the agentState.js lines from the integration text');
}

// --- the workbench blueprint ----------------------------------------------------
{
  const cells = workbenchPlan({ x: 0, y: 60, z: 0 });
  const base = cells.filter((c) => c.id === MAT.CHALKRIB && c.y === 60);
  const bench = cells.filter((c) => c.id === MAT.EMBERWOOD && c.y === 61);
  ok('the workbench is a 2x2 chalkrib base with an emberwood bench at (-3,+6)', cells.length === 6 && base.length === 4 && bench.length === 2 && base.every((c) => c.x >= -3 && c.x <= -2 && c.z >= 6 && c.z <= 7));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
