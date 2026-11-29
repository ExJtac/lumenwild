/**
 * @file Headless checks for light, shadow and air: quality tiers, the exposure
 * curve, shadow camera bounds and texel snapping, install and dispose with
 * fakes, and the sky palette invariants. No WebGL, no browser, no network.
 * Run with: `node lighting-verify.mjs`
 */
import * as THREE from 'three';
import { readFileSync } from 'node:fs';

const { chooseQuality, readQualityQuery, detectProfile, QUALITY_PRESETS } = await import('./src/render/quality.js');
const lighting = await import('./src/render/lighting.js');
const { installLighting, exposureFor, snapToTexels, SHADOW_EXTENT, LIGHT_DISTANCE, FORWARD_BIAS, NIGHT_EXPOSURE, DAY_EXPOSURE, NOON_BUMP } = lighting;
const { Sky } = await import('./src/render/sky.js');
const { sampleInto, makeSample, KEYS } = await import('./src/render/skyPalette.js');
const { DAY_LENGTH } = await import('./src/core/constants.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

/* ---------------------------------------------------------------- files */
const OWNED = ['src/render/sky.js', 'src/render/skyPalette.js', 'src/render/skyDome.js', 'src/render/lighting.js', 'src/render/quality.js'];
for (const file of OWNED) {
  const text = readFileSync(new URL('./' + file, import.meta.url), 'utf8');
  const lines = text.split('\n').length;
  ok(`${file} is under 300 lines`, lines <= 300, `${lines}`);
  ok(`${file} has no console.log and no env access`, !/console\.log|process\.env|import\.meta\.env/.test(text));
}

/* -------------------------------------------------------------- quality */
const desktop = { dpr: 1, cores: 12, width: 1920, height: 1080, touch: false, search: '' };
const phone = { dpr: 3, cores: 8, width: 390, height: 844, touch: true, search: '' };
const oldPhone = { dpr: 2, cores: 4, width: 360, height: 740, touch: true, search: '' };
const chromebook = { dpr: 1.25, cores: 4, width: 1366, height: 768, touch: false, search: '' };
const tablet = { dpr: 2, cores: 8, width: 1024, height: 1366, touch: true, search: '' };
const dualCore = { dpr: 1, cores: 2, width: 1920, height: 1080, touch: false, search: '' };
const retina5k = { dpr: 2, cores: 10, width: 2560, height: 1440, touch: false, search: '' };
ok('desktop with 12 cores is high', chooseQuality(desktop) === 'high');
ok('8-core phone is medium', chooseQuality(phone) === 'medium');
ok('4-core phone is low', chooseQuality(oldPhone) === 'low');
ok('4-core chromebook is medium', chooseQuality(chromebook) === 'medium');
ok('8-core tablet stays medium', chooseQuality(tablet) === 'medium');
ok('dual-core desktop is low', chooseQuality(dualCore) === 'low');
ok('huge retina screen is capped at medium', chooseQuality(retina5k) === 'medium');
ok('empty profile defaults to medium', chooseQuality({}) === 'medium' && chooseQuality() === 'medium');
ok('?quality=low overrides a desktop', chooseQuality({ ...desktop, search: '?quality=low' }) === 'low');
ok('?quality=HIGH overrides an old phone', chooseQuality({ ...oldPhone, search: '?seed=7&quality=HIGH' }) === 'high');
ok('unknown ?quality is ignored', chooseQuality({ ...oldPhone, search: '?quality=ultra' }) === 'low');
ok('readQualityQuery parses tiers only', readQualityQuery('?quality=medium') === 'medium' && readQualityQuery('?quality=nope') === null && readQualityQuery('') === null && readQualityQuery(undefined) === null);
ok('presets: low has no shadows, maps are 512/1024/2048', !QUALITY_PRESETS.low.shadows && QUALITY_PRESETS.medium.shadows && QUALITY_PRESETS.high.shadows && QUALITY_PRESETS.low.mapSize === 512 && QUALITY_PRESETS.medium.mapSize === 1024 && QUALITY_PRESETS.high.mapSize === 2048);

const bare = detectProfile();
ok('detectProfile works without a window', bare.dpr === 1 && bare.cores === 4 && bare.search === '' && bare.touch === false);
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
define('navigator', { hardwareConcurrency: 8, maxTouchPoints: 5 });
define('screen', { width: 390, height: 844 });
define('window', { devicePixelRatio: 3, location: { search: '?quality=high' }, navigator, screen });
const sensed = detectProfile();
ok('detectProfile reads the browser facts', sensed.dpr === 3 && sensed.cores === 8 && sensed.touch === true && sensed.width === 390 && sensed.height === 844 && sensed.search === '?quality=high');
ok('a sensed phone with ?quality=high gets high', chooseQuality(sensed) === 'high');
delete globalThis.window; delete globalThis.screen;
if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator); else delete globalThis.navigator;

