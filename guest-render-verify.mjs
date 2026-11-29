/**
 * @file Headless checks for the guest crowd renderer: the nearest guests get
 * real bodies (built a few per frame, pooled, freed when gone, swapped
 * with hysteresis), dancers dance and glow, sunglasses pulse at night and
 * go dark by day, packs ride on the packed, the rest are silhouetted
 * impostors with hats and hair, nothing draws for an empty crowd, and
 * dispose frees. Run with `node guest-render-verify.mjs`; exits non-zero on
 * any failure.
 */
import * as THREE from 'three';

const fakeNode = () => ({ width: 0, height: 0, getContext: () => ({ fillRect() {}, fillText() {}, drawImage() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), set fillStyle(v) {}, set font(v) {}, set textAlign(v) {}, set textBaseline(v) {}, set strokeStyle(v) {} }) });
globalThis.document = { createElement: fakeNode };

const { GUEST_STATE, GUEST_COUNT, STYLES, guestPersona } = await import('./src/agents/guests.js');
const { VERBS } = await import('./src/agents/rave.js');
const { installGuests, isNight, FLASH_EVERY } = await import('./src/render/guests.js');
const { PALETTE, GLASSES_DARK, makeGuestParts, hatKindOf, coloursOf, HAT_KINDS } = await import('./src/render/guestShapes.js');
const { NEAR_BODIES, REPICK, HYSTERESIS, BUILDS_PER_FRAME } = await import('./src/render/guestBodies.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };

// --- a fake crowd of 150 on a grid, every state ---------------------------------
const N = GUEST_COUNT;
const STATES = [GUEST_STATE.ARRIVING, GUEST_STATE.MINGLING, GUEST_STATE.DANCING, GUEST_STATE.BAR, GUEST_STATE.LEAVING, GUEST_STATE.GONE, GUEST_STATE.CHILL];
const crowd = { x: new Float32Array(N), y: new Float32Array(N), z: new Float32Array(N), facing: new Float32Array(N), state: new Uint8Array(N), group: new Uint8Array(N), present: N, looks: [] };
for (let i = 0; i < N; i += 1) {
  crowd.x[i] = (i % 15) * 3; crowd.y[i] = 50; crowd.z[i] = Math.floor(i / 15) * 3; crowd.facing[i] = i * 0.3; crowd.group[i] = Math.floor(i / 5);
  crowd.state[i] = STATES[i % STATES.length];
  const p = guestPersona(i);
  crowd.looks.push({ id: i, name: p.name, group: crowd.group[i], style: p.look.style, pack: p.look.pack, glasses: p.look.glasses });
}
crowd.list = () => crowd.looks;
crowd.persona = (i) => guestPersona(i);
const live = () => { const out = []; for (let i = 0; i < N; i += 1) if (crowd.state[i] !== GUEST_STATE.GONE) out.push(i); return out; };
const nearestBy = (cam, k) => live().sort((p, q) => Math.hypot(crowd.x[p] - cam.x, crowd.z[p] - cam.z) - Math.hypot(crowd.x[q] - cam.x, crowd.z[q] - cam.z)).slice(0, k);

ok('the palette has a colour set per style', PALETTE.length === STYLES && PALETTE.every((p) => p.jacket && p.neon));
ok('night is night', isNight(0.9) && isNight(0.1) && !isNight(0.5));
ok('roles wear impostor hats', hatKindOf('forager') === 'brim' && hatKindOf('scout') === 'hood' && hatKindOf('apprentice') === null && HAT_KINDS.length === 3);
const pal = coloursOf(guestPersona(3), null);
ok('impostor colours come from the persona palette', pal.jacket === guestPersona(3).palette[0] && pal.legs === guestPersona(3).palette[1]);

const scene = new THREE.Scene();
const baseline = scene.children.length;
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 500);
camera.position.set(0, 52, 0);
const guests = installGuests({ scene, world: null, society: null, crowd: () => crowd });
ok('nine instanced parts join the scene', scene.children.length === baseline + 9 && guests.parts.all.length === 9 && guests.parts.all.every((m) => m instanceof THREE.InstancedMesh));
ok('nothing is drawn before the first frame', guests.drawn === 0 && guests.parts.all.every((m) => !m.visible));

