/**
 * @file Headless checks for the broadcast: the interest rankings, the
 * two-beat chair, the narrator, the rig's camera math, the chip, and the
 * glue frame by frame with every hand kept off. Run with
 * `node broadcast-verify.mjs`; exits non-zero on any failure.
 */
import * as THREE from 'three';

// A DOM small enough for canvas faces, portraits and the panels.
const fakeNode = (tag) => {
  const classes = new Set();
  const node = {
    tag, className: '', textContent: '', hidden: false, children: [], dataset: {}, style: {}, parentNode: null,
    scrollTop: 0, get scrollHeight() { return node.children.length * 10; },
    classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, on) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); return classes.has(c); },
      contains: (c) => classes.has(c) },
    append: (...kids) => { for (const k of kids) { k.parentNode = node; node.children.push(k); } },
    replaceChildren: () => { node.children = []; },
    removeChild: (k) => { node.children = node.children.filter((c) => c !== k); k.parentNode = null; },
    get firstChild() { return node.children[0] || null; },
    remove() { if (node.parentNode) node.parentNode.removeChild(node); },
    setAttribute() {}, removeAttribute() {}, addEventListener() {}, removeEventListener() {},
    querySelector: (sel) => { const cls = sel.replace(/^\./, ''); const walk = (n) => { for (const c of n.children) { if (String(c.className).split(' ').includes(cls)) return c; const d = walk(c); if (d) return d; } return null; }; return walk(node); },
    getContext: () => ({
      fillRect() {}, fillText() {}, drawImage() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      set fillStyle(v) {}, set font(v) {}, set textAlign(v) {}, set textBaseline(v) {}, set strokeStyle(v) {},
    }),
    toDataURL: () => '',
  };
  return node;
};
const swallowed = {};
globalThis.document = { createElement: fakeNode, body: fakeNode('body'), documentElement: fakeNode('html'), addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' };
globalThis.window = { location: { host: 'lumenwild.test' }, addEventListener: (type, fn, opts) => { swallowed[type] = { fn, opts }; }, removeEventListener() {}, setTimeout, clearTimeout };
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });

