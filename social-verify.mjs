/** Headless checks for social life: friendship, romance, rivalry, fights, injury, healing, reputation. */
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
const { Society } = await import('./src/agents/society.js');
const { Relations, CHECKS_PER_UPDATE, COURTSHIPS_TO_PARTNER, noteCue } = await import('./src/agents/relations.js');
const { injure, heal, workScale, tend, WORK_ACTIONS, HEALTH_FLOOR } = await import('./src/agents/health.js');
const { RELATE_ACTIONS } = await import('./src/agents/actionsRelate.js');
const { wouldFight, argumentLine } = await import('./src/agents/quarrel.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

const world = new World(1337);
world.ensureAround(0, 0, 3);
const society = new Society(world, new THREE.Scene(), { x: 0, y: 53, z: 0 });
const relations = new Relations(society);
society.relations = relations;
const ctx = { night: false, settlement: society.settlement, society };
const log = society.log;
const by = (id) => society.byId(id);
const setMutual = (a, b, v) => { a.opinions[b.id] = v; b.opinions[a.id] = v; };
const clearOpinions = () => { for (const a of society.agents) { a.opinions = {}; a.health = 1; a.notes = []; } };
const place = (a, x, z) => a.position.set(x + 0.5, 67, z + 0.5);
const socialSince = (seq, phase, who) => log.entries.filter((e) => e.id > seq && e.kind === 'social' && e.data && e.data.phase === phase && (!who || e.who === who));
const run = (n, dt = 1) => { for (let i = 0; i < n; i += 1) relations.update(dt); };

// --- tiers -------------------------------------------------------------------
{
  const a = by('bellamy'), b = by('juno');
  const walk = [];
  for (const v of [0, 0.1, 0.3, 0.5, -0.35, -0.7]) { setMutual(a, b, v); walk.push(relations.tier(a, b)); }
  ok('tiers move with opinion', walk.join(',') === 'stranger,acquaintance,friend,close,rival,enemy', walk.join(','));
  a.opinions[b.id] = 0.6; b.opinions[a.id] = 0.05;
  ok('a tier rests on the lower of the two opinions', relations.tier(a, b) === 'stranger' && relations.tier(b, a) === 'stranger');
  clearOpinions(); relations.rivalries = {};
}

// --- romance -----------------------------------------------------------------
{
  const pair = [];
  for (const a of society.agents) for (const b of society.agents) if (a.id < b.id && relations.attraction(a, b) > 0.5 && !pair.length) pair.push(a, b);
  const [a, b] = pair;
  ok('attraction is deterministic per pair', relations.attraction(a, b) === relations.attraction(b, a) && relations.attraction(a, b) > 0.5, `${a.name} & ${b.name}`);
  setMutual(a, b, 0.5);
  place(a, 30, 30); place(b, 31, 30);
  const seq = log.seq;
  const beforeMem = a.journal.length;
  run(4 * 3 + 2);
  ok('close friends who are drawn to each other start courting', socialSince(seq, 'court').length >= 1 && a.journal.length > beforeMem, socialSince(seq, 'court').map((e) => e.text)[0]);
  ok('courtship waits its turn', socialSince(seq, 'court').length === 1 && !relations.partnerOf(a), `${socialSince(seq, 'court').length} courtship(s)`);
  run(130 * COURTSHIPS_TO_PARTNER);
  const partnered = socialSince(seq, 'partner');
  ok(`after ${COURTSHIPS_TO_PARTNER} courtships they are partners, with a log line`, partnered.length === 1 && relations.tier(a, b) === 'partner' && relations.partnerOf(b) === a, partnered.length ? partnered[0].text : 'no line');
  ok('both remember it', a.journal.some((l) => /partners/.test(l)) && b.journal.some((l) => /partners/.test(l)));
  a.needs.belonging = 0.5; b.needs.belonging = 0.5;
  run(8);
  ok('belonging holds better beside a partner', a.needs.belonging > 0.5 && b.needs.belonging > 0.5, a.needs.belonging.toFixed(3));

  // drift: a cold day and they part
  setMutual(a, b, 0.0);
  const res0 = a.affect.resentment;
  run(1 + Math.ceil(log.daySeconds / 40) * 4, 40);
  const parted = socialSince(seq, 'breakup');
  ok('partners who drift for a day break up, with a grudge', parted.length === 1 && !relations.partnerOf(a) && a.affect.resentment > res0 && relations.tier(a, b) !== 'partner', parted.length ? parted[0].text : 'still together');
  clearOpinions(); relations.rivalries = {};
}

// --- rivalry and arguments ---------------------------------------------------
{
  const a = by('odo'), b = by('nim');
  ok('the mild do not fight', !wouldFight(a, b));
  setMutual(a, b, -0.4);
  place(a, 40, 40); place(b, 50, 40);
  const seq = log.seq;
  run(200);
  ok('rivals apart do not argue', socialSince(seq, 'argument').length === 0 && relations.tier(a, b) === 'rival', relations.tier(a, b));
  place(b, 42, 40);
  run(200);
  const rows = socialSince(seq, 'argument');
  ok('rivals within three cells argue', rows.length >= 2 && rows.some((e) => e.who === a.id) && rows.some((e) => e.who === b.id), rows.length ? rows[0].text : 'silence');
  ok('arguments cost opinion', relations.mutual(a, b) < -0.4, relations.mutual(a, b).toFixed(2));
  ok('lines are in character and deterministic', argumentLine(a, b, 1) === argumentLine(a, b, 1) && /Nim/.test(argumentLine(a, b, 1)), argumentLine(a, b, 1));
  ok('nobody was hurt over words', a.health === 1 && b.health === 1);
  clearOpinions(); relations.rivalries = {};
}

// --- fights, witnesses, reputation ------------------------------------------
{
  const a = by('grit'), b = by('cassius'), w = by('marrow'), far = by('hark');
  ok('the hot-headed fight', wouldFight(a, b));
  setMutual(a, b, -0.5);
  place(a, 60, 60); place(b, 61, 60); place(w, 64, 60); place(far, 90, 90);
  const repBefore = relations.reputation(a);
  const safetyB = b.needs.safety;
  const seq = log.seq;
  const out = relations.argue(a, b);
  ok('an argument between the hot-headed becomes a fight', out.fought === true && log.entries.some((e) => e.id > seq && e.data && e.data.phase === 'fight'));
  ok('both are injured', a.health < 1 && b.health < 1 && a.health >= 0.5 && b.health >= 0.5, `${a.health.toFixed(2)} / ${b.health.toFixed(2)}`);
  ok('the loser is shaken', b.needs.safety <= safetyB - 0.2 + 1e-9, `${safetyB.toFixed(2)} -> ${b.needs.safety.toFixed(2)}`);
  ok('a witness notes it', w.notes.some((n) => n.about === a.id && /fight/.test(n.text)) && w.journal.some((l) => /saw/.test(l)), w.notes.length ? w.notes[w.notes.length - 1].text : 'no note');
  ok('someone far away saw nothing', !far.notes.some((n) => n.about === a.id));
  ok('reputation of the aggressor drops', relations.reputation(a) < repBefore, `${repBefore.toFixed(3)} -> ${relations.reputation(a).toFixed(3)}`);
  ok('injury is logged as an event', log.entries.some((e) => e.id > seq && e.kind === 'event' && e.data && e.data.phase === 'injury' && e.who === a.id));
  clearOpinions(); relations.rivalries = {};
}

// --- healing and work --------------------------------------------------------
{
  const p = by('ferris'), healer = by('sable');
  society.agents.forEach((o, i) => place(o, 100 + i * 9, 100));
  place(healer, 300, 300);
  p.health = 0.5;
  heal(p, 100, society);
  const alone = p.health;
  ok('passive healing is +0.02 per 100 s', Math.abs(alone - 0.52) < 1e-9, alone.toFixed(3));
  place(healer, p.position.x - 0.5 + 3, p.position.z - 0.5);
  heal(p, 100, society);
  ok('a healer within six cells triples it', Math.abs(p.health - 0.58) < 1e-9, p.health.toFixed(3));
  p.health = 0.29;
  ok('work halves under 0.3', workScale(p) === 0.5 && WORK_ACTIONS.has('build') && !WORK_ACTIONS.has('rest'));
  p.health = 0.31;
  ok('and is whole above it', workScale(p) === 1);
  const seq = log.seq;
  injure(p, 2, 'a fall', society);
  ok('no death: injury floors at 0.05 and is chronicled', p.health === HEALTH_FLOOR && log.entries.some((e) => e.id > seq && /barely standing/.test(e.text)));
  tend(healer, p, 0.15, society);
  ok('a healer tends +0.15 and is thanked', Math.abs(p.health - 0.2) < 1e-9 && (p.opinions[healer.id] || 0) > 0);
  p.health = 1;
}

// --- actions -----------------------------------------------------------------
{
  const ids = RELATE_ACTIONS.map((x) => x.id);
  ok('relate actions present', ['visit', 'confront', 'tend-wounded', 'make-peace'].every((id) => ids.includes(id)), ids.join(','));
  const visit = RELATE_ACTIONS.find((x) => x.id === 'visit');
  const a = by('juno'), f = by('bellamy');
  setMutual(a, f, 0.4);
  a.needs.belonging = 0.3; f.needs.belonging = 0.3;
  ok('visit scores when lonely with a friend', visit.score(a, ctx) > 0);
  const plan = visit.begin(a, ctx);
  ok('visit walks to the friend', plan.destination && Math.abs(plan.destination.x - Math.floor(f.position.x)) < 1 && plan.dwell === 8, JSON.stringify(plan.destination));
  plan.complete(a, ctx, plan);
  ok('a visit lifts belonging and bond on both sides', Math.abs(a.needs.belonging - 0.6) < 1e-9 && Math.abs(f.needs.belonging - 0.6) < 1e-9 && Math.abs(a.opinions[f.id] - 0.46) < 1e-9 && Math.abs(f.opinions[a.id] - 0.46) < 1e-9);
  const bare = { night: false, settlement: society.settlement, society: { agents: society.agents, byId: society.byId.bind(society), log, elapsed: 0 } };
  ok('visit works without the relations system', visit.score(a, bare) > 0 && visit.begin(a, bare).destination !== null);

  const confront = RELATE_ACTIONS.find((x) => x.id === 'confront');
  const r1 = by('odo'), r2 = by('nim');
  setMutual(r1, r2, -0.4);
  place(r1, 120, 120); place(r2, 125, 120);
  run(5);
  ok('confront scores against a rival in range', confront.score(r1, ctx) > 0 && confront.score(r1, bare) === 0);
  const seq = log.seq;
  const cplan = confront.begin(r1, ctx);
  cplan.complete(r1, ctx, cplan);
  ok('confronting is an argument', socialSince(seq, 'argument', r1.id).length === 1);

  const peace = RELATE_ACTIONS.find((x) => x.id === 'make-peace');
  const mediator = by('sable');
  const m0 = relations.mutual(r1, r2);
  ok('the warm or the cunning make peace; others do not', peace.score(mediator, ctx) > 0 && peace.score(by('vashti'), ctx) === 0);
  const pplan = peace.begin(mediator, ctx);
  pplan.complete(mediator, ctx, pplan);
  ok('peace lifts both opinions by 0.15 and ends the rivalry', Math.abs(relations.mutual(r1, r2) - (m0 + 0.15)) < 1e-9 && relations.rivalsOf(r1).length === 0 && relations.tier(r1, r2) !== 'rival', `${m0.toFixed(2)} -> ${relations.mutual(r1, r2).toFixed(2)}`);

  const tendAct = RELATE_ACTIONS.find((x) => x.id === 'tend-wounded');
  const hurt = by('ferris');
  hurt.health = 0.4;
  ok('only a healer tends, toward the worst hurt', tendAct.score(mediator, ctx) > 0.9 && tendAct.score(by('grit'), ctx) === 0);
  const tplan = tendAct.begin(mediator, ctx);
  tplan.complete(mediator, ctx, tplan);
  ok('tending restores 0.15', Math.abs(hurt.health - 0.55) < 1e-9, hurt.health.toFixed(2));
  clearOpinions(); relations.rivalries = {};
}

// --- cost, cues, persistence --------------------------------------------------
{
  relations.update(1);
  ok(`pair checks per update are bounded (<= ${CHECKS_PER_UPDATE})`, relations.checked <= CHECKS_PER_UPDATE && relations.checked > 0 && relations.pairs.length === 153, `${relations.checked} of ${relations.pairs.length}`);
  ok('a note cue warms or cools', noteCue('Odo is lazy and never carries.') === -0.04 && noteCue('Bellamy works hard.') === 0.04 && noteCue('Fine weather.') === 0);

  const a = by('bellamy'), b = by('juno');
  relations.partners[a.id] = b.id; relations.partners[b.id] = a.id;
  relations.courtships['a:b'] = 2;
  relations.rivalries['grit:odo'] = { since: 1, arguments: 3 };
  const raw = JSON.parse(JSON.stringify(relations.serialize()));
  const fresh = new Relations(society);
  fresh.restore(raw);
  ok('partnerships, courtships and rivalries survive a save', fresh.partnerOf(a) === b && fresh.courtships['a:b'] === 2 && fresh.rivalries['grit:odo'].arguments === 3 && fresh.tier(a, b) === 'partner');
  fresh.restore(null); fresh.restore({ partners: 'nonsense' });
  ok('a bad save is ignored', fresh.partnerOf(a) === b);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