/* ------------------------------------------------------------- exposure */
const STEPS = 400;
const curve = [];
for (let i = 0; i <= STEPS; i += 1) curve.push(exposureFor(i / STEPS));
const lo = Math.min(...curve), hi = Math.max(...curve);
ok('exposure stays within 0.5..1.5', lo >= 0.5 && hi <= 1.5, `${lo.toFixed(3)}..${hi.toFixed(3)}`);
ok('exposure bottoms at midnight and peaks at noon', near(exposureFor(0), NIGHT_EXPOSURE, 1e-6) && near(exposureFor(0.5), DAY_EXPOSURE + NOON_BUMP, 1e-6) && curve.indexOf(hi) === STEPS / 2);
let rising = true, falling = true;
for (let i = 1; i <= STEPS / 2; i += 1) if (curve[i] < curve[i - 1] - 1e-12) rising = false;
for (let i = STEPS / 2 + 1; i <= STEPS; i += 1) if (curve[i] > curve[i - 1] + 1e-12) falling = false;
ok('exposure is monotonic up to noon and down to midnight', rising && falling);
ok('exposure is symmetric around noon', near(exposureFor(0.3), exposureFor(0.7), 1e-9) && near(exposureFor(0.1), exposureFor(0.9), 1e-9));
ok('noon is a touch brighter than mid-morning', exposureFor(0.5) > exposureFor(0.4) + 0.01 && exposureFor(0.4) > exposureFor(0.3));
ok('dusk sits between night and day', exposureFor(0.75) > NIGHT_EXPOSURE && exposureFor(0.75) < DAY_EXPOSURE);
ok('exposure wraps', near(exposureFor(1.25), exposureFor(0.25)) && near(exposureFor(-0.5), exposureFor(0.5)));

/* ------------------------------------------------------------- snapping */
const dir = new THREE.Vector3(0.3, 0.8, 0.2).normalize();
const texel = SHADOW_EXTENT / 1024;
const a = new THREE.Vector3(12.34, 40.1, -7.77);
const sa = snapToTexels(a, dir, texel, new THREE.Vector3());
const planeU = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
const planeV = dir.clone().cross(planeU).normalize();
const p1 = sa.clone().addScaledVector(planeU, texel * 0.2).addScaledVector(planeV, texel * 0.1);
const p2 = sa.clone().addScaledVector(planeU, texel * -0.3).addScaledVector(planeV, texel * 0.25);
const s1 = snapToTexels(p1, dir, texel, new THREE.Vector3());
const s2 = snapToTexels(p2, dir, texel, new THREE.Vector3());
ok('two centres inside one texel snap to the same corner', s1.distanceTo(sa) < 1e-9 && s2.distanceTo(sa) < 1e-9, `${s1.distanceTo(sa).toExponential(2)} ${s2.distanceTo(sa).toExponential(2)}`);
ok('a texel-wide step moves the corner by exactly one texel', near(snapToTexels(sa.clone().addScaledVector(planeU, texel), dir, texel, new THREE.Vector3()).distanceTo(sa), texel, 1e-9));
ok('snapping never moves along the light', near(sa.dot(dir), a.dot(dir), 1e-9));
ok('snapping moves less than a texel diagonal', sa.distanceTo(a) <= texel * Math.SQRT1_2 + 1e-9, `${sa.distanceTo(a).toFixed(4)} vs texel ${texel.toFixed(4)}`);
const probe = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
probe.position.copy(sa).addScaledVector(dir, LIGHT_DISTANCE);
probe.lookAt(sa);
probe.updateMatrixWorld(true);
const local = probe.worldToLocal(new THREE.Vector3(0, 0, 0));
const rx = local.x / texel, ry = local.y / texel;
ok("snapped centre lies on three's own lookAt texel grid", near(rx, Math.round(rx), 1e-6) && near(ry, Math.round(ry), 1e-6), `${rx.toFixed(6)}, ${ry.toFixed(6)}`);
const far = new THREE.Vector3(1000.5, 60, -2000.25);
const sf = snapToTexels(far, dir, texel, new THREE.Vector3());
ok('snapping is stable far from the origin', sf.distanceTo(far) <= texel * Math.SQRT1_2 + 1e-6);
const vertical = snapToTexels(a, new THREE.Vector3(0, 1, 0), texel, new THREE.Vector3());
ok('a vertical light does not break the basis', Number.isFinite(vertical.x) && vertical.distanceTo(a) <= texel * Math.SQRT1_2 + 1e-9);