const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { Relations } = await import('./src/agents/relations.js');
const { surfaceHeight } = await import('./src/world/generator.js');
const { SEA_LEVEL } = await import('./src/core/constants.js');
const { Interest, weightOf, participants, HALF_LIFE, BREAKING } = await import('./src/broadcast/interest.js');
const { Planner, makeRandom, REST_BEATS, roofed, viewable } = await import('./src/broadcast/planner.js');
const { Rig, SHOT, WIDE, makeShot, PRESET } = await import('./src/broadcast/shots.js');
const { Overlay, clockLine, roleLine, BRAND } = await import('./src/broadcast/overlay.js');
const { Stories, AWAY_AFTER, AWAY_RADIUS, hoursWord, nearPlace } = await import('./src/broadcast/stories.js');
const { broadcastRequested, installBroadcast, relationLine, SWALLOWED } = await import('./src/broadcast/broadcast.js');
const { Ticker, tickerFromUrl, secondsFor, BASE_SECONDS } = await import('./src/broadcast/ticker.js');
const { GuestCard, traitWords } = await import('./src/broadcast/guestCard.js');
const { festivalNight, ravePlanned } = await import('./src/agents/rave.js');
const { festivalLine } = await import('./src/broadcast/strip.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };

// --- the switch -------------------------------------------------------------
ok('?broadcast=1 asks for the broadcast', broadcastRequested('?broadcast=1', ''));
ok('?tv=on asks too', broadcastRequested('?tv=on', ''));
ok('#broadcast asks too', broadcastRequested('', '#broadcast'));
ok('a plain visit does not', !broadcastRequested('?seed=7', '#top'));

// --- a valley to watch ------------------------------------------------------
const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const GROUND = surfaceHeight(1337, 0, 0) + 1;
const society = new Society(world, scene, { x: 0, y: GROUND, z: 0 });
society.relations = new Relations(society);
const [a, b, c, d] = society.agents;
for (const p of society.agents) { p.plan = { working: true, sleep: false }; p.state = 'acting'; p.verb = 'working'; }
society.elapsed = 5000;
const hearth = society.settlement.hearth;

// --- weights ----------------------------------------------------------------
ok('a fight outweighs a day of work', weightOf({ kind: 'event', data: { phase: 'fight' } }) > weightOf({ kind: 'work' }) * 5);
ok('an argument is worth watching', weightOf({ kind: 'social', data: { phase: 'argument' } }) >= BREAKING);
ok("a member's words landing are worth a cut", weightOf({ kind: 'social', data: { phase: 'talk' } }) >= 6);
ok('going looking for someone is worth a cut', weightOf({ kind: 'social', data: { phase: 'seek' } }) >= BREAKING && weightOf({ kind: 'social', data: { phase: 'found' } }) >= BREAKING);
ok('a mind thought beats an idle one', weightOf({ kind: 'thought', data: { phase: 'mind' } }) > weightOf({ kind: 'thought' }));
ok('nothing weighs nothing', weightOf(null) === 0 && weightOf({ kind: 'unknown' }) === 0);
const ps = participants({ who: a.id, data: { about: b.id, witnesses: [c.id, a.id, d.id] } });
ok('participants: actor first, others once', ps[0] === a.id && ps.includes(b.id) && ps.includes(c.id) && new Set(ps).size === ps.length, ps.join(','));

// --- interest ---------------------------------------------------------------
const interest = new Interest(society, 0);
ok('nothing to ingest at rest', interest.ingest(1).length === 0);
society.log.record('work', c.id, `${c.name} brought 3 timber to the store.`, { key: 'timber', amount: 3 });
society.log.record('event', a.id, `${a.name} and ${b.name} come to blows.`, { phase: 'fight', with: b.id });
const added = interest.ingest(10);
ok('both new entries become moments', added.length === 2, `${added.length}`);
const fight = interest.moments.find((m) => m.tag === 'fight');
ok('the fight names both parties and a place', fight && fight.who.includes(a.id) && fight.who.includes(b.id) && fight.where && typeof fight.where.x === 'number');
ok('pull halves after a half-life', Math.abs(interest.pull(fight, 10 + HALF_LIFE) - fight.weight / 2) < 1e-9);
ok('the fight is the top moment', interest.topMoment(11) === fight);
const ranked = interest.rank(11);
ok('the brawlers lead the ranking', [a.id, b.id].includes(ranked[0].id) && [a.id, b.id].includes(ranked[1].id));
d.plan = { working: false, sleep: true }; d.state = 'acting';
ok('a sleeper sinks to the bottom', interest.rank(11)[society.agents.length - 1].id === d.id);
d.plan = { working: true, sleep: false };
const before = interest.rank(12).findIndex((r) => r.id === c.id);
interest.charge([c.id], 12);
ok('screen time counts against a person', interest.rank(12.5).findIndex((r) => r.id === c.id) >= before);
fight.covered = true;
ok('a covered moment is no longer top', interest.topMoment(12) !== fight);

// --- the chair: two beats ----------------------------------------------------
const places = () => [
  { id: 'hearth', name: 'the hearth', kind: 'hearth', x: hearth.x, y: hearth.y, z: hearth.z },
  { id: 'hall', name: 'the council hall', kind: 'council hall', x: hearth.x, y: hearth.y, z: hearth.z - 8 },
  { id: 'well', name: 'the well', kind: 'well', x: hearth.x + 5, y: hearth.y, z: hearth.z },
  { id: 'grove-0', name: 'the North Grove', kind: 'grove', x: hearth.x, z: hearth.z - 40 },
  { id: 'shore', name: 'the West Shore', kind: 'shore', x: hearth.x - 44, z: hearth.z },
];
const council = { session: null };
let tale = null;
const plan = new Planner({ interest: new Interest(society, 0), society, council, places, story: () => tale, random: makeRandom(7) });
const first = plan.next(0);
ok('the stream opens over the valley', first.kind === SHOT.ESTABLISH, first.kind);
ok('the valley beat runs twenty to thirty seconds', first.duration >= 20 && first.duration <= 30, `${first.duration}s`);

let now = first.duration, prev = first, broken = 0, povBad = 0, tooSoon = 0, badLength = 0;
const kinds = {}, lastBeat = new Map(); let beat = 0;
for (let i = 0; i < 400; i += 1) {
  const s = plan.next(now);
  kinds[s.kind] = (kinds[s.kind] || 0) + 1;
  if (s.kind === SHOT.POV) { if (WIDE.includes(prev.kind) || prev.kind === SHOT.POV || prev.subject !== s.subject) povBad += 1; }
  else {
    if (WIDE.includes(s.kind) === (WIDE.includes(prev.kind) && prev.kind !== SHOT.POV) && !(prev.kind === SHOT.POV && WIDE.includes(s.kind))) broken += 1;
    if (s.duration < 20 || s.duration > 30) badLength += 1;
    for (const id of s.ids) { if (lastBeat.has(id) && beat - lastBeat.get(id) <= REST_BEATS) tooSoon += 1; lastBeat.set(id, beat); }
    beat += 1;
  }
  now += s.duration; prev = s;
}
ok('person and valley beats strictly alternate', broken === 0, `${broken} breaks`);
ok('eyes only end a person beat, on that person', povBad === 0, `${povBad}`);
ok('every beat is twenty to thirty seconds', badLength === 0, `${badLength}`);
ok('nobody comes back before resting off screen', tooSoon === 0, `${tooSoon}`);
ok('every kind of shot gets used', [SHOT.ESTABLISH, SHOT.DOLLY, SHOT.ORBIT, SHOT.FOLLOW, SHOT.CIRCLE, SHOT.POV].every((k) => kinds[k] > 0), JSON.stringify(kinds));

// A steady flow of moments (a busy night) must not starve the valley beat.
{
  let flow = 0, closeRun = 0, longestRun = 0;
  for (let i = 0; i < 60; i += 1) {
    society.log.record('social', society.agents[i % 18].id, `${society.agents[i % 18].name} is on the floor.`, { phase: 'dj' });
    plan.interest.ingest(now);
    const s = plan.next(now);
    if (WIDE.includes(s.kind)) closeRun = 0; else { closeRun += 1; longestRun = Math.max(longestRun, closeRun); }
    if (s.kind === SHOT.CIRCLE || s.kind === SHOT.TWO) flow += 1;
    now += s.duration;
  }
  ok('moments still get covered on a busy night', flow > 10, `${flow}`);
  ok('but never more than two close shots run without the valley', longestRun <= 2, `${longestRun}`);
}
// Nobody indoors, buried or at sea gets a person beat.
{
  const stubWorld = { getBlock: (x, y, z) => (Math.floor(x) === Math.floor(a.position.x) && Math.floor(z) === Math.floor(a.position.z) && y > a.position.y + 1 && y < a.position.y + 5 ? 1 : 0) };
  ok('a roof overhead reads as indoors', roofed(stubWorld, a) && !roofed(stubWorld, b) && !roofed(null, a));
  ok('and the indoors are not filmed', !viewable(stubWorld, a) && viewable(stubWorld, b));
  const sunk = { position: new THREE.Vector3(hearth.x, 4, hearth.z) };
  ok('somebody under the map is never filmed', !viewable(world, sunk) && !viewable(null, sunk));
  const sealed = { position: new THREE.Vector3(hearth.x, hearth.y, hearth.z) };
  const rock = { getBlock: () => 3 };
  ok('somebody sealed in rock is never filmed', !viewable(rock, sealed));
  ok('somebody standing in the open is', viewable(world, b));
}

// The narrator steers the person beat.
while (!WIDE.includes(plan.prev.kind)) { now += plan.next(now).duration; }
tale = { who: c.id, text: `${c.name} has been near the North Grove for 3 hours.` };
lastBeat.clear();
const told = plan.next(now);
ok("the narrator's person gets the next beat", told.subject === c.id && /North Grove/.test(told.why), `${told.kind} ${told.subject}`);
tale = null;

// A breaking moment is covered as a two-shot.
b.position.copy(a.position).x += 3;
society.log.record('social', a.id, `${a.name}, to ${b.name}: "Say that again."`, { phase: 'argument', about: b.id });
const fresh = plan.interest.ingest(now);
ok('a fresh breaking moment cuts a held shot', plan.shouldCut(fresh[0], plan.prev, 5));
ok('but not one that only just started', !plan.shouldCut(fresh[0], plan.prev, 1));
ok('nor one already on those people', !plan.shouldCut(fresh[0], makeShot(SHOT.CIRCLE, { subject: a.id, ids: [a.id] }), 5));
const two = plan.next(now);
ok('the argument becomes a two-shot', two.kind === SHOT.TWO && two.ids.includes(a.id) && two.ids.includes(b.id), `${two.kind}`);
ok('the moment is then covered', fresh[0].covered === true);

// The council's sitting is the valley beat.
council.session = { phase: 'open', proposal: { title: 'Raise the north wall' } };
let crowd = plan.next(now + 20); if (!WIDE.includes(crowd.kind)) crowd = plan.next(now + 50);
ok('a sitting council takes the valley beat, at the hall', crowd.kind === SHOT.CROWD && crowd.focus.z === hearth.z - 8 && /north wall/.test(crowd.why), crowd.kind);
council.session = null;

// The rave: the valley beats stay on the party — three in four on the floor, one the 360 — and never out over the water.
society.phase = 0.85;
{
  const fakeCrowd = {
    present: 6, x: new Float32Array(6).fill(hearth.x - 6), z: new Float32Array(6).fill(hearth.z + 13), y: new Float32Array(6).fill(hearth.y), state: new Uint8Array(6).fill(2),
    groups: () => [{ id: 'g1', x: hearth.x + 20, y: hearth.y, z: hearth.z - 12, spot: 'a camp near the North Grove', members: [3, 4, 5, 6] }],
    persona: (i) => ({ id: `guest-${i}`, name: `Guest ${i}`, epithet: 'the Night Owl', role: 'scout', from: 'the East road', traits: { grit: 0.8, warmth: 0.7, curiosity: 0.7, volatility: 0.2, guile: 0.1 }, palette: [1, 2, 3], bio: 'Came for one night.', quips: ['One more!'] }),
  };
  plan.guests = () => fakeCrowd;
  const kinds = [], whys = [];
  let group = null;
  for (let i = 0; i < 40; i += 1) { const s = plan.next(now + 300 + i * 25); kinds.push(s.kind); whys.push(s.why); if (s.guests && !group) group = s; }
  const wide = kinds.filter((k) => WIDE.includes(k));
  ok('at the rave most valley beats are the floor', wide.filter((k) => k === SHOT.CROWD).length >= wide.length * 0.6, `${wide.filter((k) => k === SHOT.CROWD).length} of ${wide.length}`);
  ok('and the 360 still comes round', wide.some((k) => k === SHOT.ESTABLISH), wide.join(','));
  ok('some floor beats go low through the crowd', whys.some((w) => /Through the crowd/.test(w)));
  ok('never a dolly out to the shore at night', !whys.some((w) => /Shore/.test(w)));
  ok('a group of guests gets a beat with their names and where they are from', group && group.kind === SHOT.CIRCLE && group.guests.length === 2 && /Guest 3 and 3 friends in from the East road/.test(group.why) && group.spot === 'a camp near the North Grove', group && group.why);
  const gc = new GuestCard(fakeNode('div'));
  gc.show(group.guests, group.spot);
  ok('the guest card names them, says where from and what they are like', gc.node.classList.contains('is-on') && gc.cards.size === 2 && gc.node.children.length === 3 && gc.between.textContent === group.spot && traitWords(group.guests[0].traits).includes('bold'));
  gc.hide();
  ok('and comes down with the beat', !gc.node.classList.contains('is-on'));
  plan.guests = () => null;
}
society.phase = 0.5;
{
  const whys = [];
  for (let i = 0; i < 60; i += 1) whys.push(plan.next(now + 2000 + i * 25).why);
  ok('by day the dolly never goes out over the water either', !whys.some((w) => /Shore/.test(w)));
}

// Night: nobody's eyes are borrowed.
plan.pending = null;
for (const p of society.agents) { p.plan = { working: false, sleep: true }; p.state = 'acting'; }
let nightPov = 0;
for (let i = 0; i < 60; i += 1) { const s = plan.next(now + 100 + i * 25); if (s.kind === SHOT.POV) nightPov += 1; }
ok('no first person at night', nightPov === 0, `${nightPov}`);
for (const p of society.agents) { p.plan = { working: true, sleep: false }; }

// --- the narrator -------------------------------------------------------------
ok('hours are worded in theirs', hoursWord(59) === 'an hour' && hoursWord(190) === '3 hours');
ok('a place is named when near', /North Grove/.test(nearPlace(places(), { x: hearth.x + 3, z: hearth.z - 38 })) && nearPlace([], { x: 0, z: 0 }) === 'out in the wild');
const stories = new Stories(society, { places, relations: () => society.relations, council, fauna: () => '4 hens' });
let updates = stories.update(0);
ok('a calm valley says nothing at first', updates.length === 0, `${updates.length}`);
c.position.set(hearth.x, hearth.y, hearth.z - 40);
stories.update(10);
society.elapsed += AWAY_AFTER + 5;
updates = stories.update(20);
ok('someone out too long is reported, with the place', updates.some((u) => u.who === c.id && u.kind === 'away' && /North Grove/.test(u.text)), updates.map((u) => u.text).join(' | '));
updates = stories.update(25);
ok('and not again straight away', !updates.some((u) => u.kind === 'away'));
c.position.set(hearth.x + 1, hearth.y, hearth.z + 1);
updates = stories.update(30);
ok('their return is reported', updates.some((u) => u.who === c.id && /back within sight/.test(u.text)));
a.health = 0.5;
ok('a hurt person is reported', stories.update(40).some((u) => u.who === a.id && u.kind === 'hurt' && /50%/.test(u.text)));
a.health = 1;
ok('and their healing', stories.update(50).some((u) => u.who === a.id && /whole again/.test(u.text)));
b.needs.nourishment = 0.05;
ok('a critical need is reported in words', stories.update(60).some((u) => u.who === b.id && /starving/.test(u.text)));
b.needs.nourishment = 0.9;
d.jailed = { until: 1, spot: null };
ok('the jail is reported', stories.update(70).some((u) => u.who === d.id && /jail/.test(u.text)));
d.jailed = null;
ok('and the release', stories.update(80).some((u) => u.who === d.id && /out of the jail/.test(u.text)));
society.settlement.stock.timber = (society.settlement.stock.timber || 0) + 12;
society.log.record('work', a.id, `${a.name} brought 9 timber to the store.`, { key: 'timber', amount: 9 });
society.elapsed += 61;
updates = stories.update(90);
ok("the hour's take names the biggest carrier", updates.some((u) => u.kind === 'store' && /12 timber/.test(u.text) && u.who === a.id), updates.map((u) => u.text).join(' | '));
ok('the hour also says how the valley stands', updates.some((u) => u.kind === 'valley' && /Morale/.test(u.text)));
society.settlement.built.add('well');
ok('a finished building is announced', stories.update(100).some((u) => u.kind === 'build' && /well is finished/.test(u.text)));
council.session = { phase: 'open', proposal: { title: 'Dig a second well' }, members: [{ id: a.id }] };
ok('the council floor is announced', stories.update(110).some((u) => u.kind === 'council' && /second well/.test(u.text) && u.who === a.id));
council.session = null;
society.phase = 0.85; a.verb = 'spinning the decks'; b.verb = 'fire dancing'; c.verb = 'glowstick dancing';
society.elapsed = 4 * 1440 + 1200; stories.lastHourly = society.elapsed - 61;
const rave = stories.update(120).find((u) => u.kind === 'rave');
ok('the rave is reported with the DJ and the fire dancer', rave && rave.who === a.id && /3 on the floor/.test(rave.text) && /on the decks/.test(rave.text) && /spinning fire/.test(rave.text), rave && rave.text);
ok('and it is named as a night of the festival', /Night 5 of 7 at the Lumenwild Festival/.test(rave.text), rave.text);
ok('the festival runs a week, then the valley works', festivalNight(5, 0.85) === 5 && festivalNight(8, 0.85) === 0 && festivalNight(15, 0.85) === 1);
ok('a night that runs past midnight still belongs to the night before', festivalNight(8, 0.1) === 7);
ok('an ordinary evening is not a rave, whatever the sky says', !ravePlanned({ elapsed: 8 * 1440 + 1200, log: { daySeconds: 1440 } }, 0.85) && ravePlanned({ elapsed: 4 * 1440 + 1200, log: { daySeconds: 1440 } }, 0.85));
ok('the strip counts the nights and the wait', festivalLine({ elapsed: 4 * 1440, phase: 0.85, log: { daySeconds: 1440 } }, 0.85) === 'Lumenwild Festival night 5 of 7' && /festival in \d+ days/.test(festivalLine({ elapsed: 8 * 1440, phase: 0.5, log: { daySeconds: 1440 } }, 0.5)));
society.phase = 0.5; a.verb = b.verb = c.verb = 'working';

// --- the rig ------------------------------------------------------------------
const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 500);
const rig = new Rig(camera, society, world);
const wide = makeShot(SHOT.ESTABLISH, { focus: { x: hearth.x, y: hearth.y + 3, z: hearth.z } });
rig.start(wide);
ok('a shot begins blended out', rig.blend === 0 && !rig.done);
rig.blend = 1; rig.update(0.016);
ok('the lens looks down from the preset distance', camera.rotation.x < -0.5 && Math.abs(camera.position.distanceTo(new THREE.Vector3(hearth.x, hearth.y + 3, hearth.z)) - PRESET.establish.dist) < 0.01);
const yaw0 = rig.pose.yaw; rig.update(1);
ok('the valley shot turns a full circle in under a minute', Math.abs(rig.pose.yaw - yaw0 - PRESET.establish.yawRate) < 1e-6 && PRESET.establish.yawRate * 60 >= Math.PI * 2);
const body = society.bodies.get(a.id);
a.facing = 0.7;
rig.start(makeShot(SHOT.POV, { subject: a.id, ids: [a.id] }));
rig.blend = 1; rig.update(0.016);
const forward = new THREE.Vector3(Math.sin(a.facing), 0, Math.cos(a.facing));
ok('first person hides the body, stands at eye height, looks their way', body.group.visible === false && Math.abs(camera.position.y - (a.position.y + 1.58)) < 1e-6 && new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation).dot(forward) > 0.98);
rig.start(makeShot(SHOT.FOLLOW, { subject: a.id, ids: [a.id] }));
rig.blend = 1; rig.facing = a.facing; rig.update(0.016);
ok('third person shows the body and stands behind the shoulder', body.group.visible === true && camera.position.clone().sub(a.position).dot(forward) < 0);
rig.start(makeShot(SHOT.ORBIT, { focus: { x: hearth.x, y: hearth.y - 30, z: hearth.z }, pitch: 0, dist: 3 }));
rig.blend = 1; rig.update(0.016);
ok('the lens never sinks under the ground', camera.position.y >= hearth.y - 2);
// A wall of cells between the lens and its focus: the lens rises over it and still looks at the focus.
{
  const wx = hearth.x + 6, top = hearth.y + 9;
  for (let dz = -3; dz <= 3; dz += 1) for (let y = hearth.y; y <= top; y += 1) world.setBlock(wx, y, hearth.z + dz, 3);
  rig.start(makeShot(SHOT.ORBIT, { focus: { x: hearth.x, y: hearth.y + 1, z: hearth.z }, pitch: -0.2, dist: 12, yawRate: 0 }));
  rig.pose.yaw = Math.PI / 2; rig.from.yaw = Math.PI / 2; rig.want.yaw = Math.PI / 2; rig.yaw = Math.PI / 2;
  rig.blend = 1; rig.update(0.016);
  const dir = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);
  const toFocus = new THREE.Vector3(hearth.x, hearth.y + 1, hearth.z).sub(camera.position).normalize();
  ok('a ridge in the way lifts the lens above it', camera.position.x > wx && camera.position.y > top, `x ${camera.position.x.toFixed(1)} y ${camera.position.y.toFixed(1)} top ${top}`);
  ok('and it still looks at its subject', dir.dot(toFocus) > 0.98, dir.dot(toFocus).toFixed(3));
  for (let dz = -3; dz <= 3; dz += 1) for (let y = hearth.y; y <= top; y += 1) world.setBlock(wx, y, hearth.z + dz, 0);
}
// A focus under the map is pulled back up to the surface, and the lens with it.
{
  rig.start(makeShot(SHOT.CIRCLE, { focus: { x: hearth.x, y: 3, z: hearth.z }, dist: 8, yawRate: 0 }));
  rig.blend = 1; rig.update(0.016);
  ok('a focus under the map is lifted to the surface', rig.pose.fy > SEA_LEVEL && rig.pose.fy > hearth.y - 4, `fy ${rig.pose.fy.toFixed(1)}`);
  ok('and the lens stays above the sea', camera.position.y >= SEA_LEVEL, camera.position.y.toFixed(1));
}
// Solid rock all around: the lens is rescued to a vantage rather than left blind.
{
  const rockRig = new Rig(camera, society, { seed: 1337, getBlock: () => 3 });
  rockRig.start(makeShot(SHOT.ORBIT, { focus: { x: hearth.x, y: hearth.y, z: hearth.z }, dist: 10, pitch: 0, yawRate: 0 }));
  rockRig.blend = 1;
  const before = rockRig.rescues;
  rockRig.update(0.016);
  ok('a lens with nowhere clear is rescued to a vantage', rockRig.rescues > before && camera.position.y > hearth.y + 4, `y ${camera.position.y.toFixed(1)} rescues ${rockRig.rescues}`);
  rockRig.dispose();
}
// A lens that lands inside a solid cell climbs out.
{
  for (let y = hearth.y; y <= hearth.y + 4; y += 1) world.setBlock(hearth.x + 10, y, hearth.z + 10, 3);
  rig.start(makeShot(SHOT.ORBIT, { focus: { x: hearth.x + 10, y: hearth.y + 2, z: hearth.z + 10 }, pitch: 0, dist: 0.6, yawRate: 0 }));
  rig.blend = 1; rig.update(0.016);
  const inside = world.getBlock(Math.floor(camera.position.x), Math.floor(camera.position.y), Math.floor(camera.position.z));
  ok('a lens inside a cell climbs out of it', inside === 0, `cell ${inside}`);
  for (let y = hearth.y; y <= hearth.y + 4; y += 1) world.setBlock(hearth.x + 10, y, hearth.z + 10, 0);
}
rig.dispose();

