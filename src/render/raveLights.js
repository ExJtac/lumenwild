/**
 * @file The light rig over every stage: colour-cycling floods on a truss,
 * strobes on the beat (capped so the stream is safe to watch), fanning
 * lasers that sweep the floor and reach into the sky, an LED wall along the
 * back of each stage repainted a few times a second, a disco ball over the
 * main floor throwing dots, and three point lights in all. Everything is
 * additive geometry or sprites over shared materials; nothing allocates per
 * frame. `alpha` fades the whole rig in and out.
 *
 * @module render/raveLights
 */

import * as THREE from 'three';

/** The rave palette: magenta, cyan, lime, amber, violet. @type {ReadonlyArray<number>} */
export const PALETTE = Object.freeze([0xff2bd6, 0x22e6ff, 0x9dff3a, 0xffb02e, 0x9b5cff]);
/** Floods per stage, lasers per stage over the floor, sky beams per stage, disco dots. */
export const FLOODS = 6, LASERS = 8, SKY_BEAMS = 3, DOTS = 12;
/** Strobe: brightest opacity, seconds a flash lasts, most flashes in any second. */
export const STROBE_MAX = 0.6, FLASH_SECONDS = 0.06, FLASHES_PER_SECOND = 3;
/** LED wall texture size and repaint interval in seconds. */
export const LED_W = 64, LED_H = 32, LED_EVERY = 0.12;
/** Point lights in all, and their brightness (candela) at full beat. */
export const POINT_LIGHTS = 3, POINT_INTENSITY = 45;
/** Height of the truss and the disco ball over a floor, in cells. */
const TRUSS = 6, BALL = 5;
/** How far the floods dim once the night runs past closing. @type {number} */
export const AFTER_DIM = 0.6;
/** What the LED walls say after closing, taking turns. @type {ReadonlyArray<string>} */
export const AFTER_WORDS = Object.freeze(['ONE MORE', 'TILL DAWN']);
/** Whose valley this is. The walls carry it all night. @type {ReadonlyArray<string>} */
export const BRAND_WORDS = Object.freeze(['@DANKSTERINTEL', 'BUILT BY DANKS', 'POWERED BY CLUB VATRA']);
/** Seconds a wall spends on one word, and on the pattern between words. @type {number} */
export const WORD_SECONDS = 3;
/** After closing, one text turn in this many carries the brand instead of the night's words. @type {number} */
export const BRAND_EVERY = 3;

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _c = new THREE.Color();

/**
 * A tiny canvas for an LED wall, with a stand-in where there is no DOM.
 * @returns {{canvas: Object, ctx: Object|null}} The canvas and its 2D context.
 */
function ledCanvas() {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : { width: LED_W, height: LED_H };
  canvas.width = LED_W; canvas.height = LED_H;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  return { canvas, ctx };
}

