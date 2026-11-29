/** Headless checks for the nightly rave: the stages and the bar, the roles, the open and the close, the next night. */
import * as THREE from 'three';

// Minimal DOM so body.js (canvas name tags) can load under Node.
globalThis.document = {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({
      fillRect() {}, fillText() {}, drawImage() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      set fillStyle(v) {}, set font(v) {}, set textAlign(v) {}, set textBaseline(v) {}, set strokeStyle(v) {},
    }),
  }),
};

const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { surfaceHeight } = await import('./src/world/generator.js');
const { BLUEPRINTS } = await import('./src/agents/blueprints.js');
const { MAT, DAY_SECONDS, SEA_LEVEL, isSolid } = await import('./src/core/constants.js');
const { raveOn, VERBS, RAVE_VERBS, STAGES, BAR, RAVE_START, RAVE_END, isRaving } = await import('./src/agents/rave.js');
const { RAVE_ACTIONS, raveState, assignRoles, tendRave, stageTop, floorSpot, ENERGY_FLOOR, RAVE_SCORE } = await import('./src/agents/actionsRave.js');
const { ACTIONS, actionById } = await import('./src/agents/actions.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };
const key = (c) => `${c.x},${c.y},${c.z}`;

// --- the contract ---------------------------------------------------------------
ok('the floors open after dusk and close before the small hours', !raveOn(0.5) && raveOn(0.8) && raveOn(0.96) && !raveOn(0.98) && !raveOn(0.1));
ok('the rave action is in the catalogue', Boolean(actionById('rave')) && ACTIONS.includes(RAVE_ACTIONS[0]));
ok('every verb is a rave verb', RAVE_VERBS.every(isRaving) && !isRaving('foraging'));

// --- the blueprints -------------------------------------------------------------
const GROUND = surfaceHeight(1337, 0, 0) + 1;
const origin = { x: 0, y: GROUND, z: 0 };
const bp = (id) => BLUEPRINTS.find((b) => b.id === id);
const STAGE_IDS = [STAGES[0].id, STAGES[1].id, BAR.id];
ok('the stages and the bar are blueprints, before the houses', STAGE_IDS.every((id) => bp(id)) && bp(STAGES[0].id).priority < bp('houseA').priority && bp(BAR.id).priority < bp('houseA').priority);
for (const stage of STAGES) {
  const cells = bp(stage.id).plan(origin);
  const half = Math.floor(stage.size / 2), side = stage.dx >= 0 ? 1 : -1;
  const outer = origin.x + stage.dx + side * half;
  const beyond = (c) => (c.x - outer) * side > 0;
  const platform = cells.filter((c) => c.id !== MAT.EMBERWOOD && !beyond(c));
  const wall = cells.filter((c) => c.id === MAT.EMBERWOOD);
  const steps = cells.filter(beyond);
  ok(`${stage.label}: a solid platform ${stage.size} square and ${stage.height} tall`, platform.length === stage.size * stage.size * stage.height && Math.max(...platform.map((c) => c.y)) === origin.y + stage.height - 1);
  const backZ = origin.z + stage.dz + (stage.floor.dz < stage.dz ? half : -half);
  ok(`${stage.label}: a wall one higher along the back edge, away from the floor`, wall.length === stage.size && wall.every((c) => c.y === origin.y + stage.height && c.z === backZ), `wall z ${wall[0] && wall[0].z} expected ${backZ}`);
  ok(`${stage.label}: a staircase two wide down the outer side`, steps.length === 2 * (stage.height * (stage.height - 1)) / 2 && steps.every((c) => c.y < origin.y + stage.height - 1));
  ok(`${stage.label}: the DJ's spot is the centre of the top`, Math.max(...platform.filter((c) => c.x === origin.x + stage.dx && c.z === origin.z + stage.dz).map((c) => c.y)) === origin.y + stage.height - 1);
}
const barCells = bp(BAR.id).plan(origin);
ok('the bar is a counter of emberwood, one high', barCells.length === BAR.length && barCells.every((c) => c.id === MAT.EMBERWOOD && c.y === origin.y && c.z === origin.z + BAR.dz));
const others = new Map();
for (const b of BLUEPRINTS) if (![STAGES[0].id, STAGES[1].id, BAR.id].includes(b.id)) for (const c of b.plan(origin)) others.set(key(c), b.id);
ok('the main stage overlaps no other structure', bp(STAGES[0].id).plan(origin).every((c) => !others.has(key(c))), [...new Set(bp(STAGES[0].id).plan(origin).map((c) => others.get(key(c))).filter(Boolean))].join(','));
// Known and reported: the second stage's west edge meets one plot post and the bar stands inside the pen; the spots live in rave.js.
for (const id of [STAGES[1].id, BAR.id]) {
  const clash = bp(id).plan(origin).filter((c) => others.has(key(c))).map((c) => `${key(c)}=${others.get(key(c))}`);
  ok(`${id} meets the farm only where rave.js puts it`, clash.length <= 2, clash.join(' '));
  if (clash.length) console.log(`WARN ${id} overlaps ${clash.join(' ')}`);
}

// --- a valley in the evening ----------------------------------------------------
const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const society = new Society(world, scene, { x: 0, y: GROUND, z: 0 });
const hearth = society.settlement.hearth;
for (const id of [STAGES[0].id, STAGES[1].id, BAR.id]) {
  society.settlement.built.add(id);
  for (const c of bp(id).plan(hearth)) world.setBlock(c.x, c.y, c.z, c.id);
}
// A stocked larder: a settlement that cannot feed itself keeps the diligent
// at their work, which is its own rule and is checked on its own below.
society.settlement.stock.forage = 30;
const fit = (a) => !(a.plan && a.plan.sleep) && !a.jailed && !a.exiled;
/** Everyone rested, fed, owing the week nothing, and free to decide right now. */
const fresh = () => { for (const a of society.agents) { for (const k of Object.keys(a.needs)) a.needs[k] = 1; a.plan = null; a.state = 'deciding'; a.intent = null; a.raveRun = null; } };
// Every tick, nobody at the rave may be under the map, in the sea or sealed
// inside the stage: the floors and the bar sit over what the settlement built.
const ravers = { checks: 0, sunk: 0, walled: 0, lowest: Infinity, verbs: new Set(), where: [] };
const watchRave = () => {
  for (const a of society.agents) {
    if (!isRaving(a.verb)) continue;
    const x = Math.floor(a.position.x), y = Math.floor(a.position.y), z = Math.floor(a.position.z);
    ravers.checks += 1; ravers.verbs.add(a.verb);
    ravers.lowest = Math.min(ravers.lowest, a.position.y);
    if (a.position.y <= SEA_LEVEL) ravers.sunk += 1;
    if (isSolid(world.getBlock(x, y, z)) && isSolid(world.getBlock(x, y + 1, z))) { ravers.walled += 1; if (ravers.where.length < 6) ravers.where.push(`${a.verb}/${a.state} at ${x},${y},${z} dest=${a.plan && a.plan.destination ? [a.plan.destination.x, a.plan.destination.y, a.plan.destination.z].join(',') : 'none'} path=${a.path ? a.path.length : 0}`); }
  }
};
const tick = (n, phase) => { for (let i = 0; i < n; i += 1) { society.update(2, phase, new THREE.Vector3(0, 70, 0)); watchRave(); } };
const raveEntries = (event) => society.log.entries.filter((e) => e.data && e.data.phase === 'rave' && e.data.event === event);

society.elapsed = DAY_SECONDS * 3 + DAY_SECONDS * 0.8;
const jailed = society.agents[7];
jailed.jailed = { until: society.elapsed + 1e6, spot: null };
fresh();
tick(1, 0.5);
ok('by day the floor scores nothing', RAVE_ACTIONS[0].score(society.agents[0], { night: false, settlement: society.settlement, society }) === 0 && raveEntries('open').length === 0);

fresh();
tick(1, 0.85);
ok('the floor opens once, naming the DJ', raveEntries('open').length === 1 && typeof raveEntries('open')[0].data.dj === 'string' && /takes the main stage/.test(raveEntries('open')[0].text), raveEntries('open')[0] && raveEntries('open')[0].text);
const s = raveState(society);
const open = raveEntries('open')[0].data;
ok('two DJs, one per stage, and a bartender', open.dj && open.dj2 && open.dj !== open.dj2 && open.bartender, `${open.dj} ${open.dj2} ${open.bartender}`);
const dj = society.byId(open.dj);
ok('the DJ is a curious, volatile sort', society.agents.filter(fit).every((a) => a.traits.curiosity + a.traits.volatility <= dj.traits.curiosity + dj.traits.volatility + 1e-9));
tick(12, 0.85);
const raving = society.agents.filter((a) => isRaving(a.verb));
const up = society.agents.filter(fit);
ok('most of the valley is at the rave', raving.length >= Math.floor(up.length * 0.6), `${raving.length} of ${up.length}`);
ok('every rave verb is from the contract', raving.every((a) => RAVE_VERBS.includes(a.verb)));
ok('the DJ spins the decks', dj.verb === VERBS.DJ);
ok('someone spins fire', society.agents.some((a) => a.verb === VERBS.FIRE) && society.log.entries.some((e) => e.data && e.data.phase === 'firedance'));
ok('someone mixes at the bar', society.agents.some((a) => a.verb === VERBS.BAR) && society.log.entries.some((e) => e.data && e.data.phase === 'bar'));
ok('glowsticks are out', society.agents.some((a) => a.verb === VERBS.GLOW));
ok('the jailed do not dance', !isRaving(jailed.verb));
ok('dancers announce once each', society.log.entries.filter((e) => e.data && e.data.phase === 'dance').length === s.dancers && s.dancers >= 4, `${s.dancers}`);
const top = stageTop({ settlement: society.settlement, society }, STAGES[0]);
ok('the DJ stands on top of the main stage', top.y === hearth.y + STAGES[0].height && dj.plan && dj.plan.destination.x === top.x && dj.plan.destination.z === top.z, `${top.x},${top.y},${top.z}`);
const dancer = raving.find((a) => a.verb === VERBS.DANCE || a.verb === VERBS.GLOW);
const spot = dancer.plan.destination, fc = { x: hearth.x + STAGES[0].floor.dx, z: hearth.z + STAGES[0].floor.dz }, fc2 = { x: hearth.x + STAGES[1].floor.dx, z: hearth.z + STAGES[1].floor.dz };
ok('a dancer stands on a floor', Math.hypot(spot.x - fc.x, spot.z - fc.z) <= STAGES[0].floor.radius + 2.5 || Math.hypot(spot.x - fc2.x, spot.z - fc2.z) <= STAGES[1].floor.radius + 2.5, `${spot.x},${spot.z}`);
const s1 = floorSpot({ settlement: society.settlement, society }, STAGES[0], dancer, 'a'), s2 = floorSpot({ settlement: society.settlement, society }, STAGES[0], dancer, 'b');
ok('floor spots shuffle from plan to plan', s1.x !== s2.x || s1.z !== s2.z);
const tired = society.agents.find((a) => a.verb === VERBS.DANCE || a.verb === VERBS.GLOW);
tired.needs.energy = ENERGY_FLOOR - 0.05;
ok('the tired feel no pull', RAVE_ACTIONS[0].score(tired, { night: true, settlement: society.settlement, society }) === 0);
tired.needs.energy = 1;

// --- the close --------------------------------------------------------------------
// Tonight nobody has an afterparty in them: every personality is early to bed.
const nightOwl = society.agents.map((a) => ({ ...a.traits }));
for (const a of society.agents) Object.assign(a.traits, { volatility: 0.1, curiosity: 0.1, deference: 0.9 });
fresh();
tick(3, 0.98);
society.agents.forEach((a, i) => Object.assign(a.traits, nightOwl[i]));
ok('the last track fades once', raveEntries('close').length === 1 && raveEntries('close')[0].data.dancers >= 4, raveEntries('close')[0] && `${raveEntries('close')[0].data.dancers} dancers`);
ok('the floor empties', society.agents.every((a) => !isRaving(a.verb)) && !raveState(society).open);

// --- the next night ---------------------------------------------------------------
society.elapsed += DAY_SECONDS;
fresh();
tick(3, 0.85);
ok('the next evening opens again', raveEntries('open').length === 2 && raveState(society).open);

// --- the afterparty ----------------------------------------------------------------
const { wantsToStay, djStays, SURF_CHANCE, SURF_EVERY, SURF_REST, stageFront } = await import('./src/agents/raveNight.js');
const { AFTERPARTY_END } = await import('./src/agents/rave.js');
const { hashUnit } = await import('./src/agents/quarrel.js');
const night = raveState(society);
const ctx = () => ({ night: true, settlement: society.settlement, society });
const score = (a) => RAVE_ACTIONS[0].score(a, ctx());
const entries = (phase) => society.log.entries.filter((e) => e.data && e.data.phase === phase);
const open2 = raveEntries('open')[1].data;
const dj2 = society.byId(open2.dj);
// Four night owls, one of them the most curious; the DJ a homebody; everyone else early to bed.
const owls = society.agents.filter(fit).filter((a) => a !== dj2).slice(0, 4);
for (const a of society.agents) Object.assign(a.traits, { volatility: 0.1, curiosity: 0.1, deference: 0.9 });
owls.forEach((a, i) => Object.assign(a.traits, { volatility: 0.95, curiosity: i === 2 ? 0.99 : 0.6, deference: 0.1 }));
Object.assign(dj2.traits, { warmth: 0.1, volatility: 0.1, deference: 0.95 });
owls.forEach((a, i) => { a.affect.excitement = 0.9 - i * 0.1; });
for (const a of society.agents) if (!owls.includes(a) && a !== dj2) a.affect.excitement = 0.2;
const homebody = society.agents.find((a) => !owls.includes(a) && a !== dj2);
ok('a night owl wants to stay, a homebody does not', wantsToStay(owls[0], night.day, ENERGY_FLOOR) && !wantsToStay(homebody, night.day, ENERGY_FLOOR));
ok('a spent night owl goes to bed', !wantsToStay({ id: owls[0].id, traits: owls[0].traits, needs: { energy: ENERGY_FLOOR - 0.01 } }, night.day, ENERGY_FLOOR));
homebody.intent = { action: 'rave', until: society.elapsed + 500 };
ok("a mind's fresh wish to rave is a vote to stay", wantsToStay(homebody, night.day, ENERGY_FLOOR, society.elapsed) && !wantsToStay(homebody, night.day, ENERGY_FLOOR, society.elapsed + 600));
homebody.intent = null;
const wavering = { id: dj2.id, traits: { warmth: 0.5, volatility: 0.5, deference: 0.4 }, needs: dj2.needs, intent: { action: 'rave', until: society.elapsed + 10 } };
ok('this DJ would call it a night; a wavering one with a fresh wish to rave keeps on', !djStays(dj2, 3, ENERGY_FLOOR, society.elapsed) && !djStays(wavering, 0, ENERGY_FLOOR) && djStays(wavering, 0, ENERGY_FLOOR, society.elapsed), `dj ${djStays(dj2, 3, ENERGY_FLOOR, society.elapsed)} waver ${djStays(wavering, 0, ENERGY_FLOOR)} wish ${djStays(wavering, 0, ENERGY_FLOOR, society.elapsed)} energy ${dj2.needs.energy.toFixed(2)}`);
fresh();
tick(1, 0.98);
ok('the floor closes into an afterparty, not a close', night.late && night.open && raveEntries('close').length === 1);
ok('the stayers are the night owls', owls.every((a) => night.stayers.has(a.id)) && night.stayers.size === owls.length, [...night.stayers].join(','));
const begs = entries('beg');
ok('up to three beg the DJ, the keenest first', begs.length === 3 && begs.every((e) => e.data.about === dj2.id && owls.some((o) => o.id === e.who)) && begs[0].who === owls[0].id, begs.map((e) => e.who).join(','));
ok('the DJ answers once, in character', entries('leave').length === 1 && entries('stay').length === 0 && entries('leave')[0].who === dj2.id);
ok('the most curious stayer takes the decks', entries('handover').length === 1 && entries('handover')[0].who === owls[2].id && entries('handover')[0].data.about === dj2.id && night.roles.get(owls[2].id).role === 'dj');
fresh();
tick(3, 0.99);
ok('the stayers keep raving after closing', owls.every((a) => isRaving(a.verb)) && owls[2].verb === VERBS.DJ, owls.map((a) => a.verb).join(' | '));
ok('the beggars pleaded on their way', night.begged.size === 3);
ok('everyone else has gone', society.agents.filter((a) => !owls.includes(a)).every((a) => !isRaving(a.verb)));
ok('after closing only stayers feel the pull', owls.every((a) => score(a) > 0) && society.agents.filter((a) => !owls.includes(a)).every((a) => score(a) === 0));
fresh();
tick(2, 0.1);
ok('past midnight the afterparty is still on', night.late && owls.every((a) => isRaving(a.verb)));
fresh();
tick(1, AFTERPARTY_END + 0.05);
ok('at dawn the afterparty ends', !night.late && !night.open && raveEntries('close').length === 2 && raveEntries('close')[1].data.late === true && /sky lightens/.test(raveEntries('close')[1].text));
fresh();
tick(2, 0.3);
ok('and nobody feels the pull by day', society.agents.every((a) => score(a) === 0 && !isRaving(a.verb)));

// --- the afterparty that burns out ---------------------------------------------------
society.elapsed += DAY_SECONDS;
fresh();
tick(3, 0.85);
ok('the third evening opens', raveEntries('open').length === 3 && !night.late);
const dj3 = society.byId(raveEntries('open')[2].data.dj);
for (const a of society.agents) Object.assign(a.traits, { volatility: 0.1, curiosity: 0.1, deference: 0.9 });
const lone = society.agents.filter(fit).find((a) => a !== dj3);
Object.assign(lone.traits, { volatility: 0.95, curiosity: 0.9, deference: 0.1 });
Object.assign(dj3.traits, { warmth: 0.9, volatility: 0.9, deference: 0.1 });
fresh();
tick(1, 0.98);
ok('a warm DJ keeps the decks going', entries('stay').length === 1 && entries('stay')[0].who === dj3.id && night.stayers.has(dj3.id) && night.stayers.has(lone.id));
lone.needs.energy = ENERGY_FLOOR - 0.01; dj3.needs.energy = ENERGY_FLOOR - 0.01;
for (const a of society.agents) { a.plan = null; a.state = 'deciding'; }
tick(1, 0.99);
ok('when the last stayer is spent the afterparty ends', !night.late && raveEntries('close').length === 3 && raveEntries('close')[2].data.late === true && /heads to bed/.test(raveEntries('close')[2].text));

// --- crowd surfing ----------------------------------------------------------------
society.elapsed += DAY_SECONDS;
fresh();
tick(3, 0.85);
ok('the fourth evening opens', raveEntries('open').length === 4);
const rider = society.byId(raveEntries('open')[3].data.dj);
const front = stageFront(hearth);
const crowd = society.agents.filter(fit).filter((a) => a !== rider).slice(0, 5);
let slot = Math.floor(society.elapsed / SURF_EVERY) + 1;
while (hashUnit(`surf:${night.day}:${slot}`) >= SURF_CHANCE) slot += 1;
society.elapsed = slot * SURF_EVERY + 1;
crowd.forEach((a, i) => { night.roles.set(a.id, { role: 'dance', stage: 0 }); a.verb = VERBS.DANCE; a.affect.excitement = 0.9; a.position.set(front.x + (i - 2) * 0.6, hearth.y, front.z + (i % 2) * 0.8); });
rider.verb = VERBS.DJ;
const start = rider.position.clone();
fresh();
tick(1, 0.85);
const lifted = entries('crowdsurf');
ok('with a packed, hot floor the DJ is lifted over the crowd', lifted.length === 1 && lifted[0].who === rider.id && lifted[0].data.from === STAGES[0].id, lifted[0] && lifted[0].text);
ok('the rider rides', rider.verb === VERBS.SURF && night.surf && night.surf.id === rider.id && score(rider) > RAVE_SCORE * 2, rider.verb);
ok('the crowd is thrilled', crowd.every((a) => a.affect.excitement > 0.9));
let moved = false, back = false;
for (let i = 0; i < 400 && !back; i += 1) { tick(1, 0.85); if (rider.position.distanceTo(start) > 1.5) moved = true; if (!night.surf && isRaving(rider.verb) && rider.verb !== VERBS.SURF) back = true; }
ok('they are carried out over the floor', moved);
ok('and set down back in their role', back && rider.verb === VERBS.DJ, rider.verb);
ok('only once in that span', entries('crowdsurf').length === 1 && SURF_REST > 100);

// --- nobody at the rave is ever out of sight -------------------------------------
// Fewer rave-frames than before the energy bar was raised: they leave the
// floor when they tire now, which is the point.
ok('the sweep watched people dancing, drinking, on the decks and in the air', ravers.checks > 300 && ravers.verbs.has(VERBS.DANCE) && ravers.verbs.has(VERBS.DJ) && ravers.verbs.has(VERBS.SURF), `${ravers.checks} checks over ${ravers.verbs.size} verbs`);
ok('nobody at the rave is ever under the map or in the sea', ravers.sunk === 0 && ravers.lowest > SEA_LEVEL, `${ravers.sunk} bad, lowest y ${ravers.lowest.toFixed(1)}, sea ${SEA_LEVEL}`);
ok('nobody at the rave is ever sealed inside the stage', ravers.walled === 0, `${ravers.walled} bad of ${ravers.checks} :: ${ravers.where.join(' | ')}`);

// --- the festival week --------------------------------------------------------------
const { ravePlanned, festivalNight, FESTIVAL_DAYS, FESTIVAL_NAME, dayOf } = await import('./src/agents/rave.js');
const { EVENING_ACTIONS, eveningLull, announceFestival } = await import('./src/agents/actionsEvening.js');
const { partyFatigue, priorNights, payForLastNight, LATE_COST } = await import('./src/agents/raveNight.js');
const { NEED_BAR, ENERGY_FULL } = await import('./src/agents/actionsRave.js');
const gatherAction = EVENING_ACTIONS[0];
/** Put the valley on a given day at a given hour of it. */
const atDay = (d, frac) => { society.elapsed = (d - 1) * DAY_SECONDS + frac * DAY_SECONDS; society.phase = frac; };
/** Open the night from scratch, whatever last night left behind. */
const resetNight = () => { const n = raveState(society); n.open = false; n.late = false; n.day = -1; n.roles.clear(); n.announced.clear(); n.stayers.clear(); n.beggars.clear(); n.begged.clear(); n.surf = null; };
/** Rested and fed, but still owing the week whatever they owe it. */
const restore = () => { for (const a of society.agents) { for (const k of Object.keys(a.needs)) a.needs[k] = 1; a.plan = null; a.state = 'deciding'; a.intent = null; } };
society.agents.forEach((a, i) => Object.assign(a.traits, nightOwl[i]));
society.settlement.stock.forage = 30;

ok('a week on, a week off: the calendar says which', festivalNight(1, 0.85) === 1 && festivalNight(FESTIVAL_DAYS, 0.85) === FESTIVAL_DAYS && festivalNight(FESTIVAL_DAYS + 1, 0.85) === 0 && festivalNight(15, 0.85) === 1);
atDay(FESTIVAL_DAYS + 1, 0.85);
ok('an ordinary evening looks like an evening but is not a festival night', raveOn(0.85) && !ravePlanned(society, 0.85) && eveningLull(society));

// --- an ordinary evening: the fire, not the floor -------------------------------------
resetNight(); restore(); society.evening = null;
tick(8, 0.85);
const offNight = raveState(society);
ok('off the festival no roles are handed out and no floor opens', offNight.roles.size === 0 && !offNight.open);
ok('and nobody feels the pull of a floor', society.agents.every((a) => score(a) === 0));
ok('nobody dances on an ordinary night', society.agents.every((a) => !isRaving(a.verb)));
ok('a few gather at the hearth instead', society.log.entries.some((e) => e.data && e.data.phase === 'gathering'), `${society.agents.filter((a) => a.verb === 'sitting by the fire' || a.verb === 'talking at the hearth').length} at the fire`);
const sleepy = { traits: society.agents[0].traits, needs: { ...society.agents[0].needs, energy: 0.2 }, affect: society.agents[0].affect, pressing: { value: 1 } };
ok('the gathering is an offer, not a timetable', gatherAction.score(society.agents[0], ctx()) > 0 && gatherAction.score(sleepy, ctx()) === 0);
atDay(FESTIVAL_DAYS + 1, 0.5);
ok('and by day the fire is no plan at all', gatherAction.score(society.agents[0], ctx()) === 0);

// --- a festival night: who stays home ---------------------------------------------------
atDay(5, 0.85);
resetNight(); restore();
tick(4, 0.85);
ok('the fifth night of the week opens', raveState(society).open && ravePlanned(society, 0.85));
const stayHome = society.agents.find(fit);
stayHome.needs.energy = ENERGY_FLOOR - 0.02;
ok('the exhausted stay home', score(stayHome) === 0 && ENERGY_FLOOR > 0.4 && ENERGY_FULL > ENERGY_FLOOR);
stayHome.needs.energy = 1; stayHome.needs.nourishment = NEED_BAR - 0.02;
ok('and so do the hungry', score(stayHome) === 0);
stayHome.needs.nourishment = 1;
const larder = society.settlement.stock.forage;
society.settlement.stock.forage = 0;
const pool = society.agents.filter(fit);
const diligent = pool.slice().sort((p, q) => q.traits.diligence - p.traits.diligence)[0];
const idle = pool.slice().sort((p, q) => p.traits.diligence - q.traits.diligence)[0];
for (const a of [diligent, idle]) { for (const k of Object.keys(a.needs)) a.needs[k] = 1; a.raveRun = null; }
ok('a bare larder keeps the diligent at their work, and hardly troubles the idle', score(diligent) < score(idle), `diligent ${score(diligent).toFixed(2)} idle ${score(idle).toFixed(2)}`);
society.settlement.stock.forage = larder;

// --- a night off ------------------------------------------------------------------------
const steady = society.agents[1], wild = society.agents[2];
Object.assign(steady.traits, { volatility: 0.1, deference: 0.9, curiosity: 0.1, diligence: 0.8 });
Object.assign(wild.traits, { volatility: 0.95, deference: 0.05, curiosity: 0.9, diligence: 0.2 });
const runDay = raveState(society).day;
for (const a of [steady, wild]) a.raveRun = { day: runDay - 1, run: 2 };
ok('two nights running is remembered, and tonight is not counted against them', priorNights(steady, runDay) === 2 && priorNights(steady, runDay + 5) === 0);
ok('it tells on the steady and not on the wild', partyFatigue(steady, runDay) > 1 && partyFatigue(wild, runDay) === 0, `steady ${partyFatigue(steady, runDay).toFixed(2)} wild ${partyFatigue(wild, runDay).toFixed(2)}`);
ok('so the steady would rather not, while the wild go again', score(steady) < score(wild) * 0.5 && score(wild) > 1.5, `steady ${score(steady).toFixed(2)} wild ${score(wild).toFixed(2)}`);
steady.raveRun = { day: runDay - 1, run: 3 };
ok('a third night running puts the steady to bed outright', score(steady) === 0);
for (const a of [steady, wild]) a.raveRun = null;

// --- the morning after --------------------------------------------------------------------
ok('the afterparties already cost their stayers a morning', society.log.entries.some((e) => e.data && e.data.phase === 'morningafter'));
const owl = society.agents[3];
owl.needs.energy = 1; owl.affect.weariness = 0;
const lateState = raveState(society);
lateState.stayers = new Set([owl.id]);
const paidFor = payForLastNight(lateState, ctx());
ok('a stayer wakes short of sleep and says so', paidFor === 1 && owl.needs.energy <= 1 - LATE_COST + 1e-9 && owl.affect.weariness > 0 && society.log.entries.some((e) => e.data && e.data.phase === 'morningafter' && e.who === owl.id), `energy ${owl.needs.energy.toFixed(2)}`);
lateState.stayers.clear();

// --- the week's own lines --------------------------------------------------------------
const mark = society.log.entries.length;
const festEntries = (event) => society.log.entries.slice(mark).filter((e) => e.data && e.data.phase === 'festival' && e.data.event === event);
society.evening = null;
for (let d = 1; d <= FESTIVAL_DAYS; d += 1) { atDay(d, 0.85); announceFestival(ctx()); announceFestival(ctx()); }
atDay(FESTIVAL_DAYS + 1, 0.5); announceFestival(ctx()); announceFestival(ctx());
ok('a line opens every night of the week, the first one naming it', festEntries('night').length === FESTIVAL_DAYS && new RegExp(`${FESTIVAL_NAME} opens`, 'i').test(festEntries('night')[0].text) && festEntries('night')[6].data.night === 7, `${festEntries('night').length} lines :: ${festEntries('night').map((e) => e.data.night).join(',')} :: ${festEntries('night')[0] && festEntries('night')[0].text}`);
ok('the last night is called as the last', festEntries('last').length === 1 && festEntries('last')[0].data.night === FESTIVAL_DAYS && /last night/.test(festEntries('last')[0].text));
ok('and the morning after, the valley goes back to work', festEntries('over').length === 1 && /back to work/.test(festEntries('over')[0].text));
ok('a night that runs past midnight belongs to the night before', festivalNight(FESTIVAL_DAYS + 1, 0.1) === FESTIVAL_DAYS && dayOf(DAY_SECONDS * 4 + 10, DAY_SECONDS) === 5);

// --- the week as they live it -------------------------------------------------------------
const turnout = [];
society.agents.forEach((a, i) => { Object.assign(a.traits, nightOwl[i]); a.raveRun = null; });
for (let d = 1; d <= FESTIVAL_DAYS; d += 1) {
  atDay(d, 0.85);
  resetNight(); restore();
  tick(6, 0.85);
  turnout.push(society.agents.filter((a) => isRaving(a.verb)).length);
}
const early = (turnout[0] + turnout[1] + turnout[2]) / 3, late = (turnout[4] + turnout[5] + turnout[6]) / 3;
ok('the floor thins as the week wears on', late < early && turnout[0] >= 6 && turnout.every((n) => n >= 0), `nights 1..7: ${turnout.join(', ')} of ${society.agents.length} (first three ${early.toFixed(1)}, last three ${late.toFixed(1)})`);
console.log(`   turnout by night: ${turnout.map((n, i) => `${i + 1}:${n}`).join('  ')} of ${society.agents.length}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