guests.update(1 / 60, 0.85, camera, 0);
ok('bodies are built a few per frame', guests.bodies.count === BUILDS_PER_FRAME, `${guests.bodies.count}`);
for (let f = 0; f < 20; f += 1) guests.update(1 / 60, 0.85, camera, 0);
const liveNow = live();
ok('at most the budget of bodies exist', guests.bodies.count === Math.min(NEAR_BODIES, liveNow.length), `${guests.bodies.count}`);
const nearSet = new Set(guests.bodies.records.keys());
const expected = nearestBy(camera.position, NEAR_BODIES);
ok('and they are the nearest to the camera', expected.every((i) => nearSet.has(i)), `${expected.filter((i) => !nearSet.has(i)).length} missing`);
ok('everyone here is drawn, as a body or an impostor', guests.drawn === liveNow.length && guests.parts.torso.count === liveNow.length - guests.bodies.count);
ok('impostors wear hats and hair', HAT_KINDS.reduce((s, k) => s + guests.parts.hats[k].count, 0) > 0 && guests.parts.hair.count === guests.parts.torso.count);

// A dancing near guest dances with a rave verb; a talker turns their head; a sitter sits.
const recOf = (state) => [...guests.bodies.records.values()].find((r) => crowd.state[r.slot] === state);
const dancer = recOf(GUEST_STATE.DANCING), talker = recOf(GUEST_STATE.MINGLING), sitter = recOf(GUEST_STATE.CHILL);
ok('a dancing body carries a rave verb', dancer && (dancer.agent.verb === VERBS.DANCE || dancer.agent.verb === VERBS.GLOW), dancer && dancer.agent.verb);
ok('and the dance module took it', dancer && dancer.body.dance && dancer.body.dance.on === true);
ok('a glow dancer got sticks', [...guests.bodies.records.values()].some((r) => r.agent.verb === VERBS.GLOW && r.body.dance && r.body.dance.sticks && r.body.dance.sticks.length === 2));
ok('a talker turns toward the circle', talker && Math.abs(talker.body.parts.head.rotation.y) <= 0.9 && talker.agent.verb === 'talking');
ok('a sitter sits low', sitter && sitter.body.group.position.y < crowd.y[sitter.slot] - 0.3 && sitter.body.pivots.legL.rotation.x < -1, sitter && sitter.body.group.position.y.toFixed(2));

// Glasses and packs on the bodies.
const withGlasses = [...guests.bodies.records.values()].filter((r) => r.persona.look.glasses);
ok('glasses guests have glasses meshes', withGlasses.length > 0 && withGlasses.every((r) => r.glasses && r.glasses.parent === r.body.parts.head) && [...guests.bodies.records.values()].filter((r) => !r.persona.look.glasses).every((r) => !r.glasses));
for (let f = 0; f < 6; f += 1) guests.update(FLASH_EVERY, 0.85, camera, 0);
const glow = withGlasses.map((r) => r.glasses.material.color.r + r.glasses.material.color.g + r.glasses.material.color.b);
ok('sunglasses pulse at night, each on their own phase', Math.max(...glow) > 0.5 && new Set(glow.map((g) => g.toFixed(2))).size > 3, `${Math.max(...glow).toFixed(2)}`);
guests.update(1 / 60, 0.5, camera, 0);
ok('and go dark by day', withGlasses.every((r) => r.glasses.material.color.getHex() === GLASSES_DARK));
const packed = [...guests.bodies.records.values()].filter((r) => r.persona.look.pack);
ok('pack guests carry a pack', packed.length > 0 && packed.every((r) => r.body.parts.pack || r.body.guestPack));

// Impostor sunglasses flash at night too, and dancers bob.
for (let f = 0; f < 4; f += 1) guests.update(FLASH_EVERY, 0.85, camera, 0);
const gc = guests.parts.glasses.instanceColor.array;
const bright = []; for (let k = 0; k < guests.parts.glasses.count; k += 1) bright.push(gc[k * 3] + gc[k * 3 + 1] + gc[k * 3 + 2]);
ok('impostor sunglasses light up at night', bright.length > 0 && Math.max(...bright) > 0.8);
const m = new THREE.Matrix4(), p = new THREE.Vector3();
const farDancer = live().filter((i) => !nearSet.has(i) && crowd.state[i] === GUEST_STATE.DANCING)[0];
const impostorIndex = (slot) => { let k = 0; for (let i = 0; i < slot; i += 1) if (crowd.state[i] !== GUEST_STATE.GONE && !guests.bodies.has(i)) k += 1; return k; };
guests.update(1 / 60, 0.85, camera, 0); guests.parts.torso.getMatrixAt(impostorIndex(farDancer), m); const low = p.setFromMatrixPosition(m).y;
guests.update(1 / 60, 0.85, camera, 1); guests.parts.torso.getMatrixAt(impostorIndex(farDancer), m); const high = p.setFromMatrixPosition(m).y;
ok('a far dancer rises on the beat', high - low > 0.08, (high - low).toFixed(3));
const farSitter = live().filter((i) => !nearSet.has(i) && crowd.state[i] === GUEST_STATE.CHILL)[0];
guests.parts.torso.getMatrixAt(impostorIndex(farSitter), m); const sitY = p.setFromMatrixPosition(m).y;
ok('a far sitter sits lower than a stander', sitY < low - 0.3, (low - sitY).toFixed(2));

