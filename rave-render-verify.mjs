/**
 * @file Headless checks for the rave renderer: nothing by day, the rig and
 * the furniture by night within budget, dancers dressed and armed, fire
 * trails and smoke, a clean fade-out and a clean dispose. Run with
 * `node rave-render-verify.mjs`; exits non-zero on any failure.
 */
import * as THREE from 'three';

// A DOM small enough for canvas faces, LED walls and puff textures.
let fills = 0, texts = 0;
const fakeNode = () => ({
  width: 0, height: 0,
  getContext: () => ({
    fillRect() { fills += 1; }, fillText() { texts += 1; }, drawImage() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    set fillStyle(v) {}, set font(v) {}, set textAlign(v) {}, set textBaseline(v) {}, set strokeStyle(v) {},
  }),
});
globalThis.document = { createElement: fakeNode };

const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { surfaceHeight } = await import('./src/world/generator.js');
const { VERBS, STAGES, RAVE_START, RAVE_END, raveOn, raveLive } = await import('./src/agents/rave.js');
const { installRave } = await import('./src/render/rave.js');
const { LASERS, SKY_BEAMS, POINT_LIGHTS, STROBE_MAX, FLASHES_PER_SECOND, FLOODS, DOTS, AFTER_DIM, AFTER_WORDS, BRAND_WORDS } = await import('./src/render/raveLights.js');
const { MAT: MATS } = await import('./src/core/constants.js');
const MAT_STONE = MATS.CHALKRIB !== undefined ? MATS.CHALKRIB : 3;
const { POOL, BOTTLES } = await import('./src/render/raveProps.js');
const { applyDance, setBeat, SURF_LIFT } = await import('./src/agents/bodyDance.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };
const countType = (root, Type) => { let n = 0; root.traverse((o) => { if (o instanceof Type) n += 1; }); return n; };

// --- a valley at night ------------------------------------------------------
const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const GROUND = surfaceHeight(1337, 0, 0) + 1;
const society = new Society(world, scene, { x: 0, y: GROUND, z: 0 });
const hearth = society.settlement.hearth;
const [a, b, c, d, e, f] = society.agents;
for (const p of society.agents) { p.plan = { working: false, sleep: false }; p.state = 'acting'; p.verb = 'loafing'; }
const baseline = scene.children.length;
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 500);
camera.position.set(hearth.x, hearth.y + 8, hearth.z + 20);

ok('the window is the evening', raveOn(0.85) && !raveOn(0.5) && !raveOn(0.99) && RAVE_START < RAVE_END);
const rave = installRave({ scene, world, society });
ok('install adds only the two empty groups', scene.children.length === baseline + 2 && !rave.lights.group.visible && !rave.props.group.visible);

// Day: nothing.
for (let i = 0; i < 30; i += 1) rave.update(1 / 60, 0.5, camera);
ok('by day nothing is placed or shown', !rave.on && rave.stages.length === 0 && !rave.lights.group.visible && countType(scene, THREE.PointLight) === 0);

// Night: the rig comes up.
rave.update(1 / 60, 0.85, camera);
rave.fade.alpha = 1;
for (let i = 0; i < 60; i += 1) rave.update(1 / 60, 0.85, camera);
ok('the evening turns the rave on and places both stages', rave.on && rave.stages.length === STAGES.length && rave.stages[0].main);
ok('unbuilt stages float at their height', rave.stages[0].top.y - rave.stages[0].floor.y >= STAGES[0].height - 1);
ok('the rig is visible', rave.lights.group.visible && rave.props.group.visible);
ok('no more than three point lights', countType(scene, THREE.PointLight) === POINT_LIGHTS && POINT_LIGHTS <= 3, `${countType(scene, THREE.PointLight)}`);
ok('lasers fan from every stage', rave.lights.lasers && rave.lights.lasers.count === STAGES.length * (LASERS + SKY_BEAMS));
ok('floods hang over every floor', rave.lights.floods.length === STAGES.length * FLOODS);
ok('an LED wall per stage, repainted', rave.lights.walls.length === STAGES.length && rave.lights.repaints >= 6 && fills > 0, `${rave.lights.repaints} repaints`);
const spinBefore = rave.lights.ball.rotation.y; rave.update(1 / 60, 0.85, camera);
ok('the disco ball spins and throws dots', rave.lights.ball.rotation.y > spinBefore && rave.lights.dots.length === DOTS);
ok('the strobe never passes its cap', STROBE_MAX <= 0.6 && rave.lights.strobeMat.opacity <= STROBE_MAX && FLASHES_PER_SECOND <= 3);
let flashesSeen = 0;
for (let i = 0; i < 120; i += 1) { rave.update(1 / 60, 0.85, camera); if (rave.lights.strobeMat.opacity > 0) flashesSeen += 1; }
ok('the strobe flashes on the beat but only briefly', flashesSeen > 0 && flashesSeen < 40, `${flashesSeen} bright frames in 2 s`);
ok('decks, speakers and braziers stand on the main stage', rave.props.discs.length === 2 && rave.props.cones.length === 4 && rave.props.braziers.length === 2);
ok('bottles line the bar', rave.props.bottles && rave.props.bottles.count === BOTTLES);
ok('the smoke machines puff', rave.props.puffs > 0);