/* --------------------------------------------------------- install/dispose */
let listeners = 0;
const fakeRenderer = () => ({
  shadowMap: { enabled: false, type: 0 },
  toneMapping: THREE.NoToneMapping,
  toneMappingExposure: 1,
  outputColorSpace: THREE.LinearSRGBColorSpace,
  domElement: { addEventListener() { listeners += 1; } },
});
const fakeScene = () => {
  const children = [];
  return { children, add(o) { children.push(o); o.parent = this; }, remove(o) { const i = children.indexOf(o); if (i !== -1) children.splice(i, 1); } };
};
const fakeSky = (phase) => ({ phase, sunLight: new THREE.DirectionalLight(0xffffff, 1), lightDirection: dir.clone() });

define('window', { addEventListener() { listeners += 1; } });
define('document', { addEventListener() { listeners += 1; } });
{
  const renderer = fakeRenderer(), scene = fakeScene(), sky = fakeSky(0.5);
  const camera = new THREE.PerspectiveCamera(72, 1, 0.1, 500);
  camera.position.set(0, 50, 30); camera.lookAt(0, 40, 0); camera.updateMatrixWorld(true);
  const rig = installLighting({ renderer, scene, sky, camera, quality: 'medium' });
  ok('forced medium reports medium', rig.quality === 'medium');
  ok('renderer gets ACES, sRGB and PCF soft shadows', renderer.toneMapping === THREE.ACESFilmicToneMapping && renderer.outputColorSpace === THREE.SRGBColorSpace && renderer.shadowMap.enabled === true && renderer.shadowMap.type === THREE.PCFSoftShadowMap);
  ok('install sets the exposure for the sky phase', near(renderer.toneMappingExposure, exposureFor(0.5), 1e-9));
  const light = sky.sunLight, cam = light.shadow.camera;
  ok('sun casts with a 1024 map on medium', light.castShadow === true && light.shadow.mapSize.x === 1024 && light.shadow.mapSize.y === 1024);
  ok('shadow camera spans 70 cells', near(cam.right - cam.left, SHADOW_EXTENT) && near(cam.top - cam.bottom, SHADOW_EXTENT) && cam.near > 0 && cam.far > cam.near);
  ok('shadow camera depth straddles the focus distance', cam.near < LIGHT_DISTANCE && cam.far > LIGHT_DISTANCE);
  ok('biases are set', light.shadow.bias < 0 && light.shadow.normalBias > 0);
  ok('light target is in the scene', scene.children.indexOf(light.target) !== -1);

  const focus = new THREE.Vector3(100.3, 44.6, -20.9);
  rig.update(focus, 0.016);
  const fwd = camera.getWorldDirection(new THREE.Vector3()); fwd.y = 0; fwd.normalize();
  const expected = focus.clone().addScaledVector(fwd, FORWARD_BIAS);
  const t = light.target.position;
  ok('target follows the focus, leaning toward the view', t.distanceTo(expected) <= texel * Math.SQRT1_2 + 1e-9, t.distanceTo(expected).toFixed(4));
  const offset = light.position.clone().sub(t);
  ok('light sits along lightDirection at LIGHT_DISTANCE', near(offset.length(), LIGHT_DISTANCE, 1e-6) && offset.normalize().distanceTo(dir) < 1e-6);
  const before = t.clone();
  rig.update(focus.clone().addScaledVector(new THREE.Vector3(1, 0, 0).cross(dir).normalize(), texel * 0.1), 0.016);
  ok('a sub-texel drift of the focus leaves the target still', before.distanceTo(t) < 1e-9);

  sky.phase = 0;
  rig.update(focus, 0.1);
  const mid = renderer.toneMappingExposure;
  ok('exposure eases toward the new phase', mid < exposureFor(0.5) && mid > exposureFor(0));
  rig.update(focus, 10);
  ok('a long frame lands the exposure', near(renderer.toneMappingExposure, exposureFor(0), 1e-9));

  rig.dispose();
  ok('dispose restores the renderer', renderer.toneMapping === THREE.NoToneMapping && renderer.toneMappingExposure === 1 && renderer.outputColorSpace === THREE.LinearSRGBColorSpace && renderer.shadowMap.enabled === false);
  ok('dispose clears the caster and recentres the target', light.castShadow === false && light.target.position.lengthSq() === 0);
}
{
  const renderer = fakeRenderer(), scene = fakeScene(), sky = fakeSky(0.3);
  const rig = installLighting({ renderer, scene, sky, quality: 'high' });
  ok('high uses a 2048 map', rig.quality === 'high' && sky.sunLight.shadow.mapSize.x === 2048);
  const focus = new THREE.Vector3(5, 5, 5);
  rig.update(focus, 0.016);
  ok('without a camera the target sits within a texel of the focus', sky.sunLight.target.position.distanceTo(focus) <= (SHADOW_EXTENT / 2048) * Math.SQRT1_2 + 1e-9);
  rig.dispose();
}
{
  const renderer = fakeRenderer(), scene = fakeScene(), sky = fakeSky(0.5);
  const rig = installLighting({ renderer, scene, sky, quality: 'low' });
  ok('low turns shadows off', rig.quality === 'low' && renderer.shadowMap.enabled === false && sky.sunLight.castShadow === false);
  sky.sunLight.position.set(0, 128, 0);
  rig.update(new THREE.Vector3(50, 50, 50), 0.016);
  ok('low still drives exposure but leaves the light alone', near(renderer.toneMappingExposure, exposureFor(0.5), 1e-9) && sky.sunLight.target.position.lengthSq() === 0 && sky.sunLight.position.y === 128);
  ok('low still tone maps', renderer.toneMapping === THREE.ACESFilmicToneMapping);
  rig.dispose();
}
{
  const renderer = fakeRenderer(), scene = fakeScene(), sky = fakeSky(0.5);
  const rig = installLighting({ renderer, scene, sky, profile: phone });
  ok('a profile is honoured when no tier is forced', rig.quality === 'medium');
  rig.dispose();
  const auto = installLighting({ renderer, scene, sky });
  ok('detection under Node falls back to medium', auto.quality === 'medium');
  auto.dispose();
}
ok('install and dispose add no listeners', listeners === 0, `${listeners}`);
delete globalThis.window; delete globalThis.document;