// --- the chip -------------------------------------------------------------------
society.phase = 0.5;
ok('the clock reads day and time of day', /^Day \d+ · 12:00 · midday$/.test(clockLine(society)), clockLine(society));
a.verb = 'gathering';
ok('the role line is role, verb, feeling', roleLine(a).split(' · ').length === 3);
const root = fakeNode('div');
const overlay = new Overlay(root, society, { address: 'lumenwild.test' });
overlay.refresh({ shot: makeShot(SHOT.CIRCLE, { subject: a.id, ids: [a.id], why: 'the fight' }), hosted: true, viewers: 4 });
const brandText = overlay.brand.children.map((n) => n.textContent).join(' ');
ok('the channel mark is on screen', /@danksterintel/.test(brandText) && /built by Danks/.test(brandText) && /Club Vatra/.test(brandText) && BRAND.handle === '@danksterintel', brandText);
ok('the chip reads LIVE, the why line is capitalised, the address is up', overlay.liveWord.textContent === 'LIVE' && overlay.why.textContent === 'The fight' && /lumenwild\.test/.test(overlay.cta.textContent) && overlay.viewers.textContent === '4 watching');
ok('two people get a relation word', relationLine(society.relations, a, b) === 'neighbours');

// --- the ticker -----------------------------------------------------------------
ok('the address can carry a line', tickerFromUrl('?broadcast=1&ticker=Hello%20valley') === 'Hello valley' && tickerFromUrl('?broadcast=1') === '');
ok('a longer line takes longer to cross, at one pace', secondsFor('') === BASE_SECONDS && secondsFor('x'.repeat(100)) > secondsFor('short') && secondsFor('x'.repeat(1000)) === secondsFor('x'.repeat(240)));
const tickRoot = fakeNode('div');
const tick = new Ticker(tickRoot, 'From the address');
tick.refresh('');
ok('with no host line the address line scrolls', tick.text.textContent === 'From the address' && tick.node.classList.contains('is-on') && /s$/.test(tick.text.style.animationDuration));
tick.refresh('The Leader says hello');
ok('a new line waits for the loop', tick.text.textContent === 'From the address' && tick.pending === 'The Leader says hello');
tick.onLoop();
ok('and lands when the loop comes round', tick.text.textContent === 'The Leader says hello' && tick.pending === null);
tick.fallback = ''; tick.refresh('');
ok('an empty line hides the ticker at once', !tick.node.classList.contains('is-on') && tick.text.textContent === '');
tick.dispose();

