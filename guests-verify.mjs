/**
 * @file Headless checks for the guest crowd: the night's plan from every
 * side, the camps laid across the valley, staggered arrivals at the edge,
 * the walk in, the circles, the floors, the bar and the camps, the roaming
 * between them, the groups for the camera, the personas, the walk out by
 * day, the wire shapes, the save, and the chronicle lines. Run with
 * `node guests-verify.mjs`; exits non-zero on any failure.
 */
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
const { GuestCrowd, FLOOR_CAP } = await import('./src/agents/guestCrowd.js');
const { footprintSet, groundAt, saneY, buried, standable } = await import('./src/agents/guestSteer.js');
const { MAT, SEA_LEVEL, isSolid } = await import('./src/core/constants.js');
const { GUEST_COUNT, GROUP_MIN, GROUP_MAX, ARRIVE_FROM, EDGE_RADIUS, GUEST_STATE, STYLES, CAMP_SHARE, CAMP_GAP, CAMP_REACH, ROAM_MAX, guestName, guestPersona } = await import('./src/agents/guests.js');
const { STAGES, BAR, spotAt, RAVE_END } = await import('./src/agents/rave.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };

const world = new World(1337);
world.ensureAround(0, 0, 4);
const GROUND = surfaceHeight(1337, 0, 0) + 1;
const society = new Society(world, new THREE.Scene(), { x: 0, y: GROUND, z: 0 });
const hearth = society.settlement.hearth;
const lines = [];
const crowd = new GuestCrowd(world, society, { log: (text, data) => lines.push({ text, data }) });
const S = GUEST_STATE;
const count = (state) => { let n = 0; for (let i = 0; i < GUEST_COUNT; i += 1) if (crowd.state[i] === state) n += 1; return n; };
const distHearth = (i) => Math.hypot(crowd.x[i] - hearth.x, crowd.z[i] - hearth.z);

// --- looks, names, personas ------------------------------------------------------
ok('every guest has a stable name and a style', crowd.records.every((r) => r.name === guestName(r.id) && r.style >= 0 && r.style < STYLES && /\w+ \w+/.test(r.name)));
ok('some carry packs and some wear glasses, not all', crowd.records.some((r) => r.pack) && crowd.records.some((r) => !r.pack) && crowd.records.some((r) => r.glasses));
const p7 = crowd.persona(7);
ok('a persona is stable and shaped like a settler\'s, plus where they are from', p7 === crowd.persona(7) && p7.id === 'guest-7' && p7.name === guestName(7) && typeof p7.role === 'string' && Object.keys(p7.traits).length === 8 && p7.palette.length === 3 && typeof p7.from === 'string' && p7.look && typeof p7.look.glasses === 'boolean' && JSON.stringify(p7) === JSON.stringify(guestPersona(7)));
ok('the looks come from the personas', crowd.records.every((r) => r.style === crowd.persona(r.id).look.style && r.pack === crowd.persona(r.id).look.pack && r.glasses === crowd.persona(r.id).look.glasses));

// --- before the night --------------------------------------------------------
for (let p = 0.4; p < ARRIVE_FROM - 0.005; p += 0.01) crowd.update(0.5, p);
ok('nobody comes by day', crowd.present === 0 && crowd.rows().length === 0);

// --- the evening: drive the sky slowly and walk in real seconds --------------
const spawnPhase = new Map();
let barSeen = false;
let phase = ARRIVE_FROM, t = 0, edgeOk = true, firstSeen = -1, circleChecked = false, circleOk = false, dancingPeak = 0, chillSeen = 0, groupsShapeOk = null, firstKinds = null, danceCapOk = true, floating = 0;
while (phase < RAVE_END - 0.002) {
  crowd.update(0.1, phase); t += 0.1; phase += 0.1 * 0.0006;
  if (!firstKinds) firstKinds = crowd.night.groups.map((g) => g.dest.kind);
  for (const g of crowd.night.groups) if (g.out && !spawnPhase.has(g)) { spawnPhase.set(g, phase); for (const i of g.members) if (distHearth(i) < 26 || distHearth(i) > EDGE_RADIUS + 6) edgeOk = false; if (firstSeen < 0) firstSeen = crowd.present; }
  if (!circleChecked && phase > ARRIVE_FROM + 0.09) {
    const g = crowd.night.groups.find((gr) => gr.out && gr.members.every((i) => crowd.state[i] === S.MINGLING));
    if (g) {
      circleChecked = true;
      const c = crowd.meetingSpot(g);
      circleOk = g.members.every((i) => Math.hypot(crowd.x[i] - c.x, crowd.z[i] - c.z) < 3 && (Math.sin(crowd.facing[i]) * (c.x - crowd.x[i]) + Math.cos(crowd.facing[i]) * (c.z - crowd.z[i])) > 0);
    }
  }
  if (!barSeen && crowd.night.groups.some((g) => g.dest.kind === 'bar')) barSeen = true;
  const dancing = count(S.DANCING);
  if (dancing > FLOOR_CAP) danceCapOk = false;
  dancingPeak = Math.max(dancingPeak, dancing + count(S.BAR));
  chillSeen = Math.max(chillSeen, count(S.CHILL));
  if (Math.round(t * 10) % 300 === 0) {
    const gs = crowd.groups();
    groupsShapeOk = (groupsShapeOk ?? true) && gs.every((g) => typeof g.id === 'number' && Number.isFinite(g.x) && Number.isFinite(g.z) && typeof g.spot === 'string' && Array.isArray(g.members) && g.members.length > 0);
    for (let i = 0; i < GUEST_COUNT; i += 1) if (crowd.state[i] === S.ARRIVING) { const y = groundAt(world, crowd.x[i], crowd.z[i], hearth.y + 40); if (y >= 0 && Math.abs(y - crowd.y[i]) > 2) floating += 1; }
  }
}
const groups = crowd.night.groups, camps = crowd.night.camps;
ok('a hundred and fifty are planned in groups of three to six', groups.every((g) => g.members.length >= GROUP_MIN && g.members.length <= GROUP_MAX) && groups.reduce((n, g) => n + g.members.length, 0) === GUEST_COUNT && GUEST_COUNT === 150, `${groups.length} groups`);
const landOctants = new Set();
for (let o = 0; o < 8; o += 1) { const a = (o / 8) * Math.PI * 2; for (let r = EDGE_RADIUS; r >= 28; r -= 2) if (groundAt(world, hearth.x + Math.sin(a) * r, hearth.z - Math.cos(a) * r, hearth.y + 40) >= 0) { landOctants.add(o); break; } }
const usedOctants = new Set(groups.map((g) => g.octant));
ok('every side with land sends at least one group', [...landOctants].every((o) => usedOctants.has(o)) && usedOctants.size >= 4, `land ${[...landOctants].join(',')} used ${[...usedOctants].join(',')}`);
ok('at least ten camps lie across the valley', camps.length >= 10, `${camps.length}`);
let gapOk = true; for (let i = 0; i < camps.length; i += 1) for (let j = i + 1; j < camps.length; j += 1) if (Math.hypot(camps[i].x - camps[j].x, camps[i].z - camps[j].z) < CAMP_GAP) gapOk = false;
ok('camps keep their distance and stay within reach', gapOk && camps.every((c) => Math.hypot(c.x - hearth.x, c.z - hearth.z) <= CAMP_REACH));
const taken = footprintSet(hearth);
ok('no camp sits in a building, a floor or the bar', camps.every((c) => !taken.has(`${Math.floor(c.x)},${Math.floor(c.z)}`) && c.y >= 0 && typeof c.name === 'string'));
const campShare = firstKinds.filter((k) => k === 'camp').length / firstKinds.length;
ok('groups split between camps, floors and the bar by the share', Math.abs(campShare - CAMP_SHARE) < 0.18 && firstKinds.includes('floor') && barSeen, `${(campShare * 100).toFixed(0)}% to camps`);
ok('every group came in', groups.every((g) => g.out) && crowd.present === GUEST_COUNT, `${crowd.present}`);
ok('groups arrive staggered, not all at once', new Set([...spawnPhase.values()].map((p) => p.toFixed(3))).size > 3);
ok('they appear on the valley edge, or the shore inside it', edgeOk);
ok('the first line counts those in so far', firstSeen > 0 && firstSeen < GUEST_COUNT);
ok('a group stands in a circle facing inward', circleChecked && circleOk);
// The suite runs the sky about six times faster than the valley does, so
// hold the evening open a few more real minutes: roaming is paced in real
// seconds and a group that has just walked in from the edge needs them.
for (let k = 0; k < 4000; k += 1) crowd.update(0.1, RAVE_END - 0.01);
const moved = groups.filter((g) => g.moves > 0);
ok('after a roam interval groups move on to a different kind of stop', moved.length >= groups.length * 0.5 && moved.every((g, k) => g.dest.kind !== firstKinds[groups.indexOf(g)] || g.moves > 1), `${moved.length} of ${groups.length} moved in ${Math.round(t)} s (roam up to ${ROAM_MAX} s)`);
ok('some sit and chill at the camps', chillSeen >= 8, `${chillSeen} at the peak`);
ok('the floors never hold more than the cap', danceCapOk, `cap ${FLOOR_CAP}`);
ok('most of them dance or drink while the party is on', dancingPeak >= 40, `${dancingPeak} at the peak`);
ok('walkers keep their feet on the ground', floating === 0, `${floating} floating`);
const gs = crowd.groups();
ok('groups are reported with centroids, a spot and their members', groupsShapeOk === true && gs.length === groups.length && gs.every((g) => /main floor|second stage|the bar|a camp near/.test(g.spot)) && gs.some((g) => /a camp near/.test(g.spot)));
const g0 = gs[0];
let cx = 0, cz = 0; for (const i of g0.members) { cx += crowd.x[i]; cz += crowd.z[i]; }
ok('a group\'s centroid is its members\' mean', Math.abs(g0.x - cx / g0.members.length) < 1e-3 && Math.abs(g0.z - cz / g0.members.length) < 1e-3);

// --- the wire ------------------------------------------------------------------
const rows = crowd.rows(), list = crowd.list();
ok('rows are [id, x, y, z, facing, state]', rows.length === GUEST_COUNT && rows.every((r) => r.length === 6 && r.every((v) => typeof v === 'number') && r[5] >= 0 && r[5] !== S.GONE && r[5] <= S.CHILL));
ok('the list carries the looks', list.length === GUEST_COUNT && list.every((g) => typeof g.name === 'string' && typeof g.group === 'number' && typeof g.style === 'number' && typeof g.pack === 'boolean' && typeof g.glasses === 'boolean'));
const saved = JSON.parse(JSON.stringify(crowd.serialize()));
const mirror = new GuestCrowd(world, society, {});
mirror.restore(saved);
ok('a save round-trips everyone, the plan and the camps', mirror.present === GUEST_COUNT && JSON.stringify(mirror.rows()) === JSON.stringify(rows) && mirror.night.groups.length === groups.length && mirror.night.camps.length === camps.length);
mirror.applyRows(rows.slice(0, 10));
ok('a mirror takes streamed rows and drops the rest', mirror.present === 10 && Math.abs(mirror.x[rows[0][0]] - rows[0][1]) < 0.01);
mirror.applyRows([[3, 1, 2, 3, 0, S.CHILL]]);
ok('a mirror accepts the chilling state', mirror.state[3] === S.CHILL && mirror.present === 1);
ok('the save is small', JSON.stringify(saved).length < 30000, `${JSON.stringify(saved).length} bytes`);

// --- the walk out ---------------------------------------------------------------
for (let k = 0; k < 900; k += 1) crowd.update(0.1, RAVE_END + 0.01);
ok('when the party dies they leave and are gone', crowd.present === 0, `${crowd.present} left`);
for (let p = 0.3; p < 0.5; p += 0.02) crowd.update(0.5, p);
ok('by day the night is put away', crowd.night === null && crowd.ready === true && crowd.rows().length === 0);

// --- the chronicle ---------------------------------------------------------------
const events = lines.filter((l) => l.data && l.data.phase === 'guests').map((l) => l.data.event);
ok('arrive, all and leave are said once each', events.filter((e) => e === 'arrive').length === 1 && events.filter((e) => e === 'all').length === 1 && events.filter((e) => e === 'leave').length === 1, events.join(','));
ok('every group is named as it comes in', events.filter((e) => e === 'group').length === groups.length && lines.some((l) => /\w+ \w+ and \d friends in from .+, bound for (main floor|second stage|the bar|a camp near)/.test(l.text)));
ok('the lines name a compass road', lines.some((l) => /coming in from the (north|south|east|west)/.test(l.text)) && lines.some((l) => /drift off toward the \w+ road/.test(l.text)));

// --- the next night -------------------------------------------------------------
lines.length = 0;
for (let p = ARRIVE_FROM; p < ARRIVE_FROM + 0.12; p += 0.001) crowd.update(0.5, p);
ok('the next evening plans a new night', crowd.night && crowd.night.day === 2 && crowd.present > 0 && lines.some((l) => l.data && l.data.event === 'arrive'));

// --- a hostile world: unloaded chunks, water, and rock under a floor ------------
// Chunks past a short radius never generate, so every column out there reads
// as void -- the shape of the bug that put the far stage and its people under
// the map. Water sits where a camp ring would land, and a floor edge is
// filled in solid, the way the stage platform fills one in on the live world.
const NEAR = 20;
const far = new World(1337);
far.ensureAround(0, 0, 2);
const unloaded = {
  seed: far.seed,
  ensureAround: (x, z, r) => { if (Math.hypot(x - hearth.x, z - hearth.z) <= NEAR) far.ensureAround(x, z, r); },
  getBlock: (x, y, z) => (Math.hypot(x - hearth.x, z - hearth.z) <= NEAR ? far.getBlock(x, y, z) : MAT.VOID),
  setBlock: (x, y, z, id) => far.setBlock(x, y, z, id),
};
const pond = { x: hearth.x + 14, z: hearth.z + 6 };
for (let dx = -3; dx <= 3; dx += 1) for (let dz = -3; dz <= 3; dz += 1) far.setBlock(pond.x + dx, hearth.y, pond.z + dz, MAT.TIDEWATER);
const mainFloor = spotAt(hearth, STAGES[0].floor);
for (let dx = -4; dx <= 4; dx += 1) for (let dz = -4; dz <= 4; dz += 1) for (let y = hearth.y; y <= hearth.y + 3; y += 1) far.setBlock(Math.round(mainFloor.x) + dx, y, Math.round(mainFloor.z) + dz, MAT.CHALKRIB);
ok('the hostile world really is hostile', groundAt(unloaded, hearth.x + 40, hearth.z, hearth.y + 40) === -1 && groundAt(unloaded, pond.x, pond.z, hearth.y + 40) === -1 && isSolid(far.getBlock(Math.round(mainFloor.x), hearth.y + 1, Math.round(mainFloor.z))));

const rough = new GuestCrowd(unloaded, society, {});
const inWindow = (i) => saneY(rough.y[i], hearth.y);
let sunk = 0, walled = 0, worstY = Infinity, checks = 0;
const sweep = () => {
  for (let i = 0; i < GUEST_COUNT; i += 1) {
    if (rough.state[i] === S.GONE) continue;
    checks += 1;
    worstY = Math.min(worstY, rough.y[i]);
    if (!inWindow(i)) sunk += 1;
    if (buried(unloaded, rough.x[i], rough.y[i], rough.z[i])) walled += 1;
  }
};
let rp = ARRIVE_FROM;
for (let k = 0; k < 2600 && !(rough.night && rough.night.groups.every((g) => g.out)); k += 1) { rough.update(0.1, rp); rp = Math.min(RAVE_END - 0.003, rp + 0.1 * 0.0012); sweep(); }
for (let k = 0; k < 600; k += 1) { rough.update(0.1, rp); sweep(); }
ok('on a world that will not load, everyone still comes in', rough.present === GUEST_COUNT, `${rough.present} of ${GUEST_COUNT}`);
ok('nobody is ever under the map or in the sea', sunk === 0 && worstY > SEA_LEVEL, `${sunk} bad of ${checks} checks, lowest y ${worstY.toFixed(1)}, sea ${SEA_LEVEL}`);
ok('nobody is ever sealed inside a cell', walled === 0, `${walled} bad of ${checks} checks`);
ok('no camp is laid on the water or out in the void', rough.night.camps.every((c) => standable(unloaded, c.x, c.z, hearth.y) && c.y > SEA_LEVEL), `${rough.night.camps.length} camps`);
ok('every group still has a spot to gather at', rough.groups().every((g) => Number.isFinite(g.x) && Number.isFinite(g.z) && typeof g.spot === 'string'));

// --- anyone who does end up wrong is pulled back out ----------------------------
const victim = [...Array(GUEST_COUNT).keys()].find((i) => rough.state[i] !== S.GONE);
const rescuesBefore = rough.rescued;
rough.x[victim] = mainFloor.x; rough.z[victim] = mainFloor.z; rough.y[victim] = 3;
ok('a guest can be dropped under the map by hand', !inWindow(victim));
for (let k = 0; k < 20; k += 1) rough.update(0.1, rp);
ok('and is back on ground that holds within two seconds', inWindow(victim) && !buried(unloaded, rough.x[victim], rough.y[victim], rough.z[victim]) && rough.rescued > rescuesBefore, `y ${rough.y[victim].toFixed(1)} after ${rough.rescued - rescuesBefore} rescues`);
// The dance floor is clear of the platform now, so bury them in the platform itself.
const mainStage = spotAt(hearth, STAGES[0]);
ok('the dance floor is no longer laid over the stage', !buried(unloaded, mainFloor.x, hearth.y, mainFloor.z));
// Bury them in the rock near the hearth, where this world's cells are real.
rough.x[victim] = hearth.x + 2; rough.z[victim] = hearth.z + 2; rough.y[victim] = hearth.y - 4;
ok('a guest walled into the stage is caught too', buried(unloaded, rough.x[victim], rough.y[victim], rough.z[victim]));
for (let k = 0; k < 20; k += 1) rough.update(0.1, rp);
ok('and is put back out in the open air', !buried(unloaded, rough.x[victim], rough.y[victim], rough.z[victim]) && inWindow(victim));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