// The people.
const put = (agent, verb, dx) => { agent.verb = verb; agent.position.set(hearth.x + dx, hearth.y, hearth.z + 9); };
put(a, VERBS.GLOW, -2); put(b, VERBS.FIRE, 0); put(c, VERBS.DJ, 2); put(d, VERBS.DRINK, 3); put(e, VERBS.SMOKE, -3); put(f, VERBS.DANCE, 1);
society.pose(1 / 60, camera.position);
for (let i = 0; i < 30; i += 1) { society.pose(1 / 60, camera.position); rave.update(1 / 60, 0.85, camera); }
const bodyA = society.bodies.get(a.id), bodyB = society.bodies.get(b.id), bodyC = society.bodies.get(c.id), bodyD = society.bodies.get(d.id), bodyF = society.bodies.get(f.id);
const sticksOf = (body) => body.group.getObjectsByProperty ? body.group.getObjectsByProperty('name', 'glowstick').length : (() => { let n = 0; body.group.traverse((o) => { if (o.name === 'glowstick') n += 1; }); return n; })();
ok('a glow dancer holds two sticks', sticksOf(bodyA) === 2, `${sticksOf(bodyA)}`);
ok('a plain dancer holds none', sticksOf(bodyF) === 0);
ok('a drinker holds a cup', bodyD.dance && bodyD.dance.cup && bodyD.dance.cup.parent === bodyD.pivots.elbowR);
ok('dancers wear party colours', bodyF.dance && bodyF.dance.saved && bodyF.materials[0].color.getHex() !== bodyF.dance.saved[0]);
ok('dancers raise their arms', bodyF.pivots.armL.rotation.x < -1.5 && bodyF.pivots.armR.rotation.x < -1.5);
ok('the DJ keeps one arm over the decks', bodyC.pivots.armR.rotation.x < -0.9 && bodyC.pivots.armR.rotation.x > -1.7);
ok('the fire dancer swings both arms', Math.abs(bodyB.pivots.armL.rotation.x - bodyB.pivots.armR.rotation.x) > 3);
ok('the fire dancer trails flames', rave.props.flames > 10, `${rave.props.flames}`);
ok('the pool stays within its size', rave.props.pool.alive <= POOL);
setBeat(1); society.pose(1 / 60, camera.position);
ok('the mixer beat reaches the bodies', bodyF.pivots.armL.rotation.z > 0.6);

// Back to work: props come off, colours return.
a.verb = 'foraging'; d.verb = 'eating'; f.verb = 'loafing';
for (let i = 0; i < 5; i += 1) society.pose(1 / 60, camera.position);
ok('sticks and cups go when the verb changes', sticksOf(bodyA) === 0 && !bodyD.dance.cup);
ok('garments get their colours back', bodyF.materials[0].color.getHex() === bodyF.dance.saved[0] && !bodyF.dance.on);
ok('a stage raised mid-rave re-places the rig', (() => { society.settlement.built.add(STAGES[0].id); rave.update(1 / 60, 0.85, camera); return rave.stages[0].top.y === rave.stages[0].floor.y || rave.stages[0].top.y < rave.stages[0].floor.y + STAGES[0].height; })());

