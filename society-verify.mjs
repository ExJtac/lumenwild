/** Headless checks for the settlement, the council, and the Leader's vote. */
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

const { PERSONAS, councilPersonas } = await import('./src/agents/personas.js');
const { firstRound, reconvene, resolve, applyLeaderAction, OUTCOME } = await import('./src/council/voting.js');
const { PROPOSALS } = await import('./src/council/proposals.js');
const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { Council } = await import('./src/council/council.js');
const { findPath, floorAt } = await import('./src/agents/pathfind.js');
const { surfaceHeight } = await import('./src/world/generator.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

// --- cast -------------------------------------------------------------------
ok('18 inhabitants', PERSONAS.length === 18, `${PERSONAS.length}`);
ok('6 council seats', councilPersonas().length === 6);
ok('ids unique', new Set(PERSONAS.map(p=>p.id)).size === 18);
const traitsOk = PERSONAS.every(p=>['grit','diligence','deference','conviction','warmth','curiosity','volatility','guile'].every(k=>p.traits[k]>=0&&p.traits[k]<=1));
ok('all traits in 0..1', traitsOk);
const spread = Math.max(...PERSONAS.map(p=>p.traits.deference)) - Math.min(...PERSONAS.map(p=>p.traits.deference));
ok('personality spectrum is wide', spread > 0.8, `deference spread ${spread.toFixed(2)}`);

// --- the vote model ---------------------------------------------------------
const council6 = councilPersonas();
const voters = council6.map(p => ({
  id: p.id, role: p.role, traits: p.traits, opinionOfLeader: 0.5,
  needs: { food:0.4, safety:0.4, shelter:0.4, knowledge:0.5, cohesion:0.5, freedom:0.5 },
}));
const proposal = PROPOSALS[0];
const r1 = firstRound(voters, proposal, 12345);
ok('first round: every member votes', r1.length === 6 && r1.every(b=>b.choice));
const usedOptions = new Set(r1.map(b=>b.choice));
ok('council is not unanimous by default', usedOptions.size > 1, `${usedOptions.size} distinct positions`);

// Pick an option that is NOT the council's leading choice, so the Leader pushes against them.
const counts = {}; for (const b of r1) counts[b.choice]=(counts[b.choice]||0)+1;
const leading = Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0];
const contrarian = proposal.options.find(o=>o.id!==leading).id;

const rc = reconvene(voters, r1, contrarian, 0.55);
const movers = rc.filter(b=>b.moved).map(b=>b.id);
const holders = rc.filter(b=>b.held && !b.aligned).map(b=>b.id);
ok('directive moves some and not others', movers.length>0 && holders.length>0, `moved=[${movers}] held=[${holders}]`);

const odo = rc.find(b=>b.id==='odo');
ok('the sycophant folds to the Leader', odo.choice === contrarian || odo.aligned, `odo moved=${odo.moved} aligned=${odo.aligned}`);
const vashti = rc.find(b=>b.id==='vashti');
ok('the iron warden is not easily moved', vashti.aligned || !vashti.moved, `vashti moved=${vashti.moved}`);

// Standing genuinely changes persuasion.
const lowStanding = reconvene(voters, r1, contrarian, 0.05).filter(b=>b.moved).length;
const highStanding = reconvene(voters, r1, contrarian, 1.0).filter(b=>b.moved).length;
ok('standing changes how far the directive carries', highStanding >= lowStanding, `low=${lowStanding} high=${highStanding}`);
ok('the vote persuades rather than outvoting', rc.length === 6, 'leader adds no ballot of their own');

// --- dissent branch ---------------------------------------------------------
const res = resolve(rc, proposal, contrarian);
ok('resolution reports support vs majority', typeof res.support==='number' && res.majority===4, `support=${res.support}/6 majority=${res.majority}`);
const over = applyLeaderAction('overrule', res, contrarian);
ok('overruling costs standing', over.standingDelta < 0 && over.outcome===OUTCOME.OVERRULED, `${over.standingDelta.toFixed(3)}`);
const def = applyLeaderAction('defer', res, contrarian);
ok('deferring earns standing', def.standingDelta > 0 && def.outcome===OUTCOME.DEFERRED, `${def.standingDelta.toFixed(3)}`);
ok('deferring enacts the council choice', def.enacted === res.leading);
const red = applyLeaderAction('redraft', res, contrarian);
ok('redraft enacts nothing', red.enacted === null && red.outcome===OUTCOME.REDRAFT);

