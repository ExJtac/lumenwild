/** Headless checks for the search: someone away too long is missed, sought, found and brought home. */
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
const { floorAt } = await import('./src/agents/pathfind.js');
const { AWAY_RADIUS, AWAY_TIME, FOUND_RANGE, timeWord, placeWord, seekerFor, trackAway } = await import('./src/agents/actionsSeek.js');
const { ACTIONS, actionById } = await import('./src/agents/actions.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };
const entries = (society, phase, who) => society.log.entries.filter((e) => e.data && e.data.phase === phase && (!who || e.who === who));

// --- the words -------------------------------------------------------------
ok('the seek action is in the catalogue', Boolean(actionById('seek')) && ACTIONS.some((a) => a.id === 'seek'));
ok('time words cover the day', ['night', 'morning', 'midday', 'afternoon', 'evening'].every((w) => [0, 400, 700, 950, 1100].map(timeWord).includes(w)), [0, 400, 700, 950, 1100].map(timeWord).join(','));
ok('a place word points by compass', placeWord({ position: { x: 40, z: 0 } }, { x: 0, z: 0 }) === 'out to the east');

// --- a valley ----------------------------------------------------------------
const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const GROUND = surfaceHeight(1337, 0, 0) + 1;
const society = new Society(world, scene, { x: 0, y: GROUND, z: 0 });
const hearth = society.settlement.hearth;
const y = society.agents[1], p = society.agents[4];
/** Keep someone parked where they are, with nothing pressing. */
const park = (a) => { for (const k of Object.keys(a.needs)) a.needs[k] = 1; a.plan = { action: 'explore', verb: 'wandering', destination: null, dwell: 1e9, working: false }; a.state = 'acting'; a.dwellLeft = 1e9; a.decidedAt = society.elapsed; };
const tick = (n = 1) => { for (let i = 0; i < n; i += 1) { for (const k of Object.keys(y.needs)) y.needs[k] = 1; society.update(2, 0.5, new THREE.Vector3(0, 70, 0)); } };

// Nobody is missed for staying home.
tick(300);
trackAway(society);
ok('nobody at home is missed', society.agents.every((a) => !a.missing) && entries(society, 'missing').length === 0);

// The valley is a few hours old before anyone can be away for a third of a day.
society.elapsed += AWAY_TIME * 3;

// Walk one person far out and park them.
const fx = hearth.x + AWAY_RADIUS + 12, fz = hearth.z;
world.ensureAround(fx, fz, 2);
const fy = floorAt(world, fx, fz, GROUND);
y.position.set(fx + 0.5, fy >= 0 ? fy : GROUND, fz + 0.5);
park(y);
tick(3);
ok('away is timed from the first far tick', y.awaySince >= 0 && !y.missing, `since ${y.awaySince.toFixed(1)}`);
y.awaySince = society.elapsed - AWAY_TIME - 1;
tick(1);
const missing = entries(society, 'missing', y.id);
ok('they are missed once past the away time', y.missing && missing.length === 1, missing.map((e) => e.text).join(' | '));
ok('the missing entry carries where and since', missing[0] && typeof missing[0].data.x === 'number' && typeof missing[0].data.since === 'number' && /gone since/.test(missing[0].text));
tick(5);
ok('and only once', entries(society, 'missing', y.id).length === 1);

// The partner is the seeker; without one, whoever thinks best of them.
society.relations = { partnerOf: (a) => (a === y ? p : a === p ? y : null) };
park(p);
p.carrying = null;
p.position.set(hearth.x + 2.5, hearth.y, hearth.z + 2.5);
ok('the partner is chosen to go', seekerFor(y, { society }) === p, seekerFor(y, { society }).name);
society.relations = null;
const other = society.agents[7];
for (const a of society.agents) a.opinions[y.id] = 0;
other.opinions[y.id] = 0.8;
ok('with no partner, the fondest goes', seekerFor(y, { society }) === other, seekerFor(y, { society }).name);
society.relations = { partnerOf: (a) => (a === y ? p : a === p ? y : null) };

// The partner decides, and the search wins the scoring.
p.plan = null; p.state = 'deciding';
tick(1);
ok('the partner sets out to look', p.plan && p.plan.action === 'seek', p.plan ? p.plan.action : 'no plan');
ok('their destination is where the missing one stands', p.plan && Math.abs(p.plan.destination.x - Math.floor(y.position.x)) <= 1 && Math.abs(p.plan.destination.z - Math.floor(y.position.z)) <= 1);
ok('the search is written down', entries(society, 'seek', p.id).length === 1 && entries(society, 'seek', p.id)[0].data.about === y.id);
ok('one seeker at a time', y.seekerId === p.id);
const third = society.agents[9];
park(third); third.position.set(hearth.x - 2.5, hearth.y, hearth.z + 1.5); third.plan = null; third.state = 'deciding';
tick(1);
ok('nobody else joins the search', third.plan && third.plan.action !== 'seek', third.plan ? third.plan.action : '');

// Arrival: stand them together and let the search finish.
p.position.set(y.position.x + 1, y.position.y, y.position.z);
p.state = 'acting'; p.path = []; p.dwellLeft = 0.01;
tick(1);
const found = entries(society, 'found', p.id);
ok('found is written with a place', found.length === 1 && found[0].data.about === y.id && /found .* out to the/.test(found[0].text), found.map((e) => e.text).join(''));
ok('the missing flag clears', !y.missing && y.seekerId === null);
ok('both head home', y.plan && y.plan.action === 'warm' && p.plan && p.plan.action === 'warm' && y.verb === 'heading home');
ok('the way home is the hearth', y.plan.destination.x === hearth.x && y.plan.destination.z === hearth.z && (y.path.length > 0 || y.state === 'acting'));
ok('finding each other warmed them', y.opinions[p.id] > 0 && p.opinions[y.id] > 0 && p.affect.excitement > 0.2);

// Coming home unaided.
park(y);
y.awaySince = society.elapsed - AWAY_TIME - 1;
tick(1);
ok('gone again after a fresh long absence', y.missing && entries(society, 'missing', y.id).length === 2);
y.position.set(hearth.x + 0.5, hearth.y, hearth.z + 0.5);
tick(1);
ok('walking home on their own is noted', !y.missing && entries(society, 'returned', y.id).length === 1);
ok('the seeker is stood down', y.seekerId === null);
ok('found range is a few cells', FOUND_RANGE >= 3 && FOUND_RANGE <= 8);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