export class RaveLights {
  /** @param {THREE.Scene} scene Where the rig hangs. */
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'rave-lights';
    this.group.visible = false;
    scene.add(this.group);
    this.spriteMats = PALETTE.map((c) => new THREE.SpriteMaterial({ color: c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.whiteMat = new THREE.SpriteMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.laserMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.laserGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 4, 1, true);
    this.laserGeo.translate(0, 0.5, 0);
    this.strobeGeo = new THREE.PlaneGeometry(1, 1);
    this.stages = [];
    this.floods = []; this.strobes = []; this.walls = []; this.dots = []; this.lights = [];
    this.lasers = null; this.ball = null;
    this.time = 0; this.ledTimer = 0; this.flashLeft = 0; this.flashes = 0; this.flashWindow = 0; this.armed = true;
    this.repaints = 0; this.textPaints = 0;
    this.after = false; this.surfing = false;
  }

  /**
   * Build the rig for a list of stages. Safe to call again; the old rig goes.
   * @param {Array<{top: {x: number, y: number, z: number}, size: number, height: number, floor: {x: number, y: number, z: number, radius: number}, main: boolean}>} stages Placed stages.
   * @returns {void}
   */
  place(stages) {
    this.clear();
    this.stages = stages;
    for (let s = 0; s < stages.length; s += 1) {
      const st = stages[s], f = st.floor;
      for (let i = 0; i < FLOODS; i += 1) {
        const sprite = new THREE.Sprite(this.spriteMats[i % PALETTE.length]);
        const a = (i / FLOODS) * Math.PI * 2;
        sprite.position.set(f.x + Math.cos(a) * f.radius * 0.9, f.y + TRUSS, f.z + Math.sin(a) * f.radius * 0.9);
        sprite.scale.set(1.4, 1.4, 1);
        this.group.add(sprite); this.floods.push(sprite);
      }
      const strobe = new THREE.Mesh(this.strobeGeo, this.strobeMat);
      strobe.rotation.x = -Math.PI / 2; strobe.position.set(f.x, f.y + 0.06, f.z); strobe.scale.set(f.radius * 2.4, f.radius * 2.4, 1);
      this.group.add(strobe); this.strobes.push(strobe);
      const { canvas, ctx } = ledCanvas();
      const texture = new THREE.CanvasTexture(canvas);
      texture.magFilter = THREE.NearestFilter;
      const wallMat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0, side: THREE.DoubleSide });
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(st.size, st.height + 1), wallMat);
      const toFloor = Math.sign(f.z - st.top.z) || -1;
      wall.position.set(st.top.x, st.top.y + (st.height + 1) / 2, st.top.z - toFloor * (st.size / 2 - 0.05));
      wall.rotation.y = toFloor > 0 ? 0 : Math.PI;
      this.group.add(wall); this.walls.push({ mesh: wall, ctx, texture, material: wallMat, pattern: s % 3, seat: s });
      const light = new THREE.PointLight(PALETTE[s % PALETTE.length], 0, f.radius * 4.5, 2);
      light.position.set(f.x, f.y + 4, f.z);
      this.group.add(light); this.lights.push(light);
    }
    const main = stages.find((st) => st.main) || stages[0];
    if (main && this.lights.length < POINT_LIGHTS) {
      const light = new THREE.PointLight(PALETTE[4], 0, main.size * 4, 2);
      light.position.set(main.top.x, main.top.y + 2.5, main.top.z);
      this.group.add(light); this.lights.push(light);
    }
    const count = stages.length * (LASERS + SKY_BEAMS);
    this.lasers = new THREE.InstancedMesh(this.laserGeo, this.laserMat, count);
    this.lasers.frustumCulled = false;
    for (let i = 0; i < count; i += 1) this.lasers.setColorAt(i, _c.set(PALETTE[i % PALETTE.length]));
    this.group.add(this.lasers);
    if (main) {
      const geo = new THREE.SphereGeometry(0.7, 12, 8);
      const n = geo.attributes.position.count, colours = new Float32Array(n * 3);
      for (let i = 0; i < n; i += 1) { const v = i % 2 ? 0.95 : 0.35; colours[i * 3] = v; colours[i * 3 + 1] = v; colours[i * 3 + 2] = v; }
      geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
      this.ballMat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x404040, transparent: true, opacity: 0 });
      this.ball = new THREE.Mesh(geo, this.ballMat);
      this.ball.position.set(main.floor.x, main.floor.y + BALL, main.floor.z);
      this.group.add(this.ball);
      for (let i = 0; i < DOTS; i += 1) {
        const dot = new THREE.Sprite(this.spriteMats[i % PALETTE.length]);
        dot.scale.set(0.5, 0.5, 1); dot.position.set(main.floor.x, main.floor.y + 0.1, main.floor.z);
        this.group.add(dot); this.dots.push(dot);
      }
    }
  }

  /**
   * One frame of light.
   * @param {number} dt Frame seconds.
   * @param {number} beat Beat pulse 0..1, peaking on each kick.
   * @param {number} alpha Fade 0..1.
   * @param {{after?: boolean, surfing?: boolean}} [mood] Past closing dims the floods and puts words on the walls; a surfer whites them out.
   * @returns {void}
   */
  update(dt, beat, alpha, mood = {}) {
    this.group.visible = alpha > 0.001;
    if (!this.group.visible) return;
    this.after = Boolean(mood.after); this.surfing = Boolean(mood.surfing);
    this.time += dt;
    const t = this.time, cycle = Math.floor(t * 2);
    const dim = this.after ? AFTER_DIM : 1;
    for (let i = 0; i < this.spriteMats.length; i += 1) this.spriteMats[i].opacity = alpha * dim * (0.45 + beat * 0.45);
    this.whiteMat.opacity = alpha * (0.6 + beat * 0.4);
    for (let i = 0; i < this.floods.length; i += 1) this.floods[i].material = this.surfing ? this.whiteMat : this.spriteMats[(i + cycle) % PALETTE.length];

    // Strobes: one short flash per kick, never more than a few a second, never past STROBE_MAX.
    this.flashWindow += dt;
    if (this.flashWindow >= 1) { this.flashWindow = 0; this.flashes = 0; }
    if (beat > 0.92 && this.armed && this.flashes < FLASHES_PER_SECOND) { this.armed = false; this.flashLeft = FLASH_SECONDS; this.flashes += 1; }
    if (beat < 0.5) this.armed = true;
    this.flashLeft = Math.max(0, this.flashLeft - dt);
    // A surfer up: every flash at the cap, still no more than a few a second.
    this.strobeMat.opacity = this.flashLeft > 0 ? STROBE_MAX * (this.surfing ? 1 : alpha) : 0;

    this.laserMat.opacity = alpha * 0.55;
    let k = 0;
    for (let s = 0; s < this.stages.length; s += 1) {
      const st = this.stages[s], f = st.floor;
      _p.set(st.top.x, st.top.y + 0.6, st.top.z);
      for (let j = 0; j < LASERS; j += 1) {
        const a = (j / LASERS) * Math.PI * 2 + Math.sin(t * 0.7 + j) * 0.9;
        _d.set(f.x + Math.cos(a) * f.radius * 1.1 - _p.x, f.y - _p.y, f.z + Math.sin(a) * f.radius * 1.1 - _p.z);
        this.beam(k, _p, _d, _d.length() * 1.35); k += 1;
      }
      for (let j = 0; j < SKY_BEAMS; j += 1) {
        _d.set(Math.sin(t * 0.5 + j * 2.1) * 0.35, 1, Math.cos(t * 0.4 + j * 1.7) * 0.35);
        this.beam(k, _p, _d, 40); k += 1;
      }
    }
    if (this.lasers) { this.lasers.instanceMatrix.needsUpdate = true; if (this.lasers.instanceColor && (cycle % 4) === 0) this.recolour(cycle); }

    this.ledTimer -= dt;
    if (this.ledTimer <= 0) { this.ledTimer = LED_EVERY; for (const w of this.walls) this.paint(w, beat, t); }
    for (const w of this.walls) w.material.opacity = alpha;

    if (this.ball) {
      this.ball.rotation.y += dt * 0.8;
      this.ballMat.opacity = alpha;
      const f = (this.stages.find((st) => st.main) || this.stages[0]).floor;
      for (let i = 0; i < this.dots.length; i += 1) {
        const a = t * 0.8 + (i / this.dots.length) * Math.PI * 2, r = f.radius * (0.4 + 0.5 * ((i * 7) % 5) / 4);
        this.dots[i].position.set(f.x + Math.cos(a) * r, f.y + 0.1, f.z + Math.sin(a) * r);
      }
    }
    for (let i = 0; i < this.lights.length; i += 1) {
      const l = this.lights[i];
      l.intensity = POINT_INTENSITY * alpha * (0.45 + beat * 0.55);
      l.color.setHex(PALETTE[(i + Math.floor(t * 0.5)) % PALETTE.length]);
    }
  }

  /**
   * Place one laser instance.
   * @param {number} i Instance index. @param {THREE.Vector3} origin Where it starts. @param {THREE.Vector3} dir Where it points. @param {number} length Cells.
   * @returns {void}
   */
  beam(i, origin, dir, length) {
    _q.setFromUnitVectors(_up, _d.copy(dir).normalize());
    _s.set(1, length, 1);
    _m.compose(origin, _q, _s);
    this.lasers.setMatrixAt(i, _m);
  }

  /** Cycle laser colours. @param {number} cycle Half-second counter. @returns {void} */
  recolour(cycle) {
    for (let i = 0; i < this.lasers.count; i += 1) this.lasers.setColorAt(i, _c.set(PALETTE[(i + cycle) % PALETTE.length]));
    this.lasers.instanceColor.needsUpdate = true;
  }

  /**
   * What a wall says on one of its text turns. Through the evening the
   * walls carry the channel's mark; once the night runs past closing they
   * mostly call the crowd back, with the mark every third turn.
   * @param {number} textTurn Which text turn this is, for that wall.
   * @returns {string} The word.
   */
  wordFor(textTurn) {
    const n = Math.max(0, Math.floor(textTurn));
    if (!this.after) return BRAND_WORDS[n % BRAND_WORDS.length];
    if (n % BRAND_EVERY === BRAND_EVERY - 1) return BRAND_WORDS[Math.floor(n / BRAND_EVERY) % BRAND_WORDS.length];
    return AFTER_WORDS[(n - Math.floor(n / BRAND_EVERY)) % AFTER_WORDS.length];
  }

  /**
   * Repaint one LED wall: bars, stripes or rings, keyed to the beat.
   * @param {Object} w The wall record. @param {number} beat Pulse. @param {number} t Seconds.
   * @returns {void}
   */
  paint(w, beat, t) {
    this.repaints += 1;
    const ctx = w.ctx;
    if (!ctx) return;
    ctx.fillStyle = '#05030a'; ctx.fillRect(0, 0, LED_W, LED_H);
    const n = PALETTE.length;
    const hex = (i) => '#' + PALETTE[((Math.floor(i) % n) + n) % n].toString(16).padStart(6, '0');
    const turn = Math.floor(t / WORD_SECONDS) + w.seat;
    if (turn % 2 === 0 && typeof ctx.fillText === 'function') {
      // Every other turn the wall carries a word, scrolling right to left;
      // the two stages take opposite turns so one always shows a pattern.
      const word = this.wordFor(Math.floor(turn / 2));
      ctx.font = 'bold 13px sans-serif'; ctx.textBaseline = 'middle'; ctx.fillStyle = hex(Math.floor(t));
      ctx.fillText(word, LED_W - ((t * 24) % (LED_W + word.length * 9)), LED_H / 2);
      this.textPaints += 1;
    } else if (w.pattern === 0) {
      for (let b = 0; b < 16; b += 1) { const h = Math.round((0.3 + 0.7 * Math.abs(Math.sin(t * 3 + b * 0.9))) * beat * LED_H * 0.9 + 2); ctx.fillStyle = hex(b); ctx.fillRect(b * 4, LED_H - h, 3, h); }
    } else if (w.pattern === 1) {
      const shift = Math.floor(t * 20) % 8;
      for (let x = -8; x < LED_W; x += 8) { ctx.fillStyle = hex(Math.floor(t) + x / 8); ctx.fillRect(x + shift, 0, 4, LED_H); }
    } else {
      const r = Math.floor(beat * 12) + 2;
      for (let i = 0; i < 3; i += 1) { ctx.fillStyle = hex(i + Math.floor(t)); ctx.fillRect(LED_W / 2 - r - i * 4, LED_H / 2 - r / 2 - i * 2, (r + i * 4) * 2, r + i * 4); }
    }
    w.texture.needsUpdate = true;
  }

  /** Take the rig down but keep the shared materials. @returns {void} */
  clear() {
    for (const w of this.walls) { w.texture.dispose(); w.material.dispose(); w.mesh.geometry.dispose(); }
    if (this.ball) { this.ball.geometry.dispose(); this.ballMat.dispose(); this.ball = null; }
    if (this.lasers) { this.lasers.dispose(); this.lasers = null; }
    this.group.clear();
    this.floods = []; this.strobes = []; this.walls = []; this.dots = []; this.lights = []; this.stages = [];
  }

  /** Release everything. @returns {void} */
  dispose() {
    this.clear();
    if (this.group.parent) this.group.parent.remove(this.group);
    for (const m of this.spriteMats) m.dispose();
    this.whiteMat.dispose(); this.strobeMat.dispose(); this.laserMat.dispose(); this.laserGeo.dispose(); this.strobeGeo.dispose();
  }
}