// --- live settlement --------------------------------------------------------
const world = new World(1337);
world.ensureAround(0,0,3);
const scene = new THREE.Scene();
// The founding ground is flat at the origin; stand the society on it, whatever its height.
const GROUND = surfaceHeight(1337, 0, 0) + 1;
const society = new Society(world, scene, { x:0, y:GROUND, z:0 });
ok('society spawns 18 bodies', society.agents.length===18 && society.bodies.size===18);
ok('council members present in world', society.council.length===6);
const start = society.agents[0].position.clone();
// One in-game second is a real minute; each update advances at most 8 brain ticks,
// so drive with 2-second real frames to cover ~50 in-game seconds of life.
for (let i=0;i<1500;i++) society.update(2, 0.5, new THREE.Vector3(0,70,0));
const verbs = new Set(society.agents.map(a=>a.verb));
ok('agents choose varied activities', verbs.size >= 3, [...verbs].slice(0,6).join(' | '));
const moved = society.agents.some(a=>a.position.distanceTo(start)>1.5 || a.path.length>0 || a.state==='acting');
ok('agents are actually doing things', moved);
const anyContribution = society.agents.some(a=>Object.keys(a.contribution).length>0);
ok('work produces resources', anyContribution, JSON.stringify(society.settlement.stock));

const gy0 = floorAt(world, 0, 0, GROUND), gy1 = floorAt(world, 9, 7, GROUND);
const path = findPath(world, {x:0,y:gy0,z:0}, {x:9,y:gy1,z:7});
ok('pathfinding returns a walkable route', path.length>0, `${path.length} steps`);

// council end-to-end
const c = new Council(society, {});
society.settlement.stock.forage = 0;
for (const a of society.agents) a.needs.nourishment = 0.1;
c.update(60);
ok('hunger convenes the council', Boolean(c.session), c.session ? c.session.proposal.title : 'no session');
if (c.session) {
  const opt = c.session.proposal.options[1].id;
  const before = c.standing;
  c.castLeaderVote(opt);
  ok('directive produces a resolution', Boolean(c.session.resolution));
  if (c.session.phase === 'dissent') { c.resolveDissent('overrule'); ok('overrule lowered standing', c.standing < before, `${before.toFixed(2)} -> ${c.standing.toFixed(2)}`); }
  else ok('directive carried the council', c.session.phase === 'resolved' || Boolean(c.session.resolution));
  ok('matter is recorded in history', c.history.length > 0 || c.session.phase !== 'resolved');
}

// the council proceeds without the Leader
{
  const quiet = new Council(society, {});
  const tpl = { id: 'adjourn-test', title: 'A quiet matter', question: 'Decide it.',
    options: [{ id: 'a', label: 'A', detail: '' }, { id: 'b', label: 'B', detail: '' }] };
  quiet.open(tpl, 0.9);
  ok('floor opens on a clock', quiet.awaitingLeader && quiet.session.deliberation > 0, `${quiet.session.deliberation}s`);
  const standingBefore = quiet.standing;
  for (let i = 0; i < 400 && quiet.busy; i += 1) quiet.update(1);
  ok('council carries it when the Leader stays silent', quiet.session.phase === 'resolved' && quiet.session.outcome === 'adjourned', quiet.session.outcome);
  ok('silence enacts the council majority', Boolean(quiet.session.enacted), quiet.session.enacted ? quiet.session.enacted.label : 'nothing');
  ok('silence is standing-neutral', quiet.standing === standingBefore, `${standingBefore.toFixed(2)} -> ${quiet.standing.toFixed(2)}`);
}

// inhabitants settle their own needs; nothing routes through the Leader
{
  const { selfResolution } = await import('./src/systems/dialogue.js');
  const gritty = society.agents.find((a) => a.traits.grit > 0.9 && a.traits.deference < 0.3);
  const biddable = society.agents.find((a) => a.traits.deference > 0.9);
  for (const a of society.agents) for (const k of Object.keys(a.needs)) a.needs[k] = 0.9;
  ok('nothing pressing, nothing decided', selfResolution(gritty) === null);
  gritty.needs.purpose = 0.25; biddable.needs.purpose = 0.25;
  const g = selfResolution(gritty), b = selfResolution(biddable);
  ok('a pressing need is resolved unprompted', g && b && g.need === 'purpose' && b.need === 'purpose');
  ok('grit acts, deference endures', g.acted === true && b.acted === false, `${gritty.name} acted=${g.acted}; ${biddable.name} acted=${b.acted}`);
  ok('chronicle line names the inhabitant, asks nothing', g.line.startsWith(gritty.name) && !/\?/.test(g.line) && !/Leader/.test(g.line), g.line);
  biddable.needs.purpose = 0.02;
  ok('starving overrides temperament', selfResolution(biddable).acted === true);
}