/* ------------------------------------------------------------------ sky */
{
  const scene = new THREE.Scene();
  const sky = new Sky(scene);
  const sample = makeSample();
  let fogMatches = true, unit = true, floor = 1, minLight = Infinity;
  let brightest = null, darkest = null;
  for (let i = 0; i < 200; i += 1) {
    const phase = i / 200;
    sky.setTime(phase);
    sampleInto(phase, sample);
    if (!sky.fog.color.equals(sample.horizon) || !sky.background.equals(sample.horizon)) fogMatches = false;
    if (!sky.dome.material.uniforms.horizon.value.equals(sky.fog.color)) fogMatches = false;
    const d = sky.lightDirection;
    if (!near(d.length(), 1, 1e-6)) unit = false;
    floor = Math.min(floor, d.y);
    minLight = Math.min(minLight, sky.sunDirection.y);
    const s = { phase, intensity: sky.sunLight.intensity, elevation: sky.sunDirection.y };
    if (!brightest || s.intensity > brightest.intensity) brightest = s;
    if (!darkest || s.intensity < darkest.intensity) darkest = s;
  }
  ok('fog, background and dome horizon always match the palette horizon', fogMatches);
  ok('lightDirection is unit length and never rakes below 0.3', unit && floor >= 0.3, floor.toFixed(3));
  ok('sunDirection never drops below the horizon', minLight > 0);
  ok('sun is brightest at noon and darkest at midnight', near(brightest.phase, 0.5, 1e-9) && darkest.phase === 0 && brightest.elevation > darkest.elevation, `noon=${brightest.phase} midnight=${darkest.phase}`);
  sky.setTime(0);
  ok('at midnight the moon lights from high up while the sun is down', sky.lightDirection.y > 0.8 && sky.sunDirection.y < 0.2 && sky.stars.visible && sky.stars.material.opacity === 1);
  ok('the dome moon sits where the night light comes from', sky.dome.material.uniforms.moonDir.value.distanceTo(sky.lightDirection) < 1e-9);
  ok('midnight ambient carries blue', sky.hemiLight.color.b > sky.hemiLight.color.r && sky.hemiLight.color.b > sky.hemiLight.color.g);
  ok('midnight dome shows the moon, not the sun', sky.dome.material.uniforms.moonGlow.value === 1 && sky.dome.material.uniforms.sunGlow.value === 0);
  const midnightHemi = sky.hemiLight.color.clone();
  sky.setTime(0.5);
  ok('noon has no stars and the sun overhead', !sky.stars.visible && sky.lightDirection.y > 0.9 && sky.sunDirection.y > 0.9);
  ok('hemisphere light follows the sky', !sky.hemiLight.color.equals(midnightHemi));
  ok('noon dome shows the sun, not the moon', sky.dome.material.uniforms.sunGlow.value === 1 && sky.dome.material.uniforms.moonGlow.value === 0);
  sky.setTime(0.25);
  const dawn = sky.fog.color;
  ok('dawn horizon runs warm with no stars', dawn.r > dawn.b && dawn.r > dawn.g && sky.stars.material.opacity === 0);
  sky.setTime(0.75);
  const dusk = sky.fog.color;
  ok('dusk horizon runs warm with no stars', dusk.r > dusk.b && dusk.r > dusk.g && sky.stars.material.opacity === 0);
  // A 0.001 phase step turns the sun by 0.0063 rad; the held night arc turns at most ~1.8x that. A hand-over would show as ~0.07.
  ok('the light never jumps, dusk to dawn included', (() => { let maxStep = 0; const prev = new THREE.Vector3(); sky.setTime(0); prev.copy(sky.lightDirection); for (let p = 0; p <= 1; p += 0.001) { sky.setTime(p); maxStep = Math.max(maxStep, prev.distanceTo(sky.lightDirection)); prev.copy(sky.lightDirection); } return maxStep < 0.015; })());
  ok('keys peak and trough only once', KEYS.filter((k) => k.sunIntensity === Math.max(...KEYS.map((x) => x.sunIntensity))).length === 1 && KEYS.filter((k) => k.sunIntensity === Math.min(...KEYS.map((x) => x.sunIntensity))).length === 1);

  sky.setTime(0.3);
  sky.update(DAY_LENGTH * 0.1);
  ok('update advances by dt / DAY_LENGTH', near(sky.phase, 0.4, 1e-9), sky.phase.toFixed(4));
  sky.realTime = true;
  sky.update(1);
  ok('realTime follows the wall clock', near(sky.phase, Sky.wallPhase(), 0.001));
  sky.realTime = false;
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(40, 60, -12); camera.updateMatrixWorld(true);
  sky.follow(camera); sky.update(0);
  ok('dome and stars follow the camera', sky.dome.position.distanceTo(camera.position) < 1e-9 && sky.stars.position.distanceTo(camera.position) < 1e-9);
  sky.transitionTo(0.9, 1);
  sky.setTime(0.2);
  ok('setTime cancels a transition', sky._tween === null && near(sky.phase, 0.2));
  const count = scene.children.length;
  sky.dispose();
  ok('dispose removes lights, dome and stars and restores fog', scene.children.length === count - 5 && scene.fog === null && scene.background === null);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