// --- past closing: the afterparty, a beggar, a surfer ---------------------------
for (const p of society.agents) p.verb = 'loafing';
const quiet = raveLive(society, 0.3);
f.verb = VERBS.DANCE;
ok('the party is live in the window or while anyone raves', quiet === false && raveLive(society, 0.3) === true && raveLive(society, 0.85) === true);
f.position.set(hearth.x - 6, hearth.y, hearth.z + 13);
const step = (n, phase) => { for (let i = 0; i < n; i += 1) { society.pose(1 / 60, camera.position); rave.update(1 / 60, phase, camera); } };
step(30, 0.3);
ok('past closing the rig stays up while anyone still dances', rave.on && rave.after && rave.lights.after);
ok('the floods dim past closing', rave.lights.spriteMats[0].opacity <= AFTER_DIM * 0.9 + 1e-6, rave.lights.spriteMats[0].opacity.toFixed(2));
ok('confetti falls as the night runs on', rave.props.confettiBursts >= 1);
texts = 0; step(200, 0.3);
ok('the LED walls read ONE MORE / TILL DAWN', texts > 0 && rave.lights.textPaints > 0, `${texts} text paints`);
const bodyE = society.bodies.get(e.id);
e.verb = VERBS.BEG; e.position.set(hearth.x - 5, hearth.y, hearth.z + 13);
step(10, 0.3);
ok('a beggar reaches for the stage', bodyE.pivots.armL.rotation.x < -1.5 && bodyE.pivots.armL.rotation.x > -2.5 && Number.isFinite(bodyE.group.rotation.y));
const bursts = rave.props.confettiBursts;
b.verb = VERBS.SURF; b.position.set(hearth.x - 6, hearth.y, hearth.z + 12); b.state = 'acting';
step(10, 0.3);
ok('the surfer is known to the rig', rave.surfer === b && rave.props.confettiBursts > bursts);
ok('a surfer lies back, lifted over the crowd', Math.abs(bodyB.group.rotation.x + Math.PI / 2) < 0.05 && bodyB.group.position.y > b.position.y + SURF_LIFT - 0.3, `${bodyB.group.rotation.x.toFixed(2)} ${(bodyB.group.position.y - b.position.y).toFixed(2)}`);
ok('a dancer within reach puts both arms straight up', bodyF.pivots.armL.rotation.x < -2.8 && bodyF.pivots.armR.rotation.x < -2.8);
ok('the floods go white and the strobe hits its cap while they are up', rave.lights.floods[0].material === rave.lights.whiteMat && rave.lights.surfing);
b.verb = 'loafing'; b.state = 'deciding';
step(10, 0.3);
ok('down again the floods return and the crowd dances on', rave.surfer === null && rave.lights.floods[0].material !== rave.lights.whiteMat && bodyF.pivots.armL.rotation.x > -2.9);
for (const p of society.agents) p.verb = 'loafing';
step(3, 0.3);
ok('with the last dancer gone the rig goes down', !rave.on && !rave.after);

// Morning: everything fades and hides; nothing leaks.
rave.update(1 / 60, 0.3, camera);
ok('morning turns it off', !rave.on);
rave.fade.alpha = 0;
for (let i = 0; i < 10; i += 1) rave.update(1 / 60, 0.3, camera);
ok('the rig hides by day', !rave.lights.group.visible && !rave.props.group.visible);
ok('scene child count is back to its baseline plus the two groups', scene.children.length === baseline + 2, `${scene.children.length} vs ${baseline}`);

// Dispose.
let disposed = 0;
const spyGeo = THREE.BufferGeometry.prototype.dispose, spyMat = THREE.Material.prototype.dispose;
THREE.BufferGeometry.prototype.dispose = function () { disposed += 1; return spyGeo.call(this); };
THREE.Material.prototype.dispose = function () { disposed += 1; return spyMat.call(this); };
rave.dispose();
THREE.BufferGeometry.prototype.dispose = spyGeo; THREE.Material.prototype.dispose = spyMat;
ok('dispose frees geometry and materials and leaves the scene', disposed > 10 && scene.children.length === baseline, `${disposed} disposed`);