// visual identity: bodies are built from role and traits, not one box template
{
  const { Body } = await import('./src/agents/body.js');
  const { faceTexture, garmentTexture, expressionFor } = await import('./src/agents/bodySkin.js');
  const bodies = [...society.bodies.values()];
  const names = (b) => { const s = new Set(); b.group.traverse((o) => { if (o.name && !o.name.endsWith('-pivot')) s.add(o.name); }); return s; };
  ok('every body is richer than seven boxes', bodies.every((b) => names(b).size >= 9), `${Math.min(...bodies.map((b) => names(b).size))} parts at least`);
  const sigs = new Set(bodies.map((b) => [...names(b)].sort().join(',')));
  ok('silhouettes differ by role', sigs.size >= 10, `${sigs.size} distinct silhouettes across 18`);
  const warden = society.bodies.get('vashti'), archivist = society.bodies.get('marrow'), cook = society.bodies.get('peony');
  ok('the warden wears a helm and carries a spear', names(warden).has('helm') && names(warden).has('tool-spear'));
  ok('the archivist is hooded and coated', names(archivist).has('hood') && names(archivist).has('coat'));
  ok('the cook holds a ladle', names(cook).has('tool-ladle'));
  ok('grit broadens the body', warden.parts.torso.scale.x > society.bodies.get('odo').parts.torso.scale.x, `${warden.parts.torso.scale.x.toFixed(2)} vs ${society.bodies.get('odo').parts.torso.scale.x.toFixed(2)}`);
  const pA = society.agents.find((a) => a.id === 'vashti').persona, pB = society.agents.find((a) => a.id === 'odo').persona;
  ok('faces are unique per person', faceTexture(pA, 'content') !== faceTexture(pB, 'content') && garmentTexture(pA) !== garmentTexture(pB));
  ok('faces are cached', faceTexture(pA, 'content') === faceTexture(pA, 'content'));
  const subj = society.agents.find((a) => a.id === 'vashti');
  const saved = { ...subj.needs };
  for (const k of Object.keys(subj.needs)) subj.needs[k] = 0.9;
  warden.update(subj, 0.016);
  const calm = warden.expression;
  subj.needs.energy = 0.05; warden.update(subj, 0.016);
  const tired = warden.expression;
  Object.assign(subj.needs, saved);
  ok('expression follows the dominant need', calm === 'content' && tired === 'tired' && expressionFor('starving') === 'hungry', `${calm} -> ${tired}`);
  const scratch = new Body(pA);
  let threw = false; try { scratch.dispose(); } catch (e) { threw = true; }
  ok('a body disposes cleanly', !threw);
}

// the settlement survives a save and a load (BUG-002)
{
  const { saveGame, loadGame, applySave } = await import('./src/systems/persistence.js');
  if (typeof globalThis.localStorage === 'undefined') {
    const store = new Map();
    globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  }
  const quietCouncil = new Council(society, {});
  quietCouncil.standing = 0.81;
  society.settlement.stock.forage = 37;
  const vashti = society.byId('vashti');
  vashti.remember('I will remember this across a reload.');
  vashti.needs.energy = 0.33;
  const state = { world, player: { position: { x: 0, y: GROUND, z: 0 } }, settlement: { society, council: quietCouncil } };
  ok('saveGame stores the settlement', saveGame(state) === true);
  const raw = loadGame();
  ok('save carries society and council', Boolean(raw && raw.society && raw.council), raw ? Object.keys(raw).join(',') : 'no save');
  society.settlement.stock.forage = 0;
  quietCouncil.standing = 0.1;
  vashti.needs.energy = 0.99;
  vashti.journal.length = 0;
  ok('applySave restores it', applySave(raw, state) === true);
  ok('stock, standing, needs and memory come back',
    society.settlement.stock.forage === 37 && quietCouncil.standing === 0.81 && Math.abs(vashti.needs.energy - 0.33) < 1e-9 && vashti.journal.includes('I will remember this across a reload.'),
    `forage=${society.settlement.stock.forage} standing=${quietCouncil.standing} energy=${vashti.needs.energy.toFixed(2)}`);
  const legacy = { ...raw }; delete legacy.society; delete legacy.council;
  ok('a save without a settlement still loads', applySave(legacy, state) === true);
}

// an edit survives prune -> regenerate mid-session, no reload (BUG-001)
{
  const { stashPruned, replayFresh } = await import('./src/systems/edit-diff.js');
  const x = 100, z = 5;
  world.ensureAround(x, z, 0);
  let h = 95;
  while (h > 0 && world.getBlock(x, h, z) === 0) h -= 1;
  const wasSolid = world.getBlock(x, h, z) !== 0;
  world.setBlock(x, h, z, 0);
  ok('a cell is broken in a far chunk', wasSolid && world.getBlock(x, h, z) === 0, `y=${h}`);
  const stashed = stashPruned(world, 0, 0, 2, world.seed);
  world.prune(0, 0, 2);
  ok('the chunk was pruned and its edit stashed', !world.chunks.has('6,0') && stashed >= 1, `${stashed} chunk(s) stashed`);
  const fresh = world.ensureAround(x, z, 0);
  const pristine = world.getBlock(x, h, z) !== 0;
  const replayed = replayFresh(fresh);
  ok('regeneration came up pristine, replay restored the edit', pristine && replayed >= 1 && world.getBlock(x, h, z) === 0, `replayed onto ${replayed}`);
}