// --- the glue, hands off -------------------------------------------------------
const fakeDirector = { focus: new THREE.Vector3(hearth.x, hearth.y + 2, hearth.z), yaw: 0.6, pitch: -0.45, distance: 34, mode: 'overseer', driven: false, subjectId: null, detached: false, setMode(m) { this.mode = m; }, detachInput() { this.detached = true; } };
const cam2 = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 500);
const hudRoot = fakeNode('div');
const layer = { society, council, director: fakeDirector, town: { treasure: null, relations: society.relations, faunaSummary: () => '4 hens' } };
const live = installBroadcast({ settlement: layer, world, camera: cam2, root: hudRoot });
ok('the broadcast takes the director and its keys', fakeDirector.driven === true && fakeDirector.detached === true && document.body.classList.contains('broadcast'));
ok('every input event is swallowed at the capture stage', SWALLOWED.every((t) => swallowed[t] && swallowed[t].opts && swallowed[t].opts.capture === true));
let stopped = 0;
swallowed.keydown.fn({ type: 'keydown', cancelable: true, stopImmediatePropagation: () => { stopped += 1; }, preventDefault: () => { stopped += 1; } });
ok('a key press goes nowhere', stopped === 2);
ok('the cast card, the log and the strip are on screen', ['cast', 'blog', 'strip'].every((cls) => hudRoot.querySelector('.' + cls)));
for (let i = 0; i < 120; i += 1) live.update(1 / 60);
ok('a first shot is rolling within two seconds', live.rig.shot && live.rig.shot.kind === SHOT.ESTABLISH && live.rig.elapsed > 1.9);
c.position.copy(a.position).x += 2;
society.log.record('event', a.id, `${a.name} and ${c.name} come to blows.`, { phase: 'fight', with: c.id });
live.update(1 / 60); live.update(1 / 60);
ok('a fight waits for the minimum hold', live.rig.shot.kind === SHOT.ESTABLISH);
for (let i = 0; i < 70; i += 1) live.update(1 / 60);
ok('then cuts to the two of them', live.rig.shot.kind === SHOT.TWO && live.rig.shot.ids.includes(c.id), live.rig.shot.kind);
ok('the cast card shows both', hudRoot.querySelector('.cast').classList.contains('is-on'));
for (let i = 0; i < 90; i += 1) live.update(1 / 60);
ok('the fight pre-empts the strip within a few seconds', /come to blows/.test(hudRoot.querySelector('.strip-text').textContent), hudRoot.querySelector('.strip-text').textContent);
let shots = 0, last = live.rig.shot;
for (let i = 0; i < 60 * 600; i += 1) { live.update(1 / 60); if (live.rig.shot !== last) { shots += 1; last = live.rig.shot; } }
ok('ten simulated minutes roll a beat every half minute or so', shots >= 18 && shots <= 40, `${shots} shots`);
ok('the log carries thoughts and all', hudRoot.querySelector('.blog-list').children.length > 0);
document.documentElement.dataset.ticker = 'Welcome to the valley';
for (let i = 0; i < 20; i += 1) live.update(1 / 60);
ok('the host line reaches the ticker', hudRoot.querySelector('.tick-text').textContent === 'Welcome to the valley' || live.ticker.pending === 'Welcome to the valley');
document.documentElement.dataset.ticker = '';
live.dispose();
ok('dispose gives the director back', fakeDirector.driven === false && !document.body.classList.contains('broadcast'));