// --- never under the map ------------------------------------------------------
// The bug this guards: a column that is open water, or one whose chunk the
// viewer has not streamed yet, read through `topOf` alone answers with the
// water surface (or -1). With the hearth up at 53 and the sea at 34 that put
// the second stage eighteen cells down, under the map and under water.
{
  const { SEA_LEVEL, isLiquid } = await import('./src/core/constants.js');
  const { topOf, solidTop } = await import('./src/world/places.js');
  const w2 = new World(1337);
  let wet = null;
  for (let r = 10; r <= 60 && !wet; r += 2) {
    for (let a = 0; a < 16 && !wet; a += 1) {
      const ang = a * Math.PI / 8, x = Math.round(Math.sin(ang) * r), z = Math.round(Math.cos(ang) * r);
      w2.ensureAround(x, z, 0);
      const t = topOf(w2, x, z, GROUND + 14);
      if (t.y >= 0 && isLiquid(t.id)) wet = { x, z, t };
    }
  }
  ok('a water column reads far below the settlement through topOf alone', Boolean(wet) && wet.t.y + 1 < GROUND - 10, wet ? `${wet.t.y + 1} vs hearth ${GROUND}` : 'no water found');
  ok('but solidTop keeps it at the settlement own ground', Boolean(wet) && solidTop(w2, wet.x, wet.z, GROUND + 14, GROUND - 1) + 1 >= GROUND - 2, wet ? `${solidTop(w2, wet.x, wet.z, GROUND + 14, GROUND - 1) + 1}` : '');
  ok('and an unstreamed column answers from the terrain, never -1', solidTop(w2, 400, 400, GROUND + 14, GROUND - 1) >= SEA_LEVEL);

  const wThin = new World(1337);
  wThin.ensureAround(0, 0, 0);
  const sThin = new THREE.Scene();
  const socThin = new Society(wThin, sThin, { x: 0, y: GROUND, z: 0 });
  for (const p of socThin.agents) { p.plan = { working: false, sleep: false }; p.state = 'acting'; p.verb = VERBS.DANCE; }
  const rThin = installRave({ scene: sThin, world: wThin, society: socThin });
  rThin.update(1 / 60, 0.85, camera);
  rThin.fade.alpha = 1;
  const ys = [...rThin.stages.map((st) => st.top.y), ...rThin.stages.map((st) => st.floor.y)];
  ok('with chunks unstreamed every stage still stands above the sea', ys.length > 0 && ys.every((y) => y >= SEA_LEVEL), ys.join(','));
  ok('and within a few cells of the hearth, never under the map', ys.every((y) => Math.abs(y - GROUND) <= 6), `${ys.join(',')} vs hearth ${GROUND}`);
  ok('the rig knows it placed off a guess', rThin.guessed === true);
  for (const st of STAGES) { wThin.ensureAround(st.dx, st.dz, 1); wThin.ensureAround(st.floor.dx, st.floor.dz, 1); }
  for (let i = 0; i < 60 * 3; i += 1) rThin.update(1 / 60, 0.85, camera);
  ok('once the columns arrive it places again off the real ground', rThin.guessed === false && rThin.stages.every((st) => st.floor.y >= SEA_LEVEL));
  rThin.dispose();
}

// --- a stale built flag never floats the rig ----------------------------------
{
  const wFlag = new World(1337);
  wFlag.ensureAround(0, 0, 3);
  const sFlag = new THREE.Scene();
  const socFlag = new Society(wFlag, sFlag, { x: 0, y: GROUND, z: 0 });
  for (const p of socFlag.agents) { p.plan = { working: false, sleep: false }; p.state = 'acting'; p.verb = VERBS.DANCE; }
  for (const st of STAGES) socFlag.settlement.built.add(st.id);
  const rFlag = installRave({ scene: sFlag, world: wFlag, society: socFlag });
  rFlag.update(1 / 60, 0.85, camera);
  rFlag.fade.alpha = 1;
  rFlag.update(1 / 60, 0.85, camera);
  ok('a claimed platform with no cells is not believed', rFlag.stages.length > 0 && rFlag.stages.every((st) => st.raised === false));
  ok('and the rig sits on the ground rather than floating at platform height',
    rFlag.stages.every((st) => Math.abs(st.top.y - st.floor.y) <= 1),
    rFlag.stages.map((st) => `${st.id} top ${st.top.y} floor ${st.floor.y}`).join(' | '));
  rFlag.dispose();
}