// inner life: reasoning, feelings, thirst, visible work, numbered sittings, the log
{
  const { GATHER, harvest, unload } = await import('./src/agents/work.js');
  const { BLUEPRINTS } = await import('./src/agents/blueprints.js');
  const log = society.log;
  world.ensureAround(0, 0, 3);
  ok('needs include hydration', society.agents.every((a) => typeof a.needs.hydration === 'number'));
  ok('every inhabitant has feelings', society.agents.every((a) => a.affect && typeof a.affect.anxiety === 'number' && typeof a.feeling === 'string'), society.agents[0].feeling);
  const decisions = log.recent({ kind: 'thought', limit: 600 }).filter((e) => e.data && e.data.phase === 'decide');
  ok('decisions are logged with their reasoning', decisions.length >= 10 && decisions.every((e) => Array.isArray(e.data.ranked) && e.data.ranked.length >= 2 && /because/.test(e.text)), decisions.length ? decisions[0].text : 'none');
  const phases = new Set(log.recent({ kind: 'thought', limit: 800 }).map((e) => e.data && e.data.phase));
  ok('thoughts happen before, during and after work', phases.has('decide') && phases.has('during') && phases.has('after'), [...phases].join(','));
  const someone = society.agents[0];
  ok('the log is indexed per person', log.recent({ who: someone.id, limit: 5 }).every((e) => e.who === someone.id));
  ok('timestamps read as day and hour', /^Day \d+ · \d\d:\d\d$/.test(log.stamp(society.elapsed)), log.stamp(society.elapsed));

  const g = society.agents.find((a) => a.role === 'forager') || society.agents[0];
  g.carrying = null;
  const spot = society.settlement.resourceSpot(g, 3);
  const had = spot.cell ? world.getBlock(spot.cell.x, spot.cell.y, spot.cell.z) : -1;
  const ctx = { night: false, settlement: society.settlement, society };
  harvest(g, ctx, { action: 'forage', verb: 'foraging', cell: spot.cell || null });
  const now = spot.cell ? world.getBlock(spot.cell.x, spot.cell.y, spot.cell.z) : -1;
  ok('foraging strips the moss and loads the gatherer', had === 3 && now !== 3 && g.carrying && g.carrying.key === 'forage', `cell ${had} -> ${now}, carrying ${g.carrying ? g.carrying.amount : 0}`);
  const before = society.settlement.stock.forage;
  unload(g, ctx);
  ok('unloading puts it in the store', society.settlement.stock.forage === before + GATHER.forage.amount && g.carrying === null, `${before} -> ${society.settlement.stock.forage}`);
  const well = BLUEPRINTS.find((b) => b.id === 'well');
  ok('the settlement plans a well with water at its heart', Boolean(well) && well.plan({ x: 0, y: 60, z: 0 }).some((c) => c.id === 5));

  const sitCouncil = new Council(society, {});
  const tpl = { id: 'sit-test', title: 'A recurring matter', question: 'Again?', options: [{ id: 'a', label: 'A', detail: '' }, { id: 'b', label: 'B', detail: '' }] };
  sitCouncil.open(tpl, 0.9);
  for (let i = 0; i < 400 && sitCouncil.busy; i += 1) sitCouncil.update(1);
  const firstCooldown = sitCouncil.cooldowns.get('sit-test');
  sitCouncil.cooldowns.clear();
  sitCouncil.open(tpl, 0.9);
  const minutes = log.recent({ kind: 'council', limit: 6 }).find((e) => e.data && e.data.proposal === 'sit-test' && e.data.sitting === 2);
  ok('a repeated matter is numbered and its holdouts named', Boolean(minutes) && /2nd sitting/.test(minutes.text) && Array.isArray(minutes.data.holdouts) && minutes.data.ballots.every((b) => b.reason), minutes ? minutes.text.slice(0, 140) : 'no minutes');
  for (let i = 0; i < 400 && sitCouncil.busy; i += 1) sitCouncil.update(1);
  const secondCooldown = sitCouncil.cooldowns.get('sit-test');
  ok('a matter that keeps returning waits longer each time', secondCooldown > firstCooldown, `${firstCooldown} -> ${secondCooldown}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
