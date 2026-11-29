/** Headless checks for the rounded people and animals: contract, shapes, budgets, silhouettes, gear, herds. */
import * as THREE from 'three';
import { readFileSync } from 'node:fs';

// Minimal DOM so bodySkin's canvas faces can load under Node.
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
const { buildBody, disposeSharedGeometry } = await import('./src/agents/bodyBuilder.js');
const { SHAPES, countTriangles, TORSO_HEIGHT, LIMB_HEIGHT } = await import('./src/agents/bodyShapes.js');
const { Body, disposeShared } = await import('./src/agents/body.js');
const { applyGear, buildTool } = await import('./src/agents/gearBody.js');
const { makeGear, equip, GEAR_KINDS } = await import('./src/agents/gear.js');
const { buildParts, writeInstances, clearInstance, LEGS, UNIT } = await import('./src/fauna/herdMesh.js');
const { HERD_SHAPES, headShapeFor } = await import('./src/fauna/herdShapes.js');
const { SPECIES, SPECIES_IDS } = await import('./src/fauna/species.js');
const { STATE } = await import('./src/fauna/steer.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

const BUDGET = 1200;
const shared = new Set(Object.values(SHAPES));
const meshes = (root) => { const out = []; root.traverse((o) => { if (o.isMesh) out.push(o); }); return out; };
const names = (root) => { const s = new Set(); root.traverse((o) => { if (o.name && !o.name.endsWith('-pivot')) s.add(o.name); }); return s; };
const isBox = (g) => g.constructor === THREE.BoxGeometry;
const tris = (g) => (g.index ? g.index.count / 3 : g.attributes.position.count / 3);

// --- the contract, for all eighteen ------------------------------------------------
const built = PERSONAS.map((p) => ({ persona: p, body: buildBody(p) }));
ok('eighteen bodies build', built.length === 18);
ok('buildBody keeps its contract', built.every(({ body: b }) => b.group && b.group.isGroup && b.parts && b.pivots && Array.isArray(b.materials)
  && b.faceMaterial && b.faceMaterial.isMaterial && typeof b.height === 'number' && typeof b.headY === 'number' && typeof b.stoop === 'number'));
ok('the four limb pivots, torso, head, carry and tool are always there', built.every(({ body: b }) => ['legL', 'legR', 'armL', 'armR'].every((k) => b.pivots[k] && b.pivots[k].isGroup)
  && ['torso', 'head', 'carry', 'tool', 'hair', 'handL', 'handR', 'footL', 'footR'].every((k) => b.parts[k])));
ok('materials keep base, accent, trim, dark in slots 0..3 and the face at 6', built.every(({ body: b }) => b.materials.length >= 7 && b.materials[6] === b.faceMaterial && b.materials.every((m) => m.isMeshLambertMaterial)));
ok('heights are person-sized', built.every(({ body: b }) => b.height > 1.2 && b.height < 2 && b.headY < b.height), `${Math.min(...built.map((x) => x.body.height)).toFixed(2)}..${Math.max(...built.map((x) => x.body.height)).toFixed(2)}`);

// --- every part is a rounded shape with smooth normals ---------------------------------
const allMeshes = built.flatMap(({ body: b }) => meshes(b.group));
ok('no part is a plain box', allMeshes.every((m) => !isBox(m.geometry)), `${allMeshes.length} meshes checked`);
ok('every part uses a shared shape', allMeshes.every((m) => shared.has(m.geometry)));
ok('every part has vertex normals', allMeshes.every((m) => m.geometry.attributes.normal && m.geometry.attributes.normal.count === m.geometry.attributes.position.count));
ok('every part casts a shadow', allMeshes.every((m) => m.castShadow === true));
ok('the shapes are the expected kinds', ['roundedBox', 'torsoCapsule', 'limbCapsule', 'sphere', 'dome', 'rod', 'ring', 'shell'].every((n) => [...shared].some((g) => g.name === n)));
ok('the head is a rounded box with six material groups, the face on the front', built.every(({ body: b }) => b.parts.head.geometry === SHAPES.head && b.parts.head.geometry.groups.length === 6
  && Array.isArray(b.parts.head.material) && b.parts.head.material[4] === b.faceMaterial && b.parts.head.material[0] !== b.faceMaterial));
ok('torso and limbs are capsules', built.every(({ body: b }) => b.parts.torso.geometry === SHAPES.torso && ['legL', 'legR', 'armL', 'armR'].every((k) => b.parts[k].geometry === SHAPES.limb)));
ok('hands and feet are spheres', built.every(({ body: b }) => ['handL', 'handR'].every((k) => b.parts[k].geometry === SHAPES.sphere) && ['footL', 'footR'].every((k) => b.parts[k].geometry === SHAPES.knob)));
ok('hair and hat ride on the head', built.every(({ body: b }) => b.parts.hair.parent === b.parts.head && (!b.parts.hat || b.parts.hat.parent === b.parts.head)));
ok('the tool hangs from the right elbow', built.every(({ body: b }) => b.parts.tool.parent === b.pivots.elbowR && b.pivots.elbowR.parent === b.pivots.armR));
ok('feet touch the ground', built.every(({ body: b }) => Math.abs(b.pivots.legL.position.y + b.parts.footL.position.y - b.parts.footL.scale.y / 2) < 1e-6));
ok('torso capsule maps its garment to the front', (() => { const uv = SHAPES.torso.attributes.uv; let min = Infinity, max = -Infinity; for (let i = 0; i < uv.count; i += 1) { min = Math.min(min, uv.getX(i)); max = Math.max(max, uv.getX(i)); } return Math.abs(min - 0.5) < 1e-6 && Math.abs(max - 2.5) < 1e-6 && b0().materials[5].map.wrapS === THREE.RepeatWrapping; })());
function b0() { return built[0].body; }

// --- budget ---------------------------------------------------------------------------------
// What the GPU draws: visible meshes only, invisible subtrees skipped, as three's renderer does.
const drawn = (root) => { let n = 0; const walk = (o) => { if (!o.visible) return; if (o.isMesh) n += tris(o.geometry); for (const c of o.children) walk(c); }; walk(root); return n; };
const counts = built.map(({ persona, body }) => ({ id: persona.id, role: persona.role, n: drawn(body.group), all: countTriangles(body.group) }));
const heaviest = counts.reduce((a, b) => (b.n > a.n ? b : a));
ok(`every bare body draws within ${BUDGET} triangles at LOD 0`, counts.every((c) => c.n <= BUDGET), `heaviest ${heaviest.id} (${heaviest.role}) ${heaviest.n}; lightest ${Math.min(...counts.map((c) => c.n))}`);
ok('counting hidden parts too, no body is bloated', counts.every((c) => c.all <= BUDGET), `${Math.max(...counts.map((c) => c.all))} at most`);
ok('a body is not trivially small either', counts.every((c) => c.n >= 600), `${Math.min(...counts.map((c) => c.n))} at least`);
ok('fourteen shared shapes or fewer', shared.size <= 14, `${shared.size}`);
ok('the shared shapes are each modest', [...shared].every((g) => tris(g) <= 300), [...shared].map((g) => `${g.name}:${tris(g)}`).join(' '));
ok('unit heights are what the builder assumes', TORSO_HEIGHT === 2 && LIMB_HEIGHT === 4 && (() => { SHAPES.torso.computeBoundingBox(); SHAPES.limb.computeBoundingBox(); return Math.abs(SHAPES.torso.boundingBox.max.y - 1) < 1e-6 && Math.abs(SHAPES.limb.boundingBox.max.y - 2) < 1e-6; })());

// --- silhouettes ------------------------------------------------------------------------------
const sigs = new Map(built.map(({ persona, body }) => [persona.id, [...names(body.group)].sort().join(',')]));
ok('18 distinct silhouettes as society-verify measures them', new Set(sigs.values()).size === 18, `${new Set(sigs.values()).size} distinct`);
ok('every body is richer than nine named parts', built.every(({ body }) => names(body.group).size >= 9), `${Math.min(...built.map(({ body }) => names(body.group).size))} at least`);
const by = (id) => built.find((x) => x.persona.id === id).body;
ok('the warden wears a helm and carries a spear', names(by('vashti').group).has('helm') && names(by('vashti').group).has('tool-spear') && by('vashti').parts.tool.children.some((c) => c.geometry === SHAPES.cone));
ok('the archivist is hooded and coated', names(by('marrow').group).has('hood') && names(by('marrow').group).has('coat'));
ok('the cook holds a ladle', names(by('peony').group).has('tool-ladle'));
ok('grit broadens the body', by('vashti').parts.torso.scale.x > by('odo').parts.torso.scale.x, `${by('vashti').parts.torso.scale.x.toFixed(2)} vs ${by('odo').parts.torso.scale.x.toFixed(2)}`);
ok('curiosity enlarges the head', by('ferris').parts.head.scale.y > by('brock').parts.head.scale.y);
ok('same-role pairs still differ by hair', sigs.get('vashti') !== sigs.get('grit') && sigs.get('bellamy') !== sigs.get('ysolde') && sigs.get('nim') !== sigs.get('rusk') && sigs.get('cassius') !== sigs.get('wren'));
ok('the elder stoops, the rest stand straight', by('hark').stoop > 0 && by('vashti').stoop === 0);

// --- gear still attaches ------------------------------------------------------------------------
{
  const body = by('bellamy');
  const agent = { gear: makeGear(), plan: null };
  applyGear(body, agent);
  ok('nothing equipped keeps the role tool', body.parts.tool.name === 'tool-hammer');
  equip(agent, 'axe'); equip(agent, 'cloak'); equip(agent, 'boots');
  const changed = applyGear(body, agent);
  const n = names(body.group);
  ok('applyGear attaches an axe to the elbow', changed && body.parts.tool.name === 'tool-axe' && n.has('tool-axe') && body.parts.tool.parent === body.pivots.elbowR && body.parts.tool.visible);
  ok('the held axe is rounded too', meshes(body.parts.tool).every((m) => !isBox(m.geometry) && shared.has(m.geometry) && m.castShadow));
  ok('the cloak is a shell down the back, the boots caps on the legs', body.parts.cloak && body.parts.cloak.geometry === SHAPES.shell && body.parts.cloak.parent === body.group
    && body.parts.bootL && body.parts.bootL.parent === body.pivots.legL && body.parts.bootR.parent === body.pivots.legR && body.parts.bootL.geometry === SHAPES.knob);
  body.parts.carry.visible = true;
  ok('a full kit, carrying, still draws within budget', drawn(body.group) <= BUDGET, `${drawn(body.group)} drawn, ${countTriangles(body.group)} with the hidden hammer`);
  body.parts.carry.visible = false;
  // The heaviest silhouette with the heaviest held piece, cloaked, booted and carrying.
  const worstBody = by('vashti');
  const heavyKit = { gear: makeGear(), plan: null };
  const heavyKind = GEAR_KINDS.filter((k) => k !== 'cloak' && k !== 'boots').map((k) => ({ k, n: countTriangles(buildTool(k, body.materials[1], body.materials[2], body.materials[3])) })).reduce((a, b) => (b.n > a.n ? b : a));
  equip(heavyKit, heavyKind.k); equip(heavyKit, 'cloak'); equip(heavyKit, 'boots');
  applyGear(worstBody, heavyKit);
  worstBody.parts.carry.visible = true;
  ok('the warden with the heaviest tool, cloak, boots and a load draws within budget', drawn(worstBody.group) <= BUDGET - 42, `${drawn(worstBody.group)} + 42 for tag and ring; heaviest tool ${heavyKind.k} at ${heavyKind.n}`);
  worstBody.parts.carry.visible = false;
  heavyKit.gear = makeGear();
  applyGear(worstBody, heavyKit);
  ok('every gear kind builds from shared rounded shapes', GEAR_KINDS.filter((k) => k !== 'cloak' && k !== 'boots').every((k) => { const t = buildTool(k, body.materials[1], body.materials[2], body.materials[3]); return t.name === `tool-${k}` && meshes(t).length > 0 && meshes(t).every((m) => shared.has(m.geometry) && m.castShadow); }));
  ok('a torch head still glows', buildTool('torch', body.materials[1], body.materials[2], body.materials[3]).children.some((c) => c.name === 'flame' && c.material.emissiveIntensity > 0));
  agent.gear = makeGear();
  applyGear(body, agent);
  ok('taking it all off restores the hammer and drops the garments', body.parts.tool.name === 'tool-hammer' && !body.parts.cloak && !body.parts.bootL);
}

// --- the live Body: LOD hides hands and feet, hair follows the head, dispose releases --------------
{
  const persona = PERSONAS.find((p) => p.id === 'vashti');
  const body = new Body(persona);
  const agent = {
    position: new THREE.Vector3(), facing: 0, state: 'idle', plan: null, possessed: false, carrying: null, mood: 'content',
    traits: { ...persona.traits }, needs: { energy: 0.9, warmth: 0.9, safety: 0.9, belonging: 0.2, nourishment: 0.9, hydration: 0.9, purpose: 0.9 },
  };
  const eye = new THREE.Vector3(0, 1, 10);
  body.update(agent, 0.016, eye);
  ok('near: hands, feet, hair and hat show', body.lod === 0 && body.parts.handL.visible && body.parts.footR.visible && body.parts.hair.visible && body.parts.hat.visible);
  ok('hair turns with a lowered head for free', body.parts.head.rotation.x > 0 && body.parts.hair.parent === body.parts.head && body.parts.hair.position.y === 0);
  eye.set(0, 1, 50); body.update(agent, 0.016, eye);
  ok('mid: hands and feet hide with the small parts, limbs stay', body.lod === 1 && !body.parts.handL.visible && !body.parts.footL.visible && body.parts.shinL.visible && body.parts.forearmR.visible && body.parts.legL.visible);
  eye.set(0, 1, 10); body.update(agent, 0.016, eye);
  ok('near again: they return', body.parts.handL.visible && body.parts.footL.visible);
  body.setSelected(true);
  ok('the whole live body, tag and ring included, draws within budget', drawn(body.group) <= BUDGET, `${drawn(body.group)} drawn, ${countTriangles(body.group)} counting hidden`);
  let threw = false;
  try { body.dispose(); } catch (e) { threw = true; }
  ok('a body disposes cleanly and leaves the scene', !threw && body.group.parent === null);
}

// --- shared geometry is released once, on teardown ---------------------------------------------------
{
  let released = 0;
  for (const g of shared) g.addEventListener('dispose', () => { released += 1; });
  disposeSharedGeometry();
  ok('disposeSharedGeometry releases every shared shape', released === shared.size, `${released}/${shared.size}`);
  released = 0;
  let threw = false;
  try { disposeShared(); } catch (e) { threw = true; }
  ok('disposeShared tears down skins, shapes and gear without throwing', !threw && released === shared.size);
}

// --- animals ----------------------------------------------------------------------------------------------
{
  const scene = new THREE.Scene();
  const herdShapes = new Set(Object.values(HERD_SHAPES));
  const capacity = 7;
  const parts = SPECIES_IDS.map((id) => ({ id, parts: buildParts(SPECIES[id], capacity, scene) }));
  ok('every species builds three InstancedMesh parts', parts.every(({ parts: p }) => p.body.isInstancedMesh && p.head.isInstancedMesh && p.legs.isInstancedMesh && p.materials.length === 2));
  ok('parts carry the capacity', parts.every(({ parts: p }) => p.body.instanceMatrix.count === capacity && p.head.instanceMatrix.count === capacity && p.legs.instanceMatrix.count === capacity * LEGS && p.body.count === 0));
  ok('animal parts are rounded shared shapes with normals', parts.every(({ parts: p }) => [p.body, p.head, p.legs].every((m) => !isBox(m.geometry) && herdShapes.has(m.geometry) && m.geometry.attributes.normal && m.castShadow)));
  // A six-sided capsule's flat faces the X axis, so its X extent is cos(30 deg) / 2.
  ok('bodies are capsules along the length, legs capsules standing', (() => { HERD_SHAPES.body.computeBoundingBox(); HERD_SHAPES.leg.computeBoundingBox(); const b = HERD_SHAPES.body.boundingBox, l = HERD_SHAPES.leg.boundingBox; return Math.abs(b.max.z - 0.5) < 1e-6 && Math.abs(b.max.x - 0.5) < 1e-6 && Math.abs(l.max.y - 0.5) < 1e-6 && Math.abs(l.max.x - 0.433) < 1e-3 && Math.abs(l.max.z - 0.5) < 1e-6; })());
  ok('chickens and cats have ball heads, the hoofed and the hunters a muzzle', headShapeFor('chicken') === HERD_SHAPES.ball && headShapeFor('cat') === HERD_SHAPES.ball && headShapeFor('cow') === HERD_SHAPES.muzzle && headShapeFor('wolf') === HERD_SHAPES.muzzle);
  ok('the parts are in the scene, named by species', parts.every(({ id, parts: p }) => p.body.parent === scene && p.body.name === `fauna-${id}`));
  ok('UNIT is still exported as the body shape', UNIT === HERD_SHAPES.body && LEGS === 4);
  const perAnimal = tris(HERD_SHAPES.body) + tris(HERD_SHAPES.muzzle) + LEGS * tris(HERD_SHAPES.leg);
  ok('an animal costs under 600 triangles', perAnimal < 600, `${perAnimal}`);

  // Pose a fake herd through writeInstances and clear a slot.
  const sheep = parts.find((x) => x.id === 'sheep').parts;
  const n = 3;
  const herd = { species: SPECIES.sheep, count: n, ...sheep,
    x: Float32Array.from([1, 2, 3]), y: Float32Array.from([50, 50, 50]), z: Float32Array.from([4, 5, 6]),
    heading: Float32Array.from([0, 1, 2]), speed: Float32Array.from([0, 0.5, 0]), state: Uint8Array.from([STATE.WANDER, STATE.WANDER, STATE.SLEEP]),
    age: Float32Array.from([900, 900, 100]), gait: Float32Array.from([0, 1, 0]) };
  writeInstances(herd);
  const m = new THREE.Matrix4();
  sheep.body.getMatrixAt(1, m);
  const p = new THREE.Vector3().setFromMatrixPosition(m);
  ok('writeInstances poses the live animals and flags the upload', sheep.body.count === n && sheep.head.count === n && sheep.legs.count === n * LEGS && Math.abs(p.x - 2) < 1e-6 && Math.abs(p.z - 5) < 1e-6 && p.y > 50 && sheep.body.instanceMatrix.version > 0 && sheep.legs.instanceMatrix.version > 0);
  sheep.legs.getMatrixAt(2 * LEGS, m);
  const s = new THREE.Vector3().setFromMatrixScale(m);
  ok('a lamb is drawn smaller', s.y < SPECIES.sheep.leg[1]);
  ok('all instance matrices are finite', [sheep.body, sheep.head, sheep.legs].every((mesh) => Array.from(mesh.instanceMatrix.array.subarray(0, mesh.count * 16)).every(Number.isFinite)));
  clearInstance(herd, 1);
  sheep.body.getMatrixAt(1, m);
  ok('clearInstance blanks a slot', new THREE.Vector3().setFromMatrixScale(m).length() === 0);
  let threw = false;
  try { for (const { parts: p } of parts) { for (const mesh of [p.body, p.head, p.legs]) { scene.remove(mesh); mesh.dispose(); } for (const mat of p.materials) mat.dispose(); } } catch (e) { threw = true; }
  ok('herd parts dispose cleanly', !threw);
}

// --- housekeeping: file limits, no console.log, module docs ---------------------------------------------------
{
  const files = ['src/agents/bodyShapes.js', 'src/agents/bodyBuilder.js', 'src/agents/bodySkin.js', 'src/agents/gearBody.js', 'src/agents/body.js', 'src/fauna/herdShapes.js', 'src/fauna/herdMesh.js'];
  const src = files.map((f) => ({ f, text: readFileSync(new URL(`./${f}`, import.meta.url), 'utf8') }));
  ok('every owned file is 300 lines or fewer', src.every(({ text }) => text.split('\n').length <= 301), src.map(({ f, text }) => `${f.split('/').pop()}:${text.trimEnd().split('\n').length}`).join(' '));
  ok('no console.log in shipped code', src.every(({ text }) => !/console\.log/.test(text)));
  ok('every module carries a @file and @module header', src.every(({ text }) => /@file/.test(text) && /@module/.test(text)));
  ok('nothing under src reads env or process', src.every(({ text }) => !/process\.env|import\.meta\.env/.test(text)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
