/** Headless checks for body level-of-detail: cheap and readable at a distance. */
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

const { PERSONAS } = await import('./src/agents/personas.js');
const { Body, LOD_DETAIL_DISTANCE, LOD_STILL_DISTANCE, SLEEP_DROP, TAG_FAR } = await import('./src/agents/body.js');
const { TagBudget, MAX_TAGS } = await import('./src/render/tags.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

const SMALL = ['hair', 'hat', 'tool', 'pack', 'satchel', 'quiver', 'belt', 'pauldronL', 'pauldronR', 'coat'];
const persona = PERSONAS.find((p) => p.id === 'vashti') || PERSONAS[0];
const agent = {
  position: new THREE.Vector3(0, 0, 0), facing: 0.3, state: 'idle', plan: null, possessed: false, carrying: null,
  mood: 'content', traits: { ...persona.traits },
  needs: { energy: 0.9, warmth: 0.9, safety: 0.9, belonging: 0.9, nourishment: 0.9, hydration: 0.9, purpose: 0.9 },
};
const body = new Body(persona);
const eye = new THREE.Vector3();
const present = SMALL.filter((k) => body.parts[k]);
const visibleSmall = () => present.filter((k) => body.parts[k].visible).length;
const snapshotLimbs = () => [body.pivots.legL.rotation.x, body.pivots.legR.rotation.x, body.pivots.armL.rotation.x, body.pivots.armR.rotation.x, body.pivots.armL.rotation.z, body.pivots.armR.rotation.z];

ok('thresholds are 40 and 70 cells', LOD_DETAIL_DISTANCE === 40 && LOD_STILL_DISTANCE === 70);
ok('this body has small parts to hide', present.length >= 3, present.join(','));

// near: everything shows
eye.set(0, 1, 10); body.update(agent, 0.016, eye);
ok('all small parts shown at 10 cells', body.lod === 0 && visibleSmall() === present.length, `${visibleSmall()}/${present.length}`);

// mid: small parts hidden
eye.set(0, 1, 50); body.update(agent, 0.016, eye);
ok('small parts hidden at 50 cells', body.lod === 1 && visibleSmall() === 0, `${visibleSmall()}/${present.length}`);
ok('torso, head and limbs still shown at 50', body.parts.torso.visible && body.parts.head.visible && body.parts.legL.visible && body.parts.armR.visible);

// face swap suppressed at 50
const faceBefore = body.faceMaterial.map;
agent.mood = 'tired'; agent.needs.energy = 0.05;
body.update(agent, 0.016, eye);
ok('face swap suppressed at 50 cells', body.expression === 'content' && body.faceMaterial.map === faceBefore, body.expression);

// gesture picking suppressed at 50
body.gesture = null; body.gestureTimer = -1;
for (let i = 0; i < 60; i += 1) body.update(agent, 0.1, eye);
ok('no gesture picked at 50 cells', body.gesture === null);

// back near: parts return and the face catches up
eye.set(0, 1, 10); body.update(agent, 0.016, eye);
ok('small parts re-shown at 10 cells', body.lod === 0 && visibleSmall() === present.length);
ok('face catches up once near', body.expression === 'tired' && body.faceMaterial.map !== faceBefore, body.expression);

// far: walking, but limbs do not move
agent.state = 'travelling';
eye.set(0, 1, 80); body.update(agent, 0.016, eye);
const limbsA = snapshotLimbs(); const phaseA = body.phase;
for (let i = 0; i < 30; i += 1) body.update(agent, 0.05, eye);
const limbsB = snapshotLimbs();
ok('no limb rotation change at 80 cells while walking', body.lod === 2 && limbsA.every((v, i) => v === limbsB[i]) && body.phase === phaseA);
agent.position.set(3, 0, 4); agent.facing = 1.2; body.update(agent, 0.016, eye);
ok('position and facing still track at 80 cells', body.group.position.x === 3 && body.group.position.z === 4 && body.group.rotation.y === 1.2);
ok('selection ring untouched by LOD', body.ring.visible === false && (body.setSelected(true), body.ring.visible === true));
ok('tag hidden past 48 cells', body.tag.visible === false);

// walking near: limbs swing again
eye.set(3, 1, 12); body.update(agent, 0.016, eye);
const limbsC = snapshotLimbs();
for (let i = 0; i < 5; i += 1) body.update(agent, 0.05, eye);
ok('limbs swing again when near', snapshotLimbs().some((v, i) => v !== limbsC[i]));

// no lookAt: full detail, no throw
agent.state = 'idle'; body.update(agent, 0.016);
ok('no lookAt means full detail', body.lod === 0 && visibleSmall() === present.length);


// --- a sleeper lies still, whatever the frame rate ------------------------------
{
  const sleeper = new Body(PERSONAS[1]);
  const agent = { id: PERSONAS[1].id, position: new THREE.Vector3(0, 53, 0), facing: 0, state: 'acting', verb: 'resting',
    plan: { working: false, sleep: true }, possessed: false, carrying: null, needs: { energy: 0.2 }, affect: {}, traits: PERSONAS[1].traits };
  const eye = new THREE.Vector3(0, 55, 6);
  let lowest = Infinity, highest = -Infinity, jump = 0, prev = null;
  // A high, jittery frame rate: the old pose sank further the faster it ran.
  for (let i = 0; i < 600; i += 1) {
    const dt = i % 3 === 0 ? 1 / 144 : i % 3 === 1 ? 1 / 60 : 1 / 240;
    sleeper.update(agent, dt, eye);
    const y = sleeper.group.position.y;
    if (i > 120) { lowest = Math.min(lowest, y); highest = Math.max(highest, y); if (prev !== null) jump = Math.max(jump, Math.abs(y - prev)); }
    prev = y;
  }
  ok('a sleeper settles just below their spot, not under the map', lowest > agent.position.y - SLEEP_DROP - 0.05 && highest < agent.position.y, `y ${lowest.toFixed(3)}..${highest.toFixed(3)} vs spot ${agent.position.y}`);
  ok('and never jumps between frames', jump < 0.02, `worst jump ${jump.toFixed(4)}`);
  agent.plan = { working: true, sleep: false };
  for (let i = 0; i < 200; i += 1) sleeper.update(agent, 1 / 60, eye);
  ok('and stands back up on waking', Math.abs(sleeper.group.position.y - agent.position.y) < 0.02, sleeper.group.position.y.toFixed(3));
  sleeper.dispose();
}

// --- names are budgeted, never a wall of text -----------------------------------
{
  const cam2 = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 500);
  cam2.position.set(0, 54, 12); cam2.lookAt(0, 53, 0); cam2.updateMatrixWorld(true);
  const budget = new TagBudget();
  const crowd = PERSONAS.slice(0, 16).map((p, i) => ({ body: { tagWanted: false, id: p.id }, at: { x: (i % 4) * 0.35, y: 55, z: -(Math.floor(i / 4)) * 0.35 } }));
  budget.begin(cam2);
  for (const c of crowd) budget.offer(c.body, c.at, c.body.id === PERSONAS[3].id ? 100 : 1);
  const shown = budget.commit();
  ok('a huddle of sixteen gets a handful of names, not sixteen', shown > 0 && shown <= MAX_TAGS && shown < 8, `${shown} shown`);
  ok('the camera subject is always one of them', crowd.find((c) => c.body.id === PERSONAS[3].id).body.tagWanted === true);
  ok('the rest are silent that frame', crowd.filter((c) => c.body.tagWanted).length === shown);
  budget.begin(cam2);
  ok('a new frame clears the old grants', crowd.every((c) => !c.body.tagWanted));
  const spread = PERSONAS.slice(0, 6).map((p, i) => ({ body: { tagWanted: false, id: p.id }, at: { x: (i - 3) * 6, y: 55, z: 0 } }));
  for (const c of spread) budget.offer(c.body, c.at, 1);
  ok('people standing apart all get their names', budget.commit() >= 4, `${budget.shown} of 6`);
  budget.begin(cam2);
  const far = { tagWanted: false };
  budget.offer(far, { x: 0, y: 55, z: -200 }, 50);
  budget.commit();
  ok('somebody far across the valley is not offered at all', far.tagWanted === false);
  ok('a name is not drawn past its reach', TAG_FAR <= 34);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