// --- the valley asleep: a bedside, inside the room, never the roof -------------
{
  for (const p of society.agents) { p.plan = { working: false, sleep: true }; p.state = 'acting'; p.verb = 'resting'; }
  const sleeper = society.agents[2];
  sleeper.position.set(hearth.x + 30, hearth.y, hearth.z + 30);
  // A small room: a floor, four close walls and a roof three cells up.
  const roomY = hearth.y, roofY = roomY + 3;
  const room = {
    seed: 1337,
    getBlock: (x, y, z) => {
      const dx = Math.floor(x) - Math.floor(sleeper.position.x), dz = Math.floor(z) - Math.floor(sleeper.position.z);
      if (Math.abs(dx) > 6 || Math.abs(dz) > 6) return 0;
      if (y <= roomY - 1) return 3;
      if (y === roofY || y === roofY + 1) return 3;
      if (Math.abs(dx) >= 2 || Math.abs(dz) >= 2) return y > roomY - 1 && y < roofY ? 3 : 3;
      return 0;
    },
  };
  ok('a sleeper under a roof is not filmed the ordinary way', !viewable(room, sleeper));
  ok('but a bedside shot may go to them', viewable(room, sleeper, true));
  const bedPlan = new Planner({ interest: new Interest(society, 0), society: { ...society, world: room, agents: society.agents, settlement: society.settlement, byId: (id) => society.byId(id), countNear: () => 0, log: society.log, phase: 0.05, elapsed: society.elapsed }, council, places, random: makeRandom(3) });
  let bed = null;
  for (let i = 0; i < 12 && !bed; i += 1) { const sh = bedPlan.next(3000 + i * 25); if (sh.kind === SHOT.BEDSIDE) bed = sh; }
  ok('the chair goes to a bedside when the valley sleeps', bed && bed.subject && /is asleep/.test(bed.why), bed && bed.why);
  ok('a bedside shot is close and marked interior', bed.dist < 4 && bed.interior === true, `dist ${bed.dist}`);
  const bedRig = new Rig(camera, society, room);
  bedRig.start(makeShot(SHOT.BEDSIDE, { subject: sleeper.id, ids: [sleeper.id] }));
  bedRig.blend = 1;
  for (let i = 0; i < 30; i += 1) bedRig.update(1 / 60);
  ok('the lens stays under the roof, not on top of it', camera.position.y < roofY, `y ${camera.position.y.toFixed(2)} roof ${roofY}`);
  ok('and it is not left inside a wall', room.getBlock(Math.floor(camera.position.x), Math.floor(camera.position.y), Math.floor(camera.position.z)) === 0);
  ok('and it is beside the sleeper, not across the valley', camera.position.distanceTo(sleeper.position) < 5, camera.position.distanceTo(sleeper.position).toFixed(2));
  bedRig.dispose();
  for (const p of society.agents) { p.plan = { working: true, sleep: false }; p.state = 'acting'; p.verb = 'working'; }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