// --- a stage on impossible ground is left out ---------------------------------
{
  const wHigh = new World(1337);
  wHigh.ensureAround(0, 0, 3);
  const far = STAGES[1];
  const cx = Math.round(far.dx), cz = Math.round(far.dz);
  const fx = Math.round(far.floor.dx), fz = Math.round(far.floor.dz);
  const raw = wHigh.getBlock.bind(wHigh);
  wHigh.getBlock = (x, y, z) => {
    const ix = Math.floor(x), iz = Math.floor(z);
    if ((ix === cx && iz === cz) || (ix === fx && iz === fz)) return y <= GROUND + 40 ? MAT_STONE : 0;
    return raw(x, y, z);
  };
  const sHigh = new THREE.Scene();
  const socHigh = new Society(wHigh, sHigh, { x: 0, y: GROUND, z: 0 });
  for (const p of socHigh.agents) { p.plan = { working: false, sleep: false }; p.state = 'acting'; p.verb = VERBS.DANCE; }
  const rHigh = installRave({ scene: sHigh, world: wHigh, society: socHigh });
  rHigh.update(1 / 60, 0.85, camera);
  rHigh.fade.alpha = 1;
  rHigh.update(1 / 60, 0.85, camera);
  ok('a stage on impossible ground is skipped, not drawn under the map', rHigh.skipped.includes(far.id) && !rHigh.stages.some((st) => st.id === far.id), `skipped [${rHigh.skipped.join(',')}]`);
  ok('the stages that remain are all sane', rHigh.stages.length > 0 && rHigh.stages.every((st) => Math.abs(st.floor.y - GROUND) <= 6));
  rHigh.dispose();
}

// --- the channel on the walls -------------------------------------------------
{
  ok('the walls carry the channel', BRAND_WORDS.includes('@DANKSTERINTEL') && BRAND_WORDS.includes('BUILT BY DANKS') && BRAND_WORDS.includes('POWERED BY CLUB VATRA'), BRAND_WORDS.join(' / '));
  const said = [];
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({
    fillRect() {}, fillText(word) { said.push(String(word)); }, drawImage() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    set fillStyle(v) {}, set font(v) {}, set textAlign(v) {}, set textBaseline(v) {}, set strokeStyle(v) {},
  }) }) };
  const wB = new World(1337);
  wB.ensureAround(0, 0, 3);
  const sB = new THREE.Scene();
  const socB = new Society(wB, sB, { x: 0, y: GROUND, z: 0 });
  for (const p of socB.agents) { p.plan = { working: false, sleep: false }; p.state = 'acting'; p.verb = VERBS.DANCE; }
  const rB = installRave({ scene: sB, world: wB, society: socB });
  rB.update(1 / 60, 0.85, camera);
  rB.fade.alpha = 1;
  for (let i = 0; i < 60 * 30; i += 1) rB.update(1 / 60, 0.85, camera);
  ok('the brand is up on the walls through the evening', said.some((t) => BRAND_WORDS.includes(t)), `${said.length} painted, e.g. ${[...new Set(said)].slice(0, 4).join(' / ')}`);
  const lights = rB.lights;
  lights.after = true;
  const turns = [];
  for (let n = 0; n < 9; n += 1) turns.push(lights.wordFor(n));
  ok('after closing the crowd is called back, the brand every third turn', turns.some((t) => AFTER_WORDS.includes(t)) && turns.filter((t) => BRAND_WORDS.includes(t)).length === 3, turns.join(' / '));
  lights.after = false;
  ok('through the evening every text turn is the brand', [0, 1, 2, 3].every((n) => BRAND_WORDS.includes(lights.wordFor(n))));
  rB.dispose();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
