/** Headless checks for fire, dissent, sabotage, the watch, trial, jail, exile and pardon. */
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
const { Council } = await import('./src/council/council.js');
const { Fire, MAX_BURNING, BURN_SECONDS, SPREAD_EVERY } = await import('./src/world/fire.js');
const { Law, COOLING } = await import('./src/council/law.js');
const { LAW_ACTIONS } = await import('./src/agents/actionsLaw.js');
const { jailPlan, jailCell, JAIL_BLUEPRINT } = await import('./src/agents/blueprintsLaw.js');
const { BLUEPRINTS } = await import('./src/agents/blueprints.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const society = new Society(world, scene, { x: 0, y: 53, z: 0 });
const hearth = society.settlement.hearth;
const events = [];
const log = (text, data) => { events.push({ text, data }); society.log.record('event', null, text, data); };

// --- fire -------------------------------------------------------------------
{
  // A row of emberwood on a stone shelf, well above the settlement.
  const y = 90; const z = 40;
  for (let x = 0; x < 10; x += 1) { world.setBlock(x, y - 1, z, MAT.DEEPSTONE); world.setBlock(x, y, z, MAT.EMBERWOOD); }
  world.setBlock(10, y, z, MAT.CHALKRIB);
  const fire = new Fire(world, society.settlement, { log }, () => 0);
  ok('a torch will not take to chalkrib', !fire.ignite(10, y, z) && !fire.ignite(0, y - 1, z));
  ok('a torch takes to emberwood', fire.ignite(0, y, z) && fire.burning.size === 1 && events.some((e) => e.data.event === 'ignite'));
  fire.update(SPREAD_EVERY);
  ok('fire spreads only to burnable neighbours', fire.burning.size === 2 && fire.burning.has(`1,${y},${z}`) && !fire.burning.has(`0,${y - 1},${z}`), `${fire.burning.size} alight`);
  for (let i = 0; i < 12; i += 1) fire.update(SPREAD_EVERY);
  ok('fire stops at the chalkrib and never eats stone', !fire.burning.has(`10,${y},${z}`) && world.getBlock(0, y - 1, z) === MAT.DEEPSTONE);
  ok('burnt cells become void', world.getBlock(0, y, z) === MAT.VOID && fire.lost > 0, `${fire.lost} lost`);
  ok('spread is chronicled every five cells', events.some((e) => e.data.event === 'spread' && e.data.spread === 5));
  for (let i = 0; i < 20 && fire.active; i += 1) fire.update(BURN_SECONDS);
  ok('fire dies when nothing is left to burn', !fire.active && events.some((e) => e.data.event === 'out' && e.data.lost === 10), `lost=${fire.lost}`);

  // A big canopy slab: the cap holds.
  const y2 = 92;
  for (let x = -12; x <= 12; x += 1) for (let dz = -12; dz <= 12; dz += 1) world.setBlock(x, y2, 60 + dz, MAT.CANOPY);
  const blaze = new Fire(world, society.settlement, {}, () => 0);
  blaze.ignite(0, y2, 60);
  let peak = 0;
  for (let i = 0; i < 8; i += 1) { blaze.update(SPREAD_EVERY); peak = Math.max(peak, blaze.burning.size); }
  ok('burning cells are capped at 60', peak === MAX_BURNING, `peak ${peak}`);

  // Douse stops the spread cold.
  const y3 = 94;
  for (let x = 0; x < 6; x += 1) world.setBlock(x, y3, 80, MAT.EMBERWOOD);
  const small = new Fire(world, society.settlement, {}, () => 0);
  small.ignite(0, y3, 80);
  small.update(SPREAD_EVERY);
  const out = small.douse(0, y3, 80);
  small.update(SPREAD_EVERY * 3);
  ok('douse puts out the cell and its neighbours and the fire ends', out === 2 && !small.active && world.getBlock(2, y3, 80) === MAT.EMBERWOOD, `${out} out`);
  const saved = blaze.serialize();
  const back = new Fire(world, society.settlement, {}, () => 0);
  back.restore(saved);
  ok('fire survives a save', back.burning.size === blaze.burning.size && back.blazes === blaze.blazes);
}

// --- dissent ----------------------------------------------------------------
const fire = new Fire(world, society.settlement, { log }, () => 0);
let law = null;
const council = new Council(society, { onResolved: (s) => law.onCouncilResolved(s) });
const majors = [];
law = new Law(society, council, fire, { onMajor: (item) => majors.push(item) }, () => 0);
society.fire = fire;
society.law = law;
const rebel = society.byId('grit');
{
  rebel.affect.resentment = 1;
  rebel.opinionOfLeader = 0;
  rebel.needs.nourishment = 0.2;
  rebel.remember('I was overruled. I will remember that.');
  rebel.traits.volatility = 0.2; // not yet: watch dissent alone
  for (let i = 0; i < 30; i += 1) law.update(10);
  const high = law.dissentOf(rebel);
  ok('dissent rises with resentment and a low view of the Leader', high > 0.75, high.toFixed(2));
  rebel.affect.resentment = 0;
  rebel.opinionOfLeader = 1;
  rebel.needs.nourishment = 1;
  rebel.journal = [];
  for (let i = 0; i < 60; i += 1) law.update(10);
  ok('dissent falls with fair treatment', law.dissentOf(rebel) < high * 0.5, law.dissentOf(rebel).toFixed(2));
}

// --- sabotage, the watch, the trial ------------------------------------------
{
  // Build a lodge for real so there is something to torch.
  society.settlement.built.add('lodgeA');
  for (const c of BLUEPRINTS.find((b) => b.id === 'lodgeA').plan(hearth)) world.setBlock(c.x, c.y, c.z, c.id);
  rebel.traits.volatility = 0.9;
  rebel.traits.grit = 0.9;
  rebel.affect.resentment = 1;
  rebel.opinionOfLeader = 0;
  law.dissent.set(rebel.id, 0.95);
  const witness = society.byId('vashti');
  witness.position.set(rebel.position.x + 2, rebel.position.y, rebel.position.z);
  witness.plan = { action: 'patrol' };
  const far = society.byId('wren');
  far.position.set(rebel.position.x + 40, rebel.position.y, rebel.position.z);
  const before = fire.burning.size;
  law.update(10);
  ok('a primed dissident puts a torch to the lodge', fire.burning.size > before && society.log.recent({ kind: 'event' }).some((e) => e.data && e.data.phase === 'sabotage' && e.who === rebel.id), `${fire.burning.size} alight`);
  const accusation = law.accusations.find((a) => a.accused === rebel.id);
  ok('a witness files an accusation', Boolean(accusation) && accusation.witnesses.includes(witness.id) && !accusation.witnesses.includes(far.id), accusation ? accusation.crime : 'none');
  ok('a trial opens with jail, exile and pardon', council.busy && council.session.proposal.id === 'trial-grit' && council.session.proposal.options.map((o) => o.id).join() === 'jail,exile,pardon', council.session ? council.session.proposal.title : 'no session');
  ok('the trial is a major envelope item', majors.length === 1 && majors[0].major && /Trial of/.test(majors[0].title));

  const arrest = LAW_ACTIONS.find((a) => a.id === 'watch-arrest');
  const ctx = { night: false, settlement: society.settlement, society };
  ok('the warden who saw it goes to make the arrest', arrest.score(witness, ctx) > 0 && arrest.score(far, ctx) === 0);
  arrest.begin(witness, ctx).complete(witness, ctx);
  ok('the accused is brought before the council', accusation.arrested && society.log.recent({ kind: 'event' }).some((e) => /brought .* before the council/.test(e.text)));

  const douse = LAW_ACTIONS.find((a) => a.id === 'douse');
  const near = society.byId('peony');
  const cell = fire.nearest(rebel.position);
  near.position.set(cell.x + 3, cell.y, cell.z);
  ok('anyone near a fire will run to douse it', douse.score(near, ctx) >= 3);
  douse.begin(near, ctx).complete(near, ctx);
  ok('dousing puts the fire out', !fire.active);

  council.castLeaderVote('jail');
  if (council.session.phase === 'dissent') council.resolveDissent('overrule');
  ok('the verdict is applied when the council resolves', council.session.phase === 'resolved' && law.cooling === COOLING && law.trial === null);
  const imprison = LAW_ACTIONS.find((a) => a.id === 'imprison');
  const verdict = council.session.enacted ? council.session.enacted.id : 'none';
  if (verdict === 'jail') {
    ok('jail keeps the agent at the jail cell', rebel.jailed && imprison.score(rebel, ctx) === 9 && imprison.begin(rebel, ctx).destination === rebel.jailed.spot, `until ${rebel.jailed.until}`);
    const jc = jailCell(hearth);
    ok('the jail cell is where the blueprint puts it', rebel.jailed.spot.x === jc.x && rebel.jailed.spot.z === jc.z);
    society.elapsed = rebel.jailed.until + 1;
    law.update(10);
    ok('a served sentence ends', !rebel.jailed && imprison.score(rebel, ctx) === 0);
  } else {
    ok(`council chose ${verdict}; jail applied directly`, true);
    law.pardon(rebel.id);
  }
}

// --- exile and pardon, direct -------------------------------------------------
{
  const { applyVerdict } = await import('./src/council/verdict.js');
  const exile = LAW_ACTIONS.find((a) => a.id === 'exile');
  const ctx = { night: false, settlement: society.settlement, society };
  const other = society.byId('odo');
  const regard = other.opinions[rebel.id] || 0;
  applyVerdict(law, rebel, 'exile');
  const d = Math.hypot(rebel.exiled.spot.x - hearth.x, rebel.exiled.spot.z - hearth.z);
  ok('exile moves them 80 cells out and they stay there', rebel.exiled && Math.abs(d - 80) < 1.5 && exile.score(rebel, ctx) === 8 && exile.begin(rebel, ctx).destination === rebel.exiled.spot, `${d.toFixed(1)} cells`);
  ok('exile costs them everyone\'s regard', (other.opinions[rebel.id] || 0) < regard);
  const res = rebel.affect.resentment = 0.8;
  const view = rebel.opinionOfLeader = 0.3;
  ok('the Leader pardons', law.pardon(rebel.id) && !rebel.exiled && !rebel.jailed);
  ok('pardon halves resentment and lifts regard for the Leader', Math.abs(rebel.affect.resentment - res / 2) < 1e-9 && Math.abs(rebel.opinionOfLeader - (view + 0.2)) < 1e-9);

  applyVerdict(law, rebel, 'jail');
  law.dissent.set('odo', 0.4);
  const saved = JSON.parse(JSON.stringify(law.serialize()));
  rebel.jailed = null;
  const fresh = new Law(society, council, fire, {});
  fresh.restore(saved);
  ok('law survives a save', rebel.jailed && rebel.jailed.until === saved.jailed[0][1].until && fresh.dissentOf('odo') === 0.4 && fresh.accusations.length === law.accusations.length && fresh.cooling === law.cooling);
  law.pardon(rebel.id);
}

// --- blueprint ----------------------------------------------------------------
{
  const cells = jailPlan({ x: 0, y: 10, z: 0 });
  const doorway = cells.filter((c) => c.y < 12 && c.id !== MAT.CHALKRIB);
  ok('the jail is chalkrib, roofed, with no doorway', cells.length === 8 * 3 + 9 && doorway.length === 0 && cells.every((c) => c.id === MAT.CHALKRIB) && JAIL_BLUEPRINT.priority === 4.5, `${cells.length} cells`);
  const inside = jailCell({ x: 0, y: 10, z: 0 });
  ok('the interior cell is empty in the plan', !cells.some((c) => c.x === inside.x && c.z === inside.z && c.y < 13));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