// Hysteresis: a nudge keeps the set; a long move swaps it.
camera.position.x += 2;
for (let f = 0; f < Math.ceil(REPICK * 60) + 2; f += 1) guests.update(1 / 60, 0.85, camera, 0);
const after = new Set(guests.bodies.records.keys());
ok('a nudge of the camera keeps the near set', [...nearSet].every((i) => after.has(i)), `${[...nearSet].filter((i) => !after.has(i)).length} swapped`);
camera.position.set(42, 52, 27);
for (let f = 0; f < Math.ceil(REPICK * 60) * 3 + 20; f += 1) guests.update(1 / 60, 0.85, camera, 0);
const moved = new Set(guests.bodies.records.keys());
const farExpected = nearestBy(camera.position, NEAR_BODIES - Math.ceil(HYSTERESIS));
ok('a long move brings the far corner in', farExpected.filter((i) => moved.has(i)).length >= farExpected.length * 0.8 && guests.bodies.count <= NEAR_BODIES, `${guests.bodies.count}`);
ok('bodies that left the set are kept aside for a while', guests.bodies.spare.size > 0);

// A gone guest frees its body.
const someNear = [...guests.bodies.records.keys()][0];
const before = guests.bodies.count, group = guests.bodies.records.get(someNear).body.group;
crowd.state[someNear] = GUEST_STATE.GONE;
guests.update(1 / 60, 0.85, camera, 0);
ok('a gone guest frees their body', guests.bodies.count === before - 1 && !group.parent);

// An empty night costs nothing; a broken crowd throws nothing.
crowd.present = 0; guests.update(1 / 60, 0.85, camera, 0);
ok('with nobody here every part hides', guests.drawn === 0 && guests.parts.all.every((mesh) => !mesh.visible && mesh.count === 0));
crowd.present = N; guests.update(1 / 60, 0.85, camera, 0);
ok('and comes back when they do', guests.drawn === live().length);
const broken = installGuests({ scene, world: null, society: null, crowd: () => ({ present: 5 }) });
let threw = false; try { broken.update(1 / 60, 0.85, camera, 0); } catch { threw = true; }
ok('a crowd without arrays draws nothing and does not throw', !threw && broken.drawn === 0);
broken.dispose();

let disposed = 0;
for (const g of guests.parts.geometries) g.dispose = () => { disposed += 1; };
guests.dispose();
ok('dispose frees the geometry, the bodies and leaves the scene', disposed === guests.parts.geometries.length && scene.children.length === baseline && guests.bodies.count === 0);
// A guest at an impossible height is never drawn, whatever the wire says.
{
  const sunk = {
    present: 4, x: new Float32Array([0, 1, 2, 3]), y: new Float32Array([60, -1, 2, 60]), z: new Float32Array([0, 1, 2, 3]),
    facing: new Float32Array(4), state: new Uint8Array([2, 2, 2, 2]), group: new Uint8Array(4),
    list: () => [], persona: (i) => guestPersona(i),
  };
  const society = { settlement: { hearth: { x: 0, y: 60, z: 0 } } };
  const g2 = installGuests({ scene, world: null, society, crowd: () => sunk });
  g2.update(1 / 60, 0.85, camera, 0.5);
  ok('guests under the map and below the sea are left undrawn', g2.drawn === 2 && g2.skipped === 2, `drawn ${g2.drawn} skipped ${g2.skipped}`);
  sunk.y[1] = 60; sunk.y[2] = 61;
  g2.update(1 / 60, 0.85, camera, 0.5);
  ok('and drawn again once their height is sane', g2.drawn === 4 && g2.skipped === 0, `drawn ${g2.drawn}`);
  g2.dispose();
}

const parts = makeGuestParts(3);
ok('parts are hidden and empty when made', parts.all.every((mesh) => mesh.count === 0 && !mesh.visible) && parts.legs.instanceMatrix.count === 6);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
